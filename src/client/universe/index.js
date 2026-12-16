/**
 * The participation universe tab: a star map of everything the signed-in account has done
 * on the platform. Every challenge the account entered is a star in its discipline sector,
 * every authored paper a diamond on the outer author ring, and the stars of one competition
 * are joined by a line. The side panel explains a selected star, or summarises what the
 * account has gathered so far. Data is read only while the tab is mounted and dropped as
 * soon as the account changes.
 */
import * as React from 'react';
import { h } from '../shared/react.js';
import { currentLanguage, msg, usePluginLanguage } from '../shared/preferences.js';
import { resolveText, stateLabel } from '../shared/locale.js';
import { openableWebUrl } from '../shared/display.js';
import { webRootOf } from '../shared/web-address.js';
import {
  UNCATEGORIZED, buildUniverse, challengeTitle, formatDay, formatScore, historyTrail, layoutUniverse, reviewPrompt, signedDelta,
} from './star-map.js';

export const universeCss = `
.pg-universe { display: grid; grid-template-columns: minmax(0, 1fr) minmax(280px, 340px); gap: 14px; flex: 1; min-width: 0; min-height: 0; padding: 14px 16px; overflow: auto; color: var(--pg-text) }
.pg-universe-map { display: grid; gap: 10px; min-width: 0; align-content: start }
.pg-universe-head { display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between; gap: 4px 12px }
.pg-universe-head h2 { margin: 0; font-size: 16px; font-weight: 600 }
.pg-universe-subtitle { margin: 0; color: var(--pg-muted); font-size: 12.5px }
.pg-universe-summary { color: var(--pg-muted); font-size: 12px; font-family: var(--pg-font-mono) }
.pg-universe-sky { width: 100%; height: auto; max-height: calc(100vh - 260px); aspect-ratio: 1 / 1; display: block; border: 1px solid var(--pg-line); border-radius: var(--pg-r10); background: radial-gradient(circle at 50% 50%, var(--pg-inset) 0%, var(--pg-panel) 70%) }
.pg-universe-sky:focus { outline: none }
.pg-universe-sector { fill: var(--pg-inset); stroke: var(--pg-line); stroke-width: 0.6; transition: fill .25s ease }
.pg-universe-sector[data-focus="true"] { fill: var(--pg-accent-soft) }
.pg-universe-sector-label { fill: var(--pg-label); font-size: 13px; font-family: var(--pg-font-body); text-anchor: middle; dominant-baseline: middle; pointer-events: none }
.pg-universe-sector-label[data-focus="true"] { fill: var(--pg-text); font-weight: 600 }
.pg-universe-sector-count { fill: var(--pg-muted); font-size: 10.5px; font-family: var(--pg-font-mono); text-anchor: middle; pointer-events: none }
.pg-universe-ring { fill: none; stroke: var(--pg-line); stroke-width: 0.6; stroke-dasharray: 2 6 }
.pg-universe-ring-label { fill: var(--pg-muted); font-size: 10px; font-family: var(--pg-font-mono); text-anchor: middle }
.pg-universe-link { fill: none; stroke: var(--pg-muted); stroke-width: 1.4; stroke-dasharray: 6 6; stroke-linecap: round; opacity: .55; transition: opacity .25s ease, stroke-width .25s ease; animation: pg-universe-dash 24s linear infinite }
.pg-universe-link[data-focus="true"] { opacity: 1; stroke-width: 2.2 }
.pg-universe-link[data-dim="true"] { opacity: .12 }
.pg-universe-star { cursor: pointer; outline: none }
.pg-universe-star-halo { fill: var(--pg-accent); opacity: .22; animation: pg-universe-twinkle 3.6s ease-in-out infinite }
.pg-universe-star-core { fill: var(--pg-accent); stroke: var(--pg-panel); stroke-width: 1.2; transition: transform .2s ease }
.pg-universe-star[data-tone="high"] .pg-universe-star-core { fill: var(--pg-success) }
.pg-universe-star[data-tone="high"] .pg-universe-star-halo { fill: var(--pg-success) }
.pg-universe-star[data-tone="low"] .pg-universe-star-core { fill: var(--pg-info) }
.pg-universe-star[data-tone="low"] .pg-universe-star-halo { fill: var(--pg-info) }
.pg-universe-star[data-tone="mid"] .pg-universe-star-core { fill: var(--pg-accent) }
.pg-universe-star[data-tone="mid"] .pg-universe-star-halo { fill: var(--pg-accent) }
.pg-universe-star[data-selected="true"] .pg-universe-star-core { stroke: var(--pg-text); stroke-width: 2 }
.pg-universe-star[data-selected="true"] .pg-universe-star-halo, .pg-universe-star:hover .pg-universe-star-halo, .pg-universe-star:focus-visible .pg-universe-star-halo { opacity: .5 }
.pg-universe-star[data-dim="true"] { opacity: .18 }
.pg-universe-star:focus-visible .pg-universe-star-core { stroke: var(--pg-text); stroke-width: 2 }
.pg-universe-alert { fill: none; stroke: var(--pg-error); stroke-width: 1.2; stroke-dasharray: 3 3 }
.pg-universe-paper { fill: var(--pg-info); stroke: var(--pg-panel); stroke-width: 1; cursor: pointer; outline: none }
.pg-universe-paper[data-dim="true"] { opacity: .18 }
.pg-universe-paper:hover, .pg-universe-paper:focus-visible { stroke: var(--pg-text); stroke-width: 1.6 }
.pg-universe-core { fill: var(--pg-muted); opacity: .35 }
.pg-universe-legend { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 14px; margin: 0; padding: 8px 12px; border: 1px solid var(--pg-line); border-radius: var(--pg-r10); background: var(--pg-panel); font-size: 12px; color: var(--pg-muted) }
.pg-universe-legend li { display: inline-flex; align-items: center; gap: 6px }
.pg-universe-swatch { width: 10px; height: 10px; border-radius: 50%; background: var(--pg-accent); display: inline-block }
.pg-universe-swatch[data-tone="high"] { background: var(--pg-success) }
.pg-universe-swatch[data-tone="low"] { background: var(--pg-info) }
.pg-universe-swatch[data-kind="paper"] { border-radius: 2px; background: var(--pg-info); transform: rotate(45deg) }
.pg-universe-swatch[data-kind="link"] { border-radius: 0; height: 0; width: 16px; border-top: 2px dashed var(--pg-muted); background: none }
.pg-universe-swatch[data-kind="alert"] { background: none; border: 1.5px dashed var(--pg-error) }
.pg-universe-chips { display: flex; flex-wrap: wrap; gap: 6px; margin: 0; padding: 0; list-style: none }
.pg-universe-chip { display: inline-flex; align-items: center; gap: 6px; padding: 3px 9px; border: 1px solid var(--pg-control-line); border-radius: 999px; background: var(--pg-panel); color: var(--pg-text); font-size: 12px; cursor: pointer }
.pg-universe-chip[data-active="true"] { border-color: var(--pg-accent-line); background: var(--pg-accent-soft); color: var(--pg-accent-strong) }
.pg-universe-chip small { color: var(--pg-muted); font-family: var(--pg-font-mono); font-size: 11px }
.pg-universe-chip-dot { width: 8px; height: 8px; border-radius: 50%; display: inline-block }
.pg-universe-panel { display: grid; gap: 10px; align-content: start; min-width: 0; padding: 12px 14px; border: 1px solid var(--pg-line); border-radius: var(--pg-r10); background: var(--pg-panel) }
.pg-universe-panel h3 { margin: 0; font-size: 14px; font-weight: 600; overflow-wrap: anywhere }
.pg-universe-panel h4 { margin: 6px 0 0; font-size: 12px; font-weight: 600; color: var(--pg-label); text-transform: uppercase; letter-spacing: .04em }
.pg-universe-panel p { margin: 0; font-size: 12.5px; color: var(--pg-muted) }
.pg-universe-tiles { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px; margin: 0; padding: 0; list-style: none }
.pg-universe-tiles li { display: grid; gap: 2px; padding: 8px 10px; border: 1px solid var(--pg-control-line); border-radius: var(--pg-r8); background: var(--pg-inset) }
.pg-universe-tiles strong { font-size: 18px; font-weight: 600; font-family: var(--pg-font-mono) }
.pg-universe-tiles span { font-size: 11.5px; color: var(--pg-muted) }
.pg-universe-meta { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 3px 10px; margin: 0; font-size: 12.5px }
.pg-universe-meta dt { color: var(--pg-muted) }
.pg-universe-meta dd { margin: 0; overflow-wrap: anywhere }
.pg-universe-trail { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 6px; margin: 0; padding: 0; list-style: none; font-family: var(--pg-font-mono); font-size: 12px }
.pg-universe-trail li { display: inline-flex; align-items: center; gap: 6px }
.pg-universe-arrow { color: var(--pg-muted) }
.pg-universe-score { padding: 1px 6px; border: 1px solid var(--pg-control-line); border-radius: var(--pg-r4); background: var(--pg-inset); color: var(--pg-text) }
.pg-universe-score[data-best="true"] { border-color: var(--pg-success-line); background: var(--pg-success-soft); color: var(--pg-success); font-weight: 600 }
.pg-universe-delta { font-size: 11.5px; color: var(--pg-muted) }
.pg-universe-delta[data-tone="up"] { color: var(--pg-success) }
.pg-universe-delta[data-tone="down"] { color: var(--pg-error) }
.pg-universe-log { display: grid; gap: 4px; margin: 0; padding: 0; list-style: none; font-size: 12px; font-family: var(--pg-font-mono) }
.pg-universe-log li { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 8px; padding: 4px 8px; border: 1px solid var(--pg-control-line); border-radius: var(--pg-r6); background: var(--pg-inset) }
.pg-universe-log small { color: var(--pg-muted); font-size: 11px }
.pg-universe-tag { padding: 0 6px; border: 1px solid var(--pg-control-line); border-radius: 999px; font-size: 11px; color: var(--pg-label) }
.pg-universe-tag[data-tone="warn"] { border-color: var(--pg-info-line); background: var(--pg-info-soft); color: var(--pg-info) }
.pg-universe-tag[data-tone="error"] { border-color: var(--pg-error); background: var(--pg-error); color: var(--pg-on-accent); opacity: .9 }
.pg-universe-actions { display: flex; flex-wrap: wrap; gap: 8px }
.pg-universe-status { margin: 0; font-size: 12.5px; color: var(--pg-muted) }
.pg-universe-status[data-tone="error"] { color: var(--pg-error) }
.pg-universe-note { margin: 0; padding: 10px 12px; border: 1px solid var(--pg-info-line); border-radius: var(--pg-r8); background: var(--pg-info-soft); color: var(--pg-info); font-size: 12.5px }
.pg-universe-prompt { width: 100%; min-height: 120px; box-sizing: border-box; padding: 8px 10px; border: 1px solid var(--pg-control-line); border-radius: var(--pg-r8); background: var(--pg-inset); color: var(--pg-text); font: 12px/1.5 var(--pg-font-mono); resize: vertical }
.pg-universe-empty { display: grid; place-items: center; min-height: 320px; padding: 20px; border: 1px dashed var(--pg-line-strong); border-radius: var(--pg-r10); color: var(--pg-muted); font-size: 13px; text-align: center }
@keyframes pg-universe-twinkle { 0%, 100% { opacity: .22 } 50% { opacity: .42 } }
@keyframes pg-universe-dash { to { stroke-dashoffset: -240 } }
@media (max-width: 860px) { .pg-universe { grid-template-columns: minmax(0, 1fr) } .pg-universe-sky { max-height: none } }
@media (prefers-reduced-motion: reduce) { .pg-universe-star-halo, .pg-universe-link { animation: none } }
`;

