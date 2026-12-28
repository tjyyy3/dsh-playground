import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buttonLabeled,
  clientFixture,
  codexSidebarFixture,
  controllerTree,
  deferred,
  fakeDocument,
  findAll,
  projectionFeedFixture,
  railBase,
  railChallenge,
  railQuota,
  railSession,
  renderWithEffects,
  review146Ready,
  settle,
  text,
  view,
} from './harness.mjs';

test('single-session notice stays below the controller header and is dismissible in both languages', async (t) => {
  for (const language of ['zh-CN', 'en']) await t.test(language, async (t) => {
    const panel = await codexSidebarFixture(t, undefined, {
      browser: { localStorage: { getItem: () => language } },
      inspectController: async () => ({ kind: 'existing', sessionId: 'controller', delegation: 'unavailable' }),
    });
    const { f } = panel;
    const notice = () => f.find(panel.stage(), (node) => node.props?.className === 'pg-controller-delegation-notice');
    assert.match(text(notice()), language === 'en' ? /Single-session mode.*switch to a DSH preset with subagent enabled/ : /单会话模式.*切换到支持 subagent 的 DSH 预设/);
    assert.equal(notice().props.role, 'status');
    assert.equal(panel.stage().props.children.flat(Infinity)[1].props.className, 'pg-controller-delegation-notice');
    const main = f.find(panel.render(), (node) => node.type === 'main' && node.props?.className === 'pg-controller-chat');
    assert.ok(f.find(main, (node) => node.props?.name === 'playground.controller.session'));
    assert.equal(f.find(f.find(panel.render(), (node) => node.type === 'header'), (node) => node.props?.className === 'pg-controller-delegation-notice'), undefined);
    const labels = language === 'en' ? ['Home', 'Challenges', 'Submissions', 'Author'] : ['首页', '赛题', '提交', '出题'];
    for (const label of labels) {
      f.find(panel.render(), (node) => node.props?.role === 'tab' && text(node).startsWith(label)).props.onClick();
      assert.equal(notice(), undefined);
    }
    f.find(panel.render(), (node) => node.props?.className === 'pg-controller-connection').props.onClick();
    assert.equal(notice(), undefined);
    f.find(panel.render(), (node) => node.props?.role === 'tab' && text(node) === (language === 'en' ? 'Controller' : '主控')).props.onClick();
    f.find(notice(), (node) => node.type === 'button' && node.props['aria-label'] === (language === 'en' ? 'Dismiss notice' : '关闭提示')).props.onClick();
    assert.equal(notice(), undefined);
    for (const view of ['home', 'controller']) {
      f.find(panel.render(), (node) => node.props?.role === 'tab' && text(node) === (view === 'home' ? labels[0] : language === 'en' ? 'Controller' : '主控')).props.onClick();
      assert.equal(notice(), undefined);
    }
    f.unmount(f.registrations.get('main').Component);
    panel.render();
    panel.runEffects();
    await settle();
    assert.equal(notice(), undefined, 'dismissal survives a workbench remount');
    assert.deepEqual(panel.props.controllerSelection.dismissedDelegationNotices, ['ws']);
  });
});

test('single-session notice requires verified unavailable delegation and survives controller setup', async (t) => {
  for (const delegation of [undefined, 'available', 'unavailable']) await t.test(String(delegation), async (t) => {
    const panel = await codexSidebarFixture(t, undefined, {
      inspectController: async () => ({ kind: 'absent', delegation }),
    });
    const notice = (tree) => panel.f.find(tree, (node) => node.props?.className === 'pg-controller-delegation-notice');
    assert.equal(Boolean(notice(panel.render())), delegation === 'unavailable');
    panel.props.openController = async () => ({ kind: 'opened', sessionId: 'controller' });
    await buttonLabeled(panel.f, panel.render(), '创建主控对话').props.onClick();
    assert.equal(Boolean(notice(panel.stage())), delegation === 'unavailable');
  });
});

test('single-session notice dismissal belongs to the selected workspace', async (t) => {
  const panel = await codexSidebarFixture(t, undefined, { inspectController: async () => ({ kind: 'absent', delegation: 'unavailable' }) });
  panel.props.useWorkspaces = (select) => select({ phase: 'ready', items: [{ workspaceId: 'ws' }, { workspaceId: 'other' }] });
  const main = () => panel.f.find(panel.render(), (node) => node.props?.className === 'pg-controller-chat');
  const notice = () => panel.f.find(main(), (node) => node.props?.className === 'pg-controller-delegation-notice');
  panel.f.find(notice(), (node) => node.type === 'button').props.onClick();
  assert.equal(notice(), undefined);
  const select = panel.f.find(panel.render(), (node) => node.type === 'select' && node.props['aria-label'] === '工作区');
  select.props.onChange({ target: { value: 'other' } });
  panel.render();
  panel.runEffects();
  await settle();
  assert.ok(notice());
  panel.f.find(panel.render(), (node) => node.type === 'select' && node.props['aria-label'] === '工作区').props.onChange({ target: { value: 'ws' } });
  panel.render();
  panel.runEffects();
  await settle();
  assert.equal(notice(), undefined);
});

test('controller telemetry ignores open targets and uses only the live session running state', async (t) => {
  for (const [running, activeTargets] of [[true, new Set()], [false, new Set(['turn'])], [false, new Set()]]) for (const language of ['zh-CN', 'en']) {
    const panel = await codexSidebarFixture(t, undefined, { browser: { localStorage: { getItem: () => language } }, taskRows: [] });
    const slot = panel.f.find(panel.render(), (node) => node.props?.name === 'playground.controller.session');
    const Session = panel.f.registrations.get('playground.controller.session').Component;
    for (const taskRows of [undefined, [{ childId: 'idle', state: 'settled', terminalText: 'Completed' }]]) {
      const content = panel.f.render(Session, { ...slot.props.data, sessionId: 'controller',
        useSession: (select) => select({ openState: 'open', blank: false, running }),
        useConversation: (select) => select({ activeTargets }), useSessions: panel.props.useSessions,
        renderSlot: (_name, data) => ({ type: 'content', props: data }),
        telemetry: { props: { ...slot.props.data.telemetry.props, rows: taskRows } },
      });
      const telemetry = panel.f.render(content.props.telemetry.type, content.props.telemetry.props);
      assert.equal(content.props.telemetry.props.controllerRunning, running);
      if (running) {
        assert.match(text(telemetry), language === 'en' ? /Controller running.*0 pending/ : /主控运行中.*0 待处理/);
        if (!taskRows) assert.match(text(telemetry), language === 'en' ? /Working in controller chat/ : /正在主控对话中执行/);
      }
      else if (taskRows?.length) assert.match(text(telemetry), language === 'en' ? /0 running/ : /0 运行中/);
      else assert.equal(telemetry, null);
    }
  }
});

test('workspace controller status distinguishes setup, unavailable checks and verified task counts', async () => {
  const { workspaceControllerStatus } = await import("../../src/client/controller/handoff-status.js");
  const zh = (chinese) => chinese;
  const en = (_chinese, english) => english;
  const existing = { kind: 'existing', sessionId: 'ses_7f3a0000c21e' };
  assert.equal(workspaceControllerStatus(existing, 2, zh).label, '主控 ses_7f3a…c21e · 已初始化 · 此题已有 2 个主控任务');
  assert.equal(workspaceControllerStatus(existing, undefined, en).label, 'Controller ses_7f3a…c21e · Initialized');
  assert.equal(workspaceControllerStatus({ kind: 'incomplete' }, undefined, zh).label, '主控尚未初始化');
  assert.equal(workspaceControllerStatus({ kind: 'absent' }, undefined, zh).label, '还没有主控');
  assert.equal(workspaceControllerStatus({ kind: 'blocked' }, undefined, zh).tone, 'warning');
  assert.equal(workspaceControllerStatus({ ...existing, archived: true }, undefined, zh).label, '主控已归档');
  assert.equal(workspaceControllerStatus(undefined, undefined, zh).label, '正在核对主控…');
});

test('the English controller dialog explains conflicting records and identifies both chats', async (t) => {
  const f = await clientFixture(t, {}, { localStorage: { getItem: () => 'en' } });
  const overlay = f.registrations.get('playground.task-start');
  const dialog = f.render(overlay.Component, {
    useTaskRequest: (select) => select({ kind: 'controller' }),
    useWorkspaces: (select) => select({ phase: 'ready', items: [{ workspaceId: 'w', path: '/workspace' }] }),
    inspectController: async () => ({ kind: 'blocked', reason: '该工作区有多个主控记录，请先在 DSH 中核对这些对话。', sessionIds: ['first', 'second'] }),
  });
  let tree = f.render(dialog.type, dialog.props);
  f.find(tree, (n) => n.type === 'select').props.onChange({ target: { value: 'w' } });
  f.effects.length = 0;
  f.render(dialog.type, dialog.props);
  f.effects.splice(0).forEach((effect) => effect());
  await settle();
  tree = f.render(dialog.type, dialog.props);
  assert.equal(text(f.find(tree, (n) => n.props?.role === 'alert')),
    'This workspace has multiple controller records. Check these chats in DSH. Chat IDs: first, second');
});

test('the controller dialog inspects the selected workspace and opens native chat only after confirmation', async (t) => {
  const calls = [];
  let inspection = { kind: 'absent', codex: 'unavailable' };
  const { registrations, find, render, unmount, effects } = await clientFixture(t, {
    connection: { rpc: { async call(path, method, { args: { input } }) {
      calls.push([path, method, input]);
      return { ok: true, value: method.endsWith('/inspectController') ? inspection : { kind: 'opened', sessionId: 'controller' } };
    } } },
    uiWorkspace: { async openSession(id) { calls.push(['native', id]); } },
    layout: { selectPanel(panel) { calls.push(['panel', panel]); } },
  });
  const main = registrations.get('playground.library');
  const overlay = registrations.get('playground.task-start');
  const actions = overlay.definition.inject();
  const useWorkspaces = (select) => select({ phase: 'ready', items: [{ workspaceId: 'b', title: 'Workspace B', path: '/workspace-b' }] });
  const workbench = render(main.Component, { ...main.definition.inject(), useWorkspaces,
    useSessions: (select) => select({ ids: [], byId: {}, projectionsBySession: {} }), useSessionAccess: () => false });
  const entry = find(workbench, (node) => node.type === 'button' && node.props.children.includes('打开工作区主控'));
  const props = { ...actions, useTaskRequest: (select) => select(actions.hooks.taskRequest.getSnapshot()), useWorkspaces };
  const button = (tree, label) => find(tree, (node) => node.type === 'button' && node.props.children.includes(label));
  async function inspectSelected() {
    entry.props.onClick();
    const dialog = render(overlay.Component, props);
    let tree = render(dialog.type, dialog.props);
    assert.equal(button(tree, '打开主控对话').props.disabled, true);
    effects.length = 0;
    find(tree, (node) => node.type === 'select').props.onChange({ target: { value: 'b' } });
    tree = render(dialog.type, dialog.props);
    assert.match(text(tree), /正在核对工作区的主控对话/);
    effects.splice(0).forEach((effect) => effect());
    await settle();
    return { dialog, tree: render(dialog.type, dialog.props) };
  }
  let { dialog, tree } = await inspectSelected();
  assert.match(text(tree), /\/workspace-b/);
  assert.match(text(tree), /能否改用 DSH 子智能体.*主控所用的 DSH 模式/);
  assert.match(text(tree), /初始化会请当前 DSH 模型确认主控角色/);
  assert.deepEqual(calls, [['/api', 'playgroundQueries/inspectController', { workspaceId: 'b' }]]);
  await button(tree, '创建主控对话').props.onClick();
  assert.deepEqual(calls.slice(1), [['/api', 'playgroundQueries/openController', { workspaceId: 'b', createIfMissing: true }], ['native', 'controller'], ['panel', 'playground']]);
  assert.equal(render(overlay.Component, props), null);
  unmount(dialog.type);

  inspection = { kind: 'existing', sessionId: 'controller', archived: true, codex: 'registered' };
  ({ dialog, tree } = await inspectSelected());
  assert.match(text(tree), /请先在 DSH 中取消归档/);
  assert.equal(button(tree, '打开主控对话').props.disabled, true);
  await button(tree, '打开主控对话').props.onClick();
  assert.equal(calls.length, 5);
  actions.closeTaskStart();
  unmount(dialog.type);

  inspection = { ...inspection, archived: false };
  ({ dialog, tree } = await inspectSelected());
  assert.doesNotMatch(text(tree), /初始化会请当前 DSH 模型确认主控角色/);
  await button(tree, '打开主控对话').props.onClick();
  assert.deepEqual(calls.at(-3), ['/api', 'playgroundQueries/openController', { workspaceId: 'b', createIfMissing: false }]);
  assert.deepEqual(calls.at(-2), ['native', 'controller']);
  unmount(dialog.type);

  inspection = { kind: 'incomplete', sessionId: 'controller', codex: 'registered' };
  ({ tree } = await inspectSelected());
  assert.match(text(tree), /初始化会请当前 DSH 模型确认主控角色/);
  assert.equal(calls.at(-1)[1], 'playgroundQueries/inspectController');
  await button(tree, '初始化主控对话').props.onClick();
  assert.deepEqual(calls.at(-3), ['/api', 'playgroundQueries/openController', { workspaceId: 'b', createIfMissing: true }]);
  assert.deepEqual(calls.at(-2), ['native', 'controller']);
});

test('the scoped controller renderer mounts native content only for the verified session', async (t) => {
  const { registrations, render } = await clientFixture(t);
  const main = registrations.get('main');
  assert.deepEqual(main.definition.children['playground.controller.session'], { kind: 'single', scope: 'session-maybe' });
  const child = registrations.get('playground.controller.session').Component;
  const calls = [];
  const props = { sessionId: 'other', expectedId: 'controller', useSession: (select) => select({ openState: 'open', blank: false, awaitingFirstTurn: false, running: false }),
    starterContext: { stage: 'output', challengeId: 'challenge' },
    useConversation: (select) => select({ activeTargets: new Set() }), useSessions: (select) => select({ byId: { other: { blank: false } } }),
    renderSlot: (...args) => { calls.push(args); return 'native'; } };
  assert.notEqual(render(child, props), 'native');
  assert.equal(calls.length, 0);
  assert.equal(text(render(child, { ...props, sessionId: 'controller' })).trim(), 'native');
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0], ['playground.controller.content', { expectedId: 'controller', phase: 'active', hero: false, canSwitchView: true, stage: undefined, onStageChange: undefined, map: undefined, telemetry: undefined, delegationNotice: undefined, starterContext: props.starterContext }]);
  assert.notEqual(render(child, { ...props, sessionId: 'controller', useSession: (select) => select({ openState: 'error' }) }), 'native');
  assert.equal(calls.length, 1);
});

test('controller starter context follows task records, final scores and the focused challenge', async (t) => {
  let rows = [];
  const panel = await codexSidebarFixture(t, undefined, { taskRows: () => rows });
  const context = () => panel.f.find(panel.stage(), (node) => node.type?.name === 'ControllerStarterScope').props.starterContext;
  const updateRows = async (next) => {
    rows = next;
    panel.refresh(); panel.render(); panel.refreshTaskReader(); await settle();
    return context();
  };
  assert.equal(context().stage, 'idle');
  assert.equal(context().challengeId, undefined);
  assert.equal((await updateRows([{ childId: 'maintenance', category: 'maintenance', state: 'running', challenge: railChallenge }])).stage, 'idle');
  assert.equal((await updateRows([{ childId: 'unlinked', state: 'running' }])).stage, 'output');
  assert.equal(context().challengeId, undefined);
  const baseline = { childId: 'baseline', mode: 'continuable', state: 'running', challenge: railChallenge };
  assert.equal((await updateRows([baseline])).challengeId, railChallenge.id);
  assert.equal(context().challengeTitle, railChallenge.title);
  let receipt = { attemptId: 1, score: 0, scoringState: { state: 'evaluating', scoreIsFinal: false } };
  const workflow = { task: { challengeId: railChallenge.id, title: '任务标题', baseUrl: railBase + '/api' }, get receipt() { return receipt; } };
  panel.props.useSessions = (select) => select({ ids: ['baseline'], byId: {
    baseline: { id: 'baseline', parentId: 'controller', workspaceId: 'ws', projectionValues: { playgroundTask: workflow } },
  } });
  assert.equal(context().challengeId, railChallenge.id, 'API and website bases identify the same challenge');
  assert.equal(context().challengeTitle, railChallenge.title, 'the linked English title survives a localized task title');
  for (const pending of [
    receipt,
    { attemptId: 1, score: 82, scoringState: { state: 'provisional', provisionalScore: 82 } },
    { attemptId: 1, score: 82, scoringState: 'scored' },
    { attemptId: 1, score: 82, scoringState: { state: 'final', scoreIsFinal: true }, status: 'failed' },
    { attemptId: 1, scoringState: { state: 'final', scoreIsFinal: true } },
  ]) {
    receipt = pending;
    assert.equal(context().stage, 'output', 'blind, pending, failed and nonnumeric results do not count as scored');
  }
  receipt = { attemptId: 1, score: 0, scoringState: { state: 'final', scoreIsFinal: true } };
  assert.equal(context().stage, 'scored', 'a verified final zero is a score');
  const other = { ...baseline, childId: 'other', challenge: { ...railChallenge, id: 'other-challenge', title: 'Other challenge' } };
  await updateRows([baseline, other]);
  assert.equal(context().challengeId, undefined, 'multiple linked challenges keep the editable placeholder');
  assert.equal(context().stage, 'scored', 'a linked score still selects scored templates when no challenge is focused');
  panel.selectTask('other');
  assert.equal(context().challengeId, 'other-challenge');
  assert.equal(context().stage, 'output', 'another challenge score cannot advance the focused challenge');
  panel.selectTask('baseline');
  assert.equal(context().stage, 'scored');
  await updateRows([baseline, { ...other, challenge: { ...railChallenge, baseUrl: 'https://other.example.test' } }]);
  panel.f.find(panel.inspector(), (node) => node.type === 'button' && text(node) === '关闭详情').props.onClick();
  assert.equal(context().challengeId, undefined, 'identical IDs from different platforms are ambiguous');
  const originalWorkspaces = panel.props.useWorkspaces;
  panel.props.useWorkspaces = (select) => select({ ...originalWorkspaces((value) => value), archivedSessionIds: ['baseline'] });
  await updateRows([baseline]);
  assert.equal(context().stage, 'idle', 'archived task rows do not advance starter stage');
  assert.equal(context().challengeId, undefined, 'archived task rows do not interpolate their challenge');
  panel.props.useWorkspaces = originalWorkspaces;
});

