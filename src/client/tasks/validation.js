import * as React from 'react';
import { safeMessage } from '../shared/errors.js';
import { msg, usePluginLanguage } from '../shared/preferences.js';
import { h } from '../shared/react.js';

const statuses = {
  requesting: ['正在向主控发送请求', 'Sending request to controller'],
  controller_received: ['等待主控转交原任务', 'Waiting for the controller to forward the request'],
  forwarding: ['主控正在转交原任务', 'Controller is forwarding to the original task'],
  planning: ['已转交原任务，等待计划', 'Sent to the original task. Waiting for the plan.'],
  plan_ready: ['等待确认并派工', 'Awaiting confirmation to dispatch'],
  dispatching: ['正在派工', 'Dispatching validation'],
  running: ['已派给原任务，等待验证结果', 'Dispatched to the original task. Waiting for results.'],
  completed: ['验证已完成', 'Validation completed'],
  blocked: ['验证受阻', 'Validation blocked'],
  unknown: ['验证状态未知', 'Validation status unknown'],
};

const reasons = {
  attempt_result_changed: ['平台评分已更新，请刷新评分后核对。', 'The platform score changed. Refresh the score and review it.'],
  attempt_result_unverified: ['暂时无法核实这次提交的最终评分。', 'The final score for this submission could not be verified.'],
  attempt_owner_unverified: ['暂时无法核实这次提交属于当前账号。', 'This submission could not be verified for the current account.'],
  challenge_unverified: ['暂时无法读取这道题的官方题面。', 'The official challenge statement is unavailable.'],
  controller_unavailable: ['此工作区的主控对话暂不可用。', 'The controller for this workspace is unavailable.'],
  target_unverified: ['找不到已核实关联的原任务。', 'The linked original task could not be verified.'],
  attempt_owner_ambiguous: ['多个任务关联了这次提交，无法确认原任务。', 'More than one task is linked to this submission.'],
  child_mode_unverified: ['原任务当前不支持续聊。', 'The original task cannot currently be resumed.'],
  permission_denied: ['当前连接无权读取或派发这个任务。', 'This connection cannot read or dispatch this task.'],
  prompt_refused: ['验证请求被拒绝。', 'The validation request was refused.'],
  child_delivery_unavailable: ['验证请求未送达原任务。', 'The validation request did not reach the original task.'],
  child_not_resumable: ['原任务无法续聊，验证请求未送达。', 'The original task could not be resumed. The validation request was not delivered.'],
  validation_unavailable: ['暂时无法核实发送内容，请重新检查。', 'The request details could not be verified. Check again.'],
  preview_changed: ['交接内容或原任务已变化，请重新检查后再发送。', 'The handoff details or original task changed. Check again before sending.'],
  identity_changed: ['Playground 账号已切换，请核对当前账号后再试。', 'The Playground account changed. Check the current account and try again.'],
  platform_changed: ['Playground 平台地址已变化，请核对当前连接。', 'The Playground platform address changed. Check the current connection.'],
  delivery_unknown: ['送达结果待核对。刷新只查询状态。', 'Delivery is uncertain. Refreshing only checks the status.'],
};

function receiptText(receipt) {
  if (!receipt) return null;
  const date = new Date(receipt.at);
  const time = Number.isNaN(date.getTime()) ? receipt.at : date.toLocaleString();
  return receipt.messageId ? `${time} · ${receipt.messageId}` : time;
}

function button(label, onClick, { primary = false, quiet = false, disabled, type = 'button', ref } = {}) {
  return h('button', { type, ref, disabled, onClick,
    className: 'pg-validation-button' + (primary ? ' is-primary' : quiet ? ' is-quiet' : '') }, label);
}

function fields(items) {
  const values = items.filter(([, value]) => value != null && value !== '');
  return values.length ? h('dl', { className: 'pg-validation-fields' }, values
    .map(([label, value]) => h('div', { key: label }, h('dt', null, label), h('dd', null, value)))) : null;
}

function details(label, body, props) {
  return h('details', { className: 'pg-validation-details', ...props }, h('summary', null, label), body);
}

