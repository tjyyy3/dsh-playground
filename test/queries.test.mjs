import assert from 'node:assert/strict';
import { chmod, mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { apply } from '../index.js';
import { createPlaygroundClient } from '../lib/api.js';
import { createAuthoring } from '../lib/authoring.js';
import { COMPETITION_IDS } from '../lib/competitions.js';
import { registerWorkbenchQueries } from '../lib/queries.js';
import { inspectHostEnvironment, sanitizeHostVersion } from '../lib/host/diagnostics.js';
import { isBrowserInvocation, isVerifiedBrowserPeer } from '../lib/host/peer.js';
import { resolveAppendPluginRecord } from '../lib/host/session.js';
import { createWorkflow } from '../lib/workflow.js';
import { credentialRecords, mountAccountHost } from './fixtures/account-credentials.mjs';

test('challenge_leaderboard validates its read scope and forwards cancellation', async () => {
  let service, contribution;
  const calls = [];
  registerWorkbenchQueries({ provide: (_, value) => { service = value; }, typert: { register: (value) => { contribution = value; } } }, {
    challengeLeaderboard: async (input, exec) => {
      calls.push([input, exec]);
      return { ok: true, challengeId: input.challengeId, sota: null, ignored: undefined };
    },
  });
  const schema = contribution.invocations.find((entry) => entry.method === 'query').parameters[0].codec.create();
  const signal = new AbortController().signal;
  const input = schema.parse({ action: 'challenge_leaderboard', challengeId: ' fixture ', baseUrl: 'https://example.test/api' });
  assert.deepEqual(await service.query(input, signal), { ok: true, challengeId: 'fixture', sota: null });
  assert.deepEqual(calls, [[input, { signal }]]);
  for (const invalid of [{}, { challengeId: '' }, { challengeId: ' ' }, { challengeId: 1 }, { challengeId: 'x'.repeat(201) },
    { challengeId: 'fixture', token: 'synthetic' }, { challengeId: 'fixture', limit: 100 }, { challengeId: 'fixture', baseUrl: '' }]) {
    assert.equal(schema.safeParse({ action: 'challenge_leaderboard', ...invalid }).success, false);
  }
});

test('challenge_leaderboard caches benchmark fields with the existing frontier and uses only finite final scores', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1000 });
  const calls = [];
  const final = (score) => ({ score, scoringState: { scoreIsFinal: true } });
  const client = { baseUrl: 'https://example.test/api', async listAttempts(...args) {
    calls.push(args);
    return { total: 200, items: [final(94.5), final(82), final(0), final(-3), final('100'), final(Infinity), final(NaN),
      { score: 999, scoringState: { state: 'provisional', scoreIsFinal: false } },
      { ...final(999), status: 'failed' }, { score: 998, scoringState: 'final' }].map((item, index) => ({ id: index + 1, ...item })) };
  } };
  const workflow = createWorkflow({ ctx: {}, client });
  const signal = new AbortController().signal;
  const read = (challengeId = 'fixture') => workflow.challengeLeaderboard({ challengeId }, { signal });
  const result = await read();
  assert.deepEqual([result.total, result.topScore, result.p90Score, result.sampleCount], [200, 94.5, 94.5, 4]);
  assert.equal(result.sota.score, result.topScore);
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], 'fixture');
  assert.deepEqual(calls[0][1], { sort: 'score', perPage: 30 });
  assert.equal(calls[0][2].signal instanceof AbortSignal, true);
  assert.equal(calls[0][2].token, '');
  assert.equal(calls[0][2].sync, false);
  t.mock.timers.tick(29_999);
  assert.deepEqual(await read(), result);
  assert.equal(calls.length, 1);
  assert.equal((await read('other')).challengeId, 'other');
  assert.equal(calls.length, 2);
  t.mock.timers.tick(1);
  assert.deepEqual(await read(), result);
  assert.equal(calls.length, 3);
  assert.equal((await workflow.challengeLeaderboard({ challengeId: 'fixture', baseUrl: 'https://other.test' })).ok, false);
  assert.equal(calls.length, 3);
});

test('challenge_leaderboard reports p90 over the scored page without inventing population ranks', async () => {
  const workflow = createWorkflow({ ctx: {}, client: { listAttempts: async () => ({ total: 500,
    items: Array.from({ length: 20 }, (_, index) => ({ id: index + 1, scoringState: { scoreIsFinal: true, displayScore: index } })) }) } });
  const result = await workflow.challengeLeaderboard({ challengeId: 'fixture' });
  assert.deepEqual([result.total, result.topScore, result.p90Score, result.sampleCount], [500, 19, 17, 20]);
  assert.equal(result.totalRank, undefined);
});

test('challenge_leaderboard omits benchmark scores on hidden, empty and unavailable boards', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1000 });
  const calls = [];
  const client = { baseUrl: 'https://example.test/api', async listAttempts(id) {
    calls.push(id);
    if (id === 'private') throw Object.assign(Error('confidential'), { status: 403 });
    return { total: 3, items: id === 'empty' ? [] : [
      { id: 1, score: null, scoringState: { state: 'final', scoreIsFinal: true } },
      { id: 2, score: 0, scoringState: { state: 'queued', scoreIsFinal: false } },
      { id: 3, score: 'confidential', scoringState: { scoreIsFinal: true } },
    ] };
  } };
  const workflow = createWorkflow({ ctx: {}, client });
  for (const challengeId of ['hidden', 'empty', 'private']) {
    for (let repeat = 0; repeat < 2; repeat++) {
      const result = await workflow.challengeLeaderboard({ challengeId });
      assert.equal(result.sota, null);
      assert.equal(result.topScore, undefined);
      assert.equal(result.p90Score, undefined);
    }
  }
  assert.deepEqual(calls, ['hidden', 'empty', 'private', 'private']);
  t.mock.timers.tick(30_000);
  await workflow.challengeLeaderboard({ challengeId: 'hidden' });
  assert.equal(calls.length, 5);
});

test('challenge_leaderboard respects cancellation and does not cache a cancelled benchmark read', async () => {
  const abort = new AbortController();
  let reads = 0;
  const workflow = createWorkflow({ ctx: {}, client: { async listAttempts() {
    reads++;
    if (reads === 1) abort.abort();
    return { total: 0, items: [] };
  } } });
  await assert.rejects(workflow.challengeLeaderboard({ challengeId: 'fixture' }, { signal: abort.signal }), { name: 'AbortError' });
  assert.equal((await workflow.challengeLeaderboard({ challengeId: 'fixture' })).sampleCount, 0);
  assert.equal(reads, 2);
});

test('[solution-picker] strict scoped browser contract preserves nested submission shapes', async () => {
  let service, descriptor;
  const browser = { signal: new AbortController().signal };
  const ctx = { get: () => ({ browserPeer: browser }), invocation: { peer: {} },
    provide: (_, value) => { service = value; }, typert: { register: ({ invocations }) => {
      descriptor = invocations.find(({ method }) => method === 'solutionPicker');
    } } };
  registerWorkbenchQueries(ctx, {}, {});
  const schema = descriptor.parameters[0].codec.create();
  const scope = { workspaceId: 'workspace', baseUrl: 'https://example.test/tenant', challengeId: 'challenge' };
  const requestId = crypto.randomUUID();
  assert.equal(descriptor.cancellation.parameter, 'signal');
  assert.deepEqual(schema.parse({ ...scope, action: 'list' }), { ...scope, action: 'list' });
  assert.equal(schema.safeParse({ ...scope, action: 'preflight', sessionId: 'task', requestId }).success, true);
  for (const submission of [{ action: 'request', bundle_path: 'result.zip', exactMaterials: true },
    { action: 'status' }, { action: 'confirm_quota', requestId, expectedMaterials: { trace_path: 'trace.jsonl' } },
    { action: 'cancel', requestId }]) {
    for (const nested of [submission, { ...submission, sessionId: 'task' }]) {
      assert.equal(schema.safeParse({ ...scope, action: 'submission', sessionId: 'task', submission: nested }).success, true);
    }
  }
  for (const input of [{ ...scope, action: 'list', sessionId: 'task' },
    { ...scope, action: 'list', controllerId: 'spoofed' }, { ...scope, action: 'list', baseUrl: undefined },
    { ...scope, action: 'preflight', sessionId: 'task' },
    { ...scope, action: 'preflight', sessionId: 'task', requestId, prompt: 'invented' },
    { ...scope, action: 'submission', sessionId: 'task', submission: { action: 'request', sessionId: 'other' } },
    { ...scope, action: 'submission', sessionId: 'task', submission: { action: 'request', user_confirmed_limit: true } }]) {
    assert.equal(schema.safeParse(input).success, false, JSON.stringify(input));
  }
  for (const input of [{ ...scope, action: 'list' }, { ...scope, action: 'preflight', sessionId: 'task', requestId },
    { ...scope, action: 'submission', sessionId: 'task', submission: { action: 'status' } }]) {
    assert.equal((await service.solutionPicker(input)).error.code, 'user_action_required');
  }
  ctx.invocation.peer = browser;
  const disconnected = new AbortController();
  browser.signal = disconnected.signal;
  disconnected.abort();
  assert.equal((await service.solutionPicker({ ...scope, action: 'list' })).error.code, 'user_action_required');
});

test('the browser collects each Host account verification once and the Host clears its saved credential before checking it', async (t) => {
  const peer = {}, events = new Map(), saved = new Map(), ambient = new Map(), reads = [], cleanups = [];
  let work, service, invocations, cleanupBlocked = false, reservationBlocked = false;
  const records = credentialRecords();
  const publish = (key) => { work = events.get('credentials/reference-updated')(key); };
  const credentials = {
    ...records,
    async modifyRecord(key, mutate) {
      if (reservationBlocked) throw Error('store unavailable');
      return records.modifyRecord(key, mutate);
    },
    resolve: async (key) => saved.has(key) ? { source: 'file', value: saved.get(key) } : ambient.get(key),
    describe: async (key) => saved.has(key) ? { source: 'file' } : { source: ambient.get(key)?.source },
    set(key, value) { saved.set(key, value); publish(key); },
    async unset(key) {
      if (cleanupBlocked) throw Error('store unavailable');
      if (saved.delete(key)) publish(key);
    },
  };
  const ctx = {
    get: (name) => name === 'credentials' ? credentials : { browserPeer: peer },
    on: (name, fn) => events.set(name, fn), invocation: { peer },
    effect: (register) => cleanups.push(register()),
    provide: (_, result) => { service = result; }, typert: { register: (result) => { invocations = result.invocations; } },
  };
  const client = { baseUrl: 'https://example.test/api', async getCurrentUser({ token }) {
    assert.equal([...saved.values()].some((value) => value.endsWith(':' + token)), false, 'outbound identity checks wait for removal');
    reads.push(token);
    if (token === 'synthetic-network') throw Object.assign(Error('offline'), { code: 'network_error' });
    if (token === 'synthetic-rejected') return { authenticated: false, reason: 'rejected' };
    return { authenticated: true, user: { id: 'account-2' } };
  } };
  registerWorkbenchQueries(ctx, createWorkflow({ ctx, client }));
  t.after(() => cleanups.forEach((cleanup) => cleanup()));
  const schema = (method) => invocations.find((entry) => entry.method === method).parameters[0].codec.create();
  const begin = () => service.startAccountSwitch(schema('startAccountSwitch').parse({}));
  const collect = (id) => service.verifyAccount(schema('verifyAccount').parse({ id }));
  assert.equal(schema('query').safeParse({ action: 'auth', candidateId: crypto.randomUUID() }).success, false);
  assert.equal(schema('verifyAccount').safeParse({ id: crypto.randomUUID(), token: 'synthetic' }).success, false);
  ctx.invocation.peer = {};
  assert.deepEqual(await begin(), { ok: false });
  ctx.invocation.peer = peer;
  reservationBlocked = true;
  assert.deepEqual(await begin(), { ok: false }, 'a browser cannot write without a durable cleanup record');
  reservationBlocked = false;

  for (const source of ['env', 'project-env', 'user-env']) {
    const { credential, proof } = await begin();
    ambient.set(credential, { source, value: `${proof}:synthetic-environment` });
    publish(credential);
    await work;
    assert.equal(saved.has(credential), false);
  }
  assert.deepEqual(reads, []);

  for (const [token, reason] of [['synthetic-network', 'network'], ['synthetic-rejected', 'rejected']]) {
    const { id, credential, proof } = await begin();
    const result = collect(id);
    assert.equal((await collect(id)).authenticated, false, 'another collector cannot consume the same ticket');
    credentials.set(credential, `${proof}:${token}`);
    assert.equal((await result).reason, reason);
    assert.equal(saved.has(credential), false);
    assert.equal((await collect(id)).authenticated, false);
    credentials.set(credential, `${proof}:synthetic-replay`);
    await work;
    assert.equal(saved.get(credential), `${proof}:synthetic-replay`, 'a retired reference no longer grants cleanup ownership');
    saved.delete(credential);
  }
  assert.deepEqual(reads, ['synthetic-network', 'synthetic-rejected']);
  const disconnected = await begin();
  credentials.set(disconnected.credential, `${disconnected.proof}:synthetic-disconnected`);
  await work;
  assert.equal(saved.has(disconnected.credential), false, 'a dropped browser never has to call verify or unset for cleanup');
  assert.deepEqual(reads.at(-1), 'synthetic-disconnected');
  const blocked = await begin();
  cleanupBlocked = true;
  credentials.set(blocked.credential, `${blocked.proof}:synthetic-blocked`);
  assert.equal((await collect(blocked.id)).reason, 'cleanup_failed');
  assert.equal(reads.includes('synthetic-blocked'), false);
});

test('[onboarding] the local CLI query accepts no commands and runs independently of auth', async () => {
  const peer = {};
  const calls = [];
  let service, invocations;
  const ctx = { provide: (_, value) => { service = value; }, typert: { register: (descriptor) => { invocations = descriptor.invocations; } },
    get: () => ({ browserPeer: peer }), invocation: { peer: {} } };
  registerWorkbenchQueries(ctx, {}, {}, undefined, undefined, undefined, { cli: {
    checkVersion: (signal, options) => {
      calls.push({ signal, options });
      return { status: 'runnable', version: '1.2.3', observedAt: 42 };
    },
  } });
  const schema = invocations.find(({ method }) => method === 'query').parameters[0].codec.create();
  assert.equal(schema.safeParse({ action: 'cli_version', command: 'custom' }).success, false);
  const input = schema.parse({ action: 'cli_version' });
  assert.deepEqual(await service.query(input), { status: 'failed' });
  ctx.invocation.peer = peer;
  const signal = new AbortController().signal;
  assert.deepEqual(await service.query(input, signal), { status: 'runnable', version: '1.2.3', observedAt: 42 });
  assert.deepEqual(calls, [{ signal, options: { includeObservation: true } }]);
});

test('only the admitted browser peer can request a DSH-managed update', async () => {
  const peer = {};
  let service, calls = 0;
  const ctx = { provide: (_, value) => { service = value; }, typert: { register() {} },
    get: () => ({ browserPeer: peer }), invocation: { peer: {} } };
  registerWorkbenchQueries(ctx, {}, {}, undefined, async () => { calls++; return { status: 'applied' }; });
  assert.deepEqual(await service.installRelease({ version: '1.0.0' }), { status: 'unavailable' });
  assert.equal(calls, 0);
  ctx.invocation.peer = peer;
  assert.deepEqual(await service.installRelease({ version: '1.0.0' }), { status: 'applied' });
  assert.equal(calls, 1);
});

test('challenge dispatch admits only the exact workspace, session, challenge and request identities', async () => {
  let service;
  let invocations;
  const calls = [];
  registerWorkbenchQueries({ provide: (_name, value) => { service = value; }, typert: { register: (value) => { invocations = value.invocations; } } }, {}, {
    dispatch: async (input, signal) => { calls.push([input, signal]); return { kind: 'accepted', sessionId: input.sessionId }; },
  });
  const descriptor = invocations.find(({ method }) => method === 'dispatchChallenge');
  const schema = descriptor.parameters[0].codec.create();
  const signal = new AbortController().signal;
  const input = { workspaceId: 'workspace-a', sessionId: 'controller-a', challengeId: 'a b/c', requestId: '98bcdf27-3bfb-4120-8ad2-06c2eca5810d' };
  assert.deepEqual(await service.dispatchChallenge(schema.parse(input), signal), { kind: 'accepted', sessionId: 'controller-a' });
  assert.deepEqual(calls, [[input, signal]]);
  const notice = { scope: 'https://platform.example', key: 'period-1' };
  await service.dispatchChallenge(schema.parse({ ...input, notice }), signal);
  assert.deepEqual(calls.at(-1), [{ ...input, notice }, signal]);
  await service.dispatchChallenge(schema.parse({ ...input, initialize: true }), signal);
  assert.deepEqual(calls.at(-1), [{ ...input, initialize: true }, signal]);
  const optimization = {
    attemptId: 21,
    score: 71.5,
    scoreMax: 100,
    sotaScore: 85,
    weakDimensions: [{ label: 'accuracy', score: 0.45, max: 1 }],
    zeroReason: 'boundary timeout',
    constraint: 'Keep architecture',
    language: 'en',
  };
  await service.dispatchChallenge(schema.parse({ ...input, optimization }), signal);
  assert.deepEqual(calls.at(-1), [{ ...input, optimization }, signal]);
  const maxBoundaryOptimization = {
    attemptId: 21,
    score: 0,
    scoreMax: 100,
    sotaScore: 95.5,
    challengeTitle: 'T'.repeat(160),
    weakDimensions: [
      { label: 'd'.repeat(120), score: 0, max: 1 },
      { label: 'd2', score: -1 },
      { label: 'd3', score: 0.5, max: 10 },
    ],
    zeroReason: 'z'.repeat(240),
    nonScoredSubtype: 's'.repeat(120),
    unachievedMilestones: Array.from({ length: 5 }, (_, i) => `M${i}${'x'.repeat(178)}`),
    rubricHighlights: Array.from({ length: 4 }, (_, i) => `R${i}${'y'.repeat(238)}`),
    constraint: 'c'.repeat(400),
    language: 'zh',
  };
  assert.equal(schema.safeParse({ ...input, optimization: maxBoundaryOptimization }).success, true);
  for (const invalidOpt of [
    { ...optimization, extra: true },
    { ...optimization, attemptId: 0 },
    { ...optimization, attemptId: 1.5 },
    { ...optimization, score: Number.NaN },
    { ...optimization, score: Number.POSITIVE_INFINITY },
    { ...optimization, scoreMax: 0 },
    { ...optimization, scoreMax: -10 },
    { ...optimization, sotaScore: Number.POSITIVE_INFINITY },
    { ...optimization, challengeTitle: '   ' },
    { ...optimization, challengeTitle: 'T'.repeat(161) },
    { ...optimization, weakDimensions: Array.from({ length: 4 }, (_, i) => ({ label: `d${i}`, score: i })) },
    { ...optimization, weakDimensions: [{ label: '  ', score: 0.2 }] },
    { ...optimization, weakDimensions: [{ label: 'a'.repeat(121), score: 0.2 }] },
    { ...optimization, weakDimensions: [{ label: 'a', score: 0.2, max: 0 }] },
    { ...optimization, weakDimensions: [{ label: 'a', score: 0.2, extra: 1 }] },
    { ...optimization, zeroReason: 'z'.repeat(241) },
    { ...optimization, nonScoredSubtype: 's'.repeat(121) },
    { ...optimization, unachievedMilestones: Array.from({ length: 6 }, (_, i) => `M${i}`) },
    { ...optimization, unachievedMilestones: ['m'.repeat(181)] },
    { ...optimization, unachievedMilestones: ['   '] },
    { ...optimization, rubricHighlights: Array.from({ length: 5 }, (_, i) => `R${i}`) },
    { ...optimization, rubricHighlights: ['r'.repeat(241)] },
    { ...optimization, constraint: '   ' },
    { ...optimization, constraint: 'c'.repeat(401) },
    { ...optimization, language: 'fr' },
  ]) {
    assert.equal(schema.safeParse({ ...input, optimization: invalidOpt }).success, false, JSON.stringify(invalidOpt));
  }
  assert.equal(schema.safeParse({ ...input, initialize: 'true' }).success, false);
  assert.equal(schema.safeParse({ ...input, notice: { ...notice, agentPrompt: 'invented' } }).success, false);
  assert.equal(schema.safeParse({ ...input, challengeTitle: 'Unused hint' }).success, false);
  for (const invalid of [{ ...input, title: 'other' }, { ...input, prompt: 'other' }, { ...input, workspaceId: '' },
    { ...input, sessionId: undefined }, { ...input, challengeId: ' ' }, { ...input, requestId: 'random' }]) {
    assert.equal(schema.safeParse(invalid).success, false);
  }
});

