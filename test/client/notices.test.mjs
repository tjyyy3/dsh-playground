import assert from 'node:assert/strict';
import test from 'node:test';
import {
  alerts,
  buttonLabeled,
  buttonLabelled,
  clientFixture,
  deferred,
  findAll,
  renderWithEffects,
  settle,
  text,
  view,
} from './harness.mjs';

async function workbenchNoticeFixture(t, query, { view, workspaces = [], browser, onStoreChange } = {}) {
  let activePanelId = null;
  const f = await clientFixture(t, {
    layout: {
      panelInfo: { getSnapshot: () => ({ activePanelId }) },
      selectPanel: (id) => { activePanelId = id; },
    },
    uiWorkspace: { openSession: async () => {} },
    connection: { rpc: { call: async (_route, _method, { args: { input } }, signal) =>
      ({ ok: true, value: await query(input, signal) }) } },
  }, browser, onStoreChange);
  const browserWindow = globalThis.window;
  const main = f.registrations.get('main');
  const actions = main.definition.inject();
  const props = { ...actions, usePanelInfo: (select) => select(actions.hooks.panelInfo.getSnapshot()),
    useControllerTarget: (select) => select(actions.hooks.controllerTarget.getSnapshot()),
    useSessions: (select) => select({ ids: [], byId: {} }),
    useWorkspaces: (select) => select({ items: workspaces, phase: 'ready' }),
    renderSlot: () => null, inspectController: async () => ({ kind: 'absent' }) };
  if (view) actions.controllerSelection.view = view;
  const tree = () => {
    globalThis.window = browserWindow;
    return f.render(main.Component, props);
  };
  const children = new Map();
  const unmount = (name) => {
    const child = children.get(name);
    if (!child) return;
    child.view.unmount();
    children.delete(name);
  };
  t.after(() => {
    for (const name of children.keys()) unmount(name);
    f.unmount(main.Component);
  });
  async function renderChild(name) {
    const element = f.find(tree(), (node) => node.type?.name === name);
    const previous = children.get(name);
    if (element?.type !== previous?.type || element?.props.key !== previous?.key) unmount(name);
    if (!element) return null;
    const child = children.get(name) ?? {
      type: element.type, key: element.props.key,
      view: renderWithEffects(f, element, (node, props) => f.render(node.type, props)),
    };
    children.set(name, child);
    child.view.update(element.props);
    await settle();
    return f.render(element.type, element.props);
  }
  const tab = () => text(f.find(tree(), (node) => node.props?.role === 'tab' && node.props['aria-selected']));
  const selectTab = (label) => f.find(tree(), buttonLabelled(label)).props.onClick();
  return { f, actions, tree, tab, selectTab,
    modal: () => renderChild('CompetitionNotices'), schedule: () => renderChild('ControllerRailSchedule'),
    settings: () => renderChild('CompetitionNoticeSetting'),
    enter: () => { activePanelId = 'playground'; },
    leave: () => { activePanelId = null; } };
}

const workbenchNoticeSnapshot = (key) => ({
  ok: true, scope: 'https://example.com', sources: ['seasons'],
  items: [{ key, source: 'seasons', titleZh: key, officialStatus: 'active', endAt: '2030-12-01T23:00:00+08:00' }],
});

