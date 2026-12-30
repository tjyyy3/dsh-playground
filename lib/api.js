/**
 * Client for the Playground competition API.
 *
 * Read endpoints (no token required for public challenges):
 *   GET /challenges                        list challenges
 *   GET /challenges/facets                 challenge counts per discipline
 *   GET /challenges/{id}                   one challenge with markdown content
 *   GET /challenges/{id}/attempts          submissions for one challenge
 *   GET /attempts/{id}                     one submission with score and scorecard
 *
 * Uses the Harness runtime's global fetch.
 */

import { readFileSync } from 'node:fs';
import { validZonedTimestamp } from './timestamp.js';
import { cleanDetail } from './redaction.js';
import { parseVersion } from './release-versions.js';
import { attemptNumber, challengeLifecycleState, challengeStartTime, firstValidLifecycleTimestamp, isEvaluationFailed, isLateZeroCandidate, isReadyWithoutJob, isTransientLateScored } from './task/evidence.js';

export { challengeLifecycleState };

export const DEFAULT_BASE_URL = 'https://play.bohrium.com';
export const PLUGIN_REPOSITORY_URL = 'https://github.com/tjyyy3/dsh-playground';

/** Read the plugin SemVer version lazily from package.json without touching disk at module import time. */
export function readManifestVersion() {
  try {
    const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
    return parseVersion(version) ? version : null;
  } catch {
    return null;
  }
}

/** Build the RFC 9110 User-Agent header identifying this plugin without any user or host metadata. */
export function buildUserAgent(version) {
  const safeVersion = typeof version === 'string' && parseVersion(version) ? version : 'unknown';
  return `dsh-playground/${safeVersion} (+${PLUGIN_REPOSITORY_URL})`;
}
export const DEFAULT_TIMEOUT_MS = 20000;
export const DEFAULT_MAX_RESPONSE_BYTES = 8 * 1024 * 1024;
export const ATTEMPT_SORTS = ['score', 'newest', 'id', 'id_desc', 'updated'];
export const DECLARABLE_OUTCOMES = ['success', 'partial', 'failed', 'stuck'];
export const COMPETITION_STATUSES = ['draft', 'active', 'ended', 'archived'];
// The most rows one challenge list page returns, on the platform list and on a built-in contest list alike.
export const CHALLENGE_PAGE_SIZE_MAX = 50;
// Pages of CHALLENGE_PAGE_SIZE_MAX that one grouping read of /challenges takes before it reports the
// filter incompletely read.
const CHALLENGE_LIST_MAX_PAGES = 6;
// `origin` values of /challenges that select something, and its two sorts (any other sort is a 400).
export const CHALLENGE_ORIGINS = ['community', 'benchmark', 'hackathon', 'arena'];
export const CHALLENGE_SORTS = ['newest', 'attempts'];

export class PlaygroundApiError extends Error {
  constructor(message, { code = 'request_failed', status, url, cause } = {}) {
    super(message);
    this.name = 'PlaygroundApiError';
    this.code = code;
    this.status = status;
    this.url = url;
    if (cause !== undefined) this.cause = cause;
  }
}

export async function readBoundedResponse(response, {
  maxResponseBytes = DEFAULT_MAX_RESPONSE_BYTES, url, signal, onTooLarge,
} = {}) {
  if (response.body === undefined) {
    throw new PlaygroundApiError('fetchImpl returned a non-conforming response without a body property', {
      code: 'invalid_response', status: response.status, url,
    });
  }
  const reader = response.body?.getReader();
  if (!reader) return '';
  let onAbort;
  let abortPromise;
  if (signal) {
    if (signal.aborted) {
      void reader.cancel().catch(() => {});
      try { reader.releaseLock(); } catch {}
      signal.throwIfAborted();
    }
    abortPromise = new Promise((_, reject) => {
      onAbort = () => {
        void reader.cancel().catch(() => {});
        reject(signal.reason ?? Object.assign(new Error('The operation was aborted'), { name: 'AbortError' }));
      };
      signal.addEventListener('abort', onAbort, { once: true });
    });
    abortPromise.catch(() => {});
  }
  try {
    const decoder = new TextDecoder();
    const parts = [];
    let receivedBytes = 0;
    while (true) {
      const readStep = reader.read();
      if (abortPromise) readStep.catch(() => {});
      const { done, value } = abortPromise ? await Promise.race([readStep, abortPromise]) : await readStep;
      if (signal?.aborted) signal.throwIfAborted();
      if (done) break;
      receivedBytes += value.byteLength;
      if (receivedBytes > maxResponseBytes) {
        const error = new PlaygroundApiError('the platform response is too large to read completely', {
          code: 'response_too_large', status: response.status, url,
        });
        onTooLarge?.(error);
        await reader.cancel().catch(() => {});
        throw error;
      }
      parts.push(decoder.decode(value, { stream: true }));
    }
    parts.push(decoder.decode());
    return parts.join('');
  } finally {
    if (onAbort) signal?.removeEventListener('abort', onAbort);
    try { reader.releaseLock(); } catch {}
  }
}

