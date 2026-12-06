import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, mkdir, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { apply, presentationMeta } from '../index.js';
import { registerTaskTools } from '../lib/host/tools.js';
import { createWorkflow, workflowProjection } from '../lib/workflow.js';
import { createPlaygroundClient } from '../lib/api.js';
import { createPlaygroundCli } from '../lib/cli.js';
import { registerWorkbenchQueries } from '../lib/queries.js';

async function fixture(t, { content = 'Submit using the official API.', counts = [], author = 5 } = {}) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'playground-handoff-')));
  t.after(() => rm(root, { recursive: true, force: true }));
  const cwd = join(root, 'workspace');
  await mkdir(cwd);
  for (const path of ['bundle.zip', 'trace.json', 'manifest.json']) await writeFile(join(cwd, path), 'invalid material content, never load me');
  const agent = { id: 'task', session: { id: 'task' }, status: 'running' };
  let state = { ...workflowProjection.init(), task: { challengeId: 'challenge-a', title: 'A', cwd, mode: 'participate', baseUrl: 'http://127.0.0.1:1/api' } };
  const calls = [];
  const hooks = new Map();
  const browserPeer = { signal: new AbortController().signal };
  const ctx = {
    workingDirectory: { get: () => cwd },
    workspaceRegistry: { resolveByPath: async (path) => await realpath(path) === cwd ? { id: 'workspace', path: cwd } : undefined },
    sessionProjections: { stateOf: () => state },
    agents: { get: (id) => id === agent.id ? agent : undefined },
    // DSH runs every middleware listener as one chain.
    on(name, handler) {
      const inner = hooks.get(name);
      hooks.set(name, inner ? (event, next) => handler(event, () => inner(event, next)) : handler);
    },
    sessionController: { prompt: async (request, signal) => {
      await deliverPrompt(request, signal);
      return { accepted: true };
    }, create: () => assert.fail('must not create a session') },
    get: () => ({ browserPeer }), invocation: { peer: browserPeer },
    provide: (_name, value) => { ctx.queries = value; },
    typert: { register: (value) => { ctx.descriptors = value.invocations; } },
  };
  const exec = { agent, signal: new AbortController().signal };
  async function deliverPrompt(request, admissionSignal) {
    if (admissionSignal?.aborted) return;
    const message = { id: 'host-item', role: 'user', content: request.content };
    const messages = [message];
    const signal = new AbortController().signal;
    const next = async () => ({ kind: 'enter', messages });
    const proposed = await (hooks.get('agent/pre-step')?.({ agent, messages, turn: 1, step: 1, signal }, next) ?? next());
    if (proposed.kind === 'enter') calls.push({ ...request, content: proposed.messages[0].content });
  }
  const client = {
    baseUrl: 'http://127.0.0.1:1/api',
    currentToken: async () => 'SYNTHETIC-TOKEN-DO-NOT-LOG',
    getCurrentUser: async () => ({ authenticated: true, user: { id: 5, name: 'Synthetic user', email: 'never-log@example.test' } }),
    getChallenge: async (id) => ({ id, title: 'A', content }),
    getUserSubmissions: async () => counts.map((item) => ({ attemptId: item.id, time: item.createdAt, authorId: 5, challengeId: 'challenge-a', countsTowardQuota: item.countsTowardQuota })),
    listMyAgents: async () => ({ items: [{ id: 9, name: 'Confirmed Agent', confirmed: true }] }),
    listAttempts: async () => ({ items: [] }),
    getAttempt: async (id) => ({ id, challengeId: 'challenge-a', authorId: author, status: 'submitted', scoringState: { state: 'queued', scoreIsFinal: false } }),
    createAttempt: () => assert.fail('retired uploader'),
    uploadBundle: () => assert.fail('retired uploader'),
  };
  const workflow = createWorkflow({ ctx, client, presentationMeta,
    cli: { submit: () => assert.fail('retired CLI submit'), precheck: () => assert.fail('retired precheck') } });
  ctx.commands = { execute: async (target, line, _attachments, signal) => {
    assert.equal(target, agent);
    // DSH reads the signal before running the command.
    if (signal.aborted) throw signal.reason;
    const result = await workflow.command({ agent: target, rawInput: line.slice('/playground '.length), signal });
    state = workflowProjection.apply(state, { type: 'command/done', data: result });
    return { result };
  } };
  registerWorkbenchQueries(ctx, workflow);
  const record = (value) => { state = workflowProjection.apply(state, { type: 'tool/result', data: { meta: presentationMeta({}, value) } }); };
  const submit = (input = { action: 'request' }, signal = exec.signal) => ctx.queries.submission({ sessionId: 'task', ...input }, signal);
  return { root, cwd, ctx, client, workflow, exec, calls, browserPeer, submit, record, deliverPrompt, state: () => state, setState: (value) => { state = value; } };
}

for (const route of ['CLI', 'API']) test('#74/#75: one click dispatches references to the existing Agent for an official ' + route + ' challenge', async (t) => {
  const f = await fixture(t, { content: 'Use the official ' + route + ' workflow.' });
  const input = { action: 'request', bundle_path: 'bundle.zip', trace_path: 'trace.json', manifest_path: 'manifest.json' };
  f.setState({ ...f.state(), prepared: { args: { bundle_path: 'stale.zip' }, files: [{ sha256: 'stale' }], checkId: 'retired-card' }, attemptIds: [12] });
  const [one, two] = await Promise.all([f.submit(input), f.submit(input)]);
  assert.equal(one.status, 'dispatched');
  assert.deepEqual(two, one);
  assert.equal(f.calls.length, 1);
  assert.equal(f.calls[0].sessionId, 'task');
  assert.deepEqual(one.submission.materials, { bundle_path: join(f.cwd, 'bundle.zip'), trace_path: join(f.cwd, 'trace.json'), manifest_path: join(f.cwd, 'manifest.json') });
  assert.deepEqual(one.submission.expectedAccount, { id: 5, name: 'Synthetic user' });
  assert.deepEqual(one.submission.attemptIds, [12]);
  assert.equal(one.submission.challengeId, 'challenge-a');
  assert.equal(one.submission.cwd, f.cwd);
  assert.equal(one.submission.workspaceId, 'workspace');
  assert.equal(one.submission.workspaceRoot, f.cwd);
  const prompt = f.calls[0].content[0].text;
  assert.match(prompt, /CLI 或 API/);
  assert.match(prompt, /track/);
  assert.doesNotMatch(prompt, /invalid material content|SYNTHETIC-TOKEN|never-log@example|stale.zip|retired-card|sha256/i);
  assert.equal(f.state().prepared, null);
  assert.equal((await f.submit(input)).alreadyDispatched, true);
  assert.equal(f.calls.length, 1);
});

test('unknown current-account quota alone allows ordinary handoff', async (t) => {
  const f = await fixture(t, { counts: [{ id: 1, createdAt: new Date().toISOString() }] });
  const result = await f.submit();
  assert.equal(result.status, 'dispatched');
  assert.equal(result.submission.counts.total, 1);
  assert.equal(result.submission.counts.counted, null);
  assert.match(result.submission.policy.announcement, /占名额次数未知/);
});

test('#74: an unloaded task resolves its existing Agent without creating a session or requiring another click', async (t) => {
  const f = await fixture(t);
  f.ctx.agents.get = () => undefined;
  const resolved = [];
  f.ctx.sessionController.resolveAgent = async (id) => { resolved.push(id); return { agent: f.exec.agent }; };
  assert.equal((await f.submit()).status, 'dispatched');
  assert.deepEqual(resolved, ['task']);
  assert.equal(f.calls.length, 1);
  assert.equal(f.calls[0].sessionId, 'task');
});

// DSH unloads an idle subagent child, refuses resolveAgent and session prompts for it, and reloads it on subagent delivery.
function unloadSubagentChild(f) {
  const { agent } = f.exec;
  agent.session.header = { origin: 'subagent' };
  let resident = false;
  const delivered = [];
  const steps = [];
  f.ctx.agents.get = (id) => resident && id === agent.id ? agent : undefined;
  f.ctx.sessionController.resolveAgent = async () => ({ error: Object.assign(new Error('session "task" is owned by subagent routing'),
    { code: 'session/agent-busy', details: { reason: 'use subagent delivery for this child session' } }) });
  f.ctx.sessionController.prompt = () => assert.fail('DSH refuses session prompts for subagent sessions');
  const subagents = { prompt: async (request) => {
    resident = true;
    delivered.push(request);
    // The child's model step starts while the Host is still handling the browser action.
    steps.push(f.deliverPrompt({ sessionId: request.childSessionId, content: request.content }));
    return { messageId: `message-${delivered.length}` };
  } };
  f.ctx.get = (key) => key === 'subagents' ? subagents : { browserPeer: f.browserPeer };
  return { delivered, steps: () => Promise.all(steps) };
}

