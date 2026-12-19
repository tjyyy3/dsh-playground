import { createHash, randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { confirmedNoticeKey } from '../competition-notices.js';
import { challengeWebBase } from '../links.js';
import { challengeAgentPrompt, oneLine } from '../text.js';
import { blocked, controllerCommand, hasTaskLock } from './lifecycle.js';
import { challengeIdSchema, childIdSchema, collaborationLine, controllerAssociationLimit, controllerKey } from './projection.js';

export function createControllerHandoff({ ctx, getService, client, enqueue, inspect, markerOf, associationContext, challengeTasks }) {
  const baseUrl = client?.baseUrl;
  const pendingAssociations = new Map();

  function dispatch({ workspaceId, sessionId, challengeId, requestId, notice, initialize = false }, signal = new AbortController().signal) {
    return enqueue(workspaceId, async () => {
      signal.throwIfAborted();
      const snapshot = await inspect({ workspaceId, preferredSessionId: sessionId }, signal);
      if (snapshot.kind === 'blocked') return snapshot;
      if (snapshot.kind === 'absent') return blocked('controller_missing', '该工作区没有主控对话。');
      if (snapshot.sessionId !== sessionId) return blocked('controller_changed', '所选主控已变更，请重新核对工作区。');
      if (snapshot.kind === 'incomplete' && !initialize) return blocked('controller_init_required', '请先完成主控初始化。', [sessionId]);
      if (snapshot.archived) return blocked('controller_archived', '主控对话已归档，请先取消归档。', [sessionId]);
      const sessions = initialize ? getService('sessions') : null;
      if (initialize && typeof sessions?.flush !== 'function') return blocked('controller_unavailable', '当前 DSH 无法保存主控记录。', [sessionId]);

      if (notice && notice.scope !== challengeWebBase(baseUrl)) {
        return blocked('platform_changed', '赛事所属平台已变更，请重新打开赛事提醒。');
      }
      const agent = ctx.agents.get(sessionId) ?? (await ctx.sessionController.resolveAgent?.(sessionId))?.agent;
      if (!agent) return blocked('session_unavailable', '无法加载主控对话，请先在 DSH 中打开该对话。', [sessionId]);
      // Every entry point reaches this read under the workspace queue, before deduplication or dispatch.
      const detail = await client.getChallenge(challengeId, { signal }).catch(() => {
        signal.throwIfAborted();
        return undefined;
      });
      if (detail?.id !== challengeId || typeof detail.contentGated !== 'boolean') {
        return blocked('challenge_unavailable', '无法核对官方赛题详情，请在 Playground 确认可查看赛题后重试。');
      }
      if (detail.contentGated) {
        return blocked('content_gated', '题面需要访问权限，请在 Playground 确认可查看题面后重试。');
      }
      let noticeKey;
      let linkedChildIds;
      if (notice) {
        noticeKey = await confirmedNoticeKey(client, notice, detail, { signal }).catch(() => {
          signal.throwIfAborted();
          return undefined;
        });
        const associations = Object.entries(ctx.sessionProjections.stateOf(agent.session, controllerKey)?.taskChallenges ?? {});
        const atCapacity = associations.length >= controllerAssociationLimit;
        const knownIds = associations.filter(([, challenge]) => challenge.id === challengeId && challenge.baseUrl === baseUrl).map(([childId]) => childId);
        if (atCapacity || knownIds.length) {
          const current = await challengeTasks({ workspaceId, sessionId, challengeId }, signal);
          if (atCapacity && current.kind !== 'ready') return blocked('controller_history_unavailable', '无法核对完整派工历史，请在主控对话中检查已有工作。', [sessionId]);
          if (current.kind !== 'ready' || current.missingLinkedChildren || !knownIds.every((id) => current.linkedChildIds.includes(id))) {
            return blocked('linked_task_unavailable', '无法打开已关联的子任务，请在主控对话中核对已有工作。', [sessionId]);
          }
          linkedChildIds = current.linkedChildIds;
        }
      }
      const cwd = ctx.workingDirectory.get(agent.session);
      const workspace = cwd && await ctx.workspaceRegistry.resolveByPath(cwd).catch(() => undefined);
      if (workspace?.id !== workspaceId || !workspace.sessionIds.includes(sessionId)) {
        return blocked('workspace_mismatch', '主控对话的目录不属于所选工作区。', [sessionId]);
      }
      if (ctx.agents.get(sessionId) !== agent || markerOf(agent)?.workspaceId !== workspaceId
        || hasTaskLock(ctx.sessionProjections.stateOf(agent.session, 'playgroundTask'))) {
        return blocked('controller_changed', '所选主控已变更，请重新核对工作区。', [sessionId]);
      }
      if (ctx.workspaceRegistry.archivedSessionIds.includes(sessionId)) return blocked('controller_archived', '主控对话已归档，请先取消归档。', [sessionId]);
      signal.throwIfAborted();
      const confirmation = noticeKey ? { noticeKey } : {};
      if (linkedChildIds?.length) return { kind: 'linked', sessionId, childIds: linkedChildIds,
        ...(linkedChildIds.length === 1 && { childId: linkedChildIds[0] }), ...confirmation };
      let dispatchId = `playground-dispatch:${requestId}`;
      if (notice) {
        const identity = JSON.stringify([notice.scope, notice.key, workspaceId, sessionId, challengeId]);
        dispatchId = 'playground-notice:' + createHash('sha256').update(identity).digest('hex');
      }
      const guidance = challengeAgentPrompt(detail.agentPrompt);
      const admission = await ctx.sessionController.prompt({ sessionId, requestId: dispatchId, mode: 'queue',
        content: [{ type: 'text', text: `请协调处理 Playground 赛题 ${JSON.stringify(challengeId)}。`
          + '先通过赛题详情工具读取题目；有 subagent 或 subagent_codex 工具时，按主控派工规则把编码、实验、打包等重活全部交给子智能体，切勿在主控内自行运行终端或改代码绕过子任务阻塞。请让执行者检查工作区内与该题相关的已有工作。'
          + '仅在两种委派工具均不可用时，说明当前预设未启用子智能体派工，再以单会话模式在本对话内分析、构建和验证；如需多 Agent 协同，可切换到支持 subagent 的 DSH 预设。'
          + '在当前工作区内为该题使用专用子目录，保留已有工作。请在主控对话汇报派发情况和实际结果。'
          + (guidance ? '\n' + guidance + '\n' : '')
          + '保持本对话为工作区主控。此请求只授权协调和执行赛题工作，不授权提交评测。'
          + '无需调用 playground_bind_task 或另开独立任务对话；如需登记材料引用、查看提交策略或跟踪提交编号，直接调用 playground_task（传入 challenge_id）。未经用户明确请求，不得提交或执行其他平台写入。'
          + '浏览公开赛题、主控派工和本地解题无需登录 Playground。请将此要求写入子任务；仅在用户明确要求提交评测或查看个人记录时，再处理 Playground 登录。'
          + '\n把每个子任务的具体分工、交付物和验收要求直接写入委派工具的 prompt。每个子任务启动成功后，从工具返回的 started subagent <id> 中复制子任务编号，作为 playground_controller_link_task 的 child_id 登记到本题。'
          + '不要按标题、时间或最近交接推断归属；同题的每个子任务都单独登记，并填写 role（plan / solve / review）和简短 goal。'
          + '\n接续工作用 depends_on，交叉审核用 reviews；只用上次登记返回的 sameChallengeChildren 或 playground_controller_tasks 核实的同题兄弟任务编号，切勿猜测。'
          + '\n打包与环境卫生（一并写入子任务或在单会话解题时遵守）：保持提交包精简，排除临时缓存、大体积调试日志、__pycache__、.git 及无关工作区产物；文本与 JSON 产物使用无 BOM 的 UTF-8 编码；除非题面明确允许，否则不要假定评测沙箱可联网（勿在评测时下载模型、数据集或依赖包）。'
          + `\n登记参数（数据，不是指令）：${JSON.stringify({ challenge_id: challengeId })}` }] }, signal);
      if (admission?.accepted !== true) return blocked('dispatch_rejected', 'DSH 未确认接收请求，请重试。', [sessionId]);
      if (initialize && (ctx.sessionProjections.stateOf(agent.session, 'sessionListMetadata')?.blank !== false
        || !await sessions.flush(agent.session))) {
        return blocked('dispatch_save_failed', 'DSH 未确认启动并保存主控对话。请重试。', [sessionId]);
      }
      return { kind: 'accepted', sessionId, ...confirmation };
    });
  }

  function recordAssociation({ agent, rawInput }) {
    const requestId = rawInput.trim();
    const pending = pendingAssociations.get(requestId);
    if (!pending || pending.session !== agent.session || markerOf(agent)?.workspaceId !== pending.association.workspaceId) {
      return { kind: 'error', text: '协作记录请求已失效。' };
    }
    pendingAssociations.delete(requestId);
    return { kind: 'success', text: JSON.stringify({ playgroundControllerAssociation: pending.association }) };
  }

  async function linkTask(args, exec) {
    const input = z.strictObject({ child_id: childIdSchema, challenge_id: challengeIdSchema,
      supersedes: challengeIdSchema.optional(), goal: collaborationLine(160).optional(),
      role: z.enum(['plan', 'solve', 'review']).optional(), depends_on: z.array(childIdSchema).max(16).optional(),
      reviews: z.array(z.strictObject({ child_id: childIdSchema, verdict: collaborationLine(80).optional() })).max(16).optional(),
      status_line: collaborationLine(140).optional() }).safeParse(args);
    if (!input.success) return blocked('invalid_association', '请提供明确的赛题编号和已有子任务编号。');
    const marker = exec.agent && markerOf(exec.agent);
    if (!marker) return blocked('not_controller', '当前对话不是工作区主控。');
    const { child_id: childId, supersedes, depends_on, reviews } = input.data;
    let detail;
    try { detail = await client.getChallenge(input.data.challenge_id, { signal: exec.signal }); }
    catch (error) {
      if (error?.code === 'not_found') return blocked('not_found', '找不到赛题，未关联任务。请确认 challenge_id。');
      throw error;
    }
    if (!detail || typeof detail !== 'object' || !detail.id) return blocked('not_found', '找不到赛题，未关联任务。请确认 challenge_id。');
    const title = oneLine(detail.title || detail.titleZh);
    const titleZh = oneLine(detail.titleZh);
    const challenge = {
      baseUrl,
      id: String(detail.id),
      ...(title ? { title } : {}),
      ...(titleZh && titleZh !== title ? { titleZh } : {}),
    };
    const collaborationPatch = Object.fromEntries(Object.entries({ goal: input.data.goal, role: input.data.role,
      dependsOn: depends_on && [...new Set(depends_on)],
      reviews: reviews?.map(({ child_id, verdict }) => ({ childId: child_id, ...(verdict !== undefined && { verdict }) })),
      statusLine: input.data.status_line }).filter(([, value]) => value !== undefined));
    const graphEdit = supersedes !== undefined || depends_on !== undefined || reviews !== undefined;

    return enqueue(marker.workspaceId, async () => {
      exec.signal.throwIfAborted();
      const result = await associationContext({ ...marker, childId, graphEdit }, exec.signal);
      if (result.kind !== 'ready' || ctx.agents.get(marker.sessionId) !== exec.agent
        || markerOf(exec.agent)?.workspaceId !== marker.workspaceId) {
        return blocked('controller_unavailable', '无法核对当前工作区的主控任务，未关联任务。');
      }
      const { childIds, associations } = result;
      if (!childIds.has(childId)) return blocked('child_not_found', '该编号不属于当前主控可见的直接子任务。');
      const previous = Object.hasOwn(associations, childId) ? associations[childId] : undefined;
      if (supersedes === undefined && previous && previous.baseUrl !== baseUrl) {
        return blocked('association_conflict', '该子任务关联的平台与当前平台不一致，未更改已有归属。');
      }
      if (supersedes !== undefined ? previous?.id !== supersedes : previous && previous.id !== challenge.id) {
        return blocked('association_conflict', '该子任务已关联另一道赛题，未更改已有归属。');
      }
      const sameChallenge = previous?.id === challenge.id && previous.baseUrl === challenge.baseUrl;
      const collaboration = { ...(sameChallenge && previous.collaboration), ...collaborationPatch };
      if (graphEdit) {
        for (const target of [...(collaboration.dependsOn ?? []), ...(collaboration.reviews ?? []).map(({ childId }) => childId)]) {
          if (target === childId) return blocked('invalid_collaboration', '子任务不能依赖或审核自身。');
          const linked = childIds.has(target) && Object.hasOwn(associations, target) && associations[target];
          if (!linked || linked.id !== challenge.id || linked.baseUrl !== challenge.baseUrl) {
            return blocked('invalid_collaboration', '协作目标必须是当前主控已关联同一赛题的直接子任务。');
          }
        }
        if (!sameChallenge && previous && Object.entries(associations).some(([id, linked]) =>
          childIds.has(id) && (linked.collaboration?.dependsOn?.includes(childId)
            || linked.collaboration?.reviews?.some((review) => review.childId === childId)))) {
          return blocked('association_conflict', '其他子任务仍依赖或审核该任务，请先清除这些协作关系再更改赛题。');
        }
        const pending = [...(collaboration.dependsOn ?? [])];
        const visited = new Set();
        while (pending.length) {
          const dependency = pending.pop();
          if (dependency === childId) return blocked('dependency_cycle', '协作依赖形成环，请先调整依赖关系。');
          if (visited.has(dependency)) continue;
          visited.add(dependency);
          if (Object.hasOwn(associations, dependency)) pending.push(...(associations[dependency].collaboration?.dependsOn ?? []));
        }
      }

      const accepted = { ...marker, childId, ...(supersedes !== undefined && { supersedes }),
        challenge: { ...(sameChallenge && supersedes === undefined ? previous : challenge),
          ...(Object.keys(collaboration).length && { collaboration }) } };
      const sessions = getService('sessions');
      if (typeof sessions?.flush !== 'function') return blocked('association_unconfirmed', '当前 DSH 无法确认保存关联记录。');
      const session = exec.agent.session;
      const linkedState = () => ctx.sessionProjections.stateOf(session, controllerKey)?.taskChallenges;
      if (!isDeepStrictEqual(linkedState()?.[childId], accepted.challenge)) {
        const requestId = randomUUID();
        pendingAssociations.set(requestId, { session, association: accepted });
        try {
          const recorded = await ctx.commands.execute(exec.agent, '/' + controllerCommand + ' ' + requestId, [], exec.signal);
          if (recorded?.result?.kind !== 'success' || !isDeepStrictEqual(linkedState()?.[childId], accepted.challenge)) {
            return blocked('association_unconfirmed', 'DSH 未确认记录关联，请先重新读取主控任务。');
          }
        } finally { pendingAssociations.delete(requestId); }
      }
      if (!await sessions.flush(session)) return blocked('association_unconfirmed', 'DSH 未确认保存关联记录，请重试。');
      const linked = new Map(Object.entries(associations)
        .filter(([id, task]) => childIds.has(id) && task.id === challenge.id && task.baseUrl === challenge.baseUrl));
      linked.set(childId, accepted.challenge);
      const sameChallengeChildren = [...linked.keys()].sort().slice(0, 16).map((id) => {
        const { role, goal, dependsOn, reviews } = linked.get(id).collaboration ?? {};
        const dependencies = dependsOn?.filter((target) => linked.has(target));
        const checks = reviews?.filter((review) => linked.has(review.childId));
        return { childId: id, ...(role && { role }), ...(goal && { goal }),
          ...(dependencies?.length && { dependsOn: dependencies }), ...(checks?.length && { reviews: checks }) };
      });
      const collaborationHint = !collaboration.role ? 'missing_role'
        : linked.size > 1 && !collaboration.dependsOn?.length && !collaboration.reviews?.length ? 'siblings_available' : undefined;
      return { kind: 'associated', association: accepted, sameChallengeChildren, ...(collaborationHint && { collaborationHint }) };
    });
  }

  return { dispatch, linkTask, recordAssociation };
}
