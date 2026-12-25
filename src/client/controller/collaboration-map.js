import * as React from 'react';
import { h } from '../shared/react.js';
import { msg, usePluginLanguage } from '../shared/preferences.js';
import { taskCaption } from './task-caption.js';
import { taskEvidence } from './task-evidence.js';
import { calendarTime, isLinkingChallenge, taskProvider, taskRowTime, taskRunningTime, taskState, taskTone } from './task-presentation.js';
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

function workerCaption(row) {
  return taskCaption(row);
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

function groupRunning(group) {
  return group.rows.filter((row) => row.state === 'running').length;
}

function groupTone(group) {
  if (groupRunning(group)) return 'running';
  if (group.rows.some((row) => ['failed', 'error'].includes(row.state) || taskTone(row) === 'error')) return 'error';
  return 'done';
}

function groupHistorical(group) {
  return group.rows.every((row) => !['running', 'waiting', 'attention', 'failed', 'error'].includes(row.state));
}

function groupUpdated(group) {
  return Math.max(0, ...group.rows.map(workerUpdated));
}

const RECENT_COMPLETED_LIMIT = 3;

function WorkerCard({ row, selectedTask, onSelect, rowRefs, nodes, language, now, style, relations = [], nodeCode = 'W1', active = true, openSummaryId, onSummaryChange, shouldSuppressFocusSummary }) {
  const popover = React.useRef(null);
  const trigger = React.useRef(null);
  const summaryFromFocus = React.useRef(false);
  const [localSummaryOpen, setLocalSummaryOpen] = React.useState(false);
  const [summaryDismissed, setSummaryDismissed] = React.useState(false);
  const summaryOpen = onSummaryChange ? openSummaryId === row.childId : localSummaryOpen;
  const setSummaryOpen = (open) => {
    if (onSummaryChange) onSummaryChange(open ? row.childId : (previous) => previous === row.childId ? null : previous);
    else setLocalSummaryOpen(open);
  };
  const hideSummary = () => {
    summaryFromFocus.current = false;
    if (trigger.current?.contains?.(trigger.current?.ownerDocument?.activeElement)) setSummaryDismissed(true);
    popover.current?.hidePopover?.();
    setSummaryOpen(false);
  };
  const dismissSummary = () => {
    setSummaryDismissed(true);
    hideSummary();
  };
  const keepSummary = (event) => {
    const node = trigger.current;
    if (!node) return false;
    if (summaryFromFocus.current && node.contains?.(node.ownerDocument?.activeElement)) return true;
    const popupNode = popover.current;
    if (!popupNode || typeof node.getBoundingClientRect !== 'function' || typeof popupNode.getBoundingClientRect !== 'function') return false;
    const anchor = node.getBoundingClientRect();
    const popup = popupNode.getBoundingClientRect();
    // Keep the non-interactive summary readable while crossing the gap to it.
    return event.clientX >= Math.min(anchor.left, popup.left) && event.clientX <= Math.max(anchor.right, popup.right)
      && event.clientY >= Math.min(anchor.top, popup.top) && event.clientY <= Math.max(anchor.bottom, popup.bottom);
  };
  const showSummary = (event) => {
    setSummaryDismissed(false);
    setSummaryOpen(true);
    const popup = popover.current;
    if (!popup?.showPopover) return;
    const node = event?.currentTarget ?? trigger.current;
    const orbEl = node?.querySelector?.('.pg-constellation-orb');
    const browser = node?.ownerDocument?.defaultView;
    if (!orbEl || !browser) return;
    const orb = orbEl.getBoundingClientRect();
    if (!popup.matches(':popover-open')) popup.showPopover();
    const bounds = popup.getBoundingClientRect();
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
    const document = trigger.current?.ownerDocument;
    if (!document) return;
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
    browser?.addEventListener?.('resize', hideSummary);
    return () => {
      document.removeEventListener('pointermove', move);
      document.removeEventListener('keydown', escape, true);
      document.removeEventListener('scroll', hideSummary, true);
      browser?.removeEventListener?.('resize', hideSummary);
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
  const provider = taskProvider(row, language);
  const providerLabel = row.source === 'controller-direct'
    ? msg('主控直做', 'Direct')
    : row.source === 'standalone'
      ? msg('独立对话', 'Standalone')
      : ['dsh', 'spawn', 'fork'].includes(row.provider) || !row.provider && ['continuable', 'one-shot'].includes(row.mode) ? 'DSH' : provider;
  const badges = row.source === 'controller-direct'
    ? [{ kind: 'direct', label: msg('主控直做', 'Direct') }]
    : row.source === 'standalone'
      ? [
        { kind: 'standalone', label: msg('独立对话', 'Standalone') },
        ...(row.reassigned
          ? [{ kind: 'reassigned', label: msg('已改绑', 'Reassigned') }]
          : row.recognition === 'auto'
            ? [{ kind: 'auto', label: msg('自动识别', 'Auto') }]
            : []),
      ]
      : [];
  const time = stamp?.duration ? msg(`本轮用时 ${stamp.duration}`, `Current run ${stamp.duration}`) : stamp?.label;
  return h('button', { ref, type: 'button', className: 'pg-constellation-node', style, 'data-tone': ['waiting', 'attention'].includes(row.state) ? 'warning' : ['failed', 'error'].includes(row.state) ? 'error' : taskTone(row),
    'data-child-id': row.childId, 'data-role': reportedRole, 'data-source': row.source, 'data-recognition': row.recognition, 'aria-pressed': (selectedTask?.childId ?? selectedTask) === row.childId,
    'data-summary-open': summaryOpen, 'data-summary-dismissed': summaryDismissed,
    'aria-label': [workerTitle(row), row.challenge ? challengeTitle(row.challenge) : null, ...badges.map((badge) => badge.label), provider, state, evidenceLabel, time, caption, role, verdict, ...relations].filter(Boolean).join(' · '),
    onMouseEnter: showSummary,
    onFocus: (event) => {
      if (shouldSuppressFocusSummary?.(row.childId)) {
        dismissSummary();
        return;
      }
      summaryFromFocus.current = true;
      showSummary(event);
    },
    onMouseLeave: (event) => {
      if (!keepSummary(event)) hideSummary();
    },
    onBlur: (event) => {
      summaryFromFocus.current = false;
      if (!event.currentTarget?.contains?.(event.relatedTarget) && !event.currentTarget?.matches?.(':hover')) hideSummary();
    },
    onKeyDown: (event) => {
      if (event.key !== 'Escape' || summaryDismissed) return;
      dismissSummary();
      event.stopPropagation();
    },
    onClick: () => { dismissSummary(); onSelect(row, { fromCard: true }); } },
  h('span', { className: 'pg-constellation-orb', 'aria-hidden': true }, nodeCode,
    h('svg', { className: 'pg-constellation-reticle', viewBox: '0 0 64 64', fill: 'none', focusable: false },
      h('path', { d: 'M 10 1 H 1 V 10 M 54 1 H 63 V 10 M 1 54 V 63 H 10 M 54 63 H 63 V 54' }))),
  h('span', { className: 'pg-constellation-copy' },
    h('span', { className: 'pg-constellation-title' }, h('strong', null, workerTitle(row))),
    badges.length ? h('span', { className: 'pg-constellation-badges' },
      badges.map((badge) => h('span', { key: badge.kind, className: 'pg-constellation-badge', 'data-badge': badge.kind }, badge.label))) : null,
    h('span', { className: 'pg-collaboration-caption' }, caption),
    h('span', { className: 'pg-constellation-evidence' },
      compactState, stamp ? ' · ' : null,
      stamp ? h('time', { dateTime: stamp.dateTime, title: stamp.title }, stamp.duration || stamp.label) : null)),
  h('span', { ref: popover, popover: 'manual', className: 'pg-constellation-popover', 'aria-hidden': true },
    h('span', { className: 'pg-constellation-popover-meta' }, [nodeCode, providerLabel, ...badges.filter((badge) => badge.label !== providerLabel).map((badge) => badge.label), roleLabel, state].filter(Boolean).join(' · ')),
    h('span', { className: 'pg-constellation-popover-summary' }, caption),
    h('span', { className: 'pg-constellation-popover-meta' }, h('span', { 'data-evidence': evidence }, evidenceLabel), time ? ` · ${time}` : null)),
  verdict || relations.length ? h('span', { className: 'pg-sr-only' }, [verdict, ...relations].filter(Boolean).join('; ')) : null);

}

function ChallengeGroup({ group, visible, active, cardProps, nodes, anchors, focused, ghosting, onFocus, bestScore }) {
  const { rows, challenge } = group;
  const relations = groupRelations(rows);
  const byId = new Map(rows.map((row) => [row.childId, row]));
  const running = groupRunning(group);
  const anchorRef = React.useCallback((node) => {
    if (node) anchors.set(group.key, node);
    else anchors.delete(group.key);
  }, [anchors, group.key]);
  const positions = [0, 0, 0];
  const delegatedPositions = [0, 0, 0];
  let standaloneCount = 0;
  const activeColumns = [1, 2, 3].filter((column) => rows.some((row) => workerColumn(row) === column));
  const hasColumnHeaders = activeColumns.length > 1;
  const labels = [msg('拆解与基线', 'Planning & baseline'), msg('并行求解', 'Parallel solving'), msg('交叉核对', 'Cross-checking')];
  const tone = groupTone(group);
  const formattedScore = Number.isFinite(bestScore) ? Number(bestScore.toFixed(2)) : null;
  return h('section', { className: 'pg-collaboration-group pg-constellation-branch', hidden: !visible,
    'data-challenge-key': group.key, 'data-running': Boolean(running), 'data-focused': focused,
    'data-ghost': ghosting && groupHistorical(group) && !focused,
    'aria-label': `${challengeTitle(challenge)} · ${challenge.id} · ${challenge.baseUrl}`,
    style: { '--pg-map-cols': activeColumns.length,
      '--pg-branch-rows': Math.max(1, ...rows.reduce((counts, row) => {
        counts[workerColumn(row) - 1] += 1;
        return counts;
      }, [0, 0, 0])) } },
    h('button', { ref: anchorRef,
      type: 'button', className: 'pg-constellation-branch-anchor', 'data-tone': tone,
      'aria-pressed': focused, title: challengeTitle(challenge),
      onClick: () => onFocus(group) },
      h('span', { className: 'pg-constellation-branch-title' },
        h('span', { className: 'pg-constellation-branch-dot', 'data-tone': tone, 'aria-hidden': true }),
        h('strong', null, challengeTitle(challenge))),
      h('span', { className: 'pg-constellation-branch-meta' },
        h('span', null, group.identity),
        h('span', { className: 'pg-constellation-branch-badges' },
          formattedScore !== null ? h('span', { className: 'pg-constellation-branch-score' }, msg(`最佳 ${formattedScore}`, `Best ${formattedScore}`)) : null,
          h('span', null, running ? msg(`${running} 运行中`, `${running} running`) : msg(`${rows.length} 任务`, `${rows.length} task${rows.length === 1 ? '' : 's'}`))))),
    h('div', { className: 'pg-constellation-branch-workers', 'data-headers': hasColumnHeaders },
      ...(hasColumnHeaders ? activeColumns.map((column, index) => h('div', { key: `column-${column}`, className: 'pg-collaboration-column',
        style: { '--pg-map-column': index + 1 } }, labels[column - 1])) : []),
      ...rows.map((row) => {
        const column = workerColumn(row);
        const position = ++positions[column - 1];
        const nodeCode = row.source === 'controller-direct'
          ? 'DIR'
          : row.source === 'standalone'
            ? `T${++standaloneCount}`
            : `${['P', 'S', 'R'][column - 1]}${++delegatedPositions[column - 1]}`;
        const relationText = relations.filter((relation) => relation.owner === row.childId).map((relation) => {
          const target = byId.get(relation.kind === 'depends' ? relation.from : relation.to);
          const label = relation.kind === 'depends' ? msg('依赖', 'Depends on') : msg('核对', 'Reviews');
          return `${msg('Agent 报告', 'Agent report')} · ${label}: ${workerTitle(target)}${relation.verdict ? ` · ${msg('结论', 'Verdict')}: ${relation.verdict}` : ''}`;
        });
        return h(WorkerCard, { ...cardProps, key: row.childId, row, nodes: nodes.current, relations: relationText,
          nodeCode, active: active && visible,
          onSelect: (selected, meta) => { onFocus(group, false); cardProps.onSelect(selected, meta); },
          style: { '--pg-map-column': activeColumns.indexOf(column) + 1, '--pg-map-row': hasColumnHeaders ? position + 1 : position } });
      })));
}

/** rowRefs is a Map<childId, HTMLButtonElement>, or a React ref containing that Map.
 * renderChallengeActions({ challenge, rows }) renders the parent's verified actions.
 */
export function CollaborationMap({ rows, selectedTask, onSelect, onClearSelection, shouldSuppressFocusSummary, active = true, controllerRunning = false, headingRef, rowRefs, renderChallengeActions, challengeBestScore, failed = false, onRefresh, notice, updatedAt, destination, projectionError, hiddenAutoRows = [], onRestoreHiddenStandalone }) {
  const language = usePluginLanguage();
  const [chosen, setChosen] = React.useState(null);
  const [filter, setFilter] = React.useState('all');
  const [showOlder, setShowOlder] = React.useState(false);
  const [openSummaryId, setOpenSummaryId] = React.useState(null);
  const appliedDestination = React.useRef(null);
  const graph = React.useRef(null);
  const canvas = React.useRef(null);
  const hub = React.useRef(null);
  const nodes = React.useRef(new Map());
  const anchors = React.useRef(new Map());
  const [paths, setPaths] = React.useState([]);
  const [viewport, setViewport] = React.useState({ x: 0, y: 0, zoom: 1 });
  const viewportRef = React.useRef(viewport);
  viewportRef.current = viewport;
  const [draggingMap, setDraggingMap] = React.useState(false);
  const dragMapRef = React.useRef({ dragging: false, moved: false, suppressClick: false, lx: 0, ly: 0 });
  const markerId = `pg-collaboration-${React.useId()}`;
  const [now, setNow] = React.useState(Date.now);
  const updated = calendarTime(updatedAt, language, now);
  const groups = new Map();
  const linking = [];
  const unlinked = [];
  const maintenance = [];
  for (const row of rows ?? []) {
    if (row.category === 'maintenance') { maintenance.push(row); continue; }
    const key = challengeKey(row.challenge);
    if (!key) {
      if (isLinkingChallenge(row, { now: Math.max(now, Date.now()), controllerRunning })) linking.push(row);
      else unlinked.push(row);
      continue;
    }
    if (!groups.has(key)) groups.set(key, { key, challenge: row.challenge, rows: [] });
    groups.get(key).rows.push(row);
  }
  const entries = [...groups.values()].map((group, index) => ({ ...group, running: groupRunning(group), index }))
    .sort((a, b) => Number(b.running > 0) - Number(a.running > 0) || a.index - b.index);
  const platformConflicts = new Set(entries.filter(({ challenge }) => entries.some((group) =>
    group.challenge.id === challenge.id && group.challenge.baseUrl !== challenge.baseUrl)).map(({ challenge }) => challenge.id));
  const challengeIdentity = (challenge) => platformConflicts.has(challenge.id)
    ? `${challenge.id} · ${challenge.baseUrl.replace(/\/$/, '')}` : challenge.id;
  const selectedId = selectedTask?.childId ?? selectedTask;
  const selectedGroup = entries.find((group) => group.rows.some((row) => row.childId === selectedId));
  const runningCount = entries.reduce((count, group) => count + group.running, 0)
    + linking.length + unlinked.filter((row) => row.state === 'running').length;
  const totalWorkers = entries.reduce((count, group) => count + group.rows.length, 0) + linking.length + unlinked.length;
  const runningGroups = entries.filter((group) => group.running);
  const recentHistoricalKeys = new Set(
    entries.filter(groupHistorical)
      .sort((a, b) => groupUpdated(b) - groupUpdated(a) || a.index - b.index)
      .slice(0, RECENT_COMPLETED_LIMIT)
      .map((group) => group.key),
  );
  const fallback = selectedGroup ?? runningGroups[0]
    ?? entries.find((group) => !groupHistorical(group))
    ?? entries.find((group) => recentHistoricalKeys.has(group.key))
    ?? entries[0];
  const destinationKey = challengeKey(destination);
  const destinationPending = destination && destination !== appliedDestination.current && groups.has(destinationKey);
  const shown = destinationPending ? destinationKey : groups.has(chosen) ? chosen : fallback?.key;
  const focusedGroup = groups.get(shown);
  const explicitNavigation = filter === 'running' && ((destinationPending && !groups.get(destinationKey)?.running)
    || (!destinationPending && selectedGroup && !selectedGroup.running));
  const noRunningBranches = filter === 'running' && runningGroups.length === 0;
  const effectiveFilter = explicitNavigation || noRunningBranches ? 'all' : filter;
  const effectiveFocusKey = destinationPending ? destinationKey : explicitNavigation ? selectedGroup?.key ?? fallback?.key : shown;
  const shownGroup = groups.get(effectiveFocusKey);
  const pinnedKeys = new Set([effectiveFocusKey, selectedGroup?.key, destinationKey].filter(Boolean));
  const isOlderCompleted = (group) => groupHistorical(group) && !recentHistoricalKeys.has(group.key) && !pinnedKeys.has(group.key);
  const olderGroups = entries.filter(isOlderCompleted);
  const visibleGroups = entries.map((group) => ({ ...group, identity: challengeIdentity(group.challenge) }))
    .map((group) => ({ ...group, visible: effectiveFilter === 'all' ? (showOlder || !isOlderCompleted(group)) : group.running > 0 }));
  const focusChallenge = (group, selectPrimary = true) => {
    const selected = group.rows.find((row) => row.childId === selectedId)
      ?? (selectPrimary ? group.rows.find((row) => row.state === 'running') ?? group.rows[0] : null);
    setChosen(group.key);
    if (selected) onSelect(selected, { fromCard: false });
  };
  const setRunningFilter = () => {
    if (!runningGroups.length) return;
    setFilter('running');
    if (!focusedGroup?.running) setChosen(runningGroups[0]?.key);
    if (selectedGroup && !selectedGroup.running && runningGroups[0]) setChosen(runningGroups[0].key);
  };
  React.useEffect(() => {
    if (shown && chosen !== shown) setChosen(shown);
    if (destinationPending) appliedDestination.current = destination;
    if (explicitNavigation || noRunningBranches) setFilter('all');
  }, [shown, chosen, destination, destinationPending, explicitNavigation, noRunningBranches]);
  React.useEffect(() => {
    if (selectedGroup) setChosen(selectedGroup.key);
  }, [selectedId, selectedGroup?.key]);
  React.useEffect(() => {
    if (filter === 'running' && !focusedGroup?.running) setChosen(runningGroups[0]?.key);
  }, [filter, focusedGroup?.running]);
  React.useEffect(() => {
    if (!active || !runningCount) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [active, runningCount]);
  const cardProps = { selectedTask, onSelect, rowRefs, language, now, active, openSummaryId, onSummaryChange: setOpenSummaryId, shouldSuppressFocusSummary };
  const edges = visibleGroups.filter((group) => group.visible).flatMap((group) => {
    const relations = groupRelations(group.rows);
    const dependsIncoming = new Set(relations.filter((edge) => edge.kind === 'depends').map((edge) => edge.to));
    let roots = group.rows.filter((row) => !dependsIncoming.has(row.childId));
    if (!roots.length && group.rows.length) {
      const firstColumn = Math.min(...group.rows.map((row) => workerColumn(row)));
      roots = group.rows.filter((row) => workerColumn(row) === firstColumn);
    }
    const allDirect = group.rows.length > 0 && group.rows.every((row) => row.source === 'controller-direct');
    const allStandalone = group.rows.length > 0 && group.rows.every((row) => row.source === 'standalone');
    const hubSource = allDirect ? 'controller-direct' : allStandalone ? 'standalone' : undefined;
    return [{ key: `hub:${group.key}`, kind: 'hub', ...(hubSource ? { source: hubSource } : {}), group, from: 'hub', to: `group:${group.key}` },
      ...roots.map((row) => ({ key: `entry:${group.key}:${row.childId}`,
        kind: 'entry', ...(row.source ? { source: row.source } : {}), group, from: `group:${group.key}`, to: row.childId, owner: row.childId })),
      ...relations.map((relation) => ({ ...relation, key: `${group.key}:${relation.key}`, group }))];
  });
  const layoutKey = JSON.stringify([active, effectiveFilter, effectiveFocusKey, visibleGroups.map((group) =>
    [group.key, group.visible, group.rows.map((row) => [row.childId, workerColumn(row)])]), edges]);
  React.useLayoutEffect(() => {
    if (!active || !graph.current) return;
    const element = graph.current;
    const browser = element.ownerDocument.defaultView;
    if (!browser) return;
    let frame;
    let disposed = false;
    const measure = () => {
      if (disposed) return;
      const scale = viewportRef.current.zoom || 1;
      const origin = element.getBoundingClientRect();
      const next = origin.width && origin.height ? edges.flatMap((edge) => {
        const source = edge.from === 'hub' ? hub.current
          : edge.from?.startsWith('group:') ? anchors.current.get(edge.group.key) : nodes.current.get(edge.from);
        const target = edge.to?.startsWith('group:') ? anchors.current.get(edge.group.key) : nodes.current.get(edge.to);
        if (!source || !target) return [];
        const sourceBox = source.getBoundingClientRect();
        const targetBox = target.getBoundingClientRect();
        const a = (source.querySelector?.('.pg-constellation-orb') ?? source).getBoundingClientRect();
        const b = (target.querySelector?.('.pg-constellation-orb') ?? target).getBoundingClientRect();
        if (!a.width || !b.width) return [];
        const sameColumn = !['hub', 'entry'].includes(edge.kind) && Math.abs(a.left - b.left) / scale < 20;
        const forward = ['hub', 'entry'].includes(edge.kind) || a.left < b.left;
        const x1 = ((sameColumn || !forward ? a.left : a.right) - origin.left) / scale + (sameColumn || !forward ? -5 : 5);
        const y1 = (a.top + a.height / 2 - origin.top) / scale;
        const x2 = ((sameColumn || forward ? b.left : b.right) - origin.left) / scale + (sameColumn || forward ? -5 : 5);
        const y2 = (b.top + b.height / 2 - origin.top) / scale;
        const direction = forward ? 1 : -1;
        if (sameColumn) {
          const gutter = (Math.min(sourceBox.left, targetBox.left) - origin.left) / scale - 20;
          const vertical = Math.sign(y2 - y1);
          const turn = Math.min(20, Math.abs(y2 - y1) / 2) * vertical;
          return [{ ...edge, x1, y1, x2, y2,
            d: `M ${x1} ${y1} C ${gutter} ${y1}, ${gutter} ${y1}, ${gutter} ${y1 + turn} L ${gutter} ${y2 - turn} C ${gutter} ${y2}, ${gutter} ${y2}, ${x2} ${y2}`,
            x: gutter, y: (y1 + y2) / 2, width: Math.min(40, Math.max(0, (gutter - 8) * 2)) }];
        }
        if (edge.kind === 'entry') {
          const gutter = Math.max(x1 + 10, (targetBox.left - origin.left) / scale - 18);
          const vertical = Math.sign(y2 - y1);
          const turn = Math.min(18, Math.abs(y2 - y1) / 2) * vertical;
          return [{ ...edge, x1, y1, x2, y2,
            d: `M ${x1} ${y1} C ${gutter} ${y1}, ${gutter} ${y1}, ${gutter} ${y1 + turn} L ${gutter} ${y2 - turn} C ${gutter} ${y2}, ${gutter} ${y2}, ${x2} ${y2}`,
            x: gutter, y: (y1 + y2) / 2, width: 0 }];
        }
        const level = Math.abs(y2 - y1) < 1;
        const direct = edge.kind === 'hub';
        const depart = level || direct ? x1 : ((direction > 0 ? sourceBox.right : sourceBox.left) - origin.left) / scale + (direction > 0 ? 5 : -5);
        const arrive = level || direct ? x2 : ((direction > 0 ? targetBox.left : targetBox.right) - origin.left) / scale + (direction > 0 ? -5 : 5);
        const bend = Math.max(direct ? 24 : 0, Math.abs(arrive - depart) * .5);
        const lift = edge.kind === 'reviews' && !forward && level ? 28 : 0;
        const curve = `C ${depart + bend * direction} ${y1 - lift}, ${arrive - bend * direction} ${y2 - lift}, ${arrive} ${y2}`;
        return [{ ...edge, x1, y1, x2, y2, d: `M ${x1} ${y1} ${direct ? curve : `L ${depart} ${y1} ${curve} L ${x2} ${y2}`}`,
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
    for (const node of [element, hub.current, ...anchors.current.values(), ...nodes.current.values()]) {
      if (node) observer?.observe(node);
    }
    browser.addEventListener('resize', schedule);
    const fallbackObserver = observer ? null : browser.setInterval(measure, 1000);
    return () => {
      disposed = true;
      observer?.disconnect();
      browser.removeEventListener('resize', schedule);
      if (frame != null) browser.cancelAnimationFrame(frame);
      if (fallbackObserver != null) browser.clearInterval(fallbackObserver);
    };
  }, [active, layoutKey]);
  const hasWorkers = totalWorkers > 0;
  React.useEffect(() => {
    const resetDrag = () => {
      dragMapRef.current.dragging = false;
      dragMapRef.current.moved = false;
      dragMapRef.current.suppressClick = false;
      setDraggingMap(false);
    };
    const el = canvas.current;
    const win = el?.ownerDocument?.defaultView ?? globalThis.window;
    if (!active || !hasWorkers || typeof el?.addEventListener !== 'function' || typeof win?.addEventListener !== 'function') {
      resetDrag();
      return undefined;
    }
    const onMove = (event) => {
      if (!dragMapRef.current.dragging) return;
      const dx = event.clientX - dragMapRef.current.lx;
      const dy = event.clientY - dragMapRef.current.ly;
      if (!dragMapRef.current.moved && Math.hypot(dx, dy) < 4) return;
      if (!dragMapRef.current.moved) {
        dragMapRef.current.moved = true;
        setDraggingMap(true);
      }
      dragMapRef.current.lx = event.clientX;
      dragMapRef.current.ly = event.clientY;
      const sx = el.scrollLeft || 0;
      const sy = el.scrollTop || 0;
      if (sx) el.scrollLeft = 0;
      if (sy) el.scrollTop = 0;
      setViewport((prev) => {
        const next = { ...prev, x: prev.x - sx + dx, y: prev.y - sy + dy };
        viewportRef.current = next;
        return next;
      });
    };
    const onUp = () => {
      if (!dragMapRef.current.dragging) return;
      dragMapRef.current.dragging = false;
      if (dragMapRef.current.moved) {
        dragMapRef.current.suppressClick = true;
        setDraggingMap(false);
      }
    };
    const onWheel = (event) => {
      if (!event.deltaY) return;
      const rect = el.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const cur = viewportRef.current;
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? rect.height : 1;
      const nextZoom = Math.max(0.55, Math.min(1.85, cur.zoom * Math.exp(-event.deltaY * unit * 0.0014)));
      if (nextZoom === cur.zoom) return;
      event.preventDefault();
      const sx = el.scrollLeft || 0;
      const sy = el.scrollTop || 0;
      if (sx) el.scrollLeft = 0;
      if (sy) el.scrollTop = 0;
      const px = event.clientX - rect.left;
      const py = event.clientY - rect.top;
      const ratio = nextZoom / cur.zoom;
      const next = {
        x: px - (px - (cur.x - sx)) * ratio,
        y: py - (py - (cur.y - sy)) * ratio,
        zoom: nextZoom,
      };
      viewportRef.current = next;
      setViewport(next);
    };
    win.addEventListener('pointermove', onMove);
    win.addEventListener('pointerup', onUp);
    win.addEventListener('pointercancel', onUp);
    win.addEventListener('blur', resetDrag);
    el.addEventListener('lostpointercapture', onUp);
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      win.removeEventListener('pointermove', onMove);
      win.removeEventListener('pointerup', onUp);
      win.removeEventListener('pointercancel', onUp);
      win.removeEventListener('blur', resetDrag);
      el.removeEventListener('lostpointercapture', onUp);
      el.removeEventListener('wheel', onWheel);
      resetDrag();
    };
  }, [active, hasWorkers]);
  const mapTransformed = viewport.x !== 0 || viewport.y !== 0 || viewport.zoom !== 1;
  const links = totalWorkers ? h('svg', { className: 'pg-collaboration-links', 'aria-hidden': true, focusable: false },
    h('defs', null,
      ['default', 'running'].map((tone) => h('marker', { key: tone, id: `${markerId}-${tone}`,
        viewBox: '0 0 6.5 6', refX: 6, refY: 3, markerWidth: 7.5, markerHeight: 7, markerUnits: 'userSpaceOnUse', orient: 'auto',
        fill: tone === 'running' ? 'var(--pg-accent)' : 'var(--pg-line-strong)' }, h('path', { d: 'M 0.3 0.6 L 6 3 L 0.3 5.4 L 1.7 3 Z' }))),
      paths.map((path, index) => {
        if (path.kind === 'reviews' || Math.hypot(path.x2 - path.x1, path.y2 - path.y1) <= 1) return null;
        const fromRow = nodes.current.has(path.from) ? path.group.rows.find((row) => row.childId === path.from) : null;
        const toRow = path.group.rows.find((row) => row.childId === path.to);
        const colorOf = (row) => {
          if (!row) return 'var(--pg-accent)';
          if (['waiting', 'attention'].includes(row.state)) return 'var(--pg-warning)';
          if (['failed', 'error'].includes(row.state)) return 'var(--pg-error)';
          const role = collaboration(row).role;
          if (['review', 'reviewer'].includes(role)) return 'var(--pg-info)';
          if (role === 'solve' || row.state === 'running') return 'var(--pg-accent)';
          if (['ended', 'settled'].includes(row.state) || taskTone(row) === 'result') return 'light-dark(#21633d,#34d399)';
          return 'var(--pg-muted)';
        };
        return h('linearGradient', { key: `grad-${index}`, id: `${markerId}-grad-${index}`, gradientUnits: 'userSpaceOnUse',
          x1: path.x1, y1: path.y1, x2: path.x2, y2: path.y2 },
          h('stop', { offset: '0%', stopColor: colorOf(fromRow), stopOpacity: 0.85 }),
          h('stop', { offset: '50%', stopColor: 'var(--pg-muted)', stopOpacity: 0.72 }),
          h('stop', { offset: '100%', stopColor: colorOf(toRow), stopOpacity: 0.95 }));
      })),
    paths.map((path, index) => {
      const label = path.verdict ? `${msg('Agent 报告', 'Agent report')} · ${path.verdict}`
        : path.kind === 'depends' ? msg('依赖', 'Depends') : path.kind === 'reviews' ? msg('核对', 'Reviews') : null;
      const badge = path.verdict || label;
      const badgeWidth = badge && [...badge].reduce((width, character) => width + (character.codePointAt(0) > 255 ? 10 : 6), 0);
      const width = label && Math.min(path.width, 16 + badgeWidth);
      const running = path.kind === 'hub' ? active && path.group.running > 0
        : active && path.group.rows.some((row) => row.childId === (path.owner ?? path.to) && row.state === 'running');
      const useGradient = !running && path.kind !== 'reviews' && Math.hypot(path.x2 - path.x1, path.y2 - path.y1) > 1;
      return h('g', { key: path.key },
        h('path', { d: path.d, 'data-kind': path.kind, 'data-source': path.source, 'data-running': running,
          style: useGradient ? { stroke: `url(#${markerId}-grad-${index})` } : undefined,
          markerEnd: `url(#${markerId}-${running || path.kind === 'reviews' ? 'running' : 'default'})` },
          label ? h('title', null, label) : null),
        h('circle', { className: 'pg-collaboration-port', cx: path.x1, cy: path.y1, r: 2.25,
          'data-kind': path.kind, 'data-running': running }),
        running ? h('path', { className: 'pg-constellation-fiber-pulse', d: path.d, fill: 'none', 'aria-hidden': true }) : null,
        label && width > 20 ? h('g', { className: path.verdict ? 'pg-collaboration-verdict' : 'pg-collaboration-edge-label',
          'data-kind': path.kind, 'data-running': running, transform: `translate(${path.x},${path.y})` },
          h('title', null, label),
          h('rect', { x: -width / 2, y: -10, width, height: 20, rx: 10 }),
          h('text', { textAnchor: 'middle', dominantBaseline: 'central' }, badgeWidth > width - 12
            ? `${[...badge].slice(0, Math.max(1, Math.floor((width - 12) / 10) - 1)).join('')}…` : badge)) : null);
    })) : null;
  return h('section', { className: 'pg-collaboration-map', hidden: !active },
    h('style', null, collaborationMapCss),
    h('h2', { ref: headingRef, tabIndex: -1, className: 'pg-sr-only' }, msg('协同图谱', 'Collaboration map')),
    h('div', { className: 'pg-collaboration-toolbar' },
      entries.length > 1 || runningCount ? h('div', { className: 'pg-collaboration-filters', role: 'group', 'aria-label': msg('任务筛选', 'Task filters') },
        h('button', { type: 'button', className: 'pg-collaboration-filter', 'aria-pressed': effectiveFilter === 'all', disabled: Boolean(explicitNavigation),
          onClick: () => setFilter('all') }, msg(`全部 (${entries.length} 题 · ${totalWorkers} 任务)`, `All (${entries.length} · ${totalWorkers})`)),
        runningGroups.length ? h('button', { type: 'button', className: 'pg-collaboration-filter', 'data-filter': 'running', 'aria-pressed': effectiveFilter === 'running',
          onClick: setRunningFilter },
          h('span', { className: 'pg-constellation-branch-dot', 'data-tone': 'running', 'aria-hidden': true }),
          msg(`仅运行中 (${runningGroups.length} 题 · ${runningCount})`, `Running (${runningGroups.length} · ${runningCount})`)) : null) : null,
      h('div', { className: 'pg-collaboration-challenge' },
        shownGroup ? h('span', { className: 'pg-collaboration-focus-tag' }, msg('当前聚焦', 'Focused')) : null,
        h('h3', { title: shownGroup ? `${challengeTitle(shownGroup.challenge)} · ${challengeIdentity(shownGroup.challenge)}` : undefined },
          shownGroup ? challengeTitle(shownGroup.challenge) : msg('协同图谱', 'Collaboration map')),
        shownGroup && entries.some((other) => other.key !== shownGroup.key
          && (challengeTitle(other.challenge) === challengeTitle(shownGroup.challenge)
            || other.challenge.id === shownGroup.challenge.id
            || other.challenge.baseUrl !== shownGroup.challenge.baseUrl))
          ? h('small', { title: challengeIdentity(shownGroup.challenge) }, challengeIdentity(shownGroup.challenge)) : null),
      shownGroup && renderChallengeActions ? renderChallengeActions(shownGroup) : null,
      onRefresh ? h('button', { type: 'button', className: 'pg-button', onClick: onRefresh,
        title: updated && rows ? msg(`状态更新于 ${updated.label}`, `Updated ${updated.label}`) : undefined },
        h('svg', { width: 14, height: 14, viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor', 'aria-hidden': true },
          h('path', { d: 'M13 8a5 5 0 1 1-1.46-3.54M13 2.5v2.75h-2.75' })), msg('刷新任务', 'Refresh tasks')) : null),
    notice ? h('p', { className: 'pg-collaboration-status', role: 'status' }, notice) : null,
    projectionError ? h('p', { className: 'pg-error', role: 'alert', 'data-projection-errors': true }, projectionError) : null,
    failed ? h('p', { className: 'pg-collaboration-status', role: 'alert' }, msg('无法读取任务，请刷新后重试。', 'Could not load tasks. Refresh to retry.'))
      : rows === undefined ? h('p', { className: 'pg-collaboration-status', role: 'status' }, msg('正在读取任务…', 'Loading tasks…'))
      : !rows.length && hiddenAutoRows.length ? h('p', { className: 'pg-collaboration-status', role: 'status' }, msg('已隐藏全部自动识别对话，可在下方恢复。', 'All auto-recognized chats are hidden. Restore them below.'))
      : !rows.length ? h('p', { className: 'pg-collaboration-status', role: 'status' }, msg('暂无任务', 'No tasks yet')) : null,
    totalWorkers ? h('div', { className: 'pg-collaboration-stage' },
      h('div', { ref: canvas, className: 'pg-collaboration-canvas', 'data-dragging': draggingMap ? 'true' : undefined, 'data-transformed': mapTransformed ? 'true' : undefined, tabIndex: 0, role: 'region', 'aria-label': msg('协同任务拓扑', 'Collaboration task topology'),
        onPointerDown: (event) => {
          if (event.button && event.button !== 0) return;
          if (event.target?.closest?.('button, a, input, select, summary, details')) return;
          dragMapRef.current = { dragging: true, moved: false, suppressClick: false, lx: event.clientX, ly: event.clientY };
        },
        onClick: (event) => {
          if (dragMapRef.current.suppressClick) {
            dragMapRef.current.suppressClick = false;
            return;
          }
          if (!selectedId || typeof onClearSelection !== 'function') return;
          if (event.target?.closest?.('button, a, input, select, summary, details')) return;
          onClearSelection();
        } },
        h('div', { className: 'pg-collaboration-graph', ref: graph,
          style: mapTransformed ? { transform: `translate(${viewport.x.toFixed(1)}px, ${viewport.y.toFixed(1)}px) scale(${viewport.zoom.toFixed(3)})`, transformOrigin: '0 0' } : undefined },
          links,
          h('div', { ref: hub, className: 'pg-collaboration-hub', 'data-running': runningCount > 0 },
            h('span', { className: 'pg-constellation-orb pg-constellation-core', 'aria-hidden': true }, 'HUB'),
            h('strong', null, msg('工作区主控', 'Workspace controller')),
            h('small', null, runningCount ? msg(`${runningCount} 并发执行中`, `${runningCount} active`)
              : msg(`${totalWorkers} 个执行单元`, `${totalWorkers} worker${totalWorkers === 1 ? '' : 's'}`))),
          h('div', { className: 'pg-constellation-branches' },
            ...visibleGroups.map((group) => h(ChallengeGroup, { key: group.key, group, visible: group.visible, active, cardProps,
              nodes, anchors: anchors.current, focused: group.key === effectiveFocusKey,
              bestScore: typeof challengeBestScore === 'function' ? challengeBestScore(group) : undefined,
              ghosting: runningGroups.length > 0 && entries.some(groupHistorical), onFocus: focusChallenge })),
            linking.length ? h('section', { className: 'pg-collaboration-extras pg-collaboration-linking', 'data-linking': true },
              h('h3', null,
                h('span', { className: 'pg-constellation-branch-dot', 'data-tone': 'running', 'aria-hidden': true }),
                msg('正在关联赛题…', 'Linking challenge…')),
              h('div', { className: 'pg-collaboration-list' }, linking.map((row, index) => h(WorkerCard, { ...cardProps, key: row.childId, row, nodeCode: `W${index + 1}` })))) : null,
            effectiveFilter === 'all' && unlinked.length ? h('section', { className: 'pg-collaboration-extras' },
              h('h3', null, msg('未关联赛题', 'Unlinked tasks')),
              h('div', { className: 'pg-collaboration-list' }, unlinked.map((row, index) => h(WorkerCard, { ...cardProps, key: row.childId, row, nodeCode: `W${linking.length + index + 1}` })))) : null))),
      mapTransformed ? h('button', { type: 'button', className: 'pg-collaboration-zoom-reset', 'data-action': 'reset-map-view',
        onClick: () => { const next = { x: 0, y: 0, zoom: 1 }; viewportRef.current = next; setViewport(next); },
        title: msg('复位协同图谱缩放与平移', 'Reset collaboration map zoom and pan') },
        `${Math.round(viewport.zoom * 100)}% · ${msg('复位', 'Reset')}`) : null) : null,
    effectiveFilter === 'all' && olderGroups.length ? h('div', { className: 'pg-collaboration-older' },
      h('button', { type: 'button', className: 'pg-collaboration-older-toggle', 'aria-expanded': showOlder,
        onClick: () => setShowOlder((previous) => !previous) },
        showOlder
          ? msg(`收起更早的历史赛题 (${olderGroups.length})`, `Hide older challenges (${olderGroups.length})`)
          : msg(`历史赛题 (${olderGroups.length})`, `Older challenges (${olderGroups.length})`))) : null,
    hiddenAutoRows.length ? h('details', { className: 'pg-collaboration-extras pg-collaboration-hidden-auto' },
      h('summary', null, msg(`已隐藏的自动识别对话 (${hiddenAutoRows.length})`, `Hidden auto-recognized chats (${hiddenAutoRows.length})`)),
      h('div', { className: 'pg-collaboration-hidden-list' },
        hiddenAutoRows.map((item) => h('div', { key: item.childId, className: 'pg-collaboration-hidden-item' },
          h('span', null, workerTitle(item), item.challenge ? ` · ${challengeTitle(item.challenge)}` : null),
          onRestoreHiddenStandalone ? h('button', { type: 'button', className: 'pg-button',
            onClick: () => onRestoreHiddenStandalone(item.childId) }, msg('恢复显示', 'Restore')) : null)),
        hiddenAutoRows.length > 1 && onRestoreHiddenStandalone ? h('button', { type: 'button', className: 'pg-button',
          onClick: () => onRestoreHiddenStandalone(null) }, msg('全部恢复', 'Restore all')) : null)) : null,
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
    h('span', { className: 'pg-collaboration-telemetry-count', 'data-pending': Boolean(pendingCount) },
      pendingCount ? h('span', { className: 'pg-collaboration-telemetry-dot', 'aria-hidden': true }) : null,
      msg(`${pendingCount} 待处理`, `${pendingCount} pending`)),
    h('span', { className: 'pg-collaboration-caption', title: caption }, caption)));
}
