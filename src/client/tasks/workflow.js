import { msg } from '../shared/preferences.js';
import { webRootOf } from '../shared/display.js';
import * as React from 'react';
import { h } from '../shared/react.js';
import { useDisplayedDiagnostic } from '../settings/diagnostics.js';
import { useRequestScope } from '../shared/request-scope.js';
import { receiptProgress, submissionCountsLine, submissionLimitsOf, withLatestAttempt } from './attempts.js';
import { css } from '../shared/styles.js';
import { needsQuotaDecision } from './submit-evidence.js';
import { PlaygroundToolCard } from '../cards/tool.js';

const noSubscription = () => () => {};
const submissionVersion = (request) => JSON.stringify([request?.requestId, request?.status]);
const activeSubmissionStatuses = ['dispatching', 'dispatched', 'created', 'unknown'];
const cancellableStatuses = ['awaiting_user', ...activeSubmissionStatuses];
const materialReferenceKeys = ['outputs_path', 'bundle_path', 'trace_path', 'manifest_path'];

function savedMaterialReferences(materials) {
  if (!materials || typeof materials !== 'object' || Array.isArray(materials)) return;
  const entries = Object.entries(materials);
  if (entries.some(([key, path]) => !materialReferenceKeys.includes(key) || typeof path !== 'string'
    || !path.trim() || path.length > 32768 || /[\p{Cc}\p{Bidi_Control}\u2028\u2029]/u.test(path))) return;
  return Object.fromEntries(entries);
}

function submissionBelongsTo(request, account, platform, workspaceId) {
  return request?.expectedAccount?.id != null && account != null
    && String(request.expectedAccount.id) === String(account)
    && (!request.workspaceId || request.workspaceId === workspaceId)
    && (!request.baseUrl || webRootOf(request.baseUrl) === platform);
}