const LINK_COLORS = ['#7c9cf5', '#5cc8a8', '#e0a458', '#c77fd6', '#6fb6e6', '#e07a7a', '#8fc96a', '#d6a2c0'];
const linkColor = (position) => LINK_COLORS[position % LINK_COLORS.length];
const count = (value) => (Number.isSafeInteger(value) ? value : 0);

const historyError = (code) => ({
  authentication_required: msg('登录后可查看参赛宇宙。', 'Sign in to see your universe.'),
  account_changed: msg('当前账号已更改，请重新打开宇宙页。', 'The account changed. Open the universe again.'),
  identity_unknown: msg('无法确认当前账号，未读取参赛数据。', 'The current account could not be confirmed, so nothing was read.'),
}[code] ?? msg('无法读取参赛数据。', 'Could not read the participation data.'));

const sectorLabel = (key) => (key === UNCATEGORIZED ? msg('未分类', 'Unclassified') : key);
const toneLabel = (tone) => ({ high: msg('表现优秀', 'Strong'), mid: msg('表现稳定', 'Solid'), low: msg('有待提升', 'Needs work') }[tone]);
const trendLabel = (trend) => ({ up: msg('走势上升', 'Trend rising'), down: msg('走势下降', 'Trend falling'), flat: msg('走势持平', 'Trend steady') }[trend]);
const trendMark = (trend) => ({ up: '↑', down: '↓', flat: '→' }[trend] ?? '·');
const originLabel = (origin) => ({
  hackathon: msg('黑客松', 'Hackathon'), community: msg('社区', 'Community'), benchmark: msg('基准测试', 'Benchmark'), arena: msg('竞技场', 'Arena'),
}[origin] ?? origin);