for (const action of ['confirm_quota', 'cancel']) {
  test(`[pr185] ${action} wakes an unloaded subagent child and tells it the outcome`, async (t) => {
    const f = await fixture(t, { content: '每天最多提交 3 次' });
    const pending = await f.submit();
    assert.equal(pending.status, 'awaiting_user');
    const child = unloadSubagentChild(f);
    const result = await f.submit({ action, requestId: pending.submission.requestId });
    await child.steps();
    assert.ok(child.delivered.every((request) => request.childSessionId === 'task' && request.delivery === 'queue'));
    assert.match(child.delivered[0].content[0].text, /^playground-task-wake:/);
    if (action === 'confirm_quota') {
      assert.equal(result.status, 'dispatched');
      assert.equal(result.submission.quotaConfirmed, true);
      assert.equal(child.delivered.length, 2);
      // This fixture runs both steps concurrently, so only the set of messages is stable.
      assert.deepEqual(new Set(f.calls.map((call) => call.content[0].text.split('\n')[0])),
        new Set(['用户在 Playground 工作台确认了提交，交接内容随后送达。', '用户在 Playground 工作台明确请求提交当前任务。请在本会话执行本次请求，不创建任务或更换账号。']));
    } else {
      assert.equal(result.submission.status, 'not_created');
      assert.equal(child.delivered.length, 1);
      assert.match(f.calls[0].content[0].text, /^用户在 Playground 工作台取消了这次提交请求/);
    }
  });
}

test('[pr185] material decisions keep an unloaded child unloaded until the outcome reaches it', async (t) => {
  for (const decision of ['deny', 'authorize']) {
    const f = await fixture(t);
    const bundle_path = join(f.root, 'outside.zip');
    await writeFile(bundle_path, 'synthetic fixture');
    const request = await f.submit({ action: 'request', bundle_path });
    const child = unloadSubagentChild(f);
    const requestId = request.workflow.request.requestId;
    const status = await f.ctx.queries.materials({ action: 'status', sessionId: 'task' });
    assert.deepEqual(status.requests.map((item) => item.requestId), [requestId]);
    assert.equal(child.delivered.length, 0, 'reading status keeps the child unloaded');
    const changed = await f.ctx.queries.materials({ action: decision, sessionId: 'task', requestId, scope: 'operation' });
    assert.equal(changed.ok, true, changed.error?.message);
    if (decision === 'deny') {
      await child.steps();
      assert.equal(child.delivered.length, 1);
      assert.match(f.calls[0].content[0].text, /^用户在 Playground 工作台拒绝了这次提交所需的外部材料，提交没有派发/);
      continue;
    }
    assert.equal(child.delivered.length, 0, 'Allow records the grant without loading the child');
    const resumed = await f.submit(changed.input);
    await child.steps();
    assert.equal(resumed.status, 'dispatched');
    assert.deepEqual(new Set(f.calls.map((call) => call.content[0].text.split('\n')[0])),
      new Set(['用户在 Playground 工作台请求了提交，交接内容随后送达。', '用户在 Playground 工作台明确请求提交当前任务。请在本会话执行本次请求，不创建任务或更换账号。']));
  }
});

test('[pr185] a refused cancel tells the child the request is still standing', async (t) => {
  const f = await fixture(t, { content: '每天最多提交 3 次' });
  await f.submit();
  const child = unloadSubagentChild(f);
  const refused = await f.submit({ action: 'cancel', requestId: '00000000-0000-4000-8000-000000000000' });
  await child.steps();
  assert.equal(refused.error.code, 'request_not_pending');
  assert.equal(child.delivered.length, 1);
  assert.match(f.calls[0].content[0].text, /取消没有生效/);
});

test('[pr185] Allow on a check request resumes through taskCommand and tells the child', async (t) => {
  const f = await fixture(t);
  const bundle_path = join(f.root, 'outside.zip');
  await writeFile(bundle_path, 'synthetic fixture');
  const blocked = JSON.parse((await f.ctx.queries.taskCommand({ sessionId: 'task', input: { action: 'materials', bundle_path } }, f.exec.signal)).text);
  const child = unloadSubagentChild(f);
  const approved = await f.ctx.queries.materials({ action: 'authorize', sessionId: 'task', requestId: blocked.workflow.request.requestId, scope: 'operation' });
  assert.equal(approved.ok, true, approved.error?.message);
  const resumed = await f.ctx.queries.taskCommand({ sessionId: 'task', input: approved.input }, f.exec.signal);
  await child.steps();
  assert.equal(JSON.parse(resumed.text).ok, true);
  assert.equal(f.calls.length, 1);
  assert.match(f.calls[0].content[0].text, /^用户在 Playground 工作台允许了外部材料请求/);
});

test('[pr185] a denial stands when DSH cannot deliver its notice', async (t) => {
  const f = await fixture(t);
  const bundle_path = join(f.root, 'outside.zip');
  await writeFile(bundle_path, 'synthetic fixture');
  const request = await f.submit({ action: 'request', bundle_path });
  unloadSubagentChild(f);
  f.ctx.get('subagents').prompt = async () => { throw new Error('subagent "task" is unavailable'); };
  const denied = await f.ctx.queries.materials({ action: 'deny', sessionId: 'task', requestId: request.workflow.request.requestId });
  assert.equal(denied.ok, true, denied.error?.message);
  const status = await f.ctx.queries.materials({ action: 'status', sessionId: 'task' });
  assert.deepEqual(status.requests, []);
});

test('[pr185] actions without an outcome still give a woken child a round it can end', async (t) => {
  const f = await fixture(t, { content: '每天最多提交 3 次' });
  const submitting = unloadSubagentChild(f);
  const pending = await f.submit();
  await submitting.steps();
  // DSH unloads the child again before the user checks results.
  const reading = unloadSubagentChild(f);
  const results = await f.ctx.queries.taskCommand({ sessionId: 'task', input: { action: 'results' } }, f.exec.signal);
  await reading.steps();
  assert.equal(pending.status, 'awaiting_user');
  assert.equal(results.ok, true);
  assert.equal(submitting.delivered.length + reading.delivered.length, 2);
  assert.equal(f.calls.length, 2, 'no woken round is rejected');
  assert.ok(f.calls.every((call) => call.content[0].text.startsWith('用户在 Playground 工作台查看或更新了本任务')));
});

test('[pr185] revoke and archive use the retained record of an unloaded child', async (t) => {
  for (const change of ['revoke', 'archive']) {
    const f = await fixture(t);
    f.ctx.workspaceRegistry.archivedSessionIds = [];
    const bundle_path = join(f.root, 'outside.zip');
    await writeFile(bundle_path, 'synthetic fixture');
    const blocked = JSON.parse((await f.ctx.queries.taskCommand({ sessionId: 'task', input: { action: 'materials', bundle_path } }, f.exec.signal)).text);
    const approved = await f.ctx.queries.materials({ action: 'authorize', sessionId: 'task', requestId: blocked.workflow.request.requestId, scope: 'task' });
    assert.equal(approved.ok, true, approved.error?.message);
    const child = unloadSubagentChild(f);
    assert.equal((await f.ctx.queries.materials({ action: 'status', sessionId: 'task' })).grants.length, 1);
    if (change === 'revoke') {
      assert.equal((await f.ctx.queries.materials({ action: 'revoke', sessionId: 'task' })).ok, true);
      assert.equal((await f.ctx.queries.materials({ action: 'status', sessionId: 'task' })).grants.length, 0);
    } else {
      f.ctx.workspaceRegistry.archivedSessionIds = ['task'];
      assert.equal((await f.ctx.queries.materials({ action: 'status', sessionId: 'task' })).error.code, 'material_authorization_expired');
    }
    assert.equal(child.delivered.length, 0, 'neither change loads the child');
  }
});

test('#74: statement limits, used quota and recorded 429 wait for the verified browser answer', async (t) => {
  for (const setup of [
    { content: '每天最多提交 3 次' },
    { counts: [{ id: 1, createdAt: new Date().toISOString(), countsTowardQuota: true }] },
    { platform: true },
  ]) {
    const f = await fixture(t, setup);
    if (setup.platform) f.setState({ ...f.state(), submissionLimits: [{ challengeId: 'challenge-a', source: 'platform' }] });
    const pending = await f.submit();
    assert.equal(pending.status, 'awaiting_user');
    assert.equal(f.calls.length, 0);
    const input = { action: 'confirm_quota', requestId: pending.submission.requestId };
    for (const invocation of [undefined, { peer: { principal: { kind: 'owner' }, outcome: 'allowed-once' } }]) {
      f.ctx.invocation = invocation;
      assert.equal((await f.submit(input)).error.code, 'user_action_required');
      assert.equal(f.calls.length, 0);
      assert.notEqual(f.state().submission.quotaConfirmed, true);
    }
    f.ctx.invocation = { peer: f.browserPeer };
    const done = await f.submit(input);
    assert.equal(done.status, 'dispatched');
    assert.equal(done.submission.quotaConfirmed, true);
    assert.equal(f.calls.length, 1);
  }
});

test('#74: cancel, unavailable peer, expired confirmation and changed account never dispatch', async (t) => {
  const f = await fixture(t, { content: '每天最多提交 3 次' });
  const pending = await f.submit();
  await f.submit({ action: 'cancel', requestId: pending.submission.requestId });
  assert.equal(f.state().submission.status, 'not_created');
  assert.equal((await f.submit({ action: 'confirm_quota', requestId: pending.submission.requestId })).error.code, 'request_expired');
  const next = await f.submit();
  f.client.getCurrentUser = async () => ({ authenticated: true, user: { id: 6 } });
  assert.equal((await f.submit({ action: 'confirm_quota', requestId: next.submission.requestId })).error.code, 'request_changed');
  assert.equal(f.state().submission.status, 'not_created');
  f.ctx.get = () => undefined;
  assert.equal((await f.submit()).error.code, 'user_action_required');
  assert.equal(f.calls.length, 0);
});

