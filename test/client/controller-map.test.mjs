import assert from 'node:assert/strict';
import { collaborationMapCss } from '../../src/client/controller/collaboration-map-styles.js';
import {
  PANORAMA_OVERRIDES_KEY,
  applyPanoramaOverrides,
  hideAutoStandalone,
  loadPanoramaOverrides,
  reassignAutoStandalone,
  restoreAutoStandalone,
  savePanoramaOverrides,
} from '../../src/client/controller/panorama-overrides.js';
import test from 'node:test';
import { createControllerTasks } from '../../lib/controller/tasks.js';
import {
  buttonLabeled,
  buttonLabelled,
  challengeCard,
  challengeDetail,
  challengeDrawerHarness,
  codexSidebarFixture,
  controllerHandoffHarness,
  deferred,
  existingController,
  findAll,
  focusDom,
  heading,
  noticeQuery,
  noticeScope,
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
  singleNotice,
  text,
  view,
} from './harness.mjs';

const anchorFor = (tree, challenge) => findAll(tree, (node) => node.props?.className === 'pg-constellation-branch-anchor')
  .find((node) => findAll(node, (child) => child.props?.className === 'pg-constellation-branch-meta')
    .some((meta) => text(meta).includes(challenge.id)));
const isDirectedEdge = (node) => ['depends', 'reviews'].includes(node.props?.['data-kind']);
const mapBranches = (tree) => findAll(tree, (node) => node.props?.className === 'pg-collaboration-group pg-constellation-branch');

test('[hub] all challenges share one canvas, running branches sort first and history ghosts', async (t) => {
  const challenges = [
    { ...railChallenge, id: 'historic', title: 'Historic' },
    { ...railChallenge, id: 'pending', title: 'Pending' },
    { ...railChallenge, id: 'active-a', title: 'Active A' },
    { ...railChallenge, id: 'active-b', title: 'Active B' },
    { ...railChallenge, id: 'failed', title: 'Failed' },
  ];
  const panel = await codexSidebarFixture(t, undefined, { taskRows: [
    { childId: 'history', state: 'ended', challenge: challenges[0] },
    { childId: 'pending', state: 'waiting', challenge: challenges[1] },
    ...['a1', 'a2'].map((childId) => ({ childId, state: 'running', challenge: challenges[2] })),
    { childId: 'b1', state: 'running', challenge: challenges[3] },
    { childId: 'failed', state: 'error', challenge: challenges[4] },
  ] });
  const { f } = panel;
  const map = panel.map();
  assert.equal(findAll(map, (node) => node.type === 'select').length, 0);
  assert.equal(findAll(map, (node) => node.props?.className === 'pg-collaboration-graph').length, 1);
  assert.equal(findAll(map, (node) => node.props?.className === 'pg-collaboration-hub').length, 1);
  assert.equal(text(f.find(map, (node) => node.props?.className === 'pg-collaboration-hub')), 'HUB 工作区主控 3 并发执行中');
  const branches = mapBranches(map);
  assert.deepEqual(branches.map((branch) => branch.props['aria-label'].split(' · ')[0]), ['Active A', 'Active B', 'Historic', 'Pending', 'Failed']);
  assert.deepEqual(branches.map((branch) => branch.props['data-ghost']), [false, false, true, false, false]);
  assert.ok(buttonLabeled(f, map, '全部 (5 题 · 6 任务)'));
  assert.ok(buttonLabeled(f, map, '仅运行中 (2 题 · 3)'));
  assert.equal(branches[2].props.style['--pg-map-cols'], 1);
  assert.equal(f.find(branches[2], (node) => node.props?.['data-child-id'] === 'history').props.style['--pg-map-column'], 1);
  anchorFor(map, challenges[0]).props.onClick();
  const focused = mapBranches(panel.map());
  assert.equal(focused[2].props['data-ghost'], false);
  assert.equal(focused[2].props['data-focused'], true);
  assert.match(text(f.find(panel.map(), (node) => node.props?.className === 'pg-collaboration-challenge')), /Focused|当前聚焦.*Historic/);
  assert.equal(f.find(panel.map(), (node) => node.type?.name === 'ChallengeActionBar').props.challenge.id, 'historic');
  f.find(panel.map(), (node) => node.props?.['data-child-id'] === 'b1').props.onClick();
  assert.equal(f.find(panel.map(), (node) => node.type?.name === 'ChallengeActionBar').props.challenge.id, 'active-b');
  f.find(panel.map(), (node) => node.props?.['data-filter'] === 'running').props.onClick();
  assert.deepEqual(mapBranches(panel.map()).map((branch) => branch.props.hidden), [false, false, true, true, true]);
  f.find(panel.map(), (node) => node.props?.className === 'pg-collaboration-filter' && text(node).startsWith('全部')).props.onClick();
  assert.ok(mapBranches(panel.map()).every((branch) => !branch.props.hidden));
});

test('[hub] explicit destination and selected-task navigation reveal non-running focus targets', async (t) => {
  const challenge = { ...railChallenge, id: 'handled', title: 'Handled destination' };
  const rows = [
    { childId: 'active', challenge: railChallenge, state: 'running' },
    { childId: 'target', challenge, state: 'ended' },
  ];
  const panel = await codexSidebarFixture(t, undefined, { taskRows: rows });
  const { f } = panel;
  let destination = { ...challenge };
  let selectedTask;
  let focused;
  const renderSlot = panel.props.renderSlot;
  let hostMap;
  panel.props.renderSlot = (name, data) => {
    if (name === 'playground.controller.session') hostMap = data.map;
    return renderSlot(name, data);
  };
  panel.render();
  const element = { type: hostMap.type, props: {
    ...hostMap.props, rows, selectedTask, destination,
    onSelect: (row) => { selectedTask = row.childId; }, renderChallengeActions: (group) => {
      focused = group;
      return createMapElement('output', { className: 'map-focus-result' }, group.challenge.id);
    } } };
  const createMapElement = (type, props, ...children) => ({ type, props: { ...props, children } });
  const mounted = renderWithEffects(f, element, (node, extra) => f.expand(
    f.render(node.type, { ...node.props, ...extra }), ['CollaborationMap', 'ChallengeGroup', 'WorkerCard'], 'navigation'));
  t.after(() => mounted.unmount());
  const read = () => mounted.update({ selectedTask, destination });
  const allFilter = (tree) => f.find(tree, (node) => node.props?.className === 'pg-collaboration-filter'
    && text(node).startsWith('全部'));
  const runningFilter = (tree) => f.find(tree, (node) => node.props?.['data-filter'] === 'running');
  const assertFocused = (tree, visible) => {
    assert.deepEqual([allFilter(tree).props['aria-pressed'], runningFilter(tree).props['aria-pressed']], [true, false]);
    assert.deepEqual(mapBranches(tree).map((branch) => [branch.props['data-challenge-key'] === challengeKeyFor(challenge),
      branch.props.hidden, branch.props['data-focused']]), [[false, false, false], [true, visible, true]]);
    assert.equal(focused.challenge.id, challenge.id);
    assert.equal(text(f.find(tree, (node) => node.props?.className === 'map-focus-result')), challenge.id);
  };
  function challengeKeyFor(value) { return JSON.stringify([value.baseUrl, value.id]); }
  const runningTree = read();
  runningFilter(runningTree).props.onClick();
  assert.deepEqual(mapBranches(read()).map((branch) => branch.props.hidden), [false, true]);
  selectedTask = 'target';
  assertFocused(read(), false);
  f.find(read(), (node) => node.props?.['data-child-id'] === 'active').props.onClick();
  assert.equal(text(f.find(read(), (node) => node.props?.className === 'map-focus-result')), railChallenge.id);
  destination = { ...challenge };
  assertFocused(read(), false);
});

test('[phase2] historical external tasks retain unknown provider attribution in the map and inspector', async (t) => {
  const rows = [
    { childId: 'external', mode: 'external', state: 'settled', terminalText: 'Historical result' },
    { childId: 'native', mode: 'continuable', state: 'unknown' },
    { childId: 'one-shot', mode: 'one-shot', state: 'ended' },
    { childId: 'codex', mode: 'external', provider: 'codex', state: 'settled', terminalText: 'Historical Codex result' },
  ];
  for (const language of ['zh-CN', 'en']) {
    const panel = await codexSidebarFixture(t, undefined, { browser: { localStorage: { getItem: () => language } }, taskRows: rows });
    const labels = language === 'en' ? ['Unknown provider', 'DSH subagent', 'DSH subagent', 'Codex']
      : ['提供方未知', 'DSH 子智能体', 'DSH 子智能体', 'Codex'];
    panel.f.find(panel.stage(), (node) => node.props?.['aria-label'] === (language === 'en' ? 'Collaboration map' : '协同图谱')).props.onClick();
    for (const [index, row] of rows.entries()) {
      const card = panel.f.find(panel.map(), (node) => node.props?.['data-child-id'] === row.childId);
      assert.ok(card.props['aria-label'].includes(labels[index]));
      card.props.onClick();
      assert.ok(text(panel.inspector()).includes(labels[index]));
      if (row.childId === 'external') {
        assert.doesNotMatch(text(card), /DSH|Codex/);
        assert.doesNotMatch(text(panel.inspector()), /DSH|Codex/);
      }
    }
  }
});

test('[phase2] header switching hides native content without replacing the native slot or inspector selection', async (t) => {
  const panel = await codexSidebarFixture(t, undefined, { taskRows: [
    { childId: 'first', label: 'First worker', state: 'ended', liveEnd: { stopReason: 'completed', lastAssistantMessage: [{ type: 'text', text: 'First output' }] } },
    { childId: 'second', label: 'Second worker', state: 'ended', liveEnd: { stopReason: 'completed', lastAssistantMessage: [{ type: 'text', text: 'Second output' }] } },
  ] });
  const { f } = panel;
  const slot = (tree) => f.find(tree, (node) => node.type === 'native-content');
  const native = (tree) => f.find(tree, (node) => node.props?.className === 'pg-controller-native-stage');
  const mapStage = (tree) => f.find(tree, (node) => node.props?.className === 'pg-controller-map-stage');
  const before = panel.stage();
  assert.equal(native(before).props.style.display, 'flex');
  assert.equal(mapStage(before).props.hidden, true);
  assert.equal(slot(before).props.slot, 'conversation.content');
  assert.deepEqual(slot(before).props.input, { variant: 'embedded', phase: 'active', hero: false });
  panel.openMap();
  const mapped = panel.stage();
  assert.equal(native(mapped).props.style.display, 'none');
  assert.equal(mapStage(mapped).props.hidden, false);
  assert.deepEqual(slot(mapped).props.input, slot(before).props.input);
  assert.equal(slot(mapped).props.options.slots.views, slot(before).props.options.slots.views, 'map retains the native chat view adapter');
  panel.selectTask('second');
  assert.match(text(panel.inspector()), /Second worker.*Second output/);
  assert.doesNotMatch(text(panel.inspector()), /First worker|First output/);
  assert.equal(findAll(panel.inspector(), (node) => node.props?.className === 'pg-constellation-node').length, 0);
  assert.equal(mapStage(panel.stage()).props.hidden, false);
  buttonLabeled(f, panel.stage(), '对话').props.onClick();
  assert.equal(native(panel.stage()).props.style.display, 'flex');
  assert.equal(mapStage(panel.stage()).props.hidden, true);
  assert.match(text(panel.inspector()), /Second output/);
  panel.openMap();
  assert.equal(f.find(panel.map(), (node) => node.props?.['data-child-id'] === 'second').props['aria-pressed'], true);
});

test('[phase2] telemetry excludes maintenance, preserves the full caption and opens the map without selecting a worker', async (t) => {
  const caption = 'Inspecting the newest verified candidate and its complete scientific result';
  const rows = [
    { childId: 'old', label: 'Older worker', state: 'running', updatedAt: '2026-12-01T10:00:00Z', caption: { text: 'Older caption' } },
    { childId: 'new', label: 'Current worker', state: 'running', updatedAt: '2026-12-01T11:00:00Z', caption: { text: caption } },
    { childId: 'ended', label: 'Ended worker', state: 'ended', updatedAt: '2026-12-01T12:00:00Z', caption: { text: 'Finished caption' } },
    { childId: 'maintenance', label: 'Maintenance', category: 'maintenance', state: 'running', updatedAt: '2026-12-02T12:00:00Z', caption: { text: 'Do not show maintenance' } },
  ];
  const panel = await codexSidebarFixture(t, undefined, { taskRows: rows });
  const { f } = panel;
  const telemetry = () => f.find(panel.stage(), (node) => node.props?.className === 'pg-collaboration-telemetry');
  assert.match(telemetry().props['aria-label'], /2.*运行中.*0.*待处理/);
  assert.ok(telemetry().props['aria-label'].includes(caption));
  assert.doesNotMatch(text(telemetry()), /Do not show maintenance|Older caption|Finished caption/);
  assert.equal(f.find(telemetry(), (node) => node.props?.className === 'pg-collaboration-caption').props.title, `Current worker · ${caption}`);
  telemetry().props.onClick();
  assert.equal(f.find(panel.stage(), (node) => node.props?.className === 'pg-controller-map-stage').props.hidden, false);
  assert.ok(f.find(panel.sidebar(), (node) => node.type?.name === 'WorkspaceTaskQuickList'));
  assert.doesNotMatch(text(panel.inspector()), /在协同图谱选择任务/);
  assert.equal(findAll(panel.map(), (node) => node.props?.className === 'pg-constellation-node' && node.props['aria-pressed']).length, 0);
});

test('[phase2 capsule] the capsule toggles map and chat from every controller stage without changing navigation entries', async (t) => {
  const panel = await codexSidebarFixture(t, undefined, { taskRows: [{ childId: 'worker', state: 'running', challenge: railChallenge }] });
  const { f } = panel;
  let content;
  const renderSlot = panel.props.renderSlot;
  panel.props.renderSlot = (name, input) => {
    if (name === 'playground.controller.session') content = input;
    return renderSlot(name, input);
  };
  const capsule = () => f.find(panel.stage(), (node) => node.props?.className === 'pg-collaboration-telemetry');
  for (const stage of ['chat', 'trajectory']) {
    panel.render(); content.onStageChange(stage);
    capsule().props.onClick();
    panel.render();
    assert.equal(content.stage, 'map', `${stage} enters map`);
    capsule().props.onClick();
    panel.render();
    assert.equal(content.stage, 'chat', 'a second capsule click returns to chat');
    assert.equal(capsule().props['aria-pressed'], false);
    assert.match(capsule().props['aria-label'], /^打开协同图谱/);
    assert.doesNotMatch(text(capsule()), /查看图谱|返回对话/);
  }
  capsule().props.onClick();
  assert.equal(capsule().props['aria-pressed'], true);
  assert.match(capsule().props['aria-label'], /^返回主控对话/);
  assert.doesNotMatch(text(capsule()), /查看图谱|返回对话/);
  buttonLabeled(f, panel.stage(), '协同图谱').props.onClick();
  panel.render();
  assert.equal(content.stage, 'map', 'explicit map navigation stays one-way');
});

