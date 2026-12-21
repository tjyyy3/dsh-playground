import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildGroups,
  buildStarIndex,
  buildTrail,
  filterStars,
  sampleParticipantHistory,
} from '../../src/client/tasks/star-model.js';
import { LATE_SCORED_GRACE_MS } from '../../lib/task/evidence.js';

const NOW = Date.parse('2026-10-01T12:00:00+08:00');
const attempt = (id, challengeId, titleZh, createdAt, score, scoreMax, competitions, extra = {}) => ({
  id, challengeId, challengeTitleZh: titleZh, baseUrl: 'https://play.bohrium.com/api', createdAt,
  score, scoringState: { state: 'final', scoreIsFinal: true, displayScore: score, scoreMax },
  competitions, status: 'final', identity: 'self', ...extra,
});

test('same challenge in two competitions is one star whose competitions are a counted-once union', () => {
  const groups = buildGroups([
    attempt(1, 'dual', '双赛事题', '2026-05-01T10:00:00+08:00', 50, 100, ['bohr-product']),
    attempt(2, 'dual', '双赛事题', '2026-06-01T10:00:00+08:00', 70, 100, ['pku']),
  ]);
  const index = buildStarIndex(groups, { now: NOW });
  assert.equal(index.stars.length, 1);
  const star = index.stars[0];
  assert.equal(star.id, 'dual');
  assert.equal(star.count, 2);
  assert.deepEqual(star.competitions, ['bohr-product', 'pku']);
  assert.deepEqual(index.competitions, ['bohr-product', 'pku']);
  assert.equal(index.totals.attempts, 2);
});

test('same-scale 50→80→60 marks 「刷新最高」 only at 80 and the latest final is 60', () => {
  const groups = buildGroups([
    attempt(21, 'bench', '评测', '2026-07-12T10:00:00+08:00', 50, 100, ['bohr-product']),
    attempt(22, 'bench', '评测', '2026-08-01T10:00:00+08:00', 80, 100, ['bohr-product']),
    attempt(23, 'bench', '评测', '2026-09-05T10:00:00+08:00', 60, 100, ['bohr-product']),
  ]);
  const trail = buildTrail(groups[0], { now: NOW });
  assert.equal(trail.lanes.length, 1);
  const lane = trail.lanes[0];
  assert.equal(lane.scoreMax, 100);
  assert.deepEqual(lane.points.map((point) => [point.id, point.score, point.record]),
    [[21, 50, true], [22, 80, true], [23, 60, false]]);
  assert.equal(String(lane.best.id), '22');
  assert.equal(String(lane.latest.id), '23');
});

test('a scale change (60/100 → 8/10) splits lanes and never compares across scales', () => {
  const groups = buildGroups([
    attempt(31, 'orbit', '调优', '2026-07-20T10:00:00+08:00', 60, 100, ['scientific-facilities']),
    attempt(32, 'orbit', '调优', '2026-08-18T10:00:00+08:00', 8, 10, ['scientific-facilities']),
  ]);
  const trail = buildTrail(groups[0], { now: NOW });
  assert.deepEqual(trail.lanes.map((lane) => lane.scoreMax), [10, 100]);
  for (const lane of trail.lanes) assert.equal(lane.points.length, 1);
  // Each lane's single point is its own record; there is no overall best across lanes.
  assert.ok(trail.lanes.every((lane) => lane.points[0].record === true && lane.best === lane.points[0]));
});

test('switching accounts never flashes old scores back (state keyed by scope drops stale rows)', () => {
  // The model contract backing the UI guarantee: an index built from a different
  // account's rows contains none of the previous account's challenge ids.
  const accountA = buildGroups([attempt(1, 'mine', '我的题', '2026-05-01T10:00:00+08:00', 90, 100, [])]);
  const accountB = buildGroups([attempt(9, 'theirs', '他人的题', '2026-05-02T10:00:00+08:00', 40, 100, [])]);
  const indexA = buildStarIndex(accountA, { now: NOW });
  const indexB = buildStarIndex(accountB, { now: NOW });
  assert.ok(indexA.stars.every((star) => star.id !== 'theirs'));
  assert.ok(indexB.stars.every((star) => star.id !== 'mine'));
  // Same attempt id under a different baseUrl is a different row (scoped key).
  const scoped = buildGroups([{ ...attempt(7, 'mine', '我的题', '2026-05-01T10:00:00+08:00', 90, 100, []), baseUrl: 'https://other.example/api' }]);
  assert.equal(buildStarIndex([...accountA, ...scoped], { now: NOW }).totals.attempts, 2);
});

test('rings list only months with records, earliest innermost, and size has three tiers', () => {
  const items = [
    attempt(1, 'a', 'A', '2026-04-02T10:00:00+08:00', 10, 100, []),
    attempt(2, 'b', 'B', '2026-05-02T10:00:00+08:00', 20, 100, []),
    attempt(3, 'c', 'C', '2026-05-15T10:00:00+08:00', 30, 100, []),
    ...[1, 2, 3, 4, 5].map((n) => attempt(10 + n, 'd', 'D', `2026-06-0${n}T10:00:00+08:00`, n, 100, [])),
  ];
  const index = buildStarIndex(buildGroups(items), { now: NOW });
  assert.deepEqual(index.months.map((month) => month.key), ['2026-04', '2026-05', '2026-06']);
  const starOf = (id) => index.stars.find((star) => star.id === id);
  assert.equal(starOf('a').ring, 0);
  assert.equal(starOf('b').ring, 1);
  assert.equal(starOf('d').ring, 2);
  assert.deepEqual(index.stars.map((star) => star.size), [0, 0, 0, 2]); // 1 / 2–4 / 5+
  // Angles are uniform inside a ring plus a fixed offset and stable by challengeId.
  const ringStars = index.stars.filter((star) => star.ring === 1).sort((x, y) => (x.id < y.id ? -1 : 1));
  assert.ok(Math.abs(ringStars[0].angle - Math.PI / 8) < 1e-9);
  assert.ok(Math.abs(ringStars[1].angle - (Math.PI / 8 + Math.PI)) < 1e-9);
});

