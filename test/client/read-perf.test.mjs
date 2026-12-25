import assert from 'node:assert/strict';
import test from 'node:test';
import {
  cardIds,
  catalogPage,
  clientFixture,
  competitionTable,
  findAll,
  pagedCatalog,
  range,
  settle,
  text,
} from './harness.mjs';

test('CatalogPanel shows skeleton cards on cross-competition cold switch, dimmed keepPreviousData within same competition, and instant cards on bucket hit', async (t) => {
  const { f, pending, view, control, button } = await pagedCatalog(t);
  const page = (ids, facts = {}) => catalogPage(ids, { total: ids.length, ...facts }, { competitionTable });

  // 1. Initial load for 全部比赛
  pending[0].resolve(page(range(0, 20), { total: 40, hasMore: true }));
  await settle();
  assert.deepEqual(cardIds(view()), range(0, 20));
  assert.ok(button('加载更多'), '加载更多 enabled on exact matched list');

  // 2. Same-competition filter change (sort within 全部比赛): keeps previous cards dimmed as non-interactive placeholder, disables 加载更多
  control('排序方式').props.onChange({ target: { value: 'attempts' } });
  let panel = view();
  assert.deepEqual(cardIds(panel), range(0, 20), 'same-competition filter change keeps previous cards dimmed');
  const placeholderGrid = f.find(panel, (node) => node.props?.['data-placeholder'] === 'true');
  assert.equal(placeholderGrid?.props.className, 'pg-challenge-grid is-placeholder');
  assert.equal(placeholderGrid?.props.inert, '');
  assert.equal(placeholderGrid?.props['aria-hidden'], true);
  const detailButton = f.find(placeholderGrid, (node) => node.type === 'button' && node.props?.className === 'pg-button pg-challenge-detail');
  assert.equal(detailButton?.props.disabled, true);
  assert.equal(detailButton?.props.tabIndex, -1);
  assert.equal(detailButton?.props.onClick, undefined);
  assert.equal(f.find(placeholderGrid, (node) => node.type?.name === 'DispatchChallengeButton'), undefined);
  assert.equal(button('加载更多'), undefined, '加载更多 must stay disabled while showing placeholder data');
  assert.match(text(panel), /正在读取所选比赛的赛题/);

  pending[1].resolve(page(range(100, 120), { total: 40, hasMore: true }));
  await settle();
  assert.deepEqual(cardIds(view()), range(100, 120));
  assert.equal(f.find(view(), (node) => node.props?.['data-placeholder'] === 'true'), undefined);

  // 3. Cross-competition cold miss switch to knight-s4: renders shimmer skeleton cards instead of previous competition's cards
  control('选择比赛').props.onChange({ target: { value: 'competition:knight-s4' } });
  panel = view();
  assert.deepEqual(cardIds(panel), [], 'different uncached competition must NOT display previous competition cards');
  const skeletonGrid = f.find(panel, (node) => node.props?.['data-skeleton'] === 'true');
  assert.equal(skeletonGrid?.props.className, 'pg-challenge-grid is-skeleton');
  assert.equal(skeletonGrid?.props['aria-hidden'], true);
  assert.equal(findAll(skeletonGrid, (node) => node.props?.className === 'pg-card pg-challenge-skeleton').length, 6);
  assert.equal(f.find(panel, (node) => node.props?.['data-placeholder'] === 'true'), undefined);
  assert.equal(button('加载更多'), undefined, '加载更多 must stay disabled during skeleton load');
  assert.match(text(panel), /正在读取所选比赛的赛题/);

  pending[2].resolve(page(['s4-a', 's4-b'], { total: 2, hasMore: false }));
  await settle();
  assert.deepEqual(cardIds(view()), ['s4-a', 's4-b']);
  assert.equal(f.find(view(), (node) => node.props?.['data-skeleton'] === 'true'), undefined);

  // 4. Switch back to 全部比赛 (same sort=attempts): hits bucket cache immediately (zero skeleton, zero placeholder, 加载更多 immediately available)
  control('选择比赛').props.onChange({ target: { value: '' } });
  panel = view();
  assert.deepEqual(cardIds(panel), range(100, 120), 'bucket cache hit displays cached cards immediately before RPC settles');
  assert.equal(f.find(panel, (node) => node.props?.['data-skeleton'] === 'true'), undefined);
  assert.equal(f.find(panel, (node) => node.props?.['data-placeholder'] === 'true'), undefined);
  assert.ok(button('加载更多'), 'bucket hit restores exact list so 加载更多 works');

  // Silent background refresh updates cards cleanly once settled
  pending[3].resolve(page(['fresh-1', 'fresh-2'], { total: 2, hasMore: false }));
  await settle();
  assert.deepEqual(cardIds(view()), ['fresh-1', 'fresh-2']);
});

