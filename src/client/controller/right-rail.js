import * as React from 'react';
import { attemptScore, compareAttemptRevisions, refreshedAttemptFields } from '../../../lib/task/evidence.js';
import { h } from '../shared/react.js';
import { msg, usePluginLanguage } from '../shared/preferences.js';
import { webRootOf } from '../shared/display.js';
import { useRequestScope } from '../shared/request-scope.js';
import { controllerTaskProjection } from '../tasks/sessions.js';
import { attemptRefreshMs, receiptPending } from '../tasks/attempts.js';
import { sortSubmissionRows } from '../tasks/submit-evidence.js';
import { TaskWorkflow } from '../tasks/workflow.js';
import { collectNoticeItems, noticeIsActive, noticeScheduleDate } from './competition-notice-state.js';
import { calendarTime, linkingGraceRemainingMs, taskProvider, taskRowTime, taskRunningTime, taskState, taskTone, stopReasonLabels } from './task-presentation.js';
import { localizeCaption, taskCaption } from './task-caption.js';
import { currentReply, historicalExcerpt, taskEvidence } from './task-evidence.js';

export const QUICK_LIST_MIN_HEIGHT = 64;
export const QUICK_LIST_MAX_HEIGHT = 420;
export const QUICK_LIST_DEFAULT_HEIGHT = 180;