test('#185: workbench task actions run in the task conversation through the Host', async (t) => {
  const f = await fixture(t);
  const schema = f.ctx.descriptors.find((item) => item.method === 'taskCommand').parameters[0].codec.create();
  assert.equal(schema.safeParse({ sessionId: 'task', input: { action: 'record_submission', id: 'x' } }).success, false);
  const result = await f.ctx.queries.taskCommand({ sessionId: 'task', input: { action: 'mode', mode: 'author' } }, f.exec.signal);
  assert.equal(result.ok, true);
  assert.deepEqual(JSON.parse(result.text).workflow, { kind: 'mode', mode: 'author' });
  assert.equal((await f.ctx.queries.taskCommand({ sessionId: 'other', input: { action: 'results' } }, f.exec.signal)).error.code, 'session_unavailable');
  f.ctx.get = () => undefined;
  assert.equal((await f.ctx.queries.taskCommand({ sessionId: 'task', input: { action: 'results' } }, f.exec.signal)).error.code, 'user_action_required');
});

test('#74: quota confirmation expires after restart or a changed statement limit and can be requested again', async (t) => {
  for (const change of ['restart', 'limit']) {
    const f = await fixture(t, { content: '每天最多提交 3 次' });
    const pending = await f.submit();
    if (change === 'restart') {
      const restarted = createWorkflow({ ctx: f.ctx, client: f.client, presentationMeta });
      f.ctx.commands.execute = async (agent, command, _attachments, signal) => {
        const result = await restarted.command({ agent, rawInput: command.slice('/playground '.length), signal });
        f.setState(workflowProjection.apply(f.state(), { type: 'command/done', data: result }));
        return { result };
      };
      registerWorkbenchQueries(f.ctx, restarted);
    } else f.client.getChallenge = async (id) => ({ id, title: 'A', content: '每天最多提交 1 次' });
    const refused = await f.submit({ action: 'confirm_quota', requestId: pending.submission.requestId });
    assert.equal(refused.ok, false);
    assert.equal(f.state().submission.status, 'not_created');
    assert.equal((await f.submit()).status, 'awaiting_user');
    assert.equal(f.calls.length, 0);
  }
});

test('#74/#75: external references retain operation and task scope without reading material content', async (t) => {
  const f = await fixture(t);
  const path = join(f.root, 'outside.zip');
  await writeFile(path, 'not a zip');
  const blocked = await f.submit({ action: 'request', bundle_path: path });
  assert.equal(blocked.error.code, 'material_authorization_required');
  assert.equal(f.calls.length, 0);
  const approved = await f.ctx.queries.materials({ action: 'authorize', sessionId: 'task', requestId: blocked.workflow.request.requestId, scope: 'operation' }, f.exec.signal);
  assert.equal((await f.submit(approved.input)).status, 'dispatched');
  assert.equal(f.calls.length, 1);
});

test('#74: track accepts official CLI/API IDs and preserves a created attempt when upload failed', async (t) => {
  const f = await fixture(t);
  await f.submit();
  const tracked = await f.workflow.track({ attempt_id: 41, submission_state: 'upload_failed', message: 'Official server rejected invalid format.' }, f.exec);
  f.record(tracked);
  assert.equal(f.state().receipt.attemptId, 41);
  assert.equal(f.state().receipt.error.code, 'upload_failed');
  assert.equal(f.state().submission.status, 'upload_failed');
  assert.deepEqual(f.state().attemptIds, [41]);
  assert.equal((await f.workflow.track({ attempt_id: 41 }, f.exec)).alreadyTracked, true);
  assert.equal(f.calls.length, 1);
  f.client.getAttempt = async (id) => ({ id, authorId: 5, challengeId: 'challenge-a', status: 'final', scoringState: { state: 'final', scoreIsFinal: true, finalScore: 0 } });
  f.record(await f.workflow.results({}, f.exec));
  assert.equal(f.state().submission.status, 'final');
  assert.equal(f.state().receipt.scoringState.finalScore, 0);
});

test('reading a prior receipt keeps the new submission pending until its own attempt is tracked', async (t) => {
  const f = await fixture(t);
  f.record(await f.workflow.track({ attempt_id: 7, submission_state: 'uploaded' }, f.exec));
  const { submission } = await f.submit();
  f.client.getAttempt = async (id) => ({ id, challengeId: 'challenge-a', authorId: 5, status: 'final' });
  const oldResult = await f.workflow.results({}, f.exec);
  f.record(oldResult);
  assert.equal(f.state().receipt.submissionState, 'final');
  assert.deepEqual(f.state().submission, submission);
  assert.equal((await f.submit()).alreadyDispatched, true);
  assert.equal(f.calls.length, 1);

  f.record(await f.workflow.track({ attempt_id: 8 }, f.exec));
  assert.equal(f.state().submission.attemptId, 8);
  assert.equal(f.state().submission.status, 'final');
  f.record(oldResult);
  assert.equal(f.state().receipt.attemptId, 8);
  assert.equal(f.state().submission.attemptId, 8);
});

test('a result waiting for counts cannot replace a newer same-attempt receipt and Agent report', async (t) => {
  const f = await fixture(t);
  await f.submit();
  f.record(await f.workflow.track({ attempt_id: 7, submission_state: 'created' }, f.exec));
  const counting = Promise.withResolvers();
  const release = Promise.withResolvers();
  f.client.getUserSubmissions = async () => { counting.resolve(); return release.promise; };
  const pending = f.workflow.results({}, f.exec);
  await counting.promise;

  try {
    f.client.getAttempt = async (id) => ({ id, challengeId: 'challenge-a', authorId: 5, status: 'final', score: 9,
      scoringState: { state: 'final', scoreIsFinal: true } });
    f.record(await f.workflow.reportSubmission({ attempt_id: 7, submission_state: 'uploaded', message: 'Upload confirmed.' }, f.exec));
  } finally {
    release.resolve([]);
  }
  const newer = f.state();
  const stale = await pending;
  assert.equal(stale.scoringState.state, 'queued');
  assert.equal(stale.workflow, undefined);
  f.record(stale);
  assert.deepEqual(f.state(), newer);
  assert.equal(f.state().receipt.score, 9);
  assert.equal(f.state().submission.status, 'final');
  assert.equal(f.state().receipt.agentReport.message, 'Upload confirmed.');

  const refreshed = await f.workflow.results({}, f.exec);
  f.record(refreshed);
  assert.deepEqual(f.state().receipt, newer.receipt);
  assert.equal(f.state().submissionCounts.total, 0);
});

test('replaying a delayed result keeps same-attempt settlement and Agent upload evidence', async (t) => {
  const f = await fixture(t);
  await f.submit();
  f.record(await f.workflow.track({ attempt_id: 7, submission_state: 'created' }, f.exec));
  const queued = await f.workflow.results({}, f.exec);

  f.client.getAttempt = async (id) => ({ id, challengeId: 'challenge-a', authorId: 5, status: 'final', score: 9,
    scoringState: { state: 'final', scoreIsFinal: true } });
  f.record(await f.workflow.results({}, f.exec));
  const settled = f.state();
  assert.equal(settled.submission.status, 'final');
  f.record(queued);
  assert.deepEqual(f.state(), settled);

  f.client.getAttempt = async (id) => ({ id, challengeId: 'challenge-a', authorId: 5, status: 'submitted', scoringState: { state: 'queued' } });
  f.record(await f.workflow.reportSubmission({ attempt_id: 7, submission_state: 'uploaded', message: 'Upload confirmed.' }, f.exec));
  const uploaded = f.state();
  assert.equal(uploaded.submission.status, 'uploaded');
  f.record(queued);
  assert.deepEqual(f.state(), uploaded);
});

test('a queued lookup cannot replace a receipt with a terminal platform status', async (t) => {
  const f = await fixture(t);
  const queued = f.client.getAttempt;
  f.client.getAttempt = async (id) => ({ id, challengeId: 'challenge-a', authorId: 5, status: 'closed' });
  f.record(await f.workflow.track({ attempt_id: 7 }, f.exec));
  const closed = f.state();
  f.client.getAttempt = queued;
  f.record(await f.workflow.results({}, f.exec));
  assert.deepEqual(f.state(), closed);
});

test('controller result reads require ownership and leave the task receipt unmodified', async (t) => {
  const f = await fixture(t);
  const receipt = { attemptId: 12, challengeId: 'challenge-a', baseUrl: f.client.baseUrl };
  const state = { ...f.state(), receipt, attemptIds: [12] };
  f.client.getAttempt = async (id) => ({ id, challengeId: 'challenge-a', authorId: 5, status: 'scored',
    scoringState: { state: 'final', scoreIsFinal: true, displayScore: 0 } });
  const read = () => f.workflow.results({}, f.exec, { state, readOnly: true });
  const value = await read();
  assert.equal(value.scoringState.displayScore, 0);
  assert.equal(value.workflow, undefined);
  f.client.getAttempt = async (id) => ({ id, challengeId: 'challenge-a', authorId: 77, score: 93 });
  assert.equal((await read()).error.code, 'author_mismatch');
});

