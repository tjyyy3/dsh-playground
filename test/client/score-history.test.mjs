import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildGroups,
  buildScoreHistoryFromAttempts,
  buildTrail,
  computeScoreChartGeometry,
  resolveScoreHistoryCompleteness,
} from '../../src/client/shared/score-history.js';
import { submitCss } from '../../src/client/tasks/submit-styles.js';
import { deferred, findAll, renderWithEffects, settle, submitFixture, text } from './harness.mjs';

const makeAttempt = (id, challengeId, score, createdAt, scoreMax = 100) => ({
  id,
  challengeId,
  challengeTitle: challengeId,
  challengeTitleZh: challengeId,
  createdAt,
  status: 'final',
  scoringState: { state: 'final', displayScore: score, scoreMax, scoreIsFinal: true },
});

test('[pr258] buildGroups and buildTrail split lanes by scoreMax and mark strictly improving records', () => {
  const items = [
    makeAttempt(180795, 'F05', 60.75, '2026-12-25T02:00:00Z', 100),
    makeAttempt(181200, 'F05', 65.04, '2026-12-26T04:00:00Z', 100),
    makeAttempt(183100, 'F05', 67.87, '2026-12-27T01:00:00Z', 100),
    makeAttempt(183900, 'F05', 67.87, '2026-12-27T11:00:00Z', 100),
    makeAttempt(185214, 'F05', 68.4779, '2026-12-28T03:05:00Z', 100),
    makeAttempt(190001, 'F05', 0.85, '2026-12-28T05:00:00Z', 1),
  ];
  const groups = buildGroups(items);
  assert.equal(groups.length, 1);
  const trail = buildTrail(groups[0]);
  assert.equal(trail.lanes.length, 2);
  const lane100 = trail.lanes.find((l) => l.scoreMax === 100);
  assert.equal(lane100.first.id, 180795);
  assert.equal(lane100.best.id, 185214);
  assert.equal(lane100.latest.id, 185214);
  assert.deepEqual(lane100.points.map((p) => p.record), [false, true, true, false, true]);
});

test('[pr258] ScoreChart uses dynamic zoomed Y-axis and avoids colliding score labels with SOTA dashed line', () => {
  const rows = [
    makeAttempt(180795, 'F05', 60.75, '2026-12-25T02:00:00Z', 100),
    makeAttempt(181200, 'F05', 65.04, '2026-12-26T04:00:00Z', 100),
    makeAttempt(183100, 'F05', 67.87, '2026-12-27T01:00:00Z', 100),
    makeAttempt(183900, 'F05', 67.87, '2026-12-27T11:00:00Z', 100),
    makeAttempt(185214, 'F05', 68.4779, '2026-12-28T03:05:00Z', 100),
  ];
  const [lane] = buildTrail({ rows }).lanes;
  const geom = computeScoreChartGeometry(lane, { sota: 76.51 });

  assert.ok(geom.low > 40, `expected zoomed low > 40, got ${geom.low}`);
  assert.ok(geom.high < 95, `expected zoomed high < 95, got ${geom.high}`);
  for (const pt of geom.points) {
    assert.ok(Math.abs(pt.labelY - geom.sotaY) >= 12, `label for #${pt.id} at ${pt.labelY} should stay clear of sotaY ${geom.sotaY}`);
  }

  const tight = computeScoreChartGeometry(lane, { sota: 70.2 });
  const topPoint = tight.points.find((p) => p.id === 185214);
  assert.equal(topPoint.labelBelow, true, 'label right under SOTA line should flip below dot');
  assert.ok(Math.abs(topPoint.labelY - tight.sotaY) >= 12);
});

test('[pr258] Scheme B keeps drawer closed by default, supports row Share/Refresh actions, slides out Scorecard drawer on click, and switches cleanly to By-Submission layout', async (t) => {
  const items = [
    makeAttempt(185214, 'F05', 68.4779, '2026-12-28T03:05:00Z', 100),
    makeAttempt(183900, 'F05', 67.87, '2026-12-27T11:00:00Z', 100),
    makeAttempt(183100, 'F05', 67.87, '2026-12-27T01:00:00Z', 100),
    makeAttempt(180795, 'F05', 60.75, '2026-12-25T02:00:00Z', 100),
    makeAttempt(180100, 'F02', 60.46, '2026-12-24T01:00:00Z', 100),
  ];
  const refreshedCalls = [];
  const f = await submitFixture(t, {
    query: async (input) => {
      if (input.action === 'my_attempts') return { ok: true, items, nextCursor: 'cursor-2', submissionCounts: { total: 195 } };
      if (input.action === 'challenge_leaderboard') return { ok: true, challengeId: input.challengeId, topScore: 76.51, sampleCount: 18 };
      if (input.action === 'attempt') {
        refreshedCalls.push(input.attemptId);
        return {
          ...items.find((it) => it.id === input.attemptId),
          updatedAt: '2026-12-28T09:00:00Z',
          scoringState: { state: 'final', displayScore: 69.5, scoreMax: 100, scoreIsFinal: true },
        };
      }
      return { ok: true };
    },
  });
  const page = renderWithEffects(f, f.page);
  t.after(() => page.unmount());
  f.btn(page.update(), '提交记录与评分').props.onClick();
  page.update();
  await settle();

  const paneEl = f.component(page.update(), 'ScoringPane');
  const paneView = renderWithEffects(f, paneEl);
  t.after(() => paneView.unmount());
  paneView.update();
  await settle();
  let paneTree = paneView.update();

  // 1. Scheme B default (By challenge): drawer is closed, full-width 7-column table (no Challenge column, includes Actions).
  assert.equal(f.component(paneTree, 'ScorecardDrawer'), undefined, 'drawer starts closed in By-challenge mode');
  assert.equal(f.component(paneTree, 'Scorecard'), undefined);
  const headers = findAll(paneTree, (n) => n.type === 'th').map((th) => text(th));
  assert.deepEqual(headers, ['对比', '编号', '状态', '关联', '时间', '分数', '操作']);

  // Left list omits repetitive "已加载最佳" and puts Load More inside left footer.
  const rows = findAll(paneTree, (n) => n.props?.className === 'pg-history-item');
  assert.equal(rows.length, 2);
  for (const row of rows) {
    assert.doesNotMatch(text(row), /已加载最佳|历史最佳/);
  }
  assert.ok(f.find(paneTree, (n) => n.props?.className === 'pg-history-list-footer'));

  // ScoreTrail receives SOTA immediately even while drawer is closed, shows non-duplicate Best/SOTA/Gain + same-day times.
  const trailEl = f.component(paneTree, 'ScoreTrail');
  assert.equal(trailEl.props.sota, 76.51);
  const expandedTrail = f.expand(trailEl, ['ScoreTrail', 'Lane', 'ScoreChart'], 'pr258-trail');
  const statKeys = findAll(expandedTrail, (n) => n.props?.['data-stat']).map((n) => n.props['data-stat']);
  assert.deepEqual(statKeys, ['best', 'sota', 'gain']);
  assert.equal(findAll(expandedTrail, (n) => n.type === 'tspan' && n.props?.className === 'pg-trail-axis-time').length, 2);
  assert.match(text(expandedTrail), /较最早可见提升/, 'partial history qualifies gain label');
  assert.match(text(expandedTrail), /最早 60\.75/, 'partial history qualifies earliest score sublabel');

  // 2. Clicking row-tail Share opens ShareCardModal directly WITHOUT opening the slide-over Scorecard drawer.
  const rowShareBtn = f.find(paneTree, (n) => n.props?.['data-action'] === 'row-share' && n.props?.['aria-label'] === '分享提交 #183900');
  assert.ok(rowShareBtn);
  rowShareBtn.props.onClick({ stopPropagation() {} });
  paneTree = paneView.update();
  assert.ok(f.component(paneTree, 'ShareCardModal'), 'row Share icon opens ShareCardModal directly');
  assert.equal(f.component(paneTree, 'ScorecardDrawer'), undefined, 'row Share does not open Scorecard drawer');
  f.component(paneTree, 'ShareCardModal').props.onClose();
  paneTree = paneView.update();
  assert.equal(f.component(paneTree, 'ShareCardModal'), undefined);

  // 3. Clicking row-tail Refresh updates that attempt in-place WITHOUT opening the drawer.
  const rowRefreshBtn = f.find(paneTree, (n) => n.props?.['data-action'] === 'row-refresh' && n.props?.['aria-label'] === '刷新提交 #185214');
  assert.ok(rowRefreshBtn);
  rowRefreshBtn.props.onClick({ stopPropagation() {} });
  await settle();
  paneTree = paneView.update();
  assert.deepEqual(refreshedCalls, [185214]);
  assert.equal(f.component(paneTree, 'ScorecardDrawer'), undefined);
  assert.match(text(paneTree), /69\.5/, 'in-place row refresh updates score immediately');

  // 4. Clicking a table row opens the slide-over Scorecard drawer; clicking Share inside it
  // lifts ShareCardModal to ScoringPane root (outside the drawer backdrop) so it centers across the viewport.
  const targetRow = f.find(paneTree, (n) => n.type === 'tr' && text(n).includes('#183900'));
  targetRow.props.onClick({ target: { closest: () => null } });
  paneTree = paneView.update(f.component(page.update(), 'ScoringPane').props);
  const drawerEl = f.component(paneTree, 'ScorecardDrawer');
  assert.ok(drawerEl, 'clicking table row slides open Scorecard drawer');
  const drawerTree = f.renderElement(drawerEl);
  assert.equal(drawerTree.props['data-drawer'], 'scorecard');
  const drawerCard = f.component(paneTree, 'Scorecard');
  assert.equal(drawerCard.props.row.attempt.id, 183900);
  assert.equal(typeof drawerCard.props.onShare, 'function', 'Scorecard receives lifted onShare callback');
  drawerCard.props.onShare(drawerCard.props.row.attempt);
  paneTree = paneView.update();
  const liftedModal = f.component(paneTree, 'ShareCardModal');
  assert.ok(liftedModal, 'drawer Share opens lifted viewport-centered ShareCardModal');
  assert.equal(f.find(f.component(paneTree, 'ScorecardDrawer'), (n) => n.type?.name === 'ShareCardModal'), undefined, 'ShareCardModal is NOT trapped inside drawer backdrop');
  liftedModal.props.onClose();
  paneTree = paneView.update();
  const currentBackdrop = f.renderElement(f.component(paneTree, 'ScorecardDrawer'));
  currentBackdrop.props.onClick({ target: currentBackdrop, currentTarget: currentBackdrop });
  paneTree = paneView.update();
  assert.equal(f.component(paneTree, 'ScorecardDrawer'), undefined, 'clicking backdrop closes Scorecard drawer');

  // 5. Switching to By-submission mode renders full-width Scorecard directly without ScoreTrail or drawer overlay.
  f.btn(paneTree, '按提交').props.onClick();
  paneTree = paneView.update();
  assert.equal(f.component(paneTree, 'ScoreTrail'), undefined, 'By-submission omits ScoreTrail');
  assert.equal(f.component(paneTree, 'ScorecardDrawer'), undefined, 'By-submission renders Scorecard inline without drawer');
  assert.ok(f.component(paneTree, 'Scorecard'), 'By-submission renders full-width Scorecard directly');
  assert.match(text(paneTree), /本题已加载 4 次提交/, 'partial By-submission header qualifies loaded count');
  const backToTrail = f.btn(paneTree, '查看本题评分走势 →');
  assert.ok(backToTrail);
  backToTrail.props.onClick();
  paneTree = paneView.update();
  assert.ok(f.component(paneTree, 'ScoreTrail'), 'link returns smoothly to By-challenge score trail');
});

test('[pr258] off-page Starfield and explicit destination attempts stay selected across consecutive renders until filters change', async (t) => {
  const page1 = [
    makeAttempt(2001, 'F05', 70, '2026-12-28T03:00:00Z', 100),
    makeAttempt(2002, 'F02', 65, '2026-12-27T03:00:00Z', 100),
  ];
  const offPage = makeAttempt(1099, 'F05', 55, '2026-12-10T03:00:00Z', 100);
  const f = await submitFixture(t, {
    query: async (input) => {
      if (input.action === 'my_attempts') return { ok: true, items: page1, nextCursor: 'c2' };
      return { ok: true };
    },
  });
  const page = renderWithEffects(f, f.page);
  t.after(() => page.unmount());

  // Navigate to Starfield and open an off-page attempt for F05 (with challenge filter active).
  f.find(page.update(), (n) => n.props?.['data-submit-tab'] === 'starfield').props.onClick();
  const sf = f.component(page.update(), 'StarfieldView');
  sf.props.onOpenSubmissions('F05', offPage);
  page.update();
  await settle();

  const paneView = renderWithEffects(f, f.component(page.update(), 'ScoringPane'));
  t.after(() => paneView.unmount());
  let paneTree = paneView.update(f.component(page.update(), 'ScoringPane').props);
  assert.equal(f.component(paneTree, 'Scorecard')?.props.row.attempt.id, 1099, 'off-page Starfield attempt is selected on first render');

  // Consecutive render after history settles keeps the off-page attempt selected rather than falling back to filtered[0] (#2001).
  await settle();
  paneTree = paneView.update(f.component(page.update(), 'ScoringPane').props);
  assert.equal(f.component(paneTree, 'Scorecard')?.props.row.attempt.id, 1099, 'off-page Starfield attempt survives consecutive renders');

  // Changing the challenge filter switches away to filtered[0] of the new challenge.
  const challengeSelect = findAll(page.update(), (n) => n.type === 'select')[0];
  challengeSelect.props.onChange({ target: { value: 'F02' } });
  paneTree = paneView.update(f.component(page.update(), 'ScoringPane').props);
  assert.equal(f.component(paneTree, 'Scorecard')?.props.row.attempt.id, 2002, 'changing challenge filter falls back to filtered[0]');

  // Explicit destination with off-page attempt also survives after arrived transitions to false.
  const dest = { challengeId: 'F05', attempt: offPage };
  page.update({ ...f.page.props, destination: dest, resolution: { kind: 'bound' } });
  let destPaneProps = f.component(page.update({ ...f.page.props, destination: dest, resolution: { kind: 'bound' } }), 'ScoringPane').props;
  assert.equal(destPaneProps.direct, false, 'second render after arrival has direct=false');
  paneTree = paneView.update(destPaneProps);
  assert.equal(f.component(paneTree, 'Scorecard')?.props.row.attempt.id, 1099, 'explicit off-page destination survives post-arrival render');
});

