import * as React from 'react';
import { attemptScore } from '../../../lib/task/evidence.js';
import { msg } from '../shared/preferences.js';
import { h } from '../shared/react.js';
import { useRequestScope } from '../shared/request-scope.js';
import { safeMessage } from '../shared/errors.js';
import { attemptKey, receiptAttemptId, taskAttemptScope, taskBundleMissingIds, withHistoryAttempt, withLatestAttempt } from './attempts.js';
import { quotaBadge, subtypeBadge } from './attempt-diagnostics.js';
import { sortSubmissionRows, uniqueAttemptOwner } from './submit-evidence.js';
import { HISTORY_FRESH_MS, button, displayTime, historyContext, historyScore, loadMoreLabel, observationOf, olderDetail, readerUnavailable, relationLabel, rowKey, stateOf, statusBadge } from './submit-format.js';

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

export { useHistory, relatedRow, HistoryNotice, TaskHistory };
