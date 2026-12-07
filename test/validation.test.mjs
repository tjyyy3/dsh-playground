import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createValidation } from '../lib/validation.js';

const baseUrl = 'https://playground.example/api';
const workspaceId = 'workspace';
const attemptId = 101;
const challengeId = 'test-challenge';
const token = 'fixture-secret';
const controllerId = 'controller';
const taskId = 'original-task';
const userRequest = '请根据提交 #101 拟定一份验证计划。';

async function fixture(t) {
  const dataDir = await mkdtemp(join(tmpdir(), 'playground-validation-'));
  t.after(() => rm(dataDir, { recursive: true, force: true }));
  const calls = { wake: [], child: [], permissions: [], detail: [] };
  const controllerAgent = { id: controllerId, session: { id: controllerId } };
  const childAgent = { id: taskId, session: { id: taskId } };
  const otherAgent = { id: 'other', session: { id: 'other' } };
  const workspace = { id: workspaceId, sessionIds: [controllerId], path: dataDir };
  const peer = { principal: { kind: 'owner' } };
  const session = { inheritedEventCount: 0, events: [] };
  const state = {
    account: 'account', author: 'account', token, mode: 'continuable', linked: [taskId], archive: [],
    score: 0, final: true, public: true, updatedAt: '2026-11-02T13:00:00Z', denied: new Set(),
    wake: async () => ({ accepted: true }), child: async () => ({ messageId: 'native-receipt' }),
  };
  const subagents = {
    async prompt(request) {
      calls.child.push(request);
      return state.child(request);
    },
  };
  const services = {
    connection: { browserPeer: peer },
    remoteAccess: { decide(args) {
      calls.permissions.push(args);
      return { kind: state.denied.has(args.action) ? 'deny' : 'allow' };
    } },
    sessionQuery: { readSession: async () => session },
    subagents,
  };
  const ctx = {
    get: (name) => services[name],
    agents: new Map([controllerAgent, childAgent, otherAgent].map((agent) => [agent.id, agent])),
    sessionProjections: { stateOf: (session) => session.id === controllerId ? { marker: { workspaceId, sessionId: controllerId } } : undefined },
    workingDirectory: { get: () => dataDir },
    workspaceRegistry: { list: () => [workspace], resolveByPath: async () => workspace, archivedSessionIds: state.archive },
    sessionController: { async prompt(request) {
      calls.wake.push(request);
      return state.wake(request);
    } },
  };
  const client = {
    baseUrl, currentToken: async () => state.token,
    async getCurrentUser(options) {
      assert.equal(options.token, state.token);
      return { authenticated: true, baseUrl, user: { id: state.account } };
    },
    async getAttempt(id, options) {
      assert.equal(id, attemptId);
      assert.equal(options.token, state.token);
      assert.equal(options.includeScoringDetails, true);
      assert.equal(options.sync, false);
      calls.detail.push(id);
      return { id, challengeId, authorId: state.author, createdAt: '2026-11-01T12:00:00Z', updatedAt: state.updatedAt,
        scoringState: { scoreIsFinal: state.final, displayScore: state.score, scoreMax: 12 },
        scoringDetails: { summary: `Use cases. Bearer ${token}` } };
    },
    getUserSubmissions: async () => [{ attemptId, challengeId, authorId: state.author, isAgentSubmission: state.confirmedAgent === true }],
    getChallenge: async () => ({ id: challengeId, contentGated: !state.public, content: 'private full statement text' }),
  };
  const controller = {
    inspect: async () => ({ kind: 'existing', sessionId: controllerId }),
    tasks: async () => ({ kind: 'ready', linkedChildIds: state.linked,
      rows: state.linked.map((childId) => ({ childId, mode: state.mode })) }),
    async resolveChildTask({ childId }) {
      const task = { baseUrl, challengeId, mode: 'participate' };
      return { state: { task, attemptIds: childId === 'unrelated' ? [9] : [attemptId] }, task, label: 'QA Target', mode: state.resolvedMode ?? state.mode };
    },
  };
  const make = () => createValidation({ ctx, client, controller, dataDir });
  const f = { dataDir, state, calls, peer, services, session, make, validation: make() };
  f.query = (action, fields, invocation = { peer }) => f.validation.query({ action, workspaceId, ...fields }, invocation);
  f.tool = (action, fields, agent = controllerAgent) => f.validation.tool({ action, ...fields }, { agent });
  f.plan = (id, fields) => f.tool('plan', { id, summary: 'Check locally', steps: ['Run existing tests'], ...fields }, childAgent);
  f.begin = (id) => f.tool('begin', { id }, childAgent);
  f.report = (id, fields) => f.tool('report', { id, summary: 'Ran the tests', changes: [], outcome: 'Checks passed', ...fields }, childAgent);
  f.other = otherAgent;
  return f;
}

