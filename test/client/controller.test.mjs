import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buttonLabeled,
  clientFixture,
  codexSidebarFixture,
  findAll,
  settle,
  text,
} from './harness.mjs';


test('workspace controller status distinguishes setup, unavailable checks and verified task counts', async () => {
  const { workspaceControllerStatus } = await import('../../src/client/controller/handoff-status.js');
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
  assert.match(text(tree), /DSH 子智能体.*独立对话/);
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

test('the native controller welcome offers a task the user can type without starting an agent turn', async (t) => {
  const { registrations, render } = await clientFixture(t);
  const { Component } = registrations.get('playground-controller');
  const tree = render(Component, { node: { outcome: { kind: 'success' } } });
  assert.match(text(tree), /在下方输入.*让 Codex 只读检查/);
});

test('the scoped controller renderer mounts native content only for the verified session', async (t) => {
  const { registrations, render } = await clientFixture(t);
  const main = registrations.get('main');
  assert.deepEqual(main.definition.children['playground.controller.session'], { kind: 'single', scope: 'session-maybe' });
  const child = registrations.get('playground.controller.session').Component;
  const calls = [];
  const props = { sessionId: 'other', expectedId: 'controller', useSession: (select) => select({ openState: 'open', blank: false, awaitingFirstTurn: false, running: false }),
    useConversation: (select) => select({ activeTargets: new Set() }), useSessions: (select) => select({ byId: { other: { blank: false } } }),
    renderSlot: (...args) => { calls.push(args); return 'native'; } };
  assert.notEqual(render(child, props), 'native');
  assert.equal(calls.length, 0);
  assert.equal(text(render(child, { ...props, sessionId: 'controller' })).trim(), 'native');
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0], ['playground.controller.content', { phase: 'active', hero: false, canSwitchView: true }]);
  assert.notEqual(render(child, { ...props, sessionId: 'controller', useSession: (select) => select({ openState: 'error' }) }), 'native');
  assert.equal(calls.length, 1);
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
    sessionId: 'controller', phase: 'active', hero: false, canSwitchView: true,
    useControllerTrajectory: (select) => select(trajectory?.getSnapshot()),
    useStore: (select) => select({ view: 'trajectory', viewRequest: nativeViewRequest }),
    renderFactorySlot: (name, _input, options) => {
      assert.equal(name, 'conversation.content');
      return options?.slots?.views({ renderSlot: renderNative }) ?? renderNative('conversation.session', {});
    },
  };
  const renderedView = (tree) => f.find(tree, (node) => node.type === 'native-view').props.view;
  const switcher = (tree) => f.find(tree, (node) => node.props?.['aria-label'] === '主控视图');
  const button = (tree, label) => f.find(switcher(tree), (node) => node.type === 'button' && text(node) === label);
  let tree = f.render(Component, props);
  assert.equal(renderedView(tree), 'chat');
  assert.equal(button(tree, '对话').props['aria-pressed'], true);

  button(tree, '轨迹').props.onClick();
  tree = f.render(Component, props);
  assert.equal(renderedView(tree), 'trajectory');
  assert.equal(button(tree, '轨迹').props['aria-pressed'], true);
  assert.equal(renderedView(f.render(Component, { ...props, sessionId: 'second' })), 'chat');

  button(tree, '对话').props.onClick();
  tree = f.render(Component, props);
  assert.equal(renderedView(tree), 'chat');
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
  assert.equal(switcher(tree), undefined);

  developerTools = true;
  views = ['chat'];
  tree = f.render(Component, props);
  assert.equal(renderedView(tree), 'chat');
  assert.equal(switcher(tree), undefined);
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

test('a native task opens its separate conversation while an external result stays in the task pane', async (t) => {
  const opened = [];
  const f = await clientFixture(t, { uiWorkspace: { openSession: (address) => opened.push(address) } });
  const main = f.registrations.get('main');
  const actions = main.definition.inject();
  actions.controllerSelection.workspaceId = 'one';
  actions.controllerSelection.view = 'controller';
  const props = { ...actions, useControllerTarget: (select) => select(null),
    useWorkspaces: (select) => select({ phase: 'ready', items: [{ workspaceId: 'one', title: 'One' }] }),
    useSessions: (select) => select({ ids: [], byId: {} }),
    inspectController: async () => ({ kind: 'existing', sessionId: 'controller' }),
    openControllerChat: async () => {},
    controllerTasks: async () => ({ kind: 'ready', rows: [
      { childId: 'native', mode: 'continuable', label: 'DSH task', state: 'settled', terminalText: 'DSH result' },
      { childId: 'external', mode: 'external', label: 'Codex task', state: 'settled', terminalText: 'Codex result' },
    ] }),
    renderSlot: () => null };
  const render = () => f.render(main.Component, props);
  render();
  const mounted = f.effects.splice(0).map((effect) => effect());
  t.after(() => mounted.forEach((cleanup) => cleanup?.()));
  await settle();
  render();
  const refreshed = f.effects.splice(0).filter((effect) => effect.deps?.[1] === 'controller').map((effect) => effect());
  t.after(() => refreshed.forEach((cleanup) => cleanup?.()));
  await settle();
  const button = (label) => f.find(render(), (node) => node.type === 'button' && text(node).includes(label));
  button('任务详情').props.onClick();
  button('DSH task').props.onClick();
  assert.match(text(render()), /DSH result/);
  await button('打开子智能体对话').props.onClick();
  assert.deepEqual(opened, [{ parentSessionId: 'controller', childSessionId: 'native', mode: 'continuable' }]);
  assert.equal(actions.controllerSelection.workspaceId, 'one');
  button('返回任务').props.onClick();
  button('Codex task').props.onClick();
  assert.equal(button('打开子智能体对话'), undefined);
  assert.match(text(render()), /Codex result/);
});

test('task detail renders recognized result text with a preserved raw notice and keeps unknown states honest', async (t) => {
  const f = await clientFixture(t);
  const cleanups = [];
  t.after(() => cleanups.forEach((cleanup) => cleanup?.()));
  const Main = f.registrations.get('main').Component;
  const raw = 'Background subagent child finished. It cannot receive follow-up messages.\nIts closing message:\n# Result\n- Complete';
  const rows = [{ childId: 'child', label: 'Work', provider: 'codex', state: 'settled', terminalText: raw }, { childId: 'unknown', label: 'Pending', state: 'unknown' }, { childId: 'odd', label: 'Other', state: 'settled', terminalText: 'Unrecognized notification\nIts closing message:\nKeep everything' }, { childId: 'live', label: 'Live', state: 'ended', terminalText: raw, liveEnd: { stopReason: 'error', lastAssistantMessage: [{ type: 'text', text: 'Actual output' }] } }];
  const factory = [];
  const props = { controllerSelection: { view: 'controller', workspaceId: 'one' }, useControllerTarget: (fn) => fn(null), useWorkspaces: (fn) => fn({ phase: 'ready', items: [] }), useSessions: (fn) => fn({ ids: [], byId: {} }),
    inspectController: async () => ({ kind: 'existing', sessionId: 'controller' }), openControllerChat: async () => {},
    controllerTasks: async () => ({ kind: 'ready', rows }), renderSlot: () => null,
    renderFactorySlot: (name, input, options) => { factory.push([name, input, options]); return { type: 'markdown', props: { children: [input.text] } }; } };
  f.render(Main, props); f.effects.splice(0).forEach((effect) => cleanups.push(effect())); await settle();
  f.render(Main, props); f.effects.splice(0).forEach((effect) => cleanups.push(effect())); await settle();
  buttonLabeled(f, f.render(Main, props), '任务详情').props.onClick();
  let tree = f.render(Main, props);
  f.find(tree, (node) => node.type === 'button' && text(node).includes('Work')).props.onClick();
  tree = f.render(Main, props);
  assert.equal(factory.at(-1)[1].text, '# Result\n- Complete');
  assert.equal(factory.at(-1)[2].fallback.type, 'pre');
  assert.match(text(f.render(Main, { ...props, renderFactorySlot: undefined })), /# Result/);
  assert.ok(f.find(tree, (node) => node.type === 'details' && text(node).includes(raw)));
  f.find(tree, (node) => node.type === 'button' && text(node).includes('返回任务')).props.onClick();
  tree = f.render(Main, props);
  f.find(tree, (node) => node.type === 'button' && text(node).includes('Pending')).props.onClick();
  tree = f.render(Main, props);
  assert.match(text(tree), /状态未知/);
  assert.match(text(tree), /不表示任务失败/);
  f.find(tree, (node) => node.type === 'button' && text(node).includes('返回任务')).props.onClick();
  tree = f.render(Main, props);
  f.find(tree, (node) => node.type === 'button' && text(node).includes('Other')).props.onClick();
  tree = f.render(Main, props);
  assert.equal(factory.at(-1)[1].text, 'Unrecognized notification\nIts closing message:\nKeep everything');
  f.find(tree, (node) => node.type === 'button' && text(node).includes('返回任务')).props.onClick();
  tree = f.render(Main, props);
  f.find(tree, (node) => node.type === 'button' && text(node).includes('Live')).props.onClick();
  tree = f.render(Main, props);
  assert.equal(factory.at(-1)[1].text, 'Actual output');
  assert.match(text(tree), /运行出错/);
  assert.ok(f.find(tree, (node) => node.type === 'details' && text(node).includes(raw)));
});

test('controller stop reasons describe historical notices and never override a newer run', async (t) => {
  const f = await clientFixture(t);
  const cleanups = [];
  t.after(() => cleanups.forEach((cleanup) => cleanup?.()));
  const Main = f.registrations.get('main').Component;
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
    [{ childId: 'new-ended', state: 'ended', noticeStopReason: 'error', liveEnd: { stopReason: 'completed' } }, '已收到结果'],
    [{ childId: 'finished-with-notice', state: 'ended', noticeStopReason: 'completed', liveEnd: { stopReason: 'completed' } }, '已收到结果'],
    [{ childId: 'finished-without-notice', state: 'ended', terminalText: '', liveEnd: { stopReason: 'completed' } }, '本次运行已结束'],
    [{ childId: 'live-limit', state: 'ended', liveEnd: { stopReason: 'max-tokens' } }, '达到输出上限'],
    [{ childId: 'live-refusal', state: 'ended', liveEnd: { stopReason: 'refusal' } }, '拒绝执行'],
  ];
  const rows = cases.map(([row]) => ({ label: row.childId, terminalText: 'earlier result', ...row }));
  const props = { controllerSelection: { view: 'controller', workspaceId: 'one' }, useControllerTarget: (select) => select(null),
    useWorkspaces: (select) => select({ phase: 'ready', items: [] }), useSessions: (select) => select({ ids: [], byId: {} }),
    inspectController: async () => ({ kind: 'existing', sessionId: 'controller' }), openControllerChat: async () => {},
    controllerTasks: async () => ({ kind: 'ready', rows }), renderSlot: () => null };
  f.render(Main, props); f.effects.splice(0).forEach((effect) => cleanups.push(effect())); await settle();
  f.render(Main, props); f.effects.splice(0).forEach((effect) => cleanups.push(effect())); await settle();
  buttonLabeled(f, f.render(Main, props), '任务详情').props.onClick();
  for (const [row, label] of cases) {
    let tree = f.render(Main, props);
    const button = f.find(tree, (node) => node.type === 'button' && text(node).includes(row.childId));
    assert.ok(text(button).includes(label), `${row.childId} shows ${label}`);
    if (row.terminalText === '') assert.doesNotMatch(text(button), /已收到结果/);
    button.props.onClick();
    tree = f.render(Main, props);
    if (row.state === 'settled') {
      assert.match(text(tree), /历史结果通知/);
      assert.match(text(tree), /当前执行状态未知/);
      assert.equal(text(f.find(f.find(tree, (node) => node.props?.className === 'pg-controller-raw'), (node) => node.type === 'summary')), '历史原始通知');
      if (typeof row.noticeStopReason === 'string') assert.match(text(tree), /历史通知的结束原因/);
      else assert.doesNotMatch(text(tree), /结束原因/);
    } else if (row.state === 'running') {
      assert.match(text(tree), /正在运行。已收到的通知属于历史结果/);
      assert.equal(text(f.find(f.find(tree, (node) => node.props?.className === 'pg-controller-raw'), (node) => node.type === 'summary')), '历史原始通知');
      assert.equal(f.find(tree, (node) => node.props?.className === 'pg-controller-markdown'), undefined);
      assert.equal(f.find(tree, (node) => node.type === 'button' && text(node) === '复制结果'), undefined);
      assert.doesNotMatch(text(tree), /当前执行状态未知/);
    } else {
      assert.doesNotMatch(text(tree), /历史结果通知|当前执行状态未知|不能作为本次运行已结束|历史通知的结束原因|上次运行出错/);
      assert.equal(text(f.find(f.find(tree, (node) => node.props?.className === 'pg-controller-raw'), (node) => node.type === 'summary')), row.terminalText === '' ? '' : '原始通知');
    }
    if (row.state === 'running' && row.liveEnd) {
      assert.match(text(tree), /上次运行结束：出错/);
      assert.doesNotMatch(text(tree), /本次运行结束/);
    }
    if (row.liveEnd?.stopReason === 'completed') {
      assert.match(text(tree), /本次运行结束：完成/);
      if (row.terminalText !== '') assert.match(text(tree), /本次运行已结束 · 已收到结果/);
    }
    if (row.noticeStopReason === 'provider-specific') assert.match(text(tree), /provider-specific/);
    f.find(tree, (node) => node.type === 'button' && text(node).includes('返回任务')).props.onClick();
  }
});

test('controller task evidence uses host observations before Agent notifications', async () => {
  const { taskEvidence } = await import('../../src/client/controller/task-evidence.js');
  assert.equal(taskEvidence({ state: 'running' }), 'host');
  assert.equal(taskEvidence({ state: 'running', terminalText: 'Old notification' }), 'host');
  assert.equal(taskEvidence({ liveEnd: { stopReason: 'error' } }), 'host');
  assert.equal(taskEvidence({ liveEnd: {}, terminalText: 'Notification' }), 'host');
  assert.equal(taskEvidence({ terminalText: 'Notification' }), 'report');
  assert.equal(taskEvidence({ state: 'ended', terminalText: '' }), 'none');
  assert.equal(taskEvidence({ state: 'unknown', attemptId: 20 }), 'none');
});

test('Instrument maps the two observed providers and preserves other provider names', async () => {
  const { taskProvider } = await import('../../src/client/controller/task-presentation.js');
  assert.equal(taskProvider('codex', 'zh-CN'), 'Codex');
  assert.equal(taskProvider('dsh', 'zh-CN'), 'DSH 子智能体');
  assert.equal(taskProvider('dsh', 'en'), 'DSH subagent');
  assert.equal(taskProvider('external-agent', 'zh-CN'), 'external-agent');
  assert.equal(taskProvider(undefined, 'zh-CN'), undefined);
});

test('Instrument group subtitles show a platform only when the configured platform differs', async () => {
  const { challengeSubtitle } = await import('../../src/client/controller/task-presentation.js');
  const challenge = { id: 'reading-01', baseUrl: 'https://one.example.test/api' };
  assert.equal(challengeSubtitle(challenge, 'https://one.example.test/'), 'reading-01');
  assert.equal(challengeSubtitle(challenge, 'https://two.example.test/api'), 'reading-01 · https://one.example.test');
  assert.equal(challengeSubtitle(challenge, undefined), 'reading-01');
  assert.equal(challengeSubtitle({ id: 'reading-01' }, 'https://one.example.test/api'), 'reading-01');
});

test('Instrument task times use row timestamps and the local calendar', async () => {
  const { taskRowTime } = await import('../../src/client/controller/task-presentation.js');
  const now = new Date(2026, 10, 28, 13, 42).getTime();
  const at = (day, hour, minute) => new Date(2026, 10, day, hour, minute).getTime();
  const time = (row) => taskRowTime(row, 'zh-CN', now)?.label;
  assert.equal(time({ state: 'running', createdAt: at(28, 13, 30) }), '创建于 13:30');
  assert.equal(time({ state: 'ended', createdAt: new Date(at(28, 13, 38)).toISOString() }), '创建于 13:38');
  assert.equal(time({ state: 'settled', createdAt: at(27, 21, 14) }), '创建于 昨天 21:14');
  assert.equal(time({ state: 'ended', createdAt: at(26, 18, 0) }), '创建于 2026/11/26');
  assert.equal(time({ state: 'unknown', createdAt: at(27, 18, 0) }), '创建于 昨天 18:00');
  assert.equal(time({ state: 'ended', createdAt: 'invalid' }), undefined);
  assert.equal(time({ state: 'running', updatedAt: now }), undefined);
});

test('[review-134] a rerun with only a creation timestamp shows Created in the task list and detail', async (t) => {
  const now = new Date(2026, 10, 28, 13, 42).getTime();
  const createdAt = new Date(2026, 10, 27, 13, 38).toISOString();
  t.mock.method(Date, 'now', () => now);
  const { f, taskDetails } = await codexSidebarFixture(t, undefined, {
    browser: { localStorage: { getItem: () => 'en' } },
    taskRows: [{ childId: 'rerun', label: 'Rerun fixture', state: 'running', createdAt }],
  });
  const button = f.find(taskDetails(), (node) => node.type === 'button' && text(node).includes('Rerun fixture'));
  const readTime = (tree) => f.find(tree, (node) => node.type === 'time' && node.props.dateTime === createdAt);
  assert.equal(text(readTime(button)), 'Created Yesterday 13:38');
  button.props.onClick();
  assert.equal(text(readTime(taskDetails())), 'Created Yesterday 13:38');
});

test('Instrument sidebar counts task rows and distinct linked challenges', async (t) => {
  const { f, sidebar, taskDetails } = await codexSidebarFixture(t);
  const heading = f.find(sidebar(), (node) => node.type === 'header');
  assert.match(text(heading), /派出的任务.*2 个 · 1 道赛题/);
  assert.doesNotMatch(text(heading), /3 个/);
  assert.match(text(taskDetails()), /状态更新于/);
});

test('Instrument navigation exposes only the implemented primary tabs', async (t) => {
  const { registrations, find, render } = await clientFixture(t);
  const tree = render(registrations.get('main').Component, {
    controllerSelection: {}, useControllerTarget: (select) => select(null),
    useWorkspaces: (select) => select({ phase: 'ready', items: [] }),
    useSessions: (select) => select({ ids: [], byId: {} }), renderSlot: () => null,
  });
  const nav = find(tree, (node) => node.props?.role === 'tablist');
  assert.deepEqual(findAll(nav, (node) => node.props?.role === 'tab').map(text), ['首页', '主控', '赛题', '提交', '出题']);
  assert.doesNotMatch(text(nav), /赛事/);
});

test('controller groups use platform and challenge ids while retaining every child and result', async (t) => {
  const f = await clientFixture(t);
  const Main = f.registrations.get('main').Component;
  const cleanups = [];
  t.after(() => cleanups.forEach((cleanup) => cleanup?.()));
  const challenge = { baseUrl: 'https://one.example.test/api', id: 'challenge-a', title: 'Same title' };
  const rows = [
    { childId: 'first', label: 'First agent', provider: 'dsh', mode: 'continuable', state: 'ended', challenge, liveEnd: { stopReason: 'completed', lastAssistantMessage: [{ type: 'text', text: 'First result' }] } },
    { childId: 'second', label: 'Second agent', provider: 'codex', mode: 'external', state: 'settled', challenge, terminalText: 'Second result', noticeStopReason: 'error', noticeIsHistorical: true },
    { childId: 'different-id', label: 'Different id', state: 'unknown', challenge: { ...challenge, id: 'challenge-b' } },
    { childId: 'different-platform', label: 'Different platform', state: 'unknown', challenge: { ...challenge, baseUrl: 'https://two.example.test/api' } },
    { childId: 'legacy', label: 'Legacy task', state: 'settled', terminalText: 'Legacy result' },
    { childId: 'maintenance', label: 'Maintenance task', category: 'maintenance', state: 'settled', terminalText: 'Maintenance result' },
  ];
  const reads = [];
  const opened = [];
  const props = { controllerSelection: { view: 'controller', workspaceId: 'one' }, useControllerTarget: (select) => select(null),
    useWorkspaces: (select) => select({ phase: 'ready', items: [{ workspaceId: 'one', title: 'One' }] }), useSessions: (select) => select({ ids: [], byId: {} }),
    inspectController: async () => ({ kind: 'existing', sessionId: 'controller' }), openControllerChat: async () => {},
    query: async () => ({ authenticated: true, baseUrl: challenge.baseUrl }),
    controllerTasks: async (input) => { reads.push(input); return { kind: 'ready', rows }; }, renderSlot: () => null,
    openTask: async (address) => opened.push(address), openController: () => assert.fail('created a session'), dispatchChallenge: () => assert.fail('dispatched work'),
    run: () => assert.fail('ran a task command'), submission: () => assert.fail('submitted') };
  const render = () => f.render(Main, props);
  render(); f.effects.splice(0).forEach((effect) => cleanups.push(effect())); await settle();
  render(); f.effects.splice(0).filter((effect) => effect.deps?.[2] === props.controllerTasks).forEach((effect) => cleanups.push(effect())); await settle();
  const auth = f.find(render(), (node) => node.type?.name === 'AuthStatusPanel');
  await f.mount(auth);
  f.effects.at(-1)();
  buttonLabeled(f, render(), '任务详情').props.onClick();
  let tree = render();
  const groups = findAll(tree, (node) => node.props?.className === 'pg-controller-challenge');
  assert.equal(groups.length, 4);
  const children = (group) => findAll(group, (node) => node.props?.className === 'pg-controller-row').map((node) => node.props.key);
  assert.deepEqual(groups.map(children), [['first', 'second'], ['different-id'], ['different-platform'], ['legacy']]);
  assert.match(text(groups[0]), /Same title.*challenge-a.*2/);
  assert.doesNotMatch(text(groups[0]), /one.example.test/);
  assert.match(text(groups[1]), /challenge-b/);
  assert.match(text(groups[2]), /https:\/\/two\.example\.test/);
  assert.match(text(groups[3]), /没有对上赛题的任务.*主控派活时没登记是哪道题/);
  const maintenance = f.find(tree, (node) => node.props?.className === 'pg-controller-maintenance');
  assert.match(text(maintenance), /后台维护.*1.*Maintenance task/);
  assert.equal(groups[3].props.open, false);
  assert.equal(maintenance.props.open, false);
  const sources = (node) => findAll(node, (child) => child.props?.['data-evidence']).map((child) => child.props['data-evidence']);
  assert.deepEqual(groups.map(sources), [['host', 'report'], ['none'], ['none'], ['report']]);
  assert.deepEqual(findAll(tree, (node) => node.props?.className === 'pg-controller-row').map((node) => node.props.key).sort(), rows.map((row) => row.childId).sort());
  groups[0].props.onToggle({ currentTarget: { open: false } });
  assert.equal(findAll(render(), (node) => node.props?.className === 'pg-controller-challenge')[0].props.open, false);
  findAll(render(), (node) => node.props?.className === 'pg-controller-challenge')[0].props.onToggle({ currentTarget: { open: true } });
  assert.equal(findAll(render(), (node) => node.props?.className === 'pg-controller-challenge')[0].props.open, true);
  const button = (label) => f.find(render(), (node) => node.type === 'button' && text(node) === label);
  const task = (id) => f.find(render(), (node) => node.props?.className === 'pg-controller-row' && node.props.key === id);
  task('first').props.onClick();
  assert.match(text(render()), /First result/);
  assert.doesNotMatch(text(render()), /Second result/);
  await button('打开子智能体对话').props.onClick();
  assert.deepEqual(opened, [{ parentSessionId: 'controller', childSessionId: 'first', mode: 'continuable' }]);
  button('返回任务').props.onClick();
  task('second').props.onClick();
  assert.match(text(render()), /Second result/);
  assert.match(text(render()), /当前执行状态未知.*历史通知的结束原因：出错/);
  assert.equal(button('打开子智能体对话'), undefined);
  button('返回任务').props.onClick();
  findAll(render(), (node) => node.props?.className === 'pg-controller-challenge')[3].props.onToggle({ currentTarget: { open: true } });
  task('legacy').props.onClick();
  assert.match(text(render()), /没有对上赛题的任务.*Legacy result/);
  button('返回任务').props.onClick();
  f.find(render(), (node) => node.props?.className === 'pg-controller-maintenance').props.onToggle({ currentTarget: { open: true } });
  task('maintenance').props.onClick();
  assert.match(text(render()), /后台维护.*Maintenance result/);
  button('返回任务').props.onClick();
  const readsBefore = reads.length;
  assert.equal(readsBefore, 1, 'browsing and toggling only use existing task data');
  f.find(render(), (node) => node.type === 'button' && node.props['aria-label'] === '刷新任务').props.onClick();
  f.effects.length = 0;
  render(); f.effects.splice(0).filter((effect) => effect.deps?.[2] === props.controllerTasks).forEach((effect) => cleanups.push(effect())); await settle();
  assert.equal(reads.length, readsBefore + 1);
  assert.deepEqual(reads.at(-1), { workspaceId: 'one', sessionId: 'controller' });
  assert.deepEqual(findAll(render(), (node) => node.props?.className === 'pg-controller-challenge').map(children), [['first', 'second'], ['different-id'], ['different-platform'], ['legacy']]);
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
  const render = () => f.render(Main, props);
  render(); f.effects.splice(0).forEach((effect) => cleanups.push(effect())); await settle();
  render(); f.effects.splice(0).filter((effect) => effect.deps?.[2] === props.controllerTasks).forEach((effect) => cleanups.push(effect())); await settle();
  buttonLabeled(f, render(), '任务详情').props.onClick();
  assert.match(text(render()), /one-task/);
  f.find(render(), (node) => node.props?.className === 'pg-controller-row' && node.props.key === 'one-task').props.onClick();
  assert.match(text(render()), /one-task result/);
  f.find(render(), (node) => node.type === 'button' && node.props['aria-label'] === '刷新任务').props.onClick();
  f.effects.length = 0;
  render(); f.effects.splice(0).filter((effect) => effect.deps?.[2] === props.controllerTasks).forEach((effect) => cleanups.push(effect()));
  assert.equal(typeof finishOldRead, 'function');
  assert.match(text(render()), /one-task result/);
  assert.ok(f.find(render(), (node) => node.type === 'button' && text(node) === '返回任务'), 'refresh keeps the current detail open while reading');
  await f.find(render(), (node) => node.props?.['aria-label'] === '工作区').props.onChange({ target: { value: 'two' } });
  assert.doesNotMatch(text(render()), /one-task/);
  finishOldRead({ kind: 'ready', rows: rows('one-task') });
  await settle();
  assert.doesNotMatch(text(render()), /one-task/);
  f.effects.length = 0;
  render(); f.effects.splice(0).filter((effect) => effect.deps?.length === 2 && effect.deps[0] === 'two').forEach((effect) => cleanups.push(effect())); await settle();
  f.effects.length = 0;
  render(); f.effects.splice(0).filter((effect) => effect.deps?.[2] === props.controllerTasks).forEach((effect) => cleanups.push(effect())); await settle();
  buttonLabeled(f, render(), '任务详情').props.onClick();
  assert.match(text(render()), /two-task/);
  assert.doesNotMatch(text(render()), /one-task/);
});

test('[tasks-rail] names the rail and describes the grouped task list', async (t) => {
  const { sidebar, taskDetails } = await codexSidebarFixture(t);
  assert.equal(sidebar().props['aria-label'], '派出的任务');
  assert.match(text(taskDetails()), /按赛题查看主控派给 Codex 或 DSH 子智能体的任务与结果/);
});

test('[tasks-rail] explains the three evidence sources and describes row markers', async (t) => {
  const { f, sidebar, taskDetails } = await codexSidebarFixture(t);
  assert.ok(f.find(sidebar(), (node) => node.type === 'summary' && text(node).includes('状态从哪来')));
  assert.match(text(sidebar()), /DSH 亲眼看到的运行.*子智能体自己说的结果.*既没看到运行也没收到结果/);
  assert.doesNotMatch(text(sidebar()), /平台回执/);
  const row = f.find(taskDetails(), (node) => node.props?.className === 'pg-controller-row');
  assert.ok(f.find(row, (node) => node.props?.['data-evidence']).props.title);
  assert.match(text(row), /›/);
});

test('[tasks-rail] guides an empty user to the catalog', async (t) => {
  const { sidebar } = await codexSidebarFixture(t, undefined, { taskRows: [] });
  assert.match(text(sidebar()), /从这里开始.*交给主控.*派给智能体.*确认提交、查看分数.*浏览赛题/);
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
  assert.match(text(sidebar()), /从这里开始.*浏览赛题/);
});

test('[tasks-rail] summarizes each challenge and names the unassociated group', async (t) => {
  const challenge = { id: 'fixture-rail', title: 'Measurement exercise' };
  const rows = [{ childId: 'a', state: 'running', challenge }, { childId: 'b', state: 'settled', terminalText: 'result', challenge },
    { childId: 'c', state: 'unknown' }];
  const { taskDetails } = await codexSidebarFixture(t, undefined, { taskRows: rows });
  assert.match(text(taskDetails()), /2 个任务 · 1 运行中 · 1 已回结果/);
  assert.match(text(taskDetails()), /没有对上赛题的任务.*主控派活时没登记是哪道题/);
});