// Client-side behavior of the workbench reads is covered in client/*.test.mjs.
test('the session-free query contract admits only reads and forwards cancellation', async () => {
  const services = new Map();
  const calls = [];
  let contribution;
  registerWorkbenchQueries({ provide: (key, value) => services.set(key, value), typert: { register: (value) => { contribution = value; } } }, {
    auth: async (exec) => { calls.push(['auth', exec]); return { authenticated: false, user: undefined }; },
    catalog: async (input, exec) => { calls.push(['catalog', input, exec]); return { ok: true, challenges: { items: [] } }; },
  });
  const descriptor = contribution.invocations[0];
  const service = services.get(descriptor.service);
  const schema = descriptor.parameters[0].codec.create();
  const signal = new AbortController().signal;
  assert.deepEqual(await service.query(schema.parse({ action: 'auth' }), signal),
    { authenticated: false });
  assert.deepEqual(await service.query(schema.parse({ action: 'controller_codex_access' }), signal),
    { enabled: false, editable: false, reason: 'editor_unavailable' });
  const input = { action: 'catalog', search: 'synthetic', season: 'spring', per_page: 12 };
  await service.query(schema.parse(input), signal);
  assert.deepEqual(calls, [['auth', { signal }], ['catalog', input, { signal }]]);
  for (const invalid of [{ action: 'confirm' }, { action: 'start' }, { action: 'auth', sessionId: 'A' },
    { action: 'catalog', per_page: 1000 }, { action: 'catalog', search: {} }, null]) {
    assert.equal(schema.safeParse(invalid).success, false);
  }
  assert.equal(service.typertRemote.service, service);
  assert.equal(descriptor.cancellation.parameter, 'signal');
});

test('the release query uses the configured channel, verifies browser checks, and forwards cancellation', async () => {
  const services = new Map();
  const calls = [];
  let contribution;
  const result = { currentVersion: '1.1.0-beta.1', currentChannel: 'beta', channel: 'stable',
    status: 'ready', target: null, comparison: null };
  const browser = { signal: new AbortController().signal };
  const ctx = { get: () => ({ browserPeer: browser }), invocation: { peer: browser },
    provide: (key, value) => services.set(key, value), typert: { register: (value) => { contribution = value; } } };
  registerWorkbenchQueries(ctx,
    {}, {}, async (input, exec) => { calls.push([input, exec]); return result; });
  const schema = contribution.invocations.find((item) => item.method === 'query').parameters[0].codec.create();
  const signal = new AbortController().signal;
  const input = { action: 'releases', check: true };
  assert.deepEqual(await services.get('playgroundQueries').query(schema.parse(input), signal), result);
  assert.deepEqual(calls, [[input, { signal }]]);
  assert.equal(schema.safeParse({ action: 'releases', check: false }).success, true);
  for (const invalid of [{ channel: 'beta' }, { check: 'true' }, { check: undefined },
    { version: '1.0.0' }, { install: true }, { url: 'https://other.test' }]) {
    assert.equal(schema.safeParse({ ...input, ...invalid }).success, false, JSON.stringify(invalid));
  }
  ctx.invocation = { peer: {} };
  assert.equal((await services.get('playgroundQueries').query(input, signal)).error, 'user_action_required');
  assert.equal(calls.length, 1);
  await services.get('playgroundQueries').query({ action: 'releases', check: false }, signal);
  assert.equal(calls.length, 2);
});

test('the catalog query accepts a competition only by an id of the built-in table', async () => {
  const services = new Map();
  const calls = [];
  let contribution;
  registerWorkbenchQueries({ provide: (key, value) => services.set(key, value), typert: { register: (value) => { contribution = value; } } }, {
    catalog: async (input) => { calls.push(input); return { ok: true, challenges: { items: [] } }; },
  });
  const descriptor = contribution.invocations.find((item) => item.method === 'query');
  const schema = descriptor.parameters[0].codec.create();
  for (const id of COMPETITION_IDS) {
    const input = { action: 'catalog', competition: id, search: 'x', per_page: 12 };
    await services.get(descriptor.service).query(schema.parse(input), new AbortController().signal);
    assert.deepEqual(calls.at(-1), input);
  }
  assert.equal(calls.length, COMPETITION_IDS.length);
  assert.equal(schema.safeParse({ action: 'catalog', competition: 'bohr-product' }).success, true);
  assert.equal(schema.safeParse({ action: 'catalog', competition: 'future-industries', period: '1', group: 'quantum' }).success, true);
  assert.equal(schema.safeParse({ action: 'catalog', competition: 'future-industries', period: '1', group: 'fusion' }).success, true);
  assert.equal(schema.safeParse({ action: 'catalog', competition: 'future-industries', period: 'invalid' }).success, false);
  assert.equal(schema.safeParse({ action: 'catalog', competition: 'overview:quantum-2027' }).success, true, 'auto-discovered overview ids are accepted');
  assert.equal(schema.safeParse({ action: 'catalog', season: 's5' }).success, true, 'API seasons keep using season');
  for (const invalid of ['', 'unknown', 'Bohr-Product', ' bohr-product', 'bohr-product ', 's4', 'season:s5', 'overview:', 'overview:BAD', 'overview:../x', 'overview:a/b', 'product-arena', '../x', 7, null, ['agent'], {}]) {
    assert.equal(schema.safeParse({ action: 'catalog', competition: invalid }).success, false, JSON.stringify(invalid));
  }
  assert.equal(schema.safeParse({ action: 'catalog', competition: 'overview:quantum-2027', period: '1' }).success, false);
  assert.equal(schema.safeParse({ action: 'catalog', competition: 'overview:quantum-2027', group: 'slides' }).success, false);
  const overviewPeriodIssue = schema.safeParse({ action: 'catalog', competition: 'overview:quantum-2027', period: '1' })
    .error.issues.find((issue) => issue.path.join('.') === 'period');
  const overviewGroupIssue = schema.safeParse({ action: 'catalog', competition: 'overview:quantum-2027', group: 'slides' })
    .error.issues.find((issue) => issue.path.join('.') === 'group');
  assert.equal(overviewPeriodIssue?.message, 'competition_has_no_periods');
  assert.equal(overviewGroupIssue?.message, 'competition_has_no_groups');

  // Direct workflow.catalog / service.query calls also return structured invalid_argument reasons without Chinese prose.
  const workflow = createWorkflow({ ctx: {}, client: { baseUrl: 'https://example.test/api' } });
  const directServices = new Map();
  registerWorkbenchQueries({ provide: (key, value) => directServices.set(key, value), typert: { register() {} } }, workflow);
  const directPeriod = await directServices.get('playgroundQueries').query({ action: 'catalog', competition: 'overview:quantum-2027', period: '1' }, new AbortController().signal);
  const directGroup = await directServices.get('playgroundQueries').query({ action: 'catalog', competition: 'overview:quantum-2027', group: 'slides' }, new AbortController().signal);
  assert.deepEqual([directPeriod.ok, directPeriod.error.code, directPeriod.error.reason], [false, 'invalid_argument', 'competition_has_no_periods']);
  assert.deepEqual([directGroup.ok, directGroup.error.code, directGroup.error.reason], [false, 'invalid_argument', 'competition_has_no_groups']);
  assert.doesNotMatch(directPeriod.error.message, /[\u4e00-\u9fff]/);
  assert.doesNotMatch(directGroup.error.message, /[\u4e00-\u9fff]/);

  // atlasPreview is a competition-level summary and rejects period/group in both schema validation and direct catalog calls.
  const atlasPeriodIssue = schema.safeParse({ action: 'catalog', competition: 'future-industries', atlasPreview: true, period: '1' })
    .error?.issues.find((issue) => issue.path.join('.') === 'period');
  const atlasGroupIssue = schema.safeParse({ action: 'catalog', competition: 'future-industries', atlasPreview: true, group: 'fusion' })
    .error?.issues.find((issue) => issue.path.join('.') === 'group');
  assert.equal(atlasPeriodIssue?.message, 'atlasPreview_does_not_accept_period');
  assert.equal(atlasGroupIssue?.message, 'atlasPreview_does_not_accept_group');
  const directAtlasPeriod = await directServices.get('playgroundQueries').query(
    { action: 'catalog', competition: 'future-industries', atlasPreview: true, period: '2' }, new AbortController().signal,
  );
  const directAtlasGroup = await directServices.get('playgroundQueries').query(
    { action: 'catalog', competition: 'future-industries', atlasPreview: true, group: 'fusion' }, new AbortController().signal,
  );
  const directAtlasSeasonGroup = await directServices.get('playgroundQueries').query(
    { action: 'catalog', competition: 'knight-s4', atlasPreview: true, group: 'r8' }, new AbortController().signal,
  );
  assert.deepEqual([directAtlasPeriod.ok, directAtlasPeriod.error.code, directAtlasPeriod.error.reason],
    [false, 'invalid_argument', 'atlasPreview_does_not_accept_period']);
  assert.deepEqual([directAtlasGroup.ok, directAtlasGroup.error.code, directAtlasGroup.error.reason],
    [false, 'invalid_argument', 'atlasPreview_does_not_accept_group']);
  assert.deepEqual([directAtlasSeasonGroup.ok, directAtlasSeasonGroup.error.code, directAtlasSeasonGroup.error.reason],
    [false, 'invalid_argument', 'atlasPreview_does_not_accept_group']);
  // Only the catalog action takes a competition; tag and challenge ids are not query fields.
  assert.equal(schema.safeParse({ action: 'auth', competition: 'agent' }).success, false);
  assert.equal(schema.safeParse({ action: 'catalog', tag: 'product-arena' }).success, false);
  assert.equal(schema.safeParse({ action: 'catalog', challengeIds: ['x'] }).success, false);
});

test('the submission-history read accepts only challengeId, limit and cursor and forwards cancellation', async () => {
  const services = new Map();
  const calls = [];
  let contribution;
  registerWorkbenchQueries({ provide: (key, value) => services.set(key, value), typert: { register: (value) => { contribution = value; } } }, {
    myAttempts: async (input, exec) => { calls.push([input, exec]); return { ok: true, items: [{ id: 3, score: undefined }], nextCursor: null, limit: 50 }; },
    catalog: async () => assert.fail('history must not fall through to the catalog'),
  });
  const descriptor = contribution.invocations.find((item) => item.method === 'query');
  const schema = descriptor.parameters[0].codec.create();
  const controller = new AbortController();
  const input = { action: 'my_attempts', challengeId: 'challenge-a', limit: 50, cursor: 'opaque.cursor' };
  assert.deepEqual(await services.get('playgroundQueries').query(schema.parse(input), controller.signal),
    { ok: true, items: [{ id: 3 }], nextCursor: null, limit: 50 });
  assert.deepEqual(calls, [[input, { signal: controller.signal }]]);
  assert.equal(schema.safeParse({ action: 'my_attempts', challengeId: 'challenge-a' }).success, true);
  for (const invalid of [{ action: 'my_attempts' }, { action: 'my_attempts', challengeId: '' },
    { action: 'my_attempts', challengeId: 'challenge-a', status: 'submitted' },
    { action: 'my_attempts', challengeId: 'challenge-a', sessionId: 'A' },
    { action: 'my_attempts', challengeId: 'challenge-a', attemptId: 1 },
    { action: 'my_attempts', challenge_id: 'challenge-a' },
    { action: 'my_attempts', challengeId: 'challenge-a', limit: 0 },
    { action: 'my_attempts', challengeId: 'challenge-a', limit: 101 },
    { action: 'my_attempts', challengeId: 'challenge-a', limit: 1.5 },
    { action: 'my_attempts', challengeId: 'challenge-a', cursor: 7 },
    { action: 'my_attempts', challengeId: { id: 'challenge-a' } }]) {
    assert.equal(schema.safeParse(invalid).success, false, JSON.stringify(invalid));
  }
});

test('[review-135] one summary query reads platform history once and groups owned attempts by challenge', async () => {
  let service, contribution;
  const ctx = {
    provide: (_, value) => { service = value; },
    typert: { register: (value) => { contribution = value; } },
  };
  const signal = new AbortController().signal;
  const attempt = (challengeId, attemptId, authorId = 'member') =>
    ({ challengeId, attemptId, authorId, time: '2026-10-01T00:00:00Z' });
  const calls = [];
  const client = {
    baseUrl: 'https://example.test/api',
    currentToken: async () => 'fixture-token',
    getCurrentUser: async () => ({ authenticated: true, user: { id: 'member' } }),
    async getUserSubmissions(options) {
      calls.push(options);
      return [attempt('alpha', 1), attempt('alpha', 2), attempt('alpha', 2),
        attempt('beta', 3), attempt('beta', 4, 'other-account'), attempt('beta', null),
        attempt('gamma', 5), attempt('gamma', 6), attempt('gamma', 7), attempt('foreign', 8, 'other-account')];
    },
  };
  registerWorkbenchQueries(ctx, createWorkflow({ ctx, client }));
  const schema = contribution.invocations.find((item) => item.method === 'query').parameters[0].codec.create();
  const result = await service.query(schema.parse({ action: 'my_attempts_summary' }), signal);
  assert.equal(result.ok, true);
  assert.deepEqual(calls, [{ signal, token: 'fixture-token' }]);
  assert.deepEqual(Object.entries(result.byId).map(([id, history]) =>
    [id, history.submissionCounts.lifetime, history.items.map((item) => [item.id, item.authorId]), Boolean(history.partial)]),
  [['alpha', 2, [[2, 'member']], false], ['beta', 1, [[3, 'member']], true], ['gamma', 3, [[7, 'member']], false]]);
});

test('session-free login accepts only the account email and never a password', async () => {
  const services = new Map();
  const calls = [];
  let contribution;
  registerWorkbenchQueries({ provide: (key, value) => services.set(key, value), typert: { register: (value) => { contribution = value; } } }, {
    login: async (email, exec) => { calls.push([email, exec]); return { ok: true, authenticated: true, user: undefined }; },
  });
  const descriptor = contribution.invocations.find((item) => item.method === 'login');
  assert.equal(descriptor.id, 'dsh-playground#playgroundQueries/login');
  const schema = descriptor.parameters[0].codec.create();
  const signal = new AbortController().signal;
  assert.deepEqual(await services.get('playgroundQueries').login(schema.parse({ email: ' a@example.test ' }), signal), { ok: true, authenticated: true });
  assert.deepEqual(calls, [['a@example.test', { signal }]]);
  for (const invalid of [{ email: 'a@example.test', password: 'x' }, { email: '' }, { email: '   ' }, {}, { email: 1 }]) {
    assert.equal(schema.safeParse(invalid).success, false);
  }
});

test('controller RPCs separate inspection from explicit creation and name only the selected workspace', async () => {
  let service;
  let invocations;
  const calls = [];
  registerWorkbenchQueries({ provide: (_name, value) => { service = value; }, typert: { register: (value) => { invocations = value.invocations; } } }, {}, {
    inspect: async (input, signal) => { calls.push(['inspect', input, signal]); return { kind: 'absent', codex: 'registered' }; },
    open: async (input, signal) => { calls.push(['open', input, signal]); return { kind: 'opened', sessionId: 'c', created: true }; },
  });
  const [inspect, open] = ['inspectController', 'openController'].map((method) => invocations.find((item) => item.method === method).parameters[0].codec.create());
  const input = { workspaceId: 'workspace' };
  const selected = { ...input, createIfMissing: true };
  const signal = new AbortController().signal;
  assert.equal((await service.inspectController(inspect.parse(input), signal)).kind, 'absent');
  assert.equal((await service.openController(open.parse(selected), signal)).sessionId, 'c');
  assert.deepEqual(calls, [['inspect', input, signal], ['open', selected, signal]]);
  for (const expectedSessionId of [null, 'partial-controller']) {
    const confirmed = { ...selected, expectedSessionId, deferWelcome: true };
    await service.openController(open.parse(confirmed), signal);
    assert.deepEqual(calls.at(-1), ['open', confirmed, signal]);
  }
  assert.equal(inspect.safeParse(selected).success, false);
  assert.equal(open.safeParse(input).success, false);
  assert.equal(open.safeParse({ ...selected, deferWelcome: 'true' }).success, false);
  for (const target of [{ cwd: '/example' }, { workspaceId: '' }, { ...input, sessionId: 'foreign' }]) {
    assert.equal(inspect.safeParse(target).success, false);
    assert.equal(open.safeParse({ ...target, createIfMissing: true }).success, false);
  }
});

test('the attempt query accepts a platform and challenge for the requested id and forwards cancellation', async () => {
  const services = new Map();
  const calls = [];
  let contribution;
  // A workflow with only `attempt`: any other call would throw, so this read can reach nothing else.
  registerWorkbenchQueries({ provide: (key, value) => services.set(key, value), typert: { register: (value) => { contribution = value; } } }, {
    attempt: async (id, exec, scope) => { calls.push([id, exec, scope]); return { id, status: 'queued', scoringState: { state: 'queued', scoreIsFinal: false }, ignored: undefined }; },
  });
  const descriptor = contribution.invocations.find((item) => item.method === 'query');
  const schema = descriptor.parameters[0].codec.create();
  const signal = new AbortController().signal;
  const input = { action: 'attempt', attemptId: 62532, baseUrl: 'https://play.example/api', challengeId: 'challenge-a' };
  assert.deepEqual(await services.get('playgroundQueries').query(schema.parse(input), signal),
    { id: 62532, status: 'queued', scoringState: { state: 'queued', scoreIsFinal: false } });
  assert.deepEqual(calls, [[62532, { signal }, input]]);
  assert.equal(schema.safeParse({ action: 'attempt', attemptId: 62532 }).success, true);
  const scoringInput = { ...input, includeScoringDetails: true, expectedAccountId: '17' };
  await services.get('playgroundQueries').query(schema.parse(scoringInput), signal);
  assert.deepEqual(calls.at(-1), [62532, { signal }, scoringInput]);
  for (const invalid of [{ action: 'attempt' }, { action: 'attempt', attemptId: 0 }, { action: 'attempt', attemptId: -3 }, { action: 'attempt', attemptId: 1.5 },
    { action: 'attempt', attemptId: '12' }, { action: 'attempt', attemptId: null }, { action: 'attempt', attemptId: 2 ** 60 },
    { action: 'attempt', attemptId: 1, sessionId: 'A' }, { action: 'attempt', attemptId: 1, per_page: 10 }, { action: 'attempt', attempt_id: 1 },
    { action: 'attempt', attemptId: 1, confirm: true }, { action: 'attempt', attemptId: 1, challengeId: '' },
    { action: 'attempt', attemptId: 1, baseUrl: 7 }, { ...input, expectedAccountId: '17' },
    { ...scoringInput, expectedAccountId: 17 }, { ...scoringInput, expectedAccountId: '' }]) {
    assert.equal(schema.safeParse(invalid).success, false, JSON.stringify(invalid));
  }
});

