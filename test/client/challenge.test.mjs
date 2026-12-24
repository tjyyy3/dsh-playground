import assert from 'node:assert/strict';
import { collaborationMapCss } from '../../src/client/controller/collaboration-map-styles.js';
import { catalogCss, challengeDetailCss } from '../../src/client/catalog/styles.js';
import test from 'node:test';
import { publicChallengeUrl } from '../../lib/links.js';
import {
  buttonLabeled,
  buttonLabelled,
  challengeCard,
  challengeDetail,
  challengeDrawerHarness,
  clientFixture,
  codexSidebarFixture,
  fakeDocument,
  fakeDrawer,
  findAll,
  focusDom,
  heading,
  homeFixture,
  homeReply,
  homeSectionReply,
  isOpenWeb,
  jumpToChallengeSection,
  press,
  railAccount,
  railBase,
  railChallenge,
  renderWithEffects,
  rerender,
  rightRailFixture,
  settle,
  submitFinal,
  text,
  view,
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
  tree = jumpToChallengeSection(h, '资源 · 1');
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

test('the challenge drawer opens <site root>/discuss with noopener for safe bases and hides Discuss for unsafe bases', async (t) => {
  const opened = [];
  const openDrawer = async (webBase) => {
    const call = (_path, _method, { args: { input } }) => {
      if (input.action === 'catalog') return Promise.resolve({ ok: true, value: { webBase, competitions: { items: [] }, challenges: { items: [challengeCard] } } });
      if (input.action === 'challenge') return Promise.resolve({ ok: true, value: challengeDetail() });
      return Promise.resolve({ ok: false, error: { code: 'transport' } });
    };
    const f = await clientFixture(t, { connection: { rpc: { call } } });
    globalThis.window.open = (...args) => { opened.push(args); return null; };
    const catalogElement = f.workbench(undefined, false, { start() {} }).catalog;
    await f.mount(catalogElement);
    const updatedCatalog = f.workbench(undefined, false, { start() {} }).catalog;
    const catalog = () => f.render(updatedCatalog.type, { ...updatedCatalog.props, webBase });
    f.find(catalog(), buttonLabelled('查看详情')).props.onClick();
    const drawer = f.find(catalog(), (node) => node.type?.name === 'ChallengeDetailDrawer');
    return { f, tree: f.render(drawer.type, drawer.props) };
  };
  for (const [webBase, expected] of [
    ['https://play.bohrium.com', 'https://play.bohrium.com/discuss'],
    ['https://user:secret@example.test/tenant/api?token=1#h', 'https://example.test/tenant/discuss'],
    ['http://127.0.0.1:15000/api', 'http://127.0.0.1:15000/discuss'],
  ]) {
    opened.length = 0;
    const { f, tree } = await openDrawer(webBase);
    const discuss = f.find(tree, buttonLabelled('讨论区'));
    assert.ok(discuss, webBase);
    discuss.props.onClick();
    assert.deepEqual(opened, [[expected, '_blank', 'noopener,noreferrer']], webBase);
  }
  for (const webBase of [undefined, '', 'http://play.example.test', 'javascript:alert(1)', 'data:text/html,x', 'not a url']) {
    const { f, tree } = await openDrawer(webBase);
    assert.equal(f.find(tree, buttonLabelled('讨论区')), undefined, String(webBase));
    assert.equal(findAll(tree, isOpenWeb).length, 1, String(webBase));
  }
});

test('statement contrast and toolbar button styling stay scoped to their intended elements', () => {
  assert.match(challengeDetailCss, /\.pg-statement-body\{color:var\(--pg-text\);opacity:1\}/);
  assert.match(challengeDetailCss, /\.pg-challenge-drawer \.pg-statement-body :is\(h1,h2,h3,h4,h5,h6,p,li,strong,em,span,td,th,pre,code,\.katex,\.katex \*\)\{color:var\(--pg-text\);opacity:1\}/);
  assert.match(challengeDetailCss, /\.pg-challenge-drawer \.pg-statement-body a\{color:var\(--pg-accent\)\}/);
  assert.match(challengeDetailCss, /\.pg-challenge-drawer \.pg-statement-body blockquote\{color:var\(--pg-muted\)\}/);
  assert.doesNotMatch(catalogCss, /\.pg-detail-web::after/);
  assert.match(challengeDetailCss, /\.pg-detail-web::after,\.pg-detail-discuss::after\{content:' ↗'\}/);
  assert.match(collaborationMapCss, /\.pg-collaboration-toolbar > \.pg-button, \.pg-collaboration-toolbar > \.pg-solution-actions > \.pg-button\{[^}]*border-color:transparent/);
  assert.doesNotMatch(collaborationMapCss, /\.pg-collaboration-toolbar\s+\.pg-button\s*\{/);
});

test('the overview jumps to the statement and reports the round deadline in Beijing', async (t) => {
  const h = await challengeDrawerHarness(t);
  h.open();
  await h.respond(0, challengeDetail({ roundEndAt: '2026-12-04T12:00:00+00:00' }));
  const tree = h.view();
  assert.deepEqual(findAll(h.f.find(tree, (n) => n.type === 'nav'), (n) => n.type === 'button').map(text), ['概览', '题面全文', '资源 · 1']);
  assert.deepEqual(findAll(tree, (n) => n.props?.['data-section']).map((n) => n.props['data-section']), ['overview', 'statement', 'resources']);
  assert.doesNotMatch(text(tree), /评分方式和交付要求以题面为准/);
  assert.match(text(tree), /本轮截止：12 月 4 日 20:00（北京时间）/);
  let scrolled = false;
  h.f.find(tree, (n) => n.props?.className === 'pg-detail-body').props.ref.current = {};
  h.f.find(tree, (n) => n.props?.['data-section'] === 'statement').props.ref({ scrollIntoView() { scrolled = true; } });
  h.f.find(tree, buttonLabelled('题面全文')).props.onClick();
  assert.ok(scrolled);
  const shown = h.view();
  assert.equal(text(h.f.find(shown, (n) => n.props?.['aria-current'] === 'location')), '题面全文');
  assert.equal(text(h.f.find(shown, (n) => n.type === 'pre')), challengeDetail().content);
});

test('an empty statement retains the official web entry and a null deadline stays absent', async (t) => {
  const h = await challengeDrawerHarness(t);
  h.open();
  await h.respond(0, challengeDetail({ content: '  ', roundEndAt: null }));
  assert.doesNotMatch(text(h.view()), /本轮截止/);
  h.f.find(h.view(), buttonLabelled('题面全文')).props.onClick();
  assert.match(text(h.view()), /暂无可读题面/);
  assert.equal(findAll(h.view(), isOpenWeb).length, 1);
});

test('statement quota keeps total and unspecified periods distinct', async (t) => {
  for (const [content, expected] of [['每人限 5 次', '累计最多提交 5 次'], ['at most 2 submissions', '题面写明最多提交 2 次']]) {
    const h = await challengeDrawerHarness(t);
    h.open();
    await h.respond(0, challengeDetail({ content }));
    assert.ok(text(h.f.find(h.view(), (n) => n.props?.['aria-label'] === '提交次数上限')).includes(expected));
    h.unmountDrawer();
  }
});

test('the detail drawer labels a stated daily limit and opens the existing participation confirmation from the secondary menu', async (t) => {
  const h = await challengeDrawerHarness(t);
  h.open();
  await h.respond(0, challengeDetail({ content: '每人每天最多提交 3 次。' }));
  let tree = h.view();
  const panel = h.f.find(tree, (node) => node.props?.['aria-label'] === '提交次数上限');
  assert.match(text(panel), /题面写明每天最多提交 3 次/);
  assert.equal(h.f.find(tree, buttonLabelled('开始参赛任务')), undefined);
  assert.equal(h.f.find(tree, (node) => node.props?.role === 'menu'), undefined);
  const moreTrigger = h.f.find(tree, (node) => node.type === 'button' && node.props['aria-label'] === '更多开题方式');
  assert.ok(moreTrigger);
  assert.equal(moreTrigger.props['aria-haspopup'], 'menu');
  assert.equal(moreTrigger.props['aria-expanded'], false);
  moreTrigger.props.onClick();
  tree = h.view();
  const menu = h.f.find(tree, (node) => node.props?.role === 'menu');
  assert.ok(menu);
  const standaloneItem = h.f.find(menu, (node) => node.type === 'button' && node.props.role === 'menuitem');
  assert.ok(standaloneItem);
  assert.match(text(standaloneItem), /新建独立对话/);
  assert.match(text(standaloneItem), /不经主控，新建单独解题会话/);
  standaloneItem.props.onClick();
  assert.equal(h.drawerElement(), undefined);
  const overlay = h.f.registrations.get('playground.task-start');
  const { taskRequest } = overlay.definition.inject().hooks;
  assert.deepEqual(taskRequest.getSnapshot(), { id: 'a b/c', title: '合成赛题', mode: 'participate' });
  assert.equal(h.handoffs.length, 0);
});

test('the challenge drawer keeps Hand off to controller as single primary CTA and dismisses the standalone chat menu on Escape, Tab, outside click, drawer close, and gating', async (t) => {
  assert.match(challengeDetailCss, /\.pg-detail-dispatch:not\(:is\(:disabled,\[aria-disabled=true\]\)\)::after\{content:' →'\}/);
  assert.match(challengeDetailCss, /\.pg-detail-primary-group\{position:relative;display:flex;[^}]*\}/);
  assert.match(challengeDetailCss, /\.pg-detail-more-menu\{[^}]*position:absolute;inset-inline-end:0;bottom:calc\(100% \+ 8px\);[^}]*max-width:min\(304px,100%\)/);
  assert.doesNotMatch(challengeDetailCss, /\.pg-detail-more-menu\{[^}]*\bright:/);
  const h = await challengeDrawerHarness(t);
  const dom = focusDom(t);
  const outsideMousedown = new Set();
  const prevAdd = globalThis.document.addEventListener;
  const prevRemove = globalThis.document.removeEventListener;
  globalThis.document.addEventListener = (type, listener, capture) => {
    if (type === 'mousedown') outsideMousedown.add(listener);
    else prevAdd(type, listener, capture);
  };
  globalThis.document.removeEventListener = (type, listener, capture) => {
    if (type === 'mousedown') outsideMousedown.delete(listener);
    else prevRemove(type, listener, capture);
  };
  const drawer = fakeDrawer(dom);
  let opened = h.open(drawer.attach);
  await h.respond(0, challengeDetail());

  const moreButton = (tree) => h.f.find(tree, (node) => node.type === 'button' && node.props['aria-label'] === '更多开题方式');
  const moreMenu = (tree) => h.f.find(tree, (node) => node.props?.role === 'menu');

  let tree = h.view();
  const dispatchCmp = h.f.find(tree, (node) => node.type?.name === 'DispatchChallengeButton');
  assert.ok(dispatchCmp && dispatchCmp.props.primary === true);
  assert.equal(text(h.f.render(dispatchCmp.type, dispatchCmp.props)), '交给主控');
  assert.equal(h.f.find(tree, buttonLabelled('开始参赛任务')), undefined);
  assert.equal(h.f.find(tree, buttonLabelled('新建独立对话')), undefined);
  assert.equal(moreMenu(tree), undefined);
  assert.equal(outsideMousedown.size, 0);

  // Open menu via ArrowDown on trigger and attach DOM refs for trigger, wrapper, next footer control, and first item.
  const triggerNode = dom.node('更多开题方式');
  const itemNode = dom.node('新建独立对话');
  const nextControlNode = dom.node('讨论区');
  const insideNode = dom.node('inside');
  const outsideNode = dom.node('outside');
  const baseContains = drawer.dialog.contains;
  drawer.dialog.contains = (target) => target === triggerNode || target === itemNode || target === nextControlNode || target === insideNode || baseContains(target);
  drawer.dialog.querySelectorAll = () => [drawer.items[0], triggerNode, itemNode, nextControlNode];
  let arrowPrevented = false;
  moreButton(tree).props.onKeyDown({ key: 'ArrowDown', preventDefault: () => { arrowPrevented = true; } });
  assert.equal(arrowPrevented, true);
  let syncEffects = opened.effects;
  const syncCleanups = [...opened.cleanups];
  const syncView = () => {
    h.f.effects.length = 0;
    const nextTree = h.f.render(opened.element.type, opened.element.props);
    const wrapper = h.f.find(nextTree, (node) => node.props?.className === 'pg-detail-more');
    if (wrapper?.props.ref) wrapper.props.ref.current = { contains: (target) => target === insideNode || target === triggerNode || target === itemNode };
    const trig = moreButton(nextTree);
    if (trig?.props.ref) trig.props.ref.current = triggerNode;
    const item = h.f.find(nextTree, (node) => node.props?.role === 'menuitem');
    if (typeof item?.props.ref === 'function') item.props.ref(itemNode);
    else if (item?.props.ref) item.props.ref.current = itemNode;
    const nextEffects = h.f.effects.splice(0);
    nextEffects.forEach((run, index) => {
      const old = syncEffects[index];
      if (old && run.deps && old.deps?.length === run.deps.length && run.deps.every((dep, i) => Object.is(dep, old.deps[i]))) return;
      syncCleanups[index]?.();
      syncCleanups[index] = run();
    });
    syncEffects = nextEffects;
    return nextTree;
  };
  tree = syncView();
  assert.ok(moreMenu(tree));
  assert.equal(moreButton(tree).props['aria-expanded'], true);
  assert.equal(moreButton(tree).props['aria-controls'], moreMenu(tree).props.id);
  assert.equal(outsideMousedown.size, 1);
  assert.equal(dom.active(), '新建独立对话', 'opening menu moves focus to first menuitem');

  // ArrowDown on trigger while menu is open returns focus into the menuitem.
  dom.focus(triggerNode);
  let reopenArrowPrevented = false;
  moreButton(tree).props.onKeyDown({ key: 'ArrowDown', preventDefault: () => { reopenArrowPrevented = true; } });
  assert.equal(reopenArrowPrevented, true);
  assert.equal(dom.active(), '新建独立对话');

  // Shift+Tab from menu closes it and restores focus cleanly to the trigger button.
  let shiftTabPrevented = false;
  moreMenu(tree).props.onKeyDown({ key: 'Tab', shiftKey: true, preventDefault: () => { shiftTabPrevented = true; } });
  assert.equal(shiftTabPrevented, true);
  tree = syncView();
  assert.equal(moreMenu(tree), undefined);
  assert.equal(dom.active(), '更多开题方式');

  // Reopen menu; forward Tab closes it and advances focus to the next drawer control outside the menu.
  moreButton(tree).props.onClick();
  tree = syncView();
  assert.ok(moreMenu(tree));
  let forwardTabPrevented = false;
  moreMenu(tree).props.onKeyDown({ key: 'Tab', shiftKey: false, preventDefault: () => { forwardTabPrevented = true; } });
  assert.equal(forwardTabPrevented, true);
  tree = syncView();
  assert.equal(moreMenu(tree), undefined);
  assert.equal(dom.active(), '讨论区');

  // Reopen menu; Escape closes ONLY the menu (not the drawer) and restores focus to the trigger button.
  moreButton(tree).props.onClick();
  tree = syncView();
  assert.ok(moreMenu(tree));
  press(h.listeners, 'Escape');
  tree = syncView();
  assert.equal(moreMenu(tree), undefined);
  assert.equal(outsideMousedown.size, 0, 'closing menu removes outside mousedown listener');
  assert.ok(h.drawerElement(), 'Escape with open menu keeps drawer open');
  assert.equal(dom.active(), '更多开题方式');

  // Reopen menu and verify Escape on the wrapper keydown also closes only the menu.
  moreButton(tree).props.onClick();
  tree = syncView();
  assert.ok(moreMenu(tree));
  let prevented = false;
  let stopped = false;
  h.f.find(tree, (node) => node.props?.className === 'pg-detail-more').props.onKeyDown({
    key: 'Escape',
    preventDefault: () => { prevented = true; },
    stopPropagation: () => { stopped = true; },
  });
  assert.equal(prevented, true);
  assert.equal(stopped, true);
  tree = syncView();
  assert.equal(moreMenu(tree), undefined);
  assert.ok(h.drawerElement());

  // Reopen menu; mousedown inside wrapper keeps it open, while document mousedown outside closes it.
  moreButton(tree).props.onClick();
  tree = syncView();
  assert.ok(moreMenu(tree));
  for (const listener of outsideMousedown) listener({ target: insideNode });
  tree = syncView();
  assert.ok(moreMenu(tree), 'mousedown inside wrapper keeps menu open');
  for (const listener of outsideMousedown) listener({ target: outsideNode });
  tree = syncView();
  assert.equal(moreMenu(tree), undefined, 'outside mousedown dismisses menu');
  assert.equal(outsideMousedown.size, 0);
  assert.ok(h.drawerElement(), 'outside mousedown inside drawer keeps drawer open');

  // Reopen menu; aside mousedown outside wrapper closes menu without closing drawer.
  moreButton(tree).props.onClick();
  tree = syncView();
  assert.ok(moreMenu(tree));
  h.f.find(tree, (node) => node.type === 'aside').props.onMouseDown({ target: outsideNode, stopPropagation: () => {} });
  tree = syncView();
  assert.equal(moreMenu(tree), undefined);
  assert.ok(h.drawerElement());

  // Second Escape (menu already closed) closes the drawer.
  dom.focus(drawer.title);
  press(h.listeners, 'Escape');
  assert.equal(h.drawerElement(), undefined);
  syncCleanups.forEach((cleanup) => cleanup?.());

  // Gated challenge disables the secondary menu trigger, closes any open menu, and keeps focus inside the drawer.
  opened = h.open(drawer.attach);
  syncEffects = opened.effects;
  syncCleanups.splice(0, syncCleanups.length, ...opened.cleanups);
  moreButton(h.view()).props.onClick();
  tree = syncView();
  assert.ok(moreMenu(tree));
  assert.equal(dom.active(), '新建独立对话');
  await h.respond(1, challengeDetail({ contentGated: true }));
  tree = syncView();
  assert.equal(moreMenu(tree), undefined);
  assert.equal(outsideMousedown.size, 0);
  assert.equal(moreButton(tree).props.disabled, true);
  assert.equal(moreButton(tree).props['aria-expanded'], false);
  assert.equal(dom.active(), 'title', 'gating an open menu moves focus back to the drawer title');
  syncCleanups.forEach((cleanup) => cleanup?.());
});

