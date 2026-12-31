import { cleanDetail } from '../redaction.js';
import {
  attemptNumber, isEvaluationFailed, isLateZeroCandidate, isReadyWithoutJob, isTransientLateScored,
} from '../task/evidence.js';
import {
  booleanOf, booleanOrUndefined, cleanString, compactObject, finiteNumber, firstDefined,
  plainObject, PlaygroundApiError, positiveInteger,
} from './shared.js';

export const ATTEMPT_SORTS = ['score', 'newest', 'id', 'id_desc', 'updated'];
export const DECLARABLE_OUTCOMES = ['success', 'partial', 'failed', 'stuck'];

/** Bounded JSON text for payloads whose shape belongs to the platform. */
function jsonText(value, max) {
  if (value === undefined || value === null) return undefined;
  let text;
  try {
    text = JSON.stringify(value);
  } catch {
    return undefined;
  }
  if (typeof text !== 'string' || text.length === 0) return undefined;
  if (text.length <= max) return { text, truncated: false };
  return { text: text.slice(0, max), truncated: true };
}

function boundedLabel(value, max = 100) {
  if (typeof value !== 'string') return undefined;
  const text = value.replace(/[\p{Cc}\p{Cf}]/gu, '').trim();
  if (!text) return undefined;
  const chars = Array.from(text);
  return chars.length > max ? `${chars.slice(0, max - 1).join('')}…` : text;
}

function quotaFlagOf(value) {
  const bool = booleanOf(value);
  if (bool !== undefined) return bool;
  if (typeof value === 'string') {
    const trimmed = value.trim().toLowerCase();
    if (trimmed === '1' || trimmed === 'true') return true;
    if (trimmed === '0' || trimmed === 'false') return false;
  }
  return undefined;
}

const REPORT_MAX_CHARS = 1500;
const REPORT_SCALAR_KEYS = ['verdict', 'status', 'outcome', 'title', 'summary', 'conclusion', 'reason', 'message', 'feedback', 'text', 'markdown', 'content'];
const REPORT_LIST_KEYS = ['errors', 'warnings', 'issues', 'highlights', 'recommendations'];

function normalizeReportSummary(raw, scoringDetailsRaw) {
  const candidate = raw.report !== undefined
    ? raw.report
    : (scoringDetailsRaw?.redacted === true ? undefined : scoringDetailsRaw?.report);
  if (candidate === undefined || candidate === null) return undefined;
  if (typeof candidate === 'string') {
    const cleaned = cleanDetail(candidate, { maxChars: REPORT_MAX_CHARS, preserveLayout: true });
    return cleaned || undefined;
  }
  if (!plainObject(candidate) || candidate.redacted === true) return undefined;
  const parts = [];
  for (const key of REPORT_SCALAR_KEYS) {
    if (typeof candidate[key] === 'string' && candidate[key].trim()) {
      const value = candidate[key].trim();
      parts.push(['summary', 'text', 'markdown', 'content'].includes(key) ? value : `${key}: ${value}`);
    }
  }
  for (const key of REPORT_LIST_KEYS) {
    if (!Array.isArray(candidate[key])) continue;
    const entries = candidate[key].slice(0, 10).map((entry) => {
      if (typeof entry === 'string') return entry.trim();
      if (plainObject(entry)) return cleanString(firstDefined(entry.message, entry.reason, entry.summary, entry.text));
      return '';
    }).filter(Boolean);
    if (entries.length) parts.push(`${key}: ${entries.join('; ')}`);
  }
  if (parts.length) {
    const cleaned = cleanDetail(parts.join('\n'), { maxChars: REPORT_MAX_CHARS, preserveLayout: true });
    return cleaned || undefined;
  }
  const serialized = jsonText(candidate, REPORT_MAX_CHARS * 3);
  if (!serialized) return undefined;
  const cleaned = cleanDetail(serialized.text, { maxChars: REPORT_MAX_CHARS, preserveLayout: true });
  return cleaned || undefined;
}