test('[phase2 capsule] toggling retains map selection, filter and native chat adapter without focusing the map heading', async (t) => {
  const second = { ...railChallenge, id: 'other-challenge', title: 'Other challenge' };
  const panel = await codexSidebarFixture(t, undefined, { taskRows: [
    { childId: 'first', label: 'First worker', state: 'unknown', challenge: railChallenge },
    { childId: 'second', label: 'Second worker', state: 'ended', challenge: second,
      liveEnd: { stopReason: 'completed', lastAssistantMessage: [{ type: 'text', text: 'Keep this result' }] } },
  ] });
  const { f } = panel;
  panel.selectTask('second');
  const capsule = () => f.find(panel.stage(), (node) => node.props?.className === 'pg-collaboration-telemetry');
  const mapped = panel.stage();
  const adapter = f.find(mapped, (node) => node.type === 'native-content').props.options.slots.views;
  const picker = anchorFor(mapped, railChallenge);
  picker.props.onClick();
  let headingFocus = 0;
  f.find(mapped, (node) => node.type === 'h2' && text(node) === '协同图谱').props.ref({ focus: () => headingFocus++ });
  capsule().props.onClick();
  assert.equal(f.find(panel.stage(), (node) => node.props?.className === 'pg-controller-native-stage').props.style.display, 'flex');
  capsule().props.onClick();
  const returned = panel.stage();
  const choice = anchorFor(returned, railChallenge);
  assert.equal(choice.props['aria-pressed'], true);
  assert.ok(f.find(returned, (node) => node.props?.['data-child-id'] === 'first').props['aria-pressed']);
  assert.match(text(panel.inspector()), /First worker/);
  assert.equal(f.find(returned, (node) => node.type === 'native-content').props.options.slots.views, adapter);
  panel.runEffects((effect) => effect.deps?.length === 3 && effect.deps[2] === 'map');
  assert.equal(headingFocus, 0, 'capsule toggling must not scroll the map back to its heading');
});

test('[phase2 capsule] map counts describe linked tasks independently of submission attempts', async (t) => {
  const panel = await codexSidebarFixture(t, undefined, { taskRows: [
    { childId: 'reading', label: 'Read challenge', mode: 'continuable', state: 'settled', attemptCount: 8, challenge: railChallenge },
  ] });
  const { f } = panel;
  const map = panel.map();
  assert.equal(findAll(map, (node) => node.props?.className === 'pg-constellation-node').length, 1);
  assert.match(text(f.find(map, (node) => node.props?.className === 'pg-collaboration-hub')), /1 个执行单元/);
  assert.equal(f.find(map, (node) => node.props?.className === 'pg-collaboration-scope'), undefined);
});

test('[phase2] telemetry pending quotas are scoped to the verified account and platform', async (t) => {
  const rows = ['same', 'other-account', 'other-platform'].map((childId) => ({ childId, mode: 'continuable', state: 'running', challenge: railChallenge }));
  const panel = await codexSidebarFixture(t, undefined, { taskRows: rows });
  const { f } = panel;
  const byId = Object.fromEntries(rows.map(({ childId }) => [childId, { id: childId, parentId: 'controller', workspaceId: 'ws', projectionValues: {
    playgroundTask: { task: { challengeId: railChallenge.id, baseUrl: childId === 'other-platform' ? 'https://other.example.test' : railBase },
      submission: { ...railQuota, requestId: childId, expectedAccount: { id: childId === 'other-account' ? 'someone-else' : railAccount } } },
  } }]));
  panel.props.useSessions = (select) => select({ ids: Object.keys(byId), byId, projectionsBySession: {} });
  const signIn = (id, base = railBase) => f.find(panel.render(), (node) => node.type?.name === 'AuthStatusPanel').props.onStatusChange('authenticated', { id }, base);
  const label = () => f.find(panel.stage(), (node) => node.props?.className === 'pg-collaboration-telemetry').props['aria-label'];
  signIn(railAccount);
  assert.match(label(), /3.*运行中.*1.*待处理/);
  signIn('unrelated-account');
  assert.match(label(), /3.*运行中.*0.*待处理/);
  signIn(railAccount, 'https://unrelated.example.test');
  assert.match(label(), /3.*运行中.*0.*待处理/);
});

test('[phase2 review] telemetry consumes a decision receipt before the old projection refreshes', async (t) => {
  const panel = await rightRailFixture(t, { rows: [{ childId: railSession, mode: 'continuable', state: 'ended', challenge: railChallenge }] });
  let projected = { ...railQuota };
  const controller = review146ControllerState(panel, () => review146Ready(projected));
  controller.signIn(railAccount);
  const label = () => panel.f.find(panel.stage(), (node) => node.props?.className === 'pg-collaboration-telemetry').props['aria-label'];
  assert.match(label(), /· 1 待处理/);
  assert.ok(panel.button(panel.renderElement(controller.workflow()), railQuotaLabel));
  const version = (request) => JSON.stringify([request.requestId, request.status]);
  const request = { ...projected, status: 'dispatched' };
  const key = JSON.stringify([railAccount, railBase, 'ws', railSession, railChallenge.id, undefined]);
  panel.props.submissionChanges.set(new Map([[key, { version: version(request), previous: new Set([version(projected)]), request }]]));
  assert.equal(panel.button(panel.renderElement(controller.workflow()), railQuotaLabel), undefined);
  assert.match(label(), /· 0 待处理/, 'accepted decision and attention count must agree while the projection is stale');
  projected = { ...railQuota, requestId: 'next-confirmation' };
  assert.match(label(), /· 1 待处理/, 'an earlier receipt cannot suppress a new decision');
});

test('[phase2 review] telemetry excludes quota requests that the attention action cannot offer', async (t) => {
  const panel = await rightRailFixture(t, { rows: [{ childId: railSession, mode: 'continuable', state: 'ended', challenge: railChallenge }] });
  let projected = railQuota;
  const controller = review146ControllerState(panel, () => review146Ready(projected));
  controller.signIn(railAccount);
  const label = () => panel.f.find(panel.stage(), (node) => node.props?.className === 'pg-collaboration-telemetry').props['aria-label'];
  for (const fields of [{ workspaceId: 'other-workspace' }, { baseUrl: 'https://other.example.test' }, { policy: { askFirst: false } }]) {
    projected = { ...railQuota, ...fields };
    assert.equal(panel.button(panel.renderElement(controller.workflow()), railQuotaLabel), undefined);
    assert.match(label(), /· 0 待处理/, JSON.stringify(fields));
  }
});

test('[phase2 review] map keeps child projections readable with the rail hidden and stops off the controller page', async (t) => {
  const panel = await codexSidebarFixture(t, undefined, { taskRows: [{
    childId: railSession, mode: 'continuable', state: 'ended', challenge: railChallenge,
    liveEnd: { stopReason: 'completed' }, attemptCount: 1,
  }] });
  const { f } = panel;
  const reads = [];
  panel.props.useSessionAccess = () => true;
  panel.props.refreshProjections = async (id) => reads.push(id);
  panel.props.useSessions = (select) => select({ ids: [railSession], byId: {
    [railSession]: { id: railSession, parentId: 'controller', workspaceId: 'ws' },
  }, projectionsBySession: {} });
  const readers = () => findAll(panel.render(), (node) => node.type?.name === 'RailProjectionReader');
  assert.equal(readers().length, 1);
  f.find(panel.render(), (node) => node.props?.['aria-label'] === '隐藏任务侧栏').props.onClick();
  panel.openMap();
  assert.equal(readers().length, 1);
  const reader = readers()[0];
  f.render(reader.type, reader.props);
  panel.runEffects((effect) => effect.deps?.[0]?.pending);
  await settle();
  assert.deepEqual(reads, [railSession]);
  buttonLabeled(f, panel.stage(), '对话').props.onClick();
  assert.equal(readers().length, 0);
  panel.openMap();
  f.find(panel.render(), (node) => node.props?.role === 'tab' && text(node) === '赛题').props.onClick();
  assert.equal(readers().length, 0);
});

test('[phase2 review] linked multi-task handoffs retain their challenge after the full task list arrives', async (t) => {
  const firstChallenge = { id: 'unrelated-first', title: 'Unrelated first challenge', baseUrl: noticeScope };
  const requestedChallenge = { id: challengeCard.id, title: 'Requested challenge', baseUrl: noticeScope };
  const first = { childId: 'unrelated', label: 'Unrelated active worker', state: 'running', challenge: firstChallenge };
  const targets = ['requested-1', 'requested-2'].map((childId) => ({ childId, label: childId, state: 'unknown', challenge: requestedChallenge }));
  const fullPoll = deferred();
  const h = await controllerHandoffHarness(t, {
    workspaceId: 'one', inspections: { one: existingController('main-one') }, query: noticeQuery(singleNotice),
    dispatch: ({ sessionId }) => ({ kind: 'linked', sessionId, childIds: targets.map(({ childId }) => childId) }),
    controllerTasks: () => fullPoll.promise,
    controllerChallengeTasks: async () => ({ kind: 'ready', linkedChildIds: targets.map(({ childId }) => childId), rows: targets }),
  });
  await buttonLabeled(h.f, await h.notices(), '协调参赛').props.onClick();
  h.chooseModalWorkspace('one');
  await h.modalButton('确认交给主控').props.onClick();
  const visibleGroup = () => h.f.find(h.view(), (node) => node.props?.className === 'pg-collaboration-challenge');
  assert.match(text(visibleGroup()), /Requested challenge/);
  await h.refresh();
  fullPoll.resolve({ kind: 'ready', rows: [first, ...targets] });
  await settle();
  assert.match(text(visibleGroup()), /Requested challenge/);
  const map = h.f.find(h.view(), (node) => node.type === 'controller-slot').props.data.map;
  assert.deepEqual(map.props.destination, { baseUrl: noticeScope, id: challengeCard.id });
  const delayedMap = () => {
    h.f.effects.length = 0;
    return h.f.expand(map, ['CollaborationMap', 'ChallengeGroup', 'WorkerCard'], 'delayed-native-map');
  };
  let mounted = delayedMap();
  assert.match(text(h.f.find(mounted, (node) => node.props?.className === 'pg-collaboration-challenge')), /Requested challenge/);
  const cleanups = h.f.effects.splice(0).map((effect) => effect());
  t.after(() => cleanups.reverse().forEach((cleanup) => cleanup?.()));
  anchorFor(mounted, firstChallenge).props.onClick();
  mounted = delayedMap();
  assert.match(text(h.f.find(mounted, (node) => node.props?.className === 'pg-collaboration-challenge')), /Unrelated first challenge/,
    'after reaching the handoff destination, the user can still select another challenge');
});

test('[phase2 review] multiple projection failures stay in one notice inside the scrolling pane', async (t) => {
  const rows = Array.from({ length: 24 }, (_, index) => ({ childId: `worker-${index}`, mode: 'continuable', state: 'unknown', challenge: railChallenge }));
  const panel = await codexSidebarFixture(t, undefined, { taskRows: rows });
  Object.assign(panel.props, {
    useSessionAccess: () => true, refreshProjections: async () => {},
    useSessions: (select) => select({ ids: rows.map((row) => row.childId),
      byId: Object.fromEntries(rows.map(({ childId }) => [childId, { id: childId, parentId: 'controller', workspaceId: 'ws' }])),
      projectionsBySession: Object.fromEntries(rows.map(({ childId }) => [childId, { state: 'error' }])) }),
  });
  const { f } = panel;
  const rendered = f.expand(panel.render(), ['RailProjectionReader'], 'projection-layout');
  assert.equal((rendered.props.children || []).flat(Infinity).filter((node) => node?.props?.className === 'pg-error').length, 0);
  const disposers = f.effects.splice(0).filter((effect) => effect.deps?.[2] === true).map((effect) => effect());
  t.after(() => disposers.forEach((dispose) => dispose?.()));
  const notices = (tree) => findAll(tree, (node) => node.props?.['data-projection-errors']);
  const content = f.find(panel.sidebar(), (node) => node.props?.className === 'pg-controller-task-content');
  assert.equal(notices(content).length, 1);
  assert.match(text(notices(content)[0]), /24 个任务/);
  f.find(panel.render(), (node) => node.props?.['aria-label'] === '隐藏任务侧栏').props.onClick();
  panel.openMap();
  assert.equal(notices(panel.map()).length, 1);
  assert.match(text(notices(panel.map())[0]), /24 个任务/);
  assert.equal(notices(panel.sidebar()).length, 0);
  disposers.forEach((dispose) => dispose?.());
  assert.equal(notices(panel.map()).length, 0, 'resolved or unmounted readers clear their failure reports');
});

test('[phase2] empty and maintenance-only maps do not invent competition workers or telemetry', async (t) => {
  for (const rows of [[], [{ childId: 'maintenance', category: 'maintenance', state: 'running', label: 'Background sync' }]]) {
    const panel = await codexSidebarFixture(t, undefined, { taskRows: rows });
    const { f } = panel;
    assert.equal(f.find(panel.stage(), (node) => node.props?.className === 'pg-collaboration-telemetry'), undefined);
    assert.equal(findAll(panel.map(), (node) => node.props?.className === 'pg-collaboration-group').length, 0);
    if (!rows.length) assert.match(text(panel.map()), /暂无任务/);
    else {
      const disclosure = f.find(panel.map(), (node) => node.type === 'details');
      assert.ok(!disclosure.props.open);
      assert.match(text(disclosure), /后台维护.*Background sync/);
      assert.equal(findAll(disclosure, (node) => node.props?.className === 'pg-constellation-node').length, 1);
    }
  }
});

test('[phase2] map failure exposes a retry and recovers to the real empty state', async (t) => {
  let failed = true;
  const panel = await codexSidebarFixture(t, undefined, { taskRows: () => {
    if (failed) throw Error('fixture unavailable');
    return [];
  } });
  const { f } = panel;
  panel.openMap();
  assert.match(text(panel.map()), /无法读取任务/);
  assert.doesNotMatch(text(panel.map()), /正在读取任务|暂无任务/);
  failed = false;
  buttonLabeled(f, panel.map(), '刷新任务').props.onClick();
  panel.render(); panel.refreshTaskReader(); await settle();
  assert.match(text(panel.map()), /暂无任务/);
  assert.doesNotMatch(text(panel.map()), /无法读取任务/);
});

function attachMapGeometry(f, { workerWidth = 240 } = {}) {
  const listeners = new Map();
  const observers = new Set();
  const boxes = new Map();
  let hubElement;
  const anchors = new Map();
  const browser = {
    ResizeObserver: class {
      constructor(callback) { this.callback = callback; observers.add(this); }
      observe() {}
      disconnect() { observers.delete(this); }
    },
    addEventListener: (name, callback) => listeners.set(name, callback),
    removeEventListener: (name, callback) => { if (listeners.get(name) === callback) listeners.delete(name); },
  };
  const rect = (left, top, width = 100, height = 100) => ({ left, top, right: left + width, bottom: top + height, width, height });
  const origin = rect(120, 80, 3 * workerWidth + 600, 600);
  f.setCommitRefs((tree) => {
    let branch = 0;
    const hub = f.find(tree, (node) => node.props?.className === 'pg-collaboration-hub');
    for (const node of findAll(tree, (node) => typeof node.type === 'string' && node.props?.ref)) {
      if (node.props.className === 'pg-collaboration-group pg-constellation-branch') branch++;
      const isGraph = node.props.className === 'pg-collaboration-graph';
      const isHub = node.props.className === 'pg-collaboration-hub';
      const isAnchor = node.props.className === 'pg-constellation-branch-anchor';
      if (!isGraph && !isHub && !isAnchor && node.props.className !== 'pg-constellation-node') continue;
      const bounds = isGraph ? origin : isHub ? rect(origin.left + 32, origin.top + 100, 180, 100)
        : isAnchor ? rect(origin.left + 260, origin.top + 160 + branch * 150, 160, 58)
        : rect(origin.left + 480 + (node.props.style['--pg-map-column'] - 1) * (workerWidth + 64),
          origin.top + 160 + branch * 150 + (node.props.style['--pg-map-row'] - 2) * 156, workerWidth, 122);
      const orb = isHub ? rect(bounds.left + 58, bounds.top, 64, 64)
        : isAnchor ? rect(bounds.right - 24, bounds.top + bounds.height / 2 - 21, 42, 42)
          : rect(bounds.left + (workerWidth - 42) / 2, bounds.top + 8, 42, 42);
      const copy = rect(bounds.left + (workerWidth - Math.min(210, workerWidth)) / 2, orb.bottom + 12, Math.min(210, workerWidth), 56);
      const dom = { ownerDocument: { defaultView: browser }, getBoundingClientRect: () => bounds,
        querySelector: (selector) => selector === '.pg-constellation-orb' ? { getBoundingClientRect: () => orb }
          : selector === '.pg-collaboration-hub' && hub ? hub.props.ref.current : null };
      if (isAnchor) anchors.set(text(f.find(node, (child) => child.props?.className === 'pg-constellation-branch-meta')).split(' ')[0], orb);
      if (typeof node.props.ref === 'function') node.props.ref(dom);
      else node.props.ref.current = dom;
      if (isHub) hubElement = dom;
      if (!isGraph && !isAnchor) boxes.set(isHub ? null : node.props['data-child-id'], { card: bounds, orb, copy });
      if (isGraph) dom.querySelector = (selector) => selector === '.pg-collaboration-hub' ? hubElement : null;
    }
  });
  return { anchors, boxes, origin, resize: () => { for (const observer of [...observers]) observer.callback(); } };
}