test('controller starter context distinguishes account history from local output and tracked scores', async (t) => {
  const plan = { childId: 'plan', state: 'ended', collaboration: { role: 'planner' }, challenge: railChallenge };
  let rows = [plan];
  const panel = await codexSidebarFixture(t, undefined, { taskRows: () => rows });
  const { f } = panel;
  f.find(panel.render(), (node) => node.type?.name === 'AuthStatusPanel').props.onStatusChange('authenticated', { id: 'account' }, railBase);
  const context = () => f.find(panel.stage(), (node) => node.type?.name === 'ControllerStarterScope').props.starterContext;
  const updateRows = async (next) => {
    rows = next;
    panel.refresh(); panel.render(); panel.refreshTaskReader(); await settle();
  };
  const results = (items) => f.find(panel.render(), (node) => node.type?.name === 'ControllerResultsReader').props.onResults({
    account: 'account', baseUrl: railBase, items, evidence: [],
  });
  const attempt = (id, score, createdAt) => ({ id, challengeId: railChallenge.id, authorId: 'account', score, createdAt,
    scoringState: { state: 'final', scoreIsFinal: true } });
  assert.equal(context().stage, 'idle', 'planning-only rows do not count as local solving output');
  results([attempt(42, 61.67, '2026-12-01T00:00:00Z')]);
  assert.equal(context().stage, 'account_scored', 'plan-only data remains local while account history has scored');
  await updateRows([{ ...plan, role: 'decompose', collaboration: undefined }]);
  assert.equal(context().hasLocalOutput, false);
  assert.equal(context().stage, 'account_scored', 'legacy planning-role aliases have no local output');
  await updateRows([{ ...plan, role: 'plan', collaboration: undefined }]);
  assert.equal(context().stage, 'account_scored');
  assert.deepEqual(context().accountAttempt, { id: 42, score: 61.67 });
  assert.equal(context().hasLocalOutput, false);
  await updateRows([{ ...plan, role: undefined, collaboration: undefined }]);
  assert.equal(context().stage, 'account_scored');
  assert.equal(context().hasLocalOutput, true, 'a non-plan child is local output');
  await updateRows([plan]);
  assert.equal(context().hasLocalOutput, false);
  await updateRows([{ ...plan, attemptCount: 1 }]);
  assert.equal(context().hasLocalOutput, true, 'tracked attempts are local progress without a loaded workflow');
  await updateRows([{ ...plan, childId: 'baseline' }]);
  results([attempt(40, 61.67, '2026-12-01T00:00:00Z'), attempt(42, 61.67, '2026-12-02T00:00:00Z')]);
  assert.deepEqual(context().accountAttempt, { id: 42, score: 61.67 }, 'latest final score wins a tie');
  results([attempt(40, 100, '2026-12-01T00:00:00Z'), attempt(42, 61.666, '2026-12-02T00:00:00Z')]);
  assert.deepEqual(context().accountAttempt, { id: 40, score: 100 }, 'highest final score wins');
  results([{ ...attempt(43, 100, '2026-12-01T00:00:00Z'), id: undefined }]);
  assert.deepEqual(context().accountAttempt, { id: undefined, score: 100 });
  assert.equal(context().stage, 'account_scored', 'a best account attempt still uses the mixed stage');
  results([attempt(42, 61.67, '2026-12-02T00:00:00Z')]);
  const originalWorkspaces = panel.props.useWorkspaces;
  panel.props.useWorkspaces = (select) => select({ ...originalWorkspaces((value) => value), archivedSessionIds: ['baseline'] });
  await updateRows([{ ...plan, childId: 'baseline' }]);
  assert.equal(context().stage, 'idle', 'archived rows cannot supply a linked account score');
  assert.equal(context().hasLocalOutput, false);
  panel.props.useWorkspaces = originalWorkspaces;
  await updateRows([{ ...plan, childId: 'solve', collaboration: { role: 'solve' } }]);
  assert.equal(context().stage, 'account_scored');

  const otherChallenge = { ...railChallenge, id: 'other-challenge' };
  await updateRows([{ ...plan, childId: 'solve', collaboration: { role: 'solve' } },
    { ...plan, childId: 'local-other', challenge: otherChallenge }]);
  panel.selectTask('solve');
  results([attempt(42, 61.67, '2026-12-02T00:00:00Z')]);
  let workflow = { task: { challengeId: railChallenge.id, title: 'Local task', baseUrl: railBase + '/api' }, attemptIds: [42] };
  panel.props.useSessions = (select) => select({ ids: ['solve'], byId: {
    solve: { id: 'solve', parentId: 'controller', workspaceId: 'ws', projectionValues: { playgroundTask: workflow } },
  } });
  assert.equal(context().stage, 'scored', 'a tracked final account attempt belongs to this local task');
  workflow = { ...workflow, attemptIds: [41], receipt: undefined };
  assert.equal(context().stage, 'account_scored', 'different tracked IDs do not claim local credit');
  workflow = { ...workflow, attemptIds: [], receipt: { attemptId: 41, score: 0, scoringState: { state: 'final', scoreIsFinal: true } } };
  assert.equal(context().stage, 'scored', 'a local final zero wins over account history');
  panel.props.useSessions = (select) => select({ ids: [], byId: {} });
  await updateRows([
    { childId: 'solve-a', state: 'running', challenge: railChallenge },
    { childId: 'solve-b', state: 'running', challenge: { ...railChallenge, id: 'other-challenge', title: 'Other challenge' } },
  ]);
  assert.equal(context().stage, 'output', 'multi-challenge controllers withhold account_scored until one challenge is focused');
  panel.selectTask('solve-a');
  assert.equal(context().stage, 'account_scored', 'focusing one challenge reveals its account historical score');
  assert.deepEqual(context().accountAttempt, { id: 42, score: 61.67 });
});

test('controller starter context uses linked validation scores without leaking other archived work', async (t) => {
  const panel = await codexSidebarFixture(t, undefined, { taskRows: [{ childId: 'plan', collaboration: { role: 'plan' }, state: 'ended', challenge: railChallenge }] });
  const { f, props } = panel;
  const context = () => f.find(panel.stage(), (node) => node.type?.name === 'ControllerStarterScope').props.starterContext;
  const validation = { id: 'validation', attemptId: 42, challengeId: railChallenge.id, controllerId: 'controller', taskId: 'solve', score: 0 };
  f.find(panel.render(), (node) => node.type?.name === 'AuthStatusPanel').props.onStatusChange('authenticated', { id: 'account' }, railBase);
  props.usePanelInfo = (select) => select({ activePanelId: 'playground' });
  props.validation = async () => ({ kind: 'ready', entries: [validation] });
  f.effects.length = 0;
  panel.render();
  panel.runEffects();
  await settle();
  assert.equal(context().stage, 'scored', 'a validation belonging to this controller verifies its final score');
  props.useWorkspaces = (select) => select({ phase: 'ready', items: [{ workspaceId: 'ws', title: 'Fixture workspace' }], archivedSessionIds: ['solve'] });
  assert.equal(context().stage, 'idle', 'archived validation tasks do not advance the stage');
});

test('controller starter context uses saved challenge links before task polling succeeds', async (t) => {
  const panel = await codexSidebarFixture(t, undefined, { taskRows: [] });
  panel.props.controllerTasks = async () => ({ kind: 'unavailable' });
  panel.props.useSessions = (select) => select({ ids: ['controller'], byId: { controller: { id: 'controller', projectionValues: {
    playgroundController: { sessionId: 'controller', workspaceId: 'ws', taskChallenges: { saved: railChallenge } },
  } } } });
  panel.refresh(); panel.render(); panel.refreshTaskReader(); await settle();
  const context = panel.f.find(panel.stage(), (node) => node.type?.name === 'ControllerStarterScope').props.starterContext;
  assert.equal(context.stage, 'output');
  assert.equal(context.challengeId, railChallenge.id);
  assert.equal(context.challengeTitle, railChallenge.title);
});

test('controller starter context uses only linked platform scores from the current result scope', async (t) => {
  const panel = await codexSidebarFixture(t, undefined, { taskRows: [{ childId: 'child', state: 'running', challenge: railChallenge }] });
  const { f } = panel;
  f.find(panel.render(), (node) => node.type?.name === 'AuthStatusPanel').props.onStatusChange('authenticated', { id: 'account' }, railBase);
  const context = () => f.find(panel.stage(), (node) => node.type?.name === 'ControllerStarterScope').props.starterContext;
  const results = (fields) => f.find(panel.render(), (node) => node.type?.name === 'ControllerResultsReader').props.onResults({
    account: 'account', baseUrl: railBase, items: [], evidence: [], ...fields,
  });
  const final = { id: 1, authorId: 'account', challengeId: 'unrelated', score: 88, scoringState: { state: 'final', scoreIsFinal: true } };
  results({ items: [final] });
  assert.equal(context().stage, 'output', 'an unrelated challenge score is ignored');
  const pending = { ...final, id: 2, challengeId: railChallenge.id, score: 0, scoringState: { state: 'evaluating', scoreIsFinal: false } };
  results({ items: [pending] });
  assert.equal(context().stage, 'output');
  results({ items: [{ ...pending, scoringState: { state: 'final', scoreIsFinal: true } }] });
  assert.equal(context().stage, 'account_scored');
  f.find(panel.render(), (node) => node.type?.name === 'AuthStatusPanel').props.onStatusChange('authenticated', { id: 'other-account' }, railBase);
  assert.equal(context().stage, 'output', 'a previous account snapshot is ignored');
});

test('starter switches replace an untouched preset and append after personal edits with attachments', async (t) => {
  const binding = { sessionId: 'A', ctx: {} };
  let snapshot = { draft: '', draftRev: 0, phase: 'plain', attachmentIds: ['native-image'], occurrences: [] };
  let focused = 0;
  const f = await clientFixture(t, {
    sessions: { binding: () => binding, list: { getSnapshot: () => ({ byId: { A: { retainedBy: { mainView: 1 } } } }) } },
    get: () => ({ input: {
      for: () => ({ state: { getSnapshot: () => snapshot }, focus: () => { focused++; } }),
      requestDraftInitialization(target, { prompt, whenDraftExists }) {
        assert.equal(target, binding);
        if (snapshot.phase !== 'plain' && snapshot.phase !== 'claimed') return 'blocked';
        const draft = whenDraftExists === 'append' && snapshot.draft ? snapshot.draft + '\n\n' + prompt : prompt;
        snapshot = { ...snapshot, draft, draftRev: snapshot.draftRev + 1 };
        return 'applied';
      },
    } }),
  });
  f.registrations.get('main').definition.inject().controllerSelection.sessionId = 'A';
  const select = f.registrations.get('playground.controller.content').definition.inject('A').initializeDraft;
  assert.equal(select('A', 'first preset'), 'applied');
  assert.equal(snapshot.draft, 'first preset');
  const firstPreset = snapshot;
  assert.equal(select('A', 'first preset'), 'unchanged');
  assert.equal(snapshot, firstPreset);
  assert.equal(select('A', 'second preset'), 'replaced');
  assert.equal(snapshot.draft, 'second preset');
  snapshot = { ...snapshot, draft: 'my own edited draft', draftRev: snapshot.draftRev + 1 };
  assert.equal(select('A', 'third preset'), 'appended');
  assert.equal(snapshot.draft, 'my own edited draft\n\nthird preset');
  const appended = snapshot;
  assert.equal(select('A', 'third preset'), 'unchanged-with-copy');
  assert.equal(snapshot, appended);
  assert.deepEqual(snapshot.attachmentIds, ['native-image']);
  snapshot = { ...snapshot, draft: '/native-command', phase: 'claimed', draftRev: snapshot.draftRev + 1 };
  assert.equal(select('A', 'fourth preset'), 'appended');
  const claimed = snapshot;
  assert.equal(select('A', 'fourth preset'), 'unchanged-with-copy');
  assert.equal(snapshot, claimed);
  assert.equal(select('A', 'fifth preset'), 'appended');
  assert.equal(snapshot.draft, '/native-command\n\nfourth preset\n\nfifth preset');
  snapshot = { ...snapshot, phase: 'submitting' };
  assert.equal(select('A', 'not applied'), 'blocked');
  assert.equal(focused, 8);
});

test('controller trajectory availability follows developer tools and registered views and disposes both subscriptions', async (t) => {
  let enabled = false;
  let views = ['chat', 'trajectory'];
  const listeners = new Map();
  const disposed = [];
  const subscribe = (key) => (listener) => {
    listeners.set(key, listener);
    return () => { listeners.delete(key); disposed.push(key); };
  };
  const f = await clientFixture(t, {
    configForms: { developerTools: { enabled: { getSnapshot: () => enabled, subscribe: subscribe('developerTools') } } },
    slots: {
      entries: (name) => name === 'conversation.view' ? views.map((id) => ({ options: { id } })) : [],
      subscribe: (name, listener) => subscribe(name)(listener),
    },
  });
  const store = f.registrations.get('playground.controller.content').definition.inject().hooks.controllerTrajectory;
  const snapshots = [];
  const dispose = store.subscribe(() => snapshots.push(store.getSnapshot()));
  assert.equal(store.getSnapshot(), false);
  enabled = true;
  listeners.get('developerTools')();
  views = ['chat'];
  listeners.get('conversation.view')();
  views = ['chat', 'trajectory'];
  listeners.get('conversation.view')();
  enabled = false;
  listeners.get('developerTools')();
  assert.deepEqual(snapshots, [true, false, true, false]);
  dispose();
  assert.deepEqual(disposed, ['developerTools', 'conversation.view']);
  assert.equal(listeners.size, 0);
});

test('the embedded controller starts in chat and can switch to and from the native trajectory', async (t) => {
  let developerTools = true;
  let views = ['chat', 'trajectory'];
  const nativeStoreHandle = {};
  let nativeViewRequest = null;
  const f = await clientFixture(t, {
    configForms: { developerTools: { enabled: { getSnapshot: () => developerTools } } },
    slots: { entries: (name) => name === 'conversation.view' ? views.map((id) => ({ options: { id } }))
      : name === 'conversation.session' ? [{ children: { 'conversation.view': {} }, store: nativeStoreHandle }] : [] },
  });
  const { Component, definition } = f.registrations.get('playground.controller.content');
  assert.equal(definition.store, nativeStoreHandle);
  const trajectory = definition.inject?.().hooks.controllerTrajectory;
  const renderNative = (name, { view }) => {
    assert.equal(name, 'conversation.session');
    return { type: 'native-view', props: { view: view ?? 'trajectory', focus: view === 'trajectory' ? nativeViewRequest?.focus : undefined,
      inspect: (id) => { nativeViewRequest = { view: 'trajectory', focus: id }; } } };
  };
  const props = {
    sessionId: 'controller', expectedId: 'controller', phase: 'active', hero: false, canSwitchView: true,
    useControllerTrajectory: (select) => select(trajectory?.getSnapshot()),
    useStore: (select) => select({ view: 'trajectory', viewRequest: nativeViewRequest }),
    renderFactorySlot: (name, _input, options) => {
      assert.equal(name, 'conversation.content');
      return options?.slots?.views({ renderSlot: renderNative }) ?? renderNative('conversation.session', {});
    },
  };
  const renderedView = (tree) => f.find(tree, (node) => node.type === 'native-view').props.view;
  const starters = (tree) => f.find(tree, (node) => node.type?.name === 'ControllerStarterScope').props.enabled || undefined;
  const switcher = (tree) => f.find(tree, (node) => node.props?.['aria-label'] === '主控视图');
  const button = (tree, label) => f.find(switcher(tree), (node) => node.type === 'button' && node.props['aria-label'] === label);
  let tree = f.render(Component, props);
  assert.ok(starters(tree));
  assert.equal(starters(f.render(Component, { ...props, phase: 'settling' })), undefined);
  assert.equal(starters(f.render(Component, { ...props, expectedId: 'other' })), undefined);
  assert.equal(renderedView(tree), 'chat');
  assert.equal(button(tree, '对话').props['aria-pressed'], true);
  assert.ok(button(f.render(Component, { ...props, canSwitchView: false, phase: 'settling' }), '轨迹'), 'trajectory availability is controlled by its hook');

  button(tree, '轨迹').props.onClick();
  tree = f.render(Component, props);
  assert.equal(renderedView(tree), 'trajectory');
  assert.equal(starters(tree), undefined);
  assert.equal(button(tree, '轨迹').props['aria-pressed'], true);
  assert.equal(renderedView(f.render(Component, { ...props, sessionId: 'second' })), 'chat');

  button(tree, '对话').props.onClick();
  tree = f.render(Component, props);
  assert.equal(renderedView(tree), 'chat');
  assert.ok(starters(tree));
  f.effects.length = 0;
  f.find(tree, (node) => node.type === 'native-view').props.inspect('tool-call-123');
  f.render(Component, props);
  f.effects.splice(0).forEach((effect) => effect());
  tree = f.render(Component, props);
  assert.equal(renderedView(tree), 'trajectory');
  assert.equal(f.find(tree, (node) => node.type === 'native-view').props.focus, 'tool-call-123');
  nativeViewRequest = null;
  assert.equal(renderedView(f.render(Component, props)), 'trajectory', 'the view stays open after DSH acknowledges the focus request');
  button(tree, '对话').props.onClick();
  tree = f.render(Component, props);
  assert.equal(renderedView(tree), 'chat');
  button(tree, '轨迹').props.onClick();
  developerTools = false;
  tree = f.render(Component, props);
  assert.equal(renderedView(tree), 'chat');
  assert.deepEqual(findAll(switcher(tree), (node) => node.type === 'button').map((node) => node.props['aria-label']), ['对话', '协同图谱']);

  developerTools = true;
  views = ['chat'];
  tree = f.render(Component, props);
  assert.equal(renderedView(tree), 'chat');
  assert.deepEqual(findAll(switcher(tree), (node) => node.type === 'button').map((node) => node.props['aria-label']), ['对话', '协同图谱']);
});