test('CatalogPanel bucket cache is bounded to 24 LRU entries and clears across account or platform changes', async (t) => {
  const pending = [];
  const f = await clientFixture(t, {
    connection: { rpc: { call: (_route, _endpoint, payload) => payload.args.input?.action === 'my_attempts_summary'
      ? Promise.resolve({ ok: true, value: { byId: {} } })
      : new Promise((resolve) => pending.push({ input: payload.args.input, resolve })) } },
  });
  const baseProps = f.workbench('A').catalog;
  let currentProps = { ...baseProps.props, account: 'acct-a', webBase: 'https://prod.example' };
  const render = () => f.render(baseProps.type, currentProps);
  const page = (id, webBase = 'https://prod.example') => ({
    ok: true,
    value: { webBase, competitions: { items: [] }, competitionTable, challenges: { total: 1, items: [{ id, title: id }] } },
  });

  await f.mount({ ...baseProps, props: currentProps });
  pending[0].resolve(page('all-a'));
  await settle();
  assert.deepEqual(cardIds(render()), ['all-a']);

  // Populate 25 distinct search buckets so entry #0 (empty search) is evicted by the 24-entry LRU cap
  for (let index = 1; index <= 25; index += 1) {
    const searchInput = f.find(render(), (node) => node.type === 'input' && node.props?.type === 'search');
    searchInput.props.onChange({ target: { value: `q-${index}` } });
    f.find(render(), (node) => node.type === 'input' && node.props?.type === 'search').props.onKeyDown({ key: 'Enter' });
    pending.at(-1).resolve(page(`card-${index}`));
    await settle();
  }
  assert.deepEqual(cardIds(render()), ['card-25']);

  // Recent entry q-24 is still in LRU bucket (immediate hit, no placeholder dimming)
  f.find(render(), (node) => node.type === 'input' && node.props?.type === 'search').props.onChange({ target: { value: 'q-24' } });
  f.find(render(), (node) => node.type === 'input' && node.props?.type === 'search').props.onKeyDown({ key: 'Enter' });
  let panel = render();
  assert.deepEqual(cardIds(panel), ['card-24']);
  assert.equal(f.find(panel, (node) => node.props?.['data-placeholder'] === 'true'), undefined);
  pending.at(-1).resolve(page('card-24'));
  await settle();

  // Evicted entry '' (empty search) is a cold miss (shows dimmed placeholder instead of stale 'all-a')
  f.find(render(), (node) => node.type === 'input' && node.props?.type === 'search').props.onChange({ target: { value: '' } });
  f.find(render(), (node) => node.type === 'input' && node.props?.type === 'search').props.onKeyDown({ key: 'Enter' });
  panel = render();
  assert.deepEqual(cardIds(panel), ['card-24'], 'evicted bucket is a cold miss showing previous list as placeholder');
  assert.equal(f.find(panel, (node) => node.props?.['data-placeholder'] === 'true')?.props.className, 'pg-challenge-grid is-placeholder');
  pending.at(-1).resolve(page('all-a-reloaded'));
  await settle();

  // Account switch synchronously aborts old in-flight reads via useLayoutEffect, renders cards inert/non-actionable immediately, and reloads for acct-b
  f.find(render(), (node) => node.type === 'input' && node.props?.type === 'search').props.onChange({ target: { value: 'in-flight-a' } });
  f.find(render(), (node) => node.type === 'input' && node.props?.type === 'search').props.onKeyDown({ key: 'Enter' });
  const staleInFlightA = pending.at(-1);
  currentProps = { ...currentProps, account: 'acct-b' };
  panel = render();
  // Immediately on the render after account switch (without manual passive effect flushing):
  const transitionGrid = f.find(panel, (node) => node.props?.['data-placeholder'] === 'true');
  assert.equal(transitionGrid?.props.inert, '', 'cards must be inert immediately on account switch render');
  assert.equal(transitionGrid?.props['aria-hidden'], true);
  assert.equal(f.find(transitionGrid, (node) => node.type === 'button' && node.props?.className === 'pg-button pg-challenge-detail')?.props.disabled, true);
  assert.ok(pending.at(-1) !== staleInFlightA, 'account switch immediately starts a fresh reload via useLayoutEffect');
  // Late reply from old account is dropped and never populates acct-b's view
  staleInFlightA.resolve(page('leaked-from-a'));
  await settle();
  assert.ok(!cardIds(render()).includes('leaked-from-a'), 'late in-flight response from old account must be dropped');
  pending.at(-1).resolve(page('all-b-fresh'));
  await settle();
  assert.deepEqual(cardIds(render()), ['all-b-fresh']);
  // Platform (webBase) switch immediately clears visible cards synchronously on render
  currentProps = { ...currentProps, webBase: 'https://staging.example' };
  assert.deepEqual(cardIds(render()), [], 'platform switch must clear previous platform cards immediately on render');
  pending.at(-1).resolve(page('staging-fresh', 'https://staging.example'));
  await settle();
  assert.deepEqual(cardIds(render()), ['staging-fresh']);
  // Searching q-24 under staging/acct-b is a cold miss (never serves acct-a's cached q-24 bucket)
  f.find(render(), (node) => node.type === 'input' && node.props?.type === 'search').props.onChange({ target: { value: 'q-24' } });
  f.find(render(), (node) => node.type === 'input' && node.props?.type === 'search').props.onKeyDown({ key: 'Enter' });
  panel = render();
  assert.deepEqual(cardIds(panel), ['staging-fresh'], 'bucket cache cleared on account/platform switch');
  assert.equal(f.find(panel, (node) => node.props?.['data-placeholder'] === 'true')?.props.className, 'pg-challenge-grid is-placeholder');
  pending.at(-1).resolve(page('staging-q24', 'https://staging.example'));
  await settle();

  // Account switch while savedOnly is active clears list and reloads cleanly on exiting savedOnly
  const savedCheckbox = () => f.find(render(), (node) => node.type === 'label' && node.props?.className === 'pg-filter-check pg-filter-saved').props.children[0];
  savedCheckbox().props.onChange({ target: { checked: true } });
  render();
  currentProps = { ...currentProps, account: 'acct-c' };
  render();
  const countBeforeExit = pending.length;
  savedCheckbox().props.onChange({ target: { checked: false } });
  render();
  assert.equal(pending.length, countBeforeExit + 1, 'exiting savedOnly after account switch must reload for new account');
  pending.at(-1).resolve(page('acct-c-fresh', 'https://staging.example'));
  await settle();
  assert.deepEqual(cardIds(render()), ['acct-c-fresh']);

  // Account switch while otherPending (其他 discipline waiting for key) never leaves old account cards interactive
  const discSelect = () => f.find(render(), (node) => node.props?.['aria-label'] === '按学科筛选');
  discSelect().props.onChange({ target: { value: '__other__' } });
  render();
  currentProps = { ...currentProps, account: 'acct-d' };
  panel = render();
  assert.deepEqual(cardIds(panel), [], 'otherPending + account switch must render zero old-account cards');

  // Account switch whose new-account catalog load FAILS must clear old-account cards instead of leaving them under the error
  const failPending = [];
  const fFail = await clientFixture(t, {
    connection: { rpc: { call: (_route, _endpoint, payload) => payload.args.input?.action === 'my_attempts_summary'
      ? Promise.resolve({ ok: true, value: { byId: {} } })
      : new Promise((resolve) => failPending.push({ input: payload.args.input, resolve })) } },
  });
  const failBase = fFail.workbench('A').catalog;
  let failProps = { ...failBase.props, account: 'acct-old', webBase: 'https://prod.example' };
  const renderFail = () => fFail.render(failBase.type, failProps);
  await fFail.mount({ ...failBase, props: failProps });
  failPending[0].resolve(page('old-account-card', 'https://prod.example'));
  await settle();
  assert.deepEqual(cardIds(renderFail()), ['old-account-card']);
  failProps = { ...failProps, account: 'acct-new' };
  renderFail();
  assert.equal(failPending.length, 2);
  failPending[1].resolve({ ok: false, error: { code: 'network', message: 'offline' } });
  await settle();
  const failedPanel = renderFail();
  assert.deepEqual(cardIds(failedPanel), [], 'old-account cards must not remain visible after new-account load fails');
  assert.equal(fFail.find(failedPanel, (node) => node.props?.['data-placeholder'] === 'true'), undefined);
});

