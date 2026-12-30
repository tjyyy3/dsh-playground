import assert from 'node:assert/strict';
import { mkdtemp, mkdir, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createController, controllerProjection, controllerNoticesProjection } from '../lib/controller.js';
import { createWorkflow, SUBMISSION_EXECUTION_RULES, workflowProjection } from '../lib/workflow.js';
import { registerWorkbenchQueries } from '../lib/queries.js';

const baseUrl = 'https://playground.example/tenant/api';
const challengeId = 'challenge';

// Real controller resolution, task projections, task-agent routing and submission handoff;
// only the DSH transport, catalog storage and platform responses are offline fixtures.
async function fixture(t) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'playground-picker-')));
  t.after(() => rm(root, { recursive: true, force: true }));
  const other = join(root, 'other');
  await mkdir(other);
  const workspaces = [{ id: 'workspace', path: root, sessionIds: [] }, { id: 'other', path: other, sessionIds: [] }];
  const records = new Map(), agents = new Map(), archived = [], hooks = new Map();
  const calls = { prompts: [], submissions: [], permissions: [], projections: [], metadata: [], resolves: [] };
  const state = { ack: async (kind) => kind === 'child' ? { messageId: 'native-message' } : { accepted: true },
    statement: 'Use official CLI validation.', deny: new Set(), afterProjection: undefined, afterResolve: undefined };
  const abort = new AbortController();
  const peer = { principal: { kind: 'owner' }, signal: abort.signal };
  let service, codec, workflow;
  function event(id, value) {
    const record = records.get(id);
    record.events.push({ seq: record.events.length, ...value });
  }
  function projection(id, spec) {
    const record = records.get(id);
    return record.events.reduce(spec.apply, spec.init(record.session, record.inheritedEventCount));
  }
  function load(id) {
    const record = records.get(id);
    if (!record) return;
    const agent = { id, session: { id, header: record.session }, status: 'idle' };
    agents.set(id, agent);
    return agent;
  }
  function add(id, { workspaceId = 'workspace', origin = 'user', cold = false, task = true, mode = 'participate',
    challenge = challengeId, platform = baseUrl, cwd = workspaces.find((item) => item.id === workspaceId).path } = {}) {
    records.set(id, { session: { id, origin }, inheritedEventCount: 0, events: [], cwd, children: [] });
    if (origin !== 'subagent') workspaces.find((item) => item.id === workspaceId).sessionIds.push(id);
    if (task) event(id, { type: 'tool/result', data: { meta: { playgroundWorkflow: {
      kind: 'task', task: { challengeId: challenge, baseUrl: platform, title: `Solution ${id}`, mode, cwd },
    } } } });
    if (!cold) load(id);
  }
  function link(id, mode = 'continuable', platform = baseUrl, challenge = challengeId) {
    records.get('controller').children.push({ id, mode, label: `Child ${id}`, createdAt: '2026-12-01T00:00:00Z' });
    event('controller', { type: 'tool/result', data: { meta: { playgroundControllerAssociation: {
      workspaceId: 'workspace', sessionId: 'controller', childId: id, challenge: { id: challenge, baseUrl: platform },
    } } } });
  }
  const services = {
    connection: { browserPeer: peer },
    remoteAccess: { decide: (request) => {
      calls.permissions.push(request);
      return { kind: state.deny.has(request.action) ? 'deny' : 'allow' };
    } },
    sessionQuery: { readSession: async (id) => { calls.metadata.push(id); return records.get(id); } },
    subagents: { prompt: async (request, signal) => {
      signal.throwIfAborted();
      calls.prompts.push({ kind: 'child', request, signal });
      load(request.childSessionId);
      return state.ack('child', request, signal);
    } },
  };
  const ctx = {
    agents, get: (key) => services[key], invocation: { peer }, on: (key, fn) => hooks.set(key, fn),
    provide: (_, value) => { service = value; }, typert: { register: ({ invocations }) => {
      codec = invocations.find(({ method }) => method === 'solutionPicker').parameters[0].codec.create();
    } },
    workspaceRegistry: { list: () => workspaces, archivedSessionIds: archived, resolveByPath: async (cwd) => {
      calls.resolves.push(cwd);
      const result = workspaces.find((item) => item.path === cwd || (item.id === 'workspace' && cwd === join(root, 'alias')));
      await state.afterResolve?.(cwd);
      return result;
    } },
    workingDirectory: { get: (session) => records.get(session.id)?.cwd },
    sessionProjections: { stateOf: (session, key) => projection(session.id,
      key === 'playgroundTask' ? workflowProjection : key === 'playgroundController' ? controllerProjection : controllerNoticesProjection) },
    sessionController: {
      projections: async ({ sessionId }, signal) => {
        signal.throwIfAborted();
        calls.projections.push(sessionId);
        const record = records.get(sessionId);
        const snapshot = record ? { kind: 'sequenced', asOfSeq: record.events.length - 1, values: {
          playgroundTask: workflowProjection.wire.view(projection(sessionId, workflowProjection)),
          playgroundController: controllerProjection.wire.view(projection(sessionId, controllerProjection)),
          playgroundControllerNotices: controllerNoticesProjection.wire.view(projection(sessionId, controllerNoticesProjection)),
          subagentCatalog: record.children, workingDirectory: record.cwd, sessionListMetadata: { blank: false },
        } } : null;
        await state.afterProjection?.(sessionId);
        return snapshot;
      },
      resolveAgent: async (id) => records.get(id)?.session.origin === 'subagent'
        ? { error: { details: { reason: 'use subagent delivery for this child session' } } } : { agent: load(id) },
      prompt: async (request, signal) => {
        signal.throwIfAborted();
        calls.prompts.push({ kind: 'session', request, signal });
        return state.ack('session', request, signal);
      },
      create: () => assert.fail('selection never creates or binds a session'),
    },
    commands: { execute: async (agent, line, attachments, signal) => {
      signal.throwIfAborted();
      const result = await workflow.command({ agent, rawInput: line.slice('/playground '.length), signal });
      event(agent.id, { type: 'command/done', data: result });
      return { result };
    } },
  };
  const client = { baseUrl, currentToken: async () => 'fixture-token',
    getCurrentUser: async () => ({ authenticated: true, user: { id: 5 } }),
    getChallenge: async (id) => ({ id, content: state.statement, contentGated: false }),
    getUserSubmissions: async () => [], listMyAgents: async () => ({ items: [] }), listAttempts: async () => ({ items: [] }),
    createAttempt: () => assert.fail('picker cannot submit'), uploadBundle: () => assert.fail('picker cannot upload'),
  };
  const controller = createController(ctx, undefined, client);
  workflow = createWorkflow({ ctx, client, isController: controller.owns });
  const delegate = workflow.requestSubmission;
  workflow.requestSubmission = (input, exec) => { calls.submissions.push({ input, exec }); return delegate(input, exec); };
  registerWorkbenchQueries(ctx, workflow, controller, undefined, undefined, client);
  add('controller', { task: false });
  event('controller', { type: 'command/done', data: { kind: 'success', text: JSON.stringify({
    playgroundController: { workspaceId: 'workspace', sessionId: 'controller' },
  }) } });
  add('standalone');
  add('cold', { cold: true });
  add('child', { origin: 'subagent', cold: true });
  link('child');
  link('external', 'external');
  const scope = { workspaceId: 'workspace', baseUrl, challengeId };
  const query = (input, signal) => service.solutionPicker(codec.parse({ ...scope, ...input }), signal);
  const preflight = (fields = {}, signal) => query({ action: 'preflight', sessionId: 'child', requestId: crypto.randomUUID(), ...fields }, signal);
  const submit = (submission, fields = {}) => query({ action: 'submission', sessionId: 'standalone', submission, ...fields });
  return { root, ctx, records, agents, workspaces, archived, state, peer, abort, services, calls, client, event, add, link,
    query, preflight, submit, projection };
}

