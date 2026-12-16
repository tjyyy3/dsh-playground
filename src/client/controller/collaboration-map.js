import * as React from 'react';
import { h } from '../shared/react.js';
import { msg, usePluginLanguage } from '../shared/preferences.js';
import { calendarTime, isLinkingChallenge, taskTone } from './task-presentation.js';
import { collaborationMapCss } from './collaboration-map-styles.js';
import { challengeKey, challengeTitle, collaboration, groupHistorical, groupRelations, groupRunning, groupUpdated, RECENT_COMPLETED_LIMIT, workerColumn, workerTitle } from './collaboration-model.js';
import { ChallengeGroup, WorkerCard } from './collaboration-worker-card.js';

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
    const el = canvas.current;
    const win = el?.ownerDocument?.defaultView ?? globalThis.window;
    if (!active || !hasWorkers || typeof el?.addEventListener !== 'function' || typeof win?.addEventListener !== 'function') return undefined;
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
      setViewport((prev) => {
        const next = { ...prev, x: prev.x + dx, y: prev.y + dy };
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
      const px = event.clientX - rect.left + el.scrollLeft;
      const py = event.clientY - rect.top + el.scrollTop;
      const ratio = nextZoom / cur.zoom;
      const next = {
        x: px - (px - cur.x) * ratio,
        y: py - (py - cur.y) * ratio,
        zoom: nextZoom,
      };
      viewportRef.current = next;
      setViewport(next);
    };
    win.addEventListener('pointermove', onMove);
    win.addEventListener('pointerup', onUp);
    win.addEventListener('pointercancel', onUp);
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      win.removeEventListener('pointermove', onMove);
      win.removeEventListener('pointerup', onUp);
      win.removeEventListener('pointercancel', onUp);
      el.removeEventListener('wheel', onWheel);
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
      mapTransformed ? h('button', { type: 'button', className: 'pg-button', 'data-action': 'reset-map-view',
        onClick: () => { const next = { x: 0, y: 0, zoom: 1 }; viewportRef.current = next; setViewport(next); },
        title: msg('复位协同图谱缩放与平移', 'Reset collaboration map zoom and pan') },
        `${Math.round(viewport.zoom * 100)}% · ${msg('复位', 'Reset')}`) : null,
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
    totalWorkers ? h('div', { ref: canvas, className: 'pg-collaboration-canvas', 'data-dragging': draggingMap ? 'true' : undefined, tabIndex: 0, role: 'region', 'aria-label': msg('协同任务拓扑', 'Collaboration task topology'),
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
            h('div', { className: 'pg-collaboration-list' }, unlinked.map((row, index) => h(WorkerCard, { ...cardProps, key: row.childId, row, nodeCode: `W${linking.length + index + 1}` })))) : null))) : null,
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


export { CollaborationTelemetry } from './collaboration-telemetry.js';
