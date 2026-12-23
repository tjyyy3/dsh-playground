import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { createPlaygroundClient } from '../../lib/api.js';
import {
  cardIds,
  catalogPage,
  clientFixture,
  competitionTable,
  findAll,
  historyRpc,
  infoRow,
  isOpenWeb,
  liveStatus,
  pagedCatalog,
  range,
  settle,
  squash,
  text,
  view,
} from './harness.mjs';

async function competitionPanel(t, table = competitionTable) {
  const calls = [];
  const f = await clientFixture(t, { connection: { rpc: { call: async (_route, _endpoint, payload) => {
    calls.push(payload.args.input);
    return { ok: true, value: { webBase: 'https://play.bohrium.com', competitions: { items: [] }, competitionTable: table,
      challenges: { items: [{ id: 'c1', title: 'Challenge' }] } } };
  } } } });
  const { catalog } = f.workbench('A');
  const panel = await f.mount(catalog);
  const select = (view) => f.find(view, (node) => node.type === 'select');
  const choose = async (value) => { select(f.render(catalog.type, catalog.props)).props.onChange({ target: { value } }); await settle(); return f.render(catalog.type, catalog.props); };
  return { f, calls, panel, select, choose };
}

test('the competition selector groups competitions by status and starts on 全部比赛', async (t) => {
  const { f, calls, panel, select } = await competitionPanel(t);
  const view = select(panel);
  assert.equal(view.props.value, '');
  const [all, ...groups] = view.props.children.flat(Infinity).filter(Boolean);
  assert.equal(all.type, 'option');
  assert.equal(all.props.value, '');
  assert.equal(text(all), '全部比赛');
  assert.deepEqual(groups.map((group) => [group.type, group.props.label]), [['optgroup', '进行中'], ['optgroup', '即将开始'], ['optgroup', '已结束']]);
  const options = (group) => findAll(group, (node) => node.type === 'option').map((node) => [node.props.value, text(node)]);
  assert.deepEqual(options(groups[0]), [
    ['competition:bohr-product', '玻尔产品周赛 · 进行中 · 2026.10.21 起'],
    ['competition:knight-s4', '科学骑士大师赛 · 进行中 · 2026.07.27 — 2027.01.31']]);
  assert.deepEqual(options(groups[1]), [['season:s5', '春季赛 · 第五季 · 即将开始 · 2026.12.01 — 2026.12.08']]);
  assert.deepEqual(options(groups[2]), [
    ['competition:light-chasing', '追光者计划·招募赛 · 已结束 · 2026.10.10 — 2026.10.11'],
    ['competition:paper2arm-s1', 'Paper2Arm 黑客松 · 第一季 · 已结束 · 2026.04.17']]);
  // The first read asks for everything: no competition and no season. There is no info row yet.
  assert.deepEqual(calls, [{ action: 'catalog', search: '', per_page: 20 }]);
  assert.equal(findAll(panel, (node) => node.props?.['aria-label'] === '比赛信息').length, 0);
  assert.equal(findAll(panel, isOpenWeb).length, 0, 'no competition chosen: no competition web button');
  assert.equal(f.find(panel, (node) => node.type === 'optgroup' && !node.props.children.flat(Infinity).length), undefined);
});

test('an empty status group is not rendered', async (t) => {
  const { panel, select } = await competitionPanel(t, [competitionTable[0]]);
  const groups = select(panel).props.children.flat(Infinity).filter((node) => node?.type === 'optgroup');
  assert.deepEqual(groups.map((group) => group.props.label), ['进行中']);
});

test('choosing a competition sends its id, shows the info row and opens its page in the browser', async (t) => {
  const harness = { id: 'harness', kind: 'competition', nameZh: 'Harness 优化赛', name: 'Harness Optimization', status: 'live', startAt: '2026-09-24T20:00:00+08:00',
    dateText: '2026.09.24 起', timeText: '2026.09.24 20:00 起', rounds: '第一季 09.24 20:00 起 · 第二季 10.30 20:00 起', webUrl: 'https://play.bohrium.com/competition/harness' };
  const { calls, choose } = await competitionPanel(t, [...competitionTable, harness]);
  const opened = [];
  globalThis.window.open = (...args) => { opened.push(args); return null; };
  const panel = await choose('competition:harness');
  assert.deepEqual(calls.at(-1), { action: 'catalog', search: '', competition: 'harness', per_page: 20 });
  const [info] = findAll(panel, (node) => node.props?.['aria-label'] === '比赛信息');
  assert.ok(info);
  assert.match(text(info), /进行中/);
  assert.match(text(info), /时间：2026\.09\.24 20:00 起/);
  assert.match(text(info), /轮次：第一季 09\.24 20:00 起 · 第二季 10\.30 20:00 起/);
  assert.equal(findAll(info, (node) => node.props?.['aria-label'] === '选择分期').length, 0, 'no period choice without periods');
  const [open] = findAll(info, isOpenWeb);
  assert.equal(open.props['aria-label'], '在网页中打开：Harness 优化赛');
  open.props.onClick();
  assert.deepEqual(opened, [['https://play.bohrium.com/competition/harness', '_blank', 'noopener,noreferrer']]);
  // The challenge card keeps its own start, detail and web buttons.
  assert.equal(findAll(panel, (node) => node.type?.name === 'DispatchChallengeButton').length, 1);
  assert.equal(findAll(panel, (node) => node.type === 'button' && /^查看详情/.test(node.props['aria-label'] || '')).length, 1);
});

test('a competition with periods gets a period choice that starts on the default period and opens that period\'s page', async (t) => {
  const { f, calls, choose } = await competitionPanel(t);
  const opened = [];
  globalThis.window.open = (...args) => { opened.push(args); return null; };
  const panel = await choose('competition:bohr-product');
  assert.deepEqual(calls.at(-1), { action: 'catalog', search: '', competition: 'bohr-product', period: '2', per_page: 20 });
  const info = infoRow(panel);
  const periodSelect = f.find(info, (node) => node.props?.['aria-label'] === '选择分期');
  assert.equal(periodSelect.type, 'select');
  assert.equal(periodSelect.props.value, '2', 'the live period');
  assert.deepEqual(findAll(periodSelect, (node) => node.type === 'option').map((node) => [node.props.value, text(node)]), [
    ['', '全部期'], ['1', '第一期 · 已结束 · 2026.10.21 16:00 — 2026.11.03 24:00'], ['2', '第二期 · 进行中 · 2026.11.04 16:00 — 2026.11.11 16:00']]);
  // The row shows the period's status and time, not the whole competition's rounds.
  const note = squash(text(f.find(info, (node) => node.type === 'p')));
  assert.equal(note, '第二期 · 2026.11.04 16:00 — 2026.11.11 16:00');
  assert.equal(text(f.find(info, (node) => node.props?.className === 'pg-badge')), '进行中');
  const [open] = findAll(info, isOpenWeb);
  assert.equal(open.props['aria-label'], '在网页中打开：玻尔产品周赛 · 第二期');
  open.props.onClick();
  assert.deepEqual(opened, [['https://play.bohrium.com/competition/bohr-product?period=2', '_blank', 'noopener,noreferrer']]);
  // Other competitions have no period choice and send no period.
  const other = await choose('competition:knight-s4');
  assert.deepEqual(calls.at(-1), { action: 'catalog', search: '', competition: 'knight-s4', per_page: 20 });
  assert.equal(f.find(other, (node) => node.props?.['aria-label'] === '选择分期'), undefined);
  for (const value of ['season:s5', 'competition:light-chasing', '']) {
    assert.equal(f.find(await choose(value), (node) => node.props?.['aria-label'] === '选择分期'), undefined, value);
    assert.equal('period' in calls.at(-1), false, value);
  }
});

