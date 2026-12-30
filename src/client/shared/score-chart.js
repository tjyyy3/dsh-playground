import * as React from 'react';
import { h } from './react.js';
import { msg } from './preferences.js';
import { displayAttemptTime } from '../tasks/attempts.js';
import { formatAttemptScore } from '../../../lib/task/evidence.js';
import { compactScore, computeScoreChartGeometry, formatAxisTick } from './score-history.js';

export { compactScore, computeScoreChartGeometry };

export function ScoreChart({ lane, sota, selectedId, onSelect }) {
  const { width, height, left, right, ticks, points, stepCoords, sotaY, sotaLabelY, toY } = computeScoreChartGeometry(lane, { sota });
  const scroll = React.useRef(null);
  React.useLayoutEffect(() => {
    const box = scroll.current;
    const dot = box?.querySelector('[aria-pressed=true] circle');
    if (!dot) return;
    const { left: boxLeft, right: boxRight } = box.getBoundingClientRect();
    const bounds = dot.getBoundingClientRect();
    const center = bounds.left + bounds.width / 2;
    if (center < boxLeft + 24 || center > boxRight - 24) box.scrollLeft += center - (boxLeft + boxRight) / 2;
  }, [selectedId, width]);

  const formattedTimes = points.map(({ row }) => displayAttemptTime(row.createdAt));
  const dayCounts = new Map();
  for (const formatted of formattedTimes) {
    const day = formatted.split(' ')[0] || '';
    if (day) dayCounts.set(day, (dayCounts.get(day) || 0) + 1);
  }

  return h('div', { ref: scroll, className: 'pg-trail-scroll' },
    h('svg', {
      viewBox: `0 0 ${width} ${height}`,
      width: '100%',
      style: { display: 'block', minWidth: `${Math.max(360, points.length * 80)}px` },
      role: 'group',
      'aria-label': msg('点击得分点选择提交', 'Select a submission by score'),
      fontSize: 11.5,
      fontFamily: 'var(--pg-font-mono)',
      fill: 'var(--pg-label)',
    },
    ticks.map((tick) => h('g', { key: tick },
      h('line', { x1: left, x2: width - right, y1: toY(tick), y2: toY(tick), stroke: 'var(--pg-line)', strokeDasharray: '3 4' }),
      h('text', { x: left - 8, y: toY(tick) + 4, textAnchor: 'end' }, formatAxisTick(tick)))),
    sotaY !== null ? h('g', { 'data-sota-group': 'true' },
      h('line', {
        'data-sota-line': 'true',
        x1: left,
        x2: width - right,
        y1: sotaY,
        y2: sotaY,
        stroke: 'var(--pg-warning)',
        strokeWidth: 1.5,
        strokeDasharray: '5 4',
      }),
      h('text', {
        x: width - right,
        y: sotaLabelY,
        textAnchor: 'end',
        className: 'pg-trail-sota-tag',
        stroke: 'var(--pg-panel)',
        strokeWidth: 4,
        paintOrder: 'stroke',
      }, `SOTA ${compactScore(sota)}`)) : null,
    stepCoords.length > 1 ? h('polyline', {
      'data-step-frontier': 'true',
      points: stepCoords.join(' '),
      fill: 'none',
      stroke: 'var(--pg-accent)',
      strokeWidth: 2,
      strokeLinejoin: 'round',
    }) : null,
    points.map(({ id, row, score, x, y, isBest, labelY, labelBelow }, i) => {
      const selected = id === selectedId;
      const dateTime = formattedTimes[i];
      const [day = '', clock = ''] = dateTime.split(' ');
      const showClock = Boolean(clock) && (dayCounts.get(day) || 0) > 1;
      const label = `#${id} · ${dateTime} · ${formatAttemptScore(score, lane.scoreMax)}`;
      const interaction = onSelect ? {
        role: 'button',
        tabIndex: 0,
        'aria-label': label,
        'aria-pressed': selected,
        onClick: () => onSelect(row),
        onKeyDown(event) {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            onSelect(row);
          }
        },
      } : {};
      return h('g', { key: id, ...interaction },
        h('title', null, label),
        onSelect ? h('circle', { cx: x, cy: y, r: 16, fill: 'transparent' }) : null,
        selected ? h('circle', { cx: x, cy: y, r: 10, fill: 'var(--pg-accent)', opacity: 0.16 }) : null,
        h('circle', {
          className: 'pg-trail-dot',
          cx: x,
          cy: y,
          r: 5,
          fill: 'var(--pg-accent)',
          fillOpacity: isBest || selected ? 1 : 0.48,
          stroke: 'var(--pg-panel)',
          strokeWidth: 1.5,
          'data-point-kind': isBest ? 'best' : 'other',
        }),
        h('text', {
          x,
          y: labelY,
          textAnchor: 'middle',
          className: 'pg-trail-number',
          'data-label-pos': labelBelow ? 'below' : 'above',
          stroke: 'var(--pg-panel)',
          strokeWidth: 4,
          paintOrder: 'stroke',
        }, compactScore(score)),
        h('text', { x, y: showClock ? height - 18 : height - 10, textAnchor: 'middle', className: 'pg-trail-axis-day' },
          day,
          showClock ? h('tspan', { x, dy: 12, className: 'pg-trail-axis-time' }, clock) : null));
    })));
}
