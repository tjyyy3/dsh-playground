import * as React from 'react';
import { attemptScore } from '../../../lib/task/evidence.js';
import { h } from '../shared/react.js';
import { msg, usePluginLanguage } from '../shared/preferences.js';
import { displayAttemptTime } from '../tasks/attempts.js';
import { sortSubmissionRows, submissionStatus } from '../tasks/submit-evidence.js';
import { attemptTimestampMs, computeProgressFrontier, scoreProgressOf } from './progress-frontier.js';
import { challengeDisplayTitle, formatScore as formatNum, nebulaDisplayName as nebulaName, starSearchText } from './format.js';
import { clamp } from './layout.js';

function statusDotTone(tone) {
  if (tone === 'evaluating' || tone === 'running' || tone === 'active') return 'running';
  if (tone === 'warning') return 'attention';
  if (tone === 'error') return 'error';
  if (tone === 'muted' || tone === 'neutral') return 'muted';
  return 'done';
}

export function OfficialProgressChart({ attempts, sota, scoreMax }) {
  usePluginLanguage();
  const frontier = computeProgressFrontier(attempts, { sota, scoreMax, width: 292, height: 124 });
  const sotaLabel = Number.isFinite(sota) ? `SOTA ${formatNum(sota, 3)}` : null;
  if (!frontier.points.length) {
    return h('div', { className: 'pg-sf-chart-box' },
      h('div', { className: 'pg-sf-chart-head' },
        h('span', null, msg('官方成绩爬升曲线', 'Official progress frontier')),
        Number.isFinite(sota) ? h('span', { className: 'pg-mono' }, sotaLabel) : null),
      h('p', { className: 'pg-note', style: { margin: '6px 0 2px', fontSize: '11.5px' } },
        msg('暂无已出分的本人提交记录。', 'No scored personal submissions yet.')));
  }
  const { width, height, padL, padR, padT, padB, ticks, points, stepCoords, sotaY, toY } = frontier;
  return h('div', { className: 'pg-sf-chart-box', 'data-chart': 'progress-frontier' },
    h('div', { className: 'pg-sf-chart-head' },
      h('span', null, msg(`成绩爬升 (${points.length} 次出分)`, `Progress (${points.length} scored)`)),
      Number.isFinite(sota) ? h('span', { style: { fontFamily: 'var(--pg-font-mono)' } }, sotaLabel) : null),
    h('svg', { viewBox: `0 0 ${width} ${height}`, width: '100%', height: 124, style: { display: 'block' }, role: 'img', 'aria-label': msg('官方成绩爬升曲线', 'Official progress frontier') },
      ticks.map((tick) => {
        const y = toY(tick);
        return h('g', { key: tick },
          h('line', { x1: padL, x2: width - padR, y1: y.toFixed(1), y2: y.toFixed(1), stroke: 'var(--pg-line)', strokeDasharray: tick > 0 ? '2 3' : undefined }),
          h('text', { x: padL - 5, y: (y + 3).toFixed(1), textAnchor: 'end', fontSize: 9, fill: 'var(--pg-label)', fontFamily: 'var(--pg-font-mono)' }, String(tick)));
      }),
      sotaY !== null ? h('g', { 'data-sota-line': 'true' },
        h('line', { x1: padL, x2: width - padR, y1: sotaY.toFixed(1), y2: sotaY.toFixed(1), stroke: 'var(--pg-warning)', strokeWidth: 1.2, strokeDasharray: '4 3' }),
        h('text', { x: width - padR, y: Math.max(padT + 8, sotaY - 4).toFixed(1), textAnchor: 'end', fontSize: 9, fill: 'var(--pg-warning)', fontFamily: 'var(--pg-font-mono)' }, sotaLabel)) : null,
      stepCoords.length >= 2 ? h('polyline', {
        'data-step-frontier': 'true',
        points: stepCoords.join(' '),
        fill: 'none',
        stroke: 'var(--pg-accent)',
        strokeWidth: 2,
        strokeLinejoin: 'round',
      }) : null,
      points.map((pt) => h('g', { key: `${pt.id}-${pt.n}` },
        h('circle', {
          cx: pt.x.toFixed(1),
          cy: pt.y.toFixed(1),
          r: pt.isBest ? 3.8 : 2.6,
          fill: pt.isBest ? 'var(--pg-accent)' : 'var(--pg-muted)',
          stroke: 'var(--pg-panel)',
          strokeWidth: 1.2,
          'data-point-kind': pt.isBest ? 'best' : 'other',
        }, h('title', null, `#${pt.id} · ${formatNum(pt.score, 2)}${pt.date ? ` (${pt.date})` : ''}`)),
        pt.date && (pt.n === 1 || pt.n === points.length) ? h('text', {
          x: pt.x.toFixed(1),
          y: height - 4,
          textAnchor: pt.n === 1 ? 'start' : 'end',
          fontSize: 8.5,
          fill: 'var(--pg-label)',
          fontFamily: 'var(--pg-font-mono)',
        }, pt.date) : null))));
}

