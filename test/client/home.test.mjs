import assert from 'node:assert/strict';
import test from 'node:test';
import { createPlaygroundClient } from '../../lib/api.js';
import { registerWorkbenchQueries } from '../../lib/queries.js';
import {
  buttonLabeled,
  challengeDetail,
  clientFixture,
  findAll,
  settle,
  text,
} from './harness.mjs';


const homeReply = {
  ok: true, stats: { challenges: 41, disciplines: 7, attempts: 321, discussions: 12, knights: 19 },
  competitions: [{ id: 'season:field-trial', kind: 'season', season: 'field-trial', nameZh: '野外测量练习赛',
    status: 'live', endAt: '2035-01-04T12:00:00Z', count: 5 }],
  challenges: [{ id: 'fixture-maps', titleZh: '比较虚构地图', attempts: 4 }],
  feed: [{ text: '<strong>样例研究员</strong> 提交了比较虚构地图', time: '2035-01-03T12:00:00Z' }],
};

const homeSections = ['facets', 'participation', 'discussions', 'competitions', 'challenges', 'feed'];

function homeSectionReply(reply, { action, section }) {
  if (reply instanceof Error) throw reply;
  if (action === 'home_cache') return { ok: true, sections: {} };
  const { challenges, attempts, disciplines, discussions, knights } = reply.stats ?? {};
  const values = { facets: { challenges, attempts, disciplines }, participation: knights, discussions,
    competitions: reply.competitions ?? [], challenges: reply.challenges ?? [], feed: reply.feed ?? [] };
  return { ok: true, value: values[section], updatedAt: Date.now() };
}

async function homeFixture(t, reply = homeReply, extra = {}) {
  const f = await clientFixture(t);
  const { Component, definition } = f.registrations.get('main');
  const calls = [];
  const props = { ...definition.inject(), useControllerTarget: (select) => select(null),
    useWorkspaces: (select) => select({ phase: 'ready', items: [] }),
    useSessions: (select) => select({ ids: [], byId: {} }),
    query: async (input) => homeSectionReply(reply, input),
    renderSlot: (name, input) => { calls.push([name, input]); return null; }, ...extra };
  const render = () => f.render(Component, props);
  const home = () => f.find(render(), (node) => node.type?.name === 'HomePanel');
  const mount = async () => {
    const element = home();
    assert.ok(element, 'home is mounted');
    f.effects.length = 0;
    f.render(element.type, element.props);
    const cleanups = f.effects.splice(0).map((effect) => effect());
    t.after(() => cleanups.forEach((cleanup) => cleanup?.()));
    await settle();
    return f.render(element.type, element.props);
  };
  return { f, props, Component, calls, render, home, mount };
}