test('[pr258] TaskHistory openScore stays on scores view even when task sessions exist', async (t) => {
  const attempt = makeAttempt(3001, 'fixture', 84, '2026-12-28T03:00:00Z', 100);
  const f = await submitFixture(t, {
    query: async (input) => {
      if (input.action === 'my_attempts') return { ok: true, items: [attempt] };
      return { ok: true };
    },
  });
  const page = renderWithEffects(f, f.page);
  t.after(() => page.unmount());
  const selectedTask = f.component(page.update(), 'SelectedTask');
  const taskPaneEl = selectedTask.props.renderInline({ state: f.session.projectionValues.playgroundTask, request: null });
  const taskHistoryEl = f.component(f.renderElement(taskPaneEl), 'TaskHistory');
  taskHistoryEl.props.openScore(attempt);
  const after = page.update();
  const scoresPane = f.component(after, 'ScoringPane');
  assert.ok(scoresPane, 'openScore stays on scores view instead of jumping back to tasks');
  assert.equal(scoresPane.props.picked?.id, 3001);
  assert.equal(scoresPane.props.pickedOpenDrawer, true);
});

test('[pr258] concurrent drawer refresh (rev 3, score 95) beats slower row refresh (rev 2, score 78)', async (t) => {
  const base = {
    ...makeAttempt(4001, 'F05', 60, '2026-12-28T01:00:00Z', 100),
    updatedAt: '2026-12-28T01:00:00Z',
  };
  const slowRow = deferred();
  const fastDrawerInitial = deferred();
  const fastDrawerRefresh = deferred();
  let attemptCalls = 0;
  const f = await submitFixture(t, {
    query: async (input) => {
      if (input.action === 'my_attempts') return { ok: true, items: [base] };
      if (input.action === 'attempt') {
        attemptCalls += 1;
        if (attemptCalls === 1) return slowRow.promise;
        if (attemptCalls === 2) return fastDrawerInitial.promise;
        return fastDrawerRefresh.promise;
      }
      return { ok: true };
    },
  });
  const page = renderWithEffects(f, f.page);
  t.after(() => page.unmount());
  f.btn(page.update(), '提交记录与评分').props.onClick();
  page.update();
  await settle();

  const paneView = renderWithEffects(f, f.component(page.update(), 'ScoringPane'));
  t.after(() => paneView.unmount());
  let paneTree = paneView.update();

  // 1. Trigger slower row refresh first (will later return rev 2, score 78).
  const rowRefreshBtn = f.find(paneTree, (n) => n.props?.['data-action'] === 'row-refresh');
  const rowPromise = rowRefreshBtn.props.onClick({ stopPropagation() {} });
  await settle();

  // 2. Open Scorecard drawer and trigger drawer refresh (returns rev 3, score 95).
  f.find(paneTree, (n) => n.type === 'tr' && text(n).includes('#4001')).props.onClick({ target: { closest: () => null } });
  paneTree = paneView.update(f.component(page.update(), 'ScoringPane').props);
  const cardView = renderWithEffects(f, f.component(paneTree, 'Scorecard'));
  t.after(() => cardView.unmount());
  cardView.update();
  fastDrawerInitial.resolve(base);
  await settle();
  const cardTree = cardView.update();
  const cardRefreshBtn = f.find(cardTree, (n) => String(n.props?.className).includes('pg-score-refresh'));
  const drawerPromise = cardRefreshBtn.props.onClick();
  fastDrawerRefresh.resolve({
    ...base,
    updatedAt: '2026-12-28T03:00:00Z',
    scoringState: { state: 'final', displayScore: 95, scoreMax: 100, scoreIsFinal: true },
  });
  await drawerPromise;
  await settle();
  paneTree = paneView.update();
  assert.match(text(paneTree), /95/, 'drawer refresh updates row score to 95');

  // 3. Now slower row refresh finishes with older rev 2 (score 78) — must NOT overwrite 95.
  slowRow.resolve({
    ...base,
    updatedAt: '2026-12-28T02:00:00Z',
    scoringState: { state: 'final', displayScore: 78, scoreMax: 100, scoreIsFinal: true },
  });
  await rowPromise;
  await settle();
  paneTree = paneView.update();
  assert.match(text(paneTree), /95/, 'newer score 95 is preserved');
  assert.doesNotMatch(text(paneTree), /\b78\b/, 'older concurrent row refresh never rolls back newer score');
});

test('[pr258] row refresh preserves scoreMax on equal-revision response without scoreMax', async (t) => {
  const base = {
    ...makeAttempt(4101, 'F05', 68.5, '2026-12-28T03:00:00Z', 100),
    updatedAt: '2026-12-28T03:00:00Z',
  };
  const f = await submitFixture(t, {
    query: async (input) => {
      if (input.action === 'my_attempts') return { ok: true, items: [base] };
      if (input.action === 'attempt') {
        return {
          ...base,
          scoringState: { state: 'final', displayScore: 68.5, scoreIsFinal: true },
        };
      }
      return { ok: true };
    },
  });
  const page = renderWithEffects(f, f.page);
  t.after(() => page.unmount());
  f.btn(page.update(), '提交记录与评分').props.onClick();
  page.update();
  await settle();

  const paneView = renderWithEffects(f, f.component(page.update(), 'ScoringPane'));
  t.after(() => paneView.unmount());
  let paneTree = paneView.update();
  assert.match(text(paneTree), /68\.5\s*\/\s*100/);

  await f.find(paneTree, (n) => n.props?.['data-action'] === 'row-refresh').props.onClick({ stopPropagation() {} });
  await settle();
  paneTree = paneView.update();
  assert.match(text(paneTree), /68\.5\s*\/\s*100/, 'equal-revision row refresh preserves scoreMax');
});

test('[pr258] aborted row refresh clears disabled state after scope deactivation and reactivation', async (t) => {
  const base = makeAttempt(4201, 'F05', 68.5, '2026-12-28T03:00:00Z', 100);
  const pending = deferred();
  const f = await submitFixture(t, {
    query: async (input) => {
      if (input.action === 'my_attempts') return { ok: true, items: [base] };
      if (input.action === 'attempt') return pending.promise;
      return { ok: true };
    },
  });
  const page = renderWithEffects(f, f.page);
  t.after(() => page.unmount());
  f.btn(page.update(), '提交记录与评分').props.onClick();
  page.update();
  await settle();

  const initialProps = f.component(page.update(), 'ScoringPane').props;
  const paneView = renderWithEffects(f, f.component(page.update(), 'ScoringPane'));
  t.after(() => paneView.unmount());
  let paneTree = paneView.update(initialProps);

  const rowRefresh = () => f.find(paneTree, (n) => n.props?.['data-action'] === 'row-refresh');
  const inflight = rowRefresh().props.onClick({ stopPropagation() {} });
  paneTree = paneView.update(initialProps);
  assert.equal(rowRefresh().props.disabled, true, 'row refresh button disables while in flight');

  // Deactivate then reactivate ScoringPane (changes scope while old request is still pending/aborted).
  paneTree = paneView.update({ ...initialProps, active: false });
  paneTree = paneView.update({ ...initialProps, active: true });
  assert.equal(rowRefresh().props.disabled, false, 'row refresh button is re-enabled on new scope');
  assert.equal(rowRefresh().props['data-busy'], undefined);

  pending.resolve(base);
  await inflight;
  await settle();
});

test('[pr258] lifted ShareCardModal reflects fresher detail score/loading, auto-closes when non-final or challenge changes', async (t) => {
  const f05 = {
    ...makeAttempt(5001, 'F05', 67.5, '2026-12-28T01:00:00Z', 100),
    updatedAt: '2026-12-28T01:00:00Z',
  };
  const f02 = makeAttempt(5002, 'F02', 50, '2026-12-27T01:00:00Z', 100);
  const detailLoad = deferred();
  const detailRefresh = deferred();
  let attemptCalls = 0;
  const f = await submitFixture(t, {
    query: async (input) => {
      if (input.action === 'my_attempts') return { ok: true, items: [f05, f02] };
      if (input.action === 'challenge_leaderboard') return { ok: true, challengeId: input.challengeId, topScore: 90, sampleCount: 5 };
      if (input.action === 'attempt') {
        attemptCalls += 1;
        return attemptCalls === 1 ? detailLoad.promise : detailRefresh.promise;
      }
      return { ok: true };
    },
  });
  const page = renderWithEffects(f, f.page);
  t.after(() => page.unmount());
  f.btn(page.update(), '提交记录与评分').props.onClick();
  page.update();
  await settle();

  const paneView = renderWithEffects(f, f.component(page.update(), 'ScoringPane'));
  t.after(() => paneView.unmount());
  paneView.update();
  await settle();
  let paneTree = paneView.update();

  // Open Scorecard drawer on #5001 and mount Scorecard while detail is still loading.
  f.find(paneTree, (n) => n.type === 'tr' && text(n).includes('#5001')).props.onClick({ target: { closest: () => null } });
  paneTree = paneView.update(f.component(page.update(), 'ScoringPane').props);
  const cardView = renderWithEffects(f, f.component(paneTree, 'Scorecard'));
  t.after(() => cardView.unmount());
  let cardTree = cardView.update();

  // Click Share while detail fetch is still pending -> modal shows loading: true.
  f.find(cardTree, (n) => n.props?.['data-action'] === 'share-result').props.onClick();
  paneTree = paneView.update();
  let modal = f.component(paneTree, 'ShareCardModal');
  assert.ok(modal, 'lifted ShareCardModal opens');
  assert.equal(modal.props.loading, true, 'lifted ShareCardModal reflects Scorecard detail loading');

  // Resolve detail with fresher score 82.5 -> modal updates to 82.5 and loading: false.
  detailLoad.resolve({
    ...f05,
    updatedAt: '2026-12-28T02:00:00Z',
    scoringState: { state: 'final', displayScore: 82.5, scoreMax: 100, scoreIsFinal: true },
  });
  await settle();
  cardTree = cardView.update(f.component(paneTree, 'Scorecard').props);
  paneTree = paneView.update();
  modal = f.component(paneTree, 'ShareCardModal');
  assert.ok(modal);
  assert.equal(modal.props.loading, false, 'loading clears once detail and leaderboard settle');
  assert.match(modal.props.summaryText, /82\.5/, 'lifted ShareCardModal reflects fresher Scorecard detail score');

  // Refresh Scorecard with a newer non-final/failed revision -> lifted ShareCardModal auto-closes.
  const refreshPromise = f.find(cardTree, (n) => String(n.props?.className).includes('pg-score-refresh')).props.onClick();
  detailRefresh.resolve({
    ...f05,
    status: 'failed',
    updatedAt: '2026-12-28T03:00:00Z',
    scoringState: { state: 'failed', scoreIsFinal: false },
  });
  await refreshPromise;
  await settle();
  cardView.update(f.component(paneView.update(), 'Scorecard').props);
  paneTree = paneView.update();
  assert.equal(f.component(paneTree, 'ShareCardModal'), undefined, 'lifted ShareCardModal auto-closes when finalScore is no longer finite');

  // Re-open row Share on F02, then switch focused challenge back to F05 -> modal auto-closes without mixing challenges.
  const leftItems = findAll(paneTree, (n) => n.props?.className === 'pg-history-item');
  leftItems.find((item) => text(item).includes('F02')).props.onClick({ currentTarget: null });
  paneTree = paneView.update(f.component(page.update(), 'ScoringPane').props);
  f.find(paneTree, (n) => n.props?.['data-action'] === 'row-share').props.onClick({ stopPropagation() {} });
  paneTree = paneView.update(f.component(page.update(), 'ScoringPane').props);
  assert.ok(f.component(paneTree, 'ShareCardModal'), 'row Share opens for F02');

  const updatedLeftItems = findAll(paneTree, (n) => n.props?.className === 'pg-history-item');
  updatedLeftItems.find((item) => text(item).includes('F05')).props.onClick({ currentTarget: null });
  paneTree = paneView.update(f.component(page.update(), 'ScoringPane').props);
  assert.equal(f.component(paneTree, 'ShareCardModal'), undefined, 'lifted ShareCardModal auto-closes when focused challenge changes');
});

