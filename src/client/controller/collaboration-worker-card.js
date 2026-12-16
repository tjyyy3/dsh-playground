import * as React from 'react';
import { h } from '../shared/react.js';
import { msg } from '../shared/preferences.js';
import { taskEvidence } from './task-evidence.js';
import { taskProvider, taskRowTime, taskRunningTime, taskState, taskTone } from './task-presentation.js';
import { challengeTitle, collaboration, groupHistorical, groupRelations, groupRunning, groupTone, workerCaption, workerColumn, workerTitle } from './collaboration-model.js';

export function WorkerCard({ row, selectedTask, onSelect, rowRefs, nodes, language, now, style, relations = [], nodeCode = 'W1', active = true, openSummaryId, onSummaryChange, shouldSuppressFocusSummary }) {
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
    if (summaryFromFocus.current && node.contains(node.ownerDocument.activeElement)) return true;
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
      if (!event.currentTarget.contains(event.relatedTarget) && !event.currentTarget.matches(':hover')) hideSummary();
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

export function ChallengeGroup({ group, visible, active, cardProps, nodes, anchors, focused, ghosting, onFocus, bestScore }) {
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

