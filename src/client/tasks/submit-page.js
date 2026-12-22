import * as React from 'react';
import { attemptScore, compareAttemptRevisions, formatAttemptScore, keepsWorkerProgress, parsePlatformTime, platformReceivedBundle, refreshedAttemptFields, scoreDimensions, submissionNeedsAttention, supersedesTransientLateZero } from '../../../lib/task/evidence.js';
import { publicChallengeUrl } from '../../../lib/links.js';
import { cleanDetail } from '../../../lib/redaction.js';
import { metricLabel, resolveText } from '../shared/locale.js';
import { msg, usePluginLanguage } from '../shared/preferences.js';
import { h } from '../shared/react.js';
import { useRequestScope } from '../shared/request-scope.js';
import { css } from '../shared/styles.js';
import { safeMessage } from '../shared/errors.js';
import { webRootOf } from '../shared/web-address.js';
import { attemptKey, clock, displayAttemptTime as displayTime, receiptAttemptId, submissionCountsLine, submissionLimitsOf, taskAttemptScope, taskBundleMissingIds, withHistoryAttempt, withLatestAttempt } from './attempts.js';
import { evaluationDiagnosticsBlock, quotaBadge, scoringQueueBlock, subtypeBadge } from './attempt-diagnostics.js';
import { ArchivedTaskRow, TaskArchiveControl } from './list.js';
import { SelectedTask } from './workflow.js';
import { uniqueAttemptOwner, compareFinalScores, lifecycle, sortSubmissionRows, submissionStatus, submissionTotals } from './submit-evidence.js';
import { submitCss } from './submit-styles.js';
import { ValidationContent, ValidationPanel } from './validation.js';
import { validationActions } from './validation-state.js';
import { validationStyles } from './validation-styles.js';
import { StarfieldView } from '../starfield/view.js';
import { ScoreTrail } from './score-trail.js';
import { StarMap } from './star-map.js';
import { useParticipantHistory } from './star-data.js';
import { buildGroups, buildStarIndex, buildTrail, filterStars } from './star-model.js';

