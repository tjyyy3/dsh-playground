import assert from 'node:assert/strict';
import test from 'node:test';
import { buildGroups, buildTrail, computeScoreChartGeometry } from '../../src/client/shared/score-history.js';
import { findAll, renderWithEffects, settle, submitFixture, text } from './harness.mjs';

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
  assert.equal(f.find(paneTree, (n) => n.props?.['data-drawer'] === 'scorecard'), undefined, 'drawer starts closed in By-challenge mode');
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

  // 2. Clicking row-tail Share opens ShareCardModal directly WITHOUT opening the slide-over Scorecard drawer.
  const rowShareBtn = f.find(paneTree, (n) => n.props?.['data-action'] === 'row-share' && n.props?.['aria-label'] === '分享提交 #183900');
  assert.ok(rowShareBtn);
  rowShareBtn.props.onClick({ stopPropagation() {} });
  paneTree = paneView.update();
  assert.ok(f.component(paneTree, 'ShareCardModal'), 'row Share icon opens ShareCardModal directly');
  assert.equal(f.find(paneTree, (n) => n.props?.['data-drawer'] === 'scorecard'), undefined, 'row Share does not open Scorecard drawer');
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
  assert.equal(f.find(paneTree, (n) => n.props?.['data-drawer'] === 'scorecard'), undefined);
  assert.match(text(paneTree), /69\.5/, 'in-place row refresh updates score immediately');

  // 4. Clicking a table row opens the slide-over Scorecard drawer; clicking Share inside it
  // lifts ShareCardModal to ScoringPane root (outside the drawer backdrop) so it centers across the viewport.
  const targetRow = f.find(paneTree, (n) => n.type === 'tr' && text(n).includes('#183900'));
  targetRow.props.onClick({ target: { closest: () => null } });
  paneTree = paneView.update(f.component(page.update(), 'ScoringPane').props);
  const backdrop = f.find(paneTree, (n) => n.props?.['data-drawer'] === 'scorecard');
  assert.ok(backdrop, 'clicking table row slides open Scorecard drawer');
  const drawerCard = f.component(paneTree, 'Scorecard');
  assert.equal(drawerCard.props.row.attempt.id, 183900);
  assert.equal(typeof drawerCard.props.onShare, 'function', 'Scorecard receives lifted onShare callback');
  drawerCard.props.onShare(drawerCard.props.row.attempt);
  paneTree = paneView.update();
  const liftedModal = f.component(paneTree, 'ShareCardModal');
  assert.ok(liftedModal, 'drawer Share opens lifted viewport-centered ShareCardModal');
  assert.equal(f.find(f.find(paneTree, (n) => n.props?.['data-drawer'] === 'scorecard'), (n) => n.type?.name === 'ShareCardModal'), undefined, 'ShareCardModal is NOT trapped inside drawer backdrop');
  liftedModal.props.onClose();
  paneTree = paneView.update();
  const currentBackdrop = f.find(paneTree, (n) => n.props?.['data-drawer'] === 'scorecard');
  currentBackdrop.props.onClick({ target: currentBackdrop, currentTarget: currentBackdrop });
  paneTree = paneView.update();
  assert.equal(f.find(paneTree, (n) => n.props?.['data-drawer'] === 'scorecard'), undefined, 'clicking backdrop closes Scorecard drawer');

  // 5. Switching to By-submission mode renders full-width Scorecard directly without ScoreTrail or drawer overlay.
  f.btn(paneTree, '按提交').props.onClick();
  paneTree = paneView.update();
  assert.equal(f.component(paneTree, 'ScoreTrail'), undefined, 'By-submission omits ScoreTrail');
  assert.equal(f.find(paneTree, (n) => n.props?.['data-drawer'] === 'scorecard'), undefined, 'By-submission renders Scorecard inline without drawer');
  assert.ok(f.component(paneTree, 'Scorecard'), 'By-submission renders full-width Scorecard directly');
  const backToTrail = f.btn(paneTree, '查看本题评分走势 →');
  assert.ok(backToTrail);
  backToTrail.props.onClick();
  paneTree = paneView.update();
  assert.ok(f.component(paneTree, 'ScoreTrail'), 'link returns smoothly to By-challenge score trail');
});