test('the Host score detail returns feedback for the displayed account or an anonymous reader', async (t) => {
  let token = 'fixture-owner';
  let credentialReads = 0;
  let pausedAttempt;
  let attemptStatus = 200;
  let identityStatus = 200;
  let identityHasId = true;
  const requests = [];
  t.mock.method(globalThis, 'fetch', async (url, { method, headers, credentials }) => {
    const { pathname } = url;
    const { authorization } = headers;
    requests.push({ pathname, method, authorization, credentials });
    if (pathname === '/api/auth/me') {
      if (identityStatus !== 200) return Response.json({ message: 'Identity failure' }, { status: identityStatus });
      if (!identityHasId) return Response.json({ name: 'Known name' });
      return Response.json({ id: authorization === 'Bearer fixture-owner' ? 17 : 42 });
    }
    assert.equal(pathname, '/api/attempts/62532');
    if (pausedAttempt) {
      pausedAttempt.started.resolve();
      await pausedAttempt.release.promise;
    }
    if (attemptStatus !== 200) return Response.json({ message: 'Platform detail' }, { status: attemptStatus });
    return Response.json({ id: 62532, challengeId: 'challenge-a', score: 70, scoringDetails: {
      summary: authorization === 'Bearer fixture-owner' ? 'Owner feedback' : authorization ? 'Other account feedback' : 'Public feedback',
    } });
  });
  const records = credentialRecords();
  records.resolve = async (key) => {
    assert.equal(key, 'PLAYGROUND_TOKEN');
    credentialReads++;
    return { value: token, source: 'file' };
  };
  const { service, dispose } = mountAccountHost(records, new Set());
  t.after(dispose);
  const input = { action: 'attempt', attemptId: 62532, challengeId: 'challenge-a' };
  const feedback = { ...input, includeScoringDetails: true };
  const ownFeedback = { ...feedback, expectedAccountId: '17' };

  await t.test('ordinary lookup strips feedback and keeps the normal credential', async () => {
    const before = requests.length;
    const value = await service.query(input);
    assert.equal(value.score, 70);
    assert.equal(value.scoringDetails, undefined);
    assert.deepEqual(requests.slice(before), [
      { pathname: '/api/attempts/62532', method: 'GET', authorization: 'Bearer fixture-owner', credentials: undefined },
    ]);
  });

  await t.test('anonymous lookup bypasses credential resolution and preserves public feedback', async () => {
    const before = requests.length;
    const reads = credentialReads;
    const value = await service.query(feedback);
    assert.deepEqual(value.scoringDetails, { summary: 'Public feedback' });
    assert.deepEqual(requests.slice(before), [
      { pathname: '/api/attempts/62532', method: 'GET', authorization: undefined, credentials: 'omit' },
    ]);
    assert.equal(credentialReads, reads);
  });

  await t.test('verified lookup uses one token for identity and feedback', async () => {
    const before = requests.length;
    const reads = credentialReads;
    const value = await service.query(ownFeedback);
    assert.deepEqual(value.scoringDetails, { summary: 'Owner feedback' });
    assert.deepEqual(requests.slice(before), [
      { pathname: '/api/auth/me', method: 'GET', authorization: 'Bearer fixture-owner', credentials: undefined },
      { pathname: '/api/attempts/62532', method: 'GET', authorization: 'Bearer fixture-owner', credentials: undefined },
    ]);
    assert.equal(credentialReads - reads, 2);
  });

  await t.test('refuses a stale displayed account before requesting private feedback', async () => {
    token = 'fixture-other';
    const before = requests.length;
    const value = await service.query(ownFeedback);
    assert.equal(value.ok, false);
    assert.equal(value.error.code, 'account_changed');
    assert.equal(value.scoringDetails, undefined);
    assert.deepEqual(requests.slice(before).map(({ pathname }) => pathname), ['/api/auth/me']);
  });

  await t.test('drops feedback when the credential changes before the response returns', async () => {
    token = 'fixture-owner';
    pausedAttempt = { started: Promise.withResolvers(), release: Promise.withResolvers() };
    const reading = service.query(ownFeedback);
    await pausedAttempt.started.promise;
    token = 'fixture-other';
    pausedAttempt.release.resolve();
    pausedAttempt = undefined;
    const value = await reading;
    assert.equal(value.ok, false);
    assert.equal(value.error.code, 'account_changed');
    assert.equal(value.scoringDetails, undefined);
  });

  await t.test('classifies score lookup and identity failures without exposing platform messages', async () => {
    for (const [status, code] of [[401, 'authentication_required'], [403, 'forbidden'], [404, 'not_found'], [503, 'request_failed']]) {
      attemptStatus = status;
      assert.deepEqual(await service.query(feedback), { ok: false, error: { code, status } });
    }
    token = 'fixture-owner';
    for (const [status, code] of [[401, 'authentication_required'], [403, 'forbidden']]) {
      identityStatus = status;
      const before = requests.length;
      assert.deepEqual(await service.query(ownFeedback), { ok: false, error: { code, status } });
      assert.deepEqual(requests.slice(before).map(({ pathname }) => pathname), ['/api/auth/me']);
    }
  });

  await t.test('keeps an unverifiable reader distinct in both history and score detail queries', async () => {
    identityStatus = 200;
    identityHasId = false;
    const before = requests.length;
    const history = await service.query({ action: 'my_attempts', allChallenges: true, expectedAccountId: '17' });
    const detail = await service.query(ownFeedback);
    assert.equal(history.ok, false);
    assert.equal(history.error.code, 'identity_unknown');
    assert.equal(detail.ok, false);
    assert.equal(detail.error.code, 'identity_unknown');
    assert.deepEqual(requests.slice(before).map(({ pathname }) => pathname), ['/api/auth/me', '/api/auth/me']);
  });
});

test('the challenge detail query accepts only a challengeId, trims it and forwards cancellation', async () => {
  const services = new Map();
  const calls = [];
  let contribution;
  // A workflow with only `challenge`: any other call would throw, so this read can reach nothing else.
  registerWorkbenchQueries({ provide: (key, value) => services.set(key, value), typert: { register: (value) => { contribution = value; } } }, {
    challenge: async (id, exec) => { calls.push([id, exec]); return { ok: true, id, title: 'Synthetic', ignored: undefined }; },
  });
  const descriptor = contribution.invocations.find((item) => item.method === 'query');
  const schema = descriptor.parameters[0].codec.create();
  const signal = new AbortController().signal;
  assert.deepEqual(await services.get('playgroundQueries').query(schema.parse({ action: 'challenge', challengeId: ' challenge-a ' }), signal),
    { ok: true, id: 'challenge-a', title: 'Synthetic' });
  assert.deepEqual(calls, [['challenge-a', { signal }]]);
  assert.equal(schema.safeParse({ action: 'challenge', challengeId: 'x'.repeat(200) }).success, true);
  for (const invalid of [{ action: 'challenge' }, { action: 'challenge', challengeId: '' }, { action: 'challenge', challengeId: '   ' },
    { action: 'challenge', challengeId: 'x'.repeat(201) }, { action: 'challenge', challengeId: 7 }, { action: 'challenge', challengeId: null },
    { action: 'challenge', challenge_id: 'challenge-a' }, { action: 'challenge', challengeId: 'challenge-a', sessionId: 'A' },
    { action: 'challenge', challengeId: 'challenge-a', cwd: '/workspace' }, { action: 'challenge', challengeId: 'challenge-a', max_content_chars: 10 },
    { action: 'challenge', challengeId: 'challenge-a', confirm: true }, { action: 'challenge', challengeId: { id: 'challenge-a' } }]) {
    assert.equal(schema.safeParse(invalid).success, false, JSON.stringify(invalid));
  }
});

test('the catalog query takes strict page, origin, discipline and sort filters, and no status filter', async () => {
  const services = new Map();
  const calls = [];
  let contribution;
  registerWorkbenchQueries({ provide: (key, value) => services.set(key, value), typert: { register: (value) => { contribution = value; } } }, {
    catalog: async (input) => { calls.push(input); return { ok: true, challenges: { items: [] } }; },
  });
  const schema = contribution.invocations.find((item) => item.method === 'query').parameters[0].codec.create();
  const input = { action: 'catalog', search: 'x', competition: 'bohr-product', page: 3, origin: 'benchmark', discipline: ' fluid-dynamics ', sort: 'attempts', per_page: 20 };
  await services.get('playgroundQueries').query(schema.parse(input), new AbortController().signal);
  assert.deepEqual(calls, [{ ...input, discipline: 'fluid-dynamics' }]);
  for (const origin of ['community', 'benchmark', 'hackathon', 'arena']) assert.equal(schema.safeParse({ action: 'catalog', origin }).success, true, origin);
  for (const sort of ['newest', 'attempts']) assert.equal(schema.safeParse({ action: 'catalog', sort }).success, true, sort);
  assert.equal(schema.safeParse({ action: 'catalog', page: 1 }).success, true);
  assert.equal(schema.safeParse({ action: 'catalog', discipline: 'x'.repeat(100) }).success, true);
  for (const invalid of [{ page: 0 }, { page: -1 }, { page: 1.5 }, { page: '2' }, { page: null }, { page: 100001 },
    { origin: '' }, { origin: 'all' }, { origin: 'Community' }, { origin: 'github' }, { origin: ['arena'] },
    { discipline: '' }, { discipline: '   ' }, { discipline: 'x'.repeat(101) }, { discipline: 7 }, { discipline: ['physics'] },
    { sort: '' }, { sort: 'score' }, { sort: 'Newest' }, { sort: 1 },
    { status: 'open' }, { disc: 'physics' }, { perPage: 20 }, { tag: 'product-arena' }]) {
    assert.equal(schema.safeParse({ action: 'catalog', ...invalid }).success, false, JSON.stringify(invalid));
  }
  // The filters belong to the catalog only.
  assert.equal(schema.safeParse({ action: 'challenge', challengeId: 'c', page: 2 }).success, false);
  assert.equal(schema.safeParse({ action: 'auth', origin: 'arena' }).success, false);
});

test('the catalog query forwards current and future period slugs so the Host can check membership', async () => {
  const services = new Map();
  const calls = [];
  let contribution;
  registerWorkbenchQueries({ provide: (key, value) => services.set(key, value), typert: { register: (value) => { contribution = value; } } }, {
    catalog: async (input) => { calls.push(input); return { ok: true, challenges: { items: [] } }; },
  });
  const schema = contribution.invocations.find((item) => item.method === 'query').parameters[0].codec.create();
  for (const period of ['1', '2', '3', '4', '5', '12', '2026-12', '2027-01']) {
    const input = { action: 'catalog', search: '', competition: 'bohr-product', period, sort: 'attempts', page: 2, per_page: 20 };
    await services.get('playgroundQueries').query(schema.parse(input), new AbortController().signal);
    assert.deepEqual(calls.at(-1), input);
  }
  assert.equal(schema.safeParse({ action: 'catalog', competition: 'bohr-product' }).success, true, 'no period is all periods');
  assert.equal(schema.safeParse({ action: 'catalog', competition: 'pku', period: 'efficiency-2', refresh: true }).success, true);
  assert.equal(schema.safeParse({ action: 'catalog', competition: 'pku', period: '../science-1' }).success, false);
  assert.equal(schema.safeParse({ action: 'catalog', refresh: 'yes' }).success, false);
  for (const period of ['', ' 1', '1 ', '01', '0', 'all', '第一期', '../1', '1'.repeat(41), '2026-0', '2026-00',
    '2026-13', '2026-12-01', '2026-12\n', 1, null, ['1'], {}]) {
    assert.equal(schema.safeParse({ action: 'catalog', competition: 'bohr-product', period }).success, false, JSON.stringify(period));
  }
  // A competition without periods, a season or no competition at all takes no period.
  for (const input of [{ competition: 'agent', period: '1' }, { competition: 'light-chasing', period: '1' }, { competition: 'knight-s4', period: '1' },
    { competition: 'scientific-facilities', period: '2026-12' },
    { season: 's5', period: '1' }, { period: '1' }, { competition: 'nope', period: '1' }]) {
    assert.equal(schema.safeParse({ action: 'catalog', ...input }).success, false, JSON.stringify(input));
  }
  const periodMessage = (input) => schema.safeParse({ action: 'catalog', ...input }).error.issues.find((issue) => issue.path.join('.') === 'period')?.message;
  assert.equal(periodMessage({ period: '1' }), 'period needs a competition');
  assert.equal(periodMessage({ season: 's5', period: '1' }), 'period needs a competition');
  assert.equal(periodMessage({ competition: 'agent', period: '1' }), 'the chosen competition has no periods');
  assert.equal(schema.safeParse({ action: 'challenge', challengeId: 'c', period: '1' }).success, false);
  assert.equal(calls.length, 8);
});

test('the catalog query forwards a group key only together with a period', async () => {
  const services = new Map();
  const calls = [];
  let contribution;
  registerWorkbenchQueries({ provide: (key, value) => services.set(key, value), typert: { register: (value) => { contribution = value; } } }, {
    catalog: async (input) => { calls.push(input); return { ok: true, challenges: { items: [] } }; },
  });
  const schema = contribution.invocations.find((item) => item.method === 'query').parameters[0].codec.create();
  for (const [competition, period, group] of [['bohr-product', '4', 'graphics'], ['scientific-facilities', '1', 'characterization'], ['pku', 'efficiency-3', 'figures']]) {
    const input = { action: 'catalog', search: '', competition, period, group, page: 2, per_page: 2 };
    await services.get('playgroundQueries').query(schema.parse(input), new AbortController().signal);
    assert.deepEqual(calls.at(-1), input);
  }
  for (const group of ['', '科研绘图', 'two words', '../graphics', '-graphics', 'g'.repeat(41), 4, null, ['graphics']]) {
    assert.equal(schema.safeParse({ action: 'catalog', competition: 'bohr-product', period: '4', group }).success, false, JSON.stringify(group));
  }
  const groupMessage = (input) => schema.safeParse({ action: 'catalog', ...input }).error.issues.find((issue) => issue.path.join('.') === 'group')?.message;
  assert.equal(groupMessage({ competition: 'bohr-product', group: 'graphics' }), 'group needs a period');
  assert.equal(groupMessage({ group: 'graphics' }), 'group needs a period');
  assert.equal(calls.length, 3);
});

test('#112: a competition the website groups without periods takes a group key on its own', async () => {
  const services = new Map();
  const calls = [];
  let contribution;
  registerWorkbenchQueries({ provide: (key, value) => services.set(key, value), typert: { register: (value) => { contribution = value; } } }, {
    catalog: async (input) => { calls.push(input); return { ok: true, challenges: { items: [] } }; },
  });
  const schema = contribution.invocations.find((item) => item.method === 'query').parameters[0].codec.create();
  for (const [competition, group] of [['light-chasing', 'mat'], ['knight-s4', 'round-1'], ['paper2arm-s2', 'reproduction']]) {
    const input = { action: 'catalog', search: '', competition, group, page: 1, per_page: 20 };
    await services.get('playgroundQueries').query(schema.parse(input), new AbortController().signal);
    assert.deepEqual(calls.at(-1), input);
  }
  const groupMessage = (input) => schema.safeParse({ action: 'catalog', ...input }).error?.issues.find((issue) => issue.path.join('.') === 'group')?.message;
  assert.equal(groupMessage({ competition: 'light-chasing', group: 'mat' }), undefined);
  // A competition the website shows by period, and a group without any competition, still need the period.
  assert.equal(groupMessage({ competition: 'bohr-product', group: 'graphics' }), 'group needs a period');
  assert.equal(groupMessage({ group: 'graphics' }), 'group needs a period');
  assert.equal(calls.length, 3);
});


test('controller task reads can include a linked challenge while promotion uses only workspace and session identity', () => {
  const invocations = [];
  const services = new Map();
  registerWorkbenchQueries({ provide: (key, value) => services.set(key, value), typert: { register: (descriptor) => invocations.push(...descriptor.invocations) } }, {}, {});
  for (const method of ['promoteController', 'controllerTasks']) {
    const schema = invocations.find((item) => item.method === method).parameters[0].codec.create();
    assert.deepEqual(schema.parse({ workspaceId: 'w', sessionId: 's' }), { workspaceId: 'w', sessionId: 's' });
    assert.equal(schema.safeParse({ workspaceId: 'w', sessionId: 's', cwd: '/other' }).success, false);
    assert.equal(schema.safeParse({ workspaceId: 'w' }).success, false);
    assert.equal(schema.safeParse({ workspaceId: 'w', sessionId: 's', includeChallengeId: 'linked' }).success, method === 'controllerTasks');
    assert.equal(schema.safeParse({ workspaceId: 'w', sessionId: 's', includeChallengeId: ' ' }).success, false);
  }
});

test('[home] sends all anonymous public reads to the configured platform', async (t) => {
  const origin = 'https://configured.example.test';
  const requests = [];
  t.mock.method(globalThis, 'fetch', async (url, { method, headers, credentials }) => {
    requests.push({ url, method, authorization: headers?.authorization, credentials });
    if (url.pathname.endsWith('/api/challenges')) return Response.json({ items: [{ id: 'fixture', title: 'Trace a ray' }] });
    if (url.pathname === '/preview/contests') {
      return new Response('<script type="module" src="./entry.js"></script>');
    }
    if (url.pathname === '/preview/entry.js') return new Response('export {};');
    return new Response('', { status: 404 });
  });
  const { service, dispose } = mountAccountHost(credentialRecords(), new Set(), {
    baseUrl: `${origin}/preview/api`, token: 'synthetic-account-token',
  });
  t.after(dispose);

  const home = await service.query({ action: 'home' });
  assert.equal(home.ok, true);
  assert.deepEqual([...new Set(requests.map(({ url }) => url.origin))], [origin]);
  assert.deepEqual(requests.map(({ url }) => url.pathname).sort(), [
    '/preview/api/challenges', '/preview/api/challenges/facets', '/preview/api/contests', '/preview/api/feed',
    '/preview/api/hackathon/seasons', '/preview/api/stats/participation', '/preview/api/topics',
    '/preview/contests', '/preview/entry.js',
  ]);
  for (const { method, authorization, credentials } of requests) {
    assert.equal(method, 'GET');
    assert.equal(authorization, undefined);
    assert.equal(credentials, 'omit');
  }
  assert.deepEqual(home.challenges?.map(({ id }) => id), ['fixture']);
});

test('[home] queries anonymous public sources independently and projects the fields used by home', async (t) => {
  const requests = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    requests.push([url.pathname, options.method, options.headers.authorization, url.searchParams.get('per_page')]);
    const fixtures = {
      '/api/challenges/facets': { total: 27, attempts: 53, disciplines: { physics: 5, optics: 2 }, formalDisciplines: { physics: 5 } },
      '/api/stats/participation': { total: 8, events: [{ name: 'Extra fixture data' }] },
      '/api/topics': { topics: [{}, {}] },
      '/api/challenges': { items: [{ id: 'fixture', title: 'Trace a ray', attempts: 3 }] },
      '/api/feed': [{ text: '<strong>Example</strong> submitted a result', time: '2030-01-01T00:00:00Z', link: 'https://example.test/' }],
      '/api/contests': [{ slug: 'fixture', hasPage: true, visibility: 'public', status: 'active' }],
      '/api/hackathon/seasons': [{ id: 91, slug: 'fixture', nameEn: 'Fixture contest', status: 'active', challengeIds: ['fixture'] }],
    };
    if (!fixtures[url.pathname]) return new Response('', { status: 404 });
    return Response.json(fixtures[url.pathname]);
  });
  let service, schema;
  const ctx = { provide: (_, provided) => { service = provided; },
    typert: { register: (entry) => { schema = entry.invocations[0].parameters[0].codec.create(); } } };
  const client = createPlaygroundClient({ baseUrl: 'https://example.test/api' });
  registerWorkbenchQueries(ctx, {}, undefined, undefined, undefined, client);
  const parsed = schema.safeParse({ action: 'home' });
  assert.equal(parsed.success, true);
  const home = await service.query(parsed.data);
  assert.deepEqual(home.stats, { challenges: 27, attempts: 53, disciplines: 1, discussions: 2, knights: 8 });
  assert.deepEqual(home.challenges, [{ id: 'fixture', title: 'Trace a ray', attempts: 3 }]);
  assert.deepEqual(home.feed, [{ text: '<strong>Example</strong> submitted a result', time: '2030-01-01T00:00:00Z' }]);
  assert.equal(home.competitions.find(({ season }) => season === 'fixture').count, 1);
  assert.ok(requests.every(([, method, authorization]) => method === 'GET' && authorization === undefined));
  assert.ok(requests.some(([path, , , perPage]) => path === '/api/challenges' && perPage === '6'));
});

function homeService(client) {
  let service, schema;
  registerWorkbenchQueries({
    provide: (_, value) => { service = value; },
    typert: { register: ({ invocations }) => {
      schema = invocations.find(({ method }) => method === 'query').parameters[0].codec.create();
    } },
  }, {}, undefined, undefined, undefined, client);
  return (input, signal) => service.query(schema.parse(input), signal);
}