function entry(response, status) {
  assert.equal(response.kind, 'ready', JSON.stringify(response));
  assert.equal(response.entries.length, 1);
  assert.equal(response.entries[0].status, status);
  return response.entries[0];
}

test('one Browser record follows the exact child through planning, confirmation and report', async (t) => {
  const f = await fixture(t);
  f.state.linked.push('unrelated');
  const starts = await Promise.all([f.query('start', { attemptId, constraint: 'Keep input fixed' }), f.query('start', { attemptId })]);
  const original = entry(starts[0], 'controller_received');
  const { id } = original;
  assert.equal(starts[1].entries[0].id, id);
  assert.equal(original.origin, 'score');
  assert.equal(original.sourceCreatedAt, '2026-11-01T12:00:00.000Z');
  assert.ok(Number.isFinite(Date.parse(original.createdAt)));
  assert.equal(original.score, 0);
  assert.equal(original.scoreMax, 12);
  assert.equal(f.calls.wake.length, 1);
  assert.equal(f.calls.child.length, 0);
  assert.equal((await f.tool('forward', { id }, f.other)).code, 'not_controller');
  const forwarded = await Promise.all([f.tool('forward', { id }), f.tool('forward', { id })]);
  assert.ok(forwarded.some((response) => response.entries[0].status === 'planning'));
  for (const response of forwarded) assert.equal(response.entries[0].id, id);
  entry(await f.query('list'), 'planning');
  assert.equal(f.calls.child.length, 1);
  assert.equal(entry(await f.query('list'), 'planning').deliveries.plan.messageId, 'native-receipt');
  assert.equal(f.calls.child[0].childSessionId, taskId);
  assert.match(f.calls.child[0].content[0].text, /Keep input fixed/);
  assert.match(f.calls.child[0].content[0].text, /Use cases/);
  assert.match(f.calls.child[0].content[0].text, /private full statement text/);
  assert.doesNotMatch(f.calls.child[0].content[0].text, /fixture-secret/);
  assert.match(f.calls.child[0].content[0].text, /Do not submit, upload/);
  assert.equal((await f.tool('plan', { id, summary: 'Fake', steps: ['No'] }, f.other)).code, 'not_original_task');
  entry(await f.plan(id, { criterion: 'No extra errors' }), 'plan_ready');
  assert.equal((await f.tool('forward', { id })).code, 'confirmation_required');
  assert.equal((await f.tool('forward', { id, confirmed: true })).code, 'invalid_input');
  assert.equal((await f.query('confirm', { id }, { peer: { ...f.peer } })).code, 'peer_unverified');
  assert.equal((await f.report(id)).code, 'phase_unavailable');
  assert.equal((await f.begin(id)).code, 'phase_unavailable');
  (await Promise.all([f.query('confirm', { id }), f.query('confirm', { id })])).forEach((response) => entry(response, 'dispatching'));
  assert.equal(f.calls.wake.length, 2);
  assert.equal(f.calls.child.length, 1);
  entry(await f.tool('forward', { id }), 'running');
  entry(await f.tool('forward', { id }), 'running');
  assert.equal((await f.tool('begin', { id }, f.other)).code, 'not_original_task');
  const started = entry(await f.begin(id), 'running');
  assert.ok(Number.isFinite(Date.parse(started.startedAt)));
  assert.equal(entry(await f.begin(id), 'running').startedAt, started.startedAt);
  assert.equal(f.calls.child.length, 2);
  assert.equal(new Set([...f.calls.wake, ...f.calls.child].map(({ requestId }) => requestId)).size, 4);
  assert.match(f.calls.child[1].content[0].text, /No extra errors/);
  const completed = entry(await f.report(id, { artifact: 'local-bundle.zip', outcome: `Observed 3 passes. Token: ${token}` }), 'completed');
  assert.equal(completed.score, 0);
  assert.equal(completed.createdAt, original.createdAt);
  assert.ok(Number.isFinite(Date.parse(completed.completedAt)));
  assert.doesNotMatch(completed.result.outcome, /fixture-secret/);
  assert.equal((await f.report(id)).code, 'phase_unavailable');
  assert.equal(entry(await f.query('note', { id, note: 'Compare on the next run' }), 'completed').note, 'Compare on the next run');
  f.validation = f.make();
  assert.equal(entry(await f.query('list'), 'completed').note, 'Compare on the next run');
  const raw = await readFile(join(f.dataDir, 'records.json'), 'utf8');
  assert.doesNotMatch(raw, /fixture-secret|private full statement text/);
  f.state.account = 'second-account';
  assert.deepEqual(await f.query('list'), { kind: 'ready', entries: [] });
  assert.equal((await f.query('note', { id, note: 'Other account' })).code, 'record_unavailable');
});

