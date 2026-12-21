import * as React from 'react';
import { resolveText } from '../shared/locale.js';
import { msg, usePluginLanguage } from '../shared/preferences.js';
import { h } from '../shared/react.js';
import { useRequestScope } from '../shared/request-scope.js';
import { css } from '../shared/styles.js';
import { clock } from './attempts.js';
import { SelectedTask } from './workflow.js';
import { submitCss } from './submit-styles.js';
import { validationStyles } from './validation-styles.js';
import { StarfieldView } from '../starfield/view.js';
import { attemptChallengeTitle, button, linkedTitle, stateOf, titleOf } from './submit-format.js';
import { useHistory } from './submit-history.js';
import { ScoringPane } from './submit-scorecard.js';
import { LinkedTaskPane, TaskPane, TaskRail } from './submit-task-view.js';

function SubmitPage({ active, account, accountName, authStatus, authRevision, platformBase, destination, resolution, destinationError, owners, taskSessions, archivedTasks, workspaces, archive, byId, projections, selected, select,
  showArchived, setShowArchived, nav, refInto, announcement, openError, openConversation, nativeTaskAddress, archiveError, store, useSessionAccess,
  refreshProjections, query, run, submission, submissionChanges, t: hostText, taskFeedback, diagnostics,
  validationFlow, openValidationController, onAnalyzeScore, onSelectSubmission, renderFactorySlot,
  workspaceTasks, controllerSelection, handoff, requestTask, onHandoffChallenge, onOpenController, onBrowseCatalog }) {
  usePluginLanguage();
  const t = resolveText(hostText);
  const [tab, setTab] = React.useState({});
  const failed = Boolean(destinationError);
  const pending = resolution?.kind === 'pending';
  const linkedTask = resolution?.kind === 'linked' ? resolution.link : undefined;
  const arrived = destination && (tab.destination !== destination || tab.failed !== failed
    || (destination.attempt && tab.pending && !pending && tab.view === 'tasks'));
  const keepScoreView = tab.destination === destination && tab.view === 'scores';
  const view = arrived ? (destination.attempt && ((!failed && !pending) || keepScoreView) ? 'scores' : 'tasks')
    : !destination && !tab.manual ? taskSessions.length || archivedTasks.length ? 'tasks' : 'scores' : tab.view ?? 'tasks';
  const setView = (view, manual = tab.manual) => setTab({ view, destination, failed, pending, manual });
  const [picked, setPicked] = React.useState(null);
  const [requestedReview, setRequestedReview] = React.useState(null);
  const [comparison, setComparison] = React.useState({});
  const [filtersByAccount, setFilters] = React.useState({});
  const scoreHeading = React.useRef(null);
  const scoresTab = React.useRef(null);
  const destinationAlert = React.useRef(null);
  const [projectionAlert, setProjectionAlert] = React.useState(null);
  const destinationFocus = React.useRef({});
  const requestedTaskFocus = React.useRef(null);
  const verified = account != null && authStatus === 'authenticated';
  const accountScope = useRequestScope([account, authStatus, authRevision, platformBase, query]);
  const lastScoreAccount = React.useRef();
  const scoreAccount = authStatus === 'checking' ? lastScoreAccount.current : verified ? String(account) : undefined;
  React.useLayoutEffect(() => { lastScoreAccount.current = scoreAccount; }, [scoreAccount]);
  const selectionScope = React.useMemo(() => ({ account: scoreAccount, platformBase, query }), [scoreAccount, platformBase, query]);
  const pickScore = (attempt) => {
    if (!attempt) { setPicked(null); return; }
    const { id, challengeId, baseUrl } = attempt;
    setPicked({ selectionScope, accountScope, target: { id, challengeId, baseUrl }, attempt });
  };
  const currentPick = picked?.selectionScope === selectionScope ? picked : undefined;
  const pickedAttempt = currentPick?.accountScope === accountScope ? currentPick.attempt : currentPick?.target;
  React.useLayoutEffect(() => {
    const focused = typeof document === 'undefined' ? null : document.activeElement;
    if (destinationFocus.current.destination !== destination) {
      destinationFocus.current = { destination, source: focused };
    }
    const focus = destinationFocus.current;
    if (!destination || focus.done) return;
    if (!active || (focused && focused !== document.body && focused !== focus.source && focused !== focus.last)) {
      focus.done = true;
      return;
    }
    let target;
    if (failed) target = destinationAlert.current;
    else if (pending) target = projectionAlert?.isConnected ? projectionAlert : null;
    else target = view === 'scores' ? scoreHeading.current : nav.heading;
    if (target && target !== focus.last) {
      focus.last = target;
      target.focus();
    }
    if (target && !failed && !pending) focus.done = true;
    if (focus.done || typeof document === 'undefined') return;
    const preserveUserFocus = (event) => {
      if (event.target !== document.body && event.target !== focus.source && event.target !== focus.last) focus.done = true;
    };
    document.addEventListener?.('focusin', preserveUserFocus, true);
    return () => document.removeEventListener?.('focusin', preserveUserFocus, true);
  });
  React.useLayoutEffect(() => {
    if (!arrived) return;
    setView(view, true);
    setRequestedReview(destination.validationId ? { scope: validationFlow?.scope, id: destination.validationId } : null);
    pickScore(failed || pending || !verified ? undefined : destination.attempt);
    setComparison({ scope: accountScope, keys: [] });
    setFilters({ scope: accountScope, challenge: destination.challengeId });
  }, [destination, arrived, failed, pending, active, view]);
  const scoreActive = active && view === 'scores' && !pending && verified;
  const taskActive = active && view === 'tasks';
  React.useLayoutEffect(() => {
    if (!taskActive || requestedTaskFocus.current !== selected || !nav.heading?.isConnected) return;
    requestedTaskFocus.current = null;
    nav.heading.focus();
  });
  const viewScope = useRequestScope([active, accountScope, view, selected, destination, resolution?.kind]);
  const feedback = taskFeedback?.(viewScope) ?? { announcement, openError, archiveError, archiveBusy: archive?.busy };
  const history = useHistory(query, scoreActive, { account, authRevision, platformBase }, 6);
  const session = byId[selected];
  const reviewRoute = arrived ? { id: destination.validationId, scope: validationFlow?.scope } : requestedReview;
  const sameReviewScope = reviewRoute?.scope === validationFlow?.scope;
  const reviewId = reviewRoute?.id;
  const reviewed = reviewId && sameReviewScope && validationFlow?.entries.find((entry) => entry.id === reviewId
    && entry.taskId === session?.id && entry.status === 'completed' && entry.result);
  const projection = projections?.[selected];
  const state = projection?.state === 'ready' ? projection.values?.playgroundTask || {} : stateOf(session) || {};
  const native = Boolean(session?.parentId);
  const nativeVerified = nativeTaskAddress?.mode === 'continuable' && nativeTaskAddress.childSessionId === session?.id
    && nativeTaskAddress.parentSessionId === reviewed?.controllerId && session.parentId === reviewed?.controllerId;
  const evaluationReview = reviewed && state.task?.mode !== 'author' && state.task?.challengeId === reviewed.challengeId
    && (!state.task.baseUrl || state.task.baseUrl === platformBase) && (!native || nativeVerified)
    ? { id: reviewed.id, taskId: reviewed.taskId, taskLabel: reviewed.taskLabel,
      artifact: reviewed.result.artifact, completedAt: reviewed.completedAt } : undefined;
  const archived = archivedTasks.some(({ id }) => id === selected);
  const { challenge: activeChallenge = '', status: activeStatus = '' } = filtersByAccount.scope === accountScope ? filtersByAccount : {};
  const tasks = [...taskSessions, ...archivedTasks].map((task) => projections?.[task.id]?.state === 'ready'
    ? { ...task, projectionValues: projections[task.id].values } : task);
  const workspaceOf = (item, task) => workspaces?.find((workspace) => (item.workspaceId && workspace.workspaceId === item.workspaceId)
    || workspace.sessionIds?.includes(item.id) || ((item.cwd || task?.cwd) && workspace.path === (item.cwd || task?.cwd)));
  const workspaceId = session?.workspaceId ?? (session && workspaceOf(session, state.task)?.workspaceId);
  // This scope outlives the task pane when the user opens scores or leaves Submit.
  const authorizationScope = useRequestScope([session?.id, workspaceId, account, platformBase, archived, destination, resolution?.kind,
    projection?.state, projection?.values?.workingDirectory || session?.cwd, state.task?.challengeId, state.task?.baseUrl,
    state.task?.mode, state.task?.cwd, state.submission?.requestId, state.submission?.status,
    run, submission]);
  const completionScope = useRequestScope([account, platformBase, submission]);
  const openScore = (attempt) => {
    if (!taskActive || !verified || !viewScope.isCurrent()) return;
    onSelectSubmission?.();
    pickScore(attempt); setComparison({ scope: accountScope, keys: [] }); setFilters({}); setView('scores');
  };
  const openTask = (id, validationId) => {
    if (scoreActive && viewScope.isCurrent()) {
      onSelectSubmission?.();
      requestedTaskFocus.current = id;
      setRequestedReview({ scope: validationFlow?.scope, id: validationId });
      select(id);
      setView('tasks');
    }
  };
  const selectTask = (id) => {
    if (!taskActive || !viewScope.isCurrent()) return;
    onSelectSubmission?.();
    setRequestedReview(null);
    select(id);
  };
  const toggleArchiveList = (next) => { if (taskActive && viewScope.isCurrent()) setShowArchived(next); };
  const taskArchive = archive && { ...archive, busy: feedback.archiveBusy, change: (id, next, options) => {
    if (taskActive && viewScope.isCurrent()) return archive.change(id, next, { ...options, owner: viewScope });
  } };
  const openTaskConversation = (id) => {
    if (taskActive && viewScope.isCurrent()) return openConversation(id, viewScope);
  };
  const pane = (data) => h(TaskPane, { ...data, session, archived, archive: taskArchive, archiveError: feedback.archiveError, openConversation: openTaskConversation, openError: feedback.openError, workspaceOf, nav,
    platformBase, history: { query, account, authStatus, authRevision, active: taskActive, tasks, attempts: store.attempts, owners, openScore } });
  let taskContent;
  if (pending) {
    taskContent = resolution.readProjection && session && useSessionAccess && refreshProjections
      ? h(SelectedTask, { key: session.id, session, projection, useSessionAccess, refreshProjections, account, activeView: taskActive, projectionAlertRef: setProjectionAlert })
      : h('p', { role: 'status', className: 'pg-note' }, msg('正在读取任务状态…', 'Loading task status…'));
  } else if (reviewId && (failed || !evaluationReview || linkedTask || archived || projection?.state !== 'ready')) {
    taskContent = h('section', { className: 'pg-submit-task-detail' },
      h('div', { className: 'pg-submit-task-inner' },
        h('h1', { tabIndex: -1, ref: (node) => { nav.heading = node; } }, msg('提交评测核对', 'Evaluation submission review')),
        h('p', { role: 'status', className: 'pg-note' }, sameReviewScope
          ? msg('暂时读不到这份验证记录或原任务。请核对后再提交评测。', 'The validation record or original task is unavailable. Review it before submitting.')
          : msg('账号或工作区已变化。请从评分页重新打开要核对的验证记录。', 'The account or workspace changed. Reopen the validation record from its score.')),
        h('div', { className: 'pg-actions' },
          sameReviewScope && validationFlow?.enabled
            ? button(msg('重新读取验证记录', 'Reload validation record'), () => {
              if (!taskActive || !viewScope.isCurrent()) return;
              if (session && projection?.state !== 'ready') void refreshProjections?.(session.id).catch(() => {});
              void validationFlow.update({ action: 'list' });
            }, { disabled: Boolean(validationFlow.operation?.pending) }) : null,
          button(msg('返回提交记录', 'Back to submission history'), () => {
            if (!taskActive || !viewScope.isCurrent()) return;
            setRequestedReview(null);
            scoresTab.current?.focus();
            setView('scores');
          }))));
  } else if (linkedTask) {
    taskContent = h(LinkedTaskPane, { key: JSON.stringify([selected, account, linkedTask.challenge.id, linkedTask.challenge.baseUrl]), session,
      link: linkedTask, openConversation: openTaskConversation, openError: feedback.openError, query, account, authStatus, authRevision, active: taskActive, nav, onSelectSubmission });
  } else if (session && (archived || projection?.state !== 'ready')) {
    taskContent = h(React.Fragment, null, pane({ state, request: state.submission }),
      !archived ? h(SelectedTask, { key: session.id, session, projection, useSessionAccess, refreshProjections, attempts: store.attempts, run, submission, submissionChanges, t, account, platformBase, workspaceId, authorizationScope, completionScope, activeView: taskActive }) : null);
  } else if (session) {
    taskContent = h(SelectedTask, { key: session.id, session, projection, useSessionAccess, refreshProjections, attempts: store.attempts, run, submission, submissionChanges, t, account, platformBase, workspaceId, authorizationScope, completionScope, activeView: taskActive,
      inline: true, renderInline: pane, diagnostics, evaluationReview,
      openEvaluationChat: native && evaluationReview ? () => openTaskConversation(session.id) : undefined,
      suppressError: Boolean(feedback.openError) });
  } else if (!failed) {
    taskContent = h('p', { className: 'pg-note pg-submit-empty', tabIndex: -1, ref: (node) => { nav.heading = node; } },
      taskSessions.length ? msg('请选择参赛任务。', 'Select a participation task.') : msg('暂无参赛任务。', 'No participation tasks yet.'));
  }
  const taskPane = h('div', { className: 'pg-submit-task-grid', 'data-linked-history': linkedTask ? true : undefined },
    h(TaskRail, { taskSessions, archivedTasks, showArchived, setShowArchived: toggleArchiveList, archive: linkedTask || pending ? undefined : taskArchive,
      selected, select: selectTask, attempts: store.attempts, workspaceOf, nav, refInto, linkedTitle: linkedTask && linkedTitle(session, linkedTask) }),
    taskContent);
  const challengeOptions = history.challengeTitles
    ? history.challengeTitles.map(([id, entry]) => [id, msg(entry?.titleZh || entry?.title, entry?.title || entry?.titleZh)])
    : history.challenges || [...new Map((history.items || []).map((item) => [item.challengeId, attemptChallengeTitle(item)])).entries()];
  const filters = view === 'scores' && verified ? h('div', { className: 'pg-submit-filters' },
    h('label', null, msg('赛题', 'Challenge'), h('select', { value: activeChallenge, onChange: (event) => { if (scoreActive && viewScope.isCurrent()) setFilters({ scope: accountScope, challenge: event.target.value, status: activeStatus }); } },
      h('option', { value: '' }, msg('全部赛题', 'All challenges')),
      ...challengeOptions.map(([id, title]) => h('option', { key: id, value: id }, title || id)))),
    h('label', null, msg('状态', 'Status'), h('select', { value: activeStatus, onChange: (event) => { if (scoreActive && viewScope.isCurrent()) setFilters({ scope: accountScope, challenge: activeChallenge, status: event.target.value }); } },
      ...[['', msg('全部', 'All')], ['final', msg('评分完成', 'Scored')], ['evaluating', msg('评测中', 'Evaluating')], ['missing', msg('未收到评测包', 'Bundle missing')],
        ['failed', msg('未通过', 'Failed')], ['created', msg('上传未确认', 'Upload unconfirmed')], ['attention', msg('待处理', 'Needs attention')],
        ['other', msg('其他', 'Other')]].map(([value, label]) => h('option', { key: value, value }, label)))),
    h('button', {
      type: 'button',
      className: 'pg-button pg-submit-refresh',
      disabled: Boolean(history.busy || !scoreActive),
      title: history.loadedAt
        ? msg(`更新于 ${clock(history.loadedAt)}，点击刷新最新提交与赛题`, `Updated at ${clock(history.loadedAt)}. Click to refresh submissions and challenges`)
        : msg('刷新提交记录与赛题列表', 'Refresh submissions and challenges'),
      onClick: () => { if (scoreActive && viewScope.isCurrent()) void history.reload(); },
    }, h('svg', { width: 14, height: 14, viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true },
      h('path', { d: 'M13 8a5 5 0 1 1-1.46-3.54M13 2.5v2.75h-2.75' })),
      history.busy ? msg('刷新中…', 'Refreshing…') : msg('刷新', 'Refresh'))) : null;
  const derivedWorkspaceTasks = React.useMemo(() => {
    if (Array.isArray(workspaceTasks) && workspaceTasks.length) return workspaceTasks;
    return (taskSessions ?? []).map((item) => {
      const task = stateOf(item)?.task;
      if (!task?.challengeId) return null;
      return {
        childId: item.id,
        state: item.running ? 'running' : 'ended',
        challenge: {
          id: String(task.challengeId),
          title: task.title || titleOf(item, task),
          baseUrl: task.baseUrl || platformBase,
        },
      };
    }).filter(Boolean);
  }, [workspaceTasks, taskSessions, platformBase]);
  const openStarfieldSubmissions = (challengeId, attempt) => {
    if (!active || !viewScope.isCurrent()) return;
    onSelectSubmission?.();
    if (attempt) pickScore(attempt);
    setFilters({ scope: accountScope, challenge: challengeId || '', status: '' });
    setView('scores', true);
  };
  return h('main', { className: 'pg-workbench pg-submit-page', 'data-view': view, 'aria-label': msg('Playground 提交', 'Playground submissions') },
    h('style', null, css + submitCss + validationStyles),
    h('p', { className: 'pg-sr-only', role: 'status', 'aria-live': 'polite' }, feedback.announcement),
    h('header', { className: 'pg-submit-bar' },
      h('div', { role: 'group', 'aria-label': msg('提交视图', 'Submission view'), className: 'pg-submit-tabs' },
        button(h(React.Fragment, null, msg('参赛任务', 'Participation tasks'), h('small', null, taskSessions.length)), () => { if (active && viewScope.isCurrent()) setView('tasks', true); }, { 'aria-pressed': view === 'tasks' }),
        button(msg('提交记录与评分', 'Submissions and scores'), () => { if (active && viewScope.isCurrent()) setView('scores', true); }, { ref: scoresTab, 'aria-pressed': view === 'scores' }),
        button(msg('参赛星海', 'Starfield'), () => { if (active && viewScope.isCurrent()) setView('starfield', true); }, { 'aria-pressed': view === 'starfield', 'data-submit-tab': 'starfield' })),
      (verified && accountName) || store.refreshedAt ? h('span', { className: 'pg-submit-kicker pg-submit-account' },
        [verified && accountName ? msg(`当前账号 ${accountName}`, `Account ${accountName}`) : '', store.refreshedAt ? msg(`状态更新于 ${clock(store.refreshedAt)}`, `Updated at ${clock(store.refreshedAt)}`) : ''].filter(Boolean).join(' · ')) : null,
      filters),
    destinationError && (!destination?.validationId || view === 'tasks')
      ? h('p', { role: 'alert', className: 'pg-error', tabIndex: -1, ref: destinationAlert }, destinationError) : null,
    view === 'starfield' ? h(StarfieldView, {
      active: active && view === 'starfield',
      query,
      account,
      authStatus,
      authRevision,
      platformBase,
      historyItems: history.items,
      workspaceTasks: derivedWorkspaceTasks,
      controllerSelection,
      renderFactorySlot,
      handoff,
      requestTask,
      onOpenSubmissions: openStarfieldSubmissions,
      onHandoffChallenge,
      onOpenController,
      onBrowseCatalog,
    }) : view === 'tasks' ? taskPane : !verified ? h('p', { className: 'pg-note', role: 'status' },
      authStatus === 'checking' ? msg('正在核对当前账号…', 'Checking the current account…')
        : authStatus === 'unauthenticated' ? msg('登录后可查看提交历史。', 'Sign in to view submissions.')
          : msg('暂时无法确认账号，请在连接设置中重新检测。', 'Could not verify the account. Check sign-in again in Connection settings.'))
      : h(ScoringPane, { key: JSON.stringify([account, authRevision]), account, history, challenge: activeChallenge, status: activeStatus, query, attempts: store.attempts, tasks, owners, active: scoreActive,
      openTask, validationFlow, openValidationController, onAnalyzeScore, onSelectSubmission, renderFactorySlot, headingRef: scoreHeading, picked: arrived && !failed && !pending ? destination.attempt : pickedAttempt,
      setPicked: pickScore,
      compare: !arrived && comparison.scope === accountScope ? comparison.keys : [], setCompare: (change) =>
        setComparison((previous) => ({ scope: accountScope, keys: typeof change === 'function' ? change(previous.scope === accountScope ? previous.keys : []) : change })) }));
}

export { SubmitPage };