async function readHomeAndCatalogProgress(t, { participation = false } = {}) {
  const account = 'account-a';
  const webBase = 'https://play.example.test';
  const challenge = homeReply.challenges[0];
  const controllerRows = participation ? [] : [{ childId: 'child-a', state: 'running', challenge: { id: challenge.id, baseUrl: webBase } }];
  const session = (id, baseUrl) => ({ id, projectionValues: { playgroundTask: {
    task: { challengeId: challenge.id, baseUrl, mode: 'participate' },
  } } });
  const sessions = participation ? [session('participating', webBase), session('other-platform', 'https://other.example.test'),
    session('archived', webBase)] : [];
  const queries = [];
  const page = await homeFixture(t, undefined, {
    useSessions: (select) => select({ ids: sessions.map(({ id }) => id), byId: Object.fromEntries(sessions.map((item) => [item.id, item])) }),
    useWorkspaces: (select) => select({ phase: 'ready', items: [], archivedSessionIds: ['archived'] }),
    query: async (input) => {
      queries.push(input);
      if (input.action === 'home_cache' || input.action === 'home_section') return homeSectionReply(homeReply, input);
      if (input.action === 'catalog') return { ok: true, webBase, challenges: { items: [challenge] } };
      if (input.action === 'challenge') return { ...challengeDetail(), id: challenge.id };
      if (input.action === 'my_attempts') return { ok: true, items: [{ id: 101, challengeId: challenge.id, authorId: account }] };
      assert.fail(input.action);
    },
  });
  const { f } = page;
  globalThis.document = { addEventListener() {}, removeEventListener() {} };
  t.after(() => { delete globalThis.document; });
  f.find(page.render(), (node) => node.type?.name === 'AuthStatusPanel').props.onStatusChange('authenticated', { id: account }, webBase);
  const home = page.home();
  await page.mount();
  const renderHome = () => f.render(home.type, { ...home.props, taskRows: controllerRows, controllerRows });
  buttonLabeled(f, renderHome(), challenge.titleZh).props.onClick();

  const library = f.registrations.get('playground.library');
  const panel = f.find(f.render(library.Component, { ...page.props, libraryOnly: true, section: 'catalog', controllerRows, account }),
    (node) => node.type?.name === 'CatalogPanel');
  const catalog = { ...panel, props: { ...panel.props, webBase } };
  buttonLabeled(f, await f.mount(catalog), '查看详情').props.onClick();
  const renderCatalog = () => f.render(catalog.type, catalog.props);

  const readDrawer = async (render) => {
    f.effects.length = 0;
    render();
    const cleanups = f.effects.splice(0).map((effect) => effect());
    try {
      await settle();
      const drawer = f.find(render(), (node) => node.type?.name === 'ChallengeDetailDrawer');
      const shown = await f.mount(drawer);
      return ['本地任务', '我的进度 · 当前账号'].map((label) => {
        const section = f.find(shown, (node) => node.props?.['aria-label'] === label);
        return findAll(section, (node) => node.type === 'dd').map(text);
      });
    } finally {
      cleanups.forEach((cleanup) => cleanup?.());
    }
  };
  const fromHome = await readDrawer(renderHome);
  const fromCatalog = await readDrawer(renderCatalog);
  return { fromHome, fromCatalog, queries, challenge };
}

test('[review-137] Home and Catalog show the same task and submission for the signed-in challenge', async (t) => {
  const { fromHome, fromCatalog, queries, challenge } = await readHomeAndCatalogProgress(t);
  assert.deepEqual(fromCatalog, [['1', '—'], ['1']]);
  assert.deepEqual(fromHome, fromCatalog);
  assert.deepEqual(queries.filter(({ action }) => action === 'my_attempts'),
    Array(2).fill({ action: 'my_attempts', challengeId: challenge.id, limit: 1 }));
});

test('[review-137] Home and Catalog count only the active participation task on this platform', async (t) => {
  const { fromHome, fromCatalog } = await readHomeAndCatalogProgress(t, { participation: true });
  assert.deepEqual(fromCatalog[0], ['—', '1']);
  assert.deepEqual(fromHome[0], fromCatalog[0]);
});

test('[home] defaults to home, remembers a tab on remount, and the brand returns home', async (t) => {
  const page = await homeFixture(t);
  const tab = (label) => page.f.find(page.render(), (node) => node.props?.role === 'tab' && text(node) === label);
  assert.equal(tab('首页')?.props['aria-selected'], true);
  tab('赛题').props.onClick();
  page.f.unmount(page.Component);
  assert.equal(tab('赛题').props['aria-selected'], true);
  page.f.find(page.render(), (node) => node.type === 'button' && node.props.className === 'pg-controller-brand').props.onClick();
  assert.equal(tab('首页').props['aria-selected'], true);
});

test('[home] displays all home blocks and opens the existing challenge details drawer', async (t) => {
  const page = await homeFixture(t);
  const tree = await page.mount();
  for (const label of ['浏览赛题', '我的工作', '准备就绪检查', '开放挑战', '进行中的比赛', '最新挑战', '实时动态']) {
    assert.ok(text(tree).includes(label), label);
  }
  buttonLabeled(page.f, tree, '比较虚构地图').props.onClick();
  const home = page.home();
  const drawer = page.f.find(page.f.render(home.type, home.props), (node) => node.type?.name === 'ChallengeDetailDrawer');
  assert.equal(drawer.props.challenge.id, 'fixture-maps');
});