test('controller tabs keep the chat occurrence while routing separate library sections and resizing the task pane', async (t) => {
  const f = await clientFixture(t);
  const cleanups = [];
  t.after(() => cleanups.forEach((cleanup) => cleanup?.()));
  const Main = f.registrations.get('main').Component;
  const calls = [];
  const selection = { view: 'controller', workspaceId: 'one' };
  const props = { controllerSelection: selection, useControllerTarget: (fn) => fn(null), useWorkspaces: (fn) => fn({ phase: 'ready', items: [{ workspaceId: 'one', title: 'One' }] }),
    useSessions: (fn) => fn({ ids: [], byId: {} }), inspectController: async () => ({ kind: 'existing', sessionId: 'controller' }),
    openControllerChat: async () => {}, controllerTasks: async () => ({ kind: 'ready', rows: [] }),
    renderSlot: (name, data) => { calls.push([name, data]); return { type: 'slot', props: { name, data, children: [] } }; } };
  let tree = f.render(Main, props);
  f.effects.splice(0).forEach((effect) => cleanups.push(effect()));
  await settle();
  tree = f.render(Main, props);
  assert.ok(f.find(tree, (node) => node.type === 'slot' && node.props.name === 'playground.controller.session'));
  const divider = f.find(tree, (node) => node.props?.role === 'separator');
  divider.props.onKeyDown({ key: 'ArrowLeft', preventDefault() {} });
  assert.equal(selection.taskWidth, 390);
  f.find(f.render(Main, props), (node) => node.type === 'button' && text(node) === '赛题').props.onClick();
  tree = f.render(Main, props);
  assert.ok(f.find(tree, (node) => node.type === 'slot' && node.props.name === 'playground.controller.session'));
  assert.ok(calls.some(([name, data]) => name === 'playground.library' && data.section === 'catalog'));
  assert.equal(f.find(tree, (node) => node.props?.['aria-controls'] === 'pg-controller-tasks'), undefined);
  f.find(tree, (node) => node.type === 'button' && text(node) === '提交').props.onClick();
  tree = f.render(Main, props);
  assert.ok(calls.some(([name, data]) => name === 'playground.library' && data.section === 'submissions'));
  const catalog = f.find(tree, (node) => node.type === 'div' && node.props?.key === 'catalog');
  assert.equal(catalog.props.style.display, 'none');
  assert.equal(f.find(catalog, (node) => node.type === 'slot').props.data.active, false);
  assert.equal(f.find(tree, (node) => node.type === 'div' && node.props?.key === 'submissions').props.style.display, 'flex');
  f.find(tree, (node) => node.props?.title === '连接设置').props.onClick();
  tree = f.render(Main, props);
  assert.equal(f.find(tree, (node) => node.props?.className === 'pg-controller-bar').props.style.display, 'none');
  assert.equal(f.find(tree, (node) => node.props?.['aria-controls'] === 'pg-controller-tasks'), undefined);
  f.find(tree, (node) => node.type?.name === 'SettingsPage').props.onBack();
  assert.equal(selection.view, 'submissions');
  f.find(f.render(Main, props), (node) => node.props?.role === 'tab' && text(node) === '主控').props.onClick();
  tree = f.render(Main, props);
  assert.ok(f.find(tree, (node) => node.props?.['aria-controls'] === 'pg-controller-tasks'));
  assert.ok(f.find(tree, (node) => node.type === 'div' && node.props?.key === 'catalog'));
  assert.ok(f.find(tree, (node) => node.type === 'div' && node.props?.key === 'submissions'));
});

test('controller stop reasons describe historical notices and never override a newer run', async (t) => {
  const cases = [
    [{ childId: 'saved-error', state: 'settled', noticeStopReason: 'error' }, '上次运行出错'],
    [{ childId: 'saved-aborted', state: 'settled', noticeStopReason: 'aborted' }, '上次已中止'],
    [{ childId: 'saved-limit', state: 'settled', noticeStopReason: 'max-tokens' }, '上次达到输出上限'],
    [{ childId: 'saved-refusal', state: 'settled', noticeStopReason: 'refusal' }, '上次拒绝执行'],
    [{ childId: 'saved-completed', state: 'settled', noticeStopReason: 'completed' }, '已收到历史结果'],
    [{ childId: 'saved-other', state: 'settled', noticeStopReason: 'provider-specific' }, '已收到历史结果'],
    [{ childId: 'saved-legacy', state: 'settled' }, '已收到历史结果'],
    [{ childId: 'new-running', state: 'running', noticeStopReason: 'error' }, '运行中'],
    [{ childId: 'new-running-with-end', state: 'running', noticeStopReason: 'error', liveEnd: { stopReason: 'error', lastAssistantMessage: [{ type: 'text', text: 'earlier output' }] } }, '运行中'],
    [{ childId: 'new-ended', state: 'ended', noticeStopReason: 'error', liveEnd: { stopReason: 'completed' } }, '本次运行已结束'],
    [{ childId: 'blank-ended', state: 'ended', liveEnd: { stopReason: 'completed', lastAssistantMessage: [{ type: 'text', text: '   ' }] } }, '本次运行已结束'],
    [{ childId: 'tool-ended', state: 'ended', liveEnd: { stopReason: 'completed', lastAssistantMessage: [{ type: 'tool' }] } }, '本次运行已结束'],
    [{ childId: 'reply-only', state: 'ended', terminalText: '', liveEnd: { stopReason: 'completed', lastAssistantMessage: [{ type: 'text', text: 'This turn only' }] } }, '已收到结果'],
    ...['aborted', 'error'].map((reason) => [{ childId: 'ended-' + reason, state: 'ended', liveEnd: { stopReason: reason } }, reason === 'error' ? '运行出错' : '已中止']),
    [{ childId: 'finished-without-notice', state: 'ended', terminalText: '', liveEnd: { stopReason: 'completed' } }, '本次运行已结束'],
    [{ childId: 'live-limit', state: 'ended', liveEnd: { stopReason: 'max-tokens' } }, '达到输出上限'],
    [{ childId: 'live-refusal', state: 'ended', liveEnd: { stopReason: 'refusal' } }, '拒绝执行'],
  ];
  const rows = cases.map(([row]) => ({ label: row.childId, terminalText: 'earlier result', ...row }));
  const panel = await codexSidebarFixture(t, undefined, { taskRows: rows });
  const map = () => panel.map();
  for (const [row, label] of cases) {
    const button = panel.f.find(map(), (node) => node.props?.['data-child-id'] === row.childId);
    assert.ok(text(button).includes(label), `${row.childId} shows ${label}`);
    if (row.childId !== 'reply-only') assert.doesNotMatch(text(button), /已收到结果/);
    const tree = panel.selectTask(row.childId);
    const raw = panel.f.find(tree, (node) => node.props?.className === 'pg-controller-raw');
    assert.equal(Boolean(raw), row.terminalText !== '');
    if (raw) assert.equal(text(panel.f.find(raw, (node) => node.type === 'summary')), '历史原始通知');
    const result = panel.f.find(tree, (node) => node.props?.className === 'pg-controller-markdown');
    if (row.state === 'running') {
      assert.match(text(tree), /正在执行|正在运行/);
      assert.equal(result, undefined);
      assert.equal(buttonLabeled(panel.f, tree, '复制结果'), undefined);
      assert.doesNotMatch(text(tree), /上次运行出错|本次运行结束|(?:^| )出错(?: |$)/, 'an old liveEnd must not diagnose the active run');
    } else if (row.state === 'settled') {
      assert.equal(result, undefined, 'historical notices are not presented as this run output');
      assert.match(text(tree), /本轮运行尚未核实/);
    } else if (row.childId === 'reply-only') {
      assert.match(text(result), /This turn only/);
      assert.ok(buttonLabeled(panel.f, tree, '复制结果'));
    } else {
      assert.equal(result, undefined);
      assert.match(text(tree), /本轮已结束/);
    }
  }
});

test('controller task evidence uses host observations before Agent notifications', async () => {
  const { taskEvidence } = await import("../../src/client/controller/task-evidence.js");
  assert.equal(taskEvidence({ state: 'running' }), 'host');
  assert.equal(taskEvidence({ state: 'running', terminalText: 'Old notification' }), 'host');
  assert.equal(taskEvidence({ liveEnd: { stopReason: 'error' } }), 'host');
  assert.equal(taskEvidence({ liveEnd: {}, terminalText: 'Notification' }), 'host');
  assert.equal(taskEvidence({ terminalText: 'Notification' }), 'report');
  assert.equal(taskEvidence({ state: 'ended', terminalText: '' }), 'none');
  assert.equal(taskEvidence({ state: 'unknown', attemptId: 20 }), 'none');
});

test('Instrument task times use row timestamps and the local calendar', async (t) => {
  const now = new Date(2026, 10, 28, 13, 42).getTime();
  t.mock.method(Date, 'now', () => now);
  const at = (day, hour, minute) => new Date(2026, 10, day, hour, minute).getTime();
  const cases = [
    [{ state: 'running', createdAt: at(28, 13, 30) }, '创建于 13:30'],
    [{ state: 'ended', createdAt: new Date(at(28, 13, 38)).toISOString() }, '创建于 13:38'],
    [{ state: 'settled', createdAt: at(27, 21, 14) }, '创建于 昨天 21:14'],
    [{ state: 'ended', createdAt: at(26, 18, 0) }, '创建于 2026/11/26'],
    [{ state: 'unknown', createdAt: at(27, 18, 0) }, '创建于 昨天 18:00'],
    [{ state: 'ended', createdAt: 'invalid' }, ''], [{ state: 'running', updatedAt: now }, ''],
  ];
  const panel = await codexSidebarFixture(t, undefined, { taskRows: cases.map(([row], i) => ({ ...row, childId: String(i) })) });
  const cards = findAll(panel.map(), (node) => node.props?.className === 'pg-constellation-node');
  for (const [i, [, expected]] of cases.entries()) assert.equal(text(panel.f.find(cards[i], (node) => node.type === 'time')), expected);
});

test('[review-134] a rerun with only a creation timestamp shows Created in the task list and detail', async (t) => {
  const now = new Date(2026, 10, 28, 13, 42).getTime();
  const createdAt = new Date(2026, 10, 27, 13, 38).toISOString();
  t.mock.method(Date, 'now', () => now);
  const { f, map, inspector } = await codexSidebarFixture(t, undefined, {
    browser: { localStorage: { getItem: () => 'en' } },
    taskRows: [{ childId: 'rerun', label: 'Rerun fixture', state: 'running', createdAt }],
  });
  const button = f.find(map(), (node) => node.type === 'button' && text(node).includes('Rerun fixture'));
  const readTime = (tree) => f.find(tree, (node) => node.type === 'time' && node.props.dateTime === createdAt);
  assert.equal(text(readTime(button)), 'Created Yesterday 13:38');
  button.props.onClick();
  assert.equal(text(readTime(inspector())), 'Created Yesterday 13:38');
});

test('Instrument navigation exposes only the implemented primary tabs', async (t) => {
  const { registrations, find, render } = await clientFixture(t);
  const tree = render(registrations.get('main').Component, {
    controllerSelection: {}, useControllerTarget: (select) => select(null),
    useWorkspaces: (select) => select({ phase: 'ready', items: [] }),
    useSessions: (select) => select({ ids: [], byId: {} }), renderSlot: () => null,
  });
  const nav = find(tree, (node) => node.props?.role === 'tablist');
  assert.deepEqual(findAll(nav, (node) => node.props?.role === 'tab').map(text), ['首页', '主控', '赛题', '提交', '出题 Beta']);
  assert.doesNotMatch(text(nav), /赛事/);
});

test('controller groups use platform and challenge ids while retaining every child and result', async (t) => {
  const challenge = { baseUrl: 'https://one.example.test/api', id: 'challenge-a', title: 'Same title' };
  const rows = [
    { childId: 'first', label: 'First agent', provider: 'dsh', mode: 'continuable', state: 'ended', challenge, liveEnd: { stopReason: 'completed', lastAssistantMessage: [{ type: 'text', text: 'First result' }] } },
    { childId: 'second', label: 'Second agent', provider: 'codex', mode: 'external', state: 'settled', challenge, terminalText: 'Second result', noticeStopReason: 'error', noticeIsHistorical: true },
    { childId: 'different-id', label: 'Different id', state: 'unknown', challenge: { ...challenge, id: 'challenge-b' } },
    { childId: 'different-platform', label: 'Different platform', state: 'unknown', challenge: { ...challenge, baseUrl: 'https://two.example.test/api' } },
    { childId: 'legacy', label: 'Legacy task', state: 'settled', terminalText: 'Legacy result' },
    { childId: 'maintenance', label: 'Maintenance task', category: 'maintenance', state: 'settled', terminalText: 'Maintenance result' },
  ];
  const opened = [];
  const panel = await codexSidebarFixture(t, undefined, { taskRows: rows });
  const { f } = panel;
  Object.assign(panel.props, { openTask: async (address) => opened.push(address),
    dispatchChallenge: () => assert.fail('dispatched work'), run: () => assert.fail('ran a task command'), submission: () => assert.fail('submitted') });
  const groups = findAll(panel.map(), (node) => node.props?.className === 'pg-collaboration-group pg-constellation-branch');
  const ids = (tree) => findAll(tree, (node) => node.props?.['data-child-id']).map((node) => node.props['data-child-id']);
  assert.deepEqual(groups.map(ids), [['first', 'second'], ['different-id'], ['different-platform']]);
  assert.deepEqual(ids(panel.map()).sort(), rows.map((row) => row.childId).sort());
  assert.match(groups[0].props['aria-label'], /Same title.*challenge-a.*one.example.test/);
  assert.match(groups[1].props['aria-label'], /challenge-b/);
  assert.match(groups[2].props['aria-label'], /two.example.test/);
  const maintenance = f.find(panel.map(), (node) => node.type === 'details');
  assert.match(text(maintenance), /后台维护.*1.*Maintenance task/);
  assert.ok(!maintenance.props.open);
  const sources = (tree) => findAll(tree, (node) => node.props?.['data-evidence']).map((node) => node.props['data-evidence']);
  assert.deepEqual(groups.map(sources), [['host', 'report'], ['none'], ['none']]);
  assert.match(text(panel.selectTask('first')), /First result/);
  assert.doesNotMatch(text(panel.inspector()), /Second result/);
  await buttonLabeled(f, panel.inspector(), '打开子智能体对话').props.onClick();
  assert.deepEqual(opened, [{ parentSessionId: 'controller', childSessionId: 'first', mode: 'continuable' }]);
  for (const [id, result] of [['second', 'Second result'], ['legacy', 'Legacy result'], ['maintenance', 'Maintenance result']]) {
    assert.ok(text(panel.selectTask(id)).includes(result));
    assert.equal(buttonLabeled(f, panel.inspector(), '打开子智能体对话'), undefined);
    assert.equal(findAll(panel.inspector(), (node) => node.props?.['data-child-id']).length, 0);
  }
});

