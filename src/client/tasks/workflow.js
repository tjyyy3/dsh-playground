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

function submissionBelongsTo(request, account, platform, workspaceId) {
  return request?.expectedAccount?.id != null && account != null
    && String(request.expectedAccount.id) === String(account)
    && (!request.workspaceId || request.workspaceId === workspaceId)
    && (!request.baseUrl || webRootOf(request.baseUrl) === platform);
}

function useAttentionPresence(report, present) {
  React.useLayoutEffect(() => {
    if (!report || !present) return;
    report(true);
    return () => report(false);
  }, [report, present]);
}

function TaskWorkflow({ sessionId, state, cwd, workspaceId, expectedWorkspaceId, running, allowed, run, submission, t, inline, renderInline, historyCount,
  account, platformBase, authorizationScope, activeView = true, diagnostics, suppressError, submissionChanges, rail, refreshProjections, completionScope, reportAttention }) {
  const task = state?.task;
  const receipt = state?.receipt;
  const progress = receiptProgress(receipt, t, { running });
  const platform = webRootOf(platformBase);
  const taskPlatform = webRootOf(task?.baseUrl);
  const taskInScope = (!platform || !taskPlatform || platform === taskPlatform)
    && (!expectedWorkspaceId || workspaceId === expectedWorkspaceId);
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
  const projection = JSON.stringify(state?.submission);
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
  // Older tracked handoffs may omit ownership. Keep recovery available for those records.
  const legacyRecovery = taskInScope && request?.expectedAccount?.id == null && !request?.workspaceId && !request?.baseUrl
    && request?.status !== 'awaiting_user';
  const canCancel = Boolean(request?.requestId && (ownsRequest || legacyRecovery) && cancellableStatuses.includes(request.status));
  const committed = React.useRef(null);
  React.useLayoutEffect(() => {
    committed.current = { submissionKey, requestId: state?.submission?.requestId };
  }, [submissionKey, state?.submission?.requestId]);
  const controlsScope = useRequestScope([operation, running, request?.requestId, request?.status, JSON.stringify(files)]);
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
        });
      }
      // The original session owns an accepted mutation even after the initiating card closes.
      if (!mutatesSubmission || !canPublish() || (result.ok === false && !result.submission)) return result;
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
  const decisionDisabled = busy || !allowed || !taskInScope || !activeView;
  const taskControlDisabled = decisionDisabled || running;
  const act = async (input) => {
    const actionDisabled = ['cancel', 'confirm_quota'].includes(input.action) ? decisionDisabled : taskControlDisabled;
    if (actionDisabled || !controlsScope.isCurrent() || !sharedIsCurrent() || operation.pending('action')) return;
    if (input.action === 'request' && (active || pendingQuota)) return;
    if (input.action === 'confirm_quota' && (!showQuota || input.requestId !== request.requestId)) return;
    if (input.action === 'cancel' && (!canCancel || input.requestId !== request.requestId)) return;
    const action = operation.begin('action');
    if (!action) return;
    update({ busy: true, error: '', submissionFailure: false });
    try { await execute(input, action.isCurrent, completionScope?.isCurrent ?? action.isCurrent); }
    finally { action.finish(); }
  };
  useAttentionPresence(rail === 'quota' ? reportAttention : undefined, Boolean(showQuota || error));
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
      h('div', { className: 'pg-actions' },
        h('button', { type: 'button', className: 'pg-button pg-risk', disabled: decisionDisabled,
          onClick: () => act({ action: 'confirm_quota', requestId: request.requestId }) }, msg('确认提交', 'Confirm submission')),
        h('button', { type: 'button', className: 'pg-button', disabled: decisionDisabled,
          onClick: () => act({ action: 'cancel', requestId: request.requestId }) }, msg('取消本次请求', 'Cancel this request'))),
      error ? h('p', { className: 'pg-error', role: 'alert' }, error) : null);
  }
  const stages = { awaiting_user: msg('等待配额答复，尚未派发', 'Awaiting your quota decision before dispatch'), dispatching: msg('正在交接', 'Handing off'), dispatched: msg('已派发给 Agent，尚未取得新编号', 'Sent to the Agent. Awaiting a submission ID.'),
    not_created: msg('未创建新提交', 'No new submission created'), created: msg('已创建，上传状态未确认', 'Created. Upload unconfirmed.'), uploaded: msg('Agent 报告已上传', 'Agent reports a successful upload'), upload_failed: msg('已创建，Agent 报告上传失败', 'Created. Agent reports an upload failure.'),
    unknown: msg('结果未知，先核对已有提交', 'Outcome unknown. Check existing submissions first.'), running: msg('平台已接收，处理中', 'Received by the platform and processing'), final: msg('平台已返回最终结果', 'Final result received') };
  const materialReferenceInputs = (inputsDisabled) => [
    ['outputs_path', msg('产物目录', 'Output directory'), msg('解题输出所在的文件夹。', 'The folder containing the solution outputs.')],
    ['bundle_path', msg('评测包路径', 'Evaluation bundle path'), msg('已准备好的评测文件包。', 'The file packaged for evaluation.')],
    ['trace_path', msg('执行轨迹路径', 'Execution trace path'), msg('已有的解题过程记录。', 'The existing record of the work performed.')],
    ['manifest_path', msg('Manifest 路径', 'Manifest path'), msg('列出提交材料的清单文件。', 'The manifest listing the submission materials.')],
  ].map(([key, label, description]) => h('label', { key, className: inline ? undefined : 'pg-field' }, label,
    h('input', { className: 'pg-input', value: files[key] || '', disabled: inputsDisabled,
      onChange: (event) => setFiles({ ...files, [key]: event.target.value }) }), h('small', null, description)));
  const materialReferences = (inputsDisabled) => h('details', { className: inline ? 'pg-submit-references' : 'pg-advanced' },
    h('summary', null, msg('材料引用（可选）', 'Material references (optional)'),
      h('small', null, msg('通常可以留空，由助手按题面处理。要指定已有文件的位置时再展开。', 'Usually you can leave these blank. The assistant follows the challenge instructions. Expand to specify the location of existing files.'))),
    h('div', { className: inline ? undefined : 'pg-form' }, ...materialReferenceInputs(inputsDisabled)),
    h('p', { className: 'pg-note' }, msg('必需材料与格式以题面为准。留空不代表材料已经齐全。这里只传递路径，不读取内容或检查格式。', 'The statement specifies the required materials and formats. Leaving these blank does not confirm the materials are complete. Only paths are passed. Contents and formats are unchecked.')));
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
    const referenceFields = materialReferences(taskControlDisabled || active || risk);
    const cancel = canCancel ? h('button', { type: 'button', className: 'pg-button', disabled: decisionDisabled,
      onClick: () => act({ action: 'cancel', requestId: request.requestId }) }, msg('取消本次请求', 'Cancel this request')) : null;
    const controls = task?.mode === 'author' ? h('button', { className: 'pg-button', disabled: taskControlDisabled, onClick: () => act({ action: 'mode', mode: 'participate' }) }, msg('切回参赛', 'Switch to participation'))
      : task && (risk ? h('section', { className: 'pg-submit-risk', 'aria-label': msg('本次提交有配额风险', 'Submission quota risk') },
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
          h('button', { type: 'button', className: 'pg-button pg-risk', disabled: decisionDisabled, onClick: () => act({ action: 'confirm_quota', requestId: request.requestId }) }, msg('知悉配额风险，继续本次提交', 'Accept quota risk and continue')),
          cancel, h('small', null, announcement)))
        : h('section', { className: 'pg-submit-request' }, referenceFields,
          h('div', { className: 'pg-actions' },
            h('button', { type: 'button', className: 'pg-button pg-primary', disabled: taskControlDisabled || active || pendingQuota, onClick: () => act({ action: 'request', ...files }) }, msg('提交', 'Submit')),
            cancel, h('p', { className: 'pg-note' }, stages[request?.status] || announcement)),
          request?.message ? h('p', { className: 'pg-note' }, request.message) : null));
    return renderInline({ state, request, controls, error, allowed, showSubmissionCounts: Boolean(task && task.mode !== 'author' && !risk) });
  }
  return h('section', { className: 'pg-guide pg-workflow', 'aria-label': msg('Playground 任务', 'Playground task') },
    h('style', null, css + '.pg-form{display:grid;gap:8px;margin-top:10px}.pg-field{display:grid;gap:4px;font-size:12px}.pg-input{width:100%}.pg-confirm{margin-top:10px;padding-top:10px;border-top:1px solid var(--pg-line)}.pg-path{overflow-wrap:anywhere;white-space:pre-line}.pg-advanced{margin-top:10px}'),
    h('h3', { className: 'pg-brand' }, task ? `Playground · ${task.title}` : msg('Playground · 开始任务', 'Playground · Start task')),
    task ? h('p', { className: 'pg-note pg-path' }, msg(`赛题 ${task.challengeId} · ${cwd || task.cwd}`, `Challenge ${task.challengeId} · ${cwd || task.cwd}`)) : null,
    task?.mode === 'author' ? h(React.Fragment, null,
      h('p', { className: 'pg-note' }, msg('出题模式目前只支持本地准备。', 'Authoring mode currently supports local preparation only.')),
      h('button', { className: 'pg-button', disabled: taskControlDisabled, onClick: () => act({ action: 'mode', mode: 'participate' }) }, msg('切回参赛', 'Switch to participation'))) : null,
    task && task.mode !== 'author' ? h(React.Fragment, null,
      h('p', { className: 'pg-note' }, msg('提交会交给本任务的 Agent。Agent 按当前题目和官方要求选择 CLI 或 API，取得编号后关联并跟踪结果。', 'The task Agent submits through the official CLI or API according to the challenge requirements. It records the submission ID and tracks the result.')),
      materialReferences(taskControlDisabled || active),
      h('div', { className: 'pg-actions' },
        h('button', { className: 'pg-button pg-primary', disabled: taskControlDisabled || active || pendingQuota, onClick: () => act({ action: 'request', ...files }) }, msg('提交', 'Submit')),
        receipt?.attemptId ? h('button', { className: 'pg-button', disabled: taskControlDisabled, onClick: () => act({ action: 'results' }) }, msg(`查询结果 #${receipt.attemptId}`, `Check result #${receipt.attemptId}`)) : null),
      historyCount && !showQuota ? h('p', { className: 'pg-note pg-submission-counts' }, historyCount) : null) : null,
    request ? h('div', { className: 'pg-confirm', role: 'status' },
      h('p', { className: 'pg-note' }, request.status === 'not_created' && request.recovery ? msg('已解除交接状态，服务器结果待核对', 'Handoff cleared. The server outcome still needs verification.') : stages[request.status] || request.status),
      request.policy?.announcement ? h('p', { className: 'pg-note' }, request.policy.announcement) : null,
      submissionCountsLine(request.counts) ? h('p', { className: 'pg-note' }, submissionCountsLine(request.counts)) : null,
      request.message ? h('p', { className: 'pg-note' }, request.reportedBy === 'agent' ? msg(`Agent 报告：${request.message}`, `Agent report: ${request.message}`) : request.message) : null,
      showQuota ? h(React.Fragment, null,
        h('p', { className: 'pg-confirm-impact' },
          h('span', { className: 'pg-badge', 'data-tone': 'warning' }, msg('等待你答复', 'Waiting for your reply')),
          msg(`${request.policy?.reasonText || '本次提交有配额风险'}。继续可能消耗提交名额。`, `${request.policy?.reasonText || 'This submission may count against your quota'}. Continuing may use a submission slot.`)),
        h('div', { className: 'pg-actions' },
          h('button', { className: 'pg-button pg-risk', disabled: decisionDisabled, onClick: () => act({ action: 'confirm_quota', requestId: request.requestId }) }, msg('知悉配额风险，继续本次提交', 'Accept quota risk and continue')))) : null,
      canCancel ? h('button', { className: 'pg-button', disabled: decisionDisabled, onClick: () => act({ action: 'cancel', requestId: request.requestId }) }, msg('取消本次请求', 'Cancel this request')) : null) : null,
    receipt ? h('details', { className: 'pg-raw' },
      h('summary', null, `${t('progress.attempt')} #${receipt.attemptId ?? '—'} · ${progress.badgeText} · ${progress.stageText} · ${progress.scoreText}`),
      h(PlaygroundToolCard, { phase: 'result', block: { meta: { playground: receipt } }, toolName: 'playground_get_attempt', t })) : null,
    error ? h('p', { className: 'pg-error', role: 'alert' }, error) : null,
    running ? h('p', { className: 'pg-note' }, msg('此会话正在执行任务。取消生成不能撤回已经发生的服务器写入。', 'This chat is running a task. Stopping generation cannot undo completed server writes.')) : null,
    !allowed ? h('p', { className: 'pg-note' }, msg('当前连接没有此会话的操作权限。', 'This connection cannot perform actions in this chat.')) : null);
}

function SelectedTask({ session, projection, attempts, useSessionAccess, refreshProjections, ...props }) {
  const allowed = useSessionAccess(session.id, 'commands/execute');
  const scope = useRequestScope([session.id, props.account, props.activeView, refreshProjections]);
  const [failure, setFailure] = React.useState({});
  const error = failure.scope === scope ? failure.message : '';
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
    return h('p', { className: 'pg-error', role: 'alert' }, error || projection.error?.message || msg('请先在 DSH 中打开此会话，完成会话迁移后再继续。', 'Open this chat in DSH to complete its migration before continuing.'));
  }
  if (projection?.state !== 'ready') return h('p', { className: 'pg-note', role: 'status' }, msg('正在读取任务状态…', 'Loading task status…'));
  const task = projection.values.playgroundTask;
  const receipt = withLatestAttempt(task, attempts, session.id);
  return h(TaskWorkflow, { ...props, sessionId: session.id, state: receipt === task?.receipt ? task : { ...task, receipt },
    cwd: projection.values.workingDirectory || session.cwd || task?.task?.cwd, workspaceId: props.workspaceId ?? session.workspaceId,
    running: session.running, allowed, refreshProjections });
}

export { SelectedTask, TaskWorkflow };
