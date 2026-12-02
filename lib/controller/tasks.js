import { controllerAssociationLimit, controllerKey, controllerNoticesKey, controllerNoticesSchema, recoverControllerAssociations, taskChallengesSchema } from './projection.js';
import { taskAttemptIds } from '../task/evidence.js';
import { challengeWebBase } from '../links.js';

export function createControllerTasks({ ctx, getService, inspect, baseUrl }) {
  const lifecycle = new Map();
  const activity = new WeakMap();
  const nativeSessions = new WeakSet();
  const activePhases = {
    'turn/start': 'running',
    'turn/end': 'idle',
    'tool/call': 'tool-running',
    'tool/result': 'tool-result',
  };
  const isNative = (session) => session && (nativeSessions.has(session) || lifecycle.get(session.id)?.provider === 'dsh');
  ctx.on?.('session/event', (session, event) => {
    const phase = activePhases[event.type];
    if (!isNative(session) || !phase) return;
    // Playground Tool result presentation metadata supplies a trusted name. Other Host payloads vary by DSH version.
    const reportedName = event.type === 'tool/result' ? event.data?.meta?.playgroundToolName : undefined;
    const toolName = typeof reportedName === 'string' && /^playground_[a-z_]{1,48}$/.test(reportedName) ? reportedName : undefined;
    activity.set(session, { phase, ...(toolName && { toolName }) });
  });
  ctx.on?.('agent/status', ({ agent, status }) => {
    const session = agent?.session;
    if (!isNative(session) || (status !== 'running' && status !== 'idle')) return;
    const last = activity.get(session);
    if (status === 'running' && last && last.phase !== 'idle') return;
    activity.set(session, { phase: status });
  });
  const categories = new Map();
  const categoryRetry = new Map();
  let recovered;

  function observeStart(event) {
    const session = event.provider === 'dsh' && ctx.agents.get(event.id)?.session;
    if (session) activity.delete(session);
    lifecycle.set(event.id, { runId: event.runId, provider: event.provider, running: true });
    if (lifecycle.size > 500) lifecycle.delete(lifecycle.keys().next().value);
  }
  function observeEnd(event) {
    if (lifecycle.has(event.id) && lifecycle.get(event.id).runId !== event.runId) return;
    lifecycle.set(event.id, { runId: event.runId, provider: event.provider, running: false,
      stopReason: event.stopReason, lastAssistantMessage: event.lastAssistantMessage });
    if (lifecycle.size > 500) lifecycle.delete(lifecycle.keys().next().value);
  }
  function activeSince(session) {
    try { return ctx.sessionProjections.stateOf(session, 'subagentTiming')?.active?.since; }
    catch { return undefined; }
  }

  const tasks = (input, signal) => readTasks(input, undefined, signal);
  const challengeTasks = ({ workspaceId, sessionId, challengeId, webBase }, signal) =>
    readTasks({ workspaceId, sessionId, includeChallengeId: challengeId }, { webBase }, signal);

  async function readTasks({ workspaceId, sessionId, includeChallengeId }, lookup, signal = new AbortController().signal) {
    const snapshot = await inspect({ workspaceId }, signal);
    if (snapshot.kind !== 'existing' || snapshot.archived || snapshot.sessionId !== sessionId) return { kind: 'unavailable' };
    const agent = ctx.agents.get(sessionId);
    if (agent) {
      const cwd = ctx.workingDirectory.get(agent.session);
      const workspace = cwd && await ctx.workspaceRegistry.resolveByPath(cwd).catch(() => undefined);
      if (workspace?.id !== workspaceId || !workspace.sessionIds.includes(sessionId)) return { kind: 'unavailable' };
    }
    const service = getService('subagents');
    if (typeof service?.listChildren !== 'function') return { kind: 'unavailable' };
    try {
      const [children, projections] = await Promise.all([
        service.listChildren(sessionId, signal), ctx.sessionController.projections({ sessionId }, signal),
      ]);
      const notices = controllerNoticesSchema.safeParse(projections?.values?.[controllerNoticesKey]);
      if (projections?.kind !== 'sequenced' || !notices.success) return { kind: 'unavailable' };
      const taskChallenges = taskChallengesSchema.safeParse(projections.values[controllerKey]?.taskChallenges ?? {});
      const query = getService('sessionQuery');
      if (includeChallengeId && !taskChallenges.success) return { kind: 'unavailable' };
      let associations = taskChallenges.data ?? {};
      if (includeChallengeId && Object.keys(associations).length >= controllerAssociationLimit) {
        if (recovered?.sessionId !== sessionId || recovered.workspaceId !== workspaceId || recovered.asOfSeq !== projections.asOfSeq) {
          const record = await query?.readSession?.(sessionId);
          signal.throwIfAborted();
          const links = recoverControllerAssociations(record, { workspaceId, sessionId, asOfSeq: projections.asOfSeq, projected: associations });
          if (!links) return { kind: 'unavailable' };
          recovered = { workspaceId, sessionId, asOfSeq: record.events.at(-1).seq, links };
        }
        associations = recovered.links;
      }
      const links = includeChallengeId && new Set(Object.entries(associations)
        .filter(([, challenge]) => challenge.id === includeChallengeId && (lookup?.webBase
          ? challengeWebBase(challenge.baseUrl) === lookup.webBase : challenge.baseUrl === baseUrl)).map(([childId]) => childId));
      const owned = lookup ? children.filter((child) => links.has(child.id))
        : links ? children.filter((child, index) => index >= children.length - 100 || links.has(child.id)) : children.slice(-100);
      const linkedChildIds = links && owned.filter((child) => links.has(child.id)).map((child) => child.id);
      const unchecked = owned.filter((child) => child.mode !== 'external' && !categories.has(child.id) && (categoryRetry.get(child.id) ?? 0) <= Date.now());
      let next = 0;
      await Promise.all(Array.from({ length: Math.min(4, unchecked.length) }, async () => {
        while (next < unchecked.length && !signal.aborted && typeof query?.readSession === 'function') {
          const child = unchecked[next++];
          categoryRetry.set(child.id, Date.now() + 30000);
          if (categoryRetry.size > 500) categoryRetry.delete(categoryRetry.keys().next().value);
          const record = await query.readSession(child.id).catch(() => undefined);
          const first = record?.events.find((event) => event.seq >= record.inheritedEventCount && event.type === 'user/message' && event.data.source?.kind === 'user');
          if (!first) continue;
          const text = first.data.content?.[0];
          const category = text?.type === 'text' && /^\[dsh-mnemon:delegated [a-z][a-z0-9-]*\]$/.test(text.text.split(/\r?\n/, 1)[0]) ? 'maintenance' : 'task';
          categoryRetry.delete(child.id);
          categories.set(child.id, category);
          if (categories.size > 500) categories.delete(categories.keys().next().value);
        }
      }));
      signal.throwIfAborted();
      return { kind: 'ready', ...(includeChallengeId && { linkedChildIds, ...(linkedChildIds.length < links.size && { missingLinkedChildren: true }) }), rows: owned.map((child) => {
        const live = lifecycle.get(child.id);
        const notice = notices.data.findLast((item) => item.childId === child.id);
        const agent = child.mode === 'external' ? undefined : ctx.agents.get(child.id);
        const running = live?.running || agent?.status === 'running';
        const session = agent?.session;
        if (session) nativeSessions.add(session);
        let attemptCount;
        if (session) {
          try { attemptCount = taskAttemptIds(ctx.sessionProjections.stateOf(session, 'playgroundTask')).length; }
          catch { signal.throwIfAborted(); }
        }
        const since = running && session ? activeSince(session) : undefined;
        const progress = running && session ? activity.get(session) : undefined;
        return { childId: child.id, createdAt: child.createdAt, mode: child.mode, ...(child.label ? { label: child.label } : {}),
          ...(Object.hasOwn(associations, child.id) ? { challenge: associations[child.id] } : {}),
          ...(live?.provider ? { provider: live.provider } : {}),
          ...(typeof since === 'number' || typeof since === 'string' ? { activeSince: since } : {}),
          ...(progress ? { activity: progress } : {}),
          ...(attemptCount > 0 && { attemptCount }),
          ...(categories.get(child.id) === 'maintenance' ? { category: 'maintenance' } : {}),
          state: running ? 'running' : live && !live.running ? 'ended' : notice ? 'settled' : 'unknown',
          ...(notice ? { terminalText: notice.text, noticeIsHistorical: Boolean(running || !live) } : {}),
          ...(notice?.stopReason !== undefined ? { noticeStopReason: notice.stopReason } : {}),
          ...(live && !live.running ? { liveEnd: { stopReason: live.stopReason, ...(live.lastAssistantMessage ? { lastAssistantMessage: live.lastAssistantMessage } : {}) } } : {}) };
      }) };
    } catch { signal.throwIfAborted(); return { kind: 'unavailable' }; }
  }

  return { tasks, challengeTasks, observeStart, observeEnd };
}