test('workspace selection hides old controller tasks immediately and ignores a late read', async (t) => {
  const f = await clientFixture(t);
  const Main = f.registrations.get('main').Component;
  const cleanups = [];
  t.after(() => cleanups.forEach((cleanup) => cleanup?.()));
  let finishOldRead;
  let oldReads = 0;
  const rows = (id) => [{ childId: id, label: id, state: 'settled', terminalText: `${id} result`, challenge: { baseUrl: 'https://one.example.test/api', id: 'same-challenge', title: 'Same title' } }];
  const props = { controllerSelection: { view: 'controller', workspaceId: 'one' }, useControllerTarget: (select) => select(null),
    useWorkspaces: (select) => select({ phase: 'ready', items: [{ workspaceId: 'one', title: 'One' }, { workspaceId: 'two', title: 'Two' }] }),
    useSessions: (select) => select({ ids: [], byId: {} }), inspectController: async ({ workspaceId }) => ({ kind: 'existing', sessionId: `controller-${workspaceId}` }),
    openControllerChat: async () => {}, renderSlot: () => null,
    controllerTasks: async ({ workspaceId }) => {
      if (workspaceId === 'one' && ++oldReads === 2) return new Promise((resolve) => { finishOldRead = resolve; });
      return { kind: 'ready', rows: rows(`${workspaceId}-task`) };
    } };
  const render = () => controllerTree(f, Main, props);
  render(); f.effects.splice(0).forEach((effect) => cleanups.push(effect())); await settle();
  render(); f.effects.splice(0).filter((effect) => effect.deps?.[2] === props.controllerTasks).forEach((effect) => cleanups.push(effect())); await settle();
  f.find(render(), (node) => node.props?.className === 'pg-collaboration-telemetry').props.onClick();
  assert.match(text(render()), /one-task/);
  f.find(render(), (node) => node.props?.className === 'pg-constellation-node' && node.props['data-child-id'] === 'one-task').props.onClick();
  assert.match(text(render()), /one-task result/);
  f.find(render(), (node) => node.type === 'button' && node.props['aria-label'] === '刷新任务').props.onClick();
  f.effects.length = 0;
  render(); f.effects.splice(0).filter((effect) => effect.deps?.[2] === props.controllerTasks).forEach((effect) => cleanups.push(effect()));
  assert.equal(typeof finishOldRead, 'function');
  assert.match(text(render()), /one-task result/);
  assert.ok(f.find(render(), (node) => node.type === 'button' && text(node) === '关闭详情'), 'refresh keeps the current detail open while reading');
  await f.find(render(), (node) => node.props?.['aria-label'] === '工作区').props.onChange({ target: { value: 'two' } });
  assert.doesNotMatch(text(render()), /one-task/);
  finishOldRead({ kind: 'ready', rows: rows('one-task') });
  await settle();
  assert.doesNotMatch(text(render()), /one-task/);
  f.effects.length = 0;
  render(); f.effects.splice(0).filter((effect) => effect.deps?.length === 2 && effect.deps[0] === 'two').forEach((effect) => cleanups.push(effect())); await settle();
  f.effects.length = 0;
  render(); f.effects.splice(0).filter((effect) => effect.deps?.[2] === props.controllerTasks).forEach((effect) => cleanups.push(effect())); await settle();
  f.find(render(), (node) => node.props?.className === 'pg-collaboration-telemetry').props.onClick();
  assert.match(text(render()), /two-task/);
  assert.doesNotMatch(text(render()), /one-task/);
});

test('[tasks-rail] guides an empty user to the catalog', async (t) => {
  const { sidebar } = await codexSidebarFixture(t, undefined, { taskRows: [] });
  assert.match(text(sidebar()), /浏览赛题/);
});

test('[tasks-rail] offers an inspection retry when the controller lookup fails', async (t) => {
  let checks = 0;
  const { f, sidebar, render, runEffects } = await codexSidebarFixture(t, undefined, {
    inspectController: async () => { checks += 1; throw new Error('Fixture controller lookup failed'); },
  });
  assert.doesNotMatch(text(sidebar()), /从这里开始|浏览赛题/);
  const retry = buttonLabeled(f, sidebar(), '重试');
  assert.ok(retry);
  retry.props.onClick();
  render(); runEffects(); await settle();
  assert.equal(checks, 2);
});

test('[tasks-rail] explains when the controller is archived or blocked', async (t) => {
  const cases = [
    [{ kind: 'existing', sessionId: 'archived-controller', archived: true }, /主控对话已归档/],
    [{ kind: 'blocked', reason: 'Fixture controller is blocked' }, /Fixture controller is blocked/],
  ];
  for (const [inspection, message] of cases) {
    const { sidebar } = await codexSidebarFixture(t, undefined, { inspectController: async () => inspection });
    assert.match(text(sidebar()), message);
    assert.doesNotMatch(text(sidebar()), /从这里开始|浏览赛题/);
  }
});

test('[tasks-rail] waits for the controller inspection before showing first-use guidance', async (t) => {
  let settleInspection;
  const result = new Promise((resolve) => { settleInspection = resolve; });
  const { sidebar } = await codexSidebarFixture(t, undefined, { inspectController: () => result });
  assert.match(text(sidebar()), /正在核对主控对话/);
  assert.doesNotMatch(text(sidebar()), /从这里开始|浏览赛题/);
  settleInspection({ kind: 'absent' });
  await settle();
  assert.match(text(sidebar()), /浏览赛题/);
});

test('[tasks-rail] summarizes each challenge and names the unassociated group', async (t) => {
  const challenge = { id: 'fixture-rail', title: 'Measurement exercise', baseUrl: 'https://example.test' };
  const rows = [{ childId: 'a', state: 'running', challenge }, { childId: 'b', state: 'settled', terminalText: 'result', challenge },
    { childId: 'c', state: 'unknown' }];
  const { map, f } = await codexSidebarFixture(t, undefined, { taskRows: rows });
  assert.equal(text(f.find(map(), (node) => node.props?.className === 'pg-collaboration-hub')), 'HUB 工作区主控 1 并发执行中');
  assert.equal(findAll(map(), (node) => node.props?.['data-child-id']).length, 3);
  assert.match(text(map()), /未关联赛题.*状态未知/);
  f.find(map(), (node) => node.props?.['data-filter'] === 'running').props.onClick();
  assert.equal(f.find(map(), (node) => node.type === 'section' && node.props?.className === 'pg-collaboration-group pg-constellation-branch').props.hidden, false);
  assert.doesNotMatch(text(map()), /未关联赛题/);
  assert.match(f.find(map(), (node) => node.type === 'section' && node.props?.className === 'pg-collaboration-group pg-constellation-branch')
    .props['aria-label'], /fixture-rail/);
  assert.equal(findAll(map(), (node) => node.props?.['data-child-id']).length, 2);
});

test('[tasks-rail] the hub totals linked and unassociated workers when no work is running', async (t) => {
  const challenge = { id: 'fixture-rail', title: 'Measurement exercise', baseUrl: 'https://example.test' };
  const { map, f } = await codexSidebarFixture(t, undefined, { taskRows: [
    { childId: 'linked', state: 'ended', challenge }, { childId: 'unlinked', state: 'unknown' },
  ] });
  assert.equal(text(f.find(map(), (node) => node.props?.className === 'pg-collaboration-hub')), 'HUB 工作区主控 2 个执行单元');
  assert.match(text(map()), /Challenge|fixture-rail/);
});

test('[controller-poll] unchanged projection errors wait for a child change or explicit retry', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval', 'Date'], now: Date.UTC(2026, 10, 29, 12) });
  let childState = 'running';
  let projectionState = 'error';
  const f = await codexSidebarFixture(t, undefined, { taskRows: () => [
    { childId: railSession, mode: 'continuable', challenge: railChallenge, state: childState },
  ] });
  let reads = 0;
  const values = { workingDirectory: '/workspace', playgroundTask: {
    task: { challengeId: railChallenge.id, baseUrl: railBase }, submission: railQuota,
  } };
  Object.assign(f.props, { useSessionAccess: () => true,
    useSessions: (select) => select({ ids: [], byId: {}, projectionsBySession: {
      [railSession]: { state: projectionState, ...(projectionState === 'ready' && { values }) },
    } }),
    refreshProjections: async () => {
      if (++reads === 2) throw Error('unavailable');
      if (reads === 3) projectionState = 'ready';
    } });
  const reader = () => f.f.find(f.render(), (node) => node.type?.name === 'RailProjectionReader');
  const view = renderWithEffects(f.f, reader(), (node, props) => f.f.render(node.type, { ...node.props, ...props }));
  const update = async (ms = 0) => {
    if (ms) await f.notifyTasks();
    f.f.render(f.f.registrations.get('main').Component, f.props);
    const tree = view.update(reader().props);
    await settle();
    return tree;
  };
  await update();
  projectionState = 'loading';
  await update();
  projectionState = 'error';
  for (let poll = 0; poll < 3; poll++) {
    await update(4000);
    assert.match(text(f.sidebar()), /详情暂时无法读取/);
    // Sampling the parent notice must not replay its already-owned setup effects.
    f.f.effects.length = 0;
  }
  assert.equal(reads, 1, 'a resolved read with a persistent DSH error stays quiet');
  childState = 'ended';
  await update(4000);
  assert.equal(reads, 2);
  for (let poll = 0; poll < 3; poll++) await update(4000);
  assert.equal(reads, 2, 'a rejected read also stays quiet');
  f.f.find(f.sidebar(), (node) => node.props?.['aria-label'] === '刷新任务').props.onClick();
  await update();
  assert.equal(reads, 3);
  const attention = f.f.find(f.sidebar(), (node) => node.type?.name === 'ControllerAttention');
  assert.equal(attention.props.tasks[0].state.submission.requestId, railQuota.requestId);
  assert.equal(reader(), undefined);
  view.unmount();
});

test('[controller-poll] only the visible controller polls; cold library tabs use native child addresses', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval', 'Date'], now: Date.UTC(2026, 10, 30, 12) });
  const page = fakeDocument(t);
  const f = await clientFixture(t);
  const Main = f.registrations.get('main').Component;
  let reads = 0;
  let activePanelId = 'playground';
  const rows = [{ childId: 'child', mode: 'continuable', state: 'running', challenge: railChallenge },
    { childId: 'maintenance', mode: 'continuable', state: 'settled', category: 'maintenance' }];
  const maintenance = { id: 'maintenance', parentId: 'controller', projectionValues: review146Ready(undefined).values };
  const child = { id: 'child', parentId: 'controller', projectionValues: review146Ready(undefined).values };
  const props = { controllerSelection: { view: 'home', workspaceId: 'ws', showTasks: true }, useControllerTarget: (select) => select(null),
    usePanelInfo: (select) => select({ activePanelId }),
    useWorkspaces: (select) => select({ phase: 'ready', items: [{ workspaceId: 'ws', title: 'Fixture workspace' }] }),
    useSessions: (select) => select({ ids: ['controller'], byId: { child, maintenance, controller: { id: 'controller', projectionValues: {
      subagentCatalog: [{ id: 'child', mode: 'continuable' }, { id: 'maintenance', mode: 'continuable' }],
      playgroundController: { workspaceId: 'ws', sessionId: 'controller', taskChallenges: { child: railChallenge } },
    } } } }), renderSlot: (name, data) => ({ type: 'slot', props: { name, data } }), openControllerChat: async () => {},
    inspectController: async () => ({ kind: 'existing', sessionId: 'controller' }),
    controllerTasks: async () => { reads++; return { kind: 'ready', rows }; } };
  const view = renderWithEffects(f, { type: Main, props }, (element, next) => f.render(element.type, { ...element.props, ...next }));
  const step = async (ms = 0) => { t.mock.timers.tick(ms); await settle(); view.update({}); await settle(); };
  const minute = async () => { for (let i = 0; i < 15; i++) await step(4000); };
  const tab = async (label) => {
    f.find(view.update({}), (node) => node.props?.role === 'tab' && text(node) === label).props.onClick();
    await step();
  };
  const home = () => f.find(view.update({}), (node) => node.type?.name === 'HomePanel');
  await step();
  await step();
  assert.equal(home().props.taskRows, undefined);
  assert.deepEqual(home().props.controllerRows, [{ childId: 'child', challenge: railChallenge, state: 'unknown' }]);
  assert.doesNotMatch(text(view.update({})), /主控任务状态未知|主控任务 · 缓存/);
  await minute();
  assert.equal(reads, 0, 'cold Home reads no controller tasks');
  const address = { parentSessionId: 'controller', childSessionId: 'child', mode: 'continuable' };
  for (const label of ['提交', '赛题', '出题 Beta', '首页']) {
    await tab(label);
    if (label === '提交' || label === '赛题') {
      const section = label === '提交' ? 'submissions' : 'catalog';
      const slot = f.find(view.update({}), (node) => node.props?.data?.section === section);
      assert.deepEqual(slot.props.data.controllerTaskAddresses.get('child'), address);
      assert.equal(slot.props.data.controllerTaskAddresses.has('maintenance'), false);
      if (section === 'submissions') {
        const library = f.registrations.get('playground.library');
        const rendered = f.render(library.Component, { ...library.definition.inject(), ...props, ...slot.props.data });
        const submit = f.find(rendered, (node) => node.type?.name === 'SubmitPage');
        assert.equal(submit.props.selected, 'child');
        assert.deepEqual(submit.props.taskSessions.map((session) => session.id), ['child']);
      }
    }
    assert.doesNotMatch(text(view.update({})), /刷新主控任务/);
    await minute();
    page.setVisibility('hidden');
    page.setVisibility('visible');
    await step();
    assert.equal(reads, 0, label);
  }
  await tab('主控');
  assert.equal(reads, 1, 'entry reads immediately');
  await step(3999);
  assert.equal(reads, 1, 'the fallback waits four seconds');
  await step(1);
  assert.equal(reads, 2, 'without a session feed the visible controller polls every four seconds');
  await minute();
  assert.equal(reads, 17, 'the fallback keeps reading while the controller is visible');
  page.setVisibility('hidden');
  await minute();
  assert.equal(reads, 17);
  page.setVisibility('visible');
  await step();
  assert.equal(reads, 18);
  activePanelId = 'another-panel';
  await step();
  await minute();
  assert.equal(reads, 18);
  activePanelId = 'playground';
  await step();
  assert.equal(reads, 19);
  f.find(view.update({}), (node) => node.props?.className === 'pg-controller-connection').props.onClick();
  await step();
  await minute();
  assert.equal(reads, 19, 'settings has no background reads');
  view.unmount();

  props.controllerSelection.view = 'submissions';
  await step();
  await step();
  const submit = f.find(view.update({}), (node) => node.props?.data?.section === 'submissions');
  assert.deepEqual(submit.props.data.controllerTaskAddresses.get('child'),
    { parentSessionId: 'controller', childSessionId: 'child', mode: 'continuable' });
  assert.equal(submit.props.data.controllerTaskAddresses.has('maintenance'), false);
  assert.equal(reads, 19, 'a remounted Submit needs no controller task read');
  view.unmount();
});

test('[controller-poll] Submissions sees newly linked native tasks after caching controller rows', async (t) => {
  const f = await clientFixture(t);
  const Main = f.registrations.get('main').Component;
  const byId = { controller: { id: 'controller', projectionValues: {} } };
  const children = [];
  const taskChallenges = {};
  const projectionsBySession = {};
  let ids = ['controller'];
  byId.controller.projectionValues = { subagentCatalog: children,
    playgroundController: { workspaceId: 'ws', sessionId: 'controller', taskChallenges } };
  const addChild = (id, { linked = true, member = true } = {}) => {
    byId[id] = { id, parentId: 'controller', projectionValues: review146Ready(undefined).values };
    if (member) children.push({ id, mode: 'continuable' });
    if (linked) taskChallenges[id] = railChallenge;
  };
  addChild('cached', { linked: false });
  addChild('maintenance');
  let reads = 0;
  const props = { controllerSelection: { view: 'controller', workspaceId: 'ws' }, useControllerTarget: (select) => select(null),
    useWorkspaces: (select) => select({ phase: 'ready', items: [{ workspaceId: 'ws' }] }),
    useSessions: (select) => select({ ids, byId, projectionsBySession }), renderSlot: (name, data) => ({ type: 'slot', props: { name, data } }),
    openControllerChat: async () => {}, inspectController: async () => ({ kind: 'existing', sessionId: 'controller' }),
    controllerTasks: async () => {
      reads++;
      return { kind: 'ready', rows: [{ childId: 'cached', mode: 'continuable' },
        { childId: 'maintenance', mode: 'continuable', category: 'maintenance', challenge: railChallenge }] };
    } };
  const view = renderWithEffects(f, { type: Main, props }, (element, next) => f.render(element.type, { ...element.props, ...next }));
  t.after(view.unmount);
  view.update({});
  await settle();
  view.update({});
  await settle();
  f.find(view.update({}), (node) => node.props?.role === 'tab' && text(node) === '提交').props.onClick();
  const submissions = () => f.find(view.update({}), (node) => node.props?.data?.section === 'submissions').props.data;
  assert.deepEqual([...submissions().controllerTaskAddresses.keys()], ['cached']);
  assert.equal(reads, 1);
  taskChallenges.cached = railChallenge;
  projectionsBySession.cached = { state: 'idle', values: byId.cached.projectionValues };
  assert.deepEqual([...submissions().controllerTaskAddresses.keys()], ['cached'], 'the native feed still has the classified, linked task');

  addChild('newly-linked');
  addChild('unclassified', { linked: false });
  addChild('non-member', { member: false });
  byId['newly-linked'].retainedBy = { mainView: 1 };
  byId['newly-linked'].projectionValues.playgroundTask.receipt = { attemptId: 101 };
  ids = [...ids, 'newly-linked'];
  const data = submissions();
  const library = f.registrations.get('playground.library');
  const submit = (slot) => f.find(f.render(library.Component, { ...library.definition.inject(), ...props, ...slot }),
    (node) => node.type?.name === 'SubmitPage').props;
  assert.deepEqual(submit(data).taskSessions.map(({ id }) => id).sort(), ['cached', 'newly-linked']);
  assert.deepEqual(data.controllerTaskAddresses.get('newly-linked'),
    { parentSessionId: 'controller', childSessionId: 'newly-linked', mode: 'continuable' });
  submit(data).select('newly-linked');

  ids = ['controller'];
  const child = byId['newly-linked'];
  byId[child.id] = { ...child, retainedBy: {}, running: true };
  for (const state of ['idle', 'loading', 'ready']) {
    projectionsBySession[child.id] = { state, values: child.projectionValues };
    const running = submit(submissions());
    assert.equal(running.selected, child.id);
    assert.deepEqual(running.taskSessions.map(({ id }) => id).sort(), ['cached', 'newly-linked']);
    const runningChild = running.taskSessions.find(({ id }) => id === child.id);
    assert.equal(runningChild.running, true);
    assert.equal(runningChild.projectionValues.playgroundTask.receipt.attemptId, 101);
  }
  assert.equal(reads, 1, 'native linking refreshed Submissions while the controller feed stayed inactive');
});