test('[pr258] dismissed drawer stays closed across tab remount and handles Escape/focus lifecycle', async (t) => {
  const items = [makeAttempt(6001, 'F05', 75, '2026-12-28T03:00:00Z', 100)];
  let selectSignals = 0;
  const f = await submitFixture(t, {
    query: async (input) => {
      if (input.action === 'my_attempts') return { ok: true, items };
      return { ok: true };
    },
  });
  const basePageProps = { ...f.page.props, onSelectSubmission: () => { selectSignals += 1; } };
  const page = renderWithEffects(f, { ...f.page, props: basePageProps });
  t.after(() => page.unmount());
  f.btn(page.update(basePageProps), '提交记录与评分').props.onClick();
  page.update(basePageProps);
  await settle();

  // Set up minimal fake document to exercise useDrawerFocus (opener, title focus, Escape, restore).
  const listeners = new Set();
  const prevDoc = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const opener = { isConnected: true, focused: 0, focus() { this.focused += 1; globalThis.document.activeElement = this; } };
  const headingNode = { isConnected: true, focused: 0, focus() { this.focused += 1; globalThis.document.activeElement = this; } };
  const dialogNode = { contains: (node) => node === headingNode || node === dialogNode, querySelectorAll: () => [] };
  globalThis.document = {
    body: { isConnected: true },
    activeElement: opener,
    addEventListener: (type, fn) => { if (type === 'keydown') listeners.add(fn); },
    removeEventListener: (type, fn) => { if (type === 'keydown') listeners.delete(fn); },
  };
  t.after(() => {
    if (prevDoc) Object.defineProperty(globalThis, 'document', prevDoc);
    else delete globalThis.document;
  });

  const paneView = renderWithEffects(f, f.component(page.update(basePageProps), 'ScoringPane'));
  let paneTree = paneView.update(f.component(page.update(basePageProps), 'ScoringPane').props);

  // Open drawer on already-selected default row #6001.
  f.find(paneTree, (n) => n.type === 'tr' && text(n).includes('#6001')).props.onClick({ target: { closest: () => null } });
  paneTree = paneView.update(f.component(page.update(basePageProps), 'ScoringPane').props);
  const drawerEl = f.component(paneTree, 'ScorecardDrawer');
  assert.ok(drawerEl, 'ScorecardDrawer mounts for selected row');

  // Mount ScorecardDrawer with commit refs wired so focus.dialog and focus.title attach before effects run.
  f.setCommitRefs((tree) => {
    const dialog = f.find(tree, (n) => n.props?.className === 'pg-history-drawer');
    if (dialog) dialog.props.ref?.(dialogNode);
  });
  t.after(() => f.setCommitRefs(null));
  f.component(paneTree, 'Scorecard').props.headingRef(headingNode);
  const drawerView = renderWithEffects(f, drawerEl);
  drawerView.update();
  assert.equal(headingNode.focused, 1, 'mounting ScorecardDrawer moves focus to Scorecard heading');

  // Escape dismisses drawer via unified closeDrawer, calls onSelectSubmission, restores focus to opener, and persists openDrawer: false.
  const beforeSignals = selectSignals;
  const beforeOpenerFocus = opener.focused;
  for (const fn of [...listeners]) {
    fn({ key: 'Escape', defaultPrevented: false, target: headingNode });
  }
  assert.equal(selectSignals, beforeSignals + 1, 'Escape dismissal invokes onSelectSubmission');
  assert.ok(opener.focused > beforeOpenerFocus, 'closing ScorecardDrawer restores focus to opener');
  drawerView.unmount();
  paneTree = paneView.update(f.component(page.update(basePageProps), 'ScoringPane').props);
  assert.equal(f.component(paneTree, 'ScorecardDrawer'), undefined, 'Escape closes ScorecardDrawer');

  // Switch away to Tasks tab (unmounts ScoringPane) and back to Scores tab (remounts ScoringPane).
  paneView.unmount();
  f.find(page.update(basePageProps), (n) => n.type === 'button' && text(n).includes('参赛任务')).props.onClick();
  page.update(basePageProps);
  f.btn(page.update(basePageProps), '提交记录与评分').props.onClick();
  const remountedProps = f.component(page.update(basePageProps), 'ScoringPane').props;
  assert.equal(remountedProps.pickedOpenDrawer, false, 'SubmitPage persists pickedOpenDrawer: false after dismissal');
  const remountedPane = renderWithEffects(f, { type: f.component(page.update(basePageProps), 'ScoringPane').type, props: remountedProps });
  t.after(() => remountedPane.unmount());
  assert.equal(f.component(remountedPane.update(remountedProps), 'ScorecardDrawer'), undefined, 'dismissed drawer stays closed after tab switch remount');
});

test('[pr258] CSS prevents By-submission Scorecard flex clipping and disables row-refresh spin under reduced motion', () => {
  assert.match(submitCss, /\.pg-history-panel-submission > \.pg-submit-scorecard \{ flex:none; \}/);
  assert.match(submitCss, /@media\(prefers-reduced-motion:reduce\) \{ \.pg-button\.pg-score-refresh\[data-busy=true\] svg \{ animation:none; \} \}/);
});

// React-like connected-tree harness that renders parent + child components together, attaches
// DOM refs before layout effects, flushes useLayoutEffect/useEffect lifecycles, and throws
// "Maximum update depth exceeded" if synchronous state updates loop without converging.
function mountConnectedTree(t, f, rootElement, names = ['SubmitPage', 'ScoringPane', 'ScorecardDrawer', 'Scorecard', 'ScoreOptimizationCard', 'ScoreTrail']) {
  const mounted = new Map();
  const domBySlot = new Map();
  const focusedLog = [];
  const sameDeps = (a, b) => Boolean(a && b) && a.length === b.length && a.every((dep, i) => Object.is(dep, b[i]));
  const attachRef = (ref, value) => {
    if (typeof ref === 'function') ref(value);
    else if (ref && typeof ref === 'object' && 'current' in ref) ref.current = value;
  };
  const makeDomNode = (node) => {
    const dom = {
      tagName: String(node.type || '').toUpperCase(),
      className: node.props?.className || '',
      type: node.props?.type,
      ariaLabel: node.props?.['aria-label'] || '',
      text: text(node).trim(),
      isConnected: true,
      focused: 0,
      focus() {
        this.focused += 1;
        focusedLog.push(this);
        if (globalThis.document) globalThis.document.activeElement = this;
      },
      contains: () => false,
      querySelectorAll: () => [],
      querySelector: () => null,
    };
    return dom;
  };
  let activeIdentity = '';
  f.setCommitRefs((shallowTree) => {
    const prevSlots = mounted.get(activeIdentity)?.domSlots || new Map();
    const nextSlots = new Map();
    const visit = (node, slotPath) => {
      if (!node || typeof node !== 'object') return;
      if (Array.isArray(node)) {
        node.forEach((child, index) => visit(child, `${slotPath}/${child?.props?.key ?? index}`));
        return;
      }
      if (typeof node.type === 'function') return;
      if (node.props?.ref) {
        const key = `${activeIdentity}|${slotPath}|${String(node.type)}|${node.props.className || ''}`;
        const dom = prevSlots.get(key)?.dom || domBySlot.get(key) || makeDomNode(node);
        dom.className = node.props.className || '';
        dom.ariaLabel = node.props['aria-label'] || '';
        dom.text = text(node).trim();
        dom.isConnected = true;
        domBySlot.set(key, dom);
        nextSlots.set(key, { ref: node.props.ref, dom });
        attachRef(node.props.ref, dom);
      }
      visit(node.props?.children, slotPath);
    };
    visit(shallowTree, 'dom');
    for (const [key, entry] of prevSlots) {
      if (!nextSlots.has(key)) {
        entry.dom.isConnected = false;
        attachRef(entry.ref, null);
      }
    }
    const record = mounted.get(activeIdentity);
    if (record) record.domSlots = nextSlots;
  });
  let currentProps = rootElement.props;
  let lastTree;
  const unmountIdentity = (identity) => {
    const record = mounted.get(identity);
    if (!record) return;
    for (const slot of record.effects) slot?.cleanup?.();
    for (const entry of record.domSlots.values()) {
      entry.dom.isConnected = false;
      attachRef(entry.ref, null);
    }
    f.unmount(identity);
    mounted.delete(identity);
  };
  const flush = (nextProps) => {
    if (nextProps !== undefined) currentProps = nextProps;
    const MAX_SYNC_DEPTH = 25;
    let passes = 0;
    while (true) {
      passes += 1;
      if (passes > MAX_SYNC_DEPTH) {
        throw new Error('Maximum update depth exceeded');
      }
      const writesBefore = f.stateWrites.length;
      const seen = new Set();
      const collectedEffects = [];
      const renderTree = (node, path) => {
        if (!node || typeof node !== 'object') return node;
        if (Array.isArray(node)) return node.map((child, index) => renderTree(child, `${path}/${child?.props?.key ?? index}`));
        if (typeof node.type === 'function' && names.includes(node.type.name)) {
          const identity = `${path}/${node.type.name}:${node.props?.key ?? ''}`;
          seen.add(identity);
          if (!mounted.has(identity)) mounted.set(identity, { effects: [], domSlots: new Map() });
          f.effects.length = 0;
          activeIdentity = identity;
          const rendered = f.render(node.type, node.props, identity);
          const ownEffects = f.effects.splice(0);
          const expanded = renderTree(rendered, identity);
          // Child passive effects queue before parent passive effects, matching React.
          collectedEffects.push({ identity, ownEffects });
          return { ...node, __expanded: expanded, props: { ...node.props, children: [expanded] } };
        }
        return { ...node, props: { ...node.props, children: renderTree(node.props?.children ?? [], path) } };
      };
      lastTree = renderTree({ ...rootElement, props: currentProps }, 'root');
      for (const identity of [...mounted.keys()]) {
        if (!seen.has(identity)) unmountIdentity(identity);
      }
      if (f.stateWrites.length > writesBefore) continue;
      const writesBeforeEffects = f.stateWrites.length;
      for (const { identity, ownEffects } of collectedEffects) {
        const record = mounted.get(identity);
        if (!record) continue;
        record.effects = ownEffects.map((effect, index) => {
          const previous = record.effects[index];
          if (previous && sameDeps(previous.deps, effect.deps)) return previous;
          previous?.cleanup?.();
          return { deps: effect.deps, cleanup: effect() };
        });
      }
      if (f.stateWrites.length > writesBeforeEffects) continue;
      return { tree: lastTree, passes };
    }
  };
  const unmount = () => {
    for (const identity of [...mounted.keys()].reverse()) unmountIdentity(identity);
    f.setCommitRefs(null);
  };
  t.after(unmount);
  return { flush, unmount, focusedLog, tree: () => lastTree };
}