export function ValidationContent({ text, renderFactorySlot }) {
  const fallback = h('p', { className: 'pg-validation-body' }, text);
  return h('div', { className: 'pg-controller-markdown pg-validation-markdown' },
    renderFactorySlot?.('conversation.chat.reasoning.content', { text, running: false }, { fallback }) ?? fallback);
}

function list(items, renderFactorySlot) {
  return items.length ? h('ol', { className: 'pg-validation-list' }, items.map((text, index) => h('li', { key: index },
    h(ValidationContent, { text, renderFactorySlot })))) : null;
}

function ValidationPreview({ context, loading, constraint, renderFactorySlot }) {
  const statement = context?.statement;
  const feedback = context?.feedback;
  const feedbackLines = typeof feedback === 'string' ? [feedback] : [
    feedback?.summary, feedback?.info !== feedback?.summary && feedback?.info,
    ...(feedback?.dimensions ?? []).map(({ label, score }) => [label, score].filter((part) => part != null).join(' · ')),
    ...(feedback?.milestones ?? []).map(({ id, level, weightPct, reason }) =>
      [id, level, weightPct == null ? null : `${weightPct}%`, reason].filter(Boolean).join(' · ')),
    ...(feedback?.details ?? []).map(({ label, value, score, note }) => [label, value, score, note].filter((part) => part != null).join(' · ')),
  ].filter(Boolean);
  return h('div', { className: 'pg-validation-preview', 'aria-busy': Boolean(loading) },
    h('p', { className: 'pg-validation-muted pg-validation-body', role: 'status' }, loading
      ? msg('正在核实发送内容…', 'Verifying request details…') : null),
    !loading && context ? fields([
      [msg('题面', 'Challenge statement'), h(React.Fragment, null,
        h('strong', null, context.challengeTitle || context.challengeId),
        statement?.text ? details(statement.excerpt ? msg('阅读题面摘录', 'Read statement excerpt') : msg('阅读题面全文', 'Read full statement'),
          h(ValidationContent, { text: statement.text, renderFactorySlot })) : null)],
      [msg('评分与反馈', 'Score and feedback'), h(React.Fragment, null,
        h('strong', null, `#${context.attemptId} · ${context.score}${context.scoreMax == null ? '' : ` / ${context.scoreMax}`}`),
        feedbackLines.length ? h('ul', { className: 'pg-validation-list' }, feedbackLines.map((text, index) =>
          h('li', { key: index }, text))) : null)],
      [msg('原任务', 'Original task'), h(React.Fragment, null,
        h('strong', null, context.taskLabel || context.taskId), ' ', h('code', null, context.taskId),
        context.materialReferences?.length ? h(React.Fragment, null,
          h('div', { className: 'pg-validation-muted' }, msg('已登记的材料引用', 'Registered material references')),
          h('ul', { className: 'pg-validation-list' }, context.materialReferences.map((reference, index) =>
            h('li', { key: index }, h('code', null, reference))))) : null)],
      [msg('你的限制', 'Your constraint'), constraint == null ? null
        : constraint?.trim() || msg('未填写（可选）', 'None entered (optional)')],
    ]) : null);
}