function MaterialPermissions({ sessionId, request, materials, resume, disabled, inline, owner, activeView, materialChanges, railTitle, reportAttention, controllerDetail, expanded }) {
  const revision = React.useSyncExternalStore(materialChanges?.subscribe ?? noSubscription,
    () => materialChanges?.revision(sessionId) ?? 0);
  const rail = railTitle !== undefined || (controllerDetail && !expanded);
  const scope = useRequestScope([sessionId, rail ? undefined : request?.requestId, rail ? undefined : request?.operation, materials, owner]);
  const [status, setStatus] = React.useState({});
  const latestRevision = () => materialChanges?.revision(sessionId) ?? 0;
  const { snapshot, error, explicitError } = status.scope === scope && (rail || status.revision === revision) ? status : {};
  const hasRequests = Boolean(snapshot?.requests.length);
  const visibleError = !rail || hasRequests || explicitError ? error : undefined;
  const view = useRequestScope([scope, JSON.stringify(snapshot?.requests.map(({ requestId }) => requestId))]);
  const controls = useRequestScope([view, disabled]);
  const [selection, setSelection] = React.useState({});
  const choices = selection.scope === scope ? selection.choices : {};
  useAttentionPresence(reportAttention, hasRequests);
  const choose = (requestId, change) => {
    if (!controls.isCurrent() || disabled || scope.pending('action')) return;
    setSelection((previous) => {
      const choices = previous.scope === scope ? previous.choices : {};
      return { scope, choices: { ...choices, [requestId]: { ...choices[requestId], ...change } } };
    });
  };
  const defaults = { scope: 'operation', recursive: false };
  const [busyScope, setBusyScope] = React.useState(null);
  const busy = busyScope === scope;
  const setError = (error, at = latestRevision(), explicitError = false) => setStatus((previous) => ({
    scope, revision: at, snapshot: previous.scope === scope && (rail || previous.revision === at) ? previous.snapshot : undefined,
    error, explicitError,
  }));
  const hint = rail ? request?.requestId : undefined;
  const reading = React.useRef(null);
  const latestRead = React.useRef(null);
  const refresh = (explicit = false) => {
    if (activeView === false) return;
    const at = latestRevision();
    const currentRead = reading.current;
    if (scope.pending('status') && currentRead?.scope === scope && (rail || currentRead.at === at)) {
      currentRead.explicit ||= explicit;
      return currentRead.done;
    }
    const read = scope.begin('status');
    if (!read) return;
    const flight = { scope, at, explicit, done: undefined };
    reading.current = flight;
    const isCurrent = () => read.isCurrent() && at === latestRevision() && hint === latestRead.current?.hint;
    const run = async () => {
      try {
        const value = await materials({ action: 'status', sessionId });
        if (!isCurrent()) return;
        if (value.ok === false) throw new Error(value.error.message);
        const requests = !rail && request?.operation ? value.requests.filter((item) => item.operation !== request.operation
          || item.requestId === request.requestId) : value.requests;
        setStatus({ scope, revision: at, snapshot: { ...value, requests } });
      } catch (failure) {
        if (isCurrent()) setError(failure.message, at, flight.explicit);
      } finally {
        const finishedCurrent = read.isCurrent();
        read.finish();
        if (reading.current === flight) {
          reading.current = null;
          const latest = latestRead.current;
          if (finishedCurrent && latest?.scope === scope && (latest.hint !== hint || at !== latestRevision())) {
            await latest.refresh(flight.explicit);
          }
        }
      }
    };
    flight.done = run();
    return flight.done;
  };
  React.useLayoutEffect(() => { latestRead.current = { scope, hint, refresh }; });
  const requestHint = React.useRef(null);
  React.useEffect(() => {
    const hintChanged = requestHint.current !== hint;
    requestHint.current = hint;
    if (!snapshot || status.revision !== revision || hintChanged) void refresh();
  }, [scope, activeView, revision, hint]);

  const act = async (input) => {
    if (!controls.isCurrent() || disabled || scope.pending('action') || revision !== latestRevision()) return;
    const action = scope.begin('action');
    if (!action) return;
    const isCurrent = () => action.isCurrent() && view.isCurrent();
    // An earlier status read cannot invalidate the authorization just started on this card.
    scope.abort('status');
    setBusyScope(scope);
    setError('');
    let changed = false;
    try {
      const result = await materials({ ...input, sessionId });
      if (result.ok === false) {
        if (input.action === 'revoke' && result.error.code === 'identity_unknown') {
          materialChanges?.publish(sessionId);
          if (isCurrent()) await refresh(true);
        }
        throw new Error(result.error.message);
      }
      changed = true;
      if (railTitle && !isCurrent()) return;
      let continuation;
      if (input.action === 'authorize') {
        if (result.input?.material_request_id !== input.requestId) throw new Error(msg('材料请求已变化，请刷新权限。', 'The material request changed. Refresh access.'));
        // Resume validates the operation independently of the permission card.
        continuation = await resume(result.input, isCurrent);
      }
      if (isCurrent()) {
        materialChanges?.publish(sessionId);
        if (rail && input.requestId) setStatus((previous) => ({
          scope, revision: latestRevision(), snapshot: { ...previous.snapshot,
            requests: (previous.snapshot?.requests || []).filter(({ requestId }) => requestId !== input.requestId) },
        }));
        changed = false;
        await refresh(true);
        if (rail && action.isCurrent() && continuation?.ok === false && continuation.error) setError(continuation.error.message, latestRevision(), true);
      }
    } catch (failure) {
      if (isCurrent()) setError(failure.message, latestRevision(), true);
    } finally {
      const finishedCurrent = action.isCurrent();
      action.finish();
      if (finishedCurrent) setBusyScope(null);
      if (changed) materialChanges?.publish(sessionId);
    }
  };
  const refreshFromView = () => view.isCurrent() && !scope.pending('action') ? refresh(true) : undefined;
  const deny = (item) => h('button', { type: 'button', className: 'pg-button', disabled: disabled || busy,
    onClick: () => act({ action: 'deny', requestId: item.requestId }) }, msg('拒绝本次请求', 'Deny this request'));
  const scopeText = (item) => msg(`${item.kind === 'directory' ? `目录（${item.recursive ? '含子目录' : '仅直接文件'}）` : '文件'}：${item.path}`, `${item.kind === 'directory' ? `Directory (${item.recursive ? 'including subfolders' : 'direct files only'})` : 'File'}: ${item.path}`);
  const resumeHandoffLabel = msg('继续交接', 'Resume handoff');
  if (railTitle || controllerDetail && !expanded) {
    const cards = h(React.Fragment, null,
      ...(snapshot?.requests || []).map((item) => h('article', { key: item.requestId, className: 'pg-rail-action', 'data-kind': 'material' },
        h('h3', null, msg('材料授权', 'Material access'), railTitle ? ' · ' + railTitle : ''),
        h('p', null, item.resumable ? msg('这些材料已授权，可以继续交接。', 'These materials are approved. You can resume the handoff.') : item.operation === 'submit'
          ? msg('允许引用下列工作区外材料并继续提交请求。', 'Allow the materials outside the workspace below and continue the submission request.')
          : msg('允许记录下列工作区外材料的引用。', 'Allow the references below to materials outside the workspace.')),
        h('ul', { className: 'pg-rail-material-paths' }, item.scopes.map((entry) =>
          h('li', { key: entry.path }, scopeText(entry)))),
        h('div', { className: 'pg-actions' },
          h('button', { type: 'button', className: 'pg-button pg-primary', disabled: disabled || busy,
            onClick: () => act({ action: 'authorize', requestId: item.requestId, ...defaults }) }, item.resumable ? resumeHandoffLabel : msg('允许', 'Allow')),
          deny(item)),
        item.resumable ? null : h('p', null, msg('授权范围为所列路径，仅限本次操作。', 'Access covers the listed paths for this operation only.')))),
      visibleError ? h('p', { className: 'pg-error pg-rail-action', role: 'alert' }, visibleError,
        h('button', { type: 'button', className: 'pg-button', disabled: busy, onClick: refreshFromView }, msg('刷新权限', 'Refresh access'))) : null);
    return controllerDetail && hasRequests ? h('details', null,
      h('summary', null, msg('等你处理 · 查看材料授权', 'Needs your attention · Review material access')), cards) : cards;
  }
  if (inline) return h('aside', { className: 'pg-submit-access', 'aria-label': msg('外部材料权限', 'External material permissions') },
    h('header', null, h('h2', null, h('span', { className: 'pg-submit-lock', 'aria-hidden': true }), msg('外部材料权限', 'External material permissions')),
      snapshot?.requests.length ? h('span', { className: 'pg-submit-pending' }, msg(`${snapshot.requests.length} 待处理`, `${snapshot.requests.length} pending`)) : null),
    ...(snapshot?.requests || []).map((item) => {
      const choice = { ...defaults, ...choices[item.requestId] };
      return h('div', { key: item.requestId, className: 'pg-submit-access-card' },
      h('p', null, item.resumable ? msg('这些材料已授权，可以继续交接。', 'These materials are approved. You can resume the handoff.')
        : msg('Agent 请求引用工作区外的材料', 'The Agent requests materials outside the workspace')),
      ...item.scopes.map((entry) => h('div', { key: entry.path, className: 'pg-submit-path' },
        h('code', null, entry.path), h('small', null, entry.kind === 'directory' ? msg('目录', 'Directory') : msg('文件', 'File'), ' · ',
          item.operation === 'submit' ? msg('用途：提交材料引用', 'Purpose: submission materials') : msg('用途：记录材料引用', 'Purpose: record material references')))),
      item.resumable ? null : h('fieldset', { disabled: disabled || busy },
        h('legend', null, msg('允许范围', 'Allow access for')),
        [['operation', msg('仅本次操作允许', 'This operation only'), msg('默认 · 只用于这一次交接', 'Default · This handoff only')],
          ['task', msg('本次任务内允许', 'This task'), msg('按路径和用途限定', 'Limited to these paths and this purpose')]].map(([value, label, hint]) =>
          h('label', { key: value, className: 'pg-submit-radio', 'data-selected': value === choice.scope },
            h('input', { type: 'radio', name: `material-scope-${item.requestId}`, checked: choice.scope === value, onChange: () => choose(item.requestId, { scope: value }) }),
            h('span', null, label, h('small', null, hint)))),
        item.scopes.some((entry) => entry.kind === 'directory') ? h('label', { className: 'pg-submit-recursive' },
          h('input', { type: 'checkbox', checked: choice.recursive, onChange: (event) => choose(item.requestId, { recursive: event.target.checked }) }), msg('目录授权包含子目录', 'Include subfolders in directory access')) : null),
      h('p', null, msg('平台提交仍需单独请求。任务结束、切换工作区或宿主重启后授权失效。', 'Submitting to the platform requires a separate request. Access expires when the task ends, the workspace changes, or the host restarts.')),
      h('div', { className: 'pg-actions' },
        h('button', { type: 'button', className: 'pg-button pg-primary', disabled: disabled || busy,
          onClick: () => act({ action: 'authorize', requestId: item.requestId, ...choice }) },
        item.resumable ? resumeHandoffLabel : item.operation === 'submit' ? msg('允许引用并继续交接', 'Allow references and resume handoff') : msg('允许引用并继续记录', 'Allow references and resume recording')),
        deny(item)));
    }),
    snapshot?.grants.length ? h('section', { className: 'pg-submit-grants' },
      h('small', null, msg('本次任务已允许的范围', 'Access granted for this task')),
      ...snapshot.grants.map((entry, index) => h('div', { key: `${entry.path}:${index}`, className: 'pg-submit-path' },
        h('code', null, entry.path), h('small', null, entry.kind !== 'directory' ? msg('文件', 'File')
          : entry.recursive ? msg('目录 · 包含子目录', 'Directory · Includes subfolders') : msg('目录 · 仅直接文件', 'Directory · Direct files only')))),
      h('button', { type: 'button', className: 'pg-submit-link pg-submit-revoke', disabled: disabled || busy, onClick: () => act({ action: 'revoke' }) },
        msg('撤销本任务全部材料授权', 'Revoke all material access for this task'))) : null,
    snapshot && !snapshot.requests.length && !snapshot.grants.length ? h('p', null, msg('没有待授权的外部材料或任务级授权。', 'No pending external materials or task grants.')) : null,
    error ? h('p', { className: 'pg-error', role: 'alert' }, error, snapshot?.requests.length ? null : h('button', {
      type: 'button', className: 'pg-submit-link', disabled: busy, onClick: refreshFromView,
    }, msg('刷新权限', 'Refresh access'))) : null,
    snapshot?.requests.length ? h('footer', null, h('div', null, h('small', null, msg('结果未知时', 'When the outcome is unknown')),
      h('button', { type: 'button', className: 'pg-submit-link', disabled: busy, onClick: refreshFromView }, msg('刷新权限', 'Refresh access'))),
      h('p', null, msg('先核对已有提交，再决定是否新建。取消生成无法撤回已发生的服务器写入。', 'Check existing submissions before creating another. Stopping generation cannot undo completed server writes.'))) : null);
  return h('section', { className: 'pg-confirm', 'aria-label': msg('外部材料权限', 'External material permissions') },
    h('h4', null, msg('外部材料权限', 'External material permissions')),
    h('p', { className: 'pg-note' }, msg('仅用于当前任务所列比赛材料引用和后续读取。此授权不代表同意提交；平台提交仍需单独请求。任务结束、工作区切换或宿主重启后失效。', 'Access covers the listed material references and subsequent reads for this task. Submitting to the platform requires a separate request. Access expires when the task ends, the workspace changes, or the host restarts.')),
    ...(snapshot?.requests || []).map((item) => h('div', { key: item.requestId, className: 'pg-form' },
      h('p', { className: 'pg-note' }, item.resumable ? msg('这些材料已授权，可以继续交接。', 'These materials are approved. You can resume the handoff.')
        : item.operation === 'submit' ? msg('为已请求的提交传递材料引用。授权后继续交接，配额例外仍需答复。', 'Pass material references for the requested submission. Granting access resumes the handoff. Quota exceptions still require your response.') : msg('记录材料引用。授权后继续记录，不会上传。', 'Record material references. Granting access resumes recording without uploading files.')),
      ...item.scopes.map((entry) => h('p', { key: entry.path, className: 'pg-note pg-path' }, scopeText(entry))),
      item.resumable ? null : h('label', { className: 'pg-field' }, msg('允许范围', 'Allow access for'), h('select', { value: choices[item.requestId]?.scope ?? defaults.scope, disabled: disabled || busy, onChange: (event) => choose(item.requestId, { scope: event.target.value }) },
        h('option', { value: 'operation' }, msg('仅本次操作允许', 'This operation only')), h('option', { value: 'task' }, msg('本次任务内允许', 'This task')))),
      !item.resumable && item.scopes.some((entry) => entry.kind === 'directory') ? h('label', { className: 'pg-field' },
        h('input', { type: 'checkbox', checked: choices[item.requestId]?.recursive ?? defaults.recursive, disabled: disabled || busy, onChange: (event) => choose(item.requestId, { recursive: event.target.checked }) }), msg('目录授权包含子目录', 'Include subfolders in directory access')) : null,
      h('div', { className: 'pg-actions' },
        h('button', { className: 'pg-button pg-primary', disabled: disabled || busy,
          onClick: () => act({ action: 'authorize', requestId: item.requestId, ...defaults, ...choices[item.requestId] }) },
        item.resumable ? resumeHandoffLabel : item.operation === 'submit' ? msg('允许引用并继续交接', 'Allow references and resume handoff') : msg('允许引用并继续记录', 'Allow references and resume recording')),
        deny(item)))),
    snapshot?.grants?.length ? h(React.Fragment, null,
      h('p', { className: 'pg-note' }, msg('本次任务已允许的范围', 'Access granted for this task')),
      ...snapshot.grants.map((entry) => h('p', { key: entry.path, className: 'pg-note pg-path' }, scopeText(entry))),
      h('button', { className: 'pg-button', disabled: disabled || busy, onClick: () => act({ action: 'revoke' }) }, msg('撤销本任务全部材料授权', 'Revoke all material access for this task'))) : null,
    snapshot && !snapshot.requests.length && !snapshot.grants.length ? h('p', { className: 'pg-note' }, msg('没有待授权的外部材料，也没有任务级授权。', 'No external materials await approval and this task has no active grants.')) : null,
    h('button', { className: 'pg-button', disabled: busy, onClick: refreshFromView }, msg('刷新材料权限', 'Refresh permissions')),
    error ? h('p', { className: 'pg-error', role: 'alert' }, error) : null);
}