test('the challenge drawer shows workspace-explicit direct handoff CTA, other-workspace menu option, multi-item arrow navigation, and ellipsis styling', async (t) => {
  assert.match(challengeDetailCss, /\.pg-detail-dispatch-label\{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap\}/);
  assert.match(challengeDetailCss, /\.pg-detail-more-sep\{height:1px;[^}]*background:var\(--pg-line\)\}/);
  for (const [lang, expectedLabel, expectedMultiLabel, otherLabel, otherDesc, standaloneLabel] of [
    ['zh', '交给 DSH-Test 主控', '交给 DSH-Test 主控 #2', '交给其他工作区主控…', '选择或新增其他工作区的主控', '新建独立对话'],
    ['en', 'Hand off to DSH-Test controller', 'Hand off to DSH-Test controller #2', 'Hand off to another workspace…', 'Choose or add another workspace controller', 'New standalone chat'],
  ]) {
    await t.test(lang, async (sub) => {
      const browser = lang === 'en' ? { localStorage: { getItem: (key) => (key.endsWith('language') ? 'en' : null) } } : {};
      const f = await clientFixture(sub, {
        connection: {
          rpc: {
            call: async (_route, _method, { args: { input } }) => (input.action === 'challenge'
              ? { ok: true, value: challengeDetail() }
              : { ok: true, value: { webBase: 'https://play.bohrium.com', competitions: { items: [] }, challenges: { items: [challengeCard] } } }),
          },
        },
      }, browser);
      const dom = focusDom(sub);
      const handoffCalls = [];
      let direct = { workspaceId: 'ws-test', workspaceName: 'DSH-Test', workspacePath: 'D:/work/DSH-Test', sessionId: 'ctrl-1', controllerIndex: 1, controllerCount: 1 };
      const makeCatalog = () => f.workbench('s1', true, {
        direct,
        start: (challenge, _notice, _context, options) => handoffCalls.push([challenge, options]),
      }).catalog;

      const catalog = makeCatalog();
      await f.mount(catalog);
      const openDrawer = () => {
        const current = makeCatalog();
        const catTree = f.render(current.type, current.props);
        f.find(catTree, buttonLabelled(lang === 'zh' ? '查看详情' : 'View details')).props.onClick();
        return f.find(f.render(current.type, current.props), (node) => node.type?.name === 'ChallengeDetailDrawer');
      };

      const drawerEl = openDrawer();
      await f.mount(drawerEl);
      let drawerTree = f.render(drawerEl.type, drawerEl.props);

      // Single initialized controller: label explicitly names workspace and tooltip carries path + sessionId.
      const dispatchCmp = f.find(drawerTree, (node) => node.type?.name === 'DispatchChallengeButton');
      assert.equal(dispatchCmp.props.allowDirect, true);
      const dispatchBtn = f.render(dispatchCmp.type, dispatchCmp.props);
      assert.equal(text(dispatchBtn), expectedLabel);
      assert.equal(dispatchBtn.props['aria-haspopup'], undefined);
      assert.ok(dispatchBtn.props.title.includes('DSH-Test'));
      assert.ok(dispatchBtn.props.title.includes('D:/work/DSH-Test'));
      assert.ok(dispatchBtn.props.title.includes('ctrl-1'));

      // Secondary menu reveals "Hand off to another workspace…" above "New standalone chat" with arrow cycling.
      const moreBtn = f.find(drawerTree, (node) => node.type === 'button' && node.props['aria-label'] === (lang === 'zh' ? '更多开题方式' : 'More start options'));
      moreBtn.props.onClick();
      drawerTree = f.render(drawerEl.type, drawerEl.props);
      const menu = f.find(drawerTree, (node) => node.props?.role === 'menu');
      const items = findAll(menu, (node) => node.type === 'button' && node.props.role === 'menuitem');
      assert.equal(items.length, 2);
      assert.ok(text(items[0]).includes(otherLabel));
      assert.ok(text(items[0]).includes(otherDesc));
      assert.ok(text(items[1]).includes(standaloneLabel));
      assert.ok(f.find(menu, (node) => node.props?.role === 'separator'));

      const firstNode = dom.node('other');
      const secondNode = dom.node('standalone');
      items[0].props.ref(firstNode);
      items[1].props.ref(secondNode);
      dom.focus(firstNode);
      menu.props.onKeyDown({ key: 'ArrowDown', preventDefault() {} });
      assert.equal(dom.active(), 'standalone');
      menu.props.onKeyDown({ key: 'ArrowUp', preventDefault() {} });
      assert.equal(dom.active(), 'other');
      menu.props.onKeyDown({ key: 'End', preventDefault() {} });
      assert.equal(dom.active(), 'standalone');
      menu.props.onKeyDown({ key: 'Home', preventDefault() {} });
      assert.equal(dom.active(), 'other');

      // Clicking "Hand off to another workspace…" requests modal flow ({ openDialog: true }).
      items[0].props.onClick();
      assert.equal(handoffCalls.length, 1);
      assert.deepEqual(handoffCalls[0][1], { openDialog: true });

      // Clicking primary CTA with >= 2 controllers displays #index and requests direct handoff ({ direct: true }).
      direct = { ...direct, sessionId: 'ctrl-2', controllerIndex: 2, controllerCount: 2 };
      const multiDrawerEl = openDrawer();
      await f.mount(multiDrawerEl);
      const multiTree = f.render(multiDrawerEl.type, multiDrawerEl.props);
      const multiDispatchCmp = f.find(multiTree, (node) => node.type?.name === 'DispatchChallengeButton');
      const multiDispatchBtn = f.render(multiDispatchCmp.type, multiDispatchCmp.props);
      assert.equal(text(multiDispatchBtn), expectedMultiLabel);
      assert.ok(multiDispatchBtn.props.title.includes('#2'));
      multiDispatchBtn.props.onClick();
      assert.equal(handoffCalls.length, 2);
      assert.deepEqual(handoffCalls[1][1], { direct: true });
    });
  }
});

