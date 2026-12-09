import assert from 'node:assert/strict';
import test from 'node:test';
import { publicChallengeUrl } from '../../lib/links.js';
import {
  buttonLabelled,
  challengeCard,
  challengeDetail,
  clientFixture,
  fakeDrawer,
  findAll,
  focusDom,
  isOpenWeb,
  press,
  rerender,
  settle,
  text,
} from './harness.mjs';


test('catalog cards open the challenge web page in a new noopener window', async (t) => {
  const f = await clientFixture(t, { connection: { rpc: { call: async () => ({ ok: true, value: { webBase: 'https://play.bohrium.com',
    competitions: { items: [] }, challenges: { items: [
      { id: 'ai-github-98fdb6f0', title: 'Confirmed', webUrl: 'https://play.bohrium.com/challenge/ai-github-98fdb6f0' },
      { id: 'a b/c', title: 'Encoded', webUrl: 'https://play.bohrium.com/challenge/a%20b%2Fc' },
      { id: 'local', title: 'Local mock', webUrl: 'http://127.0.0.1:15000/challenge/local' },
      { id: 'upper', title: 'Upper https', webUrl: 'HTTPS://PLAY.BOHRIUM.COM/challenge/upper' },
      { id: 'upper-local', title: 'Upper localhost', webUrl: 'HTTP://LOCALHOST:1/challenge/upper-local' },
      { id: 'ipv6', title: 'IPv6 loopback', webUrl: 'http://[::1]:1/challenge/ipv6' },
      { id: 'plain', title: 'Plain http', webUrl: 'http://play.example.test/challenge/plain' },
      { id: 'script', title: 'Script', webUrl: 'javascript:alert(1)' },
      { id: 'data', title: 'Data', webUrl: 'data:text/html,<p>x</p>' },
      { id: 'account', title: 'Account', webUrl: 'https://user:secret@play.bohrium.com/challenge/account' },
      { id: 'none', title: 'Missing' },
    ] } } }) } } });
  const opened = [];
  globalThis.window.open = (...args) => { opened.push(args); return null; };
  // Opening a web page needs no conversation, so the button shows even when task starts are blocked.
  const panel = await f.mount(f.workbench(undefined).catalog);
  const cards = findAll(panel, (node) => node.type === 'article');
  assert.equal(cards.length, 11);
  const buttons = cards.map((card) => findAll(card, isOpenWeb));
  assert.deepEqual(buttons.map((list) => list.length), [1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0]);
  assert.equal(buttons[0][0].props['aria-label'], '在网页中打开：Confirmed');
  assert.equal(buttons[0][0].props.disabled, undefined);
  for (const [button] of buttons.slice(0, 6)) button.props.onClick();
  // The opened address is the parsed one: scheme and host are lowercased.
  assert.deepEqual(opened, [
    ['https://play.bohrium.com/challenge/ai-github-98fdb6f0', '_blank', 'noopener,noreferrer'],
    ['https://play.bohrium.com/challenge/a%20b%2Fc', '_blank', 'noopener,noreferrer'],
    ['http://127.0.0.1:15000/challenge/local', '_blank', 'noopener,noreferrer'],
    ['https://play.bohrium.com/challenge/upper', '_blank', 'noopener,noreferrer'],
    ['http://localhost:1/challenge/upper-local', '_blank', 'noopener,noreferrer'],
    ['http://[::1]:1/challenge/ipv6', '_blank', 'noopener,noreferrer'],
  ]);
});

// Renders the main view with one task session, opens its drawer and returns the drawer's "在网页中打开" buttons.
function drawerWebButtons(f) {
  const main = f.registrations.get('playground.library');
  return async (task, { loadCatalog = false } = {}) => {
    f.unmount(main.Component);
    const session = { id: 's', displayTitle: 'Playground · Fixture', retainedBy: { mainView: 1 }, projectionValues: { playgroundTask: { task, prepared: null, receipt: null } } };
    const props = { ...main.definition.inject(), useSessions: (select) => select({ ids: ['s'], byId: { s: session }, projectionsBySession: {} }),
      useSessionAccess: () => true, refreshProjections: async () => {}, openTask: () => {}, openChat: () => {}, t: (s) => s };
    let tree = f.render(main.Component, props);
    if (loadCatalog) await f.mount(f.find(tree, (n) => n.type?.name === 'CatalogPanel'));
    const row = f.find(tree, (n) => n.type?.name === 'TaskSummaryRow');
    f.find(f.render(row.type, row.props), (n) => n.props?.className === 'pg-task-row-select').props.onClick();
    tree = f.render(main.Component, props);
    const drawer = f.find(tree, (n) => n.type?.name === 'TaskDetailDrawer');
    return findAll(f.render(drawer.type, drawer.props), isOpenWeb);
  };
}

