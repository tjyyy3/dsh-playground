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
.pg-solution-drawer{width:min(640px,100vw);box-sizing:border-box;overflow:auto;padding:calc(var(--dsh-frame-top-clearance, 0px) + 20px) 20px 20px}
.pg-solution-drawer header{display:flex;justify-content:space-between;gap:16px;align-items:start}
.pg-solution-drawer h2{min-width:0;overflow-wrap:anywhere;font-size:18px;line-height:1.4;font-weight:600;margin:0}
.pg-solution-drawer header>.pg-button{flex:none;white-space:nowrap}
.pg-solution-list{display:grid;gap:8px;padding:0;list-style:none}
.pg-solution-list button{display:flex;flex-direction:column;align-items:stretch;gap:6px;width:100%;padding:14px 16px;border:1px solid var(--pg-control-line);border-radius:var(--pg-r8);background:var(--pg-panel);text-align:start;white-space:normal;overflow-wrap:anywhere}
.pg-solution-list button:hover{background:var(--pg-hover)}
.pg-solution-list button[aria-pressed=true]{border-color:var(--pg-accent);background:var(--pg-accent-soft)}
.pg-solution-list strong{font-size:13.5px;font-weight:600}
.pg-solution-list small{display:block;color:var(--pg-muted);font:11px/1.5 var(--pg-font-mono)}
.pg-solution-bridge{display:grid;gap:8px;margin:10px 0 14px;padding:12px 14px;border:1px solid var(--pg-line);border-radius:var(--pg-r8);background:var(--pg-inset)}
.pg-solution-bridge>p{margin:0;color:var(--pg-muted);font-size:12.5px;line-height:1.55}
.pg-solution-bridge ul{display:grid;gap:6px;margin:0;padding:0;list-style:none}
.pg-solution-bridge li{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px;padding:8px 10px;border:1px solid var(--pg-control-line);border-radius:var(--pg-r6);background:var(--pg-panel)}
.pg-solution-bridge li strong{font-size:12.5px;font-weight:600;overflow-wrap:anywhere}
.pg-solution-bridge li .pg-button{min-height:28px;padding:3px 10px;font-size:12px}
.pg-solution-drawer .pg-actions{display:flex;flex-wrap:wrap;align-items:center;gap:8px}
.pg-solution-drawer .pg-workflow{margin-top:12px}
.pg-solution-tertiary{margin-inline-start:auto;padding:4px 2px;border:0;background:transparent;color:var(--pg-muted);font-family:inherit;font-size:12px;line-height:1.4;text-decoration:underline;text-underline-offset:3px;cursor:pointer}
.pg-solution-tertiary:hover:not(:disabled){color:var(--pg-text)}
.pg-solution-tertiary:disabled{color:var(--pg-label);text-decoration:none;cursor:default}
.pg-solution-drawer-footer{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:12px;margin-top:18px;padding-top:12px;border-top:1px solid var(--pg-line)}
.pg-solution-footer-link{padding:5px 8px;border:0;border-radius:var(--pg-r6);background:transparent;color:var(--pg-muted);font-family:inherit;font-size:12.5px;line-height:1.3;cursor:pointer}
.pg-solution-footer-link:hover:not(:disabled){background:var(--pg-hover);color:var(--pg-text)}
.pg-solution-footer-link:disabled{color:var(--pg-label);cursor:default}
.pg-author-beta{font-size:10px;margin-inline-start:5px;color:var(--pg-muted);font-weight:400}
`;

function ChosenSolution({ task, challenge, mode, scopeInput, solutionPicker, account, platformBase, useSessionAccess,
  run, submissionChanges, refreshProjections, t, openTask, useSessions, archivedSessionIds }) {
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
  const [result, setResult] = React.useState(null);
  const [openError, setOpenError] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const requestId = React.useRef(null);
  const submission = React.useMemo(() => (input) => {
    if (!allowed || !scope.isCurrent()) return Promise.resolve({ ok: false, error: { message: msg('任务范围已改变，请重新选择。', 'The task scope changed. Select it again.') } });
    return solutionPicker({ ...scopeInput, action: 'submission', sessionId: task.sessionId,
      submission: { ...input, ...(task.isController ? { challengeId: scopeInput.challengeId } : {}) } });
  }, [solutionPicker, scope, task.sessionId, task.isController, scopeInput.challengeId]);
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
      }
    } catch {
      if (operation.isCurrent()) setResult({ status: 'unknown' });
    } finally {
      if (operation.isCurrent()) setBusy(false);
      operation.finish();
    }
  };
  const open = async () => {
    if (!eligible || !scope.isCurrent()) return;
    setOpenError('');
    try { await openTask(task.address || task.sessionId); }
    catch { if (scope.isCurrent()) setOpenError(msg('无法打开任务对话，请重试。', 'Could not open the task chat. Try again.')); }
  };
  if (!refreshed) return h('p', { role: projectionResult?.scope === projectionScope ? 'alert' : 'status' },
    projectionResult?.scope === projectionScope
      ? msg('无法刷新任务状态，请刷新方案后重试。', 'Could not refresh task state. Refresh solutions and try again.')
      : msg('正在刷新任务状态…', 'Refreshing task state…'));
  if (!eligible) return h('p', { role: 'alert' }, msg('所选任务已变化，请刷新方案后重新选择。', 'The selected task changed. Refresh solutions and select it again.'));
  const preflightDisabled = !allowed || busy || result?.status === 'dispatched' || result?.status === 'unknown';
  const preflightStatus = result ? h('p', { role: result.ok === false ? 'alert' : 'status' }, result.status === 'dispatched'
    ? (task.isController
      ? msg('已派发，请在主控对话查看校验报告。', 'Dispatched. Read the validation report in the controller chat.')
      : msg('已派发，请在任务对话查看校验报告。', 'Dispatched. Read the validation report in the task chat.'))
    : result.status === 'unknown'
      ? (task.isController
        ? msg('派发结果未知，请先查看主控对话。', 'Delivery is uncertain. Check the controller chat first.')
        : msg('派发结果未知，请先查看任务对话。', 'Delivery is uncertain. Check the task chat first.'))
      : result.error?.message || msg('无法派发，请刷新并重新选择任务。', 'Dispatch failed. Refresh and select the task again.')) : null;
  const openButton = h('button', { type: 'button', className: 'pg-button', onClick: open },
    task.isController ? msg('打开主控对话', 'Open controller chat') : msg('打开任务对话', 'Open task chat'));
  return h('section', { 'aria-label': msg('所选方案', 'Selected solution') },
    mode === 'submit' ? h(React.Fragment, null,
      h(TaskWorkflow, {
        sessionId: task.sessionId, state, cwd, workspaceId: task.workspaceId,
        expectedWorkspaceId: scopeInput.workspaceId, account, platformBase, running: session?.running ?? task.running,
        allowed, run, submission, submissionChanges, refreshProjections, t, activeView: true,
        controllerMode: Boolean(task.isController),
        compactHeader: true,
      },
      openButton,
      h('button', {
        type: 'button',
        className: 'pg-solution-tertiary',
        'data-action': 'preflight',
        disabled: preflightDisabled,
        onClick: preflight,
      }, busy ? msg('正在派发预检…', 'Dispatching validation…') : msg('仅运行官方预检（不提交）', 'Run official validation only (no submit)'))),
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
  const [snapshot, setSnapshot] = React.useState(null);
  const [picked, setPicked] = React.useState('');
  const [retry, setRetry] = React.useState(0);
  const [bridgeError, setBridgeError] = React.useState('');
  const dismiss = () => { scope.close(); focus.restore(); close(); };
  focus.dismiss = dismiss;
  const input = { workspaceId, baseUrl, challengeId: String(challenge.id), ...(props.controllerId ? { preferredControllerId: props.controllerId } : {}) };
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
  const selected = tasks.find((task) => task.sessionId === picked) ?? (!picked ? defaultController : undefined);
  const unboundTasks = (controllerTasks || []).filter((item) => item && item.mode !== 'external');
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
  return h('div', { className: 'pg-drawer-backdrop', 'data-drawer': 'solution-picker', onMouseDown: dismiss },
    h('aside', { className: 'pg-drawer pg-solution-drawer', role: 'dialog', 'aria-modal': true,
      'aria-label': msg('选择参赛方案', 'Choose a solution'), ref: (node) => { focus.dialog = node; }, onMouseDown: (event) => event.stopPropagation() },
      h('style', null, pickerCss),
      h('header', null, h('h2', { tabIndex: -1, ref: (node) => { focus.title = node; } },
        msg(challenge.titleZh || challenge.title, challenge.title || challenge.titleZh) || challenge.id),
      h('button', { className: 'pg-button', type: 'button', 'aria-label': msg('关闭', 'Close'), onClick: dismiss },
        h('span', { 'aria-hidden': true }, '× '), msg('关闭', 'Close'))),
      h('p', null, defaultController
        ? msg('默认交由当前工作区主控统筹预检或提交，也可选择下方既有独立参赛对话。', 'By default, route validation or submission through the active workspace controller, or choose a legacy task chat below.')
        : msg('选择本工作区中可继续的对话，或先在工作区新建主控对话。', 'Choose an eligible chat in this workspace, or create a workspace controller first.')),
      !value ? h('p', { role: 'status' }, msg('正在读取方案…', 'Loading solutions…')) : null,
      value?.ok === false ? h('p', { role: 'alert' }, msg('无法读取方案，请重试。', 'Could not load solutions. Try again.')) : null,
      value?.ok && !tasks.length && !unboundTasks.length
        ? h('p', null, msg('此工作区还没有可用的主控或参赛对话。', 'This workspace has no available controller or task chat yet.')) : null,
      value?.ok && !tasks.length && unboundTasks.length ? h('section', { className: 'pg-solution-bridge', 'aria-label': msg('主控既有子任务', 'Existing controller subagent tasks') },
        h('p', null, msg(`主控已有 ${unboundTasks.length} 个此赛题子任务。当前面板暂不支持直接点按钮提交主控子任务；你可以在主控对话或打开下方子对话后直接发消息要求提交，或新建一个独立参赛任务。`,
          `The controller already has ${unboundTasks.length} subagent task${unboundTasks.length === 1 ? '' : 's'} for this challenge. Direct button submission for controller subagents is not yet supported here; ask the controller or open a subagent chat below to submit by message, or start a standalone participation task.`)),
        h('ul', null, unboundTasks.map((item) => h('li', { key: item.childId },
          h('strong', null, item.label || item.childId),
          openControllerTask && (item.mode === 'continuable' || item.mode === 'one-shot')
            ? h('button', { type: 'button', className: 'pg-button', onClick: () => openBridgeTask(item) }, msg('打开子对话', 'Open subagent chat')) : null))),
        bridgeError ? h('p', { className: 'pg-error', role: 'alert' }, bridgeError) : null) : null,
      value?.external?.length ? h('p', { className: 'pg-note' },
        msg('external 模式的 Codex 子任务没有可继续的 DSH 会话。请选择当前主控或下方参赛任务。',
          'External Codex children have no continuable DSH session. Choose the active controller or an eligible task below.')) : null,
      h('ul', { className: 'pg-solution-list' }, tasks.map((task) => h('li', { key: task.sessionId },
        h('button', { type: 'button', className: 'pg-button', 'aria-pressed': selected?.sessionId === task.sessionId,
          onClick: () => setPicked(task.sessionId) },
        h('strong', null, task.isController
          ? msg('当前工作区主控（推荐）', 'Active workspace controller (recommended)')
          : (task.title || task.sessionId)),
        h('small', null, task.isController
          ? msg(`自动安排子对话或本地执行 · ${task.sessionId}`, `Delegates to subagent or runs locally · ${task.sessionId}`)
          : task.sessionId))))),
      selected ? h(ChosenSolution, { key: JSON.stringify([workspaceId, baseUrl, challenge.id, selected.sessionId, mode, props.account]),
        ...props, challenge, task: selected, mode, scopeInput: input, solutionPicker, platformBase: baseUrl }) : null,
      h('footer', { className: 'pg-solution-drawer-footer' },
        h('button', { className: 'pg-solution-footer-link', type: 'button', onClick: () => { setSnapshot(null); setPicked(''); setRetry(retry + 1); } }, msg('刷新方案', 'Refresh solutions')),
        requestTask ? h('button', { className: 'pg-solution-footer-link', type: 'button', disabled: value?.error?.code === 'scope_changed', onClick: () => {
          if (!scope.isCurrent() || value?.error?.code === 'scope_changed') return;
          dismiss();
          requestTask({ id: String(challenge.id), title: challenge.title, mode: 'participate', workspaceId,
            sessionId: props.controllerId, baseUrl });
        } }, msg('新建参赛任务…', 'Start participation task…')) : null)));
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
