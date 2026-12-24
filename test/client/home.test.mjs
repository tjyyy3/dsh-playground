import assert from 'node:assert/strict';
import test from 'node:test';
import { createSubmissionOverview } from '../../lib/submission/overview.js';
import { createPlaygroundClient } from '../../lib/api.js';
import { registerWorkbenchQueries } from '../../lib/queries.js';
import {
  buttonLabeled,
  challengeDetail,
  clientFixture,
  competitionTable,
  deferred,
  findAll,
  focusDom,
  homeFixture,
  homeReply,
  homeSectionReply,
  settle,
  text,
} from './harness.mjs';

const homeSections = ['facets', 'participation', 'discussions', 'competitions', 'challenges', 'feed'];

test('smart landing keeps empty, incomplete, archived and unrelated workspaces on Home', async (t) => {
  for (const [name, session, archivedSessionIds = []] of [
    ['empty', null],
    ['incomplete controller', { id: 'controller', blank: true, projectionValues: { playgroundController: { workspaceId: 'ws', sessionId: 'controller' } } }],
    ['archived controller', { id: 'controller', blank: false, projectionValues: { playgroundController: { workspaceId: 'ws', sessionId: 'controller' } } }, ['controller']],
    ['archived task', { id: 'task', projectionValues: { playgroundTask: { task: { challengeId: 'a' } } } }, ['task']],
    ['inherited marker', { id: 'fork', blank: false, projectionValues: { playgroundController: { workspaceId: 'ws', sessionId: 'original' } } }],
    ['another workspace', { id: 'task', workspaceId: 'other', projectionValues: { playgroundTask: { task: { challengeId: 'a' } } } }],
  ]) await t.test(name, async (t) => {
    const page = await homeFixture(t, undefined, {
      controllerSelection: { workspaceId: 'ws' },
      useWorkspaces: (select) => select({ phase: 'ready', items: [{ workspaceId: 'ws' }], archivedSessionIds }),
      useSessions: (select) => select({ ids: session ? [session.id] : [], byId: session ? { [session.id]: session } : {} }),
      inspectController: async () => ({ kind: 'absent' }),
    });
    await page.mount();
    page.commit();
    assert.ok(page.home());
    assert.equal(page.f.find(page.render(), (node) => node.props?.role === 'tab' && node.props['aria-selected']).props.children[0], '首页');
  });
});

test('smart landing opens Controller for initialized controllers and Playground tasks', async (t) => {
  for (const [name, session, workspaces] of [
    ['controller', { id: 'controller', blank: false, projectionValues: { playgroundController: { workspaceId: 'ws', sessionId: 'controller' } } }, undefined],
    ['task', { id: 'task', workspaceId: 'ws', projectionValues: { playgroundTask: { task: { challengeId: 'a' } } } }, undefined],
    ['task via workspace sessionIds', { id: 'task', projectionValues: { playgroundTask: { task: { challengeId: 'a' } } } }, { phase: 'ready', items: [{ workspaceId: 'ws', sessionIds: ['task'] }] }],
  ]) await t.test(name, async (t) => {
    const page = await homeFixture(t, undefined, {
      controllerSelection: { workspaceId: 'ws' },
      ...(workspaces && { useWorkspaces: (select) => select(workspaces) }),
      useSessions: (select) => select({ ids: [session.id], byId: { [session.id]: session } }),
      inspectController: async () => ({ kind: 'absent' }),
    });
    assert.equal(page.home(), undefined);
    assert.equal(page.f.find(page.render(), (node) => node.props?.role === 'tab' && node.props['aria-selected']).props.children[0], '主控');
  });
});

test('smart landing uses asynchronous inspection only for a non-archived initialized controller', async (t) => {
  for (const inspection of [{ kind: 'existing', sessionId: 'controller' }, { kind: 'existing', sessionId: 'controller', archived: true }, { kind: 'incomplete', sessionId: 'controller' }]) {
    await t.test(`${inspection.kind}${inspection.archived ? ' archived' : ''}`, async (t) => {
      const pending = deferred();
      const page = await homeFixture(t, undefined, { controllerSelection: { workspaceId: 'ws' },
        inspectController: () => pending.promise, openControllerChat: async () => {} });
      page.commit();
      assert.ok(page.home());
      pending.resolve(inspection);
      await settle();
      page.commit();
      assert.equal(Boolean(page.home()), inspection.kind !== 'existing' || inspection.archived === true);
    });
  }
});

test('smart landing preserves every explicit tab and settings selection across remounts', async (t) => {
  for (const view of ['home', 'controller', 'catalog', 'submissions', 'author', 'settings']) await t.test(view, async (t) => {
    const session = { id: 'task', projectionValues: { playgroundTask: { task: { challengeId: 'a' } } } };
    const page = await homeFixture(t, undefined, { controllerSelection: { workspaceId: 'ws', view },
      useSessions: (select) => select({ ids: [session.id], byId: { [session.id]: session } }),
      inspectController: async () => ({ kind: 'existing', sessionId: 'controller' }), openControllerChat: async () => {} });
    await page.mount();
    page.commit();
    page.unmount();
    page.commit();
    assert.equal(page.props.controllerSelection.view, view);
    assert.equal(Boolean(page.home()), view === 'home');
    const tree = page.render();
    if (view === 'settings') assert.equal(page.f.find(tree, (node) => node.type?.name === 'SettingsPage').props.active, true);
    else assert.equal(page.f.find(tree, (node) => node.props?.role === 'tab' && node.props['aria-selected']).props.key, view);
  });
});

