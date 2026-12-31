import assert from 'node:assert/strict';
import test from 'node:test';
import { createPlaygroundClient } from '../../lib/api.js';
import { registerWorkbenchQueries } from '../../lib/queries.js';
import {
  buttonLabeled,
  challengeDetail,
  competitionTable,
  deferred,
  findAll,
  focusDom,
  homeFixture,
  homeReply,
  homeSectionReply,
  renderPreferenceMenu,
  renderWithEffects,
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
      if (input.action === 'diagnostics') return { ok: true };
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
  await page.mount();
  const renderHome = () => page.renderHome({ taskRows: controllerRows, controllerRows });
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
  const tree = await page.mount();
  for (const label of ['浏览赛题', '我的工作', '准备就绪检查', '开放挑战', '进行中的比赛', '最新挑战', '实时动态']) {
    assert.ok(text(tree).includes(label), label);
  }
  buttonLabeled(page.f, tree, '比较虚构地图').props.onClick();
  const drawer = page.f.find(page.renderHome(), (node) => node.type?.name === 'ChallengeDetailDrawer');
  assert.equal(drawer.props.challenge.id, 'fixture-maps');
});

test('[home] keeps entry points and all six unified readiness steps available when all public sources fail', async (t) => {
  const page = await homeFixture(t, Error('offline'));
  const tree = await page.mount();
  assert.match(text(tree), /浏览赛题.*创建主控.*我的工作.*准备就绪检查/);
  assert.match(text(tree), /从一道题直击科研现场 碳基硅基各显本领。 浏览赛题.*浏览公开赛题无需登录/);
  assert.doesNotMatch(text(tree), /补充假设和验证标准/);
  assert.ok(buttonLabeled(page.f, tree, '浏览赛题'));
  assert.match(text(tree), /进行中的比赛.*读取失败.*最新挑战.*读取失败.*实时动态.*读取失败/);
  assert.equal(findAll(tree, (node) => node.type === 'button' && text(node) === '重试').length, 0);
  assert.ok(overviewRefresh(page));
  const readiness = page.f.find(tree, (node) => node.props?.className === 'pg-home-readiness');
  assert.equal(findAll(readiness, (node) => node.type === 'li').length, 6);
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
  const tree = await page.mount();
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
  assert.match(text(await page.mount()), /比较虚构地图/);
  page.home().props.actions.browse();
  page.commit();
  page.f.find(page.render(), (node) => node.props?.role === 'tab' && text(node) === '首页').props.onClick();
  const reopened = await page.mount();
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
  assert.deepEqual(reads, ['home_cache', ...homeSections, 'diagnostics']);
  t.mock.timers.tick(1);
  await settle();
  assert.deepEqual(reads, ['home_cache', ...homeSections, 'diagnostics', ...homeSections]);
  page.home().props.actions.browse();
  page.commit();
  assert.equal(page.home(), undefined);
  t.mock.timers.tick(300000);
  assert.deepEqual(reads, ['home_cache', ...homeSections, 'diagnostics', ...homeSections]);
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
    assert.ok(['home_cache', 'home_section', 'diagnostics'].includes(input.action));
    return input.action === 'diagnostics' ? { ok: true } : homeSectionReply(homeReply, input);
  } });
  const auth = page.f.find(page.render(), (node) => node.type?.name === 'AuthStatusPanel');
  auth.props.onStatusChange('unauthenticated');
  assert.equal(page.f.render(auth.type, auth.props), null);
  const tree = await page.mount();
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
  buttonLabeled(page.f, page.renderHome(), '比较虚构地图').props.onClick();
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
  await page.mount();
  await settle();
  const mountedHome = renderWithEffects(
    page.f,
    page.home(),
    () => {
      const current = page.home();
      return page.f.render(current.type, current.props);
    },
  );
  t.after(() => mountedHome.unmount());

  mountedHome.update();
  await settle();
  assert.match(text(mountedHome.update()), /#101/);
  assert.equal(summaryCalls, 1);

  // Switch platform to beta with the SAME account ID: #101 must disappear immediately and trigger a fresh fetch!
  setAuth('https://beta.example.test');
  const betaTree = mountedHome.update();
  assert.doesNotMatch(text(betaTree), /#101/, 'previous platform attempt must not remain visible after webBase switch');
  await settle();
  assert.equal(summaryCalls, 2, 'switching webBase refetches my_attempts_summary');

  pendingBeta.resolve({ ok: true, byId: { c2: { items: [{ id: 202, authorId: 'same-acc', score: 91, scoringState: { scoreIsFinal: true }, createdAt: '2026-12-21T00:00:00Z' }] } } });
  await settle();
  assert.match(text(mountedHome.update()), /#202/);
});

test('[home-heatmap] adaptiveHeatmapLevel scales levels cleanly for empty, sparse, and skewed counts', async () => {
  const { adaptiveHeatmapLevel, buildContributionCalendar } = await import('../../src/client/home/heatmap-model.js');
  assert.equal(adaptiveHeatmapLevel(0, 10), 0);
  assert.equal(adaptiveHeatmapLevel(1, 1), 4);
  assert.equal(adaptiveHeatmapLevel(1, 2), 2);
  assert.equal(adaptiveHeatmapLevel(2, 2), 4);
  assert.equal(adaptiveHeatmapLevel(1, 3), 1);
  assert.equal(adaptiveHeatmapLevel(2, 3), 3);
  assert.equal(adaptiveHeatmapLevel(3, 3), 4);
  assert.equal(adaptiveHeatmapLevel(2, 8), 1);
  assert.equal(adaptiveHeatmapLevel(4, 8), 2);
  assert.equal(adaptiveHeatmapLevel(6, 8), 3);
  assert.equal(adaptiveHeatmapLevel(8, 8), 4);

  // 20 weeks ending on Friday 2026-12-25 (Beijing) -> 19 * 7 + 6 = 139 cells, outlier clamped by p95.
  const now = Date.parse('2026-12-25T04:00:00Z'); // 2026-12-25 12:00 Beijing (Friday, dow=5)
  const days = new Map([
    ['2026-12-10', 1], ['2026-12-11', 2], ['2026-12-12', 2], ['2026-12-13', 3], ['2026-12-14', 4],
    ['2026-12-15', 4], ['2026-12-16', 5], ['2026-12-17', 6], ['2026-12-18', 7], ['2026-12-19', 8],
    ['2026-12-20', 8], ['2026-12-21', 8], ['2026-12-22', 8], ['2026-12-23', 8], ['2026-12-24', 8],
    ['2026-12-25', 80],
  ]);
  const cal = buildContributionCalendar(days, now, 20);
  assert.equal(cal.weeks, 20);
  assert.equal(cal.cells.length, 19 * 7 + 6);
  assert.equal(cal.total, 162);
  assert.equal(cal.peak, 8, 'p95 caps a single outlier day so normal active days remain distinguishable');
  assert.equal(cal.cells.find((c) => c.date === '2026-12-24').level, 4);
  assert.equal(cal.cells.find((c) => c.date === '2026-12-14').level, 2);
  assert.equal(cal.cells.find((c) => c.date === '2026-12-10').level, 1);
  assert.ok(cal.months.length >= 4);
});

for (const language of ['zh', 'en']) {
  test(`[home-heatmap] loading, failed, partial and empty history have distinct titles and accessible labels in ${language}`, async (t) => {
    const page = await homeFixture(t);
    if (language === 'en') {
      const menu = () => renderPreferenceMenu(page.f, page.render(), 'language');
      page.f.find(menu(), (node) => node.props?.['aria-label'] === '界面语言').props.onClick();
      page.f.find(menu(), (node) => node.props?.role === 'menuitemradio' && /English/.test(text(node))).props.onClick();
    }
    const pending = deferred();
    let history = pending.promise;
    const props = { authStatus: 'authenticated', account: 'me', controllerId: 'controller', revision: 0,
      query: (input) => input.action === 'my_attempts_summary' ? history : homeSectionReply(homeReply, input) };
    const check = (pattern, { loading = false, complete = false, dated = false } = {}) => {
      const heatmap = page.f.find(page.renderHome(props), (node) => node.type?.name === 'ContributionHeatmap');
      const tree = page.f.render(heatmap.type, heatmap.props);
      const heading = page.f.find(tree, (node) => node.props?.className === 'pg-home-heatmap-title');
      const title = text(heading);
      assert.match(heading.props['data-loading-label'], language === 'en' ? /Loading/ : /正在加载/);
      const svg = page.f.find(tree, (node) => node.type === 'svg');
      const label = svg.props['aria-label'];
      assert.match(title, pattern);
      assert.match(label, pattern);
      const skeleton = page.f.find(svg, (node) => node.props?.className === 'pg-hm-skeleton');
      assert.equal(Boolean(skeleton), loading);
      assert.equal(Boolean(page.f.find(svg, (node) => node.props?.className === 'pg-hm-cell')), complete || dated);
      if (loading) {
        assert.equal(skeleton.props['aria-hidden'], 'true');
        const placeholders = findAll(skeleton, (node) => node.type === 'rect');
        assert.equal(placeholders.length, 26 * 7);
        assert.equal(new Set(placeholders.map(({ props }) => props.x)).size, 26);
        assert.equal(new Set(placeholders.map(({ props }) => props.y)).size, 7);
        assert.ok(placeholders.every(({ props }) => props['data-count'] == null && props['data-date'] == null));
        assert.equal(page.f.find(skeleton, (node) => node.type === 'title'), undefined);
      }
      if (!complete) {
        assert.equal(title, label);
        assert.doesNotMatch(text(tree) + label, /0 次提交|0 submissions|无提交|No submissions/);
      }
      if (language === 'en') assert.doesNotMatch(text(tree) + label, /\p{Script=Han}/u);
      return svg;
    };
    await page.mount(props);
    const loading = check(language === 'en' ? /Loading/ : /正在加载/, { loading: true });
    pending.reject(new Error('请求失败'));
    await settle();
    check(language === 'en' ? /Could not load/ : /无法加载/);
    history = { ok: false };
    props.revision++;
    await page.mount(props);
    check(language === 'en' ? /Could not load/ : /无法加载/);
    const items = [{ id: 1, authorId: 'me' }];
    history = { ok: true, byId: { challenge: { items, submissionCounts: { partialReasons: ['time_unknown'] } } } };
    const incomplete = language === 'en' ? /incomplete.*dated submissions/ : /不完整.*日期已知/;
    props.revision++;
    await page.mount(props);
    check(incomplete);
    items.push({ id: 2, authorId: 'me', createdAt: new Date().toISOString() });
    props.revision++;
    await page.mount(props);
    check(incomplete, { dated: true });
    history = { ok: true, byId: {} };
    props.revision++;
    await page.mount(props);
    const empty = check(language === 'en' ? /0 submissions/ : /0 次提交/, { complete: true });
    assert.equal(loading.props.viewBox, empty.props.viewBox);
    const geometry = (svg) => findAll(svg, (node) => node.type === 'rect')
      .map(({ props: { x, y, width, height, rx, ry } }) => [x, y, width, height, rx, ry]);
    const actual = geometry(empty);
    assert.deepEqual(geometry(loading).slice(0, actual.length), actual);
  });
}

test('[home-heatmap] populated history keeps the same rows above the grid as the loading state', async (t) => {
  const page = await homeFixture(t);
  const history = deferred();
  const props = { authStatus: 'authenticated', account: 'me', controllerId: 'controller',
    query: (input) => input.action === 'my_attempts_summary' ? history.promise : homeSectionReply(homeReply, input) };
  const rows = () => findAll(page.renderHome(props), (node) => node.type?.name === 'ContributionHeatmap'
    || ['pg-home-work-head', 'pg-home-work-kpis', 'pg-home-work-latest'].includes(node.props?.className));
  await page.mount(props);
  const before = rows();
  assert.equal(before.at(-1).props.status, 'loading');
  history.resolve({ ok: true, byId: { puzzle: { items: [{ id: 42, authorId: 'me', createdAt: new Date().toISOString() }] } } });
  await settle();
  const after = rows();
  assert.equal(after.at(-2).props.status, 'ready');
  assert.equal(after.at(-1).props.className, 'pg-home-work-latest');
  assert.match(text(after.at(-1)), /最近提交.*#42/);
  assert.deepEqual(after.slice(0, -1).map((row) => row.type), before.map((row) => row.type));
});

test('[home-heatmap] HomePanel preserves original layout and renders GitHub heatmap in My Work when signed in', async (t) => {
  const page = await homeFixture(t, undefined, {
    controllerSelection: { view: 'home', workspaceId: 'ws' },
    useWorkspaces: (select) => select({ phase: 'ready', items: [{ workspaceId: 'ws', title: 'Lab' }] }),
    inspectController: async () => ({ kind: 'existing', sessionId: 'ctrl-1', archived: false }),
    openControllerChat: async () => {},
    query: async (input) => {
      if (input.action === 'my_attempts_summary') {
        return {
          ok: true,
          byId: {
            c1: {
              items: [
                { id: 301, authorId: 'acc-hm', score: 92, scoringState: { scoreIsFinal: true }, createdAt: '2026-12-24T05:00:00Z' },
                { id: 302, authorId: 'acc-hm', score: 95, scoringState: { scoreIsFinal: true }, createdAt: '2026-12-24T09:00:00Z' },
              ],
            },
          },
        };
      }
      return homeSectionReply(homeReply, input);
    },
  });
  page.f.find(page.render(), (n) => n.type?.name === 'AuthStatusPanel').props.onStatusChange('authenticated', { id: 'acc-hm' }, 'https://play.example.test');
  await page.mount();
  await settle();
  const mountedHome = renderWithEffects(page.f, page.home(), () => {
    const current = page.home();
    return page.f.render(current.type, current.props);
  });
  t.after(() => mountedHome.unmount());
  mountedHome.update();
  await settle();
  const tree = mountedHome.update();
  const heatmapEl = page.f.find(tree, (n) => n.type?.name === 'ContributionHeatmap');
  assert.ok(heatmapEl, 'mounts ContributionHeatmap inside My Work');
  const heatmapTree = page.f.render(heatmapEl.type, heatmapEl.props);
  assert.equal(heatmapTree.props['data-heatmap'], 'github');
  assert.ok(page.f.find(heatmapTree, (n) => n.type === 'svg' && n.props.className === 'pg-home-heatmap-svg'));
  assert.match(text(tree), /已点亮赛题 1.*累计提交 2/);
  assert.match(text(heatmapTree), /少.*多/);
  assert.match(text(tree), /出题工坊/);
});

test('[G1] Home removes top health banner and unifies environment checks inside My work for both uninitialized and initialized states', async (t) => {
  const storage = new Map();
  let copied;
  const queries = [];
  t.mock.getter(globalThis, 'navigator', () => ({ platform: 'Linux x86_64', clipboard: { writeText: async (value) => { copied = value; } } }));
  const page = await homeFixture(t, undefined, {
    controllerSelection: { view: 'home', workspaceId: 'ws' },
    useWorkspaces: (select) => select({ phase: 'ready', items: [{ workspaceId: 'ws', title: 'Lab' }] }),
    inspectController: async () => ({ kind: 'absent', codex: 'unavailable', delegation: 'unavailable' }),
    query: async (input) => {
      queries.push(input.action);
      if (input.action === 'diagnostics') {
        return {
          ok: true,
          hostVersion: '0.2.1-rc.5',
          hostCompatible: true,
          hostMinimum: '>=0.2.1-rc.5',
          cliVersion: 'not_found',
          cliStatus: 'not_found',
          auth: { authenticated: false, reason: 'no_token' },
        };
      }
      return homeSectionReply(homeReply, input);
    },
  });
  globalThis.window.localStorage = {
    getItem: (key) => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, value),
    removeItem: (key) => storage.delete(key),
  };

  // 1. Uninitialized Home: zero top-level health banner above hero; unified 6-step checklist + 一键体检 live inside My work.
  const uninitTree = page.renderHome({
    workspace: { workspaceId: 'ws', title: 'Lab' },
    inspection: { kind: 'absent', codex: 'unavailable' },
    cliResult: { status: 'not_found' },
    authStatus: 'unauthenticated',
  });
  const topChildren = uninitTree.props.children.flat(Infinity).filter((node) => node && node.type !== 'style');
  assert.equal(topChildren[0].props.className, 'pg-home-top', 'hero + My work stay at the very top with no banner above them');
  assert.equal(page.f.find(uninitTree, (node) => node.type?.name === 'HomeHealthStrip' || node.props?.className === 'pg-health-strip'), undefined);

  const workCard = page.f.find(uninitTree, (node) => node.props?.className === 'pg-home-work');
  assert.ok(buttonLabeled(page.f, workCard, '一键体检'), 'uninitialized My work header exposes compact 一键体检 button');
  const readiness = page.f.find(workCard, (node) => node.props?.className === 'pg-home-readiness');
  const readinessRows = findAll(readiness, (node) => node.type === 'li');
  assert.deepEqual(
    readinessRows.map((node) => node.props['data-check']),
    ['host', 'workspace', 'controller', 'cli', 'account', 'subagent'],
    'required steps (host, workspace, controller) precede optional steps with Codex/subagent at the bottom',
  );
  assert.deepEqual(
    readinessRows.map((node) => Boolean(node.props['data-optional'])),
    [false, false, false, true, true, true],
  );
  assert.deepEqual(
    readinessRows.slice(0, 3).map((node) => text(page.f.find(node, (child) => child.props?.className === 'pg-home-step'))),
    ['01', '✓', '03'],
  );

  // Inline 1-click copy install command works inside readiness and never suggests @paper2arm/playground-cli.
  await buttonLabeled(page.f, workCard, '复制安装命令').props.onClick();
  assert.equal(copied, 'curl -fsSL https://play.bohrium.com/install.sh | bash');

  // Clicking 用 API 令牌登录 opens Settings -> Account.
  buttonLabeled(page.f, workCard, '用 API 令牌登录').props.onClick();
  assert.equal(page.f.find(page.render(), (node) => node.type?.name === 'SettingsPage').props.active, true);
  page.f.find(page.render(), (node) => node.props?.role === 'tab' && text(node) === '首页').props.onClick();

  // Blocking invalid token highlights account row in readiness with 1-click 前往账号设置.
  const uninitBlocking = page.renderHome({
    workspace: { workspaceId: 'ws', title: 'Lab' },
    inspection: { kind: 'absent', codex: 'registered' },
    cliResult: { status: 'runnable', version: '0.1.48' },
    authStatus: 'unauthenticated',
    authReason: 'rejected',
  });
  const accountRow = page.f.find(uninitBlocking, (node) => node.props?.['data-check'] === 'account');
  assert.equal(accountRow.props['data-status'], 'fail');
  assert.ok(buttonLabeled(page.f, accountRow, '前往账号设置'));

  // 2. Initialized Home (controllerId present): compact inline MyWorkHealth inside My work card.
  const renderWorkHealth = (overrides = {}) => {
    const homeTree = page.renderHome({ controllerId: 'ctrl-1', ...overrides });
    const card = page.f.find(homeTree, (node) => node.props?.className === 'pg-home-work');
    const healthEl = page.f.find(card, (node) => node.type?.name === 'MyWorkHealth');
    assert.ok(healthEl, 'initialized My work renders compact inline MyWorkHealth');
    return page.f.expand(page.f.render(healthEl.type, healthEl.props), ['EnvironmentHealthList']);
  };

  // 2a. Optional-only state: compact 1-line summary with Dismiss + expand inline.
  const optionalHealth = renderWorkHealth({
    workspace: { workspaceId: 'ws', title: 'Lab' },
    inspection: { kind: 'existing', codex: 'unavailable' },
    cliResult: { status: 'not_found' },
    authStatus: 'unauthenticated',
  });
  assert.equal(optionalHealth.props['data-tone'], 'optional');
  assert.equal(optionalHealth.props['data-expanded'], 'false');
  assert.ok(buttonLabeled(page.f, optionalHealth, '暂不处理'), 'optional-only state shows Dismiss button');

  buttonLabeled(page.f, optionalHealth, '暂不处理').props.onClick();
  assert.equal(storage.get('dsh-playground.health-check-dismissed.v1'), '1');
  const dismissedHealth = renderWorkHealth({
    workspace: { workspaceId: 'ws', title: 'Lab' },
    inspection: { kind: 'existing', codex: 'unavailable' },
    cliResult: { status: 'not_found' },
    authStatus: 'unauthenticated',
  });
  assert.equal(dismissedHealth.props['data-dismissed'], 'true');
  assert.equal(buttonLabeled(page.f, dismissedHealth, '暂不处理'), undefined);

  // 2b. Blocking error (invalid token): high-contrast alert row inside My work with inline 1-click repair button, never dismissible.
  const blockingHealth = renderWorkHealth({
    workspace: { workspaceId: 'ws', title: 'Lab' },
    inspection: { kind: 'existing', codex: 'registered' },
    cliResult: { status: 'runnable', version: '0.1.48' },
    authStatus: 'unauthenticated',
    authReason: 'rejected',
  });
  assert.equal(blockingHealth.props['data-tone'], 'fail');
  assert.equal(blockingHealth.props['data-blocking'], 'true');
  assert.equal(buttonLabeled(page.f, blockingHealth, '暂不处理'), undefined, 'blocking errors cannot be dismissed');
  assert.ok(buttonLabeled(page.f, blockingHealth, '前往账号设置'), 'blocking alert row offers inline 1-click repair');

  // 2c. All 4 pass: compact green single-line pill 环境就绪 · 4/4 with expand + re-check.
  const readyProps = {
    workspace: { workspaceId: 'ws', title: 'Lab' },
    inspection: { kind: 'existing', codex: 'registered' },
    cliResult: { status: 'runnable', version: '0.1.48' },
    authStatus: 'authenticated',
    credentialDrift: { status: 'aligned' },
    diagnosticsResult: { hostVersion: '0.2.1-rc.5', hostCompatible: true, hostMinimum: '>=0.2.1-rc.5', cliVersion: '0.1.48', cliStatus: 'runnable', hasDrift: true, credentialDrift: { status: 'aligned' } },
  };
  const readyHealth = renderWorkHealth(readyProps);
  assert.equal(readyHealth.props['data-tone'], 'pass');
  assert.equal(readyHealth.props['data-expanded'], 'false');
  assert.match(text(readyHealth), /环境就绪 · 4\/4/);
  buttonLabeled(page.f, readyHealth, '展开详情').props.onClick();
  const expandedReady = renderWorkHealth(readyProps);
  assert.equal(expandedReady.props['data-expanded'], 'true');
  assert.equal(findAll(expandedReady, (node) => node.props?.className === 'pg-health-item').length, 4);

  // 2d. Unverified host (hostCompatible: null, even with an old version) MUST NOT produce 4/4 ready.
  const unverifiedHost = renderWorkHealth({
    ...readyProps,
    diagnosticsResult: { hostVersion: '0.1.9', hostCompatible: null, hostMinimum: '>=0.2.1-rc.5', cliVersion: '0.1.48', cliStatus: 'runnable', hasDrift: true, credentialDrift: { status: 'aligned' } },
  });
  assert.notEqual(unverifiedHost.props['data-tone'], 'pass');
  assert.doesNotMatch(text(unverifiedHost), /环境就绪 · 4\/4/);
  assert.match(text(unverifiedHost), /环境体检 · 3\/4/);

  // 3. Clicking 一键体检 in uninitialized My work queries diagnostics on demand and updates host row to pass.
  await buttonLabeled(page.f, page.renderHome({
    workspace: { workspaceId: 'ws', title: 'Lab' },
    inspection: { kind: 'absent', codex: 'unavailable' },
    authStatus: 'unauthenticated',
  }), '一键体检').props.onClick();
  assert.ok(queries.includes('diagnostics'));
  const checkedTree = page.renderHome({
    workspace: { workspaceId: 'ws', title: 'Lab' },
    inspection: { kind: 'absent', codex: 'unavailable' },
    authStatus: 'unauthenticated',
  });
  assert.equal(page.f.find(checkedTree, (node) => node.props?.['data-check'] === 'host').props['data-status'], 'pass');
  assert.match(text(checkedTree), /0\.2\.1-rc\.5/);
});

test('[G1] MyWorkHealth separates non-blocking account_mismatch advisory, preserves dismiss across inspect/collapse, and tolerates SecurityError localStorage', async (t) => {
  const storage = new Map();
  const page = await homeFixture(t, undefined, {
    controllerSelection: { view: 'home', workspaceId: 'ws' },
    useWorkspaces: (select) => select({ phase: 'ready', items: [{ workspaceId: 'ws', title: 'Lab' }] }),
  });
  globalThis.window.localStorage = {
    getItem: (key) => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, value),
    removeItem: (key) => storage.delete(key),
  };

  const renderWorkHealth = (overrides = {}) => {
    const homeTree = page.renderHome({ controllerId: 'ctrl-1', ...overrides });
    const healthEl = page.f.find(homeTree, (node) => node.type?.name === 'MyWorkHealth');
    return page.f.expand(page.f.render(healthEl.type, healthEl.props), ['EnvironmentHealthList']);
  };

  const mismatchProps = {
    workspace: { workspaceId: 'ws', title: 'Lab' },
    inspection: { kind: 'existing', codex: 'registered' },
    cliResult: { status: 'runnable', version: '0.1.48' },
    authStatus: 'authenticated',
    credentialDrift: { status: 'account_mismatch' },
    diagnosticsResult: { hostVersion: '0.2.2-rc.5', hostCompatible: true, hostMinimum: '>=0.2.1-rc.5', cliVersion: '0.1.48', cliStatus: 'runnable', hasDrift: true, credentialDrift: { status: 'account_mismatch' } },
  };

  // Non-blocking account_mismatch keeps warning tone and stays dismissible on Home.
  const mismatchTree = renderWorkHealth(mismatchProps);
  assert.equal(mismatchTree.props['data-tone'], 'warn');
  assert.equal(mismatchTree.props['data-blocking'], 'false');
  const dismissBtn = buttonLabeled(page.f, mismatchTree, '暂不处理');
  assert.ok(dismissBtn, 'non-blocking account_mismatch stays dismissible inside My work');

  // Dismiss persists to localStorage and switches to quiet dismissed state.
  dismissBtn.props.onClick();
  assert.equal(storage.get('dsh-playground.health-check-dismissed.v1'), '1');
  const dismissed = renderWorkHealth(mismatchProps);
  assert.equal(dismissed.props['data-dismissed'], 'true');
  assert.equal(dismissed.props['data-expanded'], 'false');

  // Expanding to inspect details shows 前往账号设置 and collapsing again preserves the persisted Dismiss preference!
  buttonLabeled(page.f, dismissed, '展开详情').props.onClick();
  assert.equal(storage.get('dsh-playground.health-check-dismissed.v1'), '1', 'expanding details must not erase persisted dismissal');
  const inspected = renderWorkHealth(mismatchProps);
  assert.equal(inspected.props['data-expanded'], 'true');
  assert.ok(buttonLabeled(page.f, inspected, '前往账号设置'), 'account_mismatch keeps repair link when expanded');
  buttonLabeled(page.f, inspected, '收起').props.onClick();
  assert.equal(storage.get('dsh-playground.health-check-dismissed.v1'), '1', 'collapsing after inspect preserves persisted dismissal');
  assert.equal(renderWorkHealth(mismatchProps).props['data-expanded'], 'false');

  // Operationally blocking cli_token_invalid surfaces high-contrast blocking row with inline repair and cannot be dismissed.
  const cliInvalidTree = renderWorkHealth({
    ...mismatchProps,
    credentialDrift: { status: 'cli_token_invalid' },
    diagnosticsResult: { ...mismatchProps.diagnosticsResult, credentialDrift: { status: 'cli_token_invalid' } },
  });
  assert.equal(cliInvalidTree.props['data-tone'], 'warn');
  assert.equal(cliInvalidTree.props['data-blocking'], 'true');
  assert.equal(buttonLabeled(page.f, cliInvalidTree, '暂不处理'), undefined, 'cli_token_invalid is blocking and cannot be dismissed');
  assert.ok(buttonLabeled(page.f, cliInvalidTree, '前往账号设置'), 'cli_token_invalid offers inline repair button');

  // SecurityError from window.localStorage getter never throws during render or dismiss.
  const securePage = await homeFixture(t, undefined, {
    controllerSelection: { view: 'home', workspaceId: 'ws' },
    useWorkspaces: (select) => select({ phase: 'ready', items: [{ workspaceId: 'ws', title: 'Lab' }] }),
  });
  Object.defineProperty(globalThis.window, 'localStorage', {
    configurable: true,
    get() { throw new DOMException('Access denied', 'SecurityError'); },
  });
  const homeTree = securePage.renderHome({ controllerId: 'ctrl-1', authStatus: 'unauthenticated' });
  const healthEl = securePage.f.find(homeTree, (node) => node.type?.name === 'MyWorkHealth');
  const secureHealth = securePage.f.expand(securePage.f.render(healthEl.type, healthEl.props), ['EnvironmentHealthList']);
  assert.equal(secureHealth.props['data-dismissed'], 'false');
  assert.doesNotThrow(() => buttonLabeled(securePage.f, secureHealth, '暂不处理').props.onClick());
});

