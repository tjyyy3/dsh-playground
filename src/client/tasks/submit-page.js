import * as React from 'react';
import { attemptScore, compareAttemptRevisions, keepsWorkerProgress, parsePlatformTime, platformReceivedBundle, submissionNeedsAttention } from '../../../lib/task/evidence.js';
import { msg } from '../shared/preferences.js';
import { h } from '../shared/react.js';
import { useRequestScope } from '../shared/request-scope.js';
import { css } from '../shared/styles.js';
import { safeMessage } from '../shared/errors.js';
import { attemptKey, clock, receiptAttemptId, submissionCountsLine, submissionLimitsOf, taskAttemptScope, taskBundleMissingIds, withHistoryAttempt, withLatestAttempt } from './attempts.js';
import { ArchivedTaskRow, TaskArchiveControl } from './list.js';
import { SelectedTask } from './workflow.js';
import { uniqueAttemptOwner, compareFinalScores, lifecycle, scoreDimensions, sortSubmissionRows, submissionStatus, submissionTotals } from './submit-evidence.js';
import { submitCss } from './submit-styles.js';
import { ValidationContent, ValidationPanel } from './validation.js';
import { validationActions } from './validation-state.js';
import { validationStyles } from './validation-styles.js';

const stages = () => [
  msg('任务创建', 'Task created'), msg('Agent 执行', 'Agent execution'), msg('请求提交', 'Request submission'),
  msg('取得编号', 'Submission ID'), msg('平台评测', 'Platform evaluation'), msg('最终结果', 'Final result'),
];
const sources = () => ({ agent: msg('Agent 报告', 'Agent report'), host: msg('宿主记录', 'Host record'), platform: msg('平台回执', 'Platform receipt') });
const briefTime = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Shanghai', month: 'numeric', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const displayTime = (value) => {
  const time = parsePlatformTime(value);
  return Number.isFinite(time) ? briefTime.format(time).replace('/', '.').replace(', ', ' ') : '—';
};
const titleOf = (session, task) => task?.title || session?.displayTitle?.replace(/^Playground · /, '') || msg('Playground 任务', 'Playground task');
const scoreText = (score) => Number.isFinite(score) ? Number.isInteger(score) ? score.toFixed(1) : String(score) : '—';
const stateOf = (session) => session?.projectionValues?.playgroundTask;
const rowKey = ({ id, challengeId, baseUrl }) => JSON.stringify([challengeId, id, baseUrl]);
const button = (label, onClick, props) => h('button', { type: 'button', className: 'pg-button', onClick, ...props }, label);
const historyContext = () => msg('当前账号 · 包括在终端或其他工具中完成的提交', 'Current account · Includes submissions made in the terminal and other tools');
const description = () => msg('按时间从新到旧 · 包括在终端和其他工具中完成的提交', 'Newest first · Includes submissions made in the terminal and other tools');

function useHistory(query, active, context, limit) {
  const { account, challengeId, baseUrl, platformBase, stamp, sessionId } = context;
  const scope = useRequestScope([query, active, account, sessionId, challengeId, baseUrl, platformBase, stamp, limit]);
  const [data, setData] = React.useState({});
  const current = data.scope === scope ? data : {};
  const load = async (cursor) => {
    if (!query || !active) return;
    const read = scope.begin('history');
    if (!read) return;
    setData({ ...current, scope, busy: true, errorCode: undefined, error: '' });
    try {
      const result = await query({ action: 'my_attempts', limit, ...(challengeId ? { challengeId } : { allChallenges: true }),
        ...(account != null && challengeId ? { expectedAccountId: String(account) } : {}), ...(baseUrl ? { baseUrl } : {}), ...(cursor ? { cursor } : {}) }, read.signal);
      if (!read.isCurrent()) return;
      const errorCode = result?.error?.code;
      if (errorCode === 'platform_changed') {
        setData({ scope, busy: false, errorCode, error: msg('任务平台已更改，请在连接设置中核对平台。', 'The task platform changed. Check the platform in Connection settings.') });
        return;
      }
      if (errorCode === 'account_changed' || errorCode === 'authentication_required') {
        const error = errorCode === 'authentication_required' ? msg('登录后可查看提交历史。', 'Sign in to view submissions.')
          : msg('账号已更改，请在连接设置中重新检测。', 'The account changed. Check sign-in again in Connection settings.');
        setData({ scope, busy: false, errorCode, error });
        return;
      }
      if (!Array.isArray(result?.items) || result?.ok === false) throw new Error(safeMessage(result?.error?.message));
      const byKey = new Map((cursor ? current.items : []).map((item) => [rowKey(item), item]));
      for (const item of result.items) {
        if (!item || !Number.isSafeInteger(item.id)) continue;
        if (challengeId && String(item.challengeId) !== challengeId) continue;
        if (baseUrl && ((result.baseUrl && result.baseUrl !== baseUrl) || (item.baseUrl && item.baseUrl !== baseUrl))) continue;
        const attempt = { ...item, baseUrl: item.baseUrl ?? result.baseUrl };
        const previous = byKey.get(rowKey(attempt));
        if (!previous || !olderDetail(previous, attempt)) byKey.set(rowKey(attempt), attempt);
      }
      setData({ scope, items: [...byKey.values()].sort(sortSubmissionRows), nextCursor: result.nextCursor, busy: false,
        counts: result.submissionCounts, scoringTotals: result.scoringTotals, challenges: result.challenges, partial: result.partial });
    } catch (failure) {
      if (read.isCurrent()) setData({ ...current, scope, busy: false, errorCode: undefined, error: failure?.message || msg('提交历史读取失败。', 'Could not load submission history.') });
    } finally { read.finish(); }
  };
  React.useEffect(() => {
    void load();
    return () => scope.abort('history');
  }, [scope]);
  return { ...current, reload: () => load(), loadMore: () => current.nextCursor && load(current.nextCursor), isCurrent: scope.isCurrent };
}

