import { attemptScore, parsePlatformTime, compareAttemptRevisions, supersedesTransientLateZero } from '../../../lib/task/evidence.js';

export function compactScore(score, decimals = 2) {
  if (!Number.isFinite(score)) return score;
  const factor = 10 ** decimals;
  const rounded = Math.round((score + Number.EPSILON) * factor) / factor;
  return rounded === 0 && score !== 0 ? Number(score.toPrecision(2)) : rounded;
}

function niceStep(range) {
  if (!Number.isFinite(range) || range <= 0) return 1;
  const rough = range / 2;
  const power = 10 ** Math.floor(Math.log10(rough));
  const scaled = rough / power;
  const step = scaled <= 1 ? 1 : scaled <= 2 ? 2 : scaled <= 5 ? 5 : 10;
  return step * power;
}

export function formatAxisTick(value) {
  if (!Number.isFinite(value)) return '';
  if (value === 0) return '0';
  const abs = Math.abs(value);
  if (abs < 0.01) return String(Number(value.toPrecision(2)));
  if (abs < 1) return String(Number(value.toPrecision(3)));
  return String(compactScore(value, 2));
}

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

export function groupKey(item) {
  return JSON.stringify([item.baseUrl ?? '', String(item.challengeId)]);
}

export function buildGroups(items) {
  const byKey = new Map();
  for (const item of Array.isArray(items) ? items : []) {
    if (!item || !item.challengeId) continue;
    const id = String(item.challengeId);
    const baseUrl = item.baseUrl ?? '';
    const key = groupKey(item);
    if (!byKey.has(key)) byKey.set(key, { key, challenge: { id, title: item.challengeTitleZh || item.challengeTitle || id, baseUrl }, rows: [] });
    byKey.get(key).rows.push(item);
  }
  return [...byKey.values()];
}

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
    if (!Number.isFinite(parsePlatformTime(row.createdAt))) { undated += 1; lane.undated = (lane.undated ?? 0) + 1; continue; }
    if (!scoreIsFinal || !Number.isFinite(finalScore)) continue;
    lane.points.push({ id: row.id, t: parsePlatformTime(row.createdAt), score: finalScore, scoreMax: lane.scoreMax, row });
  }
  const result = [];
  for (const key of [...lanes.keys()].sort((a, b) => (a === 'unknown' ? Infinity : Number(a)) - (b === 'unknown' ? Infinity : Number(b)))) {
    const lane = lanes.get(key);
    lane.points.sort((a, b) => a.t - b.t || (Number(a.id) || 0) - (Number(b.id) || 0));
    let best = -Infinity;
    let bestId;
    for (const point of lane.points) {
      point.record = best !== -Infinity && point.score > best;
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
  return { lanes: result.filter((lane) => lane.points.length), undated };
}

export function computeScoreChartGeometry(lane, { sota } = {}) {
  const scores = lane.points.map((p) => p.score);
  const allValues = Number.isFinite(sota) ? [...scores, sota] : scores;
  const dataMin = Math.min(...allValues);
  const dataMax = Math.max(...allValues);
  const scoreMax = Number.isFinite(lane.scoreMax) && lane.scoreMax > 0 ? lane.scoreMax : undefined;

  const rawSpan = dataMax - dataMin;
  const minSpan = Math.max(Math.abs(dataMax) * 0.12, dataMax <= 1 && dataMax > 0 ? Math.max(dataMax * 0.25, 0.001) : 4);
  const span = Math.max(rawSpan, minSpan);
  const step = niceStep(span);

  let low = Math.floor((dataMin - span * 0.18) / step) * step;
  if (dataMin >= 0) low = Math.max(0, low);
  let high = Math.ceil((dataMax + span * 0.22) / step) * step;
  if (high <= low) high = low + step * 2;
  if (scoreMax !== undefined && dataMax <= scoreMax && high > scoreMax && (scoreMax - dataMax) >= span * 0.12) {
    high = scoreMax;
  }

  const mid = Number(((low + high) / 2).toPrecision(6));
  const ticks = [...new Set([low, mid, high])];
  const tickLabels = ticks.map(formatAxisTick);

  const width = Math.max(520, lane.points.length * 88);
  const height = 186;
  const left = Math.max(46, ...tickLabels.map((label) => 16 + label.length * 7));
  const right = 42;
  const top = 30;
  const bottom = height - 42;

  const toY = (score) => bottom - ((score - low) / (high - low || 1)) * (bottom - top);
  const sotaY = Number.isFinite(sota) ? toY(sota) : null;

  const stepCoords = [];
  let peak;
  const points = lane.points.map((point, i) => {
    const x = lane.points.length === 1
      ? (left + width - right) / 2
      : left + (i * (width - left - right)) / (lane.points.length - 1);
    const y = toY(point.score);
    const isBest = i === 0 || point.record;
    if (isBest && i) stepCoords.push(`${x.toFixed(1)},${toY(peak).toFixed(1)}`);
    if (isBest) peak = point.score;
    if (isBest || i === lane.points.length - 1) stepCoords.push(`${x.toFixed(1)},${toY(peak).toFixed(1)}`);

    const aboveY = y - 12;
    const belowY = y + 19;
    const hitsSotaAbove = sotaY !== null && Math.abs(aboveY - sotaY) < 13;
    const hitsTop = aboveY < top - 10;
    const hitsSotaBelow = sotaY !== null && Math.abs(belowY - sotaY) < 13;
    const labelBelow = (hitsSotaAbove || hitsTop) && belowY <= bottom - 4 && !hitsSotaBelow;
    const labelY = labelBelow ? belowY : aboveY;

    return { ...point, x, y, isBest, labelY, labelBelow };
  });

  const sotaLabelY = sotaY === null ? null : (sotaY - 7 < top - 12 ? sotaY + 14 : sotaY - 6);

  return {
    width,
    height,
    left,
    right,
    top,
    bottom,
    low,
    high,
    ticks,
    points,
    stepCoords,
    bestScore: lane.best?.score,
    sotaY,
    sotaLabelY,
    toY,
  };
}
