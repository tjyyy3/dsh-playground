import { DAY_MS } from '../../../lib/submission/activity.js';
import { beijingDate } from '../../../lib/submission/policy.js';

export const HEATMAP_WEEKS = 20;

function parseUtcDay(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  return Date.UTC(y, m - 1, d);
}

function isoFromUtcMs(ms) {
  return new Date(ms).toISOString().slice(0, 10);
}

export function adaptiveHeatmapLevel(count, peak) {
  if (!Number.isFinite(count) || count <= 0) return 0;
  if (!Number.isFinite(peak) || peak <= 1) return 4;
  if (peak === 2) return count >= 2 ? 4 : 2;
  if (peak === 3) return count === 1 ? 1 : count === 2 ? 3 : 4;
  const ratio = count / peak;
  if (ratio <= 0.25) return 1;
  if (ratio <= 0.5) return 2;
  if (ratio <= 0.75) return 3;
  return 4;
}

export function buildContributionCalendar(daysMap, now = Date.now(), weeks = HEATMAP_WEEKS) {
  const todayIso = beijingDate(now) || isoFromUtcMs(now);
  const todayMs = parseUtcDay(todayIso);
  const todayDow = new Date(todayMs).getUTCDay(); // 0 = Sun .. 6 = Sat
  const startMs = todayMs - (todayDow + (weeks - 1) * 7) * DAY_MS;

  const cells = [];
  const positive = [];
  let total = 0;
  for (let col = 0; col < weeks; col += 1) {
    for (let row = 0; row < 7; row += 1) {
      const ms = startMs + (col * 7 + row) * DAY_MS;
      if (ms > todayMs) continue;
      const date = isoFromUtcMs(ms);
      const count = daysMap instanceof Map ? (daysMap.get(date) ?? 0) : (daysMap?.[date] ?? 0);
      if (count > 0) {
        positive.push(count);
        total += count;
      }
      cells.push({ col, row, date, count, month: new Date(ms).getUTCMonth() });
    }
  }

  positive.sort((a, b) => a - b);
  const peak = positive.length >= 10
    ? positive[Math.floor((positive.length - 1) * 0.95)]
    : (positive.at(-1) ?? 0);

  const months = [];
  let prevMonth = -1;
  let lastLabelCol = -3;
  for (let col = 0; col < weeks; col += 1) {
    const first = cells.find((cell) => cell.col === col);
    if (!first) continue;
    if (first.month !== prevMonth) {
      prevMonth = first.month;
      if (col - lastLabelCol >= 2) {
        months.push({ col, month: first.month });
        lastLabelCol = col;
      }
    }
  }

  return {
    weeks,
    total,
    peak,
    months,
    cells: cells.map((cell) => ({ ...cell, level: adaptiveHeatmapLevel(cell.count, peak) })),
  };
}