const stages = () => [
  msg('任务创建', 'Task created'), msg('Agent 执行', 'Agent execution'), msg('请求提交', 'Request submission'),
  msg('取得编号', 'Submission ID'), msg('平台评测', 'Platform evaluation'), msg('最终结果', 'Final result'),
];
const sources = () => ({ agent: msg('Agent 报告', 'Agent report'), host: msg('宿主记录', 'Host record'), platform: msg('平台回执', 'Platform receipt') });
const titleOf = (session, task) => task?.title || session?.displayTitle?.replace(/^Playground · /, '') || msg('Playground 任务', 'Playground task');
const stateOf = (session) => session?.projectionValues?.playgroundTask;
const rowKey = ({ id, challengeId, baseUrl }) => JSON.stringify([challengeId, id, baseUrl]);
const button = (label, onClick, props) => h('button', { type: 'button', className: 'pg-button', onClick, ...props }, label);
const historyContext = () => msg('当前账号 · 包括在终端或其他工具中完成的提交', 'Current account · Includes submissions made in the terminal and other tools');
const description = () => msg('按时间从新到旧 · 包括在终端和其他工具中完成的提交', 'Newest first · Includes submissions made in the terminal and other tools');
const summaryText = (value) => cleanDetail(value, { preserveLayout: true })
  .replace(/^[ \t]{0,3}\[[^\]\r\n]+\]:[^\r\n]*$/gm, '')
  .replace(/!?\[([^\]\r\n]*)\](?:\((?:[^\s()]|\([^\s()]*\))*(?:[ \t]+["'][^"'\r\n]*["'])?\)?|\[[^\]\r\n]*\])/g, '$1')
  .replace(/^[ \t]*(?:>[ \t]*)+/gm, '')
  .replace(/^[ \t]{0,3}(?:#{1,6}(?:[ \t]+|$)|[-+*][ \t]+|\d+[.)][ \t]+)/gm, '')
  .replace(/[ \t]+#{1,6}[ \t]*$/gm, '')
  .replace(/^[ \t]{0,3}(?:=+|-+)[ \t]*$/gm, '')
  .replace(/`+|\*+|~{2,}/g, '')
  .replace(/(?<![\p{L}\p{N}_])_+|_+(?![\p{L}\p{N}_])/gu, '').trim();

const attemptChallengeTitle = (attempt) => msg(attempt?.challengeTitleZh || attempt?.challengeTitle, attempt?.challengeTitle || attempt?.challengeTitleZh) || attempt?.challengeId;

function resultSummary(attempt, topScore) {
  const title = cleanDetail(summaryText(msg(attempt?.challengeTitleZh || attempt?.challengeTitle, attempt?.challengeTitle || attempt?.challengeTitleZh))) || msg('Playground 赛题', 'Playground challenge');
  const { finalScore, scoring } = attemptScore(attempt);
  const benchmark = Number.isFinite(topScore)
    ? finalScore >= topScore ? msg('（已追平或领先公开榜最高分）', ' (Matched or exceeded the top public score)')
      : msg(`（距公开榜首差 ${formatAttemptScore(Number((topScore - finalScore).toPrecision(12)))}）`,
        ` (${formatAttemptScore(Number((topScore - finalScore).toPrecision(12)))} behind the top public score)`)
    : '';
  const localPath = /^(?:[\\/~]|\.{1,2}[\\/]|[a-z]:)/i;
  // Reject unwrapped paths before redaction can reduce them to a filename.
  const tags = [attempt.modelTag, attempt.harness].filter((tag) => typeof tag === 'string' && tag.trim()
    && !localPath.test(tag.trim()) && cleanDetail(tag) === tag.trim()).map(summaryText)
    .filter((tag) => tag && !localPath.test(tag)).map((tag) => cleanDetail(tag));
  // Share the public origin only; exclude credentials, query strings and local paths.
  let webBase = 'https://play.bohrium.com';
  try {
    const base = new URL(attempt.baseUrl);
    if (['https:', 'http:'].includes(base.protocol)) webBase = base.origin;
  } catch {}
  const challengeId = /^[a-z0-9][a-z0-9._-]{0,199}$/i.test(attempt.challengeId) ? attempt.challengeId : '';
  return [msg('【Bohrium Playground 战绩】', 'Bohrium Playground result'),
    `${msg('赛题：', 'Challenge: ')}${title}`,
    `${msg('最终得分：', 'Final score: ')}${formatAttemptScore(finalScore, scoring.scoreMax)}${benchmark}`,
    `${msg('提交编号：', 'Attempt: ')}#${attempt.id}`,
    tags.length ? `${msg('模型 / Harness：', 'Model / Harness: ')}${tags.join(' · ')}` : null,
    challengeId ? `${msg('赛题链接：', 'Challenge link: ')}${publicChallengeUrl(webBase, challengeId)}` : null].filter(Boolean).join('\n');
}

const readerUnavailable = (code) => ['account_changed', 'authentication_required', 'identity_unknown'].includes(code);
const HISTORY_FRESH_MS = 60_000;

function scoreAnalysisPrompt(attempt, feedback, topScore) {
  const title = cleanDetail(summaryText(msg(attempt?.challengeTitleZh || attempt?.challengeTitle, attempt?.challengeTitle || attempt?.challengeTitleZh))) || msg('Playground 赛题', 'Playground challenge');
  const challengeId = /^[a-z0-9][a-z0-9._-]{0,199}$/i.test(String(attempt?.challengeId || '')) ? String(attempt.challengeId) : '';
  const { finalScore, scoring } = attemptScore(attempt || {});
  const scoreText = formatAttemptScore(finalScore, scoring.scoreMax);
  const benchmark = Number.isFinite(topScore) && Number.isFinite(finalScore)
    ? finalScore >= topScore
      ? msg('，已追平或领先公开榜最高分', ', matched or exceeded the top public score')
      : msg(`，距公开榜最高分 ${formatAttemptScore(topScore)} 差 ${formatAttemptScore(Number((topScore - finalScore).toPrecision(12)))}`,
        `, ${formatAttemptScore(Number((topScore - finalScore).toPrecision(12)))} behind the top public score ${formatAttemptScore(topScore)}`)
    : '';
  const rawSummary = !feedback?.redacted && typeof feedback?.summary === 'string'
    ? cleanDetail(summaryText(feedback.summary), { maxChars: 180 }).replace(/\s+/g, ' ').trim()
    : '';
  const feedbackNote = rawSummary
    ? msg(`。平台评分说明摘要：「${rawSummary}」`, `. Platform scoring summary: "${rawSummary}"`)
    : '';
  const challengeRef = challengeId ? msg(`「${title}」（${challengeId}）`, `"${title}" (${challengeId})`) : msg(`「${title}」`, `"${title}"`);
  return msg(
    `请结合当前工作区代码，分析赛题${challengeRef}的提交 #${attempt?.id}（最终得分 ${scoreText}${benchmark}）的评分结果${feedbackNote}。请先检查工作区是否已有对应代码，再给出下一轮优化与验证计划，等我确认后再动手修改或提交。`,
    `Analyze submission #${attempt?.id} for challenge ${challengeRef} (final score ${scoreText}${benchmark})${feedbackNote}. Check this workspace for matching code first, then propose a next-round optimization and validation plan and wait for my confirmation before making edits or submitting.`,
  );
}

function useHistory(query, active, context, limit) {
  const { account, authRevision, challengeId, baseUrl, platformBase, stamp, sessionId } = context;
  const dataScope = useRequestScope([query, account, authRevision, sessionId, challengeId, baseUrl, platformBase, stamp, limit]);
  const [data, setData] = React.useState({});
  const current = data.scope === dataScope ? data : {};
  const dataRef = React.useRef(current);
  const activeRef = React.useRef(active);
  React.useLayoutEffect(() => {
    dataRef.current = current;
    activeRef.current = active;
  }, [current, active]);
  const invalidateReader = (errorCode) => {
    if (!dataScope.isCurrent()) return;
    dataScope.abort('history');
    const error = errorCode === 'authentication_required' ? msg('登录后可查看提交历史。', 'Sign in to view submissions.')
      : errorCode === 'identity_unknown' ? msg('无法确认当前账号，请在连接设置中重新检测。', 'Could not verify the account. Check sign-in again in Connection settings.')
        : msg('账号已更改，请在连接设置中重新检测。', 'The account changed. Check sign-in again in Connection settings.');
    setData({ scope: dataScope, busy: false, errorCode, error, accountInvalid: true });
  };
  const load = async (cursor) => {
    if (!query || !activeRef.current) return;
    const read = dataScope.begin('history');
    if (!read) return;
    setData((previous) => ({ ...(previous.scope === dataScope ? previous : {}), scope: dataScope, busy: true, errorCode: undefined, error: '' }));
    try {
      const result = await query({ action: 'my_attempts', limit, ...(challengeId ? { challengeId } : { allChallenges: true }),
        ...(account != null ? { expectedAccountId: String(account) } : {}), ...(baseUrl ? { baseUrl } : {}), ...(cursor ? { cursor } : {}) }, read.signal);
      if (!read.isCurrent()) return;
      const errorCode = result?.error?.code;
      if (errorCode === 'platform_changed') {
        setData((previous) => ({ scope: dataScope, busy: false, errorCode,
          accountInvalid: previous.scope === dataScope ? previous.accountInvalid : undefined,
          error: msg('任务平台已更改，请在连接设置中核对平台。', 'The task platform changed. Check the platform in Connection settings.') }));
        return;
      }
      if (readerUnavailable(errorCode)) {
        invalidateReader(errorCode);
        return;
      }
      if (!Array.isArray(result?.items) || result?.ok === false) throw new Error(safeMessage(result?.error?.message));
      const baseItems = cursor && dataRef.current.scope === dataScope ? dataRef.current.items || [] : [];
      const byKey = new Map(baseItems.map((item) => [rowKey(item), item]));
      for (const item of result.items) {
        if (!item || !Number.isSafeInteger(item.id)) continue;
        if (challengeId && String(item.challengeId) !== challengeId) continue;
        if (baseUrl && ((result.baseUrl && result.baseUrl !== baseUrl) || (item.baseUrl && item.baseUrl !== baseUrl))) continue;
        const attempt = { ...item, baseUrl: item.baseUrl ?? result.baseUrl };
        const previous = byKey.get(rowKey(attempt));
        if (!previous || !olderDetail(previous, attempt)) byKey.set(rowKey(attempt), attempt);
      }
      setData({ scope: dataScope, items: [...byKey.values()].sort(sortSubmissionRows), nextCursor: result.nextCursor, busy: false, loadedAt: Date.now(),
        counts: result.submissionCounts, scoringTotals: result.scoringTotals, challenges: result.challenges, challengeTitles: result.challengeTitles, partial: result.partial });
    } catch (failure) {
      if (read.isCurrent()) {
        setData((previous) => ({ ...(previous.scope === dataScope ? previous : {}), scope: dataScope, busy: false, errorCode: undefined,
          error: failure?.message || msg('提交历史读取失败。', 'Could not load submission history.') }));
      }
    } finally { read.finish(); }
  };
  React.useEffect(() => {
    if (!active || !query) {
      dataScope.abort('history');
      setData((previous) => previous.scope === dataScope && previous.busy ? { ...previous, busy: false } : previous);
      return;
    }
    const latest = dataRef.current;
    const isFresh = latest.scope === dataScope && Array.isArray(latest.items) && !latest.error && !latest.accountInvalid
      && Number.isFinite(latest.loadedAt) && (Date.now() - latest.loadedAt) < HISTORY_FRESH_MS;
    if (!isFresh) void load();
    return () => {
      dataScope.abort('history');
      setData((previous) => previous.scope === dataScope && previous.busy ? { ...previous, busy: false } : previous);
    };
  }, [active, dataScope]);
  return { ...current, reload: () => load(), loadMore: () => current.nextCursor && load(current.nextCursor), invalidateReader, isCurrent: dataScope.isCurrent };
}

function observationOf(attempt) {
  const { scoring, scoreIsFinal, finalScore, referenceScore } = attemptScore(attempt);
  return JSON.stringify([attempt.updatedAt, attempt.scoringQueue?.workerReceivedAt ?? attempt.lastWorkerReceivedAt,
    attempt.scoringQueue?.stage, attempt.scoringQueue?.queuePosition, attempt.scoringQueue?.waitingSeconds,
    attempt.status, attempt.bundleStatus, attempt.execStatus, attempt.jobId, attempt.bundleNotReceived, attempt.lateZeroSettled,
    attempt.countsTowardQuota, attempt.nonScoredSubtype, attempt.zeroReason, attempt.workerStatus, attempt.submissionState,
    scoring.state, scoring.workerStatus, scoring.zeroReason, scoreIsFinal, finalScore, referenceScore, scoring.scoreMax]);
}

function olderDetail(summary, detail) {
  const order = compareAttemptRevisions(summary, detail);
  if (order) return order < 0;
  if (supersedesTransientLateZero(summary, detail)) return false;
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
    identity: row.identity ?? observed?.identity };
  return { attempt, observation: observationOf(attempt), session, bundleMissing: taskBundleMissingIds(state).includes(item.id) };
}

function relationText(row) {
  const identity = row.attempt.identity === 'agent' || row.attempt.authorIsAgent ? msg('Agent 账号', 'Agent account')
    : row.attempt.identity === 'self' ? msg('本人', 'My account') : msg('身份未知', 'Identity unknown');
  return row.session ? `${identity} · ${msg('本对话', 'Task chat')}` : identity;
}

function relationLabel(row) {
  const identity = row.attempt.identity === 'agent' || row.attempt.authorIsAgent ? msg('Agent 账号', 'Agent account')
    : row.attempt.identity === 'self' ? msg('本人', 'My account') : msg('身份未知', 'Identity unknown');
  return h('span', { className: 'pg-submit-relation', title: relationText(row) }, h('span', null, identity),
    row.session ? h('small', null, msg('本对话', 'Task chat')) : null);
}

function statusBadge(row) {
  const { tone, shape, label } = submissionStatus(row.attempt, row.bundleMissing);
  return h('span', { className: 'pg-badge pg-submit-status', title: label, 'data-tone': tone, 'data-shape': shape },
    h('span', { className: 'pg-submit-status-label' }, label));
}

function compactScore(score, decimals = 2) {
  if (!Number.isFinite(score)) return score;
  const factor = 10 ** decimals;
  const rounded = Math.round((score + Number.EPSILON) * factor) / factor;
  return rounded === 0 && score !== 0 ? Number(score.toPrecision(2)) : rounded;
}

function compactDimensionScore(score) {
  if (!Number.isFinite(score)) return score;
  return compactScore(score, 2);
}

function historyScore(score, scoreMax) {
  if (!Number.isFinite(score)) return h('span', { className: 'pg-submit-score-cell' }, h('strong', null, '—'));
  const formatted = compactScore(score, 2);
  const denominator = Number.isFinite(scoreMax) && scoreMax > 0 && score <= scoreMax ? scoreMax : undefined;
  return h('span', { className: 'pg-submit-score-cell', title: formatted !== score ? `${score}${denominator ? ` / ${denominator}` : ''}` : undefined },
    h('strong', null, String(formatted)), denominator !== undefined ? h('small', null, `/ ${denominator}`) : null);
}

const loadMoreLabel = (busy) => busy ? msg('正在加载…', 'Loading…') : msg('加载更多', 'Load more');

const isLifecycleOnlyRequest = (request) => request?.status === 'awaiting_user'
  && Array.isArray(request.policy?.reasons) && request.policy.reasons.length > 0
  && request.policy.reasons.every((reason) => reason === 'challenge_unstarted' || reason === 'challenge_closed');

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
      statusBadge(row), quotaBadge(row.attempt), subtypeBadge(row.attempt), relationLabel(row), h('time', null, displayTime(row.attempt.createdAt)),
    historyScore(attemptScore(row.attempt).finalScore, row.attempt.scoringState?.scoreMax))),
    history.nextCursor ? h('footer', null, button(loadMoreLabel(history.busy), history.loadMore, { disabled: history.busy })) : null);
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