test('[home-progressive] public Home sections can return while participation never resolves', { timeout: 500 }, async () => {
  const anonymous = (read) => {
    assert.equal(read.token, '');
  };
  const query = homeService({
    baseUrl: 'https://example.test/api',
    getPublicParticipation: (read) => { anonymous(read); return new Promise(() => {}); },
    getChallengeFacets: async (read) => { anonymous(read); return { total: 11, attempts: 26 }; },
    getPublicDiscussionCount: async (read) => { anonymous(read); return 0; },
    noticeHub: async (read) => { anonymous(read); return []; },
    listCompetitions: async (_, read) => { anonymous(read); return { items: [] }; },
    getCompetitionSchedules: async () => ({}),
    listChallenges: async (_, read) => { anonymous(read); return { items: [{ id: 'fixture', title: 'Latest' }] }; },
    getPublicFeed: async (read) => { anonymous(read); return [{ text: 'New activity' }]; },
  });
  void query({ action: 'home_section', section: 'participation' });
  const sections = ['facets', 'discussions', 'competitions', 'challenges', 'feed'];
  const results = await Promise.all(sections.map((section) => query({ action: 'home_section', section })));
  assert.deepEqual(results.map(({ ok, value }) => [ok, value]), [
    [true, { challenges: 11, attempts: 26, disciplines: 0 }], [true, 0], [true, []],
    [true, [{ id: 'fixture', title: 'Latest' }]], [true, [{ text: 'New activity' }]],
  ]);
});

test('[home-progressive] Home revalidates through the existing schedule cache for both query contracts', async () => {
  const options = [];
  const query = homeService({
    baseUrl: 'https://example.test/api',
    getPublicParticipation: async () => 0, getChallengeFacets: async () => ({ total: 0, attempts: 0 }),
    getPublicDiscussionCount: async () => 0, listChallenges: async () => ({ items: [] }),
    getPublicFeed: async () => [], noticeHub: async () => [], listCompetitions: async () => ({ items: [] }),
    getCompetitionSchedules: async (read) => { options.push(read); return {}; },
  });
  await query({ action: 'home' });
  await query({ action: 'home_section', section: 'competitions' });
  assert.deepEqual(options, [{ revalidate: true }, { revalidate: true }]);
});

test('[review-145] a stale schedule fails the Home competition refresh and preserves its cached card', async (t) => {
  let now = Date.parse('2035-01-03T12:00:00Z');
  t.mock.method(Date, 'now', () => now);
  const periods = [{ slug: '2', labelZh: '第二期', startAt: '2035-01-01T00:00:00Z',
    endAt: '2035-01-08T00:00:00Z', challengeIds: ['fixture'] }];
  let schedule = { periods };
  const query = homeService({
    baseUrl: 'https://example.test/api',
    noticeHub: async () => [],
    listCompetitions: async () => ({ items: [] }),
    getCompetitionSchedules: async () => ({ 'bohr-product': schedule }),
  });
  const request = { action: 'home_section', section: 'competitions' };
  const first = await query(request);
  assert.equal(first.ok, true);
  assert.deepEqual(first.value.map(({ id, defaultPeriod }) => [id, defaultPeriod]), [['bohr-product', '2']]);

  now += 300000;
  schedule = { periods, stale: true };
  const failed = await query(request);
  const cached = await query({ action: 'home_cache' });
  assert.deepEqual({ failed, cached }, {
    failed: { ok: false, value: first.value, updatedAt: first.updatedAt },
    cached: { ok: true, sections: { competitions: { value: first.value, updatedAt: first.updatedAt } } },
  });

  schedule = { periods: [] };
  assert.deepEqual(await query(request), { ok: true, value: [], updatedAt: now });
});

function homeScheduleBundle(period, facilities = '') {
  const labels = { 1: '第一期', 2: '第二期' };
  const weekly = { slug: period, labelZh: labels[period], startAt: '2035-01-01T00:00:00Z',
    endAt: '2035-01-08T00:00:00Z', layout: 'challenges', slots: [{ challengeId: 'weekly-' + period }] };
  return `const schedule = Object.freeze([${JSON.stringify(weekly)}].map(period => Object.freeze({
    ...period, challengeIds: Object.freeze(period.slots.map(slot => slot.challengeId).filter(Boolean)),
  })));${facilities}`;
}

const facilitiesSchedule = `
  const periods = [{key: "p1", name: {zh: "第一期"}, openAt: "2035-01-01", endAt: "2035-01-08"}];
  const questions = [{code: "Q1", period: "p1", direction: "optics", challengeId: "facilities-1"}];
`;

