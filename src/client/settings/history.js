/**
 * Participation history of the signed-in account: competitions → rounds → challenges, each
 * challenge with its final-score trail. The data comes from the `participant_history` workbench
 * query, read only while the panel is open, and is dropped as soon as the account changes.
 */
import { msg, usePluginLanguage } from '../shared/preferences.js';
import * as React from 'react';
import { h } from '../shared/react.js';

export const historyCss = `
.pg-history { display: grid; gap: 10px; padding: 14px 16px; border: 1px solid var(--pg-line); border-radius: var(--pg-r10); background: var(--pg-inset) }
.pg-history-head { display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between; gap: 4px 12px }
.pg-history-head h3 { margin: 0; font-size: 13.5px; font-weight: 600; color: var(--pg-text) }
.pg-history-summary { color: var(--pg-muted); font-size: 12px }
.pg-history-entries, .pg-history-rounds, .pg-history-challenges, .pg-history-trail { margin: 0; padding: 0; list-style: none }
.pg-history-entries, .pg-history-rounds, .pg-history-challenges { display: grid; gap: 8px }
.pg-history-entry { display: grid; gap: 6px; padding: 10px 12px; border: 1px solid var(--pg-control-line); border-radius: var(--pg-r8); background: var(--pg-panel) }
.pg-history-round { display: grid; gap: 6px }
.pg-history-head-line { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 10px }
.pg-history-title { font-size: 13px; font-weight: 600; color: var(--pg-text) }
.pg-history-meta { color: var(--pg-muted); font-size: 12px }
.pg-history-challenge { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 4px 12px; align-items: baseline }
.pg-history-challenge-title { min-width: 0; overflow-wrap: anywhere; font-size: 12.5px; color: var(--pg-text) }
.pg-history-trail { grid-column: 1 / -1; display: flex; flex-wrap: wrap; align-items: center; gap: 4px 6px; font-family: var(--pg-font-mono); font-size: 12px }
.pg-history-trail li { display: inline-flex; align-items: center; gap: 6px }
.pg-history-arrow { color: var(--pg-muted) }
.pg-history-score { padding: 1px 6px; border: 1px solid var(--pg-control-line); border-radius: var(--pg-r4); background: var(--pg-inset); color: var(--pg-text) }
.pg-history-score[data-best="true"] { border-color: var(--pg-success-line); background: var(--pg-success-soft); color: var(--pg-success); font-weight: 600 }
.pg-history-delta { font-size: 11.5px; color: var(--pg-muted) }
.pg-history-delta[data-tone="up"] { color: var(--pg-success) }
.pg-history-delta[data-tone="down"] { color: var(--pg-error) }
.pg-history-note { margin: 0; font-size: 12.5px; color: var(--pg-muted) }
.pg-history-note[data-tone="error"] { color: var(--pg-error) }
`;

const submissions = (count) => msg(`${count} 次提交`, `${count} submission${count === 1 ? '' : 's'}`);
const challenges = (count) => msg(`${count} 道赛题`, `${count} challenge${count === 1 ? '' : 's'}`);

/** One challenge group's scored submissions in order, each carrying its delta to the previous score. */
export function historyTrail(group) {
  const deltas = new Map((Array.isArray(group?.deltas) ? group.deltas : [])
    .map((item) => [String(item?.to), Number(item?.delta)]));
  return (Array.isArray(group?.scores) ? group.scores : []).map((step) => ({ ...step, delta: deltas.get(String(step.id)) }));
}

export function formatHistoryScore(value) {
  return Number.isFinite(value) ? String(Number(value.toFixed(4))) : '—';
}

/** The calendar day of a platform time or date string, or '' when it carries none. */
export function formatHistoryDay(value) {
  const match = typeof value === 'string' ? /^(\d{4}-\d{2}-\d{2})/.exec(value.trim()) : null;
  return match ? match[1] : '';
}

const signedDelta = (value) => !Number.isFinite(value) ? ''
  : value > 0 ? `+${formatHistoryScore(value)}` : value < 0 ? `-${formatHistoryScore(-value)}` : '±0';
const range = (item) => [...new Set([item?.startAt, item?.endAt].map(formatHistoryDay).filter(Boolean))].join(' – ');
const roundLabel = (round) => round.label || (Number.isSafeInteger(round.seq) ? msg(`第 ${round.seq} 轮`, `Round ${round.seq}`) : '');
const challengeTitle = (group) => msg(group.titleZh || group.title, group.title || group.titleZh) || group.challengeId;

