import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import {
  cardIds,
  catalogPage,
  clientFixture,
  competitionTable,
  findAll,
  focusDom,
  infoRow,
  liveStatus,
  pagedCatalog,
  range,
  settle,
  text,
  view,
} from './harness.mjs';

test('workbench reads, re-entry, search, filters and source-session changes never execute a command', async (t) => {
  const calls = [];
  const f = await clientFixture(t, {
    connection: { rpc: { call: async (...args) => { calls.push(args); return { ok: true, value: { authenticated: false, challenges: { items: [] } } }; } } },
    remote: { commands: { execute: () => assert.fail('workbench read reached command history') } },
  });
  // Either source session, and no open session at all, use the same session-free reads.
  for (const sessionId of ['A', 'B', undefined]) {
    const { auth, catalog } = f.workbench(sessionId);
    await f.mount(auth);
    let panel = await f.mount(catalog);
    await f.find(panel, (node) => node.type === 'button' && text(node) === '刷新目录').props.onClick();
    f.find(panel, (node) => node.type === 'input').props.onChange({ target: { value: 'synthetic' } });
    panel = f.render(catalog.type, catalog.props);
    f.find(panel, (node) => node.type === 'input').props.onKeyDown({ key: 'Enter' });
    f.find(panel, (node) => node.type === 'select').props.onChange({ target: { value: 'spring' } });
    await settle();
  }
  assert.equal(calls.length, 15);
  assert.ok(calls.every(([route, endpoint, payload]) => route === '/api' && endpoint === 'playgroundQueries/query'
    && Object.keys(payload).join() === 'args' && Object.keys(payload.args).join() === 'input'));
  assert.ok(calls.every(([, , payload]) => Object.values(payload.args.input).every((value) => value !== undefined)));
  assert.ok(calls.some(([, , payload]) => payload.args.input.season === 'spring'));
  assert.ok(calls.some(([, , payload]) => payload.args.input.search === 'synthetic'));
});

test('catalog handoff is available without a source conversation or command access there', async (t) => {
  const f = await clientFixture(t, { connection: { rpc: { call: async () => ({ ok: true,
    value: { competitions: { items: [] }, challenges: { items: [{ id: 'c1', title: 'Challenge' }] } } }) } } });
  const requests = [];
  for (const [sessionId, access] of [[undefined, true], ['A', false]]) {
    const panel = await f.mount(f.workbench(sessionId, access, { start: (challenge) => requests.push(challenge) }).catalog);
    const handoff = f.find(panel, (node) => node.type?.name === 'DispatchChallengeButton');
    const button = f.render(handoff.type, handoff.props);
    assert.equal(text(button), '交给主控');
    assert.equal(button.props['aria-disabled'], undefined);
    button.props.onClick();
  }
  assert.deepEqual(requests, [{ id: 'c1', title: 'Challenge' }, { id: 'c1', title: 'Challenge' }]);
});

test('only the newest catalog request updates the panel; superseded requests are cancelled', async (t) => {
  const pending = [];
  const f = await clientFixture(t, { connection: { rpc: { call: (_route, _endpoint, payload, signal) => new Promise((resolve) => pending.push({ payload, signal, resolve })) } } });
  const { catalog } = f.workbench('A');
  let panel = f.render(catalog.type, catalog.props);
  f.find(panel, (node) => node.type === 'input').props.onChange({ target: { value: 'old' } });
  panel = f.render(catalog.type, catalog.props);
  f.find(panel, (node) => node.type === 'input').props.onKeyDown({ key: 'Enter' });
  f.find(panel, (node) => node.type === 'select').props.onChange({ target: { value: 'spring' } });
  assert.equal(pending.length, 2);
  assert.equal(pending[0].signal.aborted, true);
  assert.equal(pending[1].signal.aborted, false);
  const page = (title) => ({ ok: true, value: { competitions: { items: [] }, challenges: { items: [{ id: title, title }] } } });
  pending[1].resolve(page('newest'));
  await settle();
  pending[0].resolve(page('stale'));
  await settle();
  panel = f.render(catalog.type, catalog.props);
  assert.match(text(panel), /newest/);
  assert.doesNotMatch(text(panel), /stale/);
});

test('query failures name the cause without exposing raw transport errors', async (t) => {
  let reply;
  const f = await clientFixture(t, { connection: { rpc: { call: async () => reply() } } });
  const { query } = f.registrations.get('playground.library').definition.inject();
  for (const [next, expected] of [
    [() => ({ ok: false, error: { code: 'remote-access/denied', message: 'Bearer secret-token' } }), /没有读取 Playground 数据的权限/],
    [() => ({ ok: false, error: { code: 'gateway/invocation-unavailable', message: 'secret-token' } }), /查询服务未加载/],
    [() => ({ ok: false, error: { code: 'gateway/internal', message: 'upstream returned 503' } }), /平台请求失败：upstream returned 503/],
    [() => ({ ok: false, error: { code: 'gateway/internal', message: 'Bearer secret-token' } }), /平台请求失败。/],
    [() => ({ ok: false, error: { code: 'gateway/arguments-invalid', message: 'secret-token' } }), /gateway\/arguments-invalid/],
    [() => { throw new Error('Bearer secret-token'); }, /无法连接 DSH 服务/],
  ]) {
    reply = next;
    await assert.rejects(query({ action: 'auth' }), (error) => expected.test(error.message) && !error.message.includes('secret-token'));
  }
  reply = () => ({ ok: false, error: { code: 'gateway/internal', message: 'Bearer secret-token' } });
  const content = text(await f.mount(f.workbench(undefined).auth));
  assert.match(content, /检测失败/);
  assert.doesNotMatch(content, /secret-token/);
});

test('each catalog filter reads page 1 again, combined with the competition and the search, and defaults are left out', async (t) => {
  const { f, pending, view, control } = await pagedCatalog(t);
  const change = async (label, value) => {
    control(label).props.onChange({ target: { value } });
    pending.at(-1).resolve(catalogPage(['c1'], { total: 1 }));
    await settle();
  };
  pending[0].resolve(catalogPage(['c1'], { total: 1 }));
  await settle();
  await change('选择比赛', 'competition:bohr-product');
  f.find(view(), (node) => node.type === 'input').props.onChange({ target: { value: '思维导图' } });
  f.find(view(), (node) => node.type === 'input').props.onKeyDown({ key: 'Enter' });
  pending.at(-1).resolve(catalogPage(['c1'], { total: 1 }));
  await settle();
  await change('按来源筛选', 'community');
  await change('按学科筛选', 'materials');
  await change('排序方式', 'attempts');
  const base = { action: 'catalog', search: '思维导图', competition: 'bohr-product', period: '2', per_page: 20 };
  assert.deepEqual(pending.map((item) => item.input), [
    { action: 'catalog', search: '', per_page: 20 },
    { action: 'catalog', search: '', competition: 'bohr-product', period: '2', per_page: 20 },
    base,
    { ...base, origin: 'community' },
    { ...base, origin: 'community', discipline: 'materials' },
    { ...base, origin: 'community', discipline: 'materials', sort: 'attempts' }]);
  // Back to the defaults: every filter parameter is left out again.
  await change('按来源筛选', '');
  await change('按学科筛选', '');
  await change('排序方式', 'newest');
  assert.deepEqual(pending.at(-1).input, base);
  assert.equal(pending.some((item) => 'page' in item.input), false, 'a filter change always reads page 1');
});