test('statement text is immediately readable verbatim when the factory is unavailable', async (t) => {
  const content = '# Heading\r\n\r\n  [file](./notes.md)  \r\n\r\n~~literal~~\n';
  for (const factory of [undefined, () => null, (_name, _input, { fallback }) => fallback, () => { throw Error('unavailable'); }]) {
    const h = await challengeDrawerHarness(t, factory);
    h.open();
    await h.respond(0, challengeDetail({ content, truncated: true, contentLimit: 1234 }));
    const tree = jumpToChallengeSection(h, '题面全文');
    assert.equal(findAll(tree, (node) => node.type === 'pre').map(text).join(''), content);
    assert.match(text(tree), /题面超过 1234 字，这里只显示前 1234 字/);
    h.unmountDrawer();
  }
});

test('statement rendering sends the original content directly to the host factory', async (t) => {
  const inputs = [];
  const factory = (slot, input, { fallback }) => {
    assert.equal(slot, 'conversation.chat.reasoning.content');
    assert.equal(input.running, false);
    inputs.push(input.text);
    return { type: 'markdown', props: { children: [input.text] } };
  };
  const h = await challengeDrawerHarness(t, factory);
  h.open();
  const table = '| Item | Score |\n|-|-|\n| Error < 5 | $x < y$ |';
  const displayMath = '$$\nx < y\n$$';
  const code = '![example](https://images.example.test/demo.png)\n~~~';
  const content = [table, '- first\n- second', '$x_i$ and $y^2$', displayMath,
    '![figure](https://images.example.test/plot.png) · [paper](./paper.pdf)',
    '![ref][image] · [notes][file]', '[image]: https://images.example.test/ref.png', '[file]: file:///notes',
    'www.example.test', 'https://external.example.test', '    example\n      second line', '`https://code.example.test`', '<img src="literal.png">',
    '```txt\n' + code + '\n```'].join('\n\n');
  await h.respond(0, challengeDetail({ content }));
  const tree = jumpToChallengeSection(h, '题面全文');
  const summary = table;
  assert.deepEqual(inputs, [summary, content, summary, content]);
  assert.equal(findAll(tree, isOpenWeb).length, 1);
});