function badge(item) {
  const t = resolveText();
  const tags = [];
  const score = Number.isFinite(item?.score) ? formatScore(item.score) : null;
  if (score) tags.push({ text: score, tone: 'score' });
  else if (item?.state || item?.status) tags.push({ text: stateLabel(item.state ?? item.status, t) });
  if (item?.provisional !== undefined) tags.push({ text: msg(`暂存 ${formatScore(item.provisional)}`, `Provisional ${formatScore(item.provisional)}`) });
  if (item?.actionNeeded) tags.push({ text: msg('需处理', 'Needs action'), tone: 'warn' });
  if (item?.evaluationFailed) tags.push({ text: msg('评测失败', 'Evaluation failed'), tone: 'error' });
  if (item?.bundleNotReceived) tags.push({ text: msg('未收到评测包', 'Bundle not received'), tone: 'warn' });
  if (item?.bundle && !item.bundleNotReceived) tags.push({ text: stateLabel(`bundle.${item.bundle}`, t) });
  if (item?.lateZeroSettled) tags.push({ text: msg('赛后零分已结算', 'Late zero settled') });
  if (item?.bundleReadyWithoutJob) tags.push({ text: msg('评测包已就绪，等待评测', 'Bundle ready, awaiting evaluation'), tone: 'warn' });
  if (item?.worker) tags.push({ text: item.worker });
  if (item?.subtype) tags.push({ text: item.subtype });
  if (item?.identity === 'agent') tags.push({ text: msg('Agent 提交', 'Agent submission') });
  return tags.filter((tag) => tag.text).map((tag, index) => h('span', { key: index, className: 'pg-universe-tag', 'data-tone': tag.tone,
    title: tag.tone === 'score' ? msg('最终得分', 'Final score') : undefined }, tag.text));
}

