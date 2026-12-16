import { controllerAssociationLimit, controllerKey, controllerNoticesKey, controllerNoticesSchema, observedKey, observedViewSchema, recoverControllerAssociations, taskChallengesSchema } from './projection.js';
import { taskAttemptIds } from '../task/evidence.js';
import { challengeWebBase } from '../links.js';
import { oneLine } from '../text.js';

const PANORAMA_SESSION_LIMIT = 100;
const PANORAMA_CONCURRENCY = 8;

function challengePairKey(url, id) {
  return JSON.stringify([url, id]);
}

function readObserved(raw) {
  if (!raw || typeof raw !== 'object') return { latest: null, challenges: [] };
  const candidate = Array.isArray(raw.challenges)
    ? { latest: raw.challenges[0] ?? null, challenges: raw.challenges }
    : raw;
  const parsed = observedViewSchema.safeParse(candidate);
  return parsed.success ? parsed.data : { latest: null, challenges: [] };
}

function closingLine(message) {
  const text = typeof message === 'string' ? message : Array.isArray(message)
    ? message.filter((part) => part?.type === 'text' && typeof part.text === 'string').map((part) => part.text).join('\n') : '';
  const lines = text.trim().split(/\r\n?|[\n\v\f\u0085\u2028\u2029]/);
  const hasClosingMessage = lines[1]?.trim() === 'Its closing message:';
  if ((hasClosingMessage && /^Background subagent \S+ finished\.$/.test(lines[0]))
    || /^Background subagent \S+ (?:finished(?: and will do no further work unless you send it more\.|\. It cannot receive follow-up messages\.)|(?:was stopped|ran out of room|failed|ended abnormally \([^)]+\)) before it finished\.|declined the task\.)$/.test(lines[0])) {
    if (!hasClosingMessage) return '';
    lines.splice(0, 2);
  }
  for (const line of lines) {
    const plain = line.replace(/\s+/g, ' ').replace(/\p{Cc}/gu, '').trim();
    if (!plain || /^(?:`{3,}|~{3,})/.test(plain) || /^[\s#*>_`~+\-]+$/.test(plain) || /^\d+[.)]$/.test(plain)) continue;
    const chars = Array.from(plain.replace(/^(?:#{1,6}\s+|[-*+]\s+|\d+[.)]\s+|>\s*)/, ''));
    return chars.length > 140 ? chars.slice(0, 139).join('') + '…' : chars.join('');
  }
  return '';
}

function taskCaption(row) {
  const stopReason = row.state === 'running' ? undefined : row.liveEnd?.stopReason
    ?? (row.state === 'settled' ? row.noticeStopReason : undefined);
  const failures = { aborted: '已中止', 'max-tokens': '达到输出上限', refusal: '拒绝执行', error: '运行出错' };
  const failure = Object.hasOwn(failures, stopReason) && failures[stopReason];
  if (failure) return { text: (row.state === 'settled' ? '上次运行：' : '') + failure, source: 'host' };
  if (row.state !== 'running') {
    const report = closingLine(row.liveEnd?.lastAssistantMessage)
      || (!row.noticeIsHistorical && closingLine(row.terminalText));
    if (report) return { text: report, source: 'report' };
  }
  if (row.state === 'running') {
    if (row.collaboration?.statusLine) return { text: row.collaboration.statusLine, source: 'report' };
    const phase = { running: '运行中', idle: '暂时空闲', 'tool-running': '正在调用工具', 'tool-result': '工具已返回' }[row.activity?.phase];
    if (phase) return { text: phase + (row.activity.toolName ? ` · ${row.activity.toolName}` : ''), source: 'host' };
    const goal = closingLine(row.collaboration?.goal);
    if (goal) return { text: goal, source: 'report' };
  }
  return { text: { running: '运行中', ended: '运行已结束', settled: '已收到历史结果' }[row.state] ?? '状态待确认', source: 'host' };
}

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
  const isNative = (session) => session && (nativeSessions.has(session) || ctx.agents.get(session.id)?.session === session);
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
    const session = ctx.agents.get(event.id)?.session;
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

  const associationContext = ({ workspaceId, sessionId, childId, graphEdit }, signal) =>
    readTasks({ workspaceId, sessionId }, { edit: { childId, graphEdit } }, signal);

  async function readTasks({ workspaceId, sessionId, includeChallengeId, includePanorama = true }, lookup, signal = new AbortController().signal) {
    const snapshot = await inspect({ workspaceId, preferredSessionId: sessionId }, signal);
    if (snapshot.kind !== 'existing' || snapshot.archived || snapshot.sessionId !== sessionId) return { kind: 'unavailable' };
    const agent = ctx.agents.get(sessionId);
    if (agent) {
      const cwd = ctx.workingDirectory.get(agent.session);
      const workspace = cwd && await ctx.workspaceRegistry.resolveByPath(cwd).catch(() => undefined);
      if (workspace?.id !== workspaceId || !workspace.sessionIds.includes(sessionId)) return { kind: 'unavailable' };
    }
    const workspaceControllers = Array.isArray(snapshot.controllers) && snapshot.controllers.length
      ? snapshot.controllers
      : [{ sessionId, index: 1, archived: false, blank: snapshot.blank === true }];
    const activeControllerMeta = workspaceControllers.find((item) => item.sessionId === sessionId);
    const activeControllerIndex = activeControllerMeta?.index ?? 1;
    try {
      const projections = await ctx.sessionController.projections({ sessionId }, signal);
      const children = projections?.values?.subagentCatalog;
      if (projections?.kind !== 'sequenced' || !Array.isArray(children)) return { kind: 'unavailable' };
      const edit = lookup?.edit;
      const childIds = edit && new Set(children.map(({ id }) => id));
      if (edit && !childIds.has(edit.childId)) return { kind: 'ready', childIds, associations: {} };
      const taskChallenges = taskChallengesSchema.safeParse(projections.values[controllerKey]?.taskChallenges ?? {});
      const query = getService('sessionQuery');
      if ((includeChallengeId || edit) && !taskChallenges.success) return { kind: 'unavailable' };
      let associations = taskChallenges.data ?? {};
      const needsHistory = includeChallengeId || (edit && (edit.graphEdit || !Object.hasOwn(associations, edit.childId)));
      const missingVisible = !lookup && !includeChallengeId && children.slice(-100).some(({ id }) => !Object.hasOwn(associations, id));
      if ((needsHistory || missingVisible) && Object.keys(associations).length >= controllerAssociationLimit) {
        let links = recovered?.sessionId === sessionId && recovered.workspaceId === workspaceId
          && recovered.asOfSeq === projections.asOfSeq ? recovered.links : undefined;
        if (!links) {
          const record = await query?.readSession?.(sessionId).catch(() => undefined);
          signal.throwIfAborted();
          links = recoverControllerAssociations(record, { workspaceId, sessionId, asOfSeq: projections.asOfSeq, projected: associations });
          if (links) recovered = { workspaceId, sessionId, asOfSeq: record.events.at(-1).seq, links };
        }
        if (links) associations = links;
        else if (needsHistory) return { kind: 'unavailable' };
      }
      if (edit) return { kind: 'ready', childIds, associations };
      const notices = controllerNoticesSchema.safeParse(projections.values[controllerNoticesKey]);
      if (!notices.success) return { kind: 'unavailable' };
      const links = includeChallengeId && new Set(Object.entries(associations)
        .filter(([, challenge]) => challenge.id === includeChallengeId && (lookup?.webBase
          ? challengeWebBase(challenge.baseUrl) === lookup.webBase : challenge.baseUrl === baseUrl)).map(([childId]) => childId));
      const owned = lookup ? children.filter((child) => links.has(child.id))
        : links ? children.filter((child, index) => index >= children.length - 100 || links.has(child.id)) : children.slice(-100);
      const linkedChildIds = links && owned.filter((child) => links.has(child.id)).map((child) => child.id);

      const classifyChildren = async (items) => {
        const unchecked = items.filter((child) => child.mode !== 'external' && !categories.has(child.id) && (categoryRetry.get(child.id) ?? 0) <= Date.now());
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
      };

      const buildDelegatedRows = (items, assocMap, noticeList, ownerId, ownerIdx) => items.map((child) => {
        const live = lifecycle.get(child.id);
        const notice = noticeList.findLast((item) => item.childId === child.id);
        const childAgent = child.mode === 'external' ? undefined : ctx.agents.get(child.id);
        const running = live?.running || childAgent?.status === 'running';
        const session = childAgent?.session;
        if (session) nativeSessions.add(session);
        let attemptCount;
        if (session) {
          try { attemptCount = taskAttemptIds(ctx.sessionProjections.stateOf(session, 'playgroundTask')).length; }
          catch { signal.throwIfAborted(); }
        }
        const since = running && session ? activeSince(session) : undefined;
        const progress = running && session ? activity.get(session) : undefined;
        let { collaboration, ...challenge } = Object.hasOwn(assocMap, child.id) ? assocMap[child.id] : {};
        let challengeSource;
        const isMaintenance = categories.get(child.id) === 'maintenance';
        if (!lookup && includePanorama !== false && !isMaintenance && !challenge.id && session
          && typeof ctx.sessionProjections?.stateOf === 'function') {
          let rawChildTask;
          let rawChildObserved;
          try { rawChildTask = ctx.sessionProjections.stateOf(session, 'playgroundTask'); } catch {}
          try { rawChildObserved = ctx.sessionProjections.stateOf(session, observedKey); } catch {}
          const childTask = rawChildTask?.task;
          if (childTask && typeof childTask === 'object' && childTask.challengeId != null && String(childTask.challengeId).trim()) {
            const taskBaseUrl = typeof childTask.baseUrl === 'string' && childTask.baseUrl.trim() ? childTask.baseUrl.trim() : baseUrl;
            if (taskBaseUrl) {
              const title = oneLine(childTask.title, 490) || undefined;
              const rawTitleZh = oneLine(childTask.titleZh, 490) || undefined;
              const titleZh = rawTitleZh && rawTitleZh !== title ? rawTitleZh : undefined;
              challenge = {
                baseUrl: taskBaseUrl,
                id: String(childTask.challengeId).trim(),
                ...(title ? { title } : {}),
                ...(titleZh ? { titleZh } : {}),
              };
              challengeSource = 'observed';
            }
          }
          if (!challenge.id) {
            const childObserved = readObserved(rawChildObserved);
            const latest = childObserved.latest?.source === 'tool'
              ? childObserved.latest
              : childObserved.challenges.find((item) => item.source === 'tool');
            if (latest?.id && latest.baseUrl) {
              challenge = {
                baseUrl: latest.baseUrl,
                id: latest.id,
                ...(latest.title ? { title: latest.title } : {}),
                ...(latest.titleZh && latest.titleZh !== latest.title ? { titleZh: latest.titleZh } : {}),
              };
              challengeSource = 'observed';
            }
          }
        }
        const row = { childId: child.id, createdAt: child.createdAt, mode: child.mode, ...(child.label ? { label: child.label } : {}),
          ...(ownerId ? { ownerControllerId: ownerId, ownerControllerIndex: ownerIdx } : {}),
          ...(challenge.id ? { challenge } : {}),
          ...(challengeSource ? { challengeSource } : {}),
          ...(collaboration && Object.keys(collaboration).length ? { collaboration } : {}),
          ...(live?.provider ? { provider: live.provider } : {}),
          ...(typeof since === 'number' || typeof since === 'string' ? { activeSince: since } : {}),
          ...(progress ? { activity: progress } : {}),
          ...(attemptCount > 0 && { attemptCount }),
          ...(isMaintenance ? { category: 'maintenance' } : {}),
          state: running ? 'running' : live && !live.running ? 'ended' : notice ? 'settled' : 'unknown',
          ...(notice ? { terminalText: notice.text, noticeIsHistorical: true } : {}),
          ...(notice?.stopReason !== undefined ? { noticeStopReason: notice.stopReason } : {}),
          ...(live && !live.running ? { liveEnd: { stopReason: live.stopReason, ...(live.lastAssistantMessage ? { lastAssistantMessage: live.lastAssistantMessage } : {}) } } : {}) };
        return row.category === 'maintenance' ? row : { ...row, caption: taskCaption(row) };
      });

      await classifyChildren(owned);
      signal.throwIfAborted();
      const delegatedRows = buildDelegatedRows(owned, associations, notices.data,
        workspaceControllers.length > 1 ? sessionId : undefined,
        workspaceControllers.length > 1 ? activeControllerIndex : undefined);
      if (lookup || includePanorama === false) {
        return { kind: 'ready', ...(includeChallengeId && { linkedChildIds, ...(linkedChildIds.length < links.size && { missingLinkedChildren: true }) }), rows: delegatedRows };
      }

      const allControllerIds = new Set(workspaceControllers.map((item) => item.sessionId));
      const allChildIds = new Set(children.map(({ id }) => id));
      const archivedIds = new Set(ctx.workspaceRegistry?.archivedSessionIds ?? []);
      const delegatedChallengeKeys = new Set();
      const recordDelegatedKeys = (assocMap, childIdSet, rows) => {
        for (const [childId, assoc] of Object.entries(assocMap)) {
          if (!childIdSet.has(childId) || archivedIds.has(childId)) continue;
          if (assoc?.id && assoc?.baseUrl) delegatedChallengeKeys.add(challengePairKey(assoc.baseUrl, assoc.id));
        }
        for (const row of rows) {
          if (row.category === 'maintenance' || archivedIds.has(row.childId)) continue;
          if (row.challengeSource === 'observed' && row.state === 'running' && row.challenge?.id && row.challenge?.baseUrl) {
            delegatedChallengeKeys.add(challengePairKey(row.challenge.baseUrl, row.challenge.id));
          }
        }
      };
      recordDelegatedKeys(associations, allChildIds, delegatedRows);

      const siblingDelegatedRows = [];
      const siblingDirectCandidates = [];
      const siblingControllers = workspaceControllers.filter((item) => item.sessionId !== sessionId && !item.archived);
      for (const sibling of siblingControllers) {
        signal.throwIfAborted();
        const siblingProj = await ctx.sessionController.projections({ sessionId: sibling.sessionId }, signal).catch(() => undefined);
        if (signal.aborted) return { kind: 'unavailable' };
        if (siblingProj?.kind !== 'sequenced') continue;
        const sibChildren = Array.isArray(siblingProj.values?.subagentCatalog) ? siblingProj.values.subagentCatalog : [];
        const sibAssocParsed = taskChallengesSchema.safeParse(siblingProj.values?.[controllerKey]?.taskChallenges ?? {});
        const sibAssoc = sibAssocParsed.success ? sibAssocParsed.data : {};
        const sibNoticesParsed = controllerNoticesSchema.safeParse(siblingProj.values?.[controllerNoticesKey] ?? []);
        const sibNotices = sibNoticesParsed.success ? sibNoticesParsed.data : [];
        const sibChildIdSet = new Set(sibChildren.map(({ id }) => id));
        for (const id of sibChildIdSet) allChildIds.add(id);
        const sibOwned = sibChildren.slice(-100);
        await classifyChildren(sibOwned);
        signal.throwIfAborted();
        const rows = buildDelegatedRows(sibOwned, sibAssoc, sibNotices, sibling.sessionId, sibling.index);
        recordDelegatedKeys(sibAssoc, sibChildIdSet, rows);
        siblingDelegatedRows.push(...rows);

        const sibAgent = ctx.agents.get(sibling.sessionId);
        let rawSibObserved;
        if (sibAgent && typeof ctx.sessionProjections?.stateOf === 'function') {
          try { rawSibObserved = ctx.sessionProjections.stateOf(sibAgent.session, observedKey); } catch {}
        }
        const sibObserved = readObserved(Array.isArray(rawSibObserved?.challenges)
          ? rawSibObserved : siblingProj.values?.[observedKey]);
        siblingDirectCandidates.push({
          controllerId: sibling.sessionId,
          controllerIndex: sibling.index,
          running: sibAgent?.status === 'running',
          observed: sibObserved,
        });
      }

      let rawControllerObserved;
      if (agent && typeof ctx.sessionProjections?.stateOf === 'function') {
        try { rawControllerObserved = ctx.sessionProjections.stateOf(agent.session, observedKey); } catch {}
      }
      const controllerObserved = readObserved(Array.isArray(rawControllerObserved?.challenges)
        ? rawControllerObserved : projections.values?.[observedKey]);
      const controllerRunning = agent?.status === 'running';
      const seenDirectKeys = new Set();
      const directRows = [];
      const appendDirectRows = ({ controllerId, controllerIndex, running, observed, isPrimary }) => {
        for (const [index, item] of observed.challenges.entries()) {
          const effectiveBaseUrl = item.baseUrl || (item.source === 'handoff' ? baseUrl : undefined);
          if (!effectiveBaseUrl) continue;
          const key = challengePairKey(effectiveBaseUrl, item.id);
          if (seenDirectKeys.has(key) || delegatedChallengeKeys.has(key)) continue;
          seenDirectKeys.add(key);
          const isRunning = running && index === 0;
          const challenge = {
            baseUrl: effectiveBaseUrl,
            id: item.id,
            ...(item.title ? { title: item.title } : {}),
            ...(item.titleZh && item.titleZh !== item.title ? { titleZh: item.titleZh } : {}),
          };
          directRows.push({
            childId: isPrimary ? `controller-direct:${key}` : `controller-direct:${controllerId}:${key}`,
            sessionId: controllerId,
            ...(workspaceControllers.length > 1 ? { ownerControllerId: controllerId, ownerControllerIndex: controllerIndex } : {}),
            source: 'controller-direct',
            mode: 'controller-direct',
            label: item.titleZh || item.title || item.id,
            challenge,
            state: isRunning ? 'running' : 'settled',
            ...(item.at !== undefined ? { createdAt: item.at, updatedAt: item.at } : {}),
            caption: { text: isRunning ? '运行中' : '主控直做', source: 'host' },
          });
        }
      };
      appendDirectRows({ controllerId: sessionId, controllerIndex: activeControllerIndex, running: controllerRunning, observed: controllerObserved, isPrimary: true });
      for (const candidate of siblingDirectCandidates) {
        appendDirectRows({ ...candidate, isPrimary: false });
      }

      const workspace = ctx.workspaceRegistry?.list?.()?.find((item) => item.id === workspaceId);
      const candidates = Array.isArray(workspace?.sessionIds)
        ? workspace.sessionIds.filter((id) => !allControllerIds.has(id) && !allChildIds.has(id) && !archivedIds.has(id)).slice(-PANORAMA_SESSION_LIMIT)
        : [];
      const scannedStandalone = new Array(candidates.length).fill(null);
      let scanIndex = 0;
      await Promise.all(Array.from({ length: Math.min(PANORAMA_CONCURRENCY, candidates.length) }, async () => {
        while (scanIndex < candidates.length && !signal.aborted) {
          const currentIndex = scanIndex++;
          const standaloneId = candidates[currentIndex];
          const standaloneAgent = ctx.agents.get(standaloneId);
          if (standaloneAgent?.session?.header?.origin === 'subagent' || standaloneAgent?.session?.header?.origin === 'external') continue;
          let controllerMarker;
          let taskState;
          let obsState;
          let metaState;
          if (standaloneAgent && typeof ctx.sessionProjections?.stateOf === 'function') {
            try {
              const liveController = ctx.sessionProjections.stateOf(standaloneAgent.session, controllerKey);
              controllerMarker = liveController && typeof liveController === 'object' && 'marker' in liveController ? liveController.marker : liveController;
              taskState = ctx.sessionProjections.stateOf(standaloneAgent.session, 'playgroundTask');
              obsState = ctx.sessionProjections.stateOf(standaloneAgent.session, observedKey);
              try { metaState = ctx.sessionProjections.stateOf(standaloneAgent.session, 'sessionListMetadata'); } catch {}
            } catch {
              signal.throwIfAborted();
              continue;
            }
          } else {
            const snap = await ctx.sessionController.projections({ sessionId: standaloneId }, signal).catch(() => undefined);
            if (signal.aborted) return;
            if (snap?.kind !== 'sequenced') continue;
            controllerMarker = snap.values?.[controllerKey];
            taskState = snap.values?.playgroundTask;
            obsState = snap.values?.[observedKey];
            metaState = snap.values?.sessionListMetadata;
          }
          if (controllerMarker?.sessionId === standaloneId) continue;
          if (metaState?.parentId || metaState?.origin === 'subagent' || metaState?.origin === 'external') continue;
          const running = standaloneAgent?.status === 'running';
          const task = taskState?.task;
          if (task && typeof task === 'object' && task.challengeId != null && String(task.challengeId).trim()) {
            const id = String(task.challengeId).trim();
            const taskBaseUrl = typeof task.baseUrl === 'string' && task.baseUrl.trim() ? task.baseUrl.trim() : baseUrl;
            if (!taskBaseUrl) continue;
            const title = oneLine(task.title, 490) || undefined;
            const rawTitleZh = oneLine(task.titleZh, 490) || undefined;
            const titleZh = rawTitleZh && rawTitleZh !== title ? rawTitleZh : undefined;
            const challenge = {
              baseUrl: taskBaseUrl,
              id,
              ...(title ? { title } : {}),
              ...(titleZh ? { titleZh } : {}),
            };
            const attemptCount = taskAttemptIds(taskState).length;
            const label = oneLine(metaState?.displayTitle || metaState?.title || task.title || standaloneId, 120) || standaloneId;
            const createdAt = metaState?.createdAt ?? task.startedAt ?? task.createdAt;
            const updatedAt = metaState?.updatedAt ?? taskState?.receipt?.updatedAt ?? createdAt;
            scannedStandalone[currentIndex] = {
              childId: standaloneId,
              sessionId: standaloneId,
              source: 'standalone',
              recognition: 'explicit',
              mode: 'standalone',
              label,
              challenge,
              state: running ? 'running' : 'settled',
              ...(attemptCount > 0 ? { attemptCount } : {}),
              ...(createdAt !== undefined ? { createdAt } : {}),
              ...(updatedAt !== undefined ? { updatedAt } : {}),
              caption: { text: running ? '运行中' : '独立参赛任务', source: 'host' },
            };
            continue;
          }
          const observed = readObserved(obsState);
          const latest = observed.latest?.source === 'tool'
            ? observed.latest
            : observed.challenges.find((item) => item.source === 'tool');
          if (!latest || !latest.baseUrl) continue;
          const challenge = {
            baseUrl: latest.baseUrl,
            id: latest.id,
            ...(latest.title ? { title: latest.title } : {}),
            ...(latest.titleZh && latest.titleZh !== latest.title ? { titleZh: latest.titleZh } : {}),
          };
          const label = oneLine(metaState?.displayTitle || metaState?.title || latest.titleZh || latest.title || standaloneId, 120) || standaloneId;
          const createdAt = metaState?.createdAt ?? latest.at;
          const updatedAt = metaState?.updatedAt ?? latest.at ?? createdAt;
          scannedStandalone[currentIndex] = {
            childId: standaloneId,
            sessionId: standaloneId,
            source: 'standalone',
            recognition: 'auto',
            mode: 'standalone',
            label,
            challenge,
            state: running ? 'running' : 'settled',
            ...(createdAt !== undefined ? { createdAt } : {}),
            ...(updatedAt !== undefined ? { updatedAt } : {}),
            caption: { text: running ? '运行中' : '自动识别的独立对话', source: 'host' },
          };
        }
      }));
      signal.throwIfAborted();
      const standaloneRows = scannedStandalone.filter(Boolean);
      return { kind: 'ready',
        controllers: workspaceControllers,
        activeControllerId: sessionId,
        ...(includeChallengeId && { linkedChildIds, ...(linkedChildIds.length < links.size && { missingLinkedChildren: true }) }),
        rows: [...delegatedRows, ...siblingDelegatedRows, ...directRows, ...standaloneRows] };
    } catch { signal.throwIfAborted(); return { kind: 'unavailable' }; }
  }

  return { tasks, challengeTasks, associationContext, observeStart, observeEnd };
}