test('a truncated statement without a usable contentLimit names no number', async (t) => {
  for (const contentLimit of [undefined, 0, -1, 1.5, '50000']) {
    const h = await challengeDrawerHarness(t);
    h.open();
    await h.respond(0, challengeDetail({ truncated: true, ...(contentLimit === undefined ? {} : { contentLimit }) }));
    jumpToChallengeSection(h, '题面全文');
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

test('a gated statement never reaches the overview, the read action, or the factory', async (t) => {
  let rendered = 0;
  const h = await challengeDrawerHarness(t, () => { rendered++; });
  h.open();
  await h.respond(0, challengeDetail({ contentGated: true, content: 'private fixture' }));
  assert.match(text(h.view()), /题面需要权限，请在网页中查看/);
  assert.equal(h.f.find(h.view(), (node) => node.type?.name === 'SotaSummary'), undefined);
  assert.equal(h.f.find(h.view(), buttonLabelled('查看题面')), undefined);
  assert.doesNotMatch(text(h.view()), /private fixture/);
  const tree = jumpToChallengeSection(h, '题面全文');
  assert.match(text(tree), /题面需要权限，请在网页中查看/);
  assert.doesNotMatch(text(tree), /private fixture/);
  assert.equal(rendered, 0);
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
  assert.match(text(jumpToChallengeSection(h, '资源 · 1')), /data\.csv/);
});

test('a gated statement blocks direct drawer handoff without a gatedIds set', async (t) => {
  const h = await challengeDrawerHarness(t);
  h.open();
  await h.respond(0, challengeDetail({ contentGated: true }));
  const dispatch = h.f.find(h.view(), (node) => node.type?.name === 'DispatchChallengeButton');
  const handoff = {
    direct: { workspaceName: 'Test', sessionId: 'ctrl-1' },
    start: t.mock.fn(),
  };
  const button = h.f.render(dispatch.type, { ...dispatch.props, handoff });
  button.props.onClick();
  assert.equal(handoff.start.mock.callCount(), 0);
  assert.equal(button.props.disabled, true);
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

test('Instrument map groups identify the platform and challenge even when titles match', async (t) => {
  const rows = ['one', 'two'].map((platform) => ({ childId: platform, state: 'unknown', challenge: { id: 'reading-01', title: 'Same title', baseUrl: `https://${platform}.example.test/api` } }));
  const panel = await codexSidebarFixture(t, undefined, { taskRows: rows });
  const groups = findAll(panel.map(), (node) => node.props?.className === 'pg-collaboration-group pg-constellation-branch');
  assert.equal(groups.length, 2);
  for (const [index, platform] of ['one', 'two'].entries()) assert.ok(groups[index].props['aria-label'].includes(`https://${platform}.example.test/api`));
  const anchors = findAll(panel.map(), (node) => node.props?.className === 'pg-constellation-branch-anchor');
  assert.equal(anchors.length, 2);
  for (const [index, platform] of ['one', 'two'].entries()) assert.ok(text(anchors[index]).includes(`https://${platform}.example.test/api`));
});

test('Home and Catalog restore Escape focus after reading the formatted XRD statement', async (t) => {
  const content = '平台用隐藏测试案例运行该 Skill，按固定检查点评测实际交付物。\n\n## GitHub 公开作品链接（5 分）';
  for (const entry of ['home', 'catalog']) {
    await t.test(entry, async (t) => {
      const challenge = { id: 'xrd-60bd1981', titleZh: '科研绘图·XRD 图稿自查与修复' };
      const reply = { ...homeReply, challenges: [challenge] };
      const page = await homeFixture(t, reply, {
        renderFactorySlot: (name, input) => ({ type: 'markdown', props: { name, children: [input.text] } }),
        query: async (input) => {
          if (input.action === 'catalog') return { ok: true, challenges: { items: [challenge] } };
          if (input.action === 'challenge') return { ...challenge, content, contentGated: false };
          return homeSectionReply(reply, input);
        },
      });
      const { f } = page;
      const dom = focusDom(t);
      const library = f.registrations.get('playground.library');
      const panel = entry === 'catalog' ? f.find(f.render(library.Component, {
        ...page.props, libraryOnly: true, section: 'catalog',
      }), (node) => node.type?.name === 'CatalogPanel') : undefined;
      const owner = entry === 'home' ? () => page.renderHome() : () => f.render(panel.type, panel.props);
      const initial = entry === 'home' ? await page.mount() : await f.mount(panel);
      if (entry === 'home') buttonLabeled(f, initial, '展开平台广场').props.onClick();
      const heading = dom.node('heading');
      const headingRef = f.find(initial, (n) => n.type === (entry === 'home' ? 'h1' : 'h2')).props.ref;
      if (typeof headingRef === 'function') headingRef(heading);
      else headingRef.current = heading;
      for (const removed of [false, true]) {
        const trigger = buttonLabeled(f, owner(), entry === 'home' ? challenge.titleZh : '查看详情');
        const opener = dom.node('opener');
        trigger.props.ref(opener);
        dom.focus(opener);
        trigger.props.onClick();
        const drawerElement = () => f.find(owner(), (node) => node.type?.name === 'ChallengeDetailDrawer');
        const drawer = drawerElement();
        const view = () => f.render(drawer.type, drawer.props);
        f.unmount(drawer.type);
        f.effects.length = 0;
        fakeDrawer(dom).attach(view());
        const cleanups = f.effects.splice(0).map((effect) => effect());
        await settle();
        buttonLabeled(f, view(), '题面全文').props.onClick();
        const statement = f.find(view(), (n) => n.props?.['data-section'] === 'statement');
        const markdown = f.find(statement, (n) => n.type === 'markdown');
        assert.equal(markdown.props.name, 'conversation.chat.reasoning.content');
        assert.equal(text(markdown), content);
        if (removed) { trigger.props.ref(null); opener.isConnected = false; }
        press(dom.listeners, 'Escape');
        assert.equal(drawerElement(), undefined);
        assert.equal(dom.active(), removed ? 'heading' : 'opener');
        cleanups.forEach((cleanup) => cleanup?.());
      }
    });
  }
});

test('[review-144] running map cards keep their label and show the linked challenge', async (t) => {
  const panel = await rightRailFixture(t, { rows: [{ childId: 'running', label: 'Rail child', state: 'running', provider: 'spawn', challenge: railChallenge }] });
  const card = panel.f.find(panel.map(), (node) => node.props?.['data-child-id'] === 'running');
  assert.match(text(card), /Rail child/);
  assert.match(card.props['aria-label'], /Rail challenge/);
});

for (const [name, challenges, expected] of [
  ['distinct titles', [{ ...railChallenge, id: 'a', title: 'Alpha', titleZh: 'Alpha' },
    { ...railChallenge, id: 'b', title: 'Beta', titleZh: 'Beta' }], [['Alpha', 'a'], ['Beta', 'b']]],
  ['duplicate titles', [{ ...railChallenge, id: 'a', title: 'Shared', titleZh: 'Shared' },
    { ...railChallenge, id: 'b', title: 'Shared', titleZh: 'Shared' }], [['Shared', 'a'], ['Shared', 'b']]],
  ['cross-platform IDs', [{ ...railChallenge, id: 'a', title: 'Alpha', titleZh: 'Alpha' },
    { ...railChallenge, id: 'a', title: 'Beta', titleZh: 'Beta', baseUrl: 'https://other.example.test' }], null],
]) {
  test(`[task-nav] map challenge anchors distinguish ${name}`, async (t) => {
    const panel = await codexSidebarFixture(t, undefined, { taskRows: challenges.map((challenge, index) =>
      ({ childId: `linked-${index}`, state: 'unknown', challenge })) });
    const { f } = panel;
    const anchors = () => findAll(panel.map(), (node) => node.props?.className === 'pg-constellation-branch-anchor');
    const actual = anchors().map(text);
    assert.equal(new Set(actual).size, 2);
    if (expected) {
      for (const [index, [title, id]] of expected.entries()) {
        assert.ok(actual[index].includes(title));
        assert.ok(actual[index].includes(id));
      }
    } else {
      for (const [index, challenge] of challenges.entries()) {
        assert.ok(actual[index].includes(challenge.baseUrl));
        assert.ok(actual[index].includes('a · '));
        anchors()[index].props.onClick();
        const identity = f.find(panel.map(), (node) => node.props?.className === 'pg-collaboration-challenge');
        assert.equal(text(f.find(identity, (node) => node.type === 'small')), `a · ${challenge.baseUrl}`);
      }
    }
  });
}

test('[task-nav] challenge progress uses host runs and verified platform milestones', async (t) => {
  const challenge = { id: 'a', title: 'Challenge', baseUrl: railBase };
  const rows = [{ childId: 'one', state: 'running', terminalText: 'submitted, scored 99', challenge },
    { childId: 'two', state: 'unknown', challenge }, { childId: 'other', state: 'unknown', challenge: { ...challenge, id: 'b' } }];
  const panel = await codexSidebarFixture(t, undefined, { taskRows: rows });
  const { f } = panel;
  const state = { task: { baseUrl: railBase, challengeId: 'a' } };
  panel.props.useSessions = (select) => select({ ids: [], byId: {}, projectionsBySession: {
    two: { state: 'ready', values: { playgroundTask: state } },
  } });
  f.find(panel.render(), (n) => n.type?.name === 'AuthStatusPanel').props.onStatusChange('authenticated', { id: railAccount }, railBase);
  const cards = () => findAll(panel.map(), (n) => n.props?.className === 'pg-collaboration-toolbar');
  assert.doesNotMatch(text(cards()[0]), /最佳/);
  assert.doesNotMatch(text(f.find(cards()[0], (n) => n.props?.className === 'pg-challenge-progress')), /99|已提交|已出分/);
  const selectGroup = (id) => {
    const branch = findAll(panel.map(), (n) => n.props?.className === 'pg-collaboration-group pg-constellation-branch')
      .find((n) => JSON.parse(n.props['data-challenge-key'])[1] === id);
    f.find(branch, (n) => n.props?.className === 'pg-constellation-branch-anchor').props.onClick();
  };
  selectGroup('b');
  assert.doesNotMatch(text(cards()[0]), /最佳/);
  selectGroup('a');
  state.attemptIds = [21];
  state.receipt = { attemptId: 21, challengeId: 'a', baseUrl: railBase, authorId: railAccount, scoringState: { state: 'evaluating' } };
  assert.doesNotMatch(text(cards()[0]), /最佳/);
  assert.equal(findAll(panel.map(), (n) => n.props?.className === 'pg-constellation-node').length, 3);
  const read = async () => ({ ok: true, baseUrl: railBase, items: [], milestones: [
    { ...submitFinal, challengeId: 'a', authorId: railAccount, scoringState: { state: 'final', scoreIsFinal: true, displayScore: 0 } },
    { ...submitFinal, challengeId: 'b', authorId: 'foreign' },
  ] });
  const reader = f.find(panel.render(), (n) => n.type?.name === 'ControllerResultsReader');
  const resultsView = renderWithEffects(f, reader, (node, props) => f.render(node.type, { ...node.props, ...props }));
  t.after(() => resultsView.unmount());
  resultsView.update({ ...reader.props, query: read });
  await settle();
  assert.match(text(cards()[0]), /最佳 0/);
  selectGroup('b');
  assert.doesNotMatch(text(cards()[0]), /最佳/);
  selectGroup('a');
  f.find(panel.sidebar(), (n) => n.props?.['aria-label'] === '刷新任务').props.onClick();
  assert.match(text(cards()[0]), /最佳 0/);
  state.receipt.scoringState = { state: 'final', scoreIsFinal: true, displayScore: 86 };
  f.find(panel.render(), (n) => n.type?.name === 'AuthStatusPanel').props.onStatusChange('authenticated', { id: 'next-account' }, railBase);
  assert.doesNotMatch(text(cards()[0]), /最佳/);
  assert.doesNotMatch(text(cards()[0]), /#21|最终分 \d/);
  const nextReader = f.find(panel.render(), (n) => n.type?.name === 'ControllerResultsReader');
  resultsView.update({ ...nextReader.props, query: async () => ({ ok: true, baseUrl: railBase, items: [],
    milestones: [{ id: 22, challengeId: 'a', authorId: 'next-account', status: 'scoring', scoringState: { state: 'evaluating' } }] }) });
  await settle();
  assert.doesNotMatch(text(cards()[0]), /最佳/);
  assert.doesNotMatch(text(cards()[0]), /#21|最终分 \d/);
  assert.ok(panel.sidebar());
  assert.equal(f.find(panel.render(), (n) => n.type?.name === 'ControllerResultsReader').props.railVisible, true);
  buttonLabeled(f, panel.stage(), '对话').props.onClick();
  f.find(panel.render(), (n) => n.props?.['aria-label'] === '隐藏任务侧栏').props.onClick();
  assert.equal(f.find(panel.render(), (n) => n.type?.name === 'ControllerResultsReader'), undefined);
});

test('[081] challenge detail drawer shows soft lifecycle notices for unstarted and closed challenges while keeping local task and controller handoff enabled', async (t) => {
  fakeDocument(t);
  for (const [label, patch, expectedState, expectedZh, expectedEn] of [
    ['unstarted with start time', { status: 'open', startsAt: '2099-05-01T04:00:00Z' }, 'unstarted', /该赛题尚未开赛（开赛时间：2099 年 5 月 1 日 12:00（北京时间））/, /This challenge has not started yet \(opens 2099-05-01 12:00 \(Beijing time\)\)/],
    ['unstarted by status', { status: 'upcoming' }, 'unstarted', /该赛题尚未开赛。你仍可浏览题面并在本地提前准备/, /This challenge has not started yet\. You can still preview the statement/],
    ['closed with deadline', { status: 'open', deadline: '2020-06-15T12:00:00Z' }, 'closed', /该赛题已截止（截止时间：2020 年 6 月 15 日 20:00（北京时间））/, /This challenge is closed \(deadline: 2020-06-15 20:00 \(Beijing time\)\)/],
    ['closed by status', { status: 'ended' }, 'closed', /该赛题已截止或已关闭。你仍可创建本地任务或交给主控练习/, /This challenge is closed\. You can still start a local task or hand it off/],
  ]) {
    for (const [lang, expectedRegex, moreLabel, standaloneLabel, dispatchLabel] of [
      ['zh', expectedZh, '更多开题方式', '新建独立对话', '交给主控'],
      ['en', expectedEn, 'More start options', 'New standalone chat', 'Hand off to controller'],
    ]) {
      const browser = lang === 'en' ? { localStorage: { getItem: (key) => (key.endsWith('language') ? 'en' : null) } } : {};
      const card = { ...challengeCard, ...patch };
      const detail = challengeDetail(patch);
      const handoffs = [];
      const f = await clientFixture(t, {
        connection: {
          rpc: {
            call: async (_route, _method, { args: { input } }) => (input.action === 'challenge'
              ? { ok: true, value: detail }
              : { ok: true, value: { webBase: 'https://play.bohrium.com', competitions: { items: [] }, challenges: { items: [card] } } }),
          },
        },
      }, browser);
      const catalog = f.workbench('s1', true, { start: (item) => handoffs.push(item) }).catalog;
      await f.mount(catalog);
      const catTree = f.render(catalog.type, catalog.props);
      f.find(catTree, buttonLabelled(lang === 'zh' ? '查看详情' : 'View details')).props.onClick();
      const drawerEl = f.find(f.render(catalog.type, catalog.props), (n) => n.type?.name === 'ChallengeDetailDrawer');
      await f.mount(drawerEl);
      let drawerTree = f.render(drawerEl.type, drawerEl.props);

      const banner = f.find(drawerTree, (n) => n.props?.className === 'pg-detail-lifecycle-notice');
      assert.ok(banner, `${label} (${lang}): renders lifecycle banner`);
      assert.equal(banner.props['data-lifecycle'], expectedState, `${label} (${lang})`);
      assert.match(text(banner), expectedRegex, `${label} (${lang})`);

      // Local practice ("New standalone chat" inside secondary menu) and controller handoff ("Hand off to controller") stay enabled!
      assert.equal(f.find(drawerTree, buttonLabelled(lang === 'zh' ? '开始参赛任务' : 'Start participation task')), undefined, `${label} (${lang}): no competing legacy start button`);
      const moreBtn = f.find(drawerTree, (n) => n.type === 'button' && n.props['aria-label'] === moreLabel);
      assert.ok(moreBtn, `${label} (${lang}): secondary start menu trigger exists`);
      assert.equal(moreBtn.props.disabled, undefined, `${label} (${lang}): secondary start menu trigger must stay enabled`);
      moreBtn.props.onClick();
      drawerTree = f.render(drawerEl.type, drawerEl.props);
      const standaloneItem = f.find(drawerTree, (n) => n.type === 'button' && n.props.role === 'menuitem');
      assert.ok(standaloneItem, `${label} (${lang}): standalone chat menu item exists`);
      assert.ok(text(standaloneItem).includes(standaloneLabel), `${label} (${lang}): standalone chat label`);
      assert.equal(standaloneItem.props.disabled, undefined, `${label} (${lang}): standalone chat item must stay enabled`);
      const dispatchCmp = f.find(drawerTree, (n) => n.type?.name === 'DispatchChallengeButton');
      const dispatchBtn = f.render(dispatchCmp.type, dispatchCmp.props);
      assert.equal(text(dispatchBtn), dispatchLabel, `${label} (${lang})`);
      assert.equal(dispatchBtn.props.disabled, false, `${label} (${lang}): controller handoff must stay enabled`);
      dispatchBtn.props.onClick();
      assert.equal(handoffs.length, 1, `${label} (${lang}): handoff still fires`);
    }
  }
});

test('[081] challenge detail drawer shows informational contest_ended banner with open badge when an open challenge belongs to an ended round', async (t) => {
  fakeDocument(t);
  const competitionTable = [{
    kind: 'competition',
    id: 'scientific-facilities',
    nameZh: '大科学装置专项赛',
    nameEn: 'Scientific Facilities Challenge',
    status: 'ended',
    defaultPeriod: '2',
    periods: [{ slug: '2', labelZh: '第二期', labelEn: 'Period 2', status: 'ended', endAt: '2026-11-28T20:00:00+08:00' }],
  }];
  for (const [lang, expectedBanner, expectedBadge] of [
    ['zh', /所属赛事期次已结束（结束时间：2026 年 11 月 28 日 20:00（北京时间）），但本题仍处于开放状态/, '开放'],
    ['en', /This competition round has ended \(ended 2026-11-28 20:00 \(Beijing time\)\), but this challenge remains open/, 'Open'],
  ]) {
    const browser = lang === 'en' ? { localStorage: { getItem: (key) => (key.endsWith('language') ? 'en' : null) } } : {};
    const card = { ...challengeCard, status: 'open' };
    const detail = challengeDetail({ status: 'open' });
    const f = await clientFixture(t, {
      connection: {
        rpc: {
          call: async (_route, _method, { args: { input } }) => (input.action === 'challenge'
            ? { ok: true, value: detail }
            : { ok: true, value: { webBase: 'https://play.bohrium.com', competitionTable, challenges: { items: [card] } } }),
        },
      },
    }, browser);
    const baseCatalog = f.workbench('s1', true, { start: () => {} }).catalog;
    const catalog = { ...baseCatalog, props: { ...baseCatalog.props, destination: { value: 'competition:scientific-facilities', period: '2' } } };
    await f.mount(catalog);
    const catTree = f.render(catalog.type, catalog.props);
    f.find(catTree, buttonLabelled(lang === 'zh' ? '查看详情' : 'View details')).props.onClick();
    const drawerEl = f.find(f.render(catalog.type, catalog.props), (n) => n.type?.name === 'ChallengeDetailDrawer');
    await f.mount(drawerEl);
    const drawerTree = f.render(drawerEl.type, drawerEl.props);

    const banner = f.find(drawerTree, (n) => n.props?.className === 'pg-detail-lifecycle-notice');
    assert.ok(banner, `renders contest_ended drawer banner (${lang})`);
    assert.equal(banner.props['data-lifecycle'], 'contest_ended', lang);
    assert.match(text(banner), expectedBanner, lang);
    const openBadge = f.find(drawerTree, (n) => n.props?.className === 'pg-badge' && n.props['data-tone'] === 'open');
    assert.ok(openBadge, `keeps green open badge (${lang})`);
    assert.equal(text(openBadge), expectedBadge, lang);
  }
});

test('[B30] all right-side drawer backdrops start below DSH titlebar clearance without adding blank white top padding', async () => {
  const { readFileSync } = await import('node:fs');
  const files = [
    ['src/client/catalog/styles.js', /\.pg-drawer-backdrop\s*\{[^}]*top:\s*var\(\s*--dsh-frame-top-clearance\s*,\s*0px\s*\)/, /\.pg-(?:challenge-)?drawer[^{]*\{[^}]*padding[^;}]*--dsh-frame-top-clearance/],
    ['src/client/controller/solution-picker.js', /\.pg-drawer-backdrop\s*\{[^}]*top:\s*var\(\s*--dsh-frame-top-clearance\s*,\s*0px\s*\)/, /\.pg-(?:solution-)?drawer[^{]*\{[^}]*padding[^;}]*--dsh-frame-top-clearance/],
    ['src/client/workbench.js', /\.pg-drawer-backdrop\s*\{[^}]*top:\s*var\(\s*--dsh-frame-top-clearance\s*,\s*0px\s*\)/, /\.pg-drawer[^{]*\{[^}]*padding[^;}]*--dsh-frame-top-clearance/],
  ];
  for (const [rel, expectedBackdrop, forbiddenInnerPadding] of files) {
    const src = readFileSync(new URL(`../../${rel}`, import.meta.url), 'utf8');
    assert.match(src, expectedBackdrop, `${rel} offsets .pg-drawer-backdrop below --dsh-frame-top-clearance`);
    assert.doesNotMatch(src, forbiddenInnerPadding, `${rel} omits redundant inner drawer top clearance padding`);
  }
});

test('[A6] ChallengeDetailDrawer reloads details when account or baseUrl changes while open', async (t) => {
  focusDom(t);
  let reads = 0;
  let account = 'acc-1';
  let baseUrl = 'https://alpha.example';
  const f = await clientFixture(t, {
    connection: {
      rpc: {
        call: async (_route, _method, { args: { input } }) => (input.action === 'challenge'
          ? { ok: true, value: challengeDetail({ id: input.challengeId, title: `Title ${account} ${baseUrl}` }) }
          : { ok: true, value: { webBase: baseUrl, competitions: { items: [] }, challenges: { items: [challengeCard] } } }),
      },
    },
  });
  const catalog = f.workbench('s1', true, { start: () => {} }).catalog;
  await f.mount(catalog);
  f.find(f.render(catalog.type, catalog.props), buttonLabelled('查看详情')).props.onClick();
  const drawerEl = f.find(f.render(catalog.type, catalog.props), (node) => node.type?.name === 'ChallengeDetailDrawer');
  const Drawer = drawerEl.type;
  const query = async (input) => {
    reads += 1;
    return challengeDetail({ id: input.challengeId, titleZh: `Title ${account} ${baseUrl}`, title: `Title ${account} ${baseUrl}` });
  };
  const mounted = renderWithEffects(f, { type: Drawer, props: { challenge: { id: 'ch-reload', title: 'Initial' }, query, account, baseUrl, close: () => {} } },
    (node) => f.render(node.type, { ...node.props, account, baseUrl }));

  mounted.update();
  await settle();
  assert.equal(reads, 1);

  account = 'acc-2';
  mounted.update();
  await settle();
  assert.equal(reads, 2, 'account switch reloads challenge detail');

  baseUrl = 'https://beta.example';
  const tree = mounted.update();
  await settle();
  assert.equal(reads, 3, 'baseUrl switch reloads challenge detail');
  assert.match(text(mounted.update() ?? tree), /Title acc-2 https:\/\/beta\.example/);
  mounted.unmount();
});

const mockClipboard = (t) => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', {
    value: { clipboard: { writeText: async () => {} } },
    configurable: true,
    writable: true,
  });
  t.after(() => {
    if (descriptor) Object.defineProperty(globalThis, 'navigator', descriptor);
    else delete globalThis.navigator;
  });
};

test('the challenge drawer auto-resets copy feedback after a short delay', async (t) => {
  mockClipboard(t);
  const h = await challengeDrawerHarness(t);
  h.open();
  await h.respond(0, challengeDetail());
  t.mock.timers.enable({ apis: ['setTimeout'] });
  t.after(() => t.mock.timers.reset());

  const copyButton = () => h.f.find(h.view(), (n) => n.type === 'button' && n.props?.['aria-label'] === '复制题目编号');
  const copyStatus = () => text(h.f.find(h.view(), (n) => n.props?.className === 'pg-detail-copy-status'));

  assert.equal(copyStatus(), '');
  await copyButton().props.onClick();
  assert.equal(copyStatus(), '已复制题目编号');
  t.mock.timers.tick(2000);
  assert.equal(copyStatus(), '');
});

test('rapid repeated copy clicks keep the latest feedback until its own timer expires', async (t) => {
  mockClipboard(t);
  const h = await challengeDrawerHarness(t);
  h.open();
  await h.respond(0, challengeDetail());
  t.mock.timers.enable({ apis: ['setTimeout'] });
  t.after(() => t.mock.timers.reset());

  const copyButton = () => h.f.find(h.view(), (n) => n.type === 'button' && n.props?.['aria-label'] === '复制题目编号');
  const copyStatus = () => text(h.f.find(h.view(), (n) => n.props?.className === 'pg-detail-copy-status'));

  await copyButton().props.onClick();
  t.mock.timers.tick(1000);
  await copyButton().props.onClick();
  t.mock.timers.tick(1000);
  assert.equal(copyStatus(), '已复制题目编号');
  t.mock.timers.tick(1000);
  assert.equal(copyStatus(), '');
});

test('switching the displayed challenge clears stale copy feedback', async (t) => {
  mockClipboard(t);
  const h = await challengeDrawerHarness(t);
  const opened = h.open();
  await h.respond(0, challengeDetail());


  const copyButton = () => h.f.find(h.view(), (n) => n.type === 'button' && n.props?.['aria-label'] === '复制题目编号');
  await copyButton().props.onClick();
  assert.equal(text(h.f.find(h.view(), (n) => n.props?.className === 'pg-detail-copy-status')), '已复制题目编号');

  const pending = Promise.withResolvers();
  navigator.clipboard.writeText = () => pending.promise;
  const copy = copyButton().props.onClick();
  const props = opened.element.props;
  opened.element = { ...opened.element, props: { ...props, challenge: { ...props.challenge, id: 'other' } } };
  h.view();
  const timer = t.mock.method(globalThis, 'setTimeout');
  t.after(() => timer.mock.restore());
  pending.reject(new Error('denied'));
  await copy;
  assert.equal(timer.mock.callCount(), 0);
  assert.equal(text(h.f.find(h.view(), (n) => n.props?.className === 'pg-detail-copy-status')), '');
  h.unmountDrawer();
  h.f.unmount(opened.element.type);
});

test('a clipboard write completing after unmount schedules no feedback', async (t) => {
  mockClipboard(t);
  const h = await challengeDrawerHarness(t);
  const opened = h.open();
  await h.respond(0, challengeDetail());
  const pending = Promise.withResolvers();
  navigator.clipboard.writeText = () => pending.promise;
  const copy = h.f.find(h.view(), (n) => n.props?.['aria-label'] === '复制题目编号').props.onClick();
  h.f.unmount(opened.element.type);
  h.unmountDrawer();
  const timer = t.mock.method(globalThis, 'setTimeout');
  t.after(() => timer.mock.restore());
  pending.resolve();
  await copy;
  assert.equal(timer.mock.callCount(), 0);
});