test('[controller-poll] DSH projection changes drive visible reads and changes during a request coalesce', async (t) => {
  const page = fakeDocument(t);
  const feed = projectionFeedFixture(t);
  feed.apply({ type: 'projection', sessionId: 'controller', key: 'subagentCatalog', value: [{ id: 'child' }], seq: 1 });
  const f = await clientFixture(t, { sessions: { list: feed.list } });
  f.installEffects?.();
  const Main = f.registrations.get('main').Component;
  const actions = f.registrations.get('main').definition.inject();
  let reads = 0;
  const pending = [];
  const props = { ...actions, controllerSelection: { view: 'controller', workspaceId: 'ws', showTasks: true },
    useSessions: (select) => select({ ids: [], byId: {} }),
    useControllerTarget: (select) => select(null),
    usePanelInfo: (select) => select({ activePanelId: 'playground' }), renderSlot: () => null,
    useWorkspaces: (select) => select({ phase: 'ready', items: [{ workspaceId: 'ws' }] }),
    openControllerChat: async () => {}, inspectController: async () => ({ kind: 'existing', sessionId: 'controller' }),
    controllerTasks: () => {
      reads++;
      const result = deferred();
      pending.push(result);
      return result.promise;
    } };
  const view = renderWithEffects(f, { type: Main, props }, (element, next) => f.render(element.type, { ...element.props, ...next }));
  view.update({});
  await settle();
  view.update({});
  assert.equal(reads, 1, 'entry reads immediately after inspection');
  feed.apply({ type: 'projection', sessionId: 'unrelated', key: 'playgroundTask', value: { attemptIds: [500] }, seq: 1 });
  await settle();
  assert.equal(reads, 1, 'an unrelated session does not consume another Host read');
  feed.apply({ type: 'projection', sessionId: 'child', key: 'playgroundTask', value: {}, seq: 1 });
  feed.apply({ type: 'projection', sessionId: 'child', key: 'playgroundTask', value: { attemptIds: [321] }, seq: 2 });
  await settle();
  assert.equal(reads, 1, 'burst events remain one request');
  pending.shift().resolve({ kind: 'ready', rows: [] });
  await settle();
  assert.equal(reads, 2, 'a change during the request schedules exactly one following read');
  pending.shift().resolve({ kind: 'ready', rows: [] });
  await settle();
  page.setVisibility('hidden');
  feed.apply({ type: 'projection', sessionId: 'child', key: 'playgroundTask', value: { attemptIds: [321, 322] }, seq: 3 });
  await settle();
  assert.equal(reads, 2, 'a hidden tab consumes no Host read');
  page.setVisibility('visible');
  view.update({});
  assert.equal(reads, 3, 'restoring visibility consolidates the pending work');
  pending.shift().resolve({ kind: 'ready', rows: [] });
  await settle();
  view.unmount();
  f.disposeEffects();
  feed.apply({ type: 'projection', sessionId: 'child', key: 'playgroundTask', value: { attemptIds: [321, 322, 323] }, seq: 4 });
  await settle();
  assert.equal(reads, 3, 'unmount unsubscribes projection changes');
});

test('[controller-poll] an idle projection follows start and end, including a newly recorded attempt ID', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval', 'Date'], now: Date.UTC(2026, 10, 29, 12) });
  let state = 'unknown';
  let stopReason;
  let attemptIds = [];
  let hostReads = 0;
  const feed = projectionFeedFixture();
  const f = await clientFixture(t, { sessions: { list: feed.list } });
  f.installEffects();
  const Main = f.registrations.get('main').Component;
  const props = { ...f.registrations.get('main').definition.inject(),
    controllerSelection: { view: 'controller', workspaceId: 'ws', showTasks: true },
    useControllerTarget: (select) => select(null), usePanelInfo: (select) => select({ activePanelId: 'playground' }),
    useWorkspaces: (select) => select({ phase: 'ready', items: [{ workspaceId: 'ws' }] }),
    useSessions: (select) => {
      const { projectionsBySession } = feed.list.getSnapshot();
      const projection = projectionsBySession[railSession];
      return select({ ids: [], byId: {}, projectionsBySession: {
        [railSession]: projection?.values.playgroundTask ? projection : { state: 'idle' },
      } });
    },
    renderSlot: () => null, openControllerChat: async () => {},
    inspectController: async () => ({ kind: 'existing', sessionId: 'controller' }),
    useSessionAccess: () => true,
    controllerTasks: async () => {
      hostReads++;
      return { kind: 'ready', rows: [{
        childId: railSession, mode: 'continuable', state, attemptCount: attemptIds.length,
        challenge: railChallenge, ...(stopReason && { liveEnd: { stopReason } }),
      }] };
    } };
  const view = renderWithEffects(f, { type: Main, props }, (element, next) => controllerTree(f, element.type, { ...element.props, ...next }));
  let reads = 0;
  Object.assign(props, {
    refreshProjections: async () => {
      reads++;
      if (state === 'ended') {
        feed.apply({ type: 'projection', sessionId: railSession, key: 'workingDirectory', value: '/workspace', seq: 1 });
        feed.apply({ type: 'projection', sessionId: railSession, key: 'playgroundTask',
          value: { ...review146Ready(undefined).values.playgroundTask, attemptIds }, seq: attemptIds.length });
      }
    } });
  const reader = () => f.find(view.update({}), (node) => node.type?.name === 'RailProjectionReader');
  let readerView;
  const renderReader = async () => {
    await settle();
    const next = reader();
    if (!next && readerView) { readerView.unmount(); readerView = undefined; }
    if (next && !readerView) readerView = renderWithEffects(f, next, (node, updated) => f.render(node.type, { ...node.props, ...updated }));
    if (next) readerView.update(next.props);
    await settle();
  };
  view.update({});
  await settle();
  await renderReader();
  t.mock.timers.tick(60_000);
  await renderReader();
  assert.equal(hostReads, 1, 'one initial Host read and no extra reads in an idle minute');
  assert.equal(reads, 1, 'no additional child reads in one idle minute');
  state = 'running';
  feed.apply({ type: 'projection', sessionId: railSession, key: 'subagentTiming', value: { settledMs: 0, active: { since: 1, through: 1 } }, seq: 1 });
  await renderReader();
  assert.equal(reads, 2);
  assert.match(text(view.update({})), /运行中|正在跑/);
  state = 'ended';
  stopReason = 'error';
  attemptIds = [321];
  feed.apply({ type: 'projection', sessionId: railSession, key: 'subagentTiming', value: { settledMs: 100, lastTurnCompleted: true }, seq: 2 });
  await renderReader();
  assert.equal(reads, 3);
  const attention = f.find(view.update({}), (node) => node.type?.name === 'ControllerAttention');
  assert.equal(attention.props.failures[0].row.childId, railSession);
  assert.deepEqual(attention.props.tasks[0].state.attemptIds, [321]);
  assert.equal(reader(), undefined);
  attemptIds = [321, 322];
  feed.apply({ type: 'projection', sessionId: railSession, key: 'playgroundTask',
    value: { ...review146Ready(undefined).values.playgroundTask, attemptIds }, seq: 2 });
  await renderReader();
  const next = f.find(view.update({}), (node) => node.type?.name === 'ControllerAttention');
  assert.deepEqual(next.props.tasks[0].state.attemptIds, [321, 322], 'the new ID arrives without another lifecycle change');
  assert.equal(reader(), undefined);
  assert.equal(reads, 3, 'the already-pushed projection does not need an extra read');
  view.unmount();
  f.disposeEffects();
});

test('[controller-poll] ignores subagentTiming.active.through churn and rate-limits event bursts to the 4s window', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval', 'Date'], now: Date.UTC(2026, 10, 30, 12) });
  const f = await codexSidebarFixture(t, undefined, { taskRows: () => [
    { childId: railSession, mode: 'continuable', challenge: railChallenge, state: 'running' },
  ] });
  let reads = 0;
  const original = f.props.controllerTasks;
  f.props.controllerTasks = async (...args) => { reads += 1; return original(...args); };
  const makeSnapshot = (through, outline) => ({
    phase: 'ready',
    byId: {
      'controller-1': { id: 'controller-1', workspaceId: 'ws', projectionValues: { subagentCatalog: [{ id: railSession }] } },
      [railSession]: { id: railSession, running: true, updatedAt: '2026-11-30T12:00:00Z' },
    },
    projectionsBySession: {
      [railSession]: { state: 'ready', values: {
        subagentTiming: { settledMs: 0, active: { since: 1000, through } },
        turnOutline: outline,
      } },
    },
  });
  f.props.controllerTaskChanges.set(makeSnapshot(1000, 'step-0'));
  f.props.taskRetry = 1;
  f.render();
  f.runEffects((effect) => effect.deps?.[2] === f.props.controllerTasks);
  await settle();
  const baseline = reads;
  assert.equal(baseline, 1);

  // 50 active.through heartbeat updates should trigger zero extra scans
  for (let i = 1; i <= 50; i += 1) {
    f.props.controllerTaskChanges.set(makeSnapshot(1000 + i * 100, 'step-0'));
    await settle();
  }
  assert.equal(reads, baseline, 'active.through updates must not trigger rescans');

  // 50 real turnOutline updates inside one 4s window coalesce to 1 immediate scan + 1 trailing scan at 4s
  for (let i = 1; i <= 50; i += 1) {
    f.props.controllerTaskChanges.set(makeSnapshot(6000 + i * 100, `step-${i}`));
    await settle();
  }
  assert.equal(reads, baseline + 1, 'burst notifications within 4s must be rate-limited');
  t.mock.timers.tick(4000);
  await settle();
  assert.equal(reads, baseline + 2, 'coalesced dirty updates flush once at the 4s tick');
});

test('[B27] ControllerSessionContent prefills pending score-analysis draft and falls back to a copy bar when blocked', async (t) => {
  const f = await clientFixture(t);
  const ControllerSessionContent = f.registrations.get('playground.controller.content').Component;
  const initialized = [];
  const results = [];
  const props = {
    sessionId: 'controller-1',
    expectedId: 'controller-1',
    phase: 'active',
    hero: false,
    renderFactorySlot: () => null,
    initializeDraft: (id, prompt) => { initialized.push([id, prompt]); return 'applied'; },
    pendingDraft: { id: 1, workspaceId: 'ws', prompt: 'Analyze #21', fallback: false },
    onPendingDraftResult: (id, result) => results.push([id, result]),
    onDismissPendingDraft: () => {},
  };
  const view = renderWithEffects(f, { type: ControllerSessionContent, props }, (node, extra) => f.render(node.type, { ...node.props, ...extra }));
  t.after(() => view.unmount());
  view.update();
  assert.deepEqual(initialized, [['controller-1', 'Analyze #21']]);
  assert.deepEqual(results, [[1, 'applied']]);

  // Settling or non-chat stages must NOT fire initializeDraft prematurely.
  const settledCalls = [];
  const gatedView = renderWithEffects(f, {
    type: ControllerSessionContent,
    props: { ...props, phase: 'settling', initializeDraft: (id, prompt) => { settledCalls.push([id, prompt]); return 'applied'; } },
  }, (node, extra) => f.render(node.type, { ...node.props, ...extra }));
  t.after(() => gatedView.unmount());
  gatedView.update();
  assert.deepEqual(settledCalls, []);
  gatedView.update({ phase: 'active', stage: 'map' });
  assert.deepEqual(settledCalls, []);

  // Returning 'stale' or 'blocked' reports the failure cleanly and reveals the wrapping copy fallback on clipboard error.
  const blockedResults = [];
  const blockedView = renderWithEffects(f, {
    type: ControllerSessionContent,
    props: {
      ...props,
      initializeDraft: () => 'stale',
      pendingDraft: { id: 3, workspaceId: 'ws', prompt: 'Analyze #23', fallback: false },
      onPendingDraftResult: (id, result) => blockedResults.push([id, result]),
    },
  }, (node, extra) => f.render(node.type, { ...node.props, ...extra }));
  t.after(() => blockedView.unmount());
  blockedView.update();
  assert.deepEqual(blockedResults, [[3, 'stale']]);

  let dismissed = false;
  const originalClipboard = navigator.clipboard;
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText: async () => { throw new Error('denied'); } },
  });
  t.after(() => Object.defineProperty(navigator, 'clipboard', { configurable: true, value: originalClipboard }));
  const fallbackTree = view.update({
    ...props,
    initializeDraft: () => 'blocked',
    pendingDraft: { id: 2, workspaceId: 'ws', prompt: 'Analyze #22 full prompt', fallback: true },
    onDismissPendingDraft: () => { dismissed = true; },
  });
  assert.match(text(fallbackTree), /分析指令已就绪/);
  const copyBtn = buttonLabeled(f, fallbackTree, '复制提示词');
  assert.ok(copyBtn);
  await copyBtn.props.onClick();
  const revealedTree = view.update({
    ...props,
    initializeDraft: () => 'blocked',
    pendingDraft: { id: 2, workspaceId: 'ws', prompt: 'Analyze #22 full prompt', fallback: true },
    onDismissPendingDraft: () => { dismissed = true; },
  });
  const revealedNotice = f.find(revealedTree, (node) => node.props?.['data-revealed'] === 'true');
  assert.ok(revealedNotice, 'clipboard failure expands prompt with data-revealed=true');
  assert.match(text(revealedNotice), /Analyze #22 full prompt/);
  assert.ok(buttonLabeled(f, revealedNotice, '请选中复制'));
  f.find(revealedNotice, (node) => node.props?.['aria-label'] === '关闭提示').props.onClick();
  assert.equal(dismissed, true);
});