test('the task drawer opens the task challenge; older tasks use their own API base, then the catalog web root', async (t) => {
  const f = await clientFixture(t, { connection: { rpc: { call: async () => ({ ok: true, value: { webBase: 'https://play.bohrium.com',
    competitions: { items: [] }, challenges: { items: [] } } }) } } });
  const opened = [];
  globalThis.window.open = (...args) => { opened.push(args); return null; };
  const drawerFor = drawerWebButtons(f);
  const recorded = await drawerFor({ challengeId: 'ai-github-98fdb6f0', title: 'Fixture', mode: 'participate', webUrl: 'https://play.bohrium.com/challenge/ai-github-98fdb6f0' });
  assert.equal(recorded.length, 1);
  recorded[0].props.onClick();
  // A task recorded before webUrl existed: no button until the catalog reports its web root.
  const legacy = { challengeId: 'a b/c', title: 'Fixture', mode: 'participate' };
  assert.equal((await drawerFor(legacy)).length, 0);
  const rebuilt = await drawerFor(legacy, { loadCatalog: true });
  assert.equal(rebuilt.length, 1);
  rebuilt[0].props.onClick();
  // A legacy task that recorded its API base opens that site, before and after the catalog reports another root.
  const local = { challengeId: 'a b/c', title: 'Fixture', mode: 'participate', baseUrl: 'http://127.0.0.1:15000/api' };
  const ownBase = await drawerFor(local);
  assert.equal(ownBase.length, 1);
  ownBase[0].props.onClick();
  const ownBaseAfterCatalog = await drawerFor(local, { loadCatalog: true });
  assert.equal(ownBaseAfterCatalog.length, 1);
  ownBaseAfterCatalog[0].props.onClick();
  // The recorded base keeps account details, query and hash; the derived link drops them.
  const stripped = await drawerFor({ ...local, baseUrl: 'https://user:secret@staging.example.test/api/?q=1#x' }, { loadCatalog: true });
  assert.equal(stripped.length, 1);
  stripped[0].props.onClick();
  assert.deepEqual(opened, [
    ['https://play.bohrium.com/challenge/ai-github-98fdb6f0', '_blank', 'noopener,noreferrer'],
    ['https://play.bohrium.com/challenge/a%20b%2Fc', '_blank', 'noopener,noreferrer'],
    ['http://127.0.0.1:15000/challenge/a%20b%2Fc', '_blank', 'noopener,noreferrer'],
    ['http://127.0.0.1:15000/challenge/a%20b%2Fc', '_blank', 'noopener,noreferrer'],
    ['https://staging.example.test/challenge/a%20b%2Fc', '_blank', 'noopener,noreferrer'],
  ]);
  for (const webUrl of ['http://play.example.test/challenge/x', 'ftp://play.bohrium.com/challenge/x', 'https://user:secret@play.bohrium.com/challenge/x', 'not a url']) {
    // A rejected recorded address is not replaced by one built from the catalog web root.
    assert.equal((await drawerFor({ challengeId: 'x', title: 'Fixture', mode: 'participate', webUrl }, { loadCatalog: true })).length, 0, webUrl);
  }
  assert.equal(opened.length, 5);
});

// The drawer's copy of the web-root rule must agree with the Host's lib/links.js on the same inputs.
test('legacy drawer tasks build the same challenge URL from their API base as publicChallengeUrl', async (t) => {
  const f = await clientFixture(t, { connection: { rpc: { call: async () => ({ ok: true, value: { webBase: 'https://play.bohrium.com',
    competitions: { items: [] }, challenges: { items: [] } } }) } } });
  const opened = [];
  globalThis.window.open = (...args) => { opened.push(args); return null; };
  const drawerFor = drawerWebButtons(f);
  const id = 'a b/c?d#e';
  // [API base, whether the derived address may be opened]
  for (const [baseUrl, openable] of [
    ['https://play.bohrium.com/api', true],
    ['https://play.bohrium.com/api/', true],
    ['https://play.bohrium.com/', true],
    ['https://host/prefix/api', true],
    ['http://127.0.0.1:15000/api', true],
    ['https://user:secret@host/api', true],
    ['https://user:secret@host:8443/prefix/api?token=secret#frag', true],
    ['https://host/api/?q=1', true],
    ['http://play.example.test/api', false],
    ['https://user:secret@[bad/api', false],
    ['not a url', false],
  ]) {
    const expected = publicChallengeUrl(baseUrl, id);
    for (const loadCatalog of [false, true]) {
      opened.length = 0;
      const buttons = await drawerFor({ challengeId: id, title: 'Fixture', mode: 'participate', baseUrl }, { loadCatalog });
      assert.equal(buttons.length, openable ? 1 : 0, `${baseUrl} → ${expected}`);
      if (!openable) continue;
      buttons[0].props.onClick();
      assert.deepEqual(opened, [[expected, '_blank', 'noopener,noreferrer']], baseUrl);
    }
  }
});