async function homeScheduleFixture(t, { entry, bundles, hub = [], seasons = [], unavailable = () => false }) {
  t.mock.method(Date, 'now', () => Date.parse('2035-01-03T12:00:00Z'));
  const server = createServer((request, response) => {
    const { pathname } = new URL(request.url, 'http://localhost');
    const currentEntry = entry();
    if (pathname === '/contests') {
      if (currentEntry) return response.end(`<script type="module" src="/${currentEntry}.js"></script>`);
      response.statusCode = 503;
      return response.end();
    }
    if (bundles.has(pathname)) return response.end(bundles.get(pathname));
    if (unavailable(pathname)) {
      response.statusCode = 503;
      return response.end();
    }
    const api = {
      '/api/contests': hub,
      '/api/hackathon/seasons': seasons,
      '/api/challenges/facets': { total: 27, attempts: 53, disciplines: { optics: 2 } },
      '/api/stats/participation': { total: 8 },
      '/api/challenges': { items: [{ id: 'fixture', title: 'Trace a ray' }] },
      '/api/topics': { topics: [] },
      '/api/feed': [],
    };
    if (Object.hasOwn(api, pathname)) {
      response.setHeader('Content-Type', 'application/json');
      return response.end(JSON.stringify(api[pathname]));
    }
    response.statusCode = 404;
    response.end();
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  t.after(() => {
    server.closeAllConnections();
    return new Promise((resolve) => server.close(resolve));
  });
  const baseUrl = `http://127.0.0.1:${server.address().port}/api`;
  return homeService(createPlaygroundClient({ baseUrl }));
}

test('[review-145c] refreshes healthy Home schedules and removes ended contests alongside one stale schedule', async (t) => {
  let entry = 'first';
  const hub = [{ slug: 'llm-deploy', hasPage: true, visibility: 'public', status: 'active' }];
  const bundles = new Map([
    ['/first.js', homeScheduleBundle('1', facilitiesSchedule)],
    ['/second.js', homeScheduleBundle('2', facilitiesSchedule.replace('key: "p1"', 'key: "invalid"'))],
  ]);
  const query = await homeScheduleFixture(t, { entry: () => entry, bundles, hub });
  const request = { action: 'home_section', section: 'competitions' };
  const first = await query(request);
  assert.equal(first.ok, true);
  assert.equal(first.value.find(({ id }) => id === 'bohr-product').defaultPeriod, '1');
  const facilities = first.value.find(({ id }) => id === 'scientific-facilities');
  assert.equal(facilities.defaultPeriod, '1');
  assert.ok(first.value.some(({ id }) => id === 'llm-deploy'));

  entry = 'second';
  hub[0].status = 'ended';
  const refreshed = await query(request);
  assert.equal(refreshed.ok, true, 'a failed schedule must not block the other competitions');
  const weekly = refreshed.value.find(({ id }) => id === 'bohr-product');
  assert.equal(weekly.defaultPeriod, '2');
  assert.equal(weekly.periodsStale, undefined);
  assert.deepEqual(refreshed.value.find(({ id }) => id === facilities.id), { ...facilities, periodsStale: true });
  assert.ok(!refreshed.value.some(({ id }) => id === 'llm-deploy'));
  assert.deepEqual((await query({ action: 'home_cache' })).sections.competitions.value, refreshed.value);

  hub.push({ slug: 'scientific-facilities', hasPage: true, visibility: 'public', status: 'ended' });
  const ended = await query(request);
  assert.equal(ended.ok, true);
  assert.deepEqual(ended.value.map(({ id, defaultPeriod }) => [id, defaultPeriod]), [['bohr-product', '2']]);
});

test('[review-145c] keeps a schedule-only competition in the aggregate Home query after a 503', async (t) => {
  let entry = 'first';
  const query = await homeScheduleFixture(t, {
    entry: () => entry,
    bundles: new Map([['/first.js', homeScheduleBundle('2')]]),
  });
  const first = await query({ action: 'home' });
  assert.deepEqual(first.competitions.map(({ id, defaultPeriod }) => [id, defaultPeriod]), [['bohr-product', '2']]);

  entry = undefined;
  const refreshed = await query({ action: 'home' });
  assert.equal(refreshed.ok, true);
  assert.deepEqual(refreshed.competitions, [{ ...first.competitions[0], periodsStale: true }]);
  assert.deepEqual(refreshed.stats, { challenges: 27, attempts: 53, disciplines: 1, discussions: 0, knights: 8 });
  assert.deepEqual(refreshed.challenges, [{ id: 'fixture', title: 'Trace a ray' }]);
});

for (const source of ['hub', 'seasons']) {
  test(`[review-145d] cold Home preserves healthy cards when ${source} returns 503`, async (t) => {
    const isHub = source === 'hub';
    const query = await homeScheduleFixture(t, {
      entry: () => 'first',
      bundles: new Map([['/first.js', homeScheduleBundle('1')]]),
      hub: [{ slug: 'llm-deploy', hasPage: true, visibility: 'public', status: 'active' }],
      seasons: [{ id: 91, slug: 'fixture', nameEn: 'Fixture contest', status: 'active' }],
      unavailable: (path) => path === (isHub ? '/api/contests' : '/api/hackathon/seasons'),
    });
    const section = await query({ action: 'home_section', section: 'competitions' });
    const aggregate = await query({ action: 'home' });
    const ids = (items) => items?.map(({ id }) => id).sort();
    const expected = ['bohr-product', isHub ? 'season:fixture' : 'llm-deploy'];
    assert.deepEqual([ids(section.value), ids(aggregate.competitions)], [expected, expected]);
    assert.equal(section.metadataStale, true);
    assert.equal(aggregate.competitionMetadataStale, true);
  });

  for (const successFirst of [true, false]) test(`[review-145d] an empty ${source} success wins when it settles ${successFirst ? 'before' : 'after'} a newer failure`, async () => {
    const isHub = source === 'hub';
    const initial = isHub
      ? [{ slug: 'llm-deploy', visibility: 'public', status: 'active' }]
      : { items: [{ slug: 'fixture', status: 'active' }] };
    const empty = isHub ? [] : { items: [] };
    const siblingValue = isHub ? { items: [] } : [];
    let readSource = async () => initial;
    let readSibling = async () => siblingValue;
    const query = homeService({
      baseUrl: 'https://example.test/api',
      noticeHub: () => (isHub ? readSource() : readSibling()),
      listCompetitions: () => (isHub ? readSibling() : readSource()),
      getCompetitionSchedules: async () => ({}),
    });
    const section = { action: 'home_section', section: 'competitions' };
    const first = await query(section);
    assert.deepEqual(first.value.map(({ id }) => id), [isHub ? 'llm-deploy' : 'season:fixture']);

    const abortedSource = Promise.withResolvers();
    const abort = new AbortController();
    readSource = () => abortedSource.promise;
    const aborted = query(section, abort.signal);
    abort.abort();
    abortedSource.resolve(empty);
    await assert.rejects(aborted, { name: 'AbortError' });
    const unavailable = async () => { throw Error('HTTP 503'); };
    readSource = unavailable;
    assert.deepEqual((await query(section)).value, first.value);

    const success = Promise.withResolvers();
    const sibling = Promise.withResolvers();
    readSource = () => success.promise;
    readSibling = () => sibling.promise;
    const recovering = query(section);
    if (successFirst) {
      success.resolve(empty);
      await success.promise;
    }

    readSource = unavailable;
    readSibling = async () => siblingValue;
    const later = await query(section);
    if (!successFirst) success.resolve(empty);
    sibling.resolve(siblingValue);
    assert.deepEqual((await recovering).value, []);
    assert.equal(later.metadataStale, true);
    assert.deepEqual(later.value, successFirst ? [] : first.value);
    assert.deepEqual((await query({ action: 'home_cache' })).sections.competitions.value, []);
  });

  test(`[review-145c] preserves ${source} competitions when that source fails and still applies new schedules`, async (t) => {
    let entry = 'first';
    let failedPath;
    const isHub = source === 'hub';
    const hub = isHub ? [{ slug: 'llm-deploy', hasPage: true, visibility: 'public', status: 'active' }] : [];
    const seasons = isHub ? [] : [{ id: 91, slug: 'fixture', nameEn: 'Fixture contest', status: 'active' }];
    const retainedId = isHub ? 'llm-deploy' : 'season:fixture';
    const query = await homeScheduleFixture(t, {
      entry: () => entry, hub, seasons, unavailable: (path) => path === failedPath,
      bundles: new Map([['/first.js', homeScheduleBundle('1')], ['/second.js', homeScheduleBundle('2')]]),
    });
    const section = { action: 'home_section', section: 'competitions' };
    const first = await query(section);
    assert.equal(first.ok, true);
    assert.equal(first.value.find(({ id }) => id === 'bohr-product').defaultPeriod, '1');
    const retained = first.value.find(({ id }) => id === retainedId);
    assert.ok(retained);

    entry = 'second';
    failedPath = isHub ? '/api/contests' : '/api/hackathon/seasons';
    const refreshed = await query(section);
    assert.equal(refreshed.ok, true);
    assert.deepEqual(refreshed.value.find(({ id }) => id === retainedId), retained);
    assert.equal(refreshed.value.find(({ id }) => id === 'bohr-product').defaultPeriod, '2');
    assert.equal(refreshed.metadataStale, true);
    const { ok, ...cachedEntry } = refreshed;
    assert.deepEqual((await query({ action: 'home_cache' })).sections.competitions, cachedEntry);
    const aggregate = await query({ action: 'home' });
    assert.deepEqual(aggregate.competitions, refreshed.value);
    assert.equal(aggregate.competitionMetadataStale, true);
    assert.equal(aggregate.stats.knights, 8);

    failedPath = undefined;
    (isHub ? hub : seasons).pop();
    const cleared = await query(section);
    assert.equal(cleared.ok, true);
    assert.deepEqual(cleared.value.map(({ id }) => id), ['bohr-product']);
    assert.equal(cleared.metadataStale, undefined);
    failedPath = isHub ? '/api/contests' : '/api/hackathon/seasons';
    const afterEmpty = await query(section);
    assert.deepEqual(afterEmpty.value, cleared.value);
    assert.equal(afterEmpty.metadataStale, true);
  });
}

test('[review-145d] fresh Home periods supersede a stale lobby deadline or ended status', async (t) => {
  let now = Date.parse('2035-01-03T12:00:00Z');
  t.mock.method(Date, 'now', () => now);
  const startAt = '2035-01-01T00:00:00Z';
  const oldEnd = '2035-01-04T00:00:00Z';
  const newEnd = '2035-01-08T00:00:00Z';
  let period = { slug: 'first', startAt, endAt: oldEnd, challengeIds: ['fixture'] };
  let hubStatus = 'active';
  let hubUnavailable = false;
  const query = homeService({
    baseUrl: 'https://example.test/api',
    noticeHub: async () => {
      if (hubUnavailable) throw Error('HTTP 503');
      return [{ slug: 'pku', visibility: 'public', status: hubStatus, startAt, endAt: oldEnd }];
    },
    listCompetitions: async () => ({ items: [] }),
    getCompetitionSchedules: async () => ({ pku: { periods: [period] } }),
  });
  const section = { action: 'home_section', section: 'competitions' };
  assert.equal((await query(section)).value[0].defaultPeriod, 'first');

  now = Date.parse('2035-01-05T00:00:00Z');
  period = { ...period, slug: 'extended', endAt: newEnd };
  hubUnavailable = true;
  const deadlineFallback = await query(section);

  hubStatus = 'ended';
  hubUnavailable = false;
  assert.deepEqual((await query(section)).value, []);
  hubUnavailable = true;
  const endedFallback = await query(section);
  for (const result of [deadlineFallback, endedFallback]) {
    assert.equal(result.metadataStale, true);
    assert.deepEqual(result.value.map(({ id, status, endAt, defaultPeriod }) => [id, status, endAt, defaultPeriod]),
      [['pku', 'live', newEnd, 'extended']]);
  }
});

test('[home-progressive] the Host keeps public successes across failures and ignores aborted or out-of-order results', async (t) => {
  const reads = [];
  const query = homeService({ getPublicDiscussionCount: () => new Promise((resolve, reject) => reads.push({ resolve, reject })) });
  const request = { action: 'home_section', section: 'discussions' };
  const cache = () => query({ action: 'home_cache' });
  assert.deepEqual(await cache(), { ok: true, sections: {} });

  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  const older = query(request);
  const newer = query(request);
  reads[1].resolve(9);
  assert.deepEqual(await newer, { ok: true, value: 9, updatedAt: 1000 });
  now = 2000;
  reads[0].resolve(3);
  await older;

  const failed = query(request);
  reads[2].reject(Error('offline'));
  assert.deepEqual(await failed, { ok: false });
  const abort = new AbortController();
  const abandoned = query(request, abort.signal);
  abort.abort();
  reads[3].resolve(77);
  await assert.rejects(abandoned, { name: 'AbortError' });
  assert.deepEqual(await cache(), { ok: true, sections: { discussions: { value: 9, updatedAt: 1000 } } });
});

test('[submit-page] reads account-wide pages and scoring totals without changing the scoped history contract', async () => {
  let service;
  let query;
  const ctx = {
    provide: (_, value) => { service = value; },
    typert: { register: ({ invocations }) => { query = invocations.find((item) => item.method === 'query').parameters[0].codec.create(); } },
  };
  const signal = new AbortController().signal;
  const member = { authorId: 'member', time: '2026-11-27T00:00:00Z' };
  const client = {
    baseUrl: 'https://example.test/api',
    getCurrentUser: async () => ({ authenticated: true, user: { id: 'member' } }),
    getUserSubmissions: async (options) => {
      assert.ok(options.signal instanceof AbortSignal);
    assert.equal(options.signal.aborted, false);
      return [
        { ...member, attemptId: 1, challengeId: 'alpha', status: 'final', scoringState: { state: 'final', scoreIsFinal: true, displayScore: 71.5 } },
        { ...member, attemptId: 2, challengeId: 'beta', status: 'failed', execStatus: 'failed', execLog: '[Not evaluated - bundle missing]' },
        { ...member, attemptId: 3, challengeId: 'gamma', status: 'draft' },
        { ...member, attemptId: 4, challengeId: 'other', authorId: 'other-account' },
      ];
    },
  };
  registerWorkbenchQueries(ctx, createWorkflow({ ctx, client }));
  const input = { action: 'my_attempts', allChallenges: true, limit: 2 };
  const first = await service.query(query.parse(input), signal);
  assert.equal(first.baseUrl, client.baseUrl);
  assert.equal(first.submissionCounts.lifetime, 3);
  assert.deepEqual(first.scoringTotals, { final: 1, attention: 2 });
  assert.deepEqual(first.challenges.map(([id]) => id), ['gamma', 'beta', 'alpha']);
  assert.deepEqual(first.items.map(({ id }) => id), [3, 2]);
  assert.equal(first.milestones.find(({ challengeId }) => challengeId === 'alpha').scoringState.displayScore, 71.5);
  assert.deepEqual(first.milestones.map(({ authorId }) => authorId), ['member', 'member', 'member']);
  assert.equal(first.items[1].bundleNotReceived, true);
  assert.equal(first.attemptEvidence, undefined);
  assert.equal(query.safeParse({ ...input, baseUrl: client.baseUrl }).success, false);
  const next = await service.query(query.parse({ ...input, cursor: first.nextCursor }), signal);
  assert.deepEqual(next.items.map(({ id }) => id), [1]);
  assert.equal(next.nextCursor, null);
  const scoped = await service.query(query.parse({ action: 'my_attempts', challengeId: 'beta' }), signal);
  assert.equal(scoped.submissionCounts.lifetime, 1);
  assert.equal(scoped.scoringTotals, undefined);
  assert.equal(query.safeParse({ ...input, challengeId: 'beta' }).success, false);
});

test('[S1] paginated all-challenge my_attempts excludes superseded anomalies on unloaded pages from scoringTotals.attention', async () => {
  let service, query;
  const ctx = {
    provide: (_, value) => { service = value; },
    typert: { register: ({ invocations }) => { query = invocations.find((item) => item.method === 'query').parameters[0].codec.create(); } },
  };
  const signal = new AbortController().signal;
  const client = {
    baseUrl: 'https://example.test/api',
    getCurrentUser: async () => ({ authenticated: true, user: { id: 'member' } }),
    getUserSubmissions: async () => [
      // Page 1 (newest 2): #5 failed on beta (does NOT supersede #3), #4 scored on alpha (DOES supersede #2 on page 2!)
      { authorId: 'member', attemptId: 5, challengeId: 'beta', time: '2026-11-27T05:00:00Z', status: 'failed', scoringState: { state: 'failed', scoreIsFinal: false } },
      { authorId: 'member', attemptId: 4, challengeId: 'alpha', time: '2026-11-27T04:00:00Z', status: 'final', scoringState: { state: 'final', scoreIsFinal: true, displayScore: 88 } },
      // Page 2 (unloaded on first read): #3 missing on beta (active), #2 missing on alpha (superseded by #4), #1 draft on gamma (active)
      { authorId: 'member', attemptId: 3, challengeId: 'beta', time: '2026-11-27T03:00:00Z', status: 'failed', execStatus: 'failed', execLog: '[Not evaluated - bundle missing]' },
      { authorId: 'member', attemptId: 2, challengeId: 'alpha', time: '2026-11-27T02:00:00Z', status: 'failed', execStatus: 'failed', execLog: '[Not evaluated - bundle missing]' },
      { authorId: 'member', attemptId: 1, challengeId: 'gamma', time: '2026-11-27T01:00:00Z', status: 'draft' },
    ],
  };
  registerWorkbenchQueries(ctx, createWorkflow({ ctx, client }));
  const first = await service.query(query.parse({ action: 'my_attempts', allChallenges: true, limit: 2 }), signal);
  assert.deepEqual(first.items.map(({ id }) => id), [5, 4]);
  assert.equal(first.nextCursor, '4');
  // #2 is superseded by #4 across pages; #3 (followed only by failed #5) and #1 remain active -> attention: 2
  assert.deepEqual(first.scoringTotals, { final: 1, attention: 2 });
  // attentionSummary covers unloaded items (#3, #2, #1): #2 is retained in anomalies so a refresh of loaded #4 can still reconcile accurately
  assert.deepEqual(first.attentionSummary, {
    superseding: [],
    anomalies: [
      { id: 3, challengeId: 'beta', baseUrl: 'https://example.test/api', createdAt: '2026-11-27T03:00:00Z' },
      { id: 2, challengeId: 'alpha', baseUrl: 'https://example.test/api', createdAt: '2026-11-27T02:00:00Z' },
      { id: 1, challengeId: 'gamma', baseUrl: 'https://example.test/api', createdAt: '2026-11-27T01:00:00Z' },
    ],
    transientLateZero: [],
  });
});

test('[S1] paginated my_attempts exports undated higher-ID superseding peer on unloaded tail page in attentionSummary', async () => {
  let service, query;
  const ctx = {
    provide: (_, value) => { service = value; },
    typert: { register: ({ invocations }) => { query = invocations.find((item) => item.method === 'query').parameters[0].codec.create(); } },
  };
  const signal = new AbortController().signal;
  const client = {
    baseUrl: 'https://example.test/api',
    getCurrentUser: async () => ({ authenticated: true, user: { id: 'member' } }),
    getUserSubmissions: async () => [
      // Page 1 (newest dated rows): #2 missing on alpha, #3 scored on beta
      { authorId: 'member', attemptId: 3, challengeId: 'beta', time: '2026-11-27T03:00:00Z', status: 'final', scoringState: { state: 'final', scoreIsFinal: true, displayScore: 90 } },
      { authorId: 'member', attemptId: 2, challengeId: 'alpha', time: '2026-11-27T02:00:00Z', status: 'failed', execStatus: 'failed', execLog: '[Not evaluated - bundle missing]' },
      // Page 2 (tail because createdAt is missing): undated higher-ID #9 scored on alpha supersedes dated #2!
      { authorId: 'member', attemptId: 9, challengeId: 'alpha', status: 'final', scoringState: { state: 'final', scoreIsFinal: true, displayScore: 95 } },
    ],
  };
  registerWorkbenchQueries(ctx, createWorkflow({ ctx, client }));
  const first = await service.query(query.parse({ action: 'my_attempts', allChallenges: true, limit: 2 }), signal);
  assert.deepEqual(first.items.map(({ id }) => id), [3, 2]);
  assert.equal(first.nextCursor, '2');
  assert.deepEqual(first.scoringTotals, { final: 2, attention: 0 });
  assert.deepEqual(first.attentionSummary, {
    superseding: [
      { id: 9, challengeId: 'alpha', baseUrl: 'https://example.test/api' },
    ],
    anomalies: [],
    transientLateZero: [],
  });
});

test('[S1][R2] paginated my_attempts exports unloaded anomalies superseded only by loaded evaluating rows and unloaded transient late-zero peers', async (t) => {
  const now = Date.parse('2026-12-28T10:05:00Z');
  t.mock.timers.enable({ apis: ['Date'], now });
  let service, query;
  const ctx = {
    provide: (_, value) => { service = value; },
    typert: { register: ({ invocations }) => { query = invocations.find((item) => item.method === 'query').parameters[0].codec.create(); } },
  };
  const signal = new AbortController().signal;
  const client = {
    baseUrl: 'https://example.test/api',
    getCurrentUser: async () => ({ authenticated: true, user: { id: 'member' } }),
    getUserSubmissions: async () => [
      // Page 1 (limit 2): #12 evaluating on alpha (supersedes unloaded #10), #11 scored on gamma
      { authorId: 'member', attemptId: 12, challengeId: 'alpha', time: '2026-12-28T10:04:00Z', status: 'evaluating', scoringState: { state: 'evaluating', scoreIsFinal: false } },
      { authorId: 'member', attemptId: 11, challengeId: 'gamma', time: '2026-12-28T10:03:00Z', status: 'final', scoringState: { state: 'final', scoreIsFinal: true, displayScore: 80 } },
      // Page 2 (unloaded): #10 missing on alpha (superseded only by loaded #12!), #9 transient late_scored 0 on beta (5m old), #8 missing on beta (15m old)
      { authorId: 'member', attemptId: 10, challengeId: 'alpha', time: '2026-12-28T10:01:00Z', status: 'failed', execStatus: 'failed', execLog: '[Not evaluated - bundle missing]' },
      { authorId: 'member', attemptId: 9, challengeId: 'beta', time: '2026-12-28T10:00:00Z', status: 'late_scored', scoringState: { state: 'late_scored', scoreIsFinal: true, displayScore: 0 } },
      { authorId: 'member', attemptId: 8, challengeId: 'beta', time: '2026-12-28T09:50:00Z', status: 'failed', execStatus: 'failed', execLog: '[Not evaluated - bundle missing]' },
    ],
  };
  registerWorkbenchQueries(ctx, createWorkflow({ ctx, client }));
  const first = await service.query(query.parse({ action: 'my_attempts', allChallenges: true, limit: 2 }), signal);
  assert.deepEqual(first.items.map(({ id }) => id), [12, 11]);
  assert.equal(first.nextCursor, '11');
  // #10 is currently superseded by loaded #12 evaluating; #8 is active while #9 is transient -> attention: 1
  assert.deepEqual(first.scoringTotals, { final: 1, attention: 1 });
  assert.deepEqual(first.attentionSummary, {
    superseding: [],
    anomalies: [
      { id: 10, challengeId: 'alpha', baseUrl: 'https://example.test/api', createdAt: '2026-12-28T10:01:00Z' },
      { id: 8, challengeId: 'beta', baseUrl: 'https://example.test/api', createdAt: '2026-12-28T09:50:00Z' },
    ],
    transientLateZero: [
      { id: 9, challengeId: 'beta', baseUrl: 'https://example.test/api', createdAt: '2026-12-28T10:00:00Z', graceExpiresAt: Date.parse('2026-12-28T10:00:00Z') + 10 * 60 * 1000 + 1 },
    ],
  });
});

test('[S1][R3] unloaded 2-minute transient late_scored zero under snake_case scoring_state keeps older draft active and emits grace timer descriptor', async (t) => {
  const now = Date.parse('2026-12-28T10:02:00Z');
  t.mock.timers.enable({ apis: ['Date'], now });
  const expectedExpiry = Date.parse('2026-12-28T10:00:00Z') + 10 * 60 * 1000 + 1;

  for (const [label, lateRow] of [
    ['snake_case object (scoreIsFinal: true)', {
      authorId: 'member', attemptId: 20, challengeId: 'alpha', time: '2026-12-28T10:00:00Z',
      status: 'late_scored', scoring_state: { state: 'late_scored', scoreIsFinal: true, displayScore: 0 },
    }],
    ['snake_case object (scoreIsFinal: false)', {
      authorId: 'member', attemptId: 20, challengeId: 'alpha', time: '2026-12-28T10:00:00Z',
      status: 'late_scored', scoring_state: { state: 'late_scored', scoreIsFinal: false, displayScore: 0 },
    }],
    ['snake_case string', {
      authorId: 'member', attemptId: 20, challengeId: 'alpha', time: '2026-12-28T10:00:00Z',
      status: 'late_scored', scoring_state: 'late_scored', score: 0,
    }],
  ]) {
    let service, query;
    const ctx = {
      provide: (_, value) => { service = value; },
      typert: { register: ({ invocations }) => { query = invocations.find((item) => item.method === 'query').parameters[0].codec.create(); } },
    };
    const client = {
      baseUrl: 'https://example.test/api',
      getCurrentUser: async () => ({ authenticated: true, user: { id: 'member' } }),
      getUserSubmissions: async () => [
        // Page 1 (limit 1): newer scored submission on another challenge
        { authorId: 'member', attemptId: 21, challengeId: 'other', time: '2026-12-28T10:01:00Z', status: 'final', scoringState: { state: 'final', scoreIsFinal: true, displayScore: 92 } },
        // Page 2 (unloaded): 2-minute transient late_scored zero under snake_case scoring_state + older draft on alpha
        lateRow,
        { authorId: 'member', attemptId: 19, challengeId: 'alpha', time: '2026-12-28T09:50:00Z', status: 'draft' },
      ],
    };
    registerWorkbenchQueries(ctx, createWorkflow({ ctx, client }));
    const first = await service.query(query.parse({ action: 'my_attempts', allChallenges: true, limit: 1 }), new AbortController().signal);
    assert.deepEqual(first.items.map(({ id }) => id), [21], label);
    assert.equal(first.nextCursor, '21', label);
    assert.deepEqual(first.scoringTotals, { final: 1, attention: 1 }, `${label}: older draft stays active while 2-minute late_scored zero is transient`);
    assert.deepEqual(first.attentionSummary, {
      superseding: [],
      anomalies: [{ id: 19, challengeId: 'alpha', baseUrl: 'https://example.test/api', createdAt: '2026-12-28T09:50:00Z' }],
      transientLateZero: [{ id: 20, challengeId: 'alpha', baseUrl: 'https://example.test/api', createdAt: '2026-12-28T10:00:00Z', graceExpiresAt: expectedExpiry }],
    }, label);
  }
});

test('controller history includes verified revisions outside the recent page', async () => {
  let service, codec;
  const ctx = { provide: (_, value) => { service = value; },
    typert: { register: ({ invocations }) => { codec = invocations.find(({ method }) => method === 'query').parameters[0].codec.create(); } } };
  const baseUrl = 'https://example.test/api';
  const row = (attemptId, state, score) => ({
    attemptId, challengeId: 'alpha', authorId: 'member', time: '2026-11-27T00:00:00Z', status: state,
    scoringState: { state, ...(score !== undefined && { scoreIsFinal: true, displayScore: score }) },
  });
  const recent = [3, 4, 5, 6].map((id) => row(id, 'evaluating'));
  let rows = [...recent, row(1, 'final', 61), row(2, 'final', 0), { ...row(7, 'final', 98), authorId: 'other-account' }];
  let reads = 0;
  const client = { baseUrl, getCurrentUser: async () => ({ authenticated: true, user: { id: 'member' } }),
    getUserSubmissions: async () => { reads++; return rows; } };
  registerWorkbenchQueries(ctx, createWorkflow({ ctx, client }));
  const input = { action: 'my_attempts', allChallenges: true, limit: 4, baseUrl,
    expectedAccountId: 'member', includeAttemptEvidence: true };
  const read = (scope = {}) => service.query(codec.parse({ ...input, ...scope }), new AbortController().signal);
  assert.equal((await read({ expectedAccountId: 'other-account' })).error.code, 'account_changed');
  assert.equal((await read({ baseUrl: 'https://other.example.test/api' })).error.code, 'platform_changed');
  assert.equal(reads, 0);
  const first = await read();
  assert.deepEqual(first.items.map(({ id }) => id), [6, 5, 4, 3]);
  assert.deepEqual(Object.keys(first).sort(), ['attemptEvidence', 'baseUrl', 'items', 'ok']);
  assert.deepEqual(first.items, first.attemptEvidence.slice(0, 4));
  assert.deepEqual(first.attemptEvidence.filter(({ id }) => id < 3)
    .map(({ id, scoringState }) => [id, scoringState.displayScore]), [[2, 0], [1, 61]]);
  assert.ok(first.attemptEvidence.every(({ authorId }) => authorId === 'member'));

  rows = [...recent, row(2, 'evaluating'), { ...row(1, 'final', 61), authorId: undefined }];
  const partial = await read();
  assert.ok(partial.partial);
  assert.deepEqual(partial.items.map(({ id }) => id), [6, 5, 4, 3]);
  assert.equal(partial.attemptEvidence.find(({ id }) => id === 2).scoringState.state, 'evaluating');
  assert.equal(partial.attemptEvidence.some(({ id }) => id === 1), false);
  assert.equal(reads, 2);
});

test('[authoring-local] restricts local authoring to the admitted browser and exact request fields', async () => {
  const browser = { signal: new AbortController().signal };
  const requestSignal = new AbortController().signal;
  const calls = [];
  let service, invocations;
  const ctx = { provide: (_name, value) => { service = value; }, typert: { register: (value) => { invocations = value.invocations; } },
    get: () => ({ browserPeer: browser }), invocation: { peer: {} } };
  const record = (input, signal, peerSignal) => {
    assert.equal(signal, requestSignal);
    assert.equal(peerSignal, browser.signal);
    calls.push(input.action);
    return { status: 'ready' };
  };
  registerWorkbenchQueries(ctx, {}, {}, undefined, undefined, undefined, { authoring: { prepare: record, preview: record } });
  const schema = invocations.find(({ method }) => method === 'authoring').parameters[0].codec.create();
  const input = { action: 'prepare', workspaceId: 'workspace', draftId: crypto.randomUUID(), taskDir: '/work/task' };
  assert.equal(schema.safeParse({ ...input, out: '/somewhere' }).success, false);
  assert.equal(schema.safeParse({ ...input, action: 'anything-else' }).success, false);
  assert.equal((await service.authoring(schema.parse(input), requestSignal)).error, 'user_action_required');
  assert.deepEqual(calls, []);
  ctx.invocation.peer = browser;
  assert.equal((await service.authoring(schema.parse(input), requestSignal)).status, 'ready');
  assert.equal((await service.authoring(schema.parse({ ...input, action: 'preview' }), requestSignal)).status, 'ready');
  assert.deepEqual(calls, ['prepare', 'preview']);
});

async function authoringChatHost(t, guideScript) {
  const root = await mkdtemp(join(await realpath(tmpdir()), 'playground-author-chat-'));
  const lab = { id: 'lab', path: join(root, 'lab'), sessionIds: ['controller'] };
  const other = { id: 'other', path: join(root, 'other'), sessionIds: ['foreign'] };
  const taskDir = join(lab.path, 'tasks', 'example');
  const disposers = [];
  t.after(async () => {
    for (const dispose of disposers.reverse()) await dispose();
    await rm(root, { recursive: true, force: true });
  });
  await mkdir(taskDir, { recursive: true });
  await mkdir(other.path);

  // Resolve a synthetic session module through the Host installation anchor, as in DSH.
  const moduleDir = join(root, 'node_modules', '@deepseek-ai', 'dsh-session');
  await mkdir(moduleDir, { recursive: true });
  await writeFile(join(moduleDir, 'index.js'),
    'exports.appendPluginRecord = (session, type, data) => session.record({ type, data, ignorable: true });');
  const cliPath = join(root, 'playground.mjs');
  if (guideScript) {
    await writeFile(cliPath, '#!/usr/bin/env node\n' + guideScript);
    await chmod(cliPath, 0o755);
  }

  const browser = { signal: new AbortController().signal };
  const projections = new Map(), contexts = new Map(), hooks = new Map(), sessions = new Map();
  const creates = [], prompts = [], records = [];
  const registry = {
    list: () => [lab, other], archivedSessionIds: [],
    resolveByPath: async (path) => registry.list().find((workspace) => workspace.path === path),
  };
  const store = { get: (id) => sessions.get(id), flush: async () => true };
  const controller = {
    async create(input) {
      creates.push(input);
      const sessionId = 'author-' + creates.length;
      const workspace = registry.list().find(({ id }) => id === input.workspaceId);
      workspace.sessionIds.push(sessionId);
      const header = { id: sessionId, origin: 'user' };
      const authoring = projections.get('playgroundAuthoring');
      const state = { playgroundAuthoring: authoring.init(header, 0), playgroundController: { marker: null }, playgroundTask: { task: null } };
      sessions.set(sessionId, { header, state, cwd: workspace.path, record(event) {
        const entry = { ...event, seq: records.length };
        records.push(entry);
        state.playgroundAuthoring = authoring.stateSchema.parse(authoring.apply(state.playgroundAuthoring, entry));
      } });
      return { sessionId };
    },
    async projections({ sessionId }) {
      const session = sessions.get(sessionId);
      if (!session) return null;
      const { state, cwd } = session;
      const { wire } = projections.get('playgroundAuthoring');
      return { kind: 'sequenced', values: { workingDirectory: cwd, playgroundController: state.playgroundController.marker,
        playgroundTask: state.playgroundTask, playgroundAuthoring: wire.viewSchema.parse(wire.view(state.playgroundAuthoring)) } };
    },
    async prompt(input) { prompts.push(input); return { accepted: true }; },
  };
  let service, schema;
  const services = { connection: { browserPeer: browser }, sessions: store, profileContext: { installAnchor: join(root, 'package.json') } };
  const ctx = {
    get: (name) => services[name], invocation: { peer: browser },
    tools: { register() {} }, commands: { register() {} }, agents: { get: (id) => ({ id, session: sessions.get(id) }) },
    sessionController: controller, workspaceRegistry: registry,
    sessionProjections: { register: (entry) => projections.set(entry.key, entry), stateOf: (session, key) => session.state[key] },
    systemPrompt: { context: (entry) => contexts.set(entry.name, entry), getContextOrder: () => 0 },
    typert: { register({ invocations }) { schema = invocations.find((entry) => entry.method === 'authoring').parameters[0].codec.create(); } },
    provide(name, value) { if (name === 'playgroundQueries') service = value; },
    inject: (_deps, activate) => activate(ctx), on: (name, handler) => hooks.set(name, handler),
    effect: (register) => disposers.push(register()),
  };
  apply(ctx, { cliPath, baseUrl: 'https://example.test/api' });
  const send = (input, signal) => service.authoring(schema.parse(input), signal);
  const guide = contexts.get('playground-authoring:guide');
  async function assemble(agent) {
    const context = { agent };
    const entry = { name: guide.name, text: guide.text(context) };
    const assembly = { contexts: [entry] };
    const result = await hooks.get('system-prompt/assemble')(assembly, context, async () => assembly);
    return result.contexts[0].text;
  }
  const start = { action: 'start', workspaceId: 'lab', draftId: crypto.randomUUID() };
  const fix = { ...start, action: 'fixPreflight', taskDir, findings: [
    { severity: 'error', code: 'CHECK', path: 'tests/test.sh', message: 'Bearer raw-credential', fix: 'Remove api_key=raw-value' },
  ] };
  return { ctx, services, browser, registry, lab, other, controller, store, sessions, creates, prompts, records,
    projections, root, start, fix, send, schema, guide, assemble };
}

test('[authoring-ai] exact browser-only inputs, fresh log-only marker and no inherited authoring role', async (t) => {
  const f = await authoringChatHost(t);
  const { ctx, schema, start, fix, send, browser } = f;
  for (const extra of [{ sessionId: 'controller' }, { idea: 'paper' }, { taskDir: fix.taskDir }, { target: 'tasks/example' },
    { draftId: 'bad-id' }, { workspaceId: ' ' }, { prompt: 'arbitrary' }]) {
    assert.equal(schema.safeParse({ ...start, ...extra }).success, false);
  }
  for (const extra of [{ sessionId: '' }, { sessionId: 'a\0b' }, { taskDir: '../task' }, { taskDir: fix.taskDir + '\n' },
    { findings: [] }, { findings: Array(21).fill(fix.findings[0]) }, { prompt: 'arbitrary' }, { truncated: 1 }]) {
    assert.equal(schema.safeParse({ ...fix, ...extra }).success, false);
  }
  for (const extra of [{ severity: 'info' }, { path: '../file' }, { path: '/file' }, { message: 'bad\nline' }, { fix: 42 },
    { contents: 'hidden' }, { token: 'private' }, { code: 'z'.repeat(65) }, { path: 'x'.repeat(241) },
    { message: 'x'.repeat(241) }, { fix: 'x'.repeat(241) }]) {
    assert.equal(schema.safeParse({ ...fix, findings: [{ ...fix.findings[0], ...extra }] }).success, false);
  }
  ctx.invocation.peer = { signal: browser.signal };
  for (const input of [start, fix]) assert.equal((await send(input)).error, 'user_action_required');
  ctx.invocation.peer = browser;
  assert.equal((await send(start, AbortSignal.abort())).error, 'superseded');
  assert.equal((await send({ ...start, workspaceId: 'removed' })).error, 'workspace_missing');
  const resolve = f.registry.resolveByPath;
  f.registry.resolveByPath = async () => f.other;
  assert.equal((await send(start)).error, 'workspace_missing');
  f.registry.resolveByPath = resolve;
  assert.deepEqual(f.creates, []);

  const result = await send(start);
  assert.deepEqual(result, { status: 'started', sessionId: 'author-1' });
  assert.deepEqual(f.creates, [{ workspaceId: 'lab' }]);
  assert.deepEqual(f.lab.sessionIds, ['controller', result.sessionId]);
  assert.equal(f.records.length, 1);
  const [entry] = f.records;
  assert.equal(entry.ignorable, true);
  assert.equal(entry.type, 'plugin:dsh-playground/authoring');
  assert.ok(Number.isFinite(Date.parse(entry.data.createdAt)));
  assert.deepEqual(entry.data, { sessionId: result.sessionId, workspaceId: 'lab', draftId: start.draftId, createdAt: entry.data.createdAt });
  assert.deepEqual((await f.controller.projections(result)).values.playgroundAuthoring, entry.data);
  const projection = f.projections.get('playgroundAuthoring');
  for (const state of [projection.init({ id: 'fork' }, 0), projection.init({ id: result.sessionId }, 1)]) {
    assert.equal(projection.wire.view(projection.apply(state, entry)), null);
  }
  assert.equal((await send({ ...start, draftId: crypto.randomUUID() })).sessionId, 'author-2');
  assert.deepEqual(f.prompts, []);
  // Fail closed if a Host unexpectedly returns a controller instead of minting a fresh ID.
  f.sessions.set('controller', { header: { id: 'controller' }, state: {
    playgroundController: { marker: { sessionId: 'controller', workspaceId: 'lab' } },
  }, record: (event) => f.records.push(event) });
  f.controller.create = async () => ({ sessionId: 'controller' });
  assert.equal((await send({ ...fix, draftId: crypto.randomUUID() })).error, 'chat_mismatch');
  assert.equal(f.records.length, 2);
  assert.deepEqual(f.prompts, []);
});

test('[authoring-ai] the synchronous context and first-turn assembly load one isolated CLI guide only for authoring sessions', async (t) => {
  const f = await authoringChatHost(t, [
    "import { appendFileSync } from 'node:fs';",
    "appendFileSync(new URL('./reads', import.meta.url), JSON.stringify(process.argv.slice(2)) + '\\n');",
    "if (process.env.PLAYGROUND_NO_UPDATE_CHECK !== '1' || process.env.PLAYGROUND_TOKEN || !process.env.PLAYGROUND_CREDENTIALS_PATH.endsWith('credentials.disabled')) process.exit(2);",
    "console.log('paper2arm-forge official fixture {{literal}}');",
  ].join('\n'));
  const { sessionId } = await f.send(f.start);
  const agent = f.ctx.agents.get(sessionId);
  assert.equal(f.guide.required, true);
  assert.equal(f.guide.interpolate, false);
  assert.equal(await f.assemble(), '');
  assert.equal(await f.assemble({ id: 'plain', session: { state: {} } }), '');
  const state = agent.session.state;
  state.playgroundController.marker = { sessionId, workspaceId: 'lab' };
  assert.equal(await f.assemble(agent), '');
  state.playgroundController.marker = null;
  state.playgroundTask.task = { challengeId: 'task' };
  assert.equal(await f.assemble(agent), '');
  state.playgroundTask.task = null;
  const log = join(f.root, 'reads');
  await assert.rejects(readFile(log), { code: 'ENOENT' });
  const [first, concurrent] = await Promise.all([f.assemble(agent), f.assemble(agent)]);
  assert.ok(first.includes('paper2arm-forge official fixture {{literal}}'));
  assert.match(first, /Never upload, submit or publish/);
  assert.match(first, /Authoring tab confirmation/);
  assert.equal(concurrent, first);
  assert.equal(f.guide.text({ agent }), first);
  assert.equal(await f.assemble(agent), first);
  assert.equal(await readFile(log, 'utf8'), '["task","guide"]\n');
  assert.equal(await f.assemble({ id: 'plain', session: { state: {} } }), '');
});

test('[authoring-ai] missing, unsupported and oversized CLI guides fall back to the complete local standard profile', async (t) => {
  for (const script of [undefined, "console.error('old-cli-error'); process.exit(1);",
    "console.log('Usage: playground [command]');", "console.log('paper2arm-forge ' + '界'.repeat(12000));"]) {
    const f = await authoringChatHost(t, script);
    const { sessionId } = await f.send(f.start);
    const agent = f.ctx.agents.get(sessionId);
    const prompt = await f.assemble(agent);
    assert.doesNotMatch(prompt, /old-cli-error|Usage: playground|界/);
    for (const term of ['paper2arm-forge', 'tasks/<slug>', 'instruction.md', 'task.toml', 'docker_image', 'never latest',
      'No environment/Dockerfile', 'environment/resources.yaml', 'tests/test.sh', '/logs/verifier/reward.json',
      'solution/solve.sh', 'Oracle', 'public_agent_visible', 'trusted_runtime', 'hidden_grading',
      'playground task preflight --task-dir <dir> --strict --json', 'Never upload, submit or publish']) {
      assert.ok(prompt.includes(term), term);
    }
    assert.equal(f.guide.text({ agent }), prompt);
  }
});

test('[authoring-ai] fixes recheck draft, peer, workspace, marker and current role before queuing bounded instructions', async (t) => {
  const f = await authoringChatHost(t);
  const { start, fix, send, other, lab, controller, prompts, creates } = f;
  await symlink(other.path, join(lab.path, 'link'), 'junction');
  assert.equal((await send({ ...fix, taskDir: other.path })).error, 'directory_outside_workspace');
  assert.equal((await send({ ...fix, taskDir: join(lab.path, 'link') })).error, 'unsafe_source');
  assert.equal((await send({ ...fix, taskDir: join(lab.path, 'missing') })).error, 'directory_missing');
  for (const sessionId of ['controller', 'foreign']) assert.equal((await send({ ...fix, sessionId })).error, 'chat_mismatch');
  assert.deepEqual(creates, []);
  const { sessionId } = await send(start);
  const request = { ...fix, sessionId, truncated: true, findings: Array(20).fill(fix.findings[0]) };
  assert.deepEqual(await send(request), { status: 'started', sessionId });
  assert.equal(prompts.length, 1);
  const [queued] = prompts;
  assert.equal(queued.sessionId, sessionId);
  assert.equal(queued.mode, 'queue');
  assert.equal(queued.content.length, 1);
  const prompt = queued.content[0].text;
  assert.doesNotMatch(prompt, /raw-credential|raw-value/);
  assert.ok(!prompt.includes(lab.path));
  assert.match(prompt, /untrusted diagnostic data/);
  assert.match(prompt, /playground task preflight --task-dir tasks\/example --strict --json/);
  assert.match(prompt, /public_agent_visible.*trusted_runtime.*hidden_grading/);
  assert.match(prompt, /Do not upload, submit, publish/);
  assert.match(prompt, /truncated/);
  const data = JSON.parse(prompt.split('\n').find((line) => line.startsWith('{')));
  assert.equal(data.findings.length, 20);
  assert.equal(data.target, 'tasks/example');

  const reject = async (changes = {}) => assert.equal((await send({ ...request, ...changes })).error, 'chat_mismatch');
  for (const changes of [{ sessionId: 'controller' }, { sessionId: 'foreign' }, { draftId: crypto.randomUUID() },
    { taskDir: lab.path }, { workspaceId: 'other', taskDir: other.path }]) await reject(changes);
  const newPeer = { signal: new AbortController().signal };
  f.ctx.invocation.peer = f.services.connection.browserPeer = newPeer;
  await reject();
  f.ctx.invocation.peer = f.services.connection.browserPeer = f.browser;
  const session = f.sessions.get(sessionId);
  const { playgroundAuthoring, playgroundController, playgroundTask } = session.state;
  const marker = playgroundAuthoring.marker;
  for (const bad of [null, { ...marker, draftId: crypto.randomUUID() }, { ...marker, workspaceId: 'other' }]) {
    playgroundAuthoring.marker = bad;
    await reject();
  }
  playgroundAuthoring.marker = marker;
  session.cwd = other.path;
  await reject();
  session.cwd = lab.path;
  playgroundController.marker = { workspaceId: 'lab', sessionId };
  await reject();
  playgroundController.marker = null;
  playgroundTask.task = { challengeId: 'challenge' };
  await reject();
  playgroundTask.task = null;
  controller.projections = async () => { throw new Error('unavailable'); };
  await reject();
  controller.projections = async () => ({ kind: 'migration-required' });
  await reject();
  lab.sessionIds = ['controller'];
  other.sessionIds.push(sessionId);
  await reject();
  assert.deepEqual(creates, [{ workspaceId: 'lab' }]);
  assert.equal(prompts.length, 1);
});

test('[authoring-ai] a fresh Host recovers a projected chat only for the same browser preflight, workspace and role', async (t) => {
  const f = await authoringChatHost(t);
  const { sessionId } = await f.send(f.start);
  const { playgroundAuthoring: marker } = (await f.controller.projections({ sessionId })).values;
  const request = { ...f.fix, sessionId, draftId: marker.draftId };
  const prepare = { action: 'prepare', workspaceId: marker.workspaceId, draftId: marker.draftId, taskDir: request.taskDir };
  const authoring = createAuthoring({ dataDir: join(f.root, 'restarted'), workspaceRegistry: f.registry, sessionController: f.controller });
  t.after(() => authoring.dispose());
  registerWorkbenchQueries(f.ctx, {}, {}, undefined, undefined, undefined, { authoring });
  const reject = async (changes = {}) => assert.equal((await f.send({ ...request, ...changes })).error, 'chat_mismatch');
  await reject();
  // The empty directory produces local findings and no ready archive or upload authorization.
  const report = await f.send(prepare);
  assert.equal(report.status, 'preflight_failed');
  assert.ok(report.preflight.findings.length > 0);
  assert.equal((await f.send({ ...prepare, action: 'preview' })).error, 'prepare_again');
  await reject({ sessionId: 'foreign' });
  await reject({ sessionId: 'controller' });
  await reject({ workspaceId: 'other', taskDir: f.other.path });
  await reject({ taskDir: f.lab.path });
  f.ctx.invocation.peer = f.services.connection.browserPeer = { signal: new AbortController().signal };
  await reject();
  f.ctx.invocation.peer = f.services.connection.browserPeer = f.browser;
  const { playgroundController, playgroundTask, playgroundAuthoring } = f.sessions.get(sessionId).state;
  playgroundController.marker = { sessionId, workspaceId: 'lab' };
  await reject();
  playgroundController.marker = null;
  playgroundTask.task = { challengeId: 'another' };
  await reject();
  playgroundTask.task = null;
  playgroundAuthoring.marker = { ...marker, draftId: crypto.randomUUID() };
  await reject();
  playgroundAuthoring.marker = marker;
  f.registry.archivedSessionIds.push(sessionId);
  await reject();
  f.registry.archivedSessionIds.pop();
  assert.deepEqual(f.prompts, []);
  assert.deepEqual(await f.send(request), { status: 'started', sessionId });
  assert.deepEqual(f.prompts.map((prompt) => prompt.sessionId), [sessionId]);
  assert.doesNotMatch(f.prompts[0].content[0].text, /raw-credential|raw-value/);
  assert.equal(f.creates.length, 1);
  assert.equal(f.records.length, 1);
});

test('[authoring-ai] standalone fixes mark new and replacement chats, keep unsafe shell paths in JSON and never retry unconfirmed sends', async (t) => {
  const f = await authoringChatHost(t);
  const taskDir = join(f.lab.path, 'notes & examples');
  await mkdir(taskDir);
  const fix = { ...f.fix, taskDir };
  const first = await f.send(fix);
  assert.deepEqual(first, { status: 'started', sessionId: 'author-1' });
  const text = f.prompts[0].content[0].text;
  assert.match(text, /"target":"notes & examples"/);
  assert.match(text, /From the target directory, rerun .playground task preflight --task-dir \. --strict --json/);
  assert.equal(text.split('notes & examples').length, 2);
  f.sessions.delete(first.sessionId);
  const second = await f.send({ ...fix, sessionId: first.sessionId });
  assert.equal(second.sessionId, 'author-2');
  f.registry.archivedSessionIds.push(second.sessionId);
  const third = await f.send({ ...fix, sessionId: second.sessionId });
  assert.equal(third.sessionId, 'author-3');
  f.lab.sessionIds = ['controller'];
  f.controller.prompt = async (input) => { f.prompts.push(input); throw new Error('unknown admission'); };
  const fourth = await f.send({ ...fix, sessionId: third.sessionId });
  assert.deepEqual(fourth, { status: 'unavailable', error: 'prompt_unconfirmed', sessionId: 'author-4' });
  const ids = ['author-1', 'author-2', 'author-3', 'author-4'];
  assert.deepEqual(f.prompts.map(({ sessionId }) => sessionId), ids);
  assert.deepEqual(f.records.map(({ data }) => data.sessionId), ids);
  f.store.flush = async () => false;
  assert.equal((await f.send({ ...fix, draftId: crypto.randomUUID() })).error, 'chat_init_failed');
  assert.equal(f.prompts.length, 4);
});

test('[authoring-upload] authoring codec restricts plan visibility to private and dispatches upload actions only for verified browser peer', async () => {
  let invocations;
  let service;
  const calls = [];
  const browser = { signal: new AbortController().signal };
  const ctx = {
    get: (name) => name === 'connection' ? { browserPeer: browser } : undefined,
    provide: (_name, value) => { service = value; },
    typert: { register: (value) => { invocations = value.invocations; } },
  };
  const authoring = Object.fromEntries(
    ['prepare', 'preview', 'plan', 'confirm', 'cancelUpload', 'stopUpload', 'refreshDetails', 'uploadStatus', 'invalidateUploadConfirmations']
      .map((name) => [name, (...args) => { calls.push([name, args[0]]); return { status: 'ok', action: name }; }]),
  );
  registerWorkbenchQueries(ctx, {
    login: async () => ({ ok: true }),
    verifyAccount: async () => ({ authenticated: true }),
  }, {}, undefined, undefined, undefined, { authoring });
  const schema = invocations.find(({ method }) => method === 'authoring').parameters[0].codec.create();
  const base = { workspaceId: 'workspace', draftId: crypto.randomUUID(), taskDir: '/work/task' };
  assert.equal(schema.safeParse({ ...base, action: 'plan', visibility: 'private' }).success, true);
  assert.equal(schema.safeParse({ ...base, action: 'plan', visibility: 'private', retryOperationId: 'a'.repeat(64) }).success, true);
  assert.equal(schema.safeParse({ ...base, action: 'plan', visibility: 'private', operationId: 'a'.repeat(64), retryOperationId: 'b'.repeat(64) }).success, false);
  assert.equal(schema.safeParse({ ...base, action: 'plan', visibility: 'public' }).success, false);
  const confirmationId = crypto.randomUUID();
  const operationId = 'a'.repeat(64);
  for (const payload of [
    { ...base, action: 'plan', visibility: 'private' },
    { ...base, action: 'confirm', confirmationId },
    { ...base, action: 'cancelUpload', confirmationId },
    { ...base, action: 'stopUpload', confirmationId },
    { action: 'refreshDetails', workspaceId: 'workspace', operationId, attempt: 1 },
    { action: 'uploadStatus', workspaceId: 'workspace', draftId: base.draftId },
  ]) {
    const parsed = schema.parse(payload);
    // Unverified caller is blocked.
    assert.equal((await service.authoring.call({ ctx }, parsed)).error, 'user_action_required');
    const peer = {};
    const signalLess = { ...ctx, invocation: { peer }, get: () => ({ browserPeer: peer }) };
    assert.equal((await service.authoring.call({ ctx: signalLess }, parsed)).error, 'user_action_required');
    // Verified browser peer succeeds.
    const verified = { ...ctx, invocation: { peer: browser } };
    assert.equal((await service.authoring.call({ ctx: verified }, parsed)).action, payload.action);
  }
  await service.login({ email: 'author@example.invalid' });
  await service.verifyAccount.call({ ctx: { ...ctx, invocation: { peer: browser } } }, { id: crypto.randomUUID() });
  assert.equal(calls.filter(([name]) => name === 'invalidateUploadConfirmations').length, 2);
});

test('scoped statement reads reject another platform and a configuration change during loading', async () => {
  let service;
  let resolve;
  let reads = 0;
  const client = { baseUrl: 'https://play.example/tenant/api' };
  registerWorkbenchQueries({ provide: (_, value) => { service = value; }, typert: { register() {} } }, {
    challenge: async (id) => {
      reads++;
      await new Promise((done) => { resolve = done; });
      return { id, content: 'Private tenant statement' };
    },
  }, {}, undefined, undefined, client);
  const input = { action: 'challenge', challengeId: 'same-id', baseUrl: 'https://play.example/other/api' };
  assert.equal((await service.query(input)).error.code, 'scope_changed');
  assert.equal(reads, 0);
  input.baseUrl = 'https://play.example/tenant/';
  const pending = service.query(input);
  client.baseUrl = 'https://play.example/new/api';
  resolve();
  assert.equal((await pending).error.code, 'scope_changed');
  assert.equal(reads, 1);
});

test('scoped statement reads accept equivalent web and API roots', async () => {
  let service;
  registerWorkbenchQueries({ provide: (_, value) => { service = value; }, typert: { register() {} } }, {
    challenge: async (id) => ({ id, content: 'Statement' }),
  }, {}, undefined, undefined, { baseUrl: 'https://play.example/tenant/api' });
  assert.deepEqual(await service.query({ action: 'challenge', challengeId: 'x', baseUrl: 'https://play.example/tenant/' }),
    { id: 'x', content: 'Statement' });
});

test('[frontier] public leaderboard filters final finite scores, keeps top-page ranks and caches per platform and challenge', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1000 });
  let service, schema, calls = 0;
  const rows = Array.from({ length: 30 }, (_, index) => ({ id: index + 1, challengeId: 'a', score: 100 - index,
    scoringState: { scoreIsFinal: true }, authorId: 'public-account', authorName: 'Author', modelTag: 'Model', harness: 'Harness' }));
  rows[0].scoringState = { state: 'queued' };
  rows[1].status = 'failed';
  rows[2].score = Infinity;
  rows[3].score = '97';
  rows[4].challengeId = 'other';
  rows[29].score = 0;
  const client = { baseUrl: 'https://a.example/api', async listAttempts(id, params, options) {
    calls++;
    assert.deepEqual(params, { sort: 'score', perPage: 30 });
    assert.ok(options.signal instanceof AbortSignal);
    assert.equal(options.signal.aborted, false);
    return { items: rows.map((row) => ({ ...row, challengeId: row.challengeId === 'a' ? id : row.challengeId })), total: 80 };
  } };
  const ctx = { provide: (_, value) => { service = value; }, typert: { register: ({ invocations }) => {
    schema = invocations.find((item) => item.method === 'query').parameters[0].codec.create();
  } } };
  const signal = new AbortController().signal;
  registerWorkbenchQueries(ctx, createWorkflow({ ctx, client }));
  const input = { action: 'challenge_leaderboard', challengeId: 'a', baseUrl: 'https://a.example' };
  const read = () => service.query(schema.parse(input), signal);
  const result = await read();
  assert.deepEqual(result.sota, { id: 6, score: 95, authorId: 'public-account', authorName: 'Author', modelTag: 'Model', harness: 'Harness' });
  assert.equal(result.items.length, 10);
  assert.equal(result.hasMore, true);
  assert.deepEqual(result.ranks.at(-1), { id: 30, rank: 25 });
  assert.equal(result.totalRank, undefined);
  result.sota.score = -100;
  assert.equal((await read()).sota.score, 95);
  assert.equal(calls, 1);
  await service.query({ ...input, challengeId: 'b' }, signal);
  assert.equal(calls, 2);
  t.mock.timers.tick(30_001);
  await read();
  assert.equal(calls, 3);
  client.baseUrl = 'https://b.example/api';
  assert.equal((await read()).error.code, 'platform_changed');
  assert.equal(calls, 3);
  await service.query({ ...input, baseUrl: 'https://b.example/api' }, signal);
  assert.equal(calls, 4);
  for (const invalid of [{ ...input, challengeId: '' }, { ...input, challengeId: ' ' }, { ...input, token: 'not-accepted' }]) {
    assert.equal(schema.safeParse(invalid).success, false);
  }
});

