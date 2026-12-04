import * as React from 'react';
import { attemptScore } from '../../../lib/task/evidence.js';
import { h } from '../shared/react.js';
import { msg, usePluginLanguage } from '../shared/preferences.js';
import { openWebButton, taskWebUrl, webRootOf } from '../shared/display.js';
import { useRequestScope } from '../shared/request-scope.js';
import { sortSubmissionRows, submissionStatus } from '../tasks/submit-evidence.js';
import { TaskWorkflow } from '../tasks/workflow.js';
import { sortChallengeAttempts } from './challenge-progress.js';
import { collectNoticeItems, noticeIsActive, noticeScheduleDate } from './competition-notice-state.js';
import { calendarTime, taskProvider, taskRowTime, taskRunningTime } from './task-presentation.js';

function challengeName(row) {
  const { challenge } = row;
  return msg(challenge?.titleZh || challenge?.title, challenge?.title || challenge?.titleZh)
    || challenge?.id || row.label || msg('未命名任务', 'Untitled task');
}

export function controllerWorkflowTasks(rows, sessions, archivedIds, controllerId) {
  return (rows ?? []).flatMap(({ childId, mode, category, state: rowState, challenge }) => {
    if (mode === 'external' || category === 'maintenance' || archivedIds?.includes(childId)) return [];
    const projection = sessions.projectionsBySession?.[childId];
    if (projection && projection.state !== 'ready') return [];
    const info = sessions.byId[childId];
    if (info?.parentId && info.parentId !== controllerId) return [];
    const values = projection?.values ?? info?.projectionValues;
    const state = values?.playgroundTask;
    if (!state?.task || (challenge && (String(state.task.challengeId) !== String(challenge.id)
      || (state.task.baseUrl && challenge.baseUrl && webRootOf(state.task.baseUrl) !== webRootOf(challenge.baseUrl))))) return [];
    return [{ session: { ...info, id: childId, cwd: values.workingDirectory ?? info?.cwd,
      running: info?.running || rowState === 'running' }, state, mode }];
  });
}

export function RailTaskAction({ section, session, state, useSessionAccess, workspaceId, controllerId, selectedTask, account, platformBase,
  run, submission, materials, materialChanges, submissionChanges, refreshProjections, completionScope, report, t }) {
  const allowed = useSessionAccess(session.id, 'commands/execute');
  const reportAttention = React.useMemo(() => report && ((present) => report(`${section}:${session.id}`, present)),
    [report, section, session.id]);
  const { task } = state;
  const cwd = session.cwd || task.cwd;
  const authorizationScope = useRequestScope([workspaceId, controllerId, selectedTask, session.id, session.workspaceId, cwd,
    account, platformBase, allowed, task.challengeId, task.baseUrl, task.mode]);
  if (!allowed) return null;
  return h(TaskWorkflow, { sessionId: session.id, state, cwd, workspaceId: session.workspaceId ?? workspaceId, expectedWorkspaceId: workspaceId, running: session.running, allowed, run, submission, materials,
    materialChanges, submissionChanges, refreshProjections, account, platformBase, authorizationScope, completionScope, reportAttention, t, rail: section, controllerDetail: section === undefined });
}

export function ControllerAttention({ tasks, failures, useSessionAccess, workspaceId, controllerId, selectedTask, account, platformBase,
  run, submission, materials, materialChanges, submissionChanges, refreshProjections, openConversation, completionScope }) {
  const language = usePluginLanguage();
  const [shown, setShown] = React.useState(() => new Set());
  const report = React.useMemo(() => (key, present) => {
    setShown((previous) => {
      if (previous.has(key) === present) return previous;
      const next = new Set(previous);
      if (present) next.add(key);
      else next.delete(key);
      return next;
    });
  }, []);
  const actions = (section, entries) => typeof useSessionAccess === 'function' ? entries.map(({ session, state }) =>
    h(RailTaskAction, { key: `${section}:${session.id}`, section, session, state, useSessionAccess, workspaceId, controllerId, selectedTask,
      account, platformBase, run, submission, materials, materialChanges, submissionChanges, refreshProjections, completionScope,
      report })) : [];
  const material = materials ? actions('material', tasks) : [];
  const quota = submission && account != null ? actions('quota', tasks) : [];
  const cards = failures.map(({ row, reason }) => {
    const time = taskRowTime(row, language);
    const openable = row.mode === 'continuable' || row.mode === 'one-shot';
    return h('article', { key: row.childId, className: 'pg-rail-action', 'data-kind': 'failure' },
      h('h3', null, msg('任务失败', 'Task failed'), ' · ', challengeName(row)),
      h('p', null, reason, time ? h('time', { dateTime: time.dateTime }, ' · ',
        msg(`创建于 ${time.title}`, `Created ${time.title}`)) : null),
      openable ? h('button', { type: 'button', className: 'pg-button',
        onClick: () => openConversation(row) }, msg('打开对话', 'Open chat')) : null);
  });
  const empty = h('p', { className: 'pg-rail-quiet' }, msg('没有需要你处理的事', 'Nothing needs your attention'));
  if (!material.length && !quota.length && !cards.length) return empty;
  const hasAttention = Boolean(shown.size || cards.length);
  return h('section', { className: 'pg-rail-attention', 'data-rail-section': 'attention' },
    hasAttention ? h('h2', null, msg('等你处理', 'Needs your attention')) : empty, material, quota, cards);
}

