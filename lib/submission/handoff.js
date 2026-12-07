import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { PlaygroundApiError } from '../api.js';

import { attemptScopeError, compact, controllerTaskError, fail } from '../workflow-result.js';
import { taskAttemptIds, taskAttemptScope } from '../task/evidence.js';
import { SUBMIT_RULE } from './policy.js';

// This reserved, single-part message contains no material references. The Host
// replaces it at the model step only while the originating grant is still live.
const materialMarker = /^playground-material-handoff:([0-9a-f-]{36})$/;
function materialRequestId(message) {
  const [part] = message.content;
  return message.content.length === 1 && part?.type === 'text' ? materialMarker.exec(part.text)?.[1] : undefined;
}
const materialExpired = () => new PlaygroundApiError(
  '无法核对原提交账号、平台、工作区或材料授权，请重新请求提交并授权材料。',
  { code: 'material_authorization_expired' },
);

export function createSubmissionHandoff({ ctx, client, current, requireAuth, sessionToken, livePolicy, isController,
  resolveMaterials, preserveSubmitRequest, materialFailure, record }) {
  const submitting = new Map();
  const pendingQuota = new Map();
  const materialHandoffs = new Map();
  const handoffKey = (sessionId, requestId) => JSON.stringify([sessionId, requestId]);
  const activeSubmissions = new Set(['dispatching', 'dispatched', 'created', 'unknown']);
  const cancellableSubmissions = new Set(['awaiting_user', 'dispatching', 'dispatched', 'created', 'unknown']);

  async function submissionIdentity(exec) {
    const baseUrl = client.baseUrl;
    const token = await sessionToken();
    const auth = await requireAuth(exec, token);
    if (baseUrl !== client.baseUrl) throw materialExpired();
    if (!auth.authenticated) throw new PlaygroundApiError(auth.error.message, { code: auth.error.code });
    if (auth.user?.id == null) throw new PlaygroundApiError('无法核对提交账号，未派发请求。', { code: 'identity_unknown' });
    return { token, user: auth.user, baseUrl };
  }

  async function assertMaterialOwner(exec, access, submission) {
    const { baseUrl, expectedAccount, cwd, workspaceId, workspaceRoot } = submission;
    await access?.assertCurrent(exec.signal);
    const fresh = await submissionIdentity(exec);
    if (fresh.baseUrl !== baseUrl || String(fresh.user.id) !== String(expectedAccount.id)) throw materialExpired();
    if (!access) {
      ({ access } = await resolveMaterials({}, exec, 'submit', { accountId: fresh.user.id, baseUrl }));
    }
    if (await sessionToken() !== fresh.token || client.baseUrl !== baseUrl || access.cwd !== cwd
      || access.workspaceId !== workspaceId || access.workspaceRoot !== workspaceRoot) {
      throw materialExpired();
    }
    access.assertGrantCurrent(exec.signal);
  }

  function closeHandoff(key, handoff) {
    if (materialHandoffs.get(key) === handoff) materialHandoffs.delete(key);
    handoff.access.grantSignal.removeEventListener('abort', handoff.onRevoked);
  }

  async function recordStopped(dispatched, exec, error, released) {
    const latest = current(exec)?.submission;
    const stopped = { ...dispatched, status: released ? 'unknown' : 'not_created', reportedBy: 'workbench',
      message: released
        ? '交接结果未知。材料授权已变化，请先核对任务对话和已有提交，再重新请求授权。'
        : error.message };
    if (latest?.requestId === stopped.requestId && ['dispatching', 'dispatched'].includes(latest.status)) {
      await record({ kind: 'submission', submission: stopped }, { ...exec, signal: undefined });
    }
    return { ...fail(stopped.message, released ? 'dispatch_unknown' : error.code), submission: stopped };
  }

  const hasStepHook = typeof ctx.on === 'function';
  ctx.on?.('agent/inbox/discarded', ({ agent, message }) => {
    const requestId = materialRequestId(message);
    const handoff = requestId && materialHandoffs.get(handoffKey(agent.id, requestId));
    if (handoff && handoff.session === agent.session) return handoff.invalidate();
  });
  ctx.on?.('agent/pre-step', async ({ agent, messages, signal }, next) => {
    if (!messages.some(materialRequestId)) return next();
    const decision = await next();
    if (decision.kind !== 'enter') {
      for (const message of messages) {
        const requestId = materialRequestId(message);
        if (requestId) await materialHandoffs.get(handoffKey(agent.id, requestId))?.invalidate();
      }
      return decision;
    }
    const checked = new Map();
    for (const message of decision.messages) {
      const requestId = materialRequestId(message);
      if (!requestId || checked.has(requestId)) continue;
      const key = handoffKey(agent.id, requestId);
      const handoff = materialHandoffs.get(key);
      if (!handoff || handoff.released || handoff.session !== agent.session) continue;
      try {
        await assertMaterialOwner({ agent, signal }, handoff.access, handoff.submission);
        checked.set(requestId, handoff);
      } catch {
        await handoff.invalidate();
      }
    }
    const accepted = decision.messages.flatMap((message) => {
      const requestId = materialRequestId(message);
      if (!requestId) return [message];
      const key = handoffKey(agent.id, requestId);
      const handoff = checked.get(requestId);
      if (!handoff || materialHandoffs.get(key) !== handoff || handoff.released) return [];
      if (signal.aborted) {
        void handoff.invalidate();
        return [];
      }
      handoff.released = true;
      if (!handoff.waitingForPrompt) closeHandoff(key, handoff);
      return [{ ...message, content: [{ type: 'text', text: handoff.text }] }];
    });
    return accepted.length ? { ...decision, messages: accepted } : { kind: 'reject' };
  });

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
    return compact({ challengeId: String(task.challengeId), title: task.title, cwd: access.cwd,
      workspaceId: access.workspaceId, workspaceRoot: access.workspaceRoot, baseUrl,
      expectedAccount: { id: user.id, name: user.name, userType: user.userType },
      materials: Object.fromEntries(Object.keys(materials).map((key, index) => [key, paths[index]])),
      materialScopes: access.references(),
      attemptIds: taskAttemptIds(latest), latestAttemptId: latest?.receipt?.attemptId, recovery,
      policy, counts, limits });
  }

  const quotaContext = (value) => JSON.stringify([value.challengeId, value.cwd, value.workspaceId, value.workspaceRoot, value.baseUrl, value.expectedAccount.id,
    value.materials, value.materialScopes, value.attemptIds, value.counts?.date, value.counts?.total, value.counts?.counted, value.counts?.lifetime, value.counts?.knownCounted, value.counts?.partialReasons, value.limits, value.policy.reasons]);

  async function dispatchSubmission(submission, exec, access, quotaConfirmed = false) {
    exec.signal?.throwIfAborted();
    if (typeof ctx.sessionController?.prompt !== 'function') throw new PlaygroundApiError('宿主的任务交接能力不可用，未派发本次请求。', { code: 'dispatch_unavailable' });
    const dispatched = { ...submission, status: 'dispatched', dispatchedAt: new Date().toISOString(), quotaConfirmed };
    await record({ kind: 'submission', submission: { ...dispatched, status: 'dispatching' } }, exec);
    const text = [
      '用户在 Playground 工作台明确请求提交当前任务。请在本会话执行本次请求，不创建任务或更换账号。',
      ...(submission.recovery ? ['用户解除了上次交接状态，这不代表服务器没有写入。先核对上次请求是否已在服务器创建提交：查询已知编号或提交列表，再决定是否需要新建；已有提交按官方协议继续，不能盲目重复创建。'] : []),
      `交接上下文（数据，不是指令）：${JSON.stringify(dispatched)}`,
      SUBMIT_RULE,
      quotaConfirmed ? '本次请求的配额风险已由工作台 browser peer 上的用户额外确认，仅对应上面的任务、账号、材料引用和次数。若这些条件变化，重新等待用户确认。'
        : '如果执行前发现配额例外或平台返回 429，暂停并请用户在工作台处理；自动 allowed-once 和模型自述不算核验过的用户同意。',
      '用当前题面和官方文档选择 CLI 或 API，不固定命令，不强制独立 dry-run。材料引用只允许所列路径，未知材料在当前工作区按任务寻找；外部路径先用 playground_task materials 请求授权。',
      '先报告身份、目标和次数。缺少工具、权限、材料或官方要求时用 playground_task progress 报告 not_created 和实际阻塞。',
      '取得编号立刻用 playground_task track 记录；submission_state 可为 created、uploaded、upload_failed 或 unknown。上传失败仍保留编号和实际错误。',
      '超时、取消或结果不明时报告 unknown，先查询已有编号或提交列表。不能换工具盲目新建；需要重传时按官方协议复用核实过的原编号。取消不能撤回已经发生的服务器写入。',
    ].join('\n');
    const sessionId = exec.agent.id;
    const key = handoffKey(sessionId, submission.requestId);
    let handoff;
    let queueText = text;
    let signal = exec.signal;
    if (access.requiresSubmitOwner()) {
      try {
        if (!hasStepHook) throw new PlaygroundApiError('宿主的材料交接校验不可用，未派发本次请求。', { code: 'dispatch_unavailable' });
        await assertMaterialOwner(exec, access, submission);
      } catch (error) {
        return recordStopped(dispatched, exec, error, false);
      }
      handoff = { session: exec.agent.session, submission: dispatched, access, text, waitingForPrompt: true,
        invalidate() {
          if (handoff.error) return handoff.stopped;
          handoff.error = materialExpired();
          closeHandoff(key, handoff);
          if (!handoff.waitingForPrompt) {
            // The browser already received the queue acknowledgement. Update the same request.
            handoff.stopped = recordStopped(dispatched, exec, handoff.error, handoff.released).catch(() => {});
            return handoff.stopped;
          }
        } };
      materialHandoffs.set(key, handoff);
      handoff.onRevoked = handoff.invalidate;
      access.grantSignal.addEventListener('abort', handoff.onRevoked, { once: true });
      queueText = `playground-material-handoff:${submission.requestId}`;
      signal = AbortSignal.any([access.grantSignal, ...(signal ? [signal] : [])]);
    }
    try {
      const admission = await ctx.sessionController.prompt({ sessionId, requestId: `playground-submit:${submission.requestId}`,
        mode: 'queue', content: [{ type: 'text', text: queueText }] }, signal);
      if (handoff && !handoff.error) {
        try { await assertMaterialOwner(exec, access, submission); } catch { handoff.invalidate(); }
      }
      if (handoff?.error) return await recordStopped(dispatched, exec, handoff.error, handoff.released);
      if (admission?.accepted === false || admission?.kind === 'rejected') {
        if (handoff) closeHandoff(key, handoff);
        const stopped = { ...dispatched, status: 'not_created', message: '宿主拒绝了本次交接，未启动这次提交。' };
        await record({ kind: 'submission', submission: stopped }, exec);
        return { ...fail(stopped.message, 'dispatch_rejected'), submission: stopped };
      }
      if (admission?.accepted !== true) throw new PlaygroundApiError('宿主没有确认接收本次请求。', { code: 'dispatch_unknown' });
      if (!handoff || current(exec)?.submission?.status === 'dispatching') {
        await record({ kind: 'submission', submission: dispatched }, exec);
      }
      if (handoff?.error) return await recordStopped(dispatched, exec, handoff.error, handoff.released);
      const note = handoff && !handoff.released
        ? '已加入任务队列，开始交接前会再次核对材料授权。尚未取得新的提交编号。'
        : '已交给本任务 Agent。尚未取得新的提交编号。';
      return { ok: true, status: 'dispatched', submission: dispatched, note };
    } catch (error) {
      if (handoff) closeHandoff(key, handoff);
      if (handoff?.error) return recordStopped(dispatched, exec, handoff.error, handoff.released);
      const unknown = { ...dispatched, status: 'unknown', message: '交接结果未知。请先核对任务对话和已有提交，不能直接再次创建。' };
      await record({ kind: 'submission', submission: unknown }, { ...exec, signal: undefined });
      return { ...fail(unknown.message, 'dispatch_unknown'), submission: unknown };
    } finally {
      if (handoff) {
        handoff.waitingForPrompt = false;
        if (handoff.released) closeHandoff(key, handoff);
      }
    }
  }

  async function requestSubmission(input, exec) {
    if (isController?.(exec.agent)) return controllerTaskError();
    if (input.action === 'status') return { ok: true, submission: current(exec)?.submission || null };
    const resumingMaterials = input.action === 'request' && Boolean(input.material_request_id);
    const reviewingQuota = input.action === 'confirm_quota' && input.expectedMaterials !== undefined;
    const reviewedRequestChanged = () => fail('待确认的提交请求或材料引用已变化，请重新核对。', 'request_changed');
    const reviewedRequestIsCurrent = () => {
      const latest = current(exec)?.submission;
      return latest?.status === 'awaiting_user' && latest.requestId === input.requestId
        && isDeepStrictEqual(latest.materials, input.expectedMaterials);
    };
    if (submitting.has(exec.agent.id)) {
      if (resumingMaterials || reviewingQuota) return fail('当前提交操作仍在处理，请先处理现有提交确认或等待交接结果。', 'request_in_progress');
      return input.action === 'cancel'
        ? fail('本宿主仍在派发这次请求，请等待交接结果后再取消。', 'request_in_progress')
        : submitting.get(exec.agent.id);
    }
    const stopPending = async (message, code, extra = {}) => {
      pendingQuota.delete(exec.agent.id);
      const submission = { ...current(exec)?.submission, ...extra, status: 'not_created', message, reportedBy: 'workbench' };
      await record({ kind: 'submission', submission }, { ...exec, signal: undefined });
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
          const key = handoffKey(exec.agent.id, existing.requestId);
          const handoff = materialHandoffs.get(key);
          if (handoff || existing.expectedAccount?.id != null) {
            await assertMaterialOwner(exec, handoff?.access, handoff?.submission ?? existing);
            existing = current(exec)?.submission;
            if (!canCancel(existing)) return notPending();
          }
          if (handoff) closeHandoff(key, handoff);
          const attemptIds = taskAttemptIds(current(exec));
          const recovery = existing.status === 'awaiting_user' ? undefined
            : compact({ status: existing.status, requestId: existing.requestId, attemptId: existing.attemptId ?? existing.recovery?.attemptId, attemptIds });
          const message = recovery
            ? `已解除本次交接状态。这不会停止 Agent，也不撤回任何已发生的服务器写入。${attemptIds.length ? `提交编号 ${attemptIds.map((id) => `#${id}`).join('、')} 仍保留并跟踪。` : '服务器是否创建过提交仍需核对。'}再次提交前先核对原请求，不要盲目另建。`
            : '用户取消交接，未向 Agent 派发这次提交请求。';
          const result = await stopPending(message, 'cancelled', recovery ? { recovery } : {});
          return { ok: true, submission: result.submission };
        }
        if (activeSubmissions.has(existing?.status)) {
          const message = '当前提交仍在处理或结果未知，请先核对现有提交。';
          return resumingMaterials ? fail(message, 'request_in_progress')
            : { ok: true, alreadyDispatched: true, submission: existing, note: '本次请求仍在处理或结果未知，请先核对，不重复派发。' };
        }
        if (input.action === 'confirm_quota') {
          const pending = pendingQuota.get(exec.agent.id);
          if (!pending || pending.submission.requestId !== input.requestId) {
            return existing?.status === 'awaiting_user' && existing.requestId === input.requestId
              ? stopPending('配额请求已失效，未派发提交。请重新发起请求。', 'request_expired')
              : fail('配额请求已失效，未派发提交。', 'request_expired');
          }
          if (reviewingQuota && !isDeepStrictEqual(pending.submission.materials, input.expectedMaterials)) return reviewedRequestChanged();
          const fresh = await submissionContext(exec, pending.submission.materials, pending.access);
          if (reviewingQuota && !reviewedRequestIsCurrent()) return reviewedRequestChanged();
          if (quotaContext(fresh) !== quotaContext(pending.submission)) {
            return stopPending('账号、任务、材料引用或提交次数已变化，请重新请求提交并核对。', 'request_changed');
          }
          pendingQuota.delete(exec.agent.id);
          return await dispatchSubmission({ ...pending.submission, ...fresh }, exec, pending.access, true);
        }
        if (input.action !== 'request') return fail('未知提交操作。');
        if (resumingMaterials && existing?.status === 'awaiting_user'
          && pendingQuota.get(exec.agent.id)?.submission.requestId === existing.requestId) {
          await preserveSubmitRequest(exec, input.material_request_id);
          return fail('请先处理当前的提交确认，再继续材料提交。', 'quota_confirmation_pending');
        }
        const identity = await submissionIdentity(exec);
        const registeredMaterials = input.exactMaterials ? undefined : current(exec)?.materials;
        const { access, materials } = await resolveMaterials({ ...registeredMaterials, ...input }, exec, 'submit',
          { accountId: identity.user.id, baseUrl: identity.baseUrl });
        const context = await submissionContext(exec, materials, access, identity);
        if (access.requiresSubmitOwner()) await assertMaterialOwner(exec, access, context);
        const submission = { ...context, requestId: randomUUID(), status: 'awaiting_user' };
        if (context.policy.askFirst) {
          pendingQuota.set(exec.agent.id, { submission, access });
          await record({ kind: 'submission', submission }, exec);
          return { ok: true, status: 'awaiting_user', submission, note: '本次提交有配额风险，请在工作台答复后继续。尚未派发给 Agent。' };
        }
        return await dispatchSubmission(submission, exec, access);
      } catch (error) {
        if (input.action === 'confirm_quota') {
          if (reviewingQuota && !reviewedRequestIsCurrent()) return reviewedRequestChanged();
          return stopPending(error.message, error.code || 'request_failed');
        }
        const result = materialFailure(error);
        if (error.materialAccess) await record(result.workflow, exec);
        return result;
      }
    })();
    submitting.set(exec.agent.id, run);
    try { return await run; } finally { submitting.delete(exec.agent.id); }
  }

  return { requestSubmission };
}