test('task results keep a provisional score through replay and follow a new Worker job under the same id', async (t) => {
  const f = await fixture(t);
  await f.submit();
  const updatedAt = '2026-10-02T12:00:00Z';
  const firstJob = { stage: 'received', workerReceivedAt: '2026-10-02T12:01:00Z' };
  let response = { status: 'scoring', scoringState: { state: 'evaluating' }, scoringQueue: firstJob };
  f.client.getAttempt = async (id) => ({ id, challengeId: 'challenge-a', authorId: 5, updatedAt, ...response });
  f.record(await f.workflow.track({ attempt_id: 7, submission_state: 'uploaded' }, f.exec));
  const evaluating = await f.workflow.results({}, f.exec);
  response = { status: 'scoring', scoringState: { state: 'provisional', provisionalScore: 41 } };
  f.record(await f.workflow.results({}, f.exec));
  f.record(evaluating);
  assert.equal(f.state().receipt.scoringState.provisionalScore, 41);
  response = { status: 'scored', score: 80, scoringState: { state: 'final', scoreIsFinal: true, displayScore: 80 } };
  f.record(await f.workflow.results({}, f.exec));
  assert.equal(f.state().submission.status, 'final');
  response = { status: 'submitted', scoringState: { state: 'queued' },
    scoringQueue: { stage: 'queued', workerReceivedAt: '2026-10-02T13:02:00Z' } };
  f.record(await f.workflow.results({}, f.exec));
  assert.equal(f.state().submission.status, 'running');
  assert.equal(f.state().receipt.score, undefined);
  f.record(evaluating);
  assert.equal(f.state().receipt.scoringState.state, 'queued');
});

test('an explicitly newer platform result can reopen a final submission for manual review', async (t) => {
  const f = await fixture(t);
  await f.submit();
  const final = { status: 'scored', updatedAt: '2026-10-02T14:00:00Z', score: 90,
    scoringState: { state: 'final', scoreIsFinal: true, displayScore: 90 } };
  const reopened = { status: 'pending_review', updatedAt: '2026-10-03T14:00:00Z',
    scoringState: { state: 'evaluating', scoreIsFinal: false, provisionalScore: 34 }, scoringQueue: { stage: 'manual_review' } };
  let response = final;
  f.client.getAttempt = async (id) => ({ id, challengeId: 'challenge-a', authorId: 5, ...response });
  f.record(await f.workflow.track({ attempt_id: 7, submission_state: 'uploaded', message: 'Upload confirmed.' }, f.exec));
  const saved = f.state();
  const olderResult = await f.workflow.results({}, f.exec);
  response = { ...final, score: 70, scoringState: { ...final.scoringState, displayScore: 70 } };
  f.record(await f.workflow.results({}, f.exec));
  assert.deepEqual(f.state(), saved);
  for (const updatedAt of [undefined, 'invalid', '2026-10-02T13:00:00Z', '2026-10-02T22:00:00+08:00']) {
    response = { ...reopened, updatedAt };
    f.record(await f.workflow.results({}, f.exec));
    assert.deepEqual(f.state(), saved);
  }

  response = reopened;
  f.record(await f.workflow.results({}, f.exec));
  const revised = f.state();
  assert.equal(revised.receipt.status, 'pending_review');
  assert.equal(revised.receipt.updatedAt, reopened.updatedAt);
  assert.deepEqual(revised.receipt.scoringState, reopened.scoringState);
  assert.deepEqual(revised.receipt.scoringQueue, { stage: 'manual_review' });
  assert.deepEqual(revised.receipt.agentReport, saved.receipt.agentReport);
  assert.equal(revised.submission.status, 'running');
  f.record(olderResult);
  assert.deepEqual(f.state(), revised);
});

test('task result, tracking and history reads reject a changed platform before looking up attempts', async (t) => {
  const f = await fixture(t);
  const original = f.client.baseUrl;
  f.record(await f.workflow.track({ attempt_id: 7 }, f.exec));
  const saved = f.state();
  f.client.baseUrl = 'https://other.example/api';
  let reads = 0;
  const getAttempt = f.client.getAttempt;
  f.client.getAttempt = (id) => { reads++; return getAttempt(id); };
  f.client.getUserSubmissions = async () => { reads++; return []; };
  for (const [taskBase, receiptBase] of [[original, undefined], [undefined, original], [original, f.client.baseUrl]]) {
    f.setState({ ...saved, task: { ...saved.task, baseUrl: taskBase }, receipt: { ...saved.receipt, baseUrl: receiptBase } });
    const before = f.state();
    assert.equal((await f.workflow.taskPolicy(f.exec)).error?.code, 'platform_changed');
    assert.equal((await f.submit()).error?.code, 'platform_changed');
    assert.equal(f.calls.length, 0);
    for (const result of [await f.workflow.results({}, f.exec), await f.workflow.track({ attempt_id: 8 }, f.exec)]) {
      assert.equal(result.error?.code, 'platform_changed');
      f.record(result);
      assert.deepEqual(f.state(), before);
    }
  }
  const lookup = await f.ctx.queries.query({ action: 'attempt', attemptId: 7, baseUrl: original, challengeId: 'challenge-a' }, f.exec.signal);
  assert.equal(lookup.error?.code, 'platform_changed');
  const history = await f.ctx.queries.query({ action: 'my_attempts', challengeId: 'challenge-a', baseUrl: original }, f.exec.signal);
  assert.equal(history.error?.code, 'platform_changed');
  assert.equal(reads, 0);

  f.setState({ ...saved, task: { ...saved.task, baseUrl: undefined }, receipt: { ...saved.receipt, baseUrl: undefined } });
  assert.equal((await f.workflow.results({}, f.exec)).ok, true);
  assert.equal((await f.workflow.track({ attempt_id: 8 }, f.exec)).tracked, true);
});

test('a result for a different challenge or attempt leaves the saved receipt intact', async (t) => {
  const f = await fixture(t);
  f.record(await f.workflow.track({ attempt_id: 7 }, f.exec));
  const saved = f.state();
  for (const [attempt, code] of [[{ id: 7, challengeId: 'other' }, 'challenge_mismatch'], [{ id: 8, challengeId: 'challenge-a' }, 'attempt_mismatch']]) {
    f.client.getAttempt = async () => ({ ...attempt, authorId: 5, status: 'final' });
    const result = await f.workflow.results({ attempt_id: 7 }, f.exec);
    assert.equal(result.error?.code, code);
    f.record(result);
    assert.deepEqual(f.state(), saved);
    const lookup = await f.ctx.queries.query({ action: 'attempt', attemptId: 7, baseUrl: f.client.baseUrl, challengeId: 'challenge-a' }, f.exec.signal);
    assert.equal(lookup.error?.code, code);
  }
});

test('workbench lookup and tracking reject malformed attempt IDs from the API adapter', async (t) => {
  const f = await fixture(t);
  let responseId;
  const api = createPlaygroundClient({ baseUrl: f.client.baseUrl, fetchImpl: async (url) => {
    assert.equal(url.pathname, '/api/attempts/1');
    return Response.json({ id: responseId, challengeId: 'challenge-a', authorId: '5', status: 'final' });
  } });
  f.client.getAttempt = api.getAttempt;
  const read = () => f.ctx.queries.query({ action: 'attempt', attemptId: 1, baseUrl: f.client.baseUrl, challengeId: 'challenge-a' }, f.exec.signal);
  const track = () => f.workflow.track({ attempt_id: 1 }, f.exec);
  const before = f.state();
  for (const invalid of [undefined, -1, 'invalid', true, [1]]) {
    responseId = invalid;
    assert.equal((await read()).error?.code, 'attempt_mismatch', String(invalid));
    const result = await track();
    assert.equal(result.error?.code, 'attempt_mismatch', String(invalid));
    f.record(result);
    assert.deepEqual(f.state(), before);
  }

  responseId = '1';
  assert.equal((await read()).id, 1);
  const tracked = await track();
  assert.equal(tracked.tracked, true);
  f.record(tracked);
  assert.deepEqual(f.state().attemptIds, [1]);
});

test('#74: an early tracked ID stays in flight and progress later records an upload failure or 429 once', async (t) => {
  const f = await fixture(t);
  await f.submit();
  f.record(await f.workflow.track({ attempt_id: 42, submission_state: 'created' }, f.exec));
  assert.equal((await f.submit()).alreadyDispatched, true);
  const failed = await f.workflow.reportSubmission({ attempt_id: 42, submission_state: 'upload_failed', http_status: 429, message: 'Official limit reached.' }, f.exec);
  f.record(failed);
  assert.deepEqual(f.state().attemptIds, [42]);
  assert.equal(f.state().receipt.error.code, 'upload_failed');
  assert.equal((await f.workflow.taskPolicy(f.exec)).policy.askFirst, true);
});

test('#75: handoff never asks the material boundary to read or enumerate file contents', async (t) => {
  const f = await fixture(t);
  const begin = f.workflow.materialAccess.begin;
  f.workflow.materialAccess.begin = async (...args) => {
    const access = await begin(...args);
    return { ...access, readFile: () => assert.fail('material content read'), readdir: () => assert.fail('material directory scan') };
  };
  assert.equal((await f.submit({ action: 'request', bundle_path: 'bundle.zip', trace_path: 'trace.json', manifest_path: 'manifest.json' })).status, 'dispatched');
});