test('late inspection never overrides a clicked tab, brand or settings button', async (t) => {
  for (const [label, view] of [['首页', 'home'], ['主控', 'controller'], ['赛题', 'catalog'], ['提交', 'submissions'], ['出题', 'author'], ['brand', 'home'], ['settings', 'settings']]) {
    await t.test(label === 'brand' || label === 'settings' ? label : view, async (t) => {
      const pending = deferred();
      const page = await homeFixture(t, undefined, { controllerSelection: { workspaceId: 'ws' },
        inspectController: () => pending.promise, openControllerChat: async () => {} });
      page.commit();
      const control = page.f.find(page.render(), (node) => label === 'brand' ? node.props?.className === 'pg-controller-brand'
        : label === 'settings' ? node.props?.className === 'pg-controller-connection'
        : node.props?.role === 'tab' && text(node).startsWith(label));
      control.props.onClick();
      page.commit();
      pending.resolve({ kind: 'existing', sessionId: 'controller' });
      await settle();
      page.commit();
      assert.equal(page.props.controllerSelection.view, view);
      assert.equal(Boolean(page.home()), view === 'home');
    });
  }
});

test('smart landing follows session history loaded after the initial render', async (t) => {
  let sessions = { ids: [], byId: {} };
  const page = await homeFixture(t, undefined, { useSessions: (select) => select(sessions) });
  page.commit();
  assert.ok(page.home());
  sessions = { ids: ['task'], byId: { task: { id: 'task', projectionValues: { playgroundTask: { task: { challengeId: 'a' } } } } } };
  page.commit();
  assert.equal(page.home(), undefined);
});

test('smart landing scopes tasks lacking workspaceId to the selected workspace and never hijacks after a workspace switch', async (t) => {
  const sessions = {
    ids: ['task-a'],
    byId: { 'task-a': { id: 'task-a', projectionValues: { playgroundTask: { task: { challengeId: 'a', cwd: '/ws-a' } } } } },
  };
  const workspaces = {
    phase: 'ready',
    items: [
      { workspaceId: 'ws-a', title: 'A', path: '/ws-a', sessionIds: ['task-a'] },
      { workspaceId: 'ws-b', title: 'B', path: '/ws-b', sessionIds: [] },
    ],
  };
  const page = await homeFixture(t, undefined, {
    controllerSelection: { workspaceId: 'ws-b' },
    useWorkspaces: (select) => select(workspaces),
    useSessions: (select) => select(sessions),
    inspectController: async () => ({ kind: 'absent', codex: 'unavailable', delegation: 'unavailable' }),
  });
  page.commit();
  await settle();
  page.commit();
  assert.ok(page.home(), 'an empty selected workspace stays on Home when another workspace holds a task without session.workspaceId');

  const pending = deferred();
  const switched = await homeFixture(t, undefined, {
    controllerSelection: { workspaceId: 'ws-b' },
    useWorkspaces: (select) => select(workspaces),
    useSessions: (select) => select({ ids: [], byId: {} }),
    inspectController: async ({ workspaceId }) => workspaceId === 'ws-a' ? pending.promise : { kind: 'absent', codex: 'unavailable', delegation: 'unavailable' },
    openControllerChat: async () => {},
  });
  switched.commit();
  switched.f.find(switched.render(), (node) => node.type === 'select').props.onChange({ target: { value: 'ws-a' } });
  switched.commit();
  pending.resolve({ kind: 'existing', sessionId: 'controller-a', archived: false, codex: 'registered', delegation: 'available' });
  await settle();
  switched.commit();
  assert.ok(switched.home(), 'switching workspaces on Home cancels auto-landing to Controller');
});

function showPlaza(page, tree, render = page.renderHome) {
  const toggle = buttonLabeled(page.f, tree, '展开平台广场');
  assert.equal(toggle.props['aria-expanded'], false);
  toggle.props.onClick();
  const opened = render();
  assert.equal(buttonLabeled(page.f, opened, '收起平台广场').props['aria-expanded'], true);
  return opened;
}

function overviewRefresh(page, tree = page.render()) {
  const tooltip = page.f.find(tree, (node) => node.props?.role === 'tooltip' && text(node) === '刷新平台概览');
  return tooltip && page.f.find(tree, (node) => node.type === 'button' && node.props['aria-labelledby'] === tooltip.props.id);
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
    controllerSelection: { view: 'home' },
    useSessions: (select) => select({ ids: sessions.map(({ id }) => id), byId: Object.fromEntries(sessions.map((item) => [item.id, item])) }),
    useWorkspaces: (select) => select({ phase: 'ready', items: [], archivedSessionIds: ['archived'] }),
    query: async (input) => {
      queries.push(input);
      if (input.action === 'home_cache' || input.action === 'home_section') return homeSectionReply(homeReply, input);
      if (input.action === 'catalog') return { ok: true, webBase, challenges: { items: [challenge] } };
      if (input.action === 'challenge') return { ...challengeDetail(), id: challenge.id };
      if (input.action === 'my_attempts_summary') return { ok: true, byId: {} };
      if (input.action === 'my_attempts') return { ok: true, items: [{ id: 101, challengeId: challenge.id, authorId: account }] };
      assert.fail(input.action);
    },
  });
  const { f } = page;
  globalThis.document = { addEventListener() {}, removeEventListener() {} };
  t.after(() => { delete globalThis.document; });
  f.find(page.render(), (node) => node.type?.name === 'AuthStatusPanel').props.onStatusChange('authenticated', { id: account }, webBase);
  await page.mount();
  const renderHome = () => page.renderHome({ taskRows: controllerRows, controllerRows });
  buttonLabeled(f, showPlaza(page, renderHome(), renderHome), challenge.titleZh).props.onClick();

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

