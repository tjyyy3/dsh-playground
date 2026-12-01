import { attemptScore, taskAttemptIds, taskAttemptScope } from '../../../lib/task/evidence.js';
import { msg } from '../shared/preferences.js';
import { receiptAttemptId, withHistoryAttempt } from '../tasks/attempts.js';
import { sortSubmissionRows, submissionStatus } from '../tasks/submit-evidence.js';
import { currentReply, taskEvidence } from './task-evidence.js';

export function challengeProgress(challenge, rows, workflows, platformAttempt) {
  const candidates = [];
  for (const row of rows) {
    const state = workflows.get(row.childId);
    const scope = taskAttemptScope(state);
    if (!challenge.baseUrl || scope.baseUrl !== challenge.baseUrl || scope.challengeId !== challenge.id) continue;
    for (const id of taskAttemptIds(state)) {
      const receipt = receiptAttemptId(state.receipt) === id ? state.receipt : undefined;
      candidates.push({ row, attempt: { ...receipt, challengeId: challenge.id, baseUrl: scope.baseUrl, id } });
    }
  }
  if (platformAttempt) {
    const owner = candidates.find(({ attempt }) => attempt.id === platformAttempt.id);
    if (owner) owner.attempt = withHistoryAttempt(platformAttempt, owner.attempt, { latest: true });
    else candidates.push({ attempt: platformAttempt });
  }
  candidates.sort((a, b) => Number(Number.isFinite(attemptScore(b.attempt).finalScore)) - Number(Number.isFinite(attemptScore(a.attempt).finalScore))
    || sortSubmissionRows(a.attempt, b.attempt));
  const best = candidates[0];
  if (best) {
    const score = attemptScore(best.attempt);
    const status = submissionStatus(best.attempt);
    const stage = Number.isFinite(score.finalScore) ? 4 : 3;
    const label = { failed: msg('失败', 'Failed'), missing: msg('未收到评测包', 'Bundle missing'), created: msg('上传待核实', 'Upload unconfirmed'),
      evaluating: msg('评测中', 'Evaluating') }[status.key] || msg('状态未知', 'Status unknown');
    const detail = stage === 4 ? msg(`最终分 ${score.finalScore}`, `Final score ${score.finalScore}`)
      : score.referenceScore != null ? msg(`参考分 ${score.referenceScore}`, `Provisional score ${score.referenceScore}`) : label;
    return { ...best, stage, detail: `#${best.attempt.id} · ${detail}` };
  }
  const active = rows.find((row) => taskEvidence(row) === 'host');
  return { stage: active ? 2 : 0, row: rows.find(currentReply) ?? active ?? rows[0] };
}