test('[pr258] connected tree: opening Share from drawer or inline never loops, deduplicates pending leaderboard reads, and shares SOTA for off-page & detail-only finals', async (t) => {
  const onPageScored = makeAttempt(7001, 'F05', 68.5, '2026-12-28T03:00:00Z', 100);
  const offPageFinal = makeAttempt(7002, 'F09', 77.25, '2026-12-10T03:00:00Z', 100);
  const evaluatingItem = {
    id: 7003,
    challengeId: 'F11',
    challengeTitle: 'F11',
    challengeTitleZh: 'F11',
    createdAt: '2026-12-28T02:00:00Z',
    status: 'evaluating',
    scoringState: { state: 'evaluating', scoreIsFinal: false },
  };
  const boardGates = { F05: deferred(), F09: deferred(), F11: deferred() };
  const detailGates = { 7001: deferred(), 7002: deferred(), 7003: deferred() };
  const boardCalls = [];
  const f = await submitFixture(t, {
    query: async (input) => {
      if (input.action === 'my_attempts') return { ok: true, items: [onPageScored, evaluatingItem], nextCursor: 'c2' };
      if (input.action === 'challenge_leaderboard') {
        boardCalls.push(input.challengeId);
        return boardGates[input.challengeId].promise;
      }
      if (input.action === 'attempt') {
        return detailGates[input.attemptId].promise;
      }
      return { ok: true };
    },
  });

  const mounted = mountConnectedTree(t, f, f.page);
  let { tree } = mounted.flush();

  // Switch to Scores tab: SubmitPage loads history, then ScoringPane starts a single pending leaderboard request for F05.
  f.btn(tree, '提交记录与评分').props.onClick();
  ({ tree } = mounted.flush());
  await settle();
  ({ tree } = mounted.flush());
  await settle();
  assert.deepEqual(boardCalls, ['F05'], 'ScoringPane issues exactly one pending leaderboard request for F05');

  // 1. Open Scorecard drawer while F05 leaderboard is STILL pending -> must NOT issue a duplicate leaderboard request.
  const f05Row = f.find(tree, (n) => n.type === 'tr' && text(n).includes('#7001'));
  f05Row.props.onClick({ target: { closest: () => null } });
  ({ tree } = mounted.flush());
  await settle();
  assert.deepEqual(boardCalls, ['F05'], 'opening Scorecard drawer while leaderboard is pending never fires a duplicate request');

  // Resolve detail & leaderboard for F05, then click Share inside the drawer -> must converge without an infinite render loop.
  detailGates[7001].resolve({
    ...onPageScored,
    updatedAt: '2026-12-28T03:05:00Z',
    scoringDetails: { summary: 'F05 rubric passed' },
  });
  boardGates.F05.resolve({ ok: true, challengeId: 'F05', topScore: 88.5, sampleCount: 12 });
  await settle();
  ({ tree } = mounted.flush());
  const drawerShareBtn = f.find(tree, (n) => n.props?.['data-action'] === 'share-result');
  assert.ok(drawerShareBtn);
  drawerShareBtn.props.onClick();
  const drawerShareFlush = mounted.flush();
  tree = drawerShareFlush.tree;
  assert.ok(drawerShareFlush.passes <= 5, `drawer Share converged cleanly in ${drawerShareFlush.passes} pass(es)`);
  const drawerModal = f.component(tree, 'ShareCardModal');
  assert.ok(drawerModal, 'lifted ShareCardModal renders from drawer Share');
  assert.match(drawerModal.props.summaryText, /68\.5/);
  assert.match(drawerModal.props.summaryText, /距公开榜首差 20/);
  assert.match(drawerModal.props.renderKey, /88\.5/);
  assert.equal(drawerModal.props.loading, false);
  drawerModal.props.onClose();
  ({ tree } = mounted.flush());

  // 2. Switch to By-submission inline Scorecard and click Share -> must also converge with zero loop and no extra leaderboard call.
  f.btn(tree, '按提交').props.onClick();
  ({ tree } = mounted.flush());
  assert.equal(f.component(tree, 'ScorecardDrawer'), undefined);
  assert.deepEqual(boardCalls, ['F05'], 'switching to inline By-submission reuses the single F05 leaderboard');
  const inlineShareBtn = f.find(tree, (n) => n.props?.['data-action'] === 'share-result');
  assert.ok(inlineShareBtn);
  inlineShareBtn.props.onClick();
  const inlineShareFlush = mounted.flush();
  tree = inlineShareFlush.tree;
  assert.ok(inlineShareFlush.passes <= 5, `inline Share converged cleanly in ${inlineShareFlush.passes} pass(es)`);
  const inlineModal = f.component(tree, 'ShareCardModal');
  assert.ok(inlineModal, 'lifted ShareCardModal renders from inline Share');
  assert.match(inlineModal.props.summaryText, /距公开榜首差 20/);
  assert.match(inlineModal.props.renderKey, /88\.5/);
  inlineModal.props.onClose();
  ({ tree } = mounted.flush());

  // 3. Detail-only final attempt (F11 starts evaluating in history, detail returns final 84):
  // zero leaderboard calls while evaluating, exactly one once detail resolves to final, and lifted Share gets SOTA 96.
  f.btn(tree, '按赛题').props.onClick();
  ({ tree } = mounted.flush());
  const f11Item = findAll(tree, (n) => n.props?.className === 'pg-history-item').find((n) => text(n).includes('F11'));
  f11Item.props.onClick({ currentTarget: null });
  ({ tree } = mounted.flush());
  const f11Row = f.find(tree, (n) => n.type === 'tr' && text(n).includes('#7003'));
  f11Row.props.onClick({ target: { closest: () => null } });
  ({ tree } = mounted.flush());
  assert.deepEqual(boardCalls, ['F05'], 'unscored F11 does not fetch leaderboard before detail confirms a final score');

  detailGates[7003].resolve({
    ...evaluatingItem,
    status: 'final',
    updatedAt: '2026-12-28T04:10:00Z',
    scoringState: { state: 'final', displayScore: 84, scoreMax: 100, scoreIsFinal: true },
  });
  await settle();
  ({ tree } = mounted.flush());
  await settle();
  assert.deepEqual(boardCalls, ['F05', 'F11'], 'detail-only final triggers exactly one shared leaderboard request');

  // Open Share while F11 leaderboard is still pending -> loading is true, then settles with SOTA 96.
  f.find(tree, (n) => n.props?.['data-action'] === 'share-result').props.onClick();
  ({ tree } = mounted.flush());
  let f11Modal = f.component(tree, 'ShareCardModal');
  assert.ok(f11Modal);
  assert.equal(f11Modal.props.loading, true, 'lifted Share waits while shared detail-only leaderboard is pending');
  boardGates.F11.resolve({ ok: true, challengeId: 'F11', topScore: 96, sampleCount: 7 });
  await settle();
  ({ tree } = mounted.flush());
  f11Modal = f.component(tree, 'ShareCardModal');
  assert.equal(f11Modal.props.loading, false);
  assert.match(f11Modal.props.summaryText, /84/);
  assert.match(f11Modal.props.summaryText, /距公开榜首差 12/, 'lifted Share receives SOTA for detail-only final');
  assert.match(f11Modal.props.renderKey, /96/);
  assert.deepEqual(boardCalls, ['F05', 'F11'], 'no duplicate F11 leaderboard calls');
  f11Modal.props.onClose();
  ({ tree } = mounted.flush());

  // 4. Off-page final attempt via Starfield (F09 is absent from loaded history.items):
  // ScoringPane fetches F09 leaderboard once and supplies SOTA 92.5 to both Scorecard and lifted Share.
  f.find(tree, (n) => n.props?.['data-submit-tab'] === 'starfield').props.onClick();
  ({ tree } = mounted.flush());
  f.component(tree, 'StarfieldView').props.onOpenSubmissions('F09', offPageFinal);
  ({ tree } = mounted.flush());
  await settle();
  assert.deepEqual(boardCalls, ['F05', 'F11', 'F09'], 'off-page final triggers exactly one shared leaderboard request');
  detailGates[7002].resolve(offPageFinal);
  boardGates.F09.resolve({ ok: true, challengeId: 'F09', topScore: 92.5, sampleCount: 9 });
  await settle();
  ({ tree } = mounted.flush());
  f.find(tree, (n) => n.props?.['data-action'] === 'share-result').props.onClick();
  ({ tree } = mounted.flush());
  const f09Modal = f.component(tree, 'ShareCardModal');
  assert.ok(f09Modal);
  assert.equal(f09Modal.props.loading, false);
  assert.match(f09Modal.props.summaryText, /77\.25/);
  assert.match(f09Modal.props.summaryText, /距公开榜首差 15\.25/, 'lifted Share receives SOTA for off-page final');
  assert.match(f09Modal.props.renderKey, /92\.5/);
  assert.deepEqual(boardCalls, ['F05', 'F11', 'F09'], 'off-page final never duplicates leaderboard calls');
});

test('[pr258] connected tree: mobile direct-entry Back restores focus to matching list item, first item, or search input', async (t) => {
  const f05 = makeAttempt(8001, 'F05', 74, '2026-12-28T03:00:00Z', 100);
  const f02 = makeAttempt(8002, 'F02', 66, '2026-12-27T03:00:00Z', 100);
  const offPage = makeAttempt(8003, 'F99', 81, '2026-12-20T03:00:00Z', 100);

  // Case 1: direct entry where matching item is in the list -> Back focuses matching .pg-history-item.
  {
    const f = await submitFixture(t, {
      query: async (input) => {
        if (input.action === 'my_attempts') return { ok: true, items: [f02, f05] };
        if (input.action === 'attempt') return f05;
        return { ok: true };
      },
    });
    const destProps = { ...f.page.props, destination: { challengeId: '', attempt: f05 }, resolution: { kind: 'bound' } };
    const mounted = mountConnectedTree(t, f, { ...f.page, props: destProps });
    mounted.flush();
    await settle();
    let { tree } = mounted.flush();
    mounted.focusedLog.length = 0;
    const backBtn = f.find(tree, (n) => String(n.props?.className).includes('pg-history-back'));
    assert.ok(backBtn);
    backBtn.props.onClick();
    ({ tree } = mounted.flush());
    const lastFocused = mounted.focusedLog.at(-1);
    assert.ok(lastFocused, 'Back focuses a valid list target on direct entry');
    assert.equal(lastFocused.className, 'pg-history-item');
    assert.match(lastFocused.text, /F05/, 'focuses the matching challenge list item');
  }

  // Case 2: direct entry with off-page attempt -> Back falls back to the first visible .pg-history-item.
  {
    const f = await submitFixture(t, {
      query: async (input) => {
        if (input.action === 'my_attempts') return { ok: true, items: [f02] };
        if (input.action === 'attempt') return offPage;
        return { ok: true };
      },
    });
    const destProps = { ...f.page.props, destination: { challengeId: '', attempt: offPage }, resolution: { kind: 'bound' } };
    const mounted = mountConnectedTree(t, f, { ...f.page, props: destProps });
    mounted.flush();
    await settle();
    let { tree } = mounted.flush();
    mounted.focusedLog.length = 0;
    f.find(tree, (n) => String(n.props?.className).includes('pg-history-back')).props.onClick();
    ({ tree } = mounted.flush());
    const lastFocused = mounted.focusedLog.at(-1);
    assert.ok(lastFocused);
    assert.equal(lastFocused.className, 'pg-history-item');
    assert.match(lastFocused.text, /F02/, 'falls back to first list item when off-page item is absent');
  }

  // Case 3: direct entry with empty list -> Back falls back to the list search input.
  {
    const f = await submitFixture(t, {
      query: async (input) => {
        if (input.action === 'my_attempts') return { ok: true, items: [] };
        if (input.action === 'attempt') return offPage;
        return { ok: true };
      },
    });
    const destProps = { ...f.page.props, destination: { challengeId: 'F99', attempt: offPage }, resolution: { kind: 'bound' } };
    const mounted = mountConnectedTree(t, f, { ...f.page, props: destProps });
    mounted.flush();
    await settle();
    let { tree } = mounted.flush();
    mounted.focusedLog.length = 0;
    f.find(tree, (n) => String(n.props?.className).includes('pg-history-back')).props.onClick();
    ({ tree } = mounted.flush());
    const lastFocused = mounted.focusedLog.at(-1);
    assert.ok(lastFocused);
    assert.equal(lastFocused.tagName, 'INPUT');
    assert.equal(lastFocused.type, 'search', 'falls back to search input when list has no items');
  }
});

test('[R05][B05][B06] shared buildScoreHistoryFromAttempts merges fresher scores, filters other challenges, respects partial flag, and resolves completeness safely', () => {
  const attempts = [
    { ...makeAttempt(101, 'F05', 50, '2026-12-20T08:00:00Z', 100), updatedAt: '2026-12-20T08:00:00Z' },
    { ...makeAttempt(102, 'F05', 60, '2026-12-22T08:00:00Z', 100), updatedAt: '2026-12-22T08:00:00Z' },
    { ...makeAttempt(102, 'F05', 65, '2026-12-22T08:00:00Z', 100), updatedAt: '2026-12-22T09:00:00Z' },
    makeAttempt(999, 'OTHER', 99, '2026-12-23T08:00:00Z', 100),
    { id: 103, challengeId: 'F05', status: 'evaluating', score: 0, scoringState: { state: 'evaluating', scoreIsFinal: false }, createdAt: '2026-12-24T08:00:00Z' },
  ];

  // Without currentAttempt: deduplicates #102 by latest revision (65), skips unscored #103, keeps all challenges.
  const withoutCurrent = buildScoreHistoryFromAttempts(attempts);
  assert.deepEqual(
    withoutCurrent.map((pt) => [pt.id, pt.score, pt.label]),
    [[101, 50, 'R1'], [102, 65, 'R2'], [999, 99, 'R3']],
  );

  // With refreshed higher-score currentAttempt (#102 -> 88.5): filters out OTHER, updates #102 in place and keeps date.
  const refreshed = {
    ...makeAttempt(102, 'F05', 88.5, undefined, 100),
    updatedAt: '2026-12-25T10:00:00Z',
  };
  const merged = buildScoreHistoryFromAttempts(attempts, refreshed);
  assert.deepEqual(
    merged.map((pt) => [pt.id, pt.score, pt.label, pt.date]),
    [
      [101, 50, 'R1', '12.20'],
      [102, 88.5, 'R2', '12.22'],
    ],
  );

  // Partial history omits fabricated R1..Rn round labels.
  const partialMerged = buildScoreHistoryFromAttempts(attempts, refreshed, { partial: true });
  assert.deepEqual(
    partialMerged.map((pt) => [pt.id, pt.score, pt.label, pt.date]),
    [
      [101, 50, '', '12.20'],
      [102, 88.5, '', '12.22'],
    ],
  );

  // [P2] Reference-only raw attempts lacking status and scoringState must never be plotted as verified points.
  const rawReferenceOnly = {
    id: 105,
    challengeId: 'F05',
    score: 91.5,
    createdAt: '2026-12-24T08:00:00Z',
  };
  const rawBareScore = { id: 106, score: 99 };
  const withRawUnverified = buildScoreHistoryFromAttempts([...attempts, rawReferenceOnly, rawBareScore], refreshed);
  assert.deepEqual(
    withRawUnverified.map((pt) => [pt.id, pt.score]),
    [[101, 50], [102, 88.5]],
    'raw attempts with numeric score lacking status and scoringState are excluded',
  );
  const currentReferenceOnly = buildScoreHistoryFromAttempts(attempts, rawReferenceOnly);
  assert.deepEqual(
    currentReferenceOnly.map((pt) => [pt.id, pt.score]),
    [[101, 50], [102, 65]],
    'reference-only currentAttempt lacking status and scoringState is never plotted as a verified point',
  );

  // Completeness resolver: explicit partial/incomplete wins, explicit complete enables complete wording, omitted defaults to unknown.
  assert.equal(resolveScoreHistoryCompleteness(), 'unknown');
  assert.equal(resolveScoreHistoryCompleteness({ scoreHistoryPartial: true }), 'partial');
  assert.equal(resolveScoreHistoryCompleteness({ historyComplete: false }), 'partial');
  assert.equal(resolveScoreHistoryCompleteness({ scoreHistoryPartial: false, historyComplete: false }), 'partial');
  assert.equal(resolveScoreHistoryCompleteness({ scoreHistoryPartial: false }), 'complete');
  assert.equal(resolveScoreHistoryCompleteness({ historyComplete: true }), 'complete');

  // [dual-share] upToCurrent truncates chronologically at currentAttempt (by timestamp, then numeric id) and preserves slot for undated refresh.
  const fourRounds = [
    makeAttempt(183249, 'F02', 56.76, '2026-12-26T04:00:00Z', 100),
    makeAttempt(185520, 'F02', 60.67, '2026-12-27T04:00:00Z', 100),
    makeAttempt(185535, 'F02', 59.84, '2026-12-27T04:00:00Z', 100),
    makeAttempt(185540, 'F02', 60.46, '2026-12-28T04:00:00Z', 100),
  ];
  assert.deepEqual(
    buildScoreHistoryFromAttempts(fourRounds, fourRounds[0], { upToCurrent: true }).map((pt) => [pt.id, pt.score]),
    [[183249, 56.76]],
    'Round 1 with upToCurrent excludes future rounds 2-4',
  );
  assert.deepEqual(
    buildScoreHistoryFromAttempts(fourRounds, fourRounds[1], { upToCurrent: true }).map((pt) => [pt.id, pt.score]),
    [[183249, 56.76], [185520, 60.67]],
    'same-timestamp tie-breaker stops at numeric attempt id 185520 before 185535',
  );
  const undatedRefreshR1 = {
    ...makeAttempt(183249, 'F02', 57.25, undefined, 100),
    updatedAt: '2026-12-29T01:00:00Z',
  };
  assert.deepEqual(
    buildScoreHistoryFromAttempts(fourRounds, undatedRefreshR1, { upToCurrent: true }).map((pt) => [pt.id, pt.score, pt.date]),
    [[183249, 57.25, '12.26']],
    'undated refreshed Round 1 retains its original chronological slot and truncates future rounds',
  );
});