test('[home] keeps entry points and all five readiness steps available when all public sources fail', async (t) => {
  const page = await homeFixture(t, Error('offline'));
  const tree = await page.mount();
  assert.match(text(tree), /浏览赛题.*创建主控.*我的工作.*准备就绪检查/);
  assert.match(text(tree), /进行中的比赛.*读取失败.*最新挑战.*读取失败.*实时动态.*读取失败/);
  assert.equal(findAll(tree, (node) => node.type === 'button' && text(node) === '重试').length, 6);
  const readiness = page.f.find(tree, (node) => node.props?.className === 'pg-home-readiness');
  assert.equal(findAll(readiness, (node) => node.type === 'li').length, 5);
  buttonLabeled(page.f, tree, '创建主控').props.onClick();
  assert.ok(page.f.find(page.render(), (node) => node.props?.role === 'tab' && text(node) === '主控').props['aria-selected']);
});

test('[home] shows a zero statistic alongside available counts and suppresses zero attempt counts', async (t) => {
  const page = await homeFixture(t, { ok: true, stats: { ...homeReply.stats, discussions: 0 },
    challenges: [{ id: 'fresh', titleZh: '虚构新题', attempts: 0 }] });
  const tree = await page.mount();
  assert.match(text(tree), /开放挑战 41.*累计尝试 321.*讨论 0/);
  assert.doesNotMatch(text(tree), /进行中的比赛|实时动态|0 次/);
  assert.match(text(tree), /最新挑战.*虚构新题/);
});

test('[home] opens the challenge catalog with the chosen competition and period', async (t) => {
  const competition = { id: 'bohr-product', kind: 'competition', nameZh: '虚构周期赛', status: 'live',
    periods: [{ slug: '2', labelZh: '第二期', status: 'live' }], defaultPeriod: '2' };
  const page = await homeFixture(t, { ok: true, competitions: [competition] });
  buttonLabeled(page.f, await page.mount(), '看赛题').props.onClick();
  page.render();
  const catalogProps = page.calls.findLast(([, input]) => input.section === 'catalog')[1];
  const library = page.f.registrations.get('playground.library');
  const libraryTree = page.f.render(library.Component, { ...page.props, ...catalogProps });
  const panel = page.f.find(libraryTree, (node) => node.type?.name === 'CatalogPanel');
  const reads = [];
  await page.f.mount({ ...panel, props: { ...panel.props, query: async (input) => {
    reads.push(input);
    return { ok: true, competitionTable: [competition], challenges: { items: [] } };
  } } });
  assert.equal(reads[0].competition, competition.id);
  assert.equal(reads[0].period, '2');
});

