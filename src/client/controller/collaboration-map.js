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

function workerCaption(row) {
  return row.caption?.text || currentReply(row) || (row.terminalText
    ? msg('保留了历史报告，本轮情况待核实', 'Historical report available; current run unverified')
    : msg('暂无任务摘要', 'No task summary available'));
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

function WorkerCard({ row, selectedTask, onSelect, rowRefs, nodes, language, now, style, relations = [] }) {
  const ref = React.useCallback((node) => {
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
  const roleLabel = { plan: msg('拆解', 'Plan'), solve: msg('求解', 'Solve'), review: msg('核对', 'Review') }[reportedRole] ?? reportedRole;
  const role = roleLabel ? `${msg('Agent 报告', 'Agent report')} · ${roleLabel}` : null;
  const verdict = row.verdict ? `${msg('Agent 报告', 'Agent report')} · ${msg('结论', 'Verdict')}: ${row.verdict}` : null;
  const state = taskState(row) || msg('状态未知', 'Status unknown');
  const provider = taskProvider(row, language);
  const time = stamp?.duration ? msg(`本轮用时 ${stamp.duration}`, `Current run ${stamp.duration}`) : stamp?.label;
  return h('button', { ref, type: 'button', className: 'pg-constellation-node', style, 'data-tone': ['waiting', 'attention'].includes(row.state) ? 'warning' : ['failed', 'error'].includes(row.state) ? 'error' : taskTone(row),
    'data-child-id': row.childId, 'aria-pressed': (selectedTask?.childId ?? selectedTask) === row.childId,
    'aria-label': [workerTitle(row), provider, state, evidenceLabel, time, caption, role, verdict, ...relations].filter(Boolean).join(' · '),
    onClick: () => onSelect(row) },
  h('span', { className: 'pg-constellation-orb', 'aria-hidden': true },
    row.provider === 'codex' ? 'CX' : row.provider === 'dsh' || ['continuable', 'one-shot'].includes(row.mode) ? 'DSH' : '?'),
  h('span', { className: 'pg-constellation-copy' },
    h('span', { className: 'pg-constellation-title' }, h('strong', null, workerTitle(row)),
      stamp ? h('time', { dateTime: stamp.dateTime, title: stamp.title }, stamp.duration || stamp.label) : null,
      role ? h('span', { className: 'pg-collaboration-role', title: role }, roleLabel) : null),
    h('span', { className: 'pg-collaboration-caption', title: caption }, caption),
    h('span', { className: 'pg-constellation-evidence' },
      h('span', { 'data-evidence': evidence }, evidenceLabel), state && state !== caption ? ` · ${state}` : null)),
  verdict || relations.length ? h('span', { className: 'pg-sr-only' }, [verdict, ...relations].filter(Boolean).join('; ')) : null);

}

function ChallengeGroup({ group, visible, active, cardProps }) {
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
        const a = (source.querySelector?.('.pg-constellation-orb') ?? source).getBoundingClientRect();
        const b = (target.querySelector?.('.pg-constellation-orb') ?? target).getBoundingClientRect();
        if (!a.width || !b.width) return [];
        const forward = a.left < b.left;
        const x1 = (forward ? a.right : a.left) - origin.left;
        const y1 = a.top + a.height / 2 - origin.top;
        const x2 = (forward ? b.left : b.right) - origin.left;
        const y2 = b.top + b.height / 2 - origin.top;
        const bend = Math.max(40, Math.abs(x2 - x1) * .5);
        const direction = forward ? 1 : -1;
        const d = `M ${x1} ${y1} C ${x1 + bend * direction} ${y1}, ${x2 - bend * direction} ${y2}, ${x2} ${y2}`;
        return [{ key: edge.key, d, x: (x1 + x2) / 2, y: (y1 + y2) / 2, width: 150 }];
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
  const labels = [msg('拆解与基线', 'Planning & baseline'), msg('并行求解', 'Parallel solving'), msg('交叉核对', 'Cross-checking')];
  return h('section', { className: 'pg-collaboration-group', hidden: !visible, 'aria-label': `${challengeTitle(challenge)} · ${challenge.id} · ${challenge.baseUrl}` },
    h('div', { className: 'pg-collaboration-graph', ref: graph, 'data-explicit': explicit },
      h('svg', { className: 'pg-collaboration-links', 'aria-hidden': true, focusable: false },
        paths.map((path) => {
          const edge = edges.find((edge) => edge.key === path.key);
          if (!edge) return null;
          const verdict = edge.verdict;
          const label = verdict && `${msg('Agent 报告', 'Agent report')} · ${verdict}`;
          const width = label && Math.min(path.width, 20 + [...label].length * 9);
          return h('g', { key: path.key },
            h('path', { d: path.d, 'data-kind': edge.kind ?? 'delegation',
              'data-running': active && visible && byId.get(edge.owner ?? edge.to)?.state === 'running' }),
            label ? h('g', { className: 'pg-collaboration-verdict', transform: `translate(${path.x},${path.y})` },
              h('title', null, label),
              h('rect', { x: -width / 2, y: -10, width, height: 20, rx: 10 }),
              h('text', { textAnchor: 'middle', dominantBaseline: 'central' }, [...label].length * 9 > width - 20
                ? `${[...label].slice(0, Math.max(1, Math.floor((width - 20) / 9) - 1)).join('')}…` : label)) : null);
        })),
      explicit ? null : h('div', { key: 'hub', ref: hub, className: 'pg-collaboration-hub',
        style: { '--pg-map-rows': Math.max(1, rows.length) } },
      h('span', { className: 'pg-constellation-orb pg-constellation-core', 'aria-hidden': true }, h('span', null)),
      h('strong', null, msg('工作区主控', 'Workspace controller')),
      h('small', null, msg(`${rows.length} 个执行单元`, `${rows.length} workers`))),
      ...labels.map((label, index) => explicit ? h('div', { key: `column-${index}`, className: 'pg-collaboration-column',
        style: { '--pg-map-column': index + 1 } }, label) : null),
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
          style: { '--pg-map-column': explicit ? column : 2,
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
  const cardProps = { selectedTask, onSelect, rowRefs, language, now };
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
      h('div', { className: 'pg-collaboration-list' }, unlinked.map((row) => h(WorkerCard, { ...cardProps, key: row.childId, row })))) : null,
    maintenance.length ? h('details', { className: 'pg-collaboration-extras' },
      h('summary', null, msg('后台维护', 'Background maintenance'), ` (${maintenance.length})`),
      h('div', { className: 'pg-collaboration-list' }, maintenance.map((row) => h(WorkerCard, { ...cardProps, key: row.childId, row })))) : null);
}

function workerUpdated(row) {
  const timestamps = [row.updatedAt, row.liveEnd?.updatedAt, row.liveEnd?.endedAt, row.activeSince, row.createdAt];
  return Math.max(0, ...timestamps.map((stamp) => typeof stamp === 'number' || typeof stamp === 'string'
    ? new Date(stamp).getTime() || 0 : 0));
}

/** onOpen(row) receives the worker whose full caption labels the telemetry button. */
export function CollaborationTelemetry({ rows, onOpen, pendingCount = 0, mapOpen = false }) {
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
  if (!workers.length) return null;
  const running = workers.filter((row) => row.state === 'running');
  const updated = (row) => Math.max(workerUpdated(row), observed.get(row.childId)?.time ?? 0);
  const relevant = (running.length ? running : workers).reduce((latest, row) => updated(row) > updated(latest) ? row : latest);
  const counts = msg(`${running.length} 运行中 · ${pendingCount} 待处理`, `${running.length} running · ${pendingCount} pending`);
  const caption = `${workerTitle(relevant)} · ${workerCaption(relevant)}`;
  const action = mapOpen ? msg('返回主控对话', 'Return to controller chat') : msg('打开协同图谱', 'Open collaboration map');
  return h(React.Fragment, null, h('style', null, collaborationMapCss),
    h('button', { type: 'button', className: 'pg-collaboration-telemetry', 'data-running': Boolean(running.length),
      'aria-pressed': mapOpen, title: action, 'aria-label': `${action} · ${counts} · ${caption}`, onClick: () => onOpen(relevant) },
    h('span', { className: 'pg-collaboration-telemetry-count' },
      h('span', { className: 'pg-collaboration-telemetry-dot', 'aria-hidden': true }),
      msg(`${running.length} 运行中`, `${running.length} running`)),
    h('span', { 'aria-hidden': true }, '·'),
    h('span', { className: 'pg-collaboration-telemetry-count', 'data-pending': Boolean(pendingCount) },
      h('span', { className: 'pg-collaboration-telemetry-dot', 'aria-hidden': true }),
      msg(`${pendingCount} 待处理`, `${pendingCount} pending`)),
    h('span', { className: 'pg-collaboration-caption', title: caption }, caption)));
}