function ValidationProgress({ entry }) {
  const { deliveries, planReturnedAt, startedAt, completedAt, status, retryPlanning } = entry;
  const unknown = status === 'unknown';
  const stopped = status === 'blocked' || unknown;
  const planReturned = planReturnedAt || entry.plan;
  const resultReturned = completedAt || entry.result;
  const executionRequested = deliveries?.confirm || deliveries?.execute || startedAt || resultReturned
    || ['dispatching', 'running', 'completed'].includes(status) || (stopped && planReturned);
  const missing = msg('没有回执', 'No receipt recorded');
  const notStarted = msg('等待前一步', 'Waiting for the previous step');
  const uncertain = msg('送达尚未确定', 'Delivery is unconfirmed');
  const refused = msg('未送达，可重试', 'Not delivered. You can retry.');
  return h('div', { className: 'pg-validation-progress' },
    details(msg('查看转交进度与回执', 'View handoff progress and receipts'), fields([
      [msg('主控接收', 'Controller receipt'), receiptText(deliveries?.request) || (deliveries?.plan || planReturned ? missing
        : unknown ? uncertain : retryPlanning ? refused : stopped ? missing : msg('等待主控回执', 'Waiting for the controller receipt'))],
      [msg('转交原任务', 'Original task receipt'), receiptText(deliveries?.plan) || (planReturned ? missing
        : deliveries?.request && unknown ? uncertain : deliveries?.request && retryPlanning ? refused
          : stopped ? missing : deliveries?.request ? msg('等待原任务回执', 'Waiting for the original task receipt') : notStarted)],
      [msg('计划回传', 'Plan returned'), receiptText(planReturnedAt && { at: planReturnedAt })
        || (entry.plan ? msg('已收到计划', 'Plan received') : stopped ? missing
          : deliveries?.plan ? msg('等待原任务回传', 'Waiting for the original task') : notStarted)],
    ])),
    executionRequested ? details(msg('查看执行进度与回执', 'View execution progress and receipts'), fields([
      [msg('主控收到确认', 'Controller confirmation receipt'), receiptText(deliveries?.confirm)
        || (planReturned && unknown && !deliveries?.execute && !startedAt && !resultReturned ? uncertain : stopped || resultReturned ? missing
          : status === 'dispatching' ? msg('等待主控回执', 'Waiting for the controller receipt') : missing)],
      [msg('执行派工', 'Execution receipt'), receiptText(deliveries?.execute) || (startedAt || resultReturned ? missing
        : deliveries?.confirm && unknown ? uncertain : stopped ? missing
          : deliveries?.confirm ? msg('等待派工回执', 'Waiting for the dispatch receipt') : notStarted)],
      [msg('原任务开始执行', 'Original task began'), receiptText(startedAt && { at: startedAt }) || (resultReturned || stopped ? missing
        : deliveries?.execute ? msg('等待原任务开始', 'Waiting for the original task to start') : notStarted)],
      [msg('结果回传', 'Result returned'), receiptText(completedAt && { at: completedAt }) || (entry.result
        ? msg('已收到验证结果', 'Validation result received') : stopped ? missing
          : startedAt ? msg('等待验证结果', 'Waiting for validation results') : notStarted)],
    ])) : null);
}

function ValidationSubmissionReview({ entry, openSubmission }) {
  const [open, setOpen] = React.useState(false);
  const trigger = React.useRef(null);
  const reviewHeading = React.useRef(null);
  const reviewId = React.useId();
  const headingId = React.useId();
  React.useLayoutEffect(() => {
    if (open) reviewHeading.current?.focus();
  }, [open]);
  const close = () => {
    setOpen(false);
    trigger.current?.focus();
  };
  const artifact = entry.result?.artifact;
  return h('div', { className: 'pg-validation-review' },
    h('button', { type: 'button', ref: trigger, className: 'pg-validation-button' + (open ? '' : ' is-primary'), 'aria-expanded': open,
      'aria-controls': open ? reviewId : undefined, onClick: open ? close : () => setOpen(true) },
    msg('核对提交评测', 'Review evaluation submission')),
    open ? h('div', { id: reviewId, role: 'region', 'aria-labelledby': headingId, className: 'pg-validation-card',
      onKeyDown: (event) => {
        if (event.key !== 'Escape') return;
        event.stopPropagation();
        close();
      } },
    h('h3', { id: headingId, ref: reviewHeading, tabIndex: -1 }, msg('提交评测核对', 'Evaluation submission review')),
    fields([
      [msg('原任务', 'Original task'), h(React.Fragment, null, entry.taskLabel, ' ', h('code', null, entry.taskId))],
      [msg('待评测产物', 'Artifact for evaluation'), artifact || msg('原任务未报告产物。可前往原任务核对材料。', 'The original task reported no artifact. Open the task to check its materials.')],
      [msg('产物来源', 'Artifact source'), artifact && msg('原任务回传的名称，材料内容请在任务中核对。', 'Name reported by the original task. Check the material contents in that task.')],
    ]),
    h('div', { className: 'pg-validation-actions' },
      button(msg('前往提交评测', 'Go to evaluation submission'), () => { close(); openSubmission(); }, { primary: true }),
      button(msg('取消', 'Cancel'), close))) : null);
}