function detailReadError(error) {
  if (error?.code === 'account_changed') return msg('账号已更改，请在连接设置中重新检测。', 'The account changed. Check sign-in again in Connection settings.');
  if (error?.code === 'authentication_required') return msg('请登录后查看评分详情。', 'Sign in to view score details.');
  if (['forbidden', 'not_found'].includes(error?.code)) return msg('无法查看这次提交的评分详情。', 'Score details are unavailable for this submission.');
  return msg('评分详情读取失败。', 'Could not load score details.');
}

function Scorecard({ row, comparison, query, account, active, openTask, onRefresh, onClose, headingRef, validationFlow, openValidationController, onAnalyzeScore, openEarlier, renderFactorySlot, invalidateReader }) {
  const attempt = row.attempt;
  const scope = useRequestScope([rowKey(attempt), row.observation, active, query, row.session?.id, account, validationFlow?.scope]);
  const [detail, setDetail] = React.useState({});
  const [leaderboard, setLeaderboard] = React.useState({});
  const [copyResult, setCopyResult] = React.useState({});
  const copyTimer = React.useRef();
  const [preview, setPreview] = React.useState({});
  const [openedPreview, setOpenedPreview] = React.useState(null);
  const load = async (refresh = false) => {
    if (!query || !active || account == null) return;
    const read = scope.begin('detail');
    if (!read) return;
    setDetail({ scope, busy: true });
    try {
      const value = await query({ action: 'attempt', attemptId: attempt.id, challengeId: attempt.challengeId,
        ...(account != null ? { includeScoringDetails: true, expectedAccountId: String(account) } : {}),
        ...(!refresh && { sync: false }),
        ...(attempt.baseUrl ? { baseUrl: attempt.baseUrl } : {}) }, read.signal);
      if (!read.isCurrent()) return;
      if (value?.ok === false) {
        if (readerUnavailable(value.error?.code)) invalidateReader?.(value.error.code);
        setDetail({ scope, error: detailReadError(value.error) });
        return;
      }
      if (Number(value?.id) !== attempt.id || String(value.challengeId) !== attempt.challengeId
        || (attempt.baseUrl && value.baseUrl && value.baseUrl !== attempt.baseUrl)) throw new Error();
      const order = compareAttemptRevisions(attempt, value);
      const { scoreMax } = attemptScore(attempt).scoring;
      const scoringState = value.scoringState;
      const observed = order === 0 && Number.isFinite(scoreMax) && scoreMax > 0
        && scoringState && typeof scoringState === 'object' && scoringState.scoreMax == null
        ? { ...value, scoringState: { ...scoringState, scoreMax } } : value;
      setDetail({ scope, attempt: observed });
      if (refresh && !olderDetail(attempt, observed)) {
        onRefresh({ ...attempt, ...refreshedAttemptFields(attempt, observed, order) });
      }
    } catch (error) {
      if (read.isCurrent()) setDetail({ scope, error: detailReadError(error) });
    } finally { read.finish(); }
  };
  React.useEffect(() => {
    void load();
    return () => { scope.abort('detail'); scope.abort('preview'); clearTimeout(copyTimer.current); };
  }, [scope]);
  const current = detail.scope === scope ? detail : {};
  const fresh = current.attempt && !olderDetail(attempt, current.attempt) ? current.attempt : undefined;
  const feedback = current.attempt?.scoringDetails;
  const manual = feedback?.redacted !== true && feedback?.admin_set === true;
  const value = fresh
    ? { ...attempt, ...fresh, ...refreshedAttemptFields(attempt, fresh, compareAttemptRevisions(attempt, fresh)) }
    : attempt;
  const compareAttempts = comparison?.map(({ attempt: candidate }) => rowKey(candidate) === rowKey(attempt) ? value : candidate);
  const delta = compareAttempts && compareFinalScores(...compareAttempts);
  const { finalScore, referenceScore, scoring } = attemptScore(value);
  React.useEffect(() => {
    if (!query || !active || !Number.isFinite(finalScore)) return;
    const read = scope.begin('leaderboard');
    if (!read) return;
    void Promise.resolve().then(() => query({ action: 'challenge_leaderboard', challengeId: attempt.challengeId,
      ...(attempt.baseUrl ? { baseUrl: attempt.baseUrl } : {}) }, read.signal)).then((result) => {
      if (read.isCurrent()) setLeaderboard({ scope, result });
    }).catch(() => {
      // An unavailable public board does not prevent viewing or sharing the final result.
    }).finally(read.finish);
    return () => scope.abort('leaderboard');
  }, [scope, Number.isFinite(finalScore)]);
  const publicBoard = leaderboard.scope === scope ? leaderboard.result : undefined;
  const topScore = publicBoard?.ok && !publicBoard.unavailable && publicBoard.challengeId === attempt.challengeId
    && (!attempt.baseUrl || webRootOf(publicBoard.baseUrl) === webRootOf(attempt.baseUrl))
    && publicBoard.sampleCount > 0 && Number.isFinite(publicBoard.topScore) ? publicBoard.topScore : undefined;
  const scoreMax = value.scoringState?.scoreMax;
  const gapRaw = topScore === undefined || !Number.isFinite(finalScore) || finalScore >= topScore
    ? undefined : Number((topScore - finalScore).toPrecision(12));
  const gap = gapRaw !== undefined ? formatAttemptScore(compactScore(gapRaw, 2)) : undefined;
  const matchedTop = Number.isFinite(finalScore) && topScore !== undefined && finalScore >= topScore;
  const heroScore = Number.isFinite(finalScore) ? finalScore : referenceScore;
  const heroIsFinal = Number.isFinite(finalScore);
  const heroCompact = heroScore !== undefined ? compactScore(heroScore, 2) : undefined;
  const heroDenominator = heroScore !== undefined && Number.isFinite(scoreMax) && scoreMax > 0 && heroScore <= scoreMax ? scoreMax : undefined;
  const heroRawLabel = heroScore !== undefined ? formatAttemptScore(heroScore, heroDenominator) : undefined;
  const sotaScale = heroIsFinal && topScore !== undefined
    ? Math.max(heroDenominator || 0, topScore > 0 ? topScore : 0, finalScore > 0 ? finalScore : 0) : 0;
  const myPct = sotaScale > 0 ? Math.max(0, Math.min(100, (Math.max(0, finalScore) / sotaScale) * 100)) : 0;
  const topPct = sotaScale > 0 ? Math.max(0, Math.min(100, (Math.max(0, topScore) / sotaScale) * 100)) : 0;
  const topCompact = topScore !== undefined ? compactScore(topScore, 2) : undefined;
  const copied = copyResult.scope === scope && copyResult.copied === true;
  const copy = async () => {
    if (!active || !Number.isFinite(finalScore)) return;
    const read = scope.begin('copy');
    if (!read) return;
    clearTimeout(copyTimer.current);
    const summary = resultSummary(value, topScore);
    setCopyResult({});
    try {
      await globalThis.navigator.clipboard.writeText(summary);
      if (read.isCurrent()) {
        setCopyResult({ scope, copied: true });
        copyTimer.current = setTimeout(() => { if (scope.isCurrent()) setCopyResult({}); }, 2500);
      }
    } catch {
      if (read.isCurrent()) setCopyResult({ scope, value: summary });
    } finally { read.finish(); }
  };
  const dimensions = scoreDimensions(fresh);
  const source = submissionStatus(value, row.bundleMissing);
  const missing = value.bundleNotReceived === true;
  const received = platformReceivedBundle(value);
  const status = value.status || value.scoringState ? source.label : '—';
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
  const publishedAt = parsePlatformTime(fresh?.createdAt);
  const verifiedScore = attemptScore(fresh).finalScore;
  const prior = Number.isFinite(verifiedScore) && row.session && scoringPlatformMatches
    ? validationFlow?.entries.filter((item) => item.status === 'completed' && item.result && item.taskId === row.session.id
      && item.challengeId === attempt.challengeId && item.attemptId !== attempt.id
      && parsePlatformTime(item.sourceCreatedAt) < publishedAt && parsePlatformTime(item.completedAt) <= publishedAt)
      .sort((a, b) => parsePlatformTime(b.sourceCreatedAt) - parsePlatformTime(a.sourceCreatedAt))[0]
    : undefined;
  return h('aside', { className: 'pg-submit-scorecard', 'aria-label': msg('评分详情', 'Scorecard') },
    h('header', { className: 'pg-score-heading' },
      h('div', { className: 'pg-score-title' },
        h('h2', { tabIndex: headingRef ? -1 : undefined, ref: headingRef }, attemptChallengeTitle(value) || attemptChallengeTitle(attempt)),
        h('p', null, `#${attempt.id} · ${status}`),
        quotaBadge(value) || subtypeBadge(value)
          ? h('div', { className: 'pg-score-badges' }, quotaBadge(value), subtypeBadge(value))
          : null),
      onClose ? h('button', {
        type: 'button',
        className: 'pg-button pg-score-close',
        'aria-label': msg('关闭评分详情', 'Close scorecard'),
        title: msg('关闭评分详情', 'Close scorecard'),
        onClick: () => { if (active && scope.isCurrent()) onClose(); },
      }, h('svg', { width: 14, height: 14, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': true },
        h('path', { d: 'M4 4l8 8M12 4l-8 8', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round' }))) : null),
    heroScore !== undefined ? h('div', { className: 'pg-score-hero' },
      h('div', { className: 'pg-score-hero-row' },
        h('span', { className: 'pg-score-hero-label' }, heroIsFinal ? msg('最终分数', 'Final score') : msg('参考分（非最终分）', 'Reference score (not final)')),
        h('div', { className: heroIsFinal ? 'pg-score-total' : 'pg-submit-reference-score' },
          h('strong', { title: heroCompact !== heroScore ? heroRawLabel : undefined },
            ...[
              formatAttemptScore(heroCompact),
              ...(heroDenominator !== undefined ? [h('small', { key: 'max' }, `/ ${heroDenominator}`)] : []),
            ]))),
      fresh && manual ? h('small', { className: 'pg-score-manual' }, msg('主办方手动设定', 'Set manually by the organizer')) : null,
      heroIsFinal && topScore !== undefined ? h(React.Fragment, null,
        sotaScale > 0 ? h('div', {
          className: 'pg-score-sota-track',
          role: 'img',
          'aria-label': matchedTop
            ? msg(`当前得分 ${heroCompact}，已追平或领先公开榜最高 ${topCompact}`, `Score ${heroCompact}, matched or exceeded top public score ${topCompact}`)
            : msg(`当前得分 ${heroCompact}，公开榜最高 ${topCompact}，距榜首差 ${gap}`, `Score ${heroCompact} vs top public score ${topCompact}, ${gap} behind`),
        },
          !matchedTop && topPct > myPct ? h('span', { className: 'pg-score-sota-gap', style: { left: `${myPct}%`, width: `${topPct - myPct}%` } }) : null,
          h('span', { className: 'pg-score-sota-fill', 'data-matched': matchedTop ? 'true' : undefined, style: { width: `${myPct}%` } }),
          h('span', { className: 'pg-score-sota-marker', style: { left: `${topPct}%` }, title: msg(`公开榜最高 ${formatAttemptScore(topScore)}`, `Top public score ${formatAttemptScore(topScore)}`) })) : null,
        h('p', { className: 'pg-submit-benchmark' },
          h('span', { title: topCompact !== topScore ? formatAttemptScore(topScore) : undefined },
            msg(`公开榜最高 ${formatAttemptScore(topCompact)}`, `Top public score ${formatAttemptScore(topCompact)}`)),
          h('span', { className: 'pg-sr-only' }, ' · '),
          h('span', { className: matchedTop ? 'pg-submit-benchmark-matched' : undefined, title: gapRaw !== undefined && String(gapRaw) !== gap ? String(gapRaw) : undefined },
            matchedTop ? msg('已追平/领先公开榜最高分', 'Matched or exceeded the top public score')
              : msg(`距榜首差 ${gap}`, `${gap} behind top`)))) : null) : null,
    compareAttempts ? h('div', { className: 'pg-submit-compared', 'aria-label': msg('对比选中的两次提交', 'Compare the two checked submissions') },
      h('span', null, `# ${compareAttempts[0].id}`), h('span', null, `# ${compareAttempts[1].id}`),
      h('strong', null, msg('总分', 'Total'), ' ', delta === undefined ? '—' : `${delta >= 0 ? '+' : ''}${Number(delta.toFixed(3))}`)) : null,
    dimensions.length ? h('ul', { className: 'pg-submit-dimensions', 'aria-label': msg('分维度评分', 'Score dimensions') },
      dimensions.map(([label, score]) => {
        const display = formatAttemptScore(compactDimensionScore(score));
        const pct = score >= 0 && score <= 1 ? Math.max(0, Math.min(100, score * 100)) : undefined;
        return h('li', { key: label },
          h('span', null, metricLabel(label)),
          h('strong', { title: String(score) }, display),
          pct !== undefined ? h('div', {
            className: 'pg-score-bar-track',
            role: 'progressbar',
            'aria-valuenow': Math.round(pct),
            'aria-valuemin': 0,
            'aria-valuemax': 100,
            'aria-label': metricLabel(label),
          }, h('span', { className: 'pg-score-bar-fill', style: { width: `${pct}%` } })) : null);
      })) : null,
    scoringQueueBlock(value, { formatTime: displayTime }),
    evaluationDiagnosticsBlock(value),
    current.error ? h('p', { className: 'pg-error', role: 'alert' }, current.error)
      : h('div', { className: 'pg-submit-feedback' },
        feedback?.redacted === true ? h('strong', null, msg('评测细节暂不可见', 'Evaluation details are currently hidden'))
          : feedback?.summary ? h(React.Fragment, null, h('strong', null, msg('平台评分说明', 'Platform scoring explanation')), h('p', null, feedback.summary)) : null,
        feedback?.info ? h('p', null, feedback.info) : null,
        !feedback?.redacted && (feedback?.milestones?.length || feedback?.details?.length)
          ? h('details', { className: 'pg-validation-details' },
            h('summary', null, msg('查看评分细目', 'View rubric details')),
            h('ul', { className: 'pg-validation-list' },
              feedback.milestones?.map(({ id, level, weightPct, reason }, index) => h('li', { key: `milestone-${index}` },
                [id, level, weightPct == null ? null : `${weightPct}%`, reason].filter(Boolean).join(' · '))),
              feedback.details?.map(({ label, value, score, note }, index) => h('li', { key: `rubric-${index}` },
                [label, value, score, note].filter((field) => field != null).join(' · '))))) : null,
        !fresh && manual ? h('p', { className: 'pg-note' }, msg('这份反馈对应主办方手动设定的结果。', 'This feedback refers to a score set manually by the organizer.')) : null,
        !feedback?.redacted && !feedback?.summary && !feedback?.info && !manual ? h('p', { className: 'pg-note' },
          current.attempt ? msg('当前记录暂无可见评分说明', 'No visible scoring explanation for this record.')
            : current.busy ? msg('正在读取评分详情…', 'Loading score details…') : msg('当前仅显示提交摘要。', 'Showing the submission summary.')) : null),
    prior ? h('section', { className: 'pg-validation-official' },
      h('h3', null, msg(`上次验证 · #${prior.attemptId}`, `Previous validation · #${prior.attemptId}`)),
      h('p', null, msg(`验证前分数 ${formatAttemptScore(prior.score)} · 本次分数 ${formatAttemptScore(verifiedScore)}`,
        `Score before validation ${formatAttemptScore(prior.score)} · This score ${formatAttemptScore(verifiedScore)}`)),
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
      analyzeWithController: Number.isFinite(finalScore) && typeof onAnalyzeScore === 'function'
        ? () => onAnalyzeScore(scoreAnalysisPrompt(value, feedback, topScore)) : undefined,
      renderFactorySlot, ...validationActions(validationFlow, entry, attempt.id),
      openController: entry && openValidationController && (() => openValidationController(entry)),
      openSubmission: entry && row.session?.id === entry.taskId ? (() => openTask(entry.taskId, entry.id)) : undefined }) : null,
    h('details', { className: 'pg-validation-details pg-score-facts' },
      h('summary', null, msg('提交详情', 'Submission details')),
      h('dl', null, ...[
        [msg('评测包', 'Evaluation bundle'), missing ? msg('未收到', 'Missing') : received ? msg('已接收', 'Received') : '—'],
        [msg('提交者', 'Submitter'), value.authorName || relationText(row)],
      ].map(([name, fact]) => h('div', { key: name }, h('dt', null, name), h('dd', null, fact))))),
    h('div', { className: 'pg-actions' },
      Number.isFinite(finalScore) ? button(h('span', null, copied ? msg('✓ 已复制', '✓ Copied') : msg('复制战绩摘要', 'Copy result summary')), copy,
        { className: 'pg-button pg-submit-copy', 'data-copy-label': msg('复制战绩摘要', 'Copy result summary'), 'data-copied': copied ? 'true' : undefined }) : null,
      button(msg('刷新结果', 'Refresh result'), () => load(true), { disabled: current.busy }),
      row.session ? button(msg('打开参赛任务', 'Open participation task'), () => { if (active && scope.isCurrent()) openTask(row.session.id); }) : null),
    h('span', { className: 'pg-sr-only', role: 'status' }, copied ? msg('已复制战绩摘要', 'Result summary copied') : ''),
    copyResult.scope === scope && copyResult.value ? h('label', { className: 'pg-submit-summary' },
      msg('无法访问剪贴板。请选中文本手动复制。', 'Clipboard access failed. Select and copy the text manually.'),
      h('textarea', { className: 'pg-input', rows: 8, readOnly: true, value: copyResult.value,
        'aria-label': msg('战绩摘要', 'Result summary') })) : null);
}

function ScoringPane({ history, account, challenge, status, query, attempts, tasks, owners, openTask, active, picked, setPicked, compare, setCompare, headingRef, validationFlow, openValidationController, onAnalyzeScore, onSelectSubmission, renderFactorySlot,
  layout = 'list', participant, starIndex, starFilter, onLayoutChange }) {
  const scope = useRequestScope([account, query, active, history.accountInvalid]);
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
  const [dismissed, setDismissed] = React.useState(null);
  const hideDefault = dismissed?.scope === scope && dismissed.challenge === challenge && dismissed.status === status;
  const focused = history.accountInvalid ? undefined : requested || (hideDefault ? undefined : filtered[0]);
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
    setDismissed(null);
    if (moveFocus) focusScore.current = rowKey(attempt);
    setPicked(attempt);
  };
  const close = () => {
    if (!active || !table.isCurrent()) return;
    onSelectSubmission?.();
    setPicked(null);
    setDismissed({ scope, challenge, status });
  };
  // Star-map layout (issue #256 V1). Selection is shared with the list through
  // `picked`: the highlighted star is the explicitly picked submission's
  // challenge, and clicking a star picks that challenge's latest final
  // submission (or its latest one when no final score exists).
  const selectedStarId = picked ? String(picked.challengeId ?? picked.target?.challengeId ?? '') : undefined;
  const selectedStar = selectedStarId ? starIndex?.stars.find((star) => star.id === selectedStarId) : undefined;
  const trail = selectedStar ? buildTrail(selectedStar) : undefined;
  const pickStar = (id) => {
    const star = starIndex?.stars.find((item) => item.id === id);
    if (!star || !active || !table.isCurrent()) return;
    const candidates = (loaded || []).filter((row) => String(row.attempt.challengeId ?? '') === id);
    const finals = candidates.filter((row) => attemptScore(row.attempt).scoreIsFinal);
    const latest = (finals.length ? finals : candidates)
      .map((row) => ({ row, time: Date.parse(row.attempt.createdAt) }))
      .sort((a, b) => (Number.isFinite(b.time) ? b.time : -Infinity) - (Number.isFinite(a.time) ? a.time : -Infinity))[0]?.row;
    if (latest) pick(latest.attempt);
  };
  const pickTrailPoint = (attemptId) => {
    const row = (loaded || []).find((item) => String(item.attempt.id) === String(attemptId));
    if (row) pick(row.attempt);
  };
  const layoutToggle = h('div', { role: 'radiogroup', 'aria-label': msg('履历视图', 'History layout'), className: 'pg-star-layout-toggle' },
    [['list', msg('列表', 'List')], ['star', msg('星图', 'Star map')]].map(([value, label]) =>
      h('button', { key: value, type: 'button', role: 'radio', 'aria-checked': layout === value, 'data-layout': value,
        className: 'pg-star-layout-option', onClick: () => { if (active && layout !== value) onLayoutChange?.(value); } }, label)));
  const participantStatus = participant?.error
    ? h('p', { className: 'pg-note', role: 'status' }, participant.error, ' ',
      button(msg('重试', 'Retry'), () => participant.reload()))
    : participant?.partial
      ? h('p', { className: 'pg-note', role: 'status' }, msg('部分记录 · 星图结果可能不完整。', 'Partial records · the star map may be incomplete.'))
      : participant?.source === 'sample'
        ? h('p', { className: 'pg-note pg-star-sample-note' }, msg('示例数据 · 星图为合成样本，不代表真实平台成绩。', 'Sample data · the star map shows a synthetic sample, not real platform results.'))
        : null;
  const starHeader = selectedStar
    ? h('div', { className: 'pg-star-header', 'data-star-header': true },
      h('h3', null, selectedStar.title),
      selectedStar.competitions.length ? h('div', { className: 'pg-star-tags' },
        selectedStar.competitions.map((tag) => h('span', { key: tag, className: 'pg-badge pg-star-tag' }, tag))) : null,
      h('dl', { className: 'pg-star-stats' },
        h('div', null, h('dt', null, msg('首次提交', 'First submission')),
          h('dd', null, selectedStar.firstAt !== undefined ? displayTime(new Date(selectedStar.firstAt).toISOString()) : '—')),
        h('div', null, h('dt', null, msg('提交次数', 'Submissions')), h('dd', null, String(selectedStar.count))),
        ...((trail?.lanes ?? []).map((lane) => h('div', { key: lane.key },
          h('dt', null, lane.scoreMax ? msg(`满分 ${lane.scoreMax}`, `Max ${lane.scoreMax}`) : msg('满分未知', 'Unknown max')),
          h('dd', null, msg(`最高 ${formatAttemptScore(lane.best?.score, lane.scoreMax)} · 最近 ${formatAttemptScore(lane.latest?.score, lane.scoreMax)}`,
            `Best ${formatAttemptScore(lane.best?.score, lane.scoreMax)} · Latest ${formatAttemptScore(lane.latest?.score, lane.scoreMax)}`)))))),
      trail?.undated ? h('p', { className: 'pg-note' }, msg(`${trail.undated} 条提交缺少时间，未计入轨迹。`, `${trail.undated} submissions without a time are excluded from the trail.`)) : null)
    : h('div', { className: 'pg-star-header' },
      h('h3', null, msg('尚未选择赛题', 'No challenge selected')),
      h('p', { className: 'pg-note' }, msg('点击星图上的赛题查看提交详情。', 'Click a star on the map to inspect its submissions.')));
  const scorecard = focused ? h(Scorecard, { row: focused, comparison, query, account, active, openTask, headingRef, onClose: close,
    validationFlow, openValidationController, onAnalyzeScore, invalidateReader: history.invalidateReader, openEarlier: (attempt) => pick(attempt, true), renderFactorySlot,
    onRefresh: (value) => {
      if (!scope.isCurrent()) return;
      setUpdates((previous) => ({ scope, items: { ...(previous.scope === scope ? previous.items : {}),
        [rowKey(value)]: { observation: focused.observation, attempt: value } } }));
    } }) : null;
  const totalsDl = h('dl', { className: 'pg-submit-totals' }, ...[
    [msg('累计提交', 'Total submissions'), totals.total, msg('当前账号 · 所有赛题', 'Current account · All challenges')],
    [msg('今天', 'Today'), totals.today, `${msg('北京时间', 'Beijing time')} ${totals.date ?? '—'}`],
    [msg('已出最终分', 'Final scores'), totals.final, msg('平台已确认的最终结果', 'Final results confirmed by the platform')],
    [msg('需处理', 'Needs attention'), totals.attention, msg('评测包未收到 · 上传未确认', 'Bundle missing · Upload unconfirmed')],
  ].map(([label, value, hint]) => h('div', { key: label }, h('dt', null, label), h('dd', null, value ?? '—'), h('small', null, hint))));
  const listGrid = h('div', { className: 'pg-submit-scoring-grid', 'data-score-dismissed': !focused },
      h('section', { className: 'pg-submit-table-card', 'aria-label': msg('提交历史', 'Submission history') },
        h('header', null, h('h2', null, msg('提交历史', 'Submission history')), layoutToggle, h('small', null, description()),
          loaded ? h('span', { className: 'pg-submit-kicker' },
            history.busy ? msg('正在刷新…', 'Refreshing…') : h(React.Fragment, null, msg(`已加载 ${loaded.length}`, `Loaded ${loaded.length}`), totals.total == null ? '' : ` / ${totals.total}`)) : null),
        h(HistoryNotice, { history }),
        h('div', { className: 'pg-submit-table-scroll', role: 'region', tabIndex: 0,
          'aria-label': msg('提交历史表格', 'Submission history table') }, h('table', null,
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
              h('td', { className: 'pg-submit-challenge', title: attemptChallengeTitle(attempt) },
                h('span', null, attemptChallengeTitle(attempt))),
              h('td', null, h('div', { className: 'pg-submit-status-stack' },
                statusBadge(row),
                quotaBadge(attempt) || subtypeBadge(attempt)
                  ? h('div', { className: 'pg-submit-status-tags' }, quotaBadge(attempt), subtypeBadge(attempt))
                  : null)),
              h('td', null, relationLabel(row)), h('td', null, h('time', null, displayTime(attempt.createdAt))),
              h('td', { className: scoring.referenceScore !== undefined ? 'pg-submit-reference-score' : undefined },
                historyScore(scoring.finalScore ?? scoring.referenceScore, scoring.scoring.scoreMax)));
          })))),
        loaded?.length && !filtered.length ? h('p', { className: 'pg-note' }, msg('已加载记录中没有匹配的提交。', 'No matching submissions in the loaded history.')) : null,
        history.nextCursor ? h('footer', null, button(loadMoreLabel(history.busy), history.loadMore, { disabled: history.busy })) : null),
      scorecard);
  const starLayout = h('div', { className: 'pg-submit-scoring-grid pg-star-layout', 'data-score-dismissed': !focused },
    h('section', { className: 'pg-submit-table-card', 'aria-label': msg('提交历史', 'Submission history') },
      h('header', null, h('h2', null, msg('提交历史', 'Submission history')), layoutToggle, h('small', null, description()),
        loaded ? h('span', { className: 'pg-submit-kicker' },
          history.busy ? msg('正在刷新…', 'Refreshing…') : msg(`已加载 ${loaded.length}`, `Loaded ${loaded.length}`)) : null),
      h('div', { className: 'pg-star-map-box' },
        starIndex ? h(StarMap, { index: starIndex, selection: selectedStarId, filters: starFilter, onSelect: pickStar }) : null)),
    focused ? h('div', { className: 'pg-star-detail' },
      starHeader,
      selectedStar ? h(ScoreTrail, { trail, selectedId: focused?.attempt?.id, onSelect: pickTrailPoint }) : null,
      scorecard) : null);
  return h('div', { className: 'pg-submit-scoring' },
    totalsDl,
    participantStatus,
    layout === 'star' ? starLayout : listGrid);
}

