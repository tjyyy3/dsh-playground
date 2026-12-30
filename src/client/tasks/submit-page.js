import * as React from 'react';
import { attemptScore, classifySubmissionAttention, compareAttemptRevisions, countUnsupersededAttentionRefs, formatAttemptScore, keepsWorkerProgress, nextLateZeroGraceExpiry, parsePlatformTime, platformReceivedBundle, refreshedAttemptFields, scoreDimensions, submissionAttentionState, supersedesTransientLateZero } from '../../../lib/task/evidence.js';
import { cleanDetail } from '../../../lib/redaction.js';
import { isScorecardRedacted } from '../../../lib/score-optimization.js';
import { metricLabel, resolveText } from '../shared/locale.js';
import { msg, usePluginLanguage } from '../shared/preferences.js';
import { h } from '../shared/react.js';
import { useRequestScope } from '../shared/request-scope.js';
import { css } from '../shared/styles.js';
import { safeMessage } from '../shared/errors.js';
import { useDrawerFocus } from '../shared/drawer.js';
import { stripMarkdownSyntax } from '../shared/share-image.js';
import { ShareCardModal } from '../shared/share-modal.js';
import { webRootOf } from '../shared/web-address.js';
import { attemptKey, clock, displayAttemptTime as displayTime, receiptAttemptId, submissionCountsLine, submissionLimitsOf, taskAttemptScope, taskBundleMissingIds, withHistoryAttempt, withLatestAttempt } from './attempts.js';
import { evaluationDiagnosticsBlock, quotaBadge, scoringQueueBlock, subtypeBadge } from './attempt-diagnostics.js';
import { ArchivedTaskRow, TaskArchiveControl } from './list.js';
import { buildScoreHistoryFromAttempts, buildScorecardShareModalProps } from './scorecard-share.js';
import { SelectedTask } from './workflow.js';
import { uniqueAttemptOwner, compareFinalScores, lifecycle, sortSubmissionRows, submissionStatus, submissionTotals } from './submit-evidence.js';
import { submitCss } from './submit-styles.js';
import { ValidationContent, ValidationPanel } from './validation.js';
import { validationActions } from './validation-state.js';
import { validationStyles } from './validation-styles.js';
import { buildOptimizationPayload, buildOptimizationPrompt, extractScoreDiagnosis, formatScoreGapSummary } from './score-optimization.js';
import { compactScore } from '../shared/score-chart.js';
import { buildGroups, buildTrail, groupKey } from '../shared/score-history.js';
import { ScoreTrail } from './score-trail.js';
import { StarfieldView } from '../starfield/view.js';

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
const summaryText = (value) => stripMarkdownSyntax(cleanDetail(value, { preserveLayout: true }));

const attemptChallengeTitle = (attempt) => msg(attempt?.challengeTitleZh || attempt?.challengeTitle, attempt?.challengeTitle || attempt?.challengeTitleZh) || attempt?.challengeId;

const readerUnavailable = (code) => ['account_changed', 'authentication_required', 'identity_unknown'].includes(code);
const HISTORY_FRESH_MS = 60_000;