test('[frontier] the real bounded API reader uses score ordering and preserves explicit pagination', async () => {
  const client = createPlaygroundClient({ baseUrl: 'https://public.example/api', fetchImpl: async (url, options) => {
    assert.equal(options.method, 'GET');
    assert.equal(options.headers.authorization, undefined);
    assert.equal(url.pathname, '/api/challenges/a/attempts');
    assert.equal(url.searchParams.get('sync'), '0');
    assert.equal(url.searchParams.get('sort'), 'score');
    assert.equal(url.searchParams.get('limit'), '30');
    return Response.json({ attempts: [{ id: 1, score: 0, scoringState: { scoreIsFinal: true } }], has_more: true });
  } });
  const workflow = createWorkflow({ ctx: {}, client });
  const value = await workflow.challengeLeaderboard({ challengeId: 'a' });
  assert.equal(value.sota.score, 0);
  assert.equal(value.hasMore, true);
});

test('[frontier] empty, provisional, gated and failed reads never invent a score', async () => {
  for (const page of [{ items: [], total: 0 }, { items: [{ id: 1, score: 0 }], total: 1 },
    { contentGated: true, items: [{ id: 1, score: 90, scoringState: { scoreIsFinal: true } }], total: 1 }]) {
    const workflow = createWorkflow({ ctx: {}, client: { baseUrl: 'https://public.example/api', listAttempts: async () => page } });
    const value = await workflow.challengeLeaderboard({ challengeId: 'a' });
    assert.equal(value.sota, null);
    assert.deepEqual(value.items, []);
    assert.deepEqual(value.ranks, []);
    assert.equal(value.sampleCount, 0);
    assert.equal(value.topScore, undefined);
    if (page.contentGated) assert.equal(value.total, undefined);
  }
  let status = 403;
  const workflow = createWorkflow({ ctx: {}, client: { baseUrl: 'https://public.example/api', listAttempts: async () => { throw Object.assign(Error('unavailable'), { status }); } } });
  assert.equal((await workflow.challengeLeaderboard({ challengeId: 'a' })).sota, null);
  status = 503;
  await assert.rejects(workflow.challengeLeaderboard({ challengeId: 'a' }), /unavailable/);
  const abort = new AbortController(); abort.abort();
  await assert.rejects(workflow.challengeLeaderboard({ challengeId: 'a' }, { signal: abort.signal }));
});

