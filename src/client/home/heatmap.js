import * as React from 'react';
import { h } from '../shared/react.js';
import { currentLanguage, msg } from '../shared/preferences.js';
import { buildContributionCalendar, HEATMAP_WEEKS } from './heatmap-model.js';

const CELL = 10;
const GAP = 3;
const STEP = CELL + GAP;
const AXIS_W = 24;
const HEAD_H = 14;
const EN_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function cellGeometry(col, row) {
  return { x: AXIS_W + col * STEP, y: HEAD_H + row * STEP, width: CELL, height: CELL, rx: 2, ry: 2 };
}

export function ContributionHeatmap({ days, status, now, onOpenStarfield }) {
  const language = currentLanguage();
  const cal = React.useMemo(() => buildContributionCalendar(days, now, HEATMAP_WEEKS), [days, now]);
  const loadingLabel = msg(`正在加载近 ${cal.weeks} 周的提交记录…`, `Loading submissions for the last ${cal.weeks} weeks…`);
  const notice = {
    loading: loadingLabel,
    error: msg(`无法加载近 ${cal.weeks} 周的提交记录。`, `Could not load submissions for the last ${cal.weeks} weeks.`),
    partial: msg(`近 ${cal.weeks} 周的提交记录不完整，仅显示日期已知的提交。`,
      `Submission history for the last ${cal.weeks} weeks is incomplete. Only dated submissions are shown.`),
  }[status];
  const cells = status === 'partial' ? cal.cells.filter((cell) => cell.count > 0) : notice ? [] : cal.cells;
  const width = AXIS_W + cal.weeks * STEP - GAP;
  const height = HEAD_H + 7 * STEP - GAP;
  const monthText = (m) => (language === 'en' ? EN_MONTHS[m] : `${m + 1}月`);
  const weekdays = language === 'en'
    ? [[1, 'Mon'], [3, 'Wed'], [5, 'Fri']]
    : [[1, '一'], [3, '三'], [5, '五']];

  return h('div', { className: 'pg-home-heatmap', 'data-heatmap': 'github' },
    h('div', { className: 'pg-home-heatmap-head' },
      h('span', { className: 'pg-home-heatmap-title', 'data-loading-label': loadingLabel },
        h('span', null, notice ?? msg(`近 ${cal.weeks} 周共 ${cal.total} 次提交`, `${cal.total} submissions in the last ${cal.weeks} weeks`))),
      onOpenStarfield
        ? h('button', { type: 'button', className: 'pg-home-heatmap-link', onClick: onOpenStarfield }, msg('参赛星海 →', 'Starfield →'))
        : null),
    h('div', { className: 'pg-home-heatmap-scroll' },
      h('svg', {
        className: 'pg-home-heatmap-svg',
        viewBox: `0 0 ${width} ${height}`,
        width,
        height,
        role: 'img',
        'aria-label': notice ?? msg(`近 ${cal.weeks} 周解题热力图，共 ${cal.total} 次提交`, `${cal.weeks}-week contribution heatmap with ${cal.total} submissions`),
      },
      cal.months.map(({ col, month }) => h('text', {
        key: `m-${col}`,
        x: AXIS_W + col * STEP,
        y: 10,
        className: 'pg-hm-label',
      }, monthText(month))),
      weekdays.map(([row, label]) => h('text', {
        key: `d-${row}`,
        x: 0,
        y: HEAD_H + row * STEP + CELL - 1.5,
        className: 'pg-hm-label',
      }, label)),
      status === 'loading' ? h('g', { className: 'pg-hm-skeleton', 'aria-hidden': 'true' },
        Array.from({ length: cal.weeks * 7 }, (_, index) =>
          h('rect', { key: index, ...cellGeometry(Math.floor(index / 7), index % 7) }))) : null,
      cells.map((cell) => {
        const tip = cell.count > 0
          ? msg(`${cell.date} · ${cell.count} 次提交`, `${cell.date} · ${cell.count} ${cell.count === 1 ? 'submission' : 'submissions'}`)
          : msg(`${cell.date} · 无提交`, `${cell.date} · No submissions`);
        return h('rect', {
          key: cell.date,
          ...cellGeometry(cell.col, cell.row),
          className: 'pg-hm-cell',
          'data-level': cell.level,
          'data-date': cell.date,
          'data-count': cell.count,
        }, h('title', null, tip));
      }))),
    h('div', { className: 'pg-home-heatmap-foot' },
      h('span', { className: 'pg-home-heatmap-tz' }, msg('北京时间 · 自适应色阶', 'Beijing time · Adaptive scale')),
      h('span', { className: 'pg-home-heatmap-legend', 'aria-hidden': true },
        h('span', null, msg('少', 'Less')),
        ...[0, 1, 2, 3, 4].map((lv) => h('i', { key: lv, className: 'pg-hm-swatch', 'data-level': lv })),
        h('span', null, msg('多', 'More')))));
}
