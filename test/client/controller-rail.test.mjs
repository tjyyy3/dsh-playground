import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buttonLabeled,
  clientFixture,
  codexSidebarFixture,
  controllerTree,
  deferred,
  findAll,
  railAccount,
  railBase,
  railChallenge,
  railQuota,
  railQuotaLabel,
  railSession,
  renderWithEffects,
  review146ControllerState,
  review146Ready,
  rightRailFixture,
  settle,
  submitFinal,
  submitFixture,
  submitOlder,
  text,
  view,
} from './harness.mjs';

test('telemetry reports the controller running without child runs and preserves idle worker counts', async (t) => {
  for (const language of ['zh-CN', 'en']) await t.test(language, async (t) => {
    const panel = await codexSidebarFixture(t, undefined, { browser: { localStorage: { getItem: () => language } }, taskRows: [] });
    const slot = panel.f.find(panel.render(), (node) => node.props?.name === 'playground.controller.session');
    const Telemetry = slot.props.data.telemetry.type;
    const historical = { childId: 'old', label: 'Historical work', state: 'settled', terminalText: 'Completed' };
    const english = language === 'en';
    for (const rows of [[], undefined, [historical], [{ ...historical, category: 'maintenance' }]]) {
      const opened = [];
      const tree = panel.f.render(Telemetry, { rows, controllerRunning: true, onOpen: (row) => opened.push(row) });
      const button = panel.f.find(tree, (node) => node.type === 'button');
      assert.match(text(button), english ? /Controller running.*0 pending/ : /主控运行中.*0 待处理/);
      assert.equal(button.props['data-running'], true);
      assert.match(button.props['aria-label'], english ? /Open collaboration map.*Controller running/ : /打开协同图谱.*主控运行中/);
      if (!rows?.length || rows[0].category === 'maintenance') assert.match(text(button), english ? /Working in controller chat/ : /正在主控对话中执行/);
      button.props.onClick();
      assert.equal(opened.length, 1);
    }
    const idle = panel.f.render(Telemetry, { rows: [historical], onOpen: () => {} });
    assert.match(text(idle), english ? /0 running.*0 pending/ : /0 运行中.*0 待处理/);
    assert.equal(panel.f.find(idle, (node) => node.type === 'button').props['data-running'], false);
    assert.equal(panel.f.render(Telemetry, { rows: [], onOpen: () => {} }), null);
    const active = panel.f.render(Telemetry, { rows: [{ ...historical, state: 'running' }], controllerRunning: true, pendingCount: 2, mapOpen: true, onOpen: () => {} });
    const activeButton = panel.f.find(active, (node) => node.type === 'button');
    assert.match(text(active), english ? /1 running.*2 pending/ : /1 运行中.*2 待处理/);
    assert.equal(activeButton.props['data-running'], true);
    assert.equal(activeButton.props['aria-pressed'], true);
    assert.match(activeButton.props['aria-label'], english ? /Return to controller chat/ : /返回主控对话/);
    assert.doesNotMatch(text(active), english ? /Controller running/ : /主控运行中/);
    const pending = panel.f.render(Telemetry, { rows: [], pendingCount: 2, onOpen: () => {} });
    assert.match(text(pending), english ? /0 running.*2 pending/ : /0 运行中.*2 待处理/);
  });
});

test('controller telemetry reads the selected controller running signal from the session catalog', async (t) => {
  const panel = await codexSidebarFixture(t, undefined, { taskRows: [] });
  let running = true;
  panel.props.useSessions = (select) => select({ ids: ['controller'], byId: { controller: { id: 'controller', running } } });
  const telemetry = () => panel.f.find(panel.stage(), (node) => node.props?.className === 'pg-collaboration-telemetry');
  assert.match(text(telemetry()), /主控运行中.*正在主控对话中执行/);
  assert.equal(telemetry().props['data-running'], true);
  running = false;
  assert.equal(telemetry(), undefined);
});

test('a native task opens its exact conversation while an external result stays in the inspector', async (t) => {
  const opened = [];
  const panel = await codexSidebarFixture(t, undefined, { taskRows: [
    { childId: 'native', label: 'DSH task', mode: 'continuable', state: 'ended', liveEnd: { stopReason: 'completed', lastAssistantMessage: [{ type: 'text', text: 'DSH result' }] } },
    { childId: 'external', label: 'Codex task', mode: 'external', state: 'settled', terminalText: 'Codex result' },
  ] });
  panel.props.openTask = async (address) => opened.push(address);
  assert.match(text(panel.selectTask('native')), /DSH result/);
  await buttonLabeled(panel.f, panel.inspector(), '打开子智能体对话').props.onClick();
  assert.deepEqual(opened, [{ parentSessionId: 'controller', childSessionId: 'native', mode: 'continuable' }]);
  assert.equal(panel.props.controllerSelection.workspaceId, 'ws');
  assert.match(text(panel.selectTask('external')), /Codex result/);
  assert.equal(buttonLabeled(panel.f, panel.inspector(), '打开子智能体对话'), undefined);
  assert.ok(panel.f.find(panel.stage(), (node) => node.type === 'native-content'));
});