test('lists real native cold and live projections with saved references, excludes ineligible targets and explains external children', async (t) => {
  const f = await fixture(t);
  f.event('cold', { type: 'tool/result', data: { meta: { playgroundWorkflow: {
    kind: 'materials', materials: { trace_path: join(f.root, 'not-created.jsonl') },
  } } } });
  f.agents.get('standalone').status = 'running';
  f.add('author', { mode: 'author' });
  f.add('archived'); f.archived.push('archived');
  f.add('wrong-challenge', { challenge: 'other' });
  f.add('wrong-platform', { platform: 'https://playground.example/another/api' });
  f.add('other-workspace', { workspaceId: 'other' });
  f.add('unlinked-child', { origin: 'subagent' });
  f.add('one-shot', { origin: 'subagent' }); f.link('one-shot', 'one-shot');
  f.link('deleted');
  f.add('external', { origin: 'external' });
  const result = await f.query({ action: 'list', baseUrl: 'https://playground.example/tenant/' });
  assert.equal(result.ok, true);
  assert.deepEqual(result.tasks.map((item) => item.sessionId).sort(), ['child', 'cold', 'controller', 'standalone']);
  assert.equal(result.tasks[0].sessionId, 'controller');
  assert.equal(result.tasks[0].isController, true);
  assert.deepEqual(result.external, [{ title: 'Child external', childId: 'external' }]);
  const cold = result.tasks.find((item) => item.sessionId === 'cold');
  assert.deepEqual(Object.keys(cold).sort(), ['address', 'cwd', 'running', 'sessionId', 'state', 'title', 'workspaceId']);
  assert.equal(cold.state.materials.trace_path, join(f.root, 'not-created.jsonl'));
  assert.equal(cold.running, false);
  assert.equal(result.tasks.find((item) => item.sessionId === 'standalone').running, true);
  assert.equal(f.agents.has('cold'), false);
  assert.equal(f.agents.has('child'), false);
  assert.equal(f.calls.metadata.includes('child'), true);
  assert.deepEqual(f.calls.prompts, []);
});