test('legacy drawer tasks derive a web URL only for a non-empty string or finite-number challenge id', async (t) => {
  const f = await clientFixture(t);
  const opened = [];
  globalThis.window.open = (...args) => { opened.push(args); return null; };
  const drawerFor = drawerWebButtons(f);
  const baseUrl = 'https://play.bohrium.com/api';
  const numeric = await drawerFor({ challengeId: 42, title: 'Fixture', mode: 'participate', baseUrl });
  assert.equal(numeric.length, 1);
  numeric[0].props.onClick();
  assert.deepEqual(opened, [[publicChallengeUrl(baseUrl, 42), '_blank', 'noopener,noreferrer']]);
  for (const challengeId of [{ id: 'x' }, ['x'], Number.NaN, Infinity, true]) {
    assert.equal((await drawerFor({ challengeId, title: 'Fixture', mode: 'participate', baseUrl })).length, 0, String(challengeId));
  }
});

// The catalog panel with one card. Detail reads stay pending until a test resolves them, so each
// test controls the order in which reads settle. `open` clicks "查看详情" and mounts the drawer.
async function challengeDrawerHarness(t) {
  const reads = [];
  const call = (_path, _method, { args: { input } }, signal) => {
    if (input.action === 'catalog') return Promise.resolve({ ok: true, value: { webBase: 'https://play.bohrium.com', competitions: { items: [] }, challenges: { items: [challengeCard] } } });
    if (input.action === 'challenge') return new Promise((resolve, reject) => reads.push({ input, signal, resolve, reject }));
    return Promise.resolve({ ok: false, error: { code: 'transport' } });
  };
  const f = await clientFixture(t, { connection: { rpc: { call } } });
  const listeners = new Set();
  globalThis.document = { addEventListener: (type, listener) => { if (type === 'keydown') listeners.add(listener); },
    removeEventListener: (type, listener) => { if (type === 'keydown') listeners.delete(listener); } };
  t.after(() => { delete globalThis.document; });
  const handoffs = [];
  const catalogElement = f.workbench(undefined, false, { start: (challenge) => handoffs.push(challenge) }).catalog;
  await f.mount(catalogElement);
  const catalog = () => f.render(catalogElement.type, catalogElement.props);
  const drawerElement = () => f.find(catalog(), (node) => node.type?.name === 'ChallengeDetailDrawer');
  let current;
  // `attach(tree)` runs between the first render and the mount effects, where React attaches the refs.
  const open = (attach) => {
    f.find(catalog(), buttonLabelled('查看详情')).props.onClick();
    const element = drawerElement();
    f.unmount(element.type);
    f.effects.length = 0;
    const tree = f.render(element.type, element.props);
    attach?.(tree);
    const effects = f.effects.splice(0);
    current = { element, effects, cleanups: effects.map((effect) => effect()) };
    return current;
  };
  const view = () => f.render(current.element.type, current.element.props);
  // What React does when the drawer leaves the tree.
  const unmountDrawer = () => current.cleanups.forEach((cleanup) => cleanup?.());
  const respond = async (index, value) => { reads[index].resolve({ ok: true, value }); await settle(); };
  return { f, reads, listeners, handoffs, open, view, catalog, drawerElement, unmountDrawer, respond, escape: () => [...listeners].forEach((listener) => listener({ key: 'Escape' })) };
}

function selectChallengeTab(harness, label) {
  const tab = harness.f.find(harness.view(), (node) => node.props?.role === 'tab' && text(node) === label);
  tab.props.onClick();
  return harness.view();
}

test('"查看详情" opens a challenge drawer that reads the detail once and shows facts, tags, resources and the web button', async (t) => {
  const h = await challengeDrawerHarness(t);
  const opened = [];
  globalThis.window.open = (...args) => { opened.push(args); return null; };
  const button = h.f.find(h.catalog(), buttonLabelled('查看详情'));
  assert.equal(button.props['aria-label'], '查看详情：合成赛题');
  assert.equal(h.drawerElement(), undefined);
  h.open();
  assert.deepEqual(h.reads.map((read) => read.input), [{ action: 'challenge', challengeId: 'a b/c' }]);
  // Before the read settles the drawer already names the card's challenge.
  let tree = h.view();
  assert.equal(tree.props.className, 'pg-drawer-backdrop');
  const aside = h.f.find(tree, (node) => node.type === 'aside');
  assert.equal(aside.props.role, 'dialog');
  assert.equal(aside.props['aria-modal'], true);
  assert.match(text(tree), /合成赛题[\s\S]*正在读取赛题详情/);
  await h.respond(0, challengeDetail());
  tree = h.view();
  assert.ok(h.f.find(tree, (node) => node.props?.['aria-label'] === '题目编号：a b/c'));
  for (const expected of ['开放', 'physics', '来源 · github', '难度 3 / 5', '提交 12', 'optics', 'fitting']) {
    assert.ok(text(tree).includes(expected), expected);
  }
  tree = selectChallengeTab(h, '资源 · 1');
  for (const expected of ['data.csv', 'dataset', 'input', 'Input table', '来源：https://example.test/data.csv']) {
    assert.ok(text(tree).includes(expected), expected);
  }
  // A resource source is text only: the drawer renders no link at all.
  assert.equal(findAll(tree, (node) => node.type === 'a' || node.props?.href !== undefined).length, 0);
  // Rendering again does not read again.
  h.view();
  assert.equal(h.reads.length, 1);
  findAll(tree, isOpenWeb)[0].props.onClick();
  assert.deepEqual(opened, [['https://play.bohrium.com/challenge/a%20b%2Fc', '_blank', 'noopener,noreferrer']]);
});