export function WorkspaceTaskQuickList({ rows, selectedTask, onSelect, rowRefs, controllerRunning = false, listHeight = QUICK_LIST_DEFAULT_HEIGHT, onResizeList }) {
  usePluginLanguage();
  const [, setGraceTick] = React.useState(0);
  const [dragging, setDragging] = React.useState(false);
  const [canScrollMore, setCanScrollMore] = React.useState(false);
  const listRef = React.useRef(null);
  const contentRef = React.useRef(null);
  const dragRef = React.useRef(null);
  const clampedHeight = Math.min(QUICK_LIST_MAX_HEIGHT, Math.max(QUICK_LIST_MIN_HEIGHT, Number(listHeight) || QUICK_LIST_DEFAULT_HEIGHT));
  const groups = new Map();
  const linking = [];
  const unlinked = [];
  const currentNow = Date.now();
  let earliestDeadline = Infinity;
  const taskUpdated = (row) => Math.max(0, ...[row.updatedAt, row.liveEnd?.updatedAt, row.liveEnd?.endedAt,
    row.activeSince, row.createdAt].map((stamp) => (typeof stamp === 'number' || typeof stamp === 'string')
    ? new Date(stamp).getTime() || 0 : 0));
  for (const row of rows ?? []) {
    if (!row.challenge?.id || !row.challenge?.baseUrl) {
      const remaining = linkingGraceRemainingMs(row, { now: currentNow, controllerRunning });
      if (remaining > 0) {
        linking.push(row);
        if (row.createdAt || row.activeSince) {
          earliestDeadline = Math.min(earliestDeadline, currentNow + remaining);
        }
      } else {
        unlinked.push(row);
      }
      continue;
    }
    const key = JSON.stringify([row.challenge.baseUrl, row.challenge.id]);
    if (!groups.has(key)) groups.set(key, { key, challenge: row.challenge, rows: [] });
    groups.get(key).rows.push(row);
  }
  const nextExpiry = Number.isFinite(earliestDeadline) ? Math.ceil(earliestDeadline / 250) * 250 : 0;
  React.useEffect(() => {
    if (!nextExpiry) return;
    const delay = Math.max(50, nextExpiry - Date.now() + 50);
    const timer = setTimeout(() => setGraceTick((tick) => tick + 1), delay);
    return () => clearTimeout(timer);
  }, [nextExpiry]);
  const byRecent = (a, b) => Number(b.state === 'running') - Number(a.state === 'running')
    || taskUpdated(b) - taskUpdated(a);
  const entries = [...groups.values()].sort((a, b) =>
    Number(b.rows.some((row) => row.state === 'running')) - Number(a.rows.some((row) => row.state === 'running'))
    || Math.max(...b.rows.map(taskUpdated)) - Math.max(...a.rows.map(taskUpdated)));
  const ownerControllerIds = new Set((rows ?? []).map((row) => row?.ownerControllerId).filter(Boolean));
  const showOwnerControllerTag = ownerControllerIds.size > 1;
  if (linking.length) {
    const firstIdleIndex = entries.findIndex((entry) => !entry.rows.some((row) => row.state === 'running'));
    const linkingEntry = { key: 'linking', kind: 'linking', rows: linking };
    if (firstIdleIndex === -1) entries.push(linkingEntry);
    else entries.splice(firstIdleIndex, 0, linkingEntry);
  }
  if (unlinked.length) entries.push({ key: 'unlinked', kind: 'unlinked', rows: unlinked });
  const totalCount = entries.reduce((sum, group) => sum + group.rows.length, 0);
  const entriesSignature = entries.map((group) => `${group.key}:${group.rows.map((row) => `${row.childId}:${row.label || ''}`).join(',')}`).join('|');
  const compact = Boolean(selectedTask);
  const updateScrollCue = React.useCallback(() => {
    const node = listRef.current;
    if (!node) { setCanScrollMore(false); return; }
    const overflow = node.scrollHeight - node.scrollTop - node.clientHeight > 2;
    setCanScrollMore((previous) => previous === overflow ? previous : overflow);
  }, []);
  React.useLayoutEffect(() => {
    updateScrollCue();
    const node = listRef.current;
    const content = contentRef.current;
    const browser = node?.ownerDocument?.defaultView;
    if (!node || !browser) return;
    const observer = browser.ResizeObserver ? new browser.ResizeObserver(updateScrollCue) : null;
    observer?.observe(node);
    if (content) observer?.observe(content);
    return () => observer?.disconnect();
  }, [updateScrollCue, entriesSignature, compact, clampedHeight]);
  if (!entries.length) return null;
  const resize = (next) => {
    if (typeof onResizeList !== 'function') return;
    onResizeList(Math.min(QUICK_LIST_MAX_HEIGHT, Math.max(QUICK_LIST_MIN_HEIGHT, Math.round(next))));
  };
  const endDrag = () => {
    dragRef.current = null;
    setDragging(false);
  };
  return h('section', { className: 'pg-workspace-tasks', 'data-rail-section': 'workspace-tasks', 'data-compact': compact, 'aria-label': msg('本工作区任务速览', 'Workspace tasks') },
    h('header', { className: 'pg-workspace-tasks-head' },
      h('h2', null, msg('本工作区任务速览', 'Workspace tasks'),
        totalCount > 1 ? h('span', { className: 'pg-workspace-tasks-count' }, ` (${totalCount})`) : null)),
    h('div', { className: 'pg-workspace-task-scroll-wrap', 'data-scroll-more': canScrollMore ? 'true' : undefined },
      h('div', {
        className: 'pg-workspace-task-groups',
        ref: listRef,
        style: compact ? { height: `${clampedHeight}px`, maxHeight: `${clampedHeight}px` } : undefined,
        onScroll: updateScrollCue,
      }, h('div', { className: 'pg-workspace-task-groups-inner', ref: contentRef }, entries.map((group) => h('section', { key: group.key, className: 'pg-workspace-task-group', 'data-group': group.kind || 'challenge' },
        h('h3', null, group.challenge ? challengeName(group.rows[0])
          : group.kind === 'linking' ? msg('正在关联赛题…', 'Linking challenge…')
            : msg('未关联赛题', 'Unlinked tasks')),
        h('div', null, group.rows.sort(byRecent).map((row) => h('button', {
          type: 'button', key: row.childId, className: 'pg-workspace-task', 'data-task-id': row.childId,
          ref: rowRefs ? (node) => { if (node) rowRefs.set(row.childId, node); else rowRefs.delete(row.childId); } : undefined,
          'aria-pressed': row.childId === selectedTask, onClick: () => onSelect(row),
        },
        h('span', { className: 'pg-workspace-task-heading' },
          h('span', { className: 'pg-workspace-task-dot', 'data-tone': taskTone(row), 'aria-hidden': true }),
          h('strong', null, row.label || row.childId),
          row.source === 'controller-direct'
            ? h('span', { className: 'pg-workspace-task-tag', 'data-source': 'controller-direct' }, msg('主控直做', 'Direct'))
            : row.source === 'standalone'
              ? h('span', { className: 'pg-workspace-task-tag', 'data-source': 'standalone' },
                row.reassigned ? msg('已改绑', 'Reassigned') : row.recognition === 'auto' ? msg('自动识别', 'Auto') : msg('独立对话', 'Standalone'))
              : null,
          showOwnerControllerTag && row.ownerControllerIndex
            ? h('span', { className: 'pg-workspace-task-tag', 'data-source': 'owner-controller' },
              msg(`主控 #${row.ownerControllerIndex}`, `Ctrl #${row.ownerControllerIndex}`))
            : null,
          h('span', { className: 'pg-sr-only' }, ` · ${taskState(row)}`)),
        !compact ? h('span', { className: 'pg-workspace-task-summary' }, taskCaption(row)) : null)))))))),
    compact && typeof onResizeList === 'function' ? h('div', {
      className: 'pg-workspace-tasks-splitter',
      role: 'separator',
      tabIndex: 0,
      'aria-orientation': 'horizontal',
      'aria-label': msg('调节任务速览高度', 'Resize workspace task list'),
      'aria-valuemin': QUICK_LIST_MIN_HEIGHT,
      'aria-valuemax': QUICK_LIST_MAX_HEIGHT,
      'aria-valuenow': Math.round(clampedHeight),
      'data-dragging': dragging ? 'true' : undefined,
      title: msg('上下拖拽调节高度，双击恢复默认', 'Drag vertically to resize, double-click to reset'),
      onDoubleClick: () => resize(QUICK_LIST_DEFAULT_HEIGHT),
      onKeyDown: (event) => {
        const next = {
          ArrowDown: clampedHeight + 24,
          ArrowUp: clampedHeight - 24,
          Home: QUICK_LIST_MIN_HEIGHT,
          End: QUICK_LIST_MAX_HEIGHT,
        }[event.key];
        if (next !== undefined) {
          event.preventDefault();
          resize(next);
        }
      },
      onPointerDown: (event) => {
        const measured = listRef.current?.getBoundingClientRect?.().height;
        const startHeight = measured > 0
          ? Math.min(QUICK_LIST_MAX_HEIGHT, Math.max(QUICK_LIST_MIN_HEIGHT, measured))
          : clampedHeight;
        dragRef.current = { y: event.clientY, height: startHeight };
        setDragging(true);
        event.currentTarget.setPointerCapture?.(event.pointerId);
      },
      onPointerMove: (event) => {
        if (!dragRef.current) return;
        resize(dragRef.current.height + (event.clientY - dragRef.current.y));
      },
      onPointerUp: endDrag,
      onPointerCancel: endDrag,
      onLostPointerCapture: endDrag,
    }) : null);
}