const historyError = (code) => ({
  authentication_required: msg('登录后可查看参赛履历。', 'Sign in to view the participation history.'),
  account_changed: msg('当前账号已更改，请重新核对登录状态。', 'The account changed. Check the sign-in status again.'),
  identity_unknown: msg('无法确认当前账号，未读取参赛履历。', 'The current account could not be confirmed, so the history was not read.'),
}[code] ?? msg('无法读取参赛履历。', 'Could not read the participation history.'));

function headLine(title, meta, count) {
  return h('div', { className: 'pg-history-head-line' },
    h('span', { className: 'pg-history-title' }, title),
    meta ? h('span', { className: 'pg-history-meta' }, meta) : null,
    h('span', { className: 'pg-history-meta' }, count));
}

function renderChallenge(group) {
  const trail = historyTrail(group);
  const best = group.best?.id;
  return h('li', { className: 'pg-history-challenge' },
    h('span', { className: 'pg-history-challenge-title' }, challengeTitle(group)),
    h('span', { className: 'pg-history-meta' }, submissions(group.submissionCount)),
    trail.length ? h('ol', { className: 'pg-history-trail', 'aria-label': msg('最终得分轨迹', 'Final score trail') },
      trail.map((step, index) => {
        const isBest = step.id === best;
        const day = formatHistoryDay(step.at);
        return h('li', { key: step.id },
          index ? h('span', { className: 'pg-history-arrow', 'aria-hidden': true }, '→') : null,
          h('span', { className: 'pg-history-score', 'data-best': isBest ? 'true' : undefined,
            title: [day, isBest ? msg('最高分', 'Best score') : ''].filter(Boolean).join(' · ') || undefined }, formatHistoryScore(step.score)),
          index && Number.isFinite(step.delta)
            ? h('span', { className: 'pg-history-delta', 'data-tone': step.delta > 0 ? 'up' : step.delta < 0 ? 'down' : undefined }, signedDelta(step.delta))
            : null);
      })) : h('span', { className: 'pg-history-meta' }, msg('暂无最终得分', 'No final score yet')));
}

function renderRound(round, key) {
  const label = roundLabel(round);
  return h('li', { className: 'pg-history-round', key },
    label ? headLine(label, range(round), submissions(round.submissionCount)) : null,
    h('ol', { className: 'pg-history-challenges' }, (round.challenges ?? []).map(renderChallenge)));
}

function renderEntry(entry) {
  return h('li', { className: 'pg-history-entry', key: entry.key ?? entry.competitionId },
    headLine(entry.labelZh || entry.competitionId || '', range(entry), submissions(entry.submissionCount)),
    h('ol', { className: 'pg-history-rounds' }, (entry.rounds ?? []).map((round, index) => renderRound(round, index))));
}

function renderHistory(value) {
  const entries = Array.isArray(value?.entries) ? value.entries : [];
  const standalone = Array.isArray(value?.standalone?.challenges) ? value.standalone : null;
  return h(React.Fragment, null,
    h('div', { className: 'pg-history-head' },
      h('h3', null, msg('参赛履历', 'Participation history')),
      h('span', { className: 'pg-history-summary' },
        msg(`共 ${submissions(value.submissionCount)} · ${challenges(value.challengeCount)}`,
          `${submissions(value.submissionCount)} · ${challenges(value.challengeCount)}`))),
    entries.length || standalone
      ? h('ol', { className: 'pg-history-entries' },
        entries.map(renderEntry),
        standalone ? renderEntry({ key: 'standalone', labelZh: msg('其他赛题', 'Other challenges'),
          submissionCount: standalone.submissionCount, rounds: [{ challenges: standalone.challenges, submissionCount: standalone.submissionCount }] }) : null)
      : h('p', { className: 'pg-history-note', role: 'status' }, msg('还没有提交记录。', 'No submissions yet.')));
}

/** The open panel's content. `accountId` is the signed-in account the query must agree with. */
export function ParticipantHistory({ query, accountId }) {
  usePluginLanguage();
  const [state, setState] = React.useState(null);
  const key = accountId == null ? '' : String(accountId);
  React.useEffect(() => {
    if (typeof query !== 'function' || !key) return;
    const abort = new AbortController();
    void Promise.resolve().then(() => query({ action: 'participant_history', expectedAccountId: key }, abort.signal)).then((result) => {
      if (abort.signal.aborted) return;
      setState(result?.ok ? { key, value: result } : { key, error: historyError(result?.error?.code) });
    }).catch(() => { if (!abort.signal.aborted) setState({ key, error: historyError() }); });
    return () => abort.abort();
  }, [query, key]);
  if (state?.key !== key) return h('p', { className: 'pg-history-note', role: 'status' }, msg('正在读取参赛履历…', 'Reading the participation history…'));
  if (state.error) return h('p', { className: 'pg-history-note', 'data-tone': 'error', role: 'alert' }, state.error);
  return renderHistory(state.value);
}