test('first workbench entry checks alerts on Home without a workspace and the controller rail reuses the snapshot', async (t) => {
  t.mock.method(Date, 'now', () => Date.parse('2026-11-30T12:00:00+08:00'));
  let reads = 0;
  const h = await workbenchNoticeFixture(t, (input) => {
    assert.deepEqual(input, { action: 'competition_notices' });
    return workbenchNoticeSnapshot(++reads < 3 ? '本周比赛' : '新一期比赛');
  });
  assert.equal(await h.modal(), null);
  assert.equal(reads, 0);
  h.enter();
  assert.equal(h.tab(), '首页');
  assert.match(text(await h.modal()), /本周比赛/);
  assert.equal(h.actions.controllerSelection.workspaceId, '');
  h.selectTab('赛题');
  assert.match(text(await h.modal()), /本周比赛/);
  buttonLabeled(h.f, await h.modal(), '知道了').props.onClick();
  h.selectTab('主控');
  assert.equal(await h.modal(), null);
  assert.match(text(await h.schedule()), /比赛节奏.*本周比赛/);
  h.selectTab('提交');
  assert.equal(await h.schedule(), null);
  h.selectTab('主控');
  assert.match(text(await h.schedule()), /本周比赛/);
  h.selectTab('提交');
  assert.equal(await h.modal(), null);
  assert.equal(reads, 1);
  h.leave();
  assert.equal(await h.modal(), null);
  h.enter();
  assert.equal(h.tab(), '提交');
  assert.equal(await h.modal(), null);
  assert.equal(reads, 2);
  h.leave();
  await h.modal();
  h.enter();
  assert.match(text(await h.modal()), /新一期比赛/);
  assert.equal(reads, 3);
});

test('the controller rail retries a failed competition notice read in the same workbench visit', async (t) => {
  t.mock.method(Date, 'now', () => Date.parse('2026-11-30T12:00:00+08:00'));
  for (const [name, fail] of [
    ['unsuccessful response', () => ({ ok: false })],
    ['rejected request', () => Promise.reject(new Error('competition notices unavailable'))],
  ]) {
    await t.test(name, async (t) => {
      let reads = 0;
      const h = await workbenchNoticeFixture(t, ({ action }) => {
        assert.equal(action, 'competition_notices');
        return ++reads === 1 ? fail() : workbenchNoticeSnapshot('本周比赛');
      });
      h.enter();
      assert.equal(await h.modal(), null);
      assert.equal(reads, 1);

      h.selectTab('主控');
      assert.match(text(await h.schedule()), /比赛节奏.*本周比赛/);
      assert.equal(reads, 2);
    });
  }
});

test('the controller rail refreshes an expired workbench snapshot on entry', async (t) => {
  let now = Date.parse('2026-11-30T12:00:00+08:00');
  t.mock.method(Date, 'now', () => now);
  let reads = 0;
  const h = await workbenchNoticeFixture(t, () => workbenchNoticeSnapshot(++reads === 1 ? '本周比赛' : '新一期比赛'));
  h.enter();
  buttonLabeled(h.f, await h.modal(), '知道了').props.onClick();

  now += 59_999;
  h.selectTab('主控');
  assert.match(text(await h.schedule()), /本周比赛/);
  assert.equal(reads, 1);
  h.selectTab('首页');
  assert.equal(await h.schedule(), null);

  now += 1;
  h.selectTab('主控');
  assert.match(text(await h.schedule()), /新一期比赛/);
  assert.equal(reads, 2);
  assert.equal(await h.modal(), null);

  h.selectTab('赛题');
  assert.equal(await h.schedule(), null);
  h.selectTab('主控');
  assert.match(text(await h.schedule()), /新一期比赛/);
  assert.equal(reads, 2);
});

test('a controller schedule response across a minute boundary does not trigger an extra read', async (t) => {
  const now = Date.parse('2026-11-30T12:00:59.900+08:00');
  t.mock.timers.enable({ apis: ['Date', 'setInterval'], now });
  const slow = deferred();
  const due = workbenchNoticeSnapshot('刚刚截止').items[0];
  due.endAt = '2026-11-30T12:02:00+08:00';
  let reads = 0;
  const h = await workbenchNoticeFixture(t, () => {
    reads++;
    if (reads === 1) return workbenchNoticeSnapshot('初次提醒');
    if (reads === 2) return slow.promise;
    return workbenchNoticeSnapshot('定时刷新');
  });
  h.enter();
  buttonLabeled(h.f, await h.modal(), '知道了').props.onClick();
  t.mock.timers.tick(60_000);

  h.selectTab('主控');
  assert.equal(await h.schedule(), null);
  assert.equal(reads, 2);
  t.mock.timers.tick(200);
  const current = workbenchNoticeSnapshot('新一期比赛');
  current.items.push(due);
  slow.resolve(current);
  await settle();

  const schedule = text(await h.schedule());
  assert.match(schedule, /新一期比赛/);
  assert.doesNotMatch(schedule, /刚刚截止/);
  assert.equal(reads, 2);

  t.mock.timers.tick(59_800);
  assert.match(text(await h.schedule()), /定时刷新/);
  assert.equal(reads, 3);
});