function normalizeScoringState(raw) {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  return compactObject({
    state: cleanString(raw.state) || 'unknown',
    scoreIsFinal: booleanOrUndefined(raw.scoreIsFinal),
    displayScore: finiteNumber(raw.displayScore),
    scoreMax: Number.isFinite(raw.scoreMax) && raw.scoreMax > 0 ? raw.scoreMax : undefined,
    provisionalScore: finiteNumber(raw.provisionalScore),
    actionNeeded: booleanOrUndefined(raw.actionNeeded),
    workerStatus: boundedLabel(firstDefined(raw.workerStatus, raw.worker_status), 200),
    zeroReason: cleanDetail(firstDefined(raw.zeroReason, raw.zero_reason), { maxChars: 500 }) || undefined,
    overrideInEffect: raw.overrideInEffect === true ? true : undefined,
  });
}

function scoringText(value) {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  const cleaned = cleanDetail(trimmed, { maxChars: 2000, preserveLayout: true }).trim();
  return cleaned || undefined;
}

function normalizeScoringDetails(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return;
  if (raw.redacted === true) return compactObject({ redacted: true, info: scoringText(raw.info) });
  const milestones = Array.isArray(raw.milestones) ? raw.milestones.slice(0, 30).flatMap((item) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return [];
    const achieved = booleanOrUndefined(firstDefined(item.achieved, item.is_achieved, item.passed, item.completed, item.met, item.hit));
    const row = compactObject({
      id: scoringText(typeof item.id === 'number' ? String(item.id) : item.id),
      level: scoringText(item.level),
      weightPct: finiteNumber(firstDefined(item.weight_pct, item.weightPct)),
      reason: scoringText(item.reason),
      ...(achieved !== undefined ? { achieved } : {}),
      status: scoringText(item.status),
    });
    return Object.keys(row).length ? [row] : [];
  }) : [];
  const details = raw.details && typeof raw.details === 'object' && !Array.isArray(raw.details)
    ? Object.entries(raw.details).slice(0, 30).flatMap(([label, item]) => {
      if (!item || typeof item !== 'object' || Array.isArray(item)) return [];
      const row = compactObject({ value: scoringText(typeof item.value === 'number' ? String(item.value) : item.value),
        score: finiteNumber(item.score), note: scoringText(item.note) });
      return Object.keys(row).length ? [{ label: scoringText(label), ...row }] : [];
    }) : [];
  const feedback = compactObject({ summary: scoringText(raw.summary), info: scoringText(raw.info), admin_set: raw.admin_set === true || undefined,
    milestones: milestones.length ? milestones : undefined, details: details.length ? details : undefined });
  return Object.keys(feedback).length ? feedback : undefined;
}

// Platform states that mean scoring is complete. A record that only carries the snake_case
// `scoring_state` string (e.g. `/api/me/attempts`) has no `scoreIsFinal` flag, so the state decides:
// only these states make the score final. Every other state, including queued and evaluating with a
// 0 or reference score, stays non-final. `late_scored` is a final score marked as after the deadline.
const FINAL_SCORING_STATES = new Set(['final', 'late_scored']);

function snakeCaseScoringState(raw) {
  // An object under the snake_case key carries the same members as `scoringState`; the caller
  // normalises it the same way.
  if (raw.scoring_state !== null && typeof raw.scoring_state === 'object' && !Array.isArray(raw.scoring_state)) return raw.scoring_state;
  if (typeof raw.scoring_state !== 'string') return undefined;
  const state = cleanString(raw.scoring_state);
  // Only a real number counts: `finiteNumber` also coerces `true` and blank strings.
  const score = typeof raw.score === 'number' ? finiteNumber(raw.score) : undefined;
  const scoreIsFinal = FINAL_SCORING_STATES.has(state) && score !== undefined;
  return { state, scoreIsFinal, displayScore: scoreIsFinal ? score : undefined };
}

/**
 * The owner-only queue facts of an unsettled submission (`scoringQueue`, null for other accounts and
 * once settled): its stage (`awaiting_receipt` before the Worker receives the bundle), the time the
 * Worker received it, and the platform's "not received" threshold. Only these fields are kept.
 */
function normalizeScoringQueue(raw) {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const queue = compactObject({
    stage: cleanString(raw.stage) || undefined,
    workerReceivedAt: cleanString(firstDefined(raw.workerReceivedAt, raw.worker_received_at)) || undefined,
    submittedAt: cleanString(firstDefined(raw.submittedAt, raw.submitted_at)) || undefined,
    notReceivedAfterMinutes: finiteNumber(firstDefined(raw.notReceivedAfterMinutes, raw.not_received_after_minutes)),
    queuePosition: finiteNumber(firstDefined(raw.queuePosition, raw.queue_position)),
    waitingSeconds: finiteNumber(firstDefined(raw.waitingSeconds, raw.waiting_seconds)),
  });
  return Object.keys(queue).length ? queue : undefined;
}