test('web/API equivalence preserves the full platform path prefix and rejects a different platform', async (t) => {
  const f = await fixture(t);
  for (const input of ['https://playground.example/tenant', baseUrl, `${baseUrl}/`, 'https://PLAYGROUND.example:443/tenant/']) {
    assert.equal((await f.query({ action: 'list', baseUrl: input })).tasks.length, 4);
  }
  for (const input of ['https://playground.example', 'https://playground.example/another',
    'https://other.example/tenant', 'https://user:password@playground.example/tenant', 'not-a-url']) {
    assert.equal((await f.query({ action: 'list', baseUrl: input })).error.code, 'scope_changed');
  }
  const requestId = crypto.randomUUID();
  assert.equal((await f.preflight({ requestId, baseUrl: 'https://playground.example/tenant' })).status, 'dispatched');
  assert.equal((await f.preflight({ requestId })).status, 'dispatched');
  assert.equal(f.calls.prompts.length, 1, 'canonical aliases share deduplication');
});

test('preflight delivers exactly one official-validation prompt to a cold child or standalone chat without reading materials', async (t) => {
  for (const sessionId of ['child', 'cold', 'standalone']) {
    const f = await fixture(t);
    const result = await f.preflight({ sessionId });
    assert.equal(result.ok, true);
    assert.equal(result.status, 'dispatched');
    assert.equal(f.calls.prompts.length, 1);
    const { kind, request } = f.calls.prompts[0];
    assert.equal(kind, sessionId === 'child' ? 'child' : 'session');
    assert.equal(request.childSessionId || request.sessionId, sessionId);
    if (sessionId === 'child') assert.equal(request.parentSessionId, 'controller');
    assert.equal(request.requestId, `playground-preflight:${result.requestId}`);
    assert.equal(request.content.length, 1);
    assert.ok(request.content[0].text.length < 80, `preflight chat prompt stays concise (${request.content[0].text.length} chars)`);
    assert.match(request.content[0].text, /仅校验，不提交/);
    assert.match(SUBMISSION_EXECUTION_RULES, /trace validate/);
    assert.match(SUBMISSION_EXECUTION_RULES, /没有读取或检查任何材料/);
    assert.match(SUBMISSION_EXECUTION_RULES, /不授权提交、上传、创建 attempt/);
    assert.deepEqual(f.calls.submissions, []);
  }
});

test('controller marker, author task, external, unlinked, archived and deleted sessions cannot be selected or spoofed', async (t) => {
  const f = await fixture(t);
  f.add('author', { mode: 'author' });
  f.add('deleted'); f.records.delete('deleted');
  f.add('archived'); f.archived.push('archived');
  f.add('unlinked', { origin: 'subagent' });
  for (const sessionId of ['controller', 'author', 'external', 'unlinked', 'archived', 'deleted']) {
    assert.equal((await f.preflight({ sessionId })).ok, false, sessionId);
    assert.equal((await f.submit({ action: 'request' }, { sessionId })).ok, false, sessionId);
  }
  f.event('controller', { type: 'tool/result', data: { meta: { playgroundWorkflow: { kind: 'task',
    task: { mode: 'participate', challengeId, baseUrl, title: 'Fake task', cwd: f.root } } } } });
  assert.equal((await f.query({ action: 'list' })).tasks.some((item) => item.sessionId === 'controller'), false);
  assert.deepEqual(f.calls.prompts, []);
  assert.deepEqual(f.calls.submissions, []);
});

