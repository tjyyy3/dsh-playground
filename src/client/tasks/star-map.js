import * as React from 'react';
import { msg } from '../shared/preferences.js';
import { h } from '../shared/react.js';

// Star map for the V1 prototype, restyled to the starfield design language
// (see src/client/starfield/): circles with dashed selection rings on a
// warm-paper / deep-navy radial stage, an HTML hover pill and a floating
// legend. Score height is never encoded in color or brightness; filtering
// only dims stars. All classes live in the pg-sm-* namespace so they can
// never collide with the author's .pg-star-* / .pg-starfield-* styles.
const INNER_R = 46;
const RING_STEP = 46;
const STAR_R = [7.5, 11, 15];
const UNKNOWN_R = 8;

// Deterministic background dust: seeded LCG so every render (and every test
// or screenshot) sees the same sky. Animation is disabled for reduced motion.
const DUST = (() => {
  let seed = 0x2f6e2b1;
  const next = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  return Array.from({ length: 44 }, () => ({ x: next(), y: next(), r: 0.7 + next() * 1.5, o: 0.14 + next() * 0.26 }));
})();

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

// Four-point star glyph (✦) centered at (x, y); matches the starfield's star badge.
const sparkle = (x, y, s) => {
  const f = (v) => v.toFixed(1);
  return `M ${f(x)} ${f(y - s)} Q ${f(x)} ${f(y)} ${f(x + s)} ${f(y)} Q ${f(x)} ${f(y)} ${f(x)} ${f(y + s)} Q ${f(x)} ${f(y)} ${f(x - s)} ${f(y)} Q ${f(x)} ${f(y)} ${f(x)} ${f(y - s)} Z`;
};

const starNode = ({ star, x, y, r, series, selected, dimmed, unknown, handlers }) => h('g', {
  key: star.id, className: 'pg-star', 'data-star': true, 'data-challenge-id': star.id,
  'data-tone': star.hasFinal ? 'done' : 'pending',
  'data-series': series,
  'data-unknown': unknown || undefined,
  'data-selected': selected || undefined, 'data-dimmed': dimmed || undefined,
  tabIndex: 0, role: 'button', 'aria-pressed': selected,
  'aria-label': unknown
    ? msg(`${star.title} · 提交 ${star.count} 次 · 时间未知`, `${star.title} · ${star.count} submissions · time unknown`)
    : msg(`${star.title} · 提交 ${star.count} 次 · ${star.month ?? ''}`, `${star.title} · ${star.count} submissions · ${star.month ?? ''}`),
  ...handlers,
},
  h('circle', { cx: x.toFixed(1), cy: y.toFixed(1), r: r + 7, fill: 'transparent', pointerEvents: 'all' }),
  h('g', { className: 'pg-sm-visual' },
    h('circle', { className: 'pg-sm-core-bg', cx: x.toFixed(1), cy: y.toFixed(1), r }),
    h('path', { className: 'pg-sm-core', d: sparkle(x, y, r * 0.62) })),
  h('circle', { className: 'pg-sm-sel-ring', 'data-sel-ring': star.id, cx: x.toFixed(1), cy: y.toFixed(1), r: r + 7.5 }));

