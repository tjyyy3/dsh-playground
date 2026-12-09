import assert from 'node:assert/strict';
import { collaborationMapCss } from '../../src/client/controller/collaboration-map-styles.js';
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
  assert.match(text(panel.inspector()), /在协同图谱选择任务/);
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
  const picker = f.find(mapped, (node) => node.type === 'select' && node.props?.['aria-label'] === '赛题');
  picker.props.onChange({ target: { value: JSON.stringify([railBase, railChallenge.id]) } });
  let headingFocus = 0;
  f.find(mapped, (node) => node.type === 'h2' && text(node) === '协同图谱').props.ref({ focus: () => headingFocus++ });
  capsule().props.onClick();
  assert.equal(f.find(panel.stage(), (node) => node.props?.className === 'pg-controller-native-stage').props.style.display, 'flex');
  capsule().props.onClick();
  const returned = panel.stage();
  const choice = f.find(returned, (node) => node.type === 'select' && node.props?.['aria-label'] === '赛题');
  assert.equal(choice.props.value, JSON.stringify([railBase, railChallenge.id]));
  assert.ok(f.find(returned, (node) => node.props?.['data-child-id'] === 'second').props['aria-pressed']);
  assert.match(text(panel.inspector()), /Keep this result/);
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
  const visibleGroup = () => h.f.find(h.view(), (node) => node.props?.className === 'pg-collaboration-group' && !node.props.hidden);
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
  assert.match(text(h.f.find(mounted, (node) => node.props?.className === 'pg-collaboration-group' && !node.props.hidden)), /Requested challenge/);
  const cleanups = h.f.effects.splice(0).map((effect) => effect());
  t.after(() => cleanups.reverse().forEach((cleanup) => cleanup?.()));
  h.f.find(mounted, (node) => node.type === 'select').props.onChange({ target: { value: JSON.stringify([noticeScope, 'unrelated-first']) } });
  mounted = delayedMap();
  assert.match(text(h.f.find(mounted, (node) => node.props?.className === 'pg-collaboration-group' && !node.props.hidden)), /Unrelated first challenge/,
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

function attachMapGeometry(f) {
  const listeners = new Map();
  const observers = new Set();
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
  f.setCommitRefs((tree) => {
    for (const node of findAll(tree, (node) => typeof node.type === 'string' && node.props?.ref)) {
      const isGraph = node.props.className === 'pg-collaboration-graph';
      const isHub = node.props.className === 'pg-collaboration-hub';
      if (!isGraph && !isHub && node.props.className !== 'pg-constellation-node') continue;
      const bounds = isGraph ? rect(0, 0, 800, 600) : isHub ? rect(0, 100)
        : rect((node.props.style['--pg-map-column'] - 1) * 200, (node.props.style['--pg-map-row'] - 1) * 100);
      const dom = { ownerDocument: { defaultView: browser }, getBoundingClientRect: () => bounds };
      if (typeof node.props.ref === 'function') node.props.ref(dom);
      else node.props.ref.current = dom;
    }
  });
  return () => { for (const observer of [...observers]) observer.callback(); };
}

test('[phase2] unannotated workers use a stationary circular hub and a balanced fan of workers', async (t) => {
  const rows = ['a', 'b', 'c', 'd', 'e'].map((childId, index) => ({ childId, label: childId, challenge: railChallenge,
    state: index === 0 ? 'running' : 'unknown', caption: { text: `Caption ${childId}` } }));
  const panel = await codexSidebarFixture(t, undefined, { taskRows: rows });
  const { f } = panel;
  const resize = attachMapGeometry(f);
  panel.openMap(); panel.map(); resize();
  const map = panel.map();
  const hub = f.find(map, (node) => node.props?.className === 'pg-collaboration-hub');
  assert.match(text(hub), /工作区主控.*5 个执行单元/);
  assert.equal(hub.props.style['--pg-map-rows'], 5);
  assert.equal(f.find(map, (node) => node.props?.className === 'pg-collaboration-graph').props['data-explicit'], false);
  const cards = findAll(map, (node) => node.props?.className === 'pg-constellation-node');
  assert.deepEqual(cards.map((node) => [node.props.style['--pg-map-column'], node.props.style['--pg-map-row']]), [[2, 1], [2, 2], [2, 3], [2, 4], [2, 5]]);
  const paths = findAll(map, (node) => node.type === 'path' && node.props['data-kind']);
  assert.equal(paths.length, 5);
  assert.ok(paths.every((node) => node.props['data-kind'] === 'delegation'));
  assert.equal(paths.filter((node) => node.props['data-running']).length, 1);
  assert.equal(findAll(hub, (node) => node.props?.['data-running']).length, 0);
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
  const resize = attachMapGeometry(panel.f);
  panel.openMap(); panel.map(); resize();
  const map = panel.map();
  assert.equal(panel.f.find(map, (node) => node.props?.className === 'pg-collaboration-graph').props['data-explicit'], true);
  const cards = findAll(map, (node) => node.props?.className === 'pg-constellation-node');
  assert.deepEqual(cards.map((node) => node.props.style['--pg-map-column']), [1, 2, 3]);
  assert.match(cards[0].props['aria-label'], /Agent 报告 · 拆解/);
  assert.match(cards[1].props['aria-label'], /Testing a candidate.*Agent 报告 · 求解/);
  assert.match(cards[2].props['aria-label'], /Agent 报告 · 核对/);
  const paths = findAll(map, (node) => node.type === 'path' && node.props['data-kind']);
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
  const resize = attachMapGeometry(f);
  panel.openMap(); panel.map(); resize();
  const map = panel.map();
  assert.equal(f.find(map, (node) => node.props?.className === 'pg-collaboration-hub'), undefined);
  assert.deepEqual(findAll(map, (node) => node.props?.className === 'pg-collaboration-column').map(text), ['拆解与基线', '并行求解', '交叉核对']);
  const cards = findAll(map, (node) => node.props?.className === 'pg-constellation-node');
  assert.deepEqual(cards.map((node) => node.props.style['--pg-map-column']), [1, 2, 3]);
  assert.match(cards[1].props['aria-label'], /Agent 报告.*依赖: Baseline/);
  assert.match(cards[2].props['aria-label'], /核对: Solver.*needs_fix/);
  const paths = findAll(map, (node) => node.type === 'path' && node.props['data-kind']);
  assert.deepEqual(paths.map((node) => node.props['data-kind']), ['depends', 'reviews']);
  assert.match(paths[0].props.d, /^M 100 150 .*200 150$/);
  assert.match(paths[1].props.d, /^M 400 150 C .*300 150$/);
  assert.equal(paths[0].props['data-running'], true);
  assert.equal(paths[1].props['data-running'], false, 'a finished reviewer does not animate because the reviewed solver is running');
  const verdict = f.find(map, (node) => node.props?.className === 'pg-collaboration-verdict');
  assert.match(text(f.find(verdict, (node) => node.type === 'title')), /Agent 报告.*needs_fix/);
  assert.doesNotMatch(text(verdict), /duplicate/);
  const styles = findAll(map, (node) => node.type === 'style').flatMap((node) => node.props.children).join('');
  assert.match(styles, /path\[data-kind=reviews\][^{]*\{[^}]*stroke-dasharray/);
  assert.match(styles, /prefers-reduced-motion:reduce[^]*animation:none/);
});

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

test('[phase2] closing an inspector returns focus to the map heading if its selected card is hidden', async (t) => {
  const panel = await codexSidebarFixture(t, undefined, { taskRows: [
    { childId: 'one', label: 'First worker', state: 'running', challenge: railChallenge },
    { childId: 'two', label: 'Second worker', state: 'unknown', challenge: { ...railChallenge, id: 'second-challenge' } },
  ] });
  const { f } = panel;
  panel.selectTask('one');
  const selected = f.find(panel.map(), (node) => node.props?.['data-child-id'] === 'one');
  const focused = [];
  selected.props.ref({ getClientRects: () => [], focus: () => focused.push('hidden-card') });
  const picker = f.find(panel.map(), (node) => node.type === 'select');
  picker.props.onChange({ target: { value: JSON.stringify([railBase, 'second-challenge']) } });
  const groups = findAll(panel.map(), (node) => node.props?.className === 'pg-collaboration-group');
  assert.equal(groups[0].props.hidden, true);
  assert.equal(groups[1].props.hidden, false);
  f.find(panel.map(), (node) => node.type === 'h2').props.ref({ focus: () => focused.push('map-heading') });
  buttonLabeled(f, panel.inspector(), '关闭详情').props.onClick();
  panel.render();
  panel.runEffects((effect) => effect.deps?.length === 3 && effect.deps[0] === '');
  assert.deepEqual(focused, ['map-heading']);
  assert.equal(findAll(panel.map(), (node) => node.props?.className === 'pg-collaboration-group').length, 2, 'both challenge groups stay mounted');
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
  buttonLabeled(f, f.render(mapBar.type, mapBar.props), '官方预检').props.onClick();
  const preflight = f.find(f.render(mapBar.type, mapBar.props), (node) => node.type?.name === 'SolutionPickerDrawer');
  assert.equal(preflight.props.mode, 'preflight');
  assertOverlay(preflight, 'solution-picker');
  preflight.props.close();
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
  const element = drawer.f.find(drawer.view(), (node) => node.type?.name === 'SotaSummary');
  assert.ok(element, 'the overview owns the single-challenge score strip');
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
    '.pg-constellation-core', '.pg-constellation-core>span', '.pg-collaboration-telemetry-dot',
  ]) {
    const rule = collaborationMapCss.split(`${selector}{`)[1]?.split('}')[0];
    assert.ok(rule, selector);
    assert.match(rule, /border-radius:9999px/);
    assert.match(rule, /corner-shape:round/);
  }
  const selected = collaborationMapCss.split('.pg-constellation-node[aria-pressed=true] .pg-constellation-orb{')[1].split('}')[0];
  assert.match(selected, /border-color:var\(--pg-accent\)/);
  assert.match(selected, /background:var\(--pg-accent-soft\)/);
  assert.match(selected, /box-shadow:0 0 0 5px var\(--pg-accent-soft\)/);
  assert.doesNotMatch(selected, /outline(?:-offset)?:/);
  assert.match(collaborationMapCss, /\.pg-constellation-node:focus-visible[^{}]*\{[^}]*outline:2px solid var\(--pg-accent\)/);
});