test('task detail renders only the current reply as markdown and preserves raw historical notifications', async (t) => {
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
  controllerTree(f, Main, props); f.effects.splice(0).forEach((effect) => cleanups.push(effect())); await settle();
  controllerTree(f, Main, props); f.effects.splice(0).forEach((effect) => cleanups.push(effect())); await settle();
  f.find(controllerTree(f, Main, props), (node) => node.props?.className === 'pg-collaboration-telemetry').props.onClick();
  let tree = controllerTree(f, Main, props);
  f.find(tree, (node) => node.type === 'button' && text(node).includes('Work')).props.onClick();
  tree = controllerTree(f, Main, props);
  assert.equal(factory.length, 0);
  assert.match(text(controllerTree(f, Main, { ...props, renderFactorySlot: undefined })), /# Result/);
  assert.ok(f.find(tree, (node) => node.type === 'details' && text(node).includes(raw)));
  f.find(tree, (node) => node.type === 'button' && text(node).includes('关闭详情')).props.onClick();
  tree = controllerTree(f, Main, props);
  f.find(tree, (node) => node.type === 'button' && text(node).includes('Pending')).props.onClick();
  tree = controllerTree(f, Main, props);
  assert.match(text(tree), /状态未知/);
  assert.match(text(f.find(tree, (node) => node.props?.className === 'pg-controller-inspector')), /状态未知.*无运行记录.*不表示任务失败/);
  f.find(tree, (node) => node.type === 'button' && text(node).includes('关闭详情')).props.onClick();
  tree = controllerTree(f, Main, props);
  f.find(tree, (node) => node.type === 'button' && text(node).includes('Other')).props.onClick();
  tree = controllerTree(f, Main, props);
  assert.equal(factory.length, 0);
  assert.match(text(tree), /Keep everything/);
  f.find(tree, (node) => node.type === 'button' && text(node).includes('关闭详情')).props.onClick();
  tree = controllerTree(f, Main, props);
  f.find(tree, (node) => node.type === 'button' && text(node).includes('Live')).props.onClick();
  tree = controllerTree(f, Main, props);
  assert.equal(factory.at(-1)[1].text, 'Actual output');
  assert.equal(factory.at(-1)[2].fallback.type, 'pre');
  assert.match(text(tree), /运行出错/);
  assert.ok(f.find(tree, (node) => node.type === 'details' && text(node).includes(raw)));
});

test('[B15] settled task renders a cleaned historical summary, inline copy state and raw notification', async (t) => {
  const raw = 'Background subagent xrd finished.\nIts closing message:\n## **已完成 fix_figure.py 验证**\n全部样例通过。';
  const rows = [{ childId: 'settled', label: 'XRD repair', state: 'settled', provider: 'dsh',
    caption: { text: '已收到历史结果', source: 'host' }, terminalText: raw }];
  const panel = await codexSidebarFixture(t, undefined, { taskRows: rows });
  const { f } = panel;
  panel.selectTask('settled');
  const summary = f.find(panel.inspector(), (node) => node.props?.className === 'pg-controller-historical-summary');
  assert.equal(text(summary), '已完成 fix_figure.py 验证');
  assert.match(text(panel.inspector()), /上次交付摘要.*摘自历史通知.*本轮运行尚未核实/);
  assert.equal(text(panel.inspector()).split('已收到历史结果').length - 1, 1);
  assert.equal(text(f.find(panel.inspector(), (node) => node.type === 'details')).includes(raw), true);
  const copied = [];
  const originalClipboard = globalThis.navigator.clipboard;
  Object.defineProperty(globalThis.navigator, 'clipboard', { configurable: true, value: { writeText: async (value) => copied.push(value) } });
  t.after(() => Object.defineProperty(globalThis.navigator, 'clipboard', { configurable: true, value: originalClipboard }));
  await buttonLabeled(f, panel.inspector(), '复制摘要').props.onClick();
  assert.deepEqual(copied, ['已完成 fix_figure.py 验证']);
  const feedback = buttonLabeled(f, panel.inspector(), '✓ 已复制');
  assert.equal(feedback.props['data-copied'], 'true');
  assert.equal(feedback.props['data-copy-label'], '复制摘要');
  assert.equal(feedback.props['aria-live'], 'polite');

  const duplicatePanel = await codexSidebarFixture(t, undefined, { taskRows: [{ childId: 'dup', label: 'Dup task', state: 'settled', provider: 'dsh',
    caption: { text: '- **已完成 fix_figure.py 验证**', source: 'agent' }, terminalText: raw }] });
  duplicatePanel.selectTask('dup');
  const inspectorTextWithoutRaw = text(duplicatePanel.inspector()).replace(raw, '');
  assert.equal(inspectorTextWithoutRaw.split('已完成 fix_figure.py 验证').length - 1, 1);

  const longLine = '交付结果：' + 'A'.repeat(160);
  const longDupPanel = await codexSidebarFixture(t, undefined, { taskRows: [{ childId: 'long-dup', label: 'Long task', state: 'settled', provider: 'dsh',
    caption: { text: `- ${longLine}`, source: 'agent' }, terminalText: `# Result\n- ${longLine}` }] });
  longDupPanel.selectTask('long-dup');
  const longSummary = text(longDupPanel.f.find(longDupPanel.inspector(), (node) => node.props?.className === 'pg-controller-historical-summary'));
  assert.equal(text(longDupPanel.inspector()).replace(`# Result\n- ${longLine}`, '').split(longSummary).length - 1, 1);

  const emptyFencesPanel = await codexSidebarFixture(t, undefined, { taskRows: [{ childId: 'fences', label: 'Fences task', state: 'settled', provider: 'dsh',
    caption: { text: '已收到历史结果', source: 'host' }, terminalText: '```\n```' }] });
  emptyFencesPanel.selectTask('fences');
  assert.match(text(emptyFencesPanel.inspector()), /暂无可摘录正文/);
});

test('Instrument cards map providers and preserve other provider names', async (t) => {
  for (const language of ['zh-CN', 'en']) {
    const rows = ['codex', 'dsh', 'external-agent', undefined].map((provider, i) => ({ childId: String(i), provider, state: 'unknown' }));
    const panel = await codexSidebarFixture(t, undefined, { browser: { localStorage: { getItem: () => language } }, taskRows: rows });
    const cards = findAll(panel.map(), (node) => node.props?.className === 'pg-constellation-node');
    for (const [index, provider] of ['Codex', language === 'en' ? 'DSH subagent' : 'DSH 子智能体', 'external-agent'].entries()) assert.ok(cards[index].props['aria-label'].includes(provider));
    assert.match(cards[3].props['aria-label'], language === 'en' ? /Unknown provider/ : /提供方未知/);
  }
});

test('Instrument telemetry excludes maintenance and the rail does not repeat the task inventory', async (t) => {
  const { f, sidebar, map, stage } = await codexSidebarFixture(t);
  const telemetry = f.find(stage(), (node) => node.props?.className === 'pg-collaboration-telemetry');
  assert.match(text(telemetry), /0\s*运行中.*0\s*待处理/);
  assert.doesNotMatch(text(telemetry), /Maintenance/);
  const view = map();
  const cards = findAll(view, (node) => node.props?.['data-child-id']).map((node) => node.props['data-child-id']);
  assert.deepEqual(cards, ['linked', 'legacy', 'maintenance']);
  assert.equal(findAll(view, (node) => node.props?.className === 'pg-collaboration-group pg-constellation-branch').length, 1);
  assert.equal(findAll(view, (node) => node.props?.className === 'pg-collaboration-hub').length, 1);
  assert.equal(f.find(view, (node) => node.type === 'details').props.open, undefined);
  assert.equal(findAll(sidebar(), (node) => node.props?.['data-child-id']).length, 0);
});

test('[tasks-rail] names the inspector and map separately', async (t) => {
  const { f, sidebar, map, inspector } = await codexSidebarFixture(t);
  assert.equal(sidebar().props['aria-label'], '派出的任务');
  assert.doesNotMatch(text(inspector()), /在协同图谱选择任务/);
  assert.match(text(f.expand(sidebar(), ['WorkspaceTaskQuickList'], 'rail')), /本工作区任务速览/);
  assert.match(text(map()), /协同图谱.*Linked challenge/);
});

test('[P6 Q4A] quick-list groups recent work and switches tasks from chat in one click', async (t) => {
  const older = { ...railChallenge, id: 'older', title: 'Older challenge' };
  const rows = [
    { childId: 'old', label: 'Older task', state: 'settled', challenge: older, updatedAt: '2026-12-01T10:00:00Z', caption: { text: 'Earlier result' } },
    { childId: 'idle', label: 'Idle task', state: 'unknown', caption: { text: 'No result yet' } },
    { childId: 'running', label: 'Running task', state: 'running', challenge: railChallenge, caption: { text: 'Checking samples' } },
    { childId: 'done', label: 'Done task', state: 'ended', updatedAt: '2026-12-02T10:00:00Z', challenge: { ...railChallenge, id: 'done-challenge', title: 'Done challenge' }, caption: { text: 'Verified result' } },
    { childId: 'archived', label: 'Archived task', state: 'running' },
    { childId: 'maintenance', label: 'Maintenance', category: 'maintenance', state: 'running' },
  ];
  const panel = await codexSidebarFixture(t, undefined, { taskRows: rows });
  panel.props.useWorkspaces = (select) => select({ phase: 'ready', items: [{ workspaceId: 'ws', title: 'Fixture workspace' }], archivedSessionIds: ['archived'] });
  const { f } = panel;
  const quickList = () => f.expand(f.find(panel.sidebar(), (node) => node.type?.name === 'WorkspaceTaskQuickList'), ['WorkspaceTaskQuickList'], 'quick-list');
  const task = (id) => f.find(quickList(), (node) => node.type === 'button' && node.props['data-task-id'] === id);
  const groups = () => findAll(quickList(), (node) => node.type === 'h3').map(text);
  assert.deepEqual(groups(), ['Rail challenge', 'Done challenge', 'Older challenge', '未关联赛题']);
  assert.deepEqual(findAll(quickList(), (node) => node.props?.['data-task-id']).map((node) => node.props['data-task-id']), ['running', 'done', 'old', 'idle']);
  assert.equal(task('archived'), undefined);
  assert.equal(task('maintenance'), undefined);
  assert.ok(f.find(quickList(), (node) => node.props?.className === 'pg-workspace-task-groups'));
  assert.equal(task('running').props['aria-pressed'], false);
  const context = () => f.find(panel.stage(), (node) => node.type?.name === 'ControllerStarterScope').props.starterContext;
  assert.equal(context().challengeId, undefined);
  assert.equal(f.find(panel.stage(), (node) => node.props?.className === 'pg-controller-native-stage').props.style.display, 'flex');
  task('old').props.onClick();
  assert.equal(task('old').props['aria-pressed'], true);
  assert.equal(text(f.find(panel.inspector(), (node) => node.type === 'h2')), 'Older task');
  assert.equal(context().challengeId, 'older');
  assert.equal(f.find(panel.stage(), (node) => node.props?.className === 'pg-controller-native-stage').props.style.display, 'flex');
  task('running').props.onClick();
  assert.equal(text(f.find(panel.inspector(), (node) => node.type === 'h2')), 'Running task');
  assert.equal(context().challengeId, railChallenge.id);
  assert.equal(f.find(panel.stage(), (node) => node.props?.className === 'pg-controller-native-stage').props.style.display, 'flex');
  let restoredFocus = false;
  task('running').props.ref({ getClientRects: () => [{ width: 200, height: 40 }], focus: () => { restoredFocus = true; } });
  buttonLabeled(f, panel.inspector(), '关闭详情').props.onClick();
  panel.sidebar();
  for (const effect of f.effects.splice(0)) {
    if (effect.deps?.length === 3 && effect.deps[0] === '' && effect.deps[1] === true && effect.deps[2] === 'chat') effect();
  }
  assert.equal(restoredFocus, true);
  assert.ok(quickList());
  assert.equal(panel.inspector(), null);
  assert.equal(f.find(quickList(), (node) => node.props?.['aria-pressed'] === true), undefined);
  assert.equal(context().challengeId, undefined);
  assert.match(text(task('running')), /运行中/);

  // Archiving the currently selected task hides stale details, shows unavailable guidance,
  // and expands the quick-list back to its normal summary view.
  task('done').props.onClick();
  assert.equal(quickList().props['data-compact'], true);
  panel.props.useWorkspaces = (select) => select({ phase: 'ready', items: [{ workspaceId: 'ws', title: 'Fixture workspace' }], archivedSessionIds: ['archived', 'done'] });
  assert.match(text(panel.inspector()), /所选子任务已不可见/);
  assert.equal(quickList().props['data-compact'], false);
  assert.ok(f.find(quickList(), (node) => node.props?.className === 'pg-workspace-task-summary'));
});

test('[P6 Q4A] empty guidance remains only when the workspace truly has no tasks', async (t) => {
  for (const rows of [[], [{ childId: 'archived', state: 'settled' }], [{ childId: 'maintenance', category: 'maintenance', state: 'settled' }]]) {
    const panel = await codexSidebarFixture(t, undefined, { taskRows: rows });
    panel.props.useWorkspaces = (select) => select({ phase: 'ready', items: [{ workspaceId: 'ws', title: 'Fixture workspace' }], archivedSessionIds: ['archived'] });
    assert.match(text(panel.inspector()), /在协同图谱选择任务/);
    const element = panel.f.find(panel.sidebar(), (node) => node.type?.name === 'WorkspaceTaskQuickList');
    assert.equal(panel.f.render(element.type, element.props), null);
  }
});

test('[tasks-rail] marks host evidence, Agent reports and absent evidence on individual cards', async (t) => {
  const rows = [{ childId: 'host', state: 'running' }, { childId: 'report', state: 'settled', terminalText: 'Old report' }, { childId: 'none', state: 'unknown' }];
  const { map } = await codexSidebarFixture(t, undefined, { taskRows: rows });
  const markers = findAll(map(), (node) => node.props?.['data-evidence']);
  assert.deepEqual(markers.map((node) => [node.props['data-evidence'], text(node)]), [['host', '宿主记录'], ['report', 'Agent 报告'], ['none', '无运行记录']]);
});

test('[right-rail] puts the quick-list before the selected inspector and schedule without repeated map cards', async (t) => {
  const { f, rail } = await rightRailFixture(t, { rows: [{ childId: 'running', state: 'running', provider: 'dsh', challenge: railChallenge }] });
  const content = f.find(rail, (node) => node.props?.className === 'pg-controller-task-content');
  const sections = findAll(content, (node) => ['ControllerAttention', 'WorkspaceTaskQuickList', 'SelectedTaskInspector', 'ControllerRailSchedule'].includes(node.type?.name));
  assert.deepEqual(sections.map((node) => node.type.name), ['ControllerAttention', 'WorkspaceTaskQuickList', 'SelectedTaskInspector', 'ControllerRailSchedule']);
  assert.equal(findAll(content, (node) => ['ControllerRailResults', 'CollaborationMap', 'WorkerCard'].includes(node.type?.name)).length, 0);
  assert.equal(findAll(content, (node) => ['running', 'results', 'all'].includes(node.props?.['data-rail-section'])).length, 0);
});

test('[review-144] running native children allow only the matching quota confirmation', async (t) => {
  const calls = [];
  const submission = async (input) => {
    calls.push(input);
    return { ok: true, submission: { ...railQuota, status: 'dispatched' } };
  };
  const f = await rightRailFixture(t, {
    rows: [{ childId: railSession, mode: 'continuable', provider: 'spawn', state: 'running', challenge: railChallenge }],
    state: () => ({ submission: railQuota }), submission,
  });
  const card = f.renderElement(f.workflow('quota'));
  const confirm = f.button(card, '确认提交');
  assert.equal(confirm.props.disabled, false);
  await confirm.props.onClick();
  assert.deepEqual(calls, [{ action: 'confirm_quota', requestId: railQuota.requestId, sessionId: railSession }]);
});

test('[right-rail] omits empty attention clutter when no action is required', async (t) => {
  const { rail, f, renderElement } = await rightRailFixture(t, { rows: [] });
  const attention = f.find(rail, (node) => node.type?.name === 'ControllerAttention');
  assert.equal(renderElement(attention), null);
});

test('[right-rail] confirms the existing quota request and displays the recorded count and limit', async (t) => {
  const calls = [];
  const submission = async (input) => { calls.push(input); return { ok: true, submission: { ...railQuota, status: 'dispatched' } }; };
  const rail = await rightRailFixture(t, { state: () => ({ submission: railQuota }), submission });
  const workflow = rail.workflow('quota');
  const card = rail.renderElement(workflow);
  assert.match(text(card), /今天已占名额\s+2\s*\/\s*3/);
  assert.match(text(card), /本题累计提交\s+5/);
  await rail.button(card, '确认提交').props.onClick();
  assert.deepEqual(calls, [{ action: 'confirm_quota', requestId: railQuota.requestId, sessionId: railSession }]);
  assert.equal(rail.button(rail.renderElement(workflow), '确认提交'), undefined);
});

const submitQuotaLabel = '知悉配额风险，继续本次提交';

async function pairedSubmissionViews(t, { initial, reply, rows }) {
  const snapshot = () => Object.freeze({
    task: Object.freeze({ challengeId: railChallenge.id, title: railChallenge.title, cwd: '/workspace', baseUrl: railBase }),
    ...Object.fromEntries(Object.entries(structuredClone(initial)).map(([key, value]) => [key, Object.freeze(value)])),
  });
  const detailState = snapshot();
  const railState = snapshot();
  const calls = [];
  const submission = async (input) => {
    calls.push(input);
    return typeof reply === 'function' ? reply(input) : reply;
  };
  const refreshes = [];
  const refreshing = deferred();
  const refresh = (source) => (sessionId) => {
    refreshes.push([source, sessionId]);
    return refreshing.promise;
  };
  const detail = await submitFixture(t, { state: detailState, account: railAccount, platformBase: railBase, workspaceId: 'ws',
    submission, refreshProjections: refresh('submit') });
  const rail = await rightRailFixture(t, { rows, state: () => railState, submission,
    submissionChanges: detail.page.props.submissionChanges,
    refreshProjections: refresh('rail') });
  const detailWorkflow = detail.workflow();
  const submitButton = (label, overrides = {}) => {
    const tree = detail.renderElement(detailWorkflow, overrides);
    return detail.btn(tree.props.controls ?? tree, label);
  };
  const railButton = (label) => {
    const workflow = rail.workflow('quota');
    return workflow && rail.button(rail.renderElement(workflow), label);
  };
  // Ignore the initial DSH projection read from mounting SelectedTask.
  refreshes.length = 0;
  return { calls, refreshes, refreshing, detail, rail, detailState, detailWorkflow, submitButton, railButton };
}

for (const presentation of ['Submit', 'task detail']) {
  test(`[right-rail] cancel in ${presentation} retracts the stale rail action before refresh`, async (t) => {
    const f = await pairedSubmissionViews(t, { initial: { submission: railQuota },
      reply: { ok: true, submission: { ...railQuota, status: 'not_created' } } });
    const fromRail = f.railButton(railQuotaLabel);
    assert.ok(fromRail);
    const cancel = f.submitButton('取消本次请求', { inline: presentation === 'Submit' });
    await cancel.props.onClick();
    assert.deepEqual(f.refreshes, [['submit', railSession]]);
    await fromRail.props.onClick();
    assert.deepEqual(f.calls, [{ action: 'cancel', requestId: railQuota.requestId, sessionId: railSession }]);
    assert.equal(f.railButton(railQuotaLabel), undefined);
    assert.equal(f.submitButton(submitQuotaLabel), undefined);
    f.refreshing.resolve();
  });
}

test('[right-rail] retains a cancellation across two consecutive transitions while one projection lags', async (t) => {
  const dispatched = Object.freeze({ ...railQuota, status: 'dispatched' });
  const f = await pairedSubmissionViews(t, { initial: { submission: railQuota },
    reply: ({ action }) => ({ ok: true, submission: action === 'confirm_quota' ? dispatched : { ...railQuota, status: 'not_created' } }) });
  await f.railButton(railQuotaLabel).props.onClick();
  const refreshedDetail = { state: Object.freeze({ ...f.detailState, submission: dispatched }) };
  await f.submitButton('取消本次请求', refreshedDetail).props.onClick();
  assert.deepEqual(f.refreshes, [['rail', railSession], ['submit', railSession]]);
  assert.equal(f.submitButton('取消本次请求', refreshedDetail), undefined);
  assert.equal(f.railButton(railQuotaLabel), undefined);
  assert.deepEqual(f.calls.map(({ action }) => action), ['confirm_quota', 'cancel']);
  f.refreshing.resolve();
});

test('[right-rail] merges season and hub deadlines and prefers the active round over its parent', async (t) => {
  const now = Date.UTC(2026, 10, 29, 12);
  t.mock.timers.enable({ apis: ['Date'], now });
  const at = (days) => new Date(now + days * 86_400_000).toISOString();
  const season = { key: 'season', source: 'seasons', title: 'Season', startAt: at(-2), endAt: at(3) };
  const hub = { ...season, source: 'hub', endAt: at(2) };
  const round = { ...season, key: 'round-1', parentKey: season.key, title: 'Round 1', endAt: at(1) };
  const read = async (items) => {
    const readNotices = async () => ({ ok: true, scope: railBase, sources: ['seasons', 'hub'], items });
    const f = await rightRailFixture(t);
    const view = renderWithEffects({ ...f.f, renderElement: f.renderElement }, f.schedule);
    try {
      view.update({ readNotices, platformBase: railBase });
      await settle();
      return findAll(view.update({ readNotices, platformBase: railBase }), (node) => node.type === 'li');
    } finally { view.unmount(); }
  };
  const parentRows = await read([season, hub]);
  assert.deepEqual(parentRows.map(({ props }) => props.key), [season.key]);
  assert.equal(findAll(parentRows[0], (node) => node.type === 'time')[0].props.dateTime, hub.endAt);
  const roundRows = await read([season, hub, round]);
  assert.deepEqual(roundRows.map(({ props }) => props.key), [round.key]);
  assert.match(text(roundRows[0]), /Round 1/);
  assert.deepEqual(await read([season, { ...hub, officialStatus: 'ended' }]), []);
});

test('[right-rail] shows recent results only for a verified account and filters foreign records', async (t) => {
  const calls = [];
  const query = async (input) => {
    if (input.action !== 'my_attempts') return {};
    calls.push(input);
    return { ok: true, baseUrl: railBase, items: [
      { ...submitFinal, challengeId: railChallenge.id, authorId: railAccount }, { ...submitOlder, authorId: 'other', challengeTitle: 'Foreign result' },
    ] };
  };
  const anonymous = await rightRailFixture(t, { account: null, query });
  assert.equal(anonymous.results(), null);
  anonymous.runEffects();
  assert.deepEqual(calls, []);
  const verified = await rightRailFixture(t, { query });
  verified.results(); verified.runEffects(); await settle();
  assert.deepEqual(calls, [{ action: 'my_attempts', allChallenges: true, limit: 4, expectedAccountId: railAccount, baseUrl: railBase,
    includeAttemptEvidence: true }]);
  assert.match(text(verified.results()), /最佳 71\.5/);
  assert.doesNotMatch(text(verified.results()), /Foreign result/);
});

test('[right-rail] updates a pending map score and opens the exact submission', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const panel = await rightRailFixture(t);
  const { f } = panel;
  f.find(panel.render(), (node) => node.type?.name === 'AuthStatusPanel').props.onStatusChange('authenticated', { id: railAccount }, railBase);
  let final = false;
  panel.props.query = async () => ({ ok: true, baseUrl: railBase, items: [
    { ...submitFinal, challengeId: railChallenge.id, authorId: railAccount, status: final ? 'scored' : 'scoring', score: 0,
      scoringState: { state: final ? 'final' : 'evaluating', scoreIsFinal: final, displayScore: 0 } },
  ] });
  const reader = () => f.find(panel.render(), (node) => node.type?.name === 'ControllerResultsReader');
  const view = renderWithEffects(f, reader(), (node, props) => f.render(node.type, props));
  t.after(() => view.unmount());
  view.update(reader().props); await settle();
  assert.doesNotMatch(text(panel.map()), /最佳/);
  view.update(reader().props);
  final = true;
  t.mock.timers.tick(120000); await settle();
  assert.match(text(panel.map()), /最佳 0/);
  assert.equal(buttonLabeled(f, panel.map(), '查看分数'), undefined);
});