test('refuses unverified permissions, challenge, score, author, and native task evidence', async (t) => {
  const f = await fixture(t);
  const start = () => f.query('start', { attemptId });
  f.state.denied.add('subagents/prompt');
  assert.equal((await start()).code, 'permission_denied');
  f.state.denied.clear();
  f.state.author = 'another-author';
  const earlierDetailReads = f.calls.detail.length;
  assert.equal((await start()).code, 'attempt_owner_unverified');
  assert.equal(f.calls.detail.length, earlierDetailReads);
  f.state.author = 'account';
  f.state.final = false;
  assert.equal((await start()).code, 'attempt_result_unverified');
  f.state.final = true;
  f.state.public = false;
  assert.equal((await start()).code, 'challenge_unverified');
  f.state.public = true;
  f.state.linked.push('duplicate');
  assert.equal((await start()).code, 'attempt_owner_ambiguous');
  f.state.linked = [taskId];
  f.state.mode = 'one-shot';
  assert.equal((await start()).code, 'child_mode_unverified');
  f.state.mode = 'continuable';
  f.state.resolvedMode = 'one-shot';
  assert.equal((await start()).code, 'child_mode_unverified');
  assert.equal(f.calls.wake.length, 0);
  assert.equal(f.calls.child.length, 0);
});

test('accepts a confirmed Agent author from the signed-in account history', async (t) => {
  const f = await fixture(t);
  f.state.author = 'confirmed-agent';
  f.state.confirmedAgent = true;
  const original = entry(await f.query('start', { attemptId }), 'controller_received');
  assert.equal(original.authorId, 'confirmed-agent');
  entry(await f.tool('forward', { id: original.id }), 'planning');
  entry(await f.plan(original.id), 'plan_ready');
  f.state.confirmedAgent = false;
  assert.equal((await f.query('confirm', { id: original.id })).code, 'attempt_owner_unverified');
  assert.equal(f.calls.wake.length, 1);
  assert.equal(f.calls.child.length, 1);
});