test('[S1] paginated scoringTotals.attention decrements in place when a newer queued row refreshes to scored and supersedes an earlier missing row', async (t) => {
  const queuedNewer = {
    id: 9002,
    challengeId: 'F05',
    challengeTitle: 'F05',
    challengeTitleZh: 'F05',
    createdAt: '2026-12-28T03:00:00Z',
    status: 'submitted',
    scoringState: { state: 'queued', scoreIsFinal: false },
  };
  const missingOlder = {
    id: 9001,
    challengeId: 'F05',
    challengeTitle: 'F05',
    challengeTitleZh: 'F05',
    createdAt: '2026-12-28T01:00:00Z',
    status: 'failed',
    bundleNotReceived: true,
  };
  const f = await submitFixture(t, {
    query: async (input) => {
      if (input.action === 'my_attempts') {
        return {
          ok: true,
          items: [queuedNewer, missingOlder],
          nextCursor: 'cursor-page-2',
          // Host counted #9001 on page 1 + 1 active anomaly on unloaded page 2 = 2
          scoringTotals: { final: 0, attention: 2 },
        };
      }
      if (input.action === 'attempt' && input.attemptId === 9002) {
        return {
          ...queuedNewer,
          updatedAt: '2026-12-28T03:10:00Z',
          status: 'final',
          scoringState: { state: 'final', displayScore: 81.5, scoreMax: 100, scoreIsFinal: true },
        };
      }
      return { ok: true };
    },
  });
  const page = renderWithEffects(f, f.page);
  t.after(() => page.unmount());
  f.btn(page.update(), '提交记录与评分').props.onClick();
  page.update();
  await settle();

  const paneView = renderWithEffects(f, f.component(page.update(), 'ScoringPane'));
  t.after(() => paneView.unmount());
  let paneTree = paneView.update();

  const attentionCount = (tree) => text(findAll(f.find(tree, (n) => n.props?.className === 'pg-submit-totals'), (n) => n.type === 'dd').at(-1));
  assert.equal(attentionCount(paneTree), '2', 'starts with Host paginated attention total (1 on page 1 + 1 on page 2)');
  assert.equal(text(f.find(paneTree, (n) => n.props?.className === 'pg-history-alert')), '1 待处理');

  // Refresh #9002 -> becomes scored -> supersedes #9001 -> paginated attention total decrements from 2 to 1 and left-rail alert disappears.
  const refreshBtn = f.find(paneTree, (n) => n.props?.['data-action'] === 'row-refresh' && n.props?.['aria-label'] === '刷新提交 #9002');
  await refreshBtn.props.onClick({ stopPropagation() {} });
  await settle();
  paneTree = paneView.update();

  assert.equal(attentionCount(paneTree), '1', 'paginated attention total decrements cleanly when local refresh supersedes #9001');
  assert.equal(f.find(paneTree, (n) => n.props?.className === 'pg-history-alert'), undefined, 'left-rail alert clears once #9001 is superseded');
  const row9001 = findAll(paneTree, (n) => n.type === 'tr').find((tr) => text(tr).includes('#9001'));
  const badge9001 = f.find(row9001, (n) => n.props?.className === 'pg-badge pg-submit-status');
  assert.equal(badge9001.props['data-tone'], 'muted');
  assert.equal(badge9001.props['data-superseded'], 'true');
  assert.equal(text(f.find(row9001, (n) => n.props?.className === 'pg-history-superseded')), '已有更新提交');
  assert.match(submitCss, /\.pg-history-superseded \{/);
  assert.match(submitCss, /\.pg-history-sub-status \.pg-submit-status \{/);
});

test('[S1][P2-1] paginated row refresh from missing to final supersedes unloaded older missing row via attentionSummary', async (t) => {
  const baseUrl = 'https://play.example.test/api';
  const missingPage1 = {
    id: 9102,
    challengeId: 'F05',
    challengeTitle: 'F05',
    challengeTitleZh: 'F05',
    baseUrl,
    createdAt: '2026-12-28T03:00:00Z',
    status: 'failed',
    bundleNotReceived: true,
  };
  const scoredOther = {
    id: 9100,
    challengeId: 'F02',
    challengeTitle: 'F02',
    challengeTitleZh: 'F02',
    baseUrl,
    createdAt: '2026-12-28T02:00:00Z',
    status: 'final',
    scoringState: { state: 'final', displayScore: 70, scoreMax: 100, scoreIsFinal: true },
  };
  const f = await submitFixture(t, {
    query: async (input) => {
      if (input.action === 'my_attempts') {
        return {
          ok: true,
          baseUrl,
          items: [missingPage1, scoredOther],
          nextCursor: 'cursor-page-2',
          // Host sees: #9102 missing (page 1, F05) + #9101 missing (unloaded page 2, F05) + #9099 missing (unloaded page 2, F09) = 3
          scoringTotals: { final: 1, attention: 3 },
          attentionSummary: {
            superseding: [],
            anomalies: [
              { id: 9101, challengeId: 'F05', baseUrl, createdAt: '2026-12-28T01:00:00Z' },
              { id: 9099, challengeId: 'F09', baseUrl, createdAt: '2026-12-28T00:30:00Z' },
            ],
            transientLateZero: [],
          },
        };
      }
      if (input.action === 'attempt' && input.attemptId === 9102) {
        return {
          ...missingPage1,
          updatedAt: '2026-12-28T03:15:00Z',
          status: 'final',
          bundleNotReceived: false,
          scoringState: { state: 'final', displayScore: 86, scoreMax: 100, scoreIsFinal: true },
        };
      }
      return { ok: true };
    },
  });
  const page = renderWithEffects(f, f.page);
  t.after(() => page.unmount());
  f.btn(page.update(), '提交记录与评分').props.onClick();
  page.update();
  await settle();

  const paneView = renderWithEffects(f, f.component(page.update(), 'ScoringPane'));
  t.after(() => paneView.unmount());
  let paneTree = paneView.update();

  const attentionCount = (tree) => text(findAll(f.find(tree, (n) => n.props?.className === 'pg-submit-totals'), (n) => n.type === 'dd').at(-1));
  assert.equal(attentionCount(paneTree), '3');
  assert.equal(text(f.find(paneTree, (n) => n.props?.className === 'pg-history-alert')), '1 待处理');

  // Refresh #9102 from missing -> final: deducts BOTH loaded #9102 AND unloaded older #9101 on F05, keeping only unloaded #9099 on F09 -> 1
  const refreshBtn = f.find(paneTree, (n) => n.props?.['data-action'] === 'row-refresh' && n.props?.['aria-label'] === '刷新提交 #9102');
  await refreshBtn.props.onClick({ stopPropagation() {} });
  await settle();
  paneTree = paneView.update();

  assert.equal(attentionCount(paneTree), '1', 'deducts both loaded #9102 and unloaded older #9101 on F05 while preserving unloaded #9099 on F09');
  assert.equal(f.find(paneTree, (n) => n.props?.className === 'pg-history-alert'), undefined);
});

test('[S1][P2-2] unloaded undated higher-ID scored peer in attentionSummary supersedes loaded dated anomaly across totals, rail badge, filter, and muted rows', async (t) => {
  const baseUrl = 'https://play.example.test/api';
  const datedMissing = {
    id: 2,
    challengeId: 'F05',
    challengeTitle: 'F05',
    challengeTitleZh: 'F05',
    baseUrl,
    createdAt: '2026-12-28T02:00:00Z',
    status: 'failed',
    bundleNotReceived: true,
  };
  const history = {
    baseUrl,
    items: [datedMissing],
    nextCursor: 'cursor-tail',
    scoringTotals: { final: 1, attention: 0 },
    attentionSummary: {
      // Undated higher-ID scored #9 sorted onto unloaded tail page 2
      superseding: [{ id: 9, challengeId: 'F05', baseUrl }],
      anomalies: [],
      transientLateZero: [],
    },
  };
  const f = await submitFixture(t);
  const pane = f.openScores();

  const tree = f.renderElement(pane, { history });
  const totals = f.find(tree, (n) => n.props?.className === 'pg-submit-totals');
  assert.equal(text(findAll(totals, (n) => n.type === 'dd').at(-1)), '0');
  assert.equal(f.find(tree, (n) => n.props?.className === 'pg-history-alert'), undefined, 'no left-rail alert when unloaded higher-ID scored peer supersedes #2');
  const row2 = findAll(tree, (n) => n.type === 'tr').find((tr) => text(tr).includes('#2'));
  const badge2 = f.find(row2, (n) => n.props?.className === 'pg-badge pg-submit-status');
  assert.equal(badge2.props['data-tone'], 'muted');
  assert.equal(badge2.props['data-superseded'], 'true');
  assert.equal(text(f.find(row2, (n) => n.props?.className === 'pg-history-superseded')), '已有更新提交');

  // Excluded from status=attention filter
  const filtered = f.renderElement(pane, { history, status: 'attention' });
  assert.equal(findAll(filtered, (n) => n.props?.className === 'pg-history-item').length, 0);

  // By-Submission view also renders muted superseded badge + note
  f.btn(tree, '按提交').props.onClick();
  const subTree = f.renderElement(pane, { history });
  const subItem2 = findAll(subTree, (n) => n.props?.className === 'pg-history-item').find((btn) => text(btn).includes('#2'));
  const subBadge2 = f.find(subItem2, (n) => n.props?.className === 'pg-badge pg-submit-status');
  assert.equal(subBadge2.props['data-tone'], 'muted');
  assert.equal(subBadge2.props['data-superseded'], 'true');
  assert.equal(text(f.find(subItem2, (n) => n.props?.className === 'pg-history-superseded')), '已有更新提交');
});

test('[S1][P2-3] ScoringPane refreshes attention classification automatically when a transient 10-minute late-zero grace window expires and cleans up on unmount', async (t) => {
  const createdAt = '2026-12-28T10:00:00Z';
  const startNow = Date.parse('2026-12-28T10:05:00Z');
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: startNow });

  const transientLateZero = {
    id: 9202,
    challengeId: 'F05',
    challengeTitle: 'F05',
    challengeTitleZh: 'F05',
    createdAt,
    status: 'late_scored',
    score: 0,
    scoringState: { state: 'late_scored', scoreIsFinal: false, displayScore: 0 },
  };
  const olderMissing = {
    id: 9201,
    challengeId: 'F05',
    challengeTitle: 'F05',
    challengeTitleZh: 'F05',
    createdAt: '2026-12-28T09:50:00Z',
    status: 'failed',
    bundleNotReceived: true,
  };

  const f = await submitFixture(t);
  const pane = f.openScores();
  const history = { items: [transientLateZero, olderMissing] };
  const paneView = renderWithEffects(f, { ...pane, props: { ...pane.props, history } });

  const attentionCount = (tree) => text(findAll(f.find(tree, (n) => n.props?.className === 'pg-submit-totals'), (n) => n.type === 'dd').at(-1));

  // Inside 10-minute grace window: #9202 is transient -> does NOT supersede #9201
  let tree = paneView.update({ history });
  assert.equal(attentionCount(tree), '1', 'before grace expiry #9201 remains active');
  assert.equal(text(f.find(tree, (n) => n.props?.className === 'pg-history-alert')), '1 待处理');
  let row9201 = findAll(tree, (n) => n.type === 'tr').find((tr) => text(tr).includes('#9201'));
  assert.equal(f.find(row9201, (n) => n.props?.className === 'pg-badge pg-submit-status').props['data-tone'], 'warning');
  assert.equal(f.find(row9201, (n) => n.props?.className === 'pg-history-superseded'), undefined);

  // Advance clock past 10-minute grace boundary (5 min + 1ms): scheduled timer fires and flips #9201 to superseded
  const writesBeforeTick = f.stateWrites.length;
  t.mock.timers.tick(5 * 60 * 1000 + 1);
  assert.ok(f.stateWrites.length > writesBeforeTick, 'grace-expiry timer triggered state update');
  tree = paneView.update({ history });
  assert.equal(attentionCount(tree), '0', 'after grace expiry #9202 settles and supersedes #9201');
  assert.equal(f.find(tree, (n) => n.props?.className === 'pg-history-alert'), undefined);
  row9201 = findAll(tree, (n) => n.type === 'tr').find((tr) => text(tr).includes('#9201'));
  const settledBadge = f.find(row9201, (n) => n.props?.className === 'pg-badge pg-submit-status');
  assert.equal(settledBadge.props['data-tone'], 'muted');
  assert.equal(settledBadge.props['data-superseded'], 'true');
  assert.equal(text(f.find(row9201, (n) => n.props?.className === 'pg-history-superseded')), '已有更新提交');
  assert.equal(findAll(paneView.update({ history, status: 'attention' }), (n) => n.props?.className === 'pg-history-item').length, 0);
  paneView.unmount();

  // Verify cleanup on unmount before grace window expires (zero state writes when timer would have fired)
  t.mock.timers.setTime(startNow);
  const f2 = await submitFixture(t);
  const pane2 = f2.openScores();
  const paneView2 = renderWithEffects(f2, { ...pane2, props: { ...pane2.props, history } });
  paneView2.update({ history });
  paneView2.unmount();
  const writesAfterUnmount = f2.stateWrites.length;
  t.mock.timers.tick(6 * 60 * 1000);
  assert.equal(f2.stateWrites.length, writesAfterUnmount, 'unmount cancels pending late-zero grace timer');
});

