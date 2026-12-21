import assert from 'node:assert/strict';
import test from 'node:test';
import { sampleParticipantHistory } from '../../src/client/tasks/star-model.js';
import {
  deferred,
  findAll,
  railAccount,
  railBase,
  renderWithEffects,
  settle,
  submitFixture,
  text,
} from './harness.mjs';
import { installReactStub } from './react-stub.mjs';

// The bundle receives the fake React from the harness module loader; hook-level
// probes import client source directly, so a minimal resolvable react is needed.
installReactStub();
const { useParticipantHistory } = await import('../../src/client/tasks/star-data.js');
const probeReact = await import('react');
const flushProbeEffects = () => probeReact.__flushEffects();
// The stub keeps one hook cursor for the whole process; restart it at the start
// of each probe render so hook indices stay aligned across renders.
const probeComponent = (Component) => (props) => { probeReact.__resetCursor(); return Component(props); };

const NOW = Date.parse('2026-10-01T12:00:00+08:00');

const sample = sampleParticipantHistory(NOW);

const sampleReply = (input) => {
  if (input.action !== 'my_attempts') return { ok: true };
  const titles = [...new Set(sample.map((row) => row.challengeId))].map((id) => [
    id,
    { title: 'T', titleZh: sample.find((row) => row.challengeId === id)?.challengeTitleZh ?? id },
  ]);
  return {
    ok: true,
    baseUrl: railBase,
    items: sample,
    attemptEvidence: sample,
    challenges: titles.map(([id]) => [id, 'T']),
    challengeTitles: titles,
  };
};

const scoresTabButton = (tree) =>
  findAll(tree, (node) => node.type === 'button' && /提交记录与评分|Submissions and scores/.test(text(node)))[0];

const starPage = async (t, overrides = {}) => {
  const f = await submitFixture(t, {
    account: railAccount, platformBase: railBase, sessions: [],
    query: sampleReply, ...overrides,
  });
  const mounted = renderWithEffects(f, f.page);
  t.after(() => mounted.unmount());
  await settle();
  // Open the scores subview deterministically.
  scoresTabButton(mounted.update())?.props.onClick();
  await settle();
  let latest;
  const tree = () => { latest = mounted.update(); return latest; };
  tree();
  // Let the page-level submission history finish its first read before the
  // pane is expanded, so star picks can resolve against loaded rows.
  await settle();
  tree();
  // Expand the pane subtree (plus the SVG components inside it) while keeping
  // Scorecard as a node for assertions.
  const paneComponents = ['ScoringPane', 'StarMap', 'ScoreTrail'];
  const pane = renderWithEffects(f, null, () => {
    const node = findAll(latest, (item) => item.type?.name === 'ScoringPane')[0];
    return node && f.expand({ type: 'div', props: { children: [node] } }, paneComponents, 'star-pane');
  });
  assert.ok(pane.update(), 'the scores subview mounts ScoringPane');
  // After any state-changing click: settle, refresh the page tree, then re-render
  // the pane with the fresh props.
  const refresh = () => { tree(); return pane.update(); };
  return { f, mounted, tree, pane, refresh };
};

const layoutButton = (tree, value) =>
  findAll(tree, (node) => node.props?.role === 'radio' && node.props?.['data-layout'] === value)[0];

const stars = (tree) => findAll(tree, (node) => node.props?.['data-star'] === true);

const scorecard = (tree) => findAll(tree, (node) => node.type?.name === 'Scorecard')[0];

test('[star-map] the default layout is list and switching to the star map issues no new queries', async (t) => {
  const queries = [];
  const { refresh } = await starPage(t, { query: (input) => { queries.push(input); return sampleReply(input); } });

  assert.equal(stars(refresh()).length, 0, 'list view draws no stars');
  const starBtn = layoutButton(refresh(), 'star');
  assert.ok(starBtn, 'layout radiogroup offers list and star map');
  assert.equal(starBtn.props['aria-checked'], false);

  const before = queries.length;
  starBtn.props.onClick();
  await settle();
  assert.equal(queries.length, before, 'switching layouts never triggers a platform query');
  const opened = refresh();
  assert.equal(layoutButton(opened, 'star').props['aria-checked'], true);
  assert.ok(stars(opened).length >= 8, 'sample stars render in the star layout');
  assert.match(text(opened), /示例数据/, 'sample data is labelled in Chinese');
});