test('[home] places the overview refresh immediately before Help and only on Home', async (t) => {
  const page = await homeFixture(t);
  const tree = page.render();
  const header = page.f.find(tree, (node) => node.type === 'header' && node.props.className === 'pg-controller-bar');
  const actions = page.f.find(header, (node) => node.props?.className === 'pg-controller-account').props.children.filter(Boolean);
  const refresh = overviewRefresh(page, header);
  const help = buttonLabeled(page.f, header, '帮助');
  assert.ok(refresh);
  assert.ok(help);
  assert.equal(overviewRefresh(page, actions[actions.indexOf(help) - 1]), refresh);
  assert.equal(page.f.find(refresh, (node) => node.type === 'svg').props['aria-hidden'], true);
  for (const label of ['主控', '赛题', '提交', '出题 Beta']) {
    page.f.find(page.render(), (node) => node.props?.role === 'tab' && text(node) === label).props.onClick();
    assert.equal(overviewRefresh(page), undefined, label);
  }
  page.f.find(page.render(), (node) => node.props?.role === 'tab' && text(node) === '首页').props.onClick();
  assert.ok(overviewRefresh(page));
  page.f.find(page.render(), (node) => node.props?.title === '连接设置').props.onClick();
  assert.equal(overviewRefresh(page), undefined);
});

test('[home] displays all home blocks and opens the existing challenge details drawer', async (t) => {
  const page = await homeFixture(t);
  const initial = await page.mount();
  assert.doesNotMatch(text(initial), /从一道题直击科研现场|继续推进|最新挑战/);
  assert.match(text(initial), /实时动态.*样例研究员/);
  assert.equal(findAll(initial, (node) => node.type === 'dt').length, 5);
  const tree = showPlaza(page, initial);
  for (const label of ['浏览赛题', '初始化工作区主控', 'AI 辅助出题', '准备就绪检查', '开放挑战', '正在进行的比赛', '最新挑战', '实时动态']) {
    assert.ok(text(tree).includes(label), label);
  }
  buttonLabeled(page.f, tree, '比较虚构地图').props.onClick();
  const drawer = page.f.find(page.renderHome(), (node) => node.type?.name === 'ChallengeDetailDrawer');
  assert.equal(drawer.props.challenge.id, 'fixture-maps');
});

test('[home] keeps entry points and all five readiness steps available when all public sources fail', async (t) => {
  const page = await homeFixture(t, Error('offline'));
  const tree = showPlaza(page, await page.mount());
  assert.match(text(tree), /浏览赛题.*初始化工作区主控.*AI 辅助出题.*准备就绪检查/);
  assert.match(text(tree), /欢迎使用 Playground 工作台.*浏览公开赛题无需登录/);
  assert.doesNotMatch(text(tree), /补充假设和验证标准/);
  assert.ok(buttonLabeled(page.f, tree, '浏览赛题'));
  assert.match(text(tree), /正在进行的比赛.*读取失败.*最新挑战.*读取失败.*实时动态.*读取失败/);
  assert.equal(findAll(tree, (node) => node.type === 'button' && text(node) === '重试').length, 0);
  assert.ok(overviewRefresh(page));
  const readiness = page.f.find(tree, (node) => node.props?.className === 'pg-home-readiness');
  assert.equal(findAll(readiness, (node) => node.type === 'li').length, 5);
  buttonLabeled(page.f, tree, '初始化工作区主控').props.onClick();
  assert.ok(page.f.find(page.render(), (node) => node.props?.role === 'tab' && text(node) === '主控').props['aria-selected']);
});