test('turning off a workbench alert updates the already-open settings switch', async (t) => {
  const h = await workbenchNoticeFixture(t, () => workbenchNoticeSnapshot('本周比赛'), { view: 'settings' });
  const toggle = async () => h.f.find(await h.settings(), (node) => node.props?.role === 'switch');
  h.enter();
  assert.equal((await toggle()).props.checked, true);
  const modal = await h.modal();
  buttonLabeled(h.f, modal, '关闭新比赛提醒').props.onClick();
  assert.equal((await toggle()).props.checked, false);
  assert.equal(await h.modal(), null);
  (await toggle()).props.onChange({ target: { checked: true } });
  assert.equal((await toggle()).props.checked, true);
  assert.equal(await h.modal(), null);
});

test('turning alerts off in another tab closes an ongoing notice in a workbench without a workspace', async (t) => {
  t.mock.method(Date, 'now', () => Date.parse('2026-11-30T12:00:00+08:00'));
  const stored = new Map();
  const viewingTab = new EventTarget();
  const localStorage = {
    getItem: (key) => stored.get(key) ?? null,
    setItem: (key, value) => stored.set(key, value),
  };
  let updatedTree;
  const view = await workbenchNoticeFixture(t, () => workbenchNoticeSnapshot('本周比赛'), {
    browser: {
      localStorage,
      addEventListener: viewingTab.addEventListener.bind(viewingTab),
      removeEventListener: viewingTab.removeEventListener.bind(viewingTab),
    },
    onStoreChange: () => { updatedTree = view.tree(); },
  });
  view.enter();
  assert.match(text(await view.modal()), /本周比赛/);
  assert.equal(view.actions.controllerSelection.workspaceId, '');

  const setting = await workbenchNoticeFixture(t, () => workbenchNoticeSnapshot('本周比赛'), {
    view: 'settings',
    browser: { localStorage: {
      ...localStorage,
      setItem(key, value) {
        localStorage.setItem(key, value);
        viewingTab.dispatchEvent(Object.assign(new Event('storage'), { key }));
      },
    } },
  });
  setting.enter();
  const toggle = setting.f.find(await setting.settings(), (node) => node.props?.role === 'switch');
  assert.equal(toggle.props.checked, true);
  toggle.props.onChange({ target: { checked: false } });
  assert.ok(updatedTree, 'the remote preference change schedules a workbench update');
  assert.equal(view.f.find(updatedTree, (node) => node.type?.name === 'CompetitionNotices'), undefined);
  assert.equal(await view.modal(), null);
});

test('leaving cancels a pending notice read and a controller deep link keeps its destination on entry', async (t) => {
  const pending = deferred();
  const signals = [];
  const h = await workbenchNoticeFixture(t, (input, signal) => {
    if (input?.action !== 'competition_notices') return { ok: true };
    signals.push(signal);
    return signals.length === 1 ? pending.promise : workbenchNoticeSnapshot('当前赛期');
  }, { view: 'catalog', workspaces: [{ workspaceId: 'unbound', title: '未绑定', sessionIds: ['controller-deep-link'] }] });
  h.enter();
  assert.equal(h.tab(), '赛题');
  assert.equal(await h.modal(), null);
  assert.equal(signals.length, 1);
  h.leave();
  assert.equal(await h.modal(), null);
  assert.equal(signals[0].aborted, true);

  await h.actions.openControllerChat('controller-deep-link', 'unbound');
  h.f.effects.length = 0;
  h.tree();
  const cleanups = h.f.effects.splice(0).map((effect) => effect());
  t.after(() => cleanups.forEach((cleanup) => cleanup?.()));
  assert.equal(h.tab(), '主控');
  assert.match(text(await h.modal()), /当前赛期/);
  assert.equal(signals.length, 2);
  pending.resolve(workbenchNoticeSnapshot('上次打开的赛期'));
  await settle();
  assert.doesNotMatch(text(await h.modal()), /上次打开的赛期/);
});