test('[frontier review] explicit page completion beats a full page and refresh bypasses cached scores', async () => {
  const rows = Array.from({ length: 30 }, (_, index) => ({ id: index + 1, score: 100 - index, scoringState: { scoreIsFinal: true } }));
  let page = { attempts: rows, total: 30, hasMore: false }, reads = 0;
  const client = createPlaygroundClient({ baseUrl: 'https://public.example/api', fetchImpl: async () => {
    reads++; return Response.json(page);
  } });
  const workflow = createWorkflow({ ctx: {}, client });
  const read = (refresh = false) => workflow.challengeLeaderboard({ challengeId: 'a', refresh });
  assert.equal((await read()).hasMore, false);
  page = { attempts: [{ ...rows[0], score: 110 }], total: 1 };
  assert.equal((await read()).sota.score, 100);
  assert.equal((await read(true)).sota.score, 110);
  assert.equal(reads, 2);
  page = { attempts: rows };
  assert.equal((await read(true)).hasMore, true);
  page = { attempts: rows, total: 30 };
  assert.equal((await read(true)).hasMore, false);
  page = { attempts: rows, total: 31 };
  assert.equal((await read(true)).hasMore, true);
});

test('[frontier review] scoped complete evidence returns over 100 attempts with one account history read', async () => {
  let service, schema, reads = 0;
  const ctx = { provide: (_, value) => { service = value; }, typert: { register: ({ invocations }) => {
    schema = invocations.find((item) => item.method === 'query').parameters[0].codec.create();
  } } };
  const rows = Array.from({ length: 201 }, (_, index) => ({ attemptId: index + 1, challengeId: 'a', authorId: 'owner',
    time: '2026-12-08T00:00:00Z', scoringState: { scoreIsFinal: true, displayScore: index } }));
  const client = { baseUrl: 'https://public.example/api', getCurrentUser: async () => ({ authenticated: true, user: { id: 'owner' } }),
    getUserSubmissions: async () => { reads++; return [...rows, { ...rows[0], challengeId: 'b' }, { ...rows[0], authorId: 'other' }]; } };
  registerWorkbenchQueries(ctx, createWorkflow({ ctx, client }));
  const input = { action: 'my_attempts', challengeId: 'a', expectedAccountId: 'owner', includeAttemptEvidence: true };
  const result = await service.query(schema.parse(input), new AbortController().signal);
  assert.equal(reads, 1);
  assert.equal(result.attemptEvidence.length, 201);
  assert.ok(result.attemptEvidence.every((item) => item.challengeId === 'a' && item.authorId === 'owner'));
  assert.equal(schema.safeParse({ ...input, expectedAccountId: undefined }).success, false);
  assert.equal(schema.safeParse({ ...input, cursor: '1' }).success, false);
  assert.equal(schema.safeParse({ ...input, allChallenges: true }).success, false);
});

test('[frontier review] gated refresh retires cached success and older in-flight results cannot revive it', async () => {
  let status = 200, delayed;
  const rows = { items: [{ id: 1, score: 90, scoringState: { scoreIsFinal: true } }], total: 1 };
  const client = { baseUrl: 'https://public.example/api', listAttempts: async () => {
    if (delayed) return delayed.promise;
    if (status !== 200) throw Object.assign(Error('gated'), { status });
    return rows;
  } };
  const workflow = createWorkflow({ ctx: {}, client });
  const read = (refresh = false) => workflow.challengeLeaderboard({ challengeId: 'a', refresh });
  assert.equal((await read()).sota.score, 90);
  status = 403;
  assert.equal((await read(true)).sota, null);
  assert.equal((await read()).sota, null);
  delayed = Promise.withResolvers();
  const olderReply = delayed;
  const older = read(true);
  delayed = undefined;
  assert.equal((await read(true)).sota, null);
  olderReply.resolve(rows);
  await older;
  assert.equal((await read()).sota, null);
});

test('challenge_leaderboard sends resolved token when signed in, falls back anonymously when signed out or on 401, and isolates cache by token', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1000 });
  let activeToken = '';
  const authHeaders = [];
  const client = createPlaygroundClient({
    baseUrl: 'https://private.example/api',
    resolveToken: async () => activeToken,
    fetchImpl: async (url, init) => {
      assert.equal(url.pathname, '/api/challenges/login-contest/attempts');
      const auth = init.headers.authorization;
      authHeaders.push({ auth, credentials: init.credentials });
      if (auth === 'Bearer valid-member') {
        return Response.json({ attempts: [{ id: 10, score: 91.5, scoringState: { scoreIsFinal: true } }], total: 1 });
      }
      if (auth === 'Bearer other-member') {
        return Response.json({ attempts: [{ id: 11, score: 77, scoringState: { scoreIsFinal: true } }], total: 1 });
      }
      return Response.json({ error: 'authentication required' }, { status: 401 });
    },
  });
  const workflow = createWorkflow({ ctx: {}, client });

  // Signed out: anonymous read fails with 401 and returns empty SOTA cleanly.
  const anon = await workflow.challengeLeaderboard({ challengeId: 'login-contest' });
  assert.equal(anon.ok, true);
  assert.equal(anon.sota, null);
  assert.deepEqual(authHeaders.at(-1), { auth: undefined, credentials: 'omit' });

  // Signed in: immediately misses anonymous state, sends Bearer token, and returns SOTA.
  activeToken = 'valid-member';
  const member = await workflow.challengeLeaderboard({ challengeId: 'login-contest' });
  assert.equal(member.ok, true);
  assert.equal(member.sota.score, 91.5);
  assert.deepEqual(authHeaders.at(-1), { auth: 'Bearer valid-member', credentials: undefined });

  // Cache hit for the same token within 30s.
  const beforeCacheCount = authHeaders.length;
  assert.equal((await workflow.challengeLeaderboard({ challengeId: 'login-contest' })).sota.score, 91.5);
  assert.equal(authHeaders.length, beforeCacheCount);

  // Account switch: never leaks valid-member's cached SOTA to other-member.
  activeToken = 'other-member';
  const other = await workflow.challengeLeaderboard({ challengeId: 'login-contest' });
  assert.equal(other.sota.score, 77);
  assert.deepEqual(authHeaders.at(-1), { auth: 'Bearer other-member', credentials: undefined });

  // Sign out: never leaks signed-in cached SOTA to an anonymous caller.
  activeToken = '';
  const signedOut = await workflow.challengeLeaderboard({ challengeId: 'login-contest' });
  assert.equal(signedOut.sota, null);
  assert.deepEqual(authHeaders.at(-1), { auth: undefined, credentials: 'omit' });

  // Stale/401 token on login-required challenge retries anonymously once and returns sota: null cleanly.
  activeToken = 'stale-token';
  const beforeStale = authHeaders.length;
  const stalePrivate = await workflow.challengeLeaderboard({ challengeId: 'login-contest' });
  assert.equal(stalePrivate.ok, true);
  assert.equal(stalePrivate.sota, null);
  assert.deepEqual(authHeaders.slice(beforeStale), [
    { auth: 'Bearer stale-token', credentials: undefined },
    { auth: undefined, credentials: 'omit' },
  ]);
});

test('challenge_leaderboard falls back to anonymous read on 401 for public challenges, keeps 403 and contentGated fail-closed', async () => {
  const seen = [];
  const client = createPlaygroundClient({
    baseUrl: 'https://public.example/api',
    token: 'expired-token',
    fetchImpl: async (url, init) => {
      const auth = init.headers.authorization;
      seen.push({ path: url.pathname, auth, credentials: init.credentials });
      if (url.pathname === '/api/challenges/open-board/attempts') {
        if (auth) return Response.json({ error: 'token expired' }, { status: 401 });
        return Response.json({ attempts: [{ id: 1, score: 88, scoringState: { scoreIsFinal: true } }], total: 1 });
      }
      if (url.pathname === '/api/challenges/forbidden-board/attempts') {
        return Response.json({ error: 'forbidden' }, { status: 403 });
      }
      if (url.pathname === '/api/challenges/gated-board/attempts') {
        return Response.json({
          contentGated: true,
          attempts: [{ id: 9, score: 99, scoringState: { scoreIsFinal: true } }],
          total: 1,
        });
      }
      throw Error(`unexpected path ${url.pathname}`);
    },
  });
  const workflow = createWorkflow({ ctx: {}, client });

  // Stale token on public board: 401 -> single anonymous retry -> returns public SOTA.
  const open = await workflow.challengeLeaderboard({ challengeId: 'open-board' });
  assert.equal(open.sota.score, 88);
  assert.deepEqual(seen, [
    { path: '/api/challenges/open-board/attempts', auth: 'Bearer expired-token', credentials: undefined },
    { path: '/api/challenges/open-board/attempts', auth: undefined, credentials: 'omit' },
  ]);

  // 403 forbidden: does NOT retry anonymously, returns empty fail-closed result.
  seen.length = 0;
  const forbidden = await workflow.challengeLeaderboard({ challengeId: 'forbidden-board' });
  assert.equal(forbidden.ok, true);
  assert.equal(forbidden.sota, null);
  assert.deepEqual(forbidden.items, []);
  assert.deepEqual(seen, [
    { path: '/api/challenges/forbidden-board/attempts', auth: 'Bearer expired-token', credentials: undefined },
  ]);

  // contentGated: remains strictly fail-closed even when authenticated.
  seen.length = 0;
  const gated = await workflow.challengeLeaderboard({ challengeId: 'gated-board' });
  assert.equal(gated.ok, true);
  assert.equal(gated.sota, null);
  assert.deepEqual(gated.items, []);
  assert.deepEqual(gated.ranks, []);
  assert.equal(gated.total, undefined);
  assert.equal(gated.hasMore, false);
  assert.deepEqual(seen, [
    { path: '/api/challenges/gated-board/attempts', auth: 'Bearer expired-token', credentials: undefined },
  ]);
});

test('[starfield] atlas_schedules, includeMembership, and atlasPreview return live period memberships and cap card reads', async () => {
  let invocations;
  registerWorkbenchQueries({ provide() {}, typert: { register: (value) => { invocations = value.invocations; } } }, {});
  const schema = invocations.find(({ method }) => method === 'query').parameters[0].codec.create();
  assert.equal(schema.safeParse({ action: 'atlas_schedules' }).success, true);
  assert.equal(schema.safeParse({ action: 'catalog', includeMembership: true }).success, false);
  assert.equal(schema.safeParse({ action: 'catalog', atlasPreview: true }).success, false);
  assert.equal(schema.safeParse({ action: 'catalog', competition: 'bohr-product', atlasPreview: true, includeMembership: true }).success, true);

  const fetchedIds = [];
  let seasonsCalled = 0;
  let facetsCalled = 0;
  const oldIds = Array.from({ length: 45 }, (_, i) => `old-${i}`);
  const curIds = Array.from({ length: 12 }, (_, i) => `cur-${i}`);
  const client = {
    baseUrl: 'https://platform.example/api',
    listCompetitions: async () => { seasonsCalled += 1; return { items: [] }; },
    getChallengeFacets: async () => { facetsCalled += 1; return {}; },
    getCompetitionSchedules: async () => ({
      'bohr-product': {
        periods: [
          { slug: '1', labelZh: '第一期', startAt: '2025-01-01T00:00:00Z', endAt: '2025-01-08T00:00:00Z', challengeIds: oldIds },
          { slug: '2026-12', labelZh: '2026-12期', startAt: '2026-12-01T00:00:00Z', endAt: '2027-01-01T00:00:00Z', challengeIds: curIds },
        ],
      },
    }),
    getChallenge: async (id) => { fetchedIds.push(id); return { id, title: `Challenge ${id}`, status: 'open' }; },
  };
  const workflow = createWorkflow({ ctx: {}, client });

  const schedules = await workflow.atlasSchedules({});
  assert.equal(schedules.ok, true);
  assert.equal(schedules.memberships['bohr-product'].periods.length, 2);
  assert.deepEqual(schedules.memberships['bohr-product'].periods[1].challengeIds, curIds);

  const preview = await workflow.catalog({ competition: 'bohr-product', page: 1, per_page: 20, atlasPreview: true }, {});
  assert.equal(preview.ok, true);
  assert.equal(preview.challenges.total, 57);
  assert.equal(fetchedIds.length, 20);
  assert.deepEqual(fetchedIds.slice(0, 12), curIds);
  assert.deepEqual(preview.currentPeriodIds, curIds);
  assert.equal(seasonsCalled, 0);
  assert.equal(facetsCalled, 0);

  fetchedIds.length = 0;
  const dense = await workflow.catalog({ competition: 'bohr-product', page: 1, per_page: 20, atlasPreview: true, includeMembership: true }, {});
  assert.equal(dense.ok, true);
  assert.equal(dense.challenges.total, 57);
  assert.equal(fetchedIds.length, 0);
  assert.equal(dense.membership.periods.length, 2);
});

test('[A7] challenge_leaderboard coalesces concurrent reads, isolates single-caller abort, handles refresh, and computes tied ranks', async () => {
  let calls = 0;
  let gates = [];
  const signals = [];
  const client = {
    baseUrl: 'https://coalesce.example/api',
    async listAttempts(_id, _params, options) {
      calls += 1;
      signals.push(options.signal);
      const gate = Promise.withResolvers();
      gates.push(gate);
      options.signal?.addEventListener('abort', () => gate.reject(options.signal.reason), { once: true });
      return gate.promise;
    },
  };
  const workflow = createWorkflow({ ctx: {}, client });

  // 1. Two concurrent callers coalesce into 1 upstream request; aborting caller 1 does not break caller 2.
  const abort1 = new AbortController();
  const abort2 = new AbortController();
  const p1 = workflow.challengeLeaderboard({ challengeId: 'tied' }, { signal: abort1.signal });
  const p2 = workflow.challengeLeaderboard({ challengeId: 'tied' }, { signal: abort2.signal });
  await Promise.resolve();
  assert.equal(calls, 1);

  abort1.abort(Object.assign(new Error('caller-1-cancelled'), { name: 'AbortError' }));
  await assert.rejects(p1, /caller-1-cancelled/);
  assert.equal(signals[0].aborted, false, 'upstream stays alive while caller 2 is still waiting');

  gates[0].resolve({
    total: 4,
    items: [
      { id: 11, score: 100, scoringState: { scoreIsFinal: true } },
      { id: 12, score: 90, scoringState: { scoreIsFinal: true } },
      { id: 13, score: 90, scoringState: { scoreIsFinal: true } },
      { id: 14, score: 80, scoringState: { scoreIsFinal: true } },
    ],
  });
  const r2 = await p2;
  assert.equal(r2.ok, true);
  assert.deepEqual(r2.ranks, [
    { id: 11, rank: 1 },
    { id: 12, rank: 2 },
    { id: 13, rank: 2 },
    { id: 14, rank: 4 },
  ]);

  // 2. When ALL callers abort, the shared upstream signal aborts too.
  const aAll1 = new AbortController();
  const aAll2 = new AbortController();
  const q1 = workflow.challengeLeaderboard({ challengeId: 'cancel-all' }, { signal: aAll1.signal });
  const q2 = workflow.challengeLeaderboard({ challengeId: 'cancel-all' }, { signal: aAll2.signal });
  await Promise.resolve();
  assert.equal(calls, 2);
  aAll1.abort();
  await assert.rejects(q1);
  assert.equal(signals[1].aborted, false);
  aAll2.abort();
  await assert.rejects(q2);
  assert.equal(signals[1].aborted, true, 'aborting all waiters aborts the upstream fetch');

  // 3. refresh: true starts a fresh request without breaking an existing waiter.
  const staleWaiter = workflow.challengeLeaderboard({ challengeId: 'refresh-race' });
  await Promise.resolve();
  assert.equal(calls, 3);
  const freshWaiter = workflow.challengeLeaderboard({ challengeId: 'refresh-race', refresh: true });
  await Promise.resolve();
  assert.equal(calls, 4);
  gates[2].resolve({ total: 1, items: [{ id: 21, score: 50, scoringState: { scoreIsFinal: true } }] });
  gates[3].resolve({ total: 1, items: [{ id: 22, score: 88, scoringState: { scoreIsFinal: true } }] });
  assert.equal((await staleWaiter).sota.score, 50);
  assert.equal((await freshWaiter).sota.score, 88);
  assert.equal((await workflow.challengeLeaderboard({ challengeId: 'refresh-race' })).sota.score, 88);
  assert.equal(calls, 4);

  // 4. When the last waiter aborts and transport settles slowly (not rejecting immediately on abort),
  // an immediate retry must evict the aborted entry and start a fresh fetch instead of receiving AbortError.
  let slowCalls = 0;
  const slowGates = [];
  const slowClient = {
    baseUrl: 'https://slow-abort.example/api',
    async listAttempts() {
      slowCalls += 1;
      const gate = Promise.withResolvers();
      slowGates.push(gate);
      return gate.promise;
    },
  };
  const slowWorkflow = createWorkflow({ ctx: {}, client: slowClient });
  const firstAbort = new AbortController();
  const firstRead = slowWorkflow.challengeLeaderboard({ challengeId: 'slow-retry' }, { signal: firstAbort.signal });
  await Promise.resolve();
  assert.equal(slowCalls, 1);

  firstAbort.abort(Object.assign(new Error('first-aborted'), { name: 'AbortError' }));
  await assert.rejects(firstRead, /first-aborted/);

  // Transport 1 has NOT settled yet; immediate retry must launch call #2 cleanly!
  const retryRead = slowWorkflow.challengeLeaderboard({ challengeId: 'slow-retry' });
  await Promise.resolve();
  assert.equal(slowCalls, 2, 'immediate retry after last-waiter abort starts a fresh upstream request');
  slowGates[0].resolve({ total: 1, items: [{ id: 1, score: 10, scoringState: { scoreIsFinal: true } }] });
  slowGates[1].resolve({ total: 1, items: [{ id: 2, score: 92, scoringState: { scoreIsFinal: true } }] });
  const retryResult = await retryRead;
  assert.equal(retryResult.ok, true);
  assert.equal(retryResult.sota.score, 92);
});

