import { currentLanguage, msg, usePluginLanguage } from '../shared/preferences.js';
import { resolveText } from '../shared/locale.js';
import { webRootOf } from '../shared/display.js';
import * as React from 'react';
import { h } from '../shared/react.js';
import { useDisplayedDiagnostic } from '../settings/diagnostics.js';
import { useRequestScope } from '../shared/request-scope.js';
import { receiptProgress, submissionCountsLine, submissionLimitsOf, withLatestAttempt } from './attempts.js';
import { css } from '../shared/styles.js';
import { matchingSubmissionChange, needsQuotaDecision, submissionBelongsTo, submissionContext, submissionVersion } from './submit-evidence.js';
import { formatLifecycleTime } from '../catalog/lifecycle.js';
import { PlaygroundToolCard } from '../cards/tool.js';

const noSubscription = () => () => {};
const activeSubmissionStatuses = ['dispatching', 'dispatched', 'created', 'unknown'];
const cancellableStatuses = ['awaiting_user', ...activeSubmissionStatuses];
const materialReferenceKeys = ['outputs_path', 'bundle_path', 'trace_path', 'manifest_path'];
const POLICY_REASON_TEXT = {
  statement_limit: ['题面写了提交次数限制', 'The challenge statement specifies a submission limit'],
  quota_used_today: ['今天已有占名额的提交', 'Today already has a submission counted toward quota'],
  platform_limit: ['平台曾返回提交次数上限（HTTP 429）', 'The platform returned a submission limit error (HTTP 429)'],
  challenge_unstarted: ['该赛题尚未开赛', 'This challenge has not started yet'],
  challenge_closed: ['该赛题已截止或已关闭', 'This challenge is closed or past its deadline'],
};
const HOST_REASON_ZH_TO_EN = new Map(Object.values(POLICY_REASON_TEXT));
const HOST_ANNOUNCEMENT_RE = /^将以(Agent 账号|本人账号)向「(.*)」[（(]([^）)]+)[）)]新建提交（(.+)；题面(写了|没有写)次数限制(；赛题尚未开赛|；赛题已截止或已关闭)?）$/;
const HOST_COUNTED_RE = /^今天(已核实|已提交) (\d+) 次，(占名额次数未知|占名额 (\d+) 次)(（可能不完整）)?$/;
const RECOVERY_WITH_IDS_RE = /^已解除本次交接状态。这不会停止 Agent，也不撤回任何已发生的服务器写入。提交编号 (#\d+(?:、#\d+)*) 仍保留并跟踪。再次提交前先核对原请求，不要盲目另建。$/;
const SUBMISSION_MESSAGES = new Map([
  ['操作已取消，未派发请求。', 'Canceled. No request was dispatched.'],
  ['无法重新核实所选任务、工作区或浏览器权限，未派发提交。请重新选择方案。', 'Could not re-verify the selected task, workspace, or browser permissions. Submission was not dispatched. Choose a solution again.'],
  ['宿主拒绝了本次交接，未启动这次提交。', 'The host rejected this handoff. No submission was started.'],
  ['宿主没有确认接收本次请求。', 'The host did not confirm receiving this request.'],
  ['已交给本任务 Agent。尚未取得新的提交编号。', 'Handed off to the task Agent. Awaiting a submission ID.'],
  ['已交给当前工作区主控安排提交。尚未取得新的提交编号。', 'Handed off to the active workspace controller to arrange submission. Awaiting a submission ID.'],
  ['交接结果未知。请先核对任务对话和已有提交，不能直接再次创建。', 'The handoff outcome is unknown. Check the task chat and existing submissions before creating another.'],
  ['用户取消交接，未向 Agent 派发这次提交请求。', 'Canceled by user. The submission request was not sent to the Agent.'],
  ['配额请求已失效，未派发提交。请重新发起请求。', 'The quota confirmation expired before dispatch. Start the request again.'],
  ['配额请求已失效，未派发提交。', 'The quota confirmation expired before dispatch.'],
  ['账号、任务、材料引用或提交次数已变化，请重新请求提交并核对。', 'The account, task, material references, or submission counts changed. Request the submission again and review.'],
  ['待确认的提交请求或材料引用已变化，请重新核对。', 'The pending submission request or material references changed. Review again.'],
  ['当前提交操作仍在处理，请等待交接结果。', 'The current submission action is still running. Wait for the handoff result.'],
  ['本宿主仍在派发这次请求，请等待交接结果后再取消。', 'This host is still dispatching the request. Wait for the handoff result before canceling.'],
  ['这次请求当前不能取消。取消不能撤回服务器写入。', 'This request cannot be canceled now. Cancellation cannot undo server writes.'],
  ['本次请求仍在处理或结果未知，请先核对，不重复派发。', 'This request is still in progress or its outcome is unknown. Check it first instead of dispatching again.'],
  ['未知提交操作。', 'Unknown submission action.'],
  ['本次提交有配额风险，请在工作台答复后继续。尚未派发给 Agent。', 'This submission carries quota risk. Reply in the workbench to continue. It has not been sent to the Agent.'],
  ['该赛题尚未开赛，请在工作台确认后继续。尚未派发给 Agent。', 'This challenge has not started yet. Confirm in the workbench to continue. It has not been sent to the Agent.'],
  ['该赛题已截止或已关闭，请在工作台确认后继续。尚未派发给 Agent。', 'This challenge is closed or past its deadline. Confirm in the workbench to continue. It has not been sent to the Agent.'],
  ['无法核对原提交账号、平台或工作区，请重新请求提交。', 'Could not verify the original submission account, platform, or workspace. Request the submission again.'],
  ['无法核对提交账号，未派发请求。', 'Could not verify the submission account. The request was not dispatched.'],
  ['请在已有的参赛任务对话中提交。', 'Submit from an existing participation task chat.'],
  ['无法读取当前任务的题目要求，未派发提交。', 'Could not read the challenge requirements for this task. Submission was not dispatched.'],
  ['宿主的任务交接能力不可用，未派发本次请求。', 'The host handoff service is unavailable. The request was not dispatched.'],
  ['任务或回执的平台地址与当前平台不一致，请核对原任务的平台设置。', 'The task or receipt platform differs from the current platform. Check the original task platform settings.'],
  ['任务与回执的赛题不一致，请核对原回执。', 'The task challenge does not match its receipt. Check the original receipt.'],
  ['此对话是工作区主控。请在独立的赛题任务对话中管理赛题、记录材料引用或请求提交。', 'This chat is the workspace controller. Manage the challenge, record material references, or request submission in a separate challenge task chat.'],
  ['当前账号已更改，请重新核对登录状态。', 'The current account changed. Re-check your sign-in status.'],
  ['已解除本次交接状态。这不会停止 Agent，也不撤回任何已发生的服务器写入。服务器是否创建过提交仍需核对。再次提交前先核对原请求，不要盲目另建。', 'Handoff cleared. This does not stop the Agent or undo completed server writes. Check whether a submission was created on the server before submitting again.'],
  ['Agent 未提供进一步详情。', 'The Agent provided no further details.'],
]);

function localizeSubmissionMessage(value) {
  if (typeof value !== 'string' || !value) return '';
  if (currentLanguage() !== 'en') return value;
  const mapped = SUBMISSION_MESSAGES.get(value);
  if (mapped) return mapped;
  const recovery = RECOVERY_WITH_IDS_RE.exec(value);
  if (recovery) {
    const ids = recovery[1].replace(/、/g, ', ');
    return `Handoff cleared. This does not stop the Agent or undo completed server writes. Submission IDs ${ids} remain tracked. Verify the original request before submitting again.`;
  }
  return value;
}

function policyAnnouncementText(policy) {
  const raw = policy?.announcement;
  if (typeof raw !== 'string' || !raw) return '';
  if (currentLanguage() !== 'en') return raw;
  const match = HOST_ANNOUNCEMENT_RE.exec(raw);
  if (!match) return raw;
  const [, identityZh, title, id, countedZh, statementZh, lifecycleZh] = match;
  const identity = identityZh === 'Agent 账号' ? 'an Agent account' : 'your account';
  let counted;
  if (countedZh === '今天的提交次数未能读取') {
    counted = 'today’s submission count could not be read';
  } else {
    const countedMatch = HOST_COUNTED_RE.exec(countedZh);
    if (!countedMatch) return raw;
    const [, verbZh, total, quotaZh, quotaCount, partialZh] = countedMatch;
    const verb = verbZh === '已核实' ? 'verified' : 'submitted';
    const quota = quotaZh === '占名额次数未知' ? 'quota usage unknown' : `${quotaCount} counted toward quota`;
    counted = `${total} ${verb} today, ${quota}${partialZh ? ' (may be incomplete)' : ''}`;
  }
  const statement = statementZh === '写了' ? 'statement specifies a limit' : 'no limit stated in challenge';
  const lifecycle = lifecycleZh === '；赛题尚未开赛' ? '; challenge has not started yet'
    : lifecycleZh === '；赛题已截止或已关闭' ? '; challenge is closed or past its deadline' : '';
  return `A new submission will be created with ${identity} for “${title}” (${id}) (${counted}; ${statement}${lifecycle}).`;
}

function policyReasonText(policy) {
  const codes = Array.isArray(policy?.reasons) ? policy.reasons : [];
  if (codes.length && codes.every((reason) => Object.hasOwn(POLICY_REASON_TEXT, reason))) {
    const mapped = codes.map((reason) => POLICY_REASON_TEXT[reason]);
    return msg(mapped.map(([zh]) => zh).join('；'), mapped.map(([, en]) => en).join('; '));
  }
  const raw = typeof policy?.reasonText === 'string' ? policy.reasonText : '';
  if (!raw) return msg('本次提交有配额风险', 'This submission may count against your quota');
  if (currentLanguage() !== 'en') return raw;
  const parts = raw.split('；');
  if (parts.some((part) => HOST_REASON_ZH_TO_EN.has(part))) {
    return parts.map((part) => HOST_REASON_ZH_TO_EN.get(part) ?? part).join('; ');
  }
  return raw;
}

function submissionRequestMessage(request, { prefixAgent = false } = {}) {
  const text = localizeSubmissionMessage(request?.message);
  if (!text) return '';
  return prefixAgent && request?.reportedBy === 'agent'
    ? msg(`Agent 报告：${text}`, `Agent report: ${text}`)
    : text;
}

function savedMaterialReferences(materials) {
  if (!materials || typeof materials !== 'object' || Array.isArray(materials)) return;
  const entries = Object.entries(materials);
  if (entries.some(([key, path]) => !materialReferenceKeys.includes(key) || typeof path !== 'string'
    || !path.trim() || path.length > 32768 || /[\p{Cc}\p{Bidi_Control}\u2028\u2029]/u.test(path))) return;
  return Object.fromEntries(entries);
}

function useAttentionPresence(report, present) {
  React.useLayoutEffect(() => {
    if (!report || !present) return;
    report(true);
    return () => report(false);
  }, [report, present]);
}

function TaskWorkflow({ sessionId, state, cwd, workspaceId, expectedWorkspaceId, running, allowed, run, submission, t: hostText, inline, renderInline, historyCount,
  account, platformBase, authorizationScope, activeView = true, diagnostics, suppressError, submissionChanges, rail, controllerDetail, controllerMode = false, compactHeader = false, compactSubmit = false, quotaPreview, extraOptions, refreshProjections, completionScope, reportAttention, evaluationReview, openEvaluationChat, children }) {
  usePluginLanguage();
  const t = resolveText(hostText);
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
  const context = submissionContext({ account, platformBase, workspaceId, sessionId, task });
  const identity = useRequestScope([...context, taskPlatform, cwd, activeView, rail && authorizationScope]);
  const submissionKey = JSON.stringify(context);
  const projectedVersion = submissionVersion(state?.submission);
  const readShared = () => matchingSubmissionChange(submissionChanges?.getSnapshot(), submissionKey, projectedVersion);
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
  const controlsScope = useRequestScope([operation, running, request?.requestId, request?.status, JSON.stringify(files), review?.id, review?.taskLabel, review?.artifact, review?.completedAt, reviewedMaterialsVersion]);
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
      const runInput = !mutatesSubmission && controllerMode && task?.challengeId && input.challenge_id === undefined
        ? { ...input, challenge_id: task.challengeId }
        : input;
      const result = mutatesSubmission ? await submission({ ...input, sessionId }) : await run(sessionId, runInput);
      if (!sharedIsCurrent() || (input.requestId && result.submission && result.submission.requestId !== input.requestId)) {
        if (isCurrent()) update({ busy: false });
        return;
      }
      if (isCurrent()) {
        update({
          busy: false,
          submissionFailure: result.ok === false && submits,
          error: result.ok === false ? localizeSubmissionMessage(result.error?.message || result.note) || msg('操作未完成', 'Operation did not finish') : '',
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
    if (input.action === 'confirm_quota' && review && (!reviewedMaterials
      || JSON.stringify(input.expectedMaterials) !== reviewedMaterialsVersion)) return;
    if (input.action === 'cancel' && (!canCancel || input.requestId !== request.requestId)) return;
    const action = operation.begin('action');
    if (!action) return;
    update({ busy: true, error: '', submissionFailure: false });
    try { await execute(input, action.isCurrent, completionScope?.isCurrent ?? action.isCurrent); }
    finally { action.finish(); }
  };
  const requestReasons = Array.isArray(request?.policy?.reasons) ? request.policy.reasons : [];
  const hasQuotaReason = requestReasons.some((reason) => !['challenge_unstarted', 'challenge_closed'].includes(reason));
  const lifecycleReason = requestReasons.includes('challenge_unstarted') ? 'unstarted'
    : requestReasons.includes('challenge_closed') ? 'closed' : undefined;
  const lifecycleOnly = Boolean(lifecycleReason && !hasQuotaReason);
  const lifecycleTime = lifecycleReason === 'unstarted' && request?.challengeStartsAt
    ? formatLifecycleTime(request.challengeStartsAt)
    : lifecycleReason === 'closed' && request?.challengeEndsAt
      ? formatLifecycleTime(request.challengeEndsAt)
      : '';
  const lifecycleConfirmExplanation = lifecycleReason === 'unstarted'
    ? (lifecycleTime
      ? msg(`该赛题尚未开赛（开赛时间：${lifecycleTime}）。本地准备不受影响；若现在提交，平台可能拒绝或暂不计入正式成绩。`,
        `This challenge has not started yet (opens ${lifecycleTime}). Local preparation is still available; submitting now may be rejected or excluded from official scoring.`)
      : msg('该赛题尚未开赛。本地准备不受影响；若现在提交，平台可能拒绝或暂不计入正式成绩。',
        'This challenge has not started yet. Local preparation is still available; submitting now may be rejected or excluded from official scoring.'))
    : lifecycleReason === 'closed'
      ? (lifecycleTime
        ? msg(`该赛题已截止（截止时间：${lifecycleTime}）。本地练习不受影响；若现在提交，平台可能拒收或仅计为赛后评分。`,
          `This challenge is closed (deadline: ${lifecycleTime}). Local practice is still allowed; submitting now may be rejected or only late-scored by the platform.`)
        : msg('该赛题已截止或已关闭。本地练习不受影响；若现在提交，平台可能拒收或仅计为赛后评分。',
          'This challenge is closed or past its deadline. Local practice is still allowed; submitting now may be rejected or only late-scored by the platform.'))
      : '';
  const confirmButtonLabel = lifecycleOnly
    ? (lifecycleReason === 'unstarted'
      ? msg('确认仍要提交（尚未开赛）', 'Confirm submission anyway (not started)')
      : msg('确认仍要提交（已截止）', 'Confirm submission anyway (closed)'))
    : msg('知悉配额风险，继续本次提交', 'Accept quota risk and continue');
  const quotaCard = React.useId();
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
      lifecycleConfirmExplanation ? h('p', null, lifecycleConfirmExplanation) : null,
      h('p', null, msg('今天已占名额', 'Quota used today'), ' ', counts?.counted ?? '—', ' / ', limit ?? '—'),
      h('p', null, msg('本题累计提交', 'Challenge submissions'), ' ', counts?.lifetime ?? '—'),
      h('div', { className: 'pg-actions' },
        h('button', { type: 'button', className: 'pg-button pg-risk', disabled: decisionDisabled,
          onClick: () => act({ action: 'confirm_quota', requestId: request.requestId }) }, msg('确认提交', 'Confirm submission')),
        h('button', { type: 'button', className: 'pg-button', disabled: decisionDisabled,
          onClick: () => act({ action: 'cancel', requestId: request.requestId }) }, msg('取消本次请求', 'Cancel this request'))),
      error ? h('p', { className: 'pg-error', role: 'alert' }, error) : null);
  }
  const stages = { awaiting_user: lifecycleOnly ? msg('等待你确认赛题状态后提交，尚未派发', 'Awaiting your confirmation on challenge status before dispatch') : msg('等待配额答复，尚未派发', 'Awaiting your quota decision before dispatch'), dispatching: msg('正在交接', 'Handing off'), dispatched: msg('已派发给 Agent，尚未取得新编号', 'Sent to the Agent. Awaiting a submission ID.'),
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
  const materialReferenceNote = h('p', { className: 'pg-note' }, msg('必需材料与格式以题面为准。留空不代表材料已经齐全。这里只传递路径，不读取内容或检查格式。', 'The statement specifies the required materials and formats. Leaving these blank does not confirm the materials are complete. Only paths are passed. Contents and formats are unchecked.'));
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
    const inputsDisabled = taskControlDisabled || active || risk;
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
    const cancel = canCancel ? h('button', { type: 'button', className: 'pg-button', disabled: decisionDisabled,
      onClick: () => act({ action: 'cancel', requestId: request.requestId }) }, msg('取消本次请求', 'Cancel this request')) : null;
    const controls = task?.mode === 'author' ? h('button', { className: 'pg-button', disabled: taskControlDisabled, onClick: () => act({ action: 'mode', mode: 'participate' }) }, msg('切回参赛', 'Switch to participation'))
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
      : task && (risk ? h('section', { className: 'pg-submit-risk', ...reviewAttributes, 'aria-label': lifecycleOnly
          ? (lifecycleReason === 'unstarted' ? msg('赛题尚未开赛，提交前请确认', 'Challenge not started yet — confirm submission') : msg('赛题已截止，提交前请确认', 'Challenge closed — confirm submission'))
          : msg('本次提交有配额风险', 'Submission quota risk') },
        h('header', null, h('span', { 'aria-hidden': true }, '⚠'), h('div', null,
          h('h2', null, lifecycleOnly
            ? (lifecycleReason === 'unstarted' ? msg('赛题尚未开赛，提交前请确认', 'Challenge not started yet — confirm submission') : msg('赛题已截止，提交前请确认', 'Challenge closed — confirm submission'))
            : msg('本次提交有配额风险', 'Submission quota risk')),
          h('p', null, [
            lifecycleConfirmExplanation,
            countText,
            limit?.source === 'statement'
              ? msg(`题面写明每人每天最多 ${limit.limit} 次。`, `The statement allows at most ${limit.limit} submissions per account per day.`) : '',
            lifecycleOnly ? '' : riskText,
          ].filter(Boolean).join(' ')),
          h('small', null, msg('来源', 'Source'), ' · ',
            (request.policy?.reasons || []).map((reason) => ({
              statement_limit: msg('题面写明', 'Challenge statement'), quota_used_today: msg('当前账号提交记录', 'Account submission history'),
              platform_limit: msg('平台曾返回 HTTP 429', 'Platform returned HTTP 429'),
              challenge_unstarted: msg('赛题尚未开赛', 'Challenge not started'),
              challenge_closed: msg('赛题已截止', 'Challenge closed'),
            })[reason]).filter(Boolean).join(' · ') || '—',
            limit?.source === 'statement' && limit.excerpt ? msg(`（原文：${limit.excerpt}）`, ` (“${limit.excerpt}”)`) : null))),
        h('dl', null, [
          [msg('今天已占名额', 'Quota used today'), counts?.counted == null ? '—' : limit ? `${counts.counted} / ${limit.limit}` : counts.counted],
          [msg('本题累计提交', 'Challenge submissions'), counts?.scope === 'current_account' ? counts.lifetime ?? '—' : '—'],
          [msg('上次最终分', 'Last final score') + (lastScore.scoreIsFinal && receipt?.attemptId ? ` · #${receipt.attemptId}` : ''), lastScore.score ?? '—'],
        ].map(([label, value]) => h('div', { key: label }, h('dd', null, value), h('dt', null, label)))),
        referenceFields,
        h('div', { className: 'pg-submit-risk-actions' },
          !review || reviewedMaterials ? h('button', { type: 'button', className: 'pg-button pg-risk', disabled: decisionDisabled,
            onClick: () => act({ action: 'confirm_quota', requestId: request.requestId,
              ...(review ? { expectedMaterials: reviewedMaterials } : {}) }) },
          confirmButtonLabel) : null,
          cancel, h('small', null, announcement)))
        : h('section', { className: 'pg-submit-request', ...reviewAttributes }, referenceFields,
          h('div', { className: 'pg-actions' },
            h('button', { type: 'button', className: 'pg-button pg-primary', disabled: taskControlDisabled || active || pendingQuota,
              'data-action': review ? 'confirm-evaluation-submission' : undefined, onClick: requestSubmission },
            review ? msg('确认提交评测', 'Confirm evaluation submission') : msg('提交', 'Submit')),
            cancel, h('p', { className: 'pg-note' }, stages[request?.status] || announcement)),
          request?.message ? h('p', { className: 'pg-note' }, submissionRequestMessage(request)) : null));
    return renderInline({ state, request, controls, error, allowed, showSubmissionCounts: Boolean(task && task.mode !== 'author' && !risk) });
  }
  const normalizedMaterials = (value) => Object.fromEntries(
    materialReferenceKeys
      .map((key) => [key, typeof value?.[key] === 'string' ? value[key].trim() : ''])
      .filter(([, path]) => Boolean(path)),
  );
  const previewData = quotaPreview?.status === 'ready' ? quotaPreview.data : undefined;
  const previewCounts = previewData?.counts?.scope === 'current_account' ? previewData.counts : undefined;
  const previewDayLimit = (previewData?.limits || previewCounts?.limits)
    ?.find((entry) => entry.period === 'day' && Number.isSafeInteger(entry.limit));
  const previewReasons = Array.isArray(previewData?.policy?.reasons) ? previewData.policy.reasons : [];
  const previewHasQuotaReason = previewReasons.some((reason) => !['challenge_unstarted', 'challenge_closed'].includes(reason));
  const previewLifecycleReason = previewReasons.includes('challenge_unstarted') ? 'unstarted'
    : previewReasons.includes('challenge_closed') ? 'closed' : undefined;
  const previewLifecycleOnly = Boolean(previewLifecycleReason && !previewHasQuotaReason);
  const previewAskFirst = Boolean(previewData?.policy?.askFirst);
  const previewMaterialsMatch = Boolean(
    previewData?.previewId
    && JSON.stringify(normalizedMaterials(files)) === JSON.stringify(normalizedMaterials(previewData.materials)),
  );
  const usePreviewConfirm = Boolean(compactSubmit && previewMaterialsMatch && previewAskFirst);
  const compactSubmitLabel = usePreviewConfirm
    ? (previewLifecycleOnly
      ? (previewLifecycleReason === 'unstarted'
        ? msg('确认仍要提交（尚未开赛）', 'Confirm submission anyway (not started)')
        : msg('确认仍要提交（已截止）', 'Confirm submission anyway (closed)'))
      : (controllerMode
        ? msg('确认并交给主控提交', 'Confirm and submit via controller')
        : msg('确认并提交', 'Confirm and submit')))
    : (controllerMode ? msg('交给主控提交', 'Submit via controller') : msg('提交', 'Submit'));
  const previewDrift = previewData?.policy?.credentialDrift;
  const previewDriftWarning = previewDrift?.status === 'account_mismatch'
    ? msg('注意：DSH 工作台与 Playground CLI 登录账号不一致，若通过 CLI 提交将记入 CLI 账号。',
      'Note: DSH workbench and Playground CLI are signed into different accounts. CLI submissions will use the CLI account.')
    : previewDrift?.status === 'cli_token_invalid'
      ? msg('注意：Playground CLI 凭据当前无效，若通过 CLI 提交请先重新登录或使用 API。',
        'Note: Playground CLI credentials are invalid. Re-authenticate the CLI or use the API.')
      : '';
  const previewAccountText = previewData?.expectedAccount
    ? (previewData.expectedAccount.userType === 'agent'
      ? msg(`Agent 账号${previewData.expectedAccount.name ? ` · ${previewData.expectedAccount.name}` : ''}`,
        `Agent account${previewData.expectedAccount.name ? ` · ${previewData.expectedAccount.name}` : ''}`)
      : msg(`本人账号${previewData.expectedAccount.name ? ` · ${previewData.expectedAccount.name}` : ''}`,
        `Your account${previewData.expectedAccount.name ? ` · ${previewData.expectedAccount.name}` : ''}`))
    : '';
  const compactSubmitClass = usePreviewConfirm ? 'pg-button pg-risk' : 'pg-button pg-primary';
  const compactQuotaPreview = compactSubmit && task && task.mode !== 'author' && !showQuota && !active ? (
    quotaPreview?.status === 'loading'
      ? h('div', { className: 'pg-submit-quota', 'data-tone': 'loading', role: 'status' },
        h('span', null, msg('正在核对今日配额…', 'Checking today’s quota…')))
      : previewData
        ? h('div', { className: 'pg-submit-quota', 'data-tone': previewAskFirst || previewDriftWarning ? 'warning' : 'neutral' },
          h('strong', null, previewLifecycleOnly
            ? (previewLifecycleReason === 'unstarted'
              ? msg('赛题尚未开赛（已自动核对）', 'Challenge not started (checked)')
              : msg('赛题已截止（已自动核对）', 'Challenge closed (checked)'))
            : msg('今日配额概况（已自动核对）', 'Today’s quota (checked)')),
          h('div', { className: 'pg-submit-quota-stats' },
            h('span', null, msg('今日占名额', 'Quota used today'), ' ',
              previewCounts?.counted == null ? '—' : previewDayLimit ? `${previewCounts.counted} / ${previewDayLimit.limit}` : String(previewCounts.counted)),
            h('span', null, msg('本题累计', 'Challenge total'), ' ',
              previewCounts?.lifetime == null ? '—' : msg(`${previewCounts.lifetime} 次`, String(previewCounts.lifetime))),
            previewAccountText ? h('span', null, previewAccountText) : null),
          h('p', { className: 'pg-submit-quota-note' }, previewLifecycleReason === 'unstarted'
            ? msg('该赛题尚未开赛，现在提交可能被平台拒收或暂不计入正式成绩。', 'This challenge has not started yet. Submitting now may be rejected or excluded from official scoring.')
            : previewLifecycleReason === 'closed'
              ? msg('该赛题已截止或已关闭，现在提交可能被拒收或仅计为赛后评分。', 'This challenge is closed. Submitting now may be rejected or only late-scored.')
              : previewDayLimit?.source === 'statement'
                ? msg(`题面写明每人每天最多 ${previewDayLimit.limit} 次，继续提交会消耗 1 次名额。`, `The statement allows up to ${previewDayLimit.limit} submissions per day. Continuing uses 1 slot.`)
                : previewAskFirst
                  ? msg(`${policyReasonText(previewData.policy)}，继续可能消耗提交名额。`, `${policyReasonText(previewData.policy)}. Continuing may use a submission slot.`)
                  : (controllerMode
                    ? msg('当前无已知限额风险，提交将交由当前主控安排并跟踪编号。', 'No known quota risk. The active controller will handle submission and track the ID.')
                    : msg('当前无已知限额风险，提交将交由本任务 Agent 执行并跟踪编号。', 'No known quota risk. This task Agent will submit and track the ID.'))),
          previewDriftWarning ? h('p', { className: 'pg-submit-quota-note' }, previewDriftWarning) : null)
        : quotaPreview?.status === 'error'
          ? h('p', { className: 'pg-note' }, msg('未能预查今日配额，点击提交时将实时核对。', 'Could not preview quota. It will be checked when you submit.'))
          : null
  ) : null;
  const compactMoreOptions = compactSubmit ? h('details', { className: 'pg-submit-more' },
    h('summary', null, extraOptions
      ? msg('更多选项（指定材料路径 / 仅运行官方预检）', 'More options (material paths / official validation only)')
      : msg('更多选项（指定材料路径）', 'More options (material paths)')),
    h('div', { className: 'pg-form' }, ...materialReferenceInputs(taskControlDisabled || active)),
    materialReferenceNote,
    extraOptions ? h('div', { className: 'pg-submit-more-action' }, extraOptions) : null) : null;
  return h('section', { className: compactSubmit ? 'pg-workflow pg-workflow-plain' : 'pg-guide pg-workflow', 'aria-label': msg('Playground 任务', 'Playground task') },
    h('style', null, css + '.pg-form{display:grid;gap:8px;margin-top:10px}.pg-field{display:grid;gap:4px;font-size:12px}.pg-input{width:100%}.pg-confirm{margin-top:12px;padding-top:12px;border-top:1px solid var(--pg-line)}.pg-path{overflow-wrap:anywhere;white-space:pre-line}.pg-advanced{margin-top:10px}.pg-workflow-plain{display:grid;gap:12px;min-width:0;color:var(--pg-text)}.pg-workflow-plain .pg-actions{margin-top:0}.pg-workflow-plain .pg-note{margin:0}.pg-submit-quota{display:grid;gap:6px;padding:10px 12px;border:1px solid var(--pg-line);border-radius:var(--pg-r8);background:var(--pg-inset);font-size:12px}.pg-submit-quota[data-tone=warning]{border-color:var(--pg-warning-line);background:var(--pg-warning-soft)}.pg-submit-quota[data-tone=warning]>strong{color:var(--pg-warning)}.pg-submit-quota>strong{font-size:12.5px;font-weight:600;color:var(--pg-text)}.pg-submit-quota-stats{display:flex;flex-wrap:wrap;gap:6px 16px;font-family:var(--pg-font-mono);font-size:12px;font-variant-numeric:tabular-nums;color:var(--pg-text)}.pg-submit-quota-note{margin:0;font-size:12px;line-height:1.5;color:var(--pg-muted)}.pg-submit-more{border-top:1px solid var(--pg-line);padding-top:10px;font-size:12px;color:var(--pg-muted)}.pg-submit-more>summary{cursor:pointer;user-select:none;color:var(--pg-muted);font-size:12px;line-height:1.4}.pg-submit-more>summary:hover{color:var(--pg-text)}.pg-submit-more>summary:focus-visible{outline:2px solid var(--pg-accent);outline-offset:2px;border-radius:var(--pg-r4)}.pg-submit-more-action{margin-top:10px;padding-top:10px;border-top:1px solid var(--pg-line)}'),
    compactHeader || compactSubmit ? null : h('h3', { className: 'pg-brand' }, task ? `Playground · ${task.title}` : msg('Playground · 开始任务', 'Playground · Start task')),
    controllerDetail && showQuota ? h('a', { className: 'pg-button', href: '#' + quotaCard },
      lifecycleOnly ? msg('等你处理 · 确认赛题状态后提交', 'Needs your attention · Confirm submission status') : msg('等你处理 · 查看配额答复', 'Needs your attention · Review quota decision')) : null,
    task && !controllerDetail && !compactSubmit ? h('p', { className: 'pg-note pg-path' }, msg(`赛题 ${task.challengeId} · ${cwd || task.cwd}`, `Challenge ${task.challengeId} · ${cwd || task.cwd}`)) : null,
    task?.mode === 'author' ? h(React.Fragment, null,
      h('p', { className: 'pg-note' }, msg('出题模式目前只支持本地准备。', 'Authoring mode currently supports local preparation only.')),
      h('button', { className: 'pg-button', disabled: taskControlDisabled, onClick: () => act({ action: 'mode', mode: 'participate' }) }, msg('切回参赛', 'Switch to participation'))) : null,
    task && task.mode !== 'author' ? h(React.Fragment, null,
      compactSubmit ? compactQuotaPreview : h('p', { className: 'pg-note' }, msg('提交会交给本任务的 Agent。Agent 按当前题目和官方要求选择 CLI 或 API，取得编号后关联并跟踪结果。', 'The task Agent submits through the official CLI or API according to the challenge requirements. It records the submission ID and tracks the result.')),
      compactSubmit ? null : materialReferences(taskControlDisabled || active),
      h('div', { className: 'pg-actions' },
        h('button', {
          type: 'button',
          className: compactSubmit ? compactSubmitClass : 'pg-button pg-primary',
          disabled: taskControlDisabled || active || pendingQuota,
          onClick: () => act({
            action: 'request',
            ...files,
            ...(usePreviewConfirm ? { previewId: previewData.previewId } : {}),
          }),
        }, compactSubmit ? compactSubmitLabel : msg('提交', 'Submit')),
        receipt?.attemptId ? h('button', { className: 'pg-button', disabled: taskControlDisabled, onClick: () => act({ action: 'results' }) }, msg(`查询结果 #${receipt.attemptId}`, `Check result #${receipt.attemptId}`)) : null,
        children),
      historyCount && !showQuota ? h('p', { className: 'pg-note pg-submission-counts' }, historyCount) : null,
      compactSubmit ? compactMoreOptions : null) : null,
    request ? h('div', { className: 'pg-confirm', role: 'status',
      ...(controllerDetail && showQuota ? { id: quotaCard, tabIndex: -1 } : {}) },
      h('p', { className: 'pg-note' }, request.status === 'not_created' && request.recovery ? msg('已解除交接状态，服务器结果待核对', 'Handoff cleared. The server outcome still needs verification.') : stages[request.status] || request.status),
      request.policy?.announcement ? h('p', { className: 'pg-note' }, policyAnnouncementText(request.policy)) : null,
      submissionCountsLine(request.counts) ? h('p', { className: 'pg-note' }, submissionCountsLine(request.counts)) : null,
      request.message ? h('p', { className: 'pg-note' }, submissionRequestMessage(request, { prefixAgent: true })) : null,
      showQuota ? h(React.Fragment, null,
        h('p', { className: 'pg-confirm-impact' },
          h('span', { className: 'pg-badge', 'data-tone': 'warning' }, msg('等待你答复', 'Waiting for your reply')),
          lifecycleOnly
            ? (lifecycleConfirmExplanation || msg(`${policyReasonText(request.policy)}。`, `${policyReasonText(request.policy)}.`))
            : lifecycleReason
              ? msg(`${policyReasonText(request.policy)}。继续可能消耗提交名额，且平台可能拒收或计为赛后评分。`, `${policyReasonText(request.policy)}. Continuing may use a submission slot and may be rejected or late-scored.`)
              : msg(`${policyReasonText(request.policy)}。继续可能消耗提交名额。`, `${policyReasonText(request.policy)}. Continuing may use a submission slot.`)),
        h('div', { className: 'pg-actions' },
          h('button', { className: 'pg-button pg-risk', disabled: decisionDisabled, onClick: () => act({ action: 'confirm_quota', requestId: request.requestId }) }, confirmButtonLabel))) : null,
      canCancel ? h('button', { className: 'pg-button', disabled: decisionDisabled, onClick: () => act({ action: 'cancel', requestId: request.requestId }) }, msg('取消本次请求', 'Cancel this request')) : null) : null,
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