test('[review-145] Home refresh displays the newly published period, keeps it on failure, and opens its catalog', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval', 'Date'], now: Date.parse('2035-01-03T12:00:00Z') });
  let published = '1';
  let scheduleUnavailable = false;
  let hubStatus = 'active';
  const labels = { 1: '第一期', 2: '第二期' };
  const client = createPlaygroundClient({ baseUrl: 'https://example.test/api', fetchImpl: async (url) => {
    if (url.pathname === '/api/contests') {
      return Response.json([{ slug: 'llm-deploy', hasPage: true, visibility: 'public', status: hubStatus }]);
    }
    if (url.pathname === '/api/hackathon/seasons') return Response.json([]);
    if (url.pathname === '/contests') {
      if (scheduleUnavailable) return new Response('', { status: 503 });
      return new Response('<script type="module" src="/period-' + published + '.js"></script>');
    }
    if (url.pathname === '/period-' + published + '.js') {
      return new Response('const schedule = Object.freeze([' + JSON.stringify({
        slug: published, labelZh: labels[published], startAt: '2035-01-01T00:00:00Z',
        endAt: '2035-01-08T00:00:00Z', layout: 'challenges', slots: [{ challengeId: 'fixture-' + published }],
      }) + '].map(period => Object.freeze({ ...period, ' +
        'challengeIds: Object.freeze(period.slots.map(slot => slot.challengeId).filter(Boolean)) })));');
    }
    assert.fail('unexpected request: ' + url.pathname);
  } });
  let service;
  registerWorkbenchQueries({ provide: (_, value) => { service = value; }, typert: { register() {} } },
    {}, undefined, undefined, undefined, client);

  let scheduleRead;
  const page = await homeFixture(t, undefined, { query(input, signal) {
    if (input.action === 'home_cache') return service.query(input, signal);
    if (input.section === 'competitions') return scheduleRead = service.query(input, signal);
    return homeSectionReply(homeReply, input);
  } });
  const home = page.home();
  const renderHome = () => page.f.render(home.type, home.props);
  const periodHeading = (tree) => text(page.f.find(tree, (node) => node.type === 'h3' && /第[一二]期/.test(text(node))));
  await page.mount();
  await scheduleRead;
  await settle();
  assert.match(periodHeading(renderHome()), /第一期/);

  published = '2';
  t.mock.timers.tick(300000);
  const { value: competitionTable } = await scheduleRead;
  await settle();
  assert.match(periodHeading(renderHome()), /第二期/);

  scheduleUnavailable = true;
  t.mock.timers.tick(300000);
  await scheduleRead;
  await settle();
  const afterFailure = renderHome();
  assert.match(periodHeading(afterFailure), /第二期/);
  assert.match(text(afterFailure), /有赛程未更新/);
  assert.match(text(afterFailure), /模型部署赛/);

  hubStatus = 'ended';
  const otherView = await service.query({ action: 'home_section', section: 'competitions' });
  assert.deepEqual(otherView.value.map(({ id }) => id), ['bohr-product']);
  t.mock.timers.tick(300000);
  await scheduleRead;
  await settle();
  const reconciled = renderHome();
  assert.doesNotMatch(text(reconciled), /模型部署赛/);
  assert.match(text(reconciled), /读取失败.*重试/);
  assert.equal(page.f.find(reconciled, (node) => node.type === 'time')?.props.dateTime,
    new Date(otherView.updatedAt).toISOString());
  buttonLabeled(page.f, reconciled, '看赛题').props.onClick();
  page.render();
  const catalogProps = page.calls.findLast(([, input]) => input.section === 'catalog')[1];
  const library = page.f.registrations.get('playground.library');
  const libraryTree = page.f.render(library.Component, { ...page.props, ...catalogProps });
  const panel = page.f.find(libraryTree, (node) => node.type?.name === 'CatalogPanel');
  const reads = [];
  await page.f.mount({ ...panel, props: { ...panel.props, query: async (input) => {
    reads.push(input);
    return { ok: true, competitionTable, challenges: { items: [] } };
  } } });
  assert.equal(reads[0].competition, 'bohr-product');
  assert.equal(reads[0].period, '2');
});

test('[review-145c] marks only the stale Home card and retries the competitions section', async (t) => {
  const stale = { id: 'scientific-facilities', nameZh: '赛程暂缓的比赛', status: 'live', periodsStale: true,
    periods: [{ slug: '1', labelZh: '第一期', status: 'live' }], defaultPeriod: '1' };
  const fresh = { id: 'bohr-product', nameZh: '赛程已更新的比赛', status: 'live',
    periods: [{ slug: '2', labelZh: '第二期', status: 'live' }], defaultPeriod: '2' };
  const calls = [];
  let competitions = [stale, fresh];
  const page = await homeFixture(t, undefined, { query: async (input) => {
    calls.push(input.section ?? input.action);
    return homeSectionReply({ ...homeReply, competitions }, input);
  } });
  const tree = await page.mount();
  const cards = findAll(tree, (node) => node.props?.className === 'pg-home-contest');
  assert.equal(cards.length, 2);
  assert.match(text(cards[0]), /第一期.*赛程暂未同步/);
  assert.match(text(cards[1]), /第二期/);
  assert.doesNotMatch(text(cards[1]), /赛程暂未同步/);

  competitions = [{ ...stale, periodsStale: false }, fresh];
  const before = calls.length;
  buttonLabeled(page.f, tree, '重试').props.onClick();
  await settle();
  assert.deepEqual(calls.slice(before), ['competitions']);
  const home = page.home();
  assert.doesNotMatch(text(page.f.render(home.type, home.props)), /赛程暂未同步/);
});