function sampleMapPath(d) {
  let current;
  const points = [];
  for (const [, command, values] of d.matchAll(/([MLC])\s*([^MLC]+)/g)) {
    const numbers = values.match(/-?\d+(?:\.\d+)?/g).map(Number);
    const end = numbers.slice(-2);
    if (command === 'M') points.push(end);
    else for (let step = 1; step <= 40; step++) {
      const t = step / 40;
      points.push(current.map((start, axis) => command === 'L' ? start * (1 - t) + end[axis] * t
        : (1 - t) ** 3 * start + 3 * (1 - t) ** 2 * t * numbers[axis]
          + 3 * (1 - t) * t ** 2 * numbers[axis + 2] + t ** 3 * end[axis]));
    }
    current = end;
  }
  return points;
}

function assertMapPathClearsText(d, boxes, origin) {
  for (const [id, { copy }] of boxes) {
    if (id === null) continue;
    assert.ok(sampleMapPath(d).every(([x, y]) => x < copy.left - origin.left || x > copy.right - origin.left
      || y < copy.top - origin.top || y > copy.bottom - origin.top), `edge must clear all caption and telemetry text for ${id}`);
  }
}

for (const roles of [['plan'], ['solve'], ['review'], ['solve', 'review'], ['plan', 'review'], ['plan', 'solve', 'review']]) {
  test(`[HUD Flow] populated ${roles.join('/')} stages occupy consecutive centered columns`, async (t) => {
    const rows = roles.flatMap((role) => [1, 2].map((index) => ({ childId: `${role}-${index}`, label: `${role} worker ${index}`, role,
      challenge: railChallenge, state: 'unknown', provider: index === 1 ? 'dsh' : 'codex' })));
    const panel = await codexSidebarFixture(t, undefined, { taskRows: rows });
    panel.openMap();
    const map = panel.map();
    const group = panel.f.find(map, (node) => node.type === 'section' && node.props?.className === 'pg-collaboration-group pg-constellation-branch');
    assert.equal(group.props.style['--pg-map-cols'], roles.length);
    assert.equal(group.props.style['--pg-branch-rows'], 2);
    const columns = findAll(map, (node) => node.props?.className === 'pg-collaboration-column');
    assert.deepEqual(columns.map(text), roles.length > 1 ? roles.map((role) => ({ plan: '拆解与基线', solve: '并行求解', review: '交叉核对' })[role]) : []);
    assert.deepEqual(columns.map((node) => node.props.style['--pg-map-column']), roles.length > 1 ? roles.map((_, index) => index + 1) : []);
    const cards = findAll(map, (node) => node.props?.className === 'pg-constellation-node');
    for (const [index, card] of cards.entries()) {
      assert.equal(card.type, 'button');
      assert.equal(card.props.type, 'button');
      assert.equal(card.props['aria-pressed'], false);
      assert.equal(card.props.style['--pg-map-column'], Math.floor(index / 2) + 1);
      const orb = panel.f.find(card, (node) => node.props?.className === 'pg-constellation-orb');
      assert.equal(text(orb).trim(), `${{ plan: 'P', solve: 'S', review: 'R' }[rows[index].role]}${index % 2 + 1}`);
      const evidence = panel.f.find(card, (node) => node.props?.className === 'pg-constellation-evidence');
      assert.match(text(evidence), /已完成|运行中|状态未知/);
      const popover = panel.f.find(card, (node) => node.props?.className === 'pg-constellation-popover');
      assert.match(text(popover), index % 2 ? /Codex/ : /DSH/);
      assert.match(card.props['aria-label'], index % 2 ? /Codex/ : /DSH/);
    }
    cards.at(-1).props.onClick();
    assert.equal(findAll(panel.map(), (node) => node.props?.className === 'pg-constellation-node' && node.props['aria-pressed']).length, 1);
    assert.equal(panel.f.find(panel.map(), (node) => node.props?.['data-child-id'] === rows.at(-1).childId).props['aria-pressed'], true);
    assert.ok(text(panel.inspector()).includes(rows.at(-1).label));
  });
}

test('[HUD Flow] Markdown summaries are cleaned once for nodes, hover summaries and header telemetry', async (t) => {
  const cases = [
    ['## **F6 改法**\n\n __通过__，详见 [review/REVIEW.md](review/REVIEW.md) 和 `npm test`。', 'F6 改法 通过，详见 review/REVIEW.md 和 npm test。'],
    ['### Review\n[Candidate](review(v2).md)  **ready**\t\n__verified__', 'Review Candidate ready verified'],
    ['`score_delta` = 1 < 2 & accuracy >= 0.9', 'score_delta = 1 < 2 & accuracy >= 0.9'],
  ];
  for (const [raw, clean] of cases) {
    for (const source of ['caption', 'reply']) {
      const row = { childId: 'summary', label: 'Summary worker', challenge: railChallenge, mode: 'continuable', provider: 'dsh', state: 'ended',
        ...(source === 'caption' ? { caption: { text: raw } } : { liveEnd: { lastAssistantMessage: [{ type: 'text', text: raw }] } }) };
      const panel = await codexSidebarFixture(t, undefined, { taskRows: [row] });
      const card = panel.f.find(panel.map(), (node) => node.props?.['data-child-id'] === 'summary');
      assert.equal(text(panel.f.find(card, (node) => node.props?.className === 'pg-collaboration-caption')), clean);
      assert.ok(card.props['aria-label'].includes(clean));
      const popup = panel.f.find(card, (node) => node.props?.className === 'pg-constellation-popover');
      assert.equal(popup.props.popover, 'manual');
      assert.equal(popup.props['aria-hidden'], true, 'the full caption is already in the button accessible name');
      assert.equal(text(panel.f.find(popup, (node) => node.props?.className === 'pg-constellation-popover-summary')), clean);
      assert.match(text(popup), /DSH/);
      assert.match(text(popup), source === 'reply' ? /宿主记录/ : /无运行记录/);
      assert.equal(findAll(popup, (node) => node.type === 'button' || node.type === 'a' || node.props?.tabIndex != null).length, 0);
      const telemetry = panel.f.find(panel.stage(), (node) => node.props?.className === 'pg-collaboration-telemetry');
      assert.equal(panel.f.find(telemetry, (node) => node.props?.className === 'pg-collaboration-caption').props.title, `Summary worker · ${clean}`);
    }
  }
});

test('[HUD Flow] full hover summaries open without selecting, stay on focus and dismiss with Escape', async (t) => {
  const summary = 'Complete summary with all of the evidence, '.repeat(12) + 'including the final untruncated sentence.';
  const panel = await codexSidebarFixture(t, undefined, { taskRows: [{ childId: 'summary', role: 'solve', provider: 'codex',
    state: 'running', challenge: railChallenge, caption: { text: summary } }] });
  const card = () => panel.f.find(panel.map(), (node) => node.props?.['data-child-id'] === 'summary');
  const popup = panel.f.find(card(), (node) => node.props?.className === 'pg-constellation-popover');
  assert.equal(text(panel.f.find(popup, (node) => node.props?.className === 'pg-constellation-popover-summary')), summary);
  let open = false;
  let hides = 0;
  let stopped = 0;
  let hovered = true;
  let popupHeight = 120;
  const placement = new Map();
  const document = { activeElement: null, defaultView: { innerWidth: 360 } };
  const target = { ownerDocument: document, contains: (node) => node === target, matches: () => hovered,
    querySelector: () => ({ getBoundingClientRect: () => ({ left: 300, top: 180, bottom: 222, width: 42 }) }) };
  card().props.ref(target);
  popup.props.ref.current = { matches: () => open, showPopover: () => { open = true; }, hidePopover: () => { open = false; hides++; },
    getBoundingClientRect: () => ({ width: 320, height: popupHeight }), style: { setProperty: (key, value) => placement.set(key, value) } };
  card().props.onMouseEnter({ currentTarget: target });
  assert.equal(open, true);
  assert.equal(card().props['aria-pressed'], false);
  assert.equal(placement.get('--pg-popover-left'), '28px', 'the full summary fits a narrow viewport');
  assert.equal(placement.get('--pg-popover-top'), '48px', 'the HUD sits above the orb');
  popupHeight = 220;
  card().props.onMouseEnter({ currentTarget: target });
  assert.equal(placement.get('--pg-popover-top'), '234px', 'a long summary moves below the orb instead of obscuring its code');
  card().props.onFocus({ currentTarget: target });
  document.activeElement = target;
  card().props.onMouseLeave({ currentTarget: target });
  assert.equal(hides, 0, 'moving the mouse never removes a keyboard-focused summary');
  card().props.onKeyDown({ key: 'Escape', stopPropagation: () => stopped++ });
  assert.equal(open, false);
  assert.equal(card().props['data-summary-dismissed'], true);
  assert.equal(stopped, 1);
  card().props.onKeyDown({ key: 'Escape', stopPropagation: () => stopped++ });
  assert.equal(stopped, 1, 'a second Escape can reach the existing controller navigation');
  card().props.onMouseEnter({ currentTarget: target });
  assert.equal(card().props['data-summary-dismissed'], false);
  hovered = false;
  document.activeElement = null;
  card().props.onBlur({ currentTarget: target, relatedTarget: null });
  assert.equal(open, false);
  card().props.onMouseEnter({ currentTarget: target });
  card().props.onClick();
  assert.equal(open, false, 'selection dismisses the summary before opening the inspector');
  assert.equal(card().props['data-summary-dismissed'], true);
  assert.equal(card().props['aria-pressed'], true);
  card().props.onKeyDown({ key: 'Escape', stopPropagation: () => stopped++ });
  assert.equal(stopped, 1, 'the first Escape after selection reaches the inspector');
});

test('[HUD Flow] only selection and keyboard focus reveal the four optical corners', () => {
  const reticle = collaborationMapCss.split('\n.pg-constellation-reticle{')[1].split('}')[0];
  assert.match(reticle, /visibility:hidden/);
  assert.match(collaborationMapCss, /\.pg-constellation-node\[aria-pressed=true\] \.pg-constellation-reticle,\.pg-constellation-node:focus-visible \.pg-constellation-reticle\{visibility:visible\}/);
  assert.doesNotMatch(collaborationMapCss, /(?:\[aria-pressed=false\]|:hover) \.pg-constellation-reticle\{visibility:visible/);
  assert.match(collaborationMapCss, /\.pg-constellation-node\{[^}]*flex-direction:column[^}]*text-align:center/);
  assert.match(collaborationMapCss, /\.pg-constellation-orb\{[^}]*width:42px;height:42px/);
  assert.match(collaborationMapCss, /grid-template-columns:repeat\(var\(--pg-map-cols\),/);
  assert.match(collaborationMapCss, /\.pg-constellation-popover\{[^}]*white-space:normal[^}]*pointer-events:none/);
  assert.match(collaborationMapCss, /:hover \.pg-constellation-popover[^}]*:focus-within \.pg-constellation-popover\{visibility:visible\}/);
  assert.match(collaborationMapCss, /path\[data-kind=reviews\][^{]*\{[^}]*stroke-dasharray:5 4[^}]*animation:pg-collaboration-flow/);
  assert.match(collaborationMapCss, /prefers-reduced-motion:reduce[^]*path\[data-kind\],\.pg-constellation-core::before\{animation:none\}/);
});

test('[HUD Flow] edges between different rows and distant same-column nodes clear every text block', async (t) => {
  const rows = [
    { childId: 'p1', role: 'plan' }, { childId: 'p2', role: 'plan' }, { childId: 'p3', role: 'plan' },
    { childId: 's1', role: 'solve', dependsOn: ['p3'] }, { childId: 's2', role: 'solve' },
    { childId: 's3', role: 'solve', dependsOn: ['p1', 's1'] },
    { childId: 'r1', role: 'review', reviews: ['s3'] }, { childId: 'r2', role: 'review' },
    { childId: 'r3', role: 'review', reviews: ['s1', 'r1'] },
  ].map((row) => ({ ...row, challenge: railChallenge, state: 'ended' }));
  const panel = await codexSidebarFixture(t, undefined, { taskRows: rows });
  const { boxes, origin, resize } = attachMapGeometry(panel.f);
  panel.openMap(); panel.map(); resize();
  const paths = findAll(panel.map(), (node) => node.type === 'path' && node.props['data-kind']);
  // 1 hub + 7 entry roots (depends_on-free nodes; backward reviews never suppress entry) + 6 directed edges.
  assert.equal(paths.length, 14);
  assert.equal(paths.filter(isDirectedEdge).length, 6);
  for (const path of paths.filter(isDirectedEdge)) assertMapPathClearsText(path.props.d, boxes, origin);
});

