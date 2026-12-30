const RECEIPT_SUBMISSION_STATUSES = new Set(['created', 'uploaded', 'upload_failed', 'running', 'final']);

export function isReceiptDerivedSubmission(submission) {
  return attemptNumber(submission.attemptId) !== undefined || RECEIPT_SUBMISSION_STATUSES.has(submission.status);
}

export const attemptNumber = (value) => {
  const id = typeof value === 'string' && /^\d+$/.test(value.trim()) ? Number(value) : value;
  return Number.isSafeInteger(id) && id > 0 ? id : undefined;
};

// The platform's timestamps without an offset are UTC.
const NO_OFFSET_TIME = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?$/;
const LIFECYCLE_TIME = /^(\d{4}-\d{2}-\d{2})[T ](?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?(?:[Zz]|[+-](?:[01]\d|2[0-3]):?[0-5]\d)?$/;
const UNSTARTED_CHALLENGE_STATUSES = new Set(['upcoming', 'unstarted', 'not_started', 'scheduled', 'pending_start']);
const CLOSED_CHALLENGE_STATUSES = new Set(['closed', 'ended', 'archived', 'finished', 'expired']);

export function parsePlatformTime(value) {
  if (value instanceof Date) return value.getTime();
  if (typeof value === 'number') return value;
  if (typeof value !== 'string') return Number.NaN;
  const text = value.trim();
  return Date.parse(NO_OFFSET_TIME.test(text) ? `${text.replace(' ', 'T')}Z` : text);
}

export function validLifecycleTimestamp(value) {
  if (typeof value !== 'string') return undefined;
  const text = value.trim();
  const match = LIFECYCLE_TIME.exec(text);
  if (!match) return undefined;
  const day = match[1];
  const parsedDay = new Date(`${day}T00:00:00Z`);
  if (!Number.isFinite(parsedDay.getTime()) || parsedDay.toISOString().slice(0, 10) !== day) return undefined;
  const ms = parsePlatformTime(text);
  return Number.isFinite(ms) ? text : undefined;
}

export const firstValidLifecycleTimestamp = (...values) => {
  for (const value of values) {
    const valid = validLifecycleTimestamp(value);
    if (valid !== undefined) return valid;
  }
  return undefined;
};

export function challengeStartTime(challenge) {
  if (!challenge || typeof challenge !== 'object') return undefined;
  return firstValidLifecycleTimestamp(challenge.startsAt, challenge.startAt, challenge.starts_at, challenge.start_at);
}

export function challengeEndTime(challenge) {
  if (!challenge || typeof challenge !== 'object') return undefined;
  return firstValidLifecycleTimestamp(
    challenge.endsAt, challenge.endAt, challenge.ends_at, challenge.end_at,
    challenge.deadline, challenge.deadlineAt, challenge.deadline_at,
  );
}

/**
 * Pure challenge lifecycle classification: 'unstarted' | 'closed' | 'open'.
 * Explicit lifecycle status takes precedence over timestamps; valid start/end
 * timestamps classify future starts as 'unstarted' and past deadlines as 'closed'.
 */
export function challengeLifecycleState(challenge, now = Date.now()) {
  if (!challenge || typeof challenge !== 'object') return 'open';
  const status = typeof challenge.status === 'string'
    ? challenge.status.trim().toLowerCase().replace(/[\s-]+/g, '_')
    : '';
  if (UNSTARTED_CHALLENGE_STATUSES.has(status)) return 'unstarted';
  if (CLOSED_CHALLENGE_STATUSES.has(status)) return 'closed';
  const nowMs = parsePlatformTime(now);
  if (!Number.isFinite(nowMs)) return 'open';
  const startAt = challengeStartTime(challenge);
  if (startAt !== undefined && parsePlatformTime(startAt) > nowMs) return 'unstarted';
  const endAt = challengeEndTime(challenge);
  if (endAt !== undefined && parsePlatformTime(endAt) < nowMs) return 'closed';
  return 'open';
}

export function compareAttemptUpdates(previous, next) {
  const before = parsePlatformTime(previous);
  const after = parsePlatformTime(next);
  return Number.isFinite(before) && Number.isFinite(after) ? Math.sign(after - before) : undefined;
}

const observedWorker = (attempt) => attempt.scoringQueue?.workerReceivedAt ?? attempt.lastWorkerReceivedAt;

// updatedAt belongs to the attempt row. The owner queue separately identifies the latest Worker
// job by its creation time. A final attempt omits that queue, so retain its last observed job.
export function compareAttemptRevisions(previous, next) {
  const row = compareAttemptUpdates(previous.updatedAt, next.updatedAt);
  if (row) return row;
  const job = compareAttemptUpdates(observedWorker(previous), observedWorker(next));
  if (job) return job;
  if (row === undefined && Number.isFinite(parsePlatformTime(previous.updatedAt))) return -1;
  return row ?? job;
}

export const ATTEMPT_STATE_FIELDS = ['status', 'bundleStatus', 'score', 'scoringState', 'scoringQueue', 'bundleNotReceived', 'execStatus', 'jobId', 'evaluationFailed', 'bundleReadyWithoutJob', 'lateZeroSettled', 'countsTowardQuota', 'nonScoredSubtype', 'zeroReason', 'workerStatus'];

export const LATE_SCORED_GRACE_MS = 10 * 60 * 1000;
export const SCORING_QUEUE_LONG_WAIT_SECONDS = 7200;

export function attemptZeroReason(attempt) {
  const value = attempt?.zeroReason ?? attempt?.scoringState?.zeroReason;
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

export function attemptWorkerStatus(attempt) {
  const value = attempt?.workerStatus ?? attempt?.scoringState?.workerStatus;
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

export function formatWaitDuration(seconds, lang = 'en') {
  if (!Number.isFinite(seconds) || seconds < 0) return '';
  const total = Math.floor(seconds);
  const zh = lang === 'zh' || (typeof lang === 'string' && lang.toLowerCase().startsWith('zh'));
  if (total < 60) return zh ? `${total} 秒` : `${total}s`;
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const remSeconds = total % 60;
  if (hours > 0) {
    if (minutes === 0) return zh ? `${hours} 小时` : `${hours}h`;
    return zh ? `${hours} 小时 ${minutes} 分钟` : `${hours}h ${minutes}m`;
  }
  if (remSeconds === 0) return zh ? `${minutes} 分钟` : `${minutes}m`;
  return zh ? `${minutes} 分 ${remSeconds} 秒` : `${minutes}m ${remSeconds}s`;
}

export function isLongQueueWaitWithoutWorker(attempt, options) {
  const queue = attempt?.scoringQueue;
  if (!queue || typeof queue !== 'object') return false;
  if (typeof queue.workerReceivedAt === 'string' && queue.workerReceivedAt.trim()) return false;
  if (attempt.bundleNotReceived === true) return false;
  const { scoreIsFinal, failed } = attemptScore(attempt, options);
  if (scoreIsFinal || failed || isNotScored(attempt, options)) return false;
  return Number.isFinite(queue.waitingSeconds) && queue.waitingSeconds > SCORING_QUEUE_LONG_WAIT_SECONDS;
}

export function isNotScored(item, options) {
  if (!item || typeof item !== 'object') return false;
  const { scoring, failed, scoreIsFinal } = attemptScore(item, options);
  if (failed || scoreIsFinal) return false;
  const state = scoring.state && scoring.state !== 'unknown' ? scoring.state : undefined;
  return state === 'not_scored' || (!state && item.status === 'not_scored');
}

export function isEvaluationFailed(item) {
  if (!item || typeof item !== 'object') return false;
  const scoring = typeof item.scoringState === 'string' ? item.scoringState : item.scoringState?.state;
  return [item.status, scoring, item.execStatus].includes('evaluation_failed');
}

export function isLateZeroCandidate(item) {
  if (!item || typeof item !== 'object') return false;
  const raw = item.scoringState;
  const scoring = typeof raw === 'string' ? { state: raw } : raw || {};
  const isLate = item.status === 'late_scored' || scoring.state === 'late_scored';
  if (!isLate) return false;
  const score = scoring.displayScore !== undefined ? scoring.displayScore : item.score;
  if (score !== 0) return false;
  if (item.score !== undefined && item.score !== 0) return false;
  if (typeof item.execStatus === 'string' ? item.execStatus.trim().length > 0 : item.execStatus != null) return false;
  if (item.bundleNotReceived === true || item.lateZeroSettled === true || Boolean(scoring.zeroReason || item.zeroReason) || scoring.overrideInEffect === true) return false;
  return true;
}

export function isTransientLateScored(item, { now = Date.now() } = {}) {
  if (!isLateZeroCandidate(item)) return false;
  const createdMs = parsePlatformTime(item.createdAt);
  const nowMs = parsePlatformTime(now);
  if (!Number.isFinite(createdMs) || !Number.isFinite(nowMs)) return false;
  const ageMs = nowMs - createdMs;
  return ageMs >= 0 && ageMs <= LATE_SCORED_GRACE_MS;
}

function isExpiredNormalizedLateZero(item, { now = Date.now() } = {}) {
  if (!isLateZeroCandidate(item)) return false;
  const raw = item?.scoringState;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false;
  if (raw.scoreIsFinal !== false || !['final', 'late_scored'].includes(raw.state)) return false;
  const createdMs = parsePlatformTime(item.createdAt);
  const nowMs = parsePlatformTime(now);
  if (!Number.isFinite(createdMs) || !Number.isFinite(nowMs)) return false;
  const ageMs = nowMs - createdMs;
  return ageMs < 0 || ageMs > LATE_SCORED_GRACE_MS;
}

export function isReadyWithoutJob(item, options) {
  if (!item || typeof item !== 'object') return false;
  if (item.bundleStatus !== 'ready' || item.jobId != null) return false;
  const { scoreIsFinal } = attemptScore(item, options);
  if (scoreIsFinal || platformReceivedBundle(item, options)) return false;
  if (typeof item.execStatus === 'string' && item.execStatus.trim() && !['failed', 'evaluation_failed'].includes(item.execStatus)) return false;
  return true;
}

export function refreshedAttemptFields(previous, incoming, order) {
  const attempt = {};
  for (const field of ATTEMPT_STATE_FIELDS) {
    attempt[field] = incoming[field] ?? (order === 1 ? undefined : previous[field]);
  }
  if (attempt.countsTowardQuota === undefined && previous.countsTowardQuota !== undefined && incoming.status === previous.status) {
    attempt.countsTowardQuota = previous.countsTowardQuota;
  }
  if (!incoming.scoringQueue && (incoming.scoringState?.scoreIsFinal || incoming.scoringState?.state === 'provisional')) {
    attempt.scoringQueue = undefined;
  }
  const createdAt = incoming.createdAt ?? previous.createdAt;
  if (createdAt) attempt.createdAt = createdAt;
  attempt.updatedAt = Number.isFinite(parsePlatformTime(incoming.updatedAt)) ? incoming.updatedAt : previous.updatedAt;
  const lastWorkerReceivedAt = observedWorker(incoming) ?? observedWorker(previous);
  if (lastWorkerReceivedAt) attempt.lastWorkerReceivedAt = lastWorkerReceivedAt;
  if (attempt.bundleReadyWithoutJob && !isReadyWithoutJob(attempt)) attempt.bundleReadyWithoutJob = undefined;
  if (attempt.evaluationFailed && !isEvaluationFailed(attempt)) attempt.evaluationFailed = undefined;
  if (previous.lateZeroSettled === true && (order !== 1 || isLateZeroCandidate(attempt))) {
    attempt.lateZeroSettled = true;
    if (attempt.scoringState && typeof attempt.scoringState === 'object'
      && ['final', 'late_scored'].includes(attempt.scoringState.state) && attempt.scoringState.scoreIsFinal === false) {
      attempt.scoringState = { ...attempt.scoringState, scoreIsFinal: true, displayScore: 0 };
    }
  } else if (isExpiredNormalizedLateZero(attempt)) {
    attempt.scoringState = { ...attempt.scoringState, scoreIsFinal: true, displayScore: 0 };
    attempt.lateZeroSettled = true;
  } else if (isLateZeroCandidate(attempt) && !isTransientLateScored(attempt) && attempt.scoringState?.scoreIsFinal === true) {
    attempt.lateZeroSettled = true;
  }
  return attempt;
}

// A queued zero is a placeholder. An explicitly provisional zero is a reference, and only the
// platform's final flag publishes a score. Legacy string scoring states carry no such flag.
export function attemptScore(item, options) {
  const raw = item?.scoringState;
  const scoring = typeof raw === 'string' ? { state: raw } : raw || {};
  const evaluationFailed = isEvaluationFailed(item);
  const failed = evaluationFailed || [scoring.state, item?.status].some((value) => ['failed', 'rejected'].includes(value)) || item?.bundleStatus === 'failed';
  const transientLateZero = !failed && isTransientLateScored(item, options);
  const settledLateZero = !failed && !transientLateZero && isExpiredNormalizedLateZero(item, options);
  const scoreIsFinal = !failed && !transientLateZero && (scoring.scoreIsFinal === true || settledLateZero);
  const finalScore = scoreIsFinal ? scoring.displayScore ?? item?.score : undefined;
  const reference = scoreIsFinal || failed ? undefined : scoring.provisionalScore ?? scoring.displayScore ?? item?.score;
  const explicitZero = scoring.state === 'provisional' && scoring.provisionalScore === 0;
  return { scoring, failed, evaluationFailed, transientLateZero, scoreIsFinal, finalScore, referenceScore: Number.isFinite(reference) && (reference !== 0 || explicitZero) ? reference : undefined };
}

export function formatAttemptScore(score, scoreMax) {
  if (!Number.isFinite(score)) return '—';
  return Number.isFinite(scoreMax) && scoreMax > 0 && score <= scoreMax ? `${score} / ${scoreMax}` : String(score);
}

function finiteDimensionNumber(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const num = Number(value);
    if (Number.isFinite(num)) return num;
  }
  return undefined;
}

function firstNonBlankString(...values) {
  for (const value of values) {
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return '';
}

function toDimensionTuple(rawLabel, rawScore, rawMax, rawPct, { allowStringScore = false } = {}) {
  const label = typeof rawLabel === 'string' ? rawLabel.trim() : '';
  if (!label) return undefined;
  const score = allowStringScore
    ? finiteDimensionNumber(rawScore)
    : (typeof rawScore === 'number' && Number.isFinite(rawScore) ? rawScore : undefined);
  if (score === undefined) return undefined;
  const max = finiteDimensionNumber(rawMax);
  const pct = finiteDimensionNumber(rawPct);
  if (pct !== undefined) return [label, score, max, pct];
  if (max !== undefined) return [label, score, max];
  return [label, score];
}

export function scoreDimensions(attempt) {
  if (!attempt?.scorecard || attempt.scorecardTruncated) return [];
  let card;
  if (typeof attempt.scorecard === 'string') {
    try { card = JSON.parse(attempt.scorecard); } catch { return []; }
  } else if (typeof attempt.scorecard === 'object' && !Array.isArray(attempt.scorecard)) {
    card = attempt.scorecard;
  }
  if (!card || typeof card !== 'object' || Array.isArray(card) || card.redacted === true) return [];
  const dimensions = card.dimensions && typeof card.dimensions === 'object'
    ? card.dimensions : card;
  if (dimensions.redacted === true) return [];
  const out = [];
  if (Array.isArray(dimensions)) {
    for (const item of dimensions) {
      let tuple;
      if (Array.isArray(item) && item.length >= 2) {
        tuple = toDimensionTuple(item[0], item[1], item[2], item[3], { allowStringScore: true });
      } else if (item && typeof item === 'object') {
        tuple = toDimensionTuple(
          firstNonBlankString(item.label, item.name, item.key, item.dimension, item.id),
          item.score ?? item.value ?? item.earned ?? item.actual,
          item.max ?? item.scoreMax ?? item.maxScore ?? item.fullScore ?? item.possible ?? item.weight,
          item.pct ?? item.percentage ?? item.ratioPct,
          { allowStringScore: true },
        );
      }
      if (tuple) out.push(tuple);
    }
    return out;
  }
  for (const [key, val] of Object.entries(dimensions)) {
    let tuple;
    if (val && typeof val === 'object' && !Array.isArray(val)) {
      tuple = toDimensionTuple(
        firstNonBlankString(val.label, val.name, key),
        val.score ?? val.value ?? val.earned ?? val.actual,
        val.max ?? val.scoreMax ?? val.maxScore ?? val.fullScore ?? val.possible ?? val.weight,
        val.pct ?? val.percentage ?? val.ratioPct,
        { allowStringScore: true },
      );
    } else {
      tuple = toDimensionTuple(key, val);
    }
    if (tuple) out.push(tuple);
  }
  return out;
}

/** Attempt ids attributed to a task state; states without the field derive it from the latest receipt. */
export function taskAttemptIds(state) {
  const ids = Array.isArray(state?.attemptIds) ? state.attemptIds.map(attemptNumber) : [attemptNumber(state?.receipt?.attemptId)];
  if (state?.byChallenge && typeof state.byChallenge === 'object' && !Array.isArray(state.byChallenge)) {
    for (const slice of Object.values(state.byChallenge)) {
      if (!slice || typeof slice !== 'object') continue;
      if (Array.isArray(slice.attemptIds)) ids.push(...slice.attemptIds.map(attemptNumber));
      const rId = attemptNumber(slice.receipt?.attemptId);
      if (rId !== undefined) ids.push(rId);
    }
  }
  return [...new Set(ids.filter((id) => id !== undefined))];
}
// Platform states that the Worker can only reach with a bundle in hand.
const RECEIVED_STATES = new Set(['evaluating', 'scoring', 'provisional', 'final', 'late_scored']);
// Platform states after which an attempt's countsTowardQuota no longer changes.
const FINISHED_STATUSES = new Set(['final', 'late_scored', 'not_scored', 'failed', 'evaluation_failed', 'rejected', 'cancelled', 'closed']);

function unsettledLateZero(attempt, options) {
  return isTransientLateScored(attempt, options);
}

/**
 * The platform's evidence that a submission's bundle arrived: an evaluating, provisional or final state, or
 * a `scoringQueue.workerReceivedAt` time. The platform's `awaiting_receipt` queue stage is not used the
 * other way round (see README): it is also the normal state between creating a submission and its upload.
 * A transient `late_scored` 0-score without `execStatus` does not count as Worker receipt unless
 * `scoringQueue.workerReceivedAt` is explicitly present.
 */
export function platformReceivedBundle(attempt, options) {
  if (typeof attempt?.scoringQueue?.workerReceivedAt === 'string' && attempt.scoringQueue.workerReceivedAt !== '') return true;
  if (unsettledLateZero(attempt, options)) return false;
  const state = typeof attempt?.scoringState === 'string' ? attempt.scoringState : attempt?.scoringState?.state;
  return RECEIVED_STATES.has(state);
}

// Within one Worker job, the platform resolves queued, evaluating, Harbor's provisional reward,
// then trace scoring. The trace stage is also presented as evaluating.
function workerPhase(attempt, scoring, options) {
  if (scoring.state === 'provisional') return 3;
  if (scoring.workerStatus === 'trace_scoring') return 4;
  if (['evaluating', 'scoring'].includes(scoring.state)) return 2;
  return platformReceivedBundle(attempt, options) ? 1 : 0;
}

export function keepsWorkerProgress(previous, next, options) {
  const before = attemptScore(previous, options);
  const after = attemptScore(next, options);
  const phase = workerPhase(next, after.scoring, options) - workerPhase(previous, before.scoring, options);
  return phase > 0 || (phase === 0 && (before.referenceScore === undefined || after.referenceScore !== undefined));
}

/**
 * Whether `previous` (a `late_scored` 0-score with no `execStatus` or explicit failure marker)
 * may be overwritten by `next` at the same revision. Genuine finalized non-transient scores always
 * return `false`.
 */
export function supersedesTransientLateZero(previous, next, options) {
  if (!isLateZeroCandidate(previous)) return false;
  if (isTransientLateScored(previous, options)) return true;
  if (!next || typeof next !== 'object') return false;
  if (next.lateZeroSettled === true && previous.lateZeroSettled !== true) return true;
  const nextEval = attemptScore(next, options);
  if (previous.scoringState?.scoreIsFinal === false && nextEval.scoreIsFinal) return true;
  const hasExec = typeof next.execStatus === 'string' ? next.execStatus.trim().length > 0 : next.execStatus != null;
  if (hasExec || nextEval.failed || next.bundleNotReceived === true) return true;
  if (nextEval.scoreIsFinal && !isLateZeroCandidate(next)) return true;
  if (['evaluating', 'scoring', 'provisional'].includes(nextEval.scoring.state)) return true;
  return typeof next.scoringQueue?.workerReceivedAt === 'string' && next.scoringQueue.workerReceivedAt !== '';
}

export function submissionStateOf(attempt, fallback = 'created', options) {
  if (unsettledLateZero(attempt, options)) {
    return platformReceivedBundle(attempt, options) ? 'running' : fallback;
  }
  const { scoreIsFinal, failed } = attemptScore(attempt, options);
  if (scoreIsFinal || failed || [attempt?.status, attempt?.scoringState?.state].some((state) => FINISHED_STATUSES.has(state))) {
    return 'final';
  }
  return platformReceivedBundle(attempt, options) ? 'running' : fallback;
}
// The plugin's own evidence that a submission has no bundle: its confirmation created the submission and
// the upload into it failed. Only `upload_failed` says so; an unknown outcome does not. Platform evidence
// of receipt (a results query merges the platform attempt into the receipt) overrides it.
export const receiptBundleMissing = (receipt, options) => receipt?.ok === false && receipt?.error?.code === 'upload_failed'
  && attemptNumber(receipt?.attemptId) !== undefined && !platformReceivedBundle(receipt, options) && !isEvaluationFailed(receipt);
export function submissionNeedsAttention(item, bundleMissing = false, options) {
  if (!item) return false;
  const { failed, scoreIsFinal, scoring } = attemptScore(item, options);
  const notScored = isNotScored(item, options);
  if (item.bundleNotReceived === true || item.bundleReadyWithoutJob === true || item.status === 'draft' || scoring.actionNeeded === true) return true;
  return !failed && !scoreIsFinal && !notScored && !platformReceivedBundle(item, options) && (
    bundleMissing || receiptBundleMissing(item, options) || item.submissionState === 'created' ||
    scoring.state === 'draft' || (item.ok === false && !item.status && !scoring.state));
}

function unwrapAttentionEntry(entry) {
  if (entry && typeof entry === 'object' && entry.attempt && typeof entry.attempt === 'object') {
    return { attempt: entry.attempt, bundleMissing: Boolean(entry.bundleMissing) };
  }
  return { attempt: entry, bundleMissing: false };
}

export function submissionScopeKey(item) {
  const challengeId = workChallengeId(item);
  if (!challengeId) return undefined;
  const baseUrl = typeof item?.baseUrl === 'string' ? item.baseUrl : '';
  return JSON.stringify([baseUrl, challengeId]);
}

/**
 * Chronological comparison for two submissions in the same challenge scope.
 * Returns > 0 when `b` is strictly newer than `a`, < 0 when `a` is newer,
 * 0 when equal, or undefined when order cannot be determined.
 */
export function compareAttemptChronology(a, b) {
  if (a === b) return 0;
  const idA = attemptNumber(a?.id ?? a?.attemptId);
  const idB = attemptNumber(b?.id ?? b?.attemptId);
  if (idA !== undefined && idB !== undefined && idA === idB) return 0;
  const timeA = parsePlatformTime(a?.createdAt);
  const timeB = parsePlatformTime(b?.createdAt);
  if (Number.isFinite(timeA) && Number.isFinite(timeB) && timeA !== timeB) {
    return Math.sign(timeB - timeA);
  }
  if (idA !== undefined && idB !== undefined) {
    return Math.sign(idB - idA);
  }
  return undefined;
}

/**
 * Whether a newer submission on the same challenge supersedes earlier anomalies:
 * must not be failed or itself anomalous, and must have a final score or received bundle.
 */
export function submissionSupersedesAttention(item, options) {
  if (!item || typeof item !== 'object') return false;
  const { failed, scoreIsFinal } = attemptScore(item, options);
  if (failed || submissionNeedsAttention(item, false, options)) return false;
  return scoreIsFinal || platformReceivedBundle(item, options);
}

export function submissionAttentionState(item, peers = [], { bundleMissing = false, externalSuperseding = [], now } = {}) {
  const options = now !== undefined ? { now } : undefined;
  if (!submissionNeedsAttention(item, bundleMissing, options)) return 'none';
  const scope = submissionScopeKey(item);
  if (!scope) return 'active';
  for (const entry of Array.isArray(peers) ? peers : []) {
    const candidate = unwrapAttentionEntry(entry).attempt;
    if (!candidate || submissionScopeKey(candidate) !== scope) continue;
    if (!submissionSupersedesAttention(candidate, options)) continue;
    if (compareAttemptChronology(item, candidate) > 0) return 'superseded';
  }
  for (const ref of Array.isArray(externalSuperseding) ? externalSuperseding : []) {
    if (!ref || typeof ref !== 'object' || submissionScopeKey(ref) !== scope) continue;
    if (compareAttemptChronology(item, ref) > 0) return 'superseded';
  }
  return 'active';
}

function compactAttentionRef(attempt, defaultBaseUrl) {
  const id = attemptNumber(attempt?.id ?? attempt?.attemptId);
  const challengeId = workChallengeId(attempt);
  if (id === undefined || !challengeId) return undefined;
  const baseUrl = typeof attempt?.baseUrl === 'string' && attempt.baseUrl ? attempt.baseUrl
    : (typeof defaultBaseUrl === 'string' && defaultBaseUrl ? defaultBaseUrl : undefined);
  const createdAt = typeof attempt?.createdAt === 'string' && attempt.createdAt.trim() ? attempt.createdAt : undefined;
  return {
    id,
    challengeId,
    ...(baseUrl ? { baseUrl } : {}),
    ...(createdAt ? { createdAt } : {}),
  };
}

function buildSupersedingBuckets(normalized, { externalSuperseding = [], options } = {}) {
  const supersedingByScope = new Map();
  const record = (attempt) => {
    const scope = submissionScopeKey(attempt);
    if (!scope) return;
    let bucket = supersedingByScope.get(scope);
    if (!bucket) {
      bucket = { latestDated: undefined, maxUndatedId: undefined, maxOverallId: undefined };
      supersedingByScope.set(scope, bucket);
    }
    const time = parsePlatformTime(attempt.createdAt);
    const id = attemptNumber(attempt.id ?? attempt.attemptId);
    if (Number.isFinite(time)) {
      if (!bucket.latestDated) {
        bucket.latestDated = attempt;
      } else {
        const order = compareAttemptChronology(bucket.latestDated, attempt);
        if (order > 0 || (order === undefined && id !== undefined && attemptNumber(bucket.latestDated.id ?? bucket.latestDated.attemptId) === undefined)) {
          bucket.latestDated = attempt;
        }
      }
    } else if (id !== undefined) {
      const prevId = attemptNumber(bucket.maxUndatedId?.id ?? bucket.maxUndatedId?.attemptId);
      if (prevId === undefined || id > prevId) bucket.maxUndatedId = attempt;
    }
    if (id !== undefined) {
      const prevOverall = attemptNumber(bucket.maxOverallId?.id ?? bucket.maxOverallId?.attemptId);
      if (prevOverall === undefined || id > prevOverall) bucket.maxOverallId = attempt;
    }
  };
  for (const { attempt } of normalized) {
    if (!attempt || !submissionSupersedesAttention(attempt, options)) continue;
    record(attempt);
  }
  for (const ref of Array.isArray(externalSuperseding) ? externalSuperseding : []) {
    if (ref && typeof ref === 'object') record(ref);
  }
  return supersedingByScope;
}

function isSupersededByBuckets(attempt, supersedingByScope) {
  const scope = submissionScopeKey(attempt);
  const bucket = scope ? supersedingByScope.get(scope) : undefined;
  if (!bucket) return false;
  if (Number.isFinite(parsePlatformTime(attempt.createdAt))) {
    if (bucket.latestDated && compareAttemptChronology(attempt, bucket.latestDated) > 0) return true;
    if (bucket.maxUndatedId && compareAttemptChronology(attempt, bucket.maxUndatedId) > 0) return true;
    return false;
  }
  return Boolean(bucket.maxOverallId && compareAttemptChronology(attempt, bucket.maxOverallId) > 0);
}

/**
 * Classify each entry (raw attempt or `{ attempt, bundleMissing }`) as:
 * - 'none': does not satisfy submissionNeedsAttention
 * - 'superseded': anomalous, but a newer valid submission exists in the same (baseUrl, challengeId) scope
 * - 'active': anomalous and not superseded
 */
export function classifySubmissionAttention(entries, options) {
  if (!Array.isArray(entries) || !entries.length) return [];
  const normalized = entries.map(unwrapAttentionEntry);
  const supersedingByScope = buildSupersedingBuckets(normalized, {
    externalSuperseding: options?.externalSuperseding,
    options,
  });
  return normalized.map(({ attempt, bundleMissing }) => {
    if (!submissionNeedsAttention(attempt, bundleMissing, options)) return 'none';
    return isSupersededByBuckets(attempt, supersedingByScope) ? 'superseded' : 'active';
  });
}

export function countActiveAttentionSubmissions(entries, options) {
  let count = 0;
  for (const state of classifySubmissionAttention(entries, options)) {
    if (state === 'active') count += 1;
  }
  return count;
}

/**
 * Build a compact per-scope attention summary over a set of (typically unloaded) submissions:
 * - `superseding`: up to 3 compact non-transient superseding chronology refs per challenge scope
 * - `anomalies`: compact chronology refs for anomalies not superseded by any non-transient superseding peer in `entries`
 * - `transientLateZero`: compact chronology refs with `graceExpiresAt` for pending transient late-zero peers that become superseding on grace expiry
 */
export function summarizeSubmissionAttention(entries, { baseUrl, now } = {}) {
  if (!Array.isArray(entries) || !entries.length) {
    return { superseding: [], anomalies: [], transientLateZero: [] };
  }
  const nowMs = now !== undefined ? parsePlatformTime(now) : Date.now();
  const options = { now: nowMs };
  const normalized = entries.map(unwrapAttentionEntry);
  const supersedingByScope = buildSupersedingBuckets(normalized, { options });
  const superseding = [];
  for (const bucket of supersedingByScope.values()) {
    const seen = new Set();
    for (const candidate of [bucket.latestDated, bucket.maxUndatedId, bucket.maxOverallId]) {
      const ref = compactAttentionRef(candidate, baseUrl);
      if (!ref || seen.has(ref.id)) continue;
      seen.add(ref.id);
      superseding.push(ref);
    }
  }
  const anomalies = [];
  const transientLateZero = [];
  const seenTransient = new Set();
  for (const { attempt, bundleMissing } of normalized) {
    if (!attempt) continue;
    if (isTransientLateScored(attempt, options)) {
      const createdMs = parsePlatformTime(attempt.createdAt);
      const graceExpiresAt = Number.isFinite(createdMs) ? createdMs + LATE_SCORED_GRACE_MS + 1 : undefined;
      if (graceExpiresAt !== undefined && submissionSupersedesAttention(attempt, { now: graceExpiresAt })) {
        const ref = compactAttentionRef(attempt, baseUrl);
        if (ref) {
          const key = JSON.stringify([ref.baseUrl ?? '', ref.challengeId, ref.id]);
          if (!seenTransient.has(key)) {
            seenTransient.add(key);
            transientLateZero.push({ ...ref, graceExpiresAt });
          }
        }
      }
    }
    if (!submissionNeedsAttention(attempt, bundleMissing, options)) continue;
    if (isSupersededByBuckets(attempt, supersedingByScope)) continue;
    const ref = compactAttentionRef(attempt, baseUrl);
    if (ref) anomalies.push(ref);
  }
  return { superseding, anomalies, transientLateZero };
}

/**
 * Count how many compact anomaly refs (e.g., unloaded anomalies from later pages)
 * remain unsuperseded given the current loaded `peers` and any `externalSuperseding` refs.
 */
export function countUnsupersededAttentionRefs(refs, peers = [], options) {
  if (!Array.isArray(refs) || !refs.length) return 0;
  const normalizedPeers = (Array.isArray(peers) ? peers : []).map(unwrapAttentionEntry);
  const supersedingByScope = buildSupersedingBuckets(normalizedPeers, {
    externalSuperseding: options?.externalSuperseding,
    options,
  });
  let count = 0;
  for (const ref of refs) {
    if (!ref || typeof ref !== 'object') continue;
    if (!isSupersededByBuckets(ref, supersedingByScope)) count += 1;
  }
  return count;
}

/**
 * Earliest timestamp (ms since epoch) when any pending transient late-zero submission or
 * compact transient ref (`{ graceExpiresAt }`) in `entries` exits the 10-minute grace window,
 * or undefined when none is pending.
 */
export function nextLateZeroGraceExpiry(entries, { now = Date.now() } = {}) {
  if (!Array.isArray(entries) || !entries.length) return undefined;
  const nowMs = parsePlatformTime(now);
  if (!Number.isFinite(nowMs)) return undefined;
  let earliest;
  for (const entry of entries) {
    if (!entry || typeof entry !== 'object') continue;
    let expiresAt;
    if (Number.isFinite(entry.graceExpiresAt)) {
      if (entry.graceExpiresAt > nowMs) expiresAt = entry.graceExpiresAt;
    } else {
      const attempt = unwrapAttentionEntry(entry).attempt;
      if (!attempt || !isTransientLateScored(attempt, { now: nowMs })) continue;
      const createdMs = parsePlatformTime(attempt.createdAt);
      if (Number.isFinite(createdMs)) expiresAt = createdMs + LATE_SCORED_GRACE_MS + 1;
    }
    if (expiresAt !== undefined && (earliest === undefined || expiresAt < earliest)) earliest = expiresAt;
  }
  return earliest;
}

/** Submissions without a bundle by this task's receipts; states without the field derive it from the latest receipt. */
export function taskBundleMissingIds(state) {
  const ids = Array.isArray(state?.bundleMissingIds) ? state.bundleMissingIds.map(attemptNumber) : [];
  if (receiptBundleMissing(state?.receipt)) ids.push(attemptNumber(state.receipt.attemptId));
  return [...new Set(ids.filter((id) => id !== undefined))];
}
// A receipt that shows the platform closed its submission as "bundle missing" (a results query merges
// the platform attempt, with bundleNotReceived, into the receipt).
export const receiptClosed = (receipt) => receipt?.bundleNotReceived === true && attemptNumber(receipt?.attemptId) !== undefined;
/**
 * Submissions of this task the platform closed as "bundle missing", by every receipt recorded here;
 * states without the field derive it from the latest receipt.
 */
export function taskBundleClosedIds(state) {
  const ids = Array.isArray(state?.bundleClosedIds) ? state.bundleClosedIds.map(attemptNumber) : [];
  if (receiptClosed(state?.receipt)) ids.push(attemptNumber(state.receipt.attemptId));
  return [...new Set(ids.filter((id) => id !== undefined))];
}
// Older receipts name their challenge through challenge.id or the caller's args.challenge_id.
export const workChallengeId = (item) => {
  const id = item?.challenge?.id ?? item?.challengeId ?? item?.args?.challenge_id;
  return id === undefined || id === null ? undefined : String(id);
};
export const belongsTo = (item, challengeId) => Boolean(item) && workChallengeId(item) === String(challengeId);

export function taskAttemptScope(state) {
  const { task, receipt } = state || {};
  const taskId = workChallengeId(task);
  const receiptId = workChallengeId(receipt);
  if (task?.baseUrl && receipt?.baseUrl && task.baseUrl !== receipt.baseUrl) return { conflict: 'platform_changed' };
  if (taskId && receiptId && taskId !== receiptId) return { conflict: 'challenge_mismatch' };
  return { baseUrl: task?.baseUrl || receipt?.baseUrl, challengeId: taskId || receiptId };
}

/**
 * Project a challenge-scoped view from a multi-challenge (controller or unbound) playgroundTask state.
 * Bound single-challenge tasks (state.task != null) are returned unchanged.
 */
export function challengeViewState(state, challengeId) {
  if (!state || typeof state !== 'object' || state.task) return state;
  const cid = challengeId === undefined || challengeId === null ? '' : String(challengeId).trim();
  if (!cid) return state;
  const slice = state.byChallenge && typeof state.byChallenge === 'object' && !Array.isArray(state.byChallenge)
    ? state.byChallenge[cid]
    : undefined;
  const legacyReceipt = belongsTo(state.receipt, cid) ? state.receipt : null;
  const legacySub = belongsTo(state.submission, cid) ? state.submission : undefined;
  const receipt = slice?.receipt !== undefined ? slice.receipt : legacyReceipt;
  const attemptIds = Array.isArray(slice?.attemptIds)
    ? slice.attemptIds
    : (legacyReceipt ? [attemptNumber(legacyReceipt.attemptId)].filter((id) => id !== undefined) : []);
  const challengeLimits = Array.isArray(state.submissionLimits)
    ? state.submissionLimits.filter((entry) => entry?.challengeId === cid)
    : [];
  const challengeCounts = state.submissionCounts?.challengeId === cid ? state.submissionCounts : undefined;
  return {
    task: null,
    prepared: null,
    receipt,
    attemptIds,
    ...(slice?.materials ? { materials: slice.materials } : {}),
    ...(slice?.submission !== undefined ? { submission: slice.submission } : legacySub !== undefined ? { submission: legacySub } : {}),
    ...(Array.isArray(slice?.bundleMissingIds) && slice.bundleMissingIds.length ? { bundleMissingIds: slice.bundleMissingIds } : {}),
    ...(Array.isArray(slice?.bundleClosedIds) && slice.bundleClosedIds.length ? { bundleClosedIds: slice.bundleClosedIds } : {}),
    ...(slice?.lastFailure ? { lastFailure: slice.lastFailure } : {}),
    ...(Array.isArray(state.rejectedBundles) && state.rejectedBundles.length ? { rejectedBundles: state.rejectedBundles } : {}),
    ...(challengeLimits.length ? { submissionLimits: challengeLimits } : {}),
    ...(challengeCounts ? { submissionCounts: challengeCounts } : {}),
  };
}
