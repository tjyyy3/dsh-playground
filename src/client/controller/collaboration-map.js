import * as React from 'react';
import { h } from '../shared/react.js';
import { msg, usePluginLanguage } from '../shared/preferences.js';
import { currentReply, taskEvidence } from './task-evidence.js';
import { calendarTime, taskProvider, taskRowTime, taskRunningTime, taskState, taskTone } from './task-presentation.js';
import { collaborationMapCss } from './collaboration-map-styles.js';

function challengeKey(challenge) {
  return challenge?.id && challenge?.baseUrl ? JSON.stringify([challenge.baseUrl, challenge.id]) : null;
}

function challengeTitle(challenge) {
  return msg(challenge.titleZh || challenge.title, challenge.title || challenge.titleZh) || challenge.id;
}

function workerTitle(row) {
  return row.label || row.childId;
}

function cleanCaption(text) {
  let out = String(text ?? '')
    .replace(/```[^\n]*\n?/g, ' ')
    .replace(/^\s{0,3}#{1,6}\s+/gm, '');
  for (let pass = 0; pass < 2; pass++) {
    out = out
      .replace(/!?\[([^\]]+)\]\((?:\\.|[^()\\]|\([^()]*\))*\)/g, '$1')
      .replace(/(\*\*|__)(.*?)\1/gs, '$2')
      .replace(/`+([^`]*?)`+/g, '$1');
  }
  return out.replace(/\s+/g, ' ').trim();
}

function workerCaption(row) {
  return cleanCaption(row.caption?.text || currentReply(row) || (row.terminalText
    ? msg('保留了历史报告，本轮情况待核实', 'Historical report available; current run unverified')
    : msg('暂无任务摘要', 'No task summary available')));
}

function collaboration(row) {
  return { role: row.collaboration?.role ?? row.role, dependsOn: row.collaboration?.dependsOn ?? row.dependsOn,
    reviews: row.collaboration?.reviews ?? row.reviews };
}

function workerColumn(row) {
  row = collaboration(row);
  if (['plan', 'baseline', 'planner', 'decompose'].includes(row.role)) return 1;
  if (['reviewer', 'review'].includes(row.role) || row.reviews?.length) return 3;
  return 2;
}

function groupRelations(rows) {
  const ids = new Set(rows.map((row) => row.childId));
  return rows.flatMap((row) => [
    ...[...new Set(collaboration(row).dependsOn ?? [])].filter((id) => id !== row.childId && ids.has(id))
      .map((id) => ({ key: JSON.stringify(['depends', row.childId, id]), from: id, to: row.childId, owner: row.childId, kind: 'depends' })),
    ...(collaboration(row).reviews ?? []).map((review) => typeof review === 'string' ? { childId: review } : review)
      .filter((review, index, reviews) => review.childId !== row.childId && ids.has(review.childId)
        && reviews.findIndex((item) => item.childId === review.childId) === index)
      .map((review) => ({ key: JSON.stringify(['reviews', row.childId, review.childId]), from: row.childId,
        to: review.childId, owner: row.childId, kind: 'reviews', verdict: review.verdict })),
  ]);
}

function WorkerCard({ row, selectedTask, onSelect, rowRefs, nodes, language, now, style, relations = [], nodeCode = 'W1', active = true }) {
  const popover = React.useRef(null);
  const trigger = React.useRef(null);
  const [summaryOpen, setSummaryOpen] = React.useState(false);
  const [summaryDismissed, setSummaryDismissed] = React.useState(false);
  const hideSummary = () => {
    popover.current?.hidePopover?.();
    setSummaryOpen(false);
  };
  const dismissSummary = () => {
    setSummaryDismissed(true);
    hideSummary();
  };
  const keepSummary = (event) => {
    const node = trigger.current;
    if (node.contains(node.ownerDocument.activeElement)) return true;
    const anchor = node.getBoundingClientRect();
    const popup = popover.current.getBoundingClientRect();
    // Keep the non-interactive summary readable while crossing the gap to it.
    return event.clientX >= Math.min(anchor.left, popup.left) && event.clientX <= Math.max(anchor.right, popup.right)
      && event.clientY >= Math.min(anchor.top, popup.top) && event.clientY <= Math.max(anchor.bottom, popup.bottom);
  };
  const showSummary = (event) => {
    setSummaryDismissed(false);
    setSummaryOpen(true);
    const popup = popover.current;
    if (!popup?.showPopover) return;
    const node = event.currentTarget;
    const orb = node.querySelector('.pg-constellation-orb').getBoundingClientRect();
    if (!popup.matches(':popover-open')) popup.showPopover();
    const bounds = popup.getBoundingClientRect();
    const browser = node.ownerDocument.defaultView;
    popup.style.setProperty('--pg-popover-left', `${Math.max(12, Math.min(orb.left + orb.width / 2 - bounds.width / 2, browser.innerWidth - bounds.width - 12))}px`);
    const above = orb.top - bounds.height - 12;
    const rawTop = above >= 12 ? above : orb.bottom + 12;
    const maxTop = Number.isFinite(browser.innerHeight) ? browser.innerHeight - bounds.height - 12 : rawTop;
    const clampedTop = Math.max(12, Math.min(rawTop, maxTop));
    popup.style.setProperty('--pg-popover-top', `${clampedTop}px`);
  };
  React.useEffect(() => {
    if (!active || !summaryOpen) {
      popover.current?.hidePopover?.();
      if (!active && summaryOpen) setSummaryOpen(false);
      return;
    }
    const document = trigger.current.ownerDocument;
    const browser = document.defaultView;
    const move = (event) => { if (!keepSummary(event)) hideSummary(); };
    const escape = (event) => {
      if (event.key !== 'Escape') return;
      dismissSummary();
      event.stopPropagation();
    };
    document.addEventListener('pointermove', move);
    document.addEventListener('keydown', escape, true);
    document.addEventListener('scroll', hideSummary, true);
    browser.addEventListener('resize', hideSummary);
    return () => {
      document.removeEventListener('pointermove', move);
      document.removeEventListener('keydown', escape, true);
      document.removeEventListener('scroll', hideSummary, true);
      browser.removeEventListener('resize', hideSummary);
      popover.current?.hidePopover?.();
    };
  }, [active, summaryOpen]);
  const ref = React.useCallback((node) => {
    trigger.current = node;
    const external = rowRefs?.current ?? rowRefs;
    for (const refs of [nodes, external]) {
      if (!refs) continue;
      if (node) refs.set(row.childId, node);
      else refs.delete(row.childId);
    }
  }, [nodes, rowRefs, row.childId]);
  const evidence = taskEvidence(row);
  const evidenceLabel = {
    host: msg('宿主记录', 'Host record'),
    report: msg('Agent 报告', 'Agent report'),
    none: msg('无运行记录', 'No run record'),
  }[evidence];
  const stamp = row.state === 'running' ? taskRunningTime(row, language, now) : taskRowTime(row, language, now);
  const caption = workerCaption(row);
  const reportedRole = collaboration(row).role;
  const roleLabel = { plan: msg('拆解', 'Plan'), baseline: msg('基线', 'Baseline'), planner: msg('拆解', 'Plan'), decompose: msg('拆解', 'Plan'),
    solve: msg('求解', 'Solve'), review: msg('核对', 'Review'), reviewer: msg('核对', 'Review') }[reportedRole] ?? reportedRole;
  const role = roleLabel ? `${msg('Agent 报告', 'Agent report')} · ${roleLabel}` : null;
  const verdict = row.verdict ? `${msg('Agent 报告', 'Agent report')} · ${msg('结论', 'Verdict')}: ${row.verdict}` : null;
  const state = { waiting: msg('等待中', 'Waiting'), attention: msg('待处理', 'Needs attention'),
    failed: msg('运行出错', 'Run failed'), error: msg('运行出错', 'Run failed') }[row.state] || taskState(row) || msg('状态未知', 'Status unknown');
  const compactState = row.state === 'running' ? msg('运行中', 'Running')
    : ['waiting', 'attention'].includes(row.state) ? msg('待处理', 'Needs attention')
      : ['failed', 'error'].includes(row.state) || taskTone(row) === 'error' ? state
        : ['ended', 'settled'].includes(row.state) ? msg('已完成', 'Done') : msg('状态未知', 'Unknown');
  const provider = row.provider === 'spawn' ? (language === 'en' ? 'DSH subagent' : 'DSH 子智能体') : taskProvider(row, language);
  const providerLabel = ['dsh', 'spawn'].includes(row.provider) || !row.provider && ['continuable', 'one-shot'].includes(row.mode) ? 'DSH' : provider;
  const time = stamp?.duration ? msg(`本轮用时 ${stamp.duration}`, `Current run ${stamp.duration}`) : stamp?.label;
  return h('button', { ref, type: 'button', className: 'pg-constellation-node', style, 'data-tone': ['waiting', 'attention'].includes(row.state) ? 'warning' : ['failed', 'error'].includes(row.state) ? 'error' : taskTone(row),
    'data-child-id': row.childId, 'data-role': reportedRole, 'aria-pressed': (selectedTask?.childId ?? selectedTask) === row.childId,
    'data-summary-open': summaryOpen, 'data-summary-dismissed': summaryDismissed,
    'aria-label': [workerTitle(row), provider, state, evidenceLabel, time, caption, role, verdict, ...relations].filter(Boolean).join(' · '),
    onMouseEnter: showSummary, onFocus: showSummary,
    onMouseLeave: (event) => {
      if (!keepSummary(event)) hideSummary();
    },
    onBlur: (event) => {
      if (!event.currentTarget.contains(event.relatedTarget) && !event.currentTarget.matches(':hover')) hideSummary();
    },
    onKeyDown: (event) => {
      if (event.key !== 'Escape' || summaryDismissed) return;
      dismissSummary();
      event.stopPropagation();
    },
    onClick: () => { dismissSummary(); onSelect(row); } },
  h('span', { className: 'pg-constellation-orb', 'aria-hidden': true }, nodeCode,
    h('svg', { className: 'pg-constellation-reticle', viewBox: '0 0 64 64', fill: 'none', focusable: false },
      h('path', { d: 'M 10 1 H 1 V 10 M 54 1 H 63 V 10 M 1 54 V 63 H 10 M 54 63 H 63 V 54' }))),
  h('span', { className: 'pg-constellation-copy' },
    h('span', { className: 'pg-constellation-title' }, h('strong', null, workerTitle(row))),
    h('span', { className: 'pg-collaboration-caption' }, caption),
    h('span', { className: 'pg-constellation-evidence' },
      compactState, stamp ? ' · ' : null,
      stamp ? h('time', { dateTime: stamp.dateTime, title: stamp.title }, stamp.duration || stamp.label) : null)),
  h('span', { ref: popover, popover: 'manual', className: 'pg-constellation-popover', 'aria-hidden': true },
    h('span', { className: 'pg-constellation-popover-meta' }, [nodeCode, providerLabel, roleLabel, state].filter(Boolean).join(' · ')),
    h('span', { className: 'pg-constellation-popover-summary' }, caption),
    h('span', { className: 'pg-constellation-popover-meta' }, h('span', { 'data-evidence': evidence }, evidenceLabel), time ? ` · ${time}` : null)),
  verdict || relations.length ? h('span', { className: 'pg-sr-only' }, [verdict, ...relations].filter(Boolean).join('; ')) : null);

}

function ChallengeGroup({ group, visible, active, cardProps }) {
  const markerId = `pg-collaboration-${React.useId()}`;
  const graph = React.useRef(null);
  const hub = React.useRef(null);
  const nodes = React.useRef(new Map());
  const [paths, setPaths] = React.useState([]);
  const { rows, challenge } = group;
  const explicit = rows.some((row) => { const info = collaboration(row); return info.role || info.dependsOn?.length || info.reviews?.length; });
  const relations = groupRelations(rows);
  const byId = new Map(rows.map((row) => [row.childId, row]));
  const edges = explicit ? relations : rows.map((row) => ({ key: row.childId, from: null, to: row.childId }));
  const layoutKey = JSON.stringify([explicit, rows.map((row) => [row.childId, workerColumn(row)]), edges]);

  React.useLayoutEffect(() => {
    if (!visible || !active || !graph.current) return;
    const element = graph.current;
    const browser = element.ownerDocument.defaultView;
    if (!browser) return;
    let frame;
    let disposed = false;
    const measure = () => {
      if (disposed) return;
      const origin = element.getBoundingClientRect();
      const next = origin.width && origin.height ? edges.flatMap((edge) => {
        const source = edge.from === null ? hub.current : nodes.current.get(edge.from);
        const target = nodes.current.get(edge.to);
        if (!source || !target) return [];
        const sourceBox = source.getBoundingClientRect();
        const targetBox = target.getBoundingClientRect();
        const a = (source.querySelector?.('.pg-constellation-orb') ?? source).getBoundingClientRect();
        const b = (target.querySelector?.('.pg-constellation-orb') ?? target).getBoundingClientRect();
        if (!a.width || !b.width) return [];
        const sameColumn = edge.from !== null && Math.abs(a.left - b.left) < 20;
        const forward = edge.from === null || a.left < b.left;
        const x1 = (sameColumn || !forward ? a.left - 5 : a.right + 5) - origin.left;
        const y1 = a.top + a.height / 2 - origin.top;
        const x2 = (sameColumn || forward ? b.left - 5 : b.right + 5) - origin.left;
        const y2 = b.top + b.height / 2 - origin.top;
        const direction = forward ? 1 : -1;
        if (sameColumn) {
          const gutter = Math.min(sourceBox.left, targetBox.left) - origin.left - 20;
          const vertical = Math.sign(y2 - y1);
          const turn = Math.min(20, Math.abs(y2 - y1) / 2) * vertical;
          return [{ key: edge.key, x1, y1, x2, y2,
            d: `M ${x1} ${y1} C ${gutter} ${y1}, ${gutter} ${y1}, ${gutter} ${y1 + turn} L ${gutter} ${y2 - turn} C ${gutter} ${y2}, ${gutter} ${y2}, ${x2} ${y2}`,
            x: gutter, y: (y1 + y2) / 2, width: Math.min(40, Math.max(0, (gutter - 8) * 2)) }];
        }
        const level = Math.abs(y2 - y1) < 1;
        const depart = level ? x1 : (forward ? sourceBox.right + 5 : sourceBox.left - 5) - origin.left;
        const arrive = level ? x2 : (forward ? targetBox.left - 5 : targetBox.right + 5) - origin.left;
        const bend = Math.abs(arrive - depart) * .5;
        const lift = edge.kind === 'reviews' && !forward && level ? 28 : 0;
        const curve = `C ${depart + bend * direction} ${y1 - lift}, ${arrive - bend * direction} ${y2 - lift}, ${arrive} ${y2}`;
        return [{ key: edge.key, x1, y1, x2, y2, d: level ? `M ${x1} ${y1} ${curve}`
          : `M ${x1} ${y1} L ${depart} ${y1} ${curve} L ${x2} ${y2}`,
        x: (depart + arrive) / 2, y: (y1 + y2) / 2 - lift * .75,
        width: Math.min(150, Math.abs(arrive - depart) - 12) }];
      }) : [];
      setPaths((previous) => JSON.stringify(previous) === JSON.stringify(next) ? previous : next);
    };
    const schedule = () => {
      if (frame != null) browser.cancelAnimationFrame(frame);
      if (browser.requestAnimationFrame) frame = browser.requestAnimationFrame(measure);
      else measure();
    };
    measure();
    const observer = browser.ResizeObserver ? new browser.ResizeObserver(schedule) : null;
    for (const node of [element, hub.current, ...nodes.current.values()]) if (node) observer?.observe(node);
    browser.addEventListener('resize', schedule);
    // A split pane can resize without a window resize on older hosts.
    const fallback = observer ? null : browser.setInterval(measure, 1000);
    return () => {
      disposed = true;
      observer?.disconnect();
      browser.removeEventListener('resize', schedule);
      if (frame != null) browser.cancelAnimationFrame(frame);
      if (fallback != null) browser.clearInterval(fallback);
    };
  }, [visible, active, layoutKey]);

  const positions = [0, 0, 0];
  const activeColumns = [1, 2, 3].filter((column) => rows.some((row) => workerColumn(row) === column));
  const labels = [msg('拆解与基线', 'Planning & baseline'), msg('并行求解', 'Parallel solving'), msg('交叉核对', 'Cross-checking')];
  return h('section', { className: 'pg-collaboration-group', hidden: !visible, 'aria-label': `${challengeTitle(challenge)} · ${challenge.id} · ${challenge.baseUrl}` },
    h('div', { className: 'pg-collaboration-graph', ref: graph, 'data-explicit': explicit,
      style: { '--pg-map-cols': activeColumns.length } },
      h('svg', { className: 'pg-collaboration-links', 'aria-hidden': true, focusable: false },
        h('defs', null,
          ['default', 'running'].map((tone) => h('marker', { key: tone, id: `${markerId}-${tone}`,
            viewBox: '0 0 6.5 6', refX: 6, refY: 3, markerWidth: 7.5, markerHeight: 7, markerUnits: 'userSpaceOnUse', orient: 'auto',
            fill: tone === 'running' ? 'var(--pg-accent)' : 'var(--pg-line-strong)' }, h('path', { d: 'M 0.3 0.6 L 6 3 L 0.3 5.4 L 1.7 3 Z' }))),
          paths.map((path, index) => {
            const edge = edges.find((item) => item.key === path.key);
            if (!edge || edge.kind === 'reviews' || Math.hypot(path.x2 - path.x1, path.y2 - path.y1) <= 1) return null;
            const fromRow = edge.from ? byId.get(edge.from) : null;
            const toRow = byId.get(edge.to);
            const colorOf = (row) => {
              if (!row) return 'var(--pg-accent)';
              if (['waiting', 'attention'].includes(row.state)) return 'var(--pg-warning)';
              if (['failed', 'error'].includes(row.state)) return 'var(--pg-error)';
              const role = collaboration(row).role;
              if (['review', 'reviewer'].includes(role)) return 'var(--pg-info)';
              if (role === 'solve' || row.state === 'running') return 'var(--pg-accent)';
              return 'var(--pg-line-strong)';
            };
            return h('linearGradient', { key: `grad-${index}`, id: `${markerId}-grad-${index}`, gradientUnits: 'userSpaceOnUse',
              x1: path.x1, y1: path.y1, x2: path.x2, y2: path.y2 },
              h('stop', { offset: '0%', stopColor: colorOf(fromRow), stopOpacity: 0.7 }),
              h('stop', { offset: '50%', stopColor: 'var(--pg-line-strong)', stopOpacity: 0.55 }),
              h('stop', { offset: '100%', stopColor: colorOf(toRow), stopOpacity: 0.85 }));
          })),
        paths.map((path, index) => {
          const edge = edges.find((edge) => edge.key === path.key);
          if (!edge) return null;
          const label = edge.verdict ? `${msg('Agent 报告', 'Agent report')} · ${edge.verdict}`
            : edge.kind === 'depends' ? msg('依赖', 'Depends') : edge.kind === 'reviews' ? msg('核对', 'Reviews') : null;
          const badge = edge.verdict || label;
          const badgeWidth = badge && [...badge].reduce((width, character) => width + (character.codePointAt(0) > 255 ? 10 : 6), 0);
          const width = label && Math.min(path.width, 16 + badgeWidth);
          const running = active && visible && byId.get(edge.owner ?? edge.to)?.state === 'running';
          const useGradient = !running && edge.kind !== 'reviews' && Math.hypot(path.x2 - path.x1, path.y2 - path.y1) > 1;
          return h('g', { key: path.key },
            h('path', { d: path.d, 'data-kind': edge.kind ?? 'delegation',
              'data-running': running,
              style: useGradient ? { stroke: `url(#${markerId}-grad-${index})` } : undefined,
              markerEnd: `url(#${markerId}-${running || edge.kind === 'reviews' ? 'running' : 'default'})` },
            label ? h('title', null, label) : null),
            h('circle', { className: 'pg-collaboration-port', cx: path.x1, cy: path.y1, r: 2.25,
              'data-kind': edge.kind ?? 'delegation', 'data-running': running }),
            label && width > 20 ? h('g', { className: edge.verdict ? 'pg-collaboration-verdict' : 'pg-collaboration-edge-label',
              'data-kind': edge.kind, 'data-running': running, transform: `translate(${path.x},${path.y})` },
              h('title', null, label),
              h('rect', { x: -width / 2, y: -10, width, height: 20, rx: 10 }),
              h('text', { textAnchor: 'middle', dominantBaseline: 'central' }, badgeWidth > width - 12
                ? `${[...badge].slice(0, Math.max(1, Math.floor((width - 12) / 10) - 1)).join('')}…` : badge)) : null);
        })),
      explicit ? null : h('div', { key: 'hub', ref: hub, className: 'pg-collaboration-hub',
        style: { '--pg-map-rows': Math.max(1, rows.length) } },
      h('span', { className: 'pg-constellation-orb pg-constellation-core', 'aria-hidden': true }, h('span', null)),
      h('strong', null, msg('工作区主控', 'Workspace controller')),
      h('small', null, msg(`${rows.length} 个执行单元`, `${rows.length} workers`))),
      ...activeColumns.map((column, index) => explicit ? h('div', { key: `column-${column}`, className: 'pg-collaboration-column',
        style: { '--pg-map-column': index + 1 } }, labels[column - 1]) : null),
      ...rows.map((row, index) => {
        const column = workerColumn(row);
        const position = ++positions[column - 1];
        const relationText = relations.filter((relation) => relation.owner === row.childId).map((relation) => {
          const target = byId.get(relation.kind === 'depends' ? relation.from : relation.to);
          const label = relation.kind === 'depends' ? msg('依赖', 'Depends on') : msg('核对', 'Reviews');
          return `${msg('Agent 报告', 'Agent report')} · ${label}: ${workerTitle(target)}${relation.verdict ? ` · ${msg('结论', 'Verdict')}: ${relation.verdict}` : ''}`;
        });
        if (!explicit) relationText.push(msg(`所属赛题：${challengeTitle(challenge)}`, `Challenge: ${challengeTitle(challenge)}`));
        return h(WorkerCard, { ...cardProps, key: row.childId, row, nodes: nodes.current, relations: relationText,
          nodeCode: `${['P', 'S', 'R'][column - 1]}${position}`, active: active && visible,
          style: { '--pg-map-column': explicit ? activeColumns.indexOf(column) + 1 : 2,
            '--pg-map-row': explicit ? position + 1 : index + 1 } });
      })));
}

/** rowRefs is a Map<childId, HTMLButtonElement>, or a React ref containing that Map.
 * renderChallengeActions({ challenge, rows }) renders the parent's verified actions.
 */
export function CollaborationMap({ rows, selectedTask, onSelect, active = true, headingRef, rowRefs, renderChallengeActions, failed = false, onRefresh, notice, updatedAt, destination, projectionError }) {
  const language = usePluginLanguage();
  const [chosen, setChosen] = React.useState(null);
  const appliedDestination = React.useRef(null);
  const [now, setNow] = React.useState(Date.now);
  const updated = calendarTime(updatedAt, language, now);
  const groups = new Map();
  const unlinked = [];
  const maintenance = [];
  for (const row of rows ?? []) {
    if (row.category === 'maintenance') { maintenance.push(row); continue; }
    const key = challengeKey(row.challenge);
    if (!key) { unlinked.push(row); continue; }
    if (!groups.has(key)) groups.set(key, { key, challenge: row.challenge, rows: [] });
    groups.get(key).rows.push(row);
  }
  const entries = [...groups.values()];
  const platformConflicts = new Set(entries.filter(({ challenge }) => entries.some((group) =>
    group.challenge.id === challenge.id && group.challenge.baseUrl !== challenge.baseUrl)).map(({ challenge }) => challenge.id));
  const challengeIdentity = (challenge) => platformConflicts.has(challenge.id)
    ? `${challenge.id} · ${challenge.baseUrl.replace(/\/$/, '')}` : challenge.id;
  const selectedId = selectedTask?.childId ?? selectedTask;
  const selectedGroup = entries.find((group) => group.rows.some((row) => row.childId === selectedId));
  const fallback = selectedGroup ?? entries.find((group) => group.rows.some((row) => row.state === 'running')) ?? entries[0];
  const destinationKey = challengeKey(destination);
  const destinationPending = destination && destination !== appliedDestination.current && groups.has(destinationKey);
  const shown = destinationPending ? destinationKey : groups.has(chosen) ? chosen : fallback?.key;
  React.useEffect(() => {
    if (shown && chosen !== shown) setChosen(shown);
    if (destinationPending) appliedDestination.current = destination;
  }, [shown, chosen, destination, destinationPending]);
  React.useEffect(() => {
    if (selectedGroup) setChosen(selectedGroup.key);
  }, [selectedId, selectedGroup?.key]);
  const running = (rows ?? []).some((row) => row.state === 'running');
  React.useEffect(() => {
    if (!active || !running) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [active, running]);
  const cardProps = { selectedTask, onSelect, rowRefs, language, now, active };
  return h('section', { className: 'pg-collaboration-map', hidden: !active },
    h('style', null, collaborationMapCss),
    h('h2', { ref: headingRef, tabIndex: -1, className: 'pg-sr-only' }, msg('协同图谱', 'Collaboration map')),
    h('div', { className: 'pg-collaboration-toolbar' },
      h('div', { className: 'pg-collaboration-challenge' },
        entries.length > 1 ? h('select', { 'aria-label': msg('赛题', 'Challenge'), value: shown,
          onChange: (event) => setChosen(event.target.value) }, entries.map((group) =>
          h('option', { key: group.key, value: group.key },
            entries.some((other) => other.key !== group.key && challengeTitle(other.challenge) === challengeTitle(group.challenge))
              || platformConflicts.has(group.challenge.id)
              ? `${challengeTitle(group.challenge)} (${challengeIdentity(group.challenge)})` : challengeTitle(group.challenge))))
          : h('h3', null, entries[0] ? challengeTitle(entries[0].challenge) : msg('协同图谱', 'Collaboration map')),
        shown ? h('small', { title: challengeIdentity(groups.get(shown).challenge) }, challengeIdentity(groups.get(shown).challenge)) : null),
      shown && renderChallengeActions ? renderChallengeActions(groups.get(shown)) : null,
      onRefresh ? h('button', { type: 'button', className: 'pg-button', onClick: onRefresh,
        title: updated && rows ? msg(`状态更新于 ${updated.label}`, `Updated ${updated.label}`) : undefined },
        h('svg', { width: 14, height: 14, viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor', 'aria-hidden': true },
          h('path', { d: 'M13 8a5 5 0 1 1-1.46-3.54M13 2.5v2.75h-2.75' })), msg('刷新任务', 'Refresh tasks')) : null),
    notice ? h('p', { className: 'pg-collaboration-status', role: 'status' }, notice) : null,
    projectionError ? h('p', { className: 'pg-error', role: 'alert', 'data-projection-errors': true }, projectionError) : null,
    failed ? h('p', { className: 'pg-collaboration-status', role: 'alert' }, msg('无法读取任务，请刷新后重试。', 'Could not load tasks. Refresh to retry.'))
      : rows === undefined ? h('p', { className: 'pg-collaboration-status', role: 'status' }, msg('正在读取任务…', 'Loading tasks…'))
      : !rows.length ? h('p', { className: 'pg-collaboration-status', role: 'status' }, msg('暂无任务', 'No tasks yet')) : null,
    ...entries.map((group) => h(ChallengeGroup, { key: group.key, group, visible: group.key === shown, active, cardProps })),
    unlinked.length ? h('section', { className: 'pg-collaboration-extras' },
      h('h3', null, msg('没有对上赛题的任务', 'Tasks without a matched challenge')),
      h('div', { className: 'pg-collaboration-list' }, unlinked.map((row, index) => h(WorkerCard, { ...cardProps, key: row.childId, row, nodeCode: `W${index + 1}` })))) : null,
    maintenance.length ? h('details', { className: 'pg-collaboration-extras' },
      h('summary', null, msg('后台维护', 'Background maintenance'), ` (${maintenance.length})`),
      h('div', { className: 'pg-collaboration-list' }, maintenance.map((row, index) => h(WorkerCard, { ...cardProps, key: row.childId, row, nodeCode: `M${index + 1}` })))) : null);
}

function workerUpdated(row) {
  const timestamps = [row.updatedAt, row.liveEnd?.updatedAt, row.liveEnd?.endedAt, row.activeSince, row.createdAt];
  return Math.max(0, ...timestamps.map((stamp) => typeof stamp === 'number' || typeof stamp === 'string'
    ? new Date(stamp).getTime() || 0 : 0));
}

/** onOpen(row) receives the caption's worker, or undefined when there are no workers. */
export function CollaborationTelemetry({ rows, onOpen, controllerRunning = false, pendingCount = 0, mapOpen = false }) {
  usePluginLanguage();
  const [observed, setObserved] = React.useState(() => new Map());
  React.useEffect(() => {
    if (rows === undefined) return;
    setObserved((previous) => {
      let changed = false;
      const next = new Map(rows.filter((row) => row.category !== 'maintenance').map((row) => {
        const before = previous.get(row.childId);
        const fingerprint = JSON.stringify([row.state, workerCaption(row), row.liveEnd?.stopReason, workerUpdated(row)]);
        if (before?.fingerprint === fingerprint) return [row.childId, before];
        changed = true;
        // Older hosts have no update timestamp. Track observed changes, not polling order.
        return [row.childId, { fingerprint, time: before ? Date.now() : workerUpdated(row) }];
      }));
      return changed || next.size !== previous.size ? next : previous;
    });
  }, [rows]);
  const workers = (rows ?? []).filter((row) => row.category !== 'maintenance');
  if (!workers.length && !controllerRunning && pendingCount === 0) return null;
  const running = workers.filter((row) => row.state === 'running');
  const updated = (row) => Math.max(workerUpdated(row), observed.get(row.childId)?.time ?? 0);
  const relevant = (running.length ? running : workers).reduce((latest, row) => !latest || updated(row) > updated(latest) ? row : latest, undefined);
  const runningLabel = !running.length && controllerRunning ? msg('主控运行中', 'Controller running')
    : msg(`${running.length} 运行中`, `${running.length} running`);
  const counts = `${runningLabel} · ${msg(`${pendingCount} 待处理`, `${pendingCount} pending`)}`;
  const caption = relevant ? `${workerTitle(relevant)} · ${workerCaption(relevant)}`
    : controllerRunning ? msg('正在主控对话中执行', 'Working in controller chat') : msg('工作区事项待处理', 'Workspace items need attention');
  const action = mapOpen ? msg('返回主控对话', 'Return to controller chat') : msg('打开协同图谱', 'Open collaboration map');
  return h(React.Fragment, null, h('style', null, collaborationMapCss),
    h('button', { type: 'button', className: 'pg-collaboration-telemetry', 'data-running': Boolean(running.length || controllerRunning),
      'aria-pressed': mapOpen, title: action, 'aria-label': `${action} · ${counts} · ${caption}`, onClick: () => onOpen(relevant) },
    h('span', { className: 'pg-collaboration-telemetry-count' },
      h('span', { className: 'pg-collaboration-telemetry-dot', 'aria-hidden': true }),
      h('span', { className: 'pg-collaboration-telemetry-label' }, runningLabel)),
    h('span', { 'aria-hidden': true }, '·'),
    h('span', { className: 'pg-collaboration-telemetry-count', 'data-pending': Boolean(pendingCount) },
      h('span', { className: 'pg-collaboration-telemetry-dot', 'aria-hidden': true }),
      msg(`${pendingCount} 待处理`, `${pendingCount} pending`)),
    h('span', { className: 'pg-collaboration-caption', title: caption }, caption)));
}