test('[hub] one unannotated branch fans into a single vertical column', async (t) => {
  const rows = ['a', 'b', 'c', 'd', 'e'].map((childId, index) => ({ childId, label: childId, challenge: railChallenge,
    state: index === 0 ? 'running' : 'unknown', caption: { text: `Caption ${childId}` } }));
  const panel = await codexSidebarFixture(t, undefined, { taskRows: rows });
  const { f } = panel;
  const { anchors, boxes, origin, resize } = attachMapGeometry(f);
  panel.openMap(); panel.map(); resize();
  const map = panel.map();
  const hub = f.find(map, (node) => node.props?.className === 'pg-collaboration-hub');
  assert.match(text(hub), /工作区主控.*1 并发执行中/);
  assert.match(text(hub), /HUB/);
  assert.equal(f.find(map, (node) => node.props?.className === 'pg-contellation-group')?.props['data-explicit'], undefined);
  const cards = findAll(map, (node) => node.props?.className === 'pg-constellation-node');
  assert.deepEqual(cards.map((node) => [node.props.style['--pg-map-column'], node.props.style['--pg-map-row']]), [[1, 1], [1, 2], [1, 3], [1, 4], [1, 5]]);
  assert.equal(findAll(map, (node) => node.props?.className === 'pg-collaboration-column').length, 0, 'single unannotated column omits redundant stage pill');
  const paths = findAll(map, (node) => node.type === 'path' && ['hub', 'entry'].includes(node.props['data-kind']));
  assert.equal(paths.length, 6);
  assert.deepEqual(paths.map((node) => node.props['data-kind']), ['hub', 'entry', 'entry', 'entry', 'entry', 'entry']);
  for (const path of paths) assert.ok(path.props.d.includes(' C '), 'every hub-to-worker fiber is a measured cubic curve');
  assert.equal(paths.filter((node) => node.props['data-running']).length, 2);
  const markers = findAll(map, (node) => node.type === 'marker');
  assert.equal(markers.length, 2);
  for (const [index, path] of paths.slice(1).entries()) {
    const coordinates = path.props.d.match(/-?\d+(?:\.\d+)?/g).map(Number);
    const [x1, y1] = coordinates;
    const [x2, y2] = coordinates.slice(-2);
    const source = anchors.get(railChallenge.id);
    const target = boxes.get(rows[index].childId).orb;
    assert.deepEqual([x1, y1], [source.right + 5 - origin.left, source.top + source.height / 2 - origin.top]);
    assert.deepEqual([x2, y2], [target.left - 5 - origin.left, target.top + target.height / 2 - origin.top]);
    assert.ok(source.right < boxes.get(rows[index].childId).card.left, 'geometry includes a separate entry-fiber gutter');
    assertMapPathClearsText(path.props.d, boxes, origin);
    const marker = markers.find((marker) => `url(#${marker.props.id})` === path.props.markerEnd);
    assert.equal(marker?.props.fill, path.props['data-running'] ? 'var(--pg-accent)' : 'var(--pg-line-strong)');
  }
  const hubPath = paths[0];
  const hubCoordinates = hubPath.props.d.match(/-?\d+(?:\.\d+)?/g).map(Number);
  assert.deepEqual(hubCoordinates.slice(0, 2), [boxes.get(null).orb.right + 5 - origin.left, boxes.get(null).orb.top + boxes.get(null).orb.height / 2 - origin.top]);
  assert.equal(hub.props['data-running'], true);
  assert.equal(findAll(map, (node) => node.props?.className === 'pg-constellation-fiber-pulse' && node.props.d === paths[0].props.d).length, 1);
});

test('[collaboration polish] actual controller.tasks rows render plan, solve and review columns with evidence-labelled edges', async (t) => {
  const roles = [
    ['baseline', { role: 'plan' }],
    ['solve', { role: 'solve', dependsOn: ['baseline'], statusLine: 'Testing a candidate' }],
    ['review', { role: 'review', reviews: [{ childId: 'solve', verdict: 'needs_fix' }] }],
  ];
  const controller = createControllerTasks({
    ctx: {
      agents: new Map(),
      sessionController: { projections: async () => ({ kind: 'sequenced', asOfSeq: 1, values: {
        subagentCatalog: roles.map(([id]) => ({ id, mode: 'external', label: id, createdAt: 100 })),
        playgroundController: { taskChallenges: Object.fromEntries(roles.map(([id, collaboration]) => [id, { ...railChallenge, collaboration }])) },
        playgroundControllerNotices: [],
      } }) },
    },
    getService: () => undefined,
    inspect: async () => ({ kind: 'existing', sessionId: 'controller' }),
    baseUrl: railChallenge.baseUrl,
  });
  controller.observeStart({ id: 'solve', runId: 'test', provider: 'spawn' });
  const result = await controller.tasks({ workspaceId: 'ws', sessionId: 'controller' });
  assert.equal(result.kind, 'ready');
  assert.deepEqual(result.rows.map((row) => row.collaboration.role), ['plan', 'solve', 'review']);
  assert.ok(result.rows.every((row) => row.role === undefined));
  const panel = await codexSidebarFixture(t, undefined, { taskRows: result.rows });
  const { resize } = attachMapGeometry(panel.f);
  panel.openMap(); panel.map(); resize();
  const map = panel.map();
  assert.equal(panel.f.find(map, (node) => node.props?.className === 'pg-collaboration-group pg-constellation-branch').props.style['--pg-map-cols'], 3);
  const cards = findAll(map, (node) => node.props?.className === 'pg-constellation-node');
  assert.deepEqual(cards.map((node) => node.props.style['--pg-map-column']), [1, 2, 3]);
  assert.match(cards[0].props['aria-label'], /Agent 报告 · 拆解/);
  assert.match(cards[1].props['aria-label'], /Testing a candidate.*Agent 报告 · 求解/);
  assert.match(cards[2].props['aria-label'], /Agent 报告 · 核对/);
  const paths = findAll(map, (node) => node.type === 'path' && ['depends', 'reviews'].includes(node.props['data-kind']));
  assert.deepEqual(paths.map((node) => node.props['data-kind']), ['depends', 'reviews']);
  assert.ok(paths.every((node) => node.props.d.startsWith('M ')));
  assert.equal(paths[0].props['data-running'], true);
  const verdict = panel.f.find(map, (node) => node.props?.className === 'pg-collaboration-verdict');
  assert.match(text(verdict), /Agent 报告.*needs_fix/);
});

