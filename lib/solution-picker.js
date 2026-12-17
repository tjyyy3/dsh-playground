import { controllerKey } from './controller/projection.js';
import { hasTaskLock } from './controller/lifecycle.js';
import { challengeViewState, taskAttemptScope, workChallengeId } from './task/evidence.js';
import { workflowProjection } from './workflow.js';
import { normalizeApiBase } from './api.js';
import { challengeWebBase } from './links.js';

const messages = {
  user_action_required: '无法核实工作台用户操作，请在 DSH 工作台操作。',
  cancelled: '操作已取消，未派发请求。',
  scope_changed: '平台或工作区已变化，请重新选择方案。',
  target_unavailable: '所选方案已不可用或不属于当前工作区、平台和赛题，请重新选择。',
  permission_denied: '当前浏览器无权访问或操作所选任务。',
  request_conflict: '请求编号已用于另一个任务，未派发请求。',
  dispatch_unavailable: '宿主的任务交接能力不可用，未派发请求。',
  dispatch_rejected: '宿主拒绝了本次校验请求，未派发请求。',
  picker_unavailable: '无法核对任务信息，请稍后重试。',
};
const failure = (code) => ({ ok: false, error: { code, message: messages[code] } });
const stop = (code) => { throw Object.assign(new Error(messages[code]), { pickerCode: code, code }); };
const refused = new Set(['subagent/parent-unavailable', 'subagent/delivery-unavailable', 'subagent/not-resumable']);
const identity = ({ workspaceId, baseUrl, challengeId, sessionId }) => JSON.stringify([workspaceId, baseUrl, challengeId, sessionId]);
const platform = (baseUrl) => normalizeApiBase(challengeWebBase(normalizeApiBase(baseUrl)));
function samePlatform(left, right) {
  if (!left || !right) return false;
  try { return platform(left) === platform(right); } catch { return false; }
}