test('[right-rail] keeps the selected submission when the same account is verified again', async (t) => {
  const rail = await rightRailFixture(t, { rows: [{ childId: railSession, mode: 'continuable', state: 'unknown', challenge: { ...railChallenge, id: 'fixture' } }] });
  const { f, props, renderElement } = rail;
  const mount = (element) => renderWithEffects({ ...f, renderElement }, element);
  const component = (tree, name) => f.find(tree, (node) => node.type?.name === name);
  const rows = [submitFinal, submitOlder].map((attempt) => ({ ...attempt, authorId: railAccount, baseUrl: railBase }));
  const accountReply = (id) => ({ authenticated: true, user: { id }, baseUrl: railBase });
  let auth = accountReply(railAccount);
  const details = [];
  props.query = async (input) => {
    if (input.action === 'auth') return auth;
    if (input.action === 'my_attempts') return { ok: true, items: rows, baseUrl: railBase };
    if (input.action === 'challenge_leaderboard') {
      assert.deepEqual(input, { action: 'challenge_leaderboard', challengeId: 'fixture', baseUrl: railBase });
      return { ok: true, challengeId: 'fixture', sota: null, sampleCount: 0 };
    }
    details.push([input.attemptId, input.expectedAccountId]);
    return rows.find(({ id }) => id === input.attemptId);
  };
  const credentialChanges = new EventTarget();
  props.credentialChanges = credentialChanges;
  let submissionProps;
  props.renderSlot = (name, input) => {
    if (name === 'playground.library' && input.section === 'submissions') submissionProps = input;
    return null;
  };

  const settings = mount(component(rail.render(), 'AuthStatusPanel'));
  t.after(() => settings.unmount());
  settings.update();
  await settle();
  const reader = mount(component(rail.render(), 'ControllerResultsReader'));
  reader.update();
  await settle();
  reader.unmount();
  f.find(rail.render(), (node) => node.props?.role === 'tab' && text(node) === '提交').props.onClick();
  const library = f.registrations.get('playground.library');
  const submit = () => {
    rail.render();
    return component(f.render(library.Component, { ...library.definition.inject(), ...props, ...submissionProps }), 'SubmitPage');
  };
  const page = mount(submit());
  t.after(() => page.unmount());
  const showPage = () => page.update(submit().props);
  const scores = () => renderElement(component(showPage(), 'ScoringPane'));
  const readScore = async (id, account = railAccount) => {
    const scorecard = mount(component(scores(), 'Scorecard'));
    const before = details.length;
    try {
      scorecard.update();
      await settle();
      assert.deepEqual(details.slice(before), [[id, account]]);
    } finally { scorecard.unmount(); }
  };
  const recheck = async (account = railAccount) => {
    const pending = deferred();
    auth = pending.promise;
    credentialChanges.dispatchEvent(new MessageEvent('message'));
    assert.match(text(showPage()), /正在核对当前账号/);
    assert.equal(component(showPage(), 'ScoringPane'), undefined);
    pending.resolve(accountReply(account));
    await settle();
    showPage();
    await settle();
  };

  showPage();
  await settle();
  buttonLabeled(f, showPage(), '提交记录与评分').props.onClick();
  showPage(); await settle();
  rail.button(scores(), '#20').props.onClick();
  await readScore(20);
  await recheck();
  await readScore(20);

  rail.button(scores(), '#21').props.onClick();
  await recheck();
  await readScore(21);

  rail.button(scores(), '#20').props.onClick();
  await recheck('other-account');
  await readScore(21, 'other-account');
});