test('refreshing the weekly contest discovers newly published periods and loads their cards', async (t) => {
  const periods = [
    { slug: '1', labelZh: '第一期', seasonId: '2026-10-21', startAt: '2026-10-21T16:00:00+08:00', endAt: '2026-11-04T00:00:00+08:00',
      layout: 'tracks', slots: [{ key: 'first', challengeId: 'first' }] },
    { slug: '2', labelZh: '第二期', seasonId: '2026-11-04', startAt: '2026-11-04T16:00:00+08:00', endAt: '2026-11-11T16:00:00+08:00',
      layout: 'challenges', slots: [{ key: 'second', challengeId: 'second' }] },
    { slug: '3', labelZh: '第三期', seasonId: '2026-11-11', startAt: '2026-11-11T16:00:00+08:00', endAt: '2026-11-18T16:00:00+08:00',
      layout: 'trackGroups', slots: [{ challengeId: 'reading' }, { challengeId: 'bonus' }], groups: [{ key: 'reading', challengeIds: ['reading'] }], bonusId: 'bonus' },
    { slug: '4', labelZh: '第四期', seasonId: '2026-11-18', startAt: '2026-11-18T21:00:00+08:00', endAt: '2026-11-25T21:00:00+08:00',
      layout: 'trackGroups', slots: [{ challengeId: 'search-b' }, { challengeId: 'search-a' }], groups: [{ key: 'search', challengeIds: ['search-b', 'search-a'] }], bonusId: null },
    { slug: '5', labelZh: '第五期', seasonId: '2026-11-25', startAt: '2026-11-25T21:00:00+08:00', endAt: '2026-12-02T21:00:00+08:00',
      layout: 'challenges', slots: [{ key: 'fifth', challengeId: 'fifth' }] },
  ];
  let published = 2;
  let siteAvailable = true;
  const client = createPlaygroundClient({ baseUrl: 'https://example.test', token: 'test-api-token', fetchImpl: async (url, options) => {
    const { pathname } = url;
    if (pathname === '/contests' || pathname.startsWith('/assets/')) {
      assert.equal(new Headers(options.headers).has('authorization'), false);
      if (pathname === '/contests') {
        return siteAvailable ? new Response(`<script type="module" src="/assets/catalog-${published}.js"></script>`)
          : new Response(null, { status: 503 });
      }
      const count = Number(pathname.match(/catalog-([0-9]+)\.js$/)?.[1]);
      return new Response(`const periods = Object.freeze(${JSON.stringify(periods.slice(0, count))}
        .map(p => Object.freeze({ ...p, challengeIds: Object.freeze(p.slots.map(s => s.challengeId).filter(Boolean)) })));`);
    }
    if (pathname === '/api/hackathon/seasons') return Response.json([]);
    if (pathname === '/api/challenges/facets') return Response.json({ disciplines: {} });
    if (pathname === '/api/challenges') return Response.json({ items: [{ id: 'tagged-extra', title: 'Outside these periods' }] });
    const id = pathname.split('/').at(-1);
    return Response.json({ id, title: `Title ${id}`, status: 'open' });
  } });
  const query = historyRpc(client, []);
  let reading;
  const f = await clientFixture(t, { connection: { rpc: { call: (...args) => (reading = query(...args)) } } });
  const { catalog } = f.workbench('A');
  const view = () => f.render(catalog.type, catalog.props);
  const select = (label) => f.find(view(), (node) => node.props?.['aria-label'] === label);
  const periodChoice = () => select('选择分期');
  const slugs = () => findAll(periodChoice(), (node) => node.type === 'option').map((node) => node.props.value);
  const renderAfterRead = async () => { await reading; await settle(); };
  const choose = async (label, value) => { select(label).props.onChange({ target: { value } }); await renderAfterRead(); };
  const refresh = () => f.find(view(), (node) => node.type === 'button' && text(node) === '刷新目录').props.onClick();

  await f.mount(catalog);
  await renderAfterRead();
  await choose('选择比赛', 'competition:bohr-product');
  await choose('选择分期', '2');
  assert.deepEqual(slugs(), ['', '1', '2']);
  assert.deepEqual(cardIds(view()), ['second']);

  published = 4;
  await refresh();
  assert.deepEqual(slugs(), ['', '1', '2', '3', '4']);
  assert.equal(periodChoice().props.value, '2');
  await choose('选择分期', '3');
  assert.deepEqual(cardIds(view()), ['reading', 'bonus']);
  await choose('选择分期', '2');
  assert.deepEqual(cardIds(view()), ['second']);
  await choose('选择分期', '4');
  assert.deepEqual(cardIds(view()), ['search-b', 'search-a']);

  published = 5;
  await refresh();
  assert.deepEqual(slugs(), ['', '1', '2', '3', '4', '5']);
  await choose('选择分期', '5');
  assert.deepEqual(cardIds(view()), ['fifth']);

  siteAvailable = false;
  await refresh();
  assert.deepEqual(slugs(), ['', '1', '2', '3', '4', '5']);
  assert.deepEqual(cardIds(view()), ['fifth']);
  assert.match(text(view()), /赛程暂未同步/);

  siteAvailable = true;
  published = 4;
  await refresh();
  assert.deepEqual(slugs(), ['', '1', '2', '3', '4']);
  assert.equal(periodChoice().props.value, '');
  assert.deepEqual(cardIds(view()), ['first', 'second', 'reading', 'bonus', 'search-b', 'search-a']);
  assert.match(text(view()), /已改为显示全部期/);
});

test('the default period follows the Host; a missing or unknown default starts on 全部期', async (t) => {
  const withDefault = (defaultPeriod) => competitionTable.map((item) => (item.id === 'bohr-product' ? { ...item, defaultPeriod } : item));
  for (const [defaultPeriod, expected] of [['1', '1'], [undefined, ''], ['3', ''], ['', '']]) {
    const { f, calls, choose } = await competitionPanel(t, withDefault(defaultPeriod));
    const panel = await choose('competition:bohr-product');
    assert.equal(f.find(panel, (node) => node.props?.['aria-label'] === '选择分期').props.value, expected, String(defaultPeriod));
    assert.equal(calls.at(-1).period, expected || undefined, String(defaultPeriod));
  }
});