test('a real final 0 is drawn; a transient late-scored 0 is not', () => {
  const items = [
    attempt(42, 'real-zero', '真实零分', '2026-06-30T10:00:00+08:00', 0, 100, []),
    { id: 41, challengeId: 'late-zero', challengeTitleZh: '延迟零分', baseUrl: 'https://play.bohrium.com/api',
      createdAt: new Date(NOW - 3 * 60 * 1000).toISOString(), score: 0, status: 'late_scored',
      scoringState: { state: 'late_scored', scoreIsFinal: false, displayScore: 0 }, competitions: ['bohr-product'] },
  ];
  const groups = buildGroups(items);
  assert.equal(groups.length, 2);
  const index = buildStarIndex(groups, { now: NOW });
  const realZero = index.stars.find((star) => star.id === 'real-zero');
  const lateZero = index.stars.find((star) => star.id === 'late-zero');
  assert.equal(realZero.hasFinal, true);
  assert.equal(realZero.finalCount, 1);
  assert.equal(lateZero.hasFinal, false);
  assert.equal(lateZero.finalCount, 0);
  assert.equal(lateZero.count, 1); // still counted as a submission, just not a final score
  // After the grace window the aged late zero settles into a final 0.
  const aged = buildStarIndex(groups, { now: NOW + LATE_SCORED_GRACE_MS + 60 * 1000 });
  assert.equal(aged.stars.find((star) => star.id === 'late-zero').hasFinal, true);
  const trail = buildTrail(groups.find((group) => group.challenge.id === 'late-zero'), { now: NOW });
  assert.deepEqual(trail.lanes.flatMap((lane) => lane.points), []); // no dated final scores → no points plotted
});

test('submissions without a valid time are counted but never plotted', () => {
  const items = [
    attempt(51, 'loop', '马拉松', '2026-06-05T10:00:00+08:00', 30, 100, ['bohr-product']),
    { id: 62, challengeId: 'loop', challengeTitleZh: '马拉松', baseUrl: 'https://play.bohrium.com/api',
      score: 40, status: 'final', scoringState: { state: 'final', scoreIsFinal: true, displayScore: 40, scoreMax: 100 },
      competitions: ['bohr-product'] },
  ];
  const groups = buildGroups(items);
  const index = buildStarIndex(groups, { now: NOW });
  const star = index.stars[0];
  assert.equal(star.count, 2);
  assert.equal(star.firstAt, Date.parse('2026-06-05T10:00:00+08:00'));
  const trail = buildTrail(groups[0], { now: NOW });
  assert.equal(trail.lanes[0].points.length, 1);
  assert.equal(trail.undated, 1);
  // A challenge whose only submission is undated lands in the 时间未知 zone.
  const undatedOnly = buildStarIndex(buildGroups([items[1]]), { now: NOW });
  assert.equal(undatedOnly.unknown.length, 1);
  assert.equal(undatedOnly.stars[0].dated, false);
  assert.equal(undatedOnly.months.length, 0);
});

test('filtering dims without reordering: stars keep index order and only visibility changes', () => {
  const index = buildStarIndex(buildGroups(sampleParticipantHistory(NOW)), { now: NOW });
  const orderBefore = index.stars.map((star) => star.id);
  const all = filterStars(index, {});
  assert.equal(all.challengeCount, index.stars.length);
  const searched = filterStars(index, { search: 'Marathon' });
  assert.deepEqual(searched.visibleIds, ['marathon-loop']);
  assert.equal(searched.challengeCount, 1);
  assert.equal(searched.attemptCount, 7); // six dated + one undated
  const competition = filterStars(index, { competition: 'scientific-facilities' });
  assert.deepEqual(competition.visibleIds, ['orbit-tune']);
  const combined = filterStars(index, { search: 'XRD', competition: 'pku' });
  assert.deepEqual(combined.visibleIds, ['xrd-refine-7']);
  assert.equal(filterStars(index, { competition: 'nope' }).challengeCount, 0);
  assert.deepEqual(index.stars.map((star) => star.id), orderBefore);
});

test('sample data covers every acceptance group', () => {
  const index = buildStarIndex(buildGroups(sampleParticipantHistory(NOW)), { now: NOW });
  const ids = index.stars.map((star) => star.id);
  for (const id of ['xrd-refine-7', 'agent-cli-bench', 'orbit-tune', 'marathon-loop', 'late-zero-case', 'physics-sim-zero', 'no-comp-task', 'undated-only']) {
    assert.ok(ids.includes(id), `sample misses ${id}`);
  }
  assert.ok(index.competitions.includes('bohr-product') && index.competitions.includes('pku')
    && index.competitions.includes('scientific-facilities'));
  assert.equal(index.unknown.length, 1); // undated-only
  assert.equal(index.stars.find((star) => star.id === 'marathon-loop').size, 2); // 5+ tier
  assert.equal(index.stars.find((star) => star.id === 'no-comp-task').competitions.length, 0);
  assert.equal(index.stars.find((star) => star.id === 'agent-cli-bench').count, 3);
  const orbitTrail = buildTrail(index.stars.find((star) => star.id === 'orbit-tune'), { now: NOW });
  assert.deepEqual(orbitTrail.lanes.map((lane) => lane.scoreMax), [10, 100]);
});