test('uses an actual user chat request in the exact controller and shares the same record', async (t) => {
  const f = await fixture(t);
  assert.equal((await f.tool('request', { attempt_id: attemptId })).code, 'chat_request_unverified');
  f.session.events.push({ seq: 1, type: 'turn/start', data: { turn: 1 } },
    { seq: 2, type: 'user/message', data: { source: { kind: 'plugin' }, content: [{ type: 'text', text: userRequest }] } });
  assert.equal((await f.tool('request', { attempt_id: attemptId })).code, 'chat_request_unverified');
  const human = (seq, text) => ({ seq, type: 'user/message', data: { source: { kind: 'user' }, content: [{ type: 'text', text }] } });
  f.session.events.push(human(3, '不要根据提交 #101 拟定验证计划。'));
  assert.equal((await f.tool('request', { attempt_id: attemptId })).code, 'chat_request_unverified');
  f.session.events.push(human(4, '请根据提交 #101 或 #102 拟定验证计划。'));
  assert.equal((await f.tool('request', { attempt_id: attemptId })).code, 'chat_request_unverified');
  f.session.events.push(human(5, `“${userRequest}”是谁说的？`));
  assert.equal((await f.tool('request', { attempt_id: attemptId })).code, 'chat_request_unverified');
  f.session.events.push(human(6, `${userRequest}\n限制：只读`));
  assert.equal((await f.tool('request', { attempt_id: attemptId, constraint: '改写工作区' })).code, 'chat_request_unverified');
  assert.equal((await f.tool('request', { attempt_id: attemptId }, f.other)).code, 'not_controller');
  const { id, origin } = entry(await f.tool('request', { attempt_id: attemptId }), 'controller_received');
  assert.equal(origin, 'controller');
  assert.equal(entry(await f.query('start', { attemptId }), 'controller_received').id, id);
  assert.equal(f.calls.wake.length, 0);
  entry(await f.tool('forward', { id }), 'planning');
  assert.match(f.calls.child[0].content[0].text, /只读/);
  const markdown = 'Check locally\n\n- Review the input\n- Record the result\n\n    npm test';
  assert.equal(entry(await f.plan(id, { summary: markdown }), 'plan_ready').plan.summary, markdown);
  f.state.updatedAt = '2026-11-03T13:00:00Z';
  assert.equal((await f.query('confirm', { id })).code, 'attempt_result_changed');
  assert.equal(f.calls.wake.length, 0);
  f.session.events.push({ seq: 7, type: 'turn/end', data: { turn: 1 } }, { seq: 8, type: 'turn/start', data: { turn: 2 } });
  assert.equal((await f.tool('request', { attempt_id: attemptId })).code, 'chat_request_unverified');
});

test('early controller forwards and early child callbacks survive delayed acknowledgements', async (t) => {
  const f = await fixture(t);
  f.state.wake = async (request) => {
    const id = request.requestId.split(':')[1];
    const phase = request.requestId.split(':')[2];
    const wanted = phase === 'request' ? 'plan_ready' : 'completed';
    const forwards = await Promise.all([f.tool('forward', { id }), f.tool('forward', { id })]);
    assert.ok(forwards.some((response) => response.entries[0].status === wanted));
    return { accepted: true };
  };
  f.state.child = async (request) => {
    const [, id, phase] = request.requestId.split(':');
    if (phase === 'plan') entry(await f.plan(id), 'plan_ready');
    else entry(await f.report(id), 'completed');
    return { messageId: 'late-child-receipt' };
  };
  const { id } = entry(await f.query('start', { attemptId }), 'plan_ready');
  entry(await f.query('confirm', { id }), 'completed');
  assert.equal(f.calls.wake.length, 2);
  assert.equal(f.calls.child.length, 2);
});