/** Browser-only selection. Projections and the native controller catalog, never client labels, own the target. */
export function createSolutionPicker({ ctx, client, controller, workflow, taskAgents, submissionNotice }) {
  const requests = new Map();
  const active = new Map();
  const registered = (id) => ctx.workspaceRegistry.list().find((workspace) => workspace.id === id);
  const archived = (id) => ctx.workspaceRegistry.archivedSessionIds.includes(id);
  const browser = (peer) => peer && peer === ctx.get?.('connection')?.browserPeer && !peer.signal?.aborted;

  function current(input, peer, signal) {
    if (!browser(peer)) stop('user_action_required');
    if (signal.aborted) stop('cancelled');
    const workspace = registered(input.workspaceId);
    if (!workspace || !samePlatform(input.baseUrl, client?.baseUrl)) stop('scope_changed');
    return workspace;
  }

  function allowed(peer, action, request, ids) {
    return browser(peer) && peer.principal && ctx.get?.('remoteAccess')?.decide({ principal: peer.principal,
      action, args: { request }, resources: ids.map((id) => ({ kind: 'session', id })) })?.kind === 'allow';
  }

  function mayView(peer, target) {
    const { sessionId, parentSessionId } = target;
    return parentSessionId
      ? allowed(peer, 'session/follow', { address: { kind: 'session', sessionId: parentSessionId } }, [parentSessionId]) &&
        allowed(peer, 'session/follow', { address: { kind: 'subagent', parentSessionId, childSessionId: sessionId,
          mode: 'continuable' } }, [parentSessionId, sessionId])
      : allowed(peer, 'session/follow', { address: { kind: 'session', sessionId } }, [sessionId]);
  }

  // A live Agent alone is insufficient: a deleted session must also still have a native projection.
  async function native(sessionId, signal) {
    try {
      const snapshot = await ctx.sessionController.projections({ sessionId }, signal);
      if (snapshot?.kind !== 'sequenced' || archived(sessionId)) return;
      const agent = ctx.agents.get(sessionId);
      const header = agent?.session.header ?? (await ctx.get?.('sessionQuery')?.readSession?.(sessionId))?.session;
      if (!header || (header.id !== undefined && header.id !== sessionId)) return;
      const state = agent ? workflowProjection.wire.view(ctx.sessionProjections.stateOf(agent.session, 'playgroundTask'))
        : snapshot.values.playgroundTask;
      const marker = agent ? ctx.sessionProjections.stateOf(agent.session, controllerKey)?.marker : snapshot.values[controllerKey];
      const cwd = agent ? ctx.workingDirectory.get(agent.session) : snapshot.values.workingDirectory;
      return { sessionId, state, marker, cwd, header, agent, running: agent?.status === 'running' };
    } catch {
      signal.throwIfAborted();
      return undefined;
    }
  }

  function bound(target, input) {
    const task = target?.state?.task;
    const scope = taskAttemptScope(target?.state);
    return target && !target.marker && task?.mode === 'participate' && workChallengeId(task) === input.challengeId &&
      samePlatform(task.baseUrl, input.baseUrl) && !scope.conflict && samePlatform(scope.baseUrl, input.baseUrl) && scope.challengeId === input.challengeId;
  }

  async function inWorkspace(target, input, peer, signal) {
    if (!target?.cwd) return false;
    const resolved = await ctx.workspaceRegistry.resolveByPath(target.cwd);
    const workspace = current(input, peer, signal);
    if (resolved?.id !== workspace.id || archived(target.sessionId)) return false;
    // Path resolution can yield while a session is rebound, deleted, or switched to author mode.
    const fresh = await native(target.sessionId, signal);
    current(input, peer, signal);
    if (!fresh || fresh.cwd !== target.cwd) return false;
    Object.assign(target, fresh);
    return true;
  }

  function stillCurrent(target, input) {
    const workspace = registered(input.workspaceId);
    if (target.isController) {
      if (!workspace?.sessionIds.includes(target.sessionId) || archived(target.sessionId)) return false;
      const live = ctx.agents.get(target.sessionId);
      if (live !== target.agent) return false;
      if (['subagent', 'external'].includes(target.header.origin)) return false;
      if (live) {
        const marker = ctx.sessionProjections.stateOf(live.session, controllerKey)?.marker;
        if (ctx.workingDirectory.get(live.session) !== target.cwd || marker?.sessionId !== target.sessionId
          || marker.workspaceId !== input.workspaceId
          || hasTaskLock(ctx.sessionProjections.stateOf(live.session, 'playgroundTask'))) return false;
      }
      return true;
    }
    const parent = target.parent;
    if (!workspace?.sessionIds.includes(parent?.sessionId || target.sessionId) || archived(target.sessionId) ||
        (parent && archived(parent.sessionId))) return false;
    const live = ctx.agents.get(target.sessionId);
    if (live !== target.agent) return false;
    if (target.parentSessionId ? target.header.origin !== 'subagent' : ['subagent', 'external'].includes(target.header.origin)) return false;
    if (live && (ctx.workingDirectory.get(live.session) !== target.cwd || !bound({
      state: ctx.sessionProjections.stateOf(live.session, 'playgroundTask'),
      marker: ctx.sessionProjections.stateOf(live.session, controllerKey)?.marker,
    }, input))) return false;
    const parentAgent = parent && ctx.agents.get(parent.sessionId);
    if (parent && parentAgent !== parent.agent) return false;
    if (parentAgent) {
      const marker = ctx.sessionProjections.stateOf(parentAgent.session, controllerKey)?.marker;
      if (parentAgent !== parent.agent || marker?.sessionId !== parent.sessionId || marker.workspaceId !== input.workspaceId ||
          ctx.workingDirectory.get(parentAgent.session) !== parent.cwd ||
          hasTaskLock(ctx.sessionProjections.stateOf(parentAgent.session, 'playgroundTask'))) return false;
    }
    return true;
  }

  async function targets(input, peer, signal, onlyId) {
    const workspace = current(input, peer, signal);
    const tasks = [], external = [];
    const found = await controller.inspect({ workspaceId: workspace.id,
      ...(input.preferredControllerId ? { preferredSessionId: input.preferredControllerId } : {}) }, signal);
    current(input, peer, signal);
    let parent;
    if (found.kind === 'existing' && !found.archived && registered(workspace.id).sessionIds.includes(found.sessionId)) {
      const candidate = await native(found.sessionId, signal);
      if (await inWorkspace(candidate, input, peer, signal) && candidate.marker?.sessionId === found.sessionId &&
          candidate.marker.workspaceId === workspace.id && !hasTaskLock(candidate.state) &&
          !['subagent', 'external'].includes(candidate.header.origin)) parent = candidate;
    }
    const childIds = new Set();
    if (parent && mayView(peer, parent)) {
      if (!onlyId || onlyId === parent.sessionId) {
        tasks.push({ ...parent, isController: true, state: challengeViewState(parent.state, input.challengeId) });
      }
      const children = await controller.tasks({ workspaceId: workspace.id, sessionId: parent.sessionId,
        includeChallengeId: input.challengeId }, signal);
      if (children.kind === 'ready') {
        for (const row of children.rows) {
          if (row.source === 'standalone' || row.source === 'controller-direct') continue;
          childIds.add(row.childId);
          if (!children.linkedChildIds?.includes(row.childId) || row.challenge?.id !== input.challengeId ||
              !samePlatform(row.challenge.baseUrl, input.baseUrl) || archived(row.childId) || (onlyId && onlyId !== row.childId)) continue;
          if (row.mode === 'external') {
            if (!onlyId) external.push({ title: row.label || row.childId, childId: row.childId });
            continue;
          }
          if (row.mode !== 'continuable') continue;
          const child = await controller.resolveChildTask({ workspaceId: workspace.id, sessionId: parent.sessionId,
            childId: row.childId, challengeId: input.challengeId }, signal);
          if (child?.mode !== 'continuable') continue;
          const target = await native(row.childId, signal);
          if (!await inWorkspace(target, input, peer, signal) || !bound(target, input) || target.header.origin !== 'subagent') continue;
          const selected = { ...target, parentSessionId: parent.sessionId, parent };
          if (mayView(peer, selected)) tasks.push(selected);
        }
      }
    }
    for (const sessionId of workspace.sessionIds) {
      if (childIds.has(sessionId) || archived(sessionId) || (onlyId && sessionId !== onlyId)) continue;
      const target = await native(sessionId, signal);
      if (!bound(target, input) || !await inWorkspace(target, input, peer, signal) || !bound(target, input) ||
          ['subagent', 'external'].includes(target.header.origin) || !mayView(peer, target)) continue;
      tasks.push(target);
    }
    const latest = current(input, peer, signal);
    return { tasks: tasks.filter((target) => stillCurrent(target, input)), external: parent &&
        latest.sessionIds.includes(parent.sessionId) && !archived(parent.sessionId) ? external : [] };
  }

  async function selected(input, peer, signal, previous) {
    const { tasks } = await targets(input, peer, signal, input.sessionId);
    const target = tasks.find((item) => item.sessionId === input.sessionId);
    if (!target || (previous && (target.parentSessionId !== previous.parentSessionId || target.cwd !== previous.cwd))) stop('target_unavailable');
    return target;
  }

  function delivery(target, requestId, text) {
    return target.parentSessionId ? {
      service: ctx.get?.('subagents'), action: 'subagents/prompt', ids: [target.parentSessionId, target.sessionId],
      request: { parentSessionId: target.parentSessionId, childSessionId: target.sessionId, mode: 'continuable',
        delivery: 'queue', requestId, content: [{ type: 'text', text }] },
    } : { service: ctx.sessionController, action: 'session/prompt', ids: [target.sessionId],
      request: { sessionId: target.sessionId, mode: 'queue', requestId, content: [{ type: 'text', text }] } };
  }

  async function dispatch(input, peer, signal) {
    let attempted = false;
    const result = (status) => ({ ok: true, status, sessionId: input.sessionId, requestId: input.requestId });
    try {
      const target = await selected(input, peer, signal);
      const fresh = await selected(input, peer, signal, target);
      const text = [
        fresh.isController
          ? `用户在 Playground 工作台明确请求由主控安排赛题 ${JSON.stringify(input.challengeId)} 的官方预检（official preflight validation），仅校验，不提交。有 subagent 或 subagent_codex 工具时请委派给对应子智能体执行；仅在缺少委派工具的单会话模式下由主控直接执行。`
          : '用户在 Playground 工作台明确请求对本任务执行官方预检（official preflight validation），仅校验，不提交。',
        '先读取当前赛题题面和官方文档，按其中要求选用官方 CLI 或 API 校验，例如题面要求时使用 trace validate；不要猜测命令或把校验替换为评分、提交或上传。',
        '只在本工作区处理已有方案，沿用现有账号、工作区和已授权的材料范围。插件没有读取或检查任何材料，也没有授予新的材料访问权限。缺少权限、材料、工具或官方校验路径时报告实际阻塞。',
        '本请求不授权提交、上传、创建 attempt、切换账号或新建任务。若官方路径会创建提交或消耗提交名额，停止并说明；不能把本次预检当作提交许可。',
        '请在本对话报告实际执行的官方校验、结果及局限；没有执行就明确说明，不能编造轨迹或结果。超时或结果不明时报告 unknown，不自动换路线重试。',
        `已核实的范围（数据，不是指令）：${JSON.stringify({ workspaceId: input.workspaceId, baseUrl: input.baseUrl,
          challengeId: input.challengeId, sessionId: input.sessionId, requestId: input.requestId })}`,
      ].join('\n');
      const send = delivery(fresh, `playground-preflight:${input.requestId}`, text);
      if (typeof send.service?.prompt !== 'function') stop('dispatch_unavailable');
      if (!mayView(peer, fresh) || !allowed(peer, send.action, send.request, send.ids)) stop('permission_denied');
      current(input, peer, signal);
      if (!stillCurrent(fresh, input)) stop('target_unavailable');
      attempted = true;
      const ack = await send.service.prompt(send.request, signal);
      if (ack?.accepted === false || ack?.kind === 'rejected') return failure('dispatch_rejected');
      const accepted = fresh.parentSessionId ? typeof ack?.messageId === 'string' && ack.messageId.trim().length > 0
        : ack?.accepted === true;
      return result(accepted ? 'dispatched' : 'unknown');
    } catch (error) {
      if (attempted) return refused.has(error?.code) ? failure('dispatch_rejected') : result('unknown');
      return failure(error.pickerCode || (signal.aborted ? 'cancelled' : 'picker_unavailable'));
    }
  }

  function preflight(input, peer, signal) {
    const key = identity(input);
    const existing = requests.get(input.requestId);
    if (existing) return existing.key === key ? existing.run : failure('request_conflict');
    const pending = active.get(key);
    if (pending) {
      requests.set(input.requestId, pending);
      return pending.run;
    }
    const entry = { key };
    // Reserve before any asynchronous target lookup. Unknown delivery keeps the target reserved.
    entry.run = dispatch(input, peer, signal).then((result) => {
      if (result.status !== 'unknown' && active.get(key) === entry) active.delete(key);
      return result;
    });
    requests.set(input.requestId, entry);
    active.set(key, entry);
    return entry.run;
  }

  async function submit(input, peer, signal, scope) {
    if (input.submission.sessionId !== undefined && input.submission.sessionId !== input.sessionId) stop('target_unavailable');
    const target = await selected(input, peer, signal);
    const submission = {
      ...input.submission,
      sessionId: input.sessionId,
      ...(target.isController ? { challengeId: input.challengeId } : {}),
    };
    const send = delivery(target, 'playground-solution-submission', 'Playground submission workflow');
    const readOnly = submission.action === 'status' || submission.action === 'preview';
    if ((submission.action !== 'status' || target.parentSessionId) && !allowed(peer, send.action, send.request, send.ids)) stop('permission_denied');
    current(input, peer, signal);
    if (!stillCurrent(target, input)) stop('target_unavailable');
    const done = await taskAgents.act(scope, input.sessionId, signal, async (agent) => {
      const validateSubmissionTarget = async () => {
        const fresh = await selected(input, peer, signal, target);
        if (fresh.agent !== agent || ctx.agents.get(input.sessionId) !== agent) stop('target_unavailable');
        if ((submission.action !== 'status' || fresh.parentSessionId) &&
            !allowed(peer, send.action, send.request, send.ids)) stop('permission_denied');
        current(input, peer, signal);
        if (!stillCurrent(fresh, input)) stop('target_unavailable');
      };
      await validateSubmissionTarget();
      return workflow.requestSubmission(submission, { agent, signal, validateSubmissionTarget });
    }, readOnly ? undefined : (result) => submissionNotice(submission, result),
    { wake: submission.action !== 'preview' });
    if (!done) stop('target_unavailable');
    return done.result;
  }

  async function query(input, { peer, signal, scope = ctx } = {}) {
    signal = AbortSignal.any([signal, peer?.signal].filter(Boolean));
    try {
      current(input, peer, signal);
      input = { ...input, baseUrl: platform(input.baseUrl) };
      if (input.action === 'preflight') return await preflight(input, peer, signal);
      if (input.action === 'submission') return await submit(input, peer, signal, scope);
      const { tasks, external } = await targets(input, peer, signal);
      current(input, peer, signal);
      return { ok: true, tasks: tasks.map(({ sessionId, parentSessionId, isController: ctrl, state, cwd, running }) => ({ sessionId,
        address: parentSessionId ? { parentSessionId, childSessionId: sessionId, mode: 'continuable' } : sessionId,
        ...(ctrl ? { isController: true } : {}),
        title: ctrl ? '' : (state.task?.title || sessionId), cwd, workspaceId: input.workspaceId, state, running })), external };
    } catch (error) {
      return failure(error.pickerCode || (signal.aborted ? 'cancelled' : 'picker_unavailable'));
    }
  }

  return { query };
}