test('[right-rail] narrow map entry hides the rail while retaining native chat', async (t) => {
  const panel = await rightRailFixture(t);
  const { f } = panel;
  f.find(panel.render(), (node) => node.props?.className === 'pg-controller-body').props.ref({ clientWidth: 600 });
  let focused = false;
  f.find(panel.map(), (node) => node.type === 'h2').props.ref({ focus: () => { focused = true; } });
  buttonLabeled(f, panel.stage(), '协同图谱').props.onClick();
  panel.render();
  panel.runEffects((effect) => effect.deps?.length === 3 && effect.deps[0] === '');
  assert.equal(focused, true);
  assert.ok(!panel.sidebar() || panel.sidebar().props.hidden);
  assert.equal(f.find(panel.stage(), (node) => node.props?.className === 'pg-controller-native-stage').props.style.display, 'none');
  assert.ok(f.find(panel.stage(), (node) => node.type === 'native-content'));
  panel.selectTask(railSession);
  assert.ok(panel.sidebar() && !panel.sidebar().props.hidden);
});

test('[right-rail] guides a new workspace to the challenge catalog', async (t) => {
  const { f, rail, button, render } = await rightRailFixture(t, { rows: [] });
  assert.ok(button(rail, '浏览赛题'));
  button(rail, '浏览赛题').props.onClick();
  assert.equal(f.find(render(), (node) => node.props?.role === 'tab' && text(node) === '赛题').props['aria-selected'], true);
});