test('[M1] ControllerSwitcher hides unused blank drafts, omits duplicate subtitles, renders zero blank banner, and offers archived recovery', async (t) => {
  for (const [language, draftLabel, newLabel] of [
    ['zh', '新主控', '新建主控'],
    ['en', 'New controller', 'New controller'],
  ]) await t.test(language, async (t) => {
    const storage = new Map([['dsh-playground.ui-language', language]]);
    const openCalls = [];
    let currentInspection = {
      kind: 'existing',
      sessionId: 'controller',
      archived: false,
      blank: true,
      controllers: [
        { sessionId: 'ctrl-1', index: 1, archived: false, blank: false, title: 'Playground 主控 · One' },
        { sessionId: 'controller', index: 2, archived: false, blank: true, title: 'Playground 主控 #2 · One' },
      ],
    };
    const panel = await codexSidebarFixture(t, undefined, {
      browser: {
        localStorage: {
          getItem: (key) => storage.has(key) ? storage.get(key) : null,
          setItem: (key, value) => storage.set(key, String(value)),
        },
      },
      inspectController: async () => currentInspection,
    });
    panel.props.openController = async (input) => {
      openCalls.push(input);
      if (input.createNew) {
        currentInspection = { ...currentInspection, sessionId: 'controller', blank: true };
        return { kind: 'opened', sessionId: 'controller', created: false, blank: true };
      }
      const target = input.preferredSessionId || 'ctrl-1';
      currentInspection = { ...currentInspection, sessionId: target, blank: target === 'controller' };
      return { kind: 'opened', sessionId: target, created: false, blank: target === 'controller' };
    };
    const { f } = panel;

    // Blank controller renders ZERO top notice banner (native composer already exposes model/preset).
    assert.equal(f.find(panel.stage(), (n) => n.props?.['data-blank-controller-notice'] === 'true'), undefined);

    const switcher = () => {
      const slot = f.find(panel.render(), (n) => n.props?.name === 'playground.controller.session');
      return f.expand(slot.props.data.switcher, ['ControllerSwitcher'], 'm1-switcher');
    };
    const trigger = f.find(switcher(), (n) => n.props?.className === 'pg-controller-switcher-btn');
    assert.equal(trigger.props['aria-haspopup'], 'menu');
    assert.ok(text(trigger).includes(draftLabel), `${language} active draft trigger shows ${draftLabel}`);
    trigger.props.onClick();
    const menu = f.find(switcher(), (n) => n.props?.role === 'menu');
    assert.ok(menu);
    // Zero duplicate default subtitles ("Playground 主控 · One").
    assert.doesNotMatch(text(menu), /Playground 主控/);
    const items = findAll(menu, (n) => n.props?.role === 'menuitemradio');
    assert.equal(items.length, 2, 'active blank draft is shown alongside persisted controller');
    assert.equal(items[1].props['aria-checked'], true);
    const createDisabled = f.find(menu, (n) => n.props?.className === 'pg-controller-switcher-new');
    assert.equal(createDisabled.props.disabled, true, 'duplicate creation disabled while already in draft');

    // Switching away to ctrl-1 automatically hides the unused blank draft from the menu.
    await items[0].props.onClick();
    await settle();
    assert.ok(openCalls.some((c) => c.preferredSessionId === 'ctrl-1' && c.expectedSessionId === 'ctrl-1' && c.createIfMissing === false));
    assert.equal(JSON.parse(storage.get('playground.controller.activeByWorkspace')).ws, 'ctrl-1');

    // Reopen menu: heading does not wrap the switcher button, blank draft disappeared, and New controller is enabled.
    const stageHeader = f.find(panel.stage(), (n) => n.props?.className === 'pg-controller-chat-head');
    assert.equal(f.find(stageHeader, (n) => n.type === 'h2' && Boolean(f.find(n, (c) => c.type === 'button'))), undefined);
    f.find(switcher(), (n) => n.props?.className === 'pg-controller-switcher-btn').props.onClick();
    const menuAfterSwitch = f.find(switcher(), (n) => n.props?.role === 'menu');
    const itemsAfterSwitch = findAll(menuAfterSwitch, (n) => n.props?.role === 'menuitemradio');
    assert.equal(itemsAfterSwitch.length, 1, 'unused blank draft vanishes automatically after switching away');
    const createBtn = buttonLabeled(f, menuAfterSwitch, newLabel);
    assert.ok(createBtn);
    assert.equal(createBtn.props.disabled, false);
    await createBtn.props.onClick();
    await settle();
    assert.ok(openCalls.some((c) => c.createNew === true));
  });

  // Archived controller state offers + 新建主控 recovery button calling createNew: true.
  const archivedOpenCalls = [];
  const f = await clientFixture(t);
  const cleanups = [];
  t.after(() => cleanups.forEach((fn) => fn?.()));
  const Main = f.registrations.get('main').Component;
  const props = {
    controllerSelection: { view: 'controller', workspaceId: 'one' },
    useControllerTarget: (fn) => fn(null),
    useWorkspaces: (fn) => fn({ phase: 'ready', items: [{ workspaceId: 'one', title: 'One' }] }),
    useSessions: (fn) => fn({ ids: [], byId: {} }),
    inspectController: async () => ({
      kind: 'existing', sessionId: 'old-archived', archived: true, blank: false,
      controllers: [{ sessionId: 'old-archived', index: 1, archived: true, blank: false }],
    }),
    openController: async (input) => {
      archivedOpenCalls.push(input);
      return { kind: 'opened', sessionId: 'fresh-ctrl', created: true, blank: true };
    },
    openControllerChat: async () => {},
    controllerTasks: async () => ({ kind: 'ready', rows: [] }),
    renderSlot: (name, data) => ({ type: 'slot', props: { name, data, children: [] } }),
  };
  let tree = f.render(Main, props);
  f.effects.splice(0).forEach((effect) => cleanups.push(effect()));
  await settle();
  tree = f.render(Main, props);
  const recoverBtn = buttonLabeled(f, tree, '+ 新建主控');
  assert.ok(recoverBtn, 'archived state renders + 新建主控 recovery button');
  await recoverBtn.props.onClick();
  await settle();
  assert.ok(archivedOpenCalls.some((c) => c.createNew === true));
});

test('[A8] stale open/switchController/createNewController/onPromote promises never overwrite state after switching workspaces', async (t) => {
  const f = await clientFixture(t);
  const Main = f.registrations.get('main').Component;
  const pendingOpen = deferred();
  const pendingPromote = deferred();
  const openedChats = [];

  const selection = { view: 'controller', workspaceId: 'ws-a' };
  const props = {
    ...f.registrations.get('main').definition.inject(),
    controllerSelection: selection,
    useControllerTarget: (fn) => fn(null),
    useWorkspaces: (fn) => fn({
      phase: 'ready',
      items: [
        { workspaceId: 'ws-a', title: 'WS A', path: '/ws-a', sessionIds: [] },
        { workspaceId: 'ws-b', title: 'WS B', path: '/ws-b', sessionIds: ['ctrl-b'] },
      ],
      archivedSessionIds: [],
    }),
    useSessions: (fn) => fn({ ids: [], byId: {}, projectionsBySession: {} }),
    inspectController: async ({ workspaceId }) => (workspaceId === 'ws-b'
      ? { kind: 'existing', sessionId: 'ctrl-b', archived: false, blank: false, controllers: [{ sessionId: 'ctrl-b', index: 1, archived: false, blank: false }] }
      : { kind: 'absent', controllers: [] }),
    openController: async ({ workspaceId }) => {
      if (workspaceId === 'ws-a') return pendingOpen.promise;
      return { kind: 'opened', sessionId: 'ctrl-b', created: false, blank: false };
    },
    promoteController: async () => pendingPromote.promise,
    openControllerChat: async (sessionId) => { openedChats.push(sessionId); },
    controllerTasks: async () => ({ kind: 'ready', rows: [] }),
    renderSlot: (name, data) => ({ type: 'slot', props: { name, data, children: [] } }),
  };

  const mounted = renderWithEffects(f, { type: Main, props }, (node, extra) => f.render(node.type, { ...node.props, ...extra }));
  t.after(() => mounted.unmount());
  mounted.update();
  await settle();
  let tree = mounted.update();

  // Start open() in ws-a, then immediately switch workspace to ws-b before ws-a resolves.
  const openRun = buttonLabeled(f, tree, '创建主控对话').props.onClick();
  tree = mounted.update();
  f.find(tree, (n) => n.type === 'select').props.onChange({ target: { value: 'ws-b' } });
  mounted.update();
  await settle();
  tree = mounted.update();
  assert.equal(selection.workspaceId, 'ws-b');
  assert.equal(selection.sessionId, 'ctrl-b');

  // Now stale ws-a open() resolves: it MUST NOT call openControllerChat('stale-a') or overwrite ws-b's sessionId!
  pendingOpen.resolve({ kind: 'opened', sessionId: 'stale-a', created: true, blank: true });
  await openRun;
  await settle();
  assert.equal(openedChats.includes('stale-a'), false, 'stale open() must not hijack active chat');
  assert.equal(selection.sessionId, 'ctrl-b', 'stale open() must not overwrite ws-b selection');

  // Switch back to ws-a and verify onPromote is also guarded against workspace change.
  f.find(mounted.update(), (n) => n.type === 'select').props.onChange({ target: { value: 'ws-a' } });
  mounted.update();
  await settle();
  tree = mounted.update();
  const slot = f.find(tree, (n) => n.props?.name === 'playground.controller.session');
  assert.equal(typeof slot.props.data.onPromote, 'function');
  const promoteRun = slot.props.data.onPromote('promoted-a');
  f.find(mounted.update(), (n) => n.type === 'select').props.onChange({ target: { value: 'ws-b' } });
  mounted.update();
  await settle();
  pendingPromote.resolve({ kind: 'opened', sessionId: 'promoted-a' });
  await promoteRun;
  await settle();
  assert.equal(openedChats.includes('promoted-a'), false, 'stale onPromote() must not hijack active chat');
  assert.equal(selection.sessionId, 'ctrl-b', 'stale onPromote() must not overwrite ws-b selection');
});

async function flush(mounted) {
  mounted.update();
  await settle();
  return mounted.update();
}

test('[B3] explicit controllerTarget carries requested sessionId across inspection and reports unavailable targets instead of snapping back to A', async (t) => {
  const f = await clientFixture(t);
  const Main = f.registrations.get('main').Component;

  let target = null;
  const inspected = [];
  const openedChats = [];
  const selection = { view: 'controller', workspaceId: 'ws-1', sessionId: 'ctrl-a' };
  let inspectImpl = async ({ workspaceId, preferredSessionId }) => {
    inspected.push({ workspaceId, preferredSessionId });
    if (workspaceId === 'ws-1') {
      const id = preferredSessionId === 'ctrl-b' ? 'ctrl-b' : 'ctrl-a';
      return {
        kind: 'existing',
        sessionId: id,
        archived: false,
        blank: false,
        controllers: [
          { sessionId: 'ctrl-a', index: 1, archived: false, blank: false },
          { sessionId: 'ctrl-b', index: 2, archived: false, blank: false },
        ],
      };
    }
    return {
      kind: 'existing',
      sessionId: preferredSessionId === 'ctrl-w2-b' ? 'ctrl-w2-b' : 'ctrl-w2-a',
      archived: false,
      blank: false,
      controllers: [
        { sessionId: 'ctrl-w2-a', index: 1, archived: false, blank: false },
        { sessionId: 'ctrl-w2-b', index: 2, archived: false, blank: false },
      ],
    };
  };

  const props = {
    ...f.registrations.get('main').definition.inject(),
    controllerSelection: selection,
    useControllerTarget: (fn) => fn(target),
    clearControllerTarget: (seen) => { if (target === seen) target = null; },
    useWorkspaces: (fn) => fn({
      phase: 'ready',
      items: [
        { workspaceId: 'ws-1', title: 'WS 1', path: '/ws-1', sessionIds: ['ctrl-a', 'ctrl-b'] },
        { workspaceId: 'ws-2', title: 'WS 2', path: '/ws-2', sessionIds: ['ctrl-w2-a', 'ctrl-w2-b'] },
      ],
      archivedSessionIds: [],
    }),
    useSessions: (fn) => fn({ ids: [], byId: {}, projectionsBySession: {} }),
    openController: async ({ preferredSessionId }) => ({ kind: 'opened', sessionId: preferredSessionId, blank: false }),
    inspectController: (input, signal) => inspectImpl(input, signal),
    openControllerChat: async (sessionId) => { openedChats.push(sessionId); },
    controllerTasks: async () => ({ kind: 'ready', rows: [] }),
    renderSlot: (name, data) => ({ type: 'slot', props: { name, data, children: [] } }),
  };

  const mounted = renderWithEffects(f, { type: Main, props }, (node, extra) => f.render(node.type, { ...node.props, ...extra }));
  t.after(() => mounted.unmount());

  await flush(mounted);
  assert.equal(selection.sessionId, 'ctrl-a');
  const pendingInspection = deferred();
  const inspectNormally = inspectImpl;
  inspectImpl = () => pendingInspection.promise;
  target = { workspaceId: 'ws-1', sessionId: 'ctrl-b' };
  mounted.update();
  const switching = mounted.update();
  const slot = f.find(switching, (n) => n.props?.name === 'playground.controller.session');
  await slot.props.data.switcher.props.onSelect('ctrl-b');
  assert.equal(selection.sessionId, 'ctrl-b');
  pendingInspection.resolve(await inspectNormally({ workspaceId: 'ws-1', preferredSessionId: 'ctrl-a' }));
  await flush(mounted);
  assert.equal(selection.sessionId, 'ctrl-b');
  assert.equal(openedChats.at(-1), 'ctrl-b');
  inspectImpl = inspectNormally;
  target = { workspaceId: 'ws-1', sessionId: 'ctrl-a' };
  await flush(mounted);
  await flush(mounted);


  // 1. Same-workspace explicit target ctrl-b opens ctrl-b without snapping back to ctrl-a.
  target = { workspaceId: 'ws-1', sessionId: 'ctrl-b' };
  await flush(mounted);
  await flush(mounted);
  assert.equal(inspected.at(-1).preferredSessionId, 'ctrl-b');
  assert.equal(openedChats.at(-1), 'ctrl-b');
  assert.equal(selection.sessionId, 'ctrl-b');

  // 2. Cross-workspace explicit target ctrl-w2-b preserves ctrl-w2-b across selectWorkspace().
  target = { workspaceId: 'ws-2', sessionId: 'ctrl-w2-b' };
  await flush(mounted);
  await flush(mounted);
  assert.deepEqual(inspected.at(-1), { workspaceId: 'ws-2', preferredSessionId: 'ctrl-w2-b' });
  assert.equal(openedChats.at(-1), 'ctrl-w2-b');
  assert.equal(selection.workspaceId, 'ws-2');
  assert.equal(selection.sessionId, 'ctrl-w2-b');

  // 3. Explicit target that is unavailable/archived reports an error instead of silently opening ctrl-w2-a.
  const chatsBefore = openedChats.length;
  inspectImpl = async ({ workspaceId, preferredSessionId }) => {
    inspected.push({ workspaceId, preferredSessionId });
    return {
      kind: 'existing',
      sessionId: 'ctrl-w2-a',
      archived: false,
      blank: false,
      controllers: [
        { sessionId: 'ctrl-w2-a', index: 1, archived: false, blank: false },
        { sessionId: 'ctrl-w2-archived', index: 2, archived: true, blank: false },
      ],
    };
  };
  target = { workspaceId: 'ws-2', sessionId: 'ctrl-w2-archived' };
  await flush(mounted);
  const treeAfter = await flush(mounted);
  assert.equal(openedChats.length, chatsBefore, 'unavailable/archived target must not snap back to ctrl-w2-a');
  assert.match(text(treeAfter), /已归档/);

  target = { workspaceId: 'ws-2', sessionId: 'missing' };
  await flush(mounted);
  const unavailable = await flush(mounted);
  assert.equal(selection.sessionId, '');
  f.find(unavailable, (n) => n.props?.role === 'tab' && text(n) === '首页').props.onClick();
  const home = f.find(mounted.update(), (n) => n.type?.name === 'HomePanel');
  assert.equal(home.props.controllerId, '');
  assert.equal(home.props.inspection.sessionId, '');
  assert.ok(!home.props.handoff.direct, 'fallback controller cannot receive direct handoff');
  assert.equal(home.props.inspection.controllers.length, 2);
  assert.equal(openedChats.length, chatsBefore);
});

test('[B3][A8] same-workspace explicit controllerTarget invalidates an in-flight controller mutation and clears busy', async (t) => {
  const f = await clientFixture(t);
  const Main = f.registrations.get('main').Component;
  const pendingCreate = deferred();
  let target = null;
  const openedChats = [];
  const selection = { view: 'controller', workspaceId: 'ws-1', sessionId: 'ctrl-a' };
  const props = {
    ...f.registrations.get('main').definition.inject(),
    controllerSelection: selection,
    useControllerTarget: (fn) => fn(target),
    clearControllerTarget: (seen) => { if (target === seen) target = null; },
    useWorkspaces: (fn) => fn({
      phase: 'ready',
      items: [{ workspaceId: 'ws-1', title: 'WS 1', path: '/ws-1', sessionIds: ['ctrl-a', 'ctrl-b'] }],
      archivedSessionIds: [],
    }),
    useSessions: (fn) => fn({ ids: [], byId: {}, projectionsBySession: {} }),
    inspectController: async ({ preferredSessionId }) => ({
      kind: 'existing',
      sessionId: preferredSessionId === 'ctrl-b' ? 'ctrl-b' : 'ctrl-a',
      archived: false,
      blank: false,
      controllers: [
        { sessionId: 'ctrl-a', index: 1, archived: false, blank: false },
        { sessionId: 'ctrl-b', index: 2, archived: false, blank: false },
      ],
    }),
    openController: async ({ createNew }) => (createNew ? pendingCreate.promise : { kind: 'opened', sessionId: 'ctrl-a', blank: false }),
    openControllerChat: async (sessionId) => { openedChats.push(sessionId); },
    controllerTasks: async () => ({ kind: 'ready', rows: [] }),
    renderSlot: (name, data) => ({ type: 'slot', props: { name, data, children: [] } }),
  };

  const mounted = renderWithEffects(f, { type: Main, props }, (node, extra) => f.render(node.type, { ...node.props, ...extra }));
  t.after(() => mounted.unmount());

  let tree = await flush(mounted);
  assert.equal(selection.sessionId, 'ctrl-a');

  // Start createNewController() in ws-1 (in-flight).
  const slot = f.find(tree, (n) => n.props?.name === 'playground.controller.session');
  const switcher = slot.props.data.switcher;
  const createRun = switcher.props.onCreate();
  tree = mounted.update();
  assert.equal(f.find(tree, (n) => n.props?.name === 'playground.controller.session').props.data.switcher.props.busy, true);

  // Explicit controllerTarget for ctrl-b in the SAME workspace arrives while createNewController is pending.
  target = { workspaceId: 'ws-1', sessionId: 'ctrl-b' };
  await flush(mounted);
  tree = await flush(mounted);
  assert.equal(selection.sessionId, 'ctrl-b');
  assert.equal(openedChats.at(-1), 'ctrl-b');
  assert.equal(f.find(tree, (n) => n.props?.name === 'playground.controller.session').props.data.switcher.props.busy, false);

  // Now the superseded createNewController resolves: it MUST NOT overwrite ctrl-b!
  pendingCreate.resolve({ kind: 'opened', sessionId: 'ctrl-stale-new', created: true, blank: true });
  await createRun;
  await settle();
  assert.equal(openedChats.includes('ctrl-stale-new'), false, 'same-workspace controllerTarget must invalidate prior mutation');
  assert.equal(selection.sessionId, 'ctrl-b');
});

