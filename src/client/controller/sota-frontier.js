import * as React from 'react';
import { useRequestScope } from '../shared/request-scope.js';
import { h } from '../shared/react.js';
import { msg } from '../shared/preferences.js';
import { webRootOf } from '../shared/web-address.js';
import { attemptScore, scoreDimensions } from '../../../lib/task/evidence.js';

const signed = (value) => `${value > 0 ? '+' : ''}${value}`;
const finalScore = (item) => attemptScore(item).finalScore;
const finalAttempts = (items) => items.filter((item) => Number.isFinite(finalScore(item)));

function useFrontier(query, challenge, account, active = true, revision) {
  const id = challenge?.id == null ? '' : String(challenge.id);
  const baseUrl = challenge?.baseUrl;
  const scope = JSON.stringify([id, baseUrl, account]);
  const [snapshot, setSnapshot] = React.useState(null);
  const [retry, setRetry] = React.useState(0);
  React.useEffect(() => {
    if (!active || !id || !baseUrl) return;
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

function GapReadout({ best, board, partial }) {
  if (!best && !board) return null;
  const score = finalScore(best);
  const sota = board?.sota?.score;
  const sotaLabel = sota ?? (board ? msg('未公开', 'Unavailable') : '—');
  const gap = Number.isFinite(score) && Number.isFinite(sota) ? signed(score - sota) : 'Gap —';
  return h('p', { className: 'pg-frontier-readout', 'aria-label': 'Best / SOTA (Gap)' },
    partial ? msg('已核实 Best', 'Verified Best') : 'Best', ` ${score ?? '—'} / SOTA ${sotaLabel} (${gap})`);
}

export function SotaSummary({ query, challenge, account, active = true, revision }) {
  const data = useFrontier(query, challenge, account, active, revision);
  return h(GapReadout, data);
}

function DimensionTable({ items, query, account, challenge, partial, active, revision }) {
  const [page, setPage] = React.useState(0);
  const [loaded, setLoaded] = React.useState(null);
  const currentPage = Math.min(page, Math.max(0, Math.ceil(items.length / 6) - 1));
  const visible = items.slice(currentPage * 6, (currentPage + 1) * 6);
  const evidence = JSON.stringify(visible.map((item) => [item.id, item.public, item.authorId, item.updatedAt,
    item.score, item.scoringState, item.scorecard, item.scorecardTruncated]));
  const identity = React.useMemo(() => ({}), [query, account, challenge.id, challenge.baseUrl, evidence]);
  const scope = useRequestScope([identity, active, revision]);
  React.useEffect(() => {
    if (!active) return;
    const request = scope.begin('dimensions');
    Promise.all(visible.map(async (item) => {
      if (item.scorecard != null) return item;
      try {
        const result = await query({ action: 'attempt', attemptId: item.id, challengeId: String(challenge.id), baseUrl: challenge.baseUrl,
          includeScoringDetails: true, ...(item.public ? {} : { expectedAccountId: String(account) }), sync: false }, request.signal);
        const detail = result;
        return result?.ok !== false && detail?.id === item.id && String(detail.challengeId) === String(challenge.id)
          && (item.public || String(detail.authorId) === String(account)) ? { ...item, scorecard: detail.scorecard, scorecardTruncated: detail.scorecardTruncated } : { ...item, dimensionError: true };
      } catch { return { ...item, dimensionError: true }; }
    })).then((values) => { if (request.isCurrent()) setLoaded({ identity, values }); });
    return () => request.finish();
  }, [scope]);
  const values = loaded?.identity === identity ? loaded.values : visible;
  const maps = values.map((item) => new Map(scoreDimensions(item)));
  const labels = [...new Set(maps.flatMap((map) => [...map.keys()]))];
  if (!items.length) return null;
  return h('section', { className: 'pg-frontier-dimensions', 'aria-label': msg('评分维度对比', 'Scorecard dimension comparison') },
    h('h3', null, msg('评分维度对比', 'Scorecard dimension comparison')),
    h('p', { className: 'pg-note' }, msg('突出本页最高值，维度优劣方向以题面为准。', 'Highlights the highest value on this page. See the statement for metric direction.')),
    partial ? h('p', null, msg('账号记录不完整，仅展示已核实提交。', 'Account history is incomplete. Showing verified attempts.')) : null,
    h('div', { className: 'pg-frontier-scroll', tabIndex: 0 }, h('table', null,
      h('thead', null, h('tr', null, h('th', { scope: 'col' }, msg('维度', 'Dimension')),
        values.map((item) => h('th', { scope: 'col', key: item.id }, `${item.public ? msg('公开 ', 'Public ') : ''}#${item.id}`)))),
      h('tbody', null, (labels.length ? labels : [msg('评分维度', 'Score dimensions')]).map((label) => {
        const maximum = Math.max(...maps.map((map) => map.get(label)).filter(Number.isFinite));
        return h('tr', { key: label }, h('th', { scope: 'row' }, label), ...maps.map((map, index) => {
          const score = map.get(label);
          return h('td', { key: values[index].id, 'data-best': score === maximum || undefined },
            score === undefined ? values[index].dimensionError ? msg('读取失败', 'Read failed')
              : loaded?.identity !== identity && values[index].scorecard == null ? msg('读取中…', 'Loading…') : msg('未返回', 'Not returned') : h(score === maximum ? 'strong' : 'span', null, String(score)));
        }));
      })))),
    items.length > 6 ? h('nav', { 'aria-label': msg('维度表分页', 'Dimension table pages') },
      h('button', { className: 'pg-button', disabled: currentPage === 0, onClick: () => setPage(currentPage - 1) }, msg('上一组', 'Previous')),
      h('span', null, `${currentPage + 1} / ${Math.ceil(items.length / 6)}`),
      h('button', { className: 'pg-button', disabled: (currentPage + 1) * 6 >= items.length, onClick: () => setPage(currentPage + 1) }, msg('下一组', 'Next'))) : null);
}

export function SotaFrontier({ query, challenge, account, tasks = [], active = true, revision, renderChallengeActions }) {
  const taskRevision = JSON.stringify([revision, tasks.map((task) => [task.childId, task.state, task.liveEnd])]);
  const data = useFrontier(query, challenge, account, active, taskRevision);
  const { board, best, items = [], boardError, historyError, partial } = data;
  const attempts = finalAttempts(items);
  const scores = [...attempts.map(finalScore), ...(board?.sota ? [board.sota.score] : [])];
  const low = Math.min(...scores), high = Math.max(...scores);
  const position = (score) => high === low ? 50 : 5 + (score - low) / (high - low) * 90;
  const publicItems = (board?.items ?? []).filter((item) => !items.some((owned) => owned.id === item.id))
    .map((item) => ({ ...item, public: true, challengeId: challenge?.id }));
  const comparisonItems = [...publicItems.slice(0, 1), ...items, ...publicItems.slice(1)];
  const rank = best && board?.ranks?.find((entry) => entry.id === best.id)?.rank;
  const rankLabel = board && !board.sota ? msg('榜单未公开', 'Leaderboard unavailable')
    : rank ? msg(`公开榜 #${rank}`, `Public leaderboard #${rank}`)
      : best && board ? board.hasMore ? msg('公开前 30 名外', 'Outside public top 30') : msg('未进入公开榜', 'Not listed publicly') : '';
  const running = tasks.filter((task) => task.state === 'running' && String(task.challenge?.id) === String(challenge?.id)
    && webRootOf(task.challenge?.baseUrl) === webRootOf(challenge?.baseUrl));
  return h('section', { className: 'pg-sota-frontier', 'aria-label': msg('冲榜差距', 'SOTA Gap Frontier') },
    h('style', null, frontierCss),
    h('header', null, h('h2', null, challenge?.title || msg('冲榜差距', 'SOTA Gap Frontier')),
      challenge ? renderChallengeActions?.(challenge) : null,
      challenge ? h('button', { className: 'pg-button', onClick: data.refresh }, msg('刷新对比', 'Refresh comparison')) : null),
    !challenge ? h('p', null, msg('从赛题任务卡片选择「冲榜对比」。', 'Choose Compare on a challenge task card.')) : null,
    boardError ? h('p', { role: 'alert' }, msg('公开榜读取失败，请重试。', 'Could not load the leaderboard. Retry.')) : null,
    challenge && !board && !boardError ? h('p', { role: 'status' }, msg('正在读取公开榜…', 'Loading public leaderboard…')) : null,
    h(GapReadout, data),
    rankLabel ? h('p', null, rankLabel) : null,
    board?.hasMore ? h('p', { className: 'pg-note' }, msg('仅读取公开榜首 30 条记录。', 'Only the first 30 public records were read.')) : null,
    account == null || account === '' ? h('p', null, msg('登录后对比本人提交。', 'Sign in to compare your attempts.'))
      : historyError ? h('p', { role: 'alert' }, msg('本人提交读取失败，请重试。', 'Could not load your attempts. Retry.'))
        : data.items && !best ? h('p', null, msg('暂无已核实最终分。', 'No verified final score yet.')) : null,
    board?.sota ? h('div', { className: 'pg-frontier-ruler', 'aria-label': msg('SOTA 差距刻度', 'SOTA gap ruler') },
      h('div', { className: 'pg-frontier-sota', style: { left: `${position(board.sota.score)}%` } }, h('strong', null, `榜首 SOTA ${board.sota.score}`)),
      attempts.map((item) => h('div', { key: item.id, className: 'pg-frontier-lane' },
        h('span', { className: 'pg-frontier-point', style: { left: `${position(finalScore(item))}%` }, title: `#${item.id} · ${finalScore(item)}` },
          h('span', { className: 'pg-frontier-dot', 'aria-hidden': true }, '●'),
          h('span', { className: 'pg-frontier-label', 'data-left': position(finalScore(item)) > 65 || undefined }, `#${item.id} · ${finalScore(item)}`))))) : null,
    running.length ? h('ul', { className: 'pg-frontier-running', 'aria-label': msg('运行中解题任务', 'Running solver tasks') },
      running.map((task) => h('li', { key: task.childId }, `${task.label || task.childId} · `, msg('运行中 · 等待最终分', 'Running · Awaiting a final score')))) : null,
    challenge ? h(DimensionTable, { key: JSON.stringify([challenge.id, challenge.baseUrl, account]), items: comparisonItems, query, account, challenge: { ...challenge, baseUrl: data.apiBase || board?.baseUrl || challenge.baseUrl }, partial, active, revision: data.revision }) : null,
    board?.items?.length ? h('section', { className: 'pg-frontier-public' }, h('h3', null, msg('公开榜前十参考', 'Public top ten reference')),
      h('ol', null, board.items.map((item) => h('li', { key: item.id }, h('strong', null, String(item.score)),
        h('span', null, item.authorName || msg('作者未返回', 'Author not returned')),
        h('span', null, item.modelTag || msg('模型未返回', 'Model not returned')),
        h('span', null, item.harness || msg('Harness 未返回', 'Harness not returned')))))) : null);
}

const frontierCss = `
.pg-sota-frontier{padding:24px;overflow:auto;min-width:0;flex:1}
.pg-sota-frontier header,.pg-frontier-dimensions nav{display:flex;flex-wrap:wrap;align-items:center;gap:12px;justify-content:space-between}
.pg-frontier-readout{font-variant-numeric:tabular-nums;margin:8px 0}
.pg-frontier-ruler{position:relative;margin:36px 72px 20px 16px;padding-top:32px;min-height:80px;border-top:1px solid var(--pg-line)}
.pg-frontier-sota{position:absolute;top:0;bottom:0;border-left:2px solid var(--pg-accent)}
.pg-frontier-sota strong{position:absolute;bottom:100%;transform:translateX(-50%);white-space:nowrap;padding-bottom:8px}
.pg-frontier-lane{position:relative;height:36px;border-bottom:1px dotted var(--pg-line)}
.pg-frontier-point{position:absolute;width:0;white-space:nowrap;font-variant-numeric:tabular-nums}
.pg-frontier-dot{position:absolute;transform:translateX(-50%)}
.pg-frontier-label{position:absolute;left:12px}
.pg-frontier-label[data-left]{left:auto;right:12px}
.pg-sota-frontier h2{overflow-wrap:anywhere;min-width:0}

.pg-frontier-scroll{overflow:auto}.pg-frontier-dimensions table{width:100%;border-collapse:collapse}
.pg-frontier-dimensions th,.pg-frontier-dimensions td{padding:10px;text-align:right;border-bottom:1px solid var(--pg-line);white-space:nowrap}
.pg-frontier-dimensions th:first-child{text-align:left}.pg-frontier-dimensions td[data-best]{color:var(--pg-accent)}
.pg-frontier-public li{display:flex;flex-wrap:wrap;gap:16px;padding:8px;border-bottom:1px solid var(--pg-line)}
.pg-frontier-public li span{overflow-wrap:anywhere}.pg-frontier-running{padding:12px 24px}
@media(max-width:600px){.pg-sota-frontier{padding:12px}.pg-frontier-public li{gap:8px}}
`;
