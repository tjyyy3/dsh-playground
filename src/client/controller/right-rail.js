import * as React from 'react';
import { attemptScore, formatAttemptScore } from '../../../lib/task/evidence.js';
import { h } from '../shared/react.js';
import { msg, usePluginLanguage } from '../shared/preferences.js';
import { webRootOf } from '../shared/display.js';
import { useRequestScope } from '../shared/request-scope.js';
import { attemptRefreshMs, receiptPending } from '../tasks/attempts.js';
import { sortSubmissionRows, submissionStatus } from '../tasks/submit-evidence.js';
import { TaskWorkflow } from '../tasks/workflow.js';
import { collectNoticeItems, noticeIsActive, noticeScheduleDate } from './competition-notice-state.js';
import { calendarTime, taskProvider, taskRowTime, taskRunningTime } from './task-presentation.js';

function challengeName(row) {
  const { challenge } = row;
  return msg(challenge?.titleZh || challenge?.title, challenge?.title || challenge?.titleZh)
    || challenge?.id || row.label || msg('未命名任务', 'Untitled task');
}

export function controllerWorkflowTasks(rows, sessions, archivedIds, { allowListValues = false } = {}) {
  return (rows ?? []).flatMap(({ childId, mode, category, state: rowState, challenge }) => {
    if (mode === 'external' || category === 'maintenance' || archivedIds?.includes(childId)) return [];
    const projection = sessions.projectionsBySession?.[childId];
    if (projection && projection.state !== 'ready'
      && !(allowListValues && (projection.state === 'idle' || projection.state === 'loading'))) return [];
    const info = sessions.byId[childId];
    const values = projection?.values ?? info?.projectionValues;
    const state = values?.playgroundTask;
    if (!state?.task || (challenge && (String(state.task.challengeId) !== String(challenge.id)
      || (state.task.baseUrl && challenge.baseUrl && webRootOf(state.task.baseUrl) !== webRootOf(challenge.baseUrl))))) return [];
    return [{ session: { ...info, id: childId, cwd: values.workingDirectory ?? info?.cwd,
      running: info?.running || rowState === 'running' }, state, mode }];
  });
}

export function RailTaskAction({ section, session, state, useSessionAccess, workspaceId, controllerId, selectedTask, account, platformBase,
  run, submission, submissionChanges, refreshProjections, completionScope, report, t }) {
  const allowed = useSessionAccess(session.id, 'commands/execute');
  const reportAttention = React.useMemo(() => report && ((present) => report(`${section}:${session.id}`, present)),
    [report, section, session.id]);
  const { task } = state;
  const cwd = session.cwd || task.cwd;
  const authorizationScope = useRequestScope([workspaceId, controllerId, selectedTask, session.id, session.workspaceId, cwd,
    account, platformBase, allowed, task.challengeId, task.baseUrl, task.mode]);
  if (!allowed) return null;
  return h(TaskWorkflow, { sessionId: session.id, state, cwd, workspaceId: session.workspaceId ?? workspaceId, expectedWorkspaceId: workspaceId, running: session.running, allowed, run, submission,
    submissionChanges, refreshProjections, account, platformBase, authorizationScope, completionScope, reportAttention, t, rail: section });
}

export function ControllerAttention({ tasks, failures, useSessionAccess, workspaceId, controllerId, selectedTask, account, platformBase,
  run, submission, submissionChanges, refreshProjections, openConversation, completionScope }) {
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
      account, platformBase, run, submission, submissionChanges, refreshProjections, completionScope,
      report })) : [];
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
  if (!quota.length && !cards.length) return empty;
  const hasAttention = Boolean(shown.size || cards.length);
  return h('section', { className: 'pg-rail-attention', 'data-rail-section': 'attention' },
    hasAttention ? h('h2', null, msg('等你处理', 'Needs your attention')) : empty, quota, cards);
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
      const challenge = row.label && row.challenge ? challengeName(row) : undefined;
      return h('li', { key: row.childId },
        h('span', { className: 'pg-rail-running-dot', 'aria-hidden': true }),
        h('div', { className: 'pg-rail-running-copy' }, h('strong', null, row.label || challengeName(row)),
          challenge ? h('small', null, challenge) : null,
          provider || time ? h('small', null, provider, provider && time ? ' · ' : null,
            time ? h('time', { dateTime: time.dateTime, title: time.title }, timeLabel) : null) : null,
          row.activity ? activityLine(row.activity) : null));
    }))) : null;
}