test('[S1][R2-1] paginated row refresh from evaluating to failed restores previously-superseded unloaded older anomaly', async (t) => {
  const baseUrl = 'https://play.example.test/api';
  const evaluatingPage1 = {
    id: 9302,
    challengeId: 'F05',
    challengeTitle: 'F05',
    challengeTitleZh: 'F05',
    baseUrl,
    createdAt: '2026-12-28T03:00:00Z',
    status: 'evaluating',
    scoringState: { state: 'evaluating', scoreIsFinal: false },
  };
  const f = await submitFixture(t, {
    query: async (input) => {
      if (input.action === 'my_attempts') {
        return {
          ok: true,
          baseUrl,
          items: [evaluatingPage1],
          nextCursor: 'cursor-page-2',
          // Host initially sees #9302 evaluating superseding unloaded #9301 missing -> attention: 0,
          // while retaining unloaded #9301 in attentionSummary.anomalies because no unloaded peer supersedes it.
          scoringTotals: { final: 0, attention: 0 },
          attentionSummary: {
            superseding: [],
            anomalies: [{ id: 9301, challengeId: 'F05', baseUrl, createdAt: '2026-12-28T01:00:00Z' }],
            transientLateZero: [],
          },
        };
      }
      if (input.action === 'attempt' && input.attemptId === 9302) {
        return {
          ...evaluatingPage1,
          updatedAt: '2026-12-28T03:15:00Z',
          status: 'failed',
          scoringState: { state: 'failed', scoreIsFinal: false },
        };
      }
      return { ok: true };
    },
  });
  const page = renderWithEffects(f, f.page);
  t.after(() => page.unmount());
  f.btn(page.update(), '提交记录与评分').props.onClick();
  page.update();
  await settle();

  const paneView = renderWithEffects(f, f.component(page.update(), 'ScoringPane'));
  t.after(() => paneView.unmount());
  let paneTree = paneView.update();

  const attentionCount = (tree) => text(findAll(f.find(tree, (n) => n.props?.className === 'pg-submit-totals'), (n) => n.type === 'dd').at(-1));
  assert.equal(attentionCount(paneTree), '0', 'initially 0 while loaded #9302 evaluating supersedes unloaded #9301');

  // Refresh #9302 from evaluating -> failed: #9302 no longer supersedes #9301, so totals.attention restores to 1!
  const refreshBtn = f.find(paneTree, (n) => n.props?.['data-action'] === 'row-refresh' && n.props?.['aria-label'] === '刷新提交 #9302');
  await refreshBtn.props.onClick({ stopPropagation() {} });
  await settle();
  paneTree = paneView.update();

  assert.equal(attentionCount(paneTree), '1', 'evaluating -> failed restores previously-superseded unloaded anomaly #9301');
});

test('[S1][R2-2] unloaded transient late-zero peer in attentionSummary schedules grace timer and clears older unloaded and loaded anomalies on expiry', async (t) => {
  const baseUrl = 'https://play.example.test/api';
  const startNow = Date.parse('2026-12-28T10:05:00Z');
  const graceExpiresAt = Date.parse('2026-12-28T10:00:00Z') + 10 * 60 * 1000 + 1;
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: startNow });

  const loadedMissing = {
    id: 9401,
    challengeId: 'F02',
    challengeTitle: 'F02',
    challengeTitleZh: 'F02',
    baseUrl,
    createdAt: '2026-12-28T09:55:00Z',
    status: 'failed',
    bundleNotReceived: true,
  };
  const history = {
    baseUrl,
    items: [loadedMissing],
    nextCursor: 'cursor-page-2',
    scoringTotals: { final: 0, attention: 2 },
    attentionSummary: {
      superseding: [],
      anomalies: [{ id: 9400, challengeId: 'F05', baseUrl, createdAt: '2026-12-28T09:50:00Z' }],
      transientLateZero: [
        // Unloaded transient late-zero peers: #9402 supersedes loaded #9401 (F02), #9403 supersedes unloaded #9400 (F05)
        { id: 9402, challengeId: 'F02', baseUrl, createdAt: '2026-12-28T10:00:00Z', graceExpiresAt },
        { id: 9403, challengeId: 'F05', baseUrl, createdAt: '2026-12-28T10:00:00Z', graceExpiresAt },
      ],
    },
  };

  const f = await submitFixture(t);
  const pane = f.openScores();
  const paneView = renderWithEffects(f, { ...pane, props: { ...pane.props, history } });
  t.after(() => paneView.unmount());

  const attentionCount = (tree) => text(findAll(f.find(tree, (n) => n.props?.className === 'pg-submit-totals'), (n) => n.type === 'dd').at(-1));

  // Inside 10-minute grace window: both loaded #9401 and unloaded #9400 remain active -> attention = 2
  let tree = paneView.update({ history });
  assert.equal(attentionCount(tree), '2', 'before unloaded grace expiry both loaded #9401 and unloaded #9400 are active');
  assert.equal(text(f.find(tree, (n) => n.props?.className === 'pg-history-alert')), '1 待处理');
  let row9401 = findAll(tree, (n) => n.type === 'tr').find((tr) => text(tr).includes('#9401'));
  assert.equal(f.find(row9401, (n) => n.props?.className === 'pg-badge pg-submit-status').props['data-tone'], 'warning');

  // Advance past unloaded transient grace boundary: timer fires automatically and clears BOTH unloaded #9400 and loaded #9401!
  const writesBeforeTick = f.stateWrites.length;
  t.mock.timers.tick(5 * 60 * 1000 + 1);
  assert.ok(f.stateWrites.length > writesBeforeTick, 'unloaded transient late-zero grace timer fired');
  tree = paneView.update({ history });
  assert.equal(attentionCount(tree), '0', 'after unloaded grace expiry both unloaded #9400 and loaded #9401 clear to 0');
  assert.equal(f.find(tree, (n) => n.props?.className === 'pg-history-alert'), undefined);
  row9401 = findAll(tree, (n) => n.type === 'tr').find((tr) => text(tr).includes('#9401'));
  const badge9401 = f.find(row9401, (n) => n.props?.className === 'pg-badge pg-submit-status');
  assert.equal(badge9401.props['data-tone'], 'muted');
  assert.equal(badge9401.props['data-superseded'], 'true');
  assert.equal(text(f.find(row9401, (n) => n.props?.className === 'pg-history-superseded')), '已有更新提交');
  assert.equal(findAll(paneView.update({ history, status: 'attention' }), (n) => n.props?.className === 'pg-history-item').length, 0);
});

test('[S1] filtered and search empty states render centered hierarchy in By-submission and By-challenge views and reset all filters in one click', async (t) => {
  const scored = makeAttempt(9502, 'F05', 88, '2026-12-28T02:00:00Z', 100);
  const supersededMissing = {
    id: 9501,
    challengeId: 'F05',
    challengeTitle: 'F05',
    challengeTitleZh: 'F05',
    createdAt: '2026-12-28T01:00:00Z',
    status: 'failed',
    bundleNotReceived: true,
  };
  const f = await submitFixture(t, {
    query: async (input) => {
      if (input.action === 'my_attempts') return { ok: true, items: [scored, supersededMissing] };
      return { ok: true };
    },
  });
  const mounted = mountConnectedTree(t, f, f.page);
  let { tree } = mounted.flush();

  f.btn(tree, '提交记录与评分').props.onClick();
  ({ tree } = mounted.flush());
  await settle();
  ({ tree } = mounted.flush());

  const selects = (current) => findAll(current, (n) => n.type === 'select');
  const searchInput = (current) => f.find(current, (n) => n.type === 'input' && n.props?.type === 'search');
  const itemsWrap = (current) => f.find(current, (n) => n.props?.className === 'pg-history-items');
  const emptyBox = (current) => f.find(current, (n) => n.props?.className === 'pg-history-empty');
  const resetBtn = (current) => f.find(current, (n) => n.props?.['data-action'] === 'reset-filters');

  // 1. In By-submission view, selecting status='evaluating' (0 matches) renders centered filtered empty state + Reset filters.
  f.btn(tree, '按提交').props.onClick();
  ({ tree } = mounted.flush());
  selects(tree)[1].props.onChange({ target: { value: 'evaluating' } });
  ({ tree } = mounted.flush());

  assert.equal(itemsWrap(tree).props['data-empty'], 'true');
  assert.equal(f.find(tree, (n) => n.props?.className === 'pg-submit-scoring-grid').props['data-score-dismissed'], true);
  assert.equal(emptyBox(tree).props['data-kind'], 'filtered');
  assert.equal(emptyBox(tree).props.role, 'status');
  assert.equal(text(f.find(emptyBox(tree), (n) => n.props?.className === 'pg-history-empty-title')), '没有匹配的提交');
  assert.ok(f.find(emptyBox(tree), (n) => n.props?.className === 'pg-history-empty-icon'));
  assert.ok(f.find(emptyBox(tree), (n) => n.props?.className === 'pg-history-empty-desc'));
  assert.equal(text(resetBtn(tree)), '重置筛选');

  // Clicking Reset filters clears status filter and restores submission items.
  resetBtn(tree).props.onClick();
  ({ tree } = mounted.flush());
  assert.equal(selects(tree)[1].props.value, '');
  assert.equal(emptyBox(tree), undefined);
  assert.equal(itemsWrap(tree).props['data-empty'], undefined);
  assert.equal(findAll(tree, (n) => n.props?.className === 'pg-history-item').length, 2);

  // 2. Selecting status='attention' with only superseded anomaly renders dedicated attention empty copy in By-submission.
  selects(tree)[1].props.onChange({ target: { value: 'attention' } });
  ({ tree } = mounted.flush());
  assert.equal(emptyBox(tree).props['data-kind'], 'attention');
  assert.equal(text(f.find(emptyBox(tree), (n) => n.props?.className === 'pg-history-empty-title')), '当前没有需要处理的异常提交');

  // Typing a non-matching search query while status='attention' uses generic filtered empty state,
  // and Reset filters clears challenge, status, AND search in one click.
  selects(tree)[0].props.onChange({ target: { value: 'F05' } });
  searchInput(tree).props.onChange({ target: { value: 'no-such-id' } });
  ({ tree } = mounted.flush());
  assert.equal(emptyBox(tree).props['data-kind'], 'filtered');
  assert.equal(text(f.find(emptyBox(tree), (n) => n.props?.className === 'pg-history-empty-title')), '没有匹配的提交');

  resetBtn(tree).props.onClick();
  ({ tree } = mounted.flush());
  assert.equal(selects(tree)[0].props.value, '');
  assert.equal(selects(tree)[1].props.value, '');
  assert.equal(searchInput(tree).props.value, '');
  assert.equal(findAll(tree, (n) => n.props?.className === 'pg-history-item').length, 2);

  // 3. In By-challenge view, status='attention' also renders the centered attention empty state and resets cleanly.
  f.btn(tree, '按赛题').props.onClick();
  ({ tree } = mounted.flush());
  selects(tree)[1].props.onChange({ target: { value: 'attention' } });
  ({ tree } = mounted.flush());
  assert.equal(emptyBox(tree).props['data-kind'], 'attention');
  assert.equal(text(f.find(emptyBox(tree), (n) => n.props?.className === 'pg-history-empty-title')), '当前没有需要处理的异常提交');
  resetBtn(tree).props.onClick();
  ({ tree } = mounted.flush());
  assert.equal(emptyBox(tree), undefined);
  assert.equal(findAll(tree, (n) => n.props?.className === 'pg-history-item').length, 1);

  // 4. Verify centered empty-state CSS rules for both left rail and full-width layouts.
  assert.match(submitCss, /\.pg-history-items\[data-empty=true\] \{ display:flex; flex-direction:column; \}/);
  assert.match(submitCss, /\.pg-history-empty \{[^}]*margin:auto;[^}]*align-items:center;[^}]*text-align:center;[^}]*padding:36px 20px;/);
  assert.match(submitCss, /\.pg-history \.pg-submit-scoring-grid\[data-score-dismissed=true\] \.pg-history-empty \{[^}]*padding:48px 24px;/);
  assert.match(submitCss, /\.pg-history \.pg-submit-scoring-grid\[data-score-dismissed=true\] \.pg-history-list \{ border-inline-end:0; \}/);
});

