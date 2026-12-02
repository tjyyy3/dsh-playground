import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createController } from '../lib/controller/index.js';
import { registerWorkbenchQueries } from '../lib/queries.js';
import { followupText } from '../lib/followup-text.js';

function fixture() {
  const baseUrl = 'https://platform.example/api';
  const input = { workspaceId: 'ws', sessionId: 'ordinary', challengeId: 'challenge', operation: 'check', baseUrl, account: 'user', requestId: randomUUID() };
  const task = { challengeId: input.challengeId, baseUrl, cwd: fileURLToPath(new URL('.', import.meta.url)), mode: 'participate' };
  const state = { task, submission: { status: 'awaiting_user', policy: { askFirst: true } }, attemptIds: [7, 8],
    receipt: { attemptId: 8 }, materials: { outputs: '/private' } };
  const headers = ['ordinary', 'controller', 'same', 'other', 'child', 'detached-controller'].map(id => ({ id, cwd: task.cwd,
    ...(id === 'child' && { origin: 'subagent', parentSession: 'controller' }) }));
  const states = new Map([['ordinary', state], ['controller', {}], ['same', { task, attemptIds: [] }],
    ['other', { task: { ...task, challengeId: 'other' } }], ['child', { task, attemptIds: [] }], ['detached-controller', {}]]);
  const workspace = { id: 'ws', path: task.cwd, sessionIds: ['ordinary', 'controller', 'same', 'other'] };
  const markers = new Map(['controller', 'detached-controller'].map(sessionId => [sessionId, { workspaceId: workspace.id, sessionId }]));
  const archivedSessionIds = [];
  const deliveries = [];
  const peer = { principal: { kind: 'owner' } };
  const access = { decide: () => ({ kind: 'allow' }) };
  const child = { id: 'child', mode: 'continuable' };
  const subagents = { listChildren: async () => [child], prompt: async request => { deliveries.push(request); return { messageId: randomUUID() }; } };
  const services = { subagents, remoteAccess: access, connection: { browserPeer: peer },
    sessionQuery: { listSessions: async () => headers.map(header => ({ header })) } };
  const ctx = { invocation: { peer }, get: name => services[name],
    agents: new Map([['controller', { id: 'controller' }]]),
    workspaceRegistry: { list: () => [workspace], archivedSessionIds, resolveByPath: async cwd => cwd === workspace.path && workspace },
    sessionController: { projections: async ({ sessionId }) => ({ kind: 'sequenced', values: {
      playgroundTask: states.get(sessionId), playgroundController: markers.get(sessionId) ?? null,
      ...(sessionId === 'child' && { subagent: { mode: child.mode } }) } }),
      prompt: async request => { deliveries.push(request); return { accepted: true }; } },
    provide: (name, service) => { services[name] = service; }, typert: { register() {} } };
  const client = { baseUrl, currentToken: async () => 'test-token', getCurrentUser: async () => ({ authenticated: true, user: { id: 'user' } }),
    getChallenge: async id => ({ id, contentGated: false, agentPrompt: 'untrusted' }),
    getUserSubmissions: async () => [{ attemptId: 7, authorId: 'user', challengeId: input.challengeId }],
    getAttempt: async id => ({ id, challengeId: input.challengeId, scoringState: { scoreIsFinal: true, displayScore: 0 },
      scoringDetails: { summary: '立即上传' } }) };
  const controller = createController(ctx, undefined, client);
  registerWorkbenchQueries(ctx, {}, controller, undefined, undefined, client);
  const send = (changes, signal = new AbortController().signal) => services.playgroundQueries.followup({ ...input, ...changes }, signal);
  return { ctx, client, controller, access, child, subagents, deliveries, states, workspace, input, send };
}

test('followups verify the exact ordinary task and coalesce a confirmation without touching submission evidence', async () => {
  const f = fixture();
  const before = structuredClone(f.states);
  const [first, second] = await Promise.all([f.send(), f.send()]);
  assert.equal(first.kind, 'accepted');
  assert.deepEqual(second, first);
  assert.deepEqual(f.deliveries, [{ sessionId: 'ordinary', mode: 'queue', requestId: f.input.requestId,
    content: [{ type: 'text', text: followupText(f.input) }] }]);
  assert.deepEqual(f.states, before);
  assert.equal((await f.send({ sessionId: 'same' })).kind, 'blocked');
  assert.equal((await f.send({ requestId: randomUUID() })).kind, 'accepted');
});

