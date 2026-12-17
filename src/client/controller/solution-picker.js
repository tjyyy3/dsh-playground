import * as React from 'react';
import { h } from '../shared/react.js';
import { msg } from '../shared/preferences.js';
import { useDrawerFocus } from '../shared/drawer.js';
import { useRequestScope } from '../shared/request-scope.js';
import { ChallengeDetailDrawer } from '../catalog/detail.js';
import { TaskWorkflow } from '../tasks/workflow.js';
import { webRootOf } from '../shared/web-address.js';
import { challengeViewState } from '../../../lib/task/evidence.js';

const pickerCss = `
.pg-drawer-backdrop{position:fixed;inset:0;z-index:40;display:flex;justify-content:flex-end;background:rgba(15,23,42,.36)}
.pg-drawer{box-sizing:border-box;width:min(640px,100vw);height:100%;overflow:auto;background:var(--pg-base);color:var(--pg-text);box-shadow:-12px 0 30px rgba(15,23,42,.18)}
.pg-solution-actions{display:flex;flex-wrap:wrap;gap:8px;align-items:center}
.pg-solution-drawer{width:min(520px,100vw);box-sizing:border-box;overflow:auto;padding-top:var(--dsh-frame-top-clearance, 0px)}
.pg-solution-drawer>header{display:flex;justify-content:space-between;gap:12px;align-items:center;padding:16px 20px 14px;border-bottom:1px solid var(--pg-line)}
.pg-solution-drawer h2{min-width:0;overflow-wrap:anywhere;font-size:16px;line-height:1.4;font-weight:600;margin:0}
.pg-drawer-icon-close{display:inline-grid;place-items:center;flex:none;width:28px;height:28px;padding:0;border:0;border-radius:var(--pg-r6);background:transparent;color:var(--pg-muted);cursor:pointer}
.pg-drawer-icon-close:hover{background:var(--pg-hover);color:var(--pg-text)}
.pg-drawer-icon-close:focus-visible{outline:2px solid var(--pg-accent);outline-offset:2px}
.pg-solution-body{display:grid;gap:14px;padding:16px 20px 20px}
.pg-solution-body>p{margin:0;font-size:12.5px;line-height:1.55;color:var(--pg-muted)}
.pg-solution-target{display:flex;align-items:center;justify-content:space-between;gap:12px;font-size:12.5px;color:var(--pg-muted)}
.pg-solution-target>strong{color:var(--pg-text);font-weight:500;overflow-wrap:anywhere;text-align:end}
.pg-solution-select{flex:1;min-width:0;height:32px;padding:0 10px;border:1px solid var(--pg-control-line);border-radius:var(--pg-r6);background:var(--pg-control);color:var(--pg-text);font-family:inherit;font-size:12.5px;line-height:1.2}
.pg-solution-select:focus-visible{outline:2px solid var(--pg-accent);outline-offset:2px}
.pg-solution-bridge{display:grid;gap:8px;padding:12px 14px;border:1px solid var(--pg-line);border-radius:var(--pg-r8);background:var(--pg-inset)}
.pg-solution-bridge>p{margin:0;color:var(--pg-muted);font-size:12.5px;line-height:1.55}
.pg-solution-bridge ul{display:grid;gap:6px;margin:0;padding:0;list-style:none}
.pg-solution-bridge li{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px;padding:8px 10px;border:1px solid var(--pg-control-line);border-radius:var(--pg-r6);background:var(--pg-panel)}
.pg-solution-bridge li strong{font-size:12.5px;font-weight:600;overflow-wrap:anywhere}
.pg-solution-bridge li .pg-button{min-height:28px;padding:3px 10px;font-size:12px}
.pg-solution-drawer .pg-actions{display:flex;flex-wrap:wrap;align-items:center;gap:8px}
.pg-solution-fallback{display:flex;flex-wrap:wrap;align-items:center;gap:8px}
.pg-author-beta{font-size:10px;margin-inline-start:5px;color:var(--pg-muted);font-weight:400}
`;