function challengeOptionKey(challenge) {
  return challenge?.id && challenge?.baseUrl ? JSON.stringify([challenge.baseUrl, challenge.id]) : '';
}

function challengeOptionLabel(challenge) {
  return msg(challenge?.titleZh || challenge?.title, challenge?.title || challenge?.titleZh) || challenge?.id || '';
}

export function SelectedTaskInspector({ row, selected, loading, failed, hasTasks, cwd, openConversation, openHistory, onClose, headingRef, renderFactorySlot, availableChallenges = [], onHideAutoStandalone, onReassignAutoStandalone, showOwnerControllerTag = false, onFollowUpInActive }) {
  const language = usePluginLanguage();
  const [copyError, setCopyError] = React.useState('');
  const [copiedKey, setCopiedKey] = React.useState('');
  const copyTimer = React.useRef(null);
  const scope = useRequestScope([row?.childId, row?.liveEnd, row?.terminalText]);
  React.useEffect(() => () => { clearTimeout(copyTimer.current); }, []);
  React.useEffect(() => {
    clearTimeout(copyTimer.current);
    setCopiedKey('');
    setCopyError('');
  }, [scope]);
  const copy = async (key, value) => {
    clearTimeout(copyTimer.current);
    setCopiedKey('');
    setCopyError('');
    try {
      await navigator.clipboard.writeText(value);
      if (scope.isCurrent()) {
        setCopiedKey(key);
        copyTimer.current = setTimeout(() => {
          if (scope.isCurrent()) setCopiedKey((previous) => previous === key ? '' : previous);
        }, 2500);
      }
    } catch {
      if (scope.isCurrent()) {
        setCopiedKey('');
        setCopyError(msg('无法复制，请选择文本后复制。', 'Could not copy. Select the text to copy it.'));
      }
    }
  };
  const open = async () => {
    setCopyError('');
    try { await openConversation(); }
    catch {
      if (scope.isCurrent()) {
        setCopyError(row?.source === 'standalone'
          ? msg('无法打开独立对话，请重试。', 'Could not open the standalone chat. Try again.')
          : msg('无法打开子智能体对话，请重试。', 'Could not open the subagent chat. Try again.'));
      }
    }
  };
  const openConversationLabel = row?.source === 'controller-direct'
    ? msg('返回主控对话', 'Return to controller chat')
    : row?.source === 'standalone'
      ? msg('打开独立对话', 'Open standalone chat')
      : msg('打开子智能体对话', 'Open subagent chat');
  const isAutoStandalone = row?.source === 'standalone' && row?.recognition === 'auto';
  const originalChallenge = isAutoStandalone ? (row.originalChallenge ?? row.challenge) : null;
  const originalKey = challengeOptionKey(originalChallenge);
  const currentOverrideKey = isAutoStandalone && row.reassigned ? challengeOptionKey(row.challenge) : '';
  const reassignOptions = [];
  if (isAutoStandalone) {
    const seen = new Set(originalKey ? [originalKey] : []);
    for (const candidate of [...availableChallenges, ...(row.reassigned && row.challenge ? [row.challenge] : [])]) {
      const key = challengeOptionKey(candidate);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      reassignOptions.push(candidate);
    }
  }
  const evidence = row && taskEvidence(row);
  const output = row && currentReply(row);
  const historicalSummary = !output && row?.state === 'settled' && row.terminalText ? historicalExcerpt(row.terminalText) : '';
  const captionText = localizeCaption(row?.caption);
  const genericHistoricalCaption = row?.state === 'settled'
    && ['已收到历史结果', 'Received a previous result'].includes(captionText);
  const duplicateHistoricalCaption = Boolean(historicalSummary && captionText
    && historicalExcerpt(captionText) === historicalSummary);
  const time = row && taskRunningTime(row, language);
  const reason = row && stopReasonLabels()[row.state === 'ended' ? row.liveEnd?.stopReason
    : row.state === 'settled' ? row.noticeStopReason : undefined];
  const emptyGuidance = loading ? msg('正在读取任务…', 'Loading tasks…')
    : failed ? msg('无法读取任务，请刷新后重试。', 'Could not load tasks. Refresh to retry.')
    : selected ? msg('所选子任务已不可见，请刷新任务或选择其他任务。', 'The selected task is unavailable. Refresh or choose another task.')
    : hasTasks ? '' : msg('在协同图谱选择任务，查看它的进度与结果。', 'Select a task in the collaboration map to inspect its progress and results.');
  if (!row && !emptyGuidance) return null;
  const historicalFootnote = [
    msg('摘自历史通知', 'From saved notice'),
    reason ? (row.state === 'settled' ? msg(`上次运行：${reason.detail}`, `Previous run: ${reason.detail}`) : reason.detail) : null,
    msg('本轮运行尚未核实', 'Current run unverified'),
  ].filter(Boolean).join(' · ');
  const copyButton = (key, label, value) => h('button', {
    type: 'button',
    className: 'pg-button pg-inline-copy',
    'data-copied': copiedKey === key ? 'true' : undefined,
    onClick: () => copy(key, value),
  }, copiedKey === key ? msg('✓ 已复制', '✓ Copied') : label);
  return h('section', { className: 'pg-controller-inspector', 'data-rail-section': 'inspector', 'aria-label': msg('任务检查器', 'Task inspector') },
    h('header', { className: 'pg-inspector-head' },
      h('div', { className: 'pg-inspector-title-group' },
        h('h2', { tabIndex: -1, ref: headingRef }, row?.label || msg('任务详情', 'Task details')),
        row?.challenge ? h('p', { className: 'pg-inspector-challenge', title: row.challenge.id }, challengeName(row)) : null),
      selected ? h('button', { type: 'button', className: 'pg-button pg-icon-close', title: msg('关闭详情', 'Close details'), onClick: onClose },
        h('span', { className: 'pg-sr-only' }, msg('关闭详情', 'Close details'))) : null),
    !row ? h('p', { role: 'status', className: 'pg-note' }, emptyGuidance) : h(React.Fragment, null,
      h('div', { className: 'pg-inspector-meta' },
        h('span', { className: 'pg-badge', 'data-tone': taskTone(row) }, taskState(row)),
        h('span', { className: 'pg-inspector-meta-group' },
          h('span', { className: 'pg-inspector-meta-item' }, taskProvider(row, language)),
          h('span', { className: 'pg-inspector-meta-sep', 'aria-hidden': true }, '·'),
          h('span', { className: 'pg-inspector-meta-item pg-controller-evidence', 'data-evidence': evidence },
            { host: msg('宿主记录', 'Host record'), report: msg('Agent 报告', 'Agent report'), none: msg('无运行记录', 'No run record') }[evidence]),
          showOwnerControllerTag && row.ownerControllerIndex ? h(React.Fragment, null,
            h('span', { className: 'pg-inspector-meta-sep', 'aria-hidden': true }, '·'),
            h('span', { className: 'pg-inspector-meta-item' }, msg(`主控 #${row.ownerControllerIndex}`, `Controller #${row.ownerControllerIndex}`))) : null),
        time ? h('time', { className: 'pg-inspector-meta-item', dateTime: time.dateTime, title: time.title },
          time.duration ? msg(`本轮开始于 ${time.title} · 本轮用时 ${time.duration}`, `Run started ${time.title} · Current run ${time.duration}`) : time.label) : null),
      captionText && !genericHistoricalCaption && !duplicateHistoricalCaption ? h('p', { className: 'pg-note' }, captionText) : null,
      h('div', { className: 'pg-actions pg-inspector-actions' },
        openConversation ? h('button', { type: 'button', className: 'pg-button pg-inspector-primary', onClick: open }, openConversationLabel) : null,
        onFollowUpInActive ? h('button', { type: 'button', className: 'pg-button', onClick: onFollowUpInActive }, msg('交给当前主控跟进', 'Follow up in active controller')) : null,
        openHistory ? h('button', { type: 'button', className: 'pg-button', onClick: openHistory }, msg('查看提交记录', 'View submission history')) : null),
      output || historicalSummary ? h('section', { className: 'pg-controller-result' },
        h('div', { className: 'pg-controller-result-head' },
          h('h3', null, output ? msg('返回结果', 'Result') : msg('上次交付摘要', 'Last reported summary')),
          output ? copyButton('result', msg('复制结果', 'Copy result'), output)
            : copyButton('summary', msg('复制摘要', 'Copy summary'), historicalSummary)),
        output ? h('div', { className: 'pg-controller-markdown' }, typeof renderFactorySlot === 'function'
          ? renderFactorySlot('conversation.chat.reasoning.content', { text: output, running: false }, { fallback: h('pre', null, output) }) : h('pre', null, output))
          : h(React.Fragment, null,
            h('p', { className: 'pg-controller-historical-summary' }, historicalSummary),
            h('p', { className: 'pg-inspector-footnote' }, historicalFootnote))) :
        h('p', { className: 'pg-note' }, row.source === 'controller-direct'
          ? msg('该赛题由主控对话直接处理，点击上方按钮返回主控对话查看完整过程。', 'This challenge is handled directly in the controller chat. Return to the controller chat above to view the full conversation.')
          : row.source === 'standalone'
            ? (row.recognition === 'auto'
              ? msg('该独立对话通过读取赛题或提交工具自动识别。如识别有误，可在下方隐藏或改绑赛题。', 'This standalone chat was auto-recognized from Playground challenge or submission reads. Hide or reassign it below if needed.')
              : msg('该对话为当前工作区内的独立参赛任务，点击上方按钮打开原对话。', 'This is a standalone challenge task in this workspace. Open its chat above to continue.'))
            : row.state === 'running' ? msg('原任务正在执行，结果将在回传后显示。', 'The task is running. Its result will appear after it returns.')
            : row.state === 'ended' ? msg('本轮已结束，暂未取得回复正文。', 'This run ended without a readable reply.')
            : row.terminalText ? msg('本轮运行尚未核实，历史通知中暂无可摘录正文，可展开下方原始通知查看。', 'The current run is unverified. No readable excerpt was found in the historical notification; expand the raw notification below.')
              : msg('尚未取得本轮运行记录，这不表示任务失败。', 'No current run record is available. This does not mean the task failed.')),
      isAutoStandalone && (onHideAutoStandalone || onReassignAutoStandalone) ? h('section', { className: 'pg-inspector-override', 'data-override-section': 'auto-standalone', 'aria-label': msg('自动识别调整', 'Auto-recognition overrides') },
        onReassignAutoStandalone ? h('label', { className: 'pg-inspector-reassign' },
          h('span', null, msg('改绑赛题', 'Reassign')),
          h('select', {
            'aria-label': msg('改绑赛题', 'Reassign challenge'),
            value: currentOverrideKey,
            onChange: (event) => {
              const nextKey = event.target.value;
              if (!nextKey) { onReassignAutoStandalone(row.childId, null); return; }
              const chosen = reassignOptions.find((item) => challengeOptionKey(item) === nextKey);
              if (chosen) onReassignAutoStandalone(row.childId, chosen);
            },
          },
          h('option', { value: '' }, originalChallenge
            ? msg(`自动识别：${challengeOptionLabel(originalChallenge)}`, `Auto: ${challengeOptionLabel(originalChallenge)}`)
            : msg('自动识别（原赛题）', 'Auto-recognized (original)')),
          reassignOptions.map((item) => {
            const key = challengeOptionKey(item);
            return h('option', { key, value: key }, challengeOptionLabel(item));
          }))) : null,
        onHideAutoStandalone ? h('button', {
          type: 'button',
          className: 'pg-button',
          onClick: () => onHideAutoStandalone(row.childId),
        }, msg('隐藏此识别', 'Hide')) : null) : null,
      !historicalSummary && reason ? h('p', { className: 'pg-note' }, row.state === 'settled' ? msg('上次运行：', 'Previous run: ') : '', reason.detail) : null,
      cwd ? h('details', { className: 'pg-controller-directory' },
        h('summary', null, msg('工作目录', 'Working directory')),
        h('div', { className: 'pg-controller-directory-body' },
          h('code', null, cwd),
          copyButton('cwd', msg('复制路径', 'Copy path'), cwd))) : null,
      row.terminalText ? h('details', { className: 'pg-controller-raw' },
        h('summary', null, msg('历史原始通知', 'Notification history')), h('pre', null, row.terminalText)) : null),
    h('span', { className: 'pg-sr-only', role: 'status', 'aria-atomic': 'true' }, copiedKey ? msg('已复制', 'Copied') : ''),
    copyError ? h('p', { className: 'pg-note', role: 'status' }, copyError) : null);
}