function observationOf(attempt) {
  const { scoring, scoreIsFinal, finalScore, referenceScore } = attemptScore(attempt);
  return JSON.stringify([attempt.updatedAt, attempt.scoringQueue?.workerReceivedAt ?? attempt.lastWorkerReceivedAt,
    attempt.status, attempt.bundleStatus, attempt.bundleNotReceived, attempt.submissionState, scoring.state, scoring.workerStatus,
    scoreIsFinal, finalScore, referenceScore, attempt.scorecard, attempt.scorecardTruncated]);
}

function olderDetail(summary, detail) {
  const order = compareAttemptRevisions(summary, detail);
  if (order) return order < 0;
  const before = attemptScore(summary);
  const after = attemptScore(detail);
  if (before.scoreIsFinal || before.failed || summary.bundleNotReceived === true) {
    return !(after.scoreIsFinal || after.failed || detail.bundleNotReceived === true);
  }
  return !after.scoreIsFinal && !after.failed && detail.bundleNotReceived !== true && !keepsWorkerProgress(summary, detail);
}

function relatedRow(item, tasks, attempts, owners, sessionId) {
  const owner = uniqueAttemptOwner(owners, item);
  const session = !sessionId || owner === sessionId ? tasks.find((task) => task.id === owner) : undefined;
  const state = stateOf(session);
  const receipt = withLatestAttempt(state, attempts, session?.id);
  const latest = receiptAttemptId(receipt) === item.id;
  const scope = state ? taskAttemptScope(state) : undefined;
  const observed = latest ? receipt : scope && attempts?.[attemptKey(scope, item.id)]?.attempt;
  const row = withHistoryAttempt(item, observed, { latest, closed: state?.bundleClosedIds?.includes(item.id) });
  const attempt = { ...row, submissionState: row.submissionState ?? observed?.submissionState,
    identity: row.identity ?? observed?.identity, scorecard: row.scorecard, scorecardTruncated: row.scorecardTruncated };
  if (observed && !olderDetail(attempt, observed)) {
    attempt.scorecard ??= observed.scorecard;
    attempt.scorecardTruncated ??= observed.scorecardTruncated;
  }
  return { attempt, observation: observationOf(attempt), session, bundleMissing: taskBundleMissingIds(state).includes(item.id) };
}

function relationOf(row) {
  const identity = row.attempt.identity === 'agent' || row.attempt.authorIsAgent ? msg('Agent 账号', 'Agent account')
    : row.attempt.identity === 'self' ? msg('本人', 'My account') : msg('身份未知', 'Identity unknown');
  return row.session ? `${identity} · ${msg('本对话', 'Task chat')}` : identity;
}

function statusBadge(row) {
  const { tone, shape, label } = submissionStatus(row.attempt, row.bundleMissing);
  return h('span', { className: 'pg-badge pg-submit-status', 'data-tone': tone, 'data-shape': shape }, label);
}

function Lifecycle({ session, state, request }) {
  const steps = lifecycle(session, state, request, state.receipt);
  const labels = stages();
  const evidence = sources();
  return h('section', { className: 'pg-submit-lifecycle', 'aria-label': msg('提交进度', 'Submission progress') },
    h('header', null, h('span', { className: 'pg-submit-kicker' }, 'LIFECYCLE'),
      h('div', null, ...Object.entries(evidence).map(([key, label]) => h('span', { key, 'data-source': key }, label)))),
    h('ol', null, ...steps.map((step, index) => h('li', { key: labels[index], 'data-stage': step.current ? 'current' : step.reached ? 'done' : 'pending' },
      h('div', { className: 'pg-submit-node', 'aria-hidden': true }, h('span', null, step.current ? '!' : step.reached ? '✓' : String(index + 1).padStart(2, '0'))),
      h('strong', null, labels[index]),
      h('time', null, step.reached ? displayTime(step.time) : '—'),
      h('small', { 'data-source': step.reached ? step.source : undefined }, step.current && request?.status === 'awaiting_user'
        ? msg('等待配额答复', 'Waiting for quota decision') : step.reached ? evidence[step.source] : index === 3 && steps[2].reached ? msg('尚未创建', 'Not created') : '—')))));
}

function HistoryNotice({ history }) {
  return h(React.Fragment, null,
    history.error ? h('p', { className: 'pg-error', role: 'alert' }, history.error, history.errorCode === 'platform_changed' ? null : button(msg('重试', 'Retry'), history.reload)) : null,
    history.partial ? h('p', { className: 'pg-note', role: 'status' }, msg('平台记录不完整，仅显示可核实的提交。', 'Platform history is incomplete. Showing verified submissions.')) : null,
    history.busy && !history.items ? h('p', { className: 'pg-note', role: 'status' }, msg('正在读取提交历史…', 'Loading submission history…')) : null,
    history.items?.length === 0 ? h('p', { className: 'pg-note' }, msg('暂无提交记录。', 'No submissions yet.')) : null);
}