test('CatalogPanel isolates unknown-platform entries and reloads on external platform resolution without double-fetching own onWebBase', async (t) => {
  // 1. Unknown-platform entry must never match a newly resolved platform, and resolving '' -> known triggers reload
  const unknownPending = [];
  const f1 = await clientFixture(t, {
    connection: { rpc: { call: (_route, _endpoint, payload) => payload.args.input?.action === 'my_attempts_summary'
      ? Promise.resolve({ ok: true, value: { byId: {} } })
      : new Promise((resolve) => unknownPending.push({ input: payload.args.input, resolve })) } },
  });
  const base1 = f1.workbench('A').catalog;
  let props1 = { ...base1.props, account: 'acct-u', webBase: '' };
  const render1 = () => f1.render(base1.type, props1);
  await f1.mount({ ...base1, props: props1 });
  assert.equal(unknownPending.length, 1);
  // First response omits webBase (unknown platform)
  unknownPending[0].resolve({
    ok: true,
    value: { competitions: { items: [] }, competitionTable, challenges: { total: 1, items: [{ id: 'unknown-card', title: 'Unknown', status: 'open' }] } },
  });
  await settle();
  assert.deepEqual(cardIds(render1()), ['unknown-card']);
  // Platform externally resolves from '' -> 'https://resolved.example': unknown card vanishes immediately and triggers fresh load
  props1 = { ...props1, webBase: 'https://resolved.example' };
  const afterResolve = render1();
  assert.deepEqual(cardIds(afterResolve), [], 'unknown-platform entry must not display under a known platform');
  assert.equal(unknownPending.length, 2, 'resolving unknown platform externally must trigger a fresh load');
  unknownPending[1].resolve({
    ok: true,
    value: { webBase: 'https://resolved.example', competitions: { items: [] }, competitionTable, challenges: { total: 1, items: [{ id: 'resolved-card', title: 'Resolved', status: 'open' }] } },
  });
  await settle();
  assert.deepEqual(cardIds(render1()), ['resolved-card']);

  // 2. Own onWebBase resolution during initial mount must NOT trigger a duplicate load
  const ownPending = [];
  let reportedBase = '';
  const f2 = await clientFixture(t, {
    connection: { rpc: { call: (_route, _endpoint, payload) => payload.args.input?.action === 'my_attempts_summary'
      ? Promise.resolve({ ok: true, value: { byId: {} } })
      : new Promise((resolve) => ownPending.push({ input: payload.args.input, resolve })) } },
  });
  const base2 = f2.workbench('A').catalog;
  let props2 = { ...base2.props, account: 'acct-own', webBase: '', onWebBase: (base) => { reportedBase = base; } };
  const render2 = () => f2.render(base2.type, props2);
  await f2.mount({ ...base2, props: props2 });
  assert.equal(ownPending.length, 1);
  ownPending[0].resolve({
    ok: true,
    value: { webBase: 'https://own.example', competitions: { items: [] }, competitionTable, challenges: { total: 1, items: [{ id: 'own-card', title: 'Own', status: 'open' }] } },
  });
  await settle();
  assert.equal(reportedBase, 'https://own.example');
  props2 = { ...props2, webBase: 'https://own.example' };
  assert.deepEqual(cardIds(render2()), ['own-card']);
  assert.equal(ownPending.length, 1, 'own onWebBase resolution must not trigger a duplicate load');
});