function challengeName(row) {
  const { challenge } = row;
  return msg(challenge?.titleZh || challenge?.title, challenge?.title || challenge?.titleZh)
    || challenge?.id || row.label || msg('未命名任务', 'Untitled task');
}

export function controllerWorkflowTasks(rows, sessions, archivedIds, controllerId, includeCached = false) {
  return (rows ?? []).flatMap(({ childId, mode, source, category, state: rowState, challenge, ownerControllerId }) => {
    if (mode === 'external' || mode === 'controller-direct' || source === 'controller-direct' || category === 'maintenance' || archivedIds?.includes(childId)) return [];
    const owner = ownerControllerId || controllerId;
    const info = sessions.byId[childId];
    if (info?.parentId && info.parentId !== owner) return [];
    const values = controllerTaskProjection(sessions, childId, challenge, includeCached);
    if (!values) return [];
    return [{ session: { ...info, id: childId, cwd: values.workingDirectory ?? info?.cwd,
      running: info?.running || rowState === 'running' }, state: values.playgroundTask, mode }];
  });
}

export function RailTaskAction({ section, session, state, useSessionAccess, workspaceId, controllerId, selectedTask, account, platformBase,
  run, submission, submissionChanges, refreshProjections, completionScope, report, t }) {
  const allowed = useSessionAccess(session.id, 'commands/execute');
  const reportAttention = React.useMemo(() => report && ((present) => report(`${section}:${session.id}`, present)),
    [report, section, session.id]);
  const { task } = state;
  const cwd = session.cwd || task.cwd;
  const authorizationScope = useRequestScope([workspaceId, controllerId, selectedTask, session.id, session.workspaceId, cwd,
    account, platformBase, allowed, task.challengeId, task.baseUrl, task.mode]);
  if (!allowed) return null;
  return h(TaskWorkflow, { sessionId: session.id, state, cwd, workspaceId: session.workspaceId ?? workspaceId, expectedWorkspaceId: workspaceId, running: session.running, allowed, run, submission,
    submissionChanges, refreshProjections, account, platformBase, authorizationScope, completionScope, reportAttention, t, rail: section, controllerDetail: section === undefined });
}