function TaskHistory({ history, attemptId, sessionId, active, tasks, attempts, owners, openScore }) {
  const pick = (attempt) => { if (active && history.isCurrent()) openScore(attempt); };
  const rows = (history.items || []).map((item) => relatedRow(item, tasks, attempts, owners, sessionId));
  const recent = rows.find(({ attempt }) => attempt.id === attemptId) || rows[0];
  return h('section', { className: 'pg-submit-task-history', 'aria-label': msg('本题提交历史', 'Challenge submission history') },
    h('header', null, h('h2', null, msg('本题提交历史', 'Challenge submission history')), h('small', null, historyContext()),
      recent ? button(msg('查看评分详情', 'View score details'), () => pick(recent.attempt), { className: 'pg-submit-link' }) : null),
    h(HistoryNotice, { history }),
    ...rows.map((row) => h('div', { key: rowKey(row.attempt), className: 'pg-submit-history-row' },
      button(`#${row.attempt.id}`, () => pick(row.attempt), { className: 'pg-submit-link' }),
      statusBadge(row), h('span', null, relationOf(row)), h('time', null, displayTime(row.attempt.createdAt)),
      h('strong', null, scoreText(attemptScore(row.attempt).finalScore)))),
    history.nextCursor ? button(msg('加载更多', 'Load more'), history.loadMore, { disabled: history.busy }) : null);
}

const linkedTitle = (session, link) => link.label || titleOf(session);
const readOnlyLabel = () => msg('只读提交历史', 'Read-only submission history');