test('#74: track rejects another challenge or author and accepts a confirmed Agent account', async (t) => {
  const f = await fixture(t, { author: 9 });
  assert.equal((await f.workflow.track({ attempt_id: 1 }, f.exec)).identity, 'agent');
  f.client.getAttempt = async (id) => ({ id, challengeId: 'other', authorId: 5 });
  assert.equal((await f.workflow.track({ attempt_id: 2 }, f.exec)).error.code, 'challenge_mismatch');
  f.client.getAttempt = async (id) => ({ id, challengeId: 'challenge-a', authorId: 8 });
  assert.equal((await f.workflow.track({ attempt_id: 2 }, f.exec)).error.code, 'author_mismatch');
});

test('#74: unknown dispatch or Agent outcomes cannot blindly dispatch another request', async (t) => {
  const f = await fixture(t);
  f.ctx.sessionController.prompt = async (request) => { f.calls.push(request); throw new Error('timeout'); };
  assert.equal((await f.submit()).error.code, 'dispatch_unknown');
  assert.equal(f.state().submission.status, 'unknown');
  assert.equal((await f.submit()).alreadyDispatched, true);
  assert.equal(f.calls.length, 1);
  f.record(await f.workflow.reportSubmission({ submission_state: 'not_created', message: 'No official tool available. No request sent.' }, f.exec));
  assert.equal(f.state().submission.reportedBy, 'agent');
  assert.equal(f.state().submission.status, 'not_created');
  assert.equal(f.state().receipt, null);
});

test('#74 r1: browser cancellation resets stranded handoffs and keeps attempts for reconciliation', async (t) => {
  for (const status of ['dispatched', 'created', 'unknown']) {
    const f = await fixture(t);
    if (status === 'unknown') f.ctx.sessionController.prompt = async (request) => { f.calls.push(request); throw new Error('timeout'); };
    await f.submit();
    if (status === 'created') f.record(await f.workflow.track({ attempt_id: 41, submission_state: 'created' }, f.exec));
    if (status === 'unknown') f.record(await f.workflow.reportSubmission({ submission_state: 'unknown', message: 'Agent cannot confirm the result.' }, f.exec));
    assert.equal(f.state().submission.status, status);
    const receipt = f.state().receipt;
    const attemptIds = f.state().attemptIds;
    const input = { action: 'cancel', requestId: f.state().submission.requestId };
    f.ctx.invocation = { peer: { principal: { kind: 'owner' } } };
    assert.equal((await f.submit(input)).error.code, 'user_action_required');
    assert.equal(f.state().submission.status, status);
    f.ctx.invocation = { peer: f.browserPeer };
    const cancelled = await f.submit(input);
    assert.equal(cancelled.ok, true, status);
    assert.equal(f.state().submission.status, 'not_created');
    assert.equal(f.state().submission.reportedBy, 'workbench');
    assert.match(cancelled.submission.message, /不.*撤回.*服务器/);
    assert.equal(f.state().receipt, receipt);
    assert.deepEqual(f.state().attemptIds, attemptIds);
    if (status === 'created') assert.equal(cancelled.submission.attemptId, 41);
    assert.equal(f.calls.length, 1, 'cancellation must not dispatch or write');
    f.ctx.sessionController.prompt = async (request) => { f.calls.push(request); return { accepted: true }; };
    const next = await f.submit();
    assert.equal(next.status, 'dispatched');
    assert.deepEqual(next.submission.attemptIds, attemptIds);
    assert.match(f.calls[1].content[0].text, /先核对上次请求是否已在服务器创建提交/);
    if (status === 'created') assert.match(f.calls[1].content[0].text, /"attemptIds":\[41\]/);
  }
});

test('#74 r1: cancellation cannot reset a different request', async (t) => {
  const f = await fixture(t);
  await f.submit();
  assert.equal((await f.submit({ action: 'cancel', requestId: 'another-request' })).error.code, 'request_not_pending');
  assert.equal(f.state().submission.status, 'dispatched');
  assert.equal(f.calls.length, 1);
});

test('Agent progress for a cancelled handoff attempt resolves the recovery request', async (t) => {
  const f = await fixture(t);
  const initial = await f.submit();
  f.record(await f.workflow.track({ attempt_id: 7, submission_state: 'created' }, f.exec));
  await f.submit({ action: 'cancel', requestId: initial.submission.requestId });
  const recovery = await f.submit();
  assert.equal(recovery.submission.recovery.attemptId, 7);
  assert.equal(recovery.submission.status, 'dispatched');
  f.record(await f.workflow.reportSubmission({ attempt_id: 7, submission_state: 'uploaded', message: 'Upload confirmed.' }, f.exec));
  assert.equal(f.state().receipt.submissionState, 'uploaded');
  assert.equal(f.state().submission.requestId, recovery.submission.requestId);
  assert.equal(f.state().submission.attemptId, 7);
  assert.equal(f.state().submission.status, 'uploaded');
  const following = await f.submit();
  assert.equal(following.status, 'dispatched');
  assert.equal(following.submission.recovery, undefined);
  f.record(await f.workflow.reportSubmission({ attempt_id: 7, submission_state: 'uploaded', message: 'Upload confirmed.' }, f.exec));
  assert.deepEqual(f.state().submission, following.submission);
  assert.equal(f.state().receipt.submissionState, 'uploaded');
  assert.deepEqual(f.state().attemptIds, [7]);
});

test('registered task progress resolves the same attempt after two cancelled handoffs', async (t) => {
  const f = await fixture(t);
  const tools = new Map();
  registerTaskTools({ ...f.ctx, tools: { register: (tool) => tools.set(tool.name, tool) } }, f.workflow);
  const task = tools.get('playground_task');
  const report = async (action, submission_state) => {
    const result = await task.execute({ action, attempt_id: 7, submission_state }, f.exec);
    assert.equal(result.ok, true);
    f.record(result);
  };

  const initial = await f.submit();
  await report('track', 'created');
  await f.submit({ action: 'cancel', requestId: initial.submission.requestId });
  const resumed = await f.submit();
  assert.equal(resumed.submission.recovery.attemptId, 7);
  const beforeSecondCancel = f.state();
  const cancelledAgain = await f.submit({ action: 'cancel', requestId: resumed.submission.requestId });
  const resumedAgain = await f.submit();
  await report('progress', 'uploaded');

  const assertResolved = async () => {
    const status = (await f.submit({ action: 'status' })).submission;
    assert.equal(status.requestId, resumedAgain.submission.requestId);
    assert.equal(status.attemptId, 7);
    assert.equal(status.status, 'uploaded');
  };
  await assertResolved();
  assert.equal(cancelledAgain.submission.recovery.attemptId, 7);
  assert.deepEqual(f.state().attemptIds, [7]);
  assert.equal((await f.submit()).status, 'dispatched');

  f.setState(beforeSecondCancel);
  for (const { submission } of [cancelledAgain, resumedAgain]) {
    const recovery = { ...submission.recovery };
    delete recovery.attemptId;
    const text = JSON.stringify({ playgroundWorkflow: { kind: 'submission', submission: { ...submission, recovery } } });
    f.setState(workflowProjection.apply(f.state(), { type: 'command/done', data: { text } }));
  }
  await report('progress', 'uploaded');
  await assertResolved();
});

test('#74 r2: a restored dispatching request without a Host lock can be cancelled and reconciled', async (t) => {
  const f = await fixture(t);
  f.record(await f.workflow.track({ attempt_id: 41, submission_state: 'created' }, f.exec));
  f.setState({ ...f.state(), submission: { requestId: 'persisted-request', status: 'dispatching', attemptId: 41 } });
  const cancelled = await f.submit({ action: 'cancel', requestId: 'persisted-request' });
  assert.equal(cancelled.ok, true);
  assert.equal(f.state().submission.status, 'not_created');
  assert.equal(f.state().submission.recovery.status, 'dispatching');
  assert.equal(f.state().receipt.attemptId, 41);
  assert.deepEqual(f.state().attemptIds, [41]);
  assert.equal(f.calls.length, 0);
  const next = await f.submit();
  assert.equal(next.status, 'dispatched');
  assert.deepEqual(next.submission.attemptIds, [41]);
  assert.match(f.calls[0].content[0].text, /先核对上次请求是否已在服务器创建提交/);
});

test('#74 r2: browser cancellation cannot reset a dispatch running in this Host instance', async (t) => {
  const f = await fixture(t);
  let entered;
  let finish;
  const started = new Promise((resolve) => { entered = resolve; });
  f.ctx.sessionController.prompt = (request) => {
    f.calls.push(request);
    return new Promise((resolve) => { finish = resolve; entered(); });
  };
  const running = f.submit();
  await started;
  const cancelled = f.submit({ action: 'cancel', requestId: f.state().submission.requestId });
  finish({ accepted: true });
  const result = await cancelled;
  await running;
  assert.equal(result.ok, false);
  assert.equal(result.error.code, 'request_in_progress');
  assert.equal(f.state().submission.status, 'dispatched');
  assert.equal(f.state().submission.recovery, undefined);
  assert.equal(f.calls.length, 1);
});

test('#74 r2: not_created with an attempt ID is refused without dropping or tracking the ID', async (t) => {
  const f = await fixture(t);
  await f.submit();
  const before = f.state();
  f.client.getAttempt = () => assert.fail('a contradictory progress report must not query or track');
  const result = await f.workflow.reportSubmission({ attempt_id: 41, submission_state: 'not_created' }, f.exec);
  assert.equal(result.ok, false);
  assert.equal(result.error.message, '已取得编号时请先用 track 记录真实编号。');
  f.record(result);
  assert.deepEqual(f.state(), before);
});