function activityLine({ phase, toolName }) {
  const label = {
    running: msg('运行中', 'Running'),
    idle: msg('暂时空闲', 'Idle'),
    'tool-running': msg('正在调用工具', 'Calling tool'),
    'tool-result': msg('工具已返回', 'Tool returned'),
  }[phase];
  return label && h('small', { className: 'pg-rail-tool' }, label, toolName ? ` · ${toolName}` : null);
}

export function controllerRunning(rows, language) {
  const running = rows.filter(({ state }) => state === 'running');
  return running.length ? h('section', { className: 'pg-rail-section', 'data-rail-section': 'running' },
    h('h2', null, msg('正在跑', 'Running')),
    h('ul', null, running.map((row) => {
      const time = taskRunningTime(row, language);
      const timeLabel = time?.duration ? msg(`本轮用时 ${time.duration}`, `Current run ${time.duration}`) : time?.label;
      const provider = taskProvider(row.provider, language);
      return h('li', { key: row.childId },
        h('span', { className: 'pg-rail-running-dot', 'aria-hidden': true }),
        h('div', { className: 'pg-rail-running-copy' }, h('strong', null, row.label || challengeName(row)),
          provider || time ? h('small', null, provider, provider && time ? ' · ' : null,
            time ? h('time', { dateTime: time.dateTime, title: time.title }, timeLabel) : null) : null,
          row.activity ? activityLine(row.activity) : null));
    }))) : null;
}

export function RailProjectionReader({ sessionId, useSessionAccess, refreshProjections, taskRetry, pollRevision, projectionState }) {
  const allowed = useSessionAccess(sessionId, 'commands/execute');
  const scope = useRequestScope([allowed, sessionId, refreshProjections]);
  const [failure, setFailure] = React.useState(null);
  const attempt = React.useRef(null);
  React.useEffect(() => {
    if (!allowed || (scope.pending('projection') && attempt.current === taskRetry)) return;
    const read = scope.begin('projection');
    if (!read) return;
    attempt.current = taskRetry;
    const refresh = async () => {
      try {
        await refreshProjections(sessionId);
        if (read.isCurrent()) setFailure(null);
      } catch {
        if (read.isCurrent()) setFailure(scope);
      } finally {
        read.finish();
      }
    };
    void refresh();
  }, [scope, taskRetry, pollRevision]);
  return allowed && (failure === scope || projectionState === 'error') ?
    h('p', { className: 'pg-error', role: 'status' }, msg('无法读取任务状态。可点击“刷新任务”重试。', 'Could not load task status. Select Refresh tasks to retry.')) : null;
}

const noSubscription = () => () => {};

export function mergeControllerResults(previous, current, receiptIds) {
  const fresh = new Map([...current.milestones, ...current.items].map((item) => [item.id, item]));
  if (current.partial && previous?.account === current.account && previous.baseUrl === current.baseUrl) {
    for (const item of previous.milestones) {
      if (!fresh.has(item.id) && Number.isFinite(attemptScore(item).finalScore)) fresh.set(item.id, item);
    }
    // Keep the last platform observation of a local receipt when a partial page omits its attempt.
    for (const item of previous.observations) {
      if (!fresh.has(item.id) && receiptIds.has(item.id)) fresh.set(item.id, item);
    }
  }
  const observations = [...fresh.values()];
  const attempts = observations.slice().sort(sortChallengeAttempts);
  const milestones = new Map();
  for (const attempt of attempts) {
    if (!milestones.has(attempt.challengeId)) milestones.set(attempt.challengeId, attempt);
  }
  return { ...current, observations, milestones: [...milestones.values()] };
}

export function ControllerResultsReader({ account, platformBase, query, refresh, railVisible, taskRevision, submissionChanges, onResults }) {
  const handledRefresh = React.useRef(refresh);
  const lastRead = React.useRef(null);
  const verified = (typeof account === 'string' || typeof account === 'number') && Boolean(String(account).trim()) && Boolean(webRootOf(platformBase));
  const submissionRevision = React.useSyncExternalStore(submissionChanges?.subscribe ?? noSubscription, () =>
    JSON.stringify([...submissionChanges?.getSnapshot().values() ?? []].flatMap(({ request, version }) =>
      request?.expectedAccount?.id != null && String(request.expectedAccount.id) === String(account) && request.baseUrl === platformBase ? [version] : [])));
  const identity = useRequestScope([account, platformBase, query]);
  const scope = useRequestScope([identity, railVisible, refresh,
    railVisible ? taskRevision : null, railVisible ? submissionRevision : null]);
  React.useEffect(() => {
    const explicit = refresh !== handledRefresh.current;
    handledRefresh.current = refresh;
    if ((!railVisible && !explicit) || !verified || !query) return;
    const prior = lastRead.current;
    if (!explicit && prior?.identity === identity && prior.taskRevision === taskRevision && prior.submissionRevision === submissionRevision) return;
    const read = scope.begin('results');
    if (!read) return;
    lastRead.current = null;
    void query({ action: 'my_attempts', allChallenges: true, limit: 4 }, read.signal)
      .then((value) => {
        if (!read.isCurrent() || !value?.ok || value.baseUrl !== platformBase || !Array.isArray(value.items)) return;
        const verifiedAttempt = (item) => item.authorId != null && String(item.authorId) === String(account)
          && item.challengeId && Number.isSafeInteger(item.id) && item.id > 0 && (!item.baseUrl || item.baseUrl === value.baseUrl);
        const items = value.items.filter(verifiedAttempt);
        const milestones = (value.milestones ?? items).filter(verifiedAttempt);
        lastRead.current = { identity, taskRevision, submissionRevision };
        onResults({ account, baseUrl: value.baseUrl, items: items.sort(sortSubmissionRows).slice(0, 4),
          milestones, partial: Boolean(value.partial) });
      }).catch(() => {}).finally(read.finish);
  }, [scope]);
  return null;
}