test('[right-rail-r2] opening a map card keeps the map and native slot mounted alongside the inspector', async (t) => {
  const panel = await rightRailFixture(t);
  const { f } = panel;
  panel.selectTask(railSession);
  assert.equal(text(f.find(panel.inspector(), (node) => node.type === 'h2')), 'Rail child');
  assert.ok(f.find(panel.stage(), (node) => node.type === 'native-content'));
  assert.equal(f.find(panel.stage(), (node) => node.props?.className === 'pg-controller-map-stage').props.hidden, false);
  assert.equal(findAll(panel.render(), (node) => ['pg-controller-task-list', 'pg-controller-task-details'].includes(node.props?.id)).length, 0);
});

test('[right-rail-r2] hides the empty message while a failure needs attention', async (t) => {
  const f = await rightRailFixture(t);
  const card = f.attentionTree();
  assert.match(text(card), /任务失败/);
  assert.doesNotMatch(text(card), /没有需要你处理的事/);
});

for (const [action, label, navigate] of [
  ['confirm_quota', railQuotaLabel, 'select'],
  ['cancel', '取消本次请求', 'hide'],
]) {
  test(`[right-rail-r2] publishes ${action} to the original task after ${navigate}`, async (t) => {
    const reply = deferred();
    const f = await pairedSubmissionViews(t, { initial: { submission: railQuota }, reply: () => reply.promise });
    const staleDetail = f.submitButton(submitQuotaLabel);
    const fromRail = f.railButton(label);
    assert.ok(staleDetail && fromRail);
    const pending = fromRail.props.onClick();
    if (navigate === 'select') {
      const actionCard = f.rail.f.find(f.rail.attentionTree(), (node) => node.type?.name === 'RailTaskAction');
      const next = f.rail.f.find(f.rail.renderElement(actionCard, { selectedTask: 'another-task' }),
        (node) => node.type?.name === 'TaskWorkflow');
      f.rail.renderElement(next);
    } else {
      f.rail.f.unmount(f.rail.workflow('quota').type);
    }
    reply.resolve({ ok: true, submission: { ...railQuota, status: action === 'cancel' ? 'not_created' : 'dispatched' } });
    await pending;
    await staleDetail.props.onClick();
    assert.deepEqual(f.calls, [{ action, requestId: railQuota.requestId, sessionId: railSession }]);
    assert.deepEqual(f.refreshes, [['rail', railSession]]);
    assert.equal(f.submitButton(submitQuotaLabel), undefined);
    f.refreshing.resolve();
  });
}

test('[right-rail-r2] retries a rejected projection when Refresh tasks is clicked', async (t) => {
  const f = await codexSidebarFixture(t, undefined, { taskRows: [{ childId: railSession, mode: 'continuable' }] });
  let reads = 0;
  Object.assign(f.props, { useSessionAccess: () => true, refreshProjections: async () => {
    if (++reads === 1) throw new Error('transient projection failure');
  } });
  const reader = () => f.f.find(f.render(), (node) => node.type?.name === 'RailProjectionReader');
  const element = reader();
  const view = renderWithEffects({ ...f.f, renderElement: (node, props) => f.f.render(node.type, { ...node.props, ...props }) }, element);
  view.update({});
  await settle();
  view.update({});
  assert.match(text(f.sidebar()), /详情暂时无法读取/);
  f.f.find(f.sidebar(), (node) => node.props?.['aria-label'] === '刷新任务').props.onClick();
  view.update(reader().props);
  await settle();
  assert.equal(reads, 2);
  view.update(reader().props);
  assert.doesNotMatch(text(f.sidebar()), /详情暂时无法读取/);
  view.unmount();
});

test('[right-rail-r2] refreshes recent results after a task change and a completed rail submission', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  let count = 0;
  let state = 'running';
  const query = async () => ({ ok: true, baseUrl: railBase,
    items: [{ ...submitFinal, authorId: railAccount, challengeTitle: 'Result revision ' + ++count }] });
  const f = await pairedSubmissionViews(t, { initial: { submission: railQuota },
    rows: () => [{ childId: railSession, mode: 'continuable', state, challenge: railChallenge }],
    reply: { ok: true, submission: { ...railQuota, status: 'dispatched' } } });
  const results = () => f.rail.f.find(f.rail.render(), (item) => item.type?.name === 'ControllerResultsReader');
  let snapshot;
  const view = renderWithEffects({ ...f.rail.f, renderElement: f.rail.renderElement }, results());
  const props = () => ({ ...results().props, onResults: (value) => { snapshot = value; }, query, account: railAccount, platformBase: railBase,
    submissionChanges: f.detail.page.props.submissionChanges });
  view.update(props());
  await settle();
  assert.equal(snapshot.items[0].challengeTitle, 'Result revision 1');
  state = 'ended';
  await f.rail.notifyTasks();
  await settle();
  view.update(props());
  await settle();
  assert.equal(snapshot.items[0].challengeTitle, 'Result revision 2');
  await f.railButton(railQuotaLabel).props.onClick();
  view.update(props());
  await settle();
  assert.equal(snapshot.items[0].challengeTitle, 'Result revision 3');
  f.refreshing.resolve();
  view.unmount();
});

test('[right-rail-r2] shows active round elapsed time, latest tool and the creation-only fallback', async (t) => {
  const now = Date.UTC(2026, 10, 29, 12);
  t.mock.timers.enable({ apis: ['Date'], now });
  const rows = [
    { childId: 'native', mode: 'continuable', label: 'Native', state: 'running',
      activeSince: now - 65000, activity: { phase: 'tool-running', toolName: 'read_file', args: 'private value' } },
    { childId: 'older', mode: 'external', label: 'Legacy', state: 'running', createdAt: now - 100000 },
  ];
  const f = await rightRailFixture(t, { rows });
  const running = () => f.map();
  assert.match(text(running()), /1:05/);
  const legacy = findAll(running(), (node) => node.props?.['data-child-id'] === 'older')[0];
  assert.match(text(legacy), /Legacy.*创建于/);
  assert.doesNotMatch(text(running()), /private value/);
});

test('[review-146] task detail blocks another account from confirming or cancelling a quota request', async (t) => {
  const panel = await rightRailFixture(t);
  const calls = [];
  let quota = railQuota;
  const controller = review146ControllerState(panel, () => review146Ready(quota), {
    submission: async (input) => { calls.push(input); return { ok: true }; },
  });
  controller.signIn(railAccount);
  const before = panel.renderElement(controller.workflow());
  const staleConfirm = panel.button(before, railQuotaLabel);
  const staleCancel = panel.button(before, '取消本次请求');
  assert.ok(staleConfirm && staleCancel);
  controller.signIn('account-b');
  const next = panel.renderElement(controller.workflow());
  for (const button of [staleConfirm, staleCancel, panel.button(next, railQuotaLabel), panel.button(next, '取消本次请求')]) {
    await button?.props.onClick();
  }
  assert.deepEqual(calls, []);
  for (const [platform, workspaceId] of [['https://other.example.test', 'ws'], [railBase, 'other-ws']]) {
    quota = { ...railQuota, workspaceId };
    controller.signIn(railAccount, platform);
    const detail = panel.renderElement(controller.workflow());
    assert.equal(panel.button(detail, railQuotaLabel), undefined);
    assert.equal(panel.button(detail, '取消本次请求'), undefined);
  }
});

