import { attemptScore, compareAttemptRevisions, supersedesTransientLateZero } from '../../../lib/task/evidence.js';

// V1 star-map prototype (issue #256). Pure functions over synthetic or user-visible
// attempt summaries; no React, no platform requests, no fabricated platform data.

const BJ_OFFSET_MS = 8 * 60 * 60 * 1000;
const parseTime = (value) => {
  const time = Date.parse(value);
  return Number.isFinite(time) ? time : undefined;
};

// 'YYYY-MM' of an instant in Beijing time, matching the user-facing time zone of the page.
const monthOf = (time) => {
  const shifted = new Date(time + BJ_OFFSET_MS);
  return `${shifted.getUTCFullYear()}-${String(shifted.getUTCMonth() + 1).padStart(2, '0')}`;
};

const monthLabel = (month) => month; // ring labels keep the compact YYYY-MM form.

/**
 * Collapse duplicate summaries of the same attempt, reusing the platform evidence
 * helpers: `supersedesTransientLateZero` lets a newer row overwrite a transient
 * late-scored zero at the same revision, and `compareAttemptRevisions` orders
 * everything else.
 */
function collapseRows(rows, { now }) {
  const byId = new Map();
  for (const row of rows) {
    const key = String(row?.id ?? '');
    if (!key) continue;
    const previous = byId.get(key);
    if (!previous) { byId.set(key, row); continue; }
    const order = compareAttemptRevisions(previous, row);
    if (order > 0) { byId.set(key, row); continue; }
    if (order === 0 && supersedesTransientLateZero(previous, row, { now })) byId.set(key, row);
  }
  return [...byId.values()];
}

/**
 * Build the star index from per-challenge groups:
 * `groups` = [{ key, challenge: { id, title, baseUrl }, rows: [attempt summaries] }].
 * Returns { stars, months, unknown, totals, competitions }.
 * - One star per String(challengeId); competitions are a union counted once.
 * - Star size has three tiers by submission count: 1 / 2-4 / 5+.
 * - hasFinal (real final scores only; attemptScore already excludes transient zeros)
 *   decides filled vs hollow.
 * - firstAt -> month -> concentric rings, earliest innermost, only months with records.
 * - Angle = uniform within a ring plus a fixed offset, ordered by challengeId, so
 *   filtering only dims stars and never re-sorts them.
 */
export function buildStarIndex(groups, { now = Date.now() } = {}) {
  const byChallenge = new Map();
  for (const group of Array.isArray(groups) ? groups : []) {
    const id = String(group?.challenge?.id ?? '');
    if (!id) continue;
    const title = group.challenge.titleZh || group.challenge.title || id;
    const rows = Array.isArray(group.rows) ? group.rows.filter(Boolean) : [];
    const existing = byChallenge.get(id);
    if (existing) existing.rows.push(...rows);
    else byChallenge.set(id, { id, title, rows });
  }
  const stars = [];
  for (const { id, title, rows } of byChallenge.values()) {
    const merged = collapseRows(rows, { now });
    const competitions = [...new Set(merged.flatMap((row) => Array.isArray(row.competitions) ? row.competitions.map(String) : []))].sort();
    const dated = merged.map((row) => parseTime(row.createdAt)).filter((time) => time !== undefined);
    const finalRows = merged.filter((row) => attemptScore(row, { now }).scoreIsFinal);
    const firstAt = dated.length ? Math.min(...dated) : undefined;
    stars.push({
      id, title, competitions,
      rows: merged,
      count: merged.length,
      finalCount: finalRows.length,
      hasFinal: finalRows.length > 0,
      size: merged.length >= 5 ? 2 : merged.length >= 2 ? 1 : 0,
      firstAt,
      lastAt: dated.length ? Math.max(...dated) : undefined,
      month: firstAt !== undefined ? monthOf(firstAt) : undefined,
      dated: dated.length > 0,
    });
  }
  const months = [...new Set(stars.filter((star) => star.month !== undefined).map((star) => star.month))].sort();
  const ringOf = new Map(months.map((month, index) => [month, index]));
  for (const star of stars) {
    star.ring = star.month !== undefined ? ringOf.get(star.month) : undefined;
  }
  const ANGLE_OFFSET = Math.PI / 8;
  for (let ring = 0; ring < months.length; ring += 1) {
    const ringStars = stars.filter((star) => star.ring === ring)
      .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    ringStars.forEach((star, index) => {
      star.angle = ANGLE_OFFSET + (2 * Math.PI * index) / ringStars.length;
    });
  }
  const unknown = stars.filter((star) => !star.dated);
  const totals = {
    challenges: stars.length,
    attempts: stars.reduce((sum, star) => sum + star.count, 0),
    finals: stars.reduce((sum, star) => sum + star.finalCount, 0),
  };
  const competitions = [...new Set(stars.flatMap((star) => star.competitions))].sort();
  return { stars, months: months.map((month) => ({ key: month, label: monthLabel(month) })), unknown, totals, competitions };
}

