import { createHash, randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { PlaygroundApiError } from './api.js';
import { createMaterialAccess } from './material-access.js';
import { challengeWebBase, publicChallengeUrl } from './links.js';
import { createCatalog } from './catalog.js';
import { readCompetitionNotices } from './competition-notices.js';
import { createAuth } from './auth.js';
import { cleanDetail } from './redaction.js';
import { beijingDate, countSubmissions, detectStatementLimit, parsePlatformTime, submissionLimitsFor, submitPolicy } from './submission/policy.js';
import { createTaskLifecycle } from './task/lifecycle.js';
import { createSubmissionReceipts } from './submission/receipts.js';
import { createSubmissionHandoff } from './submission/handoff.js';
import { createSubmissionOverview } from './submission/overview.js';
import { attemptScopeError, compact, controllerTaskError, fail } from './workflow-result.js';
import { isReceiptDerivedSubmission, attemptScore, attemptNumber, belongsTo, challengeViewState, compareAttemptRevisions, keepsWorkerProgress, platformReceivedBundle, receiptBundleMissing, receiptClosed, submissionStateOf, supersedesTransientLateZero, taskAttemptIds, taskAttemptScope, taskBundleClosedIds, taskBundleMissingIds, workChallengeId } from './task/evidence.js';
import { observedKey } from './controller/projection.js';
export { SUBMISSION_OVERVIEW_TTL_MS } from './submission/overview.js';

export { cleanDetail, beijingDate, countSubmissions, detectStatementLimit, parsePlatformTime, submitPolicy };
export { submissionLimitsFor, platformReceivedBundle, receiptBundleMissing, taskAttemptIds, taskBundleClosedIds, taskBundleMissingIds };
export { challengeLifecycleState, SUBMIT_RULE, SUBMISSION_EXECUTION_RULES, ASK_FIRST_REASONS, submissionCountsText } from './submission/policy.js';

// v1 records grew incrementally. Validate known fields when present and retain extensions,
// including the original CLI payloads on archived check cards and receipts.
const v1Record = (shape) => z.object(shape).partial().passthrough();
const identifier = z.union([z.string(), z.number()]);
const attemptId = identifier.refine((value) => attemptNumber(value) !== undefined);
const attemptIds = z.array(z.number().int().positive());
const count = z.number().int().nonnegative();
const taskSchema = v1Record({
  challengeId: identifier, title: z.string(), cwd: z.string(), mode: z.string(),
  sourceSessionId: identifier, baseUrl: z.string(), webUrl: z.string(),
});
const materialsSchema = v1Record({
  outputs_path: z.string(), bundle_path: z.string(), trace_path: z.string(), manifest_path: z.string(),
});
const materialScopes = z.array(v1Record({ path: z.string(), kind: z.string(), recursive: z.boolean() }));
const materialAccessSchema = v1Record({
  requestId: z.string(), purpose: z.string(), operation: z.string(), resumable: z.boolean(), scopes: materialScopes,
});
const limitSchema = z.object({
  source: z.enum(['statement', 'platform']), limit: z.number().int().positive().optional(),
  period: z.string().optional(), excerpt: z.string().optional(), at: z.string().optional(),
}).passthrough();
const countsSchema = v1Record({
  challengeId: identifier, scope: z.string(), date: z.string(), timezone: z.string(), countedAt: z.string(),
  total: count, lifetime: count, counted: count.nullable(), knownCounted: count, selfTotal: count, agentTotal: count,
  partial: z.boolean(), partialReasons: z.array(z.string()), limits: z.array(limitSchema.partial()),
});
const policySchema = v1Record({
  askFirst: z.boolean(), reasons: z.array(z.string()), reasonText: z.string(), announcement: z.string(), challengeState: z.string(),
});
const submissionSchema = v1Record({
  requestId: z.string(), status: z.string(), challengeId: identifier, title: z.string(), cwd: z.string(),
  workspaceId: identifier, workspaceRoot: z.string(), baseUrl: z.string(), controllerDelegated: z.boolean(),
  challengeState: z.string(), challengeStartsAt: z.string(), challengeEndsAt: z.string(),
  expectedAccount: v1Record({ id: identifier, name: z.string().nullable(), userType: z.string().nullable() }),
  materials: materialsSchema, materialScopes, policy: policySchema, counts: countsSchema.nullable(), limits: z.array(limitSchema.partial()),
  attemptId: attemptId.nullable(), attemptIds, latestAttemptId: attemptId.nullable(),
  recovery: v1Record({ requestId: z.string(), status: z.string(), attemptId: attemptId.nullable(), attemptIds }).nullable(),
  dispatchedAt: z.string(), quotaConfirmed: z.boolean(), message: z.string(), reportedBy: z.string(),
});

// Retired checks and uploads can still be replayed from a v1 event log.
const challengeSchema = v1Record({ id: identifier, title: z.string() });
const argsSchema = materialsSchema.extend({
  challenge_id: identifier.optional(), attempt_id: z.union([attemptId, z.literal(0), z.literal('')]).nullish(),
  method: z.string().optional(), harness: z.string().optional(),
});
const bundleSummarySchema = v1Record({
  files: count, totalBytes: count, nonTextCount: count, symlinkCount: count, complete: z.boolean(),
  layout: v1Record({ hasOutputs: z.boolean(), hasManifest: z.boolean() }),
});
const preparedSchema = v1Record({
  ok: z.boolean(), checkId: z.string(), checkedAt: z.string(), baseUrl: z.string(), cwd: z.string(),
  challenge: challengeSchema, args: argsSchema, traceCount: count, submitter: z.string(),
  files: z.array(v1Record({ kind: z.string(), path: z.string(), bytes: count, sha256: z.string() })),
  bundleSummary: bundleSummarySchema, bundleWarning: z.string(), statementLimit: limitSchema.partial(),
  submissionCounts: countsSchema.nullable(), submitPolicy: policySchema,
});
const diagnosisSchema = v1Record({
  challengeId: identifier, stage: z.string(), reason: z.string(), httpStatus: z.number().int(), requestId: z.string(),
  attemptId: attemptId.nullable(), attemptCreated: z.boolean(), possibleMatch: z.boolean(), outcomeUnknown: z.boolean(),
  details: z.array(z.string()), nextSteps: z.string(), platformLimit: count, bundle: bundleSummarySchema,
  bundleSha256: z.string(), at: z.string(), superseded: z.boolean(),
});
const receiptSchema = v1Record({
  ok: z.boolean(), attemptId: attemptId.nullable(), challengeId: identifier, challengeTitle: z.string(),
  challenge: challengeSchema, args: argsSchema, baseUrl: z.string(), traceCount: count, confirmedAt: z.string(),
  tracked: z.boolean(), trackedAt: z.string(), identity: z.string(), authorId: identifier, verifiedAccountId: identifier,
  submissionState: z.string(), agentReport: v1Record({ state: z.string(), message: z.string() }).nullable(),
  stage: z.string(), status: z.string().nullable(), bundleStatus: z.string().nullable(), execStatus: z.string(),
  jobId: identifier.nullable(), countsTowardQuota: z.boolean().nullable(), bundleNotReceived: z.boolean(),
  evaluationFailed: z.boolean(), bundleReadyWithoutJob: z.boolean(), lateZeroSettled: z.boolean(),
  // Early CLI receipts copied scoring_state directly, before normalizeAttempt.
  score: z.number().nullable(),
  scoringState: z.union([z.string(), v1Record({
    state: z.string(), scoreIsFinal: z.boolean(), displayScore: z.number().nullable(),
    provisionalScore: z.number().nullable(), scoreMax: z.number().nullable(),
  })]).nullable(),
  error: z.union([z.string(), v1Record({ code: identifier, message: z.string() })]).nullable(),
  diagnosis: diagnosisSchema.nullable(),
});

// attemptIds lists the submissions made through this conversation, oldest first; receipt stays the latest.
// bundleMissingIds lists the submissions whose latest receipt here says the bundle upload failed, so the
// platform holds no bundle for them. lastFailure is the diagnosis of the latest failed confirmation (see
// cliFailure), kept until a receipt without one replaces it. All three are optional so states persisted
// before they existed still validate under stateVersion 1.
// rejectedBundles lists the bundles the Worker refused in this conversation, per challenge, newest last
// (at most REJECTED_BUNDLES_MAX), so a later failure of another kind does not hide that a bundle was
// refused. It is optional too.
// bundleClosedIds lists the task's submissions that a recorded receipt showed closed by the platform as
// "bundle missing" (bundleNotReceived), so their history rows keep saying so after a newer receipt
// replaced that one. It is optional too.
const accountingSchema = v1Record({
  receipt: receiptSchema.nullable(), materials: materialsSchema.nullable(), submission: submissionSchema.nullable(),
  attemptIds, bundleMissingIds: attemptIds, bundleClosedIds: attemptIds, lastFailure: diagnosisSchema.nullable(),
});
const stateSchema = accountingSchema.extend({
  task: taskSchema.nullable(), prepared: preparedSchema.nullable(), receipt: receiptSchema.nullable(),
  // materialAccess held the retired external material request; older states may still carry it.
  materialAccess: materialAccessSchema.nullish(),
  rejectedBundles: z.array(z.object({ challengeId: z.string(), sha256: z.string(), at: z.string().optional() }).passthrough()).optional(),
  // Submission limits recorded per challenge (#62): from the statement at a material check, or a platform 429.
  submissionLimits: z.array(limitSchema.extend({ challengeId: z.string() })).optional(),
  // The latest count of today's submissions (countSubmissions), from a material check or a results query.
  submissionCounts: countsSchema.nullish(),
  // Per-challenge accounting slices for multi-challenge controllers and unbound chats (M2).
  byChallenge: z.record(z.string(), accountingSchema).optional(),
});
const REJECTED_BUNDLES_MAX = 10;
// A diagnosis of a Worker refusal adds its challenge and bundle hash; the same pair moves to the end.
function withRejectedBundle(state, diagnosis) {
  if (diagnosis?.reason !== 'bundle_rejected' || typeof diagnosis.bundleSha256 !== 'string' || !diagnosis.bundleSha256
    || diagnosis.challengeId === undefined || diagnosis.challengeId === null) return state;
  const entry = compact({ challengeId: String(diagnosis.challengeId), sha256: diagnosis.bundleSha256,
    at: typeof diagnosis.at === 'string' ? diagnosis.at : undefined });
  const kept = (Array.isArray(state.rejectedBundles) ? state.rejectedBundles : [])
    .filter((item) => item.challengeId !== entry.challengeId || item.sha256 !== entry.sha256);
  return { ...state, rejectedBundles: [...kept, entry].slice(-REJECTED_BUNDLES_MAX) };
}
// Apply the same receipt evidence to the conversation and to its per-challenge slices.
// The id of a marked submission leaves the list only with a successful receipt for it (a re-upload) or
// platform evidence that its bundle arrived. Every other receipt for it, an interrupted retry
// (`outcome_unknown`) included, keeps the mark: the bundle most likely is still missing.
// A closed submission stays listed in bundleClosedIds while later receipts, for other submissions,
// replace its receipt; only platform evidence that its bundle arrived removes it.
function withReceiptEvidence(state, receipt) {
  const id = attemptNumber(receipt?.attemptId);
  const clears = receipt?.ok === true || platformReceivedBundle(receipt);
  const missing = taskBundleMissingIds(state).filter((item) => !clears || item !== id);
  if (receiptBundleMissing(receipt) && !missing.includes(id)) missing.push(id);
  const closed = taskBundleClosedIds(state).filter((item) => !platformReceivedBundle(receipt) || item !== id);
  if (receiptClosed(receipt) && !closed.includes(id)) closed.push(id);
  const { lastFailure, bundleMissingIds, bundleClosedIds, ...rest } = state;
  // A results query carries the same diagnosis on; the recorded one keeps whether it was acted on.
  const failure = receipt?.diagnosis && lastFailure?.at === receipt.diagnosis.at ? lastFailure : receipt?.diagnosis;
  return { ...rest, ...(missing.length || bundleMissingIds ? { bundleMissingIds: missing } : {}),
    ...(closed.length || bundleClosedIds ? { bundleClosedIds: closed } : {}),
    ...(failure ? { lastFailure: failure } : {}) };
}

function refreshKeepsEvidence(receipt, next) {
  if (receipt.trackedAt !== next.trackedAt || receipt.confirmedAt !== next.confirmedAt || !isDeepStrictEqual(receipt.agentReport, next.agentReport)) return false;
  if (receipt.verifiedAccountId != null && (receipt.verifiedAccountId !== next.verifiedAccountId
    || String(receipt.authorId) !== String(next.authorId))) return false;
  const order = compareAttemptRevisions(receipt, next);
  if (order) return order > 0;
  if (receipt.lateZeroSettled === true && next.lateZeroSettled !== true) return false;
  const canSupersedeLateZero = supersedesTransientLateZero(receipt, next);
  const settled = !canSupersedeLateZero && (submissionStateOf(receipt) === 'final' || receiptClosed(receipt));
  if (order === 0 && settled && (receipt.status !== next.status || receipt.score !== next.score
    || !isDeepStrictEqual(receipt.scoringState, next.scoringState))) return false;
  const nextStatus = submissionStateOf(next);
  return (!settled || nextStatus === 'final' || receiptClosed(next))
    && (canSupersedeLateZero || receipt.scoringState?.scoreIsFinal !== true || next.scoringState?.scoreIsFinal === true)
    && (canSupersedeLateZero || nextStatus === 'final' || receiptClosed(next) || keepsWorkerProgress(receipt, next))
    && (receipt.submissionState !== 'uploaded' || next.submissionState === 'uploaded' || ['running', 'final'].includes(nextStatus));
}
// A material check or a mode switch after a failure means the agent acted on it: the prompt stops
// asking it to read the failure first (index.js), while playground_task status keeps it.
const withFailureSeen = (state) => (state.lastFailure && typeof state.lastFailure === 'object' && !state.lastFailure.superseded
  ? { ...state, lastFailure: { ...state.lastFailure, superseded: true } } : state);
/**
 * Task recorded before webUrl existed: build it from the API base the task was created against, not the
 * current one, so the drawer opens the site the task belongs to. Tasks without a baseUrl stay unchanged.
 */
function taskWithWebUrl(task) {
  if (!task || typeof task !== 'object' || Array.isArray(task) || (typeof task.webUrl === 'string' && task.webUrl)) return task;
  const id = task.challengeId;
  if (typeof task.baseUrl !== 'string' || !task.baseUrl || !((typeof id === 'string' && id) || Number.isFinite(id))) return task;
  return { ...task, webUrl: publicChallengeUrl(task.baseUrl, id) };
}

const HANDOFF_ACK_STATUSES = new Set(['dispatching', 'dispatched', 'unknown', 'not_created']);

function replaySubmission(previous, submission) {
  if (!previous || !submission || taskAttemptScope({ task: previous, receipt: submission }).conflict) return submission;
  const sameRequest = Boolean(previous.requestId && submission.requestId === previous.requestId);
  const recovery = submission.recovery;
  const cancelled = submission.reportedBy === 'workbench' && submission.status === 'not_created'
    && sameRequest && recovery?.requestId === previous.requestId;
  if (sameRequest && !cancelled && submission.attemptId == null && HANDOFF_ACK_STATUSES.has(submission.status)) {
    if (isReceiptDerivedSubmission(previous)) {
      return {
        ...previous,
        ...(previous.dispatchedAt == null && submission.dispatchedAt ? { dispatchedAt: submission.dispatchedAt } : {}),
      };
    }
    if (submission.status === 'dispatching' && ['dispatched', 'unknown', 'not_created'].includes(previous.status)) {
      return previous;
    }
  }
  if (!recovery?.requestId || submission.attemptId != null || recovery.attemptId != null) return submission;
  if (!cancelled && recovery.requestId !== previous.recovery?.requestId) return submission;
  const attemptId = (cancelled ? attemptNumber(previous.attemptId) : undefined) ?? attemptNumber(previous.recovery?.attemptId);
  return attemptId === undefined ? submission : { ...submission, recovery: { ...recovery, attemptId } };
}

function withChallengeSlice(state, cid, updater) {
  if (!cid) return state;
  const key = String(cid);
  const prevMap = state.byChallenge && typeof state.byChallenge === 'object' && !Array.isArray(state.byChallenge)
    ? state.byChallenge : {};
  const prevSlice = prevMap[key] && typeof prevMap[key] === 'object' ? prevMap[key] : {};
  const nextSlice = updater(prevSlice);
  return { ...state, byChallenge: { ...prevMap, [key]: nextSlice } };
}

export const workflowProjection = {
  key: 'playgroundTask', stateVersion: 1, stateSchema,
  init: () => ({ task: null, prepared: null, receipt: null, attemptIds: [] }),
  apply(state, event) {
    let change = event.type === 'tool/result' ? event.data.meta?.playgroundWorkflow : undefined;
    if (event.type === 'command/done' && event.data.text?.startsWith('{"playgroundWorkflow":')) {
      try { change = JSON.parse(event.data.text).playgroundWorkflow; } catch { return state; }
    }
    if (!change) return state;
    if (change.kind === 'submission') {
      const cid = !state.task ? (change.challengeId || workChallengeId(change.submission)) : undefined;
      if (cid) {
        const limited = withSubmissionLimit(state, change.limit?.challengeId, change.limit);
        return withChallengeSlice({ ...limited, prepared: null }, cid, (slice) => ({
          ...slice,
          submission: replaySubmission(slice.submission, change.submission),
        }));
      }
      return { ...withSubmissionLimit(state, change.limit?.challengeId, change.limit),
        prepared: null, submission: replaySubmission(state.submission, change.submission) };
    }
    if (change.kind === 'materials') {
      const cid = !state.task ? change.challengeId : undefined;
      if (cid) {
        return withChallengeSlice({ ...state, prepared: null }, cid, (slice) => ({ ...slice, materials: change.materials }));
      }
      return { ...state, prepared: null, materials: change.materials };
    }
    // Refused bundles are kept per challenge, so they stay true across a new task or a bind.
    const refused = { ...(Array.isArray(state.rejectedBundles) && state.rejectedBundles.length ? { rejectedBundles: state.rejectedBundles } : {}),
      ...(Array.isArray(state.submissionLimits) && state.submissionLimits.length ? { submissionLimits: state.submissionLimits } : {}) };
    if (change.kind === 'task') return { task: change.task, prepared: null, receipt: null, attemptIds: [], ...refused };
    // Legacy attemptIds carry no challenge IDs, so a compatible bind keeps the full history.
    if (change.kind === 'bind') {
      const id = change.task?.challengeId;
      if (state.task || (state.receipt && (!belongsTo(state.receipt, id)
        || taskAttemptScope({ task: change.task, receipt: state.receipt }).conflict))) return state;
      const keepsReceipt = belongsTo(state.receipt, id);
      const missing = keepsReceipt ? taskBundleMissingIds(state) : [];
      const closed = keepsReceipt ? taskBundleClosedIds(state) : [];
      const failure = state.lastFailure && String(state.lastFailure.challengeId) === String(id) ? state.lastFailure : undefined;
      return { task: change.task, prepared: null,
        receipt: keepsReceipt ? state.receipt : null, attemptIds: keepsReceipt ? taskAttemptIds(state) : [],
        ...(missing.length ? { bundleMissingIds: missing } : {}), ...(closed.length ? { bundleClosedIds: closed } : {}),
        ...(failure ? { lastFailure: failure } : {}), ...refused };
    }
    if (change.kind === 'mode') return { ...withFailureSeen(state), task: { ...state.task, mode: change.mode }, prepared: null };
    // Replay retired check events for historical count snapshots; current entry points never emit them.
    if (change.kind === 'prepared') return { ...state, prepared: change.prepared };
    if (change.kind === 'receipt' || change.kind === 'results') {
      const id = attemptNumber(change.receipt?.attemptId);
      const refresh = change.kind === 'results';
      const cid = !state.task ? workChallengeId(change.receipt) : undefined;
      if (cid) {
        const sliceView = challengeViewState(state, cid);
        if (refresh) {
          const sliceScope = taskAttemptScope(sliceView);
          if (!id || id !== attemptNumber(sliceView?.receipt?.attemptId) || sliceScope.conflict
            || taskAttemptScope({ task: sliceScope, receipt: change.receipt }).conflict
            || !refreshKeepsEvidence(sliceView.receipt, change.receipt)) return state;
        }
        const prevSliceIds = taskAttemptIds(sliceView);
        const submittedId = attemptNumber(sliceView?.submission?.attemptId);
        const recoveryId = attemptNumber(sliceView?.submission?.recovery?.attemptId);
        const reportsRecovery = change.receipt?.agentReport && recoveryId === id;
        const advancesSlice = sliceView?.submission && id && !taskAttemptScope({ task: sliceView.submission, receipt: change.receipt }).conflict
          && (submittedId === id || (!submittedId && !refresh && (!prevSliceIds.includes(id) || reportsRecovery)));
        const limited = withSubmissionLimit(state, change.receipt?.diagnosis?.challengeId, platformLimitEntry(change.receipt?.diagnosis));
        const counted = change.submissionCounts ? { ...limited, submissionCounts: change.submissionCounts } : limited;
        const topUpdated = withRejectedBundle(withReceiptEvidence(counted, change.receipt), change.receipt?.diagnosis);
        const topIds = taskAttemptIds({ attemptIds: [...taskAttemptIds(state), id] });
        const nextBase = { ...topUpdated, prepared: null, receipt: change.receipt, attemptIds: topIds };
        return withChallengeSlice(nextBase, cid, (slice) => ({
          ...withReceiptEvidence(slice, change.receipt),
          receipt: change.receipt,
          attemptIds: taskAttemptIds({ attemptIds: [...prevSliceIds, id] }),
          ...(advancesSlice ? { submission: { ...sliceView.submission, status: submissionStateOf(change.receipt, change.receipt.submissionState), attemptId: id } } : {}),
        }));
      }
      if (refresh) {
        const currentScope = taskAttemptScope(state);
        if (!id || id !== attemptNumber(state.receipt?.attemptId) || currentScope.conflict
          || taskAttemptScope({ task: currentScope, receipt: change.receipt }).conflict
          || !refreshKeepsEvidence(state.receipt, change.receipt)) return state;
      }
      const previousIds = taskAttemptIds(state);
      const submittedId = attemptNumber(state.submission?.attemptId);
      const recoveryId = attemptNumber(state.submission?.recovery?.attemptId);
      const reportsRecovery = change.receipt?.agentReport && recoveryId === id;
      const advancesSubmission = state.submission && id && !taskAttemptScope({ task: state.submission, receipt: change.receipt }).conflict
        && (submittedId === id || (!submittedId && !refresh && (!previousIds.includes(id) || reportsRecovery)));
      const limited = withSubmissionLimit(state, change.receipt?.diagnosis?.challengeId, platformLimitEntry(change.receipt?.diagnosis));
      const counted = change.submissionCounts ? { ...limited, submissionCounts: change.submissionCounts } : limited;
      return { ...withRejectedBundle(withReceiptEvidence(counted, change.receipt), change.receipt?.diagnosis), prepared: null, receipt: change.receipt,
        ...(advancesSubmission ? { submission: { ...state.submission, status: submissionStateOf(change.receipt, change.receipt.submissionState), attemptId: id } } : {}),
        attemptIds: taskAttemptIds({ attemptIds: [...previousIds, id] }) };
    }
    // A failed confirmation that left no receipt clears the card and records its diagnosis.
    if (change.kind === 'clear') {
      const next = { ...withRejectedBundle(withSubmissionLimit(state, change.failure?.challengeId, platformLimitEntry(change.failure)), change.failure), prepared: null, ...(change.failure ? { lastFailure: change.failure } : {}) };
      const cid = !state.task ? change.failure?.challengeId : undefined;
      return cid ? withChallengeSlice(next, cid, (slice) => ({ ...slice, lastFailure: change.failure })) : next;
    }
    return state;
  },
  wire: { viewSchema: stateSchema, view: (state) => ({ ...state, task: taskWithWebUrl(state.task), attemptIds: taskAttemptIds(state),
    ...(taskBundleMissingIds(state).length ? { bundleMissingIds: taskBundleMissingIds(state) } : {}),
    ...(taskBundleClosedIds(state).length ? { bundleClosedIds: taskBundleClosedIds(state) } : {}) }) },
};

export { CHALLENGE_CONTENT_MAX, disciplineFacets } from './catalog.js';
export { loginFailure, cliUpdateNotice } from './auth.js';
export { REASONS_HEADER, withoutReasonsList } from './redaction.js';

const LIMIT_SOURCES = ['statement', 'platform'];
// One recorded limit per challenge and source, newest wins; at most 50 challenges are kept.
function withSubmissionLimit(state, challengeId, entry) {
  if (!entry || challengeId === undefined || challengeId === null || !LIMIT_SOURCES.includes(entry.source)) return state;
  const id = String(challengeId);
  const kept = (Array.isArray(state.submissionLimits) ? state.submissionLimits : []).filter((item) => item.challengeId !== id || item.source !== entry.source);
  return { ...state, submissionLimits: [...kept, compact({ ...entry, challengeId: id })].slice(-100) };
}
// The limit a failed confirmation records: a submission_limit refusal, with the number when the reply names it.
const platformLimitEntry = (failure) => (failure?.reason === 'submission_limit'
  ? compact({ limit: Number.isSafeInteger(failure.platformLimit) ? failure.platformLimit : undefined, at: failure.at, source: 'platform' }) : undefined);
// The platform closes a submission whose bundle never arrived (about an hour later: failed, "bundle
// missing", "请重新提交") and does not score a late upload into it, so the agent reads its state first.
export function createWorkflow({ ctx, client, cli, presentationMeta, tokenStatus, isController, readCache = client?.readCache, overview = createSubmissionOverview(client, { readCache }) }) {
  const current = (exec) => ctx.sessionProjections.stateOf(exec.agent.session, 'playgroundTask');
  const materialFailure = (error) => ({ ...fail(error.message, error.code), workflow: { kind: 'clear' } });
  // Keep identity and quota reads on the same token for this operation.
  const sessionToken = async () => (typeof client.currentToken === 'function' ? client.currentToken() : undefined);


  const { countsFor, forgetOverview } = overview;
  const { catalog, challenge, atlasSchedules } = createCatalog({ client, readCache });
  const leaderboards = new Map();
  function pruneExpiredLeaderboards(now) {
    for (const [storedKey, entry] of leaderboards) {
      if (entry.expires !== undefined && entry.expires <= now) leaderboards.delete(storedKey);
    }
  }
  async function joinLeaderboardPending(key, pending, signal, start) {
    signal?.throwIfAborted();
    pending.waiters += 1;
    let settled = false;
    const release = () => {
      if (settled) return;
      settled = true;
      pending.waiters -= 1;
      if (pending.waiters === 0) {
        if (leaderboards.get(key) === pending) leaderboards.delete(key);
        pending.controller.abort();
      }
    };
    let onAbort;
    let abortPromise;
    if (signal) {
      abortPromise = new Promise((_, reject) => {
        onAbort = () => {
          release();
          reject(signal.reason);
        };
        signal.addEventListener('abort', onAbort, { once: true });
      });
    }
    if (start) start();
    try {
      const value = abortPromise
        ? await Promise.race([pending.promise, abortPromise])
        : await pending.promise;
      signal?.throwIfAborted();
      return compact(value);
    } finally {
      if (onAbort) signal.removeEventListener('abort', onAbort);
      if (!settled) {
        settled = true;
        pending.waiters -= 1;
      }
    }
  }
  async function challengeLeaderboard({ challengeId, baseUrl, refresh = false }, { signal } = {}) {
    const platform = challengeWebBase(client.baseUrl);
    if (baseUrl && challengeWebBase(baseUrl) !== platform) return fail('赛题与当前平台不一致。', 'platform_changed');
    signal?.throwIfAborted();
    let token = '';
    try {
      const resolved = await sessionToken();
      if (typeof resolved === 'string') token = resolved.trim();
    } catch { token = ''; }
    signal?.throwIfAborted();
    if (challengeWebBase(client.baseUrl) !== platform) return fail('当前平台已变化，请重新读取。', 'platform_changed');
    const tokenKey = token ? createHash('sha256').update(token).digest('hex') : '';
    const key = JSON.stringify([platform, tokenKey, challengeId]);
    const cached = leaderboards.get(key);
    if (!refresh) {
      if (cached?.expires > Date.now()) return compact(cached.value);
      if (cached?.promise && !cached.controller.signal.aborted) return joinLeaderboardPending(key, cached, signal);
    }
    const controller = new AbortController();
    const pending = { controller, waiters: 0, promise: null };
    if (!leaderboards.has(key) && leaderboards.size >= 100) {
      pruneExpiredLeaderboards(Date.now());
      if (leaderboards.size >= 100) leaderboards.delete(leaderboards.keys().next().value);
    }
    leaderboards.set(key, pending);
    return joinLeaderboardPending(key, pending, signal, () => {
      pending.promise = (async () => {
        const fetchSignal = controller.signal;
        let page;
        try {
          try {
            page = await client.listAttempts(challengeId, { sort: 'score', perPage: 30 }, { signal: fetchSignal, token, sync: false });
          } catch (error) {
            if (!token || error?.status !== 401 || fetchSignal.aborted || challengeWebBase(client.baseUrl) !== platform) throw error;
            page = await client.listAttempts(challengeId, { sort: 'score', perPage: 30 }, { signal: fetchSignal, token: '', sync: false });
          }
          fetchSignal.throwIfAborted();
        } catch (error) {
          if (leaderboards.get(key) === pending) leaderboards.delete(key);
          if (fetchSignal.aborted) throw error;
          if (challengeWebBase(client.baseUrl) !== platform) return fail('当前平台已变化，请重新读取。', 'platform_changed');
          if (![401, 403, 404].includes(error?.status)) throw error;
          return { ok: true, baseUrl: client.baseUrl, challengeId, sota: null, items: [], ranks: [], hasMore: false };
        }
        if (challengeWebBase(client.baseUrl) !== platform) {
          if (leaderboards.get(key) === pending) leaderboards.delete(key);
          return fail('当前平台已变化，请重新读取。', 'platform_changed');
        }
        const seen = new Set();
        const items = (page.contentGated ? [] : page.items).slice(0, 30).flatMap((item) => {
          const { scoreIsFinal, finalScore } = attemptScore(item);
          const id = attemptNumber(item.id);
          if (!id || seen.has(id) || (item.challengeId != null && String(item.challengeId) !== challengeId)
            || !scoreIsFinal || !Number.isFinite(finalScore)) return [];
          seen.add(id);
          return [compact({ id, score: finalScore, authorId: item.authorId, authorName: item.authorName, modelTag: item.modelTag,
            harness: item.harness, createdAt: item.createdAt })];
        }).sort((a, b) => b.score - a.score);
        const ranks = [];
        let currentRank = 0;
        for (let i = 0; i < items.length; i++) {
          if (i === 0 || items[i].score !== items[i - 1].score) currentRank = i + 1;
          ranks.push({ id: items[i].id, rank: currentRank });
        }
        const value = { ok: true, baseUrl: client.baseUrl, challengeId, sota: items[0] ?? null, items: items.slice(0, 10), ranks,
          total: page.contentGated ? undefined : page.total, topScore: items[0]?.score, sampleCount: items.length,
          // Nearest-rank percentile of the scored page, not a population percentile or rank.
          p90Score: items.at(-Math.ceil(items.length * 0.9))?.score,
          hasMore: !page.contentGated && (page.hasMore ?? (Number.isFinite(page.total) ? page.total > page.items.length : page.items.length >= 30)) };
        const now = Date.now();
        pruneExpiredLeaderboards(now);
        if (leaderboards.get(key) === pending) leaderboards.set(key, { expires: now + 30_000, value });
        return value;
      })();
      pending.promise.catch(() => {});
    });
  }
  const { auth, login, requireAuth, userOrUndefined, checkCredentialDrift, startAccountSwitch, verifyAccount } = createAuth({ ctx, client, cli, tokenStatus, readCache });
  const materialAccess = createMaterialAccess(ctx);
  /**
   * #63: the ask-first policy for a new submission to `challenge` from today's counts read now (bypassing
   * the overview cache) and the limits recorded now. `counts` is undefined when they cannot be read.
   */
  async function livePolicy(challenge, exec, { token, user } = {}) {
    const recorded = submissionLimitsFor(current(exec), challenge?.id).filter((entry) => entry.source !== 'statement');
    const statement = detectStatementLimit(challenge?.content);
    const limits = statement ? [...recorded, statement] : recorded;
    user ??= await userOrUndefined(exec, token);
    const [counts, credentialDrift] = user
      ? await Promise.all([
        countsFor(String(challenge.id), exec, { token, user, limits }),
        checkCredentialDrift(exec, { token, user }),
      ])
      : [undefined, undefined];
    return { counts, user, limits, credentialDrift, policy: submitPolicy({ counts, limits, challenge, user, credentialDrift }) };
  }
  /**
   * Resolve the target challenge for playground_task actions without requiring playground_bind_task.
   * Priority: explicit challenge_id -> legacy bound state.task -> single observed challenge -> fail loudly if ambiguous.
   */
  function resolveChallenge(args, exec, { requireChallenge = true } = {}) {
    const state = current(exec);
    const explicit = typeof args?.challenge_id === 'string' ? args.challenge_id.trim() : '';
    const boundId = state?.task?.challengeId !== undefined && state.task.challengeId !== null && state.task.challengeId !== ''
      ? String(state.task.challengeId) : '';
    if (boundId) {
      if (explicit && explicit !== boundId) {
        return fail(`当前对话已绑定赛题 ${boundId}，与指定的 challenge_id (${explicit}) 不一致。`, 'challenge_mismatch');
      }
      return { ok: true, challengeId: boundId, bound: true };
    }
    if (explicit) return { ok: true, challengeId: explicit, bound: false };
    let observed;
    try { observed = ctx.sessionProjections.stateOf(exec.agent.session, observedKey); } catch {}
    const ids = [];
    const seen = new Set();
    for (const item of observed?.challenges ?? []) {
      const id = item?.id !== undefined && item.id !== null ? String(item.id).trim() : '';
      if (id && !seen.has(id)) { seen.add(id); ids.push(id); }
    }
    if (!ids.length && state?.byChallenge && typeof state.byChallenge === 'object') {
      for (const id of Object.keys(state.byChallenge)) {
        if (id && !seen.has(id)) { seen.add(id); ids.push(id); }
      }
    }
    if (ids.length === 1) return { ok: true, challengeId: ids[0], inferred: true, bound: false };
    if (ids.length >= 2) {
      return {
        ...fail(`当前对话涉及多道赛题（${ids.join('、')}），请明确传入 challenge_id。`, 'challenge_id_required'),
        observedChallengeIds: ids,
      };
    }
    if (!requireChallenge) return { ok: true, challengeId: undefined, bound: false };
    return {
      ...fail('请明确传入 challenge_id，或先在当前对话读取赛题后再操作。', 'challenge_id_required'),
      observedChallengeIds: [],
    };
  }

  /** The policy for the target challenge, for playground_task status; undefined when no challenge applies. */
  async function taskPolicy(exec, args = {}) {
    const state = current(exec);
    const resolved = resolveChallenge(args, exec, { requireChallenge: false });
    if (!resolved.ok) return resolved;
    if (!resolved.challengeId) return undefined;
    if (state?.task) {
      const issue = attemptScopeError(taskAttemptScope(state), client.baseUrl);
      if (issue) return issue;
    } else {
      const slice = challengeViewState(state, resolved.challengeId);
      const issue = attemptScopeError(taskAttemptScope(slice), client.baseUrl);
      if (issue) return issue;
    }
    const challenge = await client.getChallenge(String(resolved.challengeId), { signal: exec.signal });
    const live = await livePolicy(challenge, exec, { token: await sessionToken() });
    return { ...live, challengeId: String(resolved.challengeId) };
  }
  const changes = new Map();
  const materialKeys = ['outputs_path', 'bundle_path', 'trace_path', 'manifest_path'];
  async function record(workflow, exec) {
    const id = randomUUID();
    changes.set(id, { sessionId: exec.agent.id, workflow });
    try {
      const logged = await ctx.commands.execute(exec.agent, `/playground ${JSON.stringify({ action: 'record_submission', id })}`, [], exec.signal);
      if (logged?.result?.kind !== 'success') throw new PlaygroundApiError('无法保存提交交接状态，未继续派发。', { code: 'record_failed' });
    } finally { changes.delete(id); }
  }

  async function resolveMaterials(args, exec, options) {
    const input = Object.fromEntries(materialKeys.flatMap((key) => {
      const value = args[key];
      return typeof value === 'string' && value.trim() ? [[key, value.trim()]] : [];
    }));
    const access = await materialAccess.begin(exec, options);
    const keys = Object.keys(input);
    const paths = await access.resolveAll(keys.map((key) => ({ path: input[key] })));
    return { access, materials: Object.fromEntries(keys.map((key, index) => [key, paths[index]])) };
  }

  async function setMaterials(args, exec) {
    const resolved = resolveChallenge(args, exec, { requireChallenge: Boolean(isController?.(exec.agent)) });
    if (!resolved.ok) return resolved;
    try {
      const { materials } = await resolveMaterials(args, exec, { challengeId: resolved.challengeId });
      const cid = resolved.bound ? undefined : resolved.challengeId;
      return compact({
        ok: true,
        ...(cid ? { challengeId: cid } : {}),
        materials,
        note: '仅记录材料引用，没有读取内容、检查格式或提交。',
        workflow: { kind: 'materials', ...(cid ? { challengeId: cid } : {}), materials },
      });
    } catch (error) { return materialFailure(error); }
  }

  const { start, bind } = createTaskLifecycle({ ctx, client, current, requireAuth, isController });
  const { requestSubmission } = createSubmissionHandoff({ ctx, client, current, requireAuth, sessionToken, livePolicy, isController,
    resolveMaterials, materialFailure, record });
  const { attempt, results, track, reportSubmission } = createSubmissionReceipts({ client, current, requireAuth, isController,
    sessionToken, countsFor, forgetOverview, presentationMeta, resolveChallenge });

  // Both history reads are session-free and include attempts made outside the plugin.
  async function readMyHistory(read) {
    try {
      return { ok: true, ...await read() };
    } catch (error) {
      if (error?.code === 'authentication_required') return fail('登录后可查看提交历史。', 'authentication_required');
      if (['account_changed', 'identity_unknown'].includes(error?.code)) return fail(error.message, error.code);
      throw error;
    }
  }

  async function myAttempts(args, exec) {
    const issue = attemptScopeError(args, client.baseUrl);
    return issue ?? readMyHistory(() => overview.history(args, exec));
  }

  return { start, bind, results, track, taskPolicy, catalog, atlasSchedules, competitionNotices: (exec) => readCompetitionNotices(client, exec),
    auth, attempt, login, startAccountSwitch, verifyAccount, myAttempts,
    myAttemptsSummary: (exec) => readMyHistory(() => overview.historySummary(exec)),
    challenge, challengeLeaderboard, requestSubmission, setMaterials, reportSubmission,
    async command(inv) {
      const input = JSON.parse(inv.rawInput);
      const exec = { agent: inv.agent, signal: inv.signal };
      let result;
      // Login status and catalog reads use the session-free query service (lib/queries.js).
      if (['context', 'mode'].includes(input.action) && isController?.(exec.agent)) result = controllerTaskError();
      else if (input.action === 'context') result = { ok: true, workflow: { kind: 'task', task: input.task } };
      else if (input.action === 'mode') {
        const state = current(exec);
        result = state?.task ? { ok: true, workflow: { kind: 'mode', mode: input.mode === 'author' ? 'author' : 'participate' } } : fail('当前没有任务。');
      } else if (input.action === 'start') result = await start(input, exec);
      else if (input.action === 'record_submission') {
        const pending = changes.get(input.id);
        if (!pending || pending.sessionId !== exec.agent.id) result = fail('提交状态记录已失效。', 'invalid_request');
        else { changes.delete(input.id); result = { ok: true, workflow: pending.workflow }; }
      }
      else if (input.action === 'materials') result = await setMaterials(input, exec);
      else if (input.action === 'results') result = await results(input, exec);
      else return { kind: 'error', text: '未知 Playground 操作。' };
      return { kind: result.ok ? 'success' : 'error', text: JSON.stringify({ playgroundWorkflow: result.workflow, ...result }) };
    },
  };
}
