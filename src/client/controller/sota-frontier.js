import * as React from 'react';
import { h } from '../shared/react.js';
import { msg } from '../shared/preferences.js';
import { webRootOf } from '../shared/web-address.js';
import { attemptScore } from '../../../lib/task/evidence.js';

const finalScore = (item) => attemptScore(item).finalScore;
const finalAttempts = (items) => items.filter((item) => Number.isFinite(finalScore(item)));

function useFrontier(query, challenge, account, active = true, revision) {
  const id = challenge?.id == null ? '' : String(challenge.id);
  const baseUrl = challenge?.baseUrl;
  const scope = JSON.stringify([id, baseUrl, account]);
  const [snapshot, setSnapshot] = React.useState(null);
  const [retry, setRetry] = React.useState(0);
  React.useEffect(() => {
    if (!active || !query || !id || !baseUrl) return;
    const abort = new AbortController();
    const publish = (fields) => {
      if (!abort.signal.aborted) setSnapshot((previous) => ({ ...(previous?.scope === scope && previous.query === query ? previous : {}), scope, query, ...fields }));
    };
    publish({ boardError: false, historyError: false });
    Promise.resolve().then(() => query({ action: 'challenge_leaderboard', challengeId: id, baseUrl, ...(retry || revision ? { refresh: true } : {}) }, abort.signal)).then((board) => {
      if (!board?.ok || board.challengeId !== id || webRootOf(board.baseUrl) !== webRootOf(baseUrl)) throw Error('leaderboard unavailable');
      publish({ board });
    }).catch(() => publish({ boardError: true }));
    if (account != null && account !== '') {
      (async () => {
        const history = await query({ action: 'my_attempts', challengeId: id, expectedAccountId: String(account),
          includeAttemptEvidence: true }, abort.signal);
        if (abort.signal.aborted) return;
        if (!history?.ok || webRootOf(history.baseUrl) !== webRootOf(baseUrl)) throw Error('history unavailable');
        const items = (history.attemptEvidence ?? history.items).filter((item) =>
          String(item.challengeId) === id && String(item.authorId) === String(account));
        publish({ items, apiBase: history.baseUrl, partial: Boolean(history.partial) });
      })().catch(() => publish({ historyError: true }));
    }
    return () => abort.abort();
  }, [query, scope, active, retry, revision]);
  const current = snapshot?.scope === scope && snapshot.query === query ? snapshot : {};
  const best = finalAttempts(current.items ?? []).sort((a, b) => finalScore(b) - finalScore(a))[0];
  return { ...current, best, revision: JSON.stringify([retry, revision]), refresh: () => setRetry((value) => value + 1) };
}

export function SotaSummary({ query, challenge, account, active = true, revision }) {
  const { best, board, partial, boardError, historyError } = useFrontier(query, challenge, account, active, revision);
  if (!best && !board && !boardError && !historyError) return null;
  const score = finalScore(best);
  const sota = board?.sota?.score;
  const format = (value) => Number.isFinite(value) ? String(Number(value.toFixed(2))) : '—';
  const ratio = Number.isFinite(score) && Number.isFinite(sota) && sota > 0 && score >= 0
    ? Math.min(100, score / sota * 100) : null;
  const title = [partial && msg('账号记录不完整，仅展示已核实提交', 'Incomplete history; verified attempts only'),
    boardError && msg('公开榜读取失败', 'Leaderboard unavailable'),
    historyError && msg('本人提交读取失败', 'Your attempts unavailable')].filter(Boolean).join(' · ');
  return h('div', { className: 'pg-sota-summary', title: title || undefined },
    h('style', null, summaryCss),
    h('span', null, partial ? msg('我的最佳（已核实）', 'My best (verified)') : msg('我的最佳', 'My best'),
      ` ${format(score)} / `, msg('榜首 SOTA', 'Public SOTA'), ` ${format(sota)}`),
    ratio !== null ? h('span', { className: 'pg-sota-track', 'aria-hidden': true },
      h('span', { style: { width: `${ratio}%` } })) : null);
}

const summaryCss = `
.pg-sota-summary{display:flex;align-items:center;gap:12px;min-width:0;margin:10px 0;color:var(--pg-muted);font:12px/1.5 var(--pg-font-body);font-variant-numeric:tabular-nums}
.pg-sota-summary>span:first-of-type{white-space:nowrap}
.pg-sota-track{flex:1;max-width:120px;min-width:32px;height:3px;border-radius:2px;background:var(--pg-line);overflow:hidden}
.pg-sota-track>span{display:block;height:100%;background:var(--pg-accent)}
`;