/**
 * Accept either the site root (`https://play.bohrium.com`) or an `/api`
 * endpoint and return the API root without a trailing slash.
 */
export function normalizeApiBase(input) {
  const raw = String(input ?? DEFAULT_BASE_URL).trim();
  if (raw.length === 0) throw new PlaygroundApiError('baseUrl must not be empty', { code: 'invalid_config' });
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw new PlaygroundApiError('baseUrl is not a valid absolute URL', { code: 'invalid_config' });
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new PlaygroundApiError('baseUrl must use http or https', { code: 'invalid_config' });
  }
  if (url.protocol === 'http:' && !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) {
    throw new PlaygroundApiError('baseUrl must use HTTPS unless the host is localhost, 127.0.0.1, or [::1]', { code: 'invalid_config' });
  }
  if (url.username || url.password) {
    throw new PlaygroundApiError('baseUrl must not contain a username or password', { code: 'invalid_config' });
  }
  let path = url.pathname.replace(/\/+$/, '');
  if (!/\/api$/i.test(path)) path += '/api';
  url.pathname = path;
  url.search = '';
  url.hash = '';
  return url.toString().replace(/\/+$/, '');
}

function positiveInteger(value, fallback, { min = 1, max = Number.MAX_SAFE_INTEGER } = {}) {
  if (value === undefined || value === null || value === '') return fallback;
  const parsed = typeof value === 'number' ? value : Number(value);
  if (!Number.isInteger(parsed) || parsed < min) {
    throw new PlaygroundApiError(`expected an integer >= ${min}, received ${String(value)}`, { code: 'invalid_argument' });
  }
  return Math.min(parsed, max);
}