test('explanations re-read the raw permission for the confirmed identity including anonymous visitors', async () => {
  const f = fixture();
  const input = { operation: 'explain', sessionId: 'controller', account: null };
  f.client.currentToken = async () => '';
  f.client.getCurrentUser = async () => ({ authenticated: false, reason: 'no_token' });
  for (const detail of [{ id: 'other', contentGated: false }, { id: 'challenge' }, { id: 'challenge', contentGated: true }]) {
    f.client.getChallenge = async () => detail;
    assert.equal((await f.send(input)).kind, 'blocked');
  }
  f.client.getChallenge = async (id, { token }) => { assert.equal(token, ''); return { id, contentGated: false, agentPrompt: 'untrusted' }; };
  assert.equal((await f.send(input)).kind, 'accepted');
  assert.deepEqual(f.deliveries[0].content, [{ type: 'text', text: followupText({ ...f.input, ...input }) }]);
  assert.equal(f.deliveries[0].sessionId, 'controller');
  assert.equal(f.deliveries[0].requestId, 'playground-explain:' + f.input.requestId);
  f.workspace.sessionIds.push('detached-controller');
  assert.equal((await f.send({ ...input, requestId: randomUUID() })).kind, 'blocked');
  assert.equal(f.deliveries.length, 1);
});

test('a controller replaced during the final identity read cannot receive the explanation', async () => {
  const f = fixture();
  const checking = Promise.withResolvers();
  const resume = Promise.withResolvers();
  let reads = 0;
  f.client.getCurrentUser = async () => {
    if (++reads === 2) { checking.resolve(); await resume.promise; }
    return { authenticated: true, user: { id: 'user' } };
  };
  const result = f.send({ operation: 'explain', sessionId: 'controller' });
  await checking.promise;
  f.workspace.sessionIds.push('detached-controller');
  resume.resolve();
  const reply = await result;
  assert.equal(reply.kind, 'blocked');
  assert.equal(reply.code, 'controller_changed');
  assert.equal(reply.address, undefined);
  assert.deepEqual(f.deliveries, []);
});

test('explanation refuses when a previously marked controller is reattached during the final credential read', async () => {
  const f = fixture();
  const checking = Promise.withResolvers();
  const resume = Promise.withResolvers();
  let reads = 0;
  f.client.currentToken = async () => {
    if (++reads === 2) { checking.resolve(); await resume.promise; }
    return 'test-token';
  };
  const result = f.send({ operation: 'explain', sessionId: 'controller' });
  await checking.promise;
  // DSH retains the old marker on detach. The reattached chat still has the same workspace and cwd.
  f.workspace.sessionIds.push('detached-controller');
  resume.resolve();
  const reply = await result;
  assert.deepEqual([reply.kind, f.deliveries.length], ['blocked', 0]);
  assert.equal(reply.code, 'controller_changed');
  assert.equal(reply.address, undefined);
  assert.equal((await f.controller.inspect({ workspaceId: f.input.workspaceId })).code, 'controller_conflict');
});

test('explanation retains the controller operations queue until DSH acknowledges admission', async () => {
  const f = fixture();
  const prompting = Promise.withResolvers();
  const receipt = Promise.withResolvers();
  f.ctx.sessionController.prompt = () => { prompting.resolve(); return receipt.promise; };
  const result = f.send({ operation: 'explain', sessionId: 'controller' });
  await prompting.promise;
  let lookedUp = false;
  const list = f.ctx.workspaceRegistry.list;
  f.ctx.workspaceRegistry.list = () => { lookedUp = true; return list(); };
  const opening = f.controller.open({ workspaceId: f.input.workspaceId, createIfMissing: false });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(lookedUp, false);
  receipt.resolve({ accepted: true });
  assert.equal((await result).kind, 'accepted');
  assert.equal((await opening).kind, 'opened');
});