test('challenge overview identifies missing scoring and artifact limits and has no discussion tab', async (t) => {
  const harness = await challengeDrawerHarness(t);
  harness.open();
  await harness.respond(0, challengeDetail());
  const tree = harness.view();
  const tabs = findAll(tree, (node) => node.props?.role === 'tab');
  assert.deepEqual(tabs.map((node) => text(node)), ['概览', '题面全文', '资源 · 1']);
  for (const section of ['评分构成', '提交物限制', '提交次数上限']) {
    const panel = harness.f.find(tree, (node) => node.props?.['aria-label'] === section);
    assert.ok(panel, section);
    assert.match(text(panel), /未查到/);
    assert.doesNotMatch(text(panel), /\d/);
  }
});

test('the detail drawer labels a stated daily limit and opens the existing participation confirmation', async (t) => {
  const h = await challengeDrawerHarness(t);
  h.open();
  await h.respond(0, challengeDetail({ content: '每人每天最多提交 3 次。' }));
  const tree = h.view();
  const panel = h.f.find(tree, (node) => node.props?.['aria-label'] === '提交次数上限');
  assert.match(text(panel), /题面写明每天最多提交 3 次/);
  h.f.find(tree, buttonLabelled('开始参赛任务')).props.onClick();
  assert.equal(h.drawerElement(), undefined);
  const overlay = h.f.registrations.get('playground.task-start');
  const { taskRequest } = overlay.definition.inject().hooks;
  assert.deepEqual(taskRequest.getSnapshot(), { id: 'a b/c', title: '合成赛题', mode: 'participate' });
  assert.equal(h.handoffs.length, 0);
});

test('the challenge statement is collapsed until "展开题面" and then shows plain text with its line breaks', async (t) => {
  const h = await challengeDrawerHarness(t);
  h.open();
  // The note's number is the Host's `contentLimit`, not a number written into the Client.
  await h.respond(0, challengeDetail({ content: '# Heading\n\n**bold** line 2', truncated: true, contentLimit: 1234 }));
  let tree = selectChallengeTab(h, '题面全文');
  assert.equal(h.f.find(tree, (node) => node.type === 'pre'), undefined);
  assert.doesNotMatch(text(tree), /Heading/);
  const toggle = h.f.find(tree, buttonLabelled('展开题面'));
  assert.equal(toggle.props['aria-expanded'], false);
  toggle.props.onClick();
  tree = h.view();
  const statement = h.f.find(tree, (node) => node.type === 'pre');
  assert.equal(statement.props.className, 'pg-statement');
  // The statement is one text child, unchanged: no markdown rendering, line breaks kept.
  assert.deepEqual(statement.props.children, ['# Heading\n\n**bold** line 2']);
  assert.equal(h.f.find(tree, buttonLabelled('收起题面')).props['aria-expanded'], true);
  assert.match(text(tree), /题面超过 1234 字，这里只显示前 1234 字/);
  assert.doesNotMatch(text(tree), /50000/);
  h.f.find(tree, buttonLabelled('收起题面')).props.onClick();
  assert.equal(h.f.find(h.view(), (node) => node.type === 'pre'), undefined);
});

test('a truncated statement without a usable contentLimit names no number', async (t) => {
  for (const contentLimit of [undefined, 0, -1, 1.5, '50000']) {
    const h = await challengeDrawerHarness(t);
    h.open();
    await h.respond(0, challengeDetail({ truncated: true, ...(contentLimit === undefined ? {} : { contentLimit }) }));
    h.f.find(selectChallengeTab(h, '题面全文'), buttonLabelled('展开题面')).props.onClick();
    const content = text(h.view());
    assert.match(content, /题面过长，这里只显示前一部分；完整题面请在网页中查看。/, String(contentLimit));
    assert.doesNotMatch(content, /题面超过/, String(contentLimit));
    h.unmountDrawer();
  }
});

