import * as React from 'react';
import { msg } from '../shared/preferences.js';
import { h } from '../shared/react.js';
import { formatAttemptScore } from '../../../lib/task/evidence.js';

// Score trail for one selected challenge: x = submission time, dots = final scores,
// step line = running best up to that moment, ▲ marks a new all-time best in that
// lane. Each scoreMax lane is drawn separately; scales are never compared.
const W = 372;
const H = 128;
const PAD = { l: 34, r: 14, t: 18, b: 24 };

function laneChart({ lane, selectedId, onSelect }) {
  const { points, scoreMax } = lane;
  const innerW = W - PAD.l - PAD.r;
  const innerH = H - PAD.t - PAD.b;
  const times = points.map((point) => point.t);
  const t0 = Math.min(...times, Date.now() - 90 * 24 * 3600 * 1000);
  const t1 = Math.max(...times, t0 + 1);
  const x = (t) => PAD.l + ((t - t0) / Math.max(t1 - t0, 1)) * innerW;
  const top = scoreMax ?? Math.max(...points.map((point) => point.score), 1);
  const y = (score) => PAD.t + (1 - Math.min(Math.max(score / top, 0), 1)) * innerH;
  let best = -Infinity;
  let step = '';
  for (const point of points) {
    if (point.score > best) {
      best = point.score;
      if (step) step += ` L ${x(point.t).toFixed(1)} ${y(best).toFixed(1)}`;
      else step = `M ${x(point.t).toFixed(1)} ${y(best).toFixed(1)}`;
    }
  }
  const label = scoreMax ? msg(`满分 ${scoreMax}`, `Max ${scoreMax}`) : msg('满分未知', 'Unknown max');
  const axisLabel = scoreMax ? String(scoreMax) : '—';
  return h('svg', { className: 'pg-trail-lane', viewBox: `0 0 ${W} ${H}`, role: 'img',
    'aria-label': msg(`得分轨迹：${label}`, `Score trail: ${label}`) },
    h('text', { className: 'pg-trail-lane-label', x: PAD.l, y: 12 }, label),
    h('line', { className: 'pg-trail-axis', x1: PAD.l, y1: PAD.t, x2: PAD.l, y2: H - PAD.b }),
    h('text', { className: 'pg-trail-tick', x: PAD.l - 5, y: PAD.t + 4, textAnchor: 'end' }, axisLabel),
    h('text', { className: 'pg-trail-tick', x: PAD.l - 5, y: H - PAD.b, textAnchor: 'end' }, '0'),
    step ? h('path', { className: 'pg-trail-step', d: step }) : null,
    ...points.map((point) => h('g', {
      key: String(point.id), className: 'pg-trail-point', 'data-trail-point': true, 'data-attempt-id': String(point.id),
      'data-record': point.record || undefined, 'data-selected': String(point.id) === String(selectedId) || undefined,
      tabIndex: 0, role: 'button',
      'aria-label': msg(`提交 #${point.id} · ${formatAttemptScore(point.score, point.scoreMax)}${point.record ? ' · 刷新最高' : ''}`,
        `Submission #${point.id} · ${formatAttemptScore(point.score, point.scoreMax)}${point.record ? ' · new best' : ''}`),
      onClick: () => onSelect?.(point.id),
      onKeyDown: (event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onSelect?.(point.id); } },
    },
      point.record ? h('path', { className: 'pg-trail-record', d: `M ${x(point.t).toFixed(1)} ${(y(point.score) - 12).toFixed(1)} l 4 7 h -8 Z` }) : null,
      h('circle', { className: 'pg-trail-dot', cx: x(point.t).toFixed(1), cy: y(point.score).toFixed(1), r: 5 }),
      h('title', null, `#${point.id} · ${formatAttemptScore(point.score, point.scoreMax)}`))));
}

export function ScoreTrail({ trail, selectedId, onSelect }) {
  const lanes = trail?.lanes ?? [];
  return h('section', { className: 'pg-score-trail', 'aria-label': msg('得分轨迹', 'Score trail') },
    h('header', null, h('h3', null, msg('得分轨迹', 'Score trail')),
      trail?.undated ? h('small', null, msg(`另有 ${trail.undated} 条提交缺少时间，未上图`, `${trail.undated} submissions without a time are not plotted`)) : null),
    lanes.length ? lanes.map((lane) => h('div', { key: lane.key, className: 'pg-trail-lane-box' }, laneChart({ lane, selectedId, onSelect })))
      : h('p', { className: 'pg-note' }, msg('该赛题还没有带时间的最终分。', 'No dated final scores for this challenge yet.')));
}