function closeIcon() {
  return h('svg', { width: 14, height: 14, viewBox: '0 0 14 14', fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round', 'aria-hidden': true },
    h('path', { d: 'M3.5 3.5l7 7M10.5 3.5l-7 7' }));
}

function shortSessionId(sessionId) {
  return typeof sessionId === 'string' && sessionId.length > 16 ? sessionId.slice(0, 16) : sessionId;
}

function targetOptionLabel(task, multiple) {
  if (task.isController) {
    return multiple
      ? msg('当前工作区主控（推荐）', 'Active workspace controller (recommended)')
      : msg('当前工作区主控', 'Active workspace controller');
  }
  const title = task.title || task.sessionId;
  return multiple
    ? msg(`独立对话 · ${title} (${shortSessionId(task.sessionId)})`, `Standalone chat · ${title} (${shortSessionId(task.sessionId)})`)
    : title;
}

function ChosenSolution({ task, challenge, mode, scopeInput, solutionPicker, account, platformBase, useSessionAccess,
  run, submissionChanges, refreshProjections, t, openTask, onReturnToChat, onDismiss, controllerId, useSessions, archivedSessionIds, onRefreshSolutions }) {
  const access = useSessionAccess(task.sessionId, 'commands/execute');
  const catalog = useSessions?.((value) => value);
  const session = catalog?.byId?.[task.sessionId];
  const projection = catalog?.projectionsBySession?.[task.sessionId];
  const projectionScope = useRequestScope([task.sessionId, scopeInput.workspaceId, scopeInput.baseUrl,
    scopeInput.challengeId, account, useSessions, refreshProjections]);
  const [projectionResult, setProjectionResult] = React.useState(null);
  const refreshed = !useSessions || projectionResult?.scope === projectionScope && projectionResult.ok;
  React.useEffect(() => {
    if (!useSessions) return;
    const read = projectionScope.begin('refresh');
    if (!read) return;
    Promise.resolve().then(() => refreshProjections(task.sessionId)).then(() => {
      if (read.isCurrent()) setProjectionResult({ scope: projectionScope, ok: true });
    }).catch(() => {
      if (read.isCurrent()) setProjectionResult({ scope: projectionScope, ok: false });
    }).finally(read.finish);
    return () => read.finish();
  }, [projectionScope]);
  const cachedValues = projection?.state === 'ready' ? projection.values : session?.projectionValues;
  const values = refreshed ? cachedValues : undefined;
  const cwd = values?.workingDirectory ?? session?.cwd ?? task.cwd;
  const challengeTitle = msg(challenge?.titleZh || challenge?.title, challenge?.title || challenge?.titleZh) || scopeInput.challengeId;
  const rawState = values?.playgroundTask ?? task.state;
  const state = task.isController
    ? {
      ...challengeViewState(rawState, scopeInput.challengeId),
      task: { challengeId: scopeInput.challengeId, title: challengeTitle, baseUrl: scopeInput.baseUrl, mode: 'participate', cwd },
    }
    : rawState;
  const eligible = task.isController
    ? !archivedSessionIds?.includes(task.sessionId)
      && (!useSessions || projection?.state === 'ready')
      && (!values || (Boolean(values.playgroundController) && !values.playgroundTask?.task))
      && (!session?.workspaceId || session.workspaceId === scopeInput.workspaceId)
    : !archivedSessionIds?.includes(task.sessionId) && !values?.playgroundController
      && (!useSessions || projection?.state === 'ready')
      && (!values || Boolean(values.playgroundTask?.task))
      && state?.task?.mode !== 'author' && String(state?.task?.challengeId) === scopeInput.challengeId
      && webRootOf(state?.task?.baseUrl) === webRootOf(scopeInput.baseUrl)
      && (!session?.workspaceId || session.workspaceId === scopeInput.workspaceId)
      && (!session?.parentId || session.parentId === task.address?.parentSessionId);
  const allowed = access && eligible && Boolean(refreshed);
  const scope = useRequestScope([task.sessionId, scopeInput.workspaceId, scopeInput.baseUrl, scopeInput.challengeId, account, mode, allowed, cwd]);
  const previewScope = useRequestScope([task.sessionId, scopeInput.workspaceId, scopeInput.baseUrl, scopeInput.challengeId, account, mode, allowed, cwd, solutionPicker]);
  const [previewState, setPreviewState] = React.useState(null);
  React.useEffect(() => {
    if (mode !== 'submit' || !allowed) return;
    const read = previewScope.begin('preview');
    if (!read) return;
    setPreviewState({ scope: previewScope, status: 'loading' });
    Promise.resolve().then(() => solutionPicker({
      ...scopeInput,
      action: 'submission',
      sessionId: task.sessionId,
      submission: { action: 'preview', sessionId: task.sessionId, ...(task.isController ? { challengeId: scopeInput.challengeId } : {}) },
    }, read.signal)).then((reply) => {
      if (!read.isCurrent()) return;
      setPreviewState(reply?.ok && reply.preview
        ? { scope: previewScope, status: 'ready', data: reply.preview }
        : { scope: previewScope, status: 'error' });
    }).catch(() => {
      if (read.isCurrent()) setPreviewState({ scope: previewScope, status: 'error' });
    }).finally(read.finish);
    return () => read.finish();
  }, [previewScope]);
  const [result, setResult] = React.useState(null);
  const [openError, setOpenError] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const requestId = React.useRef(null);
  const submission = React.useMemo(() => (input) => {
    if (!allowed || !scope.isCurrent()) return Promise.resolve({ ok: false, error: { message: msg('任务范围已改变，请重新选择。', 'The task scope changed. Select it again.') } });
    return solutionPicker({ ...scopeInput, action: 'submission', sessionId: task.sessionId,
      submission: { ...input, ...(task.isController ? { challengeId: scopeInput.challengeId } : {}) } });
  }, [solutionPicker, scope, task.sessionId, task.isController, scopeInput.challengeId]);
  const open = async () => {
    if (!eligible || !scope.isCurrent()) return;
    setOpenError('');
    if (task.isController && (!controllerId || task.sessionId === controllerId) && typeof onReturnToChat === 'function') {
      onDismiss?.();
      onReturnToChat();
      return;
    }
    try {
      await openTask(task.address || task.sessionId);
      if (scope.isCurrent()) onDismiss?.();
    } catch {
      if (scope.isCurrent()) setOpenError(msg('无法打开任务对话，请重试。', 'Could not open the task chat. Try again.'));
    }
  };
  const preflight = async () => {
    if (!allowed || !scope.isCurrent() || scope.pending('preflight') || result?.status === 'dispatched') return;
    const operation = scope.begin('preflight');
    if (!operation) return;
    requestId.current ??= globalThis.crypto.randomUUID();
    setBusy(true);
    try {
      const reply = await solutionPicker({ ...scopeInput, action: 'preflight', sessionId: task.sessionId,
        requestId: requestId.current }, operation.signal);
      if (operation.isCurrent()) {
        if (reply.ok === false) requestId.current = null;
        setResult(reply);
        if (reply?.ok !== false && reply?.status === 'dispatched') void open();
      }
    } catch {
      if (operation.isCurrent()) setResult({ status: 'unknown' });
    } finally {
      if (operation.isCurrent()) setBusy(false);
      operation.finish();
    }
  };
  if (!refreshed) return h('div', { className: 'pg-solution-fallback' },
    h('p', { role: projectionResult?.scope === projectionScope ? 'alert' : 'status' },
      projectionResult?.scope === projectionScope
        ? msg('无法刷新任务状态，请重试。', 'Could not refresh task state. Try again.')
        : msg('正在刷新任务状态…', 'Refreshing task state…')),
    projectionResult?.scope === projectionScope && onRefreshSolutions
      ? h('button', { type: 'button', className: 'pg-button', onClick: onRefreshSolutions }, msg('重试', 'Retry')) : null);
  if (!eligible) return h('div', { className: 'pg-solution-fallback' },
    h('p', { role: 'alert' }, msg('所选任务已变化，请重新读取方案。', 'The selected task changed. Reload solutions and try again.')),
    onRefreshSolutions
      ? h('button', { type: 'button', className: 'pg-button', onClick: onRefreshSolutions }, msg('重新读取', 'Reload')) : null);
  const preflightDisabled = !allowed || busy || result?.status === 'dispatched' || result?.status === 'unknown';
  const preflightStatus = result ? h('p', { role: result.ok === false ? 'alert' : 'status' }, result.status === 'dispatched'
    ? (task.isController
      ? msg('已派发官方预检，请在主控对话查看校验报告。', 'Official validation dispatched. Read the report in the controller chat.')
      : msg('已派发官方预检，请在任务对话查看校验报告。', 'Official validation dispatched. Read the report in the task chat.'))
    : result.status === 'unknown'
      ? (task.isController
        ? msg('派发结果未知，请先查看主控对话。', 'Delivery is uncertain. Check the controller chat first.')
        : msg('派发结果未知，请先查看任务对话。', 'Delivery is uncertain. Check the task chat first.'))
      : result.error?.message || msg('无法派发，请重试。', 'Dispatch failed. Try again.')) : null;
  const openButton = h('button', { type: 'button', className: 'pg-button', onClick: open },
    task.isController ? msg('打开主控对话', 'Open controller chat') : msg('打开任务对话', 'Open task chat'));
  const preflightOption = h('button', {
    type: 'button',
    className: 'pg-button',
    'data-action': 'preflight',
    disabled: preflightDisabled,
    onClick: preflight,
  }, busy ? msg('正在派发预检…', 'Dispatching validation…') : msg('仅运行官方预检（不提交）', 'Run official validation only (no submit)'));
  const quotaPreview = allowed ? (previewState?.scope === previewScope ? previewState : { status: 'loading' }) : undefined;
  return h('section', { 'aria-label': msg('所选方案', 'Selected solution') },
    mode === 'submit' ? h(React.Fragment, null,
      h(TaskWorkflow, {
        sessionId: task.sessionId, state, cwd, workspaceId: task.workspaceId,
        expectedWorkspaceId: scopeInput.workspaceId, account, platformBase, running: session?.running ?? task.running,
        allowed, run, submission, submissionChanges, refreshProjections, t, activeView: true,
        controllerMode: Boolean(task.isController),
        compactSubmit: true,
        quotaPreview,
        onDispatched: () => { void open(); },
      }, openButton, preflightOption),
      preflightStatus) : h(React.Fragment, null,
      h('h3', null, task.isController ? msg('当前工作区主控', 'Active workspace controller') : (task.title || task.sessionId)),
      h('p', { className: 'pg-path pg-note' }, cwd),
      h('p', null, task.isController
        ? msg('交由当前主控安排本题官方 CLI/API 校验（如 trace validate），优先委派给子智能体并在主控汇报结果；不会自动提交或消耗名额。',
          'Ask the active controller to run official CLI/API validation (such as trace validate), delegating to a subagent when available and reporting back without submitting or consuming quota.')
        : msg('请此任务 Agent 按题面运行官方 CLI/API 校验，例如 trace validate，并在原会话报告结果。材料读取沿用已有授权；若校验会产生平台写入或消耗次数，先等待用户另行确认。',
          'Ask this task Agent to run official CLI/API validation, such as trace validate, according to the statement and report in its existing chat. Material access follows existing grants. Validation that writes to the platform or consumes quota requires a separate user confirmation.')),
      h('div', { className: 'pg-actions' },
        h('button', { type: 'button', className: 'pg-button', disabled: preflightDisabled,
          onClick: preflight }, busy ? msg('正在派发…', 'Dispatching…') : msg('派发官方预检', 'Dispatch official validation')),
        openButton),
      preflightStatus),
    openError ? h('p', { role: 'alert' }, openError) : null);
}

export function SolutionPickerDrawer({ challenge, workspaceId, baseUrl, mode, solutionPicker, close, focusFallback, requestTask, controllerTasks, openControllerTask, ...props }) {
  const focus = useDrawerFocus(focusFallback);
  const scope = useRequestScope([workspaceId, baseUrl, String(challenge.id), props.account, mode, solutionPicker, props.controllerId]);
  const targetSelectId = React.useId();
  const [snapshot, setSnapshot] = React.useState(null);
  const [picked, setPicked] = React.useState('');
  const [retry, setRetry] = React.useState(0);
  const [bridgeError, setBridgeError] = React.useState('');
  const dismiss = () => { scope.close(); focus.restore(); close(); };
  focus.dismiss = dismiss;
  const input = { workspaceId, baseUrl, challengeId: String(challenge.id), ...(props.controllerId ? { preferredControllerId: props.controllerId } : {}) };
  const reloadSolutions = () => { setSnapshot(null); setPicked(''); setRetry((count) => count + 1); };
  React.useEffect(() => {
    setBridgeError('');
    const request = scope.begin('list');
    if (!request) return;
    Promise.resolve().then(() => solutionPicker({ ...input, action: 'list' }, request.signal))
      .then((value) => { if (request.isCurrent()) setSnapshot({ scope, value }); })
      .catch(() => { if (request.isCurrent()) setSnapshot({ scope, value: { ok: false } }); })
      .finally(request.finish);
    return () => request.finish();
  }, [scope, retry]);
  const value = snapshot?.scope === scope ? snapshot.value : undefined;
  const tasks = value?.ok ? value.tasks || [] : [];
  const defaultController = tasks.find((task) => task.isController);
  const selected = tasks.find((task) => task.sessionId === picked) ?? (!picked ? (defaultController ?? tasks[0]) : undefined);
  const unboundTasks = (controllerTasks || []).filter((item) => item && item.mode !== 'external');
  const challengeTitle = msg(challenge.titleZh || challenge.title, challenge.title || challenge.titleZh) || challenge.id;
  const openBridgeTask = async (item) => {
    if (!openControllerTask || !scope.isCurrent()) return;
    setBridgeError('');
    try {
      await openControllerTask(item);
      if (scope.isCurrent()) dismiss();
    } catch {
      if (scope.isCurrent()) setBridgeError(msg('无法打开子智能体对话，请重试。', 'Could not open the subagent chat. Try again.'));
    }
  };
  const showFallbackActions = Boolean(value && (!value.ok || !tasks.length));
  return h('div', { className: 'pg-drawer-backdrop', 'data-drawer': 'solution-picker', onMouseDown: dismiss },
    h('aside', { className: 'pg-drawer pg-solution-drawer', role: 'dialog', 'aria-modal': true,
      'aria-label': mode === 'submit' ? msg('确认提交', 'Confirm submission') : msg('选择参赛方案', 'Choose a solution'),
      ref: (node) => { focus.dialog = node; }, onMouseDown: (event) => event.stopPropagation() },
      h('style', null, pickerCss),
      h('header', null,
        h('h2', { tabIndex: -1, ref: (node) => { focus.title = node; } },
          mode === 'submit' ? msg(`提交 · ${challengeTitle}`, `Submit · ${challengeTitle}`) : challengeTitle),
        h('button', { className: 'pg-drawer-icon-close', type: 'button', 'aria-label': msg('关闭', 'Close'), onClick: dismiss },
          closeIcon())),
      h('div', { className: 'pg-solution-body' },
        !value ? h('p', { role: 'status' }, msg('正在读取执行对象…', 'Loading submission target…')) : null,
        value?.ok === false ? h('p', { role: 'alert' }, msg('无法读取方案，请重试。', 'Could not load solutions. Try again.')) : null,
        value?.ok && !tasks.length && !unboundTasks.length
          ? h('p', null, msg('此工作区还没有可用的主控或参赛对话。', 'This workspace has no available controller or task chat yet.')) : null,
        value?.ok && !tasks.length && unboundTasks.length ? h('section', { className: 'pg-solution-bridge', 'aria-label': msg('主控既有子任务', 'Existing controller subagent tasks') },
          h('p', null, msg(`主控已有 ${unboundTasks.length} 个此赛题子任务。你可以在主控对话或打开下方子对话后直接发消息要求提交，或新建一个独立参赛任务。`,
            `The controller already has ${unboundTasks.length} subagent task${unboundTasks.length === 1 ? '' : 's'} for this challenge. Ask the controller or open a subagent chat below to submit by message, or start a standalone participation task.`)),
          h('ul', null, unboundTasks.map((item) => h('li', { key: item.childId },
            h('strong', null, item.label || item.childId),
            openControllerTask && (item.mode === 'continuable' || item.mode === 'one-shot')
              ? h('button', { type: 'button', className: 'pg-button', onClick: () => openBridgeTask(item) }, msg('打开子对话', 'Open subagent chat')) : null))),
          bridgeError ? h('p', { className: 'pg-error', role: 'alert' }, bridgeError) : null) : null,
        value?.external?.length ? h('p', { className: 'pg-note' },
          msg('external 模式的 Codex 子任务没有可继续的 DSH 会话。请选择当前主控或下方参赛任务。',
            'External Codex children have no continuable DSH session. Choose the active controller or an eligible task below.')) : null,
        tasks.length === 1 && selected ? h('div', { className: 'pg-solution-target' },
          h('span', null, msg('执行对象', 'Target')),
          h('strong', null, targetOptionLabel(selected, false))) : null,
        tasks.length > 1 ? h('div', { className: 'pg-solution-target' },
          h('label', { htmlFor: targetSelectId }, msg('执行对象', 'Target')),
          h('select', {
            id: targetSelectId,
            className: 'pg-solution-select',
            value: selected?.sessionId || '',
            onChange: (event) => setPicked(event.target.value),
          }, tasks.map((task) => h('option', { key: task.sessionId, value: task.sessionId },
            targetOptionLabel(task, true))))) : null,
        selected ? h(ChosenSolution, { key: JSON.stringify([workspaceId, baseUrl, challenge.id, selected.sessionId, mode, props.account]),
          ...props, challenge, task: selected, mode, scopeInput: input, solutionPicker, platformBase: baseUrl,
          onDismiss: dismiss, onRefreshSolutions: reloadSolutions }) : null,
        showFallbackActions ? h('div', { className: 'pg-solution-fallback' },
          value?.ok === false
            ? h('button', { className: 'pg-button', type: 'button', onClick: reloadSolutions }, msg('重试', 'Retry'))
            : null,
          requestTask ? h('button', {
            className: 'pg-button',
            type: 'button',
            disabled: value?.error?.code === 'scope_changed',
            onClick: () => {
              if (!scope.isCurrent() || value?.error?.code === 'scope_changed') return;
              dismiss();
              requestTask({ id: String(challenge.id), title: challenge.title, mode: 'participate', workspaceId,
                sessionId: props.controllerId, baseUrl });
            },
          }, msg('新建参赛任务', 'Start participation task')) : null) : null)));
}

// Both war-room views mount this bar in their active challenge header.
export function ChallengeActionBar({ challenge, workspaceId, baseUrl, requestTask, active = true, ...props }) {
  const [drawer, setDrawer] = React.useState(null);
  const identity = JSON.stringify([workspaceId, baseUrl, challenge?.id, props.account]);
  const current = active && drawer?.identity === identity ? drawer.mode : null;
  React.useEffect(() => { setDrawer(null); }, [identity, active]);
  const statementQuery = React.useMemo(() => (input, signal) => props.query({ ...input, baseUrl }, signal), [props.query, baseUrl]);
  if (!challenge?.id) return null;
  const open = (mode) => setDrawer({ identity, mode });
  return h(React.Fragment, null,
    h('style', null, pickerCss),
    h('div', { className: 'pg-solution-actions', 'aria-label': msg('赛题操作', 'Challenge actions') },
      h('button', { type: 'button', className: 'pg-button', onClick: () => open('statement') }, msg('题面与规则', 'Statement and rules')),
      h('button', { type: 'button', className: 'pg-button pg-primary', disabled: !workspaceId || !props.solutionPicker, onClick: () => open('submit') }, msg('请求提交', 'Request submission'))),
    current === 'statement' ? h(ChallengeDetailDrawer, { key: identity, ...props, challenge, baseUrl, initialTab: 'statement',
      query: statementQuery,
      onRequestSubmit: () => open('submit'), requestSubmitDisabled: !workspaceId || !props.solutionPicker,
      close: () => setDrawer(null) }) : current ? h(SolutionPickerDrawer, { key: identity + current, ...props, challenge,
      workspaceId, baseUrl, requestTask, mode: current, close: () => setDrawer(null) }) : null);
}