test('changing the period reads page 1 again with the other controls, and 全部期 shows the competition\'s own time', async (t) => {
  const { f, pending, view, control, button, count } = await pagedCatalog(t);
  const opened = [];
  globalThis.window.open = (...args) => { opened.push(args); return null; };
  pending[0].resolve(catalogPage(['c0'], { total: 1 }));
  await settle();
  control('选择比赛').props.onChange({ target: { value: 'competition:bohr-product' } });
  pending[1].resolve(catalogPage(range(0, 20), { total: 30, hasMore: true }));
  await settle();
  control('排序方式').props.onChange({ target: { value: 'attempts' } });
  pending[2].resolve(catalogPage(range(0, 20), { total: 30, hasMore: true }));
  await settle();
  button('加载更多').props.onClick();
  assert.deepEqual(pending[3].input, { action: 'catalog', search: '', competition: 'bohr-product', period: '2', sort: 'attempts', page: 2, per_page: 20 });
  pending[3].resolve(catalogPage(range(20, 30), { total: 30, hasMore: false }));
  await settle();
  assert.deepEqual(cardIds(view()), range(0, 30));
  // Period 1: page 1 of the same sort; previous cards stay visible as dimmed placeholder data while it loads, and 加载更多 stays disabled.
  control('选择分期').props.onChange({ target: { value: '1' } });
  assert.deepEqual(pending[4].input, { action: 'catalog', search: '', competition: 'bohr-product', period: '1', sort: 'attempts', per_page: 20 });
  assert.deepEqual(cardIds(view()), range(0, 30));
  assert.equal(f.find(view(), (node) => node.props?.['data-placeholder'] === 'true')?.props.className, 'pg-challenge-grid is-placeholder');
  assert.equal(button('加载更多'), undefined);
  assert.match(text(view()), /正在读取所选比赛的赛题/);
  assert.equal(squash(text(f.find(infoRow(view()), (node) => node.type === 'p'))), '第一期 · 2026.10.21 16:00 — 2026.11.03 24:00');
  pending[4].resolve(catalogPage(['p1', 'p2', 'p3'], { total: 3, hasMore: false }));
  await settle();
  assert.deepEqual(cardIds(view()), ['p1', 'p2', 'p3']);
  assert.equal(count(), '共 3 道');
  assert.equal(control('选择分期').props.value, '1');
  // The search keeps the period.
  f.find(view(), (node) => node.type === 'input').props.onChange({ target: { value: 'skill' } });
  f.find(view(), (node) => node.type === 'input').props.onKeyDown({ key: 'Enter' });
  assert.deepEqual(pending[5].input, { action: 'catalog', search: 'skill', competition: 'bohr-product', period: '1', sort: 'attempts', per_page: 20 });
  pending[5].resolve(catalogPage(['p1'], { total: 1 }));
  await settle();
  // 全部期: no period; the row shows the competition's status, time and rounds and opens its page.
  control('选择分期').props.onChange({ target: { value: '' } });
  assert.deepEqual(pending[6].input, { action: 'catalog', search: 'skill', competition: 'bohr-product', sort: 'attempts', per_page: 20 });
  pending[6].resolve(catalogPage(['p1', 'q1'], { total: 2 }));
  await settle();
  const info = infoRow(view());
  assert.equal(squash(text(f.find(info, (node) => node.type === 'p'))), '时间：2026.10.21 16:00 起 · 轮次：第一期 10.21 16:00 — 11.03 24:00 · 第二期 11.04 16:00 — 11.11 16:00');
  const [open] = findAll(info, isOpenWeb);
  assert.equal(open.props['aria-label'], '在网页中打开：玻尔产品周赛');
  open.props.onClick();
  assert.deepEqual(opened, [['https://play.bohrium.com/competition/bohr-product', '_blank', 'noopener,noreferrer']]);
  assert.deepEqual(cardIds(view()), ['p1', 'q1']);
  // Leaving the competition drops the period; coming back starts on the default period again.
  control('选择比赛').props.onChange({ target: { value: 'competition:knight-s4' } });
  assert.equal('period' in pending[7].input, false);
  pending[7].resolve(catalogPage(['s4'], { total: 1 }));
  await settle();
  control('选择比赛').props.onChange({ target: { value: 'competition:bohr-product' } });
  assert.equal(pending[8].input.period, '2');
  assert.equal(pending.some((item) => item.input.page !== undefined && item !== pending[3]), false, 'only 加载更多 reads a later page');
});

test('a period answer that arrives after another period was chosen is dropped', async (t) => {
  const { f, pending, view, control } = await pagedCatalog(t);
  pending[0].resolve(catalogPage(['c0'], { total: 1 }));
  await settle();
  control('选择比赛').props.onChange({ target: { value: 'competition:bohr-product' } });
  pending[1].resolve(catalogPage(['p2a'], { total: 1 }));
  await settle();
  control('选择分期').props.onChange({ target: { value: '1' } });
  control('选择分期').props.onChange({ target: { value: '2' } });
  assert.deepEqual([pending[2].input.period, pending[3].input.period], ['1', '2']);
  assert.equal(pending[2].signal.aborted, true, 'choosing period 2 aborts the period 1 read');
  // The period 1 answer comes first, while period 2 still loads: nothing of it shows; the earlier period 2
  // list stays under the period 2 control.
  pending[2].resolve(catalogPage(['p1-late'], { total: 1, missing: 2 }));
  await settle();
  assert.deepEqual(cardIds(view()), ['p2a']);
  assert.doesNotMatch(text(view()), /读取失败，列表不完整/);
  assert.equal(control('选择分期').props.value, '2');
  pending[3].resolve(catalogPage(['p2a', 'p2b'], { total: 2 }));
  await settle();
  // And once more after period 2 has answered.
  pending[2].resolve(catalogPage(['p1-later'], { total: 1, missing: 1 }));
  await settle();
  const panel = view();
  assert.equal(control('选择分期').props.value, '2');
  assert.deepEqual(cardIds(panel), ['p2a', 'p2b']);
  assert.equal(squash(text(f.find(infoRow(panel), (node) => node.type === 'p'))), '第二期 · 2026.11.04 16:00 — 2026.11.11 16:00');
  assert.doesNotMatch(text(panel), /读取失败，列表不完整/);
});