test('[dual-share] SubmitPage supports challenge-level best share, per-submission upToCurrent truncation, and complete scoreHistoryPartial propagation', async (t) => {
  const prevDoc = Object.getOwnPropertyDescriptor(globalThis, 'document');
  let drawnTexts = [];
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: {
      activeElement: null,
      documentElement: { lang: 'zh-CN', className: '', hasAttribute: () => false, getAttribute: () => null, style: {} },
      body: { hasAttribute: () => false, getAttribute: () => null, appendChild() {}, removeChild() {} },
      addEventListener() {},
      removeEventListener() {},
      createElement(tag) {
        if (tag === 'canvas') {
          const ctx = {
            font: '12px sans-serif', fillStyle: '#000', strokeStyle: '#000', lineWidth: 1, lineCap: 'butt',
            textAlign: 'left', textBaseline: 'top',
            save() {}, restore() {}, translate() {}, setTransform() {}, scale() {}, clip() {}, setLineDash() {},
            createRadialGradient() { return { addColorStop() {} }; },
            createLinearGradient() { return { addColorStop() {} }; },
            beginPath() {}, closePath() {}, moveTo() {}, lineTo() {}, arc() {}, bezierCurveTo() {}, quadraticCurveTo() {},
            strokeRect() {}, fillRect() {}, fill() {}, stroke() {},
            fillText(v) { drawnTexts.push(String(v)); },
            measureText(v) { return { width: Array.from(String(v)).length * 8 }; },
          };
          return {
            width: 0, height: 0, style: {},
            getContext: (kind) => (kind === '2d' ? ctx : null),
            toBlob: (cb, type) => cb(new Blob(['png'], { type: type || 'image/png' })),
            toDataURL: () => 'data:image/png;base64,AAAA',
          };
        }
        throw new Error(`Unexpected tag ${tag}`);
      },
    },
  });
  t.after(() => {
    if (prevDoc) Object.defineProperty(globalThis, 'document', prevDoc);
    else delete globalThis.document;
  });

  // Newest-first complete 4-round history (no nextCursor -> partial: false).
  const rounds = [
    makeAttempt(185540, 'F02', 60.46, '2026-12-28T04:00:00Z', 100),
    makeAttempt(185535, 'F02', 59.84, '2026-12-27T12:00:00Z', 100),
    makeAttempt(185520, 'F02', 60.67, '2026-12-27T04:00:00Z', 100),
    makeAttempt(183249, 'F02', 56.76, '2026-12-26T04:00:00Z', 100),
  ];
  const f = await submitFixture(t, {
    query: async (input) => {
      if (input.action === 'my_attempts') return { ok: true, items: rounds, nextCursor: null };
      if (input.action === 'challenge_leaderboard') return { ok: true, challengeId: input.challengeId, topScore: 66.43, sampleCount: 12 };
      if (input.action === 'attempt') return rounds.find((item) => item.id === input.attemptId) || rounds[0];
      return { ok: true };
    },
  });
  const page = renderWithEffects(f, f.page);
  t.after(() => page.unmount());
  f.btn(page.update(), '提交记录与评分').props.onClick();
  page.update();
  await settle();

  const paneView = renderWithEffects(f, f.component(page.update(), 'ScoringPane'));
  t.after(() => paneView.unmount());
  paneView.update();
  await settle();
  let paneTree = paneView.update();

  // 1. Challenge-level share button in By-challenge header shares peak #185520 (60.67) with full 4-round trajectory and complete wording.
  const challengeShareBtn = f.find(paneTree, (n) => n.props?.['data-action'] === 'challenge-share');
  assert.ok(challengeShareBtn, 'By-challenge panel head renders challenge-level share button');
  challengeShareBtn.props.onClick();
  paneTree = paneView.update();
  let modal = f.component(paneTree, 'ShareCardModal');
  assert.ok(modal);
  assert.match(modal.props.subtitle, /#185520/, 'challenge-level share targets best verified attempt #185520');
  drawnTexts = [];
  const challengeOut = modal.props.renderCanvas({ theme: 'light' });
  assert.equal(challengeOut.model.score, 60.67);
  assert.equal(challengeOut.model.isChallengeBest, true);
  assert.equal(challengeOut.model.scoreHistoryPartial, false);
  assert.equal(challengeOut.model.scoreHistory.length, 4);
  const challengeCopy = drawnTexts.join('\n');
  assert.match(challengeCopy, /历史最佳验证分/);
  assert.match(challengeCopy, /迭代提分轨迹 · 对标公开 SOTA/);
  assert.match(challengeCopy, /4 轮迭代 · \+3\.91/);
  assert.doesNotMatch(challengeCopy, /已加载/, 'complete SubmitPage history must not render 已加载');
  modal.props.onClose();
  paneTree = paneView.update();

  // 2. Per-row Share on Round 1 (#183249, 56.76) truncates future rounds 2-4 and shows 本次验证得分 + SOTA gauge.
  const r1ShareBtn = f.find(paneTree, (n) => n.props?.['data-action'] === 'row-share' && n.props?.['aria-label'] === '分享提交 #183249');
  assert.ok(r1ShareBtn);
  r1ShareBtn.props.onClick({ stopPropagation() {} });
  paneTree = paneView.update();
  modal = f.component(paneTree, 'ShareCardModal');
  assert.ok(modal);
  drawnTexts = [];
  const r1Out = modal.props.renderCanvas({ theme: 'dark' });
  assert.equal(r1Out.model.score, 56.76);
  assert.equal(r1Out.model.isChallengeBest, false);
  assert.equal(r1Out.model.visualMode, 'gauge');
  assert.deepEqual(r1Out.model.scoreHistory.map((pt) => pt.id), [183249]);
  const r1Copy = drawnTexts.join('\n');
  assert.match(r1Copy, /本次验证得分/);
  assert.match(r1Copy, /SOTA 差距仪表盘/);
  assert.match(r1Copy, /首轮验证出分/);
  assert.doesNotMatch(r1Copy, /历史最佳验证分|60\.67|\+3\.9/, 'Round-1 share never claims best score or leaks future rounds');
  modal.props.onClose();
  paneTree = paneView.update();

  // 3. Per-row Share on Round 4 (#185540, 60.46 < peak 60.67) shows all 4 rounds up to Round 4 with 本次验证得分 (not 历史最佳验证分).
  const r4ShareBtn = f.find(paneTree, (n) => n.props?.['data-action'] === 'row-share' && n.props?.['aria-label'] === '分享提交 #185540');
  assert.ok(r4ShareBtn);
  r4ShareBtn.props.onClick({ stopPropagation() {} });
  paneTree = paneView.update();
  modal = f.component(paneTree, 'ShareCardModal');
  drawnTexts = [];
  const r4Out = modal.props.renderCanvas({ theme: 'light' });
  assert.equal(r4Out.model.score, 60.46);
  assert.equal(r4Out.model.isChallengeBest, false);
  assert.equal(r4Out.model.scoreHistory.length, 4);
  const r4Copy = drawnTexts.join('\n');
  assert.match(r4Copy, /本次验证得分/);
  assert.doesNotMatch(r4Copy, /历史最佳验证分/);
  assert.match(r4Copy, /4 轮迭代 · \+3\.91/);
  modal.props.onClose();
  paneTree = paneView.update();

  // 4. Standalone Scorecard fallback (without onShare) also receives scoreHistoryPartial: false and applies upToCurrent + isChallengeBest.
  const scorecardProto = f.component(paneView.update({ ...f.component(page.update(), 'ScoringPane').props }), 'Scorecard')
    || (() => {
      f.btn(paneTree, '按提交').props.onClick();
      return f.component(paneView.update(), 'Scorecard');
    })();
  assert.equal(scorecardProto.props.scoreHistoryPartial, false, 'ScoringPane forwards complete scoreHistoryPartial=false to Scorecard');
  const standaloneCard = renderWithEffects(f, {
    ...scorecardProto,
    props: { ...scorecardProto.props, onShare: undefined, row: { ...scorecardProto.props.row, attempt: rounds[3] } },
  });
  t.after(() => standaloneCard.unmount());
  standaloneCard.update();
  await settle();
  const cardTree = standaloneCard.update();
  f.find(cardTree, (n) => n.props?.['data-action'] === 'share-result').props.onClick();
  const standaloneModal = f.component(standaloneCard.update(), 'ShareCardModal');
  assert.ok(standaloneModal);
  drawnTexts = [];
  const standaloneOut = standaloneModal.props.renderCanvas({ theme: 'dark' });
  assert.equal(standaloneOut.model.score, 56.76);
  assert.equal(standaloneOut.model.isChallengeBest, false);
  assert.equal(standaloneOut.model.scoreHistoryPartial, false);
  assert.equal(standaloneOut.model.visualMode, 'gauge');
  assert.deepEqual(standaloneOut.model.scoreHistory.map((pt) => pt.id), [183249]);
  assert.match(drawnTexts.join('\n'), /本次验证得分/);
});