test('[G1] Workbench auto-runs diagnostics once on cold mount, shares results across Home and Settings, and never loops or polls', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  let diagnosticsCalls = 0;
  let diagReply = {
    ok: true,
    hostVersion: '0.2.2-rc.5',
    hostCompatible: true,
    hostMinimum: '>=0.2.1-rc.5',
    cliVersion: '0.1.61',
    cliStatus: 'runnable',
    credentialDrift: { status: 'aligned' },
    auth: { authenticated: true },
  };
  const page = await homeFixture(t, undefined, {
    controllerSelection: { view: 'home', workspaceId: 'ws' },
    useWorkspaces: (select) => select({ phase: 'ready', items: [{ workspaceId: 'ws', title: 'Lab' }] }),
    inspectController: async () => ({ kind: 'absent', codex: 'registered', delegation: 'available' }),
    query: async (input) => {
      if (input.action === 'diagnostics') {
        diagnosticsCalls += 1;
        return diagReply;
      }
      return homeSectionReply(homeReply, input);
    },
  });

  // Cold mount triggers exactly one automatic diagnostics call and populates Home immediately.
  const mountedTree = await page.mount();
  assert.equal(diagnosticsCalls, 1, 'cold mount runs action: diagnostics exactly once');
  const workCard = page.f.find(mountedTree, (node) => node.props?.className === 'pg-home-work');
  assert.match(text(workCard), /0\.2\.2-rc\.5/);
  assert.match(text(workCard), /0\.1\.61/);
  assert.ok(buttonLabeled(page.f, workCard, '重新体检'), 'after cold-mount check, button switches to 重新体检');

  // Re-rendering, state updates, and 5-minute interval ticks must NOT re-trigger diagnostics.
  page.commit();
  await settle();
  t.mock.timers.tick(5 * 60 * 1000);
  await settle();
  assert.equal(diagnosticsCalls, 1, 'diagnostics never loops on re-render or polls on timer');

  // Opening Settings immediately shares the auto-fetched diagnostics snapshot without re-fetching.
  page.f.find(page.render(), (node) => node.props?.title === '连接设置').props.onClick();
  page.commit();
  await settle();
  assert.equal(diagnosticsCalls, 1, 'opening Settings reuses the shared diagnostics snapshot');
  const settingsEl = page.f.find(page.render(), (node) => node.type?.name === 'SettingsPage');
  const settingsTree = page.f.render(settingsEl.type, settingsEl.props);
  const diagEl = page.f.find(settingsTree, (node) => node.type?.name === 'DiagnosticsPanel');
  const diagTree = page.f.expand(page.f.render(diagEl.type, diagEl.props), ['EnvironmentHealthList']);
  assert.match(text(diagTree), /0\.2\.2-rc\.5/);
  assert.match(text(diagTree), /0\.1\.61/);
  const recheckBtn = buttonLabeled(page.f, diagTree, '重新体检');
  assert.ok(recheckBtn, 'Settings exposes 重新体检 after auto-check');

  // Clicking 重新体检 in Settings manually refreshes diagnostics and updates both Settings and Home.
  diagReply = { ...diagReply, cliVersion: '0.1.62' };
  await recheckBtn.props.onClick();
  assert.equal(diagnosticsCalls, 2, 'explicit manual refresh runs diagnostics again');
  page.f.find(page.render(), (node) => node.type?.name === 'SettingsPage').props.onBack();
  page.commit();
  await settle();
  assert.equal(diagnosticsCalls, 2, 'returning to Home does not trigger another auto-run');
  assert.match(text(page.renderHome()), /0\.1\.62/);
});

