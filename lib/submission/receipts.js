import { isDeepStrictEqual } from 'node:util';
import { cleanDetail } from '../redaction.js';

import { attemptScopeError, compact, fail, rethrowCancel, withToken } from '../workflow-result.js';
import { attemptNumber, challengeViewState, compareAttemptRevisions, isEvaluationFailed, isReadyWithoutJob, platformReceivedBundle, refreshedAttemptFields, submissionStateOf, taskAttemptIds, taskAttemptScope, taskBundleMissingIds } from '../task/evidence.js';
import { submissionLimitsFor } from './policy.js';

const accountChanged = () => fail('当前账号已更改，请重新核对登录状态。', 'account_changed');
const scoringFailure = (code, status) => ({ ok: false, error: { code, ...(status !== undefined && { status }) } });

export function createSubmissionReceipts({ client, current, requireAuth, isController: _isController, sessionToken,
  countsFor, forgetOverview, presentationMeta, resolveChallenge }) {
  async function readAttempt(id, challengeId, options) {
    const mismatch = () => fail(`平台返回的提交编号与 #${id} 不一致。`, 'attempt_mismatch');
    let value;
    try {
      value = await client.getAttempt(id, options);
    } catch (error) {
      if (error?.code === 'attempt_mismatch') return mismatch();
      throw error;
    }
    if (attemptNumber(value.id) !== attemptNumber(id)) return mismatch();
    if (challengeId !== undefined && String(value.challengeId) !== String(challengeId)) {
      return fail(`提交 #${id} 属于赛题 ${value.challengeId ?? '（未知）'}，不是本任务的赛题 ${challengeId}。`, 'challenge_mismatch');
    }
    return { ...value, baseUrl: client.baseUrl };
  }

  async function attempt(id, exec, scope = {}) {
    const issue = attemptScopeError(scope, client.baseUrl);
    if (issue) return issue;
    const { challengeId, expectedAccountId } = scope;
    const options = { signal: exec.signal, ...(scope.sync === false && { sync: false }) };
    if (!scope.includeScoringDetails) return readAttempt(id, challengeId, options);

    const token = expectedAccountId === undefined ? '' : (await sessionToken() ?? '');
    let result;
    try {
      if (expectedAccountId !== undefined) {
        const auth = await requireAuth(exec, token);
        if (!auth.authenticated) {
          const { reason } = auth.error;
          result = reason === 'forbidden' ? scoringFailure('forbidden', 403)
            : scoringFailure('authentication_required', reason === 'rejected' ? 401 : undefined);
        } else if (auth.user?.id == null) {
          result = scoringFailure('identity_unknown');
        } else if (String(auth.user.id) !== expectedAccountId) {
          return accountChanged();
        }
      }
      result ??= await readAttempt(id, challengeId, { ...options, token, includeScoringDetails: true });
    } catch (error) {
      rethrowCancel(error, exec);
      const code = ['authentication_required', 'forbidden', 'not_found'].includes(error?.code) ? error.code : 'request_failed';
      result = scoringFailure(code, error?.status);
    }
    if (expectedAccountId !== undefined && (await sessionToken() ?? '') !== token) return accountChanged();
    return result;
  }

  async function attemptOwner(attempt, auth, exec, token, action) {
    const { id, authorId } = attempt;
    if (authorId === undefined || authorId === null || authorId === '') {
      return fail(`平台没有返回提交 #${id} 的作者，无法确认它是本人或名下 Agent 账号的提交，没有${action}。`, 'author_unknown');
    }
    if (auth.user?.id != null && String(auth.user.id) === String(authorId)) return { identity: 'self' };
    let agents;
    try {
      agents = typeof client.listMyAgents === 'function' ? (await client.listMyAgents(withToken({ signal: exec.signal }, token))).items : undefined;
    } catch (error) { rethrowCancel(error, exec); }
    if (!agents) return fail(`提交 #${id} 不是本人账号的提交，且无法读取名下 Agent 账号列表，没有${action}。请稍后重试。`, 'agents_unavailable');
    const agent = agents.find((item) => item?.confirmed && String(item.id) === String(authorId));
    if (!agent) return fail(`提交 #${id} 的作者不是当前登录账号，也不是它名下已确认的 Agent 账号，没有${action}。请提醒用户核对这条提交是谁提交的。`, 'author_mismatch');
    return { identity: 'agent', agentName: agent.name || agent.id };
  }

  async function reportSubmission(args, exec) {
    const state = current(exec);
    if (args.attempt_id !== undefined) {
      if (!['created', 'uploaded', 'upload_failed', 'unknown'].includes(args.submission_state)) return fail('已取得编号时请先用 track 记录真实编号。');
      return track(args, exec, { update: true });
    }
    if (!['not_created', 'unknown'].includes(args.submission_state)) return fail('已取得编号时请先用 track 记录真实编号。');
    const resolved = resolveChallenge ? resolveChallenge(args, exec, { requireChallenge: true })
      : (state?.task ? { ok: true, challengeId: String(state.task.challengeId), bound: true } : fail('当前对话没有 Playground 任务。', 'task_required'));
    if (!resolved.ok) return resolved;
    const challengeId = resolved.challengeId;
    const slice = challengeViewState(state, challengeId);
    const submission = { ...slice?.submission, challengeId, status: args.submission_state,
      message: cleanDetail(args.message || 'Agent 未提供进一步详情。'), reportedBy: 'agent' };
    return { ok: true, workflow: { kind: 'submission', ...(resolved.bound ? {} : { challengeId }), submission,
      ...(args.http_status === 429 ? { limit: { challengeId: String(challengeId), source: 'platform' } } : {}) }, submission };
  }

  async function results(args, exec, { readOnly = false, state = current(exec) } = {}) {
    let targetState = state;
    let explicitChallengeId = typeof args?.challenge_id === 'string' && args.challenge_id.trim() ? args.challenge_id.trim() : undefined;
    if (!state?.task) {
      if (args.attempt_id === undefined) {
        const resolved = resolveChallenge ? resolveChallenge(args, exec, { requireChallenge: false }) : { ok: true, challengeId: explicitChallengeId };
        if (!resolved.ok) return resolved;
        if (resolved.challengeId) {
          explicitChallengeId = resolved.challengeId;
          targetState = challengeViewState(state, resolved.challengeId);
        }
      } else if (explicitChallengeId) {
        targetState = challengeViewState(state, explicitChallengeId);
      }
    } else if (explicitChallengeId && String(state.task.challengeId) !== explicitChallengeId) {
      return fail(`当前对话已绑定赛题 ${state.task.challengeId}，与指定的 challenge_id (${explicitChallengeId}) 不一致。`, 'challenge_mismatch');
    }
    const receipt = targetState?.receipt;
    const scope = state?.task || explicitChallengeId
      ? taskAttemptScope(targetState)
      : { baseUrl: undefined, challengeId: undefined };
    const issue = attemptScopeError(scope, client.baseUrl);
    if (issue) return issue;
    const token = readOnly ? await sessionToken() : undefined;
    const auth = await requireAuth(exec, token);
    if (!auth.authenticated) return auth;
    const id = attemptNumber(args.attempt_id ?? receipt?.attemptId);
    if (!id || (args.attempt_id === undefined && !taskAttemptIds(targetState).includes(id))) return fail('本任务还没有提交回执，请提供要查询的提交编号。');
    const expectedChallenge = state?.task ? scope.challengeId : explicitChallengeId;
    const attempt = await readAttempt(id, expectedChallenge, withToken({ signal: exec.signal, includeScoringDetails: true }, token));
    if (attempt.ok === false) return attempt;
    if (readOnly) {
      const owner = await attemptOwner(attempt, auth, exec, token, '返回结果');
      if (owner.ok === false) return owner;
    }
    // For multi-challenge sessions where attempt_id was passed without challenge_id, refine target slice by authoritative attempt.challengeId.
    const resolvedCid = attempt.challengeId != null ? String(attempt.challengeId) : (explicitChallengeId ?? scope.challengeId);
    const effectiveState = !state?.task && resolvedCid ? challengeViewState(state, resolvedCid) : targetState;
    const effectiveReceipt = effectiveState?.receipt;
    // The platform keeps such a submission queued until it gives up on the bundle, so the receipt's
    // evidence is stated next to the platform state, unless the platform shows the bundle arrived.
    // Terminal failures (`bundleNotReceived`, `evaluation_failed`) cannot reuse the attempt ID and
    // require a new submission; retryable `upload_failed` can retry upload on the same ID when the
    // official CLI/API allows and the platform has not closed it.
    const evaluationFailed = isEvaluationFailed(attempt);
    const readyWithoutJob = attempt.bundleReadyWithoutJob === true
      || (('jobId' in attempt || 'job_id' in attempt) && isReadyWithoutJob(attempt));
    const missing = taskBundleMissingIds(effectiveState).includes(id) && !platformReceivedBundle(attempt);
    const note = attempt.bundleNotReceived
      ? `平台已把提交 #${id} 关闭为“未收到评测包”：它不会被评分，也不会自动重评。不要再往这条提交里重传；需要新建一次提交：请向用户说明原因，按官方要求核对材料，得到用户明确的新建提交请求后再执行。`
      : evaluationFailed
        ? `提交 #${id} 的平台状态为终态评测失败（evaluation_failed）：不要再复用原编号 #${id} 重传；需要新建一次提交：请向用户说明失败原因，按官方要求修复材料，得到用户明确的新建提交请求后再执行。`
        : readyWithoutJob
          ? `提交 #${id} 的评测包状态为 ready，但平台未返回评测任务编号（jobId 为空）且尚未观察到 Worker 接收或执行记录。这表示评测任务可能未正常入队或调度异常，请先核实平台状态与官方说明，不要盲目复用原编号重传；如需新建提交，先向用户说明原因并等待用户明确确认。`
          : missing
            ? `插件的回执显示提交 #${id} 的评测包没有上传成功（upload_failed），平台上没有它的评测包；平台显示的排队状态不代表正在评测。若官方 CLI/API 允许且平台尚未关闭该提交，可按官方协议复用原编号 #${id} 重传（无需新建提交）；处理方法见 playground_task 的 status 结果中的 lastFailure.nextSteps。`
            : undefined;
    const bundleMissing = Boolean(attempt.bundleNotReceived || (!evaluationFailed && !readyWithoutJob && missing));
    const challengeId = attempt.challengeId ?? scope.challengeId;
    const submissionCounts = challengeId === undefined ? undefined
      // Results may be polled: a count younger than SUBMISSION_OVERVIEW_TTL_MS is reused without new reads.
      : await countsFor(String(challengeId), exec, { limits: submissionLimitsFor(state, challengeId), fresh: true,
        ...(readOnly ? { token, user: auth.user } : {}) });
    if (readOnly && await sessionToken() !== token) return accountChanged();
    const latestRaw = readOnly ? state : current(exec);
    const latest = !latestRaw?.task && resolvedCid ? challengeViewState(latestRaw, resolvedCid) : latestRaw;
    const order = effectiveReceipt && compareAttemptRevisions(effectiveReceipt, attempt);
    const canRefresh = !readOnly && attemptNumber(effectiveReceipt?.attemptId) === id && order !== -1
      && isDeepStrictEqual(latest?.receipt, effectiveReceipt) && !attemptScopeError(taskAttemptScope(latest), attempt.baseUrl);
    const reported = effectiveReceipt?.agentReport?.state ?? effectiveReceipt?.submissionState;
    const fallback = ['final', 'running'].includes(reported) ? undefined : reported;
    const { scoringDetails: _omitScoringDetails, ...persistedAttempt } = attempt;
    const { scoringDetails: _omitReceiptScoringDetails, ...cleanReceipt } = effectiveReceipt || {};
    const updated = canRefresh ? { ...cleanReceipt, ...persistedAttempt, ...presentationMeta({}, persistedAttempt).playground,
      ...refreshedAttemptFields(cleanReceipt, persistedAttempt, order), attemptId: id } : undefined;
    return { ok: true, ...attempt,
      ...(bundleMissing ? { bundleMissing: true } : {}),
      ...(note ? { note } : {}),
      ...(submissionCounts ? { submissionCounts } : {}),
      ...(updated ? { workflow: { kind: 'results', ...(submissionCounts ? { submissionCounts } : {}),
        receipt: { ...updated, submissionState: submissionStateOf(updated, fallback) } } } : {}) };
  }

  /**
   * #63 + M2 playground_task track: records a submission made outside the plugin (the official CLI or API)
   * without requiring playground_bind_task. When bound or given challenge_id, verifies challenge match;
   * otherwise attributes authoritatively from the platform attempt's challengeId after checking ownership.
   * Reads only; writes nothing to the platform.
   */
  async function track(args, exec, { update = false } = {}) {
    const state = current(exec);
    const task = state?.task;
    const explicitChallengeId = typeof args?.challenge_id === 'string' && args.challenge_id.trim() ? args.challenge_id.trim() : undefined;
    if (task) {
      if (explicitChallengeId && String(task.challengeId) !== explicitChallengeId) {
        return fail(`当前对话已绑定赛题 ${task.challengeId}，与指定的 challenge_id (${explicitChallengeId}) 不一致。`, 'challenge_mismatch');
      }
      const scope = taskAttemptScope(state);
      const issue = attemptScopeError(scope, client.baseUrl);
      if (issue) return issue;
    }
    const id = Number(typeof args?.attempt_id === 'string' ? args.attempt_id.trim().replace(/^#/, '') : args?.attempt_id);
    if (!Number.isSafeInteger(id) || id <= 0) return fail('attempt_id 必须是正整数提交编号（官方 CLI 或 API 返回的 attempt ID）。');
    const token = await sessionToken();
    const auth = await requireAuth(exec, token);
    if (!auth.authenticated) return auth;
    const expectedChallenge = task ? String(task.challengeId) : explicitChallengeId;
    let attempt;
    try {
      attempt = await readAttempt(id, expectedChallenge, withToken({ signal: exec.signal }, token));
    } catch (error) {
      if (error?.code === 'not_found') return fail(`找不到提交 #${id}，没有记录。请核对 attempt_id。`, 'not_found');
      throw error;
    }
    if (attempt.ok === false) return attempt;
    const challengeId = attempt.challengeId != null ? String(attempt.challengeId) : expectedChallenge;
    if (!challengeId) return fail('平台未返回该提交所属赛题，无法记录。', 'challenge_mismatch');
    const owner = await attemptOwner(attempt, auth, exec, token, '记录');
    if (owner.ok === false) return owner;
    const { identity, agentName } = owner;
    const { authorId } = attempt;
    const verifiedAccountId = identity === 'agent' ? auth.user?.id : undefined;
    const latestRaw = current(exec);
    const latest = task ? latestRaw : challengeViewState(latestRaw, challengeId);
    if (!update && taskAttemptIds(latest).includes(id)) {
      const receipt = latest.receipt;
      const verifiesLegacy = verifiedAccountId != null && receipt?.tracked === true && receipt.identity === 'agent'
        && receipt.verifiedAccountId == null && attemptNumber(receipt.attemptId) === id && String(receipt.authorId) === String(authorId);
      return compact({ ok: true, alreadyTracked: true, attemptId: id, challengeId, identity,
        workflow: verifiesLegacy ? { kind: 'results', receipt: { ...receipt, verifiedAccountId } } : undefined,
        note: `提交 #${id} 已经记在本任务里，没有重复记录。用 playground_task 的 results 读取它的状态。` });
    }
    // A new submission changes today's counts: read them again next time.
    forgetOverview(challengeId);
    const meta = typeof presentationMeta === 'function' ? presentationMeta({}, attempt)?.playground : undefined;
    const reported = ['created', 'uploaded', 'upload_failed', 'unknown'].includes(args.submission_state) ? args.submission_state : undefined;
    const submissionState = submissionStateOf(attempt, reported || 'created');
    const evaluationFailed = isEvaluationFailed(attempt);
    const readyWithoutJob = attempt.bundleReadyWithoutJob === true
      || (('jobId' in attempt || 'job_id' in attempt) && isReadyWithoutJob(attempt));
    const { scoringDetails: _omitTrackedScoringDetails, ...persistedTracked } = attempt;
    const challengeTitle = task?.title || attempt.challengeTitleZh || attempt.challengeTitle;
    const receipt = compact({ ...persistedTracked, ...meta, ok: submissionState !== 'upload_failed', baseUrl: client.baseUrl, attemptId: id, challengeId, challengeTitle,
      submissionState, ...(reported ? { agentReport: { state: reported, message: cleanDetail(args.message || '') } } : {}),
      ...(submissionState === 'upload_failed' ? { error: { code: 'upload_failed', message: cleanDetail(args.message || 'Agent 报告上传失败，提交编号已保留。') } } : {}),
      ...(args.http_status === 429 ? { diagnosis: { challengeId: String(challengeId), reason: 'submission_limit', httpStatus: 429 } } : {}),
      tracked: true, identity, agentName, trackedAt: new Date().toISOString(), verifiedAccountId });
    const accountLabel = identity === 'agent' ? `Agent 账号 ${agentName}` : '本人账号';
    const note = attempt.bundleNotReceived
      ? `已把提交 #${id}（${accountLabel}）记到本任务。平台已将其关闭为“未收到评测包”（bundleNotReceived），不要复用原编号重传；如需重新提交，向用户说明原因并获确认后新建提交。`
      : evaluationFailed
        ? `已把提交 #${id}（${accountLabel}）记到本任务。平台状态为终态评测失败（evaluation_failed），不要复用原编号重传；如需重新提交，向用户说明原因并获确认后新建提交。`
        : submissionState === 'upload_failed'
          ? `已把提交 #${id}（${accountLabel}）记到本任务（upload_failed）。若官方 CLI/API 允许且平台未关闭该提交，可按官方协议复用原编号 #${id} 重传，无需盲目新建提交。`
          : readyWithoutJob
            ? `已把提交 #${id}（${accountLabel}）记到本任务。注意其评测包状态为 ready 但 jobId 为空且无 Worker 接收记录，请先用 playground_task 的 results 核实平台调度状态。`
            : `已把提交 #${id}（${accountLabel}）记到本任务。用 playground_task 的 results 读取它的平台状态和错误详情。`;
    return compact({ ok: true, tracked: true, attemptId: id, challengeId, identity, agentName, status: attempt.status, scoringState: attempt.scoringState,
      execStatus: attempt.execStatus, jobId: attempt.jobId, countsTowardQuota: attempt.countsTowardQuota, nonScoredSubtype: attempt.nonScoredSubtype,
      scoringQueue: attempt.scoringQueue, zeroReason: attempt.zeroReason, workerStatus: attempt.workerStatus,
      evaluationFailed: evaluationFailed || undefined, bundleReadyWithoutJob: readyWithoutJob || undefined,
      note, workflow: { kind: 'receipt', receipt } });
  }

  return { attempt, reportSubmission, results, track };
}
