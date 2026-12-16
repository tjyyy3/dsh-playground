import * as React from 'react';
import { platformReceivedBundle } from '../../../lib/task/evidence.js';
import { msg } from '../shared/preferences.js';
import { h } from '../shared/react.js';
import { receiptAttemptId, submissionCountsLine, submissionLimitsOf, taskAttemptScope, withLatestAttempt } from './attempts.js';
import { ArchivedTaskRow, TaskArchiveControl } from './list.js';
import { lifecycle, submissionStatus } from './submit-evidence.js';
import { button, displayTime, isLifecycleOnlyRequest, linkedTitle, readOnlyLabel, stages, sources, stateOf, titleOf } from './submit-format.js';
import { TaskHistory, relatedRow, useHistory } from './submit-history.js';
import { Scorecard } from './submit-scorecard.js';

function Lifecycle({ session, state, request }) {
  const steps = lifecycle(session, state, request, state.receipt);
  const labels = stages();
  const evidence = sources();
  const awaitingLifecycleOnly = isLifecycleOnlyRequest(request);
  return h('section', { className: 'pg-submit-lifecycle', 'aria-label': msg('提交进度', 'Submission progress') },
    h('header', null, h('span', { className: 'pg-submit-kicker' }, 'LIFECYCLE'),
      h('div', null, ...Object.entries(evidence).map(([key, label]) => h('span', { key, 'data-source': key }, label)))),
    h('ol', null, ...steps.map((step, index) => h('li', { key: labels[index], 'data-stage': step.current ? 'current' : step.reached ? 'done' : 'pending' },
      h('div', { className: 'pg-submit-node', 'aria-hidden': true }, h('span', null, step.current ? '!' : step.reached ? '✓' : String(index + 1).padStart(2, '0'))),
      h('strong', null, labels[index]),
      h('time', null, step.reached ? displayTime(step.time) : '—'),
      h('small', { 'data-source': step.reached ? step.source : undefined }, step.current && request?.status === 'awaiting_user'
        ? (awaitingLifecycleOnly ? msg('等待提交确认', 'Waiting for confirmation') : msg('等待配额答复', 'Waiting for quota decision')) : step.reached ? evidence[step.source] : index === 3 && steps[2].reached ? msg('尚未创建', 'Not created') : '—')))));
}

function TaskRail({ taskSessions, archivedTasks, showArchived, setShowArchived, archive, selected, select, attempts, workspaceOf, nav, refInto, linkedTitle }) {
  return h('nav', { className: 'pg-submit-rail', 'aria-label': msg('参赛任务', 'Participation tasks') },
    linkedTitle ? h('div', { className: 'pg-submit-task', 'aria-current': 'true' },
      h('strong', null, linkedTitle), h('small', null, readOnlyLabel())) : null,
    ...taskSessions.map((session) => {
      const state = stateOf(session);
      const receipt = withLatestAttempt(state, attempts, session.id);
      const steps = lifecycle(session, state, state?.submission, receipt);
      const status = submissionStatus(receipt);
      const [label, tone] = steps[2].current && state.submission?.status === 'awaiting_user'
        ? [isLifecycleOnlyRequest(state.submission) ? msg('等待提交确认', 'Waiting for confirmation') : msg('等待配额答复', 'Waiting for quota decision'), 'warning']
        : session.running ? [msg('Agent 执行中', 'Agent running'), 'active']
          : state?.submission?.status === 'unknown' ? [msg('状态未知 · 先核对已有提交', 'Unknown · Reconcile existing attempts'), 'neutral']
            : status.key === 'evaluating' && platformReceivedBundle(receipt) ? [msg('评测中 · 平台已接收', 'Evaluating · Received'), status.tone] : [status.label, status.tone];
      return button(h(React.Fragment, null, h('strong', null, titleOf(session, state?.task)),
        h('span', { className: 'pg-submit-ticks', 'aria-hidden': true },
          steps.map((step, index) => h('i', { key: index, 'data-stage': step.current ? 'current' : step.reached ? 'done' : 'pending' }))),
        h('span', { className: 'pg-submit-rail-meta' }, h('span', { 'data-tone': tone }, label), h('small', null, workspaceOf(session, state?.task)?.title))),
      () => select(session.id), { key: session.id, className: 'pg-submit-task', 'aria-pressed': session.id === selected, ref: refInto(nav.rows, session.id) });
    }),
    archive && archivedTasks.length ? h(React.Fragment, null,
      button(msg(`已归档 ${archivedTasks.length} 个`, `Archived (${archivedTasks.length})`), () => setShowArchived(!showArchived), {
        className: 'pg-archived-toggle', 'aria-expanded': showArchived, 'aria-controls': 'pg-submit-archived', ref: (node) => { nav.toggle = node; } }),
      showArchived ? h('div', { id: 'pg-submit-archived', role: 'list' }, archivedTasks.map((session) =>
        h(ArchivedTaskRow, { key: session.id, session, archive, buttonRef: refInto(nav.archived, session.id) }))) : null) : null);
}