test('repeated challenge tags render once each, with unique keys', async (t) => {
  const h = await challengeDrawerHarness(t);
  h.open();
  await h.respond(0, challengeDetail({ tags: ['optics', 'fitting', 'optics', 'fitting', 'optics'] }));
  const list = h.f.find(h.view(), (node) => node.type === 'ul' && node.props['aria-label'] === '标签');
  const items = findAll(list, (node) => node.type === 'li');
  assert.deepEqual(items.map((item) => item.props.key), ['optics', 'fitting']);
  assert.deepEqual(items.map((item) => text(item)), ['optics', 'fitting']);
});

test('the challenge drawer subscribes to Escape once and calls the newest close', async (t) => {
  const h = await challengeDrawerHarness(t);
  const opened = h.open();
  assert.equal(h.listeners.size, 1);
  // A catalog re-render hands the drawer a new close function; the Escape effect must not resubscribe.
  const next = h.drawerElement();
  assert.notEqual(next.props.close, opened.element.props.close);
  let closed = 0;
  const { ran } = rerender(h.f, { type: next.type, props: { ...next.props, close: () => { closed += 1; } } }, opened.effects);
  assert.equal(ran, 0);
  assert.equal(h.listeners.size, 1);
  h.escape();
  assert.equal(closed, 1);
  assert.equal(h.reads[0].signal.aborted, true);
});

test('a gated challenge statement asks the user to read it on the web', async (t) => {
  const h = await challengeDrawerHarness(t);
  h.open();
  await h.respond(0, challengeDetail({ contentGated: true, content: '' }));
  const tree = selectChallengeTab(h, '题面全文');
  assert.match(text(tree), /题面需要权限，请在网页中查看/);
  assert.equal(h.f.find(tree, buttonLabelled('展开题面')), undefined);
  assert.equal(findAll(tree, isOpenWeb).length, 1);
});

test('the challenge drawer closes from its button, the backdrop and Escape, aborting the read; reopening reads again', async (t) => {
  const h = await challengeDrawerHarness(t);
  const closers = [
    ['button', () => h.f.find(h.view(), (node) => node.type === 'button' && node.props['aria-label'] === '关闭赛题详情').props.onClick()],
    ['backdrop', () => h.view().props.onMouseDown()],
    ['escape', () => h.escape()],
  ];
  for (const [index, [label, closeIt]] of closers.entries()) {
    h.open();
    assert.equal(h.reads.length, index + 1, label);
    assert.equal(h.listeners.size, 1, label);
    // A press inside the drawer stays inside it.
    let stopped = false;
    h.f.find(h.view(), (node) => node.type === 'aside').props.onMouseDown({ stopPropagation: () => { stopped = true; } });
    assert.equal(stopped, true);
    assert.ok(h.drawerElement(), label);
    closeIt();
    assert.equal(h.drawerElement(), undefined, label);
    assert.equal(h.reads[index].signal.aborted, true, label);
    h.unmountDrawer();
    assert.equal(h.listeners.size, 0, label);
    // A late answer to the aborted read changes nothing.
    await h.respond(index, challengeDetail({ titleZh: 'Late title' }));
    assert.doesNotMatch(text(h.view()), /Late title/, label);
  }
});

test('only the newest challenge read updates the drawer', async (t) => {
  const h = await challengeDrawerHarness(t);
  h.open();
  h.f.find(h.view(), (node) => node.type === 'button' && node.props['aria-label'] === '关闭赛题详情').props.onClick();
  h.unmountDrawer();
  h.open();
  assert.equal(h.reads.length, 2);
  assert.equal(h.reads[1].signal.aborted, false);
  await h.respond(1, challengeDetail({ titleZh: 'Fresh title' }));
  await h.respond(0, challengeDetail({ titleZh: 'Stale title' }));
  const content = text(h.view());
  assert.match(content, /Fresh title/);
  assert.doesNotMatch(content, /Stale title/);
});

test('a failed challenge read shows a fixed message and "重试" without tokens or local paths', async (t) => {
  const h = await challengeDrawerHarness(t);
  h.open();
  const leaks = /secret-token|Bearer|Users|someone|upstream|\/home\//;
  // A business throw that reaches the Client as a gateway error.
  h.reads[0].resolve({ ok: false, error: { code: 'gateway/internal', message: 'upstream said no' } });
  await settle();
  let tree = h.view();
  // Cause-neutral: the same text covers network, missing challenge, access and an old Host.
  assert.match(text(h.f.find(tree, (node) => node.props?.role === 'alert')), /^赛题详情读取失败，请稍后重试，或在网页中查看。$/);
  assert.doesNotMatch(text(tree), leaks);
  h.f.find(tree, buttonLabelled('重试')).props.onClick();
  assert.equal(h.reads.length, 2);
  assert.deepEqual(h.reads[1].input, { action: 'challenge', challengeId: 'a b/c' });
  // A failure inside the result is shown the same way.
  await h.respond(1, { ok: false, error: { message: 'Bearer secret-token at C:\\Users\\someone\\x and /home/someone' } });
  tree = h.view();
  assert.match(text(tree), /赛题详情读取失败/);
  assert.doesNotMatch(text(tree), leaks);
  h.f.find(tree, buttonLabelled('重试')).props.onClick();
  h.reads[2].reject(new Error('Bearer secret-token'));
  await settle();
  assert.doesNotMatch(text(h.view()), leaks);
  h.f.find(h.view(), buttonLabelled('重试')).props.onClick();
  await h.respond(3, challengeDetail());
  tree = h.view();
  assert.equal(h.f.find(tree, (node) => node.props?.role === 'alert'), undefined);
  assert.match(text(selectChallengeTab(h, '资源 · 1')), /data\.csv/);
});

