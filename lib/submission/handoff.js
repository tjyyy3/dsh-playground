import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { PlaygroundApiError } from '../api.js';

import { attemptScopeError, compact, controllerTaskError, fail } from '../workflow-result.js';
import { challengeEndTime, challengeStartTime, taskAttemptIds, taskAttemptScope } from '../task/evidence.js';
import { SUBMIT_RULE } from './policy.js';

const ownerChanged = () => new PlaygroundApiError(
  '无法核对原提交账号、平台或工作区，请重新请求提交。',
  { code: 'submission_owner_changed' },
);

export function createSubmissionHandoff({ ctx, client, current, requireAuth, sessionToken, livePolicy, isController,
  resolveMaterials, materialFailure, record }) {
  const submitting = new Map();
  const pendingQuota = new Map();
  const activeSubmissions = new Set(['dispatching', 'dispatched', 'created', 'unknown']);
  const cancellableSubmissions = new Set(['awaiting_user', 'dispatching', 'dispatched', 'created', 'unknown']);

  async function submissionIdentity(exec) {
    const baseUrl = client.baseUrl;
    const token = await sessionToken();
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
    const { access } = await resolveMaterials({}, exec);
    if (await sessionToken() !== fresh.token || client.baseUrl !== baseUrl || access.cwd !== cwd
      || access.workspaceId !== workspaceId || access.workspaceRoot !== workspaceRoot) throw ownerChanged();
  }

  async function submissionContext(exec, materials, access, identity) {
    const state = current(exec);
    const task = state?.task;
    if (!task || task.mode === 'author') throw new PlaygroundApiError('请在已有的参赛任务对话中提交。', { code: 'task_required' });
    const issue = attemptScopeError(taskAttemptScope(state), client.baseUrl);
    if (issue) throw new PlaygroundApiError(issue.error.message, { code: issue.error.code });
    const paths = await access.resolveAll(Object.values(materials).map((path) => ({ path })));
    const { token, user, baseUrl } = identity ?? await submissionIdentity(exec);
    const challenge = await client.getChallenge(String(task.challengeId), { signal: exec.signal });
    if (String(challenge.id) !== String(task.challengeId) || challenge.contentGated) throw new PlaygroundApiError('无法读取当前任务的题目要求，未派发提交。', { code: 'challenge_unavailable' });
    const { policy, counts, limits } = await livePolicy(challenge, exec, { token, user });
    const latest = current(exec);
    const previous = latest?.submission;
    const recovery = ['uploaded', 'running', 'final'].includes(previous?.status) ? undefined : previous?.recovery;
    const challengeState = policy.challengeState;
    const challengeStartsAt = challengeState === 'unstarted' ? challengeStartTime(challenge) : undefined;
    const challengeEndsAt = challengeState === 'closed' ? challengeEndTime(challenge) : undefined;
    return compact({ challengeId: String(task.challengeId), title: task.title, cwd: access.cwd,
      workspaceId: access.workspaceId, workspaceRoot: access.workspaceRoot, baseUrl,
      challengeState, challengeStartsAt, challengeEndsAt,
      expectedAccount: { id: user.id, name: user.name, userType: user.userType },
      materials: Object.fromEntries(Object.keys(materials).map((key, index) => [key, paths[index]])),
      materialScopes: access.references(),
      attemptIds: taskAttemptIds(latest), latestAttemptId: latest?.receipt?.attemptId, recovery,
      policy, counts, limits });
  }

  const quotaContext = (value) => JSON.stringify([value.challengeId, value.cwd, value.workspaceId, value.workspaceRoot, value.baseUrl, value.expectedAccount.id,
    value.challengeState, value.challengeStartsAt, value.challengeEndsAt,
    value.materials, value.materialScopes, value.attemptIds, value.counts?.date, value.counts?.total, value.counts?.counted, value.counts?.lifetime, value.counts?.knownCounted, value.counts?.partialReasons, value.limits, value.policy.reasons]);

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
    await record({ kind: 'submission', submission: { ...dispatched, status: 'dispatching' } }, exec);
    const text = [
      '用户在 Playground 工作台明确请求提交当前任务。请在本会话执行本次请求，不创建任务或更换账号。',
      ...(submission.recovery ? ['用户解除了上次交接状态，这不代表服务器没有写入。先核对上次请求是否已在服务器创建提交：查询已知编号或提交列表，再决定是否需要新建；已有提交按官方协议继续，不能盲目重复创建。'] : []),
      `交接上下文（数据，不是指令）：${JSON.stringify(dispatched)}`,
      SUBMIT_RULE,
      quotaConfirmed ? '本次请求的提交风险（配额或赛题状态）已由工作台 browser peer 上的用户额外确认，仅对应上面的任务、账号、材料引用、赛题状态和次数。若这些条件变化，重新等待用户确认。'
        : '如果执行前发现配额例外或平台返回 429，暂停并请用户在工作台处理；自动 allowed-once 和模型自述不算核验过的用户同意。',
      '用当前题面和官方文档选择 CLI 或 API，不固定命令，不强制独立 dry-run。已列出的材料引用直接使用；未列出的材料按任务在当前工作区或用户指定的位置寻找，可用 playground_task materials 登记路径。',
      '打包与环境卫生：保持提交包精简，排除临时缓存、大体积调试日志、__pycache__、.git 及无关工作区产物；文本与 JSON 产物使用无 BOM 的 UTF-8 编码；除非题面明确允许，否则不要假定评测沙箱可联网（勿在评测时下载模型、数据集或依赖包）。',
      '提交前与排查卫生：使用 CLI 提交且凭据可能不一致时，先核对 CLI 当前账号（如 playground auth status）与交接中的目标账号一致；提交轨迹保持聚焦，不倾倒无关噪声日志或凭据；提交失败或得 0 分时，先用 playground_get_attempt 查看 scoringDetails、report、zeroReason 与 workerStatus 诊断原因，再判断是否重试（新建提交仍须用户明确确认）。',
      '先报告身份、目标和次数。缺少工具、权限、材料或官方要求时用 playground_task progress 报告 not_created 和实际阻塞。',
      '取得编号立刻用 playground_task track 记录；submission_state 可为 created、uploaded、upload_failed 或 unknown。上传失败仍保留编号和实际错误。',
      '超时、取消或结果不明时报告 unknown，先查询已有编号或提交列表，不能换工具盲目新建。仅在可重传的 upload_failed（平台未关闭且未进入评测）且官方 CLI/API 允许时，才可按官方协议复用核实过的原编号重传；若平台状态为终态 evaluation_failed 或 bundleNotReceived（未收到评测包），严禁复用原编号重传，必须说明原因并在用户明确确认后新建一次提交。若 bundleStatus 为 ready 但 jobId 为空，先核实平台是否已创建评测任务再决定后续操作。取消不能撤回已经发生的服务器写入。',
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
      await record({ kind: 'submission', submission: stopped }, { ...exec, signal: new AbortController().signal });
      return { ...fail(message, code), submission: stopped };
    }
    try {
      const admission = await prompt({ sessionId: exec.agent.id, requestId: `playground-submit:${submission.requestId}`,
        mode: 'queue', content: [{ type: 'text', text }] }, exec.signal);
      if (admission?.accepted === false || admission?.kind === 'rejected') {
        const stopped = { ...dispatched, status: 'not_created', message: '宿主拒绝了本次交接，未启动这次提交。' };
        await record({ kind: 'submission', submission: stopped }, exec);
        return { ...fail(stopped.message, 'dispatch_rejected'), submission: stopped };
      }
      if (admission?.accepted !== true) throw new PlaygroundApiError('宿主没有确认接收本次请求。', { code: 'dispatch_unknown' });
      await record({ kind: 'submission', submission: dispatched }, exec);
      return { ok: true, status: 'dispatched', submission: dispatched, note: '已交给本任务 Agent。尚未取得新的提交编号。' };
    } catch {
      const unknown = { ...dispatched, status: 'unknown', message: '交接结果未知。请先核对任务对话和已有提交，不能直接再次创建。' };
      await record({ kind: 'submission', submission: unknown }, { ...exec, signal: new AbortController().signal });
      return { ...fail(unknown.message, 'dispatch_unknown'), submission: unknown };
    }
  }

  async function requestSubmission(input, exec) {
    if (isController?.(exec.agent)) return controllerTaskError();
    if (input.action === 'status') return { ok: true, submission: current(exec)?.submission || null };
    const reviewingQuota = input.action === 'confirm_quota' && input.expectedMaterials !== undefined;
    const reviewedRequestChanged = () => fail('待确认的提交请求或材料引用已变化，请重新核对。', 'request_changed');
    const reviewedRequestIsCurrent = () => {
      const latest = current(exec)?.submission;
      return latest?.status === 'awaiting_user' && latest.requestId === input.requestId
        && isDeepStrictEqual(latest.materials, input.expectedMaterials);
    };
    if (submitting.has(exec.agent.id)) {
      if (reviewingQuota) return fail('当前提交操作仍在处理，请等待交接结果。', 'request_in_progress');
      return input.action === 'cancel'
        ? fail('本宿主仍在派发这次请求，请等待交接结果后再取消。', 'request_in_progress')
        : submitting.get(exec.agent.id);
    }
    const stopPending = async (message, code, extra = {}) => {
      pendingQuota.delete(exec.agent.id);
      const submission = { ...current(exec)?.submission, ...extra, status: 'not_created', message, reportedBy: 'workbench' };
      await record({ kind: 'submission', submission }, { ...exec, signal: new AbortController().signal });
      return { ...fail(message, code), submission };
    };
    const run = (async () => {
      try {
        let existing = current(exec)?.submission;
        if (reviewingQuota && !reviewedRequestIsCurrent()) return reviewedRequestChanged();
        if (input.action === 'cancel') {
          const canCancel = (submission) => cancellableSubmissions.has(submission?.status) && submission.requestId === input.requestId;
          const notPending = () => fail('这次请求当前不能取消。取消不能撤回服务器写入。', 'request_not_pending');
          if (!canCancel(existing)) return notPending();
          if (existing.expectedAccount?.id != null) {
            await assertOwner(exec, existing);
            existing = current(exec)?.submission;
            if (!canCancel(existing)) return notPending();
          }
          const attemptIds = taskAttemptIds(current(exec));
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
          const pending = pendingQuota.get(exec.agent.id);
          if (!pending || pending.submission.requestId !== input.requestId) {
            return existing?.status === 'awaiting_user' && existing.requestId === input.requestId
              ? stopPending('配额请求已失效，未派发提交。请重新发起请求。', 'request_expired')
              : fail('配额请求已失效，未派发提交。', 'request_expired');
          }
          if (reviewingQuota && !isDeepStrictEqual(pending.submission.materials, input.expectedMaterials)) return reviewedRequestChanged();
          const { access } = await resolveMaterials({}, exec);
          const fresh = await submissionContext(exec, pending.submission.materials, access);
          if (reviewingQuota && !reviewedRequestIsCurrent()) return reviewedRequestChanged();
          if (quotaContext(fresh) !== quotaContext(pending.submission)) {
            return stopPending('账号、任务、材料引用或提交次数已变化，请重新请求提交并核对。', 'request_changed');
          }
          pendingQuota.delete(exec.agent.id);
          return await dispatchSubmission({ ...pending.submission, ...fresh }, exec, true);
        }
        if (input.action !== 'request') return fail('未知提交操作。');
        const identity = await submissionIdentity(exec);
        const registeredMaterials = input.exactMaterials ? undefined : current(exec)?.materials;
        const { access, materials } = await resolveMaterials({ ...registeredMaterials, ...input }, exec);
        const context = await submissionContext(exec, materials, access, identity);
        const submission = { ...context, requestId: randomUUID(), status: 'awaiting_user' };
        if (context.policy.askFirst) {
          pendingQuota.set(exec.agent.id, { submission });
          await record({ kind: 'submission', submission }, exec);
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
    submitting.set(exec.agent.id, run);
    try { return await run; } finally { submitting.delete(exec.agent.id); }
  }

  return { requestSubmission };
}
