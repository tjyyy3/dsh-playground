import { createCodexChats } from './codex-chats.js';
import { createControllerHandoff } from './handoff.js';
import { createControllerLifecycle } from './lifecycle.js';
import { createControllerTasks } from './tasks.js';

export function createController(ctx, getService = (name) => ctx.get?.(name), client, connect) {
  const {
    inspect, open, promote, initialize, owns, context, enqueue, markerOf,
  } = createControllerLifecycle({ ctx, getService });
  const { tasks, challengeTasks, associationContext, observeStart, observeEnd } = createControllerTasks({ ctx, getService, inspect, baseUrl: client?.baseUrl });
  const { dispatch, linkTask, recordAssociation } = createControllerHandoff({ ctx, getService, client, enqueue, inspect, markerOf, associationContext, challengeTasks });

  const codexChats = createCodexChats({ ctx, inspect, markerOf, connect });
  async function resolveChildTask({ workspaceId, sessionId, childId, challengeId }, signal = new AbortController().signal) {
    const unavailable = { ok: false, error: { code: 'child_task_unavailable', message: '未找到当前主控已关联且绑定此赛题的活动子对话。' } };
    if (!childId || !challengeId || childId === sessionId) return unavailable;
    const children = await tasks({ workspaceId, sessionId, includeChallengeId: challengeId, includePanorama: false }, signal);
    if (!children.linkedChildIds?.includes(childId)) return unavailable;
    const row = children.rows.find((item) => item.childId === childId);
    if (!['one-shot', 'continuable'].includes(row?.mode)) return unavailable;
    if (ctx.workspaceRegistry.archivedSessionIds.includes(childId)) return unavailable;
    const agent = ctx.agents.get(childId);
    const snapshot = agent ? undefined : await ctx.sessionController.projections({ sessionId: childId }, signal);
    const values = snapshot?.kind === 'sequenced' && snapshot.values;
    const state = agent ? ctx.sessionProjections.stateOf(agent.session, 'playgroundTask') : values?.playgroundTask;
    const task = state?.task;
    if (task?.challengeId !== challengeId || task.baseUrl !== client.baseUrl) return unavailable;
    const cwd = agent ? ctx.workingDirectory.get(agent.session) : values?.workingDirectory;
    const workspace = cwd && await ctx.workspaceRegistry.resolveByPath(cwd);
    if (workspace?.id !== workspaceId || !workspace.sessionIds.includes(sessionId) ||
        [sessionId, childId].some((id) => ctx.workspaceRegistry.archivedSessionIds.includes(id))) return unavailable;
    return { agent, state, task, cwd, mode: row.mode, label: row.label || task.title || childId };
  }
  const executeControllerCommand = (inv) => inv.rawInput?.trim() ? recordAssociation(inv) : initialize(inv);
  return { codexChats, inspect, open, promote, dispatch, linkTask, tasks, challengeTasks, resolveChildTask, observeStart, observeEnd, initialize: executeControllerCommand, owns, context };
}