test('[star-map] list and star selections share `picked`; a star picks its latest final submission', async (t) => {
  const { refresh } = await starPage(t);

  layoutButton(refresh(), 'star').props.onClick();
  await settle();

  // No star is highlighted before a pick; the pane may still show its default
  // focused row (existing ScoringPane behavior).
  assert.equal(findAll(refresh(), (node) => node.props?.['data-selected'] === true).length, 0);

  // Clicking a star picks that challenge's latest FINAL submission (#32 for orbit-tune).
  const orbit = stars(refresh()).find((node) => node.props['data-challenge-id'] === 'orbit-tune');
  assert.ok(orbit, 'orbit-tune star renders');
  orbit.props.onClick();
  await settle();

  const picked = refresh();
  assert.ok(scorecard(picked), 'clicking a star opens the shared Scorecard');
  assert.equal(scorecard(picked).props.row.attempt.id, 32);
  assert.equal(stars(picked).find((node) => node.props['data-challenge-id'] === 'orbit-tune').props['data-selected'], true);

  // The ScoreTrail marks that point selected; clicking a trail point switches rows.
  const point32 = findAll(picked, (node) => node.props?.['data-trail-point'] === true && node.props?.['data-attempt-id'] === '32')[0];
  assert.ok(point32, 'trail shows attempt 32');
  assert.equal(point32.props['data-selected'], true);
  const point31 = findAll(picked, (node) => node.props?.['data-trail-point'] === true && node.props?.['data-attempt-id'] === '31')[0];
  assert.ok(point31, 'trail shows attempt 31');
  point31.props.onClick();
  await settle();
  const switched = refresh();
  assert.equal(scorecard(switched).props.row.attempt.id, 31);
  assert.equal(findAll(switched, (node) => node.props?.['data-trail-point'] === true && node.props?.['data-attempt-id'] === '31')[0].props['data-selected'], true);

  // Back to the list: the same picked row stays selected (shared state, not per-view).
  layoutButton(switched, 'list').props.onClick();
  await settle();
  const backToList = refresh();
  const selectedRow = findAll(backToList, (node) => node.type === 'tr' && node.props?.['data-selected'] === true)[0];
  assert.ok(selectedRow, 'list row stays selected');
  assert.match(text(selectedRow), /#31/);
  assert.equal(scorecard(backToList).props.row.attempt.id, 31);

  // A star without any final submission still picks its latest attempt.
  layoutButton(backToList, 'star').props.onClick();
  await settle();
  const undated = stars(refresh()).find((node) => node.props['data-challenge-id'] === 'undated-only');
  undated.props.onClick();
  await settle();
  assert.equal(scorecard(refresh()).props.row.attempt.id, 63);
});

test('[star-map] a transient late-scored 0 shows no trail points while a real final 0 does', async (t) => {
  const { refresh } = await starPage(t);
  layoutButton(refresh(), 'star').props.onClick();
  await settle();

  const lateZero = stars(refresh()).find((node) => node.props['data-challenge-id'] === 'late-zero-case');
  lateZero.props.onClick();
  await settle();
  const latePicked = refresh();
  assert.equal(scorecard(latePicked).props.row.attempt.id, 41);
  assert.equal(findAll(latePicked, (node) => node.props?.['data-trail-point'] === true).length, 0,
    'the transient 0 is never plotted on the trail');

  const realZero = stars(latePicked).find((node) => node.props['data-challenge-id'] === 'physics-sim-zero');
  realZero.props.onClick();
  await settle();
  const points = findAll(refresh(), (node) => node.props?.['data-trail-point'] === true);
  assert.equal(points.length, 1, 'the real final 0 is drawn');
  assert.equal(points[0].props['data-attempt-id'], '42');
});

test('[star-map] switching accounts clears old data and a late response for the old account is dropped', async (t) => {
  const first = deferred();
  const second = deferred();
  const late = deferred();
  let responder = first;
  const fetcher = () => responder.promise;

  const Probe = probeComponent((props) => {
    const state = useParticipantHistory(null, true, { account: props.account, authRevision: 0, platformBase: railBase }, { provider: 'fetcher', fetcher });
    return { type: 'div', props: { 'data-probe': JSON.stringify({
      current: state.isCurrent(),
      ids: (state.items ?? []).map((item) => item.id),
      partial: state.partial === true,
      busy: state.busy === true,
      error: state.error || null,
    }) } };
  });

  const f = await submitFixture(t, { account: railAccount, platformBase: railBase, sessions: [], query: sampleReply });
  const mounted = renderWithEffects(f, { type: Probe, props: { account: 'a' } });
  t.after(() => mounted.unmount());

  const view = async (props) => { mounted.update(props); await flushProbeEffects(); return mounted.update(props); };
  const probe = async () => JSON.parse(findAll(await view(), (node) => node.props?.['data-probe'])[0].props['data-probe']);

  assert.equal((await probe()).busy, true, 'starts loading');
  first.resolve({ ok: true, items: [{ id: 1, challengeId: 'c1' }, { id: 2, challengeId: 'c2' }] });
  await settle();
  assert.deepEqual((await probe()).ids, [1, 2]);

  // Switching the account clears the old data immediately.
  responder = second;
  await view({ account: 'b' });
  await settle();
  assert.deepEqual((await probe()).ids, [], 'a new account never flashes the previous scores back');

  // Both stale responses are ignored.
  late.resolve({ ok: true, items: [{ id: 99, challengeId: 'c9' }] });
  first.resolve({ ok: true, items: [{ id: 99, challengeId: 'c9' }] });
  await settle();
  assert.deepEqual((await probe()).ids, [], 'a late response whose scope is no longer current is dropped');

  // The second account's response lands, flagged partial.
  second.resolve({ ok: true, items: [{ id: 5, challengeId: 'c5' }], partial: true });
  await settle();
  const settled = await probe();
  assert.deepEqual(settled.ids, [5]);
  assert.equal(settled.partial, true);

  mounted.unmount();
});

test('[star-map] a failed participant read offers Retry that reloads', async (t) => {
  const failing = deferred();
  let responder = failing;
  const fetcher = () => responder.promise;

  const Probe = probeComponent((props) => {
    const state = useParticipantHistory(null, true, { account: props.account, authRevision: 0, platformBase: railBase }, { provider: 'fetcher', fetcher });
    return { type: 'div', props: { children: [
      { type: 'span', props: { 'data-probe': JSON.stringify({
        ids: (state.items ?? []).map((item) => item.id), error: state.error || null,
      }) } },
      { type: 'button', props: { 'data-reload': true, onClick: () => state.reload() } },
    ] } };
  });

  const f = await submitFixture(t, { account: railAccount, platformBase: railBase, sessions: [], query: sampleReply });
  const mounted = renderWithEffects(f, { type: Probe, props: { account: 'a' } });
  t.after(() => mounted.unmount());
  const view = async () => { mounted.update(); await flushProbeEffects(); await settle(); return mounted.update(); };
  const probe = async () => JSON.parse(findAll(await view(), (node) => node.props?.['data-probe'])[0].props['data-probe']);
  const reload = async () => findAll(await view(), (node) => node.props?.['data-reload'])[0];

  await probe(); // starts the first read
  failing.reject(new Error('boom'));
  await settle();
  assert.match((await probe()).error, /boom/);
  assert.deepEqual((await probe()).ids, []);

  responder = deferred();
  responder.resolve({ ok: true, items: [{ id: 8, challengeId: 'c8' }] });
  (await reload()).props.onClick();
  await settle();
  const recovered = await probe();
  assert.deepEqual(recovered.ids, [8], 'Retry reloads the participant history');
  assert.equal(recovered.error, null);
});

test('[star-map] filtering dims stars without reordering and the map stays keyboard reachable', async (t) => {
  const { refresh, tree } = await starPage(t);
  layoutButton(refresh(), 'star').props.onClick();
  await settle();

  // The competition select filters the map: stars outside the filter dim. It
  // lives in the page header, outside the expanded pane subtree.
  const selectOf = (pageTree) => findAll(pageTree, (node) => node.type === 'select' && (node.props?.['aria-label'] ?? '').includes('赛事'))[0]
    ?? findAll(pageTree, (node) => node.type === 'select')[0];
  const select = selectOf(tree());
  assert.ok(select, 'competition filter select renders');
  const options = findAll(select, (node) => node.type === 'option').map((node) => node.props.value);
  assert.ok(options.includes('bohr-product') && options.includes('pku'), 'competition options come from the star index');
  select.props.onChange({ target: { value: 'pku' } });
  await settle();

  const dims = stars(refresh()).map((node) => [node.props['data-challenge-id'], node.props['data-dimmed'] === true]);
  assert.ok(dims.some(([, dimmed]) => dimmed), 'filtered-out stars dim');
  assert.ok(dims.some(([, dimmed]) => !dimmed), 'matching stars stay visible');
  assert.match(text(tree()), /赛题 \d+ · 提交 \d+/, 'the challenge/attempt counters follow the filter');
  select.props.onChange({ target: { value: '' } });
  await settle();

  // Keyboard: arrows move focus inside the map, Enter picks the focused star.
  const map = findAll(refresh(), (node) => node.type === 'svg' && (node.props?.['aria-label'] ?? '').includes('星图'))[0];
  assert.ok(map, 'the svg map is focusable');
  assert.equal(map.props.tabIndex, 0);
  map.props.onKeyDown({ key: 'ArrowRight', preventDefault() {} });
  await settle();
  map.props.onKeyDown({ key: 'Enter', preventDefault() {} });
  await settle();
  // Stars are ordered by challengeId: agent-cli-bench → late-zero-case, whose
  // only submission (41) is transient — the star still picks its latest row.
  assert.equal(scorecard(refresh()).props.row.attempt.id, 41, 'Enter picks the arrow-key focused star');
});

test('[star-map] the star layout renders in English without leaking Chinese UI strings', async (t) => {
  const { refresh } = await starPage(t, {
    browser: { localStorage: { getItem: (key) => (key === 'dsh-playground.ui-language' ? 'en' : null) } },
  });
  layoutButton(refresh(), 'star').props.onClick();
  await settle();

  const english = text(refresh());
  assert.match(english, /Star map/);
  assert.match(english, /Sample data/);
  assert.doesNotMatch(english, /示例数据/);
  assert.doesNotMatch(english, /提交历史/);
  // The toggle button label is UI text and must not leak Chinese.
  const listBtn = layoutButton(refresh(), 'list');
  assert.match(text(listBtn), /^List$/);
});