export function ControllerAttention({ tasks, failures, useSessionAccess, workspaceId, controllerId, selectedTask, account, platformBase,
  run, submission, submissionChanges, refreshProjections, openConversation, completionScope }) {
  const language = usePluginLanguage();
  const [shown, setShown] = React.useState(() => new Set());
  const report = React.useMemo(() => (key, present) => {
    setShown((previous) => {
      if (previous.has(key) === present) return previous;
      const next = new Set(previous);
      if (present) next.add(key);
      else next.delete(key);
      return next;
    });
  }, []);
  const actions = (section, entries) => typeof useSessionAccess === 'function' ? entries.map(({ session, state }) =>
    h(RailTaskAction, { key: `${section}:${session.id}`, section, session, state, useSessionAccess, workspaceId, controllerId, selectedTask,
      account, platformBase, run, submission, submissionChanges, refreshProjections, completionScope,
      report })) : [];
  const quota = submission && account != null ? actions('quota', tasks) : [];
  const cards = failures.map(({ row, reason }) => {
    const time = taskRowTime(row, language);
    const openable = row.mode === 'continuable' || row.mode === 'one-shot';
    return h('article', { key: row.childId, className: 'pg-rail-action', 'data-kind': 'failure' },
      h('h3', null, msg('任务失败', 'Task failed'), ' · ', challengeName(row)),
      h('p', null, reason, time ? h('time', { dateTime: time.dateTime }, ' · ',
        msg(`创建于 ${time.title}`, `Created ${time.title}`)) : null),
      openable ? h('button', { type: 'button', className: 'pg-button',
        onClick: () => openConversation(row) }, msg('打开对话', 'Open chat')) : null);
  });
  if (!quota.length && !cards.length) return null;
  const hasAttention = Boolean(shown.size || cards.length);
  return h('section', { className: 'pg-rail-attention', 'data-rail-section': 'attention', hidden: !hasAttention },
    hasAttention ? h('h2', null, msg('等你处理', 'Needs your attention')) : null, quota, cards);
}