function ValidationPlan({ plan, ready, retry, confirm, busy, renderFactorySlot }) {
  const steps = list(plan.steps, renderFactorySlot);
  const body = steps || plan.criterion ? fields([
    [msg('步骤', 'Steps'), steps],
    [msg('判定标准', 'Success criterion'), plan.criterion && h(ValidationContent, { text: plan.criterion, renderFactorySlot })],
  ]) : null;
  return h('div', { className: 'pg-validation-card pg-validation-plan' },
    h('h3', null, msg('验证计划', 'Validation plan')),
    h(ValidationContent, { text: plan.summary, renderFactorySlot }),
    ready || !body ? body : details(msg('查看计划详情', 'View plan details'), body),
    ready && confirm ? h('div', { className: 'pg-validation-actions' },
      button(retry ? msg('重试派工', 'Retry dispatch') : msg('确认并派工', 'Confirm and dispatch'), confirm, { primary: true, disabled: busy })) : null);
}

function ValidationRecord({ result, note, saveNote, draft, setDraft, busy, renderFactorySlot }) {
  const [copyFeedback, setCopyFeedback] = React.useState(null);
  const noteId = React.useId();
  const editButton = React.useRef(null);
  const editor = React.useRef(null);
  const restoreFocus = React.useRef(false);
  const editing = draft !== undefined && Boolean(saveNote && setDraft);

  React.useEffect(() => {
    if (editing) editor.current?.focus();
    else if (restoreFocus.current) {
      restoreFocus.current = false;
      editButton.current?.focus();
    }
  }, [editing]);

  const closeEditor = () => {
    restoreFocus.current = true;
    setDraft(undefined);
  };
  const copy = async () => {
    setCopyFeedback(null);
    const lines = [result.summary, result.outcome,
      ...result.changes.map((change, index) => `${index + 1}. ${change}`),
      result.artifact && `${msg('产物', 'Artifact')} — ${result.artifact}`];
    try {
      await navigator.clipboard.writeText(lines.filter(Boolean).join('\n'));
      setCopyFeedback('copied');
    } catch {
      setCopyFeedback('failed');
    }
  };

  const changes = list(result.changes, renderFactorySlot);
  return h('div', { className: 'pg-validation-card pg-validation-record' },
    h('h3', null, msg('验证记录', 'Validation record')),
    h(ValidationContent, { text: result.summary, renderFactorySlot }),
    result.outcome ? h(ValidationContent, { text: result.outcome, renderFactorySlot }) : null,
    changes || result.artifact ? details(msg('展开原任务回传', 'View original task details'), fields([
      [msg('做过什么', 'Changes'), changes],
      [msg('产物', 'Artifact'), result.artifact],
    ])) : null,
    note || saveNote ? h('div', { className: 'pg-validation-note' },
      editing ? h('form', { className: 'pg-validation-form', onSubmit: async (event) => {
        event.preventDefault();
        if (!busy && await saveNote(draft.trim())) closeEditor();
      } },
      h('label', { htmlFor: noteId }, msg('你的备注', 'Your note')),
      h('textarea', { id: noteId, ref: editor, rows: 2, maxLength: 2000, value: draft, readOnly: busy,
        onChange: (event) => setDraft(event.target.value) }),
      h('div', { className: 'pg-validation-actions' },
        button(msg('保存备注', 'Save note'), undefined, { type: 'submit', disabled: busy }),
        button(msg('取消', 'Cancel'), closeEditor, { disabled: busy })))
        : h(React.Fragment, null,
          note ? fields([[msg('你的备注', 'Your note'), note]]) : null,
          saveNote && setDraft ? button(note ? msg('编辑备注', 'Edit note') : msg('补充备注', 'Add note'),
            () => setDraft(note ?? ''), { ref: editButton }) : null)) : null,
    h('div', { className: 'pg-validation-actions' },
      button(msg('复制验证结果', 'Copy validation result'), copy),
      h('span', { className: 'pg-validation-muted', role: 'status' },
        copyFeedback === 'copied' ? msg('已复制', 'Copied') : copyFeedback === 'failed' ? msg('无法复制验证结果', 'Could not copy validation result') : null)));
}