test('a list with unread fixed ids says so in the info row and 重试 reads page 1 again', async (t) => {
  const { f, pending, view, control, button, count } = await pagedCatalog(t);
  const note = (panel) => findAll(infoRow(panel) ?? {}, (node) => node.props?.className === 'pg-note pg-catalog-missing').map((node) => text(node));
  const infoRetry = (panel) => findAll(infoRow(panel) ?? {}, (node) => node.type === 'button' && text(node) === '重试');
  pending[0].resolve(catalogPage(['c0'], { total: 1 }));
  await settle();
  control('选择比赛').props.onChange({ target: { value: 'competition:bohr-product' } });
  pending[1].resolve(catalogPage(range(0, 9), { total: 9, missing: 1 }));
  await settle();
  let panel = view();
  assert.deepEqual(note(panel), ['有 1 道赛题读取失败，列表不完整。']);
  assert.equal(liveStatus(panel), '赛题目录已更新，有 1 道赛题读取失败。', 'the incomplete list is announced with its count');
  assert.equal(count(), '共 9 道');
  assert.deepEqual(cardIds(panel), range(0, 9), 'the challenges that were read stay shown');
  assert.equal(infoRetry(panel).length, 1);
  // 重试 reads page 1 of the same controls; a complete answer removes the note.
  button('重试').props.onClick();
  assert.deepEqual(pending[2].input, { action: 'catalog', search: '', competition: 'bohr-product', period: '2', per_page: 20 });
  assert.equal(infoRetry(view())[0].props.disabled, true, 'disabled while the read runs');
  pending[2].resolve(catalogPage(range(0, 10), { total: 10 }));
  await settle();
  assert.deepEqual(note(view()), []);
  assert.equal(liveStatus(view()), '赛题目录已更新。');
  assert.equal(infoRetry(view()).length, 0);
  // The count follows the newest answer, with the number the Host sent.
  control('选择分期').props.onChange({ target: { value: '' } });
  pending[3].resolve(catalogPage(range(0, 10), { total: 10, missing: 3 }));
  await settle();
  assert.deepEqual(note(view()), ['有 3 道赛题读取失败，列表不完整。']);
  // A failed read keeps the cards and the note; only the failure's own 重试 is offered.
  button('刷新目录').props.onClick();
  pending[4].resolve({ ok: false, error: { code: 'gateway/internal', message: 'upstream returned 503' } });
  await settle();
  panel = view();
  assert.equal(text(f.find(panel, (node) => node.props?.role === 'alert')), '赛题目录读取失败，下面仍是上一次读取的赛题。');
  assert.deepEqual(note(panel), ['有 3 道赛题读取失败，列表不完整。']);
  assert.equal(infoRetry(panel).length, 0);
  assert.equal(findAll(panel, (node) => node.type === 'button' && text(node) === '重试').length, 1);
  // Values that are not a positive count show nothing.
  for (const missing of [0, -1, 1.5, '2', null, true]) {
    button('刷新目录').props.onClick();
    pending.at(-1).resolve(catalogPage(['c1'], { total: 1, missing }));
    await settle();
    assert.deepEqual(note(view()), [], JSON.stringify(missing));
    assert.equal(liveStatus(view()), '赛题目录已更新。', JSON.stringify(missing));
  }
});

test('the info-row 重试 replays the shown query and is hidden while 其他 waits for a key', async (t) => {
  const { f, pending, view, control } = await pagedCatalog(t);
  const infoRetry = (panel) => findAll(infoRow(panel) ?? {}, (node) => node.type === 'button' && text(node) === '重试')[0];
  const searchBox = () => f.find(view(), (node) => node.props?.['aria-label'] === '搜索 Playground 赛题');
  pending[0].resolve(catalogPage(['c0'], { total: 1 }));
  await settle();
  control('选择比赛').props.onChange({ target: { value: 'competition:bohr-product' } });
  searchBox().props.onChange({ target: { value: 'skill' } });
  searchBox().props.onKeyDown({ key: 'Enter' });
  const shown = { action: 'catalog', search: 'skill', competition: 'bohr-product', period: '2', per_page: 20 };
  assert.deepEqual(pending[2].input, shown);
  pending[1].resolve(catalogPage(['stale'], { total: 1 }));
  pending[2].resolve(catalogPage(range(0, 2), { total: 2, missing: 1 }));
  await settle();
  // Text typed but not submitted is not applied: 重试 replays the shown list's query and leaves the box as typed.
  searchBox().props.onChange({ target: { value: 'unsent' } });
  infoRetry(view()).props.onClick();
  assert.deepEqual(pending[3].input, shown);
  assert.equal(searchBox().props.value, 'unsent');
  pending[3].resolve(catalogPage(range(0, 2), { total: 2, missing: 1 }));
  await settle();
  assert.equal(infoRetry(view()).props.disabled, false);
  // 其他 without an applied key hides the previous results and their retry.
  control('按学科筛选').props.onChange({ target: { value: '__other__' } });
  assert.equal(infoRetry(view()), undefined);
  assert.equal(pending.length, 4, 'no read for an empty 其他');
});

test('加载更多 keeps the larger unread count; only a page-1 read resets it', async (t) => {
  const { f, pending, view, control, button } = await pagedCatalog(t);
  const note = () => findAll(infoRow(view()) ?? {}, (node) => node.props?.className === 'pg-note pg-catalog-missing').map((node) => text(node));
  pending[0].resolve(catalogPage(['c0'], { total: 1 }));
  await settle();
  control('选择比赛').props.onChange({ target: { value: 'competition:bohr-product' } });
  pending[1].resolve(catalogPage(range(0, 20), { total: 59, hasMore: true, missing: 1 }));
  await settle();
  assert.deepEqual(note(), ['有 1 道赛题读取失败，列表不完整。']);
  // Page 2 reads every id, but page 1's unread card is still absent: the note stays.
  button('加载更多').props.onClick();
  pending[2].resolve(catalogPage(range(20, 40), { total: 59, hasMore: true }));
  await settle();
  assert.deepEqual(cardIds(view()), range(0, 40));
  assert.deepEqual(note(), ['有 1 道赛题读取失败，列表不完整。']);
  // A later page with more unread ids raises the count.
  button('加载更多').props.onClick();
  pending[3].resolve(catalogPage(range(40, 59), { total: 59, hasMore: false, missing: 2 }));
  await settle();
  assert.deepEqual(note(), ['有 2 道赛题读取失败，列表不完整。']);
  // A complete page 1 resets it.
  button('刷新目录').props.onClick();
  assert.equal(pending[4].input.page, undefined);
  pending[4].resolve(catalogPage(range(0, 20), { total: 60, hasMore: true }));
  await settle();
  assert.deepEqual(note(), []);
  assert.equal(f.find(view(), (node) => node.props?.className === 'pg-note pg-catalog-missing'), undefined);
});