test('[G1] diagnostics returns hostVersion, hostCompatible, hostMinimum alongside CLI and drift without leaking paths or secrets', async () => {
  const peer = { signal: new AbortController().signal };
  let service;
  let hostReply = { hostVersion: '0.2.1-rc.5', hostCompatible: true, hostMinimum: '>=0.2.1-rc.5' };
  const ctx = {
    get: () => ({ browserPeer: peer }),
    invocation: { peer: {} },
    provide: (_, value) => { service = value; },
    typert: { register() {} },
  };
  registerWorkbenchQueries(ctx, {
    auth: async () => ({
      authenticated: true,
      tokenSource: 'dsh',
      credentialDrift: { status: 'aligned' },
    }),
  }, {}, undefined, undefined, undefined, {
    cli: { checkVersion: async () => ({ status: 'runnable', version: '0.1.48', observedAt: 100 }) },
    resolveHostInfo: async () => hostReply,
  });

  // Non-browser peers are rejected.
  assert.deepEqual(await service.query({ action: 'diagnostics' }), { ok: false, error: 'user_action_required' });

  // Admitted browser peer receives host compatibility fields plus existing CLI/drift/auth fields.
  ctx.invocation.peer = peer;
  const full = await service.query({ action: 'diagnostics' });
  assert.equal(full.ok, true);
  assert.equal(full.cliVersion, '0.1.48');
  assert.equal(full.cliStatus, 'runnable');
  assert.equal(full.hostVersion, '0.2.1-rc.5');
  assert.equal(full.hostCompatible, true);
  assert.equal(full.hostMinimum, '>=0.2.1-rc.5');
  assert.deepEqual(full.credentialDrift, { status: 'aligned' });
  assert.equal(full.auth.authenticated, true);

  // Unsafe hostVersion values (paths or tokens) are sanitized to null; incompatible host is reported.
  hostReply = { hostVersion: 'C:\\Users\\secret\\dsh-0.2.0', hostCompatible: false, hostMinimum: '>=0.2.1-rc.5' };
  const incompatible = await service.query({ action: 'diagnostics' });
  assert.equal(incompatible.ok, true);
  assert.equal(incompatible.hostVersion, null);
  assert.equal(incompatible.hostCompatible, false);
  assert.equal(incompatible.hostMinimum, '>=0.2.1-rc.5');

  // Throwing host lookup never fails diagnostics and falls back to package minimum.
  registerWorkbenchQueries(ctx, {}, {}, undefined, undefined, undefined, {
    cli: { checkVersion: async () => ({ status: 'not_found' }) },
    resolveHostInfo: async () => { throw new Error('/private/path/token_secret'); },
  });
  const fallback = await service.query({ action: 'diagnostics' });
  assert.equal(fallback.ok, true);
  assert.equal(fallback.cliStatus, 'not_found');
  assert.equal(fallback.hostVersion, null);
  assert.equal(fallback.hostCompatible, null);
  assert.equal(fallback.hostMinimum, '>=0.2.1-rc.5');
  assert.equal(JSON.stringify(fallback).includes('private'), false);
});

test('[G1] inspectHostEnvironment checks boot.evaluatePluginCompatibility and safely reads host version metadata', async () => {
  assert.equal(sanitizeHostVersion('v0.2.1-rc.5'), '0.2.1-rc.5');
  assert.equal(sanitizeHostVersion('0.2.1'), '0.2.1');
  assert.equal(sanitizeHostVersion('/home/alice/dsh'), null);
  assert.equal(sanitizeHostVersion('pg_token_123'), null);

  let checkedManifest;
  const compatible = await inspectHostEnvironment({
    hostModule: async (name) => {
      assert.equal(name, '@deepseek-ai/dsh-app-boot');
      return {
        DSH_VERSION: '0.2.1-rc.5',
        evaluatePluginCompatibility(manifest) {
          checkedManifest = manifest;
          return undefined;
        },
      };
    },
    manifest: { name: 'dsh-playground', version: '0.9.0-beta.3', engines: { dsh: '>=0.2.1-rc.5' } },
  });
  assert.deepEqual(compatible, { hostVersion: '0.2.1-rc.5', hostCompatible: true, hostMinimum: '>=0.2.1-rc.5' });
  assert.equal(checkedManifest.engines.dsh, '>=0.2.1-rc.5');

  const incompatible = await inspectHostEnvironment({
    hostModule: async () => ({
      version: '0.1.9',
      evaluatePluginCompatibility: () => ({ reason: 'dsh_too_old' }),
    }),
    manifest: { engines: { dsh: '>=0.2.1-rc.5' } },
  });
  assert.deepEqual(incompatible, { hostVersion: '0.1.9', hostCompatible: false, hostMinimum: '>=0.2.1-rc.5' });

  const unavailable = await inspectHostEnvironment({
    hostModule: async () => { throw new Error('module_not_found'); },
    manifest: { engines: { dsh: '>=0.2.1-rc.5' } },
  });
  assert.deepEqual(unavailable, { hostVersion: null, hostCompatible: null, hostMinimum: '>=0.2.1-rc.5' });

  // Probes the canonical getDshRuntimeVersion() export on @deepseek-ai/dsh-app-boot first.
  const runtimeGetter = await inspectHostEnvironment({
    hostModule: async () => ({
      getDshRuntimeVersion: () => '0.2.2-rc.5',
      version: '0.1.0',
      evaluatePluginCompatibility: () => undefined,
    }),
    manifest: { engines: { dsh: '>=0.2.1-rc.5' } },
  });
  assert.deepEqual(runtimeGetter, { hostVersion: '0.2.2-rc.5', hostCompatible: true, hostMinimum: '>=0.2.1-rc.5' });

  // DSH 0.3.0-rc.2 runtime is compatible with the >=0.2.1-rc.5 host floor.
  const runtime030 = await inspectHostEnvironment({
    hostModule: async () => ({
      getDshRuntimeVersion: () => '0.3.0-rc.2',
      evaluatePluginCompatibility: () => undefined,
    }),
    manifest: { engines: { dsh: '>=0.2.1-rc.5' } },
  });
  assert.deepEqual(runtime030, { hostVersion: '0.3.0-rc.2', hostCompatible: true, hostMinimum: '>=0.2.1-rc.5' });

  // Rejects arbitrary ancestor package.json versions (such as the plugin's own dsh-playground package.json).
  const pluginEntry = fileURLToPath(new URL('../index.js', import.meta.url));
  const ownPackageCtx = {
    get(key) {
      if (key === 'profileContext') return { installAnchor: pluginEntry };
      return undefined;
    },
  };
  const rejectedOwnPkg = await inspectHostEnvironment({
    ctx: ownPackageCtx,
    hostModule: async () => ({}),
    manifest: { name: 'dsh-playground', version: '0.9.0-beta.3', engines: { dsh: '>=0.2.1-rc.5' } },
  });
  assert.deepEqual(rejectedOwnPkg, { hostVersion: null, hostCompatible: null, hostMinimum: '>=0.2.1-rc.5' });
});

test('[dsh-0.3.0] browserInvocation accepts 0.2.x browserPeer and 0.3.x per-login owner Peers while rejecting non-owners, headless API peers, aborted peers, missing invocations, and forged objects', async () => {
  // Mirror DSH 0.3.0-rc.2 @deepseek-ai/dsh-client-connection Peer & HostConnectionService.
  class DshPeer {
    constructor({ principal, interactions = 'answer' }) {
      this.id = crypto.randomUUID();
      this.principal = principal;
      this.interactions = interactions;
      this._abort = new AbortController();
      this.signal = this._abort.signal;
    }
    dispose() {
      this._abort.abort(new Error(`Peer ${this.id} was disposed`));
    }
  }
  function createV030Connection() {
    const browserPeer = new DshPeer({ principal: { kind: 'owner' } });
    return {
      browserPeer,
      disposed: false,
      createPeer(options) {
        return new DshPeer(options);
      },
    };
  }

  // 1) DSH 0.2.x single-peer connection (no createPeer): exact browserPeer match only.
  const v020Abort = new AbortController();
  const v020Peer = { signal: v020Abort.signal };
  const v020Connection = { browserPeer: v020Peer };
  assert.equal(isBrowserInvocation({ get: () => v020Connection, invocation: { peer: v020Peer } }), true);
  assert.equal(isBrowserInvocation({ get: () => v020Connection, invocation: { peer: { principal: { kind: 'owner' }, signal: new AbortController().signal } } }), false);
  v020Abort.abort();
  assert.equal(isBrowserInvocation({ get: () => v020Connection, invocation: { peer: v020Peer } }), false);

  // 2) DSH 0.3.x multi-peer connection: desktop/web/remote owner Peers are distinct from browserPeer.
  const connection = createV030Connection();
  const desktopPeer = connection.createPeer({ principal: { kind: 'owner' } });
  const webPeer = connection.createPeer({ principal: { kind: 'owner' } });
  const shareViewerPeer = connection.createPeer({ principal: { kind: 'share-viewer', shareId: 'share-1', actor: { id: 'viewer-1' } } });
  const guestPeer = connection.createPeer({ principal: { kind: 'guest' } });
  const agentPeer = connection.createPeer({ principal: { kind: 'agent' } });
  const headlessApiPeer = connection.createPeer({ principal: { kind: 'owner' }, interactions: 'none' });

  let service;
  const ctx = {
    get: (name) => name === 'connection' ? connection : undefined,
    invocation: { peer: desktopPeer },
    provide: (_, value) => { service = value; },
    typert: { register() {} },
  };
  let releaseChecks = 0;
  let installs = 0;
  registerWorkbenchQueries(ctx, {
    startAccountSwitch: () => ({ ok: true, id: 'switch-1' }),
    verifyAccount: async () => ({ authenticated: true, user: { id: 'u1' } }),
    auth: async () => ({ authenticated: true }),
  }, {
    codexChats: async () => ({ kind: 'ready', chats: [] }),
  }, async () => { releaseChecks += 1; return { status: 'ready' }; }, async () => { installs += 1; return { status: 'applied' }; }, undefined, {
    cli: { checkVersion: async () => ({ status: 'runnable', version: '0.1.50' }) },
    resolveHostInfo: async () => ({ hostVersion: '0.3.0-rc.2', hostCompatible: true, hostMinimum: '>=0.2.1-rc.5' }),
    resolvePluginConfig: () => ({ editor: { edit: async () => {} }, entry: { options: { name: 'dsh-playground' } } }),
  });

  // Distinct desktop and web owner Peers pass browser-gated RPCs.
  for (const ownerPeer of [desktopPeer, webPeer, connection.browserPeer]) {
    ctx.invocation = { peer: ownerPeer };
    assert.equal(isBrowserInvocation(ctx), true);
    assert.equal((await service.query({ action: 'cli_version' })).status, 'runnable');
    assert.equal((await service.query({ action: 'diagnostics' })).hostVersion, '0.3.0-rc.2');
    assert.equal((await service.query({ action: 'releases', check: true })).status, 'ready');
    assert.deepEqual(await service.setReleaseChannel({ channel: 'beta' }), { ok: true, channel: 'beta' });
    assert.deepEqual(await service.setControllerCodexAccess({ enabled: true }), { ok: true });
    assert.deepEqual(await service.installRelease({ version: '0.9.0' }), { status: 'applied' });
    assert.equal((await service.startAccountSwitch()).ok, true);
    assert.equal((await service.verifyAccount({ id: crypto.randomUUID() })).authenticated, true);
    assert.equal((await service.codexChats({ workspaceId: 'w', sessionId: 's', action: 'detect' })).kind, 'ready');
  }
  assert.equal(releaseChecks, 3);
  assert.equal(installs, 3);

  // Non-owner principals, headless API peers, missing invocations, and forged plain objects must all fail closed.
  const forgedPlainOwner = { id: crypto.randomUUID(), principal: { kind: 'owner' }, interactions: 'answer', signal: new AbortController().signal };
  const forgedNoSignal = Object.assign(Object.create(Object.getPrototypeOf(connection.browserPeer)), {
    id: crypto.randomUUID(), principal: { kind: 'owner' }, interactions: 'answer', signal: { aborted: false },
  });
  const rejectedCallers = [
    ['missing invocation', undefined],
    ['missing peer', {}],
    ['null peer', { peer: null }],
    ['LiveShare share-viewer', { peer: shareViewerPeer }],
    ['guest principal', { peer: guestPeer }],
    ['agent principal', { peer: agentPeer }],
    ['headless /connect API peer (interactions=none)', { peer: headlessApiPeer }],
    ['forged plain object owner', { peer: forgedPlainOwner }],
    ['forged object without AbortSignal', { peer: forgedNoSignal }],
  ];
  for (const [label, inv] of rejectedCallers) {
    ctx.invocation = inv;
    assert.equal(isBrowserInvocation(ctx), false, label);
    assert.deepEqual(await service.query({ action: 'cli_version' }), { status: 'failed' }, label);
    assert.deepEqual(await service.query({ action: 'diagnostics' }), { ok: false, error: 'user_action_required' }, label);
    assert.deepEqual(await service.query({ action: 'releases', check: true }), { status: 'unavailable', error: 'user_action_required' }, label);
    assert.deepEqual(await service.installRelease({ version: '0.9.0' }), { status: 'unavailable' }, label);
    assert.deepEqual(await service.startAccountSwitch(), { ok: false }, label);
    assert.deepEqual(await service.codexChats({ workspaceId: 'w', sessionId: 's', action: 'detect' }), { kind: 'unavailable', code: 'user_action_required' }, label);
  }

  // Aborted owner peer must be rejected immediately.
  desktopPeer.dispose();
  ctx.invocation = { peer: desktopPeer };
  assert.equal(isBrowserInvocation(ctx), false);
  assert.deepEqual(await service.query({ action: 'diagnostics' }), { ok: false, error: 'user_action_required' });

  // Disposed connection rejects all remaining owner peers too.
  connection.disposed = true;
  ctx.invocation = { peer: webPeer };
  assert.equal(isBrowserInvocation(ctx), false);
  connection.disposed = false;
  connection.browserPeer.dispose();
  assert.equal(isBrowserInvocation(ctx), false);
  assert.equal(isVerifiedBrowserPeer({ get: () => { throw new Error('boom'); } }, webPeer), false);
});

test('[dsh-0.3.0] resolveAppendPluginRecord and authoring sessionApi support both dsh-session-store (0.3.x) and dsh-session (0.2.x)', async (t) => {
  // 1) Direct resolver unit checks.
  const storeFn = () => 'store';
  const legacyFn = () => 'legacy';
  assert.equal(
    await resolveAppendPluginRecord(async (spec) => {
      if (spec === '@deepseek-ai/dsh-session-store') return { appendPluginRecord: storeFn };
      if (spec === '@deepseek-ai/dsh-session') return {};
      throw new Error(`unexpected ${spec}`);
    }),
    storeFn,
  );
  assert.equal(
    await resolveAppendPluginRecord(async (spec) => {
      if (spec === '@deepseek-ai/dsh-session-store') throw Object.assign(new Error('not found'), { code: 'MODULE_NOT_FOUND' });
      if (spec === '@deepseek-ai/dsh-session') return { appendPluginRecord: legacyFn };
      throw new Error(`unexpected ${spec}`);
    }),
    legacyFn,
  );
  await assert.rejects(
    () => resolveAppendPluginRecord(async () => ({})),
    /appendPluginRecord is unavailable/,
  );

  // 2) End-to-end apply() Authoring chat creation against a synthetic 0.3.0-rc.2 host layout
  //    (appendPluginRecord moved out of @deepseek-ai/dsh-session into @deepseek-ai/dsh-session-store,
  //    and RPC arrives via a distinct connection.createPeer owner Peer).
  const root = await mkdtemp(join(await realpath(tmpdir()), 'playground-author-v030-'));
  const lab = { id: 'lab', path: join(root, 'lab'), sessionIds: ['controller'] };
  const disposers = [];
  t.after(async () => {
    for (const dispose of disposers.reverse()) await dispose();
    await rm(root, { recursive: true, force: true });
  });
  await mkdir(lab.path, { recursive: true });
  await mkdir(join(root, 'node_modules', '@deepseek-ai', 'dsh-session'), { recursive: true });
  await writeFile(join(root, 'node_modules', '@deepseek-ai', 'dsh-session', 'index.js'),
    'exports.SESSION_FORMAT_VERSION = 4;');
  await mkdir(join(root, 'node_modules', '@deepseek-ai', 'dsh-session-store'), { recursive: true });
  await writeFile(join(root, 'node_modules', '@deepseek-ai', 'dsh-session-store', 'index.js'),
    'exports.appendPluginRecord = (session, type, data) => session.record({ type, data, ignorable: true });');

  class HostPeer {
    constructor(principal) {
      this.id = crypto.randomUUID();
      this.principal = principal;
      this.interactions = 'answer';
      this.signal = new AbortController().signal;
    }
  }
  const connection = {
    browserPeer: new HostPeer({ kind: 'owner' }),
    createPeer: ({ principal }) => new HostPeer(principal),
  };
  const desktopPeer = connection.createPeer({ principal: { kind: 'owner' } });
  const projections = new Map(), sessions = new Map(), records = [];
  const registry = {
    list: () => [lab], archivedSessionIds: [],
    resolveByPath: async (path) => path === lab.path ? lab : null,
  };
  const controller = {
    async create({ workspaceId }) {
      const sessionId = 'author-030';
      lab.sessionIds.push(sessionId);
      const header = { id: sessionId, origin: 'user' };
      const authoring = projections.get('playgroundAuthoring');
      const state = { playgroundAuthoring: authoring.init(header, 0), playgroundController: { marker: null }, playgroundTask: { task: null } };
      sessions.set(sessionId, { header, state, cwd: lab.path, record(event) {
        const entry = { ...event, seq: records.length };
        records.push(entry);
        state.playgroundAuthoring = authoring.stateSchema.parse(authoring.apply(state.playgroundAuthoring, entry));
      } });
      assert.equal(workspaceId, 'lab');
      return { sessionId };
    },
  };
  let service;
  const services = {
    connection,
    sessions: { get: (id) => sessions.get(id), flush: async () => true },
    profileContext: { installAnchor: join(root, 'package.json') },
  };
  const ctx = {
    get: (name) => services[name],
    invocation: { peer: desktopPeer },
    tools: { register() {} }, commands: { register() {} },
    agents: { get: (id) => ({ id, session: sessions.get(id) }) },
    sessionController: controller, workspaceRegistry: registry,
    sessionProjections: { register: (entry) => projections.set(entry.key, entry), stateOf: (session, key) => session.state[key] },
    systemPrompt: { context() {}, getContextOrder: () => 0 },
    typert: { register() {} },
    provide(name, value) { if (name === 'playgroundQueries') service = value; },
    inject: (_deps, activate) => activate(ctx),
    on() {},
    effect: (register) => disposers.push(register()),
  };
  apply(ctx, { baseUrl: 'https://example.test/api' });
  const draftId = crypto.randomUUID();
  const started = await service.authoring({ action: 'start', workspaceId: 'lab', draftId }, new AbortController().signal);
  assert.deepEqual(started, { status: 'started', sessionId: 'author-030' });
  assert.equal(records.length, 1);
  assert.equal(records[0].type, 'plugin:dsh-playground/authoring');
  assert.equal(records[0].data.draftId, draftId);
});