export function StarMap({ index, selection, filters, onSelect }) {
  const [focusedId, setFocusedId] = React.useState(undefined);
  const [hoveredId, setHoveredId] = React.useState(undefined);
  const visible = new Set(filters?.visibleIds ?? index.stars.map((star) => star.id));
  // Hue = competition series (stable palette order); fill = has a final score or not.
  const SERIES_COUNT = 6;
  const seriesOf = new Map((index.competitions ?? []).map((competition, i) => [competition, `s${i % SERIES_COUNT}`]));
  const seriesAttr = (star) => (star.competitions?.length ? seriesOf.get(star.competitions[0]) : 'sx');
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
  const bind = (star) => ({
    onClick: () => pick(star.id), onMouseEnter: () => setHoveredId(star.id), onMouseLeave: () => setHoveredId(undefined),
    onFocus: () => setFocusedId(star.id), onBlur: () => setFocusedId(undefined),
    onKeyDown: (event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); pick(star.id); } },
  });
  const metrics = (star) => msg(`提交 ${star.count} 次`, `${star.count} subs`);
  return h('figure', { className: 'pg-star-figure pg-star-stage' },
    h('svg', {
      className: 'pg-star-map', viewBox: `0 0 ${geo.width} ${geo.height}`, role: 'img', tabIndex: 0, onKeyDown: keyDown,
      'aria-label': msg('参赛履历星图：同心环为提交月份，圆形大小为提交次数，实心表示已有最终分',
        'Participation star map: rings are submission months, circle size is submission count, filled circles have a final score'),
    },
      // background dust (decorative only)
      h('g', { className: 'pg-sm-dust', 'aria-hidden': true },
        DUST.map((dot, i) => h('circle', { key: i, className: 'pg-sm-dust-dot', cx: (dot.x * geo.width).toFixed(1), cy: (dot.y * geo.height).toFixed(1), r: dot.r.toFixed(2), style: { opacity: dot.o.toFixed(2) } }))),
      // rings + month labels
      index.months.map((month, ring) => h('g', { key: month.key, className: 'pg-sm-ring' },
        h('circle', { className: 'pg-sm-ring-circle', cx: CX, cy: CY, r: INNER_R + ring * RING_STEP }),
        h('text', { className: 'pg-sm-ring-label', x: CX, y: CY - INNER_R - ring * RING_STEP - 4, textAnchor: 'middle' }, month.label))),
      h('line', { className: 'pg-sm-axis', x1: CX - 6, y1: CY, x2: CX + 6, y2: CY }),
      h('line', { className: 'pg-sm-axis', x1: CX, y1: CY - 6, x2: CX, y2: CY + 6 }),
      // dated stars, ordered ring by ring
      ...dated.map((star) => {
        const [x, y] = position(star, CX, CY);
        return starNode({ star, x, y, r: STAR_R[star.size], series: seriesAttr(star), selected: selection === star.id, dimmed: !visible.has(star.id), handlers: bind(star) });
      }),
      // unknown-time zone
      unknown.length ? h('g', { className: 'pg-sm-unknown' },
        h('rect', { className: 'pg-sm-zone-rect', x: UNKNOWN_BOX.x, y: UNKNOWN_BOX.y, width: UNKNOWN_BOX.w, height: UNKNOWN_BOX.h, rx: 8 }),
        h('text', { className: 'pg-sm-zone-label', x: UNKNOWN_BOX.x + 10, y: UNKNOWN_BOX.y + 16 }, msg('时间未知', 'Time unknown')),
        ...unknown.map((star, i) => {
          const x = UNKNOWN_BOX.x + 24 + i * 40;
          const y = UNKNOWN_BOX.y + 32;
          return starNode({ star, x, y, r: UNKNOWN_R, series: seriesAttr(star), selected: selection === star.id, dimmed: false, unknown: true, handlers: bind(star) });
        })) : null,
      // label for the hovered / focused / selected star (selected by default):
      // outlined title + mono tabular metrics sub-line
      labeledStar ? (() => {
        const [x, y] = labeledStar.dated ? position(labeledStar, CX, CY) : [UNKNOWN_BOX.x + 24, UNKNOWN_BOX.y + 32];
        const anchor = x > CX ? 'end' : 'start';
        const dx = x > CX ? -14 : 14;
        return h('g', { className: 'pg-sm-hint' },
          h('text', { className: 'pg-sm-hint-title', x: x + dx, y, textAnchor: anchor }, labeledStar.title),
          h('text', { className: 'pg-sm-hint-sub', x: x + dx, y: y + 13, textAnchor: anchor },
            metrics(labeledStar) + (labeledStar.hasFinal
              ? msg(` · 有最终分 ${labeledStar.finalCount} 次`, ` · ${labeledStar.finalCount} attempts with final score`)
              : '')));
      })() : null),
    // HTML hover pill (never an inline SVG <title>), anchored top-left
    labeledStar ? h('div', { className: 'pg-sm-hover-pill', role: 'status' },
      h('div', { className: 'pg-sm-hover-title' }, labeledStar.title),
      h('div', { className: 'pg-sm-hover-series' },
        labeledStar.competitions.length ? labeledStar.competitions.join(' · ') : msg('无赛事标签', 'No competition tags')),
      h('div', { className: 'pg-sm-hover-metrics' },
        metrics(labeledStar),
        labeledStar.hasFinal
          ? msg(` · 有最终分 ${labeledStar.finalCount} 次`, ` · ${labeledStar.finalCount} attempts with final score`)
          : msg(' · 暂无最终分', ' · no final score yet'))) : null,
    // floating legend overlay, bottom-left of the stage
    h('figcaption', { className: 'pg-sm-legend' },
      ...(index.competitions ?? []).map((competition, i) => h('span', { className: 'pg-sm-legend-item', key: competition },
        h('span', { className: 'pg-sm-legend-dot', 'data-series': `s${i % SERIES_COUNT}`, 'aria-hidden': true }), competition)),
      index.stars.some((star) => !star.competitions?.length) ? h('span', { className: 'pg-sm-legend-item' },
        h('span', { className: 'pg-sm-legend-dot', 'data-series': 'sx', 'aria-hidden': true }), msg('无赛事标签', 'No competition tags')) : null,
      h('span', { className: 'pg-sm-legend-item' }, msg('实心=有最终分 · 空心=暂无', 'Filled = final score · hollow = none yet')),
      h('span', { className: 'pg-sm-legend-item' }, msg('1 / 2–4 / 5+ 次提交', '1 / 2–4 / 5+ submissions')),
      h('span', { className: 'pg-sm-legend-item' }, msg('环由内到外按月份由早到晚', 'Rings run earliest to latest month outward'))));
}