function useAttentionPresence(report, present) {
  React.useLayoutEffect(() => {
    if (!report || !present) return;
    report(true);
    return () => report(false);
  }, [report, present]);
}

function TaskWorkflow({ sessionId, state, cwd, workspaceId, expectedWorkspaceId, running, allowed, run, submission, materials, t, inline, renderInline, historyCount,
  account, platformBase, authorizationScope, activeView = true, diagnostics, suppressError, materialChanges, submissionChanges, rail, controllerDetail, refreshProjections, completionScope, reportAttention, evaluationReview, openEvaluationChat }) {
  const task = state?.task;
  const receipt = state?.receipt;
  const progress = receiptProgress(receipt, t, { running });
  const platform = webRootOf(platformBase);
  const taskPlatform = webRootOf(task?.baseUrl);
  const taskInScope = (!platform || !taskPlatform || platform === taskPlatform)
    && (!expectedWorkspaceId || workspaceId === expectedWorkspaceId);
  const review = inline && task && task.mode !== 'author' && taskInScope && evaluationReview?.taskId === sessionId
    ? evaluationReview : undefined;
  const reviewInChat = Boolean(review && openEvaluationChat);
  const context = [account == null ? null : String(account), platform || taskPlatform, workspaceId, sessionId, task?.challengeId, task?.mode];
  const identity = useRequestScope([...context, taskPlatform, cwd, activeView, rail && authorizationScope]);
  const submissionKey = JSON.stringify(context);
  const projectedVersion = submissionVersion(state?.submission);
  const readShared = () => {
    const change = submissionChanges?.getSnapshot().get(submissionKey);
    return change && (change.version === projectedVersion || change.previous.has(projectedVersion)) ? change : undefined;
  };
  const shared = React.useSyncExternalStore(submissionChanges?.subscribe ?? noSubscription, readShared);
  const sharedIsCurrent = () => readShared() === shared;
  const projection = JSON.stringify([state?.submission, state?.materialAccess]);
  const operation = useRequestScope([identity, projection, allowed, run, submission]);
  const materialFields = JSON.stringify(state?.materials);
  const [draft, setDraft] = React.useState({});
  const files = draft.identity === identity && draft.revision === materialFields ? draft.files : state?.materials || {};
  const [local, setLocal] = React.useState({});
  const current = local.operation === operation ? local : {};
  const { busy, error, submissionFailure } = current;
  useDisplayedDiagnostic(diagnostics, 'submission', activeView && !suppressError && submissionFailure ? error : '', current);
  const currentRequest = shared?.previous.has(projectedVersion) ? shared.request : current.request ?? state?.submission;
  const ownsRequest = taskInScope && submissionBelongsTo(currentRequest, account, platform, workspaceId);
  const request = currentRequest?.expectedAccount?.id != null && !ownsRequest ? undefined : currentRequest;
  const showQuota = Boolean(ownsRequest && request.requestId && needsQuotaDecision(request));
  const active = activeSubmissionStatuses.includes(currentRequest?.status);
  const pendingQuota = currentRequest?.status === 'awaiting_user';
  const reviewPending = Boolean(review && pendingQuota);
  const reviewedMaterials = reviewPending && showQuota ? savedMaterialReferences(request.materials) : undefined;
  const reviewedMaterialsVersion = JSON.stringify(reviewedMaterials);
  // Older tracked handoffs may omit ownership. Keep recovery available for those records.
  const legacyRecovery = taskInScope && request?.expectedAccount?.id == null && !request?.workspaceId && !request?.baseUrl
    && request?.status !== 'awaiting_user';
  const canCancel = Boolean(request?.requestId && (ownsRequest || legacyRecovery) && cancellableStatuses.includes(request.status));
  const committed = React.useRef(null);
  React.useLayoutEffect(() => {
    committed.current = { submissionKey, requestId: state?.submission?.requestId };
  }, [submissionKey, state?.submission?.requestId]);
  const accessRequest = current.accessRequest ?? state?.materialAccess;
  const [accessVisibility, setAccessVisibility] = React.useState({});
  const showAccess = accessVisibility.operation === operation ? accessVisibility.visible : !controllerDetail && Boolean(accessRequest);
  const controlsScope = useRequestScope([operation, running, request?.requestId, request?.status, accessRequest?.requestId,
    JSON.stringify(files), review?.id, review?.taskLabel, review?.artifact, review?.completedAt, reviewedMaterialsVersion]);
  const resumeIdentity = React.useMemo(() => ({}), [authorizationScope, sessionId, task?.challengeId, task?.baseUrl,
    task?.mode, workspaceId, cwd, account, platform, allowed, run, submission, materials, request?.requestId, request?.status,
    accessRequest?.requestId, accessRequest?.operation, reviewInChat]);
  const currentResume = React.useRef(null);
  // Invalidate local operation changes at commit. The parent scope governs lifetime after pane unmount.
  React.useLayoutEffect(() => { currentResume.current = resumeIdentity; }, [resumeIdentity]);
  const permissionsOwner = useRequestScope([identity, resumeIdentity]);
  const setFiles = (files) => {
    if (controlsScope.isCurrent() && !operation.pending('action')) setDraft({ identity, revision: materialFields, files });
  };
  const update = (fields) => setLocal((previous) => ({ ...(previous.operation === operation ? previous : {}), operation, ...fields }));
  const execute = async (input, isCurrent, canPublish = isCurrent) => {
    const sharedAtStart = submissionChanges?.getSnapshot().get(submissionKey);
    const initialProjectedId = state?.submission?.requestId;
    const submits = ['request', 'confirm_quota'].includes(input.action);
    const mutatesSubmission = submits || input.action === 'cancel';
    try {
      const result = mutatesSubmission ? await submission({ ...input, sessionId }) : await run(sessionId, input);
      const materialRequest = result.workflow?.kind === 'material-access' ? result.workflow.request : undefined;
      if (!sharedIsCurrent() || (input.requestId && result.submission && result.submission.requestId !== input.requestId)) {
        if (isCurrent()) update({ busy: false });
        return;
      }
      if (isCurrent()) {
        update({
          busy: false,
          submissionFailure: result.ok === false && submits,
          error: result.ok === false ? result.error?.message || result.note || msg('操作未完成', 'Operation did not finish') : '',
          ...(result.submission ? { request: result.submission } : {}),
          ...(materialRequest ? { accessRequest: materialRequest } : {}),
        });
        if (materialRequest) setAccessVisibility({ operation, visible: true });
      }
      // The original session owns an accepted mutation even after the initiating card closes.
      if (!mutatesSubmission || !canPublish()) return result;
      if (result.ok === false && !result.submission && !materialRequest) {
        if (input.expectedMaterials && refreshProjections) void refreshProjections(sessionId).catch(() => {});
        return result;
      }
      const { submissionKey: currentKey, requestId: projectedId } = committed.current;
      const resultId = result.submission?.requestId;
      if (currentKey === submissionKey && projectedId !== initialProjectedId && projectedId !== resultId) return;
      if (submissionChanges?.getSnapshot().get(submissionKey) !== sharedAtStart) return;
      const version = submissionVersion(result.submission);
      if (submissionChanges && resultId && version !== submissionVersion(request)) {
        // Use the Host reply while either view still has a predecessor of this submission.
        // A different projected request or status takes precedence as soon as it arrives.
        const previous = new Set(shared?.previous);
        previous.add(projectedVersion);
        previous.add(submissionVersion(request));
        // Another view can observe the same handoff's intermediate status before this reply.
        if (submits && ['dispatched', 'not_created', 'unknown'].includes(result.submission.status)) {
          previous.add(submissionVersion({ requestId: resultId, status: 'dispatching' }));
        }
        previous.delete(version);
        const changes = new Map(submissionChanges.getSnapshot());
        changes.set(submissionKey, { previous, version, request: result.submission });
        submissionChanges.set(changes);
      }
      if (refreshProjections) void refreshProjections(sessionId).catch(() => {});
      return result;
    } catch (failure) {
      if (isCurrent()) update(sharedIsCurrent()
        ? { busy: false, error: failure.message, submissionFailure: submits } : { busy: false });
      return { ok: false, error: { message: failure.message } };
    }
  };
  const act = async (input) => {
    if (!activeView || !allowed || !taskInScope || (running && input.action !== 'cancel') || !controlsScope.isCurrent()
      || !sharedIsCurrent() || operation.pending('action')) return;
    if (input.action === 'request' && (active || pendingQuota)) return;
    if (input.action === 'confirm_quota' && (!showQuota || input.requestId !== request.requestId)) return;
    if (input.action === 'confirm_quota' && review && (!reviewedMaterials
      || JSON.stringify(input.expectedMaterials) !== reviewedMaterialsVersion)) return;
    if (input.action === 'cancel' && (!canCancel || input.requestId !== request.requestId)) return;
    const action = operation.begin('action');
    if (!action) return;
    update({ busy: true, error: '', submissionFailure: false });
    try { await execute(input, action.isCurrent, completionScope?.isCurrent ?? action.isCurrent); }
    finally { action.finish(); }
  };
  const resume = async (input, permissionIsCurrent) => {
    if (reviewInChat && input.action === 'request') return;
    const ownsResume = () => currentResume.current === resumeIdentity && (authorizationScope ?? permissionsOwner).isCurrent();
    if (!allowed || !taskInScope || !ownsResume() || !sharedIsCurrent() || operation.pending('action')) return;
    const action = permissionIsCurrent() ? operation.begin('action') : undefined;
    const isCurrent = () => Boolean(action?.isCurrent() && permissionIsCurrent());
    // Submit can finish an authorized handoff after its pane closes if the parent still owns it.
    const canPublish = () => completionScope?.isCurrent()
      ?? (ownsResume() && (isCurrent() || (!rail && authorizationScope && !identity.isCurrent())));
    try { return await execute(input, isCurrent, canPublish); }
    finally { action?.finish(); }
  };
  const disabled = busy || running || !allowed || !taskInScope || !activeView;
  const [snoozed, setSnoozed] = React.useState(null);
  const later = snoozed?.identity === identity && snoozed.requestId === request?.requestId;
  useAttentionPresence(rail === 'quota' ? reportAttention : undefined, Boolean(showQuota || error));
  const quotaCard = React.useId();
  const permissions = (inline, railTitle) => h(MaterialPermissions, {
    sessionId, request: accessRequest, materials, resume, disabled, inline, owner: railTitle === undefined ? permissionsOwner : identity, activeView, materialChanges, railTitle, reportAttention, controllerDetail, expanded: showAccess,
  });
  if (rail === 'material') return materials && taskInScope ? permissions(false, task.title || task.challengeId) : null;
  if (rail === 'quota') {
    if (!showQuota) {
      return error ? h('p', { className: 'pg-error pg-rail-action', role: 'alert' }, error) : null;
    }
    const counts = request.counts?.scope === 'current_account' ? request.counts : undefined;
    const limit = (request.limits ?? counts?.limits ?? submissionLimitsOf(state, task.challengeId))
      ?.find((entry) => entry.period === 'day' && Number.isSafeInteger(entry.limit))?.limit;
    return h('article', { className: 'pg-rail-action', 'data-kind': 'quota' },
      h('h3', null, msg('待确认的提交', 'Submission awaiting confirmation'), ' · ', task.title || task.challengeId),
      h('p', null, msg('今天已占名额', 'Quota used today'), ' ', counts?.counted ?? '—', ' / ', limit ?? '—'),
      h('p', null, msg('本题累计提交', 'Challenge submissions'), ' ', counts?.lifetime ?? '—'),
      later ? h('button', { type: 'button', className: 'pg-button', onClick: () => {
        if (controlsScope.isCurrent()) setSnoozed(null);
      } }, msg('查看提交确认', 'Review submission')) : h('div', { className: 'pg-actions' },
        h('button', { type: 'button', className: 'pg-button pg-risk', disabled,
          onClick: () => act({ action: 'confirm_quota', requestId: request.requestId }) }, msg('确认提交', 'Confirm submission')),
        h('button', { type: 'button', className: 'pg-button', disabled: busy || !allowed,
          onClick: () => act({ action: 'cancel', requestId: request.requestId }) }, msg('取消本次请求', 'Cancel this request')),
        h('button', { type: 'button', className: 'pg-button', disabled: busy,
          onClick: () => { if (controlsScope.isCurrent()) setSnoozed({ identity, requestId: request.requestId }); } }, msg('稍后', 'Later'))),
      error ? h('p', { className: 'pg-error', role: 'alert' }, error) : null);
  }
  const stages = { awaiting_user: msg('等待配额答复，尚未派发', 'Awaiting your quota decision before dispatch'), dispatching: msg('正在交接', 'Handing off'), dispatched: msg('已派发给 Agent，尚未取得新编号', 'Sent to the Agent. Awaiting a submission ID.'),
    not_created: msg('未创建新提交', 'No new submission created'), created: msg('已创建，上传状态未确认', 'Created. Upload unconfirmed.'), uploaded: msg('Agent 报告已上传', 'Agent reports a successful upload'), upload_failed: msg('已创建，Agent 报告上传失败', 'Created. Agent reports an upload failure.'),
    unknown: msg('结果未知，先核对已有提交', 'Outcome unknown. Check existing submissions first.'), running: msg('平台已接收，处理中', 'Received by the platform and processing'), final: msg('平台已返回最终结果', 'Final result received') };
  const materialFieldsWithLabels = [
    ['outputs_path', msg('产物目录', 'Output directory'), msg('解题输出所在的文件夹。', 'The folder containing the solution outputs.')],
    ['bundle_path', msg('评测包路径', 'Evaluation bundle path'), msg('已准备好的评测文件包。', 'The file packaged for evaluation.')],
    ['trace_path', msg('执行轨迹路径', 'Execution trace path'), msg('已有的解题过程记录。', 'The existing record of the work performed.')],
    ['manifest_path', msg('Manifest 路径', 'Manifest path'), msg('列出提交材料的清单文件。', 'The manifest listing the submission materials.')],
  ];
  const materialReferenceInputs = (inputsDisabled) => materialFieldsWithLabels.map(([key, label, description]) => h('label', { key, className: inline ? undefined : 'pg-field' }, label,
    h('input', { className: 'pg-input', name: review ? key : undefined, value: files[key] || '', disabled: inputsDisabled,
      onChange: (event) => setFiles({ ...files, [key]: event.target.value }) }), h('small', null, description)));
  const materialReferenceNote = h('p', { className: 'pg-note' }, msg('必需材料与格式以题面为准。留空不代表材料已经齐全。这里只传递路径，不读取内容或检查格式。外部材料需先授权。', 'The statement specifies the required materials and formats. Leaving these blank does not confirm the materials are complete. Only paths are passed. Contents and formats are unchecked. External materials require permission.'));
  const materialReferences = (inputsDisabled) => h('details', { className: inline ? 'pg-submit-references' : 'pg-advanced' },
    h('summary', null, msg('材料引用（可选）', 'Material references (optional)'),
      h('small', null, msg('通常可以留空，由助手按题面处理。要指定已有文件的位置时再展开。', 'Usually you can leave these blank. The assistant follows the challenge instructions. Expand to specify the location of existing files.'))),
    h('div', { className: inline ? undefined : 'pg-form' }, ...materialReferenceInputs(inputsDisabled)),
    materialReferenceNote);
  if (inline) {
    const risk = showQuota;
    const counts = request?.counts;
    const limit = (request?.limits || counts?.limits)?.find((entry) => entry.period === 'day' && Number.isSafeInteger(entry.limit));
    const lastScore = receiptProgress(receipt);
    const today = counts?.date?.slice(5).replace('-', '.');
    const countText = counts?.scope === 'current_account' && Number.isSafeInteger(counts.total) && today && !counts.partial
      ? msg(`当前账号今天（北京时间 ${today}）已提交 ${counts.total} 次${counts.counted == null ? '' : `，其中占名额 ${counts.counted} 次`}。`,
        `Today (Beijing time, ${today}) the current account submitted ${counts.total} times${counts.counted == null ? '' : `, with ${counts.counted} counted toward quota`}.`)
      : submissionCountsLine(counts);
    const riskText = msg('继续可能消耗提交名额。', 'Continuing may use a submission slot.');
    const announcement = msg('提交会交给本任务的 Agent，按官方要求选择 CLI 或 API，取得编号后关联并跟踪结果。', 'The task Agent uses the official CLI or API, then links the submission ID and tracks the result.');
    const inputsDisabled = disabled || active || risk;
    const reviewAttributes = review ? { 'data-evaluation-review': review.id } : {};
    const savedReferences = reviewPending ? h('section', { className: 'pg-submit-references',
      'aria-label': msg('现有提交请求', 'Existing submission request') },
      h('h4', null, msg('现有提交请求', 'Existing submission request')),
      reviewedMaterials ? (Object.keys(reviewedMaterials).length ? h('dl', null,
        ...materialFieldsWithLabels.flatMap(([key, label]) => Object.hasOwn(reviewedMaterials, key)
          ? [h('div', { key }, h('dt', null, label),
            h('dd', null, h('code', { style: { overflowWrap: 'anywhere', whiteSpace: 'pre-wrap' } }, reviewedMaterials[key])))]
          : [])) : h('p', null, msg('此请求未保存材料引用。', 'This request has no saved material references.')))
        : h('p', null, canCancel
          ? msg('无法核对现有请求的材料引用。请取消该请求后重新提交。', 'The saved references are unavailable. Cancel the existing request before starting a new one.')
          : msg('无法在此核对现有请求的材料引用。', 'The saved references are unavailable in this review.'))) : null;
    const reviewHeader = review ? h(React.Fragment, null,
      h('h3', null, msg('提交评测核对', 'Evaluation submission review')),
      h('p', { 'data-field': 'original-task', style: { overflowWrap: 'anywhere' } },
        msg('原任务', 'Original task'), ' · ', review.taskLabel, ' ', h('code', null, review.taskId)),
      h('p', { 'data-field': 'reported-artifact', style: { overflowWrap: 'anywhere' } },
        msg('回传的产物名称', 'Reported artifact name'), ' · ', review.artifact || msg('未报告', 'None reported')),
      review.completedAt ? h('p', { 'data-field': 'reported-completed-at' },
        msg('回传的完成时间', 'Reported completion time'), ' · ', review.completedAt) : null) : null;
    const referenceFields = review ? h(React.Fragment, null, reviewHeader,
      h('p', { className: 'pg-note' }, msg('回传名称供核对。交接只使用下方的材料引用。',
        'Use the reported name as a reference. Only the material paths listed below go with this request.')),
      reviewPending ? savedReferences : h('section', { className: 'pg-submit-references', 'aria-label': msg('材料引用（可选）', 'Material references (optional)') },
        h('div', null, ...materialReferenceInputs(inputsDisabled)),
        materialReferenceNote))
      : materialReferences(inputsDisabled);
    const requestSubmission = () => {
      const references = review ? Object.fromEntries(materialFieldsWithLabels.flatMap(([key]) =>
        typeof files[key] === 'string' ? [[key, files[key]]] : [])) : files;
      return act({ action: 'request', ...references, ...(review && { exactMaterials: true }) });
    };
    const cancel = canCancel ? h('button', { type: 'button', className: 'pg-button', disabled: busy || !allowed,
      onClick: () => act({ action: 'cancel', requestId: request.requestId }) }, msg('取消本次请求', 'Cancel this request')) : null;
    const controls = task?.mode === 'author' ? h('button', { className: 'pg-button', disabled, onClick: () => act({ action: 'mode', mode: 'participate' }) }, msg('切回参赛', 'Switch to participation'))
      : reviewInChat ? h('section', { className: 'pg-submit-request', ...reviewAttributes }, reviewHeader,
        pendingQuota ? h(React.Fragment, null, savedReferences, cancel,
          h('p', { className: 'pg-note' }, msg('已有请求等待确认。先处理这份请求，再发起新的评测。',
            'An existing request is awaiting confirmation. Resolve it before requesting another evaluation.')))
          : h('p', { className: 'pg-note' }, active ? stages[request?.status]
            : msg('在原任务对话发送「请提交当前评测产物」。任务助手会按题面核对材料和配额。',
              'In the original task chat, ask to submit the current evaluation artifact. The task agent checks materials and quota against the challenge.')),
        h('button', { type: 'button', className: 'pg-button pg-primary', disabled: !taskInScope || !activeView,
          onClick: () => { if (controlsScope.isCurrent()) openEvaluationChat(); } },
        pendingQuota || active ? msg('查看原任务对话', 'View original task chat')
          : msg('前往原任务对话提交', 'Continue to original task to submit')))
      : task && (risk ? h('section', { className: 'pg-submit-risk', ...reviewAttributes, 'aria-label': msg('本次提交有配额风险', 'Submission quota risk') },
        h('header', null, h('span', { 'aria-hidden': true }, '⚠'), h('div', null,
          h('h2', null, msg('本次提交有配额风险', 'Submission quota risk')),
          h('p', null, [countText, limit?.source === 'statement'
            ? msg(`题面写明每人每天最多 ${limit.limit} 次。`, `The statement allows at most ${limit.limit} submissions per account per day.`) : '', riskText].filter(Boolean).join(' ')),
          h('small', null, msg('来源', 'Source'), ' · ',
            (request.policy?.reasons || []).map((reason) => ({
              statement_limit: msg('题面写明', 'Challenge statement'), quota_used_today: msg('当前账号提交记录', 'Account submission history'),
              platform_limit: msg('平台曾返回 HTTP 429', 'Platform returned HTTP 429'),
            })[reason]).filter(Boolean).join(' · ') || '—',
            limit?.source === 'statement' && limit.excerpt ? msg(`（原文：${limit.excerpt}）`, ` (“${limit.excerpt}”)`) : null))),
        h('dl', null, [
          [msg('今天已占名额', 'Quota used today'), counts?.counted == null ? '—' : limit ? `${counts.counted} / ${limit.limit}` : counts.counted],
          [msg('本题累计提交', 'Challenge submissions'), counts?.scope === 'current_account' ? counts.lifetime ?? '—' : '—'],
          [msg('上次最终分', 'Last final score') + (lastScore.scoreIsFinal && receipt?.attemptId ? ` · #${receipt.attemptId}` : ''), lastScore.score ?? '—'],
        ].map(([label, value]) => h('div', { key: label }, h('dd', null, value), h('dt', null, label)))),
        referenceFields,
        h('div', { className: 'pg-submit-risk-actions' },
          !review || reviewedMaterials ? h('button', { type: 'button', className: 'pg-button pg-risk', disabled,
            onClick: () => act({ action: 'confirm_quota', requestId: request.requestId,
              ...(review ? { expectedMaterials: reviewedMaterials } : {}) }) },
          msg('知悉配额风险，继续本次提交', 'Accept quota risk and continue')) : null,
          cancel, h('small', null, announcement)))
        : h('section', { className: 'pg-submit-request', ...reviewAttributes }, referenceFields,
          h('div', { className: 'pg-actions' },
            h('button', { type: 'button', className: 'pg-button pg-primary', disabled: disabled || active || pendingQuota,
              'data-action': review ? 'confirm-evaluation-submission' : undefined, onClick: requestSubmission },
            review ? msg('确认提交评测', 'Confirm evaluation submission') : msg('提交', 'Submit')),
            cancel, h('p', { className: 'pg-note' }, stages[request?.status] || announcement)),
          request?.message ? h('p', { className: 'pg-note' }, request.message) : null));
    return renderInline({ state, request, controls, error, allowed, showSubmissionCounts: Boolean(task && task.mode !== 'author' && !risk),
      permissions: task && materials && taskInScope && !reviewInChat ? permissions(true) : null });
  }
  return h('section', { className: 'pg-guide pg-workflow', 'aria-label': msg('Playground 任务', 'Playground task') },
    h('style', null, css + '.pg-form{display:grid;gap:8px;margin-top:10px}.pg-field{display:grid;gap:4px;font-size:12px}.pg-input{width:100%}.pg-confirm{margin-top:10px;padding-top:10px;border-top:1px solid var(--pg-line)}.pg-path{overflow-wrap:anywhere;white-space:pre-line}.pg-advanced{margin-top:10px}'),
    h('h3', { className: 'pg-brand' }, task ? `Playground · ${task.title}` : msg('Playground · 开始任务', 'Playground · Start task')),
    controllerDetail && showQuota ? h('a', { className: 'pg-button', href: '#' + quotaCard },
      msg('等你处理 · 查看配额答复', 'Needs your attention · Review quota decision')) : null,
    task && !controllerDetail ? h('p', { className: 'pg-note pg-path' }, msg(`赛题 ${task.challengeId} · ${cwd || task.cwd}`, `Challenge ${task.challengeId} · ${cwd || task.cwd}`)) : null,
    task && materials && taskInScope ? h(React.Fragment, null,
      h('button', { className: 'pg-button', 'aria-expanded': showAccess, onClick: () => { if (controlsScope.isCurrent()) setAccessVisibility({ operation, visible: !showAccess }); } }, msg('外部材料权限', 'External material permissions')),
      showAccess || controllerDetail ? permissions(false) : null) : null,
    task?.mode === 'author' ? h(React.Fragment, null,
      h('p', { className: 'pg-note' }, msg('出题模式目前只支持本地准备。', 'Authoring mode currently supports local preparation only.')),
      h('button', { className: 'pg-button', disabled, onClick: () => act({ action: 'mode', mode: 'participate' }) }, msg('切回参赛', 'Switch to participation'))) : null,
    task && task.mode !== 'author' ? h(React.Fragment, null,
      h('p', { className: 'pg-note' }, msg('提交会交给本任务的 Agent。Agent 按当前题目和官方要求选择 CLI 或 API，取得编号后关联并跟踪结果。', 'The task Agent submits through the official CLI or API according to the challenge requirements. It records the submission ID and tracks the result.')),
      materialReferences(disabled || active),
      h('div', { className: 'pg-actions' },
        h('button', { className: 'pg-button pg-primary', disabled: disabled || active || pendingQuota, onClick: () => act({ action: 'request', ...files }) }, msg('提交', 'Submit')),
        receipt?.attemptId ? h('button', { className: 'pg-button', disabled, onClick: () => act({ action: 'results' }) }, msg(`查询结果 #${receipt.attemptId}`, `Check result #${receipt.attemptId}`)) : null),
      historyCount && !showQuota ? h('p', { className: 'pg-note pg-submission-counts' }, historyCount) : null) : null,
    request ? h('div', { className: 'pg-confirm', role: 'status',
      ...(controllerDetail && showQuota ? { id: quotaCard, tabIndex: -1 } : {}) },
      h('p', { className: 'pg-note' }, request.status === 'not_created' && request.recovery ? msg('已解除交接状态，服务器结果待核对', 'Handoff cleared. The server outcome still needs verification.') : stages[request.status] || request.status),
      request.policy?.announcement ? h('p', { className: 'pg-note' }, request.policy.announcement) : null,
      submissionCountsLine(request.counts) ? h('p', { className: 'pg-note' }, submissionCountsLine(request.counts)) : null,
      request.message ? h('p', { className: 'pg-note' }, request.reportedBy === 'agent' ? msg(`Agent 报告：${request.message}`, `Agent report: ${request.message}`) : request.message) : null,
      showQuota ? h(React.Fragment, null,
        h('p', { className: 'pg-confirm-impact' },
          h('span', { className: 'pg-badge', 'data-tone': 'warning' }, msg('等待你答复', 'Waiting for your reply')),
          msg(`${request.policy?.reasonText || '本次提交有配额风险'}。继续可能消耗提交名额。`, `${request.policy?.reasonText || 'This submission may count against your quota'}. Continuing may use a submission slot.`)),
        h('div', { className: 'pg-actions' },
          h('button', { className: 'pg-button pg-risk', disabled, onClick: () => act({ action: 'confirm_quota', requestId: request.requestId }) }, msg('知悉配额风险，继续本次提交', 'Accept quota risk and continue')))) : null,
      canCancel ? h('button', { className: 'pg-button', disabled: busy || !allowed, onClick: () => act({ action: 'cancel', requestId: request.requestId }) }, msg('取消本次请求', 'Cancel this request')) : null) : null,
    receipt ? h('details', { className: 'pg-raw' },
      h('summary', null, `${t('progress.attempt')} #${receipt.attemptId ?? '—'} · ${progress.badgeText} · ${progress.stageText} · ${progress.scoreText}`),
      h(PlaygroundToolCard, { phase: 'result', block: { meta: { playground: receipt } }, toolName: 'playground_get_attempt', t })) : null,
    error ? h('p', { className: 'pg-error', role: 'alert' }, error) : null,
    running ? h('p', { className: 'pg-note' }, msg('此会话正在执行任务。取消生成不能撤回已经发生的服务器写入。', 'This chat is running a task. Stopping generation cannot undo completed server writes.')) : null,
    !allowed ? h('p', { className: 'pg-note' }, msg('当前连接没有此会话的操作权限。', 'This connection cannot perform actions in this chat.')) : null);
}

