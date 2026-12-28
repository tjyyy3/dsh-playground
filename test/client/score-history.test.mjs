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

  // Dynamic Y domain zooms into ~50..85 instead of squashing onto 0..100.
  assert.ok(geom.low > 40, `expected zoomed low > 40, got ${geom.low}`);
  assert.ok(geom.high < 95, `expected zoomed high < 95, got ${geom.high}`);

  // No point label crosses the SOTA dashed line.
  for (const pt of geom.points) {
    assert.ok(Math.abs(pt.labelY - geom.sotaY) >= 12, `label for #${pt.id} at ${pt.labelY} should stay clear of sotaY ${geom.sotaY}`);
  }

  // When a point sits right below SOTA so above-dot label would hit SOTA, it flips cleanly below the dot.
  const tight = computeScoreChartGeometry(lane, { sota: 70.2 });
  const topPoint = tight.points.find((p) => p.id === 185214);
  assert.equal(topPoint.labelBelow, true, 'label right under SOTA line should flip below dot');
  assert.ok(Math.abs(topPoint.labelY - tight.sotaY) >= 12);
});

test('[pr258] ScoringPane renders non-duplicate SOTA/gain stats, same-day X-axis times, footer load-more, clean left rows, and 6-column table with G2/G3 Scorecard', async (t) => {
  const items = [
    makeAttempt(185214, 'F05', 68.4779, '2026-12-28T03:05:00Z', 100),
    makeAttempt(183900, 'F05', 67.87, '2026-12-27T11:00:00Z', 100),
    makeAttempt(183100, 'F05', 67.87, '2026-12-27T01:00:00Z', 100),
    makeAttempt(180795, 'F05', 60.75, '2026-12-25T02:00:00Z', 100),
    makeAttempt(180100, 'F02', 60.46, '2026-12-24T01:00:00Z', 100),
  ];
  const f = await submitFixture(t, {
    query: async (input) => {
      if (input.action === 'my_attempts') return { ok: true, items, nextCursor: 'cursor-2', submissionCounts: { total: 195 } };
      if (input.action === 'challenge_leaderboard') return { ok: true, challengeId: input.challengeId, topScore: 76.51, sampleCount: 18 };
      return { ok: true };
    },
  });
  const page = renderWithEffects(f, f.page);
  t.after(() => page.unmount());
  f.btn(page.update(), '提交记录与评分').props.onClick();
  page.update();
  await settle();

  const paneTree = f.renderElement(f.component(page.update(), 'ScoringPane'));

  // Left list omits repetitive "已加载最佳" on every row and puts Load More inside left footer.
  const rows = findAll(paneTree, (n) => n.props?.className === 'pg-history-item');
  assert.equal(rows.length, 2);
  for (const row of rows) {
    assert.doesNotMatch(text(row), /已加载最佳|历史最佳/, 'left list rows should not repeat 已加载最佳');
  }
  const listFooter = f.find(paneTree, (n) => n.props?.className === 'pg-history-list-footer');
  assert.ok(listFooter, 'load more moves into left list footer instead of full-width top banner');
  assert.match(text(listFooter), /加载更多/);
  assert.equal(f.find(paneTree, (n) => n.props?.className === 'pg-history-more'), undefined);

  // Per-challenge submission table omits redundant Challenge column (6 columns, not 7).
  const headers = findAll(paneTree, (n) => n.type === 'th').map((th) => text(th));
  assert.deepEqual(headers, ['对比', '编号', '状态', '关联', '时间', '分数']);

  // ScoreTrail shows non-duplicate Best / Public SOTA / Gain cards and same-day clock tspans on X-axis.
  const trailEl = f.component(paneTree, 'ScoreTrail');
  const expandedTrail = f.expand({ ...trailEl, props: { ...trailEl.props, sota: 76.51 } }, ['ScoreTrail', 'Lane', 'ScoreChart'], 'pr258-trail');
  const statKeys = findAll(expandedTrail, (n) => n.props?.['data-stat']).map((n) => n.props['data-stat']);
  assert.deepEqual(statKeys, ['best', 'sota', 'gain'], 'best === latest promotes Public SOTA + Gain instead of repeating Latest');
  assert.match(text(expandedTrail), /公开 SOTA/);
  assert.match(text(expandedTrail), /\+7\.73/);
  const timeTspans = findAll(expandedTrail, (n) => n.type === 'tspan' && n.props?.className === 'pg-trail-axis-time');
  assert.equal(timeTspans.length, 2, 'two same-day 12.27 submissions disambiguate with HH:MM tspans');

  // Scorecard is mounted cleanly inside .pg-history-workspace with G2/G3 props wired.
  const scorecardEl = f.component(paneTree, 'Scorecard');
  assert.ok(scorecardEl);
  assert.equal(scorecardEl.props.row.attempt.id, 185214);
  assert.equal(scorecardEl.props.challengeHistory.length, 4);
});