test('preflight merges duplicate IDs and concurrent double clicks, rejects reuse for another target', async (t) => {
  const f = await fixture(t);
  const entered = Promise.withResolvers(), release = Promise.withResolvers();
  f.state.ack = async () => { entered.resolve(); await release.promise; return { messageId: 'accepted' }; };
  const requestId = crypto.randomUUID();
  const first = f.preflight({ requestId });
  await entered.promise;
  const duplicate = f.preflight({ requestId });
  const secondClick = f.preflight();
  assert.equal((await f.preflight({ requestId, sessionId: 'standalone' })).error.code, 'request_conflict');
  release.resolve();
  const result = await first;
  assert.deepEqual(await duplicate, result);
  assert.deepEqual(await secondClick, result);
  assert.deepEqual(await f.preflight({ requestId }), result);
  assert.equal(f.calls.prompts.length, 1);
});

test('lost acknowledgements stay unknown and do not dispatch again, explicit rejection is a clean failure', async (t) => {
  for (const ack of [async () => undefined, async () => { throw Error('secret transport error'); }]) {
    const f = await fixture(t);
    f.state.ack = ack;
    const first = await f.preflight();
    assert.equal(first.status, 'unknown');
    assert.deepEqual(await f.preflight(), first);
    assert.equal(f.calls.prompts.length, 1);
    assert.doesNotMatch(JSON.stringify(first), /secret/);
  }
  const f = await fixture(t);
  f.state.ack = async () => ({ accepted: false });
  assert.equal((await f.preflight()).error.code, 'dispatch_rejected');
  f.state.ack = async () => ({ messageId: 'accepted' });
  assert.equal((await f.preflight()).status, 'dispatched');
});

test('browser identity, remote permissions and cancellation prevent dispatch', async (t) => {
  const f = await fixture(t);
  f.ctx.invocation.peer = { ...f.peer };
  assert.equal((await f.query({ action: 'list' })).error.code, 'user_action_required');
  f.ctx.invocation.peer = f.peer;
  f.state.deny.add('subagents/prompt');
  assert.equal((await f.preflight()).error.code, 'permission_denied');
  f.state.deny.clear();
  f.state.deny.add('session/follow');
  assert.deepEqual(await f.query({ action: 'list' }), { ok: true, tasks: [], external: [] });
  f.state.deny.clear();
  const cancel = new AbortController(); cancel.abort();
  assert.equal((await f.preflight({}, cancel.signal)).error.code, 'cancelled');
  f.state.afterProjection = () => f.abort.abort();
  assert.equal((await f.preflight()).ok, false);
  assert.deepEqual(f.calls.prompts, []);
});

test('peer disconnect during delivery is unknown and never retries through another route', async (t) => {
  const f = await fixture(t);
  f.state.ack = async (_kind, _request, signal) => {
    f.abort.abort();
    assert.equal(signal.aborted, true);
    throw Error('disconnected after receipt');
  };
  assert.equal((await f.preflight()).status, 'unknown');
  assert.equal(f.calls.prompts.length, 1);
});

test('scope and native task changes during asynchronous resolution block preflight and submission', async (t) => {
  for (const action of ['preflight', 'submission']) {
    for (const change of [
      (f) => { f.client.baseUrl = 'https://other.example/tenant/api'; },
      (f) => { f.archived.push('standalone'); },
      (f) => { f.records.get('standalone').cwd = f.workspaces[1].path; },
      (f) => { f.event('standalone', { type: 'tool/result', data: { meta: { playgroundWorkflow: { kind: 'mode', mode: 'author' } } } }); },
    ]) {
      const f = await fixture(t);
      let changed = false;
      f.state.afterProjection = (id) => { if (id === 'standalone' && !changed) { changed = true; change(f); } };
      const result = action === 'preflight' ? await f.preflight({ sessionId: 'standalone' }) : await f.submit({ action: 'request' });
      assert.equal(result.ok, false, `${action}: ${change}`);
      assert.deepEqual(f.calls.prompts, []);
      assert.deepEqual(f.calls.submissions, []);
    }
  }
});