test('a later composer request points to the existing score record without sending again', async (t) => {
  const f = await fixture(t);
  const initial = entry(await f.query('start', { attemptId }), 'controller_received');
  entry(await f.tool('forward', { id: initial.id }), 'planning');
  entry(await f.plan(initial.id), 'plan_ready');
  const messageTime = 1788307200000;
  f.session.events.push({ type: 'turn/start', seq: 19 }, { type: 'user/message', seq: 20, time: messageTime,
    data: { source: { kind: 'user' }, content: [{ type: 'text', text: userRequest }] } });
  const fromChat = entry(await f.tool('request', { attempt_id: attemptId }), 'plan_ready');
  assert.equal(fromChat.id, initial.id);
  assert.equal(fromChat.origin, 'score');
  assert.deepEqual(fromChat.composerRequest, { seq: 20, at: messageTime });
  assert.deepEqual(entry(await f.query('list'), 'plan_ready').composerRequest, fromChat.composerRequest);
  assert.deepEqual(entry(await f.tool('request', { attempt_id: attemptId }), 'plan_ready').composerRequest, fromChat.composerRequest);
  assert.equal(f.calls.wake.length, 1);
  assert.equal(f.calls.child.length, 1);
});

test('after a lost receipt and restart the exact task can resolve the state without another send', async (t) => {
  const f = await fixture(t);
  const { id } = entry(await f.query('start', { attemptId }), 'controller_received');
  f.state.child = async () => { throw Error('Lost admission reply'); };
  assert.equal(entry(await f.tool('forward', { id }), 'unknown').code, 'delivery_unknown');
  f.validation = f.make();
  entry(await f.tool('forward', { id }), 'unknown');
  entry(await f.query('start', { attemptId }), 'unknown');
  assert.equal((await f.tool('plan', { id, summary: 'Other task', steps: ['Wrong task'] }, f.other)).code, 'not_original_task');
  assert.equal(entry(await f.plan(id), 'plan_ready').deliveries.plan, undefined);
  entry(await f.query('confirm', { id }), 'dispatching');
  entry(await f.tool('forward', { id }), 'unknown');
  f.validation = f.make();
  assert.equal(entry(await f.query('list'), 'unknown').code, 'delivery_unknown');
  entry(await f.tool('forward', { id }), 'unknown');
  assert.equal(entry(await f.report(id), 'completed').deliveries.execute, undefined);
  assert.equal(f.calls.wake.length, 2);
  assert.equal(f.calls.child.length, 2);
});

test('retries a definite refusal only on an explicit browser retry and keeps the same validation', async (t) => {
  const f = await fixture(t);
  f.state.child = async () => { throw Object.assign(Error('Not accepted'), { code: 'subagent/delivery-unavailable' }); };
  const restriction = `${'Keep the files where they are. '.repeat(20)}Do not overwrite existing results.`;
  const { id } = entry(await f.query('start', { attemptId, constraint: restriction }), 'controller_received');
  const refused = entry(await f.tool('forward', { id }), 'blocked');
  assert.equal(refused.retryPlanning, true);
  entry(await f.query('start', { attemptId }), 'blocked');
  assert.equal(f.calls.wake.length, 1);
  const retry = () => f.query('start', { attemptId, retryId: id });
  const retried = await Promise.all([retry(), retry()]);
  assert.ok(retried.every((response) => response.entries[0].id === id));
  assert.equal(f.calls.wake.length, 2);
  f.state.child = async () => ({ messageId: 'retry-receipt' });
  const planning = entry(await f.tool('forward', { id }), 'planning');
  assert.equal(planning.constraint, restriction);
  assert.match(f.calls.child[1].content[0].text, /Do not overwrite existing results\./);
  assert.notEqual(f.calls.child[0].requestId, f.calls.child[1].requestId);
  entry(await f.plan(id), 'plan_ready');
  entry(await f.query('confirm', { id }), 'dispatching');
  entry(await f.tool('forward', { id }), 'running');
  entry(await f.report(id), 'completed');
  const note = `${'This is a separately verified observation. '.repeat(37)}The final line must survive.`;
  assert.equal(entry(await f.query('note', { id, note }), 'completed').note, note);
});
