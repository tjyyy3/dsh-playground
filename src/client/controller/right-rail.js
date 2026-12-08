import * as React from 'react';
import { attemptScore, compareAttemptRevisions, refreshedAttemptFields, formatAttemptScore } from '../../../lib/task/evidence.js';
import { h } from '../shared/react.js';
import { msg, usePluginLanguage } from '../shared/preferences.js';
import { webRootOf } from '../shared/display.js';
import { useRequestScope } from '../shared/request-scope.js';
import { controllerTaskProjection } from '../tasks/sessions.js';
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

export function controllerWorkflowTasks(rows, sessions, archivedIds, controllerId, includeCached = false) {
  return (rows ?? []).flatMap(({ childId, mode, category, state: rowState, challenge }) => {
    if (mode === 'external' || category === 'maintenance' || archivedIds?.includes(childId)) return [];
    const info = sessions.byId[childId];
    if (info?.parentId && info.parentId !== controllerId) return [];
    const values = controllerTaskProjection(sessions, childId, challenge, includeCached);
    if (!values) return [];
    return [{ session: { ...info, id: childId, cwd: values.workingDirectory ?? info?.cwd,
      running: info?.running || rowState === 'running' }, state: values.playgroundTask, mode }];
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
    submissionChanges, refreshProjections, account, platformBase, authorizationScope, completionScope, reportAttention, t, rail: section, controllerDetail: section === undefined });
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

export function mergeControllerResults(previous, current) {
  const fresh = new Map([...current.evidence, ...current.items].map((item) => [item.id, item]));
  const sameScope = previous?.account === current.account && previous?.baseUrl === current.baseUrl;
  const prior = sameScope ? previous.observations : undefined;
  const observations = new Map(prior);
  for (const [id, item] of fresh) {
    const before = prior?.get(id);
    const latest = !before ? item : compareAttemptRevisions(before, item) === -1 ? before
      : { ...item, ...refreshedAttemptFields(before, item, 1) };
    observations.set(id, latest);
  }
  const items = current.items.map(({ id }) => observations.get(id));
  const candidates = [...fresh.keys()].map((id) => observations.get(id));
  if (current.partial && sameScope) {
    candidates.push(...previous.candidates.filter((item) => !fresh.has(item.id) && Number.isFinite(attemptScore(item).finalScore)));
  }
  return { ...current, items, candidates, observations };
}

export function ControllerResultsReader({ account, platformBase, query, refresh, railVisible, active, items, taskRevision, submissionChanges, onResults }) {
  const handledRefresh = React.useRef(refresh);
  const lastRead = React.useRef(null);
  const verified = (typeof account === 'string' || typeof account === 'number') && Boolean(String(account).trim()) && Boolean(webRootOf(platformBase));
  const submissionRevision = React.useSyncExternalStore(submissionChanges?.subscribe ?? noSubscription, () =>
    JSON.stringify([...submissionChanges?.getSnapshot().values() ?? []].flatMap(({ request, version }) =>
      request?.expectedAccount?.id != null && String(request.expectedAccount.id) === String(account) && request.baseUrl === platformBase ? [version] : [])));
  const identity = useRequestScope([account, platformBase, query]);
  const scope = useRequestScope([identity, active, railVisible, refresh,
    railVisible ? taskRevision : null, railVisible ? submissionRevision : null]);
  const hasPending = items?.some((item) => receiptPending({ ...item, attemptId: item.id }));
  const load = (force = false, explicit = false) => {
    if (!active || (!railVisible && !explicit) || !verified || !query || scope.pending('results')
      || globalThis.document?.visibilityState === 'hidden') return;
    const prior = lastRead.current;
    if (!force && !explicit && prior?.identity === identity && prior.taskRevision === taskRevision && prior.submissionRevision === submissionRevision) return;
    const read = scope.begin('results');
    if (!read) return;
    lastRead.current = null;
    void query({ action: 'my_attempts', allChallenges: true, limit: 4, expectedAccountId: String(account),
      baseUrl: platformBase, includeAttemptEvidence: true }, read.signal)
      .then((value) => {
        if (!read.isCurrent() || !value?.ok || value.baseUrl !== platformBase || !Array.isArray(value.items)) return;
        const verifiedAttempt = (item) => item.authorId != null && String(item.authorId) === String(account)
          && item.challengeId && Number.isSafeInteger(item.id) && item.id > 0 && (!item.baseUrl || item.baseUrl === value.baseUrl);
        const items = value.items.filter(verifiedAttempt).map((item) => ({ ...item, baseUrl: value.baseUrl }));
        const evidence = (value.attemptEvidence ?? value.milestones ?? items).filter(verifiedAttempt);
        lastRead.current = { identity, taskRevision, submissionRevision };
        onResults({ account, baseUrl: value.baseUrl, items: items.sort(sortSubmissionRows).slice(0, 4),
          evidence, partial: Boolean(value.partial) });
      }).catch(() => {}).finally(read.finish);
  };
  React.useEffect(() => {
    const explicit = refresh !== handledRefresh.current;
    handledRefresh.current = refresh;
    load(false, explicit);
    const onVisible = () => load(true);
    globalThis.document?.addEventListener?.('visibilitychange', onVisible);
    return () => globalThis.document?.removeEventListener?.('visibilitychange', onVisible);
  }, [scope]);
  React.useEffect(() => {
    if (!active || !railVisible || !hasPending) return;
    const timer = setInterval(() => load(true), attemptRefreshMs);
    return () => clearInterval(timer);
  }, [scope, hasPending]);
  return null;
}

export function ControllerRailResults({ snapshot, openScore }) {
  const language = usePluginLanguage();
  if (!snapshot) return null;
  return h('section', { className: 'pg-rail-section', 'data-rail-section': 'results' },
    h('h2', null, msg('最近结果', 'Recent results')),
    snapshot.items.length ? h('ul', null, snapshot.items.map((item) => {
      const title = item.challengeTitle || item.challengeId;
      const score = attemptScore(item);
      const time = calendarTime(item.createdAt, language);
      return h('li', { key: item.id, className: 'pg-rail-result' }, h('strong', null, title),
        h('small', null, formatAttemptScore(score.finalScore ?? score.referenceScore, score.scoring.scoreMax), ' · ', score.scoreIsFinal ? msg('最终分', 'Final score') : submissionStatus(item).label,
          time ? h('time', { dateTime: time.dateTime, title: time.title }, ' · ', time.label) : null),
        h('button', { type: 'button', className: 'pg-button pg-rail-result-link',
          'aria-label': msg(`查看提交 #${item.id} 的评分`, `View score for submission #${item.id}`),
          onClick: () => openScore(item) }, '↗'));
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