test('upgrading enabled competition alerts retains history, batches new entries and resumes quietly after opt-in', async (t) => {
  t.mock.method(Date, 'now', () => Date.parse('2026-11-25T10:00:00+08:00'));
  const values = new Map();
  values.set('dsh-playground.competition-notices.v1', JSON.stringify({
    enabled: true, seen: { 'https://example.com': { sources: ['seasons'], keys: ['existing'] } },
  }));
  const f = await clientFixture(t, {}, { localStorage: {
    getItem: (key) => values.get(key) ?? null, setItem: (key, value) => values.set(key, value),
  } });
  const main = f.registrations.get('main');
  const row = (key, source = 'seasons') => ({ key, source, titleZh: key, webUrl: 'https://example.com/' });
  let snapshot = { ok: true, sources: ['seasons'], scope: 'https://example.com', items: [row('existing')] };
  let reads = 0;
  const props = { ...main.definition.inject(), controllerSelection: { view: 'controller' }, useControllerTarget: (select) => select(null),
    useSessions: (select) => select({ ids: [], byId: {} }), useWorkspaces: (select) => select({ items: [] }),
    renderSlot: () => null, query: async ({ action }) => { assert.equal(action, 'competition_notices'); reads++; return snapshot; } };
  const view = () => f.render(main.Component, props);
  const enter = () => {
    f.unmount(main.Component);
    const alerts = f.find(view(), (node) => node.type?.name === 'CompetitionNotices');
    return alerts ? f.mount(alerts) : null;
  };
  assert.equal(await enter(), null);
  snapshot = { ...snapshot, sources: [], items: [] };
  assert.equal(await enter(), null);
  snapshot = { ...snapshot, sources: ['seasons', 'periods'], items: [row('existing'), row('new contest'),
    { ...row('new-1'), parentKey: 'new contest', rewardZh: '暂未公布', resources: ' ' },
    { ...row('new-2'), parentKey: 'new contest', endAt: '2026-11-25T21:00:00+08:00', startAt: '2026-11-18',
      rewardZh: '总奖池 17,000 元，10 个赛道。', resourcesZh: '填问卷可获得算力支持。' }, row('old period', 'periods')] };
  const first = await enter();
  assert.equal(first.type, 'native-modal');
  assert.deepEqual(findAll(first, (node) => node.type === 'h3').map(text), ['new-2', 'new-1']);
  const [weekly, sparse] = findAll(first, (node) => node.type === 'article');
  assert.deepEqual(findAll(sparse, (node) => node.type === 'dt').map(text), ['时区', '奖励', '本期赛题']);
  assert.match(text(sparse), /暂未公布/);
  assert.deepEqual(findAll(weekly, (node) => node.type === 'dt').map(text), ['时区', '奖励', '本期赛题', '参赛资源']);
  assert.deepEqual(findAll(weekly, (node) => node.type === 'strong').map(text), ['17,000 元', '算力支持']);
  assert.equal(f.find(first, (node) => node.props?.['data-modal-autofocus']).type, 'h2');
  buttonLabeled(f, first, '知道了').props.onClick();
  assert.equal(await enter(), null);
  snapshot.sources.push('hub');
  snapshot.items.unshift(row('next period', 'hub'));
  snapshot.items.push(row('next period', 'periods'), row('next period', 'seasons'), row('existing', 'periods'));
  const second = await enter();
  assert.deepEqual(findAll(second, (node) => node.type === 'h3').map(text), ['next period']);
  buttonLabeled(f, second, '关闭新比赛提醒').props.onClick();
  const before = reads;
  assert.equal(await enter(), null);
  assert.equal(reads, before);
  f.find(view(), (node) => node.type === 'button' && node.props.title === '连接设置').props.onClick();
  const setting = await f.mount(f.find(view(), (node) => node.type?.name === 'CompetitionNoticeSetting'));
  const checkbox = f.find(setting, (node) => node.type === 'input');
  assert.equal(checkbox.props.checked, false);
  checkbox.props.onChange({ target: { checked: true } });
  f.find(view(), (node) => node.props?.role === 'tab' && text(node) === '主控').props.onClick();
  snapshot.items.push(row('during-opt-out'));
  assert.equal(await enter(), null);
  snapshot = { ...snapshot, scope: 'https://other.example.com', items: [row('other')] };
  assert.equal(await enter(), null);
});