test('the drawer handoff closes the drawer and sends the same catalog challenge', async (t) => {
  const h = await challengeDrawerHarness(t);
  h.open();
  await h.respond(0, challengeDetail());
  const start = h.f.find(h.view(), (node) => node.type?.name === 'DispatchChallengeButton');
  const button = h.f.render(start.type, start.props);
  assert.equal(text(button), '交给主控');
  button.props.onClick();
  assert.equal(h.drawerElement(), undefined);
  const overlay = h.f.registrations.get('playground.task-start').definition.inject();
  assert.equal(overlay.hooks.taskRequest.getSnapshot(), null);
  assert.deepEqual(h.handoffs, [{ id: 'a b/c', title: '合成赛题' }]);
});

test('the card body and detail button open the drawer while web and handoff stay separate', async (t) => {
  const h = await challengeDrawerHarness(t);
  const opened = [];
  globalThis.window.open = (url) => opened.push(url);
  const card = h.f.find(h.catalog(), (node) => node.type === 'article');
  const details = h.f.find(card, buttonLabelled('查看详情'));
  assert.equal(details.props['aria-haspopup'], 'dialog');
  assert.equal(details.props.tabIndex, undefined);
  const bodyClick = { target: { closest: () => null } };
  const buttonClick = { target: { closest: (selector) => selector.includes('button') ? {} : null } };
  globalThis.window.getSelection = () => 'selected challenge text';
  card.props.onClick(bodyClick);
  assert.equal(h.drawerElement(), undefined);
  globalThis.window.getSelection = () => '';
  card.props.onClick(bodyClick);
  assert.ok(h.drawerElement());
  const drawer = h.drawerElement();
  const drawerTree = h.f.render(drawer.type, drawer.props);
  h.f.find(drawerTree, (node) => node.props?.['aria-label'] === '关闭赛题详情').props.onClick();
  h.f.find(card, isOpenWeb).props.onClick();
  card.props.onClick(buttonClick);
  assert.deepEqual(opened, [challengeCard.webUrl]);
  assert.equal(h.drawerElement(), undefined);
  const handoff = h.f.find(card, (node) => node.type?.name === 'DispatchChallengeButton');
  h.f.render(handoff.type, handoff.props).props.onClick();
  card.props.onClick(buttonClick);
  assert.deepEqual(h.handoffs, [{ id: challengeCard.id, title: challengeCard.titleZh }]);
  assert.equal(h.drawerElement(), undefined);
  details.props.onClick();
  assert.ok(h.drawerElement());
});

test('#55: the challenge drawer moves focus to its title, keeps Tab inside and gives focus back to 查看详情', async (t) => {
  const h = await challengeDrawerHarness(t);
  const dom = focusDom(t);
  const opener = dom.node('查看详情');
  const drawer = fakeDrawer(dom);
  dom.focus(opener);
  h.open(drawer.attach);
  assert.equal(dom.active(), 'title', 'opening moves focus into the drawer');
  assert.equal(findAll(h.view(), (node) => node.props?.className === 'pg-drawer-title')[0].props.tabIndex, -1);
  // Shift+Tab from the title and from the first item wraps to the last visible item; Tab from it wraps to the first.
  assert.equal(press(h.listeners, 'Tab', { shiftKey: true }), true);
  assert.equal(dom.active(), 'last', 'the hidden item is skipped');
  assert.equal(press(h.listeners, 'Tab'), true);
  assert.equal(dom.active(), 'first');
  assert.equal(press(h.listeners, 'Tab', { shiftKey: true }), true);
  assert.equal(dom.active(), 'last');
  // Inside the drawer the browser moves focus as usual.
  dom.focus(drawer.items[1]);
  assert.equal(press(h.listeners, 'Tab'), false);
  assert.equal(press(h.listeners, 'Tab', { shiftKey: true }), false);
  // Focus that fell to the page comes back in; focus something else holds is left alone.
  dom.focus(dom.body);
  assert.equal(press(h.listeners, 'Tab'), true);
  assert.equal(dom.active(), 'first');
  dom.focus(dom.body);
  assert.equal(press(h.listeners, 'Tab', { shiftKey: true }), true);
  assert.equal(dom.active(), 'last');
  dom.focus(opener);
  assert.equal(press(h.listeners, 'Tab'), false);
  assert.equal(dom.active(), '查看详情');
  // From the tabIndex -1 list at the end, where no item follows, Tab wraps; Shift+Tab is left to the browser.
  dom.focus(drawer.list);
  assert.equal(press(h.listeners, 'Tab'), true);
  assert.equal(dom.active(), 'first');
  dom.focus(drawer.list);
  assert.equal(press(h.listeners, 'Tab', { shiftKey: true }), false);
  // Other keys are left alone.
  assert.equal(press(h.listeners, 'a'), false);
  const closers = [
    ['button', () => h.f.find(h.view(), (node) => node.type === 'button' && node.props['aria-label'] === '关闭赛题详情').props.onClick()],
    ['backdrop', () => h.view().props.onMouseDown()],
    ['escape', () => press(h.listeners, 'Escape')],
  ];
  for (const [label, closeIt] of closers) {
    h.unmountDrawer();
    dom.focus(opener);
    h.open(drawer.attach);
    assert.equal(dom.active(), 'title', label);
    closeIt();
    assert.equal(h.drawerElement(), undefined, label);
    assert.equal(dom.active(), '查看详情', `${label} gives focus back to the button that opened the drawer`);
    h.unmountDrawer();
    assert.equal(dom.active(), '查看详情', `${label}: unmounting afterwards does not move focus again`);
  }
});