test('[phase2] explicit graph relations preserve dependency direction and dashed review verdicts', async (t) => {
  const rows = [
    { childId: 'baseline', label: 'Baseline', role: 'baseline', state: 'ended', challenge: railChallenge },
    { childId: 'solve', label: 'Solver', role: 'solve', state: 'running', challenge: railChallenge,
      dependsOn: ['baseline', 'baseline', 'missing', 'solve'], caption: { text: 'Running controlled experiment' } },
    { childId: 'review', label: 'Reviewer', role: 'review', state: 'ended', challenge: railChallenge,
      reviews: [{ childId: 'solve', verdict: 'needs_fix' }, { childId: 'solve', verdict: 'duplicate' }, { childId: 'missing' }, 'review'] },
  ];
  const panel = await codexSidebarFixture(t, undefined, { taskRows: rows });
  const { f } = panel;
  const { boxes, origin, resize } = attachMapGeometry(f);
  panel.openMap(); panel.map(); resize();
  const map = panel.map();
  assert.ok(f.find(map, (node) => node.props?.className === 'pg-collaboration-hub'));
  assert.deepEqual(findAll(map, (node) => node.props?.className === 'pg-collaboration-column').map(text), ['拆解与基线', '并行求解', '交叉核对']);
  const cards = findAll(map, (node) => node.props?.className === 'pg-constellation-node');
  assert.deepEqual(cards.map((node) => node.props.style['--pg-map-column']), [1, 2, 3]);
  assert.match(cards[1].props['aria-label'], /Agent 报告.*依赖: Baseline/);
  assert.match(cards[2].props['aria-label'], /核对: Solver.*needs_fix/);
  const paths = findAll(map, (node) => node.type === 'path' && isDirectedEdge(node));
  assert.deepEqual(paths.map((node) => node.props['data-kind']), ['depends', 'reviews']);
  for (const [index, [sourceId, targetId]] of [['baseline', 'solve'], ['review', 'solve']].entries()) {
    const points = sampleMapPath(paths[index].props.d);
    const source = boxes.get(sourceId).orb;
    const target = boxes.get(targetId).orb;
    assert.deepEqual(points[0], [(index ? source.left - 5 : source.right + 5) - origin.left, source.top + source.height / 2 - origin.top]);
    assert.deepEqual(points.at(-1), [(index ? target.right + 5 : target.left - 5) - origin.left, target.top + target.height / 2 - origin.top]);
    assertMapPathClearsText(paths[index].props.d, boxes, origin);
  }
  assert.equal(paths[0].props['data-running'], true);
  assert.equal(paths[1].props['data-running'], false, 'a finished reviewer does not animate because the reviewed solver is running');
  const verdict = f.find(map, (node) => node.props?.className === 'pg-collaboration-verdict');
  assert.match(text(f.find(verdict, (node) => node.type === 'title')), /Agent 报告.*needs_fix/);
  assert.doesNotMatch(text(verdict), /duplicate/);
  const styles = findAll(map, (node) => node.type === 'style').flatMap((node) => node.props.children).join('');
  assert.match(styles, /path\[data-kind=reviews\][^{]*\{[^}]*stroke-dasharray/);
  assert.match(styles, /prefers-reduced-motion:reduce[^]*animation:none/);
});

for (const workerWidth of [240, 330]) {
  test(`[directed edges] dependencies and reviews stay outside worker text with ${workerWidth}px nodes`, async (t) => {
    const rows = [
      { childId: 'plan', role: 'plan', state: 'ended', challenge: railChallenge },
      { childId: 'solve', role: 'solve', state: 'running', challenge: railChallenge, dependsOn: ['plan'] },
      { childId: 'review', role: 'review', state: 'ended', challenge: railChallenge,
        reviews: [{ childId: 'solve', verdict: 'needs_fix_with_a_detailed_explanation' }] },
    ];
    const panel = await codexSidebarFixture(t, undefined, { taskRows: rows });
    const { boxes, origin, resize } = attachMapGeometry(panel.f, { workerWidth });
    panel.openMap(); panel.map(); resize();
    const map = panel.map();
    const paths = findAll(map, (node) => node.type === 'path' && ['depends', 'reviews'].includes(node.props['data-kind']));
    assert.deepEqual(paths.map((path) => path.props['data-kind']), ['depends', 'reviews']);
    for (const [index, [sourceId, targetId]] of [['plan', 'solve'], ['review', 'solve']].entries()) {
      const source = boxes.get(sourceId);
      const target = boxes.get(targetId);
      const [x1, y1, c1x, c1y, c2x, c2y, x2, y2] = paths[index].props.d.match(/-?\d+(?:\.\d+)?/g).map(Number);
      const forward = index === 0;
      assert.equal(x1, (forward ? source.orb.right + 5 : source.orb.left - 5) - origin.left);
      const samples = sampleMapPath(paths[index].props.d);
      assert.deepEqual(samples.at(-1), [forward ? target.orb.left - 5 - origin.left : target.orb.right + 5 - origin.left,
        target.orb.top + target.orb.height / 2 - origin.top]);
      assert.equal(y1, source.orb.top + source.orb.height / 2 - origin.top);
      assert.equal(samples.at(-1)[1], target.orb.top + target.orb.height / 2 - origin.top);
      if (forward) assert.deepEqual([c1y, c2y], [y1, y2]);
      assertMapPathClearsText(paths[index].props.d, boxes, origin);
      assert.ok(forward ? sampleMapPath(paths[index].props.d).at(-1)[0] > c2x : sampleMapPath(paths[index].props.d).at(-1)[0] < c2x,
        'the arrow approaches the target from the correct side');
    }
    const verdict = panel.f.find(map, (node) => node.props?.className === 'pg-collaboration-verdict');
    const [x, y] = verdict.props.transform.match(/-?\d+(?:\.\d+)?/g).map(Number);
    const start = sampleMapPath(paths[1].props.d)[0];
    const end = sampleMapPath(paths[1].props.d).at(-1);
    const [x1, y1] = start;
    const [x2, y2] = end;
    const pill = panel.f.find(verdict, (node) => node.type === 'rect').props;
    assert.deepEqual([x, y], [(x1 + x2) / 2, (y1 + y2) / 2 - 21]);
    assert.ok(x + pill.x > Math.min(x1, x2));
    assert.ok(x + pill.x + pill.width < Math.max(x1, x2));
    assert.match(text(panel.f.find(verdict, (node) => node.type === 'title')), /needs_fix_with_a_detailed_explanation/);
    assert.match(text(panel.f.find(verdict, (node) => node.type === 'text')), /…$/);
  });
}

test('[directed edges] one SVG owns stable markers for every mounted challenge', async (t) => {
  const otherChallenge = { ...railChallenge, id: 'another-challenge' };
  const panel = await codexSidebarFixture(t, undefined, { taskRows: [
    { childId: 'plan', role: 'plan', state: 'ended', challenge: railChallenge },
    { childId: 'solve', role: 'solve', state: 'running', challenge: railChallenge, dependsOn: ['plan'] },
    { childId: 'review', role: 'review', state: 'ended', challenge: railChallenge, reviews: ['solve'] },
    { childId: 'other', state: 'unknown', challenge: otherChallenge },
  ] });
  const { f } = panel;
  const { resize } = attachMapGeometry(f);
  panel.openMap(); panel.map(); resize();
  const map = panel.map();
  const ids = findAll(map, (node) => node.type === 'marker').map((marker) => marker.props.id);
  assert.equal(ids.length, 2);
  assert.equal(new Set(ids).size, ids.length, 'the unified canvas owns both marker definitions');
  const verifyMarkers = (tree) => {
    for (const svg of findAll(tree, (node) => node.props?.className === 'pg-collaboration-links')) {
      const defs = f.find(svg, (node) => node.type === 'defs');
      const markers = findAll(defs, (node) => node.type === 'marker');
      assert.equal(markers.length, 2);
      for (const marker of markers) {
        assert.equal(marker.props.orient, 'auto');
        assert.equal(marker.props.markerUnits, 'userSpaceOnUse');
        assert.equal(marker.props.refX, 6, 'the arrow tip coincides with the measured endpoint');
        assert.equal(findAll(marker, (node) => node.type === 'path').length, 1);
      }
      for (const path of findAll(svg, (node) => node.type === 'path' && node.props['data-kind'])) {
        const marker = markers.find((marker) => `url(#${marker.props.id})` === path.props.markerEnd);
        assert.ok(marker, 'each edge references a marker in its own SVG');
        assert.equal(marker.props.fill, path.props['data-running'] || path.props['data-kind'] === 'reviews' ? 'var(--pg-accent)' : 'var(--pg-line-strong)');
      }
    }
  };
  const paths = findAll(map, (node) => node.type === 'path' && ['depends', 'reviews'].includes(node.props['data-kind']));
  assert.deepEqual(paths.map((path) => path.props['data-running']), [true, false]);
  verifyMarkers(map);
  anchorFor(map, otherChallenge).props.onClick();
  panel.map(); resize();
  const switched = panel.map();
  assert.deepEqual(findAll(switched, (node) => node.type === 'marker').map((marker) => marker.props.id), ids);
  assert.ok(f.find(switched, (node) => node.type === 'path' && node.props['data-kind'] === 'entry'));
  verifyMarkers(switched);
  assert.match(collaborationMapCss, /path\[data-kind\]\{[^}]*stroke-width:1\.5[;}]/);
  assert.doesNotMatch(collaborationMapCss, /\.pg-collaboration-links path\{/,
    'edge styling must not override the arrowhead fill or add strokes to it');
});

for (const [role, kind] of [['solve', 'depends'], ['review', 'reviews']]) {
  test(`[directed edges] same-column ${kind} curve left of text in both vertical directions`, async (t) => {
    const rows = ['first', 'second'].map((childId, index, ids) => ({ childId, role, challenge: railChallenge,
      state: index === 0 ? 'running' : 'ended',
      ...(kind === 'depends' ? { dependsOn: [ids[1 - index]] } : { reviews: [{ childId: ids[1 - index], verdict: 'pass' }] }),
    }));
    const panel = await codexSidebarFixture(t, undefined, { taskRows: rows });
    const { boxes, origin, resize } = attachMapGeometry(panel.f);
    panel.openMap(); panel.map(); resize();
    const map = panel.map();
    const paths = findAll(map, (node) => node.type === 'path' && isDirectedEdge(node));
    assert.equal(paths.length, 2);
    const directions = [];
    for (const [index, path] of paths.entries()) {
      assert.equal(path.props['data-kind'], kind);
      const source = boxes.get(rows[kind === 'depends' ? 1 - index : index].childId);
      const target = boxes.get(rows[kind === 'depends' ? index : 1 - index].childId);
      const numbers = path.props.d.match(/-?\d+(?:\.\d+)?/g).map(Number);
      const [x1, y1, c1x] = numbers;
      const [c2x, , x2, y2] = numbers.slice(-4);
      assert.equal(x1, source.orb.left - 5 - origin.left);
      assert.equal(x2, target.orb.left - 5 - origin.left);
      assert.deepEqual([y1, y2], [source.orb.top + source.orb.height / 2 - origin.top,
        target.orb.top + target.orb.height / 2 - origin.top]);
      assert.ok(c1x < Math.min(x1, x2) && c2x < Math.min(x1, x2), 'both controls bend into the left gutter');
      assertMapPathClearsText(path.props.d, boxes, origin);
      assert.ok(c2x < x2, 'the arrow points into the target orb from the left');
      directions.push(Math.sign(y2 - y1));
    }
    assert.deepEqual(directions.sort(), [-1, 1]);
    if (kind === 'reviews') {
      const verdicts = findAll(map, (node) => node.props?.className === 'pg-collaboration-verdict');
      assert.equal(verdicts.length, 2);
      for (const [index, verdict] of verdicts.entries()) {
        const numbers = paths[index].props.d.match(/-?\d+(?:\.\d+)?/g).map(Number);
        const [, y1, gutter] = numbers;
        const y2 = numbers.at(-1);
        const [x, y] = verdict.props.transform.match(/-?\d+(?:\.\d+)?/g).map(Number);
        assert.deepEqual([x, y], [gutter, (y1 + y2) / 2]);
        const pill = panel.f.find(verdict, (node) => node.type === 'rect').props;
        assert.ok(x + pill.x + pill.width < boxes.get('first').copy.left - origin.left);
      }
    }
  });
}

test('[phase2] a narrow inspector makes the mounted native stage inert and releases it on close or resize', async (t) => {
  const panel = await codexSidebarFixture(t, undefined, { taskRows: [{ childId: 'child', label: 'Child', state: 'running', challenge: railChallenge }] });
  const { f } = panel;
  const observers = new Set();
  const listeners = new Set();
  const focused = [];
  const composer = {};
  const browser = {
    ResizeObserver: class {
      constructor(callback) { this.callback = callback; observers.add(this); }
      observe(target) { assert.equal(target, body); }
      disconnect() { observers.delete(this); }
    },
    addEventListener: (name, callback) => { assert.equal(name, 'resize'); listeners.add(callback); },
    removeEventListener: (name, callback) => { assert.equal(name, 'resize'); listeners.delete(callback); },
  };
  const document = { defaultView: browser, activeElement: composer };
  const chat = { inert: false, contains: (element) => element === composer };
  const body = { clientWidth: 600, ownerDocument: document, querySelector: (selector) => {
    assert.equal(selector, '.pg-controller-chat'); return chat;
  } };
  const heading = { focus: () => { focused.push('inspector'); document.activeElement = heading; } };
  const mountRefs = (tree) => {
    f.find(tree, (node) => node.props?.className === 'pg-controller-body')?.props.ref(body);
    for (const node of findAll(tree, (node) => node.type === 'h2' && typeof node.props?.ref === 'function')) node.props.ref(heading);
  };
  f.find(panel.render(), (node) => node.props?.['aria-label'] === '隐藏任务侧栏').props.onClick();
  f.setCommitRefs(mountRefs);
  panel.render();
  assert.equal(chat.inert, false);
  f.find(panel.render(), (node) => node.props?.['aria-label'] === '显示任务侧栏').props.onClick();
  panel.render();
  assert.equal(chat.inert, true);
  assert.deepEqual(focused, ['inspector'], 'focus leaves the composer before its ancestor becomes inert');
  assert.ok(f.find(panel.stage(), (node) => node.type === 'native-content'));
  body.clientWidth = 1000;
  for (const observer of [...observers]) observer.callback();
  assert.equal(chat.inert, false);
  body.clientWidth = 600;
  for (const listener of [...listeners]) listener();
  assert.equal(chat.inert, true);
  buttonLabeled(f, panel.stage(), '协同图谱').props.onClick();
  panel.render();
  assert.equal(chat.inert, false);
  panel.selectTask('child');
  assert.equal(chat.inert, true);
  buttonLabeled(f, panel.inspector(), '关闭详情').props.onClick();
  panel.render();
  assert.equal(chat.inert, false);
  assert.equal(f.find(panel.stage(), (node) => node.props?.className === 'pg-controller-map-stage').props.hidden, false);
  panel.selectTask('child');
  assert.equal(chat.inert, true);
  const attempts = [];
  f.find(panel.map(), (node) => node.props?.['data-child-id'] === 'child').props.ref({
    focus: () => attempts.push({ target: 'card', inert: chat.inert }),
  });
  f.find(panel.render(), (node) => node.props?.['aria-label'] === '隐藏任务侧栏').props.ref({
    focus: () => attempts.push({ target: 'toggle', inert: chat.inert }),
  });
  panel.sidebar().props.onKeyDown({ key: 'Escape', preventDefault() {} });
  assert.deepEqual(attempts, [], 'Escape waits for the pane to close before restoring focus');
  panel.render();
  panel.runEffects((effect) => effect.deps?.length === 3 && effect.deps[0] === 'child' && effect.deps[1] === false);
  assert.deepEqual(attempts, [{ target: 'toggle', inert: false }]);
  f.unmount(f.registrations.get('main').Component);
  assert.equal(listeners.size, 0);
  assert.equal(observers.size, 0);
});

test('[hub] filtering hides idle cards and restores focus to the map heading', async (t) => {
  const panel = await codexSidebarFixture(t, undefined, { taskRows: [
    { childId: 'one', label: 'First worker', state: 'running', challenge: railChallenge },
    { childId: 'two', label: 'Second worker', state: 'unknown', challenge: { ...railChallenge, id: 'second-challenge' } },
  ] });
  const { f } = panel;
  panel.selectTask('one');
  const selected = f.find(panel.map(), (node) => node.props?.['data-child-id'] === 'one');
  const focused = [];
  selected.props.ref({ getClientRects: () => [], focus: () => focused.push('hidden-card') });
  f.find(panel.map(), (node) => node.props?.['data-filter'] === 'running').props.onClick();
  const groups = findAll(panel.map(), (node) => node.props?.className === 'pg-collaboration-group pg-constellation-branch');
  assert.equal(groups[0].props.hidden, false);
  assert.equal(groups[1].props.hidden, true);
  f.find(panel.map(), (node) => node.props?.className === 'pg-collaboration-filter'
    && text(node).startsWith('全部')).props.onClick();
  panel.map();
  f.find(panel.map(), (node) => node.type === 'h2').props.ref({ focus: () => focused.push('map-heading') });
  panel.selectTask('two');
  assert.equal(f.find(panel.map(), (node) => node.props['data-child-id'] === 'two').props['aria-pressed'], true);
  buttonLabeled(f, panel.inspector(), '关闭详情').props.onClick();
  panel.render();
  panel.runEffects((effect) => effect.deps?.length === 3 && effect.deps[0] === '');
  assert.deepEqual(focused, ['map-heading']);
  assert.equal(mapBranches(panel.map()).length, 2, 'both challenge groups stay mounted');
});

test('[four-phase] the compact map toolbar open scoped drawers while retaining native chat and map selection', async (t) => {
  const challenge = { id: 'integrated', title: 'Integrated challenge', baseUrl: 'https://example.test/api' };
  const panel = await codexSidebarFixture(t, undefined, { taskRows: [{ childId: 'solver', label: 'Solver', state: 'running', challenge }] });
  const { f } = panel;
  panel.props.solutionPicker = async () => ({ ok: true, tasks: [] });
  const assertOverlay = (element, drawer) => {
    const tree = f.render(element.type, element.props);
    assert.equal(tree.props['data-drawer'], drawer);
    const css = findAll(tree, (node) => node.type === 'style').map((node) => node.props.children.join('')).join('\n');
    const backdrop = css.match(/\.pg-drawer-backdrop\s*\{([^}]*)\}/)?.[1];
    assert.ok(backdrop, `${drawer} injects its own overlay styles without Workbench`);
    for (const declaration of ['position:fixed', 'inset:0', 'z-index:40', 'display:flex', 'justify-content:flex-end']) {
      assert.ok(backdrop.split(';').includes(declaration), `${drawer}: ${declaration}`);
    }
    assert.match(css, /\.pg-drawer\{[^}]*box-sizing:border-box;[^}]*width:min\(640px,100vw\);[^}]*height:100%;[^}]*overflow:auto/);
  };
  panel.selectTask('solver');
  const mapBar = f.find(panel.map(), (node) => node.type?.name === 'ChallengeActionBar');
  assert.equal(mapBar.props.active, true);
  assert.equal(mapBar.props.workspaceId, 'ws');
  assert.equal(mapBar.props.controllerId, 'controller');
  assert.equal(mapBar.props.baseUrl, challenge.baseUrl);
  let bar = f.render(mapBar.type, mapBar.props);
  buttonLabeled(f, bar, '题面与规则').props.onClick();
  bar = f.render(mapBar.type, mapBar.props);
  const statement = f.find(bar, (node) => node.type?.name === 'ChallengeDetailDrawer');
  assert.equal(statement.props.initialTab, 'statement');
  assert.equal(statement.props.baseUrl, challenge.baseUrl);
  assertOverlay(statement, 'challenge');
  assert.equal(f.find(panel.stage(), (node) => node.props?.className === 'pg-controller-map-stage').props.hidden, false);
  const statementTree = f.render(statement.type, statement.props);
  assert.equal(f.find(statementTree, buttonLabelled('开始参赛任务')), undefined);
  buttonLabeled(f, statementTree, '回到主控对话').props.onClick();
  assert.equal(f.find(f.render(mapBar.type, mapBar.props), (node) => node.type?.name === 'ChallengeDetailDrawer'), undefined);
  panel.render();
  assert.equal(f.find(panel.stage(), (node) => node.props?.className === 'pg-controller-map-stage').props.hidden, true);
  panel.openMap();
  bar = f.render(mapBar.type, mapBar.props);
  buttonLabeled(f, bar, '请求提交').props.onClick();
  const picker = f.find(f.render(mapBar.type, mapBar.props), (node) => node.type?.name === 'SolutionPickerDrawer');
  assert.equal(picker.props.mode, 'submit');
  assert.equal(picker.props.challenge.id, challenge.id);
  assert.equal(picker.props.solutionPicker, panel.props.solutionPicker);
  assertOverlay(picker, 'solution-picker');
  picker.props.close();
  assert.equal(buttonLabeled(f, f.render(mapBar.type, mapBar.props), '官方预检'), undefined);
  panel.openMap();
  assert.equal(f.find(panel.map(), (node) => node.props?.['data-child-id'] === 'solver').props['aria-pressed'], true);
});