test('[review-146] the map reads and retries its projection with the right rail closed', async (t) => {
  for (const [initial, retry] of [[undefined, false], [{ state: 'idle' }, false], [{ state: 'error' }, true]]) {
    const panel = await rightRailFixture(t);
    let projection = initial;
    const reads = [];
    const controller = review146ControllerState(panel, () => projection, {
      submission: async () => assert.fail('loading a projection cannot submit'),
      refreshProjections: async (id) => {
        reads.push(id);
        if (retry && reads.length === 1) throw new Error('temporary projection failure');
        projection = review146Ready(railQuota);
      },
    });
    controller.signIn(railAccount);
    panel.f.find(panel.render(), (node) => node.props?.['aria-label'] === '隐藏任务侧栏').props.onClick();
    assert.ok(!panel.sidebar() || panel.sidebar().props.hidden);
    panel.openMap();
    const reader = () => panel.f.find(panel.render(), (node) =>
      node.props?.sessionId === railSession && node.props?.refreshProjections === panel.props.refreshProjections);
    assert.ok(reader(), `the map must read a projection in state ${initial?.state ?? 'missing'}`);
    const view = renderWithEffects({ ...panel.f, renderElement: panel.renderElement }, reader());
    view.update({});
    await settle();
    if (retry) {
      buttonLabeled(panel.f, panel.map(), '刷新任务').props.onClick();
      view.update(reader().props);
      await settle();
    }
    assert.deepEqual(reads, retry ? [railSession, railSession] : [railSession]);
    assert.ok(panel.button(panel.renderElement(controller.workflow()), railQuotaLabel));
    view.unmount();
  }
});

test('[review-146] a Submit confirmation updates the rail after returning to the controller', async (t) => {
  const reply = deferred();
  const f = await pairedSubmissionViews(t, { initial: { submission: railQuota }, reply: () => reply.promise });
  const pending = f.submitButton(submitQuotaLabel).props.onClick();
  f.detail.renderElement(f.detail.page, { active: false });
  f.detail.unmount(f.detailWorkflow.type);
  reply.resolve({ ok: true, submission: { ...railQuota, status: 'dispatched' } });
  await pending;
  assert.deepEqual(f.refreshes, [['submit', railSession]]);
  assert.equal(f.railButton(railQuotaLabel), undefined);
  f.refreshing.resolve();
});

test('[review-146] a former account’s delayed Submit confirmation stays out of the new account', async (t) => {
  const reply = deferred();
  const f = await pairedSubmissionViews(t, { initial: { submission: railQuota }, reply: () => reply.promise });
  const pending = f.submitButton(submitQuotaLabel).props.onClick();
  const other = { ...railQuota, expectedAccount: { id: 'account-b' } };
  f.detail.renderElement(f.detail.page, { active: false, account: 'account-b' });
  f.detail.unmount(f.detailWorkflow.type);
  reply.resolve({ ok: true, submission: { ...railQuota, status: 'dispatched' } });
  await pending;
  const current = f.detail.renderElement(f.detailWorkflow, { account: 'account-b',
    state: { ...f.detailState, submission: { ...railQuota, status: 'dispatched' } } });
  assert.equal(current.props.request, undefined);
  assert.ok(f.submitButton(submitQuotaLabel, { state: { ...f.detailState, submission: other }, account: 'account-b' }));
  assert.equal(f.detail.page.props.submissionChanges.getSnapshot().size, 0);
  f.refreshing.resolve();
});

test('[review-146c] a Host reply suppresses a stale attention action after leaving Submit for scoring', async (t) => {
  const reply = deferred();
  const f = await pairedSubmissionViews(t, { initial: { submission: railQuota }, reply: () => reply.promise });
  let projected = { ...railQuota, status: 'dispatching' };
  const controller = review146ControllerState(f.rail, () => review146Ready(projected), {
    submissionChanges: f.detail.page.props.submissionChanges, submission: f.detailWorkflow.props.submission,
  });
  controller.signIn(railAccount);
  const pending = f.submitButton(submitQuotaLabel).props.onClick();
  assert.ok(f.detail.openScores());
  f.detail.unmount(f.detailWorkflow.type);
  assert.equal(f.rail.button(f.rail.renderElement(controller.workflow()), railQuotaLabel), undefined);

  reply.resolve({ ok: true, submission: { ...railQuota, status: 'dispatched' } });
  await pending;
  assert.deepEqual(f.refreshes, [['submit', railSession]]);
  projected = railQuota;
  assert.equal(f.rail.button(f.rail.renderElement(controller.workflow()), railQuotaLabel), undefined, 'the Host reply supersedes an old awaiting-user projection');
  projected = { ...railQuota, status: 'uploaded' };
  assert.equal(f.rail.button(f.rail.renderElement(controller.workflow()), railQuotaLabel), undefined);
  projected = { ...railQuota, requestId: 'new-confirmation' };
  assert.ok(f.rail.button(f.rail.renderElement(controller.workflow()), railQuotaLabel), 'a new request must still require its own answer');
  f.refreshing.resolve();
});

for (const ordered of [['newer', 'older'], ['older', 'newer']]) {
  test(`[progress ownership] a newer receipt wins when tasks are ordered ${ordered.join(', ')}`, async (t) => {
    const taskRows = ordered.map((childId) => ({ childId, mode: 'continuable', state: 'unknown', challenge: railChallenge }));
    const panel = await codexSidebarFixture(t, undefined, { taskRows });
    const { f } = panel;
    const observed = { ...submitFinal, challengeId: railChallenge.id, authorId: railAccount, status: 'scoring',
      scoringState: { state: 'evaluating' }, updatedAt: '2026-11-26T12:00:00Z' };
    const newer = { ...observed, attemptId: observed.id, status: 'final', scoringState: submitFinal.scoringState,
      updatedAt: '2026-11-26T13:00:00Z' };
    const older = { ...observed, attemptId: observed.id, status: 'failed', scoringState: { state: 'failed' },
      updatedAt: '2026-11-26T11:00:00Z' };
    const byId = Object.fromEntries(Object.entries({ newer, older }).map(([id, receipt]) => [id, {
      id, parentId: 'controller', projectionValues: { playgroundTask: {
        task: { challengeId: railChallenge.id, baseUrl: railBase }, receipt,
      } },
    }]));
    panel.props.useSessions = (select) => select({ ids: ordered, byId });
    let attemptEvidence = [observed];
    panel.props.query = async () => ({ ok: true, baseUrl: railBase, items: [], attemptEvidence });
    f.find(panel.render(), (n) => n.type?.name === 'AuthStatusPanel').props.onStatusChange('authenticated', { id: railAccount }, railBase);
    const reader = f.find(panel.render(), (node) => node.type?.name === 'ControllerResultsReader');
    const view = renderWithEffects(f, reader, (node, extra) => f.render(node.type, { ...node.props, ...extra }));
    t.after(() => view.unmount());
    view.update(reader.props);
    await settle();
    panel.openMap();
    const card = f.find(panel.map(), (node) => node.props?.className === 'pg-collaboration-toolbar');
    assert.match(text(card), /最佳 71\.5/);
    older.updatedAt = newer.updatedAt;
    const tied = f.find(panel.map(), (node) => node.props?.className === 'pg-collaboration-toolbar');
    assert.match(text(tied), /最佳 71\.5/);
    newer.updatedAt = undefined;
    older.status = 'scoring';
    older.scoringState = { state: 'evaluating' };
    const dated = f.find(panel.map(), (node) => node.props?.className === 'pg-collaboration-toolbar');
    assert.doesNotMatch(text(dated), /最佳/);
    assert.doesNotMatch(text(dated), /最佳 71\.5/);
    newer.lastWorkerReceivedAt = older.lastWorkerReceivedAt = '2026-11-26T12:30:00Z';
    newer.attemptId = older.attemptId = 900;
    attemptEvidence = [];
    panel.refresh();
    view.update(f.find(panel.render(), (node) => node.type?.name === 'ControllerResultsReader').props);
    await settle();
    const sameWorker = f.find(panel.map(), (node) => node.props?.className === 'pg-collaboration-toolbar');
    assert.doesNotMatch(text(sameWorker), /最佳/);
    assert.doesNotMatch(text(sameWorker), /最佳 71\.5/);
  });
}