test('#55: the challenge drawer falls back to the catalog heading, and handoff gives focus back first', async (t) => {
  const h = await challengeDrawerHarness(t);
  const dom = focusDom(t);
  const heading = dom.node('选择比赛或赛题');
  const catalogHeading = h.f.find(h.catalog(), (node) => node.type === 'h2');
  assert.equal(text(catalogHeading), '选择比赛或赛题');
  assert.equal(catalogHeading.props.tabIndex, -1);
  catalogHeading.props.ref(heading);
  const drawer = fakeDrawer(dom);
  // The opener is no longer in the page: the catalog heading takes focus.
  const gone = dom.node('查看详情', { isConnected: false });
  dom.focus(gone);
  h.open(drawer.attach);
  h.view().props.onMouseDown();
  assert.equal(dom.active(), '选择比赛或赛题');
  h.unmountDrawer();
  // Nothing had focus when the drawer opened (a mouse click that does not focus, a programmatic open): body is
  // always connected but is not a place to return to, so the heading takes focus.
  dom.focus(dom.body);
  h.open(drawer.attach);
  press(h.listeners, 'Escape');
  assert.equal(dom.active(), '选择比赛或赛题');
  h.unmountDrawer();
  const opener = dom.node('查看详情');
  dom.focus(opener);
  h.open(drawer.attach);
  await h.respond(1, challengeDetail());
  const start = h.f.find(h.view(), (node) => node.type?.name === 'DispatchChallengeButton');
  h.f.render(start.type, start.props).props.onClick();
  assert.equal(h.drawerElement(), undefined);
  assert.equal(dom.active(), '查看详情');
  assert.deepEqual(h.handoffs, [{ id: 'a b/c', title: '合成赛题' }]);
  h.unmountDrawer();
  // A drawer its parent removes while focus was inside gives focus back when it unmounts.
  dom.focus(opener);
  h.open(drawer.attach);
  dom.focus(dom.body);
  h.unmountDrawer();
  assert.equal(dom.active(), '查看详情');
});