function trailView(group) {
  const trail = historyTrail(group);
  const best = group?.best?.id;
  return trail.length ? h('ol', { className: 'pg-universe-trail', 'aria-label': msg('最终得分轨迹', 'Final score trail') },
    trail.map((step, index) => {
      const isBest = step.id === best;
      return h('li', { key: step.id },
        index ? h('span', { className: 'pg-universe-arrow', 'aria-hidden': true }, '→') : null,
        h('span', { className: 'pg-universe-score', 'data-best': isBest ? 'true' : undefined,
          title: [formatDay(step.at), isBest ? msg('最高分', 'Best score') : ''].filter(Boolean).join(' · ') || undefined }, formatScore(step.score)),
        index && Number.isFinite(step.delta)
          ? h('span', { className: 'pg-universe-delta', 'data-tone': step.delta > 0 ? 'up' : step.delta < 0 ? 'down' : undefined }, signedDelta(step.delta)) : null);
    })) : h('p', null, msg('暂无最终得分。', 'No final score yet.'));
}

function tile(value, label, key) {
  return h('li', { key }, h('strong', null, value), h('span', null, label));
}

function overviewPanel(model, { language, onFocus }) {
  const totals = model.totals;
  const learned = model.learned.filter((sector) => sector.challenges || sector.papers);
  return h(React.Fragment, null,
    h('h3', null, msg('我的收获', 'What I have gathered')),
    h('p', null, model.trend ? trendLabel(model.trend) : msg('同一赛题有两次最终得分后显示走势。', 'Trends appear once a challenge has two final scores.')),
    h('ul', { className: 'pg-universe-tiles' },
      tile(totals.competitions, msg('比赛', 'Competitions'), 'competitions'),
      tile(totals.challenges, msg('赛题', 'Challenges'), 'challenges'),
      tile(totals.submissions, msg('提交', 'Submissions'), 'submissions'),
      tile(totals.papers, msg('出题 / 论文', 'Authored'), 'papers'),
      tile(totals.disciplines, msg('学科', 'Disciplines'), 'disciplines'),
      tile(totals.best !== undefined ? formatScore(totals.best) : '—', msg('最高分', 'Best score'), 'best')),
    totals.firstAt || totals.lastAt ? h('p', null, msg(`参赛时间 ${[...new Set([formatDay(totals.firstAt), formatDay(totals.lastAt)])].join(' – ')}`,
      `Active ${[...new Set([formatDay(totals.firstAt), formatDay(totals.lastAt)])].join(' – ')}`)) : null,
    learned.length ? h(React.Fragment, null,
      h('h4', null, msg('按学科', 'By discipline')),
      h('ul', { className: 'pg-universe-chips' }, learned.map((sector) => h('li', { key: sector.key },
        h('button', { type: 'button', className: 'pg-universe-chip', onClick: () => onFocus('discipline', sector.key) },
          h('span', { className: 'pg-universe-chip-dot', style: { background: 'var(--pg-accent)' } }),
          sectorLabel(sector.key), h('small', null, msg(`${sector.challenges} 题 · ${sector.submissions} 次`, `${sector.challenges} ch · ${sector.submissions} sub`)),
          sector.best !== undefined ? h('small', null, `${msg('最高', 'best')} ${formatScore(sector.best)}`) : null,
          sector.trend ? h('small', { 'aria-label': trendLabel(sector.trend) }, trendMark(sector.trend)) : null,
          sector.papers ? h('small', null, msg(`${sector.papers} 出题`, `${sector.papers} authored`)) : null))))) : null,
    h('p', null, msg('点击星点查看赛题详情；点击学科或比赛可以聚焦。', 'Select a star for challenge details; select a discipline or competition to focus.')));
}

