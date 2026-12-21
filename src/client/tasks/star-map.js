import * as React from 'react';
import { msg } from '../shared/preferences.js';
import { h } from '../shared/react.js';

// Pure-SVG star map for the V1 prototype. Selection is a stroke highlight, score
// height is never encoded in color or brightness, and filtering only dims stars.
const INNER_R = 46;
const RING_STEP = 46;
const STAR_R = [7.5, 11, 15];

const starPath = (r) => {
  const k = 0.3;
  return `M 0 ${-r} L ${r * k} ${-r * k} L ${r} 0 L ${r * k} ${r * k} L 0 ${r} L ${-r * k} ${r * k} L ${-r} 0 L ${-r * k} ${-r * k} Z`;
};

// Geometry adapts to the month count so outer rings never clip.
const geometry = (ringCount) => {
  const outerR = INNER_R + Math.max(0, ringCount - 1) * RING_STEP;
  const pad = 36;
  const cx = outerR + pad;
  const cy = outerR + pad;
  return { cx, cy, width: cx + pad + outerR, height: cy + outerR + 64, unknownBox: { x: pad - 20, y: cy + outerR + 10, w: cx + pad + outerR - (pad - 20) * 2, h: 48 } };
};

const position = (star, cx, cy) => {
  const radius = INNER_R + star.ring * RING_STEP;
  return [cx + radius * Math.cos(star.angle), cy + radius * Math.sin(star.angle)];
};