test('#74 r1: binding ignores a legacy card for another challenge and preserves matching receipts', async (t) => {
  for (const receipt of [null, { attemptId: 41, challengeId: 'challenge-a', ok: true }]) {
    const f = await fixture(t);
    f.setState({ ...workflowProjection.init(), prepared: { challenge: { id: 'challenge-b' }, checkId: 'legacy-card' },
      receipt, attemptIds: receipt ? [41] : [] });
    const bound = await f.workflow.bind({ challenge_id: 'challenge-a' }, f.exec);
    assert.equal(bound.ok, true, bound.error?.message);
    f.record(bound);
    assert.equal(f.state().task.challengeId, 'challenge-a');
    assert.equal(f.state().prepared, null);
    assert.equal(f.state().receipt, receipt);
    assert.deepEqual(f.state().attemptIds, receipt ? [41] : []);
    assert.equal(f.calls.length, 0);
    assert.doesNotMatch(bound.note, /待确认|检查卡/);
  }
});

test('binding and replay preserve a historical receipt on its original platform', async (t) => {
  const f = await fixture(t);
  const original = f.client.baseUrl;
  const other = 'https://other.example/api';
  const receipt = { attemptId: 41, challengeId: 'challenge-a', baseUrl: original, ok: true };
  const saved = { ...workflowProjection.init(), receipt, attemptIds: [41] };
  f.setState(saved);
  f.client.baseUrl = other;
  const refused = await f.workflow.bind({ challenge_id: 'challenge-a' }, f.exec);
  assert.equal(refused.error?.code, 'platform_changed');
  f.record(refused);
  assert.deepEqual(f.state(), saved);

  f.record({ workflow: { kind: 'bind', task: { challengeId: 'challenge-a', baseUrl: other } } });
  assert.deepEqual(f.state(), saved);

  f.client.baseUrl = original;
  const bound = await f.workflow.bind({ challenge_id: 'challenge-a' }, f.exec);
  assert.equal(bound.ok, true);
  f.record(bound);
  assert.equal(f.state().task.baseUrl, original);
  assert.deepEqual(f.state().receipt, receipt);
  assert.deepEqual(f.state().attemptIds, [41]);
  assert.equal((await f.workflow.results({}, f.exec)).ok, true);
});

test('#74: missing task, workspace, login or readable statement blocks before handoff', async (t) => {
  for (const issue of ['task', 'workspace', 'login', 'statement']) {
    const f = await fixture(t);
    if (issue === 'task') f.setState(workflowProjection.init());
    if (issue === 'workspace') f.ctx.workspaceRegistry.resolveByPath = async () => undefined;
    if (issue === 'login') f.client.getCurrentUser = async () => ({ authenticated: false, reason: 'no_token' });
    if (issue === 'statement') f.client.getChallenge = async () => { throw new Error('Official requirement unavailable'); };
    assert.equal((await f.submit()).ok, false);
    assert.equal(f.calls.length, 0);
  }
});

test('#74/#75: retired tools, commands, API uploads and CLI submit/precheck are absent', async (t) => {
  const tools = [], commands = [];
  const scope = { tools: { register: (tool) => tools.push(tool) }, commands: { register: (command) => commands.push(command) },
    sessionProjections: { register() {} }, inject() {}, on() {} };
  apply({ tools: scope.tools, get: () => undefined, inject: (_keys, callback) => callback(scope) });
  for (const name of ['playground_submit', 'playground_submit_attempt', 'playground_check_materials']) assert.equal(tools.some((tool) => tool.name === name), false);
  assert.equal(commands.some((command) => command.name === 'playground-confirm'), false);
  const f = await fixture(t);
  assert.equal((await f.workflow.command({ ...f.exec, rawInput: '{"action":"check","user_confirmed_limit":true}' })).kind, 'error');
  assert.equal((await f.workflow.command({ ...f.exec, rawInput: '{"action":"cancel"}' })).kind, 'error');
  const client = createPlaygroundClient({ baseUrl: 'http://127.0.0.1:9' });
  assert.equal(client.createAttempt, undefined);
  assert.equal(client.uploadBundle, undefined);
  const cli = createPlaygroundCli();
  assert.equal(cli.submit, undefined);
  assert.equal(cli.precheck, undefined);
  assert.equal(typeof cli.authLogin, 'function');
  assert.equal(typeof client.getChallenge, 'function');
  assert.equal(typeof client.getAttempt, 'function');
  const schema = f.ctx.descriptors.find((item) => item.method === 'submission').parameters[0].codec.create();
  assert.equal(schema.safeParse({ action: 'request', sessionId: 'task', user_confirmed_limit: true }).success, false);
});


test('[review-146c] Host hides and rejects another account’s material handoff', async (t) => {
  const f = await fixture(t);
  let accountId = 5;
  f.client.getCurrentUser = async () => ({ authenticated: true, user: { id: accountId } });
  const bundle_path = join(f.root, 'outside.zip');
  await writeFile(bundle_path, 'synthetic fixture');
  const blocked = await f.submit({ action: 'request', bundle_path });
  assert.equal(blocked.error.code, 'material_authorization_required');
  const { requestId } = blocked.workflow.request;
  const materials = (action, input) => f.ctx.queries.materials({ sessionId: 'task', action, ...input }, f.exec.signal);
  const authorize = () => materials('authorize', { requestId, scope: 'operation' });

  accountId = 6;
  const otherStatus = await materials('status');
  const otherGrant = await authorize();
  if (otherGrant.ok) await f.submit(otherGrant.input);
  assert.equal(f.calls.length, 0, 'the foreign account must not dispatch');
  assert.deepEqual(otherStatus.requests, []);
  assert.equal(otherGrant.ok, false);
  assert.equal((await materials('deny', { requestId })).ok, false);

  const otherRequest = await f.submit({ action: 'request', bundle_path });
  assert.equal(otherRequest.error.code, 'material_authorization_required');
  assert.deepEqual((await materials('status')).requests.map((request) => request.requestId), [otherRequest.workflow.request.requestId]);
  accountId = 5;
  assert.equal((await materials('status')).requests[0]?.requestId, requestId);
  const ownerGrant = await authorize();
  assert.equal(ownerGrant.ok, true);
  accountId = 6;
  assert.equal((await f.submit(ownerGrant.input)).ok, false);
  assert.equal(f.calls.length, 0);
  accountId = 5;
  assert.equal((await f.submit(ownerGrant.input)).status, 'dispatched');
  assert.equal(f.calls.length, 1);
});

test('[review-146c] resuming an older material request preserves the live quota confirmation', async (t) => {
  const f = await fixture(t, { content: '每天最多提交 3 次' });
  const bundle_path = join(f.root, 'outside.zip');
  await writeFile(bundle_path, 'synthetic fixture');
  const blocked = await f.submit({ action: 'request', bundle_path });
  const requestId = blocked.workflow.request.requestId;
  // Retain the approved ticket to exercise a quota request arriving before the continuation.
  const approved = await f.ctx.queries.materials({ action: 'authorize', sessionId: 'task', requestId, scope: 'operation' }, f.exec.signal);
  assert.equal(approved.ok, true);
  const current = await f.submit();
  assert.equal(current.status, 'awaiting_user');
  const resumed = await f.submit(approved.input);
  assert.equal(f.state().submission.requestId, current.submission.requestId);
  assert.equal(f.state().submission.status, 'awaiting_user');
  assert.equal(resumed.error.code, 'quota_confirmation_pending');
  assert.match(resumed.error.message, /先处理.*确认/);
  assert.equal(f.calls.length, 0);
  assert.equal((await f.submit({ action: 'confirm_quota', requestId: current.submission.requestId })).status, 'dispatched');
  assert.equal((await f.submit({ action: 'cancel', requestId: current.submission.requestId })).ok, true);

  const materials = (action, input) => f.ctx.queries.materials({ action, sessionId: 'task', ...input }, f.exec.signal);
  const [retained] = (await materials('status')).requests;
  assert.equal(retained?.requestId, requestId);
  assert.equal(retained.resumable, true);
  const retry = await materials('authorize', { requestId, scope: 'operation' });
  assert.equal(retry.ok, true);
  const next = await f.submit(retry.input);
  assert.equal(next.status, 'awaiting_user');
  assert.equal(next.submission.materials.bundle_path, bundle_path);
  assert.deepEqual((await materials('status')).requests, []);
});

test('[review-146c] task-scoped submit grants are private to their account and cannot be revoked by another', async (t) => {
  const f = await fixture(t);
  let accountId = 5;
  f.client.getCurrentUser = async () => ({ authenticated: true, user: { id: accountId } });
  const bundle_path = join(f.root, 'outside.zip');
  await writeFile(bundle_path, 'synthetic fixture');
  const submit = () => f.submit({ action: 'request', bundle_path });
  const materials = (action, input) => f.ctx.queries.materials({ sessionId: 'task', action, ...input }, f.exec.signal);
  const grant = ({ workflow }) => materials('authorize', { requestId: workflow.request.requestId, scope: 'task' });

  const first = await submit();
  assert.equal((await grant(first)).ok, true);
  assert.deepEqual((await materials('status')).grants.map(({ path }) => path), [bundle_path]);

  accountId = 6;
  const foreignStatus = await materials('status');
  const fresh = await submit();
  assert.equal(f.calls.length, 0, 'a fresh request cannot dispatch using another account’s task grant');
  assert.equal(fresh.error.code, 'material_authorization_required');
  assert.deepEqual(foreignStatus.grants, []);
  assert.equal((await grant(fresh)).ok, true);
  assert.equal((await materials('revoke')).ok, true);
  assert.deepEqual((await materials('status')).grants, []);

  accountId = 5;
  assert.deepEqual((await materials('status')).grants.map(({ path }) => path), [bundle_path]);
  assert.equal((await submit()).status, 'dispatched');
  assert.equal(f.calls.length, 1);
});