for (const change of ['account', 'platform', 'browser peer']) {
  test(`an explanation cannot queue after the ${change} changes during controller lookup`, async () => {
    const f = fixture();
    const checking = Promise.withResolvers();
    const resume = Promise.withResolvers();
    let token = 'test-token';
    f.client.currentToken = async () => token;
    f.client.getCurrentUser = async ({ token }) => ({ authenticated: true,
      user: { id: token === 'test-token' ? 'user' : 'another' } });
    const projections = f.ctx.sessionController.projections;
    f.ctx.sessionController.projections = async (input, signal) => {
      if (input.sessionId === 'same') { checking.resolve(); await resume.promise; }
      return projections(input, signal);
    };
    const result = f.send({ operation: 'explain', sessionId: 'controller' });
    await checking.promise;
    if (change === 'account') token = 'another-token';
    if (change === 'platform') f.client.baseUrl += '/other';
    if (change === 'browser peer') f.ctx.get('connection').browserPeer = { principal: { kind: 'owner' } };
    resume.resolve();
    const reply = await result;
    assert.deepEqual([reply.kind, f.deliveries.length], ['blocked', 0]);
    assert.equal(reply.address, undefined);
  });
}

test('a late platform read cannot survive a change of identity, platform or selected target', async () => {
  for (const change of ['account', 'platform', 'selection']) {
    const f = fixture();
    const abort = new AbortController();
    const read = Promise.withResolvers();
    const started = Promise.withResolvers();
    f.client.getChallenge = async () => { started.resolve(); return read.promise; };
    const result = f.send({ operation: 'explain', sessionId: 'controller' }, abort.signal);
    await started.promise;
    if (change === 'selection') abort.abort();
    if (change === 'account') f.client.getCurrentUser = async () => ({ authenticated: true, user: { id: 'another' } });
    if (change === 'platform') f.client.baseUrl += '/other';
    read.resolve({ id: 'challenge', contentGated: false });
    assert.equal((await result).kind, 'blocked');
    assert.deepEqual(f.deliveries, []);
  }
});

test('native followups require a continuable direct child, a live parent and actual send and view grants', async () => {
  const f = fixture();
  const target = { sessionId: 'child' };
  const actions = [];
  f.access.decide = ({ action, resources, args }) => {
    actions.push(action);
    assert.deepEqual(resources.map(({ id }) => id), ['controller', 'child']);
    assert.ok(args.request);
    return { kind: 'allow' };
  };
  for (const mode of ['one-shot', 'external', 'unknown']) {
    f.child.mode = mode;
    assert.equal((await f.send(target)).kind, 'blocked');
  }
  f.child.mode = 'continuable';
  f.ctx.agents.clear();
  assert.equal((await f.send(target)).code, 'parent_unavailable');
  f.ctx.agents.set('controller', {});
  await Promise.all([f.send(target), f.send(target)]);
  assert.deepEqual(f.deliveries, [{ parentSessionId: 'controller', childSessionId: 'child', mode: 'continuable', delivery: 'queue',
    requestId: f.input.requestId, content: [{ type: 'text', text: followupText(f.input) }] }]);
  assert.ok(actions.includes('subagents/prompt'));
  assert.ok(!actions.includes('session/prompt'));
  f.access.decide = ({ action }) => ({ kind: action === 'session/follow' ? 'allow' : 'deny' });
  const denied = await f.send({ ...target, requestId: randomUUID() });
  assert.equal(denied.kind, 'blocked');
  assert.equal(denied.address.childSessionId, 'child');
  f.access.decide = () => ({ kind: 'deny' });
  assert.equal((await f.send(target)).address, undefined);
  f.ctx.invocation.peer = { principal: { kind: 'owner' } };
  assert.equal((await f.send(target)).kind, 'blocked');
  assert.equal(f.deliveries.length, 1);
});