test('[review-145c] offers a competition-only retry when Home uses cached competition metadata', async (t) => {
  const calls = [];
  let metadataStale = true;
  const page = await homeFixture(t, undefined, { query: async (input) => {
    calls.push(input.section ?? input.action);
    const result = homeSectionReply(homeReply, input);
    return input.section === 'competitions' && metadataStale ? { ...result, metadataStale } : result;
  } });
  const tree = await page.mount();
  assert.match(text(tree), /赛事信息暂未同步/);
  assert.match(text(tree), /野外测量练习赛/);
  assert.doesNotMatch(text(tree), /赛程暂未同步/);

  metadataStale = false;
  const before = calls.length;
  buttonLabeled(page.f, tree, '重试').props.onClick();
  await settle();
  assert.deepEqual(calls.slice(before), ['competitions']);
  const home = page.home();
  assert.doesNotMatch(text(page.f.render(home.type, home.props)), /赛事信息暂未同步/);
});

test('[home] displays feed activity as text without active feed links or HTML', async (t) => {
  const page = await homeFixture(t);
  const tree = await page.mount();
  const list = page.f.find(tree, (node) => node.props?.className === 'pg-home-feed');
  assert.match(text(list), /样例研究员 提交了比较虚构地图/);
  assert.doesNotMatch(text(list), /<strong>/);
  assert.equal(findAll(list, (node) => node.type === 'a' || node.props?.dangerouslySetInnerHTML).length, 0);
});

test('[home-progressive] a pending participation count leaves the other stats and sections visible', async (t) => {
  const page = await homeFixture(t, undefined, { query: async (input) =>
    input.section === 'participation' ? new Promise(() => {}) : homeSectionReply(homeReply, input) });
  const tree = await page.mount();
  const stat = (label) => findAll(tree, (node) => node.type === 'div')
    .find((node) => node.props.children.some((child) => child?.type === 'dt' && text(child) === label));
  assert.match(text(stat('开放挑战')), /41/);
  assert.match(text(stat('骑士')), /加载中/);
  assert.equal(page.f.find(stat('骑士'), (node) => node.props?.role === 'status')?.type, 'span');
  for (const content of ['野外测量练习赛', '比较虚构地图', '样例研究员']) assert.ok(text(tree).includes(content));
});

test('[home-progressive] a failed block can be retried without rereading other blocks', async (t) => {
  const calls = [];
  const page = await homeFixture(t, undefined, { query: async (input) => {
    calls.push(input.section ?? input.action);
    if (input.section === 'feed' && calls.filter((section) => section === 'feed').length === 1) {
      return { ok: false };
    }
    return homeSectionReply(homeReply, input);
  } });
  const tree = await page.mount();
  assert.match(text(tree), /读取失败/);
  assert.match(text(tree), /比较虚构地图/);
  const before = calls.length;
  buttonLabeled(page.f, tree, '重试').props.onClick();
  await settle();
  assert.deepEqual(calls.slice(before), ['feed']);
  const element = page.home();
  assert.match(text(page.f.render(element.type, element.props)), /样例研究员/);
});