test('#55: the drawer leaves keys to another dialog, to a handler that took them, and Tab alone while it is hidden', async (t) => {
  const h = await challengeDrawerHarness(t);
  const dom = focusDom(t);
  const opener = dom.node('查看详情');
  const drawer = fakeDrawer(dom);
  dom.focus(opener);
  h.open(drawer.attach);
  // A host dialog above the drawer, outside it: its keys are its own. `closest` matches the selector's parts
  // against the owner (`[attr="value"]` or a tag name), so each kind of host dialog is recognised only through
  // the selector the drawer uses.
  const matches = (owner, selector) => selector.split(',').some((part) => {
    const attribute = /^\[([\w-]+)="([^"]*)"\]$/.exec(part.trim());
    return attribute ? owner.attributes[attribute[1]] === attribute[2] : owner.tagName === part.trim().toUpperCase();
  });
  const owners = [
    ['aria-modal dialog', { tagName: 'DIV', attributes: { role: 'dialog', 'aria-modal': 'true' } }],
    ['role=dialog', { tagName: 'DIV', attributes: { role: 'dialog' } }],
    ['role=alertdialog', { tagName: 'DIV', attributes: { role: 'alertdialog' } }],
    ['native <dialog>', { tagName: 'DIALOG', attributes: {} }],
  ];
  for (const [label, owner] of owners) {
    const hostButton = dom.node('host button', { closest: (selector) => (matches(owner, selector) ? owner : null) });
    dom.focus(hostButton);
    assert.equal(press(h.listeners, 'Tab'), false, `${label}: Tab inside another dialog is not intercepted`);
    assert.equal(press(h.listeners, 'Tab', { shiftKey: true }), false, label);
    assert.equal(dom.active(), 'host button', label);
    press(h.listeners, 'Escape');
    assert.ok(h.drawerElement(), `${label}: Escape in another dialog does not close the drawer`);
    assert.equal(dom.active(), 'host button', `${label}: nor gives focus back behind that dialog`);
    // With focus on body the focus rule alone would let both keys through, so only the dialog check decides here.
    dom.focus(dom.body);
    assert.equal(press(h.listeners, 'Tab', { target: hostButton }), false, `${label}: the dialog check alone leaves Tab`);
    press(h.listeners, 'Escape', { target: hostButton });
    assert.ok(h.drawerElement(), `${label}: the dialog check alone leaves Escape`);
    assert.equal(dom.active(), 'body', label);
  }
  // An Escape a handler already took is left alone too, even from inside the drawer.
  dom.focus(drawer.items[0]);
  press(h.listeners, 'Escape', { defaultPrevented: true });
  assert.ok(h.drawerElement());
  assert.equal(dom.active(), 'first');
  // A target whose nearest dialog is the drawer itself is the drawer's own.
  const inner = dom.node('inner', { closest: () => drawer.dialog, order: drawer.items[0].order + 0.5 });
  drawer.items.splice(1, 0, inner);
  const contains = drawer.dialog.contains;
  drawer.dialog.contains = (target) => target === inner || contains(target);
  dom.focus(inner);
  // Undisplayed (the workbench is hidden but still mounted): Tab is left to the browser, from anywhere.
  drawer.dialog.getClientRects = () => [];
  for (const target of [dom.body, drawer.title, drawer.items.at(-2)]) {
    dom.focus(target);
    assert.equal(press(h.listeners, 'Tab'), false, `hidden drawer, Tab from ${target.name}`);
    assert.equal(press(h.listeners, 'Tab', { shiftKey: true }), false, `hidden drawer, Shift+Tab from ${target.name}`);
    assert.equal(dom.active(), target.name);
  }
  // Displayed again, the trap works.
  delete drawer.dialog.getClientRects;
  dom.focus(drawer.items.at(-2));
  assert.equal(press(h.listeners, 'Tab'), true);
  assert.equal(dom.active(), 'first');
  dom.focus(inner);
  press(h.listeners, 'Escape');
  assert.equal(h.drawerElement(), undefined, 'Escape from the drawer\'s own dialog closes it');
  assert.equal(dom.active(), '查看详情');
});

test('#55: Escape closes the drawer only while it is displayed and focus is inside it or on body', async (t) => {
  const h = await challengeDrawerHarness(t);
  const dom = focusDom(t);
  const opener = dom.node('查看详情');
  const drawer = fakeDrawer(dom);
  const reopen = () => { h.unmountDrawer(); dom.focus(opener); h.open(drawer.attach); };
  dom.focus(opener);
  h.open(drawer.attach);
  // Focus on DSH chrome that is not a dialog (the sidebar, the chat composer): the Escape is not the drawer's.
  const sidebar = dom.node('DSH sidebar');
  dom.focus(sidebar);
  assert.equal(press(h.listeners, 'Escape'), false);
  assert.ok(h.drawerElement(), 'Escape from focus outside the drawer does not close it');
  assert.equal(dom.active(), 'DSH sidebar', 'nor moves focus');
  // Undisplayed (the workbench is hidden but still mounted): Escape is left alone even from inside or body.
  drawer.dialog.getClientRects = () => [];
  for (const target of [drawer.title, drawer.items[0], dom.body]) {
    dom.focus(target);
    press(h.listeners, 'Escape');
    assert.ok(h.drawerElement(), `hidden drawer, Escape from ${target.name}`);
    assert.equal(dom.active(), target.name, `hidden drawer, Escape from ${target.name} moves no focus`);
  }
  // Displayed (a box, or no layout information at all): Escape from inside the drawer or from body closes it and
  // gives focus back to the opener.
  for (const [label, rects, target] of [['inside', () => [{}], () => drawer.items[1]], ['body', undefined, () => dom.body]]) {
    reopen();
    if (rects) drawer.dialog.getClientRects = rects; else delete drawer.dialog.getClientRects;
    dom.focus(target());
    press(h.listeners, 'Escape');
    assert.equal(h.drawerElement(), undefined, `Escape from ${label} closes the drawer`);
    assert.equal(dom.active(), '查看详情', `Escape from ${label} gives focus back to 查看详情`);
  }
});