export function ControllerRailResults({ snapshot }) {
  const language = usePluginLanguage();
  if (!snapshot) return null;
  const root = webRootOf(snapshot.baseUrl);
  return h('section', { className: 'pg-rail-section', 'data-rail-section': 'results' },
    h('h2', null, msg('最近结果', 'Recent results')),
    snapshot.items.length ? h('ul', null, snapshot.items.map((item) => {
      const title = item.challengeTitle || item.challengeId;
      const score = attemptScore(item);
      const time = calendarTime(item.createdAt, language);
      return h('li', { key: item.id, className: 'pg-rail-result' }, h('strong', null, title),
        h('small', null, score.finalScore ?? score.referenceScore ?? '—', ' · ', score.scoreIsFinal ? msg('最终分', 'Final score') : submissionStatus(item).label,
          time ? h('time', { dateTime: time.dateTime, title: time.title }, ' · ', time.label) : null),
        openWebButton(taskWebUrl({ challengeId: item.challengeId }, root), title, { label: '↗', className: 'pg-rail-result-link' }));
    })) : h('p', null, msg('暂无提交记录。', 'No submissions yet.')));
}

const scheduleRefreshMs = 60_000;

export function ControllerRailSchedule({ platformBase, readNotices, refresh, taskRevision }) {
  const language = usePluginLanguage();
  const root = webRootOf(platformBase);
  const [tick, setTick] = React.useState(0);
  const identity = React.useMemo(() => ({}), [root, readNotices]);
  const revision = JSON.stringify([refresh, taskRevision, tick]);
  const scope = useRequestScope([identity, revision]);
  const lastRevision = React.useRef(revision);
  const [snapshot, setSnapshot] = React.useState(null);
  React.useEffect(() => {
    if (!readNotices) return;
    const read = scope.begin('schedule');
    if (!read) return;
    const freshAfter = lastRevision.current === revision ? Date.now() - scheduleRefreshMs : Infinity;
    lastRevision.current = revision;
    void readNotices(freshAfter).then((value) => {
      if (!read.isCurrent() || !value?.ok || !Array.isArray(value.items) || !Array.isArray(value.sources)
        || (root && webRootOf(value.scope) !== root)) return;
      setSnapshot({ identity, items: value.items, sources: new Set(value.sources) });
    }).catch(() => {}).finally(read.finish);
  }, [scope]);
  React.useEffect(() => {
    if (!readNotices) return;
    const timer = setInterval(() => setTick((previous) => previous + 1), scheduleRefreshMs);
    return () => clearInterval(timer);
  }, [identity]);
  if (snapshot?.identity !== identity) return null;
  const now = Date.now();
  const merged = collectNoticeItems(snapshot.items, snapshot.sources, now);
  const active = [...merged.values()].flatMap(({ item, ended, schedules }) => {
    const end = noticeScheduleDate(item.endAt);
    if (!end || ended) return [];
    const ongoing = schedules.some(({ item, start, end }) =>
      (start === null || start <= now) && noticeIsActive(item, now, start, end));
    return ongoing ? [{ item, end }] : [];
  });
  const withActiveRounds = new Set(active.map(({ item }) => item.parentKey).filter(Boolean));
  const deadlines = active.filter(({ item }) => !withActiveRounds.has(item.key))
    .sort((a, b) => (a.end.ms ?? Infinity) - (b.end.ms ?? Infinity));
  return deadlines.length ? h('section', { className: 'pg-rail-section', 'data-rail-section': 'schedule' },
    h('h2', null, msg('比赛节奏', 'Competition deadlines')),
    h('ul', null, deadlines.map(({ item, end }) => {
      const time = end.ms === null ? { dateTime: item.endAt, title: item.endAt } : calendarTime(end.ms, language);
      return h('li', { key: item.key }, h('strong', null, msg(item.titleZh || item.title, item.title || item.titleZh)),
        h('small', null, msg('截止 ', 'Deadline '), h('time', { dateTime: time.dateTime }, time.title)));
    }))) : null;
}
