import { attemptScore } from '../task/evidence.js';
import { beijingDate } from './policy.js';

export const ACTIVITY_DAYS = 140;
export const DAY_MS = 86400000;

// The history endpoint is newest first. Keep repeat submissions in the calendar
// without sending a second page of attempt details for every challenge.
export function summarizeActivity(items, now = Date.now()) {
  const firstDay = beijingDate(now - (ACTIVITY_DAYS - 1) * DAY_MS);
  const today = beijingDate(now);
  const days = {};
  const recent = [];
  let best;
  let latestScore;
  for (const item of items) {
    const day = beijingDate(item.createdAt);
    if (day >= firstDay && day <= today) days[day] = (days[day] ?? 0) + 1;
    const { finalScore, scoring, failed } = attemptScore(item);
    if (!failed && !Number.isFinite(finalScore)) continue;
    const event = { id: item.id, createdAt: item.createdAt, score: finalScore, scoreMax: scoring.scoreMax, failed };
    if (recent.length < 4) recent.push(event);
    if (!failed) {
      latestScore ??= event;
      if (!best || finalScore > best.score) best = event;
    }
  }
  return { days, recent, best, latestScore };
}
