import { attemptScore, compareAttemptRevisions, taskAttemptScope } from '../../../lib/task/evidence.js';
import { msg } from '../shared/preferences.js';
import { receiptAttemptId } from '../tasks/attempts.js';
import { sortSubmissionRows, submissionStatus, uniqueAttemptOwner } from '../tasks/submit-evidence.js';
import { currentReply, taskEvidence } from './task-evidence.js';

const sortChallengeAttempts = (a, b) =>
  Number(Number.isFinite(attemptScore(b).finalScore)) - Number(Number.isFinite(attemptScore(a).finalScore))
  || sortSubmissionRows(a, b);

export function challengeProgress(challenge, rows, receiptStates, ownerStates, account, platformAttempts = [], observations) {
  const active = rows.find((row) => ownerStates.get(row.childId)?.task?.mode !== 'author' && taskEvidence(row) === 'host');
  const milestones = active ? ['working'] : [];
  const ownerRow = (attempt) => {
    const id = uniqueAttemptOwner(ownerStates, attempt);
    return receiptStates.has(id) ? rows.find((row) => row.childId === id) : undefined;
  };
  const candidates = new Map(platformAttempts.map((attempt) => [attempt.id, attempt]));
  const receipts = new Map();
  for (const row of rows) {
    const state = receiptStates.get(row.childId);
    const receipt = state?.receipt;
    const id = receiptAttemptId(receipt);
    if (!id || !receiptBelongsTo(receipt, account)) continue;
    const scope = taskAttemptScope(state);
    if (!challenge.baseUrl || scope.baseUrl !== challenge.baseUrl || scope.challengeId !== challenge.id) continue;
    const before = receipts.get(id);
    // A missing row timestamp can make only one direction establish an order.
    const order = before ? Math.sign((compareAttemptRevisions(before, receipt) ?? 0)
      - (compareAttemptRevisions(receipt, before) ?? 0)) : 0;
    if (!before || order === 1 || (order !== -1 && Number.isFinite(attemptScore(receipt).finalScore)
      && !Number.isFinite(attemptScore(before).finalScore))) {
      receipts.set(id, receipt);
    }
  }
  for (const [id, receipt] of receipts) {
    const observed = candidates.get(id) ?? observations?.get(id);
    const latest = observed?.challengeId === challenge.id && compareAttemptRevisions(observed, receipt) !== 1 ? observed : receipt;
    candidates.set(id, { ...latest, challengeId: challenge.id, baseUrl: challenge.baseUrl, id });
  }
  const [best] = [...candidates.values()].sort(sortChallengeAttempts);
  if (best) {
    const row = ownerRow(best);
    const score = attemptScore(best);
    const status = submissionStatus(best);
    milestones.push('submitted');
    if (Number.isFinite(score.finalScore)) {
      const bestScore = Math.max(...[...candidates.values()].map((attempt) => attemptScore(attempt).finalScore).filter(Number.isFinite));
      milestones.push('scored');
      return { row, attempt: best, bestScore, milestones, detail: msg(`#${best.id} · 最终分 ${score.finalScore}`, `#${best.id} · Final score ${score.finalScore}`) };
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
