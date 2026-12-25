import { attemptScore, parsePlatformTime } from '../../../lib/task/evidence.js';
import { clamp } from './layout.js';

function attemptNumericScore(item) {
  if (!item || typeof item !== 'object') return null;
  const parsed = attemptScore(item);
  return Number.isFinite(parsed.finalScore) ? parsed.finalScore : null;
}

export function attemptTimestampMs(item) {
  const candidates = [item?.createdAt, item?.submittedAt, item?.updatedAt];
  for (const value of candidates) {
    if (typeof value === 'number' && Number.isFinite(value)) return value;
    if (typeof value === 'string' && value.trim()) {
      const ms = parsePlatformTime(value) ?? Date.parse(value);
      if (Number.isFinite(ms)) return ms;
    }
  }
  return null;
}

function formatShortDate(item) {
  if (typeof item?.date === 'string' && item.date.trim()) {
    const trimmed = item.date.trim();
    if (/^\d{1,2}\/\d{1,2}$/.test(trimmed)) return trimmed;
    const parsed = parsePlatformTime(trimmed) ?? Date.parse(trimmed);
    if (Number.isFinite(parsed)) {
      const date = new Date(parsed);
      return `${String(date.getMonth() + 1).padStart(2, '0')}/${String(date.getDate()).padStart(2, '0')}`;
    }
  }
  const ms = attemptTimestampMs(item);
  if (ms === null) return '';
  const date = new Date(ms);
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const dd = String(date.getDate()).padStart(2, '0');
  return `${mm}/${dd}`;
}

// Build decimal ceilings directly to avoid rounding tiny scales down to zero.
function niceCeiling(value) {
  const exponent = value.toExponential().split('e')[1];
  for (const step of [1, 2, 5, 10]) {
    const ceiling = Number(`${step}e${exponent}`);
    if (ceiling >= value) return Math.min(ceiling, Number.MAX_VALUE);
  }
  return value;
}

function resolveYMax(maxObserved, scoreMax) {
  if (Number.isFinite(scoreMax) && scoreMax > 0) return niceCeiling(Math.max(scoreMax, maxObserved));
  if (maxObserved > 100) return Math.min(Math.ceil(maxObserved / 20) * 20, Number.MAX_VALUE);
  return maxObserved > 0 && maxObserved <= 10 ? niceCeiling(maxObserved) : 100;
}

export function computeProgressFrontier(attempts, { sota, scoreMax, width = 296, height = 122 } = {}) {
  const padR = 12;
  const padT = 16;
  const padB = 22;

  const raw = (Array.isArray(attempts) ? attempts : [])
    .map((item, originalIndex) => {
      const score = attemptNumericScore(item);
      if (!Number.isFinite(score)) return null;
      return {
        item,
        score,
        id: item.id ?? item.attemptId ?? item.n ?? originalIndex + 1,
        time: attemptTimestampMs(item),
        date: formatShortDate(item),
        originalIndex,
      };
    })
    .filter(Boolean);

  // Sort chronologically (oldest -> newest) with a strict total order so
  // mixed timed/untimed or mixed numeric/string IDs never violate transitivity.
  raw.sort((a, b) => {
    if ((a.time === null) !== (b.time === null)) return a.time === null ? 1 : -1;
    if (a.time !== null && b.time !== null && a.time !== b.time) return a.time - b.time;
    const aid = Number(a.id);
    const bid = Number(b.id);
    const aNum = Number.isFinite(aid);
    const bNum = Number.isFinite(bid);
    if (aNum !== bNum) return aNum ? -1 : 1;
    if (aNum && bNum && aid !== bid) return aid - bid;
    return a.originalIndex - b.originalIndex;
  });

  const maxObserved = Math.max(
    0,
    ...raw.map((entry) => entry.score),
    Number.isFinite(sota) ? sota : 0,
  );
  const yMax = resolveYMax(maxObserved, scoreMax);
  const ticks = yMax / 2 > 0 ? [0, yMax / 2, yMax] : [0, yMax];
  // Reserve six units per 9px monospace character plus the label gap and inset.
  const padL = Math.max(28, ...ticks.map((tick) => 8 + String(tick).length * 6));

  const toX = (index) => (raw.length <= 1
    ? (padL + width - padR) / 2
    : padL + (index / (raw.length - 1)) * (width - padL - padR));
  const toY = (value) => padT + (1 - clamp(value, 0, yMax) / yMax) * (height - padT - padB);

  let best = -Infinity;
  const stepCoords = [];
  const points = raw.map((entry, index) => {
    const x = toX(index);
    const y = toY(entry.score);
    const isBest = entry.score > best;
    if (isBest) {
      if (stepCoords.length) stepCoords.push(`${x.toFixed(1)},${toY(best).toFixed(1)}`);
      best = entry.score;
      stepCoords.push(`${x.toFixed(1)},${toY(best).toFixed(1)}`);
    } else if (index === raw.length - 1) {
      stepCoords.push(`${x.toFixed(1)},${toY(best).toFixed(1)}`);
    }
    return {
      ...entry,
      n: index + 1,
      x,
      y,
      isBest,
    };
  });

  const sotaY = Number.isFinite(sota) ? toY(sota) : null;
  return {
    width,
    height,
    padL,
    padR,
    padT,
    padB,
    yMax,
    ticks,
    points,
    stepCoords,
    bestScore: Number.isFinite(best) ? best : null,
    sota: Number.isFinite(sota) ? sota : null,
    sotaY,
    toY,
  };
}

export function scoreProgressOf({ bestScore, sota, scoreMax } = {}) {
  if (!Number.isFinite(bestScore) || bestScore < 0) return null;
  if (Number.isFinite(sota) && sota > 0) {
    return {
      mode: 'sota',
      pct: clamp(bestScore / sota, 0, 1),
      denominator: sota,
    };
  }
  if (bestScore === 0) {
    return {
      mode: 'score',
      pct: 0,
      denominator: Number.isFinite(scoreMax) && scoreMax > 0 ? scoreMax : 100,
    };
  }
  const fallbackMax = Number.isFinite(scoreMax) && scoreMax > 0
    ? Math.max(scoreMax, bestScore)
    : (bestScore <= 1 ? 1 : bestScore <= 10 ? 10 : Math.max(100, bestScore));
  return {
    mode: 'score',
    pct: clamp(bestScore / fallbackMax, 0, 1),
    denominator: fallbackMax,
  };
}