function sortValue({ attempts, bestScore, sota, submissionCount }, mode) {
  if (mode === 'recent') {
    return attempts.reduce((latest, item) => Math.max(latest, attemptTimestampMs(item) ?? -Infinity), -Infinity);
  }
  if (mode === 'subs-desc') return submissionCount;
  if (!Number.isFinite(bestScore)) return -Infinity;
  if (mode === 'gap-desc') return Number.isFinite(sota) ? sota - bestScore : -Infinity;
  return mode === 'score-asc' ? -bestScore : bestScore;
}

export function StarfieldInspectorRail({
  layout,
  mode,
  selectedNebulaId,
  focusedStarKey,
  metricsOf,
  onSelectChallenge,
  onSelectNebula,
  onResetScope,
  onOpenSubmissions,
  onOpenStatement,
  onShareChallenge,
  onHandoffChallenge,
  onOpenController,
  onBrowseCatalog,
  showUnlit,
}) {
  const language = usePluginLanguage();
  const [searchQuery, setSearchQuery] = React.useState('');
  const [periodFilter, setPeriodFilter] = React.useState('all');
  const [sortMode, setSortMode] = React.useState('recent');
  const [showAllAttempts, setShowAllAttempts] = React.useState(false);

  React.useEffect(() => {
    setPeriodFilter('all');
    setSearchQuery('');
  }, [selectedNebulaId]);

  React.useEffect(() => {
    setShowAllAttempts(false);
  }, [focusedStarKey]);

  const nebulae = layout?.nebulae ?? [];
  const stars = layout?.stars ?? [];
  const activeNebula = selectedNebulaId ? nebulae.find((nb) => nb.id === selectedNebulaId) : null;
  const focusedStar = focusedStarKey ? stars.find((s) => s.key === focusedStarKey) : null;
  const nebulaById = new Map(nebulae.map((nb) => [nb.id, nb]));
  const scopedStars = activeNebula ? activeNebula.members : stars;
  const litStars = React.useMemo(() => scopedStars.filter((star) => !star.group.unlit).map((star) => {
    const metrics = metricsOf(star.group);
    return { star, metrics, title: challengeDisplayTitle(star.group.challenge), value: sortValue(metrics, sortMode) };
  }).sort((a, b) => {
    if (a.value !== b.value) return b.value - a.value;
    if (sortMode === 'recent') {
      const fallback = b.metrics.submissionCount - a.metrics.submissionCount || a.title.localeCompare(b.title, language);
      if (fallback) return fallback;
    }
    return a.star.group.challenge.id.localeCompare(b.star.group.challenge.id) || a.star.key.localeCompare(b.star.key);
  }), [scopedStars, metricsOf, sortMode, language]);

  // Mode C: Selected Unlit Dim Star
  if (mode === 'unlit' && focusedStar?.group?.unlit) {
    const ch = focusedStar.group.challenge;
    const series = focusedStar.nebulae.map((id) => nebulaById.get(id)).filter(Boolean);
    return h('div', { className: 'pg-starfield-rail-body', 'data-rail-mode': 'unlit' },
      h('div', { className: 'pg-sf-rail-header' },
        h('h3', { className: 'pg-sf-rail-title' }, h('span', null, msg('未做赛题', 'Unlit challenge'))),
        h('button', { type: 'button', className: 'pg-sf-back', 'data-action': 'rail-back', onClick: onResetScope },
          activeNebula ? msg('返回赛事', 'Back to contest') : msg('返回总览', 'Back'))),
      h('div', { className: 'pg-sf-detail-card' },
        h('div', { className: 'pg-sf-detail-head' },
          h('h4', { className: 'pg-sf-detail-title' }, challengeDisplayTitle(ch)),
          series.length ? h('div', { className: 'pg-sf-series-tags' },
            series.map((nb) => h('span', { key: nb.id, className: 'pg-sf-series-chip' },
              h('span', { className: 'pg-sf-dot', style: { background: nb.color } }), nebulaName(nb)))) : null),
        h('p', { className: 'pg-note', style: { margin: 0, fontSize: '12px' } },
          msg('该赛题尚未点亮。可先查看完整题面与评测规则，或直接交给工作区主控开始解题。',
            'This challenge is not lit yet. Inspect its statement and rules, or hand it to the workspace controller.')),
        h('div', { className: 'pg-sf-actions' },
          onOpenStatement ? h('button', { type: 'button', className: 'pg-button', onClick: () => onOpenStatement(ch) }, msg('查看题面', 'View statement')) : null,
          onHandoffChallenge ? h('button', { type: 'button', className: 'pg-button pg-primary', onClick: () => onHandoffChallenge(ch) }, msg('交给主控点亮此星 →', 'Hand off to controller →')) : null)));
  }

  // Mode B: Selected Lit Challenge Star
  if (mode === 'star' && focusedStar && !focusedStar.group?.unlit) {
    const ch = focusedStar.group.challenge;
    const metrics = metricsOf(focusedStar.group);
    const series = focusedStar.nebulae.map((id) => nebulaById.get(id)).filter(Boolean);
    const hasSota = Number.isFinite(metrics.bestScore) && Number.isFinite(metrics.sota) && metrics.sota > 0;
    const gap = hasSota ? metrics.sota - metrics.bestScore : null;
    const localTaskCount = focusedStar.group.rows?.length ?? 0;
    const sortedAttempts = [...(metrics.attempts ?? [])].sort(sortSubmissionRows);
    let bestScoredAttempt = null;
    let bestScoredValue = -Infinity;
    for (const item of sortedAttempts) {
      const { finalScore } = attemptScore(item);
      if (Number.isFinite(finalScore) && finalScore > bestScoredValue) {
        bestScoredValue = finalScore;
        bestScoredAttempt = item;
      }
    }
    return h('div', { className: 'pg-starfield-rail-body', 'data-rail-mode': 'star' },
      h('div', { className: 'pg-sf-rail-header' },
        h('h3', { className: 'pg-sf-rail-title' },
          h('span', { className: 'pg-sf-dot', 'data-tone': focusedStar.status }),
          h('span', null, msg('单题战绩详情', 'Challenge details'))),
        h('button', { type: 'button', className: 'pg-sf-back', 'data-action': 'rail-back', onClick: onResetScope },
          activeNebula ? msg('返回赛事', 'Back to contest') : msg('返回总览', 'Back'))),
      h('div', { className: 'pg-sf-detail-card' },
        h('div', { className: 'pg-sf-detail-head' },
          h('h4', { className: 'pg-sf-detail-title' }, challengeDisplayTitle(ch)),
          series.length ? h('div', { className: 'pg-sf-series-tags' },
            series.map((nb) => h('button', {
              key: nb.id, type: 'button', className: 'pg-sf-series-chip', style: { cursor: 'pointer' },
              onClick: () => onSelectNebula?.(nb.id),
            }, h('span', { className: 'pg-sf-dot', style: { background: nb.color } }), nebulaName(nb)))) : null),
        h('div', { className: 'pg-sf-metrics' },
          h('div', { className: 'pg-sf-metric-box' },
            h('div', { className: 'pg-sf-metric-val' },
              Number.isFinite(metrics.bestScore) ? formatNum(metrics.bestScore, 2) : '—',
              Number.isFinite(metrics.sota) ? h('small', { style: { fontSize: '11px', fontWeight: 400, color: 'var(--pg-muted)' } }, ` / ${formatNum(metrics.sota, 1)}`) : null),
            h('div', { className: 'pg-sf-metric-lbl' },
              gap !== null
                ? (gap <= 0 ? msg('已追平/领先 SOTA', 'Matched/beat SOTA') : msg(`距 SOTA 差 ${formatNum(gap, 2)}`, `${formatNum(gap, 2)} below SOTA`))
                : msg('本人最佳 / SOTA', 'Best / SOTA'))),
          h('div', { className: 'pg-sf-metric-box' },
            h('div', { className: 'pg-sf-metric-val' }, String(metrics.submissionCount || 0)),
            h('div', { className: 'pg-sf-metric-lbl' },
              localTaskCount > 0
                ? msg(`次提交 · ${localTaskCount} 本地任务`, `subs · ${localTaskCount} local`)
                : msg('次提交', 'submissions')))),
        h(OfficialProgressChart, { attempts: metrics.attempts, sota: metrics.sota, scoreMax: metrics.scoreMax }),
        h('div', { className: 'pg-sf-actions' },
          localTaskCount > 0 && onOpenController
            ? h('button', { type: 'button', className: 'pg-button pg-primary', 'data-action': 'open-controller', onClick: () => onOpenController(ch) }, msg('前往主控', 'Open controller'))
            : null,
          onOpenStatement ? h('button', {
            type: 'button', className: 'pg-button', 'data-action': 'open-statement',
            onClick: () => onOpenStatement({ ...ch, revisit: {
              bestScore: metrics.bestScore, sota: metrics.sota, submissionCount: metrics.submissionCount || undefined,
              latestAttemptId: sortedAttempts[0]?.id, localTaskCount,
            } }),
          }, msg('查看题面', 'View statement')) : null,
          bestScoredAttempt && onShareChallenge ? h('button', {
            type: 'button',
            className: 'pg-button',
            'data-action': 'share-challenge',
            onClick: () => {
              const namedSeries = series.filter((nb) => !nb.isOther);
              const competitionName = namedSeries.length ? namedSeries.map(nebulaName).filter(Boolean).join(' · ') : '';
              const frontier = computeProgressFrontier(metrics.attempts, { sota: metrics.sota, scoreMax: metrics.scoreMax });
              onShareChallenge({
                starKey: focusedStar.key,
                challenge: ch,
                attempt: {
                  ...bestScoredAttempt,
                  challengeId: bestScoredAttempt.challengeId || ch.id,
                  challengeTitle: bestScoredAttempt.challengeTitle || ch.title,
                  challengeTitleZh: bestScoredAttempt.challengeTitleZh || ch.titleZh,
                  baseUrl: bestScoredAttempt.baseUrl || ch.baseUrl,
                  ...(competitionName ? { competitionName } : {}),
                },
                competitionName,
                topScore: metrics.sota,
                scoreMax: metrics.scoreMax,
                scoreHistory: frontier.points,
              });
            },
          }, msg('分享战绩', 'Share result')) : null)),
      (() => {
        const visibleAttempts = showAllAttempts ? sortedAttempts : sortedAttempts.slice(0, 8);
        return h('section', { className: 'pg-sf-attempts-box', 'data-starfield-attempts': 'true', 'aria-label': msg('提交记录', 'Submissions') },
          h('div', { className: 'pg-sf-attempts-head' },
            h('strong', null, msg('提交记录', 'Submissions')),
            h('span', { className: 'pg-sf-attempts-count' }, String(sortedAttempts.length))),
          sortedAttempts.length ? h('div', { className: 'pg-sf-attempts-list' },
            visibleAttempts.map((item) => {
              const { finalScore } = attemptScore(item);
              const status = submissionStatus(item);
              const isBest = Number.isFinite(finalScore) && Number.isFinite(metrics.bestScore) && finalScore === metrics.bestScore;
              return h('button', {
                key: `${item.id ?? ''}-${item.createdAt ?? ''}`,
                type: 'button',
                className: 'pg-sf-attempt-row',
                'data-attempt-id': item.id != null ? String(item.id) : undefined,
                onClick: () => onOpenSubmissions?.(ch.id, item),
                title: msg('点击打开该次提交的完整评分详情', 'Open scorecard for this submission'),
              },
              h('span', { className: 'pg-sf-attempt-left' },
                h('span', { className: 'pg-sf-dot', 'data-tone': statusDotTone(status.tone) }),
                h('span', { className: 'pg-sf-attempt-id' }, item.id != null ? `#${item.id}` : '—'),
                h('span', { className: 'pg-sf-attempt-status', 'data-tone': status.tone }, status.label)),
              h('span', { className: 'pg-sf-attempt-right' },
                isBest ? h('span', { className: 'pg-sf-best-pill' }, msg('最佳', 'Best')) : null,
                Number.isFinite(finalScore)
                  ? h('span', { className: 'pg-sf-attempt-score' }, formatNum(finalScore, 2))
                  : null,
                h('time', { className: 'pg-sf-attempt-time' }, displayAttemptTime(item.createdAt))));
            }),
            sortedAttempts.length > 8 ? h('button', {
              type: 'button',
              className: 'pg-sf-attempts-more',
              onClick: () => setShowAllAttempts((prev) => !prev),
            }, showAllAttempts
              ? msg('收起记录', 'Show fewer')
              : msg(`展开全部 ${sortedAttempts.length} 条提交`, `Show all ${sortedAttempts.length} submissions`)) : null)
            : h('p', { className: 'pg-note', style: { margin: '4px 0 0', fontSize: '11.5px' } },
              msg('暂无提交记录。', 'No submissions yet.')));
      })());
  }

  // Mode A: Overview or Selected Competition Nebula
  const unlitStars = showUnlit ? scopedStars.filter((s) => s.group?.unlit) : [];
  const totalSubs = litStars.reduce((sum, { metrics }) => sum + metrics.submissionCount, 0);
  const totalPool = activeNebula
    ? Math.max(activeNebula.total || 0, litStars.length)
    : nebulae.reduce((sum, nb) => sum + (nb.total || nb.litCount || 0), 0);
  const showSearch = litStars.length >= 5;
  const litNebulae = nebulae.filter((nb) => nb.litCount > 0);
  const activeSubClusters = activeNebula?.subClusters ?? [];
  const overviewSubClusters = litNebulae.flatMap((nb) => nb.subClusters ?? []);
  const showFilter = activeNebula
    ? activeSubClusters.length > 1
    : litStars.length >= 2 && (litNebulae.length > 1 || overviewSubClusters.length > 1);
  const validFilterValues = new Set(['all']);
  if (activeNebula) {
    for (const sc of activeSubClusters) validFilterValues.add(`period:${sc.id}`);
  } else {
    for (const nb of litNebulae) {
      validFilterValues.add(`nebula:${nb.id}`);
      if ((nb.subClusters?.length ?? 0) > 1) {
        for (const sc of nb.subClusters) validFilterValues.add(`period:${sc.id}`);
      }
    }
  }
  const activeFilter = validFilterValues.has(periodFilter) ? periodFilter : 'all';
  const needle = searchQuery.trim().toLowerCase();
  const matchesFilter = (star) => {
    if (!showFilter || activeFilter === 'all') return true;
    if (activeFilter.startsWith('nebula:')) {
      return star.nebulae.includes(activeFilter.slice('nebula:'.length));
    }
    if (activeFilter.startsWith('period:')) {
      return star.subClusterKey === activeFilter.slice('period:'.length);
    }
    return star.subClusterKey === activeFilter;
  };
  const filteredLit = (showSearch || showFilter)
    ? litStars.filter(({ star }) => matchesFilter(star) && (!showSearch || !needle || starSearchText(star).includes(needle)))
    : litStars;

  const heading = activeNebula ? nebulaName(activeNebula) : msg('全部参赛星域', 'All starfield contests');
  const suppressedUnlit = activeNebula ? activeNebula.suppressedUnlit : nebulae.some((nb) => nb.suppressedUnlit);
  const curatedCount = unlitStars.length;

  return h('div', { className: 'pg-starfield-rail-body', 'data-rail-mode': activeNebula ? 'nebula' : 'all' },
    h('div', { className: 'pg-sf-rail-header' },
      h('h3', { className: 'pg-sf-rail-title' },
        activeNebula ? h('span', { className: 'pg-sf-dot', style: { background: activeNebula.color } }) : null,
        h('span', null, heading)),
      activeNebula ? h('button', { type: 'button', className: 'pg-sf-back', onClick: onResetScope }, msg('全部赛事', 'All contests')) : null),
    h('div', { className: 'pg-sf-metrics' },
      h('div', { className: 'pg-sf-metric-box' },
        h('div', { className: 'pg-sf-metric-val' }, totalPool > litStars.length ? `${litStars.length} / ${totalPool}` : String(litStars.length)),
        h('div', { className: 'pg-sf-metric-lbl' }, totalPool > litStars.length ? msg('已点亮 / 总赛题', 'Lit / Total') : msg('已点亮赛题', 'Lit challenges'))),
      h('div', { className: 'pg-sf-metric-box' },
        h('div', { className: 'pg-sf-metric-val' }, String(totalSubs)),
        h('div', { className: 'pg-sf-metric-lbl' }, msg('累计提交', 'Submissions')))),
    litStars.length >= 2 ? h('div', { className: 'pg-sf-search-bar' },
      showSearch ? h('input', {
        type: 'search',
        className: 'pg-sf-search-input',
        value: searchQuery,
        placeholder: msg(`搜索 ${litStars.length} 道已点亮赛题…`, `Search ${litStars.length} lit challenges…`),
        'aria-label': msg('搜索已点亮赛题', 'Search lit challenges'),
        onChange: (event) => setSearchQuery(event.target.value),
      }) : null,
      showFilter ? h('select', {
        className: 'pg-sf-period-select',
        value: activeFilter,
        'aria-label': activeNebula ? msg('按分期筛选', 'Filter by period') : msg('按赛事或分期筛选', 'Filter by contest or period'),
        onChange: (event) => setPeriodFilter(event.target.value),
      },
      activeNebula
        ? [
            h('option', { key: 'all', value: 'all' }, msg('全部分期', 'All periods')),
            ...activeSubClusters.map((sc) => h('option', { key: sc.id, value: `period:${sc.id}` }, msg(...sc.labelPair))),
          ]
        : [
            h('option', { key: 'all', value: 'all' }, msg('全部赛事 / 分期', 'All contests / periods')),
            ...litNebulae.map((nb) => {
              const name = nebulaName(nb);
              if ((nb.subClusters?.length ?? 0) > 1) {
                return h('optgroup', { key: `nb-group:${nb.id}`, label: name },
                  h('option', { value: `nebula:${nb.id}` }, msg(`全部 · ${name}`, `All · ${name}`)),
                  nb.subClusters.map((sc) => h('option', { key: sc.id, value: `period:${sc.id}` }, msg(...sc.labelPair))));
              }
              return h('option', { key: `nb-opt:${nb.id}`, value: `nebula:${nb.id}` }, name);
            }),
          ]) : null,
      h('select', {
        className: 'pg-sf-sort-select',
        value: sortMode,
        'aria-label': msg('赛题排序', 'Sort challenges'),
        onChange: (event) => setSortMode(event.target.value),
      },
      h('option', { value: 'recent' }, msg('最近提交', 'Recent')),
      h('option', { value: 'score-desc' }, msg('得分高→低', 'Score: high to low')),
      h('option', { value: 'score-asc' }, msg('得分低→高', 'Score: low to high')),
      h('option', { value: 'gap-desc' }, msg('离榜首最远', 'Farthest from top')),
      h('option', { value: 'subs-desc' }, msg('提交最多', 'Most submissions')))) : null,
    h('div', { className: 'pg-sf-list' },
      filteredLit.map(({ star, metrics: m, title }) => {
        const ch = star.group.challenge;
        const progress = scoreProgressOf(m);
        const pct = progress ? clamp(progress.pct * 100, 0, 100) : 0;
        const pctLabel = pct.toFixed(0);
        const barTitle = progress
          ? (progress.mode === 'sota'
            ? msg(`最佳分占 SOTA ${pctLabel}%`, `Best score is ${pctLabel}% of SOTA`)
            : msg(`按满分 ${formatNum(progress.denominator, 2)} 估算 ${pctLabel}%（暂缺 SOTA）`, `${pctLabel}% of max ${formatNum(progress.denominator, 2)} (SOTA unavailable)`))
          : undefined;
        const localCount = star.group.rows?.length ?? 0;
        return h('button', {
          key: star.key,
          type: 'button',
          className: 'pg-sf-row',
          'data-challenge-id': ch.id,
          'data-active': star.key === focusedStarKey ? 'true' : undefined,
          onClick: () => onSelectChallenge?.(star),
        },
        h('span', { className: 'pg-sf-row-main' },
          h('span', { className: 'pg-sf-row-title' },
            h('span', { className: 'pg-sf-dot', 'data-tone': star.status }),
            h('span', { title }, title),
            star.nebulae.length > 1 ? h('span', { className: 'pg-sf-overlap-tag' }, msg('∩ 跨赛', '∩ Multi')) : null),
          h('span', { className: 'pg-sf-row-sub' },
            [
              m.submissionCount > 0 ? msg(`${m.submissionCount} 次提交`, `${m.submissionCount} subs`) : msg('本地探索中', 'Local work'),
              localCount > 0 ? msg(`${localCount} 任务`, `${localCount} tasks`) : null,
              star.subClusterLabelPair ? msg(...star.subClusterLabelPair) : null,
            ].filter(Boolean).join(' · '))),
        h('span', { className: 'pg-sf-row-score' },
          h('span', { className: 'pg-sf-score-text' },
            Number.isFinite(m.bestScore) ? formatNum(m.bestScore, 2) : '—',
            Number.isFinite(m.sota) ? h('small', null, ` / ${formatNum(m.sota, 1)}`) : null),
          progress ? h('span', { className: 'pg-sf-bar', 'data-progress-mode': progress.mode, title: barTitle },
            h('span', { className: 'pg-sf-bar-fill', style: { width: `${pctLabel}%` } })) : null));
      }),
      !filteredLit.length && (showSearch || showFilter) ? h('p', { className: 'pg-note', style: { margin: '6px 0' } }, msg('没有匹配的赛题。', 'No matching challenges.')) : null),
    unlitStars.length ? h('div', { className: 'pg-sf-list' },
      unlitStars.slice(0, 12).map((star) => {
        const ch = star.group.challenge;
        return h('button', {
          key: star.key,
          type: 'button',
          className: 'pg-sf-row',
          'data-unlit': ch.id,
          onClick: () => onSelectChallenge?.(star),
        },
        h('span', { className: 'pg-sf-row-main' },
          h('span', { className: 'pg-sf-row-title' },
            h('span', null, `${star.group.bookmarked ? '★ ' : '✦ '}${challengeDisplayTitle(ch)}`))),
        h('span', { className: 'pg-sf-row-sub' }, msg('未做', 'Unlit')));
      })) : null,
    activeNebula && (suppressedUnlit || totalPool > litStars.length) ? h('div', { className: 'pg-sf-footer' },
      h('span', { className: 'pg-sf-footer-title' },
        suppressedUnlit
          ? msg(`已点亮 ${litStars.length} 题，画布仅展示已做题 · 本赛共 ${totalPool} 题`, `${litStars.length} lit shown on canvas · ${totalPool} total`)
          : msg(`画布展示精选 ${curatedCount} 题（收藏与当期优先）· 本赛共 ${totalPool} 题`, `Showing ${curatedCount} featured (bookmarks & current period first) · ${totalPool} total`)),
      onBrowseCatalog ? h('button', {
        type: 'button', className: 'pg-button',
        onClick: () => onBrowseCatalog({ competition: activeNebula.id }),
      }, msg('去赛题库查看全部 →', 'Browse all in catalog →')) : null) : null);
}