test('scoped submission preserves real quota request, status, confirmation and cancellation semantics', async (t) => {
  const f = await fixture(t);
  f.state.statement = '每天最多提交 3 次。';
  const first = await f.submit({ action: 'request', sessionId: 'standalone' }, { baseUrl: 'https://playground.example/tenant' });
  assert.equal(first.status, 'awaiting_user');
  assert.deepEqual(f.calls.prompts, []);
  assert.equal((await f.submit({ action: 'status' })).submission.requestId, first.submission.requestId);
  const cancelled = await f.submit({ action: 'cancel', requestId: first.submission.requestId });
  assert.equal(cancelled.ok, true);
  assert.equal(cancelled.submission.status, 'not_created');
  const next = await f.submit({ action: 'request' });
  const confirmed = await f.submit({ action: 'confirm_quota', requestId: next.submission.requestId, expectedMaterials: {} });
  assert.equal(confirmed.status, 'dispatched');
  assert.equal(f.calls.prompts.length, 1);
  assert.match(f.calls.prompts[0].request.requestId, /^playground-submit:/);
});

test('numeric legacy challenge ids remain selectable without weakening receipt or platform scope', async (t) => {
  const f = await fixture(t);
  f.add('numeric', { challenge: 42 });
  f.add('numeric-other-platform', { challenge: 42, platform: 'https://other.example/api' });
  f.add('numeric-conflict', { challenge: 42 });
  f.event('numeric-conflict', { type: 'tool/result', data: { meta: { playgroundWorkflow: { kind: 'receipt',
    receipt: { attemptId: 9, challengeId: '43', baseUrl },
  } } } });
  assert.deepEqual((await f.query({ action: 'list', challengeId: '42' })).tasks.map((item) => item.sessionId).sort(), ['controller', 'numeric']);
  assert.equal((await f.submit({ action: 'request' }, { sessionId: 'numeric', challengeId: '42' })).status, 'dispatched');
  assert.equal(f.calls.prompts.length, 1);
});

for (const boundary of ['challenge', 'policy', 'record']) {
  for (const mutation of ['archive', 'author', 'controller', 'disconnect']) {
    for (const action of ['request', 'confirm_quota']) {
      test(`submission ${action} refuses ${mutation} while awaiting ${boundary}, without ambiguous delivery`, async (t) => {
        const f = await fixture(t);
        let submission = { action };
        if (action === 'confirm_quota') {
          f.state.statement = '每天最多提交 3 次。';
          const pending = await f.submit({ action: 'request' });
          assert.equal(pending.status, 'awaiting_user');
          submission = { action, requestId: pending.submission.requestId, expectedMaterials: {} };
        }
        const entered = Promise.withResolvers(), release = Promise.withResolvers();
        const service = boundary === 'record' ? f.ctx.commands : f.client;
        const method = boundary === 'record' ? 'execute' : boundary === 'challenge' ? 'getChallenge' : 'getUserSubmissions';
        const original = service[method];
        let paused = false;
        service[method] = async (...args) => {
          const result = await original(...args);
          if (!paused) {
            paused = true;
            entered.resolve();
            await release.promise;
          }
          return result;
        };
        const pending = f.submit(submission);
        await entered.promise;
        if (boundary === 'record') {
          assert.equal(f.projection('standalone', workflowProjection).submission.status, 'dispatching');
          assert.deepEqual(f.calls.prompts, [], 'mutation occurs after recording but before the submission prompt');
        }
        if (mutation === 'archive') f.archived.push('standalone');
        else if (mutation === 'author') f.event('standalone', { type: 'tool/result', data: { meta: {
          playgroundWorkflow: { kind: 'mode', mode: 'author' },
        } } });
        else if (mutation === 'controller') f.event('standalone', { type: 'command/done', data: {
          kind: 'success', text: JSON.stringify({ playgroundController: { workspaceId: 'workspace', sessionId: 'standalone' } }),
        } });
        else f.abort.abort();
        release.resolve();
        const result = await pending;
        assert.equal(result.ok, false);
        assert.notEqual(result.error.code, 'dispatch_unknown');
        assert.deepEqual(f.calls.prompts, []);
        const saved = f.projection('standalone', workflowProjection).submission;
        assert.equal(['dispatching', 'dispatched', 'unknown'].includes(saved?.status), false);
        if (mutation !== 'disconnect' || boundary === 'record') assert.equal(saved.status, 'not_created');
      });
    }
  }
}

