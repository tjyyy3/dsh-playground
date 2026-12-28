import assert from 'node:assert/strict';
import test from 'node:test';
import { buildGroups, buildTrail, computeScoreChartGeometry } from '../../src/client/shared/score-history.js';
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