function ScoreOptimizationCard({ attempt, finalScore, scoreMax, topScore, feedback, dimensions, detailLoading = false, sotaLoading = false, handoff, onAnalyzeScore, active }) {
  const language = usePluginLanguage();
  const constraintId = React.useId();
  const attemptIdentity = rowKey(attempt);
  const [draftState, setDraftState] = React.useState({ key: attemptIdentity, text: '' });
  const [copyState, setCopyState] = React.useState({});
  const copyTimer = React.useRef();
  React.useEffect(() => () => clearTimeout(copyTimer.current), [attemptIdentity]);
  const constraint = draftState.key === attemptIdentity ? draftState.text : '';
  const setConstraint = (text) => setDraftState({ key: attemptIdentity, text });
  const diagnosis = extractScoreDiagnosis({
    attempt,
    score: finalScore,
    scoreMax,
    sotaScore: topScore,
    challengeId: attempt.challengeId,
    challengeTitle: attemptChallengeTitle(attempt),
    feedback,
    dimensions,
    constraint,
    language,
  });
  const summaryLines = formatScoreGapSummary(diagnosis);
  const canDispatch = typeof handoff?.start === 'function' && Boolean(attempt.challengeId);
  const canPrefill = typeof onAnalyzeScore === 'function' || canDispatch;
  const handoffBusy = Boolean(canDispatch
    && ['sending', 'initializing', 'opening'].includes(handoff.state?.phase)
    && handoff.state?.challenge?.id === String(attempt.challengeId));
  const contextLoading = Boolean(detailLoading || sotaLoading);
  const directTarget = handoff?.direct;
  const targetLabel = directTarget
    ? (directTarget.controllerCount > 1 && directTarget.controllerIndex
      ? msg(`${directTarget.workspaceName} · 主控 #${directTarget.controllerIndex}`, `${directTarget.workspaceName} · Controller #${directTarget.controllerIndex}`)
      : directTarget.workspaceName)
    : '';
  const copied = copyState.key === attemptIdentity && copyState.copied === true;
  const manualPrompt = copyState.key === attemptIdentity ? copyState.value : undefined;
  const copyPrompt = async () => {
    if (!active || contextLoading) return;
    clearTimeout(copyTimer.current);
    const prompt = buildOptimizationPrompt(diagnosis, { language });
    setCopyState({});
    try {
      if (!globalThis.navigator?.clipboard?.writeText) throw new Error('clipboard unavailable');
      await globalThis.navigator.clipboard.writeText(prompt);
      setCopyState({ key: attemptIdentity, copied: true });
      copyTimer.current = setTimeout(() => setCopyState({}), 2500);
    } catch {
      setCopyState({ key: attemptIdentity, value: prompt });
    }
  };
  const dispatchToController = () => {
    if (!active || handoffBusy || contextLoading || !canDispatch) return;
    const payload = buildOptimizationPayload(diagnosis, { language });
    if (!payload) return;
    return handoff.start({
      id: String(attempt.challengeId),
      title: attemptChallengeTitle(attempt) || String(attempt.challengeId),
      optimization: payload,
    }, { direct: true });
  };
  const prefillDraft = () => {
    if (!active || handoffBusy || contextLoading) return;
    const prompt = buildOptimizationPrompt(diagnosis, { language });
    if (typeof onAnalyzeScore === 'function' && (directTarget || !canDispatch)) {
      return onAnalyzeScore(prompt, 'optimization');
    }
    if (canDispatch) {
      return handoff.start({
        id: String(attempt.challengeId),
        title: attemptChallengeTitle(attempt) || String(attempt.challengeId),
        revisit: { prompt, kind: 'optimization' },
      });
    }
    return copyPrompt();
  };
  return h('section', { className: 'pg-opt-card', 'aria-label': msg('下一轮提分闭环', 'Next-round optimization') },
    h('header', { className: 'pg-opt-header' },
      h('h3', null, msg('下一轮提分闭环', 'Next-round optimization')),
      targetLabel ? h('span', { className: 'pg-opt-target', title: targetLabel }, targetLabel) : null),
    summaryLines.length ? h('ul', { className: 'pg-opt-summary' },
      summaryLines.map((line, index) => h('li', { key: `${line.kind}-${index}`, 'data-kind': line.kind }, line.text))) : null,
    contextLoading ? h('p', { className: 'pg-note pg-opt-loading', role: 'status' },
      msg('正在读取评分细目与榜首 SOTA…', 'Loading score details and public SOTA…')) : null,
    h('div', { className: 'pg-opt-input-wrap' },
      h('label', { htmlFor: constraintId, className: 'pg-sr-only' }, msg('补充约束（可选）', 'Optional constraint')),
      h('input', {
        id: constraintId,
        type: 'text',
        className: 'pg-input pg-opt-constraint',
        maxLength: 300,
        value: constraint,
        disabled: handoffBusy,
        placeholder: msg('补充约束（可选），例如：不改框架，优先修边界校验', 'Optional constraint, e.g. keep architecture, fix edge cases first'),
        onChange: (event) => setConstraint(event.target.value),
      })),
    h('div', { className: 'pg-opt-actions' },
      canDispatch ? h('button', {
        type: 'button',
        className: 'pg-button pg-primary pg-opt-dispatch',
        disabled: !active || handoffBusy || contextLoading,
        onClick: dispatchToController,
      }, handoffBusy ? msg('正在派发…', 'Dispatching…') : msg('一键派发主控提分', 'Dispatch to controller')) : null,
      canPrefill ? h('button', {
        type: 'button',
        className: canDispatch ? 'pg-button pg-opt-secondary' : 'pg-button pg-primary pg-opt-secondary',
        disabled: !active || handoffBusy || contextLoading,
        onClick: prefillDraft,
      }, msg('仅预填草稿', 'Prefill draft')) : null,
      !canDispatch ? h('button', {
        type: 'button',
        className: canPrefill ? 'pg-button pg-opt-secondary' : 'pg-button pg-primary pg-opt-secondary',
        disabled: !active || contextLoading,
        onClick: copyPrompt,
      }, copied ? msg('✓ 已复制提示词', '✓ Prompt copied') : msg('复制提分提示词', 'Copy prompt')) : null),
    h('p', { className: 'pg-opt-note' }, msg('保留已有代码与产物，仅用于分析、提分与本地验证，不会自动提交评测。', 'Keeps existing work for analysis, optimization, and local checks. Never auto-submits.')),
    h('span', { className: 'pg-sr-only', role: 'status' }, copied ? msg('已复制提分提示词', 'Optimization prompt copied') : ''),
    manualPrompt ? h('label', { className: 'pg-submit-summary' },
      msg('无法访问剪贴板。请选中下方提分提示词手动复制。', 'Clipboard access failed. Select and copy the optimization prompt manually.'),
      h('textarea', {
        className: 'pg-input',
        rows: 6,
        readOnly: true,
        value: manualPrompt,
        'aria-label': msg('提分提示词', 'Optimization prompt'),
      })) : null);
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
      setData({ scope: dataScope, items: [...byKey.values()].sort(sortSubmissionRows), baseUrl: result.baseUrl, nextCursor: result.nextCursor, busy: false, loadedAt: Date.now(),
        counts: result.submissionCounts, scoringTotals: result.scoringTotals, attentionSummary: result.attentionSummary, challenges: result.challenges, challengeTitles: result.challengeTitles, partial: result.partial });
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

function preserveObservedScoreMax(previous, incoming) {
  const order = compareAttemptRevisions(previous, incoming);
  const { scoreMax } = attemptScore(previous).scoring;
  const scoringState = incoming?.scoringState;
  return order === 0 && Number.isFinite(scoreMax) && scoreMax > 0
    && scoringState && typeof scoringState === 'object' && scoringState.scoreMax == null
    ? { ...incoming, scoringState: { ...scoringState, scoreMax } }
    : incoming;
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
  const superseded = row.attentionState === 'superseded';
  const { tone, shape, label } = submissionStatus(row.attempt, row.bundleMissing);
  return h('span', {
    className: 'pg-badge pg-submit-status',
    title: label,
    'data-tone': superseded ? 'muted' : tone,
    'data-shape': shape,
    ...(superseded ? { 'data-superseded': 'true' } : {}),
  }, h('span', { className: 'pg-submit-status-label' }, label));
}

function scoreChange(delta) {
  if (!Number.isFinite(delta)) return '—';
  return `${delta >= 0 ? '+' : ''}${compactScore(delta, 3)}`;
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
  const rawRows = (history.items || []).map((item) => relatedRow(item, tasks, attempts, owners, sessionId));
  const { now } = useLateZeroGraceTick(rawRows, active);
  const attentionStates = classifySubmissionAttention(rawRows, { now });
  const rows = rawRows.map((row, index) => ({ ...row, attentionState: attentionStates[index] }));
  const recent = rows.find(({ attempt }) => attempt.id === attemptId) || rows[0];
  return h('section', { className: 'pg-submit-task-history', 'aria-label': msg('本题提交历史', 'Challenge submission history') },
    h('header', null, h('h2', null, msg('本题提交历史', 'Challenge submission history')), h('small', null, historyContext()),
      recent ? button(msg('查看评分详情', 'View score details'), () => pick(recent.attempt), { className: 'pg-submit-link' }) : null),
    h(HistoryNotice, { history }),
    ...rows.map((row) => h('div', { key: rowKey(row.attempt), className: 'pg-submit-history-row' },
      button(`#${row.attempt.id}`, () => pick(row.attempt), { className: 'pg-submit-link' }),
      statusBadge(row),
      row.attentionState === 'superseded' ? h('small', { className: 'pg-history-superseded' }, msg('已有更新提交', 'Superseded')) : null,
      quotaBadge(row.attempt), subtypeBadge(row.attempt), relationLabel(row), h('time', null, displayTime(row.attempt.createdAt)),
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

function LinkedTaskPane({ session, link, openConversation, openError, query, account, authStatus, authRevision, active, nav, onSelectSubmission, handoff, onAnalyzeScore }) {
  usePluginLanguage();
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
      picked && account != null && authStatus === 'authenticated' && !history.accountInvalid ? h(Scorecard, { key: authRevision, row: relatedRow(picked, []), query, account, active: active && authStatus === 'authenticated' && account != null && !history.accountInvalid, handoff, onAnalyzeScore, onRefresh: setPicked, invalidateReader: history.invalidateReader, challengeHistory: history.items, scoreHistoryPartial: Boolean(!Array.isArray(history.items) || history.partial || history.nextCursor || history.error) }) : null));
}

function detailReadError(error) {
  if (error?.code === 'account_changed') return msg('账号已更改，请在连接设置中重新检测。', 'The account changed. Check sign-in again in Connection settings.');
  if (error?.code === 'authentication_required') return msg('请登录后查看评分详情。', 'Sign in to view score details.');
  if (['forbidden', 'not_found'].includes(error?.code)) return msg('无法查看这次提交的评分详情。', 'Score details are unavailable for this submission.');
  return msg('评分详情读取失败。', 'Could not load score details.');
}

function usePublicBest(attempt, query, enabled, account) {
  const [leaderboard, setLeaderboard] = React.useState({});
  const scope = useRequestScope([attempt?.baseUrl, attempt?.challengeId, query, enabled, account]);
  React.useEffect(() => {
    if (!query || !enabled || !attempt?.challengeId) return;
    const read = scope.begin('leaderboard');
    if (!read) return;
    setLeaderboard({ scope, busy: true });
    void Promise.resolve().then(() => query({
      action: 'challenge_leaderboard',
      challengeId: attempt.challengeId,
      ...(attempt.baseUrl ? { baseUrl: attempt.baseUrl } : {}),
    }, read.signal)).then((result) => {
      if (read.isCurrent()) setLeaderboard({ scope, result, settled: true });
    }).catch(() => {
      if (read.isCurrent()) setLeaderboard({ scope, settled: true });
    }).finally(read.finish);
    return () => scope.abort('leaderboard');
  }, [scope]);
  const currentBoard = leaderboard.scope === scope ? leaderboard : {};
  const publicBoard = currentBoard.result;
  const sotaLoading = Boolean(query && enabled && attempt?.challengeId && (currentBoard.busy || !currentBoard.settled));
  const topScore = publicBoard?.ok && !publicBoard.unavailable && publicBoard.challengeId === attempt?.challengeId
    && (!attempt?.baseUrl || webRootOf(publicBoard.baseUrl) === webRootOf(attempt.baseUrl))
    && publicBoard.sampleCount > 0 && Number.isFinite(publicBoard.topScore) ? publicBoard.topScore : undefined;
  return { topScore, sotaLoading, settled: Boolean(currentBoard.settled) };
}

function shareIconSvg() {
  return h('svg', { width: 14, height: 14, viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true },
    h('path', { d: 'M8 2.5v7M5.25 5.25 8 2.5l2.75 2.75M3.5 9.5v3a1 1 0 0 0 1 1h7a1 1 0 0 0 1-1v-3' }));
}

function refreshIconSvg() {
  return h('svg', { width: 14, height: 14, viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true },
    h('path', { d: 'M13 8a5 5 0 1 1-1.46-3.54M13 2.5v2.75h-2.75' }));
}

function emptyStateIconSvg(attentionEmpty) {
  return attentionEmpty
    ? h('svg', { width: 18, height: 18, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.75, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true },
      h('circle', { cx: 12, cy: 12, r: 9 }),
      h('path', { d: 'M8.5 12.25 10.75 14.5 15.5 9.75' }))
    : h('svg', { width: 18, height: 18, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.75, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true },
      h('circle', { cx: 11, cy: 11, r: 6.5 }),
      h('path', { d: 'm16 16 4 4M8.5 11h5' }));
}

function Scorecard({ externalBoard, onShare, onDetailState, hasHistoryScore = false, row, comparison, query, account, active, openTask, onRefresh, onClose, headingRef, validationFlow, openValidationController, onAnalyzeScore, handoff, openEarlier, renderFactorySlot, invalidateReader, liveMemberships, challengeHistory, scoreHistoryPartial }) {
  const language = usePluginLanguage();
  const attempt = row.attempt;
  const scope = useRequestScope([rowKey(attempt), row.observation, active, query, row.session?.id, account, validationFlow?.scope]);
  const [detail, setDetail] = React.useState({});
  const [shareState, setShareState] = React.useState({});
  const load = async (refresh = false) => {
    if (!query || !active || account == null) return;
    const read = scope.begin('detail');
    if (!read) return;
    // Preserve the current scope's loaded attempt during refresh so dimensions and details
    // never flicker or disappear while re-fetching.
    setDetail((previous) => ({
      scope,
      attempt: previous.scope === scope ? previous.attempt : undefined,
      busy: true,
    }));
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
      const observed = preserveObservedScoreMax(attempt, value);
      const order = compareAttemptRevisions(attempt, observed);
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
    return () => { scope.abort('detail'); };
  }, [scope]);
  const current = detail.scope === scope ? detail : {};
  const expectsDetail = Boolean(query && active && account != null);
  const detailLoading = Boolean(expectsDetail && (current.busy || detail.scope !== scope));
  const fresh = current.attempt && !olderDetail(attempt, current.attempt) ? current.attempt : undefined;
  const feedback = current.attempt?.scoringDetails;
  const manual = feedback?.redacted !== true && feedback?.admin_set === true;
  const value = React.useMemo(() => (
    fresh
      ? { ...attempt, ...fresh, ...refreshedAttemptFields(attempt, fresh, compareAttemptRevisions(attempt, fresh)) }
      : attempt
  ), [attempt, fresh]);
  const onDetailStateRef = React.useRef(onDetailState);
  onDetailStateRef.current = onDetailState;
  const detailKey = rowKey(attempt);
  React.useLayoutEffect(() => {
    onDetailState?.({ key: detailKey, attempt: fresh, busy: detailLoading });
  }, [onDetailState, detailKey, fresh, detailLoading]);
  React.useLayoutEffect(() => () => {
    onDetailStateRef.current?.(null);
  }, []);
  const compareAttempts = comparison?.map(({ attempt: candidate }) => rowKey(candidate) === rowKey(attempt) ? value : candidate);
  const delta = compareAttempts && compareFinalScores(...compareAttempts);
  const { finalScore, referenceScore, scoring } = attemptScore(value);
  const hasFinalScore = Number.isFinite(finalScore);
  const useInternalBoard = !externalBoard;
  const internalBoard = usePublicBest(attempt, query, Boolean(useInternalBoard && active && (hasFinalScore || hasHistoryScore)), account);
  const activeBoard = externalBoard || internalBoard;
  const sotaLoading = Boolean((hasFinalScore || (useInternalBoard && hasHistoryScore)) && activeBoard.sotaLoading);
  const topScore = activeBoard.topScore;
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
  const shareOpen = shareState.scope === scope && shareState.open === true;
  const scorecardRedacted = isScorecardRedacted(fresh) || isScorecardRedacted(value);
  const dimensions = scorecardRedacted ? [] : scoreDimensions(fresh);
  const optimizationDimensions = feedback?.redacted === true || scorecardRedacted ? [] : dimensions;
  const competitionName = value.competitionName || stateOf(row.session)?.task?.competitionName;
  const fullChallengeHistory = React.useMemo(
    () => buildScoreHistoryFromAttempts(challengeHistory, value, { partial: Boolean(scoreHistoryPartial) }),
    [challengeHistory, value, scoreHistoryPartial],
  );
  const scoreHistory = React.useMemo(
    () => buildScoreHistoryFromAttempts(challengeHistory, value, { partial: Boolean(scoreHistoryPartial), upToCurrent: true }),
    [challengeHistory, value, scoreHistoryPartial],
  );
  const isChallengeBest = React.useMemo(() => {
    if (scoreHistoryPartial && !Array.isArray(challengeHistory)) return false;
    const maxScore = fullChallengeHistory.reduce((best, pt) => (pt.score > best ? pt.score : best), -Infinity);
    return !(Number.isFinite(finalScore) && Number.isFinite(maxScore) && maxScore > finalScore);
  }, [scoreHistoryPartial, challengeHistory, fullChallengeHistory, finalScore]);
  const shareRenderKey = JSON.stringify([rowKey(value), finalScore, scoreMax, topScore, competitionName, scoreHistory, scoreHistoryPartial, isChallengeBest, Boolean(current.busy), language]);
  const source = submissionStatus(value, row.bundleMissing);
  const missing = value.bundleNotReceived === true;
  const received = platformReceivedBundle(value);
  const status = value.status || value.scoringState ? source.label : '—';
  const scoringPlatformMatches = !attempt.baseUrl || attempt.baseUrl === validationFlow?.platformBase;
  const entry = scoringPlatformMatches
    ? validationFlow?.entries.find((item) => item.attemptId === attempt.id && item.challengeId === attempt.challengeId) : undefined;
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
      h('div', { className: 'pg-score-heading-actions' },
        Number.isFinite(finalScore) ? h('button', {
          type: 'button',
          className: 'pg-button pg-score-icon-btn pg-score-share-trigger',
          'data-action': 'share-result',
          'aria-label': msg('分享战绩', 'Share result'),
          title: msg('分享战绩', 'Share result'),
          onClick: () => {
            if (!active || !scope.isCurrent()) return;
            if (typeof onShare === 'function') onShare(value);
            else setShareState({ scope, open: true });
          },
        }, shareIconSvg()) : null,
        h('button', {
          type: 'button',
          className: 'pg-button pg-score-icon-btn pg-score-refresh',
          'aria-label': msg('刷新此条提交结果', 'Refresh this submission'),
          title: msg('刷新此条提交结果', 'Refresh this submission'),
          disabled: Boolean(current.busy),
          'data-busy': current.busy ? 'true' : undefined,
          onClick: () => { if (active && scope.isCurrent()) return load(true); },
        }, refreshIconSvg()),
        onClose ? h('button', {
          type: 'button',
          className: 'pg-button pg-score-icon-btn pg-score-close',
          'aria-label': msg('关闭评分详情', 'Close scorecard'),
          title: msg('关闭评分详情', 'Close scorecard'),
          onClick: () => { if (active && scope.isCurrent()) onClose(); },
        }, h('svg', { width: 14, height: 14, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': true },
          h('path', { d: 'M4 4l8 8M12 4l-8 8', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round' }))) : null)),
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
      h('strong', null, msg('总分', 'Total'), ' ', scoreChange(delta))) : null,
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
    Number.isFinite(finalScore) ? h(ScoreOptimizationCard, {
      key: rowKey(attempt),
      attempt: value,
      finalScore,
      scoreMax,
      topScore,
      feedback,
      dimensions: optimizationDimensions,
      detailLoading,
      sotaLoading,
      handoff,
      onAnalyzeScore,
      active,
    }) : null,
    entry ? h('details', { className: 'pg-validation-details pg-score-legacy-validation' },
      h('summary', null, msg('历史验证记录', 'Historical validation record')),
      h(ValidationPanel, {
        key: rowKey(attempt),
        entry,
        readOnly: true,
        renderFactorySlot,
        ...validationActions(validationFlow, entry, attempt.id),
        openController: openValidationController && (() => openValidationController(entry)),
        openSubmission: row.session?.id === entry.taskId ? (() => openTask(entry.taskId, entry.id)) : undefined,
      })) : null,
    h('details', { className: 'pg-validation-details pg-score-facts' },
      h('summary', null, msg('提交详情', 'Submission details')),
      h('dl', null, ...[
        [msg('评测包', 'Evaluation bundle'), missing ? msg('未收到', 'Missing') : received ? msg('已接收', 'Received') : '—'],
        [msg('提交者', 'Submitter'), value.authorName || relationText(row)],
      ].map(([name, fact]) => h('div', { key: name }, h('dt', null, name), h('dd', null, fact))))),
    row.session ? h('div', { className: 'pg-actions' },
      button(msg('打开参赛任务', 'Open participation task'), () => { if (active && scope.isCurrent()) openTask(row.session.id); })) : null,
    !onShare && shareOpen && Number.isFinite(finalScore) ? h(ShareCardModal, buildScorecardShareModalProps({
      attempt: value,
      topScore,
      competitionName,
      liveMemberships,
      scoreHistory,
      ...(scoreHistoryPartial !== undefined ? { scoreHistoryPartial } : {}),
      isChallengeBest,
      subtitle: `${attemptChallengeTitle(value) || attemptChallengeTitle(attempt)} · #${attempt.id}`,
      loading: Boolean(current.busy),
      renderKey: shareRenderKey,
      onClose: () => setShareState({}),
    })) : null);
}

function HistoryDivider() {
  const resize = (handle, x) => {
    const grid = handle.parentElement;
    const width = grid.clientWidth;
    if (!width) return;
    const percent = Math.min(46, Math.max((268 / width) * 100, (x / width) * 100));
    grid.style.setProperty('--history-width', `${percent}%`);
    handle.setAttribute('aria-valuenow', Math.round(percent));
  };
  const reset = (handle) => {
    handle.parentElement.style.removeProperty('--history-width');
    handle.setAttribute('aria-valuenow', 31);
  };
  const events = {
    onPointerDown(event) {
      if (event.button !== 0 || !event.isPrimary) return;
      event.currentTarget.setPointerCapture(event.pointerId);
    },
    onPointerMove(event) {
      const handle = event.currentTarget;
      if (!handle.hasPointerCapture(event.pointerId)) return;
      const grid = handle.parentElement;
      resize(handle, event.clientX - grid.getBoundingClientRect().left - grid.clientLeft);
    },
    onDoubleClick(event) { reset(event.currentTarget); },
    onKeyDown(event) {
      const handle = event.currentTarget;
      if (event.key === 'Enter') reset(handle);
      else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
        resize(handle, handle.previousElementSibling.offsetWidth + (event.key === 'ArrowLeft' ? -16 : 16));
      } else return;
      event.preventDefault();
    },
  };
  const label = msg('调整赛题列表宽度，双击或按回车恢复默认', 'Resize list. Double-click or press Enter to reset');
  return h('div', {
    className: 'pg-history-divider',
    role: 'separator',
    tabIndex: 0,
    title: label,
    'aria-label': label,
    'aria-orientation': 'vertical',
    'aria-valuenow': 31,
    'aria-valuemax': 46,
    ...events,
  });
}

function ScorecardDrawer({ onClose, blocked = false, fallback, drawerFocus, headingNode, children }) {
  const focus = useDrawerFocus(fallback);
  const dismiss = () => { focus.restore(); onClose(); };
  focus.dismiss = () => { if (!blocked) dismiss(); };
  if (drawerFocus) drawerFocus.current = focus;
  if (headingNode?.current && !focus.title) focus.title = headingNode.current;
  React.useLayoutEffect(() => {
    if (drawerFocus) drawerFocus.current = focus;
    if (headingNode?.current) focus.title = headingNode.current;
    return () => {
      if (drawerFocus?.current === focus) drawerFocus.current = null;
    };
  }, [drawerFocus, focus, headingNode]);
  return h('div', {
    className: 'pg-history-drawer-backdrop',
    'data-drawer': 'scorecard',
    onClick: (event) => { if (event.target === event.currentTarget) dismiss(); },
  }, h('div', {
    className: 'pg-history-drawer',
    role: 'dialog',
    'aria-modal': 'true',
    'aria-label': msg('评分详情', 'Scorecard'),
    ref: (node) => { focus.dialog = node; },
  }, children));
}

function attentionAttempt(attempt, fallbackBaseUrl) {
  if (!attempt || typeof attempt !== 'object') return attempt;
  return attempt.baseUrl || !fallbackBaseUrl ? attempt : { ...attempt, baseUrl: fallbackBaseUrl };
}

function attentionEntry(row, fallbackBaseUrl) {
  const attempt = attentionAttempt(row.attempt, fallbackBaseUrl);
  return attempt === row.attempt ? row : { ...row, attempt };
}

function attentionIdKey(attempt, fallbackBaseUrl) {
  return JSON.stringify([String(attempt?.challengeId ?? ''), attempt?.id, attempt?.baseUrl ?? fallbackBaseUrl ?? '']);
}

function useLateZeroGraceTick(rows, active) {
  const [graceTick, setGraceTick] = React.useState(0);
  const now = Date.now();
  const graceExpiry = nextLateZeroGraceExpiry(rows, { now });
  React.useEffect(() => {
    if (!active || graceExpiry === undefined) return;
    const delay = Math.max(1, graceExpiry - Date.now());
    const timer = setTimeout(() => {
      setGraceTick((tick) => tick + 1);
    }, delay);
    return () => clearTimeout(timer);
  }, [active, graceExpiry, graceTick]);
  return { now, graceTick, graceExpiry };
}

function ScoringPane({ history, direct = false, account, challenge, status, onResetFilters, query, attempts, tasks, owners, openTask, active, picked, pickedOpenDrawer = false, pickedFilter, setPicked, compare, setCompare, headingRef, validationFlow, openValidationController, onAnalyzeScore, handoff, onSelectSubmission, renderFactorySlot, liveMemberships }) {
  const language = usePluginLanguage();
  const scope = useRequestScope([account, query, active, history.accountInvalid]);
  const [updates, setUpdates] = React.useState({});
  const focusScore = React.useRef(null);
  const drawerFocus = React.useRef(null);
  const headingNode = React.useRef(null);
  const rowButtons = React.useRef(new Map());
  const assignHeading = React.useCallback((node) => {
    headingNode.current = node;
    if (typeof headingRef === 'function') headingRef(node);
    else if (headingRef) headingRef.current = node;
    if (drawerFocus.current) drawerFocus.current.title = node;
  }, [headingRef]);
  const observedRow = React.useCallback((item) => {
    const row = relatedRow(item, tasks, attempts, owners);
    const update = updates.scope === scope ? updates.items[rowKey(item)] : undefined;
    return update?.observation === row.observation ? { ...row, attempt: update.attempt } : row;
  }, [tasks, attempts, owners, updates, scope]);
  const observedRows = React.useMemo(() => history.items?.map(observedRow), [history.items, observedRow]);
  const loadedAttentionKeys = React.useMemo(
    () => new Set((observedRows || []).map(({ attempt }) => attentionIdKey(attempt, history.baseUrl))),
    [observedRows, history.baseUrl],
  );
  const unloadedSuperseding = React.useMemo(() => (
    Array.isArray(history.attentionSummary?.superseding)
      ? history.attentionSummary.superseding
        .map((ref) => attentionAttempt(ref, history.baseUrl))
        .filter((ref) => ref && !loadedAttentionKeys.has(attentionIdKey(ref, history.baseUrl)))
      : []
  ), [history.attentionSummary, history.baseUrl, loadedAttentionKeys]);
  const unloadedTransient = React.useMemo(() => (
    Array.isArray(history.attentionSummary?.transientLateZero)
      ? history.attentionSummary.transientLateZero
        .map((ref) => attentionAttempt(ref, history.baseUrl))
        .filter((ref) => ref && Number.isFinite(ref.graceExpiresAt) && !loadedAttentionKeys.has(attentionIdKey(ref, history.baseUrl)))
      : []
  ), [history.attentionSummary, history.baseUrl, loadedAttentionKeys]);
  const unloadedAnomalies = React.useMemo(() => {
    const raw = Array.isArray(history.attentionSummary?.anomalies)
      ? history.attentionSummary.anomalies
      : Array.isArray(history.attentionSummary?.active)
        ? history.attentionSummary.active
        : [];
    return raw
      .map((ref) => attentionAttempt(ref, history.baseUrl))
      .filter((ref) => ref && !loadedAttentionKeys.has(attentionIdKey(ref, history.baseUrl)));
  }, [history.attentionSummary, history.baseUrl, loadedAttentionKeys]);
  const graceCandidates = React.useMemo(
    () => (unloadedTransient.length ? [...(observedRows || []), ...unloadedTransient] : observedRows),
    [observedRows, unloadedTransient],
  );
  const { now, graceTick, graceExpiry } = useLateZeroGraceTick(graceCandidates, active);
  const effectiveUnloadedSuperseding = React.useMemo(() => {
    if (!unloadedTransient.length) return unloadedSuperseding;
    const matured = unloadedTransient.filter((ref) => now >= ref.graceExpiresAt);
    return matured.length ? [...unloadedSuperseding, ...matured] : unloadedSuperseding;
  }, [unloadedSuperseding, unloadedTransient, graceTick, graceExpiry]);
  const loaded = React.useMemo(() => {
    if (!observedRows) return undefined;
    const entries = observedRows.map((row) => attentionEntry(row, history.baseUrl));
    const states = classifySubmissionAttention(entries, { externalSuperseding: effectiveUnloadedSuperseding, now });
    return observedRows.map((row, index) => ({ ...row, attentionState: states[index] }));
  }, [observedRows, history.baseUrl, effectiveUnloadedSuperseding, graceTick, graceExpiry]);
  const scoringTotals = history.scoringTotals && { ...history.scoringTotals };
  if (scoringTotals && loaded) {
    let afterActive = 0;
    for (const [index, row] of loaded.entries()) {
      const previous = history.items[index];
      const before = submissionStatus(previous).key;
      const after = submissionStatus(row.attempt, row.bundleMissing).key;
      scoringTotals.final += Number(after === 'final') - Number(before === 'final');
      if (row.attentionState === 'active') afterActive += 1;
    }
    if (!history.nextCursor) {
      scoringTotals.attention = afterActive;
    } else if (history.attentionSummary) {
      const loadedEntries = loaded.map((row) => attentionEntry(row, history.baseUrl));
      const unloadedStillActive = countUnsupersededAttentionRefs(unloadedAnomalies, loadedEntries, {
        externalSuperseding: effectiveUnloadedSuperseding,
        now,
      });
      scoringTotals.attention = afterActive + unloadedStillActive;
    } else {
      const beforeEntries = history.items.map((item) => attentionAttempt(item, history.baseUrl));
      const beforeStates = classifySubmissionAttention(beforeEntries, { now: history.loadedAt ?? now });
      const beforeActive = beforeStates.filter((state) => state === 'active').length;
      scoringTotals.attention = Math.max(0, scoringTotals.attention + (afterActive - beforeActive));
    }
  }
  const totals = submissionTotals(loaded, { ...history, scoringTotals, externalSuperseding: effectiveUnloadedSuperseding }, new Date(now));
  const [grouped, setGrouped] = React.useState(true);
  const [search, setSearch] = React.useState('');
  const [reading, setReading] = React.useState(Boolean(direct || picked));
  const [drawerOpen, setDrawerOpen] = React.useState(Boolean(direct || pickedOpenDrawer));
  const [rowShare, setRowShare] = React.useState({});
  const rowShareRef = React.useRef(rowShare);
  rowShareRef.current = rowShare;
  const hasBaseFinalRef = React.useRef(false);
  const drawerDetailRef = React.useRef({});
  const [drawerDetail, setDrawerDetail] = React.useState({});
  const [refreshingRows, setRefreshingRows] = React.useState({ scope: null, tokens: {} });
  const activeRefreshing = refreshingRows.scope === scope ? refreshingRows.tokens : {};
  const selectionFilter = React.useRef(null);
  const filterKey = JSON.stringify([search, challenge, status, grouped]);
  const returnToList = React.useRef(false);
  const listFocus = React.useRef(null);
  const listRef = React.useRef(null);
  const searchInputRef = React.useRef(null);
  const backButtonRef = React.useRef(null);
  const listItemButtons = React.useRef(new Map());
  const panel = React.useRef(null);
  React.useLayoutEffect(() => {
    if (direct) { selectionFilter.current = filterKey; setReading(true); setDrawerOpen(true); }
  }, [direct]);
  const term = search.trim().toLowerCase();
  const filtered = (loaded || []).filter((row) => (!challenge || row.attempt.challengeId === challenge)
    && (!term || (/^#\d+$/.test(term) ? `#${row.attempt.id}` === term
      : (attemptChallengeTitle(row.attempt) || '').toLowerCase().includes(term)
        || String(row.attempt.challengeId).toLowerCase().includes(term) || String(row.attempt.id).includes(term)))
    && (!status || (status === 'attention'
      ? row.attentionState === 'active'
      : submissionStatus(row.attempt, row.bundleMissing).key === status)));
  const available = React.useMemo(() => new Map((loaded || []).map((row) => [rowKey(row.attempt), row])), [loaded]);
  const selectedRows = compare.map((key) => available.get(key)).filter(Boolean);
  const requested = React.useMemo(() => {
    if (!picked) return undefined;
    const matched = available.get(rowKey(picked));
    if (matched) return matched;
    const row = observedRow(picked);
    const attentionPeers = (loaded || []).map((entry) => attentionEntry(entry, history.baseUrl));
    return {
      ...row,
      attentionState: submissionAttentionState(
        attentionAttempt(row.attempt, history.baseUrl),
        attentionPeers,
        { bundleMissing: row.bundleMissing, externalSuperseding: effectiveUnloadedSuperseding, now },
      ),
    };
  }, [picked, available, observedRow, loaded, history.baseUrl, effectiveUnloadedSuperseding, graceTick, graceExpiry]);
  const [dismissed, setDismissed] = React.useState(null);
  const hideDefault = dismissed?.scope === scope && dismissed.challenge === challenge && dismissed.status === status;
  const eligible = requested && (
    direct
    || selectionFilter.current === filterKey
    || (!term && (!pickedFilter || (pickedFilter.challenge === (challenge || '') && pickedFilter.status === (status || ''))))
    || filtered.some(({ attempt }) => rowKey(attempt) === rowKey(requested.attempt))
  );
  const focused = history.accountInvalid ? undefined : (eligible && requested) || (hideDefault ? undefined : filtered[0]);
  const comparison = selectedRows.length === 2
    && selectedRows.every(({ attempt }) => attempt.challengeId === focused?.attempt.challengeId && attempt.baseUrl === focused.attempt.baseUrl)
    ? selectedRows : undefined;
  const focusedKey = focused && rowKey(focused.attempt);
  const focusListTarget = () => {
    const canFocus = (node) => Boolean(node && typeof node.focus === 'function' && node.isConnected !== false);
    const isVisible = (node) => canFocus(node) && (typeof node.getClientRects !== 'function' || node.getClientRects().length > 0);
    const activeListItemKey = focused ? (grouped ? groupKey(focused.attempt) : focusedKey) : undefined;
    const candidates = [
      listFocus.current,
      activeListItemKey ? listItemButtons.current.get(activeListItemKey) : null,
      listRef.current?.querySelector?.('.pg-history-item[aria-pressed="true"]'),
      listRef.current?.querySelector?.('.pg-history-item'),
      listItemButtons.current.values().next().value,
      searchInputRef.current,
      listRef.current?.querySelector?.('input[type="search"]'),
    ];
    return candidates.find(isVisible) || candidates.find(canFocus);
  };
  React.useLayoutEffect(() => {
    if (reading) (backButtonRef.current || panel.current?.querySelector?.('.pg-history-back'))?.focus?.();
    if (!reading && returnToList.current) {
      returnToList.current = false;
      focusListTarget()?.focus?.({ preventScroll: true });
    }
  }, [reading]);
  React.useLayoutEffect(() => {
    if (focusScore.current !== focusedKey || !headingRef?.current) return;
    focusScore.current = null;
    headingRef.current.focus();
  }, [focusedKey, headingRef]);
  const table = useRequestScope([scope, challenge, status, JSON.stringify(filtered.map(({ attempt }) => rowKey(attempt)))]);
  const groupRows = focused ? loaded?.filter(({ attempt }) => attempt.challengeId === focused.attempt.challengeId
    && attempt.baseUrl === focused.attempt.baseUrl) ?? [] : [];
  const toggle = (key) => {
    if (!active || !table.isCurrent()) return;
    const valid = new Set(groupRows.map((row) => rowKey(row.attempt)));
    setCompare((previous) => previous.includes(key) ? previous.filter((item) => item !== key)
      : [...previous.filter((item) => valid.has(item)).slice(-1), key]);
  };
  const pick = (attempt, moveFocus = false, { openDrawer: shouldOpenDrawer = false } = {}) => {
    if (!active || !table.isCurrent()) return;
    onSelectSubmission?.();
    if (focused?.attempt.challengeId !== attempt.challengeId) setCompare([]);
    if (moveFocus && rowKey(attempt) === focusedKey) headingRef?.current?.focus();
    setDismissed(null);
    selectionFilter.current = filterKey;
    if (moveFocus) focusScore.current = rowKey(attempt);
    setDrawerOpen(Boolean(shouldOpenDrawer));
    setPicked(attempt, { openDrawer: Boolean(shouldOpenDrawer), filter: { challenge: challenge || '', status: status || '' } });
  };
  const goBack = () => {
    returnToList.current = reading;
    setReading(false);
    setDrawerOpen(false);
  };
  const closeDrawer = () => {
    if (!active || !table.isCurrent()) return;
    drawerFocus.current?.restore?.();
    onSelectSubmission?.();
    setDrawerOpen(false);
    if (focused) {
      setPicked(focused.attempt, { openDrawer: false, filter: { challenge: challenge || '', status: status || '' } });
    }
  };
  const close = () => {
    if (!active || !table.isCurrent()) return;
    if (grouped && drawerOpen) {
      closeDrawer();
      return;
    }
    onSelectSubmission?.();
    goBack();
    setPicked(null);
    setDismissed({ scope, challenge, status });
  };
  const commitAttemptUpdate = (baseAttempt, observation, incoming) => {
    if (!scope.isCurrent() || !incoming) return;
    const key = rowKey(baseAttempt);
    setUpdates((previous) => {
      const items = previous.scope === scope ? previous.items : {};
      const existing = items[key]?.observation === observation ? items[key].attempt : baseAttempt;
      const observed = preserveObservedScoreMax(existing, incoming);
      if (olderDetail(existing, observed)) return previous;
      const order = compareAttemptRevisions(existing, observed);
      const merged = { ...existing, ...refreshedAttemptFields(existing, observed, order) };
      return {
        scope,
        items: {
          ...items,
          [key]: { observation, attempt: merged },
        },
      };
    });
  };
  const refreshRow = async (row) => {
    if (!query || !active || account == null) return;
    const attempt = row.attempt;
    const key = rowKey(attempt);
    const read = scope.begin(`row-refresh:${key}`);
    if (!read) return;
    setRefreshingRows((previous) => ({
      scope,
      tokens: {
        ...(previous.scope === scope ? previous.tokens : {}),
        [key]: read,
      },
    }));
    try {
      const value = await query({
        action: 'attempt',
        attemptId: attempt.id,
        challengeId: attempt.challengeId,
        includeScoringDetails: true,
        expectedAccountId: String(account),
        ...(attempt.baseUrl ? { baseUrl: attempt.baseUrl } : {}),
      }, read.signal);
      if (!read.isCurrent()) return;
      if (value?.ok === false) {
        if (readerUnavailable(value.error?.code)) history.invalidateReader?.(value.error.code);
        return;
      }
      if (Number(value?.id) !== attempt.id || String(value.challengeId) !== attempt.challengeId
        || (attempt.baseUrl && value.baseUrl && value.baseUrl !== attempt.baseUrl)) return;
      commitAttemptUpdate(attempt, row.observation, value);
    } catch {
      // Quietly recover the row icon state on transient failure.
    } finally {
      setRefreshingRows((previous) => {
        if (previous.scope !== scope || previous.tokens[key] !== read) return previous;
        const tokens = { ...previous.tokens };
        delete tokens[key];
        return { scope, tokens };
      });
      read.finish();
    }
  };
  const handleDetailState = React.useCallback((next) => {
    const previous = drawerDetailRef.current;
    const updated = next ? { scope, ...next } : { scope };
    if (previous.scope === updated.scope && previous.key === updated.key
      && previous.busy === updated.busy && previous.attempt === updated.attempt) {
      return;
    }
    drawerDetailRef.current = updated;
    const activeModal = rowShareRef.current;
    const shareRelevant = activeModal.scope === scope
      && (!next || activeModal.mode === 'challenge' || activeModal.key === next.key || previous.key === activeModal.key);
    const previousFinal = Boolean(previous.attempt && Number.isFinite(attemptScore(previous.attempt).finalScore));
    const nextFinal = Boolean(updated.attempt && Number.isFinite(attemptScore(updated.attempt).finalScore));
    if (shareRelevant || (!hasBaseFinalRef.current && previousFinal !== nextFinal)) {
      setDrawerDetail(updated);
    }
  }, [scope]);
  const openShareFor = (attempt, { mode = 'submission' } = {}) => {
    if (!active || !scope.isCurrent() || !attempt) return;
    setRowShare({
      scope,
      key: rowKey(attempt),
      challengeKey: groupKey(attempt),
      fallbackAttempt: attempt,
      mode,
    });
  };
  const trail = buildTrail({ rows: groupRows.map(({ attempt }) => attempt) });
  const records = new Set(trail.lanes.flatMap((lane) => lane.points.filter((point) => point.record).map((point) => point.id)));
  const [onlyScores, showScores] = React.useState(false);
  const scored = groupRows.filter(({ attempt }) => Number.isFinite(attemptScore(attempt).finalScore));
  const partial = Boolean(history.partial || history.nextCursor || history.error);
  const historyLoaded = Array.isArray(history.items);
  const shareHistoryPartial = partial || !historyLoaded;
  const displayed = onlyScores ? scored : groupRows;
  const latestDetail = drawerDetailRef.current.scope === scope ? drawerDetailRef.current : drawerDetail;
  const focusedDetail = focused && latestDetail.scope === scope && latestDetail.key === focusedKey
    ? latestDetail : undefined;
  const hasBaseFinalScore = Boolean(
    scored.length > 0
    || (focused && Number.isFinite(attemptScore(focused.attempt).finalScore)),
  );
  hasBaseFinalRef.current = hasBaseFinalScore;
  const hasChallengeFinalScore = Boolean(
    hasBaseFinalScore
    || (focusedDetail?.attempt && Number.isFinite(attemptScore(focusedDetail.attempt).finalScore)),
  );
  const boardState = usePublicBest(focused?.attempt, query, Boolean(active && focused && hasChallengeFinalScore), account);
  const topScore = boardState.topScore;
  const activeShare = rowShare.scope === scope && focused && groupKey(focused.attempt) === rowShare.challengeKey
    ? rowShare : undefined;
  const pickFresherAttempt = (base, candidate) => {
    if (!candidate) return base;
    if (!base) return candidate;
    if (olderDetail(base, candidate)) return base;
    const observed = preserveObservedScoreMax(base, candidate);
    const order = compareAttemptRevisions(base, observed);
    return { ...base, ...observed, ...refreshedAttemptFields(base, observed, order) };
  };
  let challengeBestAttempt;
  let challengeBestScore = -Infinity;
  for (const row of groupRows) {
    const candidate = focusedDetail?.attempt && rowKey(row.attempt) === focusedDetail.key
      ? pickFresherAttempt(row.attempt, focusedDetail.attempt)
      : row.attempt;
    const { finalScore } = attemptScore(candidate);
    if (Number.isFinite(finalScore) && finalScore > challengeBestScore) {
      challengeBestScore = finalScore;
      challengeBestAttempt = candidate;
    }
  }
  if (!challengeBestAttempt && focused) {
    const candidate = focusedDetail?.attempt
      ? pickFresherAttempt(focused.attempt, focusedDetail.attempt)
      : focused.attempt;
    if (Number.isFinite(attemptScore(candidate).finalScore)) {
      challengeBestAttempt = candidate;
    }
  }
  const rowShareIsChallenge = activeShare?.mode === 'challenge';
  const effectiveShareKey = rowShareIsChallenge && challengeBestAttempt
    ? rowKey(challengeBestAttempt)
    : activeShare?.key;
  const matchingDrawerDetail = activeShare && latestDetail.scope === scope && latestDetail.key === effectiveShareKey
    ? latestDetail : undefined;
  const rowShareRow = activeShare
    ? (available.get(effectiveShareKey)
      || (focused && rowKey(focused.attempt) === effectiveShareKey ? focused : undefined)
      || observedRow(rowShareIsChallenge && challengeBestAttempt ? challengeBestAttempt : activeShare.fallbackAttempt))
    : undefined;
  let rowShareAttempt = activeShare
    ? (rowShareIsChallenge && challengeBestAttempt ? challengeBestAttempt : available.get(effectiveShareKey)?.attempt)
    : undefined;
  if (activeShare && focused && rowKey(focused.attempt) === effectiveShareKey) {
    rowShareAttempt = pickFresherAttempt(rowShareAttempt, focused.attempt);
  }
  if (matchingDrawerDetail?.attempt) {
    rowShareAttempt = pickFresherAttempt(rowShareAttempt, matchingDrawerDetail.attempt);
  }
  if (activeShare && !rowShareAttempt) {
    rowShareAttempt = rowShareRow?.attempt;
  }
  const rowShareFinalScore = rowShareAttempt ? attemptScore(rowShareAttempt).finalScore : undefined;
  const showRowShare = Boolean(activeShare && rowShareAttempt && Number.isFinite(rowShareFinalScore));
  React.useLayoutEffect(() => {
    if (rowShare.scope === scope && !showRowShare) setRowShare({});
  }, [rowShare, scope, showRowShare]);
  const rowShareLoading = Boolean(boardState.sotaLoading || matchingDrawerDetail?.busy || (history.busy && !historyLoaded));
  const rowShareCompetition = rowShareAttempt?.competitionName || stateOf(rowShareRow?.session)?.task?.competitionName;
  const shareChallengeRows = React.useMemo(
    () => (activeShare
      ? (loaded || []).filter(({ attempt }) => groupKey(attempt) === activeShare.challengeKey).map((item) => item.attempt)
      : []),
    [loaded, activeShare?.challengeKey],
  );
  const rowShareFullHistory = React.useMemo(
    () => (showRowShare ? buildScoreHistoryFromAttempts(shareChallengeRows, rowShareAttempt, { partial: shareHistoryPartial }) : []),
    [shareChallengeRows, showRowShare, rowShareAttempt, shareHistoryPartial],
  );
  const rowShareHistory = React.useMemo(
    () => (showRowShare
      ? (rowShareIsChallenge
        ? rowShareFullHistory
        : buildScoreHistoryFromAttempts(shareChallengeRows, rowShareAttempt, { partial: shareHistoryPartial, upToCurrent: true }))
      : []),
    [showRowShare, rowShareIsChallenge, rowShareFullHistory, shareChallengeRows, rowShareAttempt, shareHistoryPartial],
  );
  const rowShareIsChallengeBest = React.useMemo(() => {
    if (!showRowShare) return true;
    if (!historyLoaded) return false;
    const maxScore = rowShareFullHistory.reduce((best, pt) => (pt.score > best ? pt.score : best), -Infinity);
    return !(Number.isFinite(rowShareFinalScore) && Number.isFinite(maxScore) && maxScore > rowShareFinalScore);
  }, [showRowShare, historyLoaded, rowShareFullHistory, rowShareFinalScore]);
  const tableView = h('div', { className: 'pg-submit-table-scroll', role: 'region', tabIndex: 0,
    'aria-label': msg('提交历史表格', 'Submission history table') }, h('table', null,
    h('thead', null, h('tr', null, ...[msg('对比', 'Compare'), msg('编号', 'ID'), msg('状态', 'Status'),
      msg('关联', 'Link'), msg('时间', 'Time'), msg('分数', 'Score'), msg('操作', 'Actions')].map((label) => h('th', { key: label, scope: 'col' }, label)))),
    h('tbody', null, ...displayed.map((row) => {
      const attempt = row.attempt;
      const key = rowKey(attempt);
      const scoring = attemptScore(attempt);
      const hasScore = Number.isFinite(scoring.finalScore);
      const rowBusy = Boolean(activeRefreshing[key]);
      const selected = focused && rowKey(focused.attempt) === key;
      return h('tr', { key, 'data-selected': selected,
        onClick: (event) => { if (!event.target.closest?.('button,input,a')) pick(attempt, true, { openDrawer: true }); } },
        h('td', null, h('input', { type: 'checkbox', checked: compare.includes(key), onChange: () => toggle(key),
          'aria-label': msg(`对比提交 #${attempt.id}`, `Compare submission #${attempt.id}`) })),
        h('td', null, button(`#${attempt.id}`, () => pick(attempt, true, { openDrawer: true }), {
          className: 'pg-submit-link',
          'aria-pressed': selected,
          ref: (node) => {
            if (node) rowButtons.current.set(key, node);
            else rowButtons.current.delete(key);
          },
        })),
        h('td', null, h('div', { className: 'pg-submit-status-stack' },
          statusBadge(row),
          row.attentionState === 'superseded'
            ? h('small', { className: 'pg-history-superseded' }, msg('已有更新提交', 'Superseded'))
            : null,
          records.has(attempt.id) ? h('small', { className: 'pg-history-record' }, msg('刷新最高', 'New best')) : null,
          quotaBadge(attempt) || subtypeBadge(attempt)
            ? h('div', { className: 'pg-submit-status-tags' }, quotaBadge(attempt), subtypeBadge(attempt))
            : null)),
        h('td', null, relationLabel(row)),
        h('td', null, h('time', null, displayTime(attempt.createdAt))),
        h('td', { className: scoring.referenceScore !== undefined ? 'pg-submit-reference-score' : undefined },
          historyScore(scoring.finalScore ?? scoring.referenceScore, scoring.scoring.scoreMax)),
        h('td', { className: 'pg-history-row-actions' },
          h('div', { className: 'pg-history-row-action-btns' },
            hasScore ? h('button', {
              type: 'button',
              className: 'pg-button pg-score-icon-btn pg-history-row-share',
              'data-action': 'row-share',
              'aria-label': msg(`分享提交 #${attempt.id}`, `Share submission #${attempt.id}`),
              title: msg('分享战绩', 'Share result'),
              onClick: (event) => {
                event.stopPropagation?.();
                openShareFor(attempt);
              },
            }, shareIconSvg()) : null,
            h('button', {
              type: 'button',
              className: 'pg-button pg-score-icon-btn pg-score-refresh pg-history-row-refresh',
              'data-action': 'row-refresh',
              'aria-label': msg(`刷新提交 #${attempt.id}`, `Refresh submission #${attempt.id}`),
              title: msg('刷新此条提交结果', 'Refresh this submission'),
              disabled: rowBusy,
              'data-busy': rowBusy ? 'true' : undefined,
              onClick: (event) => {
                event.stopPropagation?.();
                if (active && scope.isCurrent()) void refreshRow(row);
              },
            }, refreshIconSvg()))));
    }))));
  const focusedAttempt = focused?.attempt;
  const focusedObservation = focused?.observation;
  const scorecard = focused ? h(Scorecard, {
    externalBoard: boardState,
    onShare: openShareFor,
    onDetailState: handleDetailState,
    hasHistoryScore: hasChallengeFinalScore,
    row: focused,
    comparison,
    query,
    account,
    active,
    openTask,
    headingRef: assignHeading,
    onClose: close,
    validationFlow,
    openValidationController,
    onAnalyzeScore,
    handoff,
    invalidateReader: history.invalidateReader,
    openEarlier: (attempt) => pick(attempt, true, { openDrawer: true }),
    renderFactorySlot,
    liveMemberships,
    challengeHistory: groupRows.map((item) => item.attempt),
    scoreHistoryPartial: shareHistoryPartial,
    onRefresh: (value) => commitAttemptUpdate(focusedAttempt, focusedObservation, value),
  }) : null;
  const groups = buildGroups((loaded || []).map((row) => row.attempt));
  const byGroup = new Map(groups.map((group) => [group.key, group]));
  const listed = grouped ? [...Map.groupBy(filtered, (row) => groupKey(row.attempt)).values()].map((rows) => rows[0]) : filtered;
  const hasStatusFilter = Boolean(status && status !== 'all');
  const hasChallengeFilter = Boolean(challenge);
  const hasSearchFilter = Boolean(term);
  const canResetFilters = Boolean(hasSearchFilter || ((hasStatusFilter || hasChallengeFilter) && typeof onResetFilters === 'function'));
  const attentionEmpty = status === 'attention' && !hasSearchFilter;
  const isFilteredEmpty = Boolean(loaded?.length && !listed.length);
  const resetFilters = () => {
    if (!active || !scope.isCurrent()) return;
    selectionFilter.current = null;
    setSearch('');
    setDismissed(null);
    setReading(false);
    setDrawerOpen(false);
    onResetFilters?.();
  };
  return h('div', { className: 'pg-submit-scoring pg-history', 'data-reading': Boolean(focused && reading), 'data-history-mode': grouped ? 'challenge' : 'submission' },
    h('div', { className: 'pg-history-top' },
      h('h2', null, msg('提交历史', 'Submission history')),
      h('small', null, history.busy ? msg('正在刷新…', 'Refreshing…') : msg('全部赛题统计', 'All challenges')),
      h('dl', { className: 'pg-submit-totals' }, ...[
        [msg('累计提交', 'Submissions'), totals.total, msg('当前账号在所有赛题的提交次数，不受列表筛选影响。', 'All submissions for this account, regardless of filters.')],
        [msg('今天', 'Today'), totals.today, msg('按北京时间统计今天的提交次数。', 'Submissions today in Beijing time.')],
        [msg('已评分', 'Scored'), totals.final, msg('已获得最终成绩的提交次数。', 'Submissions with a final score.')],
        [msg('需处理', 'Needs attention'), totals.attention, msg('按未解决的异常提交统计（如未收到评测包、上传未确认等）。同题有更新提交已接收评测包或已出分后，旧异常不再计入。', 'Counts active anomalous submissions (such as missing bundles or unconfirmed uploads). Earlier anomalies are excluded once a newer submission on the same challenge receives a bundle or scores.')],
      ].map(([label, value, hint]) => h('div', { key: label, tabIndex: 0, 'aria-description': hint, 'data-hint': hint },
        h('dt', null, label), h('dd', null, value ?? '—'))))),
    h(HistoryNotice, { history }),
    h('div', { className: 'pg-submit-scoring-grid', 'data-score-dismissed': !focused },
      h('section', { className: 'pg-history-list', 'aria-label': msg('提交历史', 'Submission history'), ref: listRef },
        h('div', { className: 'pg-history-search' },
          h('div', { className: 'pg-history-switch', role: 'group', 'aria-label': msg('列表显示方式', 'List view') },
            ...[[true, msg('按赛题', 'By challenge')], [false, msg('按提交', 'By submission')]].map(([value, label]) =>
              button(label, () => { setGrouped(value); setDismissed(null); goBack(); }, { key: String(value), 'aria-pressed': value === grouped }))),
          h('input', {
            type: 'search',
            ref: searchInputRef,
            value: search,
            placeholder: challenge || status
              ? msg('在筛选结果中搜索赛题或编号', 'Search filtered titles or IDs')
              : msg('搜索赛题或提交编号', 'Search challenge or submission ID'),
            'aria-label': msg('搜索赛题或提交编号', 'Search challenge or submission ID'),
            onChange: (event) => { selectionFilter.current = null; setSearch(event.target.value); setDismissed(null); setReading(false); setDrawerOpen(false); },
          }),
          h('small', { className: 'pg-history-count', 'aria-live': 'polite' },
            grouped
              ? (partial
                ? msg(`已加载 · ${listed.length} 道赛题（展示最佳分）`, `Loaded · ${listed.length} challenges (best score)`)
                : msg(`${listed.length} 道赛题（展示最佳分）`, `${listed.length} challenges (best score)`))
              : (partial
                ? msg(`已加载 · ${listed.length} 次提交`, `Loaded · ${listed.length} submissions`)
                : msg(`${listed.length} 次提交`, `${listed.length} submissions`)),
            h('span', null, msg('最近提交优先', 'Newest first')))),
        h('div', { className: 'pg-history-items', 'data-empty': isFilteredEmpty ? 'true' : undefined },
          ...listed.map((row) => {
            const { attempt, bundleMissing, attentionState } = row;
            const group = byGroup.get(groupKey(attempt));
            const lanes = grouped && group ? buildTrail(group).lanes : [];
            const best = lanes.length === 1 ? lanes[0].best : undefined;
            const score = grouped ? best?.score : attemptScore(attempt).finalScore;
            const activeRow = grouped ? focused && groupKey(focused.attempt) === groupKey(attempt) : focusedKey === rowKey(attempt);
            const count = group?.rows.length ?? 1;
            const attention = grouped ? (group?.rows.filter((item) => available.get(rowKey(item))?.attentionState === 'active').length ?? 0) : 0;
            const statusText = submissionStatus(attempt, bundleMissing).label;
            const superseded = attentionState === 'superseded';
            const trailingBadge = grouped
              ? (attention
                ? h('small', { className: 'pg-history-alert' }, msg(`${attention} 待处理`, `${attention} need attention`))
                : !Number.isFinite(score) && lanes.length <= 1
                  ? h('small', null, statusText)
                  : null)
              : superseded
                ? h('span', { className: 'pg-history-sub-status', 'data-superseded': 'true' },
                  statusBadge(row),
                  h('small', { className: 'pg-history-superseded' }, msg('已有更新提交', 'Superseded')))
                : h('small', null, statusText);
            const itemKey = grouped ? groupKey(attempt) : rowKey(attempt);
            return h('button', {
              key: itemKey,
              type: 'button',
              className: 'pg-history-item',
              'aria-pressed': Boolean(activeRow),
              ref: (node) => {
                if (node) listItemButtons.current.set(itemKey, node);
                else listItemButtons.current.delete(itemKey);
              },
              onClick: (event) => {
                listFocus.current = event.currentTarget;
                showScores(false);
                pick(attempt, false, { openDrawer: false });
                setReading(true);
                if (panel.current) panel.current.scrollTop = 0;
              },
            },
            h('span', { className: 'pg-history-title' },
              h('strong', { title: attemptChallengeTitle(attempt) || attempt.challengeId }, attemptChallengeTitle(attempt) || attempt.challengeId),
              h('b', null, lanes.length > 1 ? msg('多种分制', 'Mixed scales') : formatAttemptScore(
                Number.isFinite(score) ? compactScore(score, 2) : undefined,
                grouped ? lanes[0]?.scoreMax : attemptScore(attempt).scoring.scoreMax) || '—')),
            h('span', { className: 'pg-history-meta' },
              h('small', null, grouped ? msg(`${count} 次提交`, `${count} submissions`) : `#${attempt.id}`),
              h('time', null, displayTime(attempt.createdAt)),
              trailingBadge));
          }),
          isFilteredEmpty ? h('div', {
            className: 'pg-history-empty',
            role: 'status',
            'data-kind': attentionEmpty ? 'attention' : 'filtered',
          },
          h('span', { className: 'pg-history-empty-icon', 'aria-hidden': true }, emptyStateIconSvg(attentionEmpty)),
          h('p', { className: 'pg-history-empty-title' }, attentionEmpty
            ? msg('当前没有需要处理的异常提交', 'No submissions need attention')
            : msg('没有匹配的提交', 'No matching submissions')),
          h('p', { className: 'pg-history-empty-desc' }, attentionEmpty
            ? (canResetFilters
              ? msg('当前范围内没有待处理的异常记录，可重置筛选查看全部提交。', 'No active anomalies in this view. Reset filters to see all submissions.')
              : msg('当前范围内没有待处理的异常记录。', 'No active anomalies in this view.'))
            : (canResetFilters
              ? msg('可调整筛选或搜索条件，或一键重置筛选查看全部记录。', 'Try adjusting your filters or search, or reset filters to view all submissions.')
              : msg('可尝试切换视图或刷新提交记录。', 'Try switching views or refreshing submission history.'))),
          canResetFilters ? button(msg('重置筛选', 'Reset filters'), resetFilters, {
            className: 'pg-button pg-history-empty-reset',
            'data-action': 'reset-filters',
          }) : null) : null),
        history.nextCursor ? h('footer', { className: 'pg-history-list-footer' },
          h('span', null, totals.total != null
            ? msg(`已加载 ${loaded.length} / ${totals.total} 条`, `Loaded ${loaded.length} / ${totals.total}`)
            : msg(`已加载 ${loaded.length} 条`, `Loaded ${loaded.length}`)),
          button(loadMoreLabel(history.busy), history.loadMore, { disabled: history.busy })) : null),
      focused ? h(HistoryDivider) : null,
      focused ? h('div', { className: 'pg-history-panel-wrap' },
        grouped ? h('section', { className: 'pg-history-panel', ref: panel },
          button(msg('‹ 返回列表', '‹ Back to list'), goBack, { className: 'pg-button pg-history-back', ref: backButtonRef }),
          h('div', { className: 'pg-history-panel-head' },
            h('div', { className: 'pg-history-panel-title' },
              h('h2', null, attemptChallengeTitle(focused.attempt)),
              h('small', null, msg(`${groupRows.length} 次提交 · ${scored.length} 次有效评分`,
                `${groupRows.length} submissions · ${scored.length} final scores`))),
            challengeBestAttempt ? h('button', {
              type: 'button',
              className: 'pg-button pg-history-challenge-share',
              'data-action': 'challenge-share',
              onClick: () => openShareFor(challengeBestAttempt, { mode: 'challenge' }),
            }, shareIconSvg(), h('span', null, msg('分享本题战绩', 'Share best result'))) : null),
          h(ScoreTrail, { trail, sota: topScore, selectedId: focused.attempt.id, onSelect: (attempt) => pick(attempt, true, { openDrawer: true }), partial }),
          h('div', { className: 'pg-history-attempts-col' },
            h('div', { className: 'pg-history-actions' },
              h('h3', null, msg('提交明细', 'Submissions'), ' ', displayed.length),
              h('small', null, msg('点击行查看详情 · 勾选两条可对比', 'Click a row for details · Check two to compare')),
              button(onlyScores ? msg('查看全部提交', 'All submissions') : msg('仅看有效评分', 'Scored only'), () => showScores(!onlyScores))),
            comparison ? h('div', { className: 'pg-history-current' },
              h('span', null, `#${comparison[1].attempt.id} → #${comparison[0].attempt.id}`),
              h('strong', null, msg('得分变化', 'Score change'), ' ', scoreChange(compareFinalScores(...comparison.map((row) => row.attempt)))),
              button(msg('清除对比', 'Clear comparison'), () => setCompare([]))) : null,
            h('div', { className: 'pg-submit-table-card' }, tableView)))
          : h('section', { className: 'pg-history-panel pg-history-panel-submission', ref: panel },
            button(msg('‹ 返回列表', '‹ Back to list'), goBack, { className: 'pg-button pg-history-back', ref: backButtonRef }),
            h('div', { className: 'pg-history-sub-bar' },
              h('span', null, partial
                ? msg(`按提交查看 · 本题已加载 ${groupRows.length} 次提交（${scored.length} 次有效评分）`,
                  `By submission · ${groupRows.length} loaded submissions for this challenge (${scored.length} scored)`)
                : msg(`按提交查看 · 本题共 ${groupRows.length} 次提交（${scored.length} 次有效评分）`,
                  `By submission · ${groupRows.length} submissions for this challenge (${scored.length} scored)`)),
              button(msg('查看本题评分走势 →', 'View challenge score trail →'), () => {
                setGrouped(true);
                setDrawerOpen(false);
              }, { className: 'pg-button pg-history-sub-trail-link' })),
            scorecard),
        grouped && drawerOpen ? h(ScorecardDrawer, {
          onClose: closeDrawer,
          blocked: showRowShare,
          fallback: () => {
            const back = backButtonRef.current || panel.current?.querySelector?.('.pg-history-back');
            const visibleBack = back && (typeof back.getClientRects !== 'function' || back.getClientRects().length > 0) ? back : null;
            return [
              focusedKey ? rowButtons.current.get(focusedKey) : null,
              visibleBack,
              rowButtons.current.values().next().value,
              focusListTarget(),
            ];
          },
          drawerFocus,
          headingNode,
        }, scorecard) : null) : null),
    showRowShare ? h(ShareCardModal, buildScorecardShareModalProps({
      attempt: rowShareAttempt,
      topScore,
      competitionName: rowShareCompetition,
      liveMemberships,
      scoreHistory: rowShareHistory,
      scoreHistoryPartial: shareHistoryPartial,
      isChallengeBest: rowShareIsChallengeBest,
      subtitle: `${attemptChallengeTitle(rowShareAttempt)} · #${rowShareAttempt.id}`,
      loading: rowShareLoading,
      renderKey: JSON.stringify([
        rowKey(rowShareAttempt),
        rowShareFinalScore,
        rowShareAttempt.scoringState?.scoreMax,
        topScore,
        rowShareCompetition,
        rowShareHistory,
        shareHistoryPartial,
        rowShareIsChallengeBest,
        rowShareLoading,
        language,
      ]),
      onClose: () => setRowShare({}),
    })) : null);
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
  const pickScore = (attempt, { openDrawer = false, filter } = {}) => {
    if (!attempt) { setPicked(null); return; }
    const { id, challengeId, baseUrl } = attempt;
    setPicked({
      selectionScope,
      accountScope,
      target: { id, challengeId, baseUrl },
      attempt,
      openDrawer: Boolean(openDrawer),
      filter: filter ? { challenge: filter.challenge || '', status: filter.status || '' } : undefined,
    });
  };
  const currentPick = picked?.selectionScope === selectionScope ? picked : undefined;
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
    pickScore(
      failed || pending || !verified ? undefined : destination.attempt,
      { openDrawer: true, filter: { challenge: destination.challengeId || '', status: '' } },
    );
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
  const history = useHistory(query, scoreActive, { account, authRevision, platformBase }, 100);
  const pickedAttempt = currentPick?.accountScope === accountScope
    ? currentPick.attempt
    : (history.items ? currentPick?.target : undefined);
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
  const tasks = React.useMemo(
    () => [...taskSessions, ...archivedTasks].map((task) => projections?.[task.id]?.state === 'ready'
      ? { ...task, projectionValues: projections[task.id].values } : task),
    [taskSessions, archivedTasks, projections],
  );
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
    pickScore(attempt, { openDrawer: true, filter: { challenge: '', status: '' } });
    setComparison({ scope: accountScope, keys: [] });
    setFilters({});
    setView('scores', true);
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
      link: linkedTask, openConversation: openTaskConversation, openError: feedback.openError, query, account, authStatus, authRevision, active: taskActive, nav, onSelectSubmission, handoff, onAnalyzeScore });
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
    if (attempt) pickScore(attempt, { openDrawer: true, filter: { challenge: challengeId || '', status: '' } });
    else pickScore(null);
    setFilters({ scope: accountScope, challenge: challengeId || '', status: '' });
    setView('scores', true);
  };
  const arrivingAttempt = arrived && !failed && !pending ? destination.attempt : undefined;
  const arrivingFilter = arrivingAttempt ? { challenge: destination.challengeId || '', status: '' } : undefined;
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
      : h(ScoringPane, { direct: Boolean(arrived && destination?.attempt && !pending && !failed), key: JSON.stringify([account, authRevision, platformBase]), account, history, challenge: activeChallenge, status: activeStatus,
      onResetFilters: () => { if (scoreActive && viewScope.isCurrent()) setFilters({ scope: accountScope, challenge: '', status: '' }); },
      query, attempts: store.attempts, tasks, owners, active: scoreActive,
      openTask, validationFlow, openValidationController, onAnalyzeScore, handoff, onSelectSubmission, renderFactorySlot, liveMemberships: controllerSelection?.starfieldSchedules?.memberships, headingRef: scoreHeading,
      picked: arrivingAttempt ?? pickedAttempt,
      pickedOpenDrawer: arrivingAttempt ? true : Boolean(pickedAttempt && currentPick?.openDrawer),
      pickedFilter: arrivingAttempt ? arrivingFilter : (pickedAttempt ? currentPick?.filter : undefined),
      setPicked: pickScore,
      compare: !arrived && comparison.scope === accountScope ? comparison.keys : [], setCompare: (change) =>
        setComparison((previous) => ({ scope: accountScope, keys: typeof change === 'function' ? change(previous.scope === accountScope ? previous.keys : []) : change })) }));
}
