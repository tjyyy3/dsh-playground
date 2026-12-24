import assert from 'node:assert/strict';
import test from 'node:test';
import { cardIds, clientFixture, findAll, settle, text } from './harness.mjs';

const DAY = 86_400_000;
const HOUR = 3_600_000;
const iso = (ms) => new Date(ms).toISOString();
const inDays = (days, now = Date.now()) => iso(now + days * DAY);

// A schedule and a loaded page whose times are relative to the test run.
function railFixture({ many = false } = {}) {
  const table = [
    { id: 'bohr-product', nameZh: '玻尔产品周赛', nameEn: 'Bohr Product Weekly', status: 'live', startAt: inDays(-30), endAt: inDays(60), dateText: '2026.11.22 起',
      webUrl: 'https://play.bohrium.com/competition/bohr-product', defaultPeriod: '2',
      periods: [
        { slug: '2', labelZh: '第二期', status: 'live', startAt: inDays(-6), endAt: inDays(2), dateText: '2026.12.16 — 2026.12.24', timeText: '周二 20:00', groups: [] },
        { slug: '1', labelZh: '第一期', status: 'ended', startAt: inDays(-13), endAt: inDays(-1), dateText: '2026.12.09 — 2026.12.15', timeText: '周二 20:00', groups: [] },
      ] },
    { id: 'knight-s4', nameZh: '科学骑士大师赛', nameEn: 'Science Knight Masters', status: 'live', startAt: inDays(-100), dateText: '2026.09.13 起', webUrl: 'https://play.bohrium.com/competition/knight-s4' },
    { id: 'future-industries', nameZh: '未来产业专项赛', nameEn: 'Future Industries Challenge', status: 'upcoming', startAt: inDays(5), endAt: inDays(30), dateText: '2026.12.27 — 2027.01.21', webUrl: 'https://play.bohrium.com/competition/FutureIndustries' },
    { id: 'edge-one', nameZh: '窗口边缘赛', nameEn: 'Edge of Window', status: 'live', startAt: inDays(-1), endAt: inDays(14), dateText: '2026.12.21 — 2027.01.05', webUrl: 'https://play.bohrium.com/competition/edge-one' },
    { id: 'long-one', nameZh: '长赛程赛', nameEn: 'Long Schedule', status: 'live', startAt: inDays(-1), endAt: inDays(15), dateText: '2026.12.21 — 2027.01.06', webUrl: 'https://play.bohrium.com/competition/long-one' },
    { id: 'bare-date', nameZh: '只有日期赛', nameEn: 'Bare Date', status: 'live', startAt: inDays(-1), endAt: '2026-12-25', dateText: '2026.12.25', webUrl: 'https://play.bohrium.com/competition/bare-date' },
    { id: 'light-chasing', nameZh: '追光者计划·招募赛', nameEn: 'Light Chasers', status: 'ended', endAt: inDays(1), dateText: '2026.10.10 — 2026.10.11', webUrl: 'https://play.bohrium.com/competition/light-chasing' },
  ];
  const challenges = many
    ? Array.from({ length: 8 }, (_, index) => ({ id: `c-${index}`, title: `Many ${index}`, status: 'open', startAt: inDays(-1), endsAt: inDays(index + 2) }))
    : [
      { id: 'c-soon', title: 'Due in hours', titleZh: '几小时后截止', status: 'open', startAt: inDays(-1), endsAt: iso(Date.now() + 6 * HOUR) },
      { id: 'c-day', title: 'Due tomorrow', titleZh: '明天截止', status: 'open', startAt: inDays(-1), endsAt: inDays(1) },
      { id: 'c-later', title: 'Due next week', titleZh: '下周截止', status: 'open', startAt: inDays(-1), endsAt: inDays(10) },
      { id: 'c-edge', title: 'Due at the window edge', titleZh: '窗口边缘截止', status: 'open', startAt: inDays(-1), endsAt: inDays(14) },
      { id: 'c-far', title: 'Due far away', titleZh: '很久以后截止', status: 'open', startAt: inDays(-1), endsAt: inDays(15) },
      { id: 'c-closed', title: 'Closed', titleZh: '已结束', status: 'closed', startAt: inDays(-9), endsAt: inDays(1) },
      { id: 'c-none', title: 'No deadline', titleZh: '无截止时间', status: 'open', startAt: inDays(-1) },
    ];
  return { table, challenges };
}