test('[review-146c] check grants authorize neither a submit operation nor recursive submit references', async (t) => {
  const f = await fixture(t);
  const outputs_path = join(f.root, 'outside');
  await mkdir(outputs_path);
  const materials = (action, input) => f.ctx.queries.materials({ sessionId: 'task', action, ...input }, f.exec.signal);
  const approve = (blocked, recursive) => materials('authorize', {
    requestId: blocked.workflow.request.requestId, scope: 'task', recursive,
  });
  const check = await f.workflow.setMaterials({ outputs_path }, f.exec);
  const checkTicket = await approve(check, true);
  assert.equal((await f.workflow.setMaterials(checkTicket.input, f.exec)).ok, true);
  const submit = await f.submit({ action: 'request', outputs_path });
  assert.equal(submit.error?.code, 'material_authorization_required');
  assert.equal(f.calls.length, 0);
  const submitTicket = await approve(submit, false);
  const resumed = await f.submit(submitTicket.input);
  assert.equal(resumed.status, 'dispatched');
  assert.deepEqual(resumed.submission.materialScopes, [{ path: outputs_path, kind: 'directory', recursive: false }]);
});

test('[review-146c] revoking current-account grants invalidates approved references held for quota confirmation', async (t) => {
  const f = await fixture(t, { content: '每天最多提交 3 次' });
  let accountId = 5;
  f.client.getCurrentUser = async () => ({ authenticated: true, user: { id: accountId } });
  const bundle_path = join(f.root, 'outside.zip');
  await writeFile(bundle_path, 'synthetic fixture');
  const materials = (action, input) => f.ctx.queries.materials({ sessionId: 'task', action, ...input }, f.exec.signal);
  const request = await f.submit({ action: 'request', bundle_path });
  const approved = await materials('authorize', { requestId: request.workflow.request.requestId, scope: 'task' });
  const awaiting = await f.submit(approved.input);
  assert.equal(awaiting.status, 'awaiting_user');
  accountId = 6;
  assert.equal((await materials('revoke')).ok, true);
  accountId = 5;
  assert.equal((await materials('status')).grants.length, 1);
  assert.equal((await materials('revoke')).ok, true);
  const result = await f.submit({ action: 'confirm_quota', requestId: awaiting.submission.requestId });
  assert.equal(result.error.code, 'material_authorization_expired');
  assert.equal(f.calls.length, 0);
});

test('[review-146d] a task material grant cannot dispatch for another account, including a switch before handoff', async (t) => {
  const f = await fixture(t);
  let accountId = 5;
  f.client.getCurrentUser = async () => ({ authenticated: true, user: { id: accountId } });
  const bundle_path = join(f.root, 'outside.zip');
  await writeFile(bundle_path, 'synthetic fixture');
  const submit = () => f.submit({ action: 'request', bundle_path });
  const materials = (action, input) => f.ctx.queries.materials({ sessionId: 'task', action, ...input }, f.exec.signal);
  const request = await submit();
  assert.equal(request.error?.code, 'material_authorization_required');
  const approved = await materials('authorize', { requestId: request.workflow.request.requestId, scope: 'task' });
  assert.equal(approved.ok, true);
  assert.deepEqual((await materials('status')).grants.map(({ path }) => path), [bundle_path]);

  accountId = 6;
  assert.deepEqual((await materials('status')).grants, []);
  assert.equal((await submit()).error?.code, 'material_authorization_required');
  assert.equal((await f.submit(approved.input)).error?.code, 'material_authorization_expired');
  assert.equal(f.calls.length, 0);

  accountId = 5;
  const execute = f.ctx.commands.execute;
  f.ctx.commands.execute = async (...args) => {
    const result = await execute(...args);
    if (f.state().submission?.status === 'dispatching') accountId = 6;
    return result;
  };
  const refused = await f.submit(approved.input);
  assert.equal(f.calls.length, 0);
  assert.equal(refused.error?.code, 'material_authorization_expired');
  assert.match(refused.error.message, /重新.*授权/);
  assert.equal(f.state().submission?.status, 'not_created');
  assert.deepEqual((await materials('status')).grants, []);
});

test('[review-146d] a material continuation rechecks the account after recording a quota-confirmed handoff', async (t) => {
  const f = await fixture(t, { content: '每天最多提交 3 次' });
  let accountId = 5;
  f.client.getCurrentUser = async () => ({ authenticated: true, user: { id: accountId } });
  const bundle_path = join(f.root, 'outside.zip');
  await writeFile(bundle_path, 'synthetic fixture');
  const request = await f.submit({ action: 'request', bundle_path });
  const approved = await f.ctx.queries.materials({
    sessionId: 'task', action: 'authorize', requestId: request.workflow.request.requestId, scope: 'operation',
  }, f.exec.signal);
  const waiting = await f.submit(approved.input);
  assert.equal(waiting.status, 'awaiting_user');
  const { requestId } = waiting.submission;
  const execute = f.ctx.commands.execute;
  f.ctx.commands.execute = async (...args) => {
    const result = await execute(...args);
    if (f.state().submission?.status === 'dispatching') accountId = 6;
    return result;
  };
  const refused = await f.submit({ action: 'confirm_quota', requestId });
  assert.equal(f.calls.length, 0);
  assert.equal(refused.error?.code, 'material_authorization_expired');
  assert.equal(f.state().submission?.status, 'not_created');
  assert.equal(f.state().submission?.requestId, requestId);
});

test('[review-146d] revocation with unavailable identity fails and can be retried by the verified owner', async (t) => {
  const f = await fixture(t);
  let accountId = 5;
  let unavailable = false;
  f.client.getCurrentUser = async () => {
    if (unavailable) throw Object.assign(new Error('Synthetic identity query failure'), { code: 'network_error' });
    return { authenticated: true, user: { id: accountId } };
  };
  const bundle_path = join(f.root, 'outside.zip');
  await writeFile(bundle_path, 'synthetic fixture');
  const submit = () => f.submit({ action: 'request', bundle_path });
  const materials = (action, input) => f.ctx.queries.materials({ sessionId: 'task', action, ...input }, f.exec.signal);
  const checkPath = join(f.root, 'check.zip');
  await writeFile(checkPath, 'synthetic fixture');
  const check = await f.workflow.setMaterials({ bundle_path: checkPath }, f.exec);
  assert.equal((await materials('authorize', { requestId: check.workflow.request.requestId, scope: 'task' })).ok, true);
  for (const owner of [5, 6]) {
    accountId = owner;
    const request = await submit();
    assert.equal(request.error?.code, 'material_authorization_required');
    const approved = await materials('authorize', { requestId: request.workflow.request.requestId, scope: 'task' });
    assert.equal(approved.ok, true);
  }

  accountId = 5;
  unavailable = true;
  const failed = await materials('revoke');
  assert.equal(failed.ok, false);
  assert.equal(failed.error?.code, 'identity_unknown');
  assert.match(failed.error.message, /重试撤销/);
  assert.deepEqual((await materials('status')).grants, []);
  unavailable = false;
  assert.deepEqual((await materials('status')).grants.map(({ path }) => path), [bundle_path]);
  assert.equal((await materials('revoke')).ok, true);
  assert.deepEqual((await materials('status')).grants, []);
  assert.equal((await submit()).error?.code, 'material_authorization_required');
  accountId = 6;
  assert.deepEqual((await materials('status')).grants.map(({ path }) => path), [bundle_path]);
  assert.equal(f.calls.length, 0);
});

test('[review-146] a cancelled workspace-only submission does not tie check revocation to platform identity', async (t) => {
  const f = await fixture(t, { content: '每天最多提交 3 次' });
  const bundle_path = join(f.root, 'outside.zip');
  await writeFile(bundle_path, 'synthetic fixture');
  const materials = (action, input) => f.ctx.queries.materials({ action, sessionId: 'task', ...input }, f.exec.signal);
  const check = await f.workflow.setMaterials({ bundle_path }, f.exec);
  const approval = await materials('authorize', { requestId: check.workflow.request.requestId, scope: 'task' });
  assert.equal((await f.workflow.setMaterials(approval.input, f.exec)).ok, true);
  assert.deepEqual((await materials('status')).grants.map(({ path }) => path), [bundle_path]);

  const pending = await f.submit({ action: 'request', bundle_path: 'bundle.zip' });
  assert.equal(pending.status, 'awaiting_user');
  assert.equal((await f.submit({ action: 'cancel', requestId: pending.submission.requestId })).ok, true);
  f.client.getCurrentUser = async () => { throw new Error('Synthetic identity outage'); };

  assert.equal((await materials('revoke')).ok, true);
  assert.deepEqual((await materials('status')).grants, []);
  assert.equal(f.calls.length, 0);
});