function TaskPane({ session, archive, archiveError, openConversation, openError, workspaceOf, state, request, controls, showSubmissionCounts, error, allowed, history: historyOptions, platformBase, nav, archived }) {
  const task = state.task;
  const scope = taskAttemptScope(state);
  const { query, account, authStatus, authRevision, active } = historyOptions;
  const conflict = scope.conflict || (scope.baseUrl && platformBase && scope.baseUrl !== platformBase);
  const verified = account != null && authStatus === 'authenticated';
  const history = useHistory(query, active && verified && Boolean(scope.challengeId) && !conflict,
    { account, authRevision, platformBase, challengeId: scope.challengeId, baseUrl: scope.baseUrl || platformBase, sessionId: session.id,
      stamp: state.receipt?.trackedAt ?? state.receipt?.confirmedAt }, 20);
  const counts = history.counts;
  let countText;
  if (showSubmissionCounts) {
    if (authStatus === 'checking') countText = msg('正在核对当前账号…', 'Checking the current account…');
    else if (authStatus === 'unavailable' || (authStatus === 'authenticated' && account == null)) countText = msg('暂时无法确认账号，请在连接设置中重新检测。', 'Could not verify the account. Check sign-in again in Connection settings.');
    else if (account == null || history.errorCode === 'authentication_required') countText = msg('登录后可查看本题提交次数。', 'Sign in to see your submission count for this challenge.');
    else if (conflict || !scope.challengeId) countText = msg('无法核对本题或平台，提交次数不可用。', 'Cannot verify the challenge or platform for this count.');
    else if (history.errorCode === 'account_changed' || history.errorCode === 'platform_changed') countText = history.error;
    else if (history.error) countText = msg('本题提交次数读取失败。可在本题提交历史中重试。', 'Could not load the submission count. Retry in challenge history.');
    else if (history.busy && history.items) countText = msg('正在刷新本题提交次数…', 'Refreshing the submission count…');
    else if (counts?.scope === 'current_account' && counts.date) countText = submissionCountsLine(counts, submissionLimitsOf(state, scope.challengeId), { datedChallenge: true });
    else if (query && active && !history.items) countText = msg('正在读取本题提交次数…', 'Loading the submission count for this challenge…');
    countText ??= msg('本题提交次数暂不可用。', 'The submission count for this challenge is unavailable.');
  }
  const context = [task?.competitionName, task?.periodName, task?.categoryName].filter(Boolean);
  const meta = [session.modelName || session.modelId, task?.cwd || session.cwd || workspaceOf(session, task)?.path].filter(Boolean);
  return h('article', { className: 'pg-submit-task-detail' },
      h('div', { className: 'pg-submit-task-inner' },
        h('header', { className: 'pg-submit-task-header' },
          h('div', null, h('small', { className: 'pg-submit-kicker' }, [msg('参赛任务', 'Participation tasks'), ...context].join(' · ')),
            h('h1', { tabIndex: -1, ref: (node) => { nav.heading = node; } }, titleOf(session, task)),
            h('p', null, [msg('任务 Agent', 'Task Agent'), ...meta].join(' · '))),
          h('div', { className: 'pg-submit-task-actions' }, archived ? null : button(msg('打开任务对话', 'Open task chat'), () => openConversation(session.id)),
            h(TaskArchiveControl, { session, archive: archive && { ...archive, archived, error: archiveError.id === session.id ? archiveError.message : '' } }))),
        openError || error ? h('p', { className: 'pg-error', role: 'alert' }, openError || error) : null,
        h(Lifecycle, { session, state, request }),
        controls,
        countText ? h('p', { className: 'pg-note pg-submission-counts' }, countText) : null,
        allowed === false ? h('p', { className: 'pg-note' }, msg('当前连接没有此会话的操作权限。', 'This connection cannot perform actions in this chat.')) : null,
        h(TaskHistory, { ...historyOptions, history, sessionId: session.id, attemptId: receiptAttemptId(state.receipt) })));
}

function LinkedTaskPane({ session, link, openConversation, openError, query, account, authStatus, authRevision, active, nav, onSelectSubmission }) {
  const [picked, setPicked] = React.useState(null);
  const { id: challengeId, baseUrl, title, titleZh } = link.challenge;
  const history = useHistory(query, active && authStatus === 'authenticated' && account != null,
    { account, authRevision, platformBase: baseUrl, challengeId, baseUrl, sessionId: session.id }, 20);
  return h('article', { className: 'pg-submit-task-detail' },
    h('div', { className: 'pg-submit-task-inner' },
      h('header', { className: 'pg-submit-task-header' },
        h('div', null, h('small', { className: 'pg-submit-kicker' }, readOnlyLabel()),
          h('h1', { tabIndex: -1, ref: (node) => { nav.heading = node; } }, linkedTitle(session, link)),
          h('p', null, msg(titleZh || title, title || titleZh) || challengeId)),
        button(msg('打开任务对话', 'Open task chat'), () => openConversation(session.id))),
      openError ? h('p', { className: 'pg-error', role: 'alert' }, openError) : null,
      h(TaskHistory, { history, active, tasks: [], openScore: (attempt) => { onSelectSubmission?.(); setPicked(attempt); } }),
      picked && account != null && authStatus === 'authenticated' && !history.accountInvalid ? h(Scorecard, { key: authRevision, row: relatedRow(picked, []), query, account, active: active && authStatus === 'authenticated' && account != null && !history.accountInvalid, onRefresh: setPicked, invalidateReader: history.invalidateReader }) : null));
}

export { TaskRail, TaskPane, LinkedTaskPane };
