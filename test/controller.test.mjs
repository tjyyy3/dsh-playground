import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { controllerCommand, controllerProjection, controllerNoticesProjection, observedProjection, createController } from '../lib/controller.js';
import { OBSERVED_CHALLENGE_LIMIT, observedKey, recoverControllerAssociations } from '../lib/controller/projection.js';

async function fixture(t) {
  const directory = await mkdtemp(join(tmpdir(), 'playground-controller-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const other = await mkdir(join(directory, 'other'), { recursive: true });
  const workspaces = [{ id: 'one', title: 'One', path: directory, sessionIds: [] },
    { id: 'two', title: 'Two', path: other, sessionIds: [] }];
  const archived = [];
  const live = new Map();
  const disk = new Map();
  const createRequests = [];
  const promptRequests = [];
  const admitted = new Set();
  const options = { codex: true, flush: true };
  const challengeReads = [];
  const client = { baseUrl: 'https://playground.example.test/api', getChallenge: async (id, request) => {
    challengeReads.push([id, request]);
    if (id === 'missing') throw Object.assign(Error('not found'), { code: 'not_found' });
    return { id, title: 'Same title', contentGated: options.challengeGated ?? false };
  } };
  const task = { task: { challengeId: 'fixture' }, prepared: null, receipt: { attemptId: 42 }, attemptIds: [42] };
  const snapshot = (marker, playgroundTask = { task: null }, blank = false) => ({ kind: 'sequenced', asOfSeq: 4,
    values: { playgroundController: marker, playgroundTask, playgroundControllerNotices: [], sessionListMetadata: { blank } } });
  function put(workspaceId, sessionId, value) {
    workspaces.find((item) => item.id === workspaceId).sessionIds.push(sessionId);
    disk.set(sessionId, value);
  }
  let controller;
  const ctx = {
    workspaceRegistry: { list: () => workspaces, archivedSessionIds: archived, resolveByPath: async (path) => workspaces.find((item) => item.path === path) },
    sessionController: {
      async resolveAgent(sessionId) {
        const workspace = workspaces.find((item) => item.sessionIds.includes(sessionId));
        const value = disk.get(sessionId)?.values;
        if (!workspace || !value) return { error: new Error('not found') };
        const agent = { id: sessionId, session: { id: sessionId, cwd: options.resumeCwd || workspace.path } };
        live.set(sessionId, { agent, marker: { ...controllerProjection.init({ id: sessionId }, 0),
          marker: value.playgroundController && { workspaceId: value.playgroundController.workspaceId, sessionId },
          ...(value.playgroundController?.taskChallenges ? { taskChallenges: value.playgroundController.taskChallenges } : {}) }, blank: value.sessionListMetadata.blank, task: value.playgroundTask });
        return { agent };
      },
      async projections({ sessionId }, signal) {
        signal.throwIfAborted();
        if (options.brokenRead === sessionId) throw Error('projection unreadable');
        const found = live.get(sessionId);
        const result = found ? snapshot(found.marker && 'marker' in found.marker ? controllerProjection.wire.view(found.marker) : found.marker, undefined, found.blank) : disk.get(sessionId) ?? null;
        return result && options.children ? { ...result, values: { ...result.values, subagentCatalog: options.children } } : result;
      },
      async create(request) {
        createRequests.push(request);
        const sessionId = `session-${createRequests.length}`;
        const workspace = workspaces.find((item) => item.id === request.workspaceId);
        live.set(sessionId, { agent: { id: sessionId, session: { id: sessionId, cwd: workspace.path } }, marker: controllerProjection.init({ id: sessionId }, 0), blank: true });
        if (options.attachFails) throw Object.assign(Error('attach'), { code: 'session/workspace-attach-failed', details: { sessionId } });
        workspace.sessionIds.push(sessionId);
        return { sessionId };
      },
      async rename({ sessionId, title }) { live.get(sessionId).title = title; },
      async prompt(request, signal) {
        signal.throwIfAborted();
        promptRequests.push(request);
        if (options.rejectPrompt) return { accepted: false };
        const { sessionId, requestId } = request;
        if (!live.has(sessionId)) {
          const workspace = workspaces.find((item) => item.sessionIds.includes(sessionId));
          live.set(sessionId, { agent: { id: sessionId, session: { id: sessionId, cwd: workspace.path } },
            marker: { ...controllerProjection.init({ id: sessionId }, 0), marker: disk.get(sessionId).values.playgroundController }, blank: true });
        }
        admitted.add(requestId);
        live.get(sessionId).blank = false;
        if (options.loseAcknowledgement) throw Error('prompt acknowledgement lost');
        return { accepted: true };
      },
    },
    agents: { get: (sessionId) => live.get(sessionId)?.agent },
    sessionProjections: { stateOf(session, key) {
      const entry = live.get(session.id);
      if (key === 'playgroundController') return entry?.marker;
      if (key === 'sessionListMetadata') return { blank: entry.blank };
      return entry?.task ?? { task: null };
    } },
    workingDirectory: { get: (session) => session.cwd },
    commands: { async execute(agent, input) {
      const [name, rawInput = ''] = input.split(' ', 2);
      assert.equal(name, '/' + controllerCommand);
      const entry = live.get(agent.id);
      const result = options.markerFails ? { kind: 'error', text: 'marker unavailable' } : controller.initialize({ agent, rawInput });
      if (!rawInput || !options.ignoreAssociationEvent) {
        const events = entry.events ??= [];
        const event = { seq: events.length, type: 'command/done', data: { commandId: 'cmd-' + events.length, ...result } };
        events.push(event);
        entry.marker = controllerProjection.apply(entry.marker, event);
      }
      return { commandId: 'cmd-1', result };
    } },
    get: (name) => ({
      sessions: { async flush(session) {
        if (!options.flush) return false;
        options.enteredFlush?.();
        if (options.flushGate) await options.flushGate;
        const entry = live.get(session.id);
        disk.set(session.id, snapshot(entry.marker && 'marker' in entry.marker ? controllerProjection.wire.view(entry.marker) : entry.marker, undefined, entry.blank));
        return true;
      } },
      subagents: options.codex || options.native || options.nativeProvider || options.emptySubagents ? {
        getProvider: (id) => (id === 'codex' && options.codex
          || id === (options.nativeProvider ?? 'spawn') && Boolean(options.native || options.nativeProvider))
          ? { id } : undefined,
      } : undefined,
    })[name],
  };
  const restart = () => { live.clear(); controller = createController(ctx, undefined, client); return controller; };
  return { controller: restart(), restart, ctx, client, challengeReads, archived, live, disk, workspaces, createRequests, promptRequests, admitted, options, task, snapshot, put };
}

const open = (controller, workspaceId = 'one', createIfMissing = true) => controller.open({ workspaceId, createIfMissing });

const handoff = { workspaceId: 'one', sessionId: 'controller', challengeId: 'a b/c', requestId: '98bcdf27-3bfb-4120-8ad2-06c2eca5810d' };

test('inspection reports registered delegation providers across controller lifecycle states', async (t) => {
  for (const [name, options, codex, delegation] of [
    ['missing service', { codex: false }, 'unavailable', 'unavailable'],
    ['empty service', { codex: false, emptySubagents: true }, 'unavailable', 'unavailable'],
    ['native spawn provider', { codex: false, nativeProvider: 'spawn' }, 'unavailable', 'available'],
    ['native fork provider', { codex: false, nativeProvider: 'fork' }, 'unavailable', 'available'],
    ['legacy dsh provider', { codex: false, nativeProvider: 'dsh' }, 'unavailable', 'available'],
    ['Codex provider', { codex: true }, 'registered', 'available'],
  ]) await t.test(name, async (t) => {
    const f = await fixture(t);
    Object.assign(f.options, options);
    assert.deepEqual(await f.controller.inspect({ workspaceId: 'one' }), { kind: 'absent', controllers: [], codex, delegation });
    f.put('one', 'controller', f.snapshot({ workspaceId: 'one', sessionId: 'controller' }, undefined, true));
    assert.deepEqual(await f.controller.inspect({ workspaceId: 'one' }), {
      kind: 'existing', sessionId: 'controller', archived: false, blank: true,
      controllers: [{ sessionId: 'controller', index: 1, archived: false, blank: true }], codex, delegation,
    });
    f.disk.get('controller').values.sessionListMetadata.blank = false;
    assert.deepEqual(await f.controller.inspect({ workspaceId: 'one' }), {
      kind: 'existing', sessionId: 'controller', archived: false, blank: false,
      controllers: [{ sessionId: 'controller', index: 1, archived: false, blank: false }], codex, delegation,
    });
    f.archived.push('controller');
    assert.deepEqual(await f.controller.inspect({ workspaceId: 'one' }), {
      kind: 'existing', sessionId: 'controller', archived: true, blank: false,
      controllers: [{ sessionId: 'controller', index: 1, archived: true, blank: false }], codex, delegation,
    });
  });
});

test('the first challenge initializes a new controller with no dummy welcome prompt', async (t) => {
  const f = await fixture(t);
  const opened = await f.controller.open({ workspaceId: 'one', createIfMissing: true, expectedSessionId: null, deferWelcome: true });
  assert.deepEqual(opened, { kind: 'opened', sessionId: 'session-1', created: true, blank: true });
  assert.deepEqual(f.promptRequests, []);
  assert.deepEqual(f.disk.get(opened.sessionId).values.playgroundController, { workspaceId: 'one', sessionId: opened.sessionId });
  assert.equal(f.disk.get(opened.sessionId).values.sessionListMetadata.blank, true);
  const inspected = await f.controller.inspect({ workspaceId: 'one' });
  assert.equal(inspected.kind, 'existing');
  assert.equal(inspected.blank, true);

  const request = { ...handoff, sessionId: opened.sessionId, initialize: true };
  assert.deepEqual(await f.controller.dispatch(request), { kind: 'accepted', sessionId: opened.sessionId });
  assert.equal(f.promptRequests.length, 1);
  assert.equal(f.promptRequests[0].requestId, `playground-dispatch:${handoff.requestId}`);
  assert.match(f.promptRequests[0].content[0].text, /请协调处理 Playground 赛题.*不授权提交评测/);
  assert.doesNotMatch(f.promptRequests[0].content[0].text, /只回复|主控已就绪/);
  assert.equal(f.promptRequests[0].content[0].text.split('\n').length, 2, 'standard handoff bubble stays concise at 2 lines');
  assert.match(f.controller.context(f.live.get(opened.sessionId).agent), /local solution work do not require Playground sign-in.*only when the user explicitly requests evaluation submission or personal history/);
  assert.equal(f.disk.get(opened.sessionId).values.sessionListMetadata.blank, false);
  assert.deepEqual(await open(f.restart(), 'one', false), { kind: 'opened', sessionId: 'session-1', created: false, blank: false });
  assert.deepEqual(f.createRequests, [{ workspaceId: 'one' }]);
  assert.equal(f.promptRequests.length, 1);
});

test('a cold blank controller uses the first challenge without creating another chat', async (t) => {
  const f = await fixture(t);
  f.put('one', handoff.sessionId, f.snapshot({ workspaceId: 'one', sessionId: handoff.sessionId }, undefined, true));
  assert.deepEqual(await f.controller.open({ workspaceId: 'one', createIfMissing: true,
    expectedSessionId: handoff.sessionId, deferWelcome: true }), { kind: 'opened', sessionId: handoff.sessionId, created: false, blank: true });
  assert.deepEqual(f.promptRequests, []);
  assert.equal((await f.controller.dispatch({ ...handoff, initialize: true })).kind, 'accepted');
  assert.equal(f.promptRequests.length, 1);
  assert.equal(f.disk.get(handoff.sessionId).values.sessionListMetadata.blank, false);
  assert.deepEqual(f.createRequests, []);
});

test('a rejected, uncertain or unsaved first challenge retries its exact prompt identity without a welcome', async (t) => {
  const f = await fixture(t);
  const opened = await f.controller.open({ workspaceId: 'one', createIfMissing: true, expectedSessionId: null, deferWelcome: true });
  const request = { ...handoff, sessionId: opened.sessionId, initialize: true };
  f.options.rejectPrompt = true;
  assert.equal((await f.controller.dispatch(request)).code, 'dispatch_rejected');
  assert.equal(f.disk.get(opened.sessionId).values.sessionListMetadata.blank, true);
  assert.equal((await f.controller.inspect({ workspaceId: 'one' })).kind, 'existing');
  assert.equal((await f.controller.inspect({ workspaceId: 'one' })).blank, true);
  f.options.rejectPrompt = false;
  f.options.loseAcknowledgement = true;
  await assert.rejects(f.controller.dispatch(request), /acknowledgement lost/);
  f.options.loseAcknowledgement = false;
  f.options.flush = false;
  assert.equal((await f.controller.dispatch(request)).code, 'dispatch_save_failed');
  assert.equal(f.disk.get(opened.sessionId).values.sessionListMetadata.blank, true);
  f.options.flush = true;
  assert.equal((await f.controller.dispatch(request)).kind, 'accepted');
  assert.equal(f.disk.get(opened.sessionId).values.sessionListMetadata.blank, false);
  assert.equal(f.admitted.size, 1);
  assert.deepEqual(f.promptRequests.map(({ sessionId, requestId }) => [sessionId, requestId]),
    Array(4).fill([opened.sessionId, `playground-dispatch:${handoff.requestId}`]));
  assert.ok(f.promptRequests.every(({ content }) => !content[0].text.includes('只回复')));
  assert.deepEqual(await open(f.restart(), 'one', false), { kind: 'opened', sessionId: 'session-1', created: false, blank: false });
  assert.equal(f.createRequests.length, 1);
});

test('deferred setup retains a failed marker and refuses a stale confirmation without creating another chat', async (t) => {
  const f = await fixture(t);
  const input = { workspaceId: 'one', createIfMissing: true, expectedSessionId: null, deferWelcome: true };
  f.options.markerFails = true;
  assert.equal((await f.controller.open(input)).code, 'controller_init_failed');
  // While marker failed and partial is pending, dispatch without initialize is rejected as incomplete.
  assert.equal((await f.controller.dispatch({ ...handoff, sessionId: 'session-1' })).code, 'controller_init_required');
  f.options.markerFails = false;
  assert.equal((await f.controller.open(input)).code, 'controller_changed');
  assert.equal((await f.controller.open({ ...input, expectedSessionId: 'session-1' })).kind, 'opened');
  assert.deepEqual(f.promptRequests, []);
  assert.equal(f.createRequests.length, 1);
  assert.equal((await f.controller.dispatch({ ...handoff, initialize: true })).code, 'controller_changed');
  f.options.challengeGated = true;
  assert.equal((await f.controller.dispatch({ ...handoff, sessionId: 'session-1', initialize: true })).code, 'content_gated');
  assert.deepEqual(f.promptRequests, []);
  assert.equal(f.disk.get('session-1').values.sessionListMetadata.blank, true);
});

test('a cancelled first handoff leaves a recoverable controller and never queues a welcome', async (t) => {
  const f = await fixture(t);
  const opened = await f.controller.open({ workspaceId: 'one', createIfMissing: true, expectedSessionId: null, deferWelcome: true });
  const request = { ...handoff, sessionId: opened.sessionId, initialize: true };
  const abort = new AbortController();
  abort.abort();
  await assert.rejects(f.controller.dispatch(request, abort.signal), { name: 'AbortError' });
  assert.deepEqual(f.promptRequests, []);
  assert.equal(f.disk.get(opened.sessionId).values.sessionListMetadata.blank, true);
  assert.equal((await f.restart().dispatch(request)).kind, 'accepted');
  assert.equal(f.promptRequests.length, 1);
  assert.equal(f.promptRequests[0].requestId, `playground-dispatch:${handoff.requestId}`);
  assert.equal(f.disk.get(opened.sessionId).values.sessionListMetadata.blank, false);
  assert.equal(f.createRequests.length, 1);
});

test('handoff resumes the exact initialized workspace controller and queues a retry-safe challenge prompt', async (t) => {
  const f = await fixture(t);
  f.put('one', 'controller', f.snapshot({ workspaceId: 'one', sessionId: 'controller' }));
  f.put('two', 'other', f.snapshot({ workspaceId: 'two', sessionId: 'other' }));
  f.options.loseAcknowledgement = true;
  await assert.rejects(f.controller.dispatch(handoff), /acknowledgement lost/);
  f.options.loseAcknowledgement = false;
  assert.deepEqual(await f.controller.dispatch(handoff), { kind: 'accepted', sessionId: 'controller' });
  assert.equal(f.live.has('other'), false);
  assert.equal(f.createRequests.length, 0);
  assert.equal(f.admitted.size, 1);
  assert.deepEqual(f.promptRequests.map(({ sessionId, requestId, mode }) => [sessionId, requestId, mode]),
    Array(2).fill(['controller', `playground-dispatch:${handoff.requestId}`, 'queue']));
  assert.match(f.promptRequests[0].content[0].text, /"a b\/c".*子智能体.*专用子目录.*不授权提交评测/);
});

test('handoff rejects missing, archived, stale, conflicting and incomplete controller targets', async (t) => {
  const f = await fixture(t);
  const { workspaceId, sessionId } = handoff;
  const marker = { workspaceId, sessionId };
  assert.equal((await f.controller.dispatch({ ...handoff, workspaceId: 'removed' })).code, 'workspace_missing');
  assert.equal((await f.controller.dispatch(handoff)).code, 'controller_missing');
  f.put(workspaceId, sessionId, f.snapshot(marker));
  assert.equal((await f.controller.dispatch({ ...handoff, sessionId: 'wrong' })).code, 'controller_changed');
  f.archived.push(sessionId);
  assert.equal((await f.controller.dispatch(handoff)).code, 'controller_archived');
  f.archived.pop();
  f.options.resumeCwd = f.workspaces[1].path;
  assert.equal((await f.controller.dispatch(handoff)).code, 'workspace_mismatch');
  f.live.delete(sessionId);
  f.options.resumeCwd = undefined;
  // A controller with playgroundTask evidence still blocks with controller_conflict.
  f.put(workspaceId, 'conflicting', f.snapshot({ workspaceId, sessionId: 'conflicting' }, f.task));
  assert.equal((await f.controller.dispatch(handoff)).code, 'controller_conflict');
  assert.deepEqual(f.promptRequests, []);
  assert.deepEqual(f.createRequests, []);
});

test('handoff reports a native rejection and never claims admission', async (t) => {
  const f = await fixture(t);
  const { workspaceId, sessionId } = handoff;
  f.put(workspaceId, sessionId, f.snapshot({ workspaceId, sessionId }));
  f.options.rejectPrompt = true;
  assert.equal((await f.controller.dispatch(handoff)).code, 'dispatch_rejected');
  assert.equal(f.promptRequests.length, 1);
  assert.equal(f.admitted.size, 0);
});

test('competition handoff reopens an explicitly linked challenge and retries the same notice once at DSH', async (t) => {
  const f = await fixture(t);
  const { workspaceId, sessionId, challengeId } = handoff;
  f.put(workspaceId, sessionId, f.snapshot({ workspaceId, sessionId }));
  const children = [{ id: 'linked-child', mode: 'continuable', createdAt: 1 }];
  const historyReads = [];
  f.options.children = children;
  const { agent } = await f.ctx.sessionController.resolveAgent(sessionId);
  const { association } = await f.controller.linkTask({ child_id: 'linked-child', challenge_id: challengeId }, { agent, signal: new AbortController().signal });
  // Use fresh classification state so the earlier link does not satisfy the lookup's history read.
  const controller = createController(f.ctx, (name) => name === 'sessionQuery'
    ? { readSession: async (id) => { historyReads.push(id); } } : f.ctx.get(name), f.client);
  const entry = f.live.get(sessionId);
  const associate = (childId, challenge, seq) => {
    children.push({ id: childId, mode: 'continuable', createdAt: seq });
    entry.marker = controllerProjection.apply(entry.marker, { seq, type: 'tool/result', data: {
      meta: { playgroundControllerAssociation: { ...association, childId, challenge } },
    } });
  };
  associate('web-alias', { ...association.challenge, baseUrl: 'https://playground.example.test/' }, 6);
  associate('other-platform', { ...association.challenge, baseUrl: 'https://other.example.test/api' }, 7);
  await f.ctx.get('sessions').flush(agent.session);
  children.push(...Array.from({ length: 102 }, (_, index) => ({ id: 'newer-' + index, mode: 'continuable', createdAt: 10 + index })));
  const notice = { scope: 'https://playground.example.test', key: 'period-9' };
  const linked = await controller.dispatch({ ...handoff, notice });
  assert.equal(linked.kind, 'linked');
  assert.equal(linked.childId, 'linked-child');
  const challengeRows = await controller.challengeTasks({ workspaceId, sessionId, challengeId, webBase: notice.scope });
  assert.deepEqual(challengeRows.rows.map(({ childId }) => childId), ['linked-child', 'web-alias']);
  assert.deepEqual(historyReads, ['linked-child', 'web-alias'], 'explicit lookup classifies only associated children');
  const focused = await controller.tasks({ workspaceId, sessionId, includeChallengeId: challengeId });
  assert.deepEqual(focused.linkedChildIds, ['linked-child']);
  assert.ok(focused.rows.some((row) => row.childId === 'linked-child'));
  assert.equal((await controller.tasks({ workspaceId, sessionId })).rows.length, 100);
  assert.equal(historyReads.filter((id) => id.startsWith('newer-')).length, 100);
  f.options.challengeGated = true;
  assert.equal((await controller.dispatch({ ...handoff, notice })).code, 'content_gated');
  f.options.challengeGated = false;
  children.shift();
  assert.equal((await controller.dispatch({ ...handoff, notice })).code, 'linked_task_unavailable');
  assert.equal(f.disk.get(sessionId).values.playgroundController.taskChallenges['linked-child'].id, challengeId);
  assert.deepEqual(f.promptRequests, []);
  const readsBeforeWrongPlatform = f.challengeReads.length;
  assert.equal((await f.controller.dispatch({ ...handoff, notice: { ...notice, scope: 'https://other.example' } })).code, 'platform_changed');
  assert.equal(f.challengeReads.length, readsBeforeWrongPlatform);
  const other = { ...handoff, challengeId: 'unlinked', notice };
  const results = await Promise.all([f.controller.dispatch(other), f.controller.dispatch({ ...other, requestId: crypto.randomUUID() })]);
  assert.deepEqual(results.map(({ kind }) => kind), ['accepted', 'accepted']);
  assert.deepEqual(f.challengeReads.slice(readsBeforeWrongPlatform).map(([id]) => id), ['unlinked', 'unlinked']);
  assert.equal(f.admitted.size, 1);
  assert.equal(f.promptRequests[0].requestId, f.promptRequests[1].requestId);
  assert.match(f.promptRequests[0].content[0].text, /"unlinked".*不授权提交评测/);
  assert.ok(!f.promptRequests[0].content[0].text.includes('period-9'));
});

test('controller setup for a notice only acts on the absence or exact chat the user confirmed', async (t) => {
  const f = await fixture(t);
  const create = (expectedSessionId) => f.controller.open({ workspaceId: 'one', createIfMissing: true, expectedSessionId });
  assert.equal((await create('missing-partial')).code, 'controller_changed');
  f.put('one', 'replacement', f.snapshot({ workspaceId: 'one', sessionId: 'replacement' }, undefined, true));
  assert.equal((await create(null)).code, 'controller_changed');
  assert.equal((await create('previous')).code, 'controller_changed');
  assert.deepEqual(f.createRequests, []);
  assert.deepEqual(f.promptRequests, []);
  assert.deepEqual(await create('replacement'), { kind: 'opened', sessionId: 'replacement', created: false, blank: true });
  assert.deepEqual(f.promptRequests, []);
});

test('a deleted or unverifiable linked child blocks the notice and preserves ownership without another prompt', async (t) => {
  const f = await fixture(t);
  const { workspaceId, sessionId, challengeId } = handoff;
  const challenge = { id: challengeId, baseUrl: f.client.baseUrl };
  f.put(workspaceId, sessionId, f.snapshot({ workspaceId, sessionId, taskChallenges: { orphan: challenge } }));
  for (const children of [[], undefined]) {
    f.options.children = children;
    const result = await f.controller.dispatch({ ...handoff, notice: { scope: 'https://playground.example.test', key: 'orphan-edition' } });
    assert.equal(result.code, 'linked_task_unavailable');
    assert.deepEqual(result.sessionIds, [sessionId]);
  }
  assert.deepEqual(f.promptRequests, []);
  assert.deepEqual(f.disk.get(sessionId).values.playgroundController.taskChallenges.orphan, challenge);
});

for (const history of ['complete', 'missing', 'truncated', 'wrong-session', 'different-projection']) {
  test(`a saturated controller verifies evicted ownership with ${history} parent history`, async (t) => {
    const f = await fixture(t);
    const { workspaceId, sessionId, challengeId } = handoff;
    const marker = { workspaceId, sessionId };
    const header = { id: sessionId };
    const command = (seq) => ({ seq, type: 'command/done', data: { kind: 'success', text: JSON.stringify({ playgroundController: marker }) } });
    const association = (seq, childId, id, supersedes) => ({ seq, type: 'tool/result', data: { meta: { playgroundControllerAssociation: {
      ...marker, childId, challenge: { id, baseUrl: f.client.baseUrl }, ...(supersedes && { supersedes }),
    } } } });
    const inheritedEventCount = 2;
    const events = [command(0), association(1, 'inherited', challengeId), command(2)];
    const children = [];
    for (let n = 0; n < 101; n++) {
      const childId = 'child-' + n;
      children.push({ id: childId, mode: 'external', createdAt: n });
      events.push(association(events.length, childId, n === 100 ? challengeId : 'other-' + n));
      if (n === 0) events.push(association(events.length, childId, challengeId, 'other-0'));
    }
    const state = events.reduce((state, event) => controllerProjection.apply(state, event), controllerProjection.init(header, inheritedEventCount));
    assert.equal(state.taskChallenges['child-0'], undefined);
    f.put(workspaceId, sessionId, f.snapshot(controllerProjection.wire.view(state)));
    const projections = f.ctx.sessionController.projections;
    f.ctx.sessionController.projections = async (...args) => ({ ...await projections(...args), asOfSeq: events.at(-1).seq });
    const previous = f.ctx.get;
    const reads = [];
    f.options.children = children;
    f.ctx.get = (name) => name === 'sessionQuery' ? { readSession: async (id) => {
        reads.push(id);
        if (history === 'missing') return;
        const recorded = history === 'different-projection' ? [...events.slice(0, -1), association(events.length - 1, 'different-child', 'other')] : events;
        return { session: history === 'wrong-session' ? { id: 'foreign' } : header, inheritedEventCount,
          events: history === 'truncated' ? recorded.slice(2) : recorded };
      } } : previous(name);
    const input = { ...handoff, notice: { scope: 'https://playground.example.test', key: 'reopened-round' } };
    const response = await f.controller.dispatch(input);
    if (history === 'complete') {
      assert.equal(response.kind, 'linked');
      assert.deepEqual(response.childIds, ['child-0', 'child-100']);
      const focused = await f.controller.tasks({ ...marker, includeChallengeId: challengeId });
      assert.equal(focused.rows.find((row) => row.childId === 'child-0')?.challenge.id, challengeId);
      assert.deepEqual(focused.linkedChildIds, ['child-0', 'child-100']);
      const found = await f.controller.challengeTasks({ ...marker, challengeId });
      assert.deepEqual(found.rows.map(({ childId }) => childId), ['child-0', 'child-100']);
      assert.equal((await f.controller.dispatch({ ...input, challengeId: 'other-0' })).kind, 'accepted');
      assert.equal(f.promptRequests.length, 1);
      assert.equal(reads.length, 1);
      const newest = association(events.length, 'just-registered', 'new-task');
      children.push({ id: 'just-registered', mode: 'external', createdAt: 102 });
      events.push(newest);
      const live = f.live.get(sessionId);
      live.marker = controllerProjection.apply(live.marker, newest);
      assert.deepEqual((await f.controller.dispatch({ ...input, challengeId: 'new-task' })).childIds, ['just-registered']);
      assert.equal(reads.length, 2);
      children.shift();
      assert.equal((await f.controller.dispatch(input)).code, 'linked_task_unavailable');
      assert.equal(f.promptRequests.length, 1);
    } else {
      assert.equal(response.code, 'controller_history_unavailable');
      assert.deepEqual(f.promptRequests, []);
    }
    assert.ok(reads.length && reads.every((id) => id === sessionId));
  });
}

test('inspect reads workspace projections a few at a time and still reports the first blocking session in order', async (t) => {
  const f = await fixture(t);
  for (let index = 0; index < 20; index += 1) f.put('one', `task-${index}`, f.snapshot(null, f.task));
  const read = f.ctx.sessionController.projections;
  let active = 0;
  let peak = 0;
  const reads = [];
  f.ctx.sessionController.projections = async (request, signal) => {
    active += 1;
    peak = Math.max(peak, active);
    reads.push(request.sessionId);
    try {
      await new Promise((resolve) => setImmediate(resolve));
      return await read.call(f.ctx.sessionController, request, signal);
    } finally { active -= 1; }
  };
  assert.deepEqual(await f.controller.inspect({ workspaceId: 'one' }), { kind: 'absent', controllers: [], codex: 'registered', delegation: 'available' });
  assert.equal(reads.length, 20);
  assert.ok(peak > 1 && peak <= 8, `at most 8 reads at once, got ${peak}`);
  // With two blocking sessions, the earlier one in workspace order is reported, as with one-by-one reads.
  f.disk.set('task-15', null);
  f.disk.set('task-3', { kind: 'migration-required' });
  const blocked = await f.controller.inspect({ workspaceId: 'one' });
  assert.deepEqual([blocked.code, blocked.sessionIds], ['migration_required', ['task-3']]);
  const aborted = new AbortController();
  aborted.abort(new Error('stop'));
  await assert.rejects(() => f.controller.inspect({ workspaceId: 'one' }, aborted.signal), /stop/);
});

test('inspect returns the first confirmed blocker while later speculative reads are still pending', async (t) => {
  const f = await fixture(t);
  for (let i = 0; i < 30; i++) f.put('one', String(i), f.snapshot(null, f.task));
  const first = Promise.withResolvers();
  const started = Promise.withResolvers();
  const later = Promise.withResolvers();
  const signals = [];
  f.ctx.sessionController.projections = async ({ sessionId }, signal) => {
    signals.push(signal);
    if (sessionId === '0') return first.promise;
    if (sessionId === '1') { started.resolve(); return { kind: 'migration-required' }; }
    return later.promise;
  };
  try {
    const result = f.controller.inspect({ workspaceId: 'one' });
    await started.promise;
    const pending = Symbol();
    const nextTurn = () => new Promise((resolve) => setImmediate(() => resolve(pending)));
    assert.equal(await Promise.race([result, nextTurn()]), pending);
    first.resolve(null);
    const blocked = await Promise.race([result, nextTurn()]);
    assert.deepEqual([blocked.code, blocked.sessionIds], ['projection_unavailable', ['0']]);
    assert.ok(signals.length <= 8);
    assert.ok(signals.every((signal) => signal.aborted), 'the remaining speculative reads are cancelled');
  } finally { later.resolve(null); }
});

test('explicit concurrent creation writes one native session and cold reopening keeps its id', async (t) => {
  const f = await fixture(t);
  f.put('one', 'challenge', f.snapshot(null, f.task));
  assert.deepEqual(await f.controller.inspect({ workspaceId: 'one' }), { kind: 'absent', controllers: [], codex: 'registered', delegation: 'available' });
  assert.equal((await open(f.controller, 'one', false)).code, 'controller_missing');
  let finishFlush;
  f.options.flushGate = new Promise((resolve) => { finishFlush = resolve; });
  const enteredFlush = new Promise((resolve) => { f.options.enteredFlush = resolve; });
  const first = open(f.controller);
  const second = open(f.controller);
  let settled = false;
  void first.then(() => { settled = true; });
  await enteredFlush;
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(settled, false);
  finishFlush();
  const results = await Promise.all([first, second]);
  assert.deepEqual(results, [{ kind: 'opened', sessionId: 'session-1', created: true, blank: true }, { kind: 'opened', sessionId: 'session-1', created: false, blank: true }]);
  assert.deepEqual(f.promptRequests, []);
  assert.equal(f.disk.get('session-1').values.sessionListMetadata.blank, true);
  assert.equal((await open(f.controller, 'one', false)).sessionId, 'session-1');
  const other = await open(f.controller, 'two');
  assert.equal(other.sessionId, 'session-2');
  assert.deepEqual(f.createRequests, [{ workspaceId: 'one' }, { workspaceId: 'two' }]);
  assert.deepEqual(f.disk.get('challenge').values.playgroundTask, f.task);
  const cold = f.restart();
  assert.deepEqual(await open(cold, 'one', false), { kind: 'opened', sessionId: 'session-1', created: false, blank: true });
  assert.deepEqual(await open(cold, 'two', false), { kind: 'opened', sessionId: 'session-2', created: false, blank: true });
  assert.deepEqual(f.promptRequests, []);
});

test('a cancelled dispatch waits behind initialization and sends no prompt', async (t) => {
  const f = await fixture(t);
  const enteredFlush = Promise.withResolvers();
  const finishFlush = Promise.withResolvers();
  f.options.enteredFlush = enteredFlush.resolve;
  f.options.flushGate = finishFlush.promise;
  const execute = f.ctx.commands.execute;
  let ownsBeforeMarker;
  f.ctx.commands.execute = (agent, ...args) => {
    ownsBeforeMarker = f.controller.owns(agent);
    return execute(agent, ...args);
  };

  const openingAbort = new AbortController();
  const request = { ...handoff, sessionId: 'session-1' };
  const opening = f.controller.open({ workspaceId: request.workspaceId, createIfMissing: true }, openingAbort.signal);
  await Promise.race([enteredFlush.promise, opening]);

  const dispatchAbort = new AbortController();
  const cancelled = f.controller.dispatch(request, dispatchAbort.signal);
  let dispatchSettled = false;
  void cancelled.finally(() => { dispatchSettled = true; }).catch(() => {});
  openingAbort.abort();
  dispatchAbort.abort();
  try {
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(ownsBeforeMarker, true);
    assert.equal(dispatchSettled, false);
    assert.deepEqual(f.promptRequests, []);
  } finally {
    finishFlush.resolve();
  }
  assert.deepEqual(await opening, { kind: 'opened', sessionId: 'session-1', created: true, blank: true });
  await assert.rejects(cancelled, { name: 'AbortError' });
  assert.deepEqual(f.promptRequests, []);
  assert.deepEqual(await f.controller.dispatch(request), { kind: 'accepted', sessionId: 'session-1' });
  assert.deepEqual(f.promptRequests.map(({ requestId }) => requestId),
    [`playground-dispatch:${request.requestId}`]);
});

test('forks do not own inherited controller markers and archived controllers are never replaced', async (t) => {
  const f = await fixture(t);
  const marker = { workspaceId: 'one', sessionId: 'original' };
  f.put('one', 'original', f.snapshot(marker));
  f.put('one', 'fork', f.snapshot(marker));
  f.archived.push('original');
  f.options.codex = false;
  assert.deepEqual(await f.controller.inspect({ workspaceId: 'one' }), {
    kind: 'existing', sessionId: 'original', archived: true, blank: false,
    controllers: [{ sessionId: 'original', index: 1, archived: true, blank: false }],
    codex: 'unavailable', delegation: 'unavailable',
  });
  assert.deepEqual((await open(f.controller)).sessionIds, ['original']);
  assert.equal((await open(f.controller)).code, 'controller_archived');
  assert.deepEqual(f.createRequests, []);
  const fork = { id: 'fork', session: { id: 'fork', cwd: f.workspaces[0].path } };
  f.live.set('fork', { agent: fork, marker: { ...controllerProjection.init({ id: 'fork' }, 0), marker } });
  assert.equal(f.controller.owns(fork), false);
  assert.equal(f.controller.context(fork), '');
  f.archived.pop();
  assert.equal((await open(f.controller)).sessionId, 'original');
});

test('unknown, migrated, wrong-workspace and conflicting records cannot justify creation', async (t) => {
  const f = await fixture(t);
  assert.equal((await open(f.controller, 'removed')).code, 'workspace_missing');
  f.put('one', 'legacy', { kind: 'migration-required', values: { playgroundController: null } });
  f.options.brokenRead = 'legacy';
  assert.equal((await open(f.controller)).code, 'projection_unavailable');
  f.options.brokenRead = undefined;
  assert.equal((await open(f.controller)).code, 'migration_required');
  f.disk.set('legacy', { kind: 'sequenced', asOfSeq: 2, values: {} });
  assert.equal((await open(f.controller)).code, 'projection_unavailable');
  f.disk.set('legacy', f.snapshot({ workspaceId: 'two', sessionId: 'legacy' }));
  assert.equal((await open(f.controller)).code, 'controller_conflict');
  f.disk.set('legacy', f.snapshot({ workspaceId: 'one', sessionId: 'legacy' }, f.task));
  assert.equal((await open(f.controller)).code, 'controller_conflict');
  f.disk.set('legacy', f.snapshot({ workspaceId: 'one', sessionId: 'legacy' }));
  f.put('one', 'other', f.snapshot({ workspaceId: 'one', sessionId: 'other' }));
  const openedMulti = await open(f.controller);
  assert.equal(openedMulti.kind, 'opened');
  assert.equal(openedMulti.sessionId, 'other');
  assert.equal(openedMulti.created, false);
  assert.deepEqual(f.createRequests, []);
});

test('partial initialization retains its native id and can retry until persistence succeeds', async (t) => {
  const f = await fixture(t);
  f.options.markerFails = true;
  const failed = await open(f.controller);
  assert.equal(failed.code, 'controller_init_failed');
  assert.deepEqual(failed.sessionIds, ['session-1']);
  assert.equal(f.controller.owns(f.live.get('session-1').agent), true);
  assert.equal((await f.controller.inspect({ workspaceId: 'one' })).kind, 'incomplete');
  assert.equal((await open(f.controller, 'one', false)).code, 'controller_init_required');
  f.options.markerFails = false;
  f.options.flush = false;
  assert.deepEqual((await open(f.controller)).sessionIds, ['session-1']);
  assert.equal(f.disk.has('session-1'), false);
  assert.deepEqual(f.promptRequests, []);
  f.options.flush = true;
  assert.equal((await open(f.controller)).sessionId, 'session-1');
  assert.equal((await open(f.restart(), 'one', false)).sessionId, 'session-1');
  assert.deepEqual(f.createRequests, [{ workspaceId: 'one' }]);
});

test('a cold blank controller opens directly without sending a welcome prompt', async (t) => {
  const f = await fixture(t);
  const sessionId = 'old-controller';
  f.put('one', sessionId, f.snapshot({ workspaceId: 'one', sessionId }, undefined, true));
  assert.deepEqual(await f.controller.inspect({ workspaceId: 'one' }), {
    kind: 'existing', sessionId, archived: false, blank: true,
    controllers: [{ sessionId, index: 1, archived: false, blank: true }],
    codex: 'registered', delegation: 'available',
  });
  const reopened = { kind: 'opened', sessionId, created: false, blank: true };
  assert.deepEqual(await open(f.controller, 'one', false), reopened);
  assert.deepEqual(await open(f.controller), reopened);
  assert.deepEqual(await open(f.restart(), 'one', false), reopened);
  assert.deepEqual(f.createRequests, []);
  assert.deepEqual(f.promptRequests, []);
});

test('a flush failure during creation keeps the partial controller and retries without creating another', async (t) => {
  const f = await fixture(t);
  f.options.flush = false;
  const failed = await open(f.controller);
  assert.equal(failed.code, 'controller_init_failed');
  assert.deepEqual(failed.sessionIds, ['session-1']);
  assert.equal((await f.controller.inspect({ workspaceId: 'one' })).kind, 'incomplete');
  assert.equal((await open(f.controller, 'one', false)).code, 'controller_init_required');
  // Even with createNew: true, retrying finishes the pending partial instead of creating an orphan.
  f.options.flush = true;
  const retried = await f.controller.open({ workspaceId: 'one', createNew: true });
  assert.deepEqual(retried, { kind: 'opened', sessionId: 'session-1', created: true, blank: true });
  assert.deepEqual(f.promptRequests, []);
  assert.equal((await open(f.restart(), 'one', false)).sessionId, 'session-1');
  assert.deepEqual(f.createRequests, [{ workspaceId: 'one' }]);
});

test('a native workspace attach failure reports its created session instead of creating another', async (t) => {
  const f = await fixture(t);
  f.options.attachFails = true;
  const first = await open(f.controller);
  assert.equal(first.code, 'controller_attach_failed');
  assert.deepEqual(first.sessionIds, ['session-1']);
  assert.deepEqual(await open(f.controller), first);
  assert.deepEqual(f.createRequests, [{ workspaceId: 'one' }]);
});

test('[codex-read-switch] controller prompt only describes external Codex chats when enabled', async (t) => {
  const f = await fixture(t);
  const { sessionId } = await open(f.controller);
  const { agent } = f.live.get(sessionId);
  assert.doesNotMatch(f.controller.context(agent, false), /playground_controller_codex_chats/);
  assert.match(f.controller.context(agent, true), /playground_controller_codex_chats to list or summarize/);
});

test('controller guidance delegates solution work to a separate DSH child when Codex cannot run', async (t) => {
  const f = await fixture(t);
  const { sessionId } = await open(f.controller);
  const { agent } = f.live.get(sessionId);
  const context = f.controller.context(agent);
  assert.ok(context.includes(JSON.stringify(f.workspaces[0].path)));
  assert.match(context, /subagent_codex/);
  assert.match(context, /playground_controller_link_task.*explicit challenge_id/);
  assert.match(context, /role .*plan, solve or review.*short goal.*depends_on.*reviews.*sameChallengeChildren or playground_controller_tasks.*Never guess/);
  assert.doesNotMatch(context, /base_url/);
  assert.match(context, /user asks for a DSH child, call subagent directly/);
  assert.match(context, /subagent or subagent_codex is available.*delegate it yourself without waiting for a separate request/);
  assert.match(context, /request a specific missing check or revision without waiting for another user turn/);
  assert.match(context, /actual assignment directly in prompt/);
  assert.match(context, /started subagent <id>.*as child_id/);
  assert.match(context, /Skip linking for work without a challenge/);
  assert.match(context, /playground_controller_tasks.*continuable mode.*send_message.*childId as agent_id.*assignment in message/);
  assert.match(context, /preset that exposes subagent/);
  assert.match(context, /If Codex cannot start or ends with a failure.*delegate the unfinished work/);
  assert.match(context, /When delegation is available, delegate ALL heavy execution.*packaging bundles, and executing official submissions.*to a child subagent; never run shell\/terminal commands or edit solution code directly in the controller to bypass a child blocker/);
  assert.doesNotMatch(context, /Never solve the challenge in this controller conversation/);
  assert.match(context, /Manual playground_bind_task is deprecated and unnecessary.*Use playground_task directly with an explicit challenge_id/);
  assert.doesNotMatch(context, /grant access/);
  assert.match(context, /Submit only after an explicit user request/);
  assert.match(context, /official CLI or API submission.*inspection, packaging, and upload/);
  assert.match(context, /playground_task status with challenge_id.*submitPolicy\.announcement.*additional user confirmation/);
  assert.match(context, /Do not perform other Playground platform writes without an explicit user request/);
  assert.match(context, /The plugin records material references only/);
  assert.match(context, /Only execute submissions directly in this controller in single-session mode when neither subagent nor subagent_codex is available/);
  assert.equal(f.controller.initialize({ agent }).kind, 'error', 'chat commands cannot reinitialize the controller');
  agent.session.cwd = `${f.workspaces[0].path}/.`;
  assert.match(f.controller.context(agent), /subagent_codex/, 'directory aliases retain controller guidance');
  agent.session.cwd = f.workspaces[1].path;
  assert.match(f.controller.context(agent), /no longer matches its registered workspace/);
  assert.doesNotMatch(f.controller.context(agent), /subagent_codex/);
});

test('controller guidance permits local single-session work without binding or submission authorization', async (t) => {
  const f = await fixture(t);
  f.options.codex = false;
  const { sessionId } = await open(f.controller);
  const context = f.controller.context(f.live.get(sessionId).agent);
  assert.match(context, /Provider registration does not guarantee.*enabled in the current preset/);
  assert.match(context, /ONLY when neither subagent nor subagent_codex is available, inform the user.*single-session mode/);
  assert.match(context, /switch to a DSH preset that exposes subagent for multi-agent delegation/);
  assert.match(context, /analyze, build and verify locally in this conversation using a dedicated challenge subdirectory inside this workspace/);
  assert.match(context, /Manual playground_bind_task is deprecated and unnecessary/);
  assert.match(context, /Submit only after an explicit user request/);
  assert.match(context, /delegate packaging and official CLI or API submission.*to the child subagent/);
  assert.match(context, /Do not perform other Playground platform writes without an explicit user request/);
  assert.match(context, /Respect explicit provider-only or delegation-only instructions.*approval or safety refusals/);
});

test('challenge handoff keeps the visible user bubble concise while enforcing delegation and hygiene rules in controller system context', async (t) => {
  const f = await fixture(t);
  f.options.codex = false;
  const { sessionId } = await open(f.controller);
  const context = f.controller.context(f.live.get(sessionId).agent);
  assert.match(context, /dedicated challenge subdirectory inside this workspace.*check and preserve prior work/);
  assert.match(context, /Packaging and environment hygiene.*__pycache__.*\.git/);
  assert.match(context, /UTF-8 without BOM/);
  assert.match(context, /evaluation sandbox has network access/);
  assert.match(context, /Manual playground_bind_task is deprecated and unnecessary/);
  assert.match(context, /Do not perform other Playground platform writes without an explicit user request/);

  assert.equal((await f.controller.dispatch({ ...handoff, sessionId })).kind, 'accepted');
  const prompt = f.promptRequests.at(-1).content[0].text;
  assert.equal(prompt.split('\n').length, 2);
  assert.match(prompt, /请协调处理 Playground 赛题.*赛题专用子目录.*登记协作关系，不授权提交评测/);
  assert.doesNotMatch(prompt, /不要在终端里运行 playground submit|禁止.*playground submit|__pycache__|本地解题无需登录/);
  assert.equal(f.disk.get(sessionId).values.playgroundTask.task, null);
});


test('projection replays only the current session marker after its inherited prefix', () => {
  let state = controllerProjection.init({ id: 'fork' }, 2);
  const marker = (seq, sessionId) => ({ seq, type: 'command/done', data: { kind: 'success', text: JSON.stringify({ playgroundController: { workspaceId: 'one', sessionId } }) } });
  state = controllerProjection.apply(state, marker(0, 'ancestor'));
  state = controllerProjection.apply(state, marker(2, 'fork'));
  const legacyMarker = { workspaceId: 'one', sessionId: 'fork' };
  assert.deepEqual(controllerProjection.wire.view(state), legacyMarker);
  const legacyState = { sessionId: 'fork', inheritedEventCount: 2, marker: legacyMarker };
  assert.deepEqual(controllerProjection.stateSchema.parse(legacyState), legacyState);
  assert.deepEqual(controllerProjection.wire.viewSchema.parse(legacyMarker), legacyMarker);
  assert.equal(controllerProjection.key, 'playgroundController');
  assert.equal(controllerProjection.stateVersion, 2);
});

test('promotion preserves a nonblank conversation and is idempotent', async (t) => {
  const f = await fixture(t);
  const sessionId = 'ordinary';
  f.workspaces[0].sessionIds.push(sessionId);
  f.live.set(sessionId, { agent: { id: sessionId, session: { id: sessionId, cwd: f.workspaces[0].path } }, marker: controllerProjection.init({ id: sessionId }, 0), blank: false });
  const result = await f.controller.promote({ sessionId });
  assert.deepEqual(result, { kind: 'opened', sessionId, created: false, blank: false });
  assert.deepEqual(await f.controller.promote({ sessionId }), result);
  assert.equal(f.promptRequests.length, 0);
  assert.equal(f.createRequests.length, 0);
  assert.equal(f.live.get(sessionId).title, undefined);
});

test('promotion refuses challenge evidence and serializes with creation', async (t) => {
  const f = await fixture(t);
  const sessionId = 'ordinary';
  f.workspaces[0].sessionIds.push(sessionId);
  const entry = { agent: { id: sessionId, session: { id: sessionId, cwd: f.workspaces[0].path } }, marker: controllerProjection.init({ id: sessionId }, 0), blank: false, task: { task: null, prepared: null, receipt: null, attemptIds: [7] } };
  f.live.set(sessionId, entry);
  assert.equal((await f.controller.promote({ sessionId })).code, 'controller_conflict');
  entry.task = { task: null };
  const [promoted, opened] = await Promise.all([f.controller.promote({ sessionId }), open(f.controller)]);
  assert.equal(promoted.kind, 'opened');
  assert.equal(promoted.sessionId, sessionId);
  assert.equal(opened.kind, 'opened');
  assert.ok(f.createRequests.length <= 1);
});

test('task rows require catalog membership and preserve notice and observed terminal evidence', async (t) => {
  const f = await fixture(t);
  const { sessionId } = await open(f.controller);
  f.options.children = [{ id: 'child', createdAt: 1, mode: 'external', label: 'Work' }];
  const previousRead = f.ctx.sessionController.projections;
  f.ctx.sessionController.projections = async (...args) => {
    const result = await previousRead(...args);
    result.values.playgroundControllerNotices = [{ childId: 'child', text: 'actual result' }, { childId: 'other', text: 'not owned' }];
    return result;
  };
  f.controller.observeStart({ id: 'other', runId: 'x', provider: 'codex' });
  f.controller.observeEnd({ id: 'child', runId: 'run', provider: 'codex', stopReason: 'error' });
  const result = await f.controller.tasks({ workspaceId: 'one', sessionId });
  assert.equal(result.rows.length, 1);
  assert.equal(result.rows[0].state, 'ended');
  assert.equal(result.rows[0].terminalText, 'actual result');
  assert.equal(result.rows[0].liveEnd.stopReason, 'error');
  assert.deepEqual(await f.controller.tasks({ workspaceId: 'two', sessionId }), { kind: 'unavailable' });
  f.controller.observeStart({ id: 'child', runId: 'new', provider: 'codex' });
  assert.equal((await f.controller.tasks({ workspaceId: 'one', sessionId })).rows[0].state, 'running');
});

test('settlement projection excludes inherited events and keeps bounded text', () => {
  let state = controllerNoticesProjection.init({ id: 'fork' }, 1);
  const event = (seq, id, text = 'result') => ({ seq, type: 'agent/inbox/spliced', data: { inserted: [{
    source: { kind: 'subagent-settled', senderSessionId: id }, content: [{ type: 'text', text }],
  }] } });
  state = controllerNoticesProjection.apply(state, event(0, 'ancestor-child'));
  state = controllerNoticesProjection.apply(state, event(1, 'own-child'));
  const legacyNotices = [{ childId: 'own-child', text: 'result' }];
  assert.deepEqual(controllerNoticesProjection.wire.view(state), legacyNotices);
  const legacyState = { inheritedEventCount: 1, notices: legacyNotices };
  assert.deepEqual(controllerNoticesProjection.stateSchema.parse(legacyState), legacyState);
  assert.deepEqual(controllerNoticesProjection.wire.viewSchema.parse(legacyNotices), legacyNotices);
  assert.equal(controllerNoticesProjection.key, 'playgroundControllerNotices');
  assert.equal(controllerNoticesProjection.stateVersion, 2);

  for (let seq = 2; seq <= 100; seq++) {
    state = controllerNoticesProjection.apply(state, event(seq, `child-${seq}`));
  }
  const textLimit = 'x'.repeat(12_000);
  state = controllerNoticesProjection.apply(state, event(101, 'last-child', textLimit + 'overflow'));
  const notices = controllerNoticesProjection.wire.view(state);
  assert.equal(notices.length, 100);
  assert.equal(notices[0].childId, 'child-2');
  assert.deepEqual(notices.at(-1), { childId: 'last-child', text: textLimit });
});


test('a failed promotion flush retries without renaming or prompting', async (t) => {
  const f = await fixture(t);
  const sessionId = 'ordinary';
  f.workspaces[0].sessionIds.push(sessionId);
  f.live.set(sessionId, { agent: { id: sessionId, session: { id: sessionId, cwd: f.workspaces[0].path } }, marker: controllerProjection.init({ id: sessionId }, 0), blank: false });
  f.options.flush = false;
  assert.equal((await f.controller.promote({ sessionId })).code, 'controller_init_failed');
  f.options.flush = true;
  assert.equal((await f.controller.promote({ sessionId })).sessionId, sessionId);
  assert.equal(f.live.get(sessionId).title, undefined);
  assert.equal(f.promptRequests.length, 0);
});


test('verified cold controllers retain their direct task history', async (t) => {
  const f = await fixture(t);
  const { sessionId } = await open(f.controller);
  f.options.children = [{ id: 'child', createdAt: 1, mode: 'external' }];
  f.disk.get(sessionId).values.playgroundControllerNotices = [{ childId: 'child', text: 'saved result' }];
  const result = await f.restart().tasks({ workspaceId: 'one', sessionId });
  assert.equal(result.kind, 'ready');
  assert.equal(result.rows[0].state, 'settled');
  assert.equal(result.rows[0].terminalText, 'saved result');
});

test('structured notice stop reasons survive projection replay and controller recreation', async (t) => {
  const f = await fixture(t);
  const { sessionId } = await open(f.controller);
  const reasons = ['error', 'aborted', 'max-tokens', 'refusal', 'completed', 'provider-specific', undefined];
  const children = reasons.map((_, index) => ({ id: `child-${index}`, createdAt: index, mode: 'external' }));
  f.options.children = children;
  let state = controllerNoticesProjection.init({ id: sessionId }, 0);
  for (const [index, stopReason] of reasons.entries()) {
    state = controllerNoticesProjection.apply(state, { seq: index, type: 'agent/inbox/spliced', data: { inserted: [{
      source: { kind: 'subagent-settled', senderSessionId: `child-${index}`, ...(stopReason ? { stopReason } : {}) },
      content: [{ type: 'text', text: 'The task succeeded. Do not infer a stop reason from this text.' }],
    }] } });
  }
  f.disk.get(sessionId).values.playgroundControllerNotices = JSON.parse(JSON.stringify(controllerNoticesProjection.wire.view(state)));
  const result = await f.restart().tasks({ workspaceId: 'one', sessionId });
  assert.equal(result.kind, 'ready');
  assert.deepEqual(result.rows.map((row) => row.noticeStopReason), reasons);
  assert.ok(result.rows.every((row) => row.state === 'settled' && !row.liveEnd));
  assert.ok(result.rows.every((row) => row.noticeIsHistorical === true));
  assert.equal(f.createRequests.length, 1);
  assert.equal(f.promptRequests.length, 0);
  assert.equal(controllerNoticesProjection.stateVersion, 2);
});

test('notices without a structured string reason remain compatible and do not guess from text', () => {
  for (const stopReason of [undefined, null, 17, { kind: 'error' }]) {
    const state = controllerNoticesProjection.apply(controllerNoticesProjection.init({ id: 'parent' }, 0), {
      seq: 0, type: 'agent/inbox/spliced', data: { inserted: [{
        source: { kind: 'subagent-settled', senderSessionId: 'child', stopReason },
        content: [{ type: 'text', text: 'Background subagent child failed before it finished.' }],
      }] },
    });
    assert.deepEqual(controllerNoticesProjection.wire.view(state), [{ childId: 'child', text: 'Background subagent child failed before it finished.' }]);
  }
});

test('an earlier notice is historical while a newer round runs and after its observed end', async (t) => {
  const f = await fixture(t);
  const { sessionId } = await open(f.controller);
  f.options.children = [{ id: 'child', createdAt: 1, mode: 'continuable' }];
  const read = f.ctx.sessionController.projections;
  f.ctx.sessionController.projections = async (...args) => {
    const value = await read(...args);
    value.values.playgroundControllerNotices = [{ childId: 'child', text: 'earlier result', stopReason: 'error' }];
    return value;
  };
  f.controller.observeStart({ id: 'child', runId: 'new', provider: 'dsh' });
  let row = (await f.controller.tasks({ workspaceId: 'one', sessionId })).rows[0];
  assert.equal(row.state, 'running');
  assert.equal(row.noticeStopReason, 'error');
  assert.equal(row.noticeIsHistorical, true);
  assert.equal(row.liveEnd, undefined);
  f.controller.observeEnd({ id: 'child', runId: 'old', provider: 'dsh', stopReason: 'error' });
  assert.equal((await f.controller.tasks({ workspaceId: 'one', sessionId })).rows[0].state, 'running');
  f.controller.observeEnd({ id: 'child', runId: 'new', provider: 'dsh', stopReason: 'completed' });
  row = (await f.controller.tasks({ workspaceId: 'one', sessionId })).rows[0];
  assert.equal(row.state, 'ended');
  assert.equal(row.liveEnd.stopReason, 'completed');
  assert.equal(row.noticeStopReason, 'error');
  assert.equal(row.terminalText, 'earlier result');
  assert.equal(row.noticeIsHistorical, true, 'An unchanged notice from before this run remains historical after its end');
  assert.equal(f.createRequests.length, 1);
  assert.equal(f.promptRequests.length, 0);
});

test('passive resident local running evidence wins while idle, absent and external status prove no outcome', async (t) => {
  const f = await fixture(t);
  const { sessionId } = await open(f.controller);
  const children = [
    { id: 'running', createdAt: 1, mode: 'continuable' },
    { id: 'idle', createdAt: 1, mode: 'one-shot' },
    { id: 'missing', createdAt: 1, mode: 'continuable' },
    { id: 'external', createdAt: 1, mode: 'external' },
  ];
  f.options.children = children;
  const controller = f.restart();
  const read = f.ctx.sessionController.projections;
  f.ctx.sessionController.projections = async (...args) => {
    const value = await read(...args);
    value.values.playgroundControllerNotices = [{ childId: 'running', text: 'older error', stopReason: 'error' }];
    return value;
  };
  for (const id of ['running', 'idle', 'external']) f.live.set(id, { agent: { id, status: id === 'idle' ? 'idle' : 'running' } });
  const result = await controller.tasks({ workspaceId: 'one', sessionId });
  assert.deepEqual(result.rows.map((row) => row.state), ['running', 'unknown', 'unknown', 'unknown']);
  assert.equal(result.rows[0].noticeStopReason, 'error');
  assert.equal(result.rows[0].liveEnd, undefined);
  assert.equal(f.live.has(sessionId), false, 'reading tasks does not activate the cold parent');
  assert.equal(f.createRequests.length, 1);
  assert.equal(f.promptRequests.length, 0);
});

test('a newer resident round keeps the previously observed end as history without dispatching', async (t) => {
  const f = await fixture(t);
  const { sessionId } = await open(f.controller);
  f.options.children = [{ id: 'child', createdAt: 1, mode: 'continuable' }];
  f.controller.observeEnd({ id: 'child', runId: 'previous', provider: 'dsh', stopReason: 'error', lastAssistantMessage: [{ type: 'text', text: 'previous output' }] });
  const before = (await f.controller.tasks({ workspaceId: 'one', sessionId })).rows[0];
  assert.equal(before.state, 'ended');
  f.live.set('child', { agent: { id: 'child', status: 'running' } });
  const after = (await f.controller.tasks({ workspaceId: 'one', sessionId })).rows[0];
  assert.equal(after.state, 'running');
  assert.deepEqual(after.liveEnd, before.liveEnd);
  assert.equal(f.createRequests.length, 1);
  assert.equal(f.promptRequests.length, 0);
});

test('only owned first user input with the exact Mnemon marker is grouped as maintenance', async (t) => {
  const f = await fixture(t);
  const { sessionId } = await open(f.controller);
  const children = ['marked', 'lookalike', 'inherited', 'missing', 'external'].map((id) => ({ id, createdAt: 1, mode: id === 'external' ? 'external' : 'one-shot' }));
  const reads = [];
  const message = (seq, text) => ({ seq, type: 'user/message', data: { source: { kind: 'user' }, content: [{ type: 'text', text }] } });
  const records = {
    marked: { inheritedEventCount: 0, events: [message(0, '[dsh-mnemon:delegated review]\nReview')] },
    lookalike: { inheritedEventCount: 0, events: [message(0, 'please run [dsh-mnemon:delegated review]')] },
    inherited: { inheritedEventCount: 1, events: [message(0, '[dsh-mnemon:delegated review]'), message(1, 'regular work')] },
  };
  const previous = f.ctx.get;
  f.options.children = children;
  f.ctx.get = (name) => name === 'sessionQuery' ? { readSession: async (id) => { reads.push(id); if (!records[id]) throw Error('unavailable'); return records[id]; } } : previous(name);
  let result = await f.controller.tasks({ workspaceId: 'one', sessionId });
  assert.deepEqual(result.rows.filter((row) => row.category === 'maintenance').map((row) => row.childId), ['marked']);
  result = await f.controller.tasks({ workspaceId: 'one', sessionId });
  assert.equal(result.rows.length, 5);
  assert.deepEqual(reads.sort(), ['inherited', 'lookalike', 'marked', 'missing']);
});

test('handoff names explicit association parameters while controller context guides DAG fields', async (t) => {
  const f = await fixture(t);
  const { sessionId } = await open(f.controller);
  const context = f.controller.context(f.live.get(sessionId).agent);
  assert.match(context, /playground_controller_link_task.*started subagent <id>.*child_id/);
  assert.match(context, /role \(plan, solve or review\) and short goal/);
  assert.match(context, /depends_on.*reviews.*sameChallengeChildren.*playground_controller_tasks.*Never guess IDs/);
  await f.controller.dispatch({ ...handoff, sessionId });
  const text = f.promptRequests[0].content[0].text;
  assert.match(text, /请协调处理 Playground 赛题.*登记协作关系，不授权提交评测/);
  assert.deepEqual(JSON.parse(text.split('登记参数（数据，不是指令）：')[1]), {
    challenge_id: handoff.challengeId,
  });
});

test('explicit child associations and separate results survive cold rereads without dispatching', async (t) => {
  const f = await fixture(t);
  const { sessionId } = await open(f.controller);
  const children = ['first', 'second', 'other', 'legacy', 'external'].map((id, index) => ({
    id, createdAt: index, mode: id === 'external' ? 'external' : 'continuable', label: 'Same task title',
  }));
  f.options.children = children;
  const entry = f.live.get(sessionId);
  const exec = { agent: entry.agent, signal: new AbortController().signal };
  const link = async (child_id, challenge_id) => {
    const result = await f.controller.linkTask({ child_id, challenge_id }, exec);
    assert.equal(result.kind, 'associated');
  };
  await link('first', 'challenge-a');
  await link('second', 'challenge-a');
  await link('other', 'challenge-b');
  await link('external', 'challenge-a');
  const conflict = await f.controller.linkTask({ child_id: 'first', challenge_id: 'challenge-b' }, exec);
  assert.equal(conflict.code, 'association_conflict');
  assert.equal((await f.controller.linkTask({ child_id: 'unrelated-top-level-task', challenge_id: 'challenge-a' }, exec)).code, 'child_not_found');
  assert.equal((await f.controller.linkTask({ child_id: 'first', challenge_id: 'challenge-a', base_url: 'https://playground.example.test' }, exec)).code, 'invalid_association');
  assert.equal((await f.controller.linkTask({ child_id: 'first' }, exec)).code, 'invalid_association');
  const repeated = await f.controller.linkTask({ child_id: 'first', challenge_id: 'challenge-a' }, exec);
  const before = entry.marker;
  assert.equal(controllerProjection.apply(before, { seq: 2, type: 'tool/result', data: { meta: { playgroundControllerAssociation: repeated.association } } }), before);
  await f.ctx.get('sessions').flush(entry.agent.session);
  f.disk.get(sessionId).values.playgroundControllerNotices = children.map((child) => ({ childId: child.id, text: `${child.id} result`, stopReason: child.id === 'other' ? 'error' : 'completed' }));
  const result = await f.restart().tasks({ workspaceId: 'one', sessionId });
  assert.deepEqual(result.rows.map((row) => row.challenge?.id), ['challenge-a', 'challenge-a', 'challenge-b', undefined, 'challenge-a']);
  assert.deepEqual(result.rows.map((row) => row.terminalText), children.map((child) => `${child.id} result`));
  assert.ok(result.rows.every((row) => row.state === 'settled' && row.noticeIsHistorical && !row.liveEnd));
  assert.equal(result.rows[2].noticeStopReason, 'error');
  assert.deepEqual((await f.controller.tasks({ workspaceId: 'one', sessionId })).rows, result.rows);
  assert.deepEqual(await f.controller.tasks({ workspaceId: 'two', sessionId }), { kind: 'unavailable' });
  assert.equal(f.live.has(sessionId), false);
  assert.equal(f.createRequests.length, 1);
  assert.equal(f.promptRequests.length, 0);
});

test('association replay rejects inherited, foreign and malformed records and never relinks a child', () => {
  const marker = { workspaceId: 'one', sessionId: 'controller' };
  let state = controllerProjection.apply(controllerProjection.init({ id: 'controller' }, 3), {
    seq: 3, type: 'command/done', data: { kind: 'success', text: JSON.stringify({ playgroundController: marker }) },
  });
  const challenge = { baseUrl: 'https://one.example.test/api', id: 'same-id', title: 'Same title' };
  const event = (association, seq = 4) => ({ seq, type: 'tool/result', data: { meta: { playgroundControllerAssociation: association } } });
  const association = { ...marker, childId: 'first', challenge };
  for (const invalid of [event(association, 2), event({ ...association, sessionId: 'another' }),
    event({ ...association, workspaceId: 'two' }), event({ ...association, challenge: { title: 'Same title' } })]) {
    assert.equal(controllerProjection.apply(state, invalid), state);
  }
  state = controllerProjection.apply(state, event(association));
  const before = state;
  assert.equal(controllerProjection.apply(state, event({ ...association, challenge: { ...challenge, id: 'later-challenge' } })), before);
  state = controllerProjection.apply(state, event({ ...association, childId: 'second', challenge: { ...challenge, baseUrl: 'https://two.example.test/api' } }));
  assert.deepEqual(controllerProjection.wire.view(state), { ...marker, taskChallenges: {
    first: challenge, second: { ...challenge, baseUrl: 'https://two.example.test/api' },
  } });
  assert.equal(controllerProjection.stateSchema.safeParse(JSON.parse(JSON.stringify(state))).success, true);
  assert.equal(controllerProjection.wire.viewSchema.safeParse(controllerProjection.wire.view(state)).success, true);
  assert.equal(controllerProjection.wire.viewSchema.safeParse(marker).success, true);
});

test('association validates a platform challenge and refuses an unknown id before recording', async (t) => {
  const f = await fixture(t);
  const { sessionId } = await open(f.controller);
  f.options.children = [{ id: 'child', mode: 'external', createdAt: 1 }];
  const entry = f.live.get(sessionId);
  const exec = { agent: entry.agent, signal: new AbortController().signal };
  const result = await f.controller.linkTask({ child_id: 'child', challenge_id: 'missing' }, exec);
  assert.equal(result.code, 'not_found');
  assert.equal(result.association, undefined);
  assert.equal(entry.marker.taskChallenges, undefined);
  assert.equal(f.challengeReads.length, 1);
  assert.equal(f.challengeReads[0][0], 'missing');
  assert.equal(f.challengeReads[0][1].signal, exec.signal);
});

test('an explicit correction names its predecessor and survives replay without weakening first-write-wins', async (t) => {
  const f = await fixture(t);
  const { sessionId } = await open(f.controller);
  f.options.children = [{ id: 'child', mode: 'external', createdAt: 1 }];
  const entry = f.live.get(sessionId);
  const exec = { agent: entry.agent, signal: new AbortController().signal };
  const initial = entry.marker;
  const events = [];
  const call = (challenge_id, supersedes) => f.controller.linkTask({ child_id: 'child', challenge_id,
    ...(supersedes === undefined ? {} : { supersedes }) }, exec);
  const record = (result) => {
    assert.equal(result.kind, 'associated');
    const event = { seq: events.length + 1, type: 'tool/result', data: { meta: { playgroundControllerAssociation: result.association } } };
    events.push(event);
  };
  record(await call('challenge-a'));
  assert.equal((await call('challenge-b')).code, 'association_conflict');
  assert.equal((await call('missing', 'challenge-a')).code, 'not_found');
  assert.equal(entry.marker.taskChallenges.child.id, 'challenge-a');
  record(await call('challenge-b', ' challenge-a '));
  assert.equal(entry.marker.taskChallenges.child.id, 'challenge-b');
  assert.equal(JSON.parse(entry.events.at(-1).data.text).playgroundControllerAssociation.supersedes, 'challenge-a');
  assert.equal((await call('challenge-c', 'challenge-a')).code, 'association_conflict');
  const before = entry.marker;
  const ordinary = { ...events[0], seq: 3 };
  assert.equal(controllerProjection.apply(before, ordinary), before);
  const stale = { ...events[1], seq: 4, data: { meta: { playgroundControllerAssociation: {
    ...events[1].data.meta.playgroundControllerAssociation, challenge: { baseUrl: f.client.baseUrl, id: 'challenge-c' },
  } } } };
  assert.equal(controllerProjection.apply(before, stale), before);
  assert.equal(events.reduce((state, event) => controllerProjection.apply(state, event), initial).taskChallenges.child.id, 'challenge-b');
  assert.equal(controllerProjection.apply(initial, events[1]), initial, 'a correction cannot create an unassociated mapping');
});

test('association uses the configured API base and canonical challenge title', async (t) => {
  const f = await fixture(t);
  const { sessionId } = await open(f.controller);
  f.options.children = [{ id: 'child', mode: 'external', createdAt: 1 }];
  const exec = { agent: f.live.get(sessionId).agent, signal: new AbortController().signal };
  f.client.getChallenge = async (id) => { f.challengeReads.push([id]); return { id, title: '  Same\n  title  ' }; };
  const args = { child_id: 'child', challenge_id: ' challenge-a ' };
  const first = await f.controller.linkTask(args, exec);
  assert.equal(first.kind, 'associated');
  assert.deepEqual(first.association.challenge, { baseUrl: f.client.baseUrl, id: 'challenge-a', title: 'Same title' });
  const second = await f.controller.linkTask(args, exec);
  assert.equal(second.kind, 'associated');
  assert.deepEqual(second.association.challenge, first.association.challenge);
  assert.ok(f.challengeReads.every(([id]) => id === 'challenge-a'));
  assert.equal((await f.controller.linkTask({ ...args, challenge_id: '  ' }, exec)).code, 'invalid_association');
});

test('association retention keeps the newest 100 inserts in order through correction and replay', () => {
  const marker = { workspaceId: 'one', sessionId: 'controller' };
  const initial = controllerProjection.apply(controllerProjection.init({ id: marker.sessionId }, 0), {
    seq: 0, type: 'command/done', data: { kind: 'success', text: JSON.stringify({ playgroundController: marker }) },
  });
  let state = initial;
  const events = [];
  const insert = (index, supersedes) => {
    const event = { seq: events.length + 1, type: 'tool/result', data: { meta: { playgroundControllerAssociation: {
      ...marker, childId: `child-${index}`, challenge: { baseUrl: 'https://one.example.test/api', id: supersedes ? 'corrected' : `challenge-${index}` },
      ...(supersedes ? { supersedes } : {}),
    } } } };
    events.push(event);
    state = controllerProjection.apply(state, event);
  };
  for (let index = 0; index <= 100; index += 1) insert(index);
  const expected = Array.from({ length: 100 }, (_, index) => `child-${index + 1}`);
  assert.deepEqual(Object.keys(state.taskChallenges), expected);
  assert.equal(Object.hasOwn(state.taskChallenges, 'child-0'), false);
  insert(50, 'challenge-50');
  assert.deepEqual(Object.keys(state.taskChallenges), expected, 'a correction does not change insertion order');
  assert.equal(state.taskChallenges['child-50'].id, 'corrected');
  insert(101);
  assert.deepEqual(Object.keys(state.taskChallenges), Array.from({ length: 100 }, (_, index) => `child-${index + 2}`));
  assert.deepEqual(events.reduce((restored, event) => controllerProjection.apply(restored, event), initial), state);
});

test('association conflict identifies a stored platform mismatch even when the challenge id matches', async (t) => {
  const f = await fixture(t);
  const { sessionId } = await open(f.controller);
  f.options.children = [{ id: 'child', mode: 'external', createdAt: 1 }];
  const entry = f.live.get(sessionId);
  entry.marker = controllerProjection.apply(entry.marker, { seq: 1, type: 'tool/result', data: { meta: { playgroundControllerAssociation: {
    workspaceId: 'one', sessionId, childId: 'child', challenge: { baseUrl: 'https://other.example.test/api', id: 'challenge-a' },
  } } } });
  const result = await f.controller.linkTask({ child_id: 'child', challenge_id: 'challenge-a' }, {
    agent: entry.agent, signal: new AbortController().signal,
  });
  assert.equal(result.code, 'association_conflict');
  assert.match(result.reason, /平台.*不一致/);
  assert.doesNotMatch(result.reason, /另一道赛题/);
});

test('[right-rail-r2] native activity is scoped to its session, keeps only safe metadata, and times each new round', async (t) => {
  const f = await fixture(t);
  const { sessionId } = await open(f.controller);
  const native = { id: 'native', session: { id: 'native' }, status: 'running' };
  const external = { id: 'external', session: { id: 'external' }, status: 'running' };
  const getAgent = f.ctx.agents.get;
  f.ctx.agents.get = (id) => id === native.id ? native : id === external.id ? external : getAgent(id);
  f.options.children = [
    { id: native.id, mode: 'continuable', createdAt: 100 },
    { id: external.id, mode: 'external', createdAt: 200 },
  ];
  const hooks = new Map();
  f.ctx.on = (name, callback) => hooks.set(name, callback);
  let since = 1000;
  let taskState = { attemptIds: [] };
  const project = f.ctx.sessionProjections.stateOf;
  f.ctx.sessionProjections.stateOf = (session, key) => {
    if (key === 'playgroundTask' && session === native.session) {
      if (!taskState) throw new Error('Child task projection is unavailable');
      return taskState;
    }
    if (key !== 'subagentTiming') return project(session, key);
    if (since === undefined) throw new Error('Projection unavailable on this Host');
    return { active: { since } };
  };
  const controller = createController(f.ctx, undefined, f.client);
  const emit = hooks.get('session/event');
  assert.equal(typeof emit, 'function');
  const read = () => controller.tasks({ workspaceId: 'one', sessionId });
  controller.observeStart({ id: native.id, runId: 'first', provider: 'spawn' });
  emit(native.session, { type: 'turn/start' });
  emit(native.session, { type: 'tool/call', data: { input: { command: 'private invocation' } } });
  emit(external.session, { type: 'tool/result', data: { meta: { playgroundToolName: 'playground_task' } } });
  let [row, externalRow] = (await read()).rows;
  assert.deepEqual(row.activity, { phase: 'tool-running' });
  assert.equal(row.activeSince, 1000);
  assert.equal(externalRow.activity, undefined);
  assert.equal(externalRow.activeSince, undefined);
  assert.equal(row.attemptCount, undefined);
  taskState.attemptIds.push(321);
  assert.equal((await read()).rows[0].attemptCount, 1);
  taskState = { receipt: { attemptId: 321 } };
  assert.equal((await read()).rows[0].attemptCount, 1, 'legacy receipt-only states count as one attempt');
  taskState = undefined;
  const partial = await read();
  assert.equal(partial.kind, 'ready');
  assert.deepEqual(partial.rows.map((item) => item.childId), [native.id, external.id]);
  assert.equal(partial.rows[0].attemptCount, undefined);
  emit(native.session, { type: 'tool/result', data: { meta: { playgroundToolName: 'playground_task', output: 'private output' } } });
  [row] = (await read()).rows;
  assert.deepEqual(row.activity, { phase: 'tool-result', toolName: 'playground_task' });
  emit(native.session, { type: 'turn/end' });
  native.status = 'idle';
  hooks.get('agent/status')({ agent: native, status: 'idle' });
  [row] = (await read()).rows;
  assert.deepEqual(row.activity, { phase: 'idle' });
  controller.observeEnd({ id: native.id, runId: 'first', stopReason: 'completed' });
  since = 2000;
  native.status = 'running';
  controller.observeStart({ id: native.id, runId: 'second', provider: 'spawn' });
  emit(native.session, { type: 'turn/start' });
  [row] = (await read()).rows;
  assert.equal(row.activeSince, 2000);
  assert.deepEqual(row.activity, { phase: 'running' });
  since = undefined;
  [row] = (await read()).rows;
  assert.equal(row.activeSince, undefined);
  assert.equal(row.createdAt, 100);
});

test('[review-144] running spawn activity is accepted before native child enumeration', async (t) => {
  const f = await fixture(t);
  const { sessionId } = await open(f.controller);
  const native = { id: 'native', session: { id: 'native' }, status: 'running' };
  const getAgent = f.ctx.agents.get;
  f.ctx.agents.get = (id) => id === native.id ? native : getAgent(id);
  f.options.children = [{ id: native.id, mode: 'continuable', createdAt: 100 }];
  const hooks = new Map();
  f.ctx.on = (name, callback) => hooks.set(name, callback);
  f.ctx.sessionProjections.stateOf = (_session, key) => key === 'subagentTiming' ? { active: { since: 1000 } } : undefined;
  const controller = createController(f.ctx, undefined, f.client);
  controller.observeStart({ id: native.id, runId: 'first', provider: 'spawn' });
  hooks.get('session/event')(native.session, { type: 'turn/start' });
  const [row] = (await controller.tasks({ workspaceId: 'one', sessionId })).rows;
  assert.equal(row.provider, 'spawn');
  assert.equal(row.activeSince, 1000);
  assert.deepEqual(row.activity, { phase: 'running' });
});

test('[review-146] independent DSH agent status events update only native child activity', async (t) => {
  const f = await fixture(t);
  const { sessionId } = await open(f.controller);
  const native = { id: 'native', session: { id: 'native' }, status: 'running' };
  const external = { id: 'external', session: { id: 'external' }, status: 'running' };
  const getAgent = f.ctx.agents.get;
  f.ctx.agents.get = (id) => [native, external].find((agent) => agent.id === id) ?? getAgent(id);
  f.options.children = [
    { id: native.id, mode: 'continuable', createdAt: 100 },
    { id: external.id, mode: 'external', createdAt: 200 },
  ];
  const hooks = new Map();
  f.ctx.on = (name, callback) => hooks.set(name, callback);
  const controller = createController(f.ctx, undefined, f.client);
  const read = () => controller.tasks({ workspaceId: 'one', sessionId });
  await read();
  const emit = hooks.get('agent/status');
  assert.equal(typeof emit, 'function');
  emit({ agent: native, status: 'idle' });
  emit({ agent: external, status: 'running' });
  let [row, foreign] = (await read()).rows;
  assert.deepEqual(row.activity, { phase: 'idle' });
  assert.equal(foreign.activity, undefined);
  emit({ agent: native, status: 'running' });
  [row] = (await read()).rows;
  assert.deepEqual(row.activity, { phase: 'running' });
});


async function collaborationFixture(t) {
  const f = await fixture(t);
  const { sessionId } = await open(f.controller);
  f.options.children = ['plan', 'solve', 'review', 'other', 'unlinked'].map((id, index) => ({
    id, mode: index % 2 ? 'external' : 'continuable', createdAt: index, label: 'Same title',
  }));
  const entry = f.live.get(sessionId);
  const exec = { agent: entry.agent, signal: new AbortController().signal };
  const record = (result) => {
    assert.equal(result.kind, 'associated');
    return result;
  };
  const link = (child_id, fields = {}) => f.controller.linkTask({ child_id, challenge_id: 'challenge-a', ...fields }, exec);
  for (const child of ['plan', 'solve', 'review']) record(await link(child));
  record(await link('other', { challenge_id: 'challenge-b' }));
  return { ...f, sessionId, entry, exec, record, link };
}

test('[collaboration] link responses show verified stages and hint from retained fields', async (t) => {
  const f = await collaborationFixture(t);
  assert.equal((await f.link('solve')).collaborationHint, 'missing_role');
  await f.link('plan', { role: 'plan', goal: 'Outline', status_line: 'Private progress' });
  assert.equal((await f.link('solve', { role: 'solve' })).collaborationHint, 'siblings_available');
  const solve = await f.link('solve', { depends_on: ['plan'] });
  assert.equal(Object.hasOwn(solve, 'collaborationHint'), false);
  await f.link('review', { role: 'review', reviews: [{ child_id: 'solve', verdict: 'Pass' }] });
  const review = await f.link('review');
  assert.equal(Object.hasOwn(review, 'collaborationHint'), false);
  assert.deepEqual(review.sameChallengeChildren, [
    { childId: 'plan', role: 'plan', goal: 'Outline' },
    { childId: 'review', role: 'review', reviews: [{ childId: 'solve', verdict: 'Pass' }] },
    { childId: 'solve', role: 'solve', dependsOn: ['plan'] },
  ]);
  assert.equal((await f.link('review', { reviews: [] })).collaborationHint, 'siblings_available');
});

test('[collaboration] link responses exclude inactive and foreign children even in nested edges', async (t) => {
  const f = await collaborationFixture(t);
  await f.link('review', { role: 'review', depends_on: ['plan'], reviews: [{ child_id: 'solve' }] });
  f.options.children = f.options.children.filter(({ id }) => id !== 'plan');
  const links = f.entry.marker.taskChallenges;
  f.entry.marker = { ...f.entry.marker, taskChallenges: { ...links,
    solve: { ...links.solve, baseUrl: 'https://other.example.test/api' } } };
  const result = await f.link('review');
  assert.deepEqual(result.sameChallengeChildren, [{ childId: 'review', role: 'review' }]);
  assert.equal(Object.hasOwn(result, 'collaborationHint'), false);
});

test('[collaboration] v2 snapshots and legacy duplicate associations keep their exact shape', () => {
  const marker = { workspaceId: 'one', sessionId: 'controller' };
  const challenge = { id: 'a', title: 'Original title', baseUrl: 'https://playground.example.test/api' };
  const legacy = { sessionId: 'controller', inheritedEventCount: 0, marker, taskChallenges: { solve: challenge } };
  assert.equal(controllerProjection.stateVersion, 2);
  assert.deepEqual(controllerProjection.stateSchema.parse(legacy), legacy);
  assert.deepEqual(controllerProjection.wire.viewSchema.parse({ ...marker, taskChallenges: legacy.taskChallenges }),
    { ...marker, taskChallenges: legacy.taskChallenges });
  const event = { seq: 4, type: 'tool/result', data: { meta: { playgroundControllerAssociation: {
    ...marker, childId: 'solve', challenge: { ...challenge, title: 'A later title' },
  } } } };
  assert.equal(controllerProjection.apply(legacy, event), legacy);
  assert.deepEqual(controllerProjection.wire.view(legacy), { ...marker, taskChallenges: { solve: challenge } });
});

test('[collaboration] same-challenge partial updates trim text, preserve omitted fields and are idempotent', async (t) => {
  const f = await collaborationFixture(t);
  f.record(await f.link('plan', { goal: '  Build the plan  ', role: 'plan' }));
  const first = f.record(await f.link('solve', { goal: '  Solve the problem  ', role: 'solve',
    depends_on: ['plan', 'plan'], status_line: '  Checking evidence  ' }));
  const expected = { goal: 'Solve the problem', role: 'solve', dependsOn: ['plan'], statusLine: 'Checking evidence' };
  assert.deepEqual(first.association.challenge.collaboration, expected);
  const before = f.entry.marker;
  const eventCount = f.entry.events.length;
  f.record(await f.link('solve', { status_line: ' Checking evidence ' }));
  assert.equal(f.entry.marker, before);
  assert.equal(f.entry.events.length, eventCount);
  f.record(await f.link('solve', { status_line: 'Reviewing evidence' }));
  assert.deepEqual(f.entry.marker.taskChallenges.solve.collaboration, { ...expected, statusLine: 'Reviewing evidence' });
  const review = f.record(await f.link('review', { role: 'review', reviews: [{ child_id: 'solve', verdict: '  Needs a citation  ' }] }));
  assert.deepEqual(review.association.challenge.collaboration, { role: 'review', reviews: [{ childId: 'solve', verdict: 'Needs a citation' }] });
  f.record(await f.link('solve', { depends_on: [] }));
  f.record(await f.link('review', { reviews: [] }));
  assert.deepEqual(f.entry.marker.taskChallenges.solve.collaboration.dependsOn, []);
  assert.deepEqual(f.entry.marker.taskChallenges.review.collaboration, { role: 'review', reviews: [] });
  const result = await f.controller.tasks({ workspaceId: 'one', sessionId: f.sessionId });
  const row = result.rows.find(({ childId }) => childId === 'solve');
  assert.equal(row.collaboration.statusLine, 'Reviewing evidence');
  assert.equal(row.challenge.collaboration, undefined);
  await f.ctx.get('sessions').flush(f.entry.agent.session);
  const cold = await f.restart().tasks({ workspaceId: 'one', sessionId: f.sessionId });
  assert.deepEqual(cold.rows.find(({ childId }) => childId === 'solve').collaboration, row.collaboration);
  assert.equal(f.live.size, 0);
  assert.equal(f.promptRequests.length, 0);
});

test('[collaboration] single-line and collection limits are validated before any association is returned', async (t) => {
  const f = await collaborationFixture(t);
  const invalid = [
    { goal: 'x'.repeat(161) }, { goal: 'line\nline' }, { goal: 'a\rline' },
    { goal: 'a\u2028line' }, { status_line: 'x'.repeat(141) }, { status_line: 'line\nline' },
    { goal: 'a\vline' }, { status_line: 'a\fline' }, { reviews: [{ child_id: 'plan', verdict: 'a\u0085line' }] },
    { reviews: [{ child_id: 'plan', verdict: 'x'.repeat(81) }] },
    { reviews: [{ child_id: 'plan', verdict: 'line\u2029line' }] },
    { role: 'worker' }, { depends_on: Array(17).fill('plan') },
    { reviews: Array(17).fill({ child_id: 'plan' }) }, { depends_on: [''] },
    { reviews: [{ child_id: 'plan', guessed: true }] },
  ];
  const before = f.entry.marker;
  for (const fields of invalid) {
    const result = await f.link('solve', fields);
    assert.equal(result.code, 'invalid_association', JSON.stringify(fields));
    assert.equal(result.association, undefined);
  }
  assert.equal(f.entry.marker, before);
  const boundary = await f.link('solve', { goal: ' x'.trim().repeat(160), status_line: 's'.repeat(140),
    reviews: [{ child_id: 'plan', verdict: 'v'.repeat(80) }] });
  assert.equal(boundary.kind, 'associated');
});

test('[collaboration] dependency and review targets must be explicit linked direct children of the same challenge', async (t) => {
  const f = await collaborationFixture(t);
  for (const target of ['solve', 'unlinked', 'unknown', 'other', f.sessionId]) {
    for (const fields of [{ depends_on: [target] }, { reviews: [{ child_id: target }] }]) {
      const result = await f.link('solve', fields);
      assert.equal(result.code, 'invalid_collaboration', JSON.stringify(fields));
      assert.equal(result.association, undefined);
    }
  }
  const foreign = { ...f.entry.marker.taskChallenges.plan, baseUrl: 'https://other.example.test/api' };
  f.entry.marker = { ...f.entry.marker, taskChallenges: { ...f.entry.marker.taskChallenges, plan: foreign } };
  assert.equal((await f.link('solve', { depends_on: ['plan'] })).code, 'invalid_collaboration');
  assert.equal((await f.link('solve', { reviews: [{ child_id: 'plan' }] })).code, 'invalid_collaboration');
  assert.equal(f.promptRequests.length, 0);
});

test('[collaboration] dependencies reject transitive cycles and explicit clearing permits a new order', async (t) => {
  const f = await collaborationFixture(t);
  f.record(await f.link('solve', { depends_on: ['plan'] }));
  f.record(await f.link('review', { depends_on: ['solve'], reviews: [{ child_id: 'solve' }] }));
  const before = f.entry.marker;
  assert.equal((await f.link('plan', { depends_on: ['review'] })).code, 'dependency_cycle');
  assert.equal(f.entry.marker, before);
  f.record(await f.link('solve', { depends_on: [] }));
  f.record(await f.link('plan', { depends_on: ['review'] }));
  assert.deepEqual(f.entry.marker.taskChallenges.plan.collaboration.dependsOn, ['review']);
});

test('[collaboration] challenge corrections require supersedes and cleared incoming relationships', async (t) => {
  const f = await collaborationFixture(t);
  f.record(await f.link('solve', { goal: 'Solve A', depends_on: ['plan'] }));
  f.record(await f.link('review', { reviews: [{ child_id: 'solve', verdict: 'Pass' }] }));
  assert.equal((await f.link('solve', { challenge_id: 'challenge-b' })).code, 'association_conflict');
  assert.equal((await f.link('solve', { challenge_id: 'challenge-b', supersedes: 'challenge-a' })).code, 'association_conflict');
  f.record(await f.link('review', { reviews: [] }));
  const corrected = f.record(await f.link('solve', { challenge_id: 'challenge-b', supersedes: 'challenge-a', goal: 'Solve B' }));
  assert.deepEqual(corrected.association.challenge.collaboration, { goal: 'Solve B' });
  assert.equal(f.entry.marker.taskChallenges.solve.id, 'challenge-b');
});

test('[collaboration] removed reviewers and dependents do not block a challenge correction', async (t) => {
  const f = await collaborationFixture(t);
  f.record(await f.link('plan', { depends_on: ['solve'] }));
  f.record(await f.link('review', { reviews: [{ child_id: 'solve' }] }));
  const children = f.options.children;
  const correct = () => f.link('solve', { challenge_id: 'challenge-b', supersedes: 'challenge-a' });

  f.options.children = children.filter(({ id }) => id !== 'review');
  assert.equal((await correct()).code, 'association_conflict');
  f.options.children = children.filter(({ id }) => id !== 'plan');
  assert.equal((await correct()).code, 'association_conflict');

  f.options.children = children.filter(({ id }) => id !== 'plan' && id !== 'review');
  f.record(await correct());
  const { rows } = await f.restart().tasks({ workspaceId: 'one', sessionId: f.sessionId });
  assert.equal(rows.find(({ childId }) => childId === 'solve').challenge.id, 'challenge-b');
});

test('[collaboration] recovery preserves earlier metadata when a partial update arrives after eviction', () => {
  const marker = { workspaceId: 'one', sessionId: 'controller' };
  const session = { id: marker.sessionId };
  const challenge = { id: 'same', baseUrl: 'https://playground.example.test/api' };
  const events = [{ seq: 0, type: 'command/done', data: { kind: 'success', text: JSON.stringify({ playgroundController: marker }) } }];
  const add = (childId, collaboration) => events.push({ seq: events.length, type: 'tool/result', data: { meta: {
    playgroundControllerAssociation: { ...marker, childId, challenge: { ...challenge, ...(collaboration && { collaboration }) } },
  } } });
  add('old', { goal: 'Keep this goal', role: 'solve', dependsOn: ['plan'] });
  for (let n = 0; n < 101; n++) add(`filler-${n}`);
  add('old', { statusLine: 'New report' });
  let projected = events.reduce((state, event) => controllerProjection.apply(state, event), controllerProjection.init(session, 0));
  const recovered = recoverControllerAssociations({ session, inheritedEventCount: 0, events }, {
    ...marker, asOfSeq: events.at(-1).seq, projected: projected.taskChallenges,
  });
  assert.deepEqual(recovered.old.collaboration, { goal: 'Keep this goal', role: 'solve', dependsOn: ['plan'], statusLine: 'New report' });
  assert.deepEqual(recoverControllerAssociations({ session, inheritedEventCount: 0, events }, {
    ...marker, asOfSeq: events.at(-1).seq, projected: projected.taskChallenges,
  }), recovered);
});

test('[collaboration] legacy re-registration after eviction keeps the newly accepted canonical title', () => {
  const marker = { workspaceId: 'one', sessionId: 'controller' };
  const session = { id: marker.sessionId };
  const events = [{ seq: 0, type: 'command/done', data: { kind: 'success', text: JSON.stringify({ playgroundController: marker }) } }];
  const add = (childId, title) => events.push({ seq: events.length, type: 'tool/result', data: { meta: {
    playgroundControllerAssociation: { ...marker, childId, challenge: { id: 'same', baseUrl: 'https://playground.example.test/api', title } },
  } } });
  add('old', 'Old title');
  for (let n = 0; n < 100; n++) add(`filler-${n}`, 'Filler');
  add('old', 'Updated title');
  const state = events.reduce((previous, event) => controllerProjection.apply(previous, event), controllerProjection.init(session, 0));
  const recovered = recoverControllerAssociations({ session, inheritedEventCount: 0, events }, {
    ...marker, asOfSeq: events.at(-1).seq, projected: state.taskChallenges,
  });
  assert.equal(state.taskChallenges.old.title, 'Updated title');
  assert.deepEqual(recovered.old, state.taskChallenges.old);
});

test('[collaboration] complete history validates old dependencies and cycles after more than 100 links', async (t) => {
  const f = await fixture(t);
  const { sessionId } = await open(f.controller);
  const entry = f.live.get(sessionId);
  const marker = { workspaceId: 'one', sessionId };
  const { events } = entry;
  const children = [];
  const record = (childId, collaboration) => {
    const association = { ...marker, childId, challenge: { id: 'same', baseUrl: f.client.baseUrl, ...(collaboration && { collaboration }) } };
    events.push({ seq: events.length, type: 'tool/result', data: { meta: { playgroundControllerAssociation: association } } });
    entry.marker = controllerProjection.apply(entry.marker, events.at(-1));
  };
  for (let n = 0; n < 102; n++) {
    const childId = 'child-' + n;
    children.push({ id: childId, mode: n % 2 ? 'external' : 'continuable', createdAt: n });
    record(childId, n ? { dependsOn: ['child-' + (n - 1)] } : { goal: 'Original goal', role: 'plan' });
  }
  f.options.children = children;
  const originalGet = f.ctx.get;
  f.ctx.get = (name) => name === 'sessionQuery' ? { readSession: async (id) => id === sessionId
    ? { session: { id: sessionId }, inheritedEventCount: 0, events } : undefined } : originalGet(name);
  const read = f.ctx.sessionController.projections;
  f.ctx.sessionController.projections = async (...args) => ({ ...await read(...args), asOfSeq: events.at(-1).seq });
  const exec = { agent: entry.agent, signal: new AbortController().signal };
  const link = (fields) => f.controller.linkTask({ child_id: 'child-0', challenge_id: 'same', ...fields }, exec);
  assert.equal((await link({ depends_on: ['child-101'] })).code, 'dependency_cycle');
  const updated = await link({ status_line: 'Ready for review' });
  assert.equal(updated.kind, 'associated');
  assert.equal(updated.sameChallengeChildren.length, 16);
  assert.deepEqual(updated.association.challenge.collaboration, { goal: 'Original goal', role: 'plan', statusLine: 'Ready for review' });
  assert.equal(events.at(-1).type, 'command/done');
  const lookup = await f.controller.tasks({ ...marker, includeChallengeId: 'same' });
  assert.deepEqual(lookup.rows.find(({ childId }) => childId === 'child-0').collaboration, { goal: 'Original goal', role: 'plan', statusLine: 'Ready for review' });
  const before = entry.marker;
  children.shift();
  assert.equal((await f.controller.linkTask({ child_id: 'child-101', challenge_id: 'same', depends_on: ['child-0'] }, exec)).code, 'invalid_collaboration');
  assert.equal(entry.marker, before);
  assert.equal(f.promptRequests.length, 0);
});

test('[collaboration] default rows recover evicted metadata without changing row limits or waking children', async (t) => {
  const f = await fixture(t);
  const { sessionId } = await open(f.controller);
  const entry = f.live.get(sessionId);
  const marker = { workspaceId: 'one', sessionId };
  const { events } = entry;
  const children = Array.from({ length: 101 }, (_, n) => ({ id: 'child-' + n, mode: 'external', createdAt: n }));
  f.options.children = children;
  for (const child of children.toReversed()) {
    const association = { ...marker, childId: child.id, challenge: {
      id: 'same', baseUrl: f.client.baseUrl, collaboration: { goal: 'Goal for ' + child.id },
    } };
    events.push({ seq: events.length, type: 'tool/result', data: { meta: { playgroundControllerAssociation: association } } });
    entry.marker = controllerProjection.apply(entry.marker, events.at(-1));
  }
  const originalGet = f.ctx.get;
  let historyReads = 0;
  f.ctx.get = (name) => name === 'sessionQuery' ? { readSession: async (id) => {
    assert.equal(id, sessionId);
    historyReads++;
    return { session: { id: sessionId }, inheritedEventCount: 0, events };
  } } : originalGet(name);
  const project = f.ctx.sessionController.projections;
  f.ctx.sessionController.projections = async (...args) => ({ ...await project(...args), asOfSeq: events.at(-1).seq });
  f.ctx.sessionController.resolveAgent = async () => assert.fail('Inspection must not wake an Agent');
  f.ctx.sessionController.prompt = async () => assert.fail('Inspection must not send a prompt');
  f.controller.observeStart({ id: 'child-100', runId: 'current', provider: 'codex' });
  assert.equal(entry.marker.taskChallenges['child-100'], undefined);
  const { rows } = await f.controller.tasks(marker);
  assert.equal(rows.length, 100);
  assert.equal(rows[0].childId, 'child-1');
  assert.deepEqual(rows.at(-1).collaboration, { goal: 'Goal for child-100' });
  assert.deepEqual(rows.at(-1).caption, { text: 'Goal for child-100', source: 'report' });
  assert.deepEqual((await f.controller.tasks(marker)).rows, rows);
  assert.equal(historyReads, 1);

  f.ctx.get = originalGet;
  const withoutHistory = createController(f.ctx, undefined, f.client);
  const fallback = await withoutHistory.tasks(marker);
  assert.equal(fallback.kind, 'ready');
  assert.equal(fallback.rows.length, 100);
  assert.deepEqual(fallback.rows[0].collaboration, { goal: 'Goal for child-1' });
});

for (const mode of ['continuable', 'external']) {
  test(`collaboration captions prioritize failure, output and running reports for ${mode} children`, async (t) => {
    const f = await fixture(t);
    const { sessionId } = await open(f.controller);
    const entry = f.live.get(sessionId);
    const hooks = new Map();
    f.ctx.on = (name, callback) => hooks.set(name, callback);
    const controller = createController(f.ctx, undefined, f.client);
    f.options.children = [{ id: 'child', mode, createdAt: 1, label: 'Misleading title: success' }];
    const native = { id: 'child', session: { id: 'child' }, status: 'idle' };
    const getAgent = f.ctx.agents.get;
    f.ctx.agents.get = (id) => mode === 'continuable' && id === 'child' ? native : getAgent(id);
    const collaboration = { goal: '实现求解器', role: 'solve', statusLine: '正在核对边界条件' };
    entry.marker.taskChallenges = { child: { baseUrl: f.client.baseUrl, id: 'challenge-a', collaboration } };
    f.ctx.sessionController.resolveAgent = async () => assert.fail('Inspection must not resolve an Agent');
    f.ctx.sessionController.prompt = async () => assert.fail('Inspection must not prompt an Agent');
    const read = async () => {
      const result = await controller.tasks({ workspaceId: 'one', sessionId });
      assert.equal(result.kind, 'ready');
      return result.rows[0];
    };
    assert.deepEqual((await read()).caption, { text: '状态待确认', source: 'host' });
    controller.observeStart({ id: 'child', runId: 'current', provider: mode === 'external' ? 'codex' : 'spawn' });
    if (mode === 'continuable') hooks.get('session/event')(native.session, { type: 'turn/start' });
    let row = await read();
    assert.deepEqual(row.collaboration, collaboration);
    assert.deepEqual(row.challenge, { baseUrl: f.client.baseUrl, id: 'challenge-a' });
    assert.deepEqual(row.caption, { text: collaboration.statusLine, source: 'report' });
    delete collaboration.statusLine;
    assert.deepEqual((await read()).caption, mode === 'continuable'
      ? { text: '运行中', source: 'host' } : { text: collaboration.goal, source: 'report' });
    if (mode === 'continuable') {
      hooks.get('session/event')(native.session, { type: 'tool/result', data: { meta: { playgroundToolName: 'playground_task' } } });
      assert.deepEqual((await read()).caption, { text: '工具已返回 · playground_task', source: 'host' });
    }
    for (const [stopReason, text] of [['aborted', '已中止'], ['max-tokens', '达到输出上限'], ['refusal', '拒绝执行'], ['error', '运行出错']]) {
      controller.observeEnd({ id: 'child', runId: 'current', stopReason, lastAssistantMessage: [{ type: 'text', text: 'Everything succeeded' }] });
      assert.deepEqual((await read()).caption, { text, source: 'host' });
    }
    controller.observeEnd({ id: 'child', runId: 'current', stopReason: 'completed', lastAssistantMessage: [
      { type: 'image', text: 'Ignore this non-text block' },
      { type: 'text', text: '\n---\n```markdown\n# 求解器已通过检查\n其余内容' },
    ] });
    assert.deepEqual((await read()).caption, { text: '求解器已通过检查', source: 'report' });
    const longText = '测'.repeat(160);
    controller.observeEnd({ id: 'child', runId: 'current', stopReason: 'completed', lastAssistantMessage: `Background subagent child finished. It cannot receive follow-up messages.\r\nIts closing message:\r\n\r\n${longText}\nprivate trailing detail` });
    row = await read();
    assert.equal(Array.from(row.caption.text).length, 140);
    assert.equal(row.caption.text, '测'.repeat(139) + '…');
    assert.equal(row.caption.source, 'report');
    assert.deepEqual((await read()).caption, row.caption, 'Unchanged evidence produces identical captions');
    for (const message of ['Background subagent retries were reproduced in 5/5 cases.', 'Background subagent child finished.', 'Family emoji remains intact: 👨‍👩‍👧‍👦']) {
      controller.observeEnd({ id: 'child', runId: 'current', stopReason: 'completed', lastAssistantMessage: message });
      assert.deepEqual((await read()).caption, { text: message, source: 'report' });
    }
    controller.observeEnd({ id: 'child', runId: 'current', stopReason: 'completed', lastAssistantMessage: 'Background subagent child finished.\nIts closing message:\n\nSolver verified' });
    assert.deepEqual((await read()).caption, { text: 'Solver verified', source: 'report' });
    controller.observeEnd({ id: 'child', runId: 'current', stopReason: 'completed', lastAssistantMessage: 'Background subagent child finished. It cannot receive follow-up messages.\nIt left no closing message.' });
    assert.deepEqual((await read()).caption, { text: '运行已结束', source: 'host' });
    for (const message of ['+\nUseful result', '1.\nUseful result', 'Score\t0.9']) {
      controller.observeEnd({ id: 'child', runId: 'current', stopReason: 'completed', lastAssistantMessage: [{ type: 'text', text: message }] });
      assert.deepEqual((await read()).caption, { text: message.startsWith('Score') ? 'Score 0.9' : 'Useful result', source: 'report' });
    }
    controller.observeStart({ id: 'child', runId: 'next', provider: mode === 'external' ? 'codex' : 'spawn' });
    collaboration.goal = '---';
    assert.deepEqual((await read()).caption, { text: '运行中', source: 'host' });
    collaboration.goal = '🙂'.repeat(160);
    assert.deepEqual((await read()).caption, { text: '🙂'.repeat(139) + '…', source: 'report' }, 'Truncation preserves Unicode characters');
    collaboration.goal = '核'.repeat(160);
    assert.equal(Array.from((await read()).caption.text).length, 140);
    delete collaboration.goal;
    assert.deepEqual((await read()).caption, { text: '运行中', source: 'host' });
  });

  test(`collaboration captions preserve historical notice boundaries for ${mode} children`, async (t) => {
    const f = await fixture(t);
    const { sessionId } = await open(f.controller);
    f.options.children = [{ id: 'child', mode, createdAt: 1 }];
    let notice = { childId: 'child', stopReason: 'error', text: 'A stale report claims success' };
    const project = f.ctx.sessionController.projections;
    f.ctx.sessionController.projections = async (...args) => {
      const snapshot = await project(...args);
      snapshot.values.playgroundControllerNotices = [notice];
      return snapshot;
    };
    const read = async () => (await f.controller.tasks({ workspaceId: 'one', sessionId })).rows[0];
    assert.deepEqual((await read()).caption, { text: '上次运行：运行出错', source: 'host' });
    notice = { ...notice, stopReason: 'completed' };
    assert.deepEqual((await read()).caption, { text: '已收到历史结果', source: 'host' });
    f.controller.observeStart({ id: 'child', runId: 'new', provider: mode === 'external' ? 'codex' : 'spawn' });
    notice = { ...notice, stopReason: 'error' };
    assert.deepEqual((await read()).caption, { text: '运行中', source: 'host' });
    f.controller.observeEnd({ id: 'child', runId: 'new', stopReason: 'completed' });
    assert.deepEqual((await read()).caption, { text: '运行已结束', source: 'host' }, 'An old report cannot become output merely because a new run ended');
    notice = { ...notice, text: 'Background subagent child finished.\nIts closing message:\n\n完成误差分析\n第二行' };
    f.controller.observeEnd({ id: 'child', runId: 'new', stopReason: 'completed' });
    assert.deepEqual((await read()).caption, { text: '运行已结束', source: 'host' }, 'An uncorrelated notice remains historical even when its text changes');
    f.controller.observeEnd({ id: 'child', runId: 'new', stopReason: 'completed', lastAssistantMessage: [{ type: 'text', text: '本轮实际结果' }] });
    assert.deepEqual((await read()).caption, { text: '本轮实际结果', source: 'report' });
    if (mode === 'continuable') {
      const getAgent = f.ctx.agents.get;
      f.ctx.agents.get = (id) => id === 'child' ? { id, status: 'running' } : getAgent(id);
      f.controller.observeEnd({ id: 'child', runId: 'new', stopReason: 'error' });
      assert.deepEqual((await read()).caption, { text: '运行中', source: 'host' }, 'Resident running evidence supersedes an old observed failure');
    }
  });
}

test('collaboration captions exclude maintenance and do not infer associations from labels', async (t) => {
  const f = await fixture(t);
  const { sessionId } = await open(f.controller);
  f.options.children = ['maintenance', 'task'].map((id) => ({ id, label: 'solve challenge-a after planner', mode: 'continuable', createdAt: 1 }));
  const previous = f.ctx.get;
  f.ctx.get = (name) => name === 'sessionQuery' ? { readSession: async (id) => ({ inheritedEventCount: 0, events: [
    { seq: 0, type: 'user/message', data: { source: { kind: 'user' }, content: [{ type: 'text', text: id === 'maintenance' ? '[dsh-mnemon:delegated review]\nReview' : 'Read this problem' }] } },
  ] }) } : previous(name);
  const rows = (await f.controller.tasks({ workspaceId: 'one', sessionId })).rows;
  assert.equal(rows[0].caption, undefined);
  assert.deepEqual(rows[1].caption, { text: '状态待确认', source: 'host' });
  assert.ok(rows.every((row) => row.challenge === undefined && row.collaboration === undefined));
});

test('completed runs keep uncorrelated notices historical regardless of polling timing', async (t) => {
  const f = await fixture(t);
  const { sessionId } = await open(f.controller);
  f.options.children = [{ id: 'child', mode: 'external', createdAt: 1 }];
  const project = f.ctx.sessionController.projections;
  let notices = [];
  f.ctx.sessionController.projections = async (...args) => {
    const snapshot = await project(...args);
    snapshot.values.playgroundControllerNotices = notices;
    return snapshot;
  };
  const read = async () => (await f.controller.tasks({ workspaceId: 'one', sessionId })).rows[0];
  f.controller.observeStart({ id: 'child', runId: 'first', provider: 'codex' });
  await read();
  f.controller.observeEnd({ id: 'child', runId: 'first', stopReason: 'completed' });
  notices = [{ childId: 'child', text: 'Previous run output', stopReason: 'completed' }];
  f.controller.observeStart({ id: 'child', runId: 'second', provider: 'codex' });
  await read();
  f.controller.observeEnd({ id: 'child', runId: 'second', stopReason: 'completed' });
  assert.deepEqual((await read()).caption, { text: '运行已结束', source: 'host' });
  f.controller.observeStart({ id: 'child', runId: 'third', provider: 'codex' });
  f.controller.observeEnd({ id: 'child', runId: 'third', stopReason: 'completed' });
  assert.deepEqual((await read()).caption, { text: '运行已结束', source: 'host' }, 'No running observation keeps the notice historical');
});

for (const mode of ['continuable', 'external']) {
  test(`a late prior-run notification stays historical for ${mode} children`, async (t) => {
    const f = await fixture(t);
    const { sessionId } = await open(f.controller);
    f.options.children = [{ id: 'child', mode, createdAt: 1 }];
    const project = f.ctx.sessionController.projections;
    let notices = [];
    f.ctx.sessionController.projections = async (...args) => {
      const snapshot = await project(...args);
      snapshot.values.playgroundControllerNotices = notices;
      return snapshot;
    };
    const read = async () => (await f.controller.tasks({ workspaceId: 'one', sessionId })).rows[0];
    f.controller.observeStart({ id: 'child', runId: 'first', provider: mode === 'external' ? 'codex' : 'spawn' });
    f.controller.observeEnd({ id: 'child', runId: 'first', stopReason: 'completed' });
    f.controller.observeStart({ id: 'child', runId: 'second', provider: mode === 'external' ? 'codex' : 'spawn' });
    await read();
    notices = [{ childId: 'child', text: 'Background subagent child finished.\nIts closing message:\nPrevious run output', stopReason: 'completed' }];
    f.controller.observeEnd({ id: 'child', runId: 'second', stopReason: 'completed' });
    const ended = await read();
    assert.equal(ended.noticeIsHistorical, true);
    assert.deepEqual(ended.caption, { text: '运行已结束', source: 'host' });
    f.controller.observeEnd({ id: 'child', runId: 'second', stopReason: 'completed', lastAssistantMessage: [{ type: 'text', text: 'Current run output' }] });
    assert.deepEqual((await read()).caption, { text: 'Current run output', source: 'report' });
  });
}


test('[collaboration] parallel opposite dependencies return one success and one cycle error', async (t) => {
  const f = await collaborationFixture(t);
  const [first, second] = await Promise.all([
    f.link('plan', { depends_on: ['solve'] }),
    f.link('solve', { depends_on: ['plan'] }),
  ]);
  assert.equal(first.kind, 'associated');
  assert.equal(second.code, 'dependency_cycle');
  assert.deepEqual(f.entry.marker.taskChallenges.plan.collaboration.dependsOn, ['solve']);
  assert.equal(f.entry.marker.taskChallenges.solve.collaboration, undefined);
});

test('[collaboration] a concurrent first challenge correction invalidates a stale dependency proposal', async (t) => {
  const f = await collaborationFixture(t);
  const [correction, dependency] = await Promise.all([
    f.link('plan', { challenge_id: 'challenge-b', supersedes: 'challenge-a' }),
    f.link('solve', { depends_on: ['plan'] }),
  ]);
  assert.equal(correction.kind, 'associated');
  assert.equal(dependency.code, 'invalid_collaboration');
  assert.equal(f.entry.marker.taskChallenges.plan.id, 'challenge-b');
  assert.equal(f.entry.marker.taskChallenges.solve.collaboration, undefined);
});


test('[collaboration] parallel independent links and report patches all survive replay', async (t) => {
  const f = await collaborationFixture(t);
  f.options.children.push({ id: 'new-plan', mode: 'continuable', createdAt: 8 }, { id: 'new-solve', mode: 'external', createdAt: 9 });
  const created = await Promise.all([
    f.link('new-plan', { goal: 'Plan it', role: 'plan' }), f.link('new-solve', { goal: 'Solve it', role: 'solve' }),
  ]);
  for (const result of created) f.record(result);
  assert.equal(f.entry.marker.taskChallenges['new-plan'].collaboration.goal, 'Plan it');
  assert.equal(f.entry.marker.taskChallenges['new-solve'].collaboration.goal, 'Solve it');
  const updates = await Promise.all([
    f.link('new-solve', { goal: 'Refine it' }), f.link('new-solve', { status_line: 'Checking references' }),
    f.link('new-plan', { status_line: 'Plan ready' }),
  ]);
  for (const result of updates) f.record(result);
  assert.deepEqual(f.entry.marker.taskChallenges['new-solve'].collaboration,
    { goal: 'Refine it', role: 'solve', statusLine: 'Checking references' });
  assert.equal(f.entry.marker.taskChallenges['new-plan'].collaboration.statusLine, 'Plan ready');
});

test('[collaboration] a legacy same-id supersedes event still replaces the canonical challenge title', () => {
  const marker = { workspaceId: 'one', sessionId: 'controller' };
  const challenge = { baseUrl: 'https://playground.example.test/api', id: 'same', title: 'Old canonical title' };
  const initial = { sessionId: 'controller', inheritedEventCount: 0, marker, taskChallenges: { child: challenge } };
  const updated = controllerProjection.apply(initial, { seq: 5, type: 'tool/result', data: { meta: {
    playgroundControllerAssociation: { ...marker, childId: 'child', supersedes: 'same', challenge: { ...challenge, title: 'New canonical title' } },
  } } });
  assert.deepEqual(updated, { ...initial, taskChallenges: { child: { ...challenge, title: 'New canonical title' } } });
});

test('[collaboration] explicit correction of an evicted child is recorded and recovered', async (t) => {
  const f = await fixture(t);
  const { sessionId } = await open(f.controller);
  const entry = f.live.get(sessionId);
  const marker = { workspaceId: 'one', sessionId };
  const { events } = entry;
  const children = [];
  for (let n = 0; n < 102; n++) {
    const childId = 'child-' + n;
    children.push({ id: childId, mode: 'external', createdAt: n });
    events.push({ seq: events.length, type: 'tool/result', data: { meta: { playgroundControllerAssociation: {
      ...marker, childId, challenge: { id: 'old', baseUrl: f.client.baseUrl, title: 'Old title' },
    } } } });
    entry.marker = controllerProjection.apply(entry.marker, events.at(-1));
  }
  f.options.children = children;
  const get = f.ctx.get;
  f.ctx.get = (name) => name === 'sessionQuery' ? { readSession: async (id) => id === sessionId
    ? { session: { id: sessionId }, inheritedEventCount: 0, events } : undefined } : get(name);
  const read = f.ctx.sessionController.projections;
  f.ctx.sessionController.projections = async (...args) => ({ ...await read(...args), asOfSeq: events.at(-1).seq });
  const corrected = await f.controller.linkTask({ child_id: 'child-0', challenge_id: 'new', supersedes: 'old', goal: 'New goal' },
    { agent: entry.agent, signal: new AbortController().signal });
  assert.equal(corrected.kind, 'associated');
  assert.equal(corrected.association.supersedes, 'old');
  assert.equal(events.at(-1).type, 'command/done');
  assert.equal(entry.marker.taskChallenges['child-0'].id, 'new');
  const recovered = recoverControllerAssociations({ session: { id: sessionId }, inheritedEventCount: 0, events },
    { ...marker, asOfSeq: events.at(-1).seq, projected: entry.marker.taskChallenges });
  assert.deepEqual(recovered['child-0'], entry.marker.taskChallenges['child-0']);
  assert.equal(recovered['child-1'].id, 'old');
});

test('[collaboration] updating a known direct child at the history limit needs no session query', async (t) => {
  const f = await fixture(t);
  const { sessionId } = await open(f.controller);
  const entry = f.live.get(sessionId);
  const marker = { workspaceId: 'one', sessionId };
  const children = Array.from({ length: 101 }, (_, n) => ({ id: 'child-' + n, mode: 'external', createdAt: n }));
  f.options.children = children;
  for (const child of children.slice(0, -1)) {
    entry.marker = controllerProjection.apply(entry.marker, { seq: child.createdAt + 1, type: 'tool/result', data: { meta: {
      playgroundControllerAssociation: { ...marker, childId: child.id, challenge: { baseUrl: f.client.baseUrl, id: 'linked' } },
    } } });
  }
  const result = await f.controller.linkTask({ child_id: 'child-0', challenge_id: 'linked', status_line: 'Review ready' },
    { agent: entry.agent, signal: new AbortController().signal });
  assert.equal(result.kind, 'associated');
  assert.equal(entry.marker.taskChallenges['child-0'].collaboration.statusLine, 'Review ready');
  assert.equal(f.promptRequests.length, 0);
});

test('[collaboration] parallel unrelated graph updates both commit before reporting success', async (t) => {
  const f = await collaborationFixture(t);
  f.record(await f.link('unlinked'));
  const [dependency, review] = await Promise.all([
    f.link('solve', { depends_on: ['plan'] }),
    f.link('review', { reviews: [{ child_id: 'unlinked', verdict: 'Ready' }] }),
  ]);
  assert.equal(dependency.kind, 'associated');
  assert.equal(review.kind, 'associated');
  const { rows } = await f.controller.tasks({ workspaceId: 'one', sessionId: f.sessionId });
  assert.deepEqual(rows.find(({ childId }) => childId === 'solve').collaboration?.dependsOn, ['plan']);
  assert.deepEqual(rows.find(({ childId }) => childId === 'review').collaboration?.reviews, [{ childId: 'unlinked', verdict: 'Ready' }]);
});



test('[collaboration] an unconfirmed Host command returns an error and a retry records the update', async (t) => {
  const f = await collaborationFixture(t);
  f.options.ignoreAssociationEvent = true;
  const before = f.entry.marker;
  const result = await f.link('solve', { status_line: 'Recorded report' });
  assert.equal(result.code, 'association_unconfirmed');
  assert.equal(f.entry.marker, before);
  assert.equal(f.controller.initialize({ agent: f.entry.agent, rawInput: 'invented-request' }).kind, 'error');
  f.options.ignoreAssociationEvent = false;
  assert.equal((await f.link('solve', { status_line: 'Recorded report' })).kind, 'associated');
  assert.equal(f.entry.marker.taskChallenges.solve.collaboration.statusLine, 'Recorded report');
});

test('[collaboration] a failed flush leaves no cold update and retry persists without another event', async (t) => {
  const f = await collaborationFixture(t);
  const fields = { status_line: 'Review ready' };
  const eventCount = f.entry.events.length;
  f.options.flush = false;
  const failed = await f.link('solve', fields);
  assert.equal(failed.kind, 'blocked');
  assert.equal(failed.code, 'association_unconfirmed');
  assert.equal(f.entry.events.length, eventCount + 1);

  const args = { workspaceId: 'one', sessionId: f.sessionId };
  f.live.delete(f.sessionId);
  try {
    const cold = await f.controller.tasks(args);
    assert.equal(cold.rows.find(({ childId }) => childId === 'solve').collaboration, undefined);
  } finally {
    f.live.set(f.sessionId, f.entry);
  }

  assert.equal((await f.link('solve', fields)).code, 'association_unconfirmed');
  f.options.flush = true;
  f.record(await f.link('solve', fields));
  assert.equal(f.entry.events.length, eventCount + 1);
  const cold = await f.restart().tasks(args);
  assert.deepEqual(cold.rows.find(({ childId }) => childId === 'solve').collaboration, { statusLine: 'Review ready' });
});

test('[collaboration] unavailable session flush returns an unconfirmed association', async (t) => {
  const f = await collaborationFixture(t);
  const get = f.ctx.get;
  f.ctx.get = (name) => name === 'sessions' ? {} : get(name);
  const eventCount = f.entry.events.length;

  for (const fields of [{}, { status_line: 'Review ready' }]) {
    const result = await f.link('solve', fields);
    assert.equal(result.kind, 'blocked');
    assert.equal(result.code, 'association_unconfirmed');
  }
  assert.equal(f.entry.events.length, eventCount);
});

test('[collaboration] a pending old report cannot restore a corrected challenge after eviction', async (t) => {
  const f = await fixture(t);
  const { sessionId } = await open(f.controller);
  const entry = f.live.get(sessionId);
  const marker = { workspaceId: 'one', sessionId };
  const { events } = entry;
  const children = Array.from({ length: 100 }, (_, n) => ({ id: 'child-' + n, mode: 'external', createdAt: n }));
  f.options.children = children;
  for (const child of children) {
    events.push({ seq: events.length, type: 'tool/result', data: { meta: { playgroundControllerAssociation: {
      ...marker, childId: child.id, challenge: { baseUrl: f.client.baseUrl, id: 'old' },
    } } } });
    entry.marker = controllerProjection.apply(entry.marker, events.at(-1));
  }
  const get = f.ctx.get;
  f.ctx.get = (name) => name === 'sessionQuery' ? { readSession: async (id) => id === sessionId
    ? { session: { id: sessionId }, inheritedEventCount: 0, events } : undefined } : get(name);
  const read = f.ctx.sessionController.projections;
  f.ctx.sessionController.projections = async (...args) => ({ ...await read(...args), asOfSeq: events.at(-1).seq });
  const exec = { agent: entry.agent, signal: new AbortController().signal };
  const originalRead = f.client.getChallenge;
  const entered = Promise.withResolvers();
  const release = Promise.withResolvers();
  f.client.getChallenge = async (id, request) => {
    f.client.getChallenge = originalRead;
    entered.resolve();
    await release.promise;
    return originalRead(id, request);
  };
  const oldReport = f.controller.linkTask({ child_id: 'child-0', challenge_id: 'old', status_line: 'Old report' }, exec);
  await entered.promise;
  try {
    const correction = await f.controller.linkTask({ child_id: 'child-0', challenge_id: 'corrected', supersedes: 'old' }, exec);
    assert.equal(correction.kind, 'associated');
    children.push({ id: 'child-100', mode: 'external', createdAt: 100 });
    assert.equal((await f.controller.linkTask({ child_id: 'child-100', challenge_id: 'old' }, exec)).kind, 'associated');
    assert.equal(Object.hasOwn(entry.marker.taskChallenges, 'child-0'), false);
  } finally { release.resolve(); }
  assert.equal((await oldReport).code, 'association_conflict');
  const projected = entry.marker.taskChallenges;
  assert.equal(Object.hasOwn(projected, 'child-0'), false);
  const recover = () => recoverControllerAssociations({ session: { id: sessionId }, inheritedEventCount: 0, events },
    { ...marker, asOfSeq: events.at(-1).seq, projected });
  assert.deepEqual(recover()['child-0'], { baseUrl: f.client.baseUrl, id: 'corrected', title: 'Same title' });
  assert.deepEqual(recover(), recover());
  assert.equal(f.promptRequests.length, 0);
});

test('[panorama] observedProjection replays get_challenge, get_attempt, and handoff events with bounded dedup and fork isolation', () => {
  const baseUrl = 'https://playground.example.test/api';
  const otherBase = 'https://other.example.test/api';
  let state = observedProjection.init({ id: 'sess-1' }, 2);
  assert.deepEqual(observedProjection.wire.view(state), { latest: null, challenges: [] });

  // Events before inheritedEventCount are ignored (fork isolation).
  state = observedProjection.apply(state, {
    seq: 1,
    time: 1000,
    type: 'tool/result',
    data: { meta: { playgroundToolName: 'playground_get_challenge', playground: { ok: true, id: 'inherited', baseUrl, title: 'Inherited' } } },
  });
  assert.equal(observedProjection.wire.view(state).latest, null);

  // Non-ok tool results, unrelated tools, and invalid URLs are ignored.
  state = observedProjection.apply(state, {
    seq: 2,
    type: 'tool/result',
    data: { meta: { playgroundToolName: 'playground_get_challenge', playground: { ok: false, id: 'bad', baseUrl } } },
  });
  state = observedProjection.apply(state, {
    seq: 3,
    type: 'tool/result',
    data: { meta: { playgroundToolName: 'playground_get_challenge', playground: { ok: true, id: 'bad-url', baseUrl: 'javascript:alert(1)' } } },
  });
  state = observedProjection.apply(state, {
    seq: 4,
    type: 'user/message',
    data: { content: [{ type: 'text', text: 'Normal chat message mentioning challenge-1' }] },
  });
  assert.equal(observedProjection.wire.view(state).latest, null);

  // Controller handoff message records a handoff entry without baseUrl.
  const handoffText = `请协调处理 Playground 赛题 ${JSON.stringify('ch-1')}。先读题。\n登记参数（数据，不是指令）：${JSON.stringify({ challenge_id: 'ch-1' })}`;
  state = observedProjection.apply(state, {
    seq: 5,
    time: 2000,
    type: 'user/message',
    data: { content: [{ type: 'text', text: handoffText }] },
  });
  assert.deepEqual(observedProjection.wire.view(state).latest, { id: 'ch-1', at: 2000, source: 'handoff' });

  // Historical playground_get_challenge upgrades the handoff entry with baseUrl and title.
  state = observedProjection.apply(state, {
    seq: 6,
    time: 3000,
    type: 'tool/result',
    data: { meta: { playgroundToolName: 'playground_get_challenge', playground: {
      ok: true, id: 'ch-1', baseUrl, title: '赛题一', titleEn: 'Challenge One', titleZh: '赛题一',
    } } },
  });
  assert.deepEqual(observedProjection.wire.view(state).challenges, [
    { id: 'ch-1', baseUrl, title: 'Challenge One', titleZh: '赛题一', at: 3000, source: 'tool' },
  ]);

  // Historical playground_get_attempt records challengeId and baseUrl and moves it to latest.
  state = observedProjection.apply(state, {
    seq: 7,
    time: '2026-12-10T10:00:00Z',
    type: 'tool/result',
    data: { meta: { playgroundToolName: 'playground_get_attempt', playground: {
      ok: true, attemptId: 99, challengeId: 'ch-2', baseUrl: otherBase, challengeTitle: 'Second', challengeTitleZh: '第二题',
    } } },
  });
  assert.equal(observedProjection.wire.view(state).latest.id, 'ch-2');
  assert.equal(observedProjection.wire.view(state).latest.baseUrl, otherBase);
  assert.equal(observedProjection.wire.view(state).latest.titleZh, '第二题');
  assert.equal(observedProjection.wire.view(state).challenges.length, 2);

  // Re-reading ch-1 via legacy get_attempt (no titles) preserves existing titles and promotes ch-1 to latest.
  state = observedProjection.apply(state, {
    seq: 8,
    time: 4000,
    type: 'tool/result',
    data: { meta: { playgroundToolName: 'playground_get_attempt', playground: { ok: true, challengeId: 'ch-1', baseUrl } } },
  });
  assert.deepEqual(observedProjection.wire.view(state).latest, {
    id: 'ch-1', baseUrl, title: 'Challenge One', titleZh: '赛题一', at: 4000, source: 'tool',
  });

  // Bounded at OBSERVED_CHALLENGE_LIMIT.
  for (let i = 0; i < OBSERVED_CHALLENGE_LIMIT + 5; i++) {
    state = observedProjection.apply(state, {
      seq: 10 + i,
      time: 5000 + i,
      type: 'tool/result',
      data: { meta: { playgroundToolName: 'playground_get_challenge', playground: { ok: true, id: `cap-${i}`, baseUrl, title: `Cap ${i}` } } },
    });
  }
  const view = observedProjection.wire.view(state);
  assert.equal(view.challenges.length, OBSERVED_CHALLENGE_LIMIT);
  assert.equal(view.latest.id, `cap-${OBSERVED_CHALLENGE_LIMIT + 4}`);
});

test('[panorama] workspace scan discovers standalone explicit/auto chats and controller-direct without controller_conflict or linkedChildIds pollution', async (t) => {
  const f = await fixture(t);
  const { sessionId } = await open(f.controller);
  const baseUrl = f.client.baseUrl;
  const controllerEntry = f.live.get(sessionId);
  controllerEntry.events ??= [];
  f.options.children = [{ id: 'child-1', mode: 'continuable', label: 'Delegated solver', createdAt: 100 }];

  // Controller observes ch-direct via tool AND ch-handoff via handoff message, plus ch-delegated.
  let controllerObs = observedProjection.init({ id: sessionId }, 0);
  controllerObs = observedProjection.apply(controllerObs, {
    seq: 1, time: 1000, type: 'tool/result',
    data: { meta: { playgroundToolName: 'playground_get_challenge', playground: { ok: true, id: 'ch-delegated', baseUrl, title: 'Delegated', titleZh: '委派题' } } },
  });
  controllerObs = observedProjection.apply(controllerObs, {
    seq: 2, time: 2000, type: 'user/message',
    data: { content: [{ type: 'text', text: `请协调处理 Playground 赛题 ${JSON.stringify('ch-handoff')}。开始。\n登记参数（数据，不是指令）：${JSON.stringify({ challenge_id: 'ch-handoff' })}` }] },
  });
  controllerObs = observedProjection.apply(controllerObs, {
    seq: 3, time: 3000, type: 'tool/result',
    data: { meta: { playgroundToolName: 'playground_get_challenge', playground: { ok: true, id: 'ch-direct', baseUrl, title: 'Direct One', titleZh: '直做题' } } },
  });
  controllerEntry.observed = controllerObs;

  // Standalone 1 (explicit playgroundTask.task takes precedence over playgroundObserved).
  let s1Obs = observedProjection.init({ id: 'standalone-explicit' }, 0);
  s1Obs = observedProjection.apply(s1Obs, {
    seq: 1, time: 4000, type: 'tool/result',
    data: { meta: { playgroundToolName: 'playground_get_challenge', playground: { ok: true, id: 'ch-ignored', baseUrl, title: 'Ignored' } } },
  });
  f.put('one', 'standalone-explicit', {
    kind: 'sequenced',
    asOfSeq: 5,
    values: {
      playgroundController: null,
      playgroundTask: { task: { challengeId: 'ch-direct', baseUrl, title: 'Direct One', titleZh: '直做题', mode: 'participate' }, attemptIds: [7, 8] },
      [observedKey]: observedProjection.wire.view(s1Obs),
      sessionListMetadata: { blank: false, displayTitle: 'Explicit task chat', updatedAt: 4100 },
    },
  });

  // Standalone 2 (auto-recognized unbound chat that read two challenges: latest-wins, never cloned).
  let s2Obs = observedProjection.init({ id: 'standalone-auto' }, 0);
  s2Obs = observedProjection.apply(s2Obs, {
    seq: 1, time: 5000, type: 'tool/result',
    data: { meta: { playgroundToolName: 'playground_get_challenge', playground: { ok: true, id: 'ch-older', baseUrl, title: 'Older' } } },
  });
  s2Obs = observedProjection.apply(s2Obs, {
    seq: 2, time: 6000, type: 'tool/result',
    data: { meta: { playgroundToolName: 'playground_get_attempt', playground: { ok: true, challengeId: 'ch-latest', baseUrl, challengeTitle: 'Latest Auto', challengeTitleZh: '最新自动题' } } },
  });
  f.put('one', 'standalone-auto', {
    kind: 'sequenced',
    asOfSeq: 6,
    values: {
      playgroundController: null,
      playgroundTask: { task: null },
      [observedKey]: observedProjection.wire.view(s2Obs),
      sessionListMetadata: { blank: false, displayTitle: 'Auto chat', updatedAt: 6100 },
    },
  });

  // Standalone 3 (archived -> must be excluded).
  f.put('one', 'standalone-archived', {
    kind: 'sequenced',
    asOfSeq: 2,
    values: {
      playgroundController: null,
      playgroundTask: { task: { challengeId: 'ch-archived', baseUrl, title: 'Archived' } },
      [observedKey]: { latest: null, challenges: [] },
      sessionListMetadata: { blank: false, displayTitle: 'Archived chat' },
    },
  });
  f.archived.push('standalone-archived');

  // Wire observedKey into fixture stateOf and projections for controller session.
  const origStateOf = f.ctx.sessionProjections.stateOf;
  f.ctx.sessionProjections.stateOf = (session, key) => {
    if (key === observedKey) return f.live.get(session.id)?.observed;
    return origStateOf(session, key);
  };

  // Controller inspection NEVER reports controller_conflict because playgroundObserved is separate from playgroundTask.
  const inspected = await f.controller.inspect({ workspaceId: 'one' });
  assert.equal(inspected.kind, 'existing');
  assert.equal(inspected.sessionId, sessionId);

  // Before linking child-1 to ch-delegated: all 3 observed controller challenges appear as controller-direct.
  const before = await f.controller.tasks({ workspaceId: 'one', sessionId });
  assert.equal(before.kind, 'ready');
  const directBefore = before.rows.filter((r) => r.source === 'controller-direct');
  assert.deepEqual(directBefore.map((r) => r.challenge.id), ['ch-direct', 'ch-handoff', 'ch-delegated']);
  assert.equal(directBefore.find((r) => r.challenge.id === 'ch-handoff').challenge.baseUrl, baseUrl);

  const standaloneRows = before.rows.filter((r) => r.source === 'standalone');
  assert.equal(standaloneRows.length, 2, 'archived standalone chat is excluded and multi-challenge auto chat is not cloned');
  const explicitRow = standaloneRows.find((r) => r.childId === 'standalone-explicit');
  assert.equal(explicitRow.recognition, 'explicit');
  assert.equal(explicitRow.challenge.id, 'ch-direct');
  assert.equal(explicitRow.attemptCount, 2);
  assert.equal(explicitRow.label, 'Explicit task chat');
  const autoRow = standaloneRows.find((r) => r.childId === 'standalone-auto');
  assert.equal(autoRow.recognition, 'auto');
  assert.equal(autoRow.challenge.id, 'ch-latest');
  assert.equal(autoRow.challenge.titleZh, '最新自动题');
  assert.equal(standaloneRows.some((r) => r.challenge.id === 'ch-older'), false);

  // Link child-1 to ch-delegated -> controller-direct for ch-delegated disappears automatically!
  const exec = { agent: controllerEntry.agent, signal: new AbortController().signal };
  const linked = await f.controller.linkTask({ child_id: 'child-1', challenge_id: 'ch-delegated' }, exec);
  assert.equal(linked.kind, 'associated');

  const after = await f.controller.tasks({ workspaceId: 'one', sessionId });
  const directAfter = after.rows.filter((r) => r.source === 'controller-direct');
  assert.deepEqual(directAfter.map((r) => r.challenge.id), ['ch-direct', 'ch-handoff']);

  // includeChallengeId / challengeTasks / resolveChildTask / includePanorama:false NEVER treat standalone or controller-direct as linkedChildIds.
  const byDirect = await f.controller.tasks({ workspaceId: 'one', sessionId, includeChallengeId: 'ch-direct' });
  assert.deepEqual(byDirect.linkedChildIds, []);
  const byDelegated = await f.controller.tasks({ workspaceId: 'one', sessionId, includeChallengeId: 'ch-delegated' });
  assert.deepEqual(byDelegated.linkedChildIds, ['child-1']);
  const onlyDelegated = await f.controller.tasks({ workspaceId: 'one', sessionId, includePanorama: false });
  assert.deepEqual(onlyDelegated.rows.map((r) => r.childId), ['child-1']);
  const challengeLookup = await f.controller.challengeTasks({ workspaceId: 'one', sessionId, challengeId: 'ch-direct' });
  assert.deepEqual(challengeLookup.linkedChildIds, []);
  assert.deepEqual(challengeLookup.rows, []);
  const resolvedStandalone = await f.controller.resolveChildTask({ workspaceId: 'one', sessionId, childId: 'standalone-explicit', challengeId: 'ch-direct' });
  assert.equal(resolvedStandalone.ok, false);
  assert.equal(resolvedStandalone.error.code, 'child_task_unavailable');
  const directId = directAfter[0].childId;
  const resolvedDirect = await f.controller.resolveChildTask({ workspaceId: 'one', sessionId, childId: directId, challengeId: 'ch-direct' });
  assert.equal(resolvedDirect.ok, false);
  assert.equal(resolvedDirect.error.code, 'child_task_unavailable');
});

test('[B24] live unlinked delegated child falls back to its own observed challenge in panorama while keeping explicit lookup strict', async (t) => {
  const f = await fixture(t);
  const { sessionId } = await open(f.controller);
  const baseUrl = f.client.baseUrl;
  const controllerEntry = f.live.get(sessionId);
  f.options.children = [{ id: 'fresh-child', mode: 'continuable', label: 'Fresh solver', createdAt: 100 }];

  // Controller observed ch-race when starting, and spawned fresh-child which already called playground_get_challenge
  // before the controller's next turn calls playground_controller_link_task.
  let controllerObs = observedProjection.init({ id: sessionId }, 0);
  controllerObs = observedProjection.apply(controllerObs, {
    seq: 1, time: 1000, type: 'tool/result',
    data: { meta: { playgroundToolName: 'playground_get_challenge', playground: { ok: true, id: 'ch-race', baseUrl, title: 'Race Challenge', titleZh: '并发赛题' } } },
  });
  controllerEntry.observed = controllerObs;

  let childObs = observedProjection.init({ id: 'fresh-child' }, 0);
  childObs = observedProjection.apply(childObs, {
    seq: 1, time: 1500, type: 'tool/result',
    data: { meta: { playgroundToolName: 'playground_get_challenge', playground: { ok: true, id: 'ch-race', baseUrl, title: 'Race Challenge', titleZh: '并发赛题' } } },
  });
  const childSession = { id: 'fresh-child' };
  f.live.set('fresh-child', { agent: { id: 'fresh-child', status: 'running', session: childSession }, observed: childObs });

  const origStateOf = f.ctx.sessionProjections.stateOf;
  f.ctx.sessionProjections.stateOf = (session, key) => {
    if (key === observedKey) return f.live.get(session.id)?.observed;
    if (session.id === 'fresh-child' && key === 'playgroundTask') return { task: null };
    return origStateOf(session, key);
  };

  const panorama = await f.controller.tasks({ workspaceId: 'one', sessionId });
  assert.equal(panorama.kind, 'ready');
  const childRow = panorama.rows.find((row) => row.childId === 'fresh-child');
  assert.equal(childRow?.challenge?.id, 'ch-race');
  assert.equal(childRow?.challenge?.titleZh, '并发赛题');
  assert.equal(childRow?.challengeSource, 'observed');
  assert.equal(panorama.rows.some((row) => row.source === 'controller-direct' && row.challenge?.id === 'ch-race'), false,
    'running observed delegated child suppresses duplicate controller-direct row');

  // Once the unlinked observed child ends without ever being explicitly linked, controller-direct is preserved.
  f.live.get('fresh-child').agent.status = 'idle';
  const afterEnd = await f.controller.tasks({ workspaceId: 'one', sessionId });
  assert.equal(afterEnd.rows.some((row) => row.source === 'controller-direct' && row.challenge?.id === 'ch-race'), true,
    'ended unlinked observed child does not suppress controller-direct evidence');

  // Strict lookup (includePanorama: false / challengeTasks) must NOT fabricate explicit links.
  const strict = await f.controller.tasks({ workspaceId: 'one', sessionId, includePanorama: false });
  assert.equal(strict.rows.find((row) => row.childId === 'fresh-child')?.challenge, undefined);
  const lookup = await f.controller.challengeTasks({ workspaceId: 'one', sessionId, challengeId: 'ch-race' });
  assert.deepEqual(lookup.linkedChildIds, []);
  assert.deepEqual(lookup.rows, []);
});

test('[M1] multi-controller creation, ephemeral blank reuse, switching, archive fallback, and zero-message readiness', async (t) => {
  const f = await fixture(t);
  const first = await f.controller.open({ workspaceId: 'one', createIfMissing: true });
  assert.deepEqual(first, { kind: 'opened', sessionId: 'session-1', created: true, blank: true });
  assert.equal(f.live.get('session-1').title, 'Playground 主控 · One');
  assert.deepEqual(f.promptRequests, []);

  // Re-requesting createNew while an unarchived blank controller already exists reuses it (at most 1 draft).
  const reusedFirst = await f.controller.open({ workspaceId: 'one', createNew: true });
  assert.deepEqual(reusedFirst, { kind: 'opened', sessionId: 'session-1', created: false, blank: true });

  // Once session-1 receives its first message (blank: false), createNew creates #2 with zero prompts.
  f.live.get('session-1').blank = false;
  await f.ctx.get('sessions').flush(f.live.get('session-1').agent.session);
  const second = await f.controller.open({ workspaceId: 'one', createNew: true });
  assert.deepEqual(second, { kind: 'opened', sessionId: 'session-2', created: true, blank: true });
  assert.equal(f.live.get('session-2').title, 'Playground 主控 #2 · One');
  assert.deepEqual(f.promptRequests, []);

  // Requesting createNew again while session-2 is still blank reuses session-2 without creating #3.
  const reusedSecond = await f.controller.open({ workspaceId: 'one', createNew: true });
  assert.deepEqual(reusedSecond, { kind: 'opened', sessionId: 'session-2', created: false, blank: true });

  // Inspect lists both controllers in index order and defaults active to the most recently opened/created.
  const afterSecond = await f.controller.inspect({ workspaceId: 'one' });
  assert.equal(afterSecond.kind, 'existing');
  assert.equal(afterSecond.sessionId, 'session-2');
  assert.equal(afterSecond.blank, true);
  assert.deepEqual(afterSecond.controllers.map(({ sessionId, index, archived, blank }) => ({ sessionId, index, archived, blank })), [
    { sessionId: 'session-1', index: 1, archived: false, blank: false },
    { sessionId: 'session-2', index: 2, archived: false, blank: true },
  ]);

  // Switching via preferredSessionId updates active controller and survives subsequent inspect calls.
  const switched = await f.controller.open({ workspaceId: 'one', createIfMissing: false, preferredSessionId: 'session-1' });
  assert.deepEqual(switched, { kind: 'opened', sessionId: 'session-1', created: false, blank: false });
  assert.equal((await f.controller.inspect({ workspaceId: 'one' })).sessionId, 'session-1');

  // Archiving the active controller automatically falls back to the remaining unarchived controller.
  f.archived.push('session-1');
  const afterArchive = await f.controller.inspect({ workspaceId: 'one', preferredSessionId: 'session-1' });
  assert.equal(afterArchive.kind, 'existing');
  assert.equal(afterArchive.sessionId, 'session-2');
  assert.equal(afterArchive.archived, false);
  assert.equal(afterArchive.controllers.find((c) => c.sessionId === 'session-1').archived, true);

  // Archiving all controllers reports archived: true, and createNew: true can recover with #3.
  f.archived.push('session-2');
  const allArchived = await f.controller.inspect({ workspaceId: 'one' });
  assert.equal(allArchived.kind, 'existing');
  assert.equal(allArchived.archived, true);
  const third = await f.controller.open({ workspaceId: 'one', createNew: true });
  assert.deepEqual(third, { kind: 'opened', sessionId: 'session-3', created: true, blank: true });
  assert.equal(f.live.get('session-3').title, 'Playground 主控 #3 · One');
  assert.deepEqual(f.promptRequests, []);
});

test('[M1] workspace panorama aggregates sibling controllers and excludes them from standalone scan', async (t) => {
  const f = await fixture(t);
  const baseUrl = f.client.baseUrl;
  const c1 = await f.controller.open({ workspaceId: 'one', createIfMissing: true });
  f.live.get(c1.sessionId).blank = false;
  await f.ctx.get('sessions').flush(f.live.get(c1.sessionId).agent.session);
  const c2 = await f.controller.open({ workspaceId: 'one', createNew: true });

  // Give each controller its own distinct subagentCatalog and observed challenges.
  const childrenByController = {
    [c1.sessionId]: [{ id: 'c1-child', mode: 'continuable', label: 'C1 Solver', createdAt: 100 }],
    [c2.sessionId]: [{ id: 'c2-child', mode: 'continuable', label: 'C2 Reviewer', createdAt: 200 }],
  };
  const origProjections = f.ctx.sessionController.projections;
  f.ctx.sessionController.projections = async (req, signal) => {
    const res = await origProjections.call(f.ctx.sessionController, req, signal);
    if (!res) return res;
    const list = childrenByController[req.sessionId];
    const obs = f.live.get(req.sessionId)?.observed;
    return {
      ...res,
      values: {
        ...res.values,
        ...(list ? { subagentCatalog: list } : {}),
        ...(obs ? { [observedKey]: observedProjection.wire.view(obs) } : {}),
      },
    };
  };
  const origStateOf = f.ctx.sessionProjections.stateOf;
  f.ctx.sessionProjections.stateOf = (session, key) => {
    if (key === observedKey) return f.live.get(session.id)?.observed;
    return origStateOf(session, key);
  };

  // Link c1-child to ch-alpha and c2-child to ch-beta, plus give c1 a direct observation ch-direct-c1.
  const exec1 = { agent: f.live.get(c1.sessionId).agent, signal: new AbortController().signal };
  const exec2 = { agent: f.live.get(c2.sessionId).agent, signal: new AbortController().signal };
  assert.equal((await f.controller.linkTask({ child_id: 'c1-child', challenge_id: 'ch-alpha' }, exec1)).kind, 'associated');
  assert.equal((await f.controller.linkTask({ child_id: 'c2-child', challenge_id: 'ch-beta' }, exec2)).kind, 'associated');

  let c1Obs = observedProjection.init({ id: c1.sessionId }, 0);
  c1Obs = observedProjection.apply(c1Obs, {
    seq: 1, time: 1000, type: 'tool/result',
    data: { meta: { playgroundToolName: 'playground_get_challenge', playground: { ok: true, id: 'ch-direct-c1', baseUrl, title: 'Direct C1' } } },
  });
  f.live.get(c1.sessionId).observed = c1Obs;

  // Query panorama while active controller is c2: sees BOTH c1 and c2 tasks with ownerControllerId & index!
  const panorama = await f.controller.tasks({ workspaceId: 'one', sessionId: c2.sessionId });
  assert.equal(panorama.kind, 'ready');
  assert.equal(panorama.activeControllerId, c2.sessionId);
  assert.equal(panorama.controllers.length, 2);

  const rowC1 = panorama.rows.find((r) => r.childId === 'c1-child');
  const rowC2 = panorama.rows.find((r) => r.childId === 'c2-child');
  const rowDirect = panorama.rows.find((r) => r.source === 'controller-direct' && r.challenge?.id === 'ch-direct-c1');
  assert.ok(rowC1 && rowC2 && rowDirect, 'panorama includes delegated children and direct work from both controllers');
  assert.equal(rowC1.ownerControllerId, c1.sessionId);
  assert.equal(rowC1.ownerControllerIndex, 1);
  assert.equal(rowC2.ownerControllerId, c2.sessionId);
  assert.equal(rowC2.ownerControllerIndex, 2);
  assert.equal(rowDirect.ownerControllerId, c1.sessionId);
  assert.equal(rowDirect.ownerControllerIndex, 1);
  assert.equal(panorama.rows.some((r) => r.source === 'standalone' && (r.childId === c1.sessionId || r.childId === c2.sessionId)), false,
    'sibling controllers are never duplicated as standalone rows');

  // Strict non-panorama query (includePanorama: false) stays scoped ONLY to the queried controller.
  const strictC2 = await f.controller.tasks({ workspaceId: 'one', sessionId: c2.sessionId, includePanorama: false });
  assert.deepEqual(strictC2.rows.map((r) => r.childId), ['c2-child']);
});

test('[M1] controllers keep chronological #1/#2 numbering even when DSH lists workspace sessions newest-first', async (t) => {
  const f = await fixture(t);
  // Real DSH sessionListMetadata omits createdAt and stores title in values.title.
  const newest = f.snapshot({ workspaceId: 'one', sessionId: 'ctrl-new' }, undefined, true);
  newest.values.title = 'Playground 主控 #2 · One';
  newest.values.sessionListMetadata = { blank: true, lastPromptAt: null };
  const oldest = f.snapshot({ workspaceId: 'one', sessionId: 'ctrl-old' }, undefined, false);
  oldest.values.title = 'Playground 主控 · One';
  oldest.values.sessionListMetadata = { blank: false, lastPromptAt: 1000 };
  f.put('one', 'ctrl-new', newest);
  f.put('one', 'ctrl-old', oldest);
  // Workspace sessionIds ordered newest-first, matching real DSH workspaceRegistry order.
  f.workspaces[0].sessionIds = ['ctrl-new', 'ctrl-old'];
  const inspected = await f.controller.inspect({ workspaceId: 'one' });
  assert.equal(inspected.kind, 'existing');
  assert.deepEqual(
    inspected.controllers.map((c) => ({ id: c.sessionId, index: c.index, title: c.title })),
    [
      { id: 'ctrl-old', index: 1, title: 'Playground 主控 · One' },
      { id: 'ctrl-new', index: 2, title: 'Playground 主控 #2 · One' },
    ],
  );
  assert.equal(inspected.sessionId, 'ctrl-old', 'defaults to non-blank controller over an abandoned blank draft');
});

test('[G2] handoff with structured optimization payload queues a redacted score-optimization prompt with non-submission guardrail', async (t) => {
  const f = await fixture(t);
  f.put('one', 'controller', f.snapshot({ workspaceId: 'one', sessionId: 'controller' }));
  const result = await f.controller.dispatch({
    ...handoff,
    challengeId: 'a/b/c',
    optimization: {
      attemptId: 21,
      score: 71.5,
      scoreMax: 100,
      sotaScore: 85,
      weakDimensions: [{ label: 'accuracy', score: 0.45, max: 1 }],
      zeroReason: 'Failed at C:\\Users\\alice\\secret\\eval.py with Bearer secret_xyz',
      constraint: 'Keep solver framework',
      language: 'zh',
    },
  });
  assert.deepEqual(result, { kind: 'accepted', sessionId: 'controller' });
  assert.equal(f.promptRequests.length, 1);
  const promptText = f.promptRequests[0].content[0].text;
  assert.match(promptText, /#21/);
  assert.match(promptText, /"challenge_id":"a\/b\/c"/);
  assert.match(promptText, /"attempt_id":21/);
  assert.match(promptText, /71\.5 \/ 100/);
  assert.match(promptText, /85/);
  assert.match(promptText, /accuracy/);
  assert.match(promptText, /plan \/ solve \/ review/);
  assert.match(promptText, /depends_on/);
  assert.match(promptText, /reviews/);
  assert.match(promptText, /Keep solver framework/);
  assert.match(promptText, /严禁未经我明确请求提交评测或执行任何平台写入操作/);
  assert.ok(!promptText.includes('C:\\Users\\alice'), 'redacts local paths on Host');
  assert.ok(!promptText.includes('secret_xyz'), 'redacts bearer tokens on Host');
});