test('English first-use alerts require an explicit choice and snooze until Beijing midnight', async (t) => {
  let now = Date.parse('2026-11-25T19:00:00+08:00');
  t.mock.method(Date, 'now', () => now);
  const values = new Map([['dsh-playground.ui-language', 'en']]);
  const f = await clientFixture(t, {}, { localStorage: {
    getItem: (key) => values.get(key) ?? null, setItem: (key, value) => values.set(key, value),
  } });
  const main = f.registrations.get('main');
  const row = (key, endAt) => ({ key, source: 'seasons', title: key, startAt: '2026-11-23T20:00:00+08:00', endAt });
  const items = [row('Navigator', '2026-11-26T20:00:00+08:00'), row('Weekly', '2026-11-25T21:00:00+08:00'),
    row('Expired', '2026-11-25T18:00:00+08:00')];
  let reads = 0;
  const props = { ...main.definition.inject(), controllerSelection: { view: 'controller' }, useControllerTarget: (select) => select(null),
    useSessions: (select) => select({ ids: [], byId: {} }), useWorkspaces: (select) => select({ items: [] }),
    renderSlot: () => null, query: async () => { reads++; return { ok: true, scope: 'site', sources: ['seasons'], items }; } };
  const notice = () => f.find(f.render(main.Component, props), (node) => node.type?.name === 'CompetitionNotices');
  const enter = () => {
    f.unmount(main.Component);
    const alerts = notice();
    return alerts ? f.mount(alerts) : null;
  };
  const titles = (tree) => findAll(tree, (node) => node.type === 'h3').map(text);
  const first = await enter();
  assert.equal(first.props.title, 'Ongoing competitions');
  assert.equal(findAll(first, buttonLabelled('Coordinate participation')).length, 2);
  assert.deepEqual(titles(first), ['Weekly', 'Navigator']);
  const focus = f.find(first, (node) => node.props?.['data-modal-autofocus']);
  assert.equal(focus.type, 'h2');
  assert.equal(focus.props.tabIndex, -1);
  buttonLabeled(f, first, 'Remind me tomorrow').props.onClick();
  assert.equal(await enter(), null);

  items.push(row('New round', '2026-11-28T20:00:00+08:00'));
  const added = await enter();
  assert.equal(added.props.title, 'New competition alerts');
  assert.deepEqual(titles(added), ['New round']);
  buttonLabeled(f, added, 'Got it').props.onClick();
  now = Date.parse('2026-11-26T00:00:00+08:00');
  const tomorrow = await enter();
  assert.equal(tomorrow.props.title, 'Competition reminders');
  assert.deepEqual(titles(tomorrow), ['Navigator']);
  const pendingReminder = values.get('dsh-playground.competition-notices.v2');
  tomorrow.props.onClose();
  const { type, props: noticeProps } = notice();
  const stillOpen = f.render(type, noticeProps);
  assert.deepEqual(titles(stillOpen), ['Navigator']);
  assert.equal(values.get('dsh-playground.competition-notices.v2'), pendingReminder);
  const close = f.find(stillOpen, (node) => node.props?.['aria-label'] === 'Close competition alerts dialog');
  close.props.onClick();
  assert.equal(await enter(), null);
  items.push(row('Another round', '2026-11-28T20:00:00+08:00'));
  const last = await enter();
  buttonLabeled(f, last, 'Turn off competition alerts').props.onClick();
  const readsBefore = reads;
  assert.equal(await enter(), null);
  assert.equal(reads, readsBefore);
});