export function RailProjectionReader({ sessionId, useSessionAccess, refreshProjections, taskRetry, childRevision, projectionState, onErrorChange }) {
  const allowed = useSessionAccess(sessionId, 'commands/execute');
  const scope = useRequestScope([allowed, sessionId, refreshProjections, childRevision, taskRetry]);
  const [failure, setFailure] = React.useState(null);
  const attempted = React.useRef(null);
  const needsRead = !projectionState || ['idle', 'error', 'ready'].includes(projectionState);
  React.useEffect(() => () => { attempted.current = null; }, [scope]);
  React.useEffect(() => {
    if (!allowed || !needsRead || attempted.current === scope) return;
    const read = scope.begin('projection');
    if (!read) return;
    // DSH may publish loading and then idle/error during this read. Wait for a new
    // child revision or an explicit retry before trying the same projection again.
    attempted.current = scope;
    const refresh = async () => {
      try { await refreshProjections(sessionId); }
      catch { if (read.isCurrent()) setFailure(scope); }
      finally { read.finish(); }
    };
    void refresh();
  }, [scope, needsRead]);
  const failed = Boolean(allowed && (failure === scope || projectionState === 'error'));
  React.useEffect(() => {
    if (!onErrorChange) return;
    onErrorChange(sessionId, failed);
    return () => onErrorChange(sessionId, false);
  }, [onErrorChange, sessionId, failed]);
  return !onErrorChange && failed ?
    h('p', { className: 'pg-error', role: 'status' }, msg('无法读取任务状态。可点击“刷新任务”重试。', 'Could not load task status. Select Refresh tasks to retry.')) : null;
}

