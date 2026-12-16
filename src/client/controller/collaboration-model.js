import { msg } from '../shared/preferences.js';
import { taskCaption } from './task-caption.js';
import { taskTone } from './task-presentation.js';

export function challengeKey(challenge) {
  return challenge?.id && challenge?.baseUrl ? JSON.stringify([challenge.baseUrl, challenge.id]) : null;
}

export function challengeTitle(challenge) {
  return msg(challenge.titleZh || challenge.title, challenge.title || challenge.titleZh) || challenge.id;
}

export function workerTitle(row) {
  return row.label || row.childId;
}

export function workerCaption(row) {
  return taskCaption(row);
}

export function collaboration(row) {
  return { role: row.collaboration?.role ?? row.role, dependsOn: row.collaboration?.dependsOn ?? row.dependsOn,
    reviews: row.collaboration?.reviews ?? row.reviews };
}

export function workerColumn(row) {
  row = collaboration(row);
  if (['plan', 'baseline', 'planner', 'decompose'].includes(row.role)) return 1;
  if (['reviewer', 'review'].includes(row.role) || row.reviews?.length) return 3;
  return 2;
}

export function groupRelations(rows) {
  const ids = new Set(rows.map((row) => row.childId));
  return rows.flatMap((row) => [
    ...[...new Set(collaboration(row).dependsOn ?? [])].filter((id) => id !== row.childId && ids.has(id))
      .map((id) => ({ key: JSON.stringify(['depends', row.childId, id]), from: id, to: row.childId, owner: row.childId, kind: 'depends' })),
    ...(collaboration(row).reviews ?? []).map((review) => typeof review === 'string' ? { childId: review } : review)
      .filter((review, index, reviews) => review.childId !== row.childId && ids.has(review.childId)
        && reviews.findIndex((item) => item.childId === review.childId) === index)
      .map((review) => ({ key: JSON.stringify(['reviews', row.childId, review.childId]), from: row.childId,
        to: review.childId, owner: row.childId, kind: 'reviews', verdict: review.verdict })),
  ]);
}

export function groupRunning(group) {
  return group.rows.filter((row) => row.state === 'running').length;
}

export function groupTone(group) {
  if (groupRunning(group)) return 'running';
  if (group.rows.some((row) => ['failed', 'error'].includes(row.state) || taskTone(row) === 'error')) return 'error';
  return 'done';
}

export function groupHistorical(group) {
  return group.rows.every((row) => !['running', 'waiting', 'attention', 'failed', 'error'].includes(row.state));
}

export function groupUpdated(group) {
  return Math.max(0, ...group.rows.map(workerUpdated));
}

export const RECENT_COMPLETED_LIMIT = 3;


export function workerUpdated(row) {
  const timestamps = [row.updatedAt, row.liveEnd?.updatedAt, row.liveEnd?.endedAt, row.activeSince, row.createdAt];
  return Math.max(0, ...timestamps.map((stamp) => typeof stamp === 'number' || typeof stamp === 'string'
    ? new Date(stamp).getTime() || 0 : 0));
}

