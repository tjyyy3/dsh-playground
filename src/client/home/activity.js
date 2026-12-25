import { summarizeActivity } from '../../../lib/submission/activity.js';
import { beijingDate, parsePlatformTime } from '../../../lib/submission/policy.js';
import { samePlatform } from '../catalog/progress.js';

const newest = (a, b) => (parsePlatformTime(b.createdAt) || 0) - (parsePlatformTime(a.createdAt) || 0) || b.id - a.id;

export function personalActivity(result, account, webBase) {
  if (!result?.ok || !result.byId) return { failed: true };
  const challenges = [];
  const days = new Map();
  const events = [];
  let total = 0;
  let partial = false;
  let latestScore;
  for (const [id, history] of Object.entries(result.byId)) {
    if (history.baseUrl && !samePlatform(history.baseUrl, webBase)) continue;
    const items = history.items?.filter((item) => Number.isSafeInteger(item?.id) && item.id > 0
      && String(item.authorId) === String(account) && String(item.challengeId ?? id) === id).sort(newest);
    if (!items?.length) continue;
    // Never attach an unpaged count or score to a different account's page.
    const completePage = items.length === history.items.length;
    const counts = completePage && history.submissionCounts;
    const count = Number.isSafeInteger(counts?.lifetime) && counts.lifetime >= items.length ? counts.lifetime : items.length;
    const activity = (completePage && history.activity) || summarizeActivity(items);
    const incomplete = Boolean(history.partial || !completePage || (!history.activity && (history.nextCursor || count > items.length)));
    partial ||= incomplete || counts?.partialReasons?.includes('time_unknown') || items.some((item) => !beijingDate(item.createdAt));
    const first = items[0];
    const challenge = { id, title: first.challengeTitle, titleZh: first.challengeTitleZh };
    challenges.push({ challenge, first, count, best: activity.best, incomplete });
    total += count;
    for (const [day, value] of Object.entries(activity.days)) days.set(day, (days.get(day) ?? 0) + value);
    for (const event of activity.recent) events.push({ ...event, challenge });
    if (activity.latestScore && (!latestScore || newest(activity.latestScore, latestScore) < 0)) latestScore = activity.latestScore;
  }
  if (!challenges.length && Object.keys(result.byId).length) return { failed: true };
  challenges.sort((a, b) => newest(a.first, b.first));
  return { challenges, days, total, partial, events: events.sort(newest).slice(0, 4), latestScore };
}