function ChallengePanel({ node, language, copyText, webBase, openAttempt, clearSelection }) {
  const title = challengeTitle(node, language);
  const url = webBase && node.challengeId ? `${webBase}/challenge/${encodeURIComponent(node.challengeId)}` : '';
  const link = openableWebUrl(url);
  const prompt = reviewPrompt(node);
  const [copyStatus, setCopyStatus] = React.useState('');
  const copy = async () => {
    try {
      const writer = copyText ?? ((text) => globalThis.navigator?.clipboard?.writeText(text));
      const result = await writer(prompt);
      if (result === false) throw new Error('copy refused');
      setCopyStatus('copied');
    } catch {
      setCopyStatus('failed');
    }
  };
  React.useEffect(() => {
    if (!copyStatus) return;
    const timer = setTimeout(() => setCopyStatus(''), 2400);
    return () => clearTimeout(timer);
  }, [copyStatus]);
  const group = node.group;
  return h(React.Fragment, null,
    h('h3', null, title),
    h('dl', { className: 'pg-universe-meta' },
      node.competition?.label ? h(React.Fragment, null, h('dt', null, msg('比赛', 'Competition')), h('dd', null, node.competition.label,
        node.round ? ` · ${node.round}` : '')) : null,
      h('dt', null, msg('学科', 'Discipline')), h('dd', null, sectorLabel(node.discipline)),
      node.origin ? h(React.Fragment, null, h('dt', null, msg('来源', 'Origin')), h('dd', null, originLabel(node.origin))) : null,
      node.difficulty !== undefined ? h(React.Fragment, null, h('dt', null, msg('难度', 'Difficulty')), h('dd', null, '★'.repeat(node.difficulty) || String(node.difficulty))) : null,
      node.tags.length ? h(React.Fragment, null, h('dt', null, msg('标签', 'Tags')), h('dd', null, node.tags.join(' · '))) : null,
      h('dt', null, msg('提交', 'Submissions')), h('dd', null, msg(`${count(node.submissionCount)} 次`, `${count(node.submissionCount)}`)),
      node.firstAt ? h(React.Fragment, null, h('dt', null, msg('首次', 'First')), h('dd', null, formatDay(node.firstAt))) : null,
      node.lastAt ? h(React.Fragment, null, h('dt', null, msg('最近', 'Latest')), h('dd', null, formatDay(node.lastAt))) : null,
      node.best !== undefined && node.tone ? h(React.Fragment, null, h('dt', null, msg('表现', 'Standing')), h('dd', null, toneLabel(node.tone))) : null),
    h('h4', null, msg('最终得分轨迹', 'Final score trail')),
    trailView(group),
    node.attempts.length ? h(React.Fragment, null, h('h4', null, msg('提交记录', 'Submission log')),
      h('ol', { className: 'pg-universe-log' }, node.attempts.map((attempt) => h('li', { key: attempt.id },
        h('span', null, `#${attempt.id}`), h('small', null, formatDay(attempt.at)), badge(attempt))))) : null,
    h('div', { className: 'pg-universe-actions' },
      h('button', { type: 'button', className: 'pg-button pg-primary', onClick: () => openAttempt(node) },
        msg('查看提交记录 →', 'Open submissions →')),
      h('button', { type: 'button', className: 'pg-button', onClick: copy }, msg('复制复盘提示词', 'Copy retrospective prompt')),
      link ? h('a', { className: 'pg-button', href: link, target: '_blank', rel: 'noopener noreferrer' }, msg('打开赛题页', 'Open challenge page')) : null,
      h('button', { type: 'button', className: 'pg-button', onClick: clearSelection }, msg('关闭', 'Close'))),
    copyStatus === 'copied' ? h('p', { className: 'pg-universe-status', role: 'status' }, msg('已复制，粘贴到主控对话即可复盘。', 'Copied. Paste it into the controller chat for a retrospective.')) : null,
    copyStatus === 'failed' ? h('label', { className: 'pg-universe-status' }, msg('无法访问剪贴板，请手动复制：', 'Clipboard unavailable. Copy it manually:'),
      h('textarea', { className: 'pg-universe-prompt', readOnly: true, value: prompt, onFocus: (event) => event.currentTarget.select() })) : null);
}