test('the info row omits rounds when a competition has none, and opens no unsafe address', async (t) => {
  const { choose } = await competitionPanel(t);
  const season = findAll(await choose('competition:knight-s4'), (node) => node.props?.['aria-label'] === '比赛信息')[0];
  assert.match(text(season), /时间：2026\.07\.27 — 2027\.01\.31(?! \d)/);
  assert.doesNotMatch(text(season), /\d{2}:\d{2}/, 'an API season shows no clock time');
  assert.doesNotMatch(text(season), /轮次/);
  assert.equal(findAll(season, isOpenWeb).length, 1);
  const unsafe = findAll(await choose('competition:light-chasing'), (node) => node.props?.['aria-label'] === '比赛信息')[0];
  assert.match(text(unsafe), /已结束/);
  assert.equal(findAll(unsafe, isOpenWeb).length, 0, 'a javascript: address is never opened');
});

test('an API season sends season, 全部比赛 sends neither, and the info row follows the choice', async (t) => {
  const { calls, choose } = await competitionPanel(t);
  let panel = await choose('season:s5');
  assert.deepEqual(calls.at(-1), { action: 'catalog', search: '', season: 's5', per_page: 20 });
  assert.match(text(findAll(panel, (node) => node.props?.['aria-label'] === '比赛信息')[0]), /即将开始/);
  panel = await choose('competition:paper2arm-s1');
  assert.deepEqual(calls.at(-1), { action: 'catalog', search: '', competition: 'paper2arm-s1', per_page: 20 });
  panel = await choose('');
  assert.deepEqual(calls.at(-1), { action: 'catalog', search: '', per_page: 20 });
  assert.equal(findAll(panel, (node) => node.props?.['aria-label'] === '比赛信息').length, 0);
});

test('search keeps the chosen competition', async (t) => {
  const { f, calls, choose } = await competitionPanel(t);
  await choose('competition:bohr-product');
  const { catalog } = f.workbench('A');
  let panel = f.render(catalog.type, catalog.props);
  f.find(panel, (node) => node.type === 'input').props.onChange({ target: { value: '思维导图' } });
  panel = f.render(catalog.type, catalog.props);
  f.find(panel, (node) => node.type === 'input').props.onKeyDown({ key: 'Enter' });
  await settle();
  assert.deepEqual(calls.at(-1), { action: 'catalog', search: '思维导图', competition: 'bohr-product', period: '2', per_page: 20 });
});

test('a catalog without a competition table still renders the plain selector', async (t) => {
  const f = await clientFixture(t, { connection: { rpc: { call: async () => ({ ok: true, value: { competitions: { items: [{ slug: 'old', name: 'Old' }] }, challenges: { items: [] } } }) } } });
  const panel = await f.mount(f.workbench('A').catalog);
  const children = f.find(panel, (node) => node.type === 'select').props.children.flat(Infinity).filter(Boolean);
  assert.deepEqual(children.map((node) => node.type), ['option']);
  assert.equal(findAll(panel, (node) => node.props?.['aria-label'] === '比赛信息').length, 0);
});

test('while a newly chosen uncached competition loads, shimmer skeleton cards show instead of previous competition cards, and after failure cards stay hidden', async (t) => {
  const pending = [];
  const f = await clientFixture(t, { connection: { rpc: { call: (_route, _endpoint, payload) => new Promise((resolve) => pending.push({ input: payload.args.input, resolve })) } } });
  const { catalog } = f.workbench('A');
  const view = () => f.render(catalog.type, catalog.props);
  const page = (id) => ({ ok: true, value: { competitions: { items: [] }, competitionTable, challenges: { total: 1, items: [{ id, title: id }] } } });
  const choose = (value) => f.find(view(), (node) => node.type === 'select').props.onChange({ target: { value } });
  await f.mount(catalog);
  pending[0].resolve(page('all-1'));
  await settle();
  assert.deepEqual(cardIds(view()), ['all-1']);
  // Pending cold cross-competition switch: the new info row and shimmer skeleton cards show, never the previous competition's cards.
  choose('competition:knight-s4');
  let panel = view();
  assert.deepEqual(pending[1].input, { action: 'catalog', search: '', competition: 'knight-s4', per_page: 20 });
  assert.match(text(infoRow(panel)), /2026\.07\.27 — 2027\.01\.31/);
  assert.deepEqual(cardIds(panel), []);
  const skeletonGrid = f.find(panel, (node) => node.props?.['data-skeleton'] === 'true');
  assert.equal(skeletonGrid?.props.className, 'pg-challenge-grid is-skeleton');
  assert.equal(skeletonGrid?.props['aria-hidden'], true);
  assert.equal(findAll(skeletonGrid, (node) => node.props?.className === 'pg-card pg-challenge-skeleton').length, 6);
  assert.equal(f.find(panel, (node) => node.props?.['data-placeholder'] === 'true'), undefined);
  assert.match(text(panel), /正在读取所选比赛的赛题/);
  assert.doesNotMatch(text(panel), /没有找到匹配赛题/);
  pending[1].resolve(page('s4-1'));
  await settle();
  assert.deepEqual(cardIds(view()), ['s4-1']);
  assert.equal(f.find(view(), (node) => node.props?.['data-skeleton'] === 'true'), undefined);
  // Failed: the fixed error text shows under the new row, without skeleton or old cards.
  choose('competition:bohr-product');
  pending[2].resolve({ ok: false, error: { code: 'gateway/internal', message: 'upstream returned 503' } });
  await settle();
  panel = view();
  assert.match(text(infoRow(panel)), /第二期 · 2026\.11\.04 16:00/);
  assert.equal(text(f.find(panel, (node) => node.props?.role === 'alert')), '赛题目录读取失败。');
  assert.doesNotMatch(text(panel), /upstream returned 503/);
  assert.deepEqual(cardIds(panel), []);
  assert.equal(f.find(panel, (node) => node.props?.['data-skeleton'] === 'true'), undefined);
  assert.doesNotMatch(text(panel), /正在读取所选比赛的赛题/);
  // Choosing the loaded competition again hits the bucket cache and shows its cards immediately without skeleton or placeholder dimming.
  choose('competition:knight-s4');
  assert.deepEqual(cardIds(view()), ['s4-1']);
  assert.equal(f.find(view(), (node) => node.props?.['data-skeleton'] === 'true'), undefined);
  assert.equal(f.find(view(), (node) => node.props?.['data-placeholder'] === 'true'), undefined);
});