test('[G1] credential repair in the same Settings session immediately clears stale diagnostics auth failure', async (t) => {
  // Freeze Date.now() to prove monotonic revisions beat equal timestamps.
  t.mock.method(Date, 'now', () => 1700000000000);
  const f = await clientFixture(t);
  const Main = f.registrations.get('main').Component;
  const selection = { view: 'settings', workspaceId: 'ws-1' };
  const props = {
    ...f.registrations.get('main').definition.inject(),
    controllerSelection: selection,
    useControllerTarget: (fn) => fn(null),
    useWorkspaces: (fn) => fn({ phase: 'ready', items: [{ workspaceId: 'ws-1', title: 'Lab 1' }, { workspaceId: 'ws-2', title: 'Lab 2' }] }),
    useSessions: (fn) => fn({ ids: [], byId: {} }),
    inspectController: async () => ({ kind: 'existing', sessionId: 'c1', codex: 'registered' }),
    query: async (input) => {
      if (input.action === 'diagnostics') {
        return {
          ok: true,
          hostVersion: '0.2.2-rc.5',
          hostCompatible: true,
          hostMinimum: '>=0.2.1-rc.5',
          cliVersion: '0.1.48',
          cliStatus: 'runnable',
          auth: { authenticated: false, reason: 'rejected' },
        };
      }
      return { ok: true };
    },
    renderSlot: () => null,
  };

  const renderMain = () => f.render(Main, props);
  const renderSettingsDiag = () => {
    const mainTree = renderMain();
    const settingsEl = f.find(mainTree, (n) => n.type?.name === 'SettingsPage');
    const settingsTree = f.render(settingsEl.type, settingsEl.props);
    const diagEl = f.find(settingsTree, (n) => n.type?.name === 'DiagnosticsPanel');
    return {
      mainTree,
      diagTree: f.expand(f.render(diagEl.type, diagEl.props), ['EnvironmentHealthList']),
    };
  };

  // Start from a settled rejected auth state (as in a real Settings session), then run diagnostics.
  const authPanel = f.find(renderMain(), (n) => n.type?.name === 'AuthStatusPanel');
  authPanel.props.onStatusChange('unauthenticated', null, 'https://play.bohrium.com', undefined, 'rejected', null);
  const initial = renderSettingsDiag();
  await f.find(initial.diagTree, (n) => n.type === 'button' && text(n) === '检测环境').props.onClick();
  const afterDiag = renderSettingsDiag();
  assert.equal(f.find(afterDiag.diagTree, (n) => n.props?.['data-check'] === 'account').props['data-status'], 'fail');
  assert.match(text(afterDiag.diagTree), /凭据失效/);

  // AuthStatusPanel starts checking after user saves a repaired token -> must clear '凭据失效' immediately.
  authPanel.props.onStatusChange('checking');
  const whileChecking = renderSettingsDiag();
  assert.equal(f.find(whileChecking.diagTree, (n) => n.props?.['data-check'] === 'account').props['data-status'], 'checking');
  assert.doesNotMatch(text(whileChecking.diagTree), /凭据失效/);

  // AuthStatusPanel settles as authenticated -> must immediately show Ready without remount or another diagnostics click.
  authPanel.props.onStatusChange('authenticated', { id: 'u1', name: 'Alice' }, 'https://play.bohrium.com', undefined, '', { status: 'aligned' });
  const repaired = renderSettingsDiag();
  assert.equal(f.find(repaired.diagTree, (n) => n.props?.['data-check'] === 'account').props['data-status'], 'pass');
  assert.doesNotMatch(text(repaired.diagTree), /凭据失效/);
  assert.match(text(repaired.diagTree), /已一致/);
});

test('[G1] failed diagnostics re-check persists when switching between Home and Settings and never duplicates health CSS', async (t) => {
  const f = await clientFixture(t);
  const Main = f.registrations.get('main').Component;
  const selection = { view: 'settings', workspaceId: 'ws-1' };
  let shouldFail = false;
  const props = {
    ...f.registrations.get('main').definition.inject(),
    controllerSelection: selection,
    useControllerTarget: (fn) => fn(null),
    useWorkspaces: (fn) => fn({ phase: 'ready', items: [{ workspaceId: 'ws-1', title: 'Lab 1' }, { workspaceId: 'ws-2', title: 'Lab 2' }] }),
    useSessions: (fn) => fn({ ids: [], byId: {} }),
    inspectController: async () => ({ kind: 'existing', sessionId: 'c1', codex: 'registered' }),
    query: async (input) => {
      if (input.action === 'diagnostics') {
        if (shouldFail) return { ok: false, error: 'failed' };
        return {
          ok: true,
          hostVersion: '0.2.2-rc.5',
          hostCompatible: true,
          hostMinimum: '>=0.2.1-rc.5',
          cliVersion: '0.1.48',
          cliStatus: 'runnable',
          cliObservedAt: 100,
        };
      }
      return { ok: true, sections: {} };
    },
    renderSlot: () => null,
  };

  const styleText = (node) => (node?.props?.children || []).flat(Infinity).join('');
  const renderMain = () => f.render(Main, props);
  const renderSettingsDiag = () => {
    const settingsEl = f.find(renderMain(), (n) => n.type?.name === 'SettingsPage');
    const settingsTree = f.render(settingsEl.type, settingsEl.props);
    // Verify healthCheckCss is mounted once in ControllerPanel, NOT duplicated in SettingsPage.
    const settingsStyle = f.find(settingsTree, (n) => n.type === 'style');
    assert.equal(styleText(settingsStyle).includes('.pg-home-work-health'), false);
    const diagEl = f.find(settingsTree, (n) => n.type?.name === 'DiagnosticsPanel');
    return f.expand(f.render(diagEl.type, diagEl.props), ['EnvironmentHealthList']);
  };

  const mainStyle = f.find(renderMain(), (n) => n.type === 'style');
  assert.ok(styleText(mainStyle).includes('.pg-home-work-health'), 'ControllerPanel mounts healthCheckCss once');

  // 1. Succeed on Settings with CLI 0.1.48.
  await f.find(renderSettingsDiag(), (n) => n.type === 'button' && text(n) === '检测环境').props.onClick();
  assert.match(text(renderSettingsDiag()), /可运行 · 0\.1\.48/);
  assert.equal(selection.cliResult.version, '0.1.48');

  // 2. Diagnostics RPC transport/host failure preserves previously verified CLI 0.1.48 and reports transport failure instead of misleading CLI reinstall copy.
  shouldFail = true;
  await f.find(renderSettingsDiag(), (n) => n.type === 'button' && text(n) === '重新体检').props.onClick();
  const afterFailSettings = renderSettingsDiag();
  assert.equal(selection.cliResult.status, 'runnable');
  assert.equal(selection.cliResult.version, '0.1.48');
  assert.equal(f.find(afterFailSettings, (n) => n.props?.['data-check'] === 'cli').props['data-status'], 'pass');
  assert.match(text(afterFailSettings), /可运行 · 0\.1\.48/);
  assert.match(text(afterFailSettings), /环境体检通信失败/);
  assert.doesNotMatch(text(afterFailSettings), /无法运行本机 Playground CLI/);
  assert.doesNotMatch(text(afterFailSettings), /复制安装命令/);

  // 3. Switch to Home -> My work readiness persists BOTH the transport failure notice and the preserved CLI 0.1.48 result.
  f.find(renderMain(), (n) => n.type?.name === 'SettingsPage').props.onBack();
  const homeEl = f.find(renderMain(), (n) => n.type?.name === 'HomePanel');
  const homeTree = f.render(homeEl.type, homeEl.props);
  const homeStyle = f.find(homeTree, (n) => n.type === 'style');
  assert.equal(styleText(homeStyle).includes('.pg-home-work-health'), false, 'HomePanel must not duplicate healthCheckCss');
  assert.equal(f.find(homeTree, (n) => n.type?.name === 'HomeHealthStrip'), undefined, 'no separate top Home health banner');
  const workCard = f.find(homeTree, (n) => n.props?.className === 'pg-home-work');
  const homeCliRow = f.find(workCard, (n) => n.props?.['data-check'] === 'cli');
  assert.equal(homeCliRow.props['data-status'], 'pass');
  assert.equal(homeCliRow.props['data-compact'], 'true');
  assert.equal(f.find(workCard, (n) => n.props?.['data-health-error'] === 'transport')?.props.role, 'status');
  assert.match(text(homeCliRow), /0\.1\.48/);
  assert.match(f.find(homeCliRow, (n) => n.props?.className === 'pg-home-step-main').props.title, /可运行 · 0\.1\.48/);
  assert.match(text(workCard), /环境体检通信失败/);
  assert.doesNotMatch(text(workCard), /无法运行本机 Playground CLI/);
});

test('[B14] thrown diagnostics RPC error preserves standalone verified CLI result and clears on subsequent success, while genuine host-reported CLI failure still warns', async (t) => {
  const f = await clientFixture(t);
  const Main = f.registrations.get('main').Component;
  const selection = { view: 'settings', workspaceId: 'ws-1' };
  let diagMode = 'throw';
  const props = {
    ...f.registrations.get('main').definition.inject(),
    controllerSelection: selection,
    useControllerTarget: (fn) => fn(null),
    useWorkspaces: (fn) => fn({ phase: 'ready', items: [{ workspaceId: 'ws-1', title: 'Lab 1' }] }),
    useSessions: (fn) => fn({ ids: [], byId: {} }),
    inspectController: async () => ({ kind: 'existing', sessionId: 'c1', codex: 'registered' }),
    query: async (input) => {
      if (input.action === 'cli_version') {
        return { status: 'runnable', version: '0.1.55', observedAt: 100 };
      }
      if (input.action === 'diagnostics') {
        if (diagMode === 'throw') throw new Error('RPC transport disconnected');
        if (diagMode === 'cli_broken') {
          return {
            ok: true,
            hostVersion: '0.2.2-rc.5',
            hostCompatible: true,
            hostMinimum: '>=0.2.1-rc.5',
            cliVersion: 'unknown',
            cliStatus: 'failed',
            cliObservedAt: 200,
          };
        }
        return {
          ok: true,
          hostVersion: '0.2.2-rc.5',
          hostCompatible: true,
          hostMinimum: '>=0.2.1-rc.5',
          cliVersion: '0.1.55',
          cliStatus: 'runnable',
          cliObservedAt: 150,
        };
      }
      return { ok: true, sections: {} };
    },
    renderSlot: () => null,
  };

  const renderSettings = () => {
    const settingsEl = f.find(f.render(Main, props), (n) => n.type?.name === 'SettingsPage');
    const settingsTree = f.render(settingsEl.type, settingsEl.props);
    const diagEl = f.find(settingsTree, (n) => n.type?.name === 'DiagnosticsPanel');
    const cliEl = f.find(settingsTree, (n) => n.type?.name === 'CliSettings');
    return {
      diagTree: f.expand(f.render(diagEl.type, diagEl.props), ['EnvironmentHealthList']),
      cliTree: f.render(cliEl.type, cliEl.props),
    };
  };

  // 1. Standalone CLI check verifies 0.1.55 first.
  await f.find(renderSettings().cliTree, (n) => n.type === 'button' && text(n) === '检测本机 CLI').props.onClick();
  assert.equal(selection.cliResult.version, '0.1.55');

  // 2. Diagnostics RPC throws a transport error: CLI 0.1.55 must remain intact in both panels and selection.cliResult.
  await f.find(renderSettings().diagTree, (n) => n.type === 'button' && text(n) === '检测环境').props.onClick();
  const afterThrow = renderSettings();
  assert.equal(selection.cliResult.status, 'runnable');
  assert.equal(selection.cliResult.version, '0.1.55');
  assert.match(text(afterThrow.cliTree), /可运行.*0\.1\.55/);
  assert.match(text(afterThrow.diagTree), /可运行 · 0\.1\.55/);
  assert.match(text(afterThrow.diagTree), /环境体检通信失败/);
  assert.doesNotMatch(text(afterThrow.diagTree), /无法运行本机 Playground CLI/);

  // 3. Subsequent diagnostics success clears the transport error notice.
  diagMode = 'ok';
  await f.find(renderSettings().diagTree, (n) => n.type === 'button' && text(n) === '重新体检').props.onClick();
  const afterRecover = renderSettings();
  assert.doesNotMatch(text(afterRecover.diagTree), /环境体检通信失败/);
  assert.match(text(afterRecover.diagTree), /可运行 · 0\.1\.55/);

  // 4. A genuine host-reported CLI execution failure (ok: true, cliStatus: 'failed') DOES warn properly.
  diagMode = 'cli_broken';
  await f.find(renderSettings().diagTree, (n) => n.type === 'button' && text(n) === '重新体检').props.onClick();
  const afterRealCliFail = renderSettings();
  assert.equal(f.find(afterRealCliFail.diagTree, (n) => n.props?.['data-check'] === 'cli').props['data-status'], 'warn');
  assert.match(text(afterRealCliFail.diagTree), /无法运行本机 Playground CLI/);
  assert.doesNotMatch(text(afterRealCliFail.diagTree), /环境体检通信失败/);
});

test('[B14] switching accounts or workspaces resets failed diagnostics snapshot and preserved CLI pass without leaking across contexts', async (t) => {
  const f = await clientFixture(t);
  const Main = f.registrations.get('main').Component;
  const selection = { view: 'settings', workspaceId: 'ws-1' };
  let shouldFail = false;
  const props = {
    ...f.registrations.get('main').definition.inject(),
    controllerSelection: selection,
    useControllerTarget: (fn) => fn(null),
    useWorkspaces: (fn) => fn({
      phase: 'ready',
      items: [
        { workspaceId: 'ws-1', title: 'Lab 1' },
        { workspaceId: 'ws-2', title: 'Lab 2' },
      ],
    }),
    useSessions: (fn) => fn({ ids: [], byId: {} }),
    inspectController: async () => ({ kind: 'absent', codex: 'registered' }),
    query: async (input) => {
      if (input.action === 'diagnostics') {
        if (shouldFail) throw new Error('transport error');
        return {
          ok: true,
          hostVersion: '0.2.2-rc.5',
          hostCompatible: true,
          hostMinimum: '>=0.2.1-rc.5',
          cliVersion: '0.1.60',
          cliStatus: 'runnable',
          cliObservedAt: 100,
          credentialDrift: { status: 'aligned' },
          auth: { authenticated: true },
        };
      }
      return { ok: true, sections: {} };
    },
    renderSlot: () => null,
  };

  const renderMain = () => f.render(Main, props);
  const renderSettingsDiag = () => {
    const mainTree = renderMain();
    const settingsEl = f.find(mainTree, (n) => n.type?.name === 'SettingsPage');
    const settingsTree = f.render(settingsEl.type, settingsEl.props);
    const diagEl = f.find(settingsTree, (n) => n.type?.name === 'DiagnosticsPanel');
    return f.expand(f.render(diagEl.type, diagEl.props), ['EnvironmentHealthList']);
  };
  const authPanel = () => f.find(renderMain(), (n) => n.type?.name === 'AuthStatusPanel');

  // Establish initial account A in ws-1, verify CLI 0.1.60, then hit transient diagnostics transport failure.
  authPanel().props.onStatusChange('authenticated', { id: 'acc-a', name: 'Alice' }, 'https://play.bohrium.com', undefined, '', { status: 'aligned' });
  await f.find(renderSettingsDiag(), (n) => n.type === 'button' && text(n) === '检测环境').props.onClick();
  shouldFail = true;
  await f.find(renderSettingsDiag(), (n) => n.type === 'button' && text(n) === '重新体检').props.onClick();

  // Within the same account and workspace, verified CLI 0.1.60 is preserved alongside the transport notice.
  const sameContextFail = renderSettingsDiag();
  assert.equal(selection.cliResult?.version, '0.1.60');
  assert.equal(selection.diagnosticsResult?.checkFailed, true);
  assert.match(text(sameContextFail), /可运行 · 0\.1\.60/);
  assert.match(text(sameContextFail), /环境体检通信失败/);

  // 1. Account switch (acc-a -> acc-b) must reset both checkFailed and preserved CLI pass in Settings and Home.
  authPanel().props.onStatusChange('checking');
  authPanel().props.onStatusChange('authenticated', { id: 'acc-b', name: 'Bob' }, 'https://play.bohrium.com', undefined, '', { status: 'aligned' });
  assert.equal(selection.diagnosticsResult, null);
  assert.equal(selection.cliResult, undefined);
  const afterAccountSwitch = renderSettingsDiag();
  assert.doesNotMatch(text(afterAccountSwitch), /环境体检通信失败/);
  assert.doesNotMatch(text(afterAccountSwitch), /0\.1\.60/);
  assert.equal(f.find(afterAccountSwitch, (n) => n.props?.['data-check'] === 'cli').props['data-status'], 'optional');
  assert.ok(f.find(afterAccountSwitch, (n) => n.type === 'button' && text(n) === '检测环境'));

  // 2. Re-establish verified CLI + transport failure in ws-1, then switch workspace (ws-1 -> ws-2).
  shouldFail = false;
  await f.find(renderSettingsDiag(), (n) => n.type === 'button' && text(n) === '检测环境').props.onClick();
  shouldFail = true;
  await f.find(renderSettingsDiag(), (n) => n.type === 'button' && text(n) === '重新体检').props.onClick();
  assert.match(text(renderSettingsDiag()), /可运行 · 0\.1\.60/);
  assert.match(text(renderSettingsDiag()), /环境体检通信失败/);

  // Leave Settings to Home, switch workspace picker from ws-1 to ws-2: stale failed snapshot and 0.1.60 must clear!
  f.find(renderMain(), (n) => n.type?.name === 'SettingsPage').props.onBack();
  f.find(renderMain(), (n) => n.type === 'select' && n.props['aria-label'] === '工作区').props.onChange({ target: { value: 'ws-2' } });
  assert.equal(selection.diagnosticsResult, null);
  assert.equal(selection.cliResult, undefined);
  const homeEl = f.find(renderMain(), (n) => n.type?.name === 'HomePanel');
  const homeTree = f.render(homeEl.type, homeEl.props);
  const workCard = f.find(homeTree, (n) => n.props?.className === 'pg-home-work');
  assert.doesNotMatch(text(workCard), /环境体检通信失败/);
  assert.doesNotMatch(text(workCard), /0\.1\.60/);
  assert.equal(f.find(workCard, (n) => n.props?.['data-check'] === 'cli').props['data-status'], 'optional');
});