for (const [language, state, evidenceLabel] of [
  ['zh', '已收到历史结果', 'Agent 报告'],
  ['en', 'Received a previous result', 'Agent report'],
]) {
  test(`[constellation] evidence omits repeated caption state in ${language}`, async (t) => {
    const panel = await codexSidebarFixture(t, undefined, {
      browser: { localStorage: { getItem: (key) => key.endsWith('ui-language') ? language : null } },
      taskRows: [
        { childId: 'same', state: 'settled', challenge: railChallenge,
          terminalText: 'Historical report', caption: { text: state } },
        { childId: 'different', state: 'settled', challenge: railChallenge,
          terminalText: 'Historical report', caption: { text: 'Distinct summary' } },
      ],
    });
    for (const id of ['same', 'different']) {
      const card = panel.f.find(panel.map(), (node) => node.props?.['data-child-id'] === id);
      const evidence = panel.f.find(card, (node) => node.props?.className === 'pg-constellation-evidence');
      assert.equal(text(evidence).trim(), id === 'same' ? evidenceLabel : `${evidenceLabel}  · ${state}`);
      assert.equal(panel.f.find(evidence, (node) => node.props?.['data-evidence'] === 'report').props.children[0], evidenceLabel);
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
  assert.deepEqual(findAll(bar, (node) => node.type === 'button').map(text), ['题面与规则', '官方预检', '请求提交']);
  const worker = f.find(map, (node) => node.props?.className === 'pg-constellation-node');
  assert.equal(worker.props.type, 'button');
  assert.equal(worker.props['data-tone'], 'running');
  assert.ok(f.find(worker, (node) => node.props?.className === 'pg-constellation-orb'));
});