/** Group flat attempt summaries into the per-challenge groups the star index consumes. */
export function buildGroups(items) {
  const byKey = new Map();
  for (const item of Array.isArray(items) ? items : []) {
    if (!item || !item.challengeId) continue;
    const id = String(item.challengeId);
    const baseUrl = item.baseUrl ?? '';
    const key = JSON.stringify([baseUrl, id]);
    if (!byKey.has(key)) byKey.set(key, { key, challenge: { id, title: item.challengeTitleZh || item.challengeTitle || id, baseUrl }, rows: [] });
    byKey.get(key).rows.push(item);
  }
  return [...byKey.values()];
}

/**
 * Score trail for one challenge. Lanes split by scoreMax (unknown maxima get their
 * own lane); points are final scores with a valid time only; the step line is the
 * running best; a point marks "new record" only when strictly greater than the previous
 * best. No cross-scale comparison and no overall best.
 */
export function buildTrail(group, { now = Date.now() } = {}) {
  const merged = collapseRows(Array.isArray(group?.rows) ? group.rows.filter(Boolean) : [], { now });
  const lanes = new Map();
  let undated = 0;
  for (const row of merged) {
    const { scoring, scoreIsFinal, finalScore } = attemptScore(row, { now });
    const hasMax = Number.isFinite(scoring.scoreMax) && scoring.scoreMax > 0;
    const key = hasMax ? String(scoring.scoreMax) : 'unknown';
    if (!lanes.has(key)) lanes.set(key, { scoreMax: hasMax ? scoring.scoreMax : undefined, points: [] });
    const lane = lanes.get(key);
    if (parseTime(row.createdAt) === undefined) { undated += 1; lane.undated = (lane.undated ?? 0) + 1; continue; }
    if (!scoreIsFinal) continue; // final scores only; transient zeros never plot
    lane.points.push({ id: row.id, t: parseTime(row.createdAt), score: finalScore, scoreMax: lane.scoreMax, row });
  }
  const result = [];
  for (const key of [...lanes.keys()].sort((a, b) => (a === 'unknown' ? Infinity : Number(a)) - (b === 'unknown' ? Infinity : Number(b)))) {
    const lane = lanes.get(key);
    lane.points.sort((a, b) => a.t - b.t || (Number(a.id) || 0) - (Number(b.id) || 0));
    let best = -Infinity;
    let bestId;
    for (const point of lane.points) {
      point.record = point.score > best;
      if (point.score > best) { best = point.score; bestId = String(point.id); }
    }
    result.push({
      key,
      scoreMax: lane.scoreMax,
      points: lane.points,
      undated: lane.undated ?? 0,
      first: lane.points[0],
      best: lane.points.find((point) => String(point.id) === bestId),
      latest: lane.points[lane.points.length - 1],
    });
  }
  return { lanes: result, undated };
}

/**
 * Filter stars by free-text search and one competition tag. Filtering only dims:
 * visibleIds drives opacity in the view; ordering inside the index never changes.
 */
export function filterStars(index, { search = '', competition = '' } = {}) {
  const query = String(search ?? '').trim().toLowerCase();
  const visible = index.stars.filter((star) => (competition ? star.competitions.includes(competition) : true)
    && (!query || star.title.toLowerCase().includes(query) || star.id.toLowerCase().includes(query)));
  return {
    visibleIds: visible.map((star) => star.id),
    challengeCount: visible.length,
    attemptCount: visible.reduce((sum, star) => sum + star.count, 0),
  };
}