test('[B14] workspace reset clears stale cliUpdate, transient auth outage preserves verified CLI for same user, and base-only switch resets diagnostics', async (t) => {
  const f = await clientFixture(t);
  const Main = f.registrations.get('main').Component;
  const selection = { view: 'settings', workspaceId: 'ws-1' };
  const props = {
    ...f.registrations.get('main').definition.inject(),
    controllerSelection: selection,
    useControllerTarget: (fn) => fn(null),
    useWorkspaces: (fn) => fn({
      phase: 'ready',
      items: [
        { workspaceId: 'ws-1', title: 'Lab 1' },
        { workspaceId: 'ws-2', title: 'Lab 2' },
      ],
    }),
    useSessions: (fn) => fn({ ids: [], byId: {} }),
    inspectController: async () => ({ kind: 'absent', codex: 'registered' }),
    query: async (input) => {
      if (input.action === 'diagnostics') {
        return {
          ok: true,
          hostVersion: '0.2.2-rc.5',
          hostCompatible: true,
          hostMinimum: '>=0.2.1-rc.5',
          cliVersion: '0.1.58',
          cliStatus: 'runnable',
          cliObservedAt: 100,
          credentialDrift: { status: 'aligned' },
          auth: { authenticated: true },
        };
      }
      return { ok: true, sections: {} };
    },
    renderSlot: () => null,
  };

  const renderMain = () => f.render(Main, props);
  const renderSettingsDiag = () => {
    const settingsEl = f.find(renderMain(), (n) => n.type?.name === 'SettingsPage');
    const settingsTree = f.render(settingsEl.type, settingsEl.props);
    const diagEl = f.find(settingsTree, (n) => n.type?.name === 'DiagnosticsPanel');
    return f.expand(f.render(diagEl.type, diagEl.props), ['EnvironmentHealthList']);
  };
  const authPanel = () => f.find(renderMain(), (n) => n.type?.name === 'AuthStatusPanel');

  // Establish authenticated acc-a with a cliUpdate notice and verified CLI 0.1.58.
  const staleCliUpdate = { current: '0.1.58', latest: '0.1.62', observedAt: 90 };
  authPanel().props.onStatusChange('authenticated', { id: 'acc-a', name: 'Alice' }, 'https://alpha.example.test', staleCliUpdate, '', { status: 'aligned' });
  await f.find(renderSettingsDiag(), (n) => n.type === 'button' && text(n) === '检测环境').props.onClick();
  assert.equal(selection.cliResult?.version, '0.1.58');
  assert.equal(selection.cliUpdate?.current, '0.1.58');

  // 1. Transient auth outage (checking -> unavailable with blank user/baseUrl -> checking -> authenticated same user & base) MUST preserve verified CLI 0.1.58!
  authPanel().props.onStatusChange('checking');
  authPanel().props.onStatusChange('unavailable', undefined, undefined, undefined, 'network', undefined);
  assert.equal(selection.cliResult?.version, '0.1.58', 'transient auth outage must not wipe verified cliResult');
  assert.equal(selection.diagnosticsResult?.cliVersion, '0.1.58', 'transient auth outage must not wipe diagnosticsResult CLI');
  const duringOutage = renderSettingsDiag();
  assert.equal(f.find(duringOutage, (n) => n.props?.['data-check'] === 'cli').props['data-status'], 'pass');
  assert.equal(f.find(duringOutage, (n) => n.props?.['data-check'] === 'account').props['data-status'], 'warn');

  authPanel().props.onStatusChange('checking');
  authPanel().props.onStatusChange('authenticated', { id: 'acc-a', name: 'Alice' }, 'https://alpha.example.test', staleCliUpdate, '', { status: 'aligned' });
  assert.equal(selection.cliResult?.version, '0.1.58', 'recovering same user after outage keeps verified cliResult');
  const afterRecovery = renderSettingsDiag();
  assert.equal(f.find(afterRecovery, (n) => n.props?.['data-check'] === 'cli').props['data-status'], 'pass');
  assert.equal(f.find(afterRecovery, (n) => n.props?.['data-check'] === 'account').props['data-status'], 'pass');

  // 2. Base-only switch (same account acc-a, different baseUrl) MUST reset diagnostics, cliResult, and stale replayed cliUpdate.
  authPanel().props.onStatusChange('checking');
  authPanel().props.onStatusChange('authenticated', { id: 'acc-a', name: 'Alice' }, 'https://beta.example.test', staleCliUpdate, '', { status: 'aligned' });
  assert.equal(selection.diagnosticsResult, null);
  assert.equal(selection.cliResult, undefined);
  assert.equal(selection.cliUpdate, undefined);
  const afterBaseSwitch = renderSettingsDiag();
  assert.equal(f.find(afterBaseSwitch, (n) => n.props?.['data-check'] === 'cli').props['data-status'], 'optional');
  assert.doesNotMatch(text(afterBaseSwitch), /0\.1\.58/);

  // 2b. Repeated same-identity auth callback replaying the identical cached cliUpdate after base-only switch MUST stay ignored!
  authPanel().props.onStatusChange('authenticated', { id: 'acc-a', name: 'Alice' }, 'https://beta.example.test', { ...staleCliUpdate }, '', { status: 'aligned' });
  assert.equal(selection.cliUpdate, undefined);
  const afterBaseReplay = renderSettingsDiag();
  assert.equal(f.find(afterBaseReplay, (n) => n.props?.['data-check'] === 'cli').props['data-status'], 'optional');
  assert.doesNotMatch(text(afterBaseReplay), /0\.1\.58/);

  // 3. Fresh cliUpdate with a new observedAt IS accepted cleanly after the switch.
  const freshCliUpdate = { current: '0.1.58', latest: '0.1.63', observedAt: 120 };
  authPanel().props.onStatusChange('authenticated', { id: 'acc-a', name: 'Alice' }, 'https://beta.example.test', freshCliUpdate, '', { status: 'aligned' });
  assert.equal(selection.cliUpdate?.observedAt, 120);
  await f.find(renderSettingsDiag(), (n) => n.type === 'button' && text(n) === '检测环境').props.onClick();
  assert.equal(selection.cliResult?.version, '0.1.58');
  assert.equal(selection.cliUpdate?.current, '0.1.58');

  // 4. Switch workspace to ws-2: stale cliUpdate clears, AND repeated cached callbacks replaying freshCliUpdate stay ignored until a newer observedAt arrives.
  f.find(renderMain(), (n) => n.type?.name === 'SettingsPage').props.onBack();
  f.find(renderMain(), (n) => n.type === 'select' && n.props['aria-label'] === '工作区').props.onChange({ target: { value: 'ws-2' } });
  assert.equal(selection.diagnosticsResult, null);
  assert.equal(selection.cliResult, undefined);
  assert.equal(selection.cliUpdate, undefined);

  authPanel().props.onStatusChange('authenticated', { id: 'acc-a', name: 'Alice' }, 'https://beta.example.test', { ...freshCliUpdate }, '', { status: 'aligned' });
  assert.equal(selection.cliUpdate, undefined, 'replayed cached cliUpdate after workspace switch must remain ignored');
  const homeEl = f.find(renderMain(), (n) => n.type?.name === 'HomePanel');
  const homeTree = f.render(homeEl.type, homeEl.props);
  const workCard = f.find(homeTree, (n) => n.props?.className === 'pg-home-work');
  assert.equal(f.find(workCard, (n) => n.props?.['data-check'] === 'cli').props['data-status'], 'optional');
  assert.doesNotMatch(text(workCard), /0\.1\.58/);

  // 5. A genuinely new cliUpdate observation (new observedAt: 240) in ws-2 IS accepted cleanly.
  const newerCliUpdate = { current: '0.1.59', latest: '0.1.63', observedAt: 240 };
  authPanel().props.onStatusChange('authenticated', { id: 'acc-a', name: 'Alice' }, 'https://beta.example.test', newerCliUpdate, '', { status: 'aligned' });
  assert.equal(selection.cliUpdate?.observedAt, 240);
  assert.equal(selection.cliUpdate?.current, '0.1.59');
  const homeAfterFresh = f.render(f.find(renderMain(), (n) => n.type?.name === 'HomePanel').type, f.find(renderMain(), (n) => n.type?.name === 'HomePanel').props);
  const workAfterFresh = f.find(homeAfterFresh, (n) => n.props?.className === 'pg-home-work');
  assert.equal(f.find(workAfterFresh, (n) => n.props?.['data-check'] === 'cli').props['data-status'], 'pass');
  assert.match(text(workAfterFresh), /0\.1\.59/);
});

test('[G1] concurrent full diagnostics and standalone CLI checks never let an older observation overwrite a newer one', async (t) => {
  const f = await clientFixture(t);
  const Main = f.registrations.get('main').Component;
  const selection = { view: 'settings', workspaceId: 'ws-1' };
  const diagGate = deferred();
  const cliGate = deferred();
  const props = {
    ...f.registrations.get('main').definition.inject(),
    controllerSelection: selection,
    useControllerTarget: (fn) => fn(null),
    useWorkspaces: (fn) => fn({ phase: 'ready', items: [{ workspaceId: 'ws-1', title: 'Lab 1' }, { workspaceId: 'ws-2', title: 'Lab 2' }] }),
    useSessions: (fn) => fn({ ids: [], byId: {} }),
    query: async (input) => {
      if (input.action === 'diagnostics') return diagGate.promise;
      if (input.action === 'cli_version') return cliGate.promise;
      return { ok: true };
    },
    renderSlot: () => null,
  };

  const mounted = renderWithEffects(f, { type: Main, props }, (node) => f.render(node.type, node.props));
  t.after(() => mounted.unmount());
  const renderSettings = () => {
    const mainTree = mounted.update();
    const settingsEl = f.find(mainTree, (n) => n.type?.name === 'SettingsPage');
    const settingsTree = f.render(settingsEl.type, settingsEl.props);
    const diagEl = f.find(settingsTree, (n) => n.type?.name === 'DiagnosticsPanel');
    const cliEl = f.find(settingsTree, (n) => n.type?.name === 'CliSettings');
    return {
      diagTree: f.expand(f.render(diagEl.type, diagEl.props), ['EnvironmentHealthList']),
      cliTree: f.render(cliEl.type, cliEl.props),
    };
  };

  // Cold mount automatically starts full diagnostics (waiting on diagGate), then start & finish a newer standalone CLI check.
  renderSettings();
  const initial = renderSettings();
  assert.equal(f.find(initial.diagTree, (n) => n.type === 'button' && text(n) === '正在检测…').props.disabled, true);
  const cliRun = f.find(renderSettings().cliTree, (n) => n.type === 'button' && text(n) === '检测本机 CLI').props.onClick();

  cliGate.resolve({ status: 'runnable', version: '0.1.49', observedAt: 200 });
  await cliRun;
  assert.equal(selection.cliResult.version, '0.1.49');

  // Now the older full diagnostics check finishes with stale CLI 0.1.47 (observedAt 100): must NOT overwrite 0.1.49!
  diagGate.resolve({
    ok: true,
    hostVersion: '0.2.2-rc.5',
    hostCompatible: true,
    hostMinimum: '>=0.2.1-rc.5',
    cliVersion: '0.1.47',
    cliStatus: 'runnable',
    cliObservedAt: 100,
  });
  await settle();

  assert.equal(selection.cliResult.version, '0.1.49');
  assert.equal(selection.diagnosticsResult.cliVersion, '0.1.49');
  const settled = renderSettings();
  assert.match(text(settled.cliTree), /0\.1\.49/);
  assert.match(text(settled.diagTree), /可运行 · 0\.1\.49/);
  assert.doesNotMatch(text(settled.diagTree), /0\.1\.47/);

  // Reverse order: standalone CLI starts first, newer full diagnostics finishes (0.1.50), older standalone CLI settles last (0.1.46).
  const cliGate2 = deferred();
  const diagGate2 = deferred();
  props.query = async (input) => {
    if (input.action === 'diagnostics') return diagGate2.promise;
    if (input.action === 'cli_version') return cliGate2.promise;
    return { ok: true };
  };
  const beforeReverse = renderSettings();
  const cliRun2 = f.find(beforeReverse.cliTree, (n) => n.type === 'button' && text(n) === '检测本机 CLI').props.onClick();
  const diagRun2 = f.find(renderSettings().diagTree, (n) => n.type === 'button' && text(n) === '重新体检').props.onClick();
  diagGate2.resolve({
    ok: true,
    hostVersion: '0.2.2-rc.5',
    hostCompatible: true,
    hostMinimum: '>=0.2.1-rc.5',
    cliVersion: '0.1.50',
    cliStatus: 'runnable',
    cliObservedAt: 300,
  });
  await diagRun2;
  cliGate2.resolve({ status: 'runnable', version: '0.1.46', observedAt: 50 });
  await cliRun2;
  assert.equal(selection.cliResult.version, '0.1.50');
  assert.equal(selection.diagnosticsResult.cliVersion, '0.1.50');
});

test('[G1] Settings Choose workspace focuses workspacePicker after leaving Settings and suppresses opener restoration', async (t) => {
  const f = await clientFixture(t);
  const Main = f.registrations.get('main').Component;
  const selection = { view: 'home', workspaceId: '' };
  const props = {
    ...f.registrations.get('main').definition.inject(),
    controllerSelection: selection,
    useControllerTarget: (fn) => fn(null),
    useWorkspaces: (fn) => fn({ phase: 'ready', items: [{ workspaceId: 'ws-1', title: 'Lab 1' }, { workspaceId: 'ws-2', title: 'Lab 2' }] }),
    useSessions: (fn) => fn({ ids: [], byId: {} }),
    query: async () => ({ ok: true, sections: {} }),
    renderSlot: () => null,
  };

  const mounted = renderWithEffects(f, { type: Main, props }, (node) => f.render(node.type, node.props));
  t.after(() => mounted.unmount());

  const focusLog = [];
  const openerNode = { isConnected: true, focus: () => focusLog.push('opener') };
  const pickerNode = { focus: () => focusLog.push('workspacePicker') };

  const syncRefs = (tree) => {
    const picker = f.find(tree, (n) => n.type === 'select' && n.props['aria-label'] === '工作区');
    const conn = f.find(tree, (n) => n.props?.className === 'pg-controller-connection');
    if (picker?.props.ref) picker.props.ref.current = pickerNode;
    if (conn?.props.ref) conn.props.ref.current = openerNode;
    return { picker, conn };
  };

  let tree = mounted.update();
  const { conn } = syncRefs(tree);
  // Open Settings from the connection button so settingsOpener is set.
  conn.props.onClick({ currentTarget: openerNode });
  tree = mounted.update();
  syncRefs(tree);
  const settingsEl = f.find(tree, (n) => n.type?.name === 'SettingsPage');
  assert.equal(settingsEl.props.active, true);
  assert.equal(f.find(tree, (n) => n.props?.className === 'pg-controller-bar').props.style?.display, 'none');

  // Click Choose workspace from Settings diagnostics.
  const settingsTree = f.render(settingsEl.type, settingsEl.props);
  const diagEl = f.find(settingsTree, (n) => n.type?.name === 'DiagnosticsPanel');
  const diagTree = f.expand(f.render(diagEl.type, diagEl.props), ['EnvironmentHealthList']);
  f.find(diagTree, (n) => n.type === 'button' && text(n) === '选择工作区').props.onClick();

  // Focus must NOT fire synchronously while topbar is still hidden!
  assert.deepEqual(focusLog, []);

  // Re-render & commit layout effects after leaving Settings: topbar is visible and workspacePicker gets focus, NOT opener!
  tree = mounted.update();
  syncRefs(tree);
  assert.equal(f.find(tree, (n) => n.props?.className === 'pg-controller-bar').props.style?.display, undefined);
  assert.deepEqual(focusLog, ['workspacePicker']);
});