test('a chosen competition the new table no longer lists resets the selector to 全部比赛 and reads once more', async (t) => {
  const calls = [];
  let table = competitionTable;
  const f = await clientFixture(t, { connection: { rpc: { call: async (_route, _endpoint, payload) => {
    calls.push(payload.args.input);
    return { ok: true, value: { competitions: { items: [] }, competitionTable: table, challenges: { total: 1, items: [{ id: `c${calls.length}`, title: 'Challenge' }] } } };
  } } } });
  const { catalog } = f.workbench('A');
  const view = () => f.render(catalog.type, catalog.props);
  await f.mount(catalog);
  f.find(view(), (node) => node.type === 'select').props.onChange({ target: { value: 'season:s5' } });
  await settle();
  assert.equal(calls.length, 2);
  assert.ok(infoRow(view()));
  table = competitionTable.filter((item) => item.id !== 'season:s5');
  await f.find(view(), (node) => node.type === 'button' && text(node) === '刷新目录').props.onClick();
  await settle();
  assert.deepEqual(calls.slice(2), [{ action: 'catalog', search: '', season: 's5', per_page: 20, refresh: true }, { action: 'catalog', search: '', per_page: 20 }]);
  const panel = view();
  assert.equal(f.find(panel, (node) => node.type === 'select').props.value, '');
  assert.equal(infoRow(panel), undefined);
  assert.deepEqual(cardIds(panel), ['c4']);
  assert.match(text(panel), /之前选择的比赛已不在列表中，已改为显示全部比赛/);
  // The notice belongs to that reset only; the next read clears it.
  await f.find(panel, (node) => node.type === 'button' && text(node) === '刷新目录').props.onClick();
  await settle();
  assert.equal(calls.length, 5);
  assert.doesNotMatch(text(view()), /已不在列表中/);
});

test('a chosen competition with a period that the new table no longer lists resets the period too', async (t) => {
  const calls = [];
  let table = competitionTable;
  const f = await clientFixture(t, { connection: { rpc: { call: async (_route, _endpoint, payload) => {
    calls.push(payload.args.input);
    return { ok: true, value: { competitions: { items: [] }, competitionTable: table, challenges: { total: 1, items: [{ id: `c${calls.length}`, title: 'Challenge' }] } } };
  } } } });
  const { catalog } = f.workbench('A');
  const view = () => f.render(catalog.type, catalog.props);
  const control = (label) => f.find(view(), (node) => node.props?.['aria-label'] === label);
  const refresh = async () => { await f.find(view(), (node) => node.type === 'button' && text(node) === '刷新目录').props.onClick(); await settle(); };
  await f.mount(catalog);
  control('选择比赛').props.onChange({ target: { value: 'competition:bohr-product' } });
  await settle();
  control('选择分期').props.onChange({ target: { value: '1' } });
  await settle();
  assert.equal(calls.at(-1).period, '1');
  table = competitionTable.filter((item) => item.id !== 'bohr-product');
  await refresh();
  // The read for the vanished competition, then 全部比赛 without any period.
  assert.deepEqual(calls.slice(3), [{ action: 'catalog', search: '', competition: 'bohr-product', period: '1', per_page: 20, refresh: true }, { action: 'catalog', search: '', per_page: 20 }]);
  assert.equal(control('选择比赛').props.value, '');
  assert.equal(control('选择分期'), undefined);
  assert.deepEqual(cardIds(view()), ['c5']);
  // Later reads carry no period, and the list is shown: the reset list's period matches the cleared control.
  await refresh();
  assert.equal('period' in calls.at(-1), false);
  assert.deepEqual(cardIds(view()), ['c6']);
  // When the competition comes back, choosing it starts on the default period, not the old choice.
  table = competitionTable;
  await refresh();
  control('选择比赛').props.onChange({ target: { value: 'competition:bohr-product' } });
  await settle();
  assert.equal(calls.at(-1).period, '2');
  assert.equal(control('选择分期').props.value, '2');
});

test('the list says how many challenges match, and how many are shown when that is fewer', async (t) => {
  let total = 30;
  const f = await clientFixture(t, { connection: { rpc: { call: async () => ({ ok: true, value: { competitions: { items: [] }, competitionTable,
    challenges: { total, hasMore: total > 20, items: Array.from({ length: Math.min(total, 20) }, (_, index) => ({ id: `c${index}`, title: `Challenge ${index}` })) } } }) } } });
  const count = (panel) => text(findAll(panel, (node) => node.props?.className === 'pg-note pg-catalog-count')[0]);
  assert.equal(count(await f.mount(f.workbench('A').catalog)), '共 30 道 · 已显示 20 道');
  for (total of [20, 5, 0]) assert.equal(count(await f.mount(f.workbench('A').catalog)), `共 ${total} 道`);
  assert.doesNotMatch(text(await f.mount(f.workbench('A').catalog)), /当前显示前/, 'the stopgap line is gone');
});

test('the competition info row has its own layout rule', async () => {
  const source = await readFile(new URL("../../client.js", import.meta.url), 'utf8');
  assert.match(source, /\.pg-competition-info\{display:flex;flex-wrap:wrap;[^}]*gap:/);
  assert.match(source, /\.pg-competition-info \.pg-note\{[^}]*overflow-wrap:anywhere/);
});

test('an older competition answer that arrives after a newer selection is dropped', async (t) => {
  const pending = [];
  const f = await clientFixture(t, { connection: { rpc: { call: (_route, _endpoint, payload) => new Promise((resolve) => pending.push({ input: payload.args.input, resolve })) } } });
  const { catalog } = f.workbench('A');
  const view = () => f.render(catalog.type, catalog.props);
  const page = (id) => ({ ok: true, value: { competitions: { items: [] }, competitionTable, challenges: { total: 1, items: [{ id, title: id }] } } });
  const choose = (value) => f.find(view(), (node) => node.type === 'select').props.onChange({ target: { value } });
  await f.mount(catalog);
  pending[0].resolve(page('all-1'));
  await settle();
  choose('competition:knight-s4');
  choose('competition:bohr-product');
  assert.deepEqual(pending.slice(1).map((item) => item.input.competition), ['knight-s4', 'bohr-product']);
  // The newer answer first, then the older one.
  pending[2].resolve(page('bohr-1'));
  await settle();
  pending[1].resolve(page('s4-late'));
  await settle();
  let panel = view();
  assert.equal(f.find(panel, (node) => node.type === 'select').props.value, 'competition:bohr-product');
  assert.match(text(infoRow(panel)), /第二期 · 2026\.11\.04 16:00/);
  assert.deepEqual(cardIds(panel), ['bohr-1']);
  // The late answer was never kept for knight-s4: choosing it again is a cold cross-competition switch showing skeleton cards, never bohr-1.
  choose('competition:knight-s4');
  panel = view();
  assert.deepEqual(cardIds(panel), []);
  assert.equal(f.find(panel, (node) => node.props?.['data-skeleton'] === 'true')?.props.className, 'pg-challenge-grid is-skeleton');
  assert.match(text(panel), /正在读取所选比赛的赛题/);
  pending[3].resolve(page('s4-1'));
  await settle();
  assert.deepEqual(cardIds(view()), ['s4-1']);
});