export function StarMap({ index, selection, filters, onSelect }) {
  const [focusedId, setFocusedId] = React.useState(undefined);
  const [hoveredId, setHoveredId] = React.useState(undefined);
  const visible = new Set(filters?.visibleIds ?? index.stars.map((star) => star.id));
  const dated = index.stars.filter((star) => star.dated);
  const order = [...dated].sort((a, b) => a.ring - b.ring || a.angle - b.angle);
  const unknown = index.unknown;
  const geo = geometry(index.months.length);
  const { cx: CX, cy: CY } = geo;
  const UNKNOWN_BOX = geo.unknownBox;
  const labeled = focusedId ?? hoveredId;
  const labeledStar = index.stars.find((star) => star.id === labeled) ?? (selection && index.stars.find((star) => star.id === selection));
  const pick = (id) => onSelect?.(id);
  const move = (dir) => {
    if (!order.length) return;
    const at = order.findIndex((star) => star.id === (focusedId ?? selection));
    const next = order[(at + dir + order.length) % order.length] ?? order[0];
    setFocusedId(next.id);
  };
  const keyDown = (event) => {
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') { event.preventDefault(); move(1); }
    else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') { event.preventDefault(); move(-1); }
    else if ((event.key === 'Enter' || event.key === ' ') && focusedId) { event.preventDefault(); pick(focusedId); }
  };
  const hint = labeledStar
    ? msg(`${labeledStar.title} · 提交 ${labeledStar.count} 次${labeledStar.hasFinal ? ` · 最终分 ${labeledStar.finalCount}` : ''}`,
      `${labeledStar.title} · ${labeledStar.count} submissions${labeledStar.hasFinal ? ` · ${labeledStar.finalCount} final` : ''}`)
    : msg('悬停或用方向键查看赛题', 'Hover or use arrow keys to inspect challenges');
  return h('figure', { className: 'pg-star-figure' },
    h('svg', {
      className: 'pg-star-map', viewBox: `0 0 ${geo.width} ${geo.height}`, role: 'img', tabIndex: 0, onKeyDown: keyDown,
      'aria-label': msg('参赛履历星图：同心环为提交月份，四角星大小为提交次数，实心表示已有最终分',
        'Participation star map: rings are submission months, star size is submission count, filled stars have a final score'),
    },
      // rings + month labels
      index.months.map((month, ring) => h('g', { key: month.key, className: 'pg-star-ring' },
        h('circle', { className: 'pg-star-ring-circle', cx: CX, cy: CY, r: INNER_R + ring * RING_STEP }),
        h('text', { className: 'pg-star-ring-label', x: CX, y: CY - INNER_R - ring * RING_STEP - 4, textAnchor: 'middle' }, month.label))),
      h('line', { className: 'pg-star-axis', x1: CX - 6, y1: CY, x2: CX + 6, y2: CY }),
      h('line', { className: 'pg-star-axis', x1: CX, y1: CY - 6, x2: CX, y2: CY + 6 }),
      // dated stars, ordered ring by ring
      ...dated.map((star) => {
        const [x, y] = position(star, CX, CY);
        const selected = selection === star.id;
        const dimmed = !visible.has(star.id);
        return h('g', {
          key: star.id, className: 'pg-star', 'data-star': true, 'data-challenge-id': star.id,
          'data-selected': selected || undefined, 'data-dimmed': dimmed || undefined,
          tabIndex: 0, role: 'button', 'aria-pressed': selected,
          'aria-label': msg(`${star.title} · 提交 ${star.count} 次 · ${star.month ?? ''}`,
            `${star.title} · ${star.count} submissions · ${star.month ?? ''}`),
          onClick: () => pick(star.id), onMouseEnter: () => setHoveredId(star.id), onMouseLeave: () => setHoveredId(undefined),
          onFocus: () => setFocusedId(star.id), onBlur: () => setFocusedId(undefined),
          onKeyDown: (event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); pick(star.id); } },
        },
          h('path', { className: 'pg-star-shape', d: starPath(STAR_R[star.size]), transform: `translate(${x} ${y})` }),
          h('title', null, msg(`${star.title} · 提交 ${star.count} 次`, `${star.title} · ${star.count} submissions`)));
      }),
      // unknown-time zone
      unknown.length ? h('g', { className: 'pg-star-unknown' },
        h('rect', { className: 'pg-star-zone-rect', x: UNKNOWN_BOX.x, y: UNKNOWN_BOX.y, width: UNKNOWN_BOX.w, height: UNKNOWN_BOX.h, rx: 8 }),
        h('text', { className: 'pg-star-zone-label', x: UNKNOWN_BOX.x + 10, y: UNKNOWN_BOX.y + 16 }, msg('时间未知', 'Time unknown')),
        ...unknown.map((star, i) => {
          const x = UNKNOWN_BOX.x + 24 + i * 40;
          const y = UNKNOWN_BOX.y + 32;
          const selected = selection === star.id;
          return h('g', {
            key: star.id, className: 'pg-star', 'data-star': true, 'data-challenge-id': star.id, 'data-unknown': true,
            'data-selected': selected || undefined, tabIndex: 0, role: 'button', 'aria-pressed': selected,
            'aria-label': msg(`${star.title} · 提交 ${star.count} 次 · 时间未知`, `${star.title} · ${star.count} submissions · time unknown`),
            onClick: () => pick(star.id), onFocus: () => setFocusedId(star.id), onBlur: () => setFocusedId(undefined),
            onKeyDown: (event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); pick(star.id); } },
          },
            h('path', { className: 'pg-star-shape', d: starPath(STAR_R[star.size]), transform: `translate(${x} ${y})` }),
            h('title', null, star.title));
        })) : null,
      // label for the hovered / focused / selected star (selected by default)
      labeledStar ? (() => {
        const [x, y] = labeledStar.dated ? position(labeledStar, CX, CY) : [UNKNOWN_BOX.x + 24, UNKNOWN_BOX.y + 32];
        const anchor = x > CX ? 'end' : 'start';
        const dx = x > CX ? -14 : 14;
        return h('text', { className: 'pg-star-hint', x: x + dx, y, textAnchor: anchor }, hint);
      })() : null),
    h('figcaption', { className: 'pg-star-legend' },
      h('span', { className: 'pg-star-legend-item' }, h('span', { className: 'pg-star-legend-swatch pg-star-legend-filled', 'aria-hidden': true }), msg('有最终分', 'Has final score')),
      h('span', { className: 'pg-star-legend-item' }, h('span', { className: 'pg-star-legend-swatch pg-star-legend-hollow', 'aria-hidden': true }), msg('暂无最终分', 'No final score yet')),
      h('span', { className: 'pg-star-legend-item' }, h('span', { className: 'pg-star-legend-swatch pg-star-legend-small', 'aria-hidden': true }), msg('1 / 2–4 / 5+ 次提交', '1 / 2–4 / 5+ submissions')),
      h('span', { className: 'pg-star-legend-item' }, msg('环由内到外按月份由早到晚', 'Rings run earliest to latest month outward'))));
}