export function RailProjectionReader({ sessionId, useSessionAccess, refreshProjections, taskRetry, childRevision, projectionState }) {
  const allowed = useSessionAccess(sessionId, 'commands/execute');
  const scope = useRequestScope([allowed, sessionId, refreshProjections, childRevision, taskRetry]);
  const [failure, setFailure] = React.useState(null);
  const attempted = React.useRef(null);
  const needsRead = !projectionState || ['idle', 'error', 'ready'].includes(projectionState);
  React.useEffect(() => () => { attempted.current = null; }, [scope]);
  React.useEffect(() => {
    if (!allowed || !needsRead || attempted.current === scope) return;
    const read = scope.begin('projection');
    if (!read) return;
    // DSH may publish loading and then idle/error during this read. Wait for a new
    // child revision or an explicit retry before trying the same projection again.
    attempted.current = scope;
    const refresh = async () => {
      try { await refreshProjections(sessionId); }
      catch { if (read.isCurrent()) setFailure(scope); }
      finally { read.finish(); }
    };
    void refresh();
  }, [scope, needsRead]);
  return allowed && (failure === scope || projectionState === 'error') ?
    h('p', { className: 'pg-error', role: 'status' }, msg('无法读取任务状态。可点击“刷新任务”重试。', 'Could not load task status. Select Refresh tasks to retry.')) : null;
}

const noSubscription = () => () => {};

export function ControllerRailResults({ account, platformBase, query, refresh, taskRevision, submissionChanges, active, openScore }) {
  const language = usePluginLanguage();
  const root = webRootOf(platformBase);
  const verified = (typeof account === 'string' || typeof account === 'number') && Boolean(String(account).trim()) && Boolean(root);
  const submissionRevision = React.useSyncExternalStore(submissionChanges?.subscribe ?? noSubscription, () =>
    JSON.stringify([...submissionChanges?.getSnapshot().values() ?? []].flatMap(({ request, version }) =>
      request?.expectedAccount?.id != null && String(request.expectedAccount.id) === String(account) && webRootOf(request.baseUrl) === root ? [version] : [])));
  const identity = useRequestScope([account, platformBase, query]);
  const scope = useRequestScope([identity, active, refresh, taskRevision, submissionRevision]);
  const [snapshot, setSnapshot] = React.useState(null);
  const items = snapshot?.identity === identity ? snapshot.items : undefined;
  const hasPending = items?.some((item) => receiptPending({ ...item, attemptId: item.id }));
  const load = () => {
    if (!active || !verified || !query || scope.pending('results') || globalThis.document?.visibilityState === 'hidden') return;
    const read = scope.begin('results');
    if (!read) return;
    void query({ action: 'my_attempts', allChallenges: true, expectedAccountId: String(account), limit: 4 }, read.signal)
      .then((value) => {
        if (!read.isCurrent() || !value?.ok || webRootOf(value.baseUrl) !== root || !Array.isArray(value.items)) return;
        const items = value.items.filter(({ authorId, challengeId, id }) => authorId != null
          && String(authorId) === String(account) && challengeId && Number.isSafeInteger(id) && id > 0)
          .map((item) => ({ ...item, baseUrl: value.baseUrl }));
        setSnapshot({ identity, items: items.sort(sortSubmissionRows).slice(0, 4) });
      }).catch(() => {}).finally(read.finish);
  };
  React.useEffect(() => {
    load();
    globalThis.document?.addEventListener?.('visibilitychange', load);
    return () => globalThis.document?.removeEventListener?.('visibilitychange', load);
  }, [scope]);
  React.useEffect(() => {
    if (!active || !hasPending) return;
    const timer = setInterval(load, attemptRefreshMs);
    return () => clearInterval(timer);
  }, [scope, hasPending]);
  if (!verified || !items) return null;
  return h('section', { className: 'pg-rail-section', 'data-rail-section': 'results' },
    h('h2', null, msg('最近结果', 'Recent results')),
    items.length ? h('ul', null, items.map((item) => {
      const title = item.challengeTitle || item.challengeId;
      const score = attemptScore(item);
      const time = calendarTime(item.createdAt, language);
      return h('li', { key: item.id, className: 'pg-rail-result' }, h('strong', null, title),
        h('small', null, formatAttemptScore(score.finalScore ?? score.referenceScore, score.scoring.scoreMax), ' · ', score.scoreIsFinal ? msg('最终分', 'Final score') : submissionStatus(item).label,
          time ? h('time', { dateTime: time.dateTime, title: time.title }, ' · ', time.label) : null),
        h('button', { type: 'button', className: 'pg-button pg-rail-result-link',
          'aria-label': msg(`查看提交 #${item.id} 的评分`, `View score for submission #${item.id}`),
          onClick: () => { if (active && identity.isCurrent()) openScore(item); } }, '↗'));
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
