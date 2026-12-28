import { attemptScore, attemptWorkerStatus, attemptZeroReason, formatWaitDuration, isLongQueueWaitWithoutWorker } from '../../../lib/task/evidence.js';
import { currentLanguage, msg } from '../shared/preferences.js';
import { stateLabel, zhText } from '../shared/locale.js';
import { h } from '../shared/react.js';

export function quotaBadge(attempt) {
  if (attempt?.countsTowardQuota === false) {
    // Platform /attempts/{id} currently returns countsTowardQuota:false on scored community/special-track
    // submissions that still count toward track limits; suppress the misleading "No quota" pill once scored.
    if (attemptScore(attempt).scoreIsFinal) return null;
    return h('span', {
      className: 'pg-quota-pill',
      'data-quota': 'free',
      title: msg(
        '以平台返回的配额字段为准（未计入通用提交名额；部分专项赛另有独立限次规则，以题面与判题说明为准）',
        'Based on the platform quota field (does not count toward general quota; some special tracks enforce separate judge-side limits)',
      ),
    }, msg('不扣次', 'No quota'));
  }
  if (attempt?.countsTowardQuota === true) {
    return h('span', {
      className: 'pg-quota-pill',
      'data-quota': 'charged',
      title: msg(
        '以平台返回的配额字段为准（已计入通用提交名额；部分专项赛另有独立限次规则，以题面与判题说明为准）',
        'Based on the platform quota field (counts toward general quota; some special tracks enforce separate judge-side limits)',
      ),
    }, msg('占名额', 'Quota used'));
  }
  return null;
}

export function subtypeBadge(attempt) {
  const subtype = typeof attempt?.nonScoredSubtype === 'string' ? attempt.nonScoredSubtype.trim() : '';
  if (!subtype) return null;
  return h('span', { className: 'pg-subtype-pill', title: subtype }, subtype);
}

export function longQueueWaitHint(attempt) {
  if (!isLongQueueWaitWithoutWorker(attempt)) return null;
  return h('p', { className: 'pg-queue-hint', role: 'note' },
    msg(
      '等待已超过 2 小时且尚未观测到 Worker 接收。这并不直接意味着评测失败，建议核对赛题提交契约与打包格式，或在讨论区查看平台当前排队动态。',
      'Waiting over 2 hours without Worker receipt. This does not confirm a failure; consider checking the submission contract and packaging format, or checking platform queue updates in the discussion forum.',
    ));
}

export function scoringQueueBlock(attempt, { formatTime, t = zhText } = {}) {
  const queue = attempt?.scoringQueue;
  if (!queue || typeof queue !== 'object') return null;
  const format = (value) => (formatTime ? formatTime(value) : value);
  const items = [];
  if (queue.stage) items.push([msg('队列阶段', 'Queue stage'), stateLabel(queue.stage, t)]);
  if (Number.isFinite(queue.queuePosition)) items.push([msg('排队位次', 'Queue position'), `#${queue.queuePosition}`]);
  if (Number.isFinite(queue.waitingSeconds)) items.push([msg('已等待', 'Wait duration'), formatWaitDuration(queue.waitingSeconds, currentLanguage())]);
  if (queue.submittedAt) items.push([msg('入队时间', 'Queued at'), format(queue.submittedAt)]);
  items.push([
    msg('Worker 接收', 'Worker receipt'),
    queue.workerReceivedAt
      ? msg(`已接收 · ${format(queue.workerReceivedAt)}`, `Received · ${format(queue.workerReceivedAt)}`)
      : msg('尚未接收', 'Not received yet'),
  ]);
  return h('section', { className: 'pg-queue-box', 'aria-label': msg('排队进度', 'Scoring queue') },
    h('div', { className: 'pg-diag-heading' }, msg('排队进度', 'Scoring queue')),
    h('dl', { className: 'pg-diag-list' }, ...items.map(([label, value]) =>
      h('div', { key: label }, h('dt', null, label), h('dd', null, value)))),
    longQueueWaitHint(attempt));
}

export function evaluationDiagnosticsBlock(attempt) {
  const zeroReason = attemptZeroReason(attempt);
  const workerStatus = attemptWorkerStatus(attempt);
  const subtype = typeof attempt?.nonScoredSubtype === 'string' ? attempt.nonScoredSubtype.trim() : '';
  const items = [];
  if (subtype) items.push([msg('未计分子类型', 'Non-scored subtype'), subtype]);
  if (zeroReason) items.push([msg('零分原因', 'Zero-score reason'), zeroReason]);
  if (workerStatus) items.push([msg('Worker 状态', 'Worker status'), workerStatus]);
  if (!items.length) return null;
  return h('section', { className: 'pg-diag-box', 'aria-label': msg('评测诊断', 'Evaluation diagnostics') },
    h('div', { className: 'pg-diag-heading' }, msg('评测诊断', 'Evaluation diagnostics')),
    h('dl', { className: 'pg-diag-list' }, ...items.map(([label, value]) =>
      h('div', { key: label }, h('dt', null, label), h('dd', null, value)))));
}