test('collaboration map keeps viewport drawers uncontained and telemetry neutral when pressed', () => {
  assert.doesNotMatch(collaborationMapCss, /\bcontainer(?:-type)?\s*:/);
  assert.doesNotMatch(collaborationMapCss, /@container/);
  assert.match(collaborationMapCss, /@media \(max-width:960px\)\{\.pg-collaboration-toolbar\{flex-wrap:wrap\}/);
  assert.doesNotMatch(collaborationMapCss, /\.pg-collaboration-telemetry\[aria-pressed=true\]/);
  assert.match(collaborationMapCss, /\.pg-collaboration-telemetry:hover\{/);
  assert.match(collaborationMapCss, /\.pg-collaboration-telemetry:focus-visible\{[^}]*outline:/);
});

async function compactSotaFixture(t, query) {
  const drawer = await challengeDrawerHarness(t);
  const opened = drawer.open();
  opened.element.props.baseUrl = 'https://example.test/api';
  await drawer.respond(0, challengeDetail());
  const heading = drawer.f.find(drawer.view(), (node) => node.props?.className === 'pg-detail-heading');
  const overview = drawer.f.find(drawer.view(), (node) => node.props?.['data-section'] === 'overview');
  const element = drawer.f.find(heading, (node) => node.type?.name === 'SotaSummary');
  assert.ok(element, 'the sticky drawer heading owns the single-challenge SOTA strip');
  assert.equal(drawer.f.find(overview, (node) => node.type?.name === 'SotaSummary'), undefined, 'SOTA is pinned above the scrollable overview');
  const { challengeDetailCss } = await import('../../src/client/catalog/styles.js');
  assert.match(challengeDetailCss, /\.pg-detail-heading\{display:grid;flex:none;/);
  assert.match(challengeDetailCss, /@media\(max-height:560px\)\{[^}]*\.pg-detail-heading\{max-height:42%;overflow-y:auto;/);
  const props = { ...element.props, query, account: 'owner' };
  const view = renderWithEffects(drawer.f, element, (node, extra) => drawer.f.render(node.type, { ...props, ...extra }));
  drawer.unmountDrawer();
  t.after(() => view.unmount());
  return { ...drawer, view };
}

test('[constellation] compact SOTA uses only verified own final scores and proportional progress', async (t) => {
  const calls = [];
  const fixture = await compactSotaFixture(t, async (input) => {
    calls.push(input);
    return input.action === 'challenge_leaderboard'
      ? { ok: true, challengeId: challengeCard.id, baseUrl: 'https://example.test', sota: { score: 84 } }
      : { ok: true, baseUrl: 'https://example.test', items: [
        { challengeId: challengeCard.id, authorId: 'owner', score: 61.6667, scoringState: { scoreIsFinal: true } },
        { challengeId: challengeCard.id, authorId: 'foreign', score: 99, scoringState: { scoreIsFinal: true } },
        { challengeId: challengeCard.id, authorId: 'owner', score: 90 },
        { challengeId: 'other', authorId: 'owner', score: 100, scoringState: { scoreIsFinal: true } },
      ] };
  });
  fixture.view.update(); await settle();
  const tree = fixture.view.update();
  assert.match(text(tree), /我的最佳\s+61.67 \/\s+榜首 SOTA\s+84/);
  const track = fixture.f.find(tree, (node) => node.props?.className === 'pg-sota-track');
  assert.ok(Math.abs(parseFloat(track.props.children[0].props.style.width) - 73.4127) < .01);
  assert.deepEqual(calls.map(({ action }) => action).sort(), ['challenge_leaderboard', 'my_attempts']);
  const history = calls.find(({ action }) => action === 'my_attempts');
  assert.equal(history.expectedAccountId, 'owner');
  assert.equal(history.includeAttemptEvidence, true);
  assert.equal(findAll(tree, (node) => node.type === 'table').length, 0);
});

test('[constellation] compact SOTA discards delayed old-account results and suspends hidden reads', async (t) => {
  const pending = [];
  const fixture = await compactSotaFixture(t, (input, signal) => new Promise((resolve) => pending.push({ input, signal, resolve })));
  fixture.view.update(); await settle();
  fixture.view.update({ account: 'next' }); await settle();
  assert.equal(pending[0].signal.aborted, true);
  pending[0].resolve({ ok: true, baseUrl: 'https://example.test', items: [
    { challengeId: challengeCard.id, authorId: 'owner', score: 99, scoringState: { scoreIsFinal: true } },
  ] });
  pending[3].resolve({ ok: true, challengeId: challengeCard.id, baseUrl: 'https://example.test', sota: null });
  pending[2].resolve({ ok: true, baseUrl: 'https://example.test', items: [] });
  await settle();
  assert.match(text(fixture.view.update({ account: 'next' })), /我的最佳\s+— \/\s+榜首 SOTA\s+—/);
  const count = pending.length;
  fixture.view.update({ account: 'next', active: false }); await settle();
  assert.equal(pending.length, count);
  assert.equal(pending[2].signal.aborted, true);
});

test('[constellation] circular shapes and selected halo preserve keyboard focus', () => {
  for (const selector of [
    '.pg-constellation-orb',
    '.pg-constellation-node[data-tone=running] .pg-constellation-orb::after',
    '.pg-constellation-core', '.pg-constellation-branch-dot', '.pg-collaboration-telemetry-dot',
  ]) {
    const rule = collaborationMapCss.split(`\n${selector}{`)[1]?.split('}')[0];
    assert.ok(rule, selector);
    assert.match(rule, /border-radius:9999px/);
    assert.match(rule, /corner-shape:round/);
  }
  const selected = collaborationMapCss.split('.pg-constellation-node[aria-pressed=true] .pg-constellation-orb{')[1].split('}')[0];
  assert.match(selected, /border-color:var\(--pg-orb-color\)/);
  assert.match(selected, /background:var\(--pg-accent-soft\)/);
  assert.match(selected, /box-shadow:[^;]*var\(--pg-orb-color\)/);
  assert.doesNotMatch(selected, /outline(?:-offset)?:/);
  assert.match(collaborationMapCss, /\.pg-constellation-node:focus-visible[^{}]*\{[^}]*outline:2px solid var\(--pg-accent\)/);
});

for (const [language, state, compactState, evidenceLabel] of [
  ['zh', '已收到历史结果', '已完成', 'Agent 报告'],
  ['en', 'Received a previous result', 'Done', 'Agent report'],
]) {
  test(`[constellation] canvas stays concise while popover keeps full attribution in ${language}`, async (t) => {
    const panel = await codexSidebarFixture(t, undefined, {
      browser: { localStorage: { getItem: (key) => key.endsWith('ui-language') ? language : null } },
      taskRows: [
        { childId: 'same', state: 'settled', challenge: railChallenge, provider: 'spawn',
          terminalText: 'Historical report', caption: { text: state } },
        { childId: 'different', state: 'settled', challenge: railChallenge,
          terminalText: 'Historical report', caption: { text: 'Distinct summary' } },
      ],
    });
    for (const id of ['same', 'different']) {
      const card = panel.f.find(panel.map(), (node) => node.props?.['data-child-id'] === id);
      const evidence = panel.f.find(card, (node) => node.props?.className === 'pg-constellation-evidence');
      const popover = panel.f.find(card, (node) => node.props?.className === 'pg-constellation-popover');
      assert.equal(text(evidence).replace(/\s+/g, ' ').trim(), compactState);
      assert.equal(panel.f.find(popover, (node) => node.props?.['data-evidence'] === 'report').props.children[0], evidenceLabel);
      if (id === 'same') assert.match(text(popover), /DSH/);
      assert.ok(card.props['aria-label'].includes(state));
      assert.ok(card.props['aria-label'].includes(evidenceLabel));
    }
  });
}

test('[constellation] header has one caption toggle, scoped actions and no global score or frontier', async (t) => {
  const panel = await codexSidebarFixture(t, undefined, { taskRows: [
    { childId: 'worker', state: 'running', challenge: railChallenge, caption: { text: 'Checking candidate' } },
  ] });
  const { f } = panel;
  const header = f.find(panel.stage(), (node) => node.props?.className === 'pg-controller-chat-head');
  assert.equal(f.find(header, (node) => node.type === 'h2').props.title, 'controller');
  assert.doesNotMatch(text(header), /已初始化|SOTA|查看图谱|返回对话|冲榜差距/);
  assert.equal(findAll(header, (node) => node.props?.className === 'pg-collaboration-telemetry').length, 1);
  assert.equal(f.find(panel.sidebar(), (node) => node.props?.className === 'pg-controller-list-entry'), undefined);
  const views = f.find(header, (node) => node.props?.className === 'pg-controller-view-switch');
  assert.deepEqual(findAll(views, (node) => node.type === 'button').map((node) => node.props['aria-label']), ['对话', '协同图谱']);
  panel.openMap();
  const map = panel.map();
  assert.doesNotMatch(text(map), /这里展示|https?:|已提交|已出分|查看分数|冲榜对比/);
  const action = f.find(map, (node) => node.type?.name === 'ChallengeActionBar');
  const bar = f.render(action.type, action.props);
  assert.deepEqual(findAll(bar, (node) => node.type === 'button').map(text), ['题面与规则', '请求提交']);
  const worker = f.find(map, (node) => node.props?.className === 'pg-constellation-node');
  assert.equal(worker.props.type, 'button');
  assert.equal(worker.props['data-tone'], 'running');
  assert.ok(f.find(worker, (node) => node.props?.className === 'pg-constellation-orb'));
});

test('[hub] folds older completed challenges beyond 3 and expands or reveals focused targets', async (t) => {
  const active = { ...railChallenge, id: 'active-now', title: 'Active Now' };
  const completed = [1, 2, 3, 4, 5].map((index) => ({
    challenge: { ...railChallenge, id: `done-${index}`, title: `Done ${index}` },
    row: { childId: `done-worker-${index}`, state: 'ended', updatedAt: `2026-12-0${index}T10:00:00Z` },
  }));
  const rows = [
    ...completed.map(({ challenge, row }) => ({ ...row, challenge })),
    { childId: 'active-worker', state: 'running', challenge: active, updatedAt: '2026-12-10T10:00:00Z' },
  ];
  const panel = await codexSidebarFixture(t, undefined, { taskRows: rows });
  const { f } = panel;
  const visibleIds = (tree) => mapBranches(tree).filter((branch) => !branch.props.hidden)
    .map((branch) => JSON.parse(branch.props['data-challenge-key'])[1]);
  assert.deepEqual(visibleIds(panel.map()), ['active-now', 'done-3', 'done-4', 'done-5']);
  const toggle = () => f.find(panel.map(), (node) => node.props?.className === 'pg-collaboration-older-toggle');
  assert.equal(text(toggle()), '历史赛题 (2)');
  assert.equal(toggle().props['aria-expanded'], false);
  toggle().props.onClick();
  assert.equal(toggle().props['aria-expanded'], true);
  assert.equal(text(toggle()), '收起更早的历史赛题 (2)');
  assert.deepEqual(visibleIds(panel.map()), ['active-now', 'done-1', 'done-2', 'done-3', 'done-4', 'done-5']);
  toggle().props.onClick();
  assert.deepEqual(visibleIds(panel.map()), ['active-now', 'done-3', 'done-4', 'done-5']);
  panel.selectTask('done-worker-1');
  assert.deepEqual(visibleIds(panel.map()), ['active-now', 'done-1', 'done-3', 'done-4', 'done-5']);
  assert.equal(text(toggle()), '历史赛题 (1)');
});

test('[hub] running filter falls back to all when the last active challenge finishes', async (t) => {
  const first = { ...railChallenge, id: 'first-task', title: 'First Task' };
  const second = { ...railChallenge, id: 'second-task', title: 'Second Task' };
  let rows = [
    { childId: 'w1', state: 'running', challenge: first },
    { childId: 'w2', state: 'ended', challenge: second },
  ];
  const panel = await codexSidebarFixture(t, undefined, { taskRows: () => rows });
  const { f } = panel;
  f.find(panel.map(), (node) => node.props?.['data-filter'] === 'running').props.onClick();
  assert.deepEqual(mapBranches(panel.map()).map((branch) => branch.props.hidden), [false, true]);
  rows = [
    { childId: 'w1', state: 'ended', challenge: first },
    { childId: 'w2', state: 'ended', challenge: second },
  ];
  panel.refreshTaskReader();
  await settle();
  const after = panel.map();
  assert.equal(f.find(after, (node) => node.props?.['data-filter'] === 'running'), undefined);
  assert.deepEqual(mapBranches(after).map((branch) => branch.props.hidden), [false, false]);
});

test('[hub] sticky toolbar, decoupled done color, branch score badge and post-restart historical excerpt', async (t) => {
  assert.match(collaborationMapCss, /\.pg-collaboration-toolbar\{[^}]*position:sticky;top:0/);
  const resultIndex = collaborationMapCss.indexOf('.pg-constellation-node[data-tone=result]{');
  const solveIndex = collaborationMapCss.indexOf('.pg-constellation-node[data-role=solve]{');
  assert.ok(resultIndex > solveIndex, 'completed result tone overrides solve role accent so done orbs do not look running');
  const rows = [{
    childId: 'settled-worker', label: 'XRD repair', state: 'settled', challenge: railChallenge,
    caption: { text: '已收到历史结果', source: 'host' },
    terminalText: 'Background subagent xrd finished.\nIts closing message:\n## **已完成 fix_figure.py 验证**\n全部样例通过。',
  }];
  const panel = await codexSidebarFixture(t, undefined, { taskRows: rows });
  const { f } = panel;
  const card = f.find(panel.map(), (node) => node.props?.['data-child-id'] === 'settled-worker');
  assert.equal(text(f.find(card, (node) => node.props?.className === 'pg-collaboration-caption')), '已完成 fix_figure.py 验证');
  const telemetry = f.find(panel.stage(), (node) => node.props?.className === 'pg-collaboration-telemetry');
  assert.match(text(telemetry), /已完成 fix_figure\.py 验证/);
  const reader = f.find(panel.render(), (node) => node.type?.name === 'ControllerResultsReader');
  panel.props.useSessions = (select) => select({ ids: [], byId: {}, projectionsBySession: {} });
  f.find(panel.render(), (node) => node.type?.name === 'AuthStatusPanel').props.onStatusChange('authenticated', { id: railAccount }, railBase);
  const nextReader = f.find(panel.render(), (node) => node.type?.name === 'ControllerResultsReader');
  const resultsView = renderWithEffects(f, nextReader, (node, extra) => f.render(node.type, { ...node.props, ...extra }));
  t.after(() => resultsView.unmount());
  resultsView.update({ ...nextReader.props, query: async () => ({ ok: true, baseUrl: railBase, items: [],
    milestones: [{ id: 88, challengeId: railChallenge.id, authorId: railAccount, score: 77.333, scoringState: { state: 'final', scoreIsFinal: true } }] }) });
  await settle();
  const scoreBadge = f.find(anchorFor(panel.map(), railChallenge), (node) => node.props?.className === 'pg-constellation-branch-score');
  assert.equal(text(scoreBadge), '最佳 77.33');
});

test('[hub] only one hover summary opens at a time and clicking blank canvas clears selection', async (t) => {
  const rows = [
    { childId: 'w1', label: 'First', role: 'solve', state: 'ended', challenge: railChallenge, caption: { text: 'First done' } },
    { childId: 'w2', label: 'Second', role: 'solve', state: 'ended', challenge: { ...railChallenge, id: 'second-c', title: 'Second C' }, caption: { text: 'Second done' } },
  ];
  const panel = await codexSidebarFixture(t, undefined, { taskRows: rows });
  const { f } = panel;
  assert.equal(findAll(panel.map(), (node) => node.props?.className === 'pg-collaboration-column').length, 0, 'single-stage branches omit repeated stage headers even with explicit solve role');
  const cardOf = (id) => f.find(panel.map(), (node) => node.props?.['data-child-id'] === id);
  const attach = (id) => {
    const card = cardOf(id);
    const popup = f.find(card, (node) => node.props?.className === 'pg-constellation-popover');
    const state = { open: false };
    const target = { ownerDocument: { activeElement: null, defaultView: { innerWidth: 800, innerHeight: 600 } },
      contains: () => false, matches: () => false,
      querySelector: () => ({ getBoundingClientRect: () => ({ left: 200, top: 200, bottom: 242, width: 42 }) }) };
    card.props.ref(target);
    popup.props.ref.current = { matches: () => state.open, showPopover: () => { state.open = true; }, hidePopover: () => { state.open = false; },
      getBoundingClientRect: () => ({ width: 320, height: 100 }), style: { setProperty() {} } };
    return { target, state };
  };
  const first = attach('w1');
  const second = attach('w2');
  cardOf('w1').props.onMouseEnter({ currentTarget: first.target });
  assert.equal(cardOf('w1').props['data-summary-open'], true);
  assert.equal(cardOf('w2').props['data-summary-open'], false);
  cardOf('w2').props.onMouseEnter({ currentTarget: second.target });
  assert.equal(cardOf('w1').props['data-summary-open'], false, 'opening a second worker summary closes the first');
  assert.equal(cardOf('w2').props['data-summary-open'], true);
  cardOf('w1').props.onClick();
  assert.equal(cardOf('w1').props['aria-pressed'], true);
  const canvas = f.find(panel.map(), (node) => node.props?.className === 'pg-collaboration-canvas');
  canvas.props.onClick({ target: { closest: () => ({ tagName: 'BUTTON' }) } });
  assert.equal(cardOf('w1').props['aria-pressed'], true, 'clicking a control inside canvas keeps selection');
  canvas.props.onClick({ target: { closest: () => null } });
  assert.equal(cardOf('w1').props['aria-pressed'], false, 'clicking blank canvas clears selection');
});

test('[B16 P4] solution picker lists existing unbound controller tasks with direct open buttons when no bound task exists', async (t) => {
  focusDom(t);
  const opened = [];
  const challenge = { id: 'bridge-id', title: 'Bridge challenge', baseUrl: railBase };
  const rows = [
    { childId: 'solve-1', label: 'Solve branch 1', state: 'settled', mode: 'continuable', challenge },
    { childId: 'ext-1', label: 'External codex', state: 'settled', mode: 'external', challenge },
  ];
  const panel = await codexSidebarFixture(t, undefined, { taskRows: rows });
  const { f } = panel;
  panel.props.solutionPicker = async () => ({ ok: true, tasks: [], external: [{ sessionId: 'ext-1' }] });
  panel.props.openTask = async (address) => { opened.push(address); };
  panel.openMap();
  const mapBar = f.find(panel.map(), (node) => node.type?.name === 'ChallengeActionBar');
  const bar = f.render(mapBar.type, mapBar.props);
  buttonLabeled(f, bar, '请求提交').props.onClick();
  const picker = f.find(f.render(mapBar.type, mapBar.props), (node) => node.type?.name === 'SolutionPickerDrawer');
  const mounted = await f.mount(picker);
  assert.match(text(mounted), /主控已有 1 个此赛题子任务。你可以在主控对话或打开下方子对话后直接发消息要求提交/);
  assert.doesNotMatch(text(mounted), /此工作区还没有可继续的参赛任务/);
  assert.match(text(mounted), /Solve branch 1/);
  await buttonLabeled(f, mounted, '打开子对话').props.onClick();
  assert.deepEqual(opened, [{ parentSessionId: 'controller', childSessionId: 'solve-1', mode: 'continuable' }]);
});

test('[B18 B19] toolbar avoids duplicate refresh and raw slug noise while telemetry drops double bullets', async (t) => {
  const rows = [
    { childId: 'w1', label: 'Worker 1', state: 'settled', challenge: { id: 'slug-unique', title: 'Unique challenge', baseUrl: railBase } },
  ];
  const panel = await codexSidebarFixture(t, undefined, { taskRows: rows });
  const { f } = panel;
  const challengeHead = f.find(panel.map(), (node) => node.props?.className === 'pg-collaboration-challenge');
  assert.equal(f.find(challengeHead, (node) => node.type === 'small'), undefined, 'unique title hides raw challenge slug');
  assert.match(f.find(challengeHead, (node) => node.type === 'h3').props.title, /slug-unique/);
  assert.equal(buttonLabeled(f, panel.map(), '刷新任务'), undefined, 'omits duplicate refresh button while right rail is visible');
  f.find(panel.render(), (node) => node.props?.['aria-label'] === '隐藏任务侧栏').props.onClick();
  assert.ok(buttonLabeled(f, panel.map(), '刷新任务'), 'restores toolbar refresh button when right rail is hidden');
  f.find(panel.render(), (node) => node.props?.['aria-label'] === '显示任务侧栏').props.onClick();
  const unavailablePanel = await codexSidebarFixture(t, undefined, { taskRows: () => { throw Error('fixture unavailable'); } });
  assert.ok(buttonLabeled(unavailablePanel.f, unavailablePanel.map(), '刷新任务'), 'keeps toolbar refresh button when task loading fails');
  const telemetry = f.find(panel.stage(), (node) => node.props?.className === 'pg-collaboration-telemetry');
  assert.equal(findAll(telemetry, (node) => node.props?.className === 'pg-collaboration-telemetry-dot').length, 1,
    'omits redundant second dot when pending count is zero');
  assert.doesNotMatch(text(telemetry), /运行中\s*·\s*0\s*待处理/);
  const failedPanel = await codexSidebarFixture(t, undefined, { taskRows: [{ childId: 'w1', label: 'Worker 1', state: 'ended',
    liveEnd: { stopReason: 'error' }, challenge: rows[0].challenge }] });
  const pendingTelemetry = failedPanel.f.find(failedPanel.stage(), (node) => node.props?.className === 'pg-collaboration-telemetry');
  assert.equal(findAll(pendingTelemetry, (node) => node.props?.className === 'pg-collaboration-telemetry-dot').length, 2,
    'shows warning dot when pending items exist');
});

test('[B18 B19] closing inspector or clicking blank canvas never reopens the orb hover summary', async (t) => {
  const rows = [
    { childId: 'w1', label: 'Worker 1', state: 'settled', challenge: railChallenge, caption: { text: 'First summary' } },
  ];
  const panel = await codexSidebarFixture(t, undefined, { taskRows: rows });
  const { f } = panel;
  panel.openMap();
  const cardOf = () => f.find(panel.map(), (node) => node.props?.['data-child-id'] === 'w1');
  const popup = f.find(cardOf(), (node) => node.props?.className === 'pg-constellation-popover');
  const document = { activeElement: null, defaultView: { innerWidth: 1024, innerHeight: 768 } };
  let open = false;
  let focusCalls = 0;
  const target = {
    ownerDocument: document,
    contains: (node) => node === target,
    matches: () => false,
    getBoundingClientRect: () => ({ left: 100, right: 142, top: 100, bottom: 142 }),
    querySelector: () => ({ getBoundingClientRect: () => ({ left: 100, top: 100, bottom: 142, width: 42 }) }),
    getClientRects: () => [{ width: 42, height: 42 }],
    focus: () => {
      focusCalls++;
      document.activeElement = target;
      cardOf().props.onFocus({ currentTarget: target });
    },
  };
  cardOf().props.ref(target);
  popup.props.ref.current = {
    matches: () => open,
    showPopover: () => { open = true; },
    hidePopover: () => { open = false; },
    getBoundingClientRect: () => ({ left: 40, right: 360, top: 20, bottom: 90, width: 320, height: 70 }),
    style: { setProperty() {} },
  };
  // 1. Select orb -> close right-rail inspector -> focus restores to orb without popping up hover summary
  cardOf().props.onClick();
  assert.equal(cardOf().props['aria-pressed'], true);
  buttonLabeled(f, panel.inspector(), '关闭详情').props.onClick();
  panel.render();
  panel.runEffects((effect) => effect.deps?.length === 3 && effect.deps[0] === '');
  assert.equal(focusCalls, 1, 'closing inspector restores keyboard focus to the orb');
  assert.equal(open, false, 'restored focus on inspector close never opens the hover summary');
  assert.equal(cardOf().props['data-summary-open'], false);
  assert.equal(cardOf().props['data-summary-dismissed'], true);
  // Hovering afterwards and moving away closes cleanly even while orb holds restored activeElement focus
  cardOf().props.onMouseEnter({ currentTarget: target });
  assert.equal(open, true);
  cardOf().props.onMouseLeave({ currentTarget: target, clientX: 0, clientY: 0 });
  assert.equal(open, false, 'mouse leave hides hover summary even if orb still holds restored focus');
  assert.equal(cardOf().props['data-summary-dismissed'], true, 'fallback CSS stays hidden while orb holds restored focus');
  // 2. Select orb -> click blank canvas -> clears selection without refocusing orb or opening popover
  cardOf().props.onClick();
  assert.equal(cardOf().props['aria-pressed'], true);
  document.activeElement = null;
  const canvas = f.find(panel.map(), (node) => node.props?.className === 'pg-collaboration-canvas');
  canvas.props.onClick({ target: { closest: () => null } });
  panel.render();
  panel.runEffects((effect) => effect.deps?.length === 3 && effect.deps[0] === '');
  assert.equal(focusCalls, 1, 'clicking blank canvas does not refocus the deselected orb');
  assert.equal(cardOf().props['aria-pressed'], false);
  assert.equal(open, false, 'clicking blank canvas never opens the hover summary');
});

test('[panorama] panorama-overrides persists per workspace with safe memory fallback and auto-only scoping', () => {
  const prevWindow = globalThis.window;
  const store = new Map();
  globalThis.window = {
    localStorage: {
      getItem: (key) => store.has(key) ? store.get(key) : null,
      setItem: (key, value) => store.set(key, String(value)),
    },
  };
  try {
    const chA = { id: 'ch-a', baseUrl: railBase, title: 'Challenge A' };
    const chB = { id: 'ch-b', baseUrl: railBase, title: 'Challenge B', titleZh: '赛题 B' };
    const bad = { id: 'bad', baseUrl: 'javascript:alert(1)', title: 'Bad' };

    let ws1 = hideAutoStandalone(loadPanoramaOverrides('ws-1'), 'auto-1');
    ws1 = reassignAutoStandalone(ws1, 'auto-2', chB);
    ws1 = reassignAutoStandalone(ws1, 'auto-3', bad);
    savePanoramaOverrides('ws-1', ws1);
    assert.ok(store.has(PANORAMA_OVERRIDES_KEY));
    assert.deepEqual(loadPanoramaOverrides('ws-1'), { hidden: ['auto-1'], reassigned: { 'auto-2': chB } });
    assert.deepEqual(loadPanoramaOverrides('ws-2'), { hidden: [], reassigned: {} });

    const rows = [
      { childId: 'auto-1', source: 'standalone', recognition: 'auto', challenge: chA },
      { childId: 'auto-2', source: 'standalone', recognition: 'auto', challenge: chA },
      { childId: 'explicit-1', source: 'standalone', recognition: 'explicit', challenge: chA },
      { childId: 'delegated-1', mode: 'continuable', challenge: chA },
      { childId: 'controller-direct:a', source: 'controller-direct', challenge: chA },
    ];
    const applied = applyPanoramaOverrides(rows, {
      hidden: ['auto-1', 'explicit-1', 'delegated-1'],
      reassigned: { 'auto-2': chB, 'explicit-1': chB },
    });
    assert.deepEqual(applied.hiddenRows.map((r) => r.childId), ['auto-1']);
    assert.deepEqual(applied.rows.map((r) => r.childId), ['auto-2', 'explicit-1', 'delegated-1', 'controller-direct:a']);
    const moved = applied.rows.find((r) => r.childId === 'auto-2');
    assert.equal(moved.reassigned, true);
    assert.equal(moved.challenge.id, 'ch-b');
    assert.equal(moved.originalChallenge.id, 'ch-a');
    assert.equal(applied.rows.find((r) => r.childId === 'explicit-1').challenge.id, 'ch-a');

    // Restore single and clear.
    const restored = restoreAutoStandalone(ws1, 'auto-1');
    assert.deepEqual(restored.hidden, []);
    savePanoramaOverrides('ws-1', restoreAutoStandalone(reassignAutoStandalone(restored, 'auto-2', null), null));
    assert.deepEqual(loadPanoramaOverrides('ws-1'), { hidden: [], reassigned: {} });

    // Memory fallback when localStorage throws.
    globalThis.window = {
      localStorage: {
        getItem: () => { throw new Error('denied'); },
        setItem: () => { throw new Error('quota'); },
      },
    };
    savePanoramaOverrides('ws-mem', hideAutoStandalone({}, 'auto-mem'));
    assert.deepEqual(loadPanoramaOverrides('ws-mem'), { hidden: ['auto-mem'], reassigned: {} });
    savePanoramaOverrides('ws-mem', { hidden: [], reassigned: {} });
    assert.deepEqual(loadPanoramaOverrides('ws-mem'), { hidden: [], reassigned: {} });
  } finally {
    globalThis.window = prevWindow;
  }
});

for (const [language, copy] of [
  ['zh', { direct: '主控直做', standalone: '独立对话', auto: '自动识别', reassigned: '已改绑', openStandalone: '打开独立对话', returnController: '返回主控对话', hide: '隐藏此识别', restore: '恢复显示', hiddenSummary: '已隐藏的自动识别对话 (1)', directCaption: '主控直做', autoCaption: '自动识别的独立对话' }],
  ['en', { direct: 'Direct', standalone: 'Standalone', auto: 'Auto', reassigned: 'Reassigned', openStandalone: 'Open standalone chat', returnController: 'Return to controller chat', hide: 'Hide', restore: 'Restore', hiddenSummary: 'Hidden auto-recognized chats (1)', directCaption: 'Handled directly by controller', autoCaption: 'Auto-recognized standalone chat' }],
]) {
  test(`[panorama] groups delegated, controller-direct, and standalone chats with dashed links, actions, and auto overrides in ${language}`, async (t) => {
    const store = new Map([[ 'playground:ui-language', language ]]);
    const chA = { id: 'ch-a', title: 'Alpha Challenge', titleZh: '阿尔法赛题', baseUrl: railBase };
    const chB = { id: 'ch-b', title: 'Beta Challenge', titleZh: '贝塔赛题', baseUrl: railBase };
    const opened = [];
    const panel = await codexSidebarFixture(t, undefined, {
      browser: {
        localStorage: {
          getItem: (key) => key.endsWith('ui-language') ? language : (store.has(key) ? store.get(key) : null),
          setItem: (key, value) => store.set(key, String(value)),
        },
      },
      taskRows: [
        { childId: 'delegated-1', mode: 'continuable', label: 'Delegated solver', state: 'ended', challenge: chA, caption: { text: '运行已结束', source: 'host' } },
        { childId: 'controller-direct:a', sessionId: 'controller', source: 'controller-direct', mode: 'controller-direct', label: 'Direct work', state: 'settled', challenge: chA, caption: { text: '主控直做', source: 'host' } },
        { childId: 'standalone-auto', sessionId: 'standalone-auto', source: 'standalone', recognition: 'auto', mode: 'standalone', label: 'Auto notebook', state: 'settled', challenge: chA, caption: { text: '自动识别的独立对话', source: 'host' } },
        { childId: 'standalone-explicit', sessionId: 'standalone-explicit', source: 'standalone', recognition: 'explicit', mode: 'standalone', label: 'Explicit task', state: 'settled', challenge: chB, caption: { text: '独立参赛任务', source: 'host' } },
      ],
    });
    const { f } = panel;
    panel.props.openTask = async (target) => { opened.push(target); };
    const { resize } = attachMapGeometry(f);
    panel.openMap(); panel.map(); resize();
    const map = panel.map();

    // Same challenge branch groups delegated (S1), controller-direct (DIR), and standalone (T1).
    const branchA = mapBranches(map).find((node) => JSON.parse(node.props['data-challenge-key'])[1] === 'ch-a');
    const nodesA = findAll(branchA, (node) => node.props?.className === 'pg-constellation-node');
    assert.deepEqual(nodesA.map((node) => node.props['data-child-id']), ['delegated-1', 'controller-direct:a', 'standalone-auto']);
    assert.deepEqual(nodesA.map((node) => text(f.find(node, (n) => n.props?.className === 'pg-constellation-orb')).trim()), ['S1', 'DIR', 'T1']);

    const directNode = nodesA[1];
    assert.equal(directNode.props['data-source'], 'controller-direct');
    assert.ok(text(directNode).includes(copy.direct));
    assert.ok(text(directNode).includes(copy.directCaption));

    const autoNode = nodesA[2];
    assert.equal(autoNode.props['data-source'], 'standalone');
    assert.equal(autoNode.props['data-recognition'], 'auto');
    assert.ok(text(autoNode).includes(copy.standalone));
    assert.ok(text(autoNode).includes(copy.auto));
    assert.ok(text(autoNode).includes(copy.autoCaption));

    const branchB = mapBranches(map).find((node) => JSON.parse(node.props['data-challenge-key'])[1] === 'ch-b');
    const explicitNode = f.find(branchB, (node) => node.props?.['data-child-id'] === 'standalone-explicit');
    assert.ok(text(explicitNode).includes(copy.standalone));
    assert.equal(text(explicitNode).includes(copy.auto), false);

    // Entry edges carry data-source for dashed styling on controller-direct and standalone, solid on delegated.
    const entryPaths = findAll(map, (node) => node.type === 'path' && node.props?.['data-kind'] === 'entry');
    assert.equal(entryPaths.find((p) => p.props.d && p.props['data-source'] === 'controller-direct') != null, true);
    assert.equal(entryPaths.find((p) => p.props.d && p.props['data-source'] === 'standalone') != null, true);
    assert.equal(entryPaths.find((p) => p.props.d && p.props['data-source'] === undefined) != null, true);
    assert.match(collaborationMapCss, /path\[data-source=controller-direct\],\.pg-collaboration-links path\[data-source=standalone\]\{stroke-dasharray:5 4\}/);

    if (language === 'en') {
      assert.doesNotMatch(text(map), /[\u4e00-\u9fff]/, 'no Chinese leaks into English collaboration map');
    }

    // Clicking controller-direct card switches stage to controller chat.
    directNode.props.onClick();
    assert.equal(f.find(panel.stage(), (node) => node.props?.className === 'pg-controller-map-stage').props.hidden, true);
    assert.ok(buttonLabeled(f, panel.inspector(), copy.returnController));

    // Reopen map, select auto standalone chat -> inspector offers open standalone chat, reassign, and hide.
    panel.openMap();
    f.find(panel.map(), (node) => node.props?.['data-child-id'] === 'standalone-auto').props.onClick();
    const inspector = panel.inspector();
    if (language === 'en') {
      assert.doesNotMatch(text(inspector), /[\u4e00-\u9fff]/, 'no Chinese leaks into English inspector');
    }
    await buttonLabeled(f, inspector, copy.openStandalone).props.onClick();
    assert.deepEqual(opened, ['standalone-auto']);

    // Reassign auto standalone chat from ch-a to ch-b.
    const select = f.find(inspector, (node) => node.type === 'select');
    assert.ok(select, 'auto standalone inspector renders reassign selector');
    select.props.onChange({ target: { value: JSON.stringify([railBase, 'ch-b']) } });
    const afterReassign = panel.map();
    const movedBranchB = mapBranches(afterReassign).find((node) => JSON.parse(node.props['data-challenge-key'])[1] === 'ch-b');
    const movedNode = f.find(movedBranchB, (node) => node.props?.['data-child-id'] === 'standalone-auto');
    assert.ok(movedNode, 'reassigned standalone chat moves into target challenge branch');
    assert.ok(text(movedNode).includes(copy.reassigned));

    // Reset back to auto original challenge.
    f.find(panel.inspector(), (node) => node.type === 'select').props.onChange({ target: { value: '' } });
    const backInA = mapBranches(panel.map()).find((node) => JSON.parse(node.props['data-challenge-key'])[1] === 'ch-a');
    assert.ok(f.find(backInA, (node) => node.props?.['data-child-id'] === 'standalone-auto'));

    // Hide auto standalone chat -> disappears from map and appears in hidden restore details; restore brings it back.
    buttonLabeled(f, panel.inspector(), copy.hide).props.onClick();
    const afterHide = panel.map();
    assert.equal(f.find(afterHide, (node) => node.props?.['data-child-id'] === 'standalone-auto'), undefined);
    const hiddenDetails = f.find(afterHide, (node) => node.props?.className === 'pg-collaboration-extras pg-collaboration-hidden-auto');
    assert.ok(hiddenDetails);
    assert.ok(text(hiddenDetails).includes(copy.hiddenSummary));
    buttonLabeled(f, hiddenDetails, copy.restore).props.onClick();
    assert.ok(f.find(panel.map(), (node) => node.props?.['data-child-id'] === 'standalone-auto'));
  });
}

test('[panorama] snapshotRevisions refreshes controllerTasks live when sibling playgroundObserved or playgroundTask changes', async (t) => {
  let reads = 0;
  let siblingState = {
    id: 'sibling-1',
    workspaceId: 'ws',
    running: false,
    displayTitle: 'Sibling chat',
    projectionValues: { playgroundObserved: { latest: null, challenges: [] } },
  };
  const makeSnapshot = () => ({
    phase: 'ready',
    byId: {
      controller: { id: 'controller', workspaceId: 'ws', running: false, projectionValues: { subagentCatalog: [], playgroundObserved: { latest: null, challenges: [] } } },
      'sibling-1': siblingState,
    },
    projectionsBySession: {},
  });
  const panel = await codexSidebarFixture(t, undefined, {
    taskRows: () => {
      reads++;
      return siblingState.projectionValues.playgroundObserved.latest
        ? [{ childId: 'sibling-1', source: 'standalone', recognition: 'auto', mode: 'standalone', state: 'settled', challenge: railChallenge }]
        : [];
    },
  });
  panel.props.controllerTaskChanges.set(makeSnapshot());
  await settle();
  const baseReads = reads;
  siblingState = {
    ...siblingState,
    projectionValues: {
      playgroundObserved: {
        latest: { id: railChallenge.id, baseUrl: railBase, title: railChallenge.title, source: 'tool' },
        challenges: [{ id: railChallenge.id, baseUrl: railBase, title: railChallenge.title, source: 'tool' }],
      },
    },
  };
  panel.props.controllerTaskChanges.set(makeSnapshot());
  await settle();
  assert.equal(reads, baseReads + 1, 'updating sibling playgroundObserved.latest triggers a live controllerTasks refresh');
  assert.ok(panel.f.find(panel.map(), (node) => node.props?.['data-child-id'] === 'sibling-1'));

  siblingState = {
    ...siblingState,
    projectionValues: {
      ...siblingState.projectionValues,
      playgroundTask: { task: { challengeId: railChallenge.id, baseUrl: railBase } },
    },
  };
  panel.props.controllerTaskChanges.set(makeSnapshot());
  await settle();
  assert.equal(reads, baseReads + 2, 'binding sibling playgroundTask triggers a live controllerTasks refresh');
});

test('[B23] running fiber pulse paths explicitly disable SVG fill without altering markers', async (t) => {
  assert.match(collaborationMapCss, /\.pg-collaboration-links path\.pg-constellation-fiber-pulse\{[^}]*fill:none[;}]/);
  assert.doesNotMatch(collaborationMapCss, /\.pg-collaboration-links path\{/);
  const panel = await codexSidebarFixture(t, undefined, { taskRows: [
    { childId: 'active-solver', label: 'Active solver', state: 'running', challenge: railChallenge },
  ] });
  const { f } = panel;
  const { resize } = attachMapGeometry(f);
  panel.openMap(); panel.map(); resize();
  const pulses = findAll(panel.map(), (node) => node.type === 'path' && node.props?.className === 'pg-constellation-fiber-pulse');
  assert.ok(pulses.length >= 2);
  for (const pulse of pulses) assert.equal(pulse.props.fill, 'none');
});

test('[B24] newly spawned unlinked running tasks show a calm linking state during grace and settle to unlinked afterwards', async (t) => {
  const now = Date.now();
  const panel = await codexSidebarFixture(t, undefined, { taskRows: [
    { childId: 'fresh-child', label: 'Fresh solver', state: 'running', createdAt: now - 3000 },
    { childId: 'stale-child', label: 'Old freeform', state: 'running', createdAt: now - 120_000 },
    { childId: 'ended-child', label: 'Done freeform', state: 'ended', createdAt: now - 2000 },
  ] });
  const { f } = panel;
  const mapTree = panel.map();
  const linkingSection = f.find(mapTree, (node) => node.type === 'section' && node.props?.['data-linking'] === true);
  assert.ok(linkingSection);
  assert.match(text(linkingSection), /正在关联赛题….*Fresh solver/);
  assert.doesNotMatch(text(linkingSection), /Old freeform|Done freeform/);
  const unlinkedSection = f.find(mapTree, (node) => node.type === 'section'
    && node.props?.className === 'pg-collaboration-extras' && !node.props?.['data-linking']);
  assert.ok(unlinkedSection);
  assert.match(text(unlinkedSection), /未关联赛题/);
  assert.match(text(unlinkedSection), /Old freeform/);
  assert.match(text(unlinkedSection), /Done freeform/);
  assert.doesNotMatch(text(unlinkedSection), /Fresh solver/);

  // Long-running controller must NOT indefinitely keep an old (>60s) unlinked child in linking state.
  const longPanel = await codexSidebarFixture(t, undefined, {
    taskRows: [
      { childId: 'fresh-with-ctrl', label: 'Fresh during controller run', state: 'running', createdAt: now - 40_000 },
      { childId: 'ancient-with-ctrl', label: 'Old freeform during controller run', state: 'running', createdAt: now - 120_000 },
    ],
  });
  longPanel.props.useSessions = (select) => select({
    ids: ['controller'],
    byId: { controller: { id: 'controller', workspaceId: 'ws', running: true } },
    projectionsBySession: {},
  });
  const longMap = longPanel.map();
  const longLinking = longPanel.f.find(longMap, (node) => node.type === 'section' && node.props?.['data-linking'] === true);
  assert.ok(longLinking);
  assert.match(text(longLinking), /Fresh during controller run/);
  assert.doesNotMatch(text(longLinking), /Old freeform during controller run/);
  const longUnlinked = longPanel.f.find(longMap, (node) => node.type === 'section'
    && node.props?.className === 'pg-collaboration-extras' && !node.props?.['data-linking']);
  assert.ok(longUnlinked);
  assert.match(text(longUnlinked), /Old freeform during controller run/);
});

test('[map-entry] backward reviews edge never suppresses the challenge entry wire to P1', async (t) => {
  const panel = await codexSidebarFixture(t, undefined, { taskRows: [
    { childId: 'plan-1', label: 'Plan solution', state: 'ended', challenge: railChallenge, collaboration: { role: 'plan' } },
    { childId: 'review-1', label: 'Cross-review plan', state: 'ended', challenge: railChallenge,
      collaboration: { role: 'review', dependsOn: ['plan-1'], reviews: ['plan-1'], verdict: 'needs_revision' } },
  ] });
  const { f } = panel;
  const { resize } = attachMapGeometry(f);
  panel.openMap(); panel.map(); resize();
  const mapTree = panel.map();
  const entryPaths = findAll(mapTree, (node) => node.type === 'path' && node.props?.['data-kind'] === 'entry');
  const dependsPaths = findAll(mapTree, (node) => node.type === 'path' && node.props?.['data-kind'] === 'depends');
  const reviewsPaths = findAll(mapTree, (node) => node.type === 'path' && node.props?.['data-kind'] === 'reviews');
  assert.equal(entryPaths.length, 1, 'challenge branch still connects to root P1 even when R1 reviews P1');
  assert.equal(dependsPaths.length, 1);
  assert.equal(reviewsPaths.length, 1);
});

test('[A2][A5][B5] collaboration map CSS has no invalid light-dark() values, WorkerCard guards null refs, and map resets drag state on blur/deactivate', async (t) => {
  // A2: CSS light-dark() only accepts <color> values, never linear-gradient() or box-shadow offsets.
  assert.doesNotMatch(collaborationMapCss, /light-dark\([^)]*linear-gradient/i, 'no linear-gradient inside light-dark()');
  assert.doesNotMatch(collaborationMapCss, /box-shadow\s*:\s*light-dark\(/i, 'no shadow list inside light-dark()');
  assert.match(collaborationMapCss, /:is\(\.pg-theme-dark,body\[data-ds-dark-theme\] \.pg-controller:not\(\.pg-theme-light\)\) \.pg-constellation-orb\{/);
  assert.match(collaborationMapCss, /:is\(\.pg-theme-dark,body\[data-ds-dark-theme\] \.pg-controller:not\(\.pg-theme-light\)\) \.pg-constellation-core\{/);

  // A5: WorkerCard handles null trigger/popover refs on mouse leave & summary effect without throwing.
  const panel = await codexSidebarFixture(t, undefined, { taskRows: [
    { childId: 'w-null', label: 'Null ref worker', state: 'ended', challenge: railChallenge, collaboration: { role: 'solve' } },
  ] });
  panel.openMap();
  const mapTree = panel.map();
  const card = panel.f.find(mapTree, (node) => node.props?.['data-child-id'] === 'w-null');
  assert.ok(card);
  assert.doesNotThrow(() => card.props.onMouseEnter({ currentTarget: null }));
  assert.doesNotThrow(() => card.props.onMouseLeave({ clientX: 0, clientY: 0 }));
  assert.doesNotThrow(() => card.props.onBlur({ currentTarget: null, relatedTarget: null }));

  // B5: CollaborationMap resets dragging state when window blurs or map deactivates.
  const sessionSlot = panel.f.find(panel.render(), (node) => node.props?.name === 'playground.controller.session');
  const CollaborationMap = sessionSlot.props.data.map.type;
  const winListeners = new Map();
  const elListeners = new Map();
  const fakeWin = {
    addEventListener: (type, fn) => {
      if (!winListeners.has(type)) winListeners.set(type, new Set());
      winListeners.get(type).add(fn);
    },
    removeEventListener: (type, fn) => winListeners.get(type)?.delete(fn),
    setInterval: () => 1,
    clearInterval: () => {},
  };
  const fakeCanvas = {
    ownerDocument: { defaultView: fakeWin },
    addEventListener: (type, fn) => {
      if (!elListeners.has(type)) elListeners.set(type, new Set());
      elListeners.get(type).add(fn);
    },
    removeEventListener: (type, fn) => elListeners.get(type)?.delete(fn),
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 600 }),
    scrollLeft: 0,
    scrollTop: 0,
  };
  let clears = 0;
  let isActive = true;
  const rows = [{ childId: 'w-drag', label: 'Drag worker', state: 'ended', challenge: railChallenge }];
  const mounted = renderWithEffects(
    panel.f,
    { type: CollaborationMap, props: { rows, selectedTask: 'w-drag', onClearSelection: () => { clears += 1; }, active: isActive, onSelect: () => {} } },
    (node) => {
      const tree = panel.f.render(node.type, { ...node.props, active: isActive });
      const canvasNode = panel.f.find(tree, (n) => n.props?.className === 'pg-collaboration-canvas');
      if (canvasNode?.props?.ref) {
        if (typeof canvasNode.props.ref === 'function') canvasNode.props.ref(fakeCanvas);
        else canvasNode.props.ref.current = fakeCanvas;
      }
      return tree;
    },
  );
  t.after(() => mounted.unmount());
  let tree = mounted.update();
  const canvasNode = panel.f.find(tree, (n) => n.props?.className === 'pg-collaboration-canvas');
  canvasNode.props.onPointerDown({ button: 0, clientX: 100, clientY: 100, target: {} });
  for (const fn of [...(winListeners.get('pointermove') ?? [])]) fn({ clientX: 140, clientY: 120 });
  tree = mounted.update();
  assert.equal(panel.f.find(tree, (n) => n.props?.className === 'pg-collaboration-canvas').props['data-dragging'], 'true');

  for (const fn of [...(winListeners.get('blur') ?? [])]) fn();
  tree = mounted.update();
  assert.equal(panel.f.find(tree, (n) => n.props?.className === 'pg-collaboration-canvas').props['data-dragging'], undefined);
  const drag = () => {
    canvasNode.props.onPointerDown({ button: 0, clientX: 100, clientY: 100, target: {} });
    for (const fn of winListeners.get('pointermove')) fn({ clientX: 140, clientY: 120 });
  };
  drag();
  for (const fn of winListeners.get('pointerup')) fn();
  for (const fn of elListeners.get('lostpointercapture')) fn();
  canvasNode.props.onClick({});
  assert.equal(clears, 0);
  canvasNode.props.onClick({});
  assert.equal(clears, 1);
  drag();
  isActive = false;
  mounted.update();
  tree = mounted.update();
  assert.equal(panel.f.find(tree, (n) => n.props?.className === 'pg-collaboration-canvas').props['data-dragging'], undefined);

  // Floating zoom reset pill lives inside .pg-collaboration-stage (canvas corner), not .pg-collaboration-toolbar.
  isActive = true;
  tree = mounted.update();
  const initialToolbar = panel.f.find(tree, (n) => n.props?.className === 'pg-collaboration-toolbar');
  const initialStage = panel.f.find(tree, (n) => n.props?.className === 'pg-collaboration-stage');
  assert.equal(findAll(initialToolbar, (n) => n.props?.['data-action'] === 'reset-map-view').length, 0);
  const draggedResetBtn = panel.f.find(initialStage, (n) => n.props?.['data-action'] === 'reset-map-view');
  assert.equal(draggedResetBtn.props.className, 'pg-collaboration-zoom-reset');
  draggedResetBtn.props.onClick();
  tree = mounted.update();
  assert.equal(findAll(tree, (n) => n.props?.['data-action'] === 'reset-map-view').length, 0);
  const wheelListeners = [...(elListeners.get('wheel') ?? [])];
  assert.ok(wheelListeners.length > 0);
  wheelListeners.forEach((fn) => fn({ deltaY: 120, clientX: 200, clientY: 150, preventDefault: () => {} }));
  tree = mounted.update();
  const toolbarNode = panel.f.find(tree, (n) => n.props?.className === 'pg-collaboration-toolbar');
  const stageNode = panel.f.find(tree, (n) => n.props?.className === 'pg-collaboration-stage');
  assert.equal(panel.f.find(tree, (n) => n.props?.className === 'pg-collaboration-canvas').props['data-transformed'], 'true');
  assert.equal(findAll(toolbarNode, (n) => n.props?.['data-action'] === 'reset-map-view').length, 0);
  const resetBtn = panel.f.find(stageNode, (n) => n.props?.['data-action'] === 'reset-map-view');
  assert.equal(resetBtn.props.className, 'pg-collaboration-zoom-reset');
  assert.match(text(resetBtn), /\d+% · (复位|Reset)/);
  resetBtn.props.onClick();
  tree = mounted.update();
  assert.equal(panel.f.find(tree, (n) => n.props?.className === 'pg-collaboration-canvas').props['data-transformed'], undefined);
  assert.equal(findAll(tree, (n) => n.props?.['data-action'] === 'reset-map-view').length, 0);
});