function sky(layout, { selected, hovered, focus, onSelect, onHover }) {
  const language = currentLanguage();
  const focusDiscipline = focus.discipline;
  const focusCompetition = focus.competition;
  const hoveredNode = hovered ? layout.nodes.find((node) => node.id === hovered) : null;
  const dimmed = (node) => Boolean((focusDiscipline && node.discipline !== focusDiscipline)
    || (focusCompetition && node.competition?.key !== focusCompetition));
  return h('svg', { className: 'pg-universe-sky', viewBox: `0 0 ${layout.size} ${layout.size}`, role: 'group',
    'aria-label': msg('参赛星图', 'Participation star map') },
    h('defs', null, h('filter', { id: 'pg-universe-glow', x: '-50%', y: '-50%', width: '200%', height: '200%' },
      h('feGaussianBlur', { stdDeviation: 6, result: 'blur' }), h('feMerge', null, h('feMergeNode', { in: 'blur' }), h('feMergeNode', { in: 'SourceGraphic' })))),
    layout.sectors.map((sector) => h('path', { key: sector.key, className: 'pg-universe-sector', d: sector.wedge,
      'data-focus': sector.key === focusDiscipline ? 'true' : undefined })),
    layout.rings.map((ring) => h(React.Fragment, { key: ring.orbit },
      h('circle', { className: 'pg-universe-ring', cx: layout.size / 2, cy: layout.size / 2, r: ring.radius }),
      ring.day ? h('text', { className: 'pg-universe-ring-label', x: layout.size / 2, y: layout.size / 2 - ring.radius - 5 }, ring.day) : null)),
    h('circle', { className: 'pg-universe-core', cx: layout.size / 2, cy: layout.size / 2, r: 3 }),
    layout.links.map((link, position) => h('polyline', { key: link.key, className: 'pg-universe-link', points: link.points.map((node) => `${node.x},${node.y}`).join(' '),
      stroke: linkColor(position), 'data-focus': link.key === focusCompetition ? 'true' : undefined,
      'data-dim': focusCompetition && link.key !== focusCompetition ? 'true' : undefined },
      h('title', null, link.label))),
    layout.papers.map((paper) => h('rect', { key: paper.id, className: 'pg-universe-paper', 'data-key': paper.id, 'data-dim': dimmed(paper) ? 'true' : undefined,
      x: paper.x - paper.radius, y: paper.y - paper.radius, width: paper.radius * 2, height: paper.radius * 2,
      transform: `rotate(45 ${paper.x} ${paper.y})`, role: 'button', tabIndex: 0,
      'aria-label': [paper.title || paper.titleZh, msg('出题', 'Authored'), sectorLabel(paper.discipline)].filter(Boolean).join(' · '),
      onClick: () => onSelect(paper.id),
      onKeyDown: (event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onSelect(paper.id); } } })),
    layout.nodes.map((node) => {
      const isSelected = node.id === selected;
      const isHovered = node.id === hovered;
      const halo = node.radius * (isHovered || isSelected ? 2.6 : 2.1);
      return h('g', { key: node.id, className: 'pg-universe-star', 'data-tone': node.tone, 'data-selected': isSelected ? 'true' : undefined,
        'data-key': node.id,
        'data-dim': dimmed(node) ? 'true' : undefined, role: 'button', tabIndex: 0,
        'aria-pressed': isSelected, 'aria-label': [challengeTitle(node, language), node.competition?.label, sectorLabel(node.discipline),
          node.best !== undefined ? `${msg('最高分', 'best')} ${formatScore(node.best)}` : ''].filter(Boolean).join(' · '),
        style: { '--phase': node.phase },
        onClick: () => onSelect(node.id), onMouseEnter: () => onHover(node.id), onMouseLeave: () => onHover(null),
        onKeyDown: (event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onSelect(node.id); } } },
        h('title', null, challengeTitle(node, language)),
        h('circle', { className: 'pg-universe-star-halo', cx: node.x, cy: node.y, r: halo, style: { animationDelay: `${-node.phase * 3.6}s` } }),
        node.attention ? h('circle', { className: 'pg-universe-alert', cx: node.x, cy: node.y, r: node.radius + 3.5 }) : null,
        h('circle', { className: 'pg-universe-star-core', cx: node.x, cy: node.y, r: node.radius }));
    }),
    layout.sectors.map((sector) => h(React.Fragment, { key: `label:${sector.key}` },
      h('text', { className: 'pg-universe-sector-label', x: sector.label.x, y: sector.label.y, 'data-focus': sector.key === focusDiscipline ? 'true' : undefined },
        sectorLabel(sector.key)),
      h('text', { className: 'pg-universe-sector-count', x: sector.label.x, y: sector.label.y + 15 }, sector.count))),
    hoveredNode && hoveredNode.id !== selected ? h('text', { className: 'pg-universe-ring-label', x: hoveredNode.x, y: hoveredNode.y - hoveredNode.radius - 10,
      style: { fill: 'var(--pg-text)', fontSize: '12px' } }, challengeTitle(hoveredNode, language)) : null);
}