test('final target validation exposes only safe messages and known failure codes', async (t) => {
  for (const code of ['permission_denied', 'private-callback-code']) {
    const f = await fixture(t);
    const decide = f.services.remoteAccess.decide;
    let failed = false;
    f.services.remoteAccess.decide = (request) => {
      if (f.projection('standalone', workflowProjection).submission?.status === 'dispatching') {
        failed = true;
        throw Object.assign(new Error('private-callback-message'), { code });
      }
      return decide(request);
    };
    const result = await f.submit({ action: 'request' });
    assert.equal(failed, true);
    assert.equal(result.ok, false);
    assert.equal(result.error.code, code === 'permission_denied' ? code : 'target_unavailable');
    assert.equal(result.submission.status, 'not_created');
    assert.doesNotMatch(JSON.stringify(result), /private-callback/);
    assert.doesNotMatch(JSON.stringify(f.projection('standalone', workflowProjection).submission), /private-callback/);
    assert.deepEqual(f.calls.prompts, []);
  }
});

test('scoped submission reloads a cold child through the existing task-agent helper and revalidates after waking', async (t) => {
  const f = await fixture(t);
  const result = await f.submit({ action: 'request' }, { sessionId: 'child' });
  assert.equal(result.status, 'dispatched');
  assert.equal(f.calls.prompts.length, 2, 'one native wake marker plus the existing submission handoff');
  assert.match(f.calls.prompts[0].request.requestId, /^playground-task-wake:/);
  assert.match(f.calls.prompts[1].request.requestId, /^playground-submit:/);
  assert.equal(f.calls.prompts.every((item) => item.kind === 'child'), true);
  const changed = await fixture(t);
  changed.state.ack = async () => {
    changed.event('child', { type: 'tool/result', data: { meta: { playgroundWorkflow: { kind: 'mode', mode: 'author' } } } });
    return { messageId: 'wake' };
  };
  assert.equal((await changed.submit({ action: 'request' }, { sessionId: 'child' })).ok, false);
  assert.equal(changed.calls.prompts.length, 1);
  assert.deepEqual(changed.calls.submissions, []);
});

test('cold controller and directory aliases resolve through registered metadata without loading an Agent', async (t) => {
  const f = await fixture(t);
  f.agents.delete('controller');
  f.records.get('cold').cwd = join(f.root, 'alias');
  const result = await f.query({ action: 'list' });
  assert.deepEqual(result.tasks.map((task) => task.sessionId).sort(), ['child', 'cold', 'controller', 'standalone']);
  assert.equal(f.calls.resolves.includes(join(f.root, 'alias')), true);
  assert.equal(f.agents.has('controller'), false);
  assert.equal((await f.preflight()).status, 'dispatched');
  assert.equal(f.calls.prompts.length, 1);
});

test('child scope is verified from its own projection, directory and receipt as well as the parent association', async (t) => {
  for (const mutate of [
    (f) => { f.records.get('child').cwd = f.workspaces[1].path; },
    (f) => { f.archived.push('child'); },
    (f) => { f.records.delete('child'); },
    (f) => { f.event('child', { type: 'tool/result', data: { meta: { playgroundWorkflow: { kind: 'mode', mode: 'author' } } } }); },
    (f) => { f.event('child', { type: 'tool/result', data: { meta: { playgroundWorkflow: { kind: 'receipt',
      receipt: { attemptId: 3, baseUrl, challengeId: 'another' } } } } }); },
    (f) => { f.archived.push('controller'); },
    (f) => { f.records.get('controller').cwd = f.workspaces[1].path; },
  ]) {
    const f = await fixture(t);
    mutate(f);
    assert.equal((await f.query({ action: 'list' })).tasks.some((task) => task.sessionId === 'child'), false);
    assert.equal((await f.preflight()).ok, false);
    assert.deepEqual(f.calls.prompts, []);
  }
});