function TaskRail({ taskSessions, archivedTasks, showArchived, setShowArchived, archive, selected, select, attempts, workspaceOf, nav, refInto, linkedTitle }) {
  return h('nav', { className: 'pg-submit-rail', 'aria-label': msg('参赛任务', 'Participation tasks') },
    linkedTitle ? h('div', { className: 'pg-submit-task', 'aria-current': 'true' },
      h('strong', null, linkedTitle), h('small', null, readOnlyLabel())) : null,
    ...taskSessions.map((session) => {
      const state = stateOf(session);
      const receipt = withLatestAttempt(state, attempts, session.id);
      const steps = lifecycle(session, state, state?.submission, receipt);
      const status = submissionStatus(receipt);
      const [label, tone] = steps[2].current && state.submission?.status === 'awaiting_user' ? [msg('等待配额答复', 'Waiting for quota decision'), 'warning']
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

function TaskPane({ session, archive, archiveError, openConversation, openError, workspaceOf, state, request, controls, showSubmissionCounts, permissions, error, allowed, history: historyOptions, platformBase, nav, archived }) {
  const task = state.task;
  const scope = taskAttemptScope(state);
  const { query, account, authStatus, active } = historyOptions;
  const conflict = scope.conflict || (scope.baseUrl && platformBase && scope.baseUrl !== platformBase);
  const verified = account != null && authStatus === 'authenticated';
  const history = useHistory(query, active && verified && Boolean(scope.challengeId) && !conflict,
    { account, platformBase, challengeId: scope.challengeId, baseUrl: scope.baseUrl || platformBase, sessionId: session.id,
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
  return h(React.Fragment, null,
    h('article', { className: 'pg-submit-task-detail' },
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
        h(TaskHistory, { ...historyOptions, history, sessionId: session.id, attemptId: receiptAttemptId(state.receipt) }))),
    permissions || h('aside', { className: 'pg-submit-access', 'aria-label': msg('外部材料权限', 'External material permissions') },
      h('h2', null, msg('外部材料权限', 'External material permissions')),
      h('p', null, msg('暂无可显示的材料权限。', 'No material permissions available.'))));
}

function LinkedTaskPane({ session, link, openConversation, openError, query, account, authStatus, active, nav, onSelectSubmission }) {
  const [picked, setPicked] = React.useState(null);
  const { id: challengeId, baseUrl, title, titleZh } = link.challenge;
  const history = useHistory(query, active && authStatus === 'authenticated' && account != null,
    { account, platformBase: baseUrl, challengeId, baseUrl, sessionId: session.id }, 20);
  return h('article', { className: 'pg-submit-task-detail' },
    h('div', { className: 'pg-submit-task-inner' },
      h('header', { className: 'pg-submit-task-header' },
        h('div', null, h('small', { className: 'pg-submit-kicker' }, readOnlyLabel()),
          h('h1', { tabIndex: -1, ref: (node) => { nav.heading = node; } }, linkedTitle(session, link)),
          h('p', null, msg(titleZh || title, title || titleZh) || challengeId)),
        button(msg('打开任务对话', 'Open task chat'), () => openConversation(session.id))),
      openError ? h('p', { className: 'pg-error', role: 'alert' }, openError) : null,
      h(TaskHistory, { history, active, tasks: [], openScore: (attempt) => { onSelectSubmission?.(); setPicked(attempt); } }),
      picked ? h(Scorecard, { row: relatedRow(picked, []), query, active, onRefresh: setPicked }) : null));
}

function Scorecard({ row, comparison, query, account, active, openTask, onRefresh, headingRef, validationFlow, openValidationController, openEarlier, renderFactorySlot }) {
  const attempt = row.attempt;
  const scope = useRequestScope([rowKey(attempt), row.observation, active, query, row.session?.id, account, validationFlow?.scope]);
  const [detail, setDetail] = React.useState({});
  const [preview, setPreview] = React.useState({});
  const [openedPreview, setOpenedPreview] = React.useState(null);
  const load = async (refresh = false) => {
    if (!query || !active) return;
    const read = scope.begin('detail');
    if (!read) return;
    setDetail((previous) => ({ scope, attempt: previous.scope === scope ? previous.attempt : undefined, busy: true }));
    try {
      const value = await query({ action: 'attempt', attemptId: attempt.id, challengeId: attempt.challengeId,
        ...(account != null ? { includeScoringDetails: true, expectedAccountId: String(account) } : {}),
        ...(!refresh && { sync: false }),
        ...(attempt.baseUrl ? { baseUrl: attempt.baseUrl } : {}) }, read.signal);
      if (!read.isCurrent()) return;
      if (value?.ok === false || Number(value?.id) !== attempt.id || String(value.challengeId) !== attempt.challengeId
        || (attempt.baseUrl && value.baseUrl && value.baseUrl !== attempt.baseUrl)) throw new Error();
      if (olderDetail(attempt, value)) {
        setDetail({ scope });
        return;
      }
      setDetail({ scope, attempt: value });
      if (refresh) onRefresh({ ...attempt, ...value, baseUrl: attempt.baseUrl });
    } catch {
      if (read.isCurrent()) setDetail({ scope, error: msg('评分详情读取失败。', 'Could not load score details.') });
    } finally { read.finish(); }
  };
  React.useEffect(() => {
    void load();
    return () => { scope.abort('detail'); scope.abort('preview'); };
  }, [scope]);
  const observed = detail.scope === scope && detail.attempt && !olderDetail(attempt, detail.attempt) ? detail.attempt : undefined;
  const value = observed ? { ...attempt, ...observed } : attempt;
  const compareAttempts = comparison?.map(({ attempt: candidate }) => rowKey(candidate) === rowKey(attempt) ? value : candidate);
  const delta = compareAttempts && compareFinalScores(...compareAttempts);
  const dimensions = scoreDimensions(value);
  const source = submissionStatus(value, row.bundleMissing);
  const missing = value.bundleNotReceived === true;
  const received = platformReceivedBundle(value);
  const status = value.status || value.scoringState ? source.label : '—';
  const finalScore = attemptScore(value).finalScore;
  const scoreMax = value.scoringState?.scoreMax;
  const scoringPlatformMatches = !attempt.baseUrl || attempt.baseUrl === validationFlow?.platformBase;
  const entry = scoringPlatformMatches
    ? validationFlow?.entries.find((item) => item.attemptId === attempt.id && item.challengeId === attempt.challengeId) : undefined;
  const currentPreview = preview.scope === scope ? preview : undefined;
  const context = currentPreview?.value?.context;
  const previewState = context && (context.score !== finalScore || (scoreMax != null && context.scoreMax !== scoreMax))
    ? { value: { kind: 'blocked', code: 'attempt_result_changed' } } : currentPreview;
  const canInspect = active && validationFlow?.enabled && scoringPlatformMatches && Number.isFinite(finalScore) && !entry?.handoff
    && typeof validationFlow.inspect === 'function';
  const needsAdmission = !entry || entry.retryPlanning;
  const inspectedHere = openedPreview?.scope === validationFlow?.scope && openedPreview?.key === rowKey(attempt);
  const readPreview = async () => {
    if (scope.pending('preview')) return;
    const read = scope.begin('preview');
    if (!read) return;
    setPreview({ scope, loading: true });
    try {
      const response = await validationFlow.inspect(attempt.id, read.signal);
      if (!read.isCurrent()) return;
      const inspected = response?.context;
      const result = response?.kind === 'blocked' || (response?.kind === 'preview' && inspected?.attemptId === attempt.id
        && inspected.challengeId === attempt.challengeId && /^[a-f0-9]{64}$/.test(response.previewDigest))
        ? response : { kind: 'blocked', code: 'validation_unavailable' };
      setPreview({ scope, value: result });
      return result;
    } catch {
      if (read.isCurrent()) setPreview({ scope, value: { kind: 'blocked', code: 'validation_unavailable' } });
    } finally { read.finish(); }
  };
  React.useEffect(() => {
    if (canInspect && (needsAdmission || inspectedHere) && !previewState) void readPreview();
  }, [scope, canInspect, needsAdmission, inspectedHere, previewState]);
  const previewRequest = canInspect ? () => {
    setOpenedPreview({ scope: validationFlow.scope, key: rowKey(attempt) });
    return readPreview();
  } : undefined;
  const start = canInspect && needsAdmission && previewState?.value?.kind === 'preview'
    ? async (constraint) => {
      const result = await validationFlow.update({ action: 'start', attemptId: attempt.id, constraint,
        previewDigest: previewState.value.previewDigest, ...(entry?.retryPlanning && { retryId: entry.id }) });
      if (result?.kind === 'blocked' && scope.isCurrent()) setPreview({ scope, value: result });
      return result;
    } : undefined;
  const unavailableReason = !entry && !start && (!Number.isFinite(finalScore)
    ? msg('只能为已出最终评分的提交拟验证计划。', 'A validation plan requires a published final score.')
    : canInspect ? undefined
      : account == null ? msg('登录 Playground 后可拟验证计划。', 'Sign in to Playground to draft a validation plan.')
      : !scoringPlatformMatches ? msg('请切换到这次提交所属的 Playground 平台。', 'Switch to the Playground platform that owns this submission.')
      : !validationFlow?.enabled ? msg('请选择原任务所在的工作区。', 'Choose the workspace that contains the original task.')
        : msg('请先核实这次提交对应的原任务。', 'Verify the original task for this submission before drafting a plan.'));
  const publishedAt = parsePlatformTime(observed?.createdAt);
  const verifiedScore = attemptScore(observed).finalScore;
  const prior = Number.isFinite(verifiedScore) && row.session && scoringPlatformMatches
    ? validationFlow?.entries.filter((item) => item.status === 'completed' && item.result && item.taskId === row.session.id
      && item.challengeId === attempt.challengeId && item.attemptId !== attempt.id
      && parsePlatformTime(item.sourceCreatedAt) < publishedAt && parsePlatformTime(item.completedAt) <= publishedAt)
      .sort((a, b) => parsePlatformTime(b.sourceCreatedAt) - parsePlatformTime(a.sourceCreatedAt))[0]
    : undefined;
  const feedback = observed?.scoringDetails;
  return h('aside', { className: 'pg-submit-scorecard', 'aria-label': msg('评分详情', 'Scorecard') },
    h('header', { className: 'pg-score-heading' }, h('div', null,
      h('h2', { tabIndex: headingRef ? -1 : undefined, ref: headingRef }, value.challengeTitle || attempt.challengeTitle || attempt.challengeId),
      h('p', null, `#${attempt.id} · ${status}`)),
      Number.isFinite(finalScore) ? h('div', { className: 'pg-score-total' },
        h('span', { className: 'pg-sr-only' }, msg('最终分数', 'Final score')),
        h('strong', null, scoreText(finalScore)), Number.isFinite(scoreMax) ? h('small', null, `/ ${scoreMax}`) : null) : null),
    compareAttempts ? h('div', { className: 'pg-submit-compared', 'aria-label': msg('对比选中的两次提交', 'Compare the two checked submissions') },
      h('span', null, `# ${compareAttempts[0].id}`), h('span', null, `# ${compareAttempts[1].id}`),
      h('strong', null, msg('总分', 'Total'), ' ', delta === undefined ? '—' : `${delta >= 0 ? '+' : ''}${Number(delta.toFixed(3))}`)) : null,
    dimensions.length ? h('ul', { className: 'pg-submit-dimensions', 'aria-label': msg('分维度评分', 'Score dimensions') },
      dimensions.map(([label, score]) => h('li', { key: label }, h('span', null, label),
        score >= 0 && score <= 1 ? h('meter', { min: 0, max: 1, value: score, 'aria-label': label }) : null, h('strong', null, score)))) : null,
    feedback && !feedback.redacted && (feedback.summary || feedback.info || feedback.milestones?.length || feedback.details?.length)
      ? h('section', { className: 'pg-validation-official' },
      h('h3', null, msg('平台评测反馈', 'Platform feedback')),
      feedback.summary ? h('p', null, feedback.summary) : null,
      feedback.info && feedback.info !== feedback.summary ? h('p', null, feedback.info) : null,
      feedback.milestones?.length || feedback.details?.length ? h('details', { className: 'pg-validation-details' },
        h('summary', null, msg('查看评分细目', 'View rubric details')),
        h('ul', { className: 'pg-validation-list' },
          feedback.milestones?.map(({ id, level, weightPct, reason }, index) => h('li', { key: `milestone-${index}` },
            [id, level, weightPct == null ? null : `${weightPct}%`, reason].filter(Boolean).join(' · '))),
          feedback.details?.map(({ label, value, score, note }, index) => h('li', { key: `rubric-${index}` },
            [label, value, score, note].filter((field) => field != null).join(' · '))))) : null) : null,
    prior ? h('section', { className: 'pg-validation-official' },
      h('h3', null, msg(`上次验证 · #${prior.attemptId}`, `Previous validation · #${prior.attemptId}`)),
      h('p', null, msg(`验证前分数 ${scoreText(prior.score)} · 本次分数 ${scoreText(verifiedScore)}`,
        `Score before validation ${scoreText(prior.score)} · This score ${scoreText(verifiedScore)}`)),
      h('p', { className: 'pg-note' }, msg('平台未提供各次评测时的满分，无法核实分数差值。',
        'The platform does not supply the scale at each evaluation. The score difference cannot be verified.')),
      h(ValidationContent, { text: prior.result.summary, renderFactorySlot }),
      prior.result.changes.length ? h('ul', { className: 'pg-validation-list' },
        prior.result.changes.map((text, index) => h('li', { key: index }, h(ValidationContent, { text, renderFactorySlot })))) : null,
      h(ValidationContent, { text: prior.result.outcome, renderFactorySlot }),
      openEarlier ? button(msg(`回看 #${prior.attemptId}`, `View #${prior.attemptId}`), () => openEarlier({
        id: prior.attemptId, challengeId: prior.challengeId, baseUrl: attempt.baseUrl, authorId: prior.authorId ?? account,
      })) : null) : null,
    validationFlow ? h(ValidationPanel, { key: rowKey(attempt), entry, start, previewState, previewRequest, unavailableReason,
      renderFactorySlot, ...validationActions(validationFlow, entry, attempt.id),
      openController: entry && openValidationController && (() => openValidationController(entry)),
      openSubmission: entry && row.session?.id === entry.taskId ? (() => openTask(entry.taskId, entry.id)) : undefined }) : null,
    h('details', { className: 'pg-validation-details pg-score-facts' },
      h('summary', null, msg('提交详情', 'Submission details')),
      h('dl', null, ...[
        [msg('评测包', 'Evaluation bundle'), missing ? msg('未收到', 'Missing') : received ? msg('已接收', 'Received') : '—'],
        [msg('提交者', 'Submitter'), value.authorName || relationOf(row)],
      ].map(([name, fact]) => h('div', { key: name }, h('dt', null, name), h('dd', null, fact))))),
    detail.scope === scope && detail.error ? h('p', { className: 'pg-error', role: 'alert' }, detail.error) : null,
    h('div', { className: 'pg-actions' },
      button(msg('刷新结果', 'Refresh result'), () => load(true), { disabled: detail.scope === scope && detail.busy }),
      row.session ? button(msg('打开参赛任务', 'Open participation task'), () => { if (active && scope.isCurrent()) openTask(row.session.id); }) : null));
}

function ScoringPane({ history, account, challenge, status, query, attempts, tasks, owners, openTask, active, picked, setPicked, compare, setCompare, headingRef, validationFlow, openValidationController, onSelectSubmission, renderFactorySlot }) {
  const scope = useRequestScope([account, query, active]);
  const [updates, setUpdates] = React.useState({});
  const focusScore = React.useRef(null);
  const observedRow = (item) => {
    const row = relatedRow(item, tasks, attempts, owners);
    const update = updates.scope === scope ? updates.items[rowKey(item)] : undefined;
    return update?.observation === row.observation ? { ...row, attempt: update.attempt } : row;
  };
  const loaded = history.items?.map(observedRow);
  const scoringTotals = history.scoringTotals && { ...history.scoringTotals };
  if (scoringTotals && loaded) {
    for (const [index, row] of loaded.entries()) {
      const previous = history.items[index];
      const before = submissionStatus(previous).key;
      const after = submissionStatus(row.attempt, row.bundleMissing).key;
      scoringTotals.final += Number(after === 'final') - Number(before === 'final');
      scoringTotals.attention += Number(submissionNeedsAttention(row.attempt, row.bundleMissing)) -
        Number(submissionNeedsAttention(previous));
    }
  }
  const totals = submissionTotals(loaded, { ...history, scoringTotals });
  const filtered = (loaded || []).filter((row) => (!challenge || row.attempt.challengeId === challenge)
    && (!status || (status === 'attention'
      ? submissionNeedsAttention(row.attempt, row.bundleMissing)
      : submissionStatus(row.attempt, row.bundleMissing).key === status)));
  const available = new Map((loaded || []).map((row) => [rowKey(row.attempt), row]));
  const selectedRows = compare.map((key) => available.get(key)).filter(Boolean);
  const requested = picked && (available.get(rowKey(picked)) || observedRow(picked));
  const focused = requested || filtered[0];
  const comparison = selectedRows.length === 2 ? selectedRows : undefined;
  const focusedKey = focused && rowKey(focused.attempt);
  React.useLayoutEffect(() => {
    if (focusScore.current !== focusedKey || !headingRef?.current) return;
    focusScore.current = null;
    headingRef.current.focus();
  }, [focusedKey, headingRef]);
  const table = useRequestScope([scope, challenge, status, JSON.stringify(filtered.map(({ attempt }) => rowKey(attempt)))]);
  const toggle = (key) => {
    if (!active || !table.isCurrent()) return;
    setCompare((previous) => previous.includes(key) ? previous.filter((item) => item !== key) : [...previous.slice(-1), key]);
  };
  const pick = (attempt, moveFocus = false) => {
    if (!active || !table.isCurrent()) return;
    onSelectSubmission?.();
    if (moveFocus) focusScore.current = rowKey(attempt);
    setPicked(attempt);
  };
  return h('div', { className: 'pg-submit-scoring' },
    h('dl', { className: 'pg-submit-totals' }, ...[
      [msg('累计提交', 'Total submissions'), totals.total, msg('当前账号 · 所有赛题', 'Current account · All challenges')],
      [msg('今天', 'Today'), totals.today, `${msg('北京时间', 'Beijing time')} ${totals.date ?? '—'}`],
      [msg('已出最终分', 'Final scores'), totals.final, msg('平台已确认的最终结果', 'Final results confirmed by the platform')],
      [msg('需处理', 'Needs attention'), totals.attention, msg('评测包未收到 · 上传未确认', 'Bundle missing · Upload unconfirmed')],
    ].map(([label, value, hint]) => h('div', { key: label }, h('dt', null, label), h('dd', null, value ?? '—'), h('small', null, hint)))),
    h('div', { className: 'pg-submit-scoring-grid' },
      h('section', { className: 'pg-submit-table-card', 'aria-label': msg('提交历史', 'Submission history') },
        h('header', null, h('h2', null, msg('提交历史', 'Submission history')), h('small', null, description()),
          loaded ? h('span', { className: 'pg-submit-kicker' }, msg(`已加载 ${loaded.length}`, `Loaded ${loaded.length}`), totals.total == null ? '' : ` / ${totals.total}`) : null),
        h(HistoryNotice, { history }),
        h('div', { className: 'pg-submit-table-scroll' }, h('table', null,
          h('thead', null, h('tr', null, ...[msg('对比', 'Compare'), msg('编号', 'ID'), msg('赛题', 'Challenge'), msg('状态', 'Status'),
            msg('关联', 'Link'), msg('时间', 'Time'), msg('分数', 'Score')].map((label) => h('th', { key: label, scope: 'col' }, label)))),
          h('tbody', null, ...filtered.map((row) => {
            const attempt = row.attempt;
            const key = rowKey(attempt);
            const scoring = attemptScore(attempt);
            const selected = focused && rowKey(focused.attempt) === key;
            return h('tr', { key, 'data-selected': selected,
              onClick: (event) => { if (!event.target.closest?.('button,input,a')) pick(attempt); } },
              h('td', null, h('input', { type: 'checkbox', checked: compare.includes(key), onChange: () => toggle(key),
                'aria-label': msg(`对比提交 #${attempt.id}`, `Compare submission #${attempt.id}`) })),
              h('td', null, button(`#${attempt.id}`, () => pick(attempt), { className: 'pg-submit-link', 'aria-pressed': selected })),
              h('td', null, attempt.challengeTitle || attempt.challengeId), h('td', null, statusBadge(row)),
              h('td', null, relationOf(row)), h('td', null, h('time', null, displayTime(attempt.createdAt))),
              h('td', { className: scoring.referenceScore !== undefined ? 'pg-submit-reference-score' : undefined },
                scoreText(scoring.finalScore ?? scoring.referenceScore)));
          })))),
        loaded?.length && !filtered.length ? h('p', { className: 'pg-note' }, msg('已加载记录中没有匹配的提交。', 'No matching submissions in the loaded history.')) : null,
        history.nextCursor ? h('footer', null, button(msg('加载更多', 'Load more'), history.loadMore, { disabled: history.busy })) : null),
      focused ? h(Scorecard, { row: focused, comparison, query, account, active, openTask, headingRef,
        validationFlow, openValidationController, openEarlier: (attempt) => pick(attempt, true), renderFactorySlot,
        onRefresh: (value) => {
          if (!scope.isCurrent()) return;
          setUpdates((previous) => ({ scope, items: { ...(previous.scope === scope ? previous.items : {}),
            [rowKey(value)]: { observation: focused.observation, attempt: value } } }));
        } }) : null));
}

export function SubmitPage({ active, account, accountName, authStatus, platformBase, destination, resolution, destinationError, owners, taskSessions, archivedTasks, workspaces, archive, byId, projections, selected, select,
  showArchived, setShowArchived, nav, refInto, announcement, openError, openConversation, nativeTaskAddress, archiveError, store, useSessionAccess,
  refreshProjections, query, run, submission, materials, materialChanges, submissionChanges, t, taskFeedback, diagnostics,
  validationFlow, openValidationController, onSelectSubmission, renderFactorySlot }) {
  const [tab, setTab] = React.useState({ view: 'tasks' });
  const failed = Boolean(destinationError);
  const pending = resolution?.kind === 'pending';
  const linkedTask = resolution?.kind === 'linked' ? resolution.link : undefined;
  const arrived = destination && (tab.destination !== destination || tab.failed !== failed || (destination.attempt && tab.pending !== pending));
  const view = arrived ? (!failed && !pending && destination.attempt ? 'scores' : 'tasks') : tab.view;
  const setView = (view) => setTab({ view, destination, failed, pending });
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
  const accountScope = useRequestScope([account, platformBase, query]);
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
    setView(view);
    setRequestedReview(destination.validationId ? { scope: validationFlow?.scope, id: destination.validationId } : null);
    setPicked({ scope: accountScope, attempt: failed || pending ? undefined : destination.attempt });
    setComparison({ scope: accountScope, keys: [] });
    setFilters({ scope: accountScope, challenge: destination.challengeId });
  }, [destination, arrived, failed, pending, active, view]);
  const scoreActive = active && view === 'scores' && !pending;
  const taskActive = active && view === 'tasks';
  React.useLayoutEffect(() => {
    if (!taskActive || requestedTaskFocus.current !== selected || !nav.heading?.isConnected) return;
    requestedTaskFocus.current = null;
    nav.heading.focus();
  });
  const viewScope = useRequestScope([active, account, view, selected, destination, resolution?.kind]);
  const feedback = taskFeedback?.(viewScope) ?? { announcement, openError, archiveError, archiveBusy: archive?.busy };
  const history = useHistory(query, scoreActive, { account }, 6);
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
    state.materialAccess?.requestId, state.materialAccess?.operation, run, submission, materials]);
  const completionScope = useRequestScope([account, platformBase, submission]);
  const openScore = (attempt) => {
    if (!taskActive || !viewScope.isCurrent()) return;
    onSelectSubmission?.();
    setPicked({ scope: accountScope, attempt }); setComparison({ scope: accountScope, keys: [] }); setFilters({}); setView('scores');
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
    platformBase, history: { query, account, authStatus, active: taskActive, tasks, attempts: store.attempts, owners, openScore } });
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
      link: linkedTask, openConversation: openTaskConversation, openError: feedback.openError, query, account, authStatus, active: taskActive, nav, onSelectSubmission });
  } else if (session && (archived || projection?.state !== 'ready')) {
    taskContent = h(React.Fragment, null, pane({ state, request: state.submission }),
      !archived ? h(SelectedTask, { key: session.id, session, projection, useSessionAccess, refreshProjections, attempts: store.attempts, run, submission, materials, materialChanges, submissionChanges, t, account, platformBase, workspaceId, authorizationScope, completionScope, activeView: taskActive }) : null);
  } else if (session) {
    taskContent = h(SelectedTask, { key: session.id, session, projection, useSessionAccess, refreshProjections, attempts: store.attempts, run, submission, materials, materialChanges, submissionChanges, t, account, platformBase, workspaceId, authorizationScope, completionScope, activeView: taskActive,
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
  const challengeOptions = history.challenges || [...new Map((history.items || []).map(({ challengeId, challengeTitle }) => [challengeId, challengeTitle])).entries()];
  const filters = view === 'scores' ? h('div', { className: 'pg-submit-filters' },
    h('label', null, msg('赛题', 'Challenge'), h('select', { value: activeChallenge, onChange: (event) => { if (scoreActive && viewScope.isCurrent()) setFilters({ scope: accountScope, challenge: event.target.value, status: activeStatus }); } },
      h('option', { value: '' }, msg('全部赛题', 'All challenges')),
      ...challengeOptions.map(([id, title]) => h('option', { key: id, value: id }, title || id)))),
    h('label', null, msg('状态', 'Status'), h('select', { value: activeStatus, onChange: (event) => { if (scoreActive && viewScope.isCurrent()) setFilters({ scope: accountScope, challenge: activeChallenge, status: event.target.value }); } },
      ...[['', msg('全部', 'All')], ['final', msg('评分完成', 'Scored')], ['evaluating', msg('评测中', 'Evaluating')], ['missing', msg('未收到评测包', 'Bundle missing')],
        ['failed', msg('未通过', 'Failed')], ['created', msg('上传未确认', 'Upload unconfirmed')], ['attention', msg('待处理', 'Needs attention')],
        ['other', msg('其他', 'Other')]].map(([value, label]) => h('option', { key: value, value }, label))))) : null;
  return h('main', { className: 'pg-workbench pg-submit-page', 'aria-label': msg('Playground 提交', 'Playground submissions') },
    h('style', null, css + submitCss + validationStyles),
    h('p', { className: 'pg-sr-only', role: 'status', 'aria-live': 'polite' }, feedback.announcement),
    h('header', { className: 'pg-submit-bar' },
      h('div', { role: 'group', 'aria-label': msg('提交视图', 'Submission view'), className: 'pg-submit-tabs' },
        button(h(React.Fragment, null, msg('参赛任务', 'Participation tasks'), h('small', null, taskSessions.length)), () => { if (active && viewScope.isCurrent()) setView('tasks'); }, { 'aria-pressed': view === 'tasks' }),
        button(msg('提交记录与评分', 'Submissions and scores'), () => { if (active && viewScope.isCurrent()) setView('scores'); }, { ref: scoresTab, 'aria-pressed': view === 'scores' })),
      accountName || store.refreshedAt ? h('span', { className: 'pg-submit-kicker pg-submit-account' },
        [accountName ? msg(`当前账号 ${accountName}`, `Account ${accountName}`) : '', store.refreshedAt ? msg(`状态更新于 ${clock(store.refreshedAt)}`, `Updated at ${clock(store.refreshedAt)}`) : ''].filter(Boolean).join(' · ')) : null,
      filters),
    destinationError && (!destination?.validationId || view === 'tasks')
      ? h('p', { role: 'alert', className: 'pg-error', tabIndex: -1, ref: destinationAlert }, destinationError) : null,
    view === 'tasks' ? taskPane : h(ScoringPane, { key: account ?? '', account, history, challenge: activeChallenge, status: activeStatus, query, attempts: store.attempts, tasks, owners, active: scoreActive,
      openTask, validationFlow, openValidationController, onSelectSubmission, renderFactorySlot, headingRef: scoreHeading, picked: arrived ? destination.attempt : picked?.scope === accountScope ? picked.attempt : undefined,
      setPicked: (attempt) => setPicked({ scope: accountScope, attempt }),
      compare: !arrived && comparison.scope === accountScope ? comparison.keys : [], setCompare: (change) =>
        setComparison((previous) => ({ scope: accountScope, keys: typeof change === 'function' ? change(previous.scope === accountScope ? previous.keys : []) : change })) }));
}