test('the filter bar names every control and wraps on narrow columns', async (t) => {
  const { f, view } = await pagedCatalog(t);
  const bar = f.find(view(), (node) => node.props?.['aria-label'] === '筛选赛题');
  assert.equal(bar.props.role, 'group');
  const selects = findAll(bar, (node) => node.type === 'select');
  assert.deepEqual(selects.map((node) => node.props['aria-label']), ['按学科筛选', '按来源筛选', '排序方式']);
  const options = (node) => findAll(node, (child) => child.type === 'option').map((child) => [child.props.value, text(child)]);
  assert.deepEqual(options(selects[1]), [['', '全部来源'], ['community', '社区'], ['benchmark', '基准'], ['hackathon', '黑客松'], ['arena', '竞技场']]);
  assert.deepEqual(options(selects[2]), [['newest', '最新'], ['attempts', '提交最多']]);
  assert.deepEqual(findAll(bar, (node) => node.type === 'label').map((node) => text(node.props.children[0])).slice(0, 3), ['学科', '来源', '排序']);
  const checkbox = f.find(bar, (node) => node.type === 'input' && node.props.type === 'checkbox');
  assert.equal(checkbox.props.checked, false, '只看开放 starts unchecked');
  // The note is part of the checkbox's own label.
  assert.match(text(findAll(bar, (node) => node.type === 'label' && node.props.className === 'pg-filter-check')[0]), /只看开放.*仅筛选已加载的赛题/);
  const source = await readFile(new URL("../../client.js", import.meta.url), 'utf8');
  assert.match(source, /\.pg-catalog-filters\{display:flex;flex-wrap:wrap;/);
  assert.match(source, /\.pg-filter\{[^}]*min-width:0/);
  assert.match(source, /@media\(max-width:600px\)\{[^@]*\.pg-filter,\.pg-filter-other\{flex-basis:100%\}/);
});

test('加载更多 appends the next 20 of the loaded query without repeating a challenge', async (t) => {
  const { f, pending, view, button, count } = await pagedCatalog(t);
  pending[0].resolve(catalogPage(range(0, 20), { total: 45, hasMore: true }));
  await settle();
  assert.equal(count(), '共 45 道 · 已显示 20 道');
  assert.equal(button('加载更多').props['aria-disabled'], undefined);
  // Text typed but not applied hides 加载更多, so the old query is never paged under new controls.
  const searchBox = () => f.find(view(), (node) => node.type === 'input');
  searchBox().props.onChange({ target: { value: 'typed' } });
  assert.equal(button('加载更多'), undefined);
  searchBox().props.onChange({ target: { value: '' } });
  button('加载更多').props.onClick();
  assert.deepEqual(pending[1].input, { action: 'catalog', search: '', page: 2, per_page: 20 });
  const loading = f.find(view(), (node) => node.type === 'button' && text(node) === '正在加载…');
  // aria-disabled, not disabled, so a focused button keeps focus while the page loads.
  assert.equal(loading.props['aria-disabled'], true);
  assert.equal(loading.props.disabled, undefined);
  loading.props.onClick();
  assert.equal(pending.length, 2, 'no second append while one is running');
  // The page overlaps the first one by five challenges: they are not shown twice.
  pending[1].resolve(catalogPage(range(15, 35), { total: 45, hasMore: true }));
  await settle();
  assert.deepEqual(cardIds(view()), range(0, 35));
  assert.equal(count(), '共 45 道 · 已显示 35 道');
  button('加载更多').props.onClick();
  assert.deepEqual(pending[2].input, { action: 'catalog', search: '', page: 3, per_page: 20 });
  pending[2].resolve(catalogPage(range(35, 45), { total: 45, hasMore: false }));
  await settle();
  assert.deepEqual(cardIds(view()), range(0, 45));
  assert.equal(count(), '共 45 道');
  assert.equal(button('加载更多'), undefined);
});

test('a filter change aborts a running append, drops its late answer and pages the new list from 1', async (t) => {
  const { pending, view, control, button } = await pagedCatalog(t);
  pending[0].resolve(catalogPage(range(0, 20), { total: 45, hasMore: true }));
  await settle();
  button('加载更多').props.onClick();
  control('按来源筛选').props.onChange({ target: { value: 'arena' } });
  assert.equal(pending[1].signal.aborted, true);
  assert.deepEqual(pending[2].input, { action: 'catalog', search: '', origin: 'arena', per_page: 20 });
  pending[2].resolve(catalogPage(['a1', 'a2'], { total: 23, hasMore: true }));
  await settle();
  pending[1].resolve(catalogPage(range(20, 40), { total: 45, hasMore: true }));
  await settle();
  assert.deepEqual(cardIds(view()), ['a1', 'a2']);
  button('加载更多').props.onClick();
  assert.deepEqual(pending[3].input, { action: 'catalog', search: '', origin: 'arena', page: 2, per_page: 20 });
});

test('failed reads keep the loaded challenges and offer 重试 with fixed text', async (t) => {
  const { f, pending, view, control, button } = await pagedCatalog(t);
  const failed = { ok: false, error: { code: 'gateway/internal', message: 'upstream returned 503' } };
  const alert = () => text(f.find(view(), (node) => node.props?.role === 'alert'));
  pending[0].resolve(catalogPage(range(0, 20), { total: 45, hasMore: true }));
  await settle();
  button('加载更多').props.onClick();
  pending[1].resolve(failed);
  await settle();
  assert.equal(alert(), '加载更多赛题失败，已加载的赛题仍保留。');
  assert.doesNotMatch(text(view()), /upstream|503/);
  assert.deepEqual(cardIds(view()), range(0, 20));
  button('重试').props.onClick();
  assert.deepEqual(pending[2].input, { action: 'catalog', search: '', page: 2, per_page: 20 });
  pending[2].resolve(catalogPage(range(20, 40), { total: 45, hasMore: true }));
  await settle();
  assert.equal(f.find(view(), (node) => node.props?.role === 'alert'), undefined);
  assert.deepEqual(cardIds(view()), range(0, 40));
  // A failed filter change keeps the cards that were shown and retries the same filters from page 1.
  control('排序方式').props.onChange({ target: { value: 'attempts' } });
  pending[3].resolve(failed);
  await settle();
  assert.equal(alert(), '赛题目录读取失败，下面仍是上一次读取的赛题。');
  assert.deepEqual(cardIds(view()), range(0, 40));
  button('重试').props.onClick();
  assert.deepEqual(pending[4].input, { action: 'catalog', search: '', sort: 'attempts', per_page: 20 });
  pending[4].resolve(catalogPage(['c99'], { total: 1 }));
  await settle();
  assert.deepEqual(cardIds(view()), ['c99']);
  assert.equal(button('重试'), undefined);
});

test('after a failed filter change 加载更多 is hidden, so the old query is never appended under the new controls', async (t) => {
  const { f, pending, view, control, button, count } = await pagedCatalog(t);
  const failed = { ok: false, error: { code: 'gateway/internal', message: 'upstream returned 503' } };
  const alert = () => text(f.find(view(), (node) => node.props?.role === 'alert'));
  pending[0].resolve(catalogPage(range(0, 20), { total: 45, hasMore: true }));
  await settle();
  assert.ok(button('加载更多'));
  control('排序方式').props.onChange({ target: { value: 'attempts' } });
  pending[1].resolve(failed);
  await settle();
  // The old newest list stays under 提交最多, with the alert and no way to page it.
  assert.equal(control('排序方式').props.value, 'attempts');
  assert.deepEqual(cardIds(view()), range(0, 20));
  assert.equal(alert(), '赛题目录读取失败，下面仍是上一次读取的赛题。');
  assert.equal(button('加载更多'), undefined);
  assert.equal(count(), '共 45 道 · 已显示 20 道');
  assert.equal(pending.length, 2, 'no append was sent');
  // A successful read of the current controls brings 加载更多 back, paging that read.
  control('排序方式').props.onChange({ target: { value: 'newest' } });
  pending[2].resolve(catalogPage(range(0, 20), { total: 45, hasMore: true }));
  await settle();
  assert.equal(f.find(view(), (node) => node.props?.role === 'alert'), undefined);
  button('加载更多').props.onClick();
  assert.deepEqual(pending[3].input, { action: 'catalog', search: '', page: 2, per_page: 20 });
});

test('只看开放 hides the loaded closed challenges without reading again and says it filters only what is loaded', async (t) => {
  const { f, pending, view, count } = await pagedCatalog(t);
  pending[0].resolve(catalogPage(['a1', 'x1', 'a2', 'x2'], { total: 30, hasMore: true }));
  await settle();
  const toggle = (checked) => f.find(view(), (node) => node.type === 'input' && node.props.type === 'checkbox').props.onChange({ target: { checked } });
  toggle(true);
  assert.equal(pending.length, 1, 'no request');
  assert.deepEqual(cardIds(view()), ['a1', 'a2']);
  assert.equal(count(), '共 30 道 · 已加载 4 道 · 其中开放 2 道（只看开放仅筛选已加载的赛题）');
  toggle(false);
  assert.deepEqual(cardIds(view()), ['a1', 'x1', 'a2', 'x2']);
  assert.equal(count(), '共 30 道 · 已显示 4 道');
  toggle(true);
  f.find(view(), (node) => node.props?.['aria-label'] === '按来源筛选').props.onChange({ target: { value: 'arena' } });
  pending[1].resolve(catalogPage(['x3'], { total: 21, hasMore: true }));
  await settle();
  assert.deepEqual(cardIds(view()), []);
  assert.match(text(view()), /已加载的赛题中没有开放的题。可以点“加载更多”继续查找。/);
  assert.doesNotMatch(text(view()), /没有找到匹配赛题/);
});

test('学科 lists the top disciplines from the first answer that has them, and 其他 takes one typed discipline', async (t) => {
  const { f, pending, view, control, button } = await pagedCatalog(t);
  const facets = { top: [{ key: 'materials', count: 1411 }, { key: 'physics', count: 1307 }, { key: '', count: 3 }], otherCount: 75, otherKeys: ['combustion', 'cosmology'] };
  pending[0].resolve(catalogPage(['c1'], { total: 1 }, { disciplineFacets: facets }));
  await settle();
  const options = () => findAll(control('按学科筛选'), (node) => node.type === 'option').map((node) => [node.props.value, text(node)]);
  assert.deepEqual(options(), [['', '全部学科'], ['materials', 'materials'], ['physics', 'physics'], ['__other__', '其他（输入学科）']]);
  assert.equal(f.find(view(), (node) => node.props?.id === 'pg-other-discipline'), undefined);
  // A later answer with other facets does not replace the list.
  control('按来源筛选').props.onChange({ target: { value: 'benchmark' } });
  pending[1].resolve(catalogPage(['c2'], { total: 1 }, { disciplineFacets: { top: [{ key: 'science', count: 237 }], otherKeys: [] } }));
  await settle();
  assert.deepEqual(options().map(([value]) => value), ['', 'materials', 'physics', '__other__']);
  // 其他 with no applied key reads nothing; the typed key is sent on Enter or 筛选.
  const hint = () => f.find(view(), (node) => node.props?.className === 'pg-note pg-catalog-hint');
  assert.equal(hint(), undefined);
  control('按学科筛选').props.onChange({ target: { value: '__other__' } });
  assert.equal(pending.length, 2, 'no read for an empty 其他');
  assert.equal(text(hint()), '输入学科后按回车筛选');
  assert.deepEqual(cardIds(view()), []);
  const other = () => f.find(view(), (node) => node.props?.id === 'pg-other-discipline');
  other().props.onChange({ target: { value: '   ' } });
  other().props.onKeyDown({ key: 'Enter' });
  button('筛选').props.onClick();
  assert.equal(pending.length, 2, 'blank text reads nothing either');
  assert.equal(other().props.list, 'pg-other-discipline-keys');
  assert.deepEqual(findAll(f.find(view(), (node) => node.type === 'datalist'), (node) => node.type === 'option').map((node) => node.props.value), ['combustion', 'cosmology']);
  assert.equal(f.find(view(), (node) => node.type === 'label' && node.props.htmlFor === 'pg-other-discipline') !== undefined, true);
  other().props.onChange({ target: { value: ' combustion ' } });
  assert.equal(text(hint()), '输入学科后按回车筛选');
  other().props.onKeyDown({ key: 'Enter' });
  assert.equal(hint(), undefined);
  assert.deepEqual(pending[2].input, { action: 'catalog', search: '', origin: 'benchmark', discipline: 'combustion', per_page: 20 });
  pending[2].resolve(catalogPage(['c4'], { total: 1 }));
  await settle();
  assert.deepEqual(cardIds(view()), ['c4']);
  other().props.onChange({ target: { value: 'cosmology' } });
  button('筛选').props.onClick();
  assert.deepEqual(pending[3].input, { action: 'catalog', search: '', origin: 'benchmark', discipline: 'cosmology', per_page: 20 });
});

test('manual catalog refresh updates discipline choices while retaining the active filter', async (t) => {
  const { pending, control, button } = await pagedCatalog(t);
  pending[0].resolve(catalogPage(['c1'], { total: 1 }, { disciplineFacets: { top: [{ key: 'materials', count: 100 }], otherKeys: [] } }));
  await settle();
  control('按学科筛选').props.onChange({ target: { value: 'materials' } });
  pending[1].resolve(catalogPage(['c2'], { total: 1 }));
  await settle();
  button('刷新目录').props.onClick();
  assert.equal(pending[2].input.discipline, 'materials');
  assert.equal(pending[2].input.refresh, true);
  pending[2].resolve(catalogPage(['c3'], { total: 1 }, { disciplineFacets: { top: [{ key: 'physics', count: 120 }], otherKeys: [] } }));
  await settle();
  const select = control('按学科筛选');
  assert.equal(select.props.value, 'materials');
  assert.deepEqual(findAll(select, (node) => node.type === 'option').map((node) => node.props.value), ['', 'physics', 'materials', '__other__']);
  button('刷新目录').props.onClick();
  pending[3].resolve(catalogPage(['c4'], { total: 1 }));
  await settle();
  control('按学科筛选').props.onChange({ target: { value: '' } });
  assert.deepEqual(findAll(control('按学科筛选'), (node) => node.type === 'option').map((node) => node.props.value), ['', 'physics', '__other__']);
});

test('without discipline facets the catalog still shows its challenges and 学科 offers only 全部学科 and 其他', async (t) => {
  const { pending, view, control } = await pagedCatalog(t);
  pending[0].resolve(catalogPage(['c1', 'c2'], { total: 2 }, { disciplineFacets: { top: 'broken' } }));
  await settle();
  assert.deepEqual(cardIds(view()), ['c1', 'c2']);
  assert.deepEqual(findAll(control('按学科筛选'), (node) => node.type === 'option').map((node) => node.props.value), ['', '__other__']);
  // A later first page that has them fills the list.
  control('按来源筛选').props.onChange({ target: { value: 'arena' } });
  pending[1].resolve(catalogPage(['c3'], { total: 1 }, { disciplineFacets: { top: [{ key: 'biology', count: 1163 }], otherKeys: [] } }));
  await settle();
  assert.deepEqual(findAll(control('按学科筛选'), (node) => node.type === 'option').map((node) => node.props.value), ['', 'biology', '__other__']);
});

test('an appended page without competitionTable keeps the competition choices and the 比赛信息 row', async (t) => {
  const { pending, view, control, button } = await pagedCatalog(t);
  pending[0].resolve(catalogPage(['c0'], { total: 1 }));
  await settle();
  control('选择比赛').props.onChange({ target: { value: 'competition:bohr-product' } });
  pending[1].resolve(catalogPage(range(0, 20), { total: 30, hasMore: true }));
  await settle();
  const choices = () => findAll(control('选择比赛'), (node) => node.type === 'option').map((node) => node.props.value);
  const before = choices();
  assert.equal(before.length, competitionTable.length + 1);
  assert.match(text(infoRow(view())), /2026\.11\.04 16:00 — 2026\.11\.11 16:00/);
  button('加载更多').props.onClick();
  assert.deepEqual(pending[2].input, { action: 'catalog', search: '', competition: 'bohr-product', period: '2', page: 2, per_page: 20 });
  // The Host answers a page after the first with the challenges only: no competitionTable, no competitions.
  pending[2].resolve({ ok: true, value: { challenges: { items: range(20, 30).map((id) => ({ id, title: id, status: 'open' })), total: 30, hasMore: false } } });
  await settle();
  assert.deepEqual(cardIds(view()), range(0, 30));
  assert.deepEqual(choices(), before);
  assert.equal(control('选择比赛').props.value, 'competition:bohr-product');
  assert.equal(control('选择分期').props.value, '2');
  assert.match(text(infoRow(view())), /2026\.11\.04 16:00 — 2026\.11\.11 16:00/);
  assert.equal(pending.length, 3, 'the missing table does not reset the selector or read again');
  assert.doesNotMatch(text(view()), /已不在列表中/);
});

test('an empty 其他 hides 加载更多 even when the shown list was read for 全部学科', async (t) => {
  const { f, pending, view, control, button } = await pagedCatalog(t);
  pending[0].resolve(catalogPage(range(0, 20), { total: 45, hasMore: true }));
  await settle();
  assert.ok(button('加载更多'));
  control('按学科筛选').props.onChange({ target: { value: '__other__' } });
  assert.equal(pending.length, 1, 'no read for an empty 其他');
  assert.deepEqual(cardIds(view()), []);
  assert.equal(button('加载更多'), undefined, 'the unfiltered list is not paged under 其他');
  assert.equal(liveStatus(view()), '输入学科后按回车筛选', 'the hint is announced');
  const other = () => f.find(view(), (node) => node.props?.id === 'pg-other-discipline');
  assert.equal(other().props.placeholder, '例如 science，按回车筛选');
  // A typed key read for 其他 pages that key's list.
  other().props.onChange({ target: { value: 'science' } });
  other().props.onKeyDown({ key: 'Enter' });
  assert.deepEqual(pending[1].input, { action: 'catalog', search: '', discipline: 'science', per_page: 20 });
  pending[1].resolve(catalogPage(range(0, 20), { total: 25, hasMore: true }));
  await settle();
  button('加载更多').props.onClick();
  assert.deepEqual(pending[2].input, { action: 'catalog', search: '', discipline: 'science', page: 2, per_page: 20 });
});

test('while 其他 waits for a key, earlier failures cannot be retried', async (t) => {
  const { f, pending, view, control, button } = await pagedCatalog(t);
  const failed = { ok: false, error: { code: 'gateway/internal', message: 'upstream returned 503' } };
  pending[0].resolve(catalogPage(range(0, 20), { total: 45, hasMore: true }));
  await settle();
  // A failed append of the unfiltered list, then 其他 with an empty field.
  button('加载更多').props.onClick();
  pending[1].resolve(failed);
  await settle();
  control('按学科筛选').props.onChange({ target: { value: '__other__' } });
  assert.equal(button('重试'), undefined);
  assert.equal(pending.length, 2, 'no append and no unfiltered page 1');
  // A failed page-1 read (提交最多 under 全部学科), then 其他 with an empty field.
  control('按学科筛选').props.onChange({ target: { value: '' } });
  pending[2].resolve(catalogPage(range(0, 20), { total: 45, hasMore: true }));
  await settle();
  control('排序方式').props.onChange({ target: { value: 'attempts' } });
  pending[3].resolve(failed);
  await settle();
  control('按学科筛选').props.onChange({ target: { value: '__other__' } });
  assert.equal(button('重试'), undefined);
  assert.equal(pending.length, 4, 'the failed unfiltered read is not repeated under 其他');
  assert.deepEqual(cardIds(view()), []);
  const other = () => f.find(view(), (node) => node.props?.id === 'pg-other-discipline');
  other().props.onChange({ target: { value: 'science' } });
  assert.equal(button('重试'), undefined);
  other().props.onKeyDown({ key: 'Enter' });
  assert.deepEqual(pending[4].input, { action: 'catalog', search: '', discipline: 'science', sort: 'attempts', per_page: 20 });
  pending[4].resolve(failed);
  await settle();
  button('重试').props.onClick();
  assert.deepEqual(pending[5].input, pending[4].input);
});

// Commit a catalog render as React does: attach refs on the new tree, then run the effects that run every render.
function commitCatalog(f, view, attach) {
  f.effects.length = 0;
  const tree = view();
  attach?.(tree);
  f.effects.splice(0).filter((effect) => effect.deps === undefined).forEach((effect) => effect());
  return tree;
}

const detailsButton = (tree, id) => findAll(tree, (node) => node.type === 'button' && node.props['aria-label'] === `查看详情：Title ${id}`)[0];

test('#55: the last 加载更多 moves focus to the first added card, keeping it on the button while pages load', async (t) => {
  const { f, pending, view, button } = await pagedCatalog(t);
  const dom = focusDom(t);
  pending[0].resolve(catalogPage(range(0, 20), { total: 45, hasMore: true }));
  await settle();
  const more = dom.node('加载更多');
  button('加载更多').props.ref(more);
  dom.focus(more);
  button('加载更多').props.onClick();
  pending[1].resolve(catalogPage(range(20, 40), { total: 45, hasMore: true }));
  await settle();
  commitCatalog(f, view);
  assert.equal(dom.active(), '加载更多', 'a page that is not the last leaves focus on the button');
  button('加载更多').props.onClick();
  pending[2].resolve(catalogPage(range(35, 45), { total: 45, hasMore: false }));
  await settle();
  // The button is gone; focus fell to the page until the new cards render.
  dom.focus(dom.body);
  const cards = {};
  commitCatalog(f, view, (tree) => {
    for (const id of ['c0', 'c35', 'c40', 'c41']) { cards[id] = dom.node(id); detailsButton(tree, id).props.ref(cards[id]); }
  });
  assert.equal(button('加载更多'), undefined);
  assert.equal(dom.active(), 'c40', 'the first card the last page added (c35 to c39 were already shown)');
  // Once only.
  dom.focus(cards.c0);
  commitCatalog(f, view);
  assert.equal(dom.active(), 'c0');
});

test('#55: a last 加载更多 that adds nothing shown focuses the count line, and one without focus moves nothing', async (t) => {
  // An empty page ends the list even though it claims more.
  for (const [label, lastPage, hasMore, openOnly] of [['empty page', [], true, false], ['only closed challenges under 只看开放', ['x1', 'x2'], false, true]]) {
    const { f, pending, view, button } = await pagedCatalog(t);
    const dom = focusDom(t);
    pending[0].resolve(catalogPage(range(0, 20), { total: 22, hasMore: true }));
    await settle();
    if (openOnly) f.find(view(), (node) => node.type === 'input' && node.props.type === 'checkbox').props.onChange({ target: { checked: true } });
    const more = dom.node('加载更多');
    button('加载更多').props.ref(more);
    dom.focus(more);
    button('加载更多').props.onClick();
    pending[1].resolve(catalogPage(lastPage, { total: 22, hasMore }));
    await settle();
    dom.focus(dom.body);
    commitCatalog(f, view, (tree) => {
      const count = findAll(tree, (node) => node.props?.className === 'pg-note pg-catalog-count')[0];
      assert.equal(count.props.tabIndex, -1, label);
      count.props.ref(dom.node('count'));
      // 只看开放 hides the closed cards, so they render no button.
      for (const id of lastPage) assert.equal(detailsButton(tree, id), undefined, label);
    });
    assert.equal(button('加载更多'), undefined, label);
    assert.equal(dom.active(), 'count', label);
  }
  // Focus was elsewhere when the last page arrived: nothing moves.
  const { f, pending, view, button } = await pagedCatalog(t);
  const dom = focusDom(t);
  pending[0].resolve(catalogPage(range(0, 20), { total: 25, hasMore: true }));
  await settle();
  button('加载更多').props.ref(dom.node('加载更多'));
  dom.focus(dom.node('search'));
  button('加载更多').props.onClick();
  pending[1].resolve(catalogPage(range(20, 25), { total: 25, hasMore: false }));
  await settle();
  commitCatalog(f, view, (tree) => { detailsButton(tree, 'c20').props.ref(dom.node('c20')); });
  assert.equal(dom.active(), 'search');
});

test('#55: a failed last 加载更多 keeps the button and its focus', async (t) => {
  const { f, pending, view, button } = await pagedCatalog(t);
  const dom = focusDom(t);
  pending[0].resolve(catalogPage(range(0, 20), { total: 25, hasMore: true }));
  await settle();
  const more = dom.node('加载更多');
  button('加载更多').props.ref(more);
  dom.focus(more);
  button('加载更多').props.onClick();
  pending[1].resolve({ ok: false, error: { code: 'gateway/internal', message: 'upstream returned 503' } });
  await settle();
  commitCatalog(f, view, (tree) => { findAll(tree, (node) => node.props?.className === 'pg-note pg-catalog-count')[0]?.props.ref(dom.node('count')); });
  assert.ok(button('加载更多'), 'the button stays for another try');
  assert.equal(button('加载更多').props['aria-disabled'], undefined);
  assert.equal(dom.active(), '加载更多');
});

test('#55: 加载更多 is aria-disabled while a page-1 read runs, and a press then reads nothing', async (t) => {
  const { pending, button } = await pagedCatalog(t);
  pending[0].resolve(catalogPage(range(0, 20), { total: 25, hasMore: true }));
  await settle();
  assert.equal(button('加载更多').props['aria-disabled'], undefined);
  button('刷新目录').props.onClick();
  await settle();
  assert.equal(pending.length, 2);
  assert.equal(button('加载更多').props['aria-disabled'], true);
  assert.equal(button('加载更多').props.disabled, undefined, 'not disabled, so a focused button keeps focus');
  button('加载更多').props.onClick();
  await settle();
  assert.equal(pending.length, 2, 'the press is ignored');
  pending[1].resolve(catalogPage(range(0, 20), { total: 25, hasMore: true }));
  await settle();
  assert.equal(button('加载更多').props['aria-disabled'], undefined);
});

const bookmarkStorageKey = 'dsh-playground.bookmarks.v1';
async function bookmarkFixture(t, browser = {}, items = [{ id: 'saved-fixture', title: 'Saved fixture', titleZh: '收藏样例' }]) {
  const f = await clientFixture(t, {}, browser);
  const element = f.workbench(undefined).catalog;
  const calls = [];
  const catalog = { ...element, props: { ...element.props, query: async (input) => {
    calls.push(input);
    return input.action === 'challenge'
    ? { ok: true, ...items.find((item) => item.id === input.challengeId), content: '', resources: [] }
    : { ok: true, competitions: { items: [] }, challenges: { items, total: items.length, hasMore: false } };
  } } };
  await f.mount(catalog);
  const catalogTree = () => f.render(catalog.type, catalog.props);
  const bookmark = (id = items[0].id) => {
    const control = f.find(catalogTree(), (node) => node.type?.name === 'BookmarkButton' && node.props.challenge.id === id);
    assert.ok(control);
    return f.render(control.type, control.props);
  };
  const main = f.registrations.get('main');
  const mainTree = f.render(main.Component, { ...main.definition.inject(), useControllerTarget: (select) => select(null),
    useWorkspaces: (select) => select({ phase: 'ready', items: [] }), useSessions: (select) => select({ ids: [], byId: {} }), renderSlot: () => null });
  const home = f.find(mainTree, (node) => node.type?.name === 'HomePanel');
  const homeTree = () => f.render(home.type, home.props);
  return { f, catalog, catalogTree, bookmark, home, homeTree, calls };
}

test('[bookmarks] catalog and drawer toggles share a capped, persistent public-field store with Home', async (t) => {
  const values = new Map();
  const browser = { localStorage: { getItem: (key) => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) } };
  const item = { id: 'saved-fixture', title: 'Saved fixture', titleZh: '收藏样例', token: 'synthetic-secret', cwd: '/private/workspace' };
  const page = await bookmarkFixture(t, browser, [item]);
  assert.equal(page.bookmark().props['aria-pressed'], false);
  assert.equal(page.bookmark().props.type, 'button');
  assert.equal(page.bookmark().props.title, '收藏赛题');
  assert.equal(page.bookmark().props['aria-label'], '收藏赛题：收藏样例');
  const star = page.f.find(page.bookmark(), (node) => node.type?.name === 'BookmarkStar');
  assert.equal(page.f.render(star.type, star.props).props.fill, 'none');
  assert.equal(page.f.render(star.type, star.props).props['aria-hidden'], true);
  const header = page.f.find(page.catalogTree(), (node) => node.props?.className === 'pg-head pg-challenge-head');
  assert.ok(page.f.find(header, (node) => node.type?.name === 'BookmarkButton'));
  const footer = page.f.find(page.catalogTree(), (node) => node.props?.className === 'pg-actions');
  assert.equal(page.f.find(footer, (node) => node.type?.name === 'BookmarkButton'), undefined);
  let stopped = 0;
  page.bookmark().props.onClick({ stopPropagation: () => stopped++ });
  assert.equal(stopped, 1);
  assert.equal(page.bookmark().props['aria-pressed'], true);
  assert.equal(page.bookmark().props.title, '取消收藏');
  assert.equal(page.bookmark().props['aria-label'], '取消收藏：收藏样例');
  assert.equal(page.f.find(page.bookmark(), (node) => node.type?.name === 'BookmarkStar').props.filled, true);
  assert.equal(page.f.find(page.catalogTree(), (node) => node.type?.name === 'ChallengeDetailDrawer'), undefined);
  const stored = JSON.parse(values.get(bookmarkStorageKey));
  assert.deepEqual(Object.keys(stored[0]).sort(), ['id', 'savedAt', 'title', 'titleZh']);
  assert.deepEqual(stored.map(({ id, title, titleZh }) => ({ id, title, titleZh })), [{ id: item.id, title: item.title, titleZh: item.titleZh }]);
  assert.ok(Number.isFinite(stored[0].savedAt));
  assert.doesNotMatch(values.get(bookmarkStorageKey), /synthetic-secret|private/);
  const saved = page.f.find(page.homeTree(), (node) => node.props?.className === 'pg-home-saved');
  assert.match(text(saved), /收藏的赛题.*收藏样例/);
  findAll(saved, (node) => node.type === 'button')[0].props.onClick();
  const drawer = page.f.find(page.homeTree(), (node) => node.type?.name === 'ChallengeDetailDrawer');
  assert.equal(drawer.props.challenge.id, item.id);
  const drawerTree = page.f.render(drawer.type, drawer.props);
  const drawerHeader = page.f.find(drawerTree, (node) => node.props?.className === 'pg-detail-top');
  const drawerBookmark = page.f.find(drawerHeader, (node) => node.type?.name === 'BookmarkButton');
  assert.ok(drawerBookmark);
  assert.equal(page.f.render(drawerBookmark.type, drawerBookmark.props).props['aria-pressed'], true);
  page.f.render(drawerBookmark.type, drawerBookmark.props).props.onClick({ stopPropagation() {} });
  assert.equal(page.bookmark().props['aria-pressed'], false);
  assert.equal(page.f.find(page.homeTree(), (node) => node.props?.className === 'pg-home-saved'), undefined);
  page.bookmark().props.onClick({ stopPropagation() {} });

  const reopened = await bookmarkFixture(t, browser, [item]);
  assert.equal(reopened.bookmark().props['aria-pressed'], true);
  const remove = reopened.f.find(reopened.homeTree(), (node) => node.props?.['aria-label'] === '移除收藏：收藏样例');
  remove.props.onClick();
  assert.equal(reopened.bookmark().props['aria-pressed'], false);
  assert.deepEqual(JSON.parse(values.get(bookmarkStorageKey)), []);
});

test('[bookmarks] keeps the most recent 100 entries, shows five in Home and supports English', async (t) => {
  const items = Array.from({ length: 102 }, (_, index) => ({ id: `fixture-${index}`, title: `Fixture ${index}`, titleZh: `样例 ${index}`, savedAt: index }));
  let persisted = JSON.stringify(items);
  const page = await bookmarkFixture(t, { localStorage: { getItem: (key) => key === bookmarkStorageKey ? persisted : key.endsWith('language') ? 'en' : null,
    setItem: (key, value) => { if (key === bookmarkStorageKey) persisted = value; } } }, [{ id: 'new', title: 'New fixture' }]);
  let saved = page.f.find(page.homeTree(), (node) => node.props?.className === 'pg-home-saved');
  assert.match(text(saved), /Saved challenges/);
  assert.deepEqual(findAll(saved, (node) => node.props?.['aria-haspopup'] === 'dialog').map(text), [101, 100, 99, 98, 97].map((id) => `Fixture ${id}`));
  assert.equal(page.bookmark().props.title, 'Bookmark challenge');
  assert.equal(page.bookmark().props['aria-label'], 'Bookmark challenge: New fixture');
  page.bookmark().props.onClick({ stopPropagation() {} });
  const stored = JSON.parse(persisted);
  assert.equal(stored.length, 100);
  assert.equal(stored[0].id, 'new');
  assert.equal(stored.at(-1).id, 'fixture-3');
  assert.equal(new Set(stored.map(({ id }) => id)).size, 100);
  assert.equal(page.bookmark().props.title, 'Remove bookmark');
  saved = page.f.find(page.homeTree(), (node) => node.props?.className === 'pg-home-saved');
  assert.equal(text(findAll(saved, (node) => node.props?.['aria-haspopup'] === 'dialog')[0]), 'New fixture');
});

test('[bookmarks] persists only catalog metadata and restores it for off-page cards', async (t) => {
  let persisted;
  const item = { id: 'metadata-fixture', title: 'Protein discovery', titleZh: '蛋白质发现', origin: 'benchmark', discipline: 'biology',
    status: 'open', difficulty: 3, attempts: 12, tags: ['enzyme'], token: 'synthetic-secret', authorId: 'private-account',
    resources: [{ content: 'private-material' }], webUrl: 'https://example.test/?token=synthetic-secret' };
  const browser = { localStorage: { getItem: (key) => key === bookmarkStorageKey ? persisted : null,
    setItem: (key, value) => { if (key === bookmarkStorageKey) persisted = value; } } };
  const first = await bookmarkFixture(t, browser, [item]);
  first.bookmark().props.onClick({ stopPropagation() {} });
  const [stored] = JSON.parse(persisted);
  const metadata = { origin: item.origin, discipline: item.discipline, status: item.status, difficulty: item.difficulty,
    attempts: item.attempts, tags: item.tags };
  assert.deepEqual(stored, { id: item.id, title: item.title, titleZh: item.titleZh, savedAt: stored.savedAt, ...metadata });
  assert.doesNotMatch(persisted, /synthetic-secret|private|resources|webUrl/);
  const reopened = await bookmarkFixture(t, browser, []);
  const label = reopened.f.find(reopened.catalogTree(), (node) => node.props?.className === 'pg-filter-check pg-filter-saved');
  reopened.f.find(label, (node) => node.type === 'input').props.onChange({ target: { checked: true } });
  const card = reopened.f.find(reopened.catalogTree(), (node) => node.type?.name === 'BookmarkButton');
  assert.deepEqual(card.props.challenge, stored);
  assert.match(text(reopened.catalogTree()), /蛋白质发现.*biology/);
  assert.equal(reopened.calls.length, 1);
});

test('[bookmarks] saved-only reaches every off-page and legacy bookmark, searches locally and opens details', async (t) => {
  focusDom(t);
  const saved = [
    { id: 'off-page', title: 'Protein discovery', titleZh: '蛋白质发现', origin: 'benchmark', discipline: 'biology', status: 'open', tags: ['enzyme'], savedAt: 3 },
    { id: 'legacy', title: 'Older challenge', titleZh: '旧收藏', savedAt: 2 },
    { id: 'loaded', title: 'Stale title', titleZh: '过期标题', savedAt: 1 },
  ];
  const page = await bookmarkFixture(t, { localStorage: { getItem: (key) => key === bookmarkStorageKey ? JSON.stringify(saved) : null } },
    [{ id: 'loaded', title: 'Fresh title', titleZh: '最新标题', status: 'closed' }, { id: 'unsaved', title: 'Not saved' }]);
  const savedLabel = () => page.f.find(page.catalogTree(), (node) => node.props?.className === 'pg-filter-check pg-filter-saved');
  const input = () => page.f.find(page.catalogTree(), (node) => node.props?.type === 'search');
  const search = (value) => { input().props.onChange({ target: { value } }); input().props.onKeyDown({ key: 'Enter' }); };
  assert.match(text(savedLabel()), /只看收藏.*\(3\)/);
  page.f.find(savedLabel(), (node) => node.type === 'input').props.onChange({ target: { checked: true } });
  assert.deepEqual(cardIds(page.catalogTree()), ['off-page', 'legacy', 'loaded']);
  assert.match(text(page.catalogTree()), /最新标题/);
  assert.doesNotMatch(text(page.catalogTree()), /过期标题|Not saved|加载更多/);
  search('ENZYME');
  assert.deepEqual(cardIds(page.catalogTree()), ['off-page']);
  search('旧收藏');
  assert.deepEqual(cardIds(page.catalogTree()), ['legacy']);
  search('蛋白质');
  assert.equal(page.calls.length, 1, 'saved-only search never queries another catalog page');
  const details = page.f.find(page.catalogTree(), (node) => node.props?.['aria-label'] === '查看详情：蛋白质发现');
  details.props.onClick();
  const drawer = page.f.find(page.catalogTree(), (node) => node.type?.name === 'ChallengeDetailDrawer');
  assert.equal(drawer.props.challenge.id, 'off-page');
  await page.f.mount(drawer);
  assert.equal(page.calls.at(-1).action, 'challenge');
  assert.equal(page.calls.at(-1).challengeId, 'off-page');
});

test('[bookmarks] saved-only combines local filters and updates immediately when Home removes a bookmark', async (t) => {
  const saved = [
    { id: 'open', title: 'Open challenge', titleZh: '开放收藏', origin: 'benchmark', discipline: 'biology', status: 'open', savedAt: 2 },
    { id: 'closed', title: 'Closed challenge', titleZh: '关闭收藏', origin: 'community', discipline: 'physics', status: 'closed', savedAt: 1 },
  ];
  const page = await bookmarkFixture(t, { localStorage: { getItem: (key) => key === bookmarkStorageKey ? JSON.stringify(saved) : null } }, []);
  const savedLabel = () => page.f.find(page.catalogTree(), (node) => node.props?.className === 'pg-filter-check pg-filter-saved');
  page.f.find(savedLabel(), (node) => node.type === 'input').props.onChange({ target: { checked: true } });
  const open = page.f.find(page.catalogTree(), (node) => node.type === 'label' && text(node).includes('只看开放'));
  page.f.find(open, (node) => node.type === 'input').props.onChange({ target: { checked: true } });
  const source = page.f.find(page.catalogTree(), (node) => node.props?.['aria-label'] === '按来源筛选');
  source.props.onChange({ target: { value: 'benchmark' } });
  assert.deepEqual(cardIds(page.catalogTree()), ['open']);
  assert.equal(page.calls.length, 1, 'changing saved-only filters stays local');
  const remove = page.f.find(page.homeTree(), (node) => node.props?.['aria-label'] === '移除收藏：开放收藏');
  remove.props.onClick();
  assert.match(text(savedLabel()), /只看收藏.*\(1\)/);
  assert.deepEqual(cardIds(page.catalogTree()), []);
  assert.match(text(page.catalogTree()), /暂无收藏赛题/);
  assert.doesNotMatch(text(page.catalogTree()), /没有找到匹配赛题|已加载的赛题中没有开放/);
  page.f.find(page.catalogTree(), (node) => node.type === 'button' && text(node) === '显示全部赛题').props.onClick();
  await settle();
  assert.equal(page.f.find(savedLabel(), (node) => node.type === 'input').props.checked, false);
  assert.equal(page.calls.at(-1).origin, 'benchmark', 'returning to all challenges applies the edited catalog filters');
});

test('[bookmarks] empty saved-only filter has an English recovery action and live count', async (t) => {
  const page = await bookmarkFixture(t, { localStorage: { getItem: (key) => key.endsWith('language') ? 'en' : null } });
  const label = () => page.f.find(page.catalogTree(), (node) => node.props?.className === 'pg-filter-check pg-filter-saved');
  assert.match(text(label()), /Saved only/);
  assert.doesNotMatch(text(label()), /\(0\)/);
  page.bookmark().props.onClick({ stopPropagation() {} });
  assert.match(text(label()), /Saved only.*\(1\)/);
  page.f.find(label(), (node) => node.type === 'input').props.onChange({ target: { checked: true } });
  page.bookmark().props.onClick({ stopPropagation() {} });
  assert.match(text(page.catalogTree()), /No saved challenges match/);
  page.f.find(page.catalogTree(), (node) => node.type === 'button' && text(node) === 'Show all challenges').props.onClick();
  assert.deepEqual(cardIds(page.catalogTree()), ['saved-fixture']);
  assert.equal(page.calls.length, 1);
});

for (const mode of ['unavailable', 'invalid JSON', 'invalid shape']) {
  test(`[bookmarks] falls back to memory when storage is ${mode}`, async (t) => {
    const page = await bookmarkFixture(t, { localStorage: {
      getItem: () => { if (mode === 'unavailable') throw Error('Storage denied'); return mode === 'invalid JSON' ? '{' : '{"id":"wrong"}'; },
      setItem: () => { throw Error('Quota exceeded'); },
    } });
    assert.equal(page.bookmark().props['aria-pressed'], false);
    page.bookmark().props.onClick({ stopPropagation() {} });
    assert.equal(page.bookmark().props['aria-pressed'], true);
    assert.match(text(page.homeTree()), /收藏的赛题.*收藏样例/);
    page.bookmark().props.onClick({ stopPropagation() {} });
    assert.equal(page.bookmark().props['aria-pressed'], false);
    assert.equal(page.f.find(page.homeTree(), (node) => node.props?.className === 'pg-home-saved'), undefined);
  });
}

test('[B22] pins All challenges at the top of the competition sidebar above a divider', async (t) => {
  const f = await clientFixture(t, {
    connection: { rpc: { call: async () => ({ ok: true, value: { items: [{ id: 'c1', title: 'Fixture', status: 'open' }], total: 1,
      competitionTable: [{ slug: 's4', name: 'Season 4', status: 'live' }, { slug: 's3', name: 'Season 3', status: 'closed' }] } }) } },
  });
  const { catalog } = f.workbench();
  const tree = await f.mount(catalog);
  const list = f.find(tree, (node) => node.props?.className === 'pg-catalog-competitions');
  const buttons = findAll(list, (node) => node.props?.className === 'pg-catalog-competition');
  assert.match(text(buttons[0]), /全部赛题/);
  assert.match(text(buttons[1]), /Season 4/);
  const children = list.props.children.flat().filter(Boolean);
  assert.equal(children[0], buttons[0]);
  assert.equal(children[1].props?.className, 'pg-catalog-divider');
  const emptyFixture = await clientFixture(t, {
    connection: { rpc: { call: async () => ({ ok: true, value: { items: [], total: 0, competitionTable: [] } }) } },
  });
  const emptyTree = await emptyFixture.mount(emptyFixture.workbench().catalog);
  const emptyList = emptyFixture.find(emptyTree, (node) => node.props?.className === 'pg-catalog-competitions');
  assert.equal(emptyFixture.find(emptyList, (node) => node.props?.className === 'pg-catalog-divider'), undefined);
});

test('[081] catalog cards show soft unstarted and closed notices in zh/en while keeping local practice and handoff enabled', async (t) => {
  const items = [
    { id: 'c-unstarted', title: 'Future Challenge', titleZh: '未开赛题', status: 'open', startsAt: '2099-05-01T04:00:00Z', webUrl: 'https://play.bohrium.com/challenge/c-unstarted' },
    { id: 'c-closed', title: 'Past Challenge', titleZh: '已截止题', status: 'open', deadline: '2020-06-15T12:00:00Z', webUrl: 'https://play.bohrium.com/challenge/c-closed' },
    { id: 'c-open', title: 'Live Challenge', titleZh: '进行中题', status: 'open', startsAt: '2020-01-01T00:00:00Z', endsAt: '2099-01-01T00:00:00Z', webUrl: 'https://play.bohrium.com/challenge/c-open' },
  ];
  for (const [lang, expected] of [
    ['zh', { unstartedPill: '尚未开赛', unstartedNote: /尚未开赛（预计 5 月 1 日 12:00 开赛）· 可先浏览题面与本地准备/, closedPill: '已截止', closedNote: /已截止（6 月 15 日 20:00）· 仍可本地练习，正式提交可能计为赛后或被拒/, handoff: '交给主控', openOnly: '只看开放' }],
    ['en', { unstartedPill: 'Not started yet', unstartedNote: /Not started yet \(opens 2099-05-01 12:00\) · Preview and local prep available/, closedPill: 'Closed', closedNote: /Closed \(2020-06-15 20:00\) · Local practice allowed; official submissions may be late-scored or rejected/, handoff: 'Hand off to controller', openOnly: 'Open only' }],
  ]) {
    const browser = lang === 'en' ? { localStorage: { getItem: (key) => (key.endsWith('language') ? 'en' : null) } } : {};
    const f = await clientFixture(t, {
      connection: { rpc: { call: async () => ({ ok: true, value: { webBase: 'https://play.bohrium.com', competitions: { items: [] }, challenges: { items, total: 3, hasMore: false } } }) } },
    }, browser);
    const handoffs = [];
    const { catalog } = f.workbench('s1', true, { start: (challenge) => handoffs.push(challenge) });
    const panel = await f.mount(catalog);
    const cards = findAll(panel, (node) => node.type === 'article');
    assert.equal(cards.length, 3, lang);

    // Unstarted card: soft notice + warning pill + enabled handoff.
    const unstartedNotice = f.find(cards[0], (node) => node.props?.className === 'pg-lifecycle-notice');
    assert.equal(unstartedNotice.props['data-lifecycle'], 'unstarted', lang);
    assert.match(text(unstartedNotice), expected.unstartedNote, lang);
    assert.ok(text(cards[0]).includes(expected.unstartedPill), lang);
    const unstartedDispatch = f.render(f.find(cards[0], (n) => n.type?.name === 'DispatchChallengeButton').type, f.find(cards[0], (n) => n.type?.name === 'DispatchChallengeButton').props);
    assert.equal(text(unstartedDispatch), expected.handoff, lang);
    assert.equal(unstartedDispatch.props.disabled, false, `unstarted handoff stays enabled (${lang})`);
    unstartedDispatch.props.onClick();

    // Closed card: soft notice + neutral pill + enabled handoff.
    const closedNotice = f.find(cards[1], (node) => node.props?.className === 'pg-lifecycle-notice');
    assert.equal(closedNotice.props['data-lifecycle'], 'closed', lang);
    assert.match(text(closedNotice), expected.closedNote, lang);
    assert.ok(text(cards[1]).includes(expected.closedPill), lang);
    const closedDispatch = f.render(f.find(cards[1], (n) => n.type?.name === 'DispatchChallengeButton').type, f.find(cards[1], (n) => n.type?.name === 'DispatchChallengeButton').props);
    assert.equal(closedDispatch.props.disabled, false, `closed handoff stays enabled (${lang})`);
    closedDispatch.props.onClick();

    // Open card: no lifecycle notice.
    assert.equal(f.find(cards[2], (node) => node.props?.className === 'pg-lifecycle-notice'), undefined, lang);
    assert.deepEqual(handoffs.map((item) => item.id), ['c-unstarted', 'c-closed'], lang);

    // Open-only filter hides both future-start and past-deadline challenges even when raw status is open.
    const openCheckbox = f.find(panel, (node) => node.type === 'label' && text(node).includes(expected.openOnly));
    f.find(openCheckbox, (node) => node.type === 'input').props.onChange({ target: { checked: true } });
    const filtered = f.render(catalog.type, catalog.props);
    assert.deepEqual(cardIds(filtered), ['c-open'], lang);
  }
});

test('[081] open challenges inside an ended competition show a gentle contest_ended notice while keeping the open badge and open-only visibility', async (t) => {
  const competitionTable = [{
    kind: 'competition',
    id: 'scientific-facilities',
    nameZh: '大科学装置专项赛',
    nameEn: 'Scientific Facilities Challenge',
    status: 'ended',
    defaultPeriod: '2',
    periods: [{ slug: '2', labelZh: '第二期', labelEn: 'Period 2', status: 'ended', endAt: '2026-11-28T20:00:00+08:00' }],
  }];
  const items = [
    { id: 'c-open-post', title: 'XAS Open Challenge', titleZh: 'XAS 开放题', status: 'open', webUrl: 'https://play.bohrium.com/challenge/c-open-post' },
    { id: 'c-closed-post', title: 'Closed Challenge', titleZh: '已关闭题', status: 'closed', webUrl: 'https://play.bohrium.com/challenge/c-closed-post' },
  ];
  for (const [lang, expected] of [
    ['zh', { openPill: '开放', closedPill: '已截止', contestNote: /所属赛事已结束 · 题面仍开放赛后练习与提交/, closedNote: /已截止 · 仍可本地练习/, openOnly: '只看开放' }],
    ['en', { openPill: 'Open', closedPill: 'Closed', contestNote: /Competition round ended · Challenge remains open for post-contest practice and submissions/, closedNote: /Closed · Local practice allowed/, openOnly: 'Open only' }],
  ]) {
    const browser = lang === 'en' ? { localStorage: { getItem: (key) => (key.endsWith('language') ? 'en' : null) } } : {};
    const f = await clientFixture(t, {
      connection: { rpc: { call: async () => ({ ok: true, value: { webBase: 'https://play.bohrium.com', competitionTable, challenges: { items, total: 2, hasMore: false } } }) } },
    }, browser);
    const { catalog } = f.workbench('s1', true, { start: () => {} });
    const panel = await f.mount({ ...catalog, props: { ...catalog.props, destination: { value: 'competition:scientific-facilities', period: '2' } } });
    const cards = findAll(panel, (node) => node.type === 'article');
    assert.equal(cards.length, 2, lang);

    // Open challenge in an ended round keeps its original green Open badge and shows the informational contest_ended notice.
    const openNotice = f.find(cards[0], (node) => node.props?.className === 'pg-lifecycle-notice');
    assert.equal(openNotice.props['data-lifecycle'], 'contest_ended', lang);
    assert.match(text(openNotice), expected.contestNote, lang);
    const openBadge = f.find(cards[0], (node) => node.props?.className === 'pg-badge');
    assert.equal(text(openBadge), expected.openPill, lang);
    assert.equal(openBadge.props['data-tone'], 'open', lang);

    // Challenge-level closed state still takes precedence over contest_ended.
    const closedNotice = f.find(cards[1], (node) => node.props?.className === 'pg-lifecycle-notice');
    assert.equal(closedNotice.props['data-lifecycle'], 'closed', lang);
    assert.match(text(closedNotice), expected.closedNote, lang);
    assert.ok(text(cards[1]).includes(expected.closedPill), lang);

    // Open-only filter keeps the post-contest open challenge visible while hiding the closed one.
    const openCheckbox = f.find(panel, (node) => node.type === 'label' && text(node).includes(expected.openOnly));
    f.find(openCheckbox, (node) => node.type === 'input').props.onChange({ target: { checked: true } });
    const filtered = f.render(catalog.type, catalog.props);
    assert.deepEqual(cardIds(filtered), ['c-open-post'], lang);
  }
});