const finalScore = (score, scoreMax, extra = {}) => ({ state: 'final', scoreIsFinal: true, displayScore: score, scoreMax, ...extra });
const attempt = (id, challengeId, titleZh, createdAt, score, scoreMax, competitions, extra = {}) => ({
  id, challengeId, challengeTitleZh: titleZh, baseUrl: 'https://play.bohrium.com/api', createdAt,
  score, scoringState: finalScore(score, scoreMax), competitions, status: 'final', identity: 'self', ...extra,
});

/**
 * Synthetic sample covering the acceptance groups: one challenge in two competitions,
 * same-scale 50-80-60, scale change 60/100 -> 8/10, a transient late-scored zero, a real
 * final 0, a 5+ attempt challenge, an untagged challenge, and undated submissions.
 * Challenge titles are sample data (not UI strings) and stay ASCII so the i18n guard
 * does not read them as raw Chinese UI literals.
 */
export function sampleParticipantHistory(now = Date.now()) {
  const day = (monthDay, hour = 10, minute = 0) => `2026-${monthDay}T${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}:00+08:00`;
  const recent = new Date(now - 3 * 60 * 1000).toISOString(); // inside the late-zero grace window
  return [
    // Same challenge in two competitions — counted once, competitions union shown.
    attempt(11, 'xrd-refine-7', 'XRD pattern refinement', day('08-02'), 72, 100, ['bohr-product', 'pku']),
    // Same-scale 50→80→60: record only at 80, latest final is 60.
    attempt(21, 'agent-cli-bench', 'Agent CLI benchmark', day('07-12'), 50, 100, ['bohr-product']),
    attempt(22, 'agent-cli-bench', 'Agent CLI benchmark', day('08-01'), 80, 100, ['bohr-product']),
    attempt(23, 'agent-cli-bench', 'Agent CLI benchmark', day('09-05'), 60, 100, ['bohr-product']),
    // Scale changed between submissions: two lanes, no cross-scale comparison.
    attempt(31, 'orbit-tune', 'Orbit parameter tuning', day('07-20'), 60, 100, ['scientific-facilities']),
    attempt(32, 'orbit-tune', 'Orbit parameter tuning', day('08-18'), 8, 10, ['scientific-facilities']),
    // Transient late-scored zero: never plotted.
    { id: 41, challengeId: 'late-zero-case', challengeTitleZh: 'Late-scored zero trap', baseUrl: 'https://play.bohrium.com/api',
      createdAt: recent, score: 0, status: 'late_scored', scoringState: { state: 'late_scored', displayScore: 0 }, competitions: ['bohr-product'] },
    // Real finalized zero: drawn, filled.
    attempt(42, 'physics-sim-zero', 'Physics simulation zero log', day('06-30'), 0, 100, ['bohr-product']),
    // 5+ attempts challenge → largest size tier.
    attempt(51, 'marathon-loop', 'Marathon iteration sprint', day('06-05'), 30, 100, ['bohr-product']),
    attempt(52, 'marathon-loop', 'Marathon iteration sprint', day('06-25'), 45, 100, ['bohr-product']),
    attempt(53, 'marathon-loop', 'Marathon iteration sprint', day('07-15'), 55, 100, ['bohr-product']),
    attempt(54, 'marathon-loop', 'Marathon iteration sprint', day('08-08'), 70, 100, ['bohr-product']),
    attempt(55, 'marathon-loop', 'Marathon iteration sprint', day('09-01'), 76, 100, ['bohr-product']),
    attempt(56, 'marathon-loop', 'Marathon iteration sprint', day('09-20'), 78, 100, ['bohr-product']),
    // Challenge without competition tags stays on the map.
    attempt(61, 'no-comp-task', 'Untagged sample task', day('09-10'), 88, 100, undefined),
    // Undated submission: counted in totals, never plotted on a ring or trail.
    { id: 62, challengeId: 'marathon-loop', challengeTitleZh: 'Marathon iteration sprint', baseUrl: 'https://play.bohrium.com/api',
      score: 40, status: 'final', scoringState: finalScore(40, 100), competitions: ['bohr-product'] },
    // Challenge whose only submission has no valid time → time-unknown zone.
    { id: 63, challengeId: 'undated-only', challengeTitleZh: 'Time-unknown sample task', baseUrl: 'https://play.bohrium.com/api',
      score: 66, status: 'final', scoringState: finalScore(66, 100), competitions: ['pku'] },
  ];
}