test('[dual-share][P2-1][P2-2] LinkedTaskPane passes scoreHistoryPartial and ScoringPane guards unloaded history before my_attempts settles', async (t) => {
  const prevDoc = Object.getOwnPropertyDescriptor(globalThis, 'document');
  let drawnTexts = [];
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: {
      activeElement: null,
      documentElement: { lang: 'zh-CN', className: '', hasAttribute: () => false, getAttribute: () => null, style: {} },
      body: { hasAttribute: () => false, getAttribute: () => null, appendChild() {}, removeChild() {} },
      addEventListener() {},
      removeEventListener() {},
      createElement(tag) {
        if (tag === 'canvas') {
          const ctx = {
            font: '12px sans-serif', fillStyle: '#000', strokeStyle: '#000', lineWidth: 1, lineCap: 'butt',
            textAlign: 'left', textBaseline: 'top',
            save() {}, restore() {}, translate() {}, setTransform() {}, scale() {}, clip() {}, setLineDash() {},
            createRadialGradient() { return { addColorStop() {} }; },
            createLinearGradient() { return { addColorStop() {} }; },
            beginPath() {}, closePath() {}, moveTo() {}, lineTo() {}, arc() {}, bezierCurveTo() {}, quadraticCurveTo() {},
            strokeRect() {}, fillRect() {}, fill() {}, stroke() {},
            fillText(v) { drawnTexts.push(String(v)); },
            measureText(v) { return { width: Array.from(String(v)).length * 8 }; },
          };
          return {
            width: 0, height: 0, style: {},
            getContext: (kind) => (kind === '2d' ? ctx : null),
            toBlob: (cb, type) => cb(new Blob(['png'], { type: type || 'image/png' })),
            toDataURL: () => 'data:image/png;base64,AAAA',
          };
        }
        throw new Error(`Unexpected tag ${tag}`);
      },
    },
  });
  t.after(() => {
    if (prevDoc) Object.defineProperty(globalThis, 'document', prevDoc);
    else delete globalThis.document;
  });

  const rounds = [
    makeAttempt(185540, 'F02', 60.46, '2026-12-28T04:00:00Z', 100),
    makeAttempt(185535, 'F02', 59.84, '2026-12-27T12:00:00Z', 100),
    makeAttempt(185520, 'F02', 60.67, '2026-12-27T04:00:00Z', 100),
    makeAttempt(183249, 'F02', 56.76, '2026-12-26T04:00:00Z', 100),
  ];

  // P2-1: LinkedTaskPane passes scoreHistoryPartial=false on complete history (4 rounds) and true on paginated history (4 loaded).
  for (const [label, nextCursor, expectedPartial, expectedCopy, forbiddenCopy] of [
    ['complete', null, false, /4 轮迭代 · \+3\.91/, /已加载/],
    ['paginated', 'cursor-2', true, /已加载 4 轮迭代 · \+3\.91/, null],
  ]) {
    const linkedSession = { id: `linked-${label}`, parentId: 'ctrl-1', displayTitle: `Linked ${label}` };
    const f = await submitFixture(t, {
      sessions: [],
      query: async (input) => {
        if (input.action === 'my_attempts') return { ok: true, items: rounds, nextCursor };
        if (input.action === 'challenge_leaderboard') return { ok: true, challengeId: input.challengeId, topScore: 66.43, sampleCount: 12 };
        if (input.action === 'attempt') return rounds.find((item) => item.id === input.attemptId) || rounds[0];
        return { ok: true };
      },
    });
    const linkedProps = {
      ...f.page.props,
      selected: linkedSession.id,
      byId: { [linkedSession.id]: linkedSession },
      resolution: {
        kind: 'linked',
        link: {
          parentSessionId: 'ctrl-1',
          challenge: { id: 'F02', title: 'F02', titleZh: 'F02', baseUrl: f.page.props.platformBase },
        },
      },
    };
    const pageTree = f.renderElement({ ...f.page, props: linkedProps });
    const linkedPaneEl = f.component(pageTree, 'LinkedTaskPane');
    assert.ok(linkedPaneEl, `${label}: LinkedTaskPane renders`);
    const linkedView = renderWithEffects(f, linkedPaneEl);
    t.after(() => linkedView.unmount());
    linkedView.update();
    await settle();
    let linkedTree = linkedView.update();

    const taskHistoryEl = f.component(linkedTree, 'TaskHistory');
    assert.ok(taskHistoryEl);
    taskHistoryEl.props.openScore(rounds[0]);
    linkedTree = linkedView.update();

    const cardEl = f.component(linkedTree, 'Scorecard');
    assert.ok(cardEl, `${label}: LinkedTaskPane mounts standalone Scorecard`);
    assert.equal(cardEl.props.scoreHistoryPartial, expectedPartial, `${label}: LinkedTaskPane passes scoreHistoryPartial=${expectedPartial}`);

    const cardView = renderWithEffects(f, cardEl);
    t.after(() => cardView.unmount());
    cardView.update();
    await settle();
    const cardTree = cardView.update();
    f.find(cardTree, (n) => n.props?.['data-action'] === 'share-result').props.onClick();
    const modal = f.component(cardView.update(), 'ShareCardModal');
    assert.ok(modal, `${label}: standalone Scorecard opens ShareCardModal`);
    drawnTexts = [];
    const rendered = modal.props.renderCanvas({ theme: 'light' });
    assert.equal(rendered.model.scoreHistoryPartial, expectedPartial);
    const joined = drawnTexts.join('\n');
    assert.match(joined, expectedCopy, `${label}: poster uses expected completeness wording`);
    if (forbiddenCopy) assert.doesNotMatch(joined, forbiddenCopy, `${label}: complete LinkedTaskPane poster avoids 已加载`);
    cardView.unmount();
    linkedView.unmount();
  }

  // P2-2: ScoringPane with pre-selected picked attempt while initial my_attempts is still in flight
  // (history.items === undefined, history.busy === true) must keep loading=true, scoreHistoryPartial=true,
  // and isChallengeBest=false until history settles, never falsely claiming 首轮验证出分 or 历史最佳验证分.
  {
    const historyGate = deferred();
    const f = await submitFixture(t, {
      query: async (input) => {
        if (input.action === 'my_attempts') return historyGate.promise;
        if (input.action === 'challenge_leaderboard') return { ok: true, challengeId: input.challengeId, topScore: 66.43, sampleCount: 12 };
        if (input.action === 'attempt') return rounds[3];
        return { ok: true };
      },
    });
    const destProps = {
      ...f.page.props,
      destination: { challengeId: 'F02', attempt: rounds[3] },
      resolution: { kind: 'bound' },
    };
    const page = renderWithEffects(f, { ...f.page, props: destProps });
    t.after(() => page.unmount());
    page.update(destProps);
    await settle();

    const paneEl = f.component(page.update(destProps), 'ScoringPane');
    assert.equal(paneEl.props.history.items, undefined, 'initial my_attempts has not settled yet');
    assert.equal(paneEl.props.history.busy, true, 'initial my_attempts is in flight');

    const paneView = renderWithEffects(f, paneEl);
    t.after(() => paneView.unmount());
    paneView.update(paneEl.props);
    await settle();
    let paneTree = paneView.update(paneEl.props);

    // Scorecard receives scoreHistoryPartial: true while history.items is undefined.
    assert.equal(f.component(paneTree, 'Scorecard').props.scoreHistoryPartial, true);

    // Clicking challenge-share before my_attempts settles must NOT claim 历史最佳验证分 or 首轮验证出分,
    // and must keep ShareCardModal loading: true while history is in flight.
    const challengeShareBtn = f.find(paneTree, (n) => n.props?.['data-action'] === 'challenge-share');
    assert.ok(challengeShareBtn);
    challengeShareBtn.props.onClick();
    paneTree = paneView.update(paneEl.props);

    let modal = f.component(paneTree, 'ShareCardModal');
    assert.ok(modal, 'ShareCardModal opens while history is loading');
    assert.equal(modal.props.loading, true, 'rowShareLoading reflects in-flight initial history load');
    const unloadedKey = modal.props.renderKey;
    drawnTexts = [];
    const unloadedOut = modal.props.renderCanvas({ theme: 'dark' });
    assert.equal(unloadedOut.model.scoreHistoryPartial, true);
    assert.equal(unloadedOut.model.isChallengeBest, false);
    const unloadedCopy = drawnTexts.join('\n');
    assert.match(unloadedCopy, /本次验证得分/);
    assert.match(unloadedCopy, /已加载最早得分/);
    assert.doesNotMatch(unloadedCopy, /历史最佳验证分|首轮验证出分/, 'never claims best or first score before history settles');

    // Once my_attempts resolves with complete 4-round history, challenge-mode Share upgrades
    // from fallback #183249 (56.76) to the true challenge best #185520 (60.67), clears loading, and updates renderKey.
    historyGate.resolve({ ok: true, items: rounds, nextCursor: null });
    await settle();
    const settledPaneProps = f.component(page.update(destProps), 'ScoringPane').props;
    paneTree = paneView.update(settledPaneProps);
    modal = f.component(paneTree, 'ShareCardModal');
    assert.ok(modal);
    assert.equal(modal.props.loading, false, 'loading clears once history settles');
    assert.notEqual(modal.props.renderKey, unloadedKey, 'renderKey updates once history settles');
    assert.match(modal.props.subtitle, /#185520/, 'challenge-mode share upgrades subtitle to settled best #185520');
    drawnTexts = [];
    const settledOut = modal.props.renderCanvas({ theme: 'dark' });
    assert.equal(settledOut.model.score, 60.67, 'challenge-mode share upgrades headline score to settled best 60.67');
    assert.equal(settledOut.model.isChallengeBest, true);
    assert.equal(settledOut.model.scoreHistoryPartial, false);
    const settledCopy = drawnTexts.join('\n');
    assert.match(settledCopy, /RECORD #185520/);
    assert.match(settledCopy, /历史最佳验证分/);
    assert.match(settledCopy, /4 轮迭代 · \+3\.91/);
    paneView.unmount();
    page.unmount();
  }
});

test('[share-lang] switching plugin language zh -> en dynamically updates ScoringPane and standalone Scorecard ShareCardModal renderKey, summaryText, and PNG canvas with zero Chinese UI leaks', async (t) => {
  const prevDoc = Object.getOwnPropertyDescriptor(globalThis, 'document');
  let drawnTexts = [];
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: {
      activeElement: null,
      documentElement: { lang: 'zh-CN', className: '', hasAttribute: () => false, getAttribute: () => null, style: {} },
      body: { hasAttribute: () => false, getAttribute: () => null, appendChild() {}, removeChild() {} },
      addEventListener() {},
      removeEventListener() {},
      createElement(tag) {
        if (tag === 'canvas') {
          const ctx = {
            font: '12px sans-serif', fillStyle: '#000', strokeStyle: '#000', lineWidth: 1, lineCap: 'butt',
            textAlign: 'left', textBaseline: 'top',
            save() {}, restore() {}, translate() {}, setTransform() {}, scale() {}, clip() {}, setLineDash() {},
            createRadialGradient() { return { addColorStop() {} }; },
            createLinearGradient() { return { addColorStop() {} }; },
            beginPath() {}, closePath() {}, moveTo() {}, lineTo() {}, arc() {}, bezierCurveTo() {}, quadraticCurveTo() {},
            strokeRect() {}, fillRect() {}, fill() {}, stroke() {},
            fillText(v) { drawnTexts.push(String(v)); },
            measureText(v) { return { width: Array.from(String(v)).length * 8 }; },
          };
          return {
            width: 0, height: 0, style: {},
            getContext: (kind) => (kind === '2d' ? ctx : null),
            toBlob: (cb, type) => cb(new Blob(['png'], { type: type || 'image/png' })),
            toDataURL: () => 'data:image/png;base64,AAAA',
          };
        }
        throw new Error(`Unexpected tag ${tag}`);
      },
    },
  });
  t.after(() => {
    if (prevDoc) Object.defineProperty(globalThis, 'document', prevDoc);
    else delete globalThis.document;
  });

  let activeLocale = 'zh-CN';
  const localeListeners = new Set();
  const locale = {
    register() {},
    getSnapshot: () => ({ active: activeLocale }),
    subscribe(listener) { localeListeners.add(listener); return () => localeListeners.delete(listener); },
    set(next) { activeLocale = next; for (const listener of localeListeners) listener(); },
  };
  const rounds = [
    { ...makeAttempt(185540, 'quantum-neutral-atom-array-joint-control-v4-15b2905b', 60.46, '2026-12-28T04:00:00Z', 100), challengeTitle: 'Quantum Array Delivery', challengeTitleZh: '为量子运算备齐原子', competitionName: '未来产业专项赛' },
    { ...makeAttempt(184203, 'quantum-neutral-atom-array-joint-control-v4-15b2905b', 60.67, '2026-12-27T04:00:00Z', 100), challengeTitle: 'Quantum Array Delivery', challengeTitleZh: '为量子运算备齐原子', competitionName: '未来产业专项赛' },
    { ...makeAttempt(183249, 'quantum-neutral-atom-array-joint-control-v4-15b2905b', 56.76, '2026-12-26T04:00:00Z', 100), challengeTitle: 'Quantum Array Delivery', challengeTitleZh: '为量子运算备齐原子', competitionName: '未来产业专项赛' },
  ];
  const f = await submitFixture(t, {
    locale,
    query: async (input) => {
      if (input.action === 'my_attempts') return { ok: true, items: rounds, nextCursor: null };
      if (input.action === 'challenge_leaderboard') return { ok: true, challengeId: input.challengeId, topScore: 66.43, sampleCount: 12 };
      if (input.action === 'attempt') return rounds.find((item) => item.id === input.attemptId) || rounds[0];
      return { ok: true };
    },
  });
  f.installEffects();

  const page = renderWithEffects(f, f.page);
  t.after(() => page.unmount());
  f.btn(page.update(), '提交记录与评分').props.onClick();
  page.update();
  await settle();

  const paneView = renderWithEffects(f, f.component(page.update(), 'ScoringPane'));
  t.after(() => paneView.unmount());
  paneView.update();
  await settle();
  let paneTree = paneView.update();

  // Open challenge-best Share modal in Chinese first.
  f.find(paneTree, (n) => n.props?.['data-action'] === 'challenge-share').props.onClick();
  paneTree = paneView.update();
  let modal = f.component(paneTree, 'ShareCardModal');
  assert.ok(modal);
  const zhKey = modal.props.renderKey;
  assert.match(modal.props.summaryText, /【Bohrium Playground 战绩】/);
  drawnTexts = [];
  modal.props.renderCanvas({ theme: 'light' });
  assert.match(drawnTexts.join('\n'), /历史最佳验证分/);
  assert.match(drawnTexts.join('\n'), /未来产业专项赛/);

  // Switch active language to English while the Share modal is open -> renderKey, summaryText,
  // modal chrome, competition masthead, and drawn canvas all flip to English with zero CJK leaks.
  locale.set('en-US');
  paneTree = paneView.update();
  modal = f.component(paneTree, 'ShareCardModal');
  assert.ok(modal);
  assert.notEqual(modal.props.renderKey, zhKey, 'ScoringPane ShareCardModal renderKey updates on language switch');
  assert.match(modal.props.summaryText, /Bohrium Playground result/);
  assert.doesNotMatch(modal.props.summaryText, /[\u4e00-\u9fff]/);
  drawnTexts = [];
  modal.props.renderCanvas({ theme: 'light' });
  const enBestDrawn = drawnTexts.join('\n');
  assert.match(enBestDrawn, /Future Industries Challenge/);
  assert.match(enBestDrawn, /BEST VERIFIED SCORE/);
  assert.match(enBestDrawn, /ITERATION TRAJECTORY VS SOTA HORIZON/);
  assert.doesNotMatch(enBestDrawn, /[\u4e00-\u9fff]/, 'English challenge-best poster has zero Chinese UI strings after zh->en switch');
  modal.props.onClose();
  paneTree = paneView.update();

  // Standalone Scorecard (LinkedTaskPane path) also subscribes to usePluginLanguage and updates renderKey + canvas on en->zh switch.
  f.btn(paneTree, 'By submission').props.onClick();
  paneTree = paneView.update();
  const scorecardProto = f.component(paneTree, 'Scorecard');
  const standalone = renderWithEffects(f, {
    ...scorecardProto,
    props: { ...scorecardProto.props, onShare: undefined, row: { ...scorecardProto.props.row, attempt: rounds[2] } },
  });
  t.after(() => standalone.unmount());
  standalone.update();
  await settle();
  f.find(standalone.update(), (n) => n.props?.['data-action'] === 'share-result').props.onClick();
  let standaloneModal = f.component(standalone.update(), 'ShareCardModal');
  assert.ok(standaloneModal);
  const enStandaloneKey = standaloneModal.props.renderKey;
  drawnTexts = [];
  standaloneModal.props.renderCanvas({ theme: 'dark' });
  const enR1Drawn = drawnTexts.join('\n');
  assert.match(enR1Drawn, /\bVERIFIED SCORE\b/);
  assert.match(enR1Drawn, /SOTA FRONTIER GAUGE/);
  assert.doesNotMatch(enR1Drawn, /[\u4e00-\u9fff]/);

  locale.set('zh-CN');
  standaloneModal = f.component(standalone.update(), 'ShareCardModal');
  assert.notEqual(standaloneModal.props.renderKey, enStandaloneKey, 'standalone Scorecard renderKey updates on en->zh switch');
  drawnTexts = [];
  standaloneModal.props.renderCanvas({ theme: 'dark' });
  assert.match(drawnTexts.join('\n'), /本次验证得分/);
  assert.match(drawnTexts.join('\n'), /SOTA 差距仪表盘/);
});