function ValidationEntry({ entry, pending, error, start, previewRequest, previewState, unavailableReason, analyzeWithController, confirm, refresh, saveNote, draft, saveDraft, openController, openScore, openSubmission, variant, readOnly = false, renderFactorySlot, headingRef }) {
  const heading = React.useId();
  const contentId = React.useId();
  const constraintId = React.useId();
  const localHeading = React.useRef(null);
  const headingFocus = headingRef ?? localHeading;
  const statusFocus = React.useRef(null);
  const constraint = draft?.constraint ?? entry?.constraint ?? '';
  const [working, setWorking] = React.useState(false);
  const [failure, setFailure] = React.useState(null);
  const [expansion, setExpansion] = React.useState(null);
  const busy = Boolean(pending || working);
  const status = entry?.status;
  const statusLabel = status === 'running' && entry.startedAt ? ['原任务已开始验证', 'The original task has started validation']
    : status && (Object.hasOwn(statuses, status) ? statuses[status] : statuses.unknown);
  const isController = variant === 'controller';
  const readOnlyScore = Boolean(readOnly && !isController);
  const retryExecution = status === 'blocked' && entry.retryExecution === true;
  const needsApproval = !readOnlyScore && (status === 'plan_ready' || retryExecution);
  const expanded = !isController || (expansion?.needsApproval === needsApproval ? expansion.open : needsApproval);
  const canPrepare = !readOnlyScore && Boolean(start || (previewRequest && (!entry || entry.retryPlanning)));
  const handoff = entry?.handoff;
  const canPreview = Boolean(handoff || (!readOnlyScore && previewRequest));
  const preview = !handoff && previewRequest ? previewState?.value : undefined;
  const checkingPreview = Boolean(!handoff && previewRequest && previewState?.loading);
  const previewBlocked = preview?.kind === 'blocked';
  const unlinkedFallback = Boolean(!isController && !entry && previewBlocked && preview.code === 'target_unverified');
  const pendingCheck = Boolean(!isController && (!entry || entry.retryPlanning) && (checkingPreview || (previewRequest && !preview)));
  const canSend = Boolean(start && !busy && !checkingPreview && !previewBlocked);
  const checkPreview = () => {
    if (!busy && !checkingPreview) void previewRequest?.();
  };
  const recheckPreview = () => {
    if (busy || checkingPreview) return;
    headingFocus.current?.focus();
    checkPreview();
  };
  const errorValue = error || failure || entry?.code;
  const errorText = errorValue && (entry?.retryPlanning && errorValue === entry.code && errorValue !== 'preview_changed'
    ? msg('转交被拒绝，原任务未收到计划请求。可以重试。', 'The request was refused. The original task did not receive it. You can retry.')
    : Object.hasOwn(reasons, errorValue) ? msg(...reasons[errorValue])
      : safeMessage(errorValue.message) || msg('验证操作失败，请在验证详情中查看状态。', 'The validation action failed. Check the status in Validation details.'));
  React.useLayoutEffect(() => {
    if (statusLabel && globalThis.document?.activeElement === headingFocus.current) statusFocus.current?.focus();
  }, [statusLabel]);

  const run = async (action, moveFocus = false) => {
    if (busy) return false;
    setFailure(null);
    setWorking(true);
    if (moveFocus) (statusLabel ? statusFocus : headingFocus).current?.focus();
    try {
      const response = await action();
      if (response === false || response?.ok === false || response?.kind === 'blocked') {
        setFailure(response?.error || true);
        return false;
      }
      return true;
    } catch (cause) {
      setFailure(cause || true);
      return false;
    } finally {
      setWorking(false);
    }
  };

  if (!entry && !canPrepare && !canPreview && !error && !unavailableReason) return null;

  const attempt = entry?.attemptId;
  const contextLink = isController ? openScore && button(msg('查看评分', 'View score'), openScore, { quiet: true })
    : openController && button(msg('查看主控对话', 'View controller chat'), openController, { quiet: true });
  const canRefresh = refresh && (status === 'controller_received' || status === 'unknown');
  const refreshInHeader = isController && status === 'unknown';
  const refreshButton = canRefresh && button(msg('刷新验证状态', 'Refresh validation status'), () => run(refresh, true),
    { disabled: busy, quiet: !refreshInHeader, primary: refreshInHeader });
  const evaluationReview = status === 'completed' && openSubmission
    ? h(ValidationSubmissionReview, { entry, openSubmission }) : null;
  const toggleLabel = expanded ? (status === 'completed' ? msg('收起记录', 'Collapse record') : msg('收起验证', 'Collapse validation'))
    : needsApproval ? msg('查看计划', 'View plan')
    : status === 'completed' ? msg('查看验证记录', 'View validation record')
    : status === 'blocked' ? msg('查看原因', 'View reason') : msg('查看进度', 'View progress');
  const statusLine = h('p', { className: 'pg-validation-status', 'data-status': statusLabel ? status : undefined,
    role: 'status', tabIndex: -1, ref: statusFocus, 'aria-label': msg('验证状态', 'Validation status') },
    statusLabel ? msg(...statusLabel) : null);
  const previewDetails = canPreview ? details(handoff ? msg('查看交接内容', 'View delivered handoff')
    : canPrepare ? msg('查看发送内容', 'Preview handoff') : msg('查看当前题面与任务', 'View current statement and task'),
    h(ValidationPreview, { context: handoff?.context || (preview?.kind === 'preview' ? preview.context : undefined),
      loading: checkingPreview, constraint: handoff ? handoff.constraint : canPrepare ? constraint : entry?.constraint, renderFactorySlot }),
    { key: handoff ? 'delivered-handoff' : canPrepare ? 'handoff-preview' : 'current-context',
      onToggle: (event) => {
        if (!handoff && event.target === event.currentTarget && event.currentTarget.open && (!preview || previewBlocked)) checkPreview();
      } }) : null;
  return h('section', { className: 'pg-validation', 'data-surface': variant, 'aria-labelledby': heading },
    h('header', { className: 'pg-validation-header' },
      h('div', { className: 'pg-validation-title' },
        h('h2', { id: heading, tabIndex: -1, ref: headingFocus }, isController && attempt != null
          ? msg(`提交 #${attempt} 的验证`, `Validation for submission #${attempt}`)
          : msg('下一轮验证', 'Next validation')),
        entry?.taskLabel ? h('span', { className: 'pg-validation-origin' },
          msg(`原任务 · ${entry.taskLabel}`, `Original task · ${entry.taskLabel}`)) : null),
      statusLine,
      isController ? evaluationReview : null,
      refreshInHeader ? refreshButton : null,
      isController ? h('button', { type: 'button', className: 'pg-validation-button is-quiet', 'aria-expanded': expanded,
        'aria-controls': contentId, onClick: () => setExpansion({ needsApproval, open: !expanded }) }, toggleLabel) : null),
    errorText ? h('p', { className: 'pg-validation-error', role: 'alert' }, errorText) : null,
    h('div', { className: 'pg-validation-content', id: contentId, hidden: !expanded },
    previewBlocked && !unlinkedFallback ? h('p', { className: 'pg-validation-error', role: 'alert' },
      msg(...(Object.hasOwn(reasons, preview.code) ? reasons[preview.code] : reasons.validation_unavailable))) : null,
    unlinkedFallback ? h(React.Fragment, null,
      h('p', { className: 'pg-validation-muted pg-validation-body' },
        msg('本次提交未绑定本工作区可续聊的原任务（例如来自终端、独立对话或未关联子任务），无法自动回传原任务拟计划。',
          'This submission is not linked to a continuable original task in this workspace (for example, submitted via CLI, standalone chat, or an unlinked task), so automatic original-task handoff is unavailable.')),
      typeof analyzeWithController === 'function' ? h('div', { className: 'pg-validation-actions' },
        button(msg('带本次成绩交给主控分析', 'Ask controller to analyze this score'), analyzeWithController, { primary: true })) : null) : null,
    pendingCheck ? h('p', { className: 'pg-validation-muted pg-validation-body', role: 'status' },
      msg('正在核查可关联的原任务…', 'Checking linked original task…')) : null,
    unavailableReason && !previewBlocked && !checkingPreview && !pendingCheck
      ? h('p', { className: 'pg-validation-muted pg-validation-body' }, unavailableReason) : null,
    canPrepare && !unlinkedFallback && !pendingCheck ? previewDetails : null,
    canPrepare && !unlinkedFallback && !pendingCheck ? h('form', { className: 'pg-validation-form', onSubmit: (event) => {
      event.preventDefault();
      if (!canSend) return;
      void run(async () => {
        const response = await start(constraint.trim());
        if (response?.kind === 'ready') saveDraft?.('constraint', undefined);
      }, true);
    } },
    h('label', { htmlFor: constraintId }, msg('限制（可选）', 'Constraint (optional)')),
    h('input', { id: constraintId, type: 'text', maxLength: 1000, value: constraint, readOnly: busy,
      onChange: (event) => saveDraft?.('constraint', event.target.value) }),
    h('div', { className: 'pg-validation-actions' },
      button(entry?.retryPlanning ? msg('重新交给主控', 'Retry through the controller')
        : msg('交给主控拟验证计划', 'Ask controller for a validation plan'), undefined,
        { type: 'submit', primary: true, disabled: !canSend }))) : null,
    previewBlocked && !unlinkedFallback ? h('div', { className: 'pg-validation-actions' },
      button(msg('重新检查', 'Check again'), recheckPreview, { disabled: busy })) : null,
    !isController ? evaluationReview : null,
    status === 'completed' && !openSubmission ? h('p', { className: 'pg-validation-muted pg-validation-body' },
      msg('暂时无法从此处打开原任务的提交入口。', 'The original task’s submission page is unavailable here.')) : null,
    entry?.plan ? h(ValidationPlan, { plan: entry.plan, ready: needsApproval, retry: retryExecution, renderFactorySlot, busy,
      confirm: !readOnlyScore && confirm ? (() => run(() => confirm(), true)) : undefined }) : null,
    entry?.result ? h(ValidationRecord, { result: entry.result, note: entry.note, busy, renderFactorySlot, draft: readOnlyScore ? undefined : draft?.note,
      setDraft: !readOnlyScore && saveDraft ? ((value) => saveDraft('note', value)) : undefined,
      saveNote: !readOnlyScore && saveNote ? ((value) => run(() => saveNote(value))) : undefined }) : null,
    (contextLink || (canRefresh && !refreshInHeader)) ? h('div', { className: 'pg-validation-actions' },
      contextLink, !refreshInHeader ? refreshButton : null) : null,
    entry || (!canPrepare && previewDetails) ? details(msg('验证依据与回执', 'Validation evidence and receipts'), h('div', { className: 'pg-validation-progress' },
      !handoff ? fields([
        [msg('平台评分', 'Platform score'), isController && entry?.score != null
          ? [entry.score, entry.scoreMax].filter((value) => value != null).join(' / ') : null],
        [msg('你的限制', 'Your constraint'), !canPrepare ? entry?.constraint : undefined],
      ]) : null,
      !canPrepare ? previewDetails : null,
      entry ? h(ValidationProgress, { entry }) : null,
      entry?.id != null ? details(msg('验证详情', 'Validation details'), fields([
      [msg('验证编号', 'Validation ID'), entry.id],
      [msg('赛题编号', 'Challenge ID'), entry.challengeId],
      [msg('主控编号', 'Controller ID'), entry.controllerId],
      [msg('任务编号', 'Task ID'), entry.taskId],
      [msg('状态代码', 'Status code'), entry.code ?? (typeof error === 'string' ? error : undefined)],
      ])) : null)) : null));
}

export function ValidationPanel({ entry, variant = 'score', ...props }) {
  usePluginLanguage();
  return h(ValidationEntry, { entry, variant, ...props });
}