const noSubscription = () => () => {};

export function mergeControllerResults(previous, current) {
  const fresh = new Map([...current.evidence, ...current.items].map((item) => [item.id, item]));
  const sameScope = previous?.account === current.account && previous?.baseUrl === current.baseUrl;
  const prior = sameScope ? previous.observations : undefined;
  const observations = new Map(prior);
  for (const [id, item] of fresh) {
    const before = prior?.get(id);
    const latest = !before ? item : compareAttemptRevisions(before, item) === -1 ? before
      : { ...item, ...refreshedAttemptFields(before, item, 1) };
    observations.set(id, latest);
  }
  const items = current.items.map(({ id }) => observations.get(id));
  const candidates = [...fresh.keys()].map((id) => observations.get(id));
  if (current.partial && sameScope) {
    candidates.push(...previous.candidates.filter((item) => !fresh.has(item.id) && Number.isFinite(attemptScore(item).finalScore)));
  }
  return { ...current, items, candidates, observations };
}

export function ControllerResultsReader({ account, platformBase, query, refresh, railVisible, active, items, taskRevision, submissionChanges, onResults }) {
  const handledRefresh = React.useRef(refresh);
  const lastRead = React.useRef(null);
  const verified = (typeof account === 'string' || typeof account === 'number') && Boolean(String(account).trim()) && Boolean(webRootOf(platformBase));
  const submissionRevision = React.useSyncExternalStore(submissionChanges?.subscribe ?? noSubscription, () =>
    JSON.stringify([...submissionChanges?.getSnapshot().values() ?? []].flatMap(({ request, version }) =>
      request?.expectedAccount?.id != null && String(request.expectedAccount.id) === String(account) && request.baseUrl === platformBase ? [version] : [])));
  const identity = useRequestScope([account, platformBase, query]);
  const scope = useRequestScope([identity, active, railVisible, refresh,
    railVisible ? taskRevision : null, railVisible ? submissionRevision : null]);
  const hasPending = items?.some((item) => receiptPending({ ...item, attemptId: item.id }));
  const load = (force = false, explicit = false) => {
    if (!active || (!railVisible && !explicit) || !verified || !query || scope.pending('results')
      || globalThis.document?.visibilityState === 'hidden') return;
    const prior = lastRead.current;
    if (!force && !explicit && prior?.identity === identity && prior.taskRevision === taskRevision && prior.submissionRevision === submissionRevision) return;
    const read = scope.begin('results');
    if (!read) return;
    lastRead.current = null;
    void query({ action: 'my_attempts', allChallenges: true, limit: 4, expectedAccountId: String(account),
      baseUrl: platformBase, includeAttemptEvidence: true }, read.signal)
      .then((value) => {
        if (!read.isCurrent() || !value?.ok || value.baseUrl !== platformBase || !Array.isArray(value.items)) return;
        const verifiedAttempt = (item) => item.authorId != null && String(item.authorId) === String(account)
          && item.challengeId && Number.isSafeInteger(item.id) && item.id > 0 && (!item.baseUrl || item.baseUrl === value.baseUrl);
        const items = value.items.filter(verifiedAttempt).map((item) => ({ ...item, baseUrl: value.baseUrl }));
        const evidence = (value.attemptEvidence ?? value.milestones ?? items).filter(verifiedAttempt);
        lastRead.current = { identity, taskRevision, submissionRevision };
        onResults({ account, baseUrl: value.baseUrl, items: items.sort(sortSubmissionRows).slice(0, 4),
          evidence, partial: Boolean(value.partial) });
      }).catch(() => {}).finally(read.finish);
  };
  React.useEffect(() => {
    const explicit = refresh !== handledRefresh.current;
    handledRefresh.current = refresh;
    load(false, explicit);
    const onVisible = () => load(true);
    globalThis.document?.addEventListener?.('visibilitychange', onVisible);
    return () => globalThis.document?.removeEventListener?.('visibilitychange', onVisible);
  }, [scope]);
  React.useEffect(() => {
    if (!active || !railVisible || !hasPending) return;
    const timer = setInterval(() => load(true), attemptRefreshMs);
    return () => clearInterval(timer);
  }, [scope, hasPending]);
  return null;
}