test('[home-progressive] reopening shows the Host timestamp and cached rows while a new read runs', async (t) => {
  let cached;
  let reads = 0;
  let finish;
  const page = await homeFixture(t, undefined, { query: async (input) => {
    if (input.action === 'home_cache') return { ok: true, sections: cached ? { challenges: cached } : {} };
    if (input.section !== 'challenges') return homeSectionReply(homeReply, input);
    if (++reads === 1) {
      cached = { value: homeReply.challenges, updatedAt: Date.parse('2026-11-29T02:34:00Z') };
      return { ok: true, ...cached };
    }
    return new Promise((resolve) => { finish = resolve; });
  } });
  const first = page.home();
  assert.match(text(await page.mount()), /比较虚构地图/);
  page.f.unmount(first.type);
  const reopened = await page.mount();
  assert.equal(reads, 2);
  assert.match(text(reopened), /更新于 \d\d:\d\d/);
  assert.match(text(reopened), /比较虚构地图/);
  finish({ ok: true, value: [{ id: 'new', titleZh: '刷新后新题' }], updatedAt: Date.now() });
  await settle();
  assert.match(text(page.f.render(first.type, first.props)), /刷新后新题/);
});

test('[home-progressive] unmount aborts a pending section even if the transport returns a late result', async (t) => {
  let finish, signal;
  const page = await homeFixture(t, undefined, { query: async (input, requestSignal) => {
    if (input.section !== 'feed') return homeSectionReply(homeReply, input);
    signal = requestSignal;
    return new Promise((resolve) => { finish = resolve; });
  } });
  const element = page.home();
  assert.match(text(await page.mount()), /加载中/);
  page.f.unmount(element.type);
  assert.equal(signal?.aborted, true);
  const before = page.f.stateWrites.length;
  finish(homeSectionReply(homeReply, { section: 'feed' }));
  await settle();
  assert.equal(page.f.stateWrites.length, before);
});

test('[home] refreshes all public sections at five minutes and stops when home is left', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const reads = [];
  const page = await homeFixture(t, undefined, { query: async (input) => {
    reads.push(input.section ?? input.action);
    return homeSectionReply(homeReply, input);
  } });
  const home = page.home();
  page.f.effects.length = 0;
  page.f.render(home.type, home.props);
  const cleanups = page.f.effects.splice(0).map((effect) => effect());
  t.after(() => cleanups.forEach((cleanup) => cleanup?.()));
  await settle();
  t.mock.timers.tick(299999);
  assert.deepEqual(reads, ['home_cache', ...homeSections]);
  t.mock.timers.tick(1);
  await settle();
  assert.deepEqual(reads, ['home_cache', ...homeSections, ...homeSections]);
  home.props.actions.browse();
  assert.equal(page.home(), undefined);
  page.f.unmount(home.type);
  cleanups.forEach((cleanup) => cleanup?.());
  t.mock.timers.tick(300000);
  assert.deepEqual(reads, ['home_cache', ...homeSections, ...homeSections]);
});

test('[home-progressive] a refresh supersedes a pending section without letting its old result replace the newer one', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  let finish, originalSignal;
  const page = await homeFixture(t, undefined, { query: async (input, signal) => {
    if (input.section === 'feed' && !originalSignal) {
      originalSignal = signal;
      return new Promise((resolve) => { finish = resolve; });
    }
    return homeSectionReply(homeReply, input);
  } });
  const tree = await page.mount();
  const feed = page.f.find(tree, (node) => node.type === 'section' && node.props['aria-label'] === '实时动态');
  assert.equal(text(page.f.find(feed, (node) => node.props?.role === 'status')), '加载中');
  t.mock.timers.tick(300000);
  await settle();
  assert.equal(originalSignal.aborted, true);
  const before = page.f.stateWrites.length;
  finish({ ok: true, value: [{ text: '过期的结果' }], updatedAt: Date.now() });
  await settle();
  const element = page.home();
  const content = text(page.f.render(element.type, element.props));
  assert.equal(page.f.stateWrites.length, before);
  assert.match(content, /样例研究员/);
  assert.doesNotMatch(content, /过期的结果/);
});