test('competition alert cards show a progress track only for a verified schedule', async (t) => {
  t.mock.method(Date, 'now', () => Date.parse('2026-11-27T12:00:00+08:00'));
  const f = await clientFixture(t);
  const main = f.registrations.get('main');
  const items = [
    { key: 'period', parentKey: 'parent', source: 'catalog', target: { kind: 'collection', period: '3' },
      titleZh: '学术效率 · 第三期', startAt: '2026-11-25T12:00:00+08:00', endAt: '2026-11-29T12:00:00+08:00',
      summaryZh: '本期赛题分组：文献检索 · 文献阅读' },
    { key: 'weekly', source: 'catalog', officialStatus: 'active', target: { kind: 'challenge', challengeId: '42' },
      titleZh: '周赛', startAt: '2026-11-23', endAt: '2026-11-28T21:00:00' },
  ];
  const props = { ...main.definition.inject(), controllerSelection: { view: 'controller' }, useControllerTarget: (select) => select(null),
    useSessions: (select) => select({ ids: [], byId: {} }), useWorkspaces: (select) => select({ items: [] }),
    renderSlot: () => null, query: async () => ({ ok: true, scope: 'site', sources: ['catalog'], items }) };
  const alerts = f.find(f.render(main.Component, props), (node) => node.type?.name === 'CompetitionNotices');
  const [period, weekly] = findAll(await f.mount(alerts), (node) => node.type === 'article');
  assert.match(text(period), /新一期/);
  assert.match(text(period), /剩余 2 天 0 小时/);
  assert.match(text(period), /本期赛题.*2 个分组.*文献检索.*文献阅读/);
  assert.equal(f.find(period, (node) => node.props?.role === 'progressbar').props['aria-valuenow'], 50);
  assert.match(text(weekly), /时区未注明 · 剩余时间仅供参考/);
  assert.match(text(weekly), /1 道已确认赛题/);
  assert.equal(f.find(weekly, (node) => node.props?.role === 'progressbar'), undefined);
});

async function competitionAlerts(t, items, { language = 'en', initialized = false } = {}) {
  const values = new Map([['dsh-playground.ui-language', language]]);
  const sources = [...new Set(items.map(({ source }) => source))];
  if (initialized) values.set('dsh-playground.competition-notices.v1', JSON.stringify({
    enabled: true, seen: { site: { sources, keys: [] } },
  }));
  const f = await clientFixture(t, {}, { localStorage: {
    getItem: (key) => values.get(key) ?? null, setItem: (key, value) => values.set(key, value),
  } });
  const main = f.registrations.get('main');
  let reads = 0;
  const props = { ...main.definition.inject(), controllerSelection: { view: 'controller' }, useControllerTarget: (select) => select(null),
    useSessions: (select) => select({ ids: [], byId: {} }), useWorkspaces: (select) => select({ items: [] }),
    renderSlot: () => null, query: async () => { reads++; return { ok: true, scope: 'site', sources, items }; } };
  const alerts = f.find(f.render(main.Component, props), (node) => node.type?.name === 'CompetitionNotices');
  return { f, alerts, mount: () => f.mount(alerts), reads: () => reads };
}