// The marker the platform writes into `changelog` and `execLog` when it closes a submission whose bundle
// never reached the Worker: "[未评测 · 未收到提交包] … / [Not evaluated - bundle missing] …".
const BUNDLE_MISSING_MARK = /\[Not evaluated\s*-\s*bundle missing\]|\[未评测\s*·\s*未收到提交包\]/i;

// Whether the platform closed the submission as "bundle missing": a failed execution or scoring state
// with the platform's marker. Only the flag is kept, never the platform's text.
function bundleNotReceived(raw, normalized) {
  const failed = ['failed', 'evaluation_failed'].includes(normalized.execStatus)
    || ['failed', 'evaluation_failed'].includes(normalized.scoringState?.state)
    || ['failed', 'evaluation_failed'].includes(normalized.status);
  return failed && [raw.changelog, raw.execLog, raw.exec_log].some((text) => typeof text === 'string' && BUNDLE_MISSING_MARK.test(text.slice(0, 2000)));
}

function normalizeJobId(value) {
  if (typeof value === 'number') return Number.isSafeInteger(value) && value > 0 ? String(value) : undefined;
  const text = cleanString(value);
  return text.length > 0 && text.length <= 200 ? text : undefined;
}

export function normalizeAttempt(raw, { detailed = true, includeScoringDetails = false, now } = {}) {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new PlaygroundApiError('attempt response is not an object', { code: 'invalid_response' });
  }
  const scoringState = normalizeScoringState(raw.scoringState ?? snakeCaseScoringState(raw));
  const result = compactObject({
    id: attemptNumber(raw.id),
    challengeId: cleanString(raw.challengeId) || cleanString(raw.challenge_id) || undefined,
    challengeTitle: cleanString(raw.challenge_title) || cleanString(raw.challengeTitle) || undefined,
    challengeTitleZh: cleanString(raw.challenge_title_zh) || cleanString(raw.challengeTitleZh) || undefined,
    authorId: cleanString(raw.authorId) || undefined,
    authorName: cleanString(raw.author_name) || cleanString(raw.authorName) || undefined,
    type: cleanString(raw.type) || undefined,
    method: cleanString(raw.method) || undefined,
    detail: cleanString(raw.detail) || undefined,
    status: cleanString(raw.status) || undefined,
    outcome: cleanString(raw.outcome) || undefined,
    score: finiteNumber(raw.score),
    bundleStatus: cleanString(raw.bundleStatus) || cleanString(raw.bundle_status) || undefined,
    jobId: normalizeJobId(raw.jobId) ?? normalizeJobId(raw.job_id),
    modelTag: cleanString(raw.modelTag) || undefined,
    harness: cleanString(raw.harness) || undefined,
    createdAt: cleanString(raw.createdAt) || cleanString(raw.created_at) || undefined,
    updatedAt: cleanString(raw.updatedAt) || cleanString(raw.updated_at) || undefined,
    traceCount: finiteNumber(raw.traceCount),
    scoringState,
    execStatus: cleanString(raw.execStatus) || cleanString(raw.exec_status) || undefined,
    scoringQueue: normalizeScoringQueue(raw.scoringQueue ?? raw.scoring_queue),
    authorIsAgent: booleanOf(firstDefined(raw.authorIsAgent, raw.author_is_agent)),
    countsTowardQuota: quotaFlagOf(raw.countsTowardQuota) ?? quotaFlagOf(raw.counts_toward_quota)
      ?? quotaFlagOf(raw.quotaCharged) ?? quotaFlagOf(raw.quota_charged),
    nonScoredSubtype: boundedLabel(firstDefined(
      raw.nonScoredSubtype, raw.non_scored_subtype,
      raw.scoringState?.nonScoredSubtype, raw.scoringState?.non_scored_subtype,
    ), 120),
    zeroReason: cleanDetail(firstDefined(raw.zeroReason, raw.zero_reason, scoringState?.zeroReason), { maxChars: 500 }) || undefined,
    workerStatus: boundedLabel(firstDefined(raw.workerStatus, raw.worker_status, scoringState?.workerStatus), 200),
  });
  if (bundleNotReceived(raw, result)) result.bundleNotReceived = true;
  if (isEvaluationFailed(result)) result.evaluationFailed = true;
  if (result.scoringState && isTransientLateScored(result, { now })) {
    const { displayScore: _discarded, ...restState } = result.scoringState;
    result.scoringState = { ...restState, scoreIsFinal: false };
  } else if (result.scoringState?.scoreIsFinal === true && isLateZeroCandidate(result)) {
    result.lateZeroSettled = true;
  }
  if (('jobId' in raw || 'job_id' in raw) && isReadyWithoutJob(result, { now })) {
    result.bundleReadyWithoutJob = true;
  }
  if (detailed) {
    if (includeScoringDetails) {
      const rawScoringDetails = raw.scoringDetails ?? raw.scoring_details;
      const details = normalizeScoringDetails(rawScoringDetails);
      if (details) result.scoringDetails = details;
      const report = normalizeReportSummary(raw, rawScoringDetails);
      if (report) result.report = report;
    }
    const scorecard = jsonText(raw.scorecard, 6000);
    if (scorecard !== undefined) {
      result.scorecard = scorecard.text;
      if (scorecard.truncated || raw.scorecardTruncated === true) result.scorecardTruncated = true;
    }
  }
  return result;
}