test('PlaygroundWorkbench narrows useSessions and useWorkspaces selectors to avoid full-state subscriptions', async (t) => {
  const f = await clientFixture(t, {
    connection: { rpc: { call: async () => ({ ok: true, value: { competitions: { items: [] }, challenges: { items: [] } } }) } },
  });
  const sessionSelectors = [];
  const workspaceSelectors = [];
  const state = {
    ids: ['s1'],
    byId: { s1: { id: 's1', displayTitle: 'Playground · Test', projectionValues: { playgroundTask: { task: { challengeId: 'c1', mode: 'participate' } } } } },
    projectionsBySession: {},
    unrelatedStreamingCounter: 1,
  };
  const workspaces = {
    phase: 'ready',
    items: [{ workspaceId: 'w1', title: 'Workspace 1' }],
    archivedSessionIds: [],
    unrelatedUiFlag: 'x',
  };
  const main = f.registrations.get('playground.library');
  const props = {
    ...main.definition.inject(),
    libraryOnly: true,
    section: 'catalog',
    useSessions: (selector) => {
      sessionSelectors.push(selector);
      return selector(state);
    },
    useWorkspaces: (selector) => {
      workspaceSelectors.push(selector);
      return selector(workspaces);
    },
  };
  f.render(main.Component, props);
  assert.equal(sessionSelectors.length, 3);
  assert.equal(workspaceSelectors.length, 2);
  // Mutating unrelated fields does not change any narrowed selector output
  const mutatedState = { ...state, unrelatedStreamingCounter: 999 };
  const mutatedWorkspaces = { ...workspaces, unrelatedUiFlag: 'y' };
  for (const selector of sessionSelectors) {
    assert.strictEqual(selector(mutatedState), selector(state));
  }
  for (const selector of workspaceSelectors) {
    assert.strictEqual(selector(mutatedWorkspaces), selector(workspaces));
  }
});
