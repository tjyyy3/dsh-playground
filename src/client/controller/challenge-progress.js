import { attemptScore, taskAttemptScope } from '../../../lib/task/evidence.js';
import { msg } from '../shared/preferences.js';
import { receiptAttemptId, withHistoryAttempt } from '../tasks/attempts.js';
import { sortSubmissionRows, submissionStatus, uniqueAttemptOwner } from '../tasks/submit-evidence.js';
import { currentReply, taskEvidence } from './task-evidence.js';

export function challengeProgress(challenge, rows, workflows, ownerStates, account, platformAttempt) {
  const active = rows.find((row) => taskEvidence(row) === 'host');
  const milestones = active ? ['working'] : [];
  const ownerRow = (attempt) => {
    const id = uniqueAttemptOwner(ownerStates, attempt);
    return workflows.has(id) ? rows.find((row) => row.childId === id) : undefined;
  };
  const candidates = [];
  for (const row of rows) {
    const state = workflows.get(row.childId);
    const receipt = state?.receipt;
    const id = receiptAttemptId(receipt);
    if (!id || id === platformAttempt?.id || !receiptBelongsTo(receipt, account)) continue;
    const scope = taskAttemptScope(state);
    if (!challenge.baseUrl || scope.baseUrl !== challenge.baseUrl || scope.challengeId !== challenge.id) continue;
    candidates.push({ ...receipt, challengeId: challenge.id, baseUrl: scope.baseUrl, id });
  }
  if (platformAttempt) {
    const row = ownerRow(platformAttempt);
    const receipt = workflows.get(row?.childId)?.receipt;
    const merged = receiptAttemptId(receipt) === platformAttempt.id && receiptBelongsTo(receipt, account)
      ? withHistoryAttempt(platformAttempt, receipt, { latest: true }) : platformAttempt;
    candidates.unshift(merged);
  }
  candidates.sort((a, b) => Number(Number.isFinite(attemptScore(b).finalScore)) - Number(Number.isFinite(attemptScore(a).finalScore))
    || sortSubmissionRows(a, b));
  const best = candidates[0];
  if (best) {
    const row = ownerRow(best);
    const score = attemptScore(best);
    const status = submissionStatus(best);
    milestones.push('submitted');
    if (Number.isFinite(score.finalScore)) {
      milestones.push('scored');
      return { row, attempt: best, milestones, detail: msg(`#${best.id} · 最终分 ${score.finalScore}`, `#${best.id} · Final score ${score.finalScore}`) };
    }
    const label = { failed: msg('失败', 'Failed'), missing: msg('未收到评测包', 'Bundle missing'), created: msg('上传待核实', 'Upload unconfirmed'),
      evaluating: msg('评测中', 'Evaluating') }[status.key] || msg('状态未知', 'Status unknown');
    const reference = score.referenceScore == null ? null : msg(`参考分 ${score.referenceScore}`, `Provisional score ${score.referenceScore}`);
    return { row, attempt: best, milestones, detail: [`#${best.id}`, label, reference].filter(Boolean).join(' · ') };
  }
  return { milestones, row: rows.find(currentReply) ?? active ?? rows[0] };
}

function receiptBelongsTo(receipt, account) {
  if (account == null || receipt?.authorId == null) return false;
  return String(receipt.authorId) === String(account)
    || (receipt.tracked === true && receipt.identity === 'agent' && receipt.verifiedAccountId != null
      && String(receipt.verifiedAccountId) === String(account));
}