const scheduleRefreshMs = 60_000;

export function ControllerRailSchedule({ platformBase, readNotices, refresh, taskRevision }) {
  const language = usePluginLanguage();
  const root = webRootOf(platformBase);
  const [tick, setTick] = React.useState(0);
  const identity = React.useMemo(() => ({}), [root, readNotices]);
  const revision = JSON.stringify([refresh, taskRevision, tick]);
  const scope = useRequestScope([identity, revision]);
  const lastRevision = React.useRef(revision);
  const [snapshot, setSnapshot] = React.useState(null);
  React.useEffect(() => {
    if (!readNotices) return;
    const read = scope.begin('schedule');
    if (!read) return;
    const freshAfter = lastRevision.current === revision ? Date.now() - scheduleRefreshMs : Infinity;
    lastRevision.current = revision;
    void readNotices(freshAfter).then((value) => {
      if (!read.isCurrent() || !value?.ok || !Array.isArray(value.items) || !Array.isArray(value.sources)
        || (root && webRootOf(value.scope) !== root)) return;
      setSnapshot({ identity, items: value.items, sources: new Set(value.sources) });
    }).catch(() => {}).finally(read.finish);
  }, [scope]);
  React.useEffect(() => {
    if (!readNotices) return;
    let missed = false;
    const timer = setInterval(() => {
      if (globalThis.document?.visibilityState === 'hidden') { missed = true; return; }
      missed = false;
      setTick((previous) => previous + 1);
    }, scheduleRefreshMs);
    const onVisible = () => {
      if (!missed || globalThis.document?.visibilityState === 'hidden') return;
      missed = false;
      setTick((previous) => previous + 1);
    };
    globalThis.document?.addEventListener?.('visibilitychange', onVisible);
    return () => {
      clearInterval(timer);
      globalThis.document?.removeEventListener?.('visibilitychange', onVisible);
    };
  }, [identity]);
  if (snapshot?.identity !== identity) return null;
  const now = Date.now();
  const merged = collectNoticeItems(snapshot.items, snapshot.sources, now);
  const active = [...merged.values()].flatMap(({ item, ended, schedules }) => {
    const end = noticeScheduleDate(item.endAt);
    if (!end || ended) return [];
    const ongoing = schedules.some(({ item, start, end }) =>
      (start === null || start <= now) && noticeIsActive(item, now, start, end));
    return ongoing ? [{ item, end }] : [];
  });
  const withActiveRounds = new Set(active.map(({ item }) => item.parentKey).filter(Boolean));
  const deadlines = active.filter(({ item }) => !withActiveRounds.has(item.key))
    .sort((a, b) => (a.end.ms ?? Infinity) - (b.end.ms ?? Infinity));
  if (!deadlines.length) return null;
  const firstEnd = deadlines[0].end;
  const firstTime = firstEnd.ms === null ? { title: deadlines[0].item.endAt } : calendarTime(firstEnd.ms, language);
  const compactDeadline = String(firstTime.title ?? '').replace(/:00$/, '');
  return h('details', { className: 'pg-rail-schedule', 'data-rail-section': 'schedule' },
    h('summary', { title: firstTime.title },
      h('span', { className: 'pg-rail-schedule-title' }, msg('比赛节奏', 'Competition deadlines')),
      h('span', { className: 'pg-rail-schedule-meta' }, msg(`最近 ${compactDeadline}`, `Next ${compactDeadline}`)),
      h('span', { className: 'pg-rail-schedule-count' }, String(deadlines.length))),
    h('ul', null, deadlines.map(({ item, end }) => {
      const time = end.ms === null ? { dateTime: item.endAt, title: item.endAt } : calendarTime(end.ms, language);
      return h('li', { key: item.key }, h('strong', null, msg(item.titleZh || item.title, item.title || item.titleZh)),
        h('small', null, msg('截止 ', 'Deadline '), h('time', { dateTime: time.dateTime }, time.title)));
    })));
}
