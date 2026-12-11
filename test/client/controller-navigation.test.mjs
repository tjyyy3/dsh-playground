import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buttonLabeled,
  codexSidebarFixture,
  findAll,
  historyRows,
  railAccount,
  railBase,
  railChallenge,
  renderWithEffects,
  settle,
  submitFinal,
  submitOlder,
  text,
  view,
} from './harness.mjs';

test('[task-nav] exact child round trip, scoped attribution, and a disappearing destination', async (t) => {
  const challenge = { id: 'a', title: 'Same title', baseUrl: railBase };
  const rows = ['a1', 'a2', 'b'].map((id) => ({
    childId: id, mode: 'continuable', state: 'running', label: 'Same title',
    challenge: id === 'b' ? { ...challenge, id: 'b' } : challenge,
  }));
  const panel = await codexSidebarFixture(t, undefined, { taskRows: rows });
  const { f } = panel;
  const opened = [], queries = [];
  const states = Object.fromEntries(rows.map(({ childId: id, challenge }, i) => [id, {
    task: { challengeId: challenge.id, title: 'Same title', baseUrl: railBase }, attemptIds: [20 + i],
  }]));
  const byId = Object.fromEntries(rows.map(({ childId: id }) => [id, { id, parentId: 'controller', workspaceId: 'ws',
    displayTitle: 'Same title', projectionValues: { playgroundTask: states[id] } }]));
  const catalog = { ids: ['b', 'a1', 'a2'], byId, projectionsBySession: {} };
  const items = [21, 20, 19].map((id) => ({ ...submitFinal, challengeId: 'a', authorId: railAccount, id }));
  const read = async (input) => {
    queries.push(input);
    if (input.action === 'attempt') return { ...items[0], baseUrl: railBase };
    assert.equal(input.action, 'my_attempts');
    return { ok: true, items, baseUrl: railBase };
  };
  const fail = () => assert.fail('navigation attempted a write');
  Object.assign(panel.props, { useSessions: (select) => select(catalog), renderSlot: (type, props) => ({ type, props }),
    openTask: (address) => opened.push(address), dispatchChallenge: fail, submission: fail, run: fail });
  f.find(panel.render(), (n) => n.type?.name === 'AuthStatusPanel').props.onStatusChange('authenticated', { id: railAccount }, railBase);
  const click = (tree, title) => buttonLabeled(f, tree, title).props.onClick();
  const tab = (label) => f.find(panel.render(), (n) => n.props?.role === 'tab' && text(n) === label).props.onClick();
  const child = (tree, name) => f.find(tree, (n) => n.type?.name === name);
  const render = (element, extra) => f.render(element.type, { ...element.props, ...extra });
  const page = (extra) => {
    const slot = f.find(panel.render(), (n) => n.type === 'playground.library' && n.props.section === 'submissions');
    const library = f.registrations.get('playground.library');
    return f.render(library.Component, { ...library.definition.inject(), ...slot.props,
      useSessions: panel.props.useSessions, useWorkspaces: panel.props.useWorkspaces, query: read,
      openTask: panel.props.openTask, useSessionAccess: () => true, refreshProjections: async () => {}, run: fail, submission: fail, ...extra });
  };
  tab('提交');
  assert.equal(page().props.selected, 'b');
  click(render(page()), '提交记录与评分');
  tab('主控');
  const selectSecond = () => f.find(panel.map(), (n) => n.props?.className === 'pg-constellation-node' && n.props['data-child-id'] === 'a2').props.onClick();
  selectSecond();
  const auth = f.find(panel.render(), (n) => n.type?.name === 'AuthStatusPanel').props.onStatusChange;
  auth('checking', undefined, railBase);
  click(panel.inspector(), '查看提交记录');
  assert.match(text(panel.sidebar()), /正在核对连接身份/);
  assert.equal(page().props.submissionDestination, undefined);
  auth('authenticated', { id: railAccount }, railBase);
  const oldLink = buttonLabeled(f, panel.inspector(), '查看提交记录');
  byId.a2.parentId = 'another-controller';
  panel.render();
  oldLink.props.onClick();
  assert.match(text(panel.sidebar()), /无法核对参赛任务或父子对话地址/);
  assert.equal(page().props.selected, 'b');
  byId.a2.parentId = 'controller';
  catalog.ids = ['b', 'a1'];
  click(panel.inspector(), '查看提交记录');
  const taskPage = page();
  assert.equal(taskPage.props.selected, 'a2');
  const task = child(render(taskPage), 'TaskPane');
  assert.equal(task.props.session.id, 'a2');
  const mounted = render(child(await f.mount(task), 'TaskHistory'));
  const historyRows = findAll(mounted, (n) => n.props?.className === 'pg-submit-history-row').map(text);
  assert.equal(historyRows.length, 3);
  assert.deepEqual(historyRows.filter((row) => row.includes('本对话')).map((row) => row.match(/#(\d+)/)[1]), ['21']);
  click(mounted, '#21');
  const scores = child(render(page()), 'ScoringPane');
  const scorecard = child(render(scores), 'Scorecard');
  assert.equal(scorecard.props.row.attempt.id, 21);
  assert.match(text(await f.mount(scorecard)), /71.5/);
  click(render(scorecard), '打开参赛任务');
  const detail = child(render(page()), 'TaskPane');
  await click(render(detail), '打开任务对话');
  assert.deepEqual(opened, [{ parentSessionId: 'controller', childSessionId: 'a2', mode: 'continuable' }]);
  assert.ok(queries.some((input) => input.challengeId === 'a' && input.action === 'my_attempts'));
  assert.ok(queries.some((input) => input.challengeId === 'a' && input.attemptId === 21));
  catalog.projectionsBySession.a2 = { state: 'loading' };
  const pending = page();
  assert.equal(pending.props.selected, 'a2');
  assert.doesNotMatch(text(render(pending)), /参赛任务已不可见/);
  assert.equal(child(render(pending), 'TaskPane'), undefined, 'a loading projection cannot expose task actions');
  await click(render(detail), '打开任务对话');
  assert.equal(opened.length, 1);
  catalog.projectionsBySession.a2 = { state: 'ready', values: byId.a2.projectionValues };
  assert.equal(page().props.selected, 'a2');
  assert.doesNotMatch(text(render(page())), /参赛任务已不可见/);
  const reconnecting = page({ account: undefined, authStatus: 'checking' });
  assert.equal(reconnecting.props.selected, 'a2');
  assert.match(text(render(reconnecting)), /正在读取任务状态/);
  assert.doesNotMatch(text(render(reconnecting)), /参赛任务已不可见|打开任务对话/);
  assert.equal(page({ authStatus: 'authenticated' }).props.selected, 'a2');
  delete catalog.projectionsBySession.a2;
  tab('主控');
  click(panel.inspector(), '查看提交记录');
  page();
  const staleOpen = buttonLabeled(f, render(child(render(page()), 'TaskPane')), '打开任务对话');
  const retainedChild = byId.a2;
  delete byId.a2;
  const lost = page();
  assert.equal(lost.props.selected, 'b');
  assert.match(text(render(lost)), /参赛任务已不可见/);
  await staleOpen.props.onClick();
  assert.equal(opened.length, 1);

  const selectFromRail = (tree, id) => f.find(render(child(tree, 'TaskRail')), (n) => n.props?.key === id).props.onClick();
  selectFromRail(render(lost), 'b');
  byId.a2 = retainedChild;
  catalog.ids.push('a2');
  assert.equal(page().props.selected, 'b');
  tab('主控');
  click(panel.inspector(), '查看提交记录');
  // The controller accepted A2, but Submissions first sees a catalog without it.
  catalog.ids = ['b', 'a1'];
  delete byId.a2;
  for (const ids of [['b', 'a1'], ['a1', 'b'], ['b', 'a1', 'a2']]) {
    catalog.ids = ids;
    if (ids.includes('a2')) byId.a2 = retainedChild;
    const failed = page();
    assert.equal(failed.props.selected, 'b');
    const tree = render(failed);
    assert.match(text(tree), /参赛任务已不可见/);
    assert.equal(child(tree, 'ScoringPane'), undefined);
    assert.equal(f.find(render(child(tree, 'TaskRail')), (n) => n.props?.['aria-pressed'] === true).props.key, 'b');
  }
  assert.equal(opened.length, 1);
  await click(render(child(render(page()), 'TaskPane')), '打开任务对话');
  assert.deepEqual(opened[1], { parentSessionId: 'controller', childSessionId: 'b', mode: 'continuable' });
  selectFromRail(render(page()), 'a1');
  assert.equal(page().props.selected, 'a1');
  assert.doesNotMatch(text(render(page())), /参赛任务已不可见/);
  tab('主控');
  click(panel.inspector(), '查看提交记录');
  assert.equal(page().props.selected, 'a2');

  tab('主控');
  click(panel.inspector(), '关闭详情');
  f.find(panel.map(), (n) => n.props?.className === 'pg-constellation-node' && n.props['data-child-id'] === 'a1').props.onClick();
  click(panel.inspector(), '查看提交记录');
  const retainedFirst = byId.a1;
  delete byId.a1;
  catalog.projectionsBySession.a2 = { state: 'idle' };
  const recovering = page();
  assert.equal(recovering.props.selected, 'a2');
  const projectionReader = child(render(recovering), 'SelectedTask');
  assert.equal(projectionReader.props.session.id, 'a2');
  assert.equal(child(render(recovering), 'TaskPane'), undefined);
  const refreshProjections = async () => { throw new Error('Projection temporarily unavailable'); };
  const failedDetail = await f.mount({ ...projectionReader, props: { ...projectionReader.props, refreshProjections } });
  assert.match(text(failedDetail), /Projection temporarily unavailable/);
  catalog.projectionsBySession.a2 = { state: 'ready', values: byId.a2.projectionValues };
  const restored = page();
  assert.equal(restored.props.selected, 'a2');
  const restoredTree = render(restored);
  assert.match(text(restoredTree), /参赛任务已不可见/);
  const restoredWorkflow = render(child(restoredTree, 'SelectedTask'), { refreshProjections });
  assert.equal(child(render(restoredWorkflow), 'TaskPane').props.session.id, 'a2');
  delete catalog.projectionsBySession.a2;
  byId.a1 = retainedFirst;
  tab('主控');
  click(panel.inspector(), '关闭详情');
  selectSecond();
  click(panel.inspector(), '查看提交记录');
  assert.equal(page().props.selected, 'a2');

  const openBeforeArchive = buttonLabeled(f, render(child(render(page()), 'TaskPane')), '打开任务对话');
  const useWorkspaces = panel.props.useWorkspaces;
  panel.props.useWorkspaces = (select) => useWorkspaces((workspace) => select({ ...workspace, archivedSessionIds: ['controller'] }));
  const archived = page();
  assert.equal(archived.props.selected, undefined);
  const archivedTree = render(archived);
  assert.match(text(archivedTree), /参赛任务已不可见/);
  assert.equal(child(archivedTree, 'TaskPane'), undefined);
  await openBeforeArchive.props.onClick();
  assert.equal(opened.length, 2);
});

for (const language of ['zh', 'en']) {
  test(`[task-nav] map toolbar shows my highest verified final score in ${language}`, async (t) => {
    const panel = await codexSidebarFixture(t, undefined, { browser: { localStorage: {
      getItem: (key) => key.endsWith('ui-language') ? language : null,
    } }, taskRows: [
      { childId: 'linked', state: 'unknown', challenge: railChallenge },
    ] });
    const { f } = panel;
    f.find(panel.render(), (node) => node.type?.name === 'AuthStatusPanel')
      .props.onStatusChange('authenticated', { id: railAccount }, railBase);
    const milestones = [
      { ...submitFinal, id: 21, challengeId: railChallenge.id, authorId: railAccount,
        createdAt: '2026-11-25T12:00:00Z', scoringState: { state: 'final', scoreIsFinal: true, displayScore: 90 } },
      { ...submitFinal, id: 22, challengeId: railChallenge.id, authorId: railAccount,
        createdAt: '2026-11-26T12:00:00Z', scoringState: { state: 'final', scoreIsFinal: true, displayScore: 20 } },
    ];
    const reader = f.find(panel.render(), (node) => node.type?.name === 'ControllerResultsReader');
    const view = renderWithEffects(f, reader, (node, props) => f.render(node.type, { ...node.props, ...props }));
    t.after(() => view.unmount());
    view.update({ ...reader.props, query: async () => ({ ok: true, baseUrl: railBase, items: milestones, milestones }) });
    await settle();
    const toolbar = f.find(panel.map(), (node) => node.props?.className === 'pg-collaboration-toolbar');
    assert.match(text(toolbar), language === 'en' ? /My best 90/ : /我的最佳 90/);
    assert.doesNotMatch(text(toolbar), language === 'en' ? /My best 20/ : /我的最佳 20/);
  });
}

test('[task-nav] selecting a map card preserves the stage and closing restores focus to the exact worker', async (t) => {
  const rows = ['first', 'second'].map((childId) => ({ childId, label: childId, mode: 'continuable', state: 'running', challenge: railChallenge }));
  const panel = await codexSidebarFixture(t, undefined, { taskRows: rows });
  const { f } = panel;
  f.find(panel.render(), (n) => n.props?.className === 'pg-controller-body').props.ref({ clientWidth: 1100 });
  panel.selectTask('second');
  assert.equal(text(f.find(panel.inspector(), (n) => n.type === 'h2')), 'second');
  assert.ok(panel.sidebar());
  assert.equal(f.find(panel.stage(), (n) => n.props?.className === 'pg-controller-map-stage').props.hidden, false);
  assert.ok(f.find(panel.stage(), (n) => n.type === 'native-content'));
  const focused = [];
  f.find(panel.map(), (n) => n.props?.['data-child-id'] === 'second').props.ref({ focus: () => focused.push('second') });
  buttonLabeled(f, panel.inspector(), '关闭详情').props.onClick();
  panel.render();
  panel.runEffects((effect) => effect.deps?.length === 3 && effect.deps[0] === '');
  assert.deepEqual(focused, ['second']);
  assert.doesNotMatch(text(panel.inspector()), /在协同图谱选择任务/);
  const QuickList = f.find(panel.render(), (node) => node.type?.name === 'WorkspaceTaskQuickList');
  assert.ok(QuickList);
  assert.match(text(f.render(QuickList.type, QuickList.props)), /本工作区任务速览/);
});

test('[task-nav] a failed task read does not claim the selected child is missing', async (t) => {
  let outcome = 'ready';
  const row = { childId: 'linked', state: 'running', challenge: railChallenge, mode: 'continuable' };
  const panel = await codexSidebarFixture(t, undefined, { taskRows: () => {
    if (outcome === 'error') throw new Error('Fixture read failed');
    return outcome === 'empty' ? [] : [row];
  } });
  const { f } = panel;
  f.find(panel.map(), (node) => node.props?.className === 'pg-constellation-node').props.onClick();
  const refresh = async () => {
    f.find(panel.sidebar(), (node) => node.props?.['aria-label'] === '刷新任务').props.onClick();
    panel.render();
    panel.runEffects((effect) => effect.deps?.[2] === panel.props.controllerTasks);
    await settle();
  };
  outcome = 'error';
  await refresh();
  assert.match(text(panel.inspector()), /无法读取任务/);
  assert.doesNotMatch(text(panel.inspector()), /所选子任务已不可见/);
  outcome = 'empty';
  await refresh();
  assert.match(text(panel.inspector()), /所选子任务已不可见/);
});

test('[task-nav] excludes author-mode children with cached or ready projections', async (t) => {
  const row = { childId: 'linked', mode: 'continuable', state: 'running', challenge: railChallenge };
  const panel = await codexSidebarFixture(t, undefined, { taskRows: [row] });
  const { f } = panel;
  const state = (mode) => ({ playgroundTask: { task: { challengeId: railChallenge.id, baseUrl: railBase, mode } } });
  const linked = { id: 'linked', parentId: 'controller', projectionValues: state('author') };
  const catalog = { ids: ['linked'], byId: { linked }, projectionsBySession: {} };
  const useSessions = (select) => select(catalog);
  Object.assign(panel.props, { useSessions, renderSlot: (type, props) => ({ type, props }) });
  assert.equal(f.find(panel.sidebar(), (node) => node.props?.['aria-label'] === '赛题进度'), undefined);
  f.find(panel.render(), (node) => node.props?.role === 'tab' && text(node) === '提交').props.onClick();
  const library = f.registrations.get('playground.library');
  const visibleTasks = () => {
    const slot = f.find(panel.render(), (node) => node.type === 'playground.library' && node.props.section === 'submissions');
    return f.render(library.Component, { ...library.definition.inject(), ...slot.props, useSessions, useWorkspaces: panel.props.useWorkspaces })
      .props.taskSessions.map(({ id }) => id);
  };
  for (const status of ['loading', 'error']) {
    catalog.projectionsBySession.linked = { state: status };
    assert.deepEqual(visibleTasks(), []);
  }
  linked.projectionValues = state('participate');
  assert.deepEqual(visibleTasks(), ['linked']);
  catalog.projectionsBySession.linked = { state: 'ready', values: state('author') };
  assert.deepEqual(visibleTasks(), []);
});

test('[task-nav] a partial history refresh keeps the last verified score', async (t) => {
  const panel = await codexSidebarFixture(t, undefined, { taskRows: [{ childId: 'linked', mode: 'continuable',
    state: 'unknown', challenge: railChallenge }] });
  const { f } = panel;
  const scored = { ...submitFinal, challengeId: railChallenge.id, authorId: railAccount, updatedAt: '2026-11-26T17:00:00Z' };
  const linked = { id: 'linked', parentId: 'controller', projectionValues: { playgroundTask: {
    task: { challengeId: railChallenge.id, baseUrl: railBase },
    receipt: { ...scored, attemptId: scored.id },
  } } };
  const catalog = { ids: ['linked'], byId: { linked }, projectionsBySession: {} };
  panel.props.useSessions = (select) => select(catalog);
  const response = (milestones, partial) => ({
    ok: true, baseUrl: railBase, items: milestones, milestones,
    ...(partial && { partial: { reasons: ['history_incomplete'] } }),
  });
  let result = response([scored]);
  panel.props.query = async () => result;
  const reader = () => f.find(panel.render(), (node) => node.type?.name === 'ControllerResultsReader');
  panel.openMap();
  const card = () => f.find(panel.map(), (node) => node.props?.className === 'pg-collaboration-toolbar');
  f.find(panel.render(), (node) => node.type?.name === 'AuthStatusPanel').props.onStatusChange('authenticated', { id: railAccount }, railBase);
  const view = renderWithEffects(f, reader(), (node, extra) => f.render(node.type, { ...node.props, ...extra }));
  t.after(() => view.unmount());
  view.update(reader().props);
  await settle();
  assert.match(text(card()), /最佳 71\.5/);
  assert.equal(f.find(card(), (node) => node.props?.['aria-label'] === '赛题进度'), undefined);

  const unscored = { ...scored, id: 27, status: 'scoring', scoringState: { state: 'evaluating' } };
  result = response([{ ...unscored, id: scored.id, updatedAt: '2026-11-26T16:30:00Z' }], true);
  panel.refresh();
  view.update(reader().props);
  await settle();
  assert.match(text(card()), /最佳 71\.5/);
  assert.equal(f.find(panel.sidebar(), (node) => node.type?.name === 'ControllerRailResults'), undefined);
  assert.match(text(panel.map()), /71\.5/);

  result = response([unscored], true);
  panel.refresh();
  view.update(reader().props);
  await settle();
  assert.match(text(card()), /最佳 71\.5/);

  result = { ...response([unscored], true), items: [
    { ...unscored, id: scored.id }, unscored,
  ] };
  panel.refresh();
  view.update(reader().props);
  await settle();
  assert.doesNotMatch(text(card()), /最佳 71\.5/);
  assert.doesNotMatch(text(card()), /最佳/);

  catalog.projectionsBySession.linked = { state: 'loading' };
  result = response([unscored], true);
  panel.refresh();
  view.update(reader().props);
  await settle();
  delete catalog.projectionsBySession.linked;
  result = response([unscored], true);
  panel.refresh();
  view.update(reader().props);
  await settle();
  assert.doesNotMatch(text(card()), /最佳 71\.5/);
  assert.doesNotMatch(text(card()), /最佳/);

  const otherScore = { ...submitOlder, challengeId: railChallenge.id, authorId: railAccount };
  result = { ...response([scored]), items: [], attemptEvidence: [scored, otherScore] };
  panel.refresh();
  view.update(reader().props);
  await settle();
  assert.match(text(card()), /最佳 71\.5/);
  result = response([], true);
  panel.refresh();
  view.update(reader().props);
  await settle();
  assert.match(text(card()), /最佳 71\.5/);
  result = { ...response([unscored], true), attemptEvidence: [unscored, { ...unscored, id: scored.id }] };
  panel.refresh();
  view.update(reader().props);
  await settle();
  assert.match(text(card()), /最佳 63/);

  delete linked.projectionValues.playgroundTask.receipt;
  result = response([scored]);
  panel.refresh();
  view.update(reader().props);
  await settle();
  assert.match(text(card()), /最佳 71\.5/);
  result = response([unscored]);
  panel.refresh();
  view.update(reader().props);
  await settle();
  assert.doesNotMatch(text(card()), /最佳 71\.5/);
  assert.doesNotMatch(text(card()), /最佳/);

  const evaluating = { ...unscored, id: 90, updatedAt: '2026-11-26T17:01:00Z', lastWorkerReceivedAt: '2026-11-26T17:14:00Z' };
  const olderJob = { ...evaluating, lastWorkerReceivedAt: '2026-11-26T17:08:00Z' };
  const publish = async (rows, partial) => {
    result = response(rows, partial);
    panel.refresh();
    view.update(reader().props);
    await settle();
  };
  await publish([evaluating]);
  await publish([{ ...scored, id: 90, updatedAt: evaluating.updatedAt }]);
  await publish([olderJob], true);
  assert.match(text(card()), /最佳 71\.5/);
  await publish([]);
  assert.doesNotMatch(text(card()), /#90/);
  await publish([olderJob], true);
  assert.match(text(card()), /最佳 71\.5/);
});

test('[task-nav] a verified unbound child opens read-only history and returns to its exact native chat', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const challenge = { ...railChallenge, title: 'Linked challenge' };
  const rows = ['bound', 'linked', 'decoy'].map((childId) => ({
    childId, label: childId, mode: 'continuable', state: 'running', challenge,
  }));
  const panel = await codexSidebarFixture(t, undefined, { taskRows: () => rows });
  const { f } = panel;
  const opened = [], reads = [];
  const attempt = { ...submitFinal, id: 21, challengeId: challenge.id, authorId: railAccount };
  const catalog = { ids: ['bound', 'decoy'], byId: Object.fromEntries(rows.map(({ childId }) =>
    [childId, { id: childId, parentId: 'controller', workspaceId: 'ws' }])), projectionsBySession: {} };
  catalog.byId.bound.projectionValues = { playgroundTask: {
    task: { challengeId: challenge.id, baseUrl: railBase }, attemptIds: [21],
  } };
  catalog.byId.linked.projectionValues = { playgroundTask: { attemptIds: [21] } };
  const fail = () => assert.fail('read-only history attempted a task action');
  Object.assign(panel.props, {
    useSessions: (select) => select(catalog), renderSlot: (type, props) => ({ type, props }),
    openTask: (address) => opened.push(address), dispatchChallenge: fail, submission: fail, run: fail, materials: fail,
  });
  f.find(panel.render(), (n) => n.type?.name === 'AuthStatusPanel').props.onStatusChange('authenticated', { id: railAccount }, railBase);
  const library = f.registrations.get('playground.library');
  const render = (node) => f.render(node.type, node.props);
  const component = (tree, name) => f.find(tree, (n) => n.type?.name === name);
  const page = () => {
    const slot = f.find(panel.render(), (n) => n.type === 'playground.library' && n.props.section === 'submissions');
    return f.render(library.Component, { ...library.definition.inject(), ...slot.props,
      useSessions: panel.props.useSessions, openTask: panel.props.openTask, useSessionAccess: () => true, refreshProjections: async () => {},
      useWorkspaces: (select) => select({ archivedSessionIds: [] }), archiveTask: fail, unarchiveTask: fail,
      run: fail, submission: fail, materials: fail, query: async (input) => {
        reads.push(input);
        if (input.action === 'attempt') return { ...attempt, baseUrl: railBase };
        if (input.action === 'challenge_leaderboard') return { ok: true, baseUrl: railBase, challengeId: challenge.id, sota: null, sampleCount: 0 };
        assert.equal(input.action, 'my_attempts');
        return { ok: true, baseUrl: railBase, items: [attempt, { ...attempt, id: 22, challengeId: 'other' }] };
      },
    });
  };
  f.find(panel.map(), (n) => n.props?.className === 'pg-constellation-node' && n.props['data-child-id'] === 'linked').props.onClick();
  buttonLabeled(f, panel.inspector(), '查看提交记录').props.onClick();
  const submit = page();
  assert.equal(submit.props.selected, 'linked');
  const tree = render(submit);
  assert.equal(component(tree, 'SelectedTask'), undefined);
  assert.equal(component(tree, 'TaskPane'), undefined);
  const rail = render(component(tree, 'TaskRail'));
  assert.match(text(f.find(rail, (n) => n.props?.['aria-current'] === 'true')), /linked.*只读提交历史/);
  const pane = component(tree, 'LinkedTaskPane');
  const content = render(pane);
  assert.match(text(content), /linked.*Linked challenge/);
  assert.deepEqual(findAll(content, (n) => n.type === 'button').map(text), ['打开任务对话']);
  const loaded = render(component(await f.mount(pane), 'TaskHistory'));
  const historyRows = findAll(loaded, (n) => n.props?.className === 'pg-submit-history-row');
  assert.equal(historyRows.length, 1);
  assert.match(text(historyRows[0]), /#21.*71\.5/);
  assert.doesNotMatch(text(historyRows[0]), /本对话/);
  buttonLabeled(f, loaded, '#21').props.onClick();
  const score = await f.mount(component(render(pane), 'Scorecard'));
  assert.match(text(score), /71\.5/);
  assert.doesNotMatch(text(score), /打开参赛任务/);
  assert.deepEqual(reads, [
    { action: 'my_attempts', limit: 20, challengeId: challenge.id, baseUrl: railBase, expectedAccountId: railAccount },
    { action: 'attempt', attemptId: 21, challengeId: challenge.id, baseUrl: railBase, sync: false, includeScoringDetails: true, expectedAccountId: railAccount },
    { action: 'challenge_leaderboard', challengeId: challenge.id, baseUrl: railBase },
  ]);
  const open = buttonLabeled(f, render(pane), '打开任务对话');
  await open.props.onClick();
  assert.deepEqual(opened, [{ parentSessionId: 'controller', childSessionId: 'linked', mode: 'continuable' }]);
  catalog.projectionsBySession.linked = { state: 'loading' };
  assert.equal(page().props.selected, 'linked');
  assert.doesNotMatch(text(render(page())), /参赛任务已不可见/);
  assert.equal(component(render(page()), 'TaskPane'), undefined);
  assert.equal(component(render(page()), 'LinkedTaskPane'), undefined);
  await open.props.onClick();
  assert.equal(opened.length, 1);
  catalog.projectionsBySession.linked = { state: 'ready', values: { playgroundTask: {
    task: { challengeId: challenge.id, baseUrl: railBase }, attemptIds: [21],
  } } };
  assert.equal(page().props.selected, 'linked');
  assert.equal(component(render(page()), 'LinkedTaskPane'), undefined);
  const selectedTask = component(render(page()), 'SelectedTask');
  assert.equal(selectedTask.props.session.id, 'linked');
  await buttonLabeled(f, render(render(render(selectedTask))), '打开任务对话').props.onClick();
  assert.deepEqual(opened[1], opened[0]);
  rows[1].challenge = { ...challenge, id: 'different' };
  t.mock.timers.tick(4000);
  await settle();
  const lost = page();
  assert.equal(lost.props.selected, 'bound');
  assert.match(text(render(lost)), /参赛任务已不可见/);
  await open.props.onClick();
  assert.equal(opened.length, 2);
});

test('[task-nav] current child directory, copy denial and current-run timing', async (t) => {
  const now = Date.now();
  const rows = ['one', 'two', 'unknown', 'external'].map((childId) => ({
    childId, label: childId, mode: childId === 'external' ? 'external' : 'continuable',
    state: 'running', createdAt: now - 60_000, activeSince: childId === 'unknown' ? undefined : now - 3000,
    liveEnd: { stopReason: 'error' },
  }));
  const panel = await codexSidebarFixture(t, undefined, { taskRows: rows });
  const { f } = panel;
  const catalog = { ids: ['one', 'two', 'unknown', 'external', 'controller'], byId: {
    controller: { cwd: '/controller' }, one: { cwd: '/first' }, two: { cwd: '/fallback' }, external: { cwd: '/unverified' },
  }, projectionsBySession: { two: { state: 'ready', values: { workingDirectory: '/second' } } } };
  panel.props.useSessions = (select) => select(catalog);
  const copies = [];
  t.mock.getter(globalThis, 'navigator', () => ({ clipboard: { writeText: async (value) => { copies.push(value); throw Error('denied'); } } }));
  const select = (id) => f.find(panel.map(), (n) => n.props?.['data-child-id'] === id && n.props.className === 'pg-constellation-node').props.onClick();
  const directory = () => f.find(panel.inspector(), (n) => n.props?.className === 'pg-controller-directory');
  for (const [id, label] of [['one', '/first'], ['two', '/second'], ['unknown', '未知'], ['external', '未知']]) {
    select(id);
    const path = f.find(directory(), (n) => n.type === 'code');
    assert.equal(text(path), label === '未知' ? '' : label);
    assert.doesNotMatch(text(directory()), /controller|unverified/);
    if (id === 'one' || id === 'two') {
      assert.match(text(panel.inspector()), /本轮开始于.*本轮用时/);
      await buttonLabeled(f, directory(), '复制路径').props.onClick();
      assert.equal(text(f.find(directory(), (n) => n.type === 'code')), label);
      assert.match(text(panel.inspector()), /请选择文本|选择文本后复制/);
    } else {
      if (id === 'unknown') assert.doesNotMatch(text(panel.inspector()), /本轮用时/);
      assert.equal(directory(), undefined);
      assert.doesNotMatch(text(directory()), /复制路径/);
    }
    buttonLabeled(f, panel.inspector(), '关闭详情').props.onClick();
  }
  assert.deepEqual(copies, ['/first', '/second']);
});