test('an open competition alert updates progress and activity across schedule boundaries without rereading', async (t) => {
  const now = Date.parse('2026-11-27T12:00:00Z');
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now });
  const { f, alerts, mount, reads } = await competitionAlerts(t, [
    { key: 'live', source: 'seasons', title: 'Live', startAt: '2026-11-27T11:59:43Z', endAt: '2026-11-27T12:00:17Z' },
    { key: 'upcoming', source: 'seasons', title: 'Upcoming', startAt: '2026-11-27T12:00:09Z', endAt: '2026-11-27T12:03:00Z' },
  ], { initialized: true });
  const cards = (tree) => findAll(tree, (node) => node.type === 'article');
  const progress = (card) => f.find(card, (node) => node.props?.role === 'progressbar').props['aria-valuenow'];
  const first = await mount();
  const [live, upcoming] = cards(first);
  assert.match(text(live), /Ongoing.*Less than 1 hour left/);
  assert.equal(progress(live), 50);
  assert.doesNotMatch(text(upcoming), /Ongoing/);

  const cleanups = f.effects.splice(1).map((effect) => effect());
  assert.equal(typeof cleanups[0], 'function');
  t.after(() => cleanups.forEach((cleanup) => cleanup?.()));
  const render = () => cards(f.render(alerts.type, alerts.props));
  t.mock.timers.tick(9_000);
  const [startedLive, startedUpcoming] = render();
  assert.ok(progress(startedLive) > 50);
  assert.match(text(startedUpcoming), /Ongoing/);
  t.mock.timers.tick(8_000);
  const [expired] = render();
  assert.equal(progress(expired), 100);
  assert.match(text(expired), /Deadline passed/);
  assert.doesNotMatch(text(expired), /Ongoing/);
  assert.equal(reads(), 1);
  cleanups.splice(0).forEach((cleanup) => cleanup?.());
  t.mock.timers.tick(3 * 60_000);
  assert.match(text(render()[1]), /Ongoing/);
});

test('first-use alerts show merged ongoing status when a duplicate source establishes activity', async (t) => {
  const alerts = await competitionAlerts(t, [
    { key: 'round', source: 'seasons', title: 'Representative' },
    { key: 'round', source: 'periods', title: 'Duplicate', officialStatus: 'active' },
  ]);
  const first = await alerts.mount();
  assert.equal(first.props.title, 'Ongoing competitions');
  const [card] = findAll(first, (node) => node.type === 'article');
  assert.match(text(card), /Representative.*Ongoing/);
  assert.doesNotMatch(text(card), /Duplicate/);
});

for (const [language, summary, groups] of [
  ['zh', { summary: 'Challenge groups: Reading · Retrieval' }, ['Reading', 'Retrieval']],
  ['en', { summaryZh: '本期赛题分组：文献阅读 · 文献检索' }, ['文献阅读', '文献检索']],
]) {
  test(`competition groups fall back to the other raw translation in ${language} mode`, async (t) => {
    const alerts = await competitionAlerts(t, [
      { key: 'round', source: 'seasons', title: 'Weekly', officialStatus: 'active', ...summary },
    ], { language });
    const first = await alerts.mount();
    assert.deepEqual(findAll(first, (node) => node.type === 'li').map(text), groups);
    assert.doesNotMatch(text(first), /Challenge groups: Reading|本期赛题分组：文献阅读/);
  });
}

test('an unzoned competition start is labelled separately from a verified deadline', async (t) => {
  t.mock.method(Date, 'now', () => Date.parse('2026-11-27T12:00:00Z'));
  const alerts = await competitionAlerts(t, [
    { key: 'round', source: 'seasons', title: 'Weekly', officialStatus: 'active',
      startAt: '2026-11-25T12:00:00', endAt: '2026-11-29T12:00:00+08:00' },
  ]);
  const first = await alerts.mount();
  assert.match(text(first), /Starts\s+11\.25 12:00\s+\(Time zone unspecified\)/);
  assert.match(text(first), /Time zone.*Deadline: Beijing time UTC\+8/);
  assert.equal(findAll(first, (node) => node.props?.role === 'progressbar').length, 0);
});

test('competition cards preserve invalid calendar dates instead of shortening them', async (t) => {
  const alerts = await competitionAlerts(t, [
    { key: 'round', source: 'seasons', title: 'Weekly', officialStatus: 'active',
      startAt: '2026-02-30', endAt: '2026-02-31T12:00:00+08:00' },
  ]);
  const first = await alerts.mount();
  assert.match(text(first), /Starts\s+2026-02-30.*Deadline\s+2026-02-31T12:00:00\+08:00/);
  assert.equal(findAll(first, (node) => node.props?.role === 'progressbar').length, 0);
});