async function railPanel(t, { browser = {}, withRail = true, many = false } = {}) {
  const calls = [];
  const { table, challenges } = railFixture({ many });
  const f = await clientFixture(t, { connection: { rpc: { call: async (_route, _endpoint, payload) => {
    const input = payload.args.input;
    calls.push(input);
    if (input.action === 'challenge') return { ok: false, error: { code: 'transport' } };
    const scoped = input.competition || input.season;
    const shown = withRail ? challenges : challenges.slice(-1);
    return { ok: true, value: { webBase: 'https://play.bohrium.com', competitions: { items: [] }, competitionTable: withRail ? table : [],
      challenges: { total: scoped ? 1 : shown.length, items: scoped ? [{ id: 'c1', title: 'Scoped' }] : shown } } };
  } } } }, browser);
  const { catalog } = f.workbench('A');
  const view = () => f.render(catalog.type, catalog.props);
  await f.mount(catalog);
  // The fixture leaves nested components as elements; the rail has no hooks, so rendering it is one call.
  const rail = () => {
    const element = f.find(view(), (node) => node.type?.name === 'DeadlineRail');
    return element && f.render(element.type, element.props);
  };
  const railChips = (section) => findAll(section, (node) => node.type === 'button' && node.props.className === 'pg-deadline-chip');
  const savedToggle = () => findAll(f.find(view(), (node) => node.type === 'label' && node.props.className?.endsWith('pg-filter-saved')), (node) => node.type === 'input')[0];
  return { f, calls, view, rail, railChips, savedToggle };
}

const groupLabels = (section) => findAll(section, (node) => node.props?.role === 'group').map((group) => group.props['aria-label']);
const chipRows = (section) => findAll(section, (node) => node.type === 'button' && node.props.className === 'pg-deadline-chip')
  .map((chip) => [text(chip), chip.props['data-kind'], chip.props['data-urgent'] ?? null]);

test('全部赛题 shows what ends or starts within two weeks, soonest first, each with its own countdown', async (t) => {
  const { view, rail, railChips } = await railPanel(t);
  const section = rail();
  assert.equal(section.type, 'section');
  assert.equal(section.props['aria-label'], '两周内开赛或截止');
  assert.match(text(section), /按时间 · 仅含已加载的赛程与赛题/);
  assert.deepEqual(groupLabels(section), ['比赛', '赛题']);
  // Within each group the order is by time. Only deadlines three days out or less are urgent; a start never is.
  // The window edge (14 days) is inside; 15 days is out.
  assert.deepEqual(chipRows(section), [
    ['2 天后截止 玻尔产品周赛 · 第二期', 'deadline', 'true'],
    ['5 天后开赛 未来产业专项赛', 'start', null],
    ['14 天后截止 窗口边缘赛', 'deadline', null],
    ['6 小时后截止 几小时后截止', 'deadline', 'true'],
    ['1 天后截止 明天截止', 'deadline', 'true'],
    ['10 天后截止 下周截止', 'deadline', null],
    ['14 天后截止 窗口边缘截止', 'deadline', null],
  ]);
  const chips = railChips(section);
  // The accessible name and the tooltip keep the visible order: countdown, then name.
  assert.equal(chips[0].props['aria-label'], '打开比赛：2 天后截止 玻尔产品周赛 · 第二期');
  assert.equal(chips[0].props.title, '打开比赛：2 天后截止 玻尔产品周赛 · 第二期');
  assert.equal(chips[3].props['aria-label'], '查看详情：6 小时后截止 几小时后截止');
  assert.equal(chips[3].props['aria-haspopup'], 'dialog');
  // 科学骑士大师赛 has no end, 长赛程赛 ends in 15 days, 只有日期赛 carries a bare date, 第一期 and 追光者计划 are
  // ended, and the far, closed and undated cards are out. The grid itself is unchanged.
  const railText = text(section);
  for (const absent of ['科学骑士', '长赛程赛', '只有日期', '第一期', '追光者', 'far away', 'Closed', 'No deadline']) assert.ok(!railText.includes(absent), absent);
  assert.deepEqual(cardIds(view()), ['c-soon', 'c-day', 'c-later', 'c-edge', 'c-far', 'c-closed', 'c-none']);
});