test('[B13][B14][R04] Home health check handles cli_check_unavailable, preserves CLI on transport failure, and renders shared HealthCheckActions', async (t) => {
  const storage = new Map();
  t.mock.getter(globalThis, 'navigator', () => ({ platform: 'Linux x86_64', clipboard: { writeText: async () => { throw new Error('denied'); } } }));
  const page = await homeFixture(t, undefined, {
    controllerSelection: { view: 'home', workspaceId: 'ws' },
    useWorkspaces: (select) => select({ phase: 'ready', items: [{ workspaceId: 'ws', title: 'Lab' }] }),
  });
  globalThis.window.localStorage = {
    getItem: (key) => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, value),
    removeItem: (key) => storage.delete(key),
  };

  const renderWorkHealth = (overrides = {}) => {
    const homeTree = page.renderHome({ controllerId: 'ctrl-1', ...overrides });
    const healthEl = page.f.find(homeTree, (node) => node.type?.name === 'MyWorkHealth');
    return page.f.expand(page.f.render(healthEl.type, healthEl.props), ['EnvironmentHealthList']);
  };

  // B13: cli_check_unavailable never displays 环境就绪 · 4/4 in initialized MyWorkHealth or uninitialized readiness.
  const unverifiedDriftProps = {
    workspace: { workspaceId: 'ws', title: 'Lab' },
    inspection: { kind: 'existing', codex: 'registered' },
    cliResult: { status: 'runnable', version: '0.1.62' },
    authStatus: 'authenticated',
    credentialDrift: { status: 'cli_check_unavailable' },
    diagnosticsResult: {
      hostVersion: '0.2.2-rc.5',
      hostCompatible: true,
      hostMinimum: '>=0.2.1-rc.5',
      cliVersion: '0.1.62',
      cliStatus: 'runnable',
      hasDrift: true,
      credentialDrift: { status: 'cli_check_unavailable' },
      auth: { authenticated: true },
    },
  };
  const unverifiedWorkHealth = renderWorkHealth(unverifiedDriftProps);
  assert.equal(unverifiedWorkHealth.props['data-tone'], 'warn');
  assert.equal(unverifiedWorkHealth.props['data-blocking'], 'false');
  assert.match(text(unverifiedWorkHealth), /环境体检 · 3\/4（有提示）/);
  assert.doesNotMatch(text(unverifiedWorkHealth), /环境就绪 · 4\/4/);

  const uninitUnverified = page.renderHome(unverifiedDriftProps);
  const accountStep = page.f.find(uninitUnverified, (node) => node.props?.['data-check'] === 'account');
  assert.equal(accountStep.props['data-status'], 'warn');
  assert.match(text(accountStep), /未核实/);
  assert.ok(buttonLabeled(page.f, accountStep, '前往账号设置'));
  assert.doesNotMatch(text(uninitUnverified), /环境就绪 · 4\/4/);

  // Absent drift when CLI is runnable also never produces 4/4 ready.
  const absentDriftWorkHealth = renderWorkHealth({
    ...unverifiedDriftProps,
    credentialDrift: null,
    diagnosticsResult: {
      ...unverifiedDriftProps.diagnosticsResult,
      credentialDrift: null,
    },
  });
  assert.equal(absentDriftWorkHealth.props['data-tone'], 'warn');
  assert.match(text(absentDriftWorkHealth), /环境体检 · 3\/4（有提示）/);
  assert.doesNotMatch(text(absentDriftWorkHealth), /环境就绪 · 4\/4/);

  // B14: transport failure preserves previously verified CLI 0.1.62 in MyWorkHealth and never reports 4/4 ready.
  const transportFailedProps = {
    ...unverifiedDriftProps,
    credentialDrift: { status: 'aligned' },
    diagnosticsResult: {
      ...unverifiedDriftProps.diagnosticsResult,
      credentialDrift: { status: 'aligned' },
      checkFailed: true,
      checkError: 'transport_failed',
    },
  };
  const failedWorkHealth = renderWorkHealth(transportFailedProps);
  assert.equal(failedWorkHealth.props['data-tone'], 'warn');
  assert.match(text(failedWorkHealth), /环境体检 · 4\/4（检测失败）/);
  assert.doesNotMatch(text(failedWorkHealth), /环境就绪 · 4\/4/);
  assert.equal(buttonLabeled(page.f, failedWorkHealth, '暂不处理'), undefined, 'transport check failure stays visible until retried');
  buttonLabeled(page.f, failedWorkHealth, '展开详情').props.onClick();
  const expandedFailed = renderWorkHealth(transportFailedProps);
  assert.match(text(expandedFailed), /环境体检通信失败/);
  assert.match(text(expandedFailed), /可运行 · 0\.1\.62/);
  assert.doesNotMatch(text(expandedFailed), /无法运行本机 Playground CLI/);

  // R04: readiness CLI clipboard fallback renders via shared HealthCheckActions + HealthCheckCopyFeedback.
  const fallbackProps = {
    workspace: { workspaceId: 'ws', title: 'Lab' },
    inspection: { kind: 'absent', codex: 'registered' },
    cliResult: { status: 'not_found' },
    authStatus: 'unauthenticated',
  };
  const beforeCopy = page.renderHome(fallbackProps);
  await buttonLabeled(page.f, beforeCopy, '复制安装命令').props.onClick();
  const afterCopy = page.renderHome(fallbackProps);
  const fallbackCode = page.f.find(afterCopy, (node) => node.type === 'code' && node.props.className === 'pg-health-copy-fallback');
  assert.ok(fallbackCode, 'shared HealthCheckCopyFeedback renders fallback command when clipboard is denied');
  assert.equal(fallbackCode.props.role, 'status');
  assert.equal(text(fallbackCode), 'curl -fsSL https://play.bohrium.com/install.sh | bash');
});