export function createAttemptMethods(request, now) {
  const currentNow = () => (typeof now === 'function' ? now() : now);

  return {
    async listAttempts(challengeId, params = {}, options = {}) {
      const id = cleanString(challengeId);
      if (id.length === 0) {
        throw new PlaygroundApiError('challenge id must not be empty', { code: 'invalid_argument' });
      }
      const page = positiveInteger(params.page, 1);
      const limit = positiveInteger(params.limit ?? params.perPage ?? params.per_page, 20, { min: 1, max: 100 });
      const sort = cleanString(params.sort) || 'score';
      if (!ATTEMPT_SORTS.includes(sort)) {
        throw new PlaygroundApiError(`unsupported sort "${sort}"; use ${ATTEMPT_SORTS.join(', ')}`, { code: 'invalid_argument' });
      }
      const outcome = cleanString(params.outcome);
      if (outcome.length > 0 && !DECLARABLE_OUTCOMES.includes(outcome)) {
        throw new PlaygroundApiError(`unsupported outcome "${outcome}"; use ${DECLARABLE_OUTCOMES.join(', ')}`, { code: 'invalid_argument' });
      }

      const body = await request(`/challenges/${encodeURIComponent(id)}/attempts`, {
        query: compactObject({ page, limit, sort, outcome, ...(options.sync === false && { sync: 0 }) }),
        signal: options.signal, token: options.token,
      });
      if (body?.contentGated === true) return { items: [], total: 0, page, limit, sort, contentGated: true };
      if (!Array.isArray(body?.attempts)) {
        throw new PlaygroundApiError('attempt list response has no attempts array', { code: 'invalid_response' });
      }
      const items = body.attempts.map((attempt) => normalizeAttempt(attempt, { detailed: false, now: options.now ?? currentNow() })).filter((attempt) => attempt.id !== undefined);
      return {
        total: Number.isFinite(Number(body.total)) ? Number(body.total) : items.length,
        hasMore: booleanOrUndefined(body.hasMore) ?? booleanOrUndefined(body.has_more)
          ?? (finiteNumber(body.total) !== undefined ? Number(body.total) > page * limit : body.attempts.length >= limit),
        totalNonDraft: Number.isFinite(Number(body.totalNonDraft)) ? Number(body.totalNonDraft) : undefined,
        page,
        limit,
        sort,
        items,
      };
    },

    async getAttempt(attemptId, options = {}) {
      const id = attemptNumber(attemptId);
      if (id === undefined) throw new PlaygroundApiError('Expected a positive submission ID.', { code: 'invalid_argument' });
      const body = await request(`/attempts/${id}`, { signal: options.signal, token: options.token,
        ...(options.sync === false && { query: { sync: 0 } }) });
      const attempt = normalizeAttempt(body, { includeScoringDetails: options.includeScoringDetails, now: options.now ?? currentNow() });
      if (attempt.id !== id) throw new PlaygroundApiError(`Platform returned a different or missing submission ID for #${id}.`, { code: 'attempt_mismatch' });
      return attempt;
    },
  };
}