/** The universe tab. `accountId` is the signed-in account the history read must agree with. */
export function Universe({ query, accountId, openAttempt, webBase, copyText, onSignIn }) {
  const language = usePluginLanguage();
  const [state, setState] = React.useState({ key: '', status: 'idle' });
  const [revision, setRevision] = React.useState(0);
  const [selected, setSelected] = React.useState(null);
  const [hovered, setHovered] = React.useState(null);
  const [focus, setFocus] = React.useState({ discipline: null, competition: null });
  const key = accountId == null ? '' : String(accountId);
  React.useEffect(() => {
    if (!key) { setState({ key, status: 'signed-out' }); return; }
    if (typeof query !== 'function') { setState({ key, status: 'error', error: historyError() }); return; }
    const abort = new AbortController();
    setState({ key, status: 'loading' });
    const run = (input) => Promise.resolve().then(() => query(input, abort.signal));
    void Promise.all([
      run({ action: 'participant_history', expectedAccountId: key }),
      run({ action: 'challenge_disciplines', ...(revision ? { refresh: true } : {}) }).catch(() => null),
    ]).then(([history, index]) => {
      if (abort.signal.aborted) return;
      if (!history?.ok) { setState({ key, status: 'error', error: historyError(history?.error?.code) }); return; }
      setState({ key, status: 'ready', history, index: index?.ok === false ? null : index });
    }).catch(() => { if (!abort.signal.aborted) setState({ key, status: 'error', error: historyError() }); });
    return () => abort.abort();
  }, [query, key, revision]);
  const model = React.useMemo(() => (state.status === 'ready' ? buildUniverse(state.history, state.index) : null), [state]);
  const layout = React.useMemo(() => (model && model.nodes.length ? layoutUniverse(model) : null), [model]);
  React.useEffect(() => {
    if (!layout || !selected) return;
    if (![...layout.nodes, ...layout.papers].some((node) => node.id === selected)) setSelected(null);
  }, [layout, selected]);
  const toggleFocus = (kind, value) => setFocus((previous) => ({ ...previous, [kind]: previous[kind] === value ? null : value }));
  const selectedNode = layout && selected ? layout.nodes.find((node) => node.id === selected) : null;
  const selectedPaper = layout && selected ? layout.papers.find((paper) => paper.id === selected) : null;
  const panelProps = { language, copyText,
    openAttempt: (node) => openAttempt?.(node.challengeId, node.attempts.find((attempt) => attempt.score !== undefined) ?? node.attempts[0]),
    clearSelection: () => setSelected(null), webBase: webBase ? webRootOf(webBase) : '' };
  return h('div', { className: 'pg-universe' },
    h('style', null, universeCss),
    h('section', { className: 'pg-universe-map', 'aria-label': msg('参赛宇宙', 'Participation universe') },
      h('div', { className: 'pg-universe-head' },
        h('h2', null, msg('参赛宇宙', 'Participation universe')),
        h('p', { className: 'pg-universe-subtitle' }, msg('学科决定方位，时间决定轨道，最终得分决定星色。', 'Discipline sets the direction, time sets the orbit, the final score sets the tone.')),
        model ? h('span', { className: 'pg-universe-summary' },
          msg(`${model.totals.competitions} 项比赛 · ${model.totals.challenges} 道赛题 · ${model.totals.submissions} 次提交`,
            `${model.totals.competitions} competitions · ${model.totals.challenges} challenges · ${model.totals.submissions} submissions`)) : null,
        h('button', { type: 'button', className: 'pg-button', disabled: state.status === 'loading', onClick: () => setRevision((value) => value + 1) },
          state.status === 'loading' ? msg('正在绘制…', 'Drawing…') : msg('刷新', 'Refresh'))),
      state.status === 'loading' || state.status === 'idle' ? h('p', { className: 'pg-universe-status', role: 'status' }, msg('正在绘制参赛宇宙…', 'Drawing the universe…')) : null,
      state.status === 'error' ? h('p', { className: 'pg-universe-status', 'data-tone': 'error', role: 'alert' }, state.error) : null,
      state.status === 'signed-out' ? h('div', { className: 'pg-universe-empty', role: 'status' },
        msg('登录后可查看参赛宇宙。', 'Sign in to see your universe.'),
        onSignIn ? h('button', { type: 'button', className: 'pg-button pg-primary', onClick: onSignIn }, msg('连接设置', 'Connection settings')) : null) : null,
      layout ? sky(layout, { selected, hovered, focus, onSelect: setSelected, onHover: setHovered }) : null,
      state.status === 'ready' && !layout ? h('div', { className: 'pg-universe-empty', role: 'status' },
        msg('还没有提交记录。参加一道赛题后，这里会亮起第一颗星。', 'No submissions yet. Enter a challenge to light the first star.')) : null,
      layout ? h(React.Fragment, null,
        model.indexIncomplete ? h('p', { className: 'pg-universe-note', role: 'status' },
          msg('部分学科的赛题索引未能完整读取，相关星点可能落在「未分类」。', 'Some discipline indexes could not be read completely; their stars may sit under Unclassified.')) : null,
        h('ul', { className: 'pg-universe-legend', 'aria-label': msg('图例', 'Legend') },
          h('li', null, h('span', { className: 'pg-universe-swatch' }), msg('参赛赛题', 'Entered challenge')),
          h('li', null, h('span', { className: 'pg-universe-swatch', 'data-kind': 'paper' }), msg('出题 / 论文', 'Authored paper')),
          h('li', null, h('span', { className: 'pg-universe-swatch', 'data-kind': 'link' }), msg('同一比赛的赛题', 'Challenges of one competition')),
          h('li', null, h('span', { className: 'pg-universe-swatch', 'data-tone': 'high' }), toneLabel('high')),
          h('li', null, h('span', { className: 'pg-universe-swatch', 'data-tone': 'mid' }), toneLabel('mid')),
          h('li', null, h('span', { className: 'pg-universe-swatch', 'data-tone': 'low' }), toneLabel('low')),
          h('li', null, msg('内圈更早，外圈更近', 'Earlier inside, recent outside')),
          h('li', null, h('span', { className: 'pg-universe-swatch', 'data-kind': 'alert' }), msg('最新提交需要处理', 'Latest submission needs attention'))),
        model.sectors.some((sector) => sector.nodes.length || sector.papers.length) ? h('ul', { className: 'pg-universe-chips', 'aria-label': msg('学科', 'Disciplines') },
          model.sectors.filter((sector) => sector.nodes.length || sector.papers.length).map((sector) => h('li', { key: sector.key },
            h('button', { type: 'button', className: 'pg-universe-chip', 'data-active': focus.discipline === sector.key ? 'true' : undefined,
              'aria-pressed': focus.discipline === sector.key, onClick: () => toggleFocus('discipline', sector.key) },
              sectorLabel(sector.key), h('small', null, String(sector.nodes.length + sector.papers.length)))))) : null,
        model.links.length > 1 ? h('ul', { className: 'pg-universe-chips', 'aria-label': msg('比赛', 'Competitions') },
          model.links.map((link, position) => h('li', { key: link.key },
            h('button', { type: 'button', className: 'pg-universe-chip', 'data-active': focus.competition === link.key ? 'true' : undefined,
              'aria-pressed': focus.competition === link.key, onClick: () => toggleFocus('competition', link.key) },
              h('span', { className: 'pg-universe-chip-dot', style: { background: linkColor(position) } }), link.label, h('small', null, String(link.challengeIds.length)))))) : null)
        : null),
    h('aside', { className: 'pg-universe-panel', 'aria-label': msg('星图详情', 'Star details'), 'aria-live': 'polite' },
      state.status === 'ready' && model && !selected ? overviewPanel(model, { language, onFocus: (kind, value) => setFocus({ discipline: null, competition: null, [kind]: value }) }) : null,
      selectedNode ? h(ChallengePanel, { ...panelProps, node: selectedNode }) : null,
      selectedPaper ? h(PaperPanel, { paper: selectedPaper, language }) : null));
}

function PaperPanel({ paper, language }) {
  const title = language === 'en' ? paper.title || paper.titleZh : paper.titleZh || paper.title;
  return h(React.Fragment, null,
    h('h3', null, title || msg('出题记录', 'Authored record')),
    h('dl', { className: 'pg-universe-meta' },
      h('dt', null, msg('类型', 'Type')), h('dd', null, paper.type || msg('论文', 'Paper')),
      h('dt', null, msg('学科', 'Discipline')), h('dd', null, sectorLabel(paper.discipline)),
      paper.status ? h(React.Fragment, null, h('dt', null, msg('状态', 'Status')), h('dd', null, stateLabel(paper.status, resolveText()))) : null,
      paper.at ? h(React.Fragment, null, h('dt', null, msg('日期', 'Date')), h('dd', null, formatDay(paper.at))) : null),
    h('p', null, msg('出题与论文记录按账号署名展示，不计入提交次数。', 'Authored records are shown by account signature and do not count as submissions.')));
}