export function cleanString(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function finiteNumber(value) {
  if (value === null || value === undefined || value === '') return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function booleanOrUndefined(value) {
  return typeof value === 'boolean' ? value : undefined;
}

function compactObject(value) {
  const out = {};
  for (const [key, entry] of Object.entries(value)) {
    if (entry === undefined || entry === null || entry === '') continue;
    out[key] = entry;
  }
  return out;
}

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

function normalizeCard(raw) {
  if (raw === null || typeof raw !== 'object') {
    throw new PlaygroundApiError('challenge list contained a non-object item', { code: 'invalid_response' });
  }
  const title = cleanString(raw.title) || cleanString(raw.title_zh) || cleanString(raw.id);
  return compactObject({
    id: cleanString(raw.id),
    title,
    titleZh: cleanString(raw.title_zh) && cleanString(raw.title_zh) !== title ? cleanString(raw.title_zh) : undefined,
    discipline: cleanString(raw.disc) || undefined,
    difficulty: finiteNumber(raw.difficulty),
    attempts: finiteNumber(raw.attempts),
    origin: cleanString(raw.origin) || undefined,
    status: cleanString(raw.status) || undefined,
    startsAt: challengeStartTime(raw),
    endsAt: firstValidLifecycleTimestamp(raw.endsAt, raw.endAt, raw.ends_at, raw.end_at),
    deadline: firstValidLifecycleTimestamp(raw.deadline, raw.deadlineAt, raw.deadline_at),
    tags: Array.isArray(raw.tags) && raw.tags.length > 0
      ? raw.tags.map((tag) => (typeof tag === 'string' ? tag : tag?.name)).filter(Boolean)
      : undefined,
    hasContent: raw.hasContent === true ? true : undefined,
  });
}

function normalizeResource(raw) {
  if (raw === null || typeof raw !== 'object') return undefined;
  return compactObject({
    name: cleanString(raw.name) || cleanString(raw.dataset_id) || undefined,
    kind: cleanString(raw.kind) || cleanString(raw.type) || undefined,
    description: cleanString(raw.description) || undefined,
    role: cleanString(raw.role) || undefined,
    source: cleanString(raw.source) || undefined,
  });
}

function normalizeChallengeDetail(raw) {
  const card = normalizeCard(raw);
  const content = typeof raw.content === 'string' ? raw.content : '';
  const resources = Array.isArray(raw.resources)
    ? raw.resources.map(normalizeResource).filter((entry) => entry && (entry.name || entry.description))
    : [];
  return {
    ...card,
    content,
    roundEndAt: validZonedTimestamp(raw.roundEndAt),
    contentGated: booleanOrUndefined(raw.contentGated),
    resources,
    reviewStatus: cleanString(raw.reviewStatus) || undefined,
    ...(typeof raw.visibility === 'string' && { visibility: raw.visibility }),
    submittedBy: cleanString(raw.submittedBy) || undefined,
    armiId: cleanString(raw.armiId) || undefined,
    // The website's "用智能体打开" inputs (#67): the challenge's own agent prompt and its season.
    agentPrompt: typeof raw.agentPrompt === 'string' && raw.agentPrompt.trim() ? raw.agentPrompt : undefined,
    hackathonSeasonId: Number.isInteger(raw.hackathonSeasonId) && raw.hackathonSeasonId > 0 ? raw.hackathonSeasonId : undefined,
  };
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

/**
 * One entry of `GET /agent/register`: `{ agentUser: { id, name, agentFramework, operatorConfirmed }, persona }`.
 * Exported for tests; entries without an id are dropped by the caller.
 */
export function normalizeAgentAccount(raw) {
  const user = raw !== null && typeof raw === 'object' && !Array.isArray(raw)
    ? (raw.agentUser !== null && typeof raw.agentUser === 'object' ? raw.agentUser : raw) : {};
  const id = cleanString(typeof user.id === 'number' ? String(user.id) : user.id);
  return compactObject({
    id: id && id.length <= 200 ? id : undefined,
    name: cleanString(user.name) || undefined,
    framework: cleanString(firstDefined(user.agentFramework, user.agent_framework)) || undefined,
    confirmed: booleanOf(firstDefined(user.operatorConfirmed, user.operator_confirmed)) === true,
  });
}

function normalizeCompetition(raw) {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)
    || !Number.isInteger(raw.id) || raw.id <= 0 || !cleanString(raw.slug)) {
    throw new PlaygroundApiError('competition response must contain an integer id and slug', { code: 'invalid_response' });
  }
  return compactObject({
    id: raw.id,
    slug: raw.slug,
    name: cleanString(raw.nameEn) || cleanString(raw.nameZh) || raw.slug,
    nameZh: cleanString(raw.nameZh) || undefined,
    seasonLabel: cleanString(raw.seasonLabelZh) || cleanString(raw.seasonLabelEn) || undefined,
    status: cleanString(raw.status) || undefined,
    startAt: cleanString(raw.startAt) || undefined,
    endAt: cleanString(raw.endAt) || undefined,
    visibility: cleanString(raw.visibility) || undefined,
    completionThreshold: finiteNumber(raw.completionThreshold),
    challengeIds: Array.isArray(raw.challengeIds)
      ? raw.challengeIds.filter((id) => typeof id === 'string' && id.length > 0)
      : undefined,
  });
}

const SEASON_SLUG = /^[A-Za-z0-9_-]{1,40}$/;

function seasonSlug(value) {
  const slug = cleanString(value);
  if (!SEASON_SLUG.test(slug)) throw new PlaygroundApiError('season slug must be a plain word', { code: 'invalid_argument' });
  return slug;
}

// The season a challenge row names, as the slug the list filter takes. The platform writes the number
// (`"season": 2` for `s2`), and leaves it out for a challenge that belongs to no season.
function rowSeasonSlug(hackathon) {
  const value = plainObject(hackathon) ? hackathon.season : undefined;
  if (typeof value === 'number') return Number.isInteger(value) ? `s${value}` : undefined;
  const text = cleanString(value).toLowerCase();
  if (!text) return undefined;
  return /^\d+$/.test(text) ? `s${text}` : text;
}

// One scoring round of a hackathon season. A round without a positive `seq` or without a challenge id list
// is dropped: the grouping it would describe cannot be queried.
function normalizeSeasonRound(raw) {
  if (!plainObject(raw) || !Number.isInteger(raw.seq) || raw.seq <= 0 || !Array.isArray(raw.challengeIds)) return undefined;
  const challengeIds = raw.challengeIds.filter((id) => typeof id === 'string' && id.length > 0);
  return compactObject({
    seq: raw.seq,
    phase: cleanString(raw.phase) || undefined,
    startAt: cleanString(raw.startAt) || undefined,
    endAt: cleanString(raw.endAt) || undefined,
    challengeCount: finiteNumber(raw.challengeCount) ?? challengeIds.length,
    challengeIds,
  });
}

const plainObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const firstDefined = (...values) => values.find((value) => value !== undefined && value !== null);

// An operator id is a positive integer or a short opaque string.
function operatorIdOf(value) {
  if (typeof value === 'number') return Number.isSafeInteger(value) && value > 0 ? value : undefined;
  const text = cleanString(value);
  if (!text || text.length > 100) return undefined;
  return /^\d+$/.test(text) && Number.isSafeInteger(Number(text)) && Number(text) > 0 ? Number(text) : text;
}

function booleanOf(value) {
  if (typeof value === 'boolean') return value;
  if (value === 'true' || value === 1) return true;
  if (value === 'false' || value === 0) return false;
  return undefined;
}

/**
 * `GET /auth/me` may answer with the user itself or wrapped as `{ user }` (the CLI accepts both),
 * in camelCase or snake_case. An Agent token's identity also names its operator and framework.
 * Exported for tests.
 */
export function normalizeCurrentUser(body) {
  if (!plainObject(body)) {
    throw new PlaygroundApiError('current user response is not an object', { code: 'invalid_response' });
  }
  // Fields of the wrapped user win; fields only on the envelope (an operator, say) are kept.
  const account = plainObject(body.user) ? body.user : body;
  const raw = account === body ? body : { ...body, ...account };
  const operator = plainObject(raw.operator) ? raw.operator : {};
  const profile = plainObject(raw.profile) ? raw.profile : {};
  const accountId = firstDefined(account.id, profile.userId, profile.user_id, profile.id, raw.id);
  const id = typeof accountId === 'string' ? cleanString(accountId) || undefined : operatorIdOf(accountId);
  const name = cleanString(raw.name) || cleanString(profile.name);
  const email = cleanString(raw.email) || cleanString(profile.email);
  if (id === undefined && name.length === 0 && email.length === 0) {
    throw new PlaygroundApiError('current user response has no identity', { code: 'invalid_response' });
  }
  return compactObject({
    id,
    name: name || undefined,
    email: email || undefined,
    role: cleanString(raw.role) || undefined,
    userType: cleanString(raw.userType) || cleanString(raw.user_type) || cleanString(profile.userType) || cleanString(profile.user_type) || undefined,
    affiliation: cleanString(raw.affiliation) || undefined,
    operatorId: operatorIdOf(firstDefined(raw.operatorId, raw.operator_id, operator.id)),
    operatorName: cleanString(firstDefined(raw.operatorName, raw.operator_name, operator.name)) || undefined,
    operatorConfirmed: booleanOf(firstDefined(raw.operatorConfirmed, raw.operator_confirmed, operator.confirmed)),
    agentFramework: cleanString(firstDefined(raw.agentFramework, raw.agent_framework)) || undefined,
  });
}

function extractErrorMessage(text, status) {
  if (typeof text === 'string' && text.length > 0) {
    try {
      const body = JSON.parse(text);
      const candidate = body?.error ?? body?.message ?? body?.detail;
      if (typeof candidate === 'string' && candidate.trim().length > 0) return candidate.trim();
      if (candidate !== null && typeof candidate === 'object' && typeof candidate.message === 'string') {
        return candidate.message.trim();
      }
      if (Array.isArray(body?.violations) && body.violations.length > 0) {
        return body.violations
          .map((entry) => (typeof entry === 'string' ? entry : entry?.message ?? entry?.code))
          .filter(Boolean)
          .join('; ');
      }
    } catch {
      // Plain-text error body.
    }
    const trimmed = text.trim();
    if (trimmed.length > 0 && trimmed.length <= 500 && !trimmed.startsWith('<')) return trimmed;
  }
  return `HTTP ${status}`;
}

function httpErrorCode(status) {
  if (status === 401) return 'authentication_required';
  if (status === 403) return 'forbidden';
  if (status === 404) return 'not_found';
  if (status === 429) return 'rate_limited';
  return 'http_error';
}

/**
 * Create a client bound to one API root. `fetchImpl` and `resolveToken` are
 * injectable for tests and for the Host credential seam.
 *
 * `resolveToken` is called before every request: the Harness resolves
 * credentials per operation so a changed token reaches the next call without a
 * restart. Its non-empty result wins over the static `token` option.
 * `maxResponseBytes` bounds each decoded response body before JSON parsing.
 * `fetchImpl` must return a Response with a readable `body` stream; a text()-only stub decodes as an empty body.
 *
 * Methods that accept a string `token` option skip the credential lookup, so a
 * caller can use the same token from `currentToken()` for related reads.
 */
export function createPlaygroundClient({
  baseUrl,
  token,
  resolveToken,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  maxResponseBytes = DEFAULT_MAX_RESPONSE_BYTES,
  fetchImpl,
  now,
  readCache,
  readVersion = readManifestVersion,
} = {}) {
  const apiBase = normalizeApiBase(baseUrl);
  if (!Number.isSafeInteger(maxResponseBytes) || maxResponseBytes <= 0) {
    throw new PlaygroundApiError('maxResponseBytes must be a positive safe integer', { code: 'invalid_config' });
  }
  const staticToken = cleanString(token);
  const fetchFn = fetchImpl ?? globalThis.fetch;
  const requestUserAgent = buildUserAgent(typeof readVersion === 'function' ? readVersion() : readVersion);
  const currentNow = () => (typeof now === 'function' ? now() : now);
  const defaultTimeoutMs = Number.isFinite(Number(timeoutMs)) && Number(timeoutMs) > 0
    ? Number(timeoutMs)
    : DEFAULT_TIMEOUT_MS;

  if (typeof fetchFn !== 'function') {
    throw new PlaygroundApiError('this runtime has no fetch implementation', { code: 'unsupported_runtime' });
  }

  let competitionSchedulesReader;

  async function currentToken() {
    if (typeof resolveToken === 'function') {
      try {
        const value = await resolveToken();
        if (typeof value === 'string' && value.trim().length > 0) return value.trim();
      } catch {
        // Fall back to the static token; a broken credential store must not
        // turn an otherwise public read into a failure.
      }
    }
    return staticToken;
  }

  async function request(pathname, {
    query,
    method = 'GET',
    body,
    signal,
    requiresAuth = false,
    timeoutMs: requestTimeoutMs,
    token: tokenOverride,
  } = {}) {
    const authToken = typeof tokenOverride === 'string' ? tokenOverride.trim() : await currentToken();
    if (requiresAuth && authToken.length === 0) {
      throw new PlaygroundApiError(
        'A Playground token is required for this operation. Set PLAYGROUND_TOKEN in the Harness environment or store a credential with that name.',
        { code: 'authentication_required' },
      );
    }

    const url = new URL(`${apiBase}${pathname.startsWith('/') ? pathname : `/${pathname}`}`);
    for (const [key, value] of Object.entries(query ?? {})) {
      if (value === undefined || value === null || value === '') continue;
      url.searchParams.set(key, String(value));
    }

    const effectiveTimeout = Number.isFinite(requestTimeoutMs) && requestTimeoutMs > 0
      ? requestTimeoutMs
      : defaultTimeoutMs;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      controller.abort(new PlaygroundApiError(`request timed out after ${effectiveTimeout} ms`, {
        code: 'timeout',
        url: url.toString(),
      }));
    }, effectiveTimeout);
    if (timer.unref) timer.unref();
    const forwardAbort = () => controller.abort(signal?.reason);
    if (signal !== undefined) {
      if (signal.aborted) forwardAbort();
      else signal.addEventListener('abort', forwardAbort, { once: true });
    }

    const headers = { accept: 'application/json', 'user-agent': requestUserAgent };
    if (authToken.length > 0) headers.authorization = `Bearer ${authToken}`;
    if (body !== undefined && typeof FormData !== 'undefined' && !(body instanceof FormData)) {
      headers['content-type'] = 'application/json';
    }

    let response;
    let text;
    try {
      response = await fetchFn(url, {
        method,
        headers,
        body,
        signal: controller.signal,
        redirect: 'error',
        ...(tokenOverride === '' && { credentials: 'omit' }),
      });
      text = await readBoundedResponse(response, {
        maxResponseBytes,
        url: url.toString(),
        signal: controller.signal,
        onTooLarge: (error) => controller.abort(error),
      });
    } catch (error) {
      if (signal?.aborted) {
        throw new PlaygroundApiError('request was cancelled', { code: 'cancelled', url: url.toString(), cause: error });
      }
      if (controller.signal.aborted) {
        const reason = controller.signal.reason;
        if (reason instanceof PlaygroundApiError) throw reason;
      }
      if (error instanceof PlaygroundApiError && error.code === 'invalid_response') throw error;
      for (let cause = error; cause; cause = cause.cause) {
        if (cause.message === 'unexpected redirect') {
          throw new PlaygroundApiError(
            'The Playground API answered with a redirect, which the plugin does not follow. Configure the final HTTPS API endpoint.',
            { code: 'redirect_refused', url: url.toString(), cause: error },
          );
        }
      }
      throw new PlaygroundApiError(`could not reach ${url.host}: ${error?.message ?? String(error)}`, {
        code: 'network_error',
        url: url.toString(),
        cause: error,
      });
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener?.('abort', forwardAbort);
    }

    if (!response.ok) {
      throw new PlaygroundApiError(extractErrorMessage(text, response.status), {
        code: httpErrorCode(response.status),
        status: response.status,
        url: url.toString(),
      });
    }
    if (text.trim().length === 0) return null;
    try {
      return JSON.parse(text);
    } catch (error) {
      if (!response.ok) {
        throw new PlaygroundApiError(extractErrorMessage(text, response.status), {
          code: httpErrorCode(response.status),
          status: response.status,
          url: url.toString(),
        });
      }
      throw new PlaygroundApiError('the platform returned a non-JSON response', {
        code: 'invalid_response',
        status: response.status,
        url: url.toString(),
        cause: error,
      });
    }
  }

  /**
   * Every challenge one `/challenges` filter selects, with `row` applied to each item in list order and the
   * items it returns nothing for left out: `{ rows }`.
   *
   * The read is anonymous: an official grouping is public, and a read that carried the signed-in token could
   * answer one account the challenges of another, which the shared grouping cache would then hand to
   * everyone. A filter that holds more than CHALLENGE_LIST_MAX_PAGES pages, and a page that returns nothing
   * while the list still says `has_more`, both fail with `incomplete_list`: the rows describe fewer
   * challenges than the filter does, and a grouping built from them would miscount. The caller keeps the
   * last grouping it read instead of publishing a short one.
   */
  async function collectChallengeRows(query, row, options) {
    const rows = [];
    for (let page = 1; page <= CHALLENGE_LIST_MAX_PAGES; page += 1) {
      const body = await request('/challenges', {
        query: { ...query, page, per_page: CHALLENGE_PAGE_SIZE_MAX }, signal: options.signal, token: '',
      });
      if (!Array.isArray(body?.items)) {
        throw new PlaygroundApiError('challenge list response has no items array', { code: 'invalid_response' });
      }
      for (const item of body.items) {
        const value = plainObject(item) ? row(item) : undefined;
        if (value) rows.push(value);
      }
      if (body.has_more !== true) return { rows };
      if (body.items.length === 0) break;
    }
    throw new PlaygroundApiError('the challenge list filter could not be read completely', { code: 'incomplete_list' });
  }

  return {
    baseUrl: apiBase,
    ...(readCache ? { readCache } : {}),

    /** The token the next request would use ('' when there is none). Never logged or returned to tools. */
    currentToken,

    async noticeSeasons({ signal }) {
      const rows = await request('/hackathon/seasons', { token: '', signal });
      if (!Array.isArray(rows) || rows.some((row) => !plainObject(row) || !cleanString(row.slug)
        || (row.rounds != null && (!Array.isArray(row.rounds) || row.rounds.some((round) => !Number.isSafeInteger(round?.seq) || round.seq < 1))))) {
        throw new PlaygroundApiError('Invalid competition notice seasons', { code: 'invalid_response' });
      }
      return rows;
    },
    async noticeHub({ signal }) {
      const rows = await request('/contests', { token: '', signal });
      if (!Array.isArray(rows) || rows.some((row) => !plainObject(row) || !SEASON_SLUG.test(row.slug ?? '') || typeof row.hasPage !== 'boolean')) {
        throw new PlaygroundApiError('Invalid competition hub', { code: 'invalid_response' });
      }
      return rows;
    },
    async getCompetitionSchedules(options) {
      options?.signal?.throwIfAborted();
      if (!competitionSchedulesReader) {
        const { createCompetitionSchedulesReader } = await import('./competition-schedules.js');
        competitionSchedulesReader ??= createCompetitionSchedulesReader({
          baseUrl: apiBase,
          timeoutMs: defaultTimeoutMs,
          readCache,
          async readText(url, { signal }) {
            signal?.throwIfAborted();
            const controller = new AbortController();
            const forwardAbort = () => controller.abort(signal?.reason);
            if (signal !== undefined) {
              if (signal.aborted) forwardAbort();
              else signal.addEventListener('abort', forwardAbort, { once: true });
            }
            try {
              const response = await fetchFn(url, {
                method: 'GET',
                headers: { 'user-agent': requestUserAgent },
                signal: controller.signal,
                cache: 'no-cache',
                credentials: 'omit',
                redirect: 'error',
              });
              if (!response.ok) {
                void response.body?.cancel().catch(() => {});
                if (controller.signal.aborted) controller.signal.throwIfAborted();
                throw new PlaygroundApiError('could not read the public competition page or its script', { status: response.status, url: url.href });
              }
              return await readBoundedResponse(response, {
                maxResponseBytes,
                url: url.href,
                signal: controller.signal,
                onTooLarge: (error) => controller.abort(error),
              });
            } finally {
              signal?.removeEventListener?.('abort', forwardAbort);
            }
          },
        });
      }
      options?.signal?.throwIfAborted();
      return competitionSchedulesReader.read(options);
    },

    async getPublicParticipation({ signal } = {}) {
      const body = await request('/stats/participation', { token: '', signal });
      return body?.total;
    },

    async getPublicDiscussionCount({ signal } = {}) {
      const body = await request('/topics', { token: '', signal });
      return Array.isArray(body?.topics) ? body.topics.length : undefined;
    },

    async getPublicFeed({ signal } = {}) {
      const body = await request('/feed', { token: '', signal });
      if (!Array.isArray(body)) return undefined;
      return body.filter((item) => typeof item?.text === 'string' && item.text.trim())
        .slice(0, 8).map((item) => ({ text: item.text, time: cleanString(item.time) || undefined }));
    },

    async listCompetitions(params = {}, options = {}) {
      const status = cleanString(params.status);
      if (status && !COMPETITION_STATUSES.includes(status)) {
        throw new PlaygroundApiError(`unsupported competition status "${status}"`, { code: 'invalid_argument' });
      }
      const body = await request('/hackathon/seasons', { signal: options.signal, token: options.token });
      if (!Array.isArray(body)) {
        throw new PlaygroundApiError('competition list response is not an array', { code: 'invalid_response' });
      }
      const items = body.map(normalizeCompetition).filter((item) => !status || item.status === status);
      return { total: items.length, items };
    },

    async getCurrentUser(options = {}) {
      try {
        const user = normalizeCurrentUser(await request('/auth/me', {
          requiresAuth: true,
          signal: options.signal,
          token: options.token,
        }));
        return { authenticated: true, baseUrl: apiBase, user };
      } catch (error) {
        // `reason` tells a missing token from one the platform refused. Invalid, expired and revoked
        // tokens all answer 401, so they cannot be told apart. Network and other failures still throw.
        if (error instanceof PlaygroundApiError) {
          if (error.status === 401 && error.code === 'authentication_required') return { authenticated: false, baseUrl: apiBase, reason: 'rejected' };
          if (error.status === 403 && error.code === 'forbidden') return { authenticated: false, baseUrl: apiBase, reason: 'forbidden' };
          if (error.code === 'authentication_required') return { authenticated: false, baseUrl: apiBase, reason: 'no_token' };
        }
        throw error;
      }
    },

    async getCompetition(competitionId, options = {}) {
      const id = positiveInteger(competitionId, undefined);
      if (id === undefined) throw new PlaygroundApiError('competition_id is required', { code: 'invalid_argument' });
      return normalizeCompetition(await request(`/hackathon/seasons/${id}`, { signal: options.signal }));
    },

    async getUserSubmissions(options = {}) {
      const rows = await request('/user-submissions', { requiresAuth: true, signal: options.signal, token: options.token });
      if (!Array.isArray(rows)) throw new PlaygroundApiError('user submissions response is not an array', { code: 'invalid_response' });
      return rows;
    },

    /** The Agent accounts registered under the signed-in account: `{ items: [{ id, name, framework, confirmed }] }`. */
    async listMyAgents(options = {}) {
      const body = await request('/agent/register', { requiresAuth: true, signal: options.signal, token: options.token });
      const list = Array.isArray(body) ? body : Array.isArray(body?.items) ? body.items : undefined;
      if (!list) throw new PlaygroundApiError('agent account list response is not an array', { code: 'invalid_response' });
      return { items: list.map(normalizeAgentAccount).filter((item) => item.id !== undefined) };
    },

    async listChallenges(params = {}, options = {}) {
      const page = positiveInteger(params.page, 1);
      const perPage = positiveInteger(params.perPage ?? params.per_page, 10, { min: 1, max: CHALLENGE_PAGE_SIZE_MAX });
      const sort = cleanString(params.sort) || 'newest';
      if (sort !== 'newest' && sort !== 'attempts') {
        throw new PlaygroundApiError(`unsupported sort "${sort}"; use newest or attempts`, { code: 'invalid_argument' });
      }
      const query = compactObject({
        search: cleanString(params.search),
        disc: cleanString(params.discipline ?? params.disc),
        origin: cleanString(params.origin),
        season: cleanString(params.season),
        tag: cleanString(params.tag),
        sort,
        page,
        per_page: perPage,
      });

      const body = await request('/challenges', { query, signal: options.signal, token: options.token });
      if (!Array.isArray(body?.items)) {
        throw new PlaygroundApiError('challenge list response has no items array', { code: 'invalid_response' });
      }
      const items = body.items.map(normalizeCard).filter((item) => item.id);
      return {
        total: Number.isFinite(Number(body.total)) ? Number(body.total) : items.length,
        page: Number.isFinite(Number(body.page)) ? Number(body.page) : page,
        perPage: Number.isFinite(Number(body.per_page)) ? Number(body.per_page) : perPage,
        pages: Number.isFinite(Number(body.pages)) ? Number(body.pages) : 1,
        hasMore: body.has_more === true,
        items,
      };
    },

    /**
     * The scoring rounds of one hackathon season as the platform numbers them:
     * `{ currentSeq?, rounds: [{ seq, phase?, startAt?, endAt?, challengeCount, challengeIds }] }`.
     *
     * The rounds keep the order the endpoint returns them in, which is the order of their time windows
     * (`s4` answers `seq` 1 to 7 with rising `startAt`, read 2026-11-24); the plugin does not renumber or
     * reorder them by `seq`. Each round's `challengeIds` keep the official order of that round as well.
     * `GET /api/challenges` ignores a round filter (checked 2026-11-24), so a round is read by its own
     * challenge ids. The read is anonymous: the rounds are public, and a shared grouping must not depend on
     * who is signed in.
     */
    async getSeasonRounds(season, options = {}) {
      const slug = seasonSlug(season);
      const body = await request(`/hackathon/seasons/by-slug/${slug}/rounds`, { signal: options.signal, token: '' });
      if (!Array.isArray(body?.rounds)) {
        throw new PlaygroundApiError('season rounds response has no rounds array', { code: 'invalid_response' });
      }
      return compactObject({ currentSeq: finiteNumber(body.currentSeq),
        rounds: body.rounds.map(normalizeSeasonRound).filter(Boolean) });
    },

    /**
     * The hackathon track of every challenge of one season, in list order: `{ rows: [{ id, track, trackZh? }] }`.
     * `GET /api/challenges` ignores a track filter (checked 2026-11-24), so tracks are grouped from this
     * read. A challenge without a track is left out, and a row that names another season fails the read with
     * `invalid_response` instead of grouping that season's challenges under this one.
     */
    async listSeasonTracks(season, options = {}) {
      const slug = seasonSlug(season);
      return collectChallengeRows({ season: slug }, (item) => {
        // An unknown `season` leaves `GET /api/challenges` unfiltered (checked 2026-11-24), so a row of
        // another season means the filter was ignored and these rows describe a season nobody asked for.
        const rowSeason = rowSeasonSlug(item.hackathon);
        if (rowSeason !== undefined && rowSeason !== slug.toLowerCase()) {
          throw new PlaygroundApiError(`the challenge list ignored the season filter "${slug}" and answered ${rowSeason}`, { code: 'invalid_response' });
        }
        const id = cleanString(item.id);
        const track = plainObject(item.hackathon) ? cleanString(item.hackathon.track) : '';
        if (!id || !track) return undefined;
        return compactObject({ id, track, trackZh: cleanString(item.hackathon.trackZh) || undefined });
      }, options);
    },

    /**
     * The tags of every challenge one tag selects, in list order: `{ rows: [{ id, tags }] }`.
     * A contest the website selects by its own tag groups those challenges by the other tags they carry,
     * so the group holds challenge ids of this contest only: a challenge outside it cannot join a group by
     * carrying the same tag. A row that does not carry the requested tag fails the read with
     * `invalid_response`: the filter was ignored, and grouping the answer would mix in other contests.
     */
    async listTaggedChallengeTags(tag, options = {}) {
      const value = cleanString(tag);
      if (!value) throw new PlaygroundApiError('tag must be a non-empty string', { code: 'invalid_argument' });
      return collectChallengeRows({ tag: value }, (item) => {
        const id = cleanString(item.id);
        if (!id) return undefined;
        const tags = Array.isArray(item.tags)
          ? item.tags.map((entry) => (typeof entry === 'string' ? cleanString(entry) : cleanString(entry?.name))).filter(Boolean)
          : [];
        // A row without the requested tag means the filter was ignored, which would let a challenge outside
        // the contest join one of its groups by carrying the same other tag.
        if (!tags.includes(value)) {
          throw new PlaygroundApiError(`the challenge list ignored the tag filter "${value}"`, { code: 'invalid_response' });
        }
        return { id, tags };
      }, options);
    },

    /**
     * Challenge counts per discipline key:
     * `{ total, unclassified, disciplines: { key: count }, formalDisciplines?: { key: count } }`.
     * The platform answers `{ attempts, disciplines, formalDisciplines, subDisciplines, total, unclassified }`.
     * `disciplines` holds every `disc` value the list accepts; `formalDisciplines` is the platform's curated
     * set of broad fields, kept when it is an object. Keys longer than 100 characters and counts that are
     * not positive integers are dropped.
     */
    async getChallengeFacets(options = {}) {
      const body = await request('/challenges/facets', { signal: options.signal, token: options.token });
      const isMap = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
      if (!isMap(body) || !isMap(body.disciplines)) {
        throw new PlaygroundApiError('challenge facets response has no disciplines object', { code: 'invalid_response' });
      }
      const counts = (source) => {
        const kept = {};
        for (const [key, count] of Object.entries(source)) {
          const name = key.trim();
          if (name.length === 0 || name.length > 100 || !Number.isInteger(count) || count <= 0) continue;
          kept[name] = count;
        }
        return kept;
      };
      return compactObject({ total: finiteNumber(body.total), attempts: finiteNumber(body.attempts), unclassified: finiteNumber(body.unclassified), disciplines: counts(body.disciplines),
        formalDisciplines: isMap(body.formalDisciplines) ? counts(body.formalDisciplines) : undefined });
    },

    // The author list exposes sourceQuestionId only when the caller may see it.
    // A missing field, ambiguous match or incomplete response cannot identify a challenge.
    async findAuthoredChallenge(sourceQuestionId, { token, signal }) {
      let match;
      for (let page = 1; ; page++) {
        const body = await request('/users/me/challenges', { token, signal, requiresAuth: true, query: { page, per_page: 200 } });
        if (!Array.isArray(body?.items) || body.page !== page || typeof body.hasMore !== 'boolean') return;
        for (const item of body.items) {
          if (item?.sourceQuestionId !== sourceQuestionId) continue;
          const id = cleanString(item.id);
          if (!id || (match && match !== id)) return;
          match = id;
        }
        if (!body.hasMore) return match;
        if (!body.items.length) return;
      }
    },

    async getChallenge(id, options = {}) {
      const challengeId = cleanString(id);
      if (challengeId.length === 0) {
        throw new PlaygroundApiError('challenge id must not be empty', { code: 'invalid_argument' });
      }
      const body = await request(`/challenges/${encodeURIComponent(challengeId)}`, { signal: options.signal, token: options.token });
      if (body === null || typeof body !== 'object') {
        throw new PlaygroundApiError('challenge detail response is not an object', { code: 'invalid_response' });
      }
      return normalizeChallengeDetail(body);
    },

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