test('a reset whose reload fails shows the notice and the error, without cards', async (t) => {
  const calls = [];
  let table = competitionTable;
  const f = await clientFixture(t, { connection: { rpc: { call: async (_route, _endpoint, payload) => {
    calls.push(payload.args.input);
    if (calls.length === 4) return { ok: false, error: { code: 'gateway/internal', message: 'upstream returned 503' } };
    return { ok: true, value: { competitions: { items: [] }, competitionTable: table, challenges: { total: 1, items: [{ id: `c${calls.length}`, title: 'Challenge' }] } } };
  } } } });
  const { catalog } = f.workbench('A');
  const view = () => f.render(catalog.type, catalog.props);
  await f.mount(catalog);
  f.find(view(), (node) => node.type === 'select').props.onChange({ target: { value: 'competition:knight-s4' } });
  await settle();
  assert.deepEqual(cardIds(view()), ['c2']);
  table = competitionTable.filter((item) => item.id !== 'knight-s4');
  await f.find(view(), (node) => node.type === 'button' && text(node) === '刷新目录').props.onClick();
  await settle();
  assert.deepEqual(calls.slice(2), [{ action: 'catalog', search: '', competition: 'knight-s4', per_page: 20, refresh: true }, { action: 'catalog', search: '', per_page: 20 }]);
  const panel = view();
  assert.equal(f.find(panel, (node) => node.type === 'select').props.value, '');
  assert.equal(infoRow(panel), undefined);
  assert.match(text(panel), /之前选择的比赛已不在列表中，已改为显示全部比赛/);
  assert.equal(text(f.find(panel, (node) => node.props?.role === 'alert')), '赛题目录读取失败。');
  assert.doesNotMatch(text(panel), /upstream returned 503/);
  assert.deepEqual(cardIds(panel), [], 'the vanished competition\'s cards stay hidden');
  assert.doesNotMatch(text(panel), /没有找到匹配赛题|正在读取所选比赛的赛题/);
  assert.equal(f.find(panel, (node) => node.type === 'button' && text(node) === '刷新目录').props.disabled, false);
  // The next refresh reads 全部比赛 once and shows its cards.
  await f.find(panel, (node) => node.type === 'button' && text(node) === '刷新目录').props.onClick();
  await settle();
  assert.equal(calls.length, 5);
  assert.deepEqual(calls[4], { action: 'catalog', search: '', per_page: 20, refresh: true });
  assert.deepEqual(cardIds(view()), ['c5']);
});

test('an upcoming competition counts down to start and explains unpublished challenges when unfiltered', async (t) => {
  const startAt = new Date(Date.now() + 2 * 86_400_000).toISOString();
  const endAt = new Date(Date.now() + 9 * 86_400_000).toISOString();
  const upcomingTable = [
    ...competitionTable,
    {
      id: 'future-industries',
      nameZh: '未来产业专项赛',
      nameEn: 'Future Industries Challenge',
      status: 'upcoming',
      startAt,
      endAt,
      dateText: '2026.12.21 — 2026.12.28',
      timeText: '2026.12.21 20:00 — 2026.12.28 20:00',
      webUrl: 'https://play.bohrium.com/competition/FutureIndustries',
    },
  ];
  const f = await clientFixture(t, { connection: { rpc: { call: async (_route, _endpoint, payload) => {
    const input = payload.args.input;
    const isUpcoming = input.competition === 'future-industries';
    return {
      ok: true,
      value: {
        competitions: { items: [] },
        competitionTable: upcomingTable,
        challenges: { total: isUpcoming ? 0 : 1, items: isUpcoming ? [] : [{ id: 'c1', title: 'Challenge 1' }] },
      },
    };
  } } } });
  const { catalog } = f.workbench('A');
  const view = () => f.render(catalog.type, catalog.props);
  await f.mount(catalog);
  f.find(view(), (node) => node.type === 'select').props.onChange({ target: { value: 'competition:future-industries' } });
  await settle();
  let panel = view();
  assert.match(text(panel), /2\s*天后开赛/);
  assert.doesNotMatch(text(panel), /天后截止/);
  assert.match(text(panel), /赛题将在开赛后公布。/);
  assert.doesNotMatch(text(panel), /没有找到匹配赛题/);
  // Applying a search filter switches back to the standard filter-miss copy.
  const searchInput = f.find(panel, (node) => node.type === 'input' && node.props.type === 'search');
  searchInput.props.onChange({ target: { value: 'quantum' } });
  await settle();
  f.find(view(), (node) => node.type === 'input' && node.props.type === 'search').props.onKeyDown({ key: 'Enter' });
  await settle();
  panel = view();
  assert.match(text(panel), /没有找到匹配赛题/);
  assert.doesNotMatch(text(panel), /赛题将在开赛后公布/);
});