test('a task changed while path resolution is pending is re-read, including a cold session', async (t) => {
  for (const sessionId of ['standalone', 'cold']) {
    const f = await fixture(t);
    let reads = 0;
    f.state.afterProjection = (id) => { if (id === sessionId) reads++; };
    let changed = false;
    f.state.afterResolve = () => {
      // controller.inspect already read it once; wait until the target itself has been read.
      if (reads < 2 || changed) return;
      changed = true;
      f.event(sessionId, { type: 'tool/result', data: { meta: { playgroundWorkflow: { kind: 'mode', mode: 'author' } } } });
    };
    assert.equal((await f.preflight({ sessionId })).ok, false);
    assert.equal(changed, true);
    assert.deepEqual(f.calls.prompts, []);
  }
});

test('parent mutation or peer replacement at the final authorization boundary prevents a child dispatch', async (t) => {
  for (const mutate of [
    (f) => { f.services.connection.browserPeer = { ...f.peer }; },
    (f) => { f.archived.push('controller'); },
    (f) => { f.workspaces[0].sessionIds = f.workspaces[0].sessionIds.filter((id) => id !== 'controller'); },
    (f) => { f.event('controller', { type: 'tool/result', data: { meta: { playgroundWorkflow: { kind: 'task',
      task: { mode: 'author', baseUrl, challengeId } } } } }); },
  ]) {
    const f = await fixture(t);
    f.services.remoteAccess.decide = ({ action }) => {
      if (action === 'subagents/prompt') mutate(f);
      return { kind: 'allow' };
    };
    assert.equal((await f.preflight()).ok, false);
    assert.deepEqual(f.calls.prompts, []);
  }
});

test('picker provides the native address required to open a child task', async (t) => {
  const f = await fixture(t);
  const result = await f.query({ action: 'list' });
  assert.deepEqual(result.tasks.find((item) => item.sessionId === 'child').address,
    { parentSessionId: 'controller', childSessionId: 'child', mode: 'continuable' });
  assert.equal(result.tasks.find((item) => item.sessionId === 'standalone').address, 'standalone');
});

test('[M2] solution picker routes preflight and quota-verified submission directly to active workspace controller', async (t) => {
  const f = await fixture(t);
  // Preflight via active controller succeeds with controller-delegated guidance.
  const pre = await f.preflight({ sessionId: 'controller' });
  assert.equal(pre.ok, true);
  assert.equal(pre.status, 'dispatched');
  assert.equal(f.calls.prompts.length, 1);
  assert.equal(f.calls.prompts[0].kind, 'session');
  assert.equal(f.calls.prompts[0].request.sessionId, 'controller');
  assert.match(f.calls.prompts[0].request.content[0].text, /请安排对赛题 "challenge" 运行官方预检（仅校验，不提交）/);

  // Submission via active controller enforces askFirst quota check and dispatches with controllerDelegated=true.
  f.state.statement = '每人每天最多提交 2 次。';
  const req = await f.submit({ action: 'request' }, { sessionId: 'controller' });
  assert.equal(req.ok, true);
  assert.equal(req.status, 'awaiting_user');
  assert.equal(req.submission.controllerDelegated, true);
  assert.equal(req.submission.challengeId, challengeId);
  assert.equal(f.calls.prompts.length, 1, 'awaiting_user does not dispatch until confirmed');

  const confirmed = await f.submit({ action: 'confirm_quota', requestId: req.submission.requestId }, { sessionId: 'controller' });
  assert.equal(confirmed.ok, true);
  assert.equal(confirmed.status, 'dispatched');
  assert.equal(f.calls.prompts.length, 2);
  assert.match(f.calls.prompts[1].request.content[0].text, /请安排提交赛题.*challenge/);
  assert.match(f.calls.prompts[1].request.content[0].text, /已由用户在工作台确认提交风险/);
  // Controller stays valid (no controller_conflict) because state.task remains null!
  const listed = await f.query({ action: 'list' });
  assert.equal(listed.tasks[0].sessionId, 'controller');
  assert.equal(listed.tasks[0].state.submission.status, 'dispatched');
});