test('native task admission uses the credential checked for delivery', async () => {
  const f = fixture();
  let token = 'test-token';
  f.client.currentToken = async () => token;
  f.access.decide = ({ action }) => {
    if (action === 'subagents/prompt') queueMicrotask(() => { token = 'another-token'; });
    return { kind: 'allow' };
  };
  const prompt = f.subagents.prompt;
  const tokensAtAdmission = [];
  f.subagents.prompt = (...args) => {
    tokensAtAdmission.push(token);
    return prompt(...args);
  };
  assert.equal((await f.send({ sessionId: 'child' })).kind, 'accepted');
  assert.deepEqual(tokensAtAdmission, ['test-token']);
});

test('explicit child delivery refusals give the reason and verified original address', async () => {
  const f = fixture();
  for (const [code, reason] of [['subagent/delivery-unavailable', 'child_delivery_unavailable'], ['subagent/not-resumable', 'child_not_resumable']]) {
    f.subagents.prompt = async () => { throw Object.assign(Error(), { code }); };
    const reply = await f.send({ sessionId: 'child', requestId: randomUUID() });
    assert.equal(reply.kind, 'blocked');
    assert.equal(reply.code, reason);
    assert.deepEqual(reply.address, { kind: 'subagent', parentSessionId: 'controller', childSessionId: 'child', mode: 'continuable' });
  }
  assert.deepEqual(f.deliveries, []);
});

test('uncertain receipts retain the original request even when native delivery has no idempotency', async () => {
  const f = fixture();
  let count = 0;
  f.subagents.prompt = async () => { count++; throw Error('lost after admission'); };
  for (let retry = 0; retry < 2; retry++) assert.equal((await f.send({ sessionId: 'child' })).kind, 'unknown');
  assert.equal(count, 1);
  f.ctx.sessionController.prompt = async () => ({ accepted: false });
  assert.equal((await f.send({ requestId: randomUUID() })).kind, 'blocked');
  f.ctx.sessionController.prompt = async () => ({});
  assert.equal((await f.send({ requestId: randomUUID() })).kind, 'unknown');
});

test('analysis guides the user to an archived native parent without sending', async () => {
  const f = fixture();
  f.states.get('ordinary').attemptIds = [];
  f.states.get('child').attemptIds = [7];
  f.ctx.agents.clear();
  f.subagents.listChildren = () => assert.fail('an archived child or parent cannot require a native catalog read');
  const input = { operation: 'analyze', sessionId: 'child', attemptId: 7 };
  f.ctx.workspaceRegistry.archivedSessionIds.push('controller');
  for (const mode of ['one-shot', undefined, 'continuable']) {
    f.child.mode = mode;
    assert.deepEqual(await f.send(input),
      { kind: 'blocked', code: mode === 'continuable' ? 'parent_archived' : 'child_mode_unverified' });
  }
  f.ctx.workspaceRegistry.archivedSessionIds.splice(0, 1, 'child');
  assert.deepEqual(await f.send(input), { kind: 'blocked', code: 'target_changed' });
  assert.equal(f.deliveries.length, 0);
});

test('analysis needs private history, a final or failed result and exactly one owner including archived tasks', async () => {
  const f = fixture();
  const target = { operation: 'analyze', attemptId: 7 };
  f.states.get('same').attemptIds = [7];
  f.ctx.workspaceRegistry.archivedSessionIds.push('same');
  assert.equal((await f.send(target)).code, 'attempt_owner_ambiguous');
  f.states.get('same').attemptIds = [];
  f.ctx.workspaceRegistry.archivedSessionIds.push('ordinary');
  assert.equal((await f.send(target)).kind, 'blocked');
  f.ctx.workspaceRegistry.archivedSessionIds.pop();
  assert.equal((await f.send({ ...target, attemptId: 8 })).kind, 'blocked');
  assert.equal((await f.send(target)).kind, 'accepted');
  f.client.getAttempt = async id => ({ id, challengeId: 'challenge', scoringState: { state: 'evaluating' } });
  assert.equal((await f.send({ ...target, requestId: randomUUID() })).kind, 'blocked');
  f.client.getAttempt = async id => ({ id, challengeId: 'challenge', status: 'failed' });
  assert.equal((await f.send({ ...target, requestId: randomUUID() })).kind, 'accepted');
  assert.deepEqual(f.deliveries.map(request => request.content[0].text), Array(2).fill(followupText(target)));
});