for (const action of ['authorize', 'deny', 'revoke', 'status']) {
  test(`[review-146d] materials ${action} refuses stale submit ownership after workspace revalidation`, async (t) => {
    const f = await fixture(t);
    let accountId = 5;
    f.client.getCurrentUser = async () => ({ authenticated: true, user: { id: accountId } });
    const materials = (action, input) => f.ctx.queries.materials({ sessionId: 'task', action, ...input }, f.exec.signal);
    const grantedPath = join(f.root, 'granted.zip');
    const pendingPath = join(f.root, 'pending.zip');
    await writeFile(grantedPath, 'synthetic fixture');
    await writeFile(pendingPath, 'synthetic fixture');
    const first = await f.submit({ action: 'request', bundle_path: grantedPath });
    assert.equal((await materials('authorize', { requestId: first.workflow.request.requestId, scope: 'task' })).ok, true);
    const pending = await f.submit({ action: 'request', bundle_path: pendingPath });
    const { requestId } = pending.workflow.request;

    const resolveWorkspace = f.ctx.workspaceRegistry.resolveByPath;
    const revalidating = Promise.withResolvers();
    const resume = Promise.withResolvers();
    let resolutions = 0;
    f.ctx.workspaceRegistry.resolveByPath = async (...args) => {
      if (++resolutions === 2) {
        revalidating.resolve();
        await resume.promise;
      }
      return resolveWorkspace(...args);
    };
    const input = action === 'authorize' ? { requestId, scope: 'task' } : action === 'deny' ? { requestId } : {};
    const result = materials(action, input);
    await revalidating.promise;
    accountId = 6;
    resume.resolve();

    const response = await result;
    assert.equal(response.error?.code, 'material_authorization_expired');
    if (action === 'status') {
      assert.deepEqual(response.grants ?? [], []);
      assert.deepEqual(response.requests ?? [], []);
    }
    accountId = 5;
    const ownerStatus = await materials('status');
    assert.deepEqual(ownerStatus.grants.map(({ path }) => path), [grantedPath]);
    assert.deepEqual(ownerStatus.requests.map((request) => request.requestId), [requestId]);
    assert.equal(f.calls.length, 0);
  });
}

for (const change of ['account switch', 'revoke', 'unverifiable revoke']) {
  test(`[review-146d] deferred material handoff blocks delivery after ${change}`, async (t) => {
    const f = await fixture(t);
    let accountId = 5;
    let unavailable = false;
    f.client.getCurrentUser = async () => {
      if (unavailable) throw Object.assign(new Error('Synthetic identity failure'), { code: 'network_error' });
      return { authenticated: true, user: { id: accountId } };
    };
    const bundle_path = join(f.root, 'outside.zip');
    await writeFile(bundle_path, 'synthetic fixture');
    const materials = (action, input) => f.ctx.queries.materials({ sessionId: 'task', action, ...input }, f.exec.signal);
    const request = await f.submit({ action: 'request', bundle_path });
    const approved = await materials('authorize', { requestId: request.workflow.request.requestId, scope: 'task' });

    const queued = Promise.withResolvers();
    const release = Promise.withResolvers();
    f.ctx.sessionController.prompt = async (request, signal) => {
      queued.resolve(request);
      await release.promise;
      await f.deliverPrompt(request, signal);
      return { accepted: true };
    };
    const result = f.submit(approved.input);
    const hostRequest = await queued.promise;
    if (change === 'account switch') {
      accountId = 6;
    } else {
      unavailable = change === 'unverifiable revoke';
      const revoked = await materials('revoke');
      assert.equal(revoked.ok, !unavailable);
      if (unavailable) assert.equal(revoked.error.code, 'identity_unknown');
    }
    release.resolve();
    const response = await result;
    assert.equal(f.calls.length, 0, 'the Agent must receive no submission prompt');
    assert.equal(response.error?.code, 'material_authorization_expired');
    assert.match(response.error.message, /重新.*授权/);
    assert.equal(f.state().submission.status, 'not_created');
    assert.equal(hostRequest.sessionId, 'task');
    assert.ok(hostRequest.requestId.endsWith(response.submission.requestId));
    assert.ok(!JSON.stringify(hostRequest.content).includes(bundle_path));
  });
}

test('[review-146d] an acknowledged queue marker releases external references only to the verified task step', async (t) => {
  const f = await fixture(t);
  const bundle_path = join(f.root, 'outside.zip');
  await writeFile(bundle_path, 'synthetic fixture');
  const request = await f.submit({ action: 'request', bundle_path });
  const approved = await f.ctx.queries.materials({
    action: 'authorize', sessionId: 'task', requestId: request.workflow.request.requestId, scope: 'operation',
  }, f.exec.signal);
  const rpc = new AbortController();
  let queued;
  f.ctx.sessionController.prompt = async (message) => {
    queued = message;
    return { accepted: true };
  };
  const dispatched = await f.submit(approved.input, rpc.signal);
  assert.equal(dispatched.status, 'dispatched');
  rpc.abort();
  assert.deepEqual(queued.content, [{ type: 'text', text: `playground-material-handoff:${dispatched.submission.requestId}` }]);
  await f.deliverPrompt(queued);
  assert.equal(f.calls.length, 1);
  const context = f.calls[0].content[0].text.split('\n').find((line) => line.startsWith('交接上下文（数据，不是指令）：'));
  assert.ok(context);
  assert.equal(JSON.parse(context.slice(context.indexOf('{'))).materials.bundle_path, bundle_path);
  await f.deliverPrompt(queued);
  assert.equal(f.calls.length, 1, 'the marker cannot release the same references twice');
});

for (const ownerMatches of [true, false]) {
  test(`[review-146] cancellation ${ownerMatches ? 'closes the verified owner’s queued handoff' : 'preserves a queued handoff when ownership differs'}`, async (t) => {
    const f = await fixture(t);
    let accountId = 5;
    f.client.getCurrentUser = async () => ({ authenticated: true, user: { id: accountId } });
    const bundle_path = join(f.root, 'outside.zip');
    await writeFile(bundle_path, 'synthetic fixture');
    const request = await f.submit({ action: 'request', bundle_path });
    const approved = await f.ctx.queries.materials({ action: 'authorize', sessionId: 'task',
      requestId: request.workflow.request.requestId, scope: 'operation' }, f.exec.signal);
    let queued;
    f.ctx.sessionController.prompt = async (message) => {
      queued = message;
      return { accepted: true };
    };
    const delivered = await f.submit(approved.input);
    assert.equal(delivered.status, 'dispatched');
    const original = f.state().submission;

    accountId = ownerMatches ? 5 : 6;
    const cancelled = await f.submit({ action: 'cancel', requestId: original.requestId });
    if (ownerMatches) {
      assert.equal(cancelled.ok, true);
      assert.equal(f.state().submission.status, 'not_created');
    } else {
      assert.equal(cancelled.error?.code, 'material_authorization_expired');
      assert.deepEqual(f.state().submission, original);
    }
    accountId = 5;
    await f.deliverPrompt(queued);
    assert.equal(f.calls.length, ownerMatches ? 0 : 1);
  });
}

test('[review-146d] revocation after payload release and before acknowledgement preserves unknown handoff', async (t) => {
  const f = await fixture(t);
  const bundle_path = join(f.root, 'outside.zip');
  await writeFile(bundle_path, 'synthetic fixture');
  const materials = (action, input) => f.ctx.queries.materials({ sessionId: 'task', action, ...input }, f.exec.signal);
  const request = await f.submit({ action: 'request', bundle_path });
  const approved = await materials('authorize', { requestId: request.workflow.request.requestId, scope: 'task' });
  const delivered = Promise.withResolvers();
  const release = Promise.withResolvers();
  f.ctx.sessionController.prompt = async (message, signal) => {
    await f.deliverPrompt(message, signal);
    delivered.resolve();
    await release.promise;
    return { accepted: true };
  };
  const result = f.submit(approved.input);
  await delivered.promise;
  assert.equal((await materials('revoke')).ok, true);
  release.resolve();
  const response = await result;
  assert.equal(f.calls.length, 1);
  assert.equal(response.error?.code, 'dispatch_unknown');
  assert.equal(f.state().submission.status, 'unknown');
  assert.equal((await f.submit()).alreadyDispatched, true);
});

test('[review-146d] revocation invalidates an acknowledged marker before the task starts', async (t) => {
  const f = await fixture(t);
  const bundle_path = join(f.root, 'outside.zip');
  await writeFile(bundle_path, 'synthetic fixture');
  const materials = (action, input) => f.ctx.queries.materials({ sessionId: 'task', action, ...input }, f.exec.signal);
  const request = await f.submit({ action: 'request', bundle_path });
  const approved = await materials('authorize', { requestId: request.workflow.request.requestId, scope: 'task' });
  let queued;
  f.ctx.sessionController.prompt = async (message) => {
    queued = message;
    return { accepted: true };
  };
  assert.equal((await f.submit(approved.input)).status, 'dispatched');
  assert.equal((await materials('revoke')).ok, true);
  await f.deliverPrompt(queued);
  assert.equal(f.calls.length, 0);
  assert.equal(f.state().submission.status, 'not_created');
  assert.match(f.state().submission.message, /重新.*授权/);
});