test('[home-polish] readiness renders passing steps compactly while keeping next/warn/fail/optional expanded, and hero anchors stats cleanly', async (t) => {
  const page = await homeFixture(t, undefined, {
    controllerSelection: { view: 'home', workspaceId: 'ws' },
    useWorkspaces: (select) => select({ phase: 'ready', items: [{ workspaceId: 'ws', title: 'default-workspace' }] }),
  });

  // 1. Hero wraps upper content in .pg-home-hero-body and keeps .pg-home-stats as the bottom flex sibling.
  const tree = page.renderHome({
    workspace: { workspaceId: 'ws', title: 'default-workspace' },
    inspection: { kind: 'absent', codex: 'unavailable' },
    cliResult: { status: 'runnable', version: '0.1.61' },
    authStatus: 'authenticated',
    credentialDrift: { status: 'aligned' },
    diagnosticsResult: {
      hostVersion: '0.2.2-rc.5',
      hostCompatible: true,
      hostMinimum: '>=0.2.1-rc.5',
      cliVersion: '0.1.61',
      cliStatus: 'runnable',
      hasDrift: true,
      credentialDrift: { status: 'aligned' },
      auth: { authenticated: true },
    },
  });
  const hero = page.f.find(tree, (node) => node.props?.className === 'pg-home-hero');
  const heroChildren = hero.props.children.flat(Infinity).filter(Boolean);
  assert.equal(heroChildren[0].props.className, 'pg-home-hero-body');
  assert.equal(heroChildren[1].props.className, 'pg-home-stats');
  const styleNode = page.f.find(tree, (node) => node.type === 'style');
  const styleCss = (styleNode?.props?.children || []).flat(Infinity).join('');
  assert.match(styleCss, /\.pg-home-hero\{[^}]*justify-content:space-between|\.pg-home-hero\s*\{[^}]*justify-content:\s*space-between/);
  assert.doesNotMatch(styleCss, /li\[data-compact=true\]\s+strong\s*\{[^}]*flex:\s*none/, 'compact titles must be shrinkable at 330px card width');
  assert.match(styleCss, /li\[data-compact=true\]\s+strong\s*\{[^}]*min-width:\s*0[^}]*text-overflow:\s*ellipsis/);

  // 2. Passing steps (host, workspace, cli, account) render as compact single-line rows with inline metadata, keyboard focus access, and full accessible detail.
  const rowOf = (root, id) => page.f.find(root, (node) => node.type === 'li' && node.props?.['data-check'] === id);
  for (const [id, expectedMeta] of [
    ['host', '0.2.2-rc.5'],
    ['workspace', 'default-workspace'],
    ['cli', '0.1.61'],
    ['account', '已登录'],
  ]) {
    const row = rowOf(tree, id);
    assert.equal(row.props['data-compact'], 'true', `${id} should be compact when passing`);
    assert.equal(page.f.find(row, (node) => node.type === 'small'), undefined, `${id} compact row omits multi-line <small>`);
    const meta = page.f.find(row, (node) => node.props?.className === 'pg-home-step-meta');
    assert.equal(text(meta), expectedMeta);
    const main = page.f.find(row, (node) => node.props?.className === 'pg-home-step-main');
    assert.equal(main.props.tabIndex, 0, `${id} compact row detail is keyboard-focusable`);
    assert.ok(typeof main.props.title === 'string' && main.props.title.length > 0, `${id} keeps full detail in title tooltip`);
    const detailId = main.props['aria-describedby'];
    assert.ok(typeof detailId === 'string' && detailId.length > 0, `${id} links accessible detail via aria-describedby`);
    const detailEl = page.f.find(row, (node) => node.props?.id === detailId && node.props?.className === 'pg-home-step-detail');
    assert.equal(text(detailEl), main.props.title);
  }

  // 3. Active next step (controller) and optional step (subagent) remain expanded with <small> detail visible.
  for (const id of ['controller', 'subagent']) {
    const row = rowOf(tree, id);
    assert.equal(row.props['data-compact'], undefined, `${id} stays expanded`);
    assert.ok(page.f.find(row, (node) => node.type === 'small'), `${id} keeps <small> detail`);
  }

  // 4. Warn, fail, and CLI update-advisory rows remain expanded with full <small> guidance.
  const issueTree = page.renderHome({
    workspace: { workspaceId: 'ws', title: 'default-workspace' },
    inspection: { kind: 'absent', codex: 'registered' },
    cliResult: { status: 'runnable', version: '0.1.40' },
    cliUpdate: { current: '0.1.40', latest: '0.1.61' },
    authStatus: 'unauthenticated',
    authReason: 'rejected',
    diagnosticsResult: {
      hostVersion: '0.1.9',
      hostCompatible: false,
      hostMinimum: '>=0.2.1-rc.5',
      cliVersion: '0.1.40',
      cliStatus: 'runnable',
      hasDrift: true,
      credentialDrift: null,
      auth: { authenticated: false, reason: 'rejected' },
    },
  });
  for (const id of ['host', 'cli', 'account']) {
    const row = rowOf(issueTree, id);
    assert.equal(row.props['data-compact'], undefined, `${id} with fail/advisory stays expanded`);
    assert.ok(page.f.find(row, (node) => node.type === 'small'), `${id} keeps <small> detail`);
  }
  // Passing subagent becomes compact single-line with Codex detected snippet.
  const readySubagent = rowOf(issueTree, 'subagent');
  assert.equal(readySubagent.props['data-compact'], 'true');
  assert.equal(text(page.f.find(readySubagent, (node) => node.props?.className === 'pg-home-step-meta')), '已检测到 Codex');
});