test('all host runtime state captions localize to English across map, telemetry, quick list, and inspector', async (t) => {
  const cases = [
    { childId: 'c-aborted', state: 'ended', liveEnd: { stopReason: 'aborted' }, caption: { text: '已中止', source: 'host' }, expected: 'Aborted' },
    { childId: 'c-max', state: 'ended', liveEnd: { stopReason: 'max-tokens' }, caption: { text: '达到输出上限', source: 'host' }, expected: 'Output limit reached' },
    { childId: 'c-refusal', state: 'ended', liveEnd: { stopReason: 'refusal' }, caption: { text: '拒绝执行', source: 'host' }, expected: 'Task refused' },
    { childId: 'c-error', state: 'ended', liveEnd: { stopReason: 'error' }, caption: { text: '运行出错', source: 'host' }, expected: 'Run failed' },
    { childId: 'c-prev-aborted', state: 'settled', noticeStopReason: 'aborted', caption: { text: '上次运行：已中止', source: 'host' }, expected: 'Previous run: Aborted' },
    { childId: 'c-prev-max', state: 'settled', noticeStopReason: 'max-tokens', caption: { text: '上次运行：达到输出上限', source: 'host' }, expected: 'Previous run: Output limit reached' },
    { childId: 'c-prev-refusal', state: 'settled', noticeStopReason: 'refusal', caption: { text: '上次运行：拒绝执行', source: 'host' }, expected: 'Previous run: Task refused' },
    { childId: 'c-prev-error', state: 'settled', noticeStopReason: 'error', caption: { text: '上次运行：运行出错', source: 'host' }, expected: 'Previous run: Run failed' },
    { childId: 'c-running', state: 'running', caption: { text: '运行中', source: 'host' }, expected: 'Running' },
    { childId: 'c-idle', state: 'running', caption: { text: '暂时空闲', source: 'host' }, expected: 'Idle' },
    { childId: 'c-tool-call', state: 'running', caption: { text: '正在调用工具', source: 'host' }, expected: 'Calling tool' },
    { childId: 'c-tool-result', state: 'running', caption: { text: '工具已返回', source: 'host' }, expected: 'Tool returned' },
    { childId: 'c-tool-named', state: 'running', caption: { text: '工具已返回 · playground_task', source: 'host' }, expected: 'Tool returned · playground_task' },
    { childId: 'c-ended', state: 'ended', caption: { text: '运行已结束', source: 'host' }, expected: 'Run ended' },
    { childId: 'c-settled', state: 'settled', caption: { text: '已收到历史结果', source: 'host' }, expected: 'Received a previous result', genericSettled: true },
    { childId: 'c-unknown', state: 'unknown', caption: { text: '状态待确认', source: 'host' }, expected: 'Status unconfirmed' },
    { childId: 'c-report', state: 'running', caption: { text: '运行中', source: 'report' }, expected: '运行中', preserveAgentText: true },
  ];
  const challenge = { ...railChallenge, title: 'English Challenge' };
  const panel = await codexSidebarFixture(t, undefined, {
    browser: { localStorage: { getItem: (key) => key.endsWith('ui-language') ? 'en' : null } },
    taskRows: cases.map((item) => ({ ...item, label: item.childId, challenge })),
  });
  panel.openMap();
  const mapTree = panel.map();
  for (const item of cases) {
    const card = panel.f.find(mapTree, (node) => node.props?.['data-child-id'] === item.childId);
    const caption = text(panel.f.find(card, (node) => node.props?.className === 'pg-collaboration-caption'));
    assert.equal(caption, item.expected, `map caption for ${item.childId}`);
    if (!item.preserveAgentText) assert.doesNotMatch(caption, /[\u4e00-\u9fff]/, `no Chinese in map caption for ${item.childId}`);
    const popover = text(panel.f.find(card, (node) => node.props?.className === 'pg-constellation-popover-summary'));
    assert.equal(popover, item.expected, `popover caption for ${item.childId}`);
  }

  const quickList = panel.f.find(panel.render(), (node) => node.type?.name === 'WorkspaceTaskQuickList');
  const quickTree = panel.f.render(quickList.type, quickList.props);
  for (const item of cases) {
    const btn = panel.f.find(quickTree, (node) => node.props?.['data-task-id'] === item.childId);
    const summary = text(panel.f.find(btn, (node) => node.props?.className === 'pg-workspace-task-summary'));
    assert.equal(summary, item.expected, `quick-list caption for ${item.childId}`);
  }

  for (const item of cases) {
    const inspectorText = text(panel.selectTask(item.childId));
    if (item.genericSettled) {
      assert.doesNotMatch(inspectorText, /[\u4e00-\u9fff]/, `no Chinese in inspector for ${item.childId}`);
    } else {
      assert.ok(inspectorText.includes(item.expected), `inspector shows "${item.expected}" for ${item.childId}`);
      if (!item.preserveAgentText) assert.doesNotMatch(inspectorText, /[\u4e00-\u9fff]/, `no Chinese in inspector for ${item.childId}`);
    }
  }

  const slot = panel.f.find(panel.render(), (node) => node.props?.name === 'playground.controller.session');
  const Telemetry = slot.props.data.telemetry.type;
  const telemetryTree = panel.f.render(Telemetry, {
    rows: [{ childId: 'c-tool-named', label: 'Named worker', state: 'running', updatedAt: '2026-12-01T10:00:00Z',
      caption: { text: '工具已返回 · playground_task', source: 'host' } }],
    onOpen: () => {},
  });
  const telemetryText = text(telemetryTree);
  assert.match(telemetryText, /Named worker · Tool returned · playground_task/);
  assert.doesNotMatch(telemetryText, /[\u4e00-\u9fff]/);
});

test('[B26] SelectedTaskInspector localizes spawn and fork providers instead of leaking raw spawn', async (t) => {
  for (const [language, expected] of [['zh', 'DSH 子智能体'], ['en', 'DSH subagent']]) {
    const panel = await codexSidebarFixture(t, undefined, {
      browser: { localStorage: { getItem: (key) => key.endsWith('ui-language') ? language : null } },
      taskRows: [
        { childId: 'spawned', label: 'Spawned worker', state: 'running', provider: 'spawn', mode: 'continuable', challenge: railChallenge },
        { childId: 'forked', label: 'Forked worker', state: 'running', provider: 'fork', mode: 'continuable', challenge: railChallenge },
      ],
    });
    for (const id of ['spawned', 'forked']) {
      const inspectorText = text(panel.selectTask(id));
      assert.ok(inspectorText.includes(expected), `${language} inspector for ${id} should include "${expected}"`);
      assert.doesNotMatch(inspectorText, /\b(?:spawn|fork)\b/i);
    }
  }
});

test('[B24 + B25] right-rail quick-list splits linking grace state and provides a persisted resizable splitter when compact', async (t) => {
  const storage = new Map();
  const now = Date.now();
  const panel = await codexSidebarFixture(t, undefined, {
    browser: {
      localStorage: {
        getItem: (key) => storage.has(key) ? storage.get(key) : null,
        setItem: (key, value) => storage.set(key, String(value)),
      },
    },
    taskRows: [
      { childId: 'active', label: 'Linked active', state: 'running', challenge: railChallenge, createdAt: now - 5000 },
      { childId: 'fresh', label: 'Linking child', state: 'running', createdAt: now - 3000 },
      { childId: 'stale', label: 'Older freeform', state: 'unknown', createdAt: now - 120_000 },
    ],
  });
  const { f } = panel;
  const quickList = () => f.expand(f.find(panel.sidebar(), (node) => node.type?.name === 'WorkspaceTaskQuickList'), ['WorkspaceTaskQuickList'], 'quick-list');
  assert.deepEqual(findAll(quickList(), (node) => node.type === 'h3').map(text), ['Rail challenge', '正在关联赛题…', '未关联赛题']);
  assert.equal(f.find(quickList(), (node) => node.props?.role === 'separator'), undefined, 'splitter only appears when a task is selected');

  panel.selectTask('active');
  const splitter = () => f.find(quickList(), (node) => node.props?.role === 'separator');
  const groupsBox = () => f.find(quickList(), (node) => node.props?.className === 'pg-workspace-task-groups');
  assert.equal(splitter().props['aria-orientation'], 'horizontal');
  assert.equal(splitter().props['aria-valuemin'], 64);
  assert.equal(splitter().props['aria-valuemax'], 420);
  assert.equal(splitter().props['aria-valuenow'], 180);
  assert.equal(groupsBox().props.style.height, '180px');
  assert.equal(groupsBox().props.style.maxHeight, '180px');

  splitter().props.onKeyDown({ key: 'ArrowDown', preventDefault() {} });
  assert.equal(splitter().props['aria-valuenow'], 204);
  assert.equal(groupsBox().props.style.height, '204px');
  assert.equal(groupsBox().props.style.maxHeight, '204px');
  assert.equal(JSON.parse(storage.get('playground.controller.pane')).quickListHeight, 204);

  splitter().props.onKeyDown({ key: 'Home', preventDefault() {} });
  assert.equal(splitter().props['aria-valuenow'], 64);
  splitter().props.onKeyDown({ key: 'End', preventDefault() {} });
  assert.equal(splitter().props['aria-valuenow'], 420);

  let captured = null;
  splitter().props.onPointerDown({ clientY: 200, pointerId: 7, currentTarget: { setPointerCapture: (id) => { captured = id; } } });
  assert.equal(captured, 7);
  splitter().props.onPointerMove({ clientY: 80 });
  assert.equal(splitter().props['aria-valuenow'], 300);
  splitter().props.onPointerUp();

  splitter().props.onDoubleClick();
  assert.equal(splitter().props['aria-valuenow'], 180);
  assert.equal(JSON.parse(storage.get('playground.controller.pane')).quickListHeight, 180);
});

