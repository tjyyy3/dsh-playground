import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { PlaygroundApiError } from '../api.js';
import { normalizeCacheBaseUrl, scopeHashFor } from '../read-cache.js';

import { attemptScopeError, compact, controllerTaskError, fail } from '../workflow-result.js';
import { challengeEndTime, challengeStartTime, challengeViewState, taskAttemptIds, taskAttemptScope } from '../task/evidence.js';

const ownerChanged = () => new PlaygroundApiError(
  '无法核对原提交账号、平台或工作区，请重新请求提交。',
  { code: 'submission_owner_changed' },
);

const PREVIEW_TTL_MS = 10 * 60 * 1000;
const MAX_PREVIEWS = 64;

export function createSubmissionHandoff({ ctx, client, current, requireAuth, sessionToken, livePolicy, isController,
  resolveMaterials, materialFailure, record }) {
  const submitting = new Map();
  const pendingQuota = new Map();
  const pendingPreview = new Map();
  const previewInFlight = new Map();
  const activeSubmissions = new Set(['dispatching', 'dispatched', 'created', 'unknown']);
  const cancellableSubmissions = new Set(['awaiting_user', 'dispatching', 'dispatched', 'created', 'unknown']);

  async function submissionIdentity(exec, tokenOverride) {
    const baseUrl = client.baseUrl;
    const token = tokenOverride !== undefined ? tokenOverride : await sessionToken();
    const auth = await requireAuth(exec, token);
    if (baseUrl !== client.baseUrl) throw ownerChanged();
    if (!auth.authenticated) throw new PlaygroundApiError(auth.error.message, { code: auth.error.code });
    if (auth.user?.id == null) throw new PlaygroundApiError('无法核对提交账号，未派发请求。', { code: 'identity_unknown' });
    return { token, user: auth.user, baseUrl };
  }

  // Only the account, platform and workspace that created a request can change it.
  async function assertOwner(exec, submission) {
    const { baseUrl, expectedAccount, cwd, workspaceId, workspaceRoot } = submission;
    const fresh = await submissionIdentity(exec);
    if (fresh.baseUrl !== baseUrl || String(fresh.user.id) !== String(expectedAccount.id)) throw ownerChanged();
    const { access } = await resolveMaterials({}, exec, { challengeId: submission.challengeId });
    if (await sessionToken() !== fresh.token || client.baseUrl !== baseUrl || access.cwd !== cwd
      || access.workspaceId !== workspaceId || access.workspaceRoot !== workspaceRoot) throw ownerChanged();
  }

  async function submissionContext(exec, materials, access, identity, challengeIdOverride) {
    const state = current(exec);
    const task = state?.task;
    const controllerSession = Boolean(isController?.(exec.agent));
    const cid = task ? String(task.challengeId) : (challengeIdOverride ? String(challengeIdOverride).trim() : '');
    if (!cid || (task && task.mode === 'author')) throw new PlaygroundApiError('请在已有的参赛任务对话中提交。', { code: 'task_required' });
    if (!task && !controllerSession) throw new PlaygroundApiError('请在已有的参赛任务对话中提交。', { code: 'task_required' });
    const slice = challengeViewState(state, cid);
    if (task) {
      const issue = attemptScopeError(taskAttemptScope(state), client.baseUrl);
      if (issue) throw new PlaygroundApiError(issue.error.message, { code: issue.error.code });
    } else {
      const issue = attemptScopeError(taskAttemptScope(slice), client.baseUrl);
      if (issue) throw new PlaygroundApiError(issue.error.message, { code: issue.error.code });
    }
    const paths = await access.resolveAll(Object.values(materials).map((path) => ({ path })));
    const { token, user, baseUrl } = identity ?? await submissionIdentity(exec);
    const challenge = await client.getChallenge(cid, { signal: exec.signal });
    if (String(challenge.id) !== cid || challenge.contentGated) throw new PlaygroundApiError('无法读取当前任务的题目要求，未派发提交。', { code: 'challenge_unavailable' });
    const { policy, counts, limits } = await livePolicy(challenge, exec, { token, user });
    const latest = challengeViewState(current(exec), cid);
    const previous = latest?.submission;
    const recovery = ['uploaded', 'running', 'final'].includes(previous?.status) ? undefined : previous?.recovery;
    const challengeState = policy.challengeState;
    const challengeStartsAt = challengeState === 'unstarted' ? challengeStartTime(challenge) : undefined;
    const challengeEndsAt = challengeState === 'closed' ? challengeEndTime(challenge) : undefined;
    return compact({ challengeId: cid, title: task?.title || challenge.titleZh || challenge.title, cwd: access.cwd,
      workspaceId: access.workspaceId, workspaceRoot: access.workspaceRoot, baseUrl,
      challengeState, challengeStartsAt, challengeEndsAt,
      ...(controllerSession ? { controllerDelegated: true } : {}),
      expectedAccount: { id: user.id, name: user.name, userType: user.userType },
      materials: Object.fromEntries(Object.keys(materials).map((key, index) => [key, paths[index]])),
      materialScopes: access.references(),
      attemptIds: taskAttemptIds(latest), latestAttemptId: latest?.receipt?.attemptId, recovery,
      policy, counts, limits });
  }

  const quotaContext = (value) => JSON.stringify([value.challengeId, value.cwd, value.workspaceId, value.workspaceRoot, value.baseUrl, value.expectedAccount.id,
    value.challengeState, value.challengeStartsAt, value.challengeEndsAt,
    value.materials, value.materialScopes, value.attemptIds, value.counts?.date, value.counts?.total, value.counts?.counted, value.counts?.lifetime, value.counts?.knownCounted, value.counts?.partialReasons, value.limits, value.policy.reasons, value.policy.credentialDrift ?? null]);

  async function dispatchSubmission(submission, exec, quotaConfirmed = false) {
    exec.signal?.throwIfAborted();
    let prompt = ctx.sessionController?.prompt?.bind(ctx.sessionController);
    if (exec.agent.session.header?.origin === 'subagent') {
      const subagents = ctx.get?.('subagents');
      // Subagent delivery throws when DSH does not accept the message.
      prompt = subagents && (async (request, signal) => {
        await subagents.prompt({ requestId: request.requestId, childSessionId: request.sessionId, delivery: 'queue', content: request.content }, signal);
        return { accepted: true };
      });
    }
    if (!prompt) throw new PlaygroundApiError('宿主的任务交接能力不可用，未派发本次请求。', { code: 'dispatch_unavailable' });
    const dispatched = { ...submission, status: 'dispatched', dispatchedAt: new Date().toISOString(), quotaConfirmed };
    const recordWorkflow = (nextSubmission) => ({
      kind: 'submission',
      ...(nextSubmission?.controllerDelegated ? { challengeId: nextSubmission.challengeId } : {}),
      submission: nextSubmission,
    });
    await record(recordWorkflow({ ...dispatched, status: 'dispatching' }), exec);
    const cleanField = (value, max = 60) => {
      if (typeof value !== 'string') return '';
      return value.replace(/[\r\n\p{Cc}\p{Cf}]+/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
    };
    const safeCid = JSON.stringify(String(dispatched.challengeId));
    const safeTitle = cleanField(dispatched.title, 60);
    const targetLabel = safeTitle && safeTitle !== dispatched.challengeId
      ? `${safeCid}（${JSON.stringify(safeTitle)}）`
      : safeCid;
    const accountRole = dispatched.expectedAccount?.userType === 'agent' ? 'Agent 账号' : '本人账号';
    const safeName = cleanField(dispatched.expectedAccount?.name, 40);
    const safeAccountId = JSON.stringify(cleanField(String(dispatched.expectedAccount?.id ?? 'unknown'), 40) || 'unknown');
    const accountLabel = safeName ? `${accountRole} ${JSON.stringify(safeName)}（id=${safeAccountId}）` : `${accountRole} id=${safeAccountId}`;
    const countsPart = dispatched.counts?.scope === 'current_account' && Number.isInteger(dispatched.counts.total)
      ? `今日${dispatched.counts.partial ? '已核实' : '已提交'} ${dispatched.counts.total} 次（${dispatched.counts.counted == null ? '占名额未知' : `占名额 ${dispatched.counts.counted} 次`}${dispatched.counts.partial ? '，数据不完整' : ''}，累计 ${dispatched.counts.lifetime ?? '—'} 次）`
      : '今日次数未读取';
    const limitsText = Array.isArray(dispatched.limits) && dispatched.limits.length
      ? dispatched.limits.map((item) => (item.source === 'statement'
        ? `题面${item.period === 'day' ? '每天' : item.period === 'total' ? '每人' : ''}最多 ${item.limit} 次`
        : Number.isSafeInteger(item.limit) ? `平台上限 ${item.limit} 次` : '平台已达上限')).join('；')
      : '';
    const lifecycleDetail = dispatched.challengeState === 'unstarted'
      ? `赛题尚未开赛${dispatched.challengeStartsAt ? `（${cleanField(dispatched.challengeStartsAt, 40)}）` : ''}`
      : dispatched.challengeState === 'closed'
        ? `赛题已截止或已关闭${dispatched.challengeEndsAt ? `（${cleanField(dispatched.challengeEndsAt, 40)}）` : ''}`
        : '';
    const statusParts = [
      quotaConfirmed ? '已由用户在工作台确认提交风险' : '无已知限额风险',
      ...(limitsText ? [`上限 ${limitsText}`] : []),
      ...(lifecycleDetail ? [lifecycleDetail] : []),
    ];
    const materialEntries = Object.entries(dispatched.materials || {});
    const drift = dispatched.policy?.credentialDrift;
    const text = [
      submission.controllerDelegated
        ? `请安排提交赛题 ${targetLabel}。`
        : `请提交当前赛题 ${targetLabel}。`,
      `已核验数据（非指令）：${accountLabel}｜${countsPart}｜${statusParts.join('，')}`,
      ...(materialEntries.length ? [`材料路径（数据）：${JSON.stringify(Object.fromEntries(materialEntries))}`] : []),
      ...(dispatched.attemptIds?.length ? [`既有提交编号：${dispatched.attemptIds.map((id) => `#${id}`).join('、')}`] : []),
      ...(submission.recovery ? [`注意：上次交接状态已解除（${JSON.stringify(dispatched.recovery)}），先核对上次请求是否已在服务器创建提交，再决定是否新建。`] : []),
      ...(drift?.status === 'account_mismatch'
        ? ['注意：DSH 与 CLI 登录账号不一致（account_mismatch），若用 CLI 提交将记入 CLI 账号。']
        : drift?.status === 'cli_token_invalid'
          ? ['注意：CLI 凭据当前无效（cli_token_invalid），请改用 API 或先重新登录 CLI。']
          : []),
    ].join('\n');
    // Selection may change during the policy reads or the dispatching record above. This is
    // still before delivery, so a failed check must never become an ambiguous sent request.
    try {
      await exec.validateSubmissionTarget?.();
      exec.signal?.throwIfAborted();
    } catch (error) {
      const code = exec.signal?.aborted ? 'cancelled'
        : ['user_action_required', 'cancelled', 'scope_changed', 'target_unavailable', 'permission_denied'].includes(error?.code)
          ? error.code : 'target_unavailable';
      const message = code === 'cancelled' ? '操作已取消，未派发请求。'
        : '无法重新核实所选任务、工作区或浏览器权限，未派发提交。请重新选择方案。';
      const stopped = { ...submission, status: 'not_created', message, reportedBy: 'workbench' };
      await record(recordWorkflow(stopped), { ...exec, signal: new AbortController().signal });
      return { ...fail(message, code), submission: stopped };
    }
    const receiptAdvancedSubmission = () => {
      const latest = challengeViewState(current(exec), submission.challengeId)?.submission;
      if (!latest || latest.requestId !== submission.requestId) return undefined;
      return latest.attemptId != null || ['created', 'uploaded', 'upload_failed', 'running', 'final'].includes(latest.status)
        ? latest : undefined;
    };
    try {
      const admission = await prompt({ sessionId: exec.agent.id, requestId: `playground-submit:${submission.requestId}`,
        mode: 'queue', content: [{ type: 'text', text }] }, exec.signal);
      if (admission?.accepted === false || admission?.kind === 'rejected') {
        const stopped = { ...dispatched, status: 'not_created', message: '宿主拒绝了本次交接，未启动这次提交。' };
        await record(recordWorkflow(stopped), exec);
        const advanced = receiptAdvancedSubmission();
        if (advanced) return { ok: true, status: advanced.status, submission: advanced };
        return { ...fail(stopped.message, 'dispatch_rejected'), submission: stopped };
      }
      if (admission?.accepted !== true) throw new PlaygroundApiError('宿主没有确认接收本次请求。', { code: 'dispatch_unknown' });
      await record(recordWorkflow(dispatched), exec);
      const advanced = receiptAdvancedSubmission();
      if (advanced) return { ok: true, status: advanced.status, submission: advanced };
      return { ok: true, status: 'dispatched', submission: dispatched, note: submission.controllerDelegated
        ? '已交给当前工作区主控安排提交。尚未取得新的提交编号。'
        : '已交给本任务 Agent。尚未取得新的提交编号。' };
    } catch {
      const unknown = { ...dispatched, status: 'unknown', message: '交接结果未知。请先核对任务对话和已有提交，不能直接再次创建。' };
      await record(recordWorkflow(unknown), { ...exec, signal: new AbortController().signal });
      const advanced = receiptAdvancedSubmission();
      if (advanced) return { ok: true, status: advanced.status, submission: advanced };
      return { ...fail(unknown.message, 'dispatch_unknown'), submission: unknown };
    }
  }

  async function requestSubmission(input, exec) {
    const controllerSession = Boolean(isController?.(exec.agent));
    const challengeIdOverride = typeof input?.challengeId === 'string' && input.challengeId.trim() ? input.challengeId.trim() : undefined;
    if (controllerSession && !challengeIdOverride) return controllerTaskError();
    const rawState = current(exec);
    const activeCid = rawState?.task ? String(rawState.task.challengeId) : challengeIdOverride;
    const readSlice = () => challengeViewState(current(exec), activeCid);
    const lockKey = controllerSession && activeCid ? `${exec.agent.id}:${activeCid}` : exec.agent.id;
    const recordWorkflow = (nextSubmission) => ({
      kind: 'submission',
      ...(controllerSession && activeCid ? { challengeId: activeCid } : {}),
      submission: nextSubmission,
    });
    if (input.action === 'status') return { ok: true, submission: readSlice()?.submission || null };
    if (input.action === 'preview') {
      if (submitting.has(lockKey)) return fail('当前提交操作仍在处理，请等待交接结果。', 'request_in_progress');
      const raceCallerAbort = (promise, signal) => {
        if (!signal) return promise;
        const makeAbort = () => {
          const reason = signal.reason;
          if (reason instanceof Error) return reason;
          const error = new Error(typeof reason === 'string' && reason ? reason : 'The operation was aborted');
          error.name = 'AbortError';
          error.code = 'cancelled';
          return error;
        };
        if (signal.aborted) return Promise.resolve(materialFailure(makeAbort()));
        return new Promise((resolvePromise) => {
          const onAbort = () => resolvePromise(materialFailure(makeAbort()));
          signal.addEventListener('abort', onAbort, { once: true });
          promise.then((value) => {
            signal.removeEventListener('abort', onAbort);
            resolvePromise(value);
          });
        });
      };
      const baseUrl = normalizeCacheBaseUrl(client.baseUrl);
      let resolvedToken;
      try {
        exec.signal?.throwIfAborted();
        resolvedToken = await sessionToken();
        exec.signal?.throwIfAborted();
      } catch (error) {
        return materialFailure(error);
      }
      const tokenHash = scopeHashFor(resolvedToken);
      const registeredMaterials = readSlice()?.materials;
      const previewFlightKey = JSON.stringify([lockKey, activeCid ?? null, challengeIdOverride ?? null, baseUrl, tokenHash, registeredMaterials ?? null]);
      let previewRun = previewInFlight.get(previewFlightKey);
      if (!previewRun) {
        const sharedExec = { ...exec, signal: undefined };
        previewRun = (async () => {
          try {
            const identity = await submissionIdentity(sharedExec, resolvedToken);
            const { access, materials } = await resolveMaterials({ ...registeredMaterials }, sharedExec, { challengeId: activeCid });
            const context = await submissionContext(sharedExec, materials, access, identity, challengeIdOverride);
            const previewId = randomUUID();
            if (pendingPreview.size >= MAX_PREVIEWS) {
              const oldest = pendingPreview.keys().next().value;
              if (oldest !== undefined) pendingPreview.delete(oldest);
            }
            pendingPreview.set(previewId, { lockKey, previewId, challengeIdOverride: challengeIdOverride ?? null, context, createdAt: Date.now() });
            return { ok: true, preview: { ...context, previewId } };
          } catch (error) {
            return materialFailure(error);
          }
        })().finally(() => {
          if (previewInFlight.get(previewFlightKey) === previewRun) previewInFlight.delete(previewFlightKey);
        });
        previewInFlight.set(previewFlightKey, previewRun);
      }
      return raceCallerAbort(previewRun, exec.signal);
    }
    const reviewingQuota = input.action === 'confirm_quota' && input.expectedMaterials !== undefined;
    const reviewedRequestChanged = () => fail('待确认的提交请求或材料引用已变化，请重新核对。', 'request_changed');
    const reviewedRequestIsCurrent = () => {
      const latest = readSlice()?.submission;
      return latest?.status === 'awaiting_user' && latest.requestId === input.requestId
        && isDeepStrictEqual(latest.materials, input.expectedMaterials);
    };
    if (submitting.has(lockKey)) {
      if (reviewingQuota) return fail('当前提交操作仍在处理，请等待交接结果。', 'request_in_progress');
      return input.action === 'cancel'
        ? fail('本宿主仍在派发这次请求，请等待交接结果后再取消。', 'request_in_progress')
        : submitting.get(lockKey);
    }
    const clearPendingPreviews = () => {
      for (const [id, entry] of pendingPreview) {
        if (entry.lockKey === lockKey) pendingPreview.delete(id);
      }
    };
    const stopPending = async (message, code, extra = {}) => {
      pendingQuota.delete(lockKey);
      clearPendingPreviews();
      const submission = { ...readSlice()?.submission, ...extra, ...(activeCid ? { challengeId: activeCid } : {}),
        ...(controllerSession ? { controllerDelegated: true } : {}), status: 'not_created', message, reportedBy: 'workbench' };
      await record(recordWorkflow(submission), { ...exec, signal: new AbortController().signal });
      return { ...fail(message, code), submission };
    };
    const run = (async () => {
      try {
        let existing = readSlice()?.submission;
        if (reviewingQuota && !reviewedRequestIsCurrent()) return reviewedRequestChanged();
        if (input.action === 'cancel') {
          const canCancel = (submission) => cancellableSubmissions.has(submission?.status) && submission.requestId === input.requestId;
          const notPending = () => fail('这次请求当前不能取消。取消不能撤回服务器写入。', 'request_not_pending');
          if (!canCancel(existing)) return notPending();
          if (existing.expectedAccount?.id != null) {
            await assertOwner(exec, existing);
            existing = readSlice()?.submission;
            if (!canCancel(existing)) return notPending();
          }
          const attemptIds = taskAttemptIds(readSlice());
          const recovery = existing.status === 'awaiting_user' ? undefined
            : compact({ status: existing.status, requestId: existing.requestId, attemptId: existing.attemptId ?? existing.recovery?.attemptId, attemptIds });
          const message = recovery
            ? `已解除本次交接状态。这不会停止 Agent，也不撤回任何已发生的服务器写入。${attemptIds.length ? `提交编号 ${attemptIds.map((id) => `#${id}`).join('、')} 仍保留并跟踪。` : '服务器是否创建过提交仍需核对。'}再次提交前先核对原请求，不要盲目另建。`
            : '用户取消交接，未向 Agent 派发这次提交请求。';
          const result = await stopPending(message, 'cancelled', recovery ? { recovery } : {});
          return { ok: true, submission: result.submission, handedOff: Boolean(recovery) };
        }
        if (activeSubmissions.has(existing?.status)) {
          return { ok: true, alreadyDispatched: true, submission: existing, note: '本次请求仍在处理或结果未知，请先核对，不重复派发。' };
        }
        if (input.action === 'confirm_quota') {
          const pending = pendingQuota.get(lockKey);
          if (!pending || pending.submission.requestId !== input.requestId) {
            return existing?.status === 'awaiting_user' && existing.requestId === input.requestId
              ? stopPending('配额请求已失效，未派发提交。请重新发起请求。', 'request_expired')
              : fail('配额请求已失效，未派发提交。', 'request_expired');
          }
          if (reviewingQuota && !isDeepStrictEqual(pending.submission.materials, input.expectedMaterials)) return reviewedRequestChanged();
          const { access } = await resolveMaterials({}, exec, { challengeId: activeCid });
          const fresh = await submissionContext(exec, pending.submission.materials, access, undefined, challengeIdOverride);
          if (reviewingQuota && !reviewedRequestIsCurrent()) return reviewedRequestChanged();
          if (quotaContext(fresh) !== quotaContext(pending.submission)) {
            return stopPending('账号、任务、材料引用或提交次数已变化，请重新请求提交并核对。', 'request_changed');
          }
          pendingQuota.delete(lockKey);
          clearPendingPreviews();
          return await dispatchSubmission({ ...pending.submission, ...fresh }, exec, true);
        }
        if (input.action !== 'request') return fail('未知提交操作。');
        const identity = await submissionIdentity(exec);
        const registeredMaterials = input.exactMaterials ? undefined : readSlice()?.materials;
        const { access, materials } = await resolveMaterials({ ...registeredMaterials, ...input }, exec, { challengeId: activeCid });
        const context = await submissionContext(exec, materials, access, identity, challengeIdOverride);
        const submission = { ...context, requestId: randomUUID(), status: 'awaiting_user' };
        const preview = input.previewId ? pendingPreview.get(input.previewId) : undefined;
        if (input.previewId) pendingPreview.delete(input.previewId);
        if (context.policy.askFirst) {
          const previewMatches = Boolean(preview
            && preview.lockKey === lockKey
            && preview.previewId === input.previewId
            && preview.challengeIdOverride === (challengeIdOverride ?? null)
            && preview.context?.challengeId === context.challengeId
            && Date.now() - preview.createdAt <= PREVIEW_TTL_MS
            && quotaContext(context) === quotaContext(preview.context));
          if (previewMatches) {
            return await dispatchSubmission(submission, exec, true);
          }
          pendingQuota.set(lockKey, { submission });
          await record(recordWorkflow(submission), exec);
          const hasQuotaReason = context.policy.reasons.some((reason) => !['challenge_unstarted', 'challenge_closed'].includes(reason));
          const note = !hasQuotaReason && context.policy.challengeState === 'unstarted'
            ? '该赛题尚未开赛，请在工作台确认后继续。尚未派发给 Agent。'
            : !hasQuotaReason && context.policy.challengeState === 'closed'
              ? '该赛题已截止或已关闭，请在工作台确认后继续。尚未派发给 Agent。'
              : '本次提交有配额风险，请在工作台答复后继续。尚未派发给 Agent。';
          return { ok: true, status: 'awaiting_user', submission, note };
        }
        return await dispatchSubmission(submission, exec);
      } catch (error) {
        if (input.action === 'confirm_quota') {
          if (reviewingQuota && !reviewedRequestIsCurrent()) return reviewedRequestChanged();
          return stopPending(error.message, error.code || 'request_failed');
        }
        return materialFailure(error);
      }
    })();
    submitting.set(lockKey, run);
    try { return await run; } finally { submitting.delete(lockKey); }
  }

  return { requestSubmission };
}