test('each rail group shows its six soonest entries', async (t) => {
  const { rail } = await railPanel(t, { many: true });
  assert.deepEqual(chipRows(rail()).map(([label]) => label), [
    '2 天后截止 玻尔产品周赛 · 第二期', '5 天后开赛 未来产业专项赛', '14 天后截止 窗口边缘赛',
    '2 天后截止 Many 0', '3 天后截止 Many 1', '4 天后截止 Many 2', '5 天后截止 Many 3', '6 天后截止 Many 4', '7 天后截止 Many 5',
  ]);
});

test('a competition chip opens that competition on the live period, drops the rail and moves focus to the heading', async (t) => {
  const { f, calls, view, rail, railChips } = await railPanel(t);
  let focused = null;
  const heading = f.find(view(), (node) => node.type === 'h2' && node.props.className === 'pg-brand');
  heading.props.ref({ focus: () => { focused = 'heading'; } });
  const chip = () => f.find(rail(), (node) => node.type === 'button' && node.props['aria-label'] === '打开比赛：2 天后截止 玻尔产品周赛 · 第二期');
  assert.ok(chip());
  chip().props.onClick();
  await settle();
  assert.deepEqual(calls.at(-1), { action: 'catalog', search: '', competition: 'bohr-product', period: '2', per_page: 20 });
  assert.ok(!rail(), 'a competition view keeps its countdown in the info row instead');
  assert.match(text(view()), /玻尔产品周赛/);
  // Commit as React does: the refocus effect runs after the render that removed the chip.
  f.effects.splice(0).filter((effect) => effect.deps === undefined).forEach((effect) => effect());
  assert.equal(focused, 'heading');
});

test('a challenge chip opens that challenge\'s drawer and takes focus back when it closes', async (t) => {
  const { f, view, rail } = await railPanel(t);
  const chip = f.find(rail(), (node) => node.type === 'button' && node.props['aria-label'] === '查看详情：1 天后截止 明天截止');
  chip.props.onClick({ currentTarget: chip });
  await settle();
  const drawer = f.find(view(), (node) => node.type?.name === 'ChallengeDetailDrawer');
  assert.equal(drawer.props.challenge.id, 'c-day');
  assert.equal(drawer.props.focusFallback()[0], chip, 'the chip that opened the drawer');
  // A drawer opened from a card returns focus to the card, not to a chip opened earlier.
  const card = f.find(view(), (node) => node.type === 'button' && node.props['aria-label'] === '查看详情：下周截止');
  card.props.ref(card);
  card.props.onClick();
  await settle();
  assert.equal(f.find(view(), (node) => node.type?.name === 'ChallengeDetailDrawer').props.focusFallback().find(Boolean), card);
});

test('the rail leaves with 只看收藏 and stays away when nothing is within the window', async (t) => {
  const { rail, savedToggle } = await railPanel(t);
  assert.ok(rail());
  savedToggle().props.onChange({ target: { checked: true } });
  await settle();
  assert.ok(!rail());
  savedToggle().props.onChange({ target: { checked: false } });
  await settle();
  assert.ok(rail(), 'back with the whole list');
  const quiet = await railPanel(t, { withRail: false });
  assert.ok(!quiet.rail());
});

test('in English the rail reads in English', async (t) => {
  const { rail, railChips } = await railPanel(t, { browser: { localStorage: { getItem: (key) => key.endsWith('ui-language') ? 'en' : null } } });
  const section = rail();
  assert.equal(section.props['aria-label'], 'Starting or closing within two weeks');
  assert.match(text(section), /By time · loaded schedule and challenges only/);
  assert.deepEqual(groupLabels(section), ['Competitions', 'Challenges']);
  assert.deepEqual(chipRows(section).map(([label]) => label), [
    '2 days until deadline Bohr Product Weekly · Period 2', '5 days until start Future Industries Challenge', '14 days until deadline Edge of Window',
    '6 hours until deadline Due in hours', '1 day until deadline Due tomorrow', '10 days until deadline Due next week', '14 days until deadline Due at the window edge',
  ]);
  assert.equal(railChips(section)[0].props['aria-label'], 'Open competition: 2 days until deadline Bohr Product Weekly · Period 2');
  assert.doesNotMatch(text(section), /[\u4e00-\u9fff]/);
});