export function SubmitPage({ active, account, accountName, authStatus, authRevision, platformBase, destination, resolution, destinationError, owners, taskSessions, archivedTasks, workspaces, archive, byId, projections, selected, select,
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
  const [layoutByAccount, setLayout] = React.useState({});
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
  // Participation history for the star map (issue #256 V1, sample provider).
  const participant = useParticipantHistory(query, scoreActive, { account, authRevision, platformBase });
  const participantGroups = React.useMemo(() => buildGroups(participant.items), [participant.items]);
  const starIndex = React.useMemo(
    () => buildStarIndex(participantGroups, { now: participant.loadedAt }),
    [participantGroups, participant.loadedAt]);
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
  const { challenge: activeChallenge = '', status: activeStatus = '', search: activeSearch = '', competition: activeCompetition = '' } = filtersByAccount.scope === accountScope ? filtersByAccount : {};
  const activeLayout = layoutByAccount.scope === accountScope ? layoutByAccount.layout ?? 'list' : 'list';
  const setLayoutState = (next) => setLayout({ scope: accountScope, layout: next });
  const updateFilters = (change) => {
    if (scoreActive && viewScope.isCurrent()) setFilters({ scope: accountScope, challenge: activeChallenge,
      status: activeStatus, search: activeSearch, competition: activeCompetition, ...change });
  };
  const starFilter = React.useMemo(
    () => filterStars(starIndex, { search: activeSearch, competition: activeCompetition }),
    [starIndex, activeSearch, activeCompetition]);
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
  const competitionOptions = [...(starIndex?.competitions ?? [])].sort();
  const starCountsLabel = starFilter
    ? `${msg('赛题', 'Challenges')} ${starFilter.challengeCount} · ${msg('提交', 'Submissions')} ${starFilter.attemptCount}` : '';
  const filters = view === 'scores' && verified ? h('div', { className: 'pg-submit-filters' },
    h('span', { className: 'pg-submit-star-counts', 'data-star-counts': true, title: msg('当前筛选下的赛题与提交数量', 'Challenges and submissions under the current filters') }, starCountsLabel),
    h('label', null, msg('搜索赛题', 'Search challenges'), h('input', { type: 'search', value: activeSearch,
      placeholder: msg('标题或 ID', 'Title or ID'),
      onChange: (event) => updateFilters({ search: event.target.value }) })),
    h('label', null, msg('赛事', 'Competition'), h('select', { value: activeCompetition,
      onChange: (event) => updateFilters({ competition: event.target.value }) },
      h('option', { value: '' }, msg('全部赛事', 'All competitions')),
      ...competitionOptions.map((id) => h('option', { key: id, value: id }, id)))),
    h('label', null, msg('赛题', 'Challenge'), h('select', { value: activeChallenge, onChange: (event) => updateFilters({ challenge: event.target.value }) },
      h('option', { value: '' }, msg('全部赛题', 'All challenges')),
      ...challengeOptions.map(([id, title]) => h('option', { key: id, value: id }, title || id)))),
    ...(activeLayout === 'list' ? [h('label', { key: 'status' }, msg('状态', 'Status'), h('select', { value: activeStatus, onChange: (event) => updateFilters({ status: event.target.value }) },
      ...[['', msg('全部', 'All')], ['final', msg('评分完成', 'Scored')], ['evaluating', msg('评测中', 'Evaluating')], ['missing', msg('未收到评测包', 'Bundle missing')],
        ['failed', msg('未通过', 'Failed')], ['created', msg('上传未确认', 'Upload unconfirmed')], ['attention', msg('待处理', 'Needs attention')],
        ['other', msg('其他', 'Other')]].map(([value, label]) => h('option', { key: value, value }, label))))] : []),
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
      layout: activeLayout, participant, starIndex, starFilter, onLayoutChange: setLayoutState,
      setPicked: pickScore,
      compare: !arrived && comparison.scope === accountScope ? comparison.keys : [], setCompare: (change) =>
        setComparison((previous) => ({ scope: accountScope, keys: typeof change === 'function' ? change(previous.scope === accountScope ? previous.keys : []) : change })) }));
}