test('auto-discovered overview contests render cleanly in zh and en with official link and browse-all action', async (t) => {
  const startAt = new Date(Date.now() + 3 * 86_400_000).toISOString();
  const endAt = new Date(Date.now() + 10 * 86_400_000).toISOString();
  const overviewTable = [
    ...competitionTable,
    {
      id: 'overview:quantum-live',
      kind: 'overview',
      overviewOnly: true,
      nameZh: '量子前沿专项赛',
      name: 'Quantum Frontier Challenge',
      summaryZh: '面向国产量子硬件的算法挑战。',
      summary: 'Algorithm challenges on domestic quantum hardware.',
      status: 'live',
      startAt: '2026-12-18T20:00:00+08:00',
      dateText: '2026.12.18 起',
      timeText: '2026.12.18 20:00 起',
      webUrl: 'https://play.bohrium.com/competition/quantum-live/overview',
    },
    {
      id: 'overview:bio-upcoming',
      kind: 'overview',
      overviewOnly: true,
      nameZh: '生物合成挑战赛',
      name: 'Biosynthesis Challenge',
      summaryZh: '即将开启的新方向赛事。',
      summary: 'Upcoming frontier biosynthesis contest.',
      status: 'upcoming',
      startAt,
      endAt,
      dateText: '2026.12.24 — 2026.12.31',
      timeText: '2026.12.24 20:00 — 2026.12.31 20:00',
      webUrl: 'https://play.bohrium.com/questions/bio-upcoming',
    },
  ];
  for (const lang of ['zh', 'en']) {
    await t.test(`renders in ${lang}`, async (t) => {
      const calls = [];
      const opened = [];
      const values = new Map([['dsh-playground.ui-language', lang]]);
      const f = await clientFixture(t, {
        connection: {
          rpc: {
            call: async (_route, _endpoint, payload) => {
              const input = payload.args.input;
              calls.push(input);
              const matched = overviewTable.find((item) => item.id === input.competition && item.kind === 'overview');
              return {
                ok: true,
                value: {
                  webBase: 'https://play.bohrium.com',
                  competitions: { items: [] },
                  competitionTable: overviewTable,
                  ...(matched ? { overviewOnly: true, competition: matched } : {}),
                  challenges: { total: matched ? 0 : 1, page: 1, perPage: 20, pages: 1, hasMore: false,
                    items: matched ? [] : [{ id: 'c1', title: 'Challenge 1' }] },
                },
              };
            },
          },
        },
      }, {
        localStorage: {
          getItem: (key) => values.get(key) ?? null,
          setItem: (key, value) => values.set(key, value),
          removeItem: (key) => values.delete(key),
        },
        open: (...args) => { opened.push(args); return null; },
      });
      const { catalog } = f.workbench('A');
      const view = () => f.render(catalog.type, catalog.props);
      await f.mount(catalog);

      // Select live overview contest
      f.find(view(), (node) => node.type === 'select').props.onChange({ target: { value: 'competition:overview:quantum-live' } });
      await settle();
      assert.deepEqual(calls.at(-1), { action: 'catalog', search: '', competition: 'overview:quantum-live', per_page: 20 });
      let panel = view();
      const card = f.find(panel, (node) => node.props?.['data-overview-only'] === 'true');
      assert.ok(card, 'renders overview empty-state card');
      if (lang === 'zh') {
        assert.match(text(card), /官网自动发现/);
        assert.match(text(card), /面向国产量子硬件的算法挑战/);
        assert.match(text(card), /该赛事由官网自动发现，赛题列表尚未同步到本地目录/);
        assert.match(text(card), /前往官网查看比赛/);
      } else {
        assert.match(text(card), /Auto-discovered/);
        assert.match(text(card), /Algorithm challenges on domestic quantum hardware/);
        assert.match(text(card), /Auto-discovered from the website; challenge list is not synced yet/);
        assert.match(text(card), /Open official contest page/);
      }
      // Clicking the official page button opens webUrl
      const [officialBtn] = findAll(card, (node) => node.type === 'button' && /^(?:在网页中打开：|Open in browser: )/.test(node.props?.['aria-label'] || ''));
      assert.ok(officialBtn);
      officialBtn.props.onClick();
      assert.deepEqual(opened.at(-1), ['https://play.bohrium.com/competition/quantum-live/overview', '_blank', 'noopener,noreferrer']);

      // Select upcoming overview contest: integrates countdown + upcoming overview copy
      f.find(view(), (node) => node.type === 'select').props.onChange({ target: { value: 'competition:overview:bio-upcoming' } });
      await settle();
      panel = view();
      const upcomingCard = f.find(panel, (node) => node.props?.['data-overview-only'] === 'true');
      assert.ok(upcomingCard);
      if (lang === 'zh') {
        assert.match(text(panel), /3\s*天后开赛/);
        assert.match(text(upcomingCard), /尚未开赛/);
      } else {
        assert.match(text(panel), /3\s*days until start/);
        assert.match(text(upcomingCard), /has not started yet/);
      }

      f.find(view(), (node) => node.props?.type === 'search').props.onChange({ target: { value: 'no-match' } });
      for (const [label, value] of [[/按学科筛选|Filter by discipline/, 'Physics'], [/按来源筛选|Filter by source/, 'official']]) {
        f.find(view(), (node) => label.test(node.props?.['aria-label'])).props.onChange({ target: { value } });
        await settle();
      }
      const openOnly = () => f.find(view(), (node) => node.type === 'label' && /只看开放|Open only/.test(text(node)));
      f.find(openOnly(), (node) => node.type === 'input').props.onChange({ target: { checked: true } });
      assert.equal(calls.at(-1).search, 'no-match');
      const browseAll = findAll(view(), (node) => node.type === 'button' && /浏览全部赛题|Browse all challenges/.test(text(node)))[0];
      assert.ok(browseAll);
      browseAll.props.onClick();
      await settle();
      assert.equal(f.find(openOnly(), (node) => node.type === 'input').props.checked, false);
      assert.deepEqual(calls.at(-1), { action: 'catalog', search: '', per_page: 20 });
      assert.deepEqual(cardIds(view()), ['c1']);
    });
  }
});

test('Future Industries renders its bilingual period and quantum/fusion groups cleanly in zh and en', async (t) => {
  const fiTable = [
    ...competitionTable,
    {
      id: 'future-industries',
      nameZh: '未来产业专项赛',
      name: 'Future Industries Challenge',
      status: 'live',
      startAt: '2026-12-21T20:00:00+08:00',
      endAt: '2026-12-28T20:00:00+08:00',
      dateText: '2026.12.21 — 2026.12.28',
      timeText: '2026.12.21 20:00 — 2026.12.28 20:00',
      webUrl: 'https://play.bohrium.com/competition/FutureIndustries',
      defaultPeriod: '1',
      periods: [{
        slug: '1',
        labelZh: '预赛阶段',
        labelEn: 'Preliminary round',
        status: 'live',
        count: 9,
        webUrl: 'https://play.bohrium.com/competition/FutureIndustries',
        groups: [
          { key: 'quantum', labelZh: '量子计算', labelEn: 'Quantum computing', count: 6 },
          { key: 'fusion', labelZh: '核聚变', labelEn: 'Nuclear fusion', count: 3 },
        ],
      }],
    },
  ];
  for (const lang of ['zh', 'en']) {
    await t.test(`language=${lang}`, async (sub) => {
      const values = new Map([['dsh-playground.ui-language', lang]]);
      const calls = [];
      const f = await clientFixture(sub, {
        connection: {
          rpc: {
            call: async (_route, _endpoint, payload) => {
              const input = payload.args.input;
              calls.push(input);
              const isFusion = input.group === 'fusion';
              return {
                ok: true,
                value: {
                  competitions: { items: [] },
                  competitionTable: fiTable,
                  challenges: {
                    total: isFusion ? 3 : 9,
                    items: isFusion
                      ? [{ id: 'challenge-40bba745', title: 'Fusion 1' }]
                      : [{ id: 'husihan-hsh-qi-0001-66e37f38', title: 'Quantum 1' }],
                  },
                },
              };
            },
          },
        },
      }, {
        localStorage: {
          getItem: (key) => values.get(key) ?? null,
          setItem: (key, value) => values.set(key, value),
          removeItem: (key) => values.delete(key),
        },
      });
      const { catalog } = f.workbench('A');
      const view = () => f.render(catalog.type, catalog.props);
      await f.mount(catalog);

      f.find(view(), (node) => node.type === 'select').props.onChange({ target: { value: 'competition:future-industries' } });
      await settle();
      let panel = view();
      if (lang === 'zh') {
        assert.match(text(panel), /预赛阶段/);
        assert.match(text(panel), /量子计算/);
        assert.match(text(panel), /核聚变/);
      } else {
        assert.match(text(panel), /Preliminary round/);
        assert.match(text(panel), /Quantum computing/);
        assert.match(text(panel), /Nuclear fusion/);
      }

      const fusionBtn = findAll(panel, (node) => node.type === 'button' && /核聚变|Nuclear fusion/.test(text(node)))[0];
      assert.ok(fusionBtn, 'renders fusion group pill');
      fusionBtn.props.onClick();
      await settle();
      assert.deepEqual(calls.at(-1), {
        action: 'catalog',
        search: '',
        competition: 'future-industries',
        period: '1',
        group: 'fusion',
        per_page: 20,
      });
      assert.deepEqual(cardIds(view()), ['challenge-40bba745']);
    });
  }
});