test('[M2 Plan C] read-only preview returns live quota without mutating state, and verified previewId enables 1-click confirmed dispatch', async (t) => {
  const f = await fixture(t);
  f.state.statement = '每人每天最多提交 5 次。';
  // Read-only preview returns live policy and previewId without dispatching or recording awaiting_user.
  const preview = await f.submit({ action: 'preview' }, { sessionId: 'controller' });
  assert.equal(preview.ok, true);
  assert.ok(preview.preview?.previewId);
  assert.equal(preview.preview.policy.askFirst, true);
  assert.equal(preview.preview.limits[0].limit, 5);
  assert.equal(f.calls.prompts.length, 0);
  const statusAfterPreview = await f.submit({ action: 'status' }, { sessionId: 'controller' });
  assert.equal(statusAfterPreview.submission, null, 'preview never mutates stored submission state');

  // If materials change after preview, Host rejects auto-confirm and safely falls back to awaiting_user.
  const changed = await f.submit({ action: 'request', previewId: preview.preview.previewId, outputs_path: f.workspaces[1].path }, { sessionId: 'controller' });
  assert.equal(changed.ok, true);
  assert.equal(changed.status, 'awaiting_user');
  assert.equal(f.calls.prompts.length, 0);

  // Cancel awaiting_user, run fresh preview, then confirm in 1 click with matching context.
  await f.submit({ action: 'cancel', requestId: changed.submission.requestId }, { sessionId: 'controller' });
  const freshPreview = await f.submit({ action: 'preview' }, { sessionId: 'controller' });
  assert.equal(freshPreview.ok, true);
  const dispatched = await f.submit({ action: 'request', previewId: freshPreview.preview.previewId }, { sessionId: 'controller' });
  assert.equal(dispatched.ok, true);
  assert.equal(dispatched.status, 'dispatched');
  assert.equal(dispatched.submission.quotaConfirmed, true);
  assert.equal(f.calls.prompts.length, 1);

  // A consumed previewId cannot be replayed on a subsequent request.
  await f.submit({ action: 'cancel', requestId: dispatched.submission.requestId }, { sessionId: 'controller' });
  const replay = await f.submit({ action: 'request', previewId: freshPreview.preview.previewId }, { sessionId: 'controller' });
  assert.equal(replay.ok, true);
  assert.equal(replay.status, 'awaiting_user', 'consumed previewId must not authorize a second dispatch');

  // Preview never wakes a cold subagent child and requires execute permission.
  f.agents.delete('child');
  const coldPreview = await f.submit({ action: 'preview' }, { sessionId: 'child' });
  assert.equal(coldPreview.ok, false);
  assert.equal(f.calls.prompts.length, 1, 'cold child preview must not queue a wake prompt');

  f.state.deny.add('session/prompt');
  const deniedPreview = await f.submit({ action: 'preview' }, { sessionId: 'controller' });
  assert.equal(deniedPreview.ok, false);
  assert.equal(deniedPreview.error.code, 'permission_denied');
});

test('[dsh-0.3.0] solution picker accepts per-login owner Peer from connection.createPeer and rejects non-owners, headless peers, and forged objects', async (t) => {
  class DshPeer {
    constructor({ principal, interactions = 'answer' }) {
      this.principal = principal;
      this.interactions = interactions;
      this._abort = new AbortController();
      this.signal = this._abort.signal;
    }
    dispose() { this._abort.abort(); }
  }
  const f = await fixture(t);
  const browserPeer = new DshPeer({ principal: { kind: 'owner' } });
  f.services.connection = {
    browserPeer,
    createPeer: (options) => new DshPeer(options),
  };
  const desktopPeer = f.services.connection.createPeer({ principal: { kind: 'owner' } });
  f.ctx.invocation = { peer: desktopPeer };
  const listed = await f.query({ action: 'list' });
  assert.equal(listed.ok, true);
  assert.ok(listed.tasks.length > 0);

  for (const badPeer of [
    f.services.connection.createPeer({ principal: { kind: 'share-viewer', shareId: 's1' } }),
    f.services.connection.createPeer({ principal: { kind: 'owner' }, interactions: 'none' }),
    { principal: { kind: 'owner' }, interactions: 'answer', signal: new AbortController().signal },
  ]) {
    f.ctx.invocation = { peer: badPeer };
    const rejected = await f.query({ action: 'list' });
    assert.equal(rejected.ok, false);
    assert.equal(rejected.error.code, 'user_action_required');
  }

  desktopPeer.dispose();
  f.ctx.invocation = { peer: desktopPeer };
  assert.equal((await f.query({ action: 'list' })).error.code, 'user_action_required');
});