test('[home] shows a zero statistic alongside available counts and suppresses zero attempt counts', async (t) => {
  const page = await homeFixture(t, { ok: true, stats: { ...homeReply.stats, discussions: 0 },
    challenges: [{ id: 'fresh', titleZh: '虚构新题', attempts: 0 }] });
  const tree = showPlaza(page, await page.mount());
  assert.match(text(tree), /开放挑战 41.*累计尝试 321.*讨论 0/);
  assert.match(text(tree), /正在进行的比赛.*暂无进行中.*实时动态.*暂无动态/);
  assert.doesNotMatch(text(tree), /0 次/);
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
  const { renderHome } = page;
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
  assert.deepEqual(page.home().props.sections.competitions.entry.value.find((item) => item.id === 'bohr-product').challengeIds, ['fixture-2']);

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
  assert.match(text(reconciled), /读取失败/);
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

test('[review-145c] marks only the stale Home card and clears it on Home refresh', async (t) => {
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
  await overviewRefresh(page).props.onClick();
  assert.deepEqual(calls.slice(before), homeSections);
  assert.doesNotMatch(text(page.renderHome()), /赛程暂未同步/);
});

test('[review-145c] keeps cached competition metadata until Home refresh succeeds', async (t) => {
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
  await overviewRefresh(page).props.onClick();
  assert.deepEqual(calls.slice(before), homeSections);
  assert.doesNotMatch(text(page.renderHome()), /赛事信息暂未同步/);
});

test('[home] displays feed activity as text without active feed links or HTML', async (t) => {
  const page = await homeFixture(t);
  const tree = showPlaza(page, await page.mount());
  const list = page.f.find(tree, (node) => node.props?.className === 'pg-home-feed');
  assert.match(text(list), /样例研究员 提交了比较虚构地图/);
  assert.doesNotMatch(text(list), /<strong>/);
  assert.equal(findAll(list, (node) => node.type === 'a' || node.props?.dangerouslySetInnerHTML).length, 0);
});

test('[home-progressive] a pending participation count leaves the other stats and sections visible', async (t) => {
  const page = await homeFixture(t, undefined, { query: async (input) =>
    input.section === 'participation' ? new Promise(() => {}) : homeSectionReply(homeReply, input) });
  const tree = showPlaza(page, await page.mount());
  const stat = (label) => findAll(tree, (node) => node.type === 'div')
    .find((node) => node.props.children.some((child) => child?.type === 'dt' && text(child) === label));
  assert.match(text(stat('开放挑战')), /41/);
  assert.match(text(stat('骑士')), /加载中/);
  assert.equal(page.f.find(stat('骑士'), (node) => node.props?.role === 'status')?.type, 'span');
  for (const content of ['野外测量练习赛', '比较虚构地图', '样例研究员']) assert.ok(text(tree).includes(content));
});

test('[home-progressive] one Home refresh reloads all public sections and recovers a failed block while background reads are pending', async (t) => {
  const calls = [];
  let backgroundSignal;
  const feedResponse = Promise.withResolvers();
  const page = await homeFixture(t, undefined, { query: async (input, signal) => {
    calls.push(input.section ?? input.action);
    if (input.section === 'participation' && !backgroundSignal) {
      backgroundSignal = signal;
      return new Promise(() => {});
    }
    if (input.section === 'feed') return calls.filter((section) => section === 'feed').length === 1
      ? { ok: false } : feedResponse.promise;
    return homeSectionReply(homeReply, input);
  } });
  const tree = showPlaza(page, await page.mount());
  assert.match(text(tree), /读取失败/);
  assert.match(text(tree), /比较虚构地图/);
  const before = calls.length;
  const refresh = overviewRefresh(page);
  assert.equal(refresh.props['aria-disabled'], false);
  const refreshed = refresh.props.onClick();
  await settle();
  assert.equal(backgroundSignal.aborted, true);
  assert.deepEqual(calls.slice(before), homeSections);
  const busy = overviewRefresh(page);
  assert.equal(busy.props['aria-disabled'], true);
  assert.equal(busy.props['aria-busy'], true);
  assert.equal(busy.props.disabled, undefined);
  assert.equal(busy.props.tabIndex, undefined);
  await busy.props.onClick();
  assert.deepEqual(calls.slice(before), homeSections);
  assert.match(text(page.renderHome()), /比较虚构地图/);
  feedResponse.resolve(homeSectionReply(homeReply, { section: 'feed' }));
  await refreshed;
  assert.equal(overviewRefresh(page).props['aria-disabled'], false);
  assert.match(text(page.renderHome()), /样例研究员/);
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
  assert.match(text(showPlaza(page, await page.mount())), /比较虚构地图/);
  page.home().props.actions.browse();
  page.commit();
  page.f.find(page.render(), (node) => node.props?.role === 'tab' && text(node) === '首页').props.onClick();
  const reopened = showPlaza(page, await page.mount());
  assert.equal(reads, 2);
  assert.match(text(reopened), /更新于 \d\d:\d\d/);
  assert.match(text(reopened), /比较虚构地图/);
  finish({ ok: true, value: [{ id: 'new', titleZh: '刷新后新题' }], updatedAt: Date.now() });
  await settle();
  assert.match(text(page.renderHome()), /刷新后新题/);
});

test('[home-progressive] unmount aborts a pending section even if the transport returns a late result', async (t) => {
  let finish, signal;
  const page = await homeFixture(t, undefined, { query: async (input, requestSignal) => {
    if (input.section !== 'feed') return homeSectionReply(homeReply, input);
    signal = requestSignal;
    return new Promise((resolve) => { finish = resolve; });
  } });
  assert.match(text(await page.mount()), /加载中/);
  page.unmount();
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
  await page.mount();
  t.mock.timers.tick(299999);
  assert.deepEqual(reads, ['home_cache', ...homeSections]);
  t.mock.timers.tick(1);
  await settle();
  assert.deepEqual(reads, ['home_cache', ...homeSections, ...homeSections]);
  page.home().props.actions.browse();
  page.commit();
  assert.equal(page.home(), undefined);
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
  const tree = showPlaza(page, await page.mount());
  const feed = page.f.find(tree, (node) => node.type === 'section' && node.props['aria-label'] === '实时动态');
  assert.equal(text(page.f.find(feed, (node) => node.props?.role === 'status')), '加载中');
  t.mock.timers.tick(300000);
  await settle();
  assert.equal(originalSignal.aborted, true);
  const before = page.f.stateWrites.length;
  finish({ ok: true, value: [{ text: '过期的结果' }], updatedAt: Date.now() });
  await settle();
  const content = text(page.renderHome());
  assert.equal(page.f.stateWrites.length, before);
  assert.match(content, /样例研究员/);
  assert.doesNotMatch(content, /过期的结果/);
});

for (const failure of ['failed', 'metadataStale', 'periodsStale']) {
  for (const late of ['resolve', 'reject']) {
    test(`[pr207] ${failure} permits toolbar retry during a manual refresh and ignores late ${late}`, async (t) => {
      const rounds = new Map();
      const pending = deferred(), replacement = deferred();
      let replacedSignal;
      const page = await homeFixture(t, undefined, { query: async (input, signal) => {
        if (input.action !== 'home_section') return homeSectionReply(homeReply, input);
        const round = (rounds.get(input.section) ?? 0) + 1;
        rounds.set(input.section, round);
        if (round === 2 && input.section === 'participation') {
          replacedSignal = signal;
          return pending.promise;
        }
        if (round === 3 && input.section === 'feed') return replacement.promise;
        if (round === 2 && input.section === 'competitions') {
          if (failure === 'failed') return { ok: false };
          const response = homeSectionReply(homeReply, input);
          return failure === 'metadataStale' ? { ...response, metadataStale: true }
            : { ...response, value: response.value.map((item) => ({ ...item, periodsStale: true })) };
        }
        return homeSectionReply(homeReply, input);
      } });
      await page.mount();
      const original = overviewRefresh(page).props.onClick();
      await settle();
      assert.match(text(page.renderHome()), failure === 'failed' ? /读取失败/ : failure === 'metadataStale' ? /赛事信息暂未同步/ : /有赛程未更新/);
      const retry = overviewRefresh(page);
      assert.equal(retry.props['aria-busy'], true);
      assert.equal(retry.props['aria-disabled'], false);
      const retried = retry.props.onClick();
      await settle();
      assert.equal(replacedSignal.aborted, true);
      assert.equal(overviewRefresh(page).props['aria-disabled'], true);
      if (late === 'resolve') pending.resolve({ ok: true, value: 999999, updatedAt: Date.now() });
      else pending.reject(Error('replaced read failed'));
      await original;
      assert.equal(overviewRefresh(page).props['aria-busy'], true);
      assert.doesNotMatch(text(page.renderHome()), /999999/);
      replacement.resolve(homeSectionReply(homeReply, { section: 'feed' }));
      await retried;
      assert.equal(overviewRefresh(page).props['aria-busy'], false);
      assert.equal(overviewRefresh(page).props['aria-disabled'], false);
      assert.doesNotMatch(text(page.renderHome()), /读取失败|赛事信息暂未同步|有赛程未更新/);
      assert.ok(homeSections.every((name) => rounds.get(name) === 3));
    });
  }
}

test('[pr207] statistics keep the numeric value separate from per-stat loading status', async (t) => {
  const page = await homeFixture(t, undefined, { query: async (input) =>
    input.section === 'participation' ? new Promise(() => {}) : homeSectionReply(homeReply, input) });
  const tree = await page.mount();
  const stats = page.f.find(tree, (node) => node.type === 'dl' && node.props.className === 'pg-home-stats');
  const row = findAll(stats, (node) => node.type === 'div').find((node) =>
    findAll(node, (child) => child.type === 'dt').some((child) => text(child) === '骑士'));
  const definitions = findAll(row, (node) => node.type === 'dd');
  assert.equal(text(definitions[0]), '—');
  assert.equal(definitions[1].props.className, 'pg-home-stat-status');
  assert.match(text(definitions[1]), /加载中/);
});

test('signed-out Home and its challenge details use only public reads without opening login', async (t) => {
  const reads = [];
  const page = await homeFixture(t, undefined, { query: async (input) => {
    reads.push(input.action);
    if (input.action === 'challenge') return challengeDetail({ id: 'fixture-maps' });
    assert.ok(['home_cache', 'home_section'].includes(input.action));
    return homeSectionReply(homeReply, input);
  } });
  const auth = page.f.find(page.render(), (node) => node.type?.name === 'AuthStatusPanel');
  auth.props.onStatusChange('unauthenticated');
  assert.equal(page.f.render(auth.type, auth.props), null);
  const tree = showPlaza(page, await page.mount());
  assert.ok(buttonLabeled(page.f, tree, '浏览赛题'));
  buttonLabeled(page.f, tree, '比较虚构地图').props.onClick();
  const home = page.home();
  const drawer = page.f.find(page.f.render(home.type, home.props), (node) => node.type?.name === 'ChallengeDetailDrawer');
  focusDom(t);
  const detail = await page.f.mount(drawer);
  assert.match(text(detail), /合成赛题/);
  assert.equal(page.f.find(detail, (node) => node.type === 'form'), undefined);
  assert.ok(reads.includes('challenge'));
  assert.equal(page.props.controllerSelection.view, undefined);
});

test('[A3][A6] Home pauses polling when hidden or workbench inactive, resumes on visibility restore, and passes account/baseUrl to ChallengeDetailDrawer', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval', 'Date'], now: Date.UTC(2026, 11, 21, 10, 0, 0) });
  const visibilityListeners = new Set();
  const prevDoc = globalThis.document;
  globalThis.document = {
    visibilityState: 'visible',
    addEventListener: (type, fn) => { if (type === 'visibilitychange') visibilityListeners.add(fn); },
    removeEventListener: (type, fn) => { if (type === 'visibilitychange') visibilityListeners.delete(fn); },
  };
  t.after(() => {
    if (prevDoc === undefined) delete globalThis.document;
    else globalThis.document = prevDoc;
  });

  let panelId = 'playground';
  let sectionReads = 0;
  const webBase = 'https://home-audit.example.test';
  const page = await homeFixture(t, undefined, {
    controllerSelection: { view: 'home' },
    usePanelInfo: (select) => select({ activePanelId: panelId }),
    query: async (input) => {
      if (input.action === 'home_section') sectionReads += 1;
      if (input.action === 'challenge') return challengeDetail({ id: 'fixture-maps' });
      return homeSectionReply(homeReply, input);
    },
  });
  page.f.find(page.render(), (n) => n.type?.name === 'AuthStatusPanel').props.onStatusChange('authenticated', { id: 'acc-home' }, webBase);
  await page.mount();
  assert.equal(sectionReads, 6, 'initial mount fetches 6 home sections');

  // A6: opening ChallengeDetailDrawer from Home passes account and baseUrl (enabling SotaSummary).
  buttonLabeled(page.f, showPlaza(page, page.renderHome()), '比较虚构地图').props.onClick();
  const drawer = page.f.find(page.renderHome(), (n) => n.type?.name === 'ChallengeDetailDrawer');
  assert.equal(drawer.props.account, 'acc-home');
  assert.equal(drawer.props.baseUrl, webBase);

  // A3: when tab is hidden, 5-minute interval ticks do NOT fire home_section RPCs; restoring visibility refreshes once.
  globalThis.document.visibilityState = 'hidden';
  t.mock.timers.tick(5 * 60 * 1000);
  await settle();
  assert.equal(sectionReads, 6, 'no home_section RPCs while document is hidden');

  globalThis.document.visibilityState = 'visible';
  for (const fn of [...visibilityListeners]) fn();
  await settle();
  assert.equal(sectionReads, 12, 'restoring visibility resumes deferred home refresh');

  // A3: when workbench panel is inactive, ReleaseIndicator, SettingsPage, and playground.library receive active: false.
  panelId = 'chat';
  const inactiveTree = page.render();
  assert.equal(page.f.find(inactiveTree, (n) => n.type?.name === 'ReleaseIndicator').props.active, false);
  assert.equal(page.f.find(inactiveTree, (n) => n.type?.name === 'SettingsPage').props.active, false);
  assert.equal(page.f.find(inactiveTree, (n) => n.type?.name === 'HomePanel').props.active, false);
  // Interval stops while workbench is inactive.
  page.commit();
  t.mock.timers.tick(5 * 60 * 1000);
  await settle();
  assert.equal(sectionReads, 12, 'no home_section RPCs while workbench is inactive');
});

test('[A6] Home latest-attempt resets and reloads when webBase switches with the same account ID', async (t) => {
  let currentBase = 'https://alpha.example.test';
  let summaryCalls = 0;
  const pendingBeta = deferred();
  const page = await homeFixture(t, undefined, {
    controllerSelection: { view: 'home', workspaceId: 'ws' },
    useWorkspaces: (select) => select({ phase: 'ready', items: [{ workspaceId: 'ws', title: 'WS' }] }),
    inspectController: async () => ({ kind: 'existing', sessionId: 'ctrl-1', archived: false }),
    openControllerChat: async () => {},
    query: async (input) => {
      if (input.action === 'my_attempts_summary') {
        summaryCalls += 1;
        if (currentBase === 'https://alpha.example.test') {
          return { ok: true, byId: { c1: { items: [{ id: 101, authorId: 'same-acc', score: 88, scoringState: { scoreIsFinal: true }, createdAt: '2026-12-20T00:00:00Z' }] } } };
        }
        return pendingBeta.promise;
      }
      return homeSectionReply(homeReply, input);
    },
  });
  const setAuth = (base) => {
    currentBase = base;
    page.f.find(page.render(), (n) => n.type?.name === 'AuthStatusPanel').props.onStatusChange('authenticated', { id: 'same-acc' }, base);
  };
  setAuth('https://alpha.example.test');
  assert.match(text(await page.mount()), /#101/);
  assert.equal(summaryCalls, 1);

  // Switch platform to beta with the SAME account ID: #101 must disappear immediately and trigger a fresh fetch!
  setAuth('https://beta.example.test');
  const betaTree = page.renderHome();
  page.commit();
  assert.doesNotMatch(text(betaTree), /#101/, 'previous platform attempt must not remain visible after webBase switch');
  await settle();
  assert.equal(summaryCalls, 2, 'switching webBase refetches my_attempts_summary');

  pendingBeta.resolve({ ok: true, byId: { c2: { items: [{ id: 202, authorId: 'same-acc', score: 91, scoringState: { scoreIsFinal: true }, createdAt: '2026-12-21T00:00:00Z' }] } } });
  await settle();
  assert.match(text(page.renderHome()), /#202/);
});

const homeAccount = { authStatus: 'authenticated', account: 'member', webBase: 'https://example.test' };
const scored = (id, score, createdAt = '2026-12-21T01:00:00Z') => ({
  id, authorId: 'member', createdAt, scoringState: { scoreIsFinal: true, displayScore: score },
});

test('[home] AI authoring works on first run and on the command bar using normal workspace selection', async (t) => {
  for (const controllerId of ['', 'controller']) await t.test(controllerId || 'first run', async (t) => {
    const page = await homeFixture(t, undefined, {
      controllerSelection: { view: 'home', workspaceId: 'ws' },
      useWorkspaces: (select) => select({ phase: 'ready', items: [{ workspaceId: 'ws', title: 'Lab' }] }),
    });
    const tree = await page.mount({ controllerId });
    const buttons = findAll(tree, (node) => node.type === 'button' && text(node) === 'AI 辅助出题');
    assert.equal(buttons.length, 1);
    if (controllerId) {
      assert.match(text(tree), /主控就绪.*打开主控.*AI 辅助出题.*浏览赛题/);
      assert.doesNotMatch(text(tree), /继续主控对话|欢迎使用|今日提交|已点亮 0 题/);
      assert.match(text(tree), /登录后可查看个人提交记录/);
      assert.equal(findAll(tree, (node) => node.props?.['data-date']).length, 0);
    }
    buttons[0].props.onClick();
    const author = page.f.find(page.render(), (node) => node.type?.name === 'AuthoringPanel');
    assert.equal(page.props.controllerSelection.view, 'author');
    assert.equal(author.props.workspaceId, 'ws');
  });
});

test('[home] summary alone activates Home, counts all attempts by Beijing day and keeps best and latest scores distinct', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-21T11:00:00Z') });
  const rows = [
    ['2026-11-23T15:59:59Z', 90], ['2026-11-23T16:00:00Z', 58],
    ['2026-12-20T14:00:00Z', 67], ['2026-12-20T15:59:59Z', 0],
    ['2026-12-20T16:00:00Z', 63], ['2026-12-20T16:01:00Z', 61],
    ['2026-12-21T01:00:00Z', 75], ['2026-12-21T02:00:00Z', undefined],
  ].map(([time, score], i) => ({
    challengeId: 'maps', attemptId: 100 + i, authorId: 'member', time, paperZh: '合成地图',
    status: score == null ? 'failed' : 'final', scoringState: { scoreIsFinal: score != null, displayScore: score },
  }));
  let reads = 0;
  const overview = createSubmissionOverview({
    baseUrl: homeAccount.webBase + '/api',
    getCurrentUser: async () => ({ authenticated: true, user: { id: homeAccount.account } }),
    getUserSubmissions: async () => {
      reads++;
      return [...rows, rows[1], { ...rows[2], attemptId: 200, authorId: 'foreign' }];
    },
  });
  const page = await homeFixture(t, undefined, { query: async (input, signal) => input.action === 'my_attempts_summary'
    ? { ok: true, ...await overview.historySummary({ signal }) } : homeSectionReply(homeReply, input) });
  const tree = await page.mount(homeAccount);
  assert.equal(reads, 1);
  assert.match(text(tree), /未初始化主控.*今日提交 4 次.*已点亮 1 题.*最近出分 #106.*75.*创建主控/);
  assert.match(text(tree), /合成地图.*最佳 90.*提交 8 次/);
  assert.match(text(tree), /已点亮赛题 1 累计提交 8/);
  assert.doesNotMatch(text(tree), /欢迎使用|#200/);
  const days = findAll(tree, (node) => node.props?.['data-date']);
  assert.equal(days.length, 28);
  assert.equal(days[0].props['data-date'], '2026-11-24');
  assert.equal(days.at(-1).props['data-date'], '2026-12-21');
  assert.deepEqual([0, 1, 26, 27].map((index) => days[index].props['data-level']), [1, 0, 2, 3]);
  assert.equal(text(days.at(-1)).trim(), '2026-12-21 · 提交 4 次');
  for (const cell of days) assert.equal(cell.props['aria-label'], text(cell).trim());
  const events = page.f.find(tree, (node) => node.props?.className === 'pg-home-events');
  assert.match(text(events), /#107.*评测失败.*#106.*75/);
  assert.doesNotMatch(text(events), /样例研究员/);
  buttonLabeled(page.f, tree, '最近出分').props.onClick();
  assert.equal(page.props.controllerSelection.view, 'submissions');
});

test('[home] personal competition bars require matching membership, with time fallback and exact period selection', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-21T00:00:00Z') });
  const live = { status: 'live', startAt: '2026-12-20T00:00:00Z', endAt: '2026-12-24T00:00:00Z' };
  const competitions = [
    { ...live, id: 'new', nameZh: '实时赛程', count: 15, defaultPeriod: 'a',
      periods: [{ ...live, slug: 'a', labelZh: '分期', count: 2, challengeIds: ['m', 'n'] }] },
    { ...live, id: 'llm-deploy', nameZh: '静态赛程', count: 2 },
    { ...live, id: 'unknown', nameZh: '缺失赛程', count: 7, challengeIds: ['m'] },
  ];
  const page = await homeFixture(t, undefined, { query: async (input) => input.action === 'my_attempts_summary'
    ? { ok: true, byId: { m: { items: [scored(2, 71), scored(1, 0)] }, 'llm-challenge-arena-v1': { items: [scored(3, 100)] } } }
    : homeSectionReply({ ...homeReply, competitions }, input) });
  const bars = (tree) => findAll(tree, (node) => node.type === 'progress').map((node) => [node.props['aria-label'], node.props.value]);
  const tree = await page.mount(homeAccount);
  assert.deepEqual(bars(tree), [['赛题点亮进度', 0.5], ['赛题点亮进度', 0.5], ['比赛时间进度', 0.25]]);
  assert.match(text(tree), /剩 3 天.*已点亮 1 \/ 2 题.*缺失赛程.*7 道题.*赛程进度 25%/);
  assert.deepEqual(bars(page.renderHome({ controllerId: 'ctrl' })), Array(3).fill(['比赛时间进度', 0.25]));
});

test('[home] work queue prioritizes running tasks, merges saved challenges with scores and skips completed challenges', async (t) => {
  const saved = ['b', 'a'].map((id, i) => ({ id, title: id, titleZh: '收藏' + id, savedAt: 2 - i }));
  const f = await clientFixture(t, {}, { localStorage: { getItem: (key) => key.endsWith('bookmarks.v1') ? JSON.stringify(saved) : null } });
  const main = f.registrations.get('main');
  const root = f.render(main.Component, { ...main.definition.inject(), controllerSelection: { view: 'home' },
    useControllerTarget: () => null, useWorkspaces: (select) => select({ phase: 'ready', items: [] }),
    useSessions: (select) => select({ ids: [], byId: {} }), renderSlot: () => null });
  const home = f.find(root, (node) => node.type?.name === 'HomePanel');
  const byId = Object.fromEntries(['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((id, index) =>
    [id, { items: [{ ...scored(index + 1, id === 'g' ? 100 : 60 + index), challengeTitleZh: '尝试' + id }] }]));
  const props = { ...home.props, ...homeAccount, taskRows: [
    { childId: '1', state: 'running', challenge: { id: 'a', titleZh: '任务a' } },
    { childId: '2', state: 'running', challenge: { id: 'a' } },
    { childId: '3', state: 'settled', challenge: { id: 'c' } },
  ], query: async () => ({ ok: true, byId }) };
  const tree = await f.mount({ ...home, props });
  const queue = f.find(tree, (node) => node.props?.className === 'pg-home-queue');
  assert.deepEqual(findAll(queue, (node) => node.props?.['aria-haspopup'] === 'dialog').map(text),
    ['收藏a', '收藏b', '尝试f', '尝试e', '尝试d']);
  assert.match(text(queue), /收藏a.*运行中.*最佳 60.*收藏b.*最佳 61/);
  assert.match(text(tree), /2 个子任务运行中.*工作区任务 3/);
  const remove = f.find(queue, (node) => node.props?.['aria-label'] === '移除收藏：收藏b');
  remove.props.onClick();
  assert.doesNotMatch(text(f.render(home.type, props)), /收藏b/);
  buttonLabeled(f, queue, '尝试f').props.onClick();
  const drawer = f.find(f.render(home.type, props), (node) => node.type?.name === 'ChallengeDetailDrawer');
  assert.equal(drawer.props.challenge.id, 'f');
  assert.equal(drawer.props.account, homeAccount.account);
  assert.equal(drawer.props.baseUrl, homeAccount.webBase);
});

test('[home] account changes abort pending reads, reject mismatched evidence and suspend while inactive', async (t) => {
  const requests = [];
  const page = await homeFixture(t, undefined, { query: (input, signal) => {
    if (input.action !== 'my_attempts_summary') return homeSectionReply(homeReply, input);
    const read = deferred();
    requests.push({ ...read, signal });
    return read.promise;
  } });
  const other = { ...homeAccount, account: 'second', controllerId: 'ctrl' };
  await page.mount(homeAccount);
  page.commit(other);
  assert.equal(requests[0].signal.aborted, true);
  requests[1].resolve({ ok: true, byId: {
    right: { items: [{ ...scored(12, 0), authorId: 'second' }] },
    wrong: { items: [scored(9, 99)], submissionCounts: { lifetime: 999 } },
    elsewhere: { baseUrl: 'https://another.test', items: [{ ...scored(10, 99), authorId: 'second' }] },
  } });
  await settle();
  requests[0].resolve({ ok: true, byId: { old: { items: [scored(11, 98)] } } });
  await settle();
  const tree = page.renderHome(other);
  assert.match(text(tree), /已点亮 1 题.*#12.*累计提交 1/);
  assert.doesNotMatch(text(tree), /#9|#10|#11|999/);
  const event = buttonLabeled(page.f, tree, '#12 right');
  assert.equal(page.f.find(event, (node) => node.props?.['data-tone'] === 'warning').type, 'strong');
  page.commit({ ...other, active: false });
  assert.equal(requests.length, 2);
  assert.doesNotMatch(text(page.renderHome({ ...other, active: false })), /#12/);
  page.commit(other);
  assert.equal(requests.length, 3);
  page.commit({ ...other, authStatus: 'unauthenticated' });
  assert.equal(requests[2].signal.aborted, true);
  assert.equal(requests.length, 3);
});

test('[home] collapsed pulse shows the newest plain-text event, plaza expands and closes without another request', async (t) => {
  const feed = Array.from({ length: 10 }, (_, i) => ({ text: '<b>事件' + i + '</b>', time: '2026-12-21T0' + i + ':00:00Z' }));
  const calls = [];
  const page = await homeFixture(t, undefined, { query: async (input) => {
    calls.push(input.action);
    return homeSectionReply({ ...homeReply, feed }, input);
  } });
  const collapsed = await page.mount();
  assert.match(text(collapsed), /实时动态 事件9/);
  assert.doesNotMatch(text(collapsed), /<b>|事件8|最新挑战/);
  const before = calls.length;
  const open = showPlaza(page, collapsed);
  const list = page.f.find(open, (node) => node.props?.className === 'pg-home-feed');
  assert.equal(findAll(list, (node) => node.type === 'li').length, 8);
  buttonLabeled(page.f, open, '收起平台广场').props.onClick();
  assert.doesNotMatch(text(page.renderHome()), /事件8|最新挑战/);
  assert.equal(calls.length, before);
});