test('[B25] right-rail scroll-fade observes inner content box and updates on same-count content height changes', async (t) => {
  let rows = [
    { childId: 't1', label: 'Short label', state: 'running', challenge: railChallenge },
    { childId: 't2', label: 'Second label', state: 'ended', challenge: railChallenge },
  ];
  const panel = await codexSidebarFixture(t, undefined, { taskRows: () => rows });
  const { f } = panel;
  panel.selectTask('t1');

  const observedTargets = [];
  let observerCallback = null;
  const listNode = {
    scrollHeight: 160,
    scrollTop: 0,
    clientHeight: 180,
    ownerDocument: {
      defaultView: {
        ResizeObserver: class {
          constructor(cb) { observerCallback = cb; }
          observe(target) { observedTargets.push(target); }
          disconnect() {}
        },
      },
    },
  };
  const contentNode = { kind: 'inner-content' };

  const quickElement = f.find(panel.sidebar(), (node) => node.type?.name === 'WorkspaceTaskQuickList');
  f.setCommitRefs((rendered) => {
    const groupsEl = f.find(rendered, (n) => n.props?.className === 'pg-workspace-task-groups');
    const innerEl = f.find(rendered, (n) => n.props?.className === 'pg-workspace-task-groups-inner');
    if (groupsEl?.props?.ref) groupsEl.props.ref.current = listNode;
    if (innerEl?.props?.ref) innerEl.props.ref.current = contentNode;
  });
  const view = renderWithEffects(f, quickElement, (node, extra) => f.render(node.type, { ...node.props, ...extra }));
  t.after(() => { f.setCommitRefs(null); view.unmount(); });

  let tree = view.update();
  assert.ok(observedTargets.includes(listNode), 'observes scroll container');
  assert.ok(observedTargets.includes(contentNode), 'observes inner content box');
  const scrollWrap = (t) => f.find(t, (n) => n.props?.className === 'pg-workspace-task-scroll-wrap');
  assert.equal(scrollWrap(tree).props['data-scroll-more'], undefined);

  // Same totalCount (2), but content wraps/expands so scrollHeight exceeds clientHeight.
  listNode.scrollHeight = 260;
  observerCallback();
  tree = view.update();
  assert.equal(scrollWrap(tree).props['data-scroll-more'], 'true');

  // Scrolling to bottom clears the bottom fade cue.
  listNode.scrollTop = 80;
  f.find(tree, (n) => n.props?.className === 'pg-workspace-task-groups').props.onScroll();
  tree = view.update();
  assert.equal(scrollWrap(tree).props['data-scroll-more'], undefined);
});

test('[M1] right-rail shows controller index pill only when 2+ controllers actually own tasks and routes cross-controller follow-up', async (t) => {
  for (const [language, quickPill, inspectorPill, followUpLabel] of [
    ['zh', '主控 #1', '主控 #1', '交给当前主控跟进'],
    ['en', 'Ctrl #1', 'Controller #1', 'Follow up in active controller'],
  ]) await t.test(language, async (t) => {
    const followed = [];
    const opened = [];
    const siblingRow = {
      childId: 'c1-child',
      label: 'C1 Worker',
      state: 'settled',
      mode: 'continuable',
      challenge: railChallenge,
      ownerControllerId: 'ctrl-1',
      ownerControllerIndex: 1,
    };
    const activeRow = {
      childId: 'c2-child',
      label: 'C2 Worker',
      state: 'running',
      mode: 'continuable',
      challenge: railChallenge,
      ownerControllerId: 'controller',
      ownerControllerIndex: 2,
    };
    const panel = await codexSidebarFixture(t, undefined, {
      browser: { localStorage: { getItem: (key) => key.endsWith('ui-language') ? language : null } },
      inspectController: async () => ({
        kind: 'existing',
        sessionId: 'controller',
        archived: false,
        blank: false,
        controllers: [
          { sessionId: 'ctrl-1', index: 1, archived: false, blank: false },
          { sessionId: 'controller', index: 2, archived: false, blank: false },
        ],
      }),
      taskRows: [siblingRow, activeRow],
    });
    panel.props.openTask = async (target) => { opened.push(target); };
    const { f } = panel;
    const quickList = f.expand(f.find(panel.sidebar(), (n) => n.type?.name === 'WorkspaceTaskQuickList'), ['WorkspaceTaskQuickList'], 'm1-quick');
    assert.ok(text(quickList).includes(quickPill), `${language} quick list shows ${quickPill} when 2+ controllers own tasks`);

    const inspector = panel.selectTask('c1-child');
    assert.ok(text(inspector).includes(inspectorPill), `${language} inspector shows ${inspectorPill}`);
    const followBtn = buttonLabeled(f, inspector, followUpLabel);
    assert.ok(followBtn, `${language} inspector renders ${followUpLabel} for sibling controller task`);

    // Opening the sibling child passes its ownerControllerId as parentSessionId.
    const openChildBtn = buttonLabeled(f, inspector, language === 'zh' ? '打开子智能体对话' : 'Open subagent chat');
    assert.ok(openChildBtn);
    await openChildBtn.props.onClick();
    assert.deepEqual(opened[0], { parentSessionId: 'ctrl-1', childSessionId: 'c1-child', mode: 'continuable' });

    // Clicking follow-up triggers draft prefill scoped to active controller with JSON-escaped data reference.
    await followBtn.props.onClick();
    const slot = f.find(panel.render(), (n) => n.props?.name === 'playground.controller.session');
    assert.equal(slot.props.data.pendingDraft?.controllerId, 'controller');
    assert.ok(slot.props.data.pendingDraft?.prompt.includes('"taskLabel":"C1 Worker"'));
    followed.push(slot.props.data.pendingDraft.prompt);
    assert.equal(followed.length, 1);
  });

  // Even when a second unused draft controller exists, if only 1 controller owns tasks, hide ownership pills.
  const singleOwnerPanel = await codexSidebarFixture(t, undefined, {
    inspectController: async () => ({
      kind: 'existing',
      sessionId: 'draft-ctrl',
      archived: false,
      blank: true,
      controllers: [
        { sessionId: 'controller', index: 1, archived: false, blank: false },
        { sessionId: 'draft-ctrl', index: 2, archived: false, blank: true },
      ],
    }),
    taskRows: [{ childId: 'solo', label: 'Solo worker', state: 'running', challenge: railChallenge, ownerControllerId: 'controller', ownerControllerIndex: 1 }],
  });
  const singleQuick = singleOwnerPanel.f.expand(
    singleOwnerPanel.f.find(singleOwnerPanel.sidebar(), (n) => n.type?.name === 'WorkspaceTaskQuickList'),
    ['WorkspaceTaskQuickList'],
    'm1-single',
  );
  assert.doesNotMatch(text(singleQuick), /主控 #1|Ctrl #1/);
  singleOwnerPanel.f.find(singleQuick, (n) => n.props?.['data-task-id'] === 'solo').props.onClick();
  const singleInspector = singleOwnerPanel.f.expand(
    singleOwnerPanel.f.find(singleOwnerPanel.sidebar(), (n) => n.type?.name === 'SelectedTaskInspector'),
    ['SelectedTaskInspector'],
    'm1-single-inspector',
  );
  assert.doesNotMatch(text(singleInspector), /主控 #1|Controller #1/);
});