function SelectedTask({ session, projection, attempts, useSessionAccess, refreshProjections, projectionAlertRef, ...props }) {
  const allowed = useSessionAccess(session.id, 'commands/execute');
  const scope = useRequestScope([session.id, props.account, props.activeView, refreshProjections]);
  const [failure, setFailure] = React.useState({});
  const ready = projection?.state === 'ready';
  const error = !ready && failure.scope === scope ? failure.message : '';
  React.useEffect(() => {
    if (ready && failure.scope === scope) setFailure({});
  }, [ready, failure, scope]);
  React.useEffect(() => {
    if (props.activeView === false) return;
    const read = scope.begin('projection');
    if (!read) return;
    const refresh = async () => {
      try { await refreshProjections(session.id); }
      catch (error) { if (read.isCurrent()) setFailure({ scope, message: error.message }); }
    };
    void refresh();
    return () => read.finish();
  }, [scope]);
  if (error || projection?.state === 'error' || projection?.state === 'migration-required') {
    return h('p', { className: 'pg-error', role: 'alert', tabIndex: projectionAlertRef ? -1 : undefined, ref: projectionAlertRef },
      error || projection.error?.message || msg('请先在 DSH 中打开此会话，完成会话迁移后再继续。', 'Open this chat in DSH to complete its migration before continuing.'));
  }
  if (!ready) return h('p', { className: 'pg-note', role: 'status' }, msg('正在读取任务状态…', 'Loading task status…'));
  const task = projection.values.playgroundTask;
  const receipt = withLatestAttempt(task, attempts, session.id);
  return h(TaskWorkflow, { ...props, sessionId: session.id, state: receipt === task?.receipt ? task : { ...task, receipt },
    cwd: projection.values.workingDirectory || session.cwd || task?.task?.cwd, workspaceId: props.workspaceId ?? session.workspaceId,
    running: session.running, allowed, refreshProjections });
}

export { SelectedTask, TaskWorkflow };
