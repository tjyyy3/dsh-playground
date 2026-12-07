import * as React from 'react';
import { safeMessage } from '../shared/errors.js';
import { msg, usePluginLanguage } from '../shared/preferences.js';
import { h } from '../shared/react.js';

const statuses = {
  requesting: ['正在向主控发送请求', 'Sending request to controller'],
  controller_received: ['主控已收到请求', 'Controller received the request'],
  forwarding: ['主控正在转交原任务', 'Controller is forwarding to the original task'],
  planning: ['已转交原任务，等待计划', 'Sent to the original task. Waiting for the plan.'],
  plan_ready: ['等待确认并派工', 'Awaiting confirmation to dispatch'],
  dispatching: ['正在派工', 'Dispatching validation'],
  running: ['已派给原任务，等待验证结果', 'Dispatched to the original task. Waiting for results.'],
  completed: ['验证已完成', 'Validation completed'],
  blocked: ['验证受阻', 'Validation blocked'],
  unknown: ['验证状态未知', 'Validation status unknown'],
};

function button(label, onClick, { primary = false, disabled, type = 'button', ref } = {}) {
  return h('button', { type, ref, disabled, onClick,
    className: primary ? 'pg-validation-button is-primary' : 'pg-validation-button' }, label);
}

function fields(items) {
  const values = items.filter(([, value]) => value != null && value !== '');
  return values.length ? h('dl', { className: 'pg-validation-fields' }, values
    .map(([label, value]) => h('div', { key: label }, h('dt', null, label), h('dd', null, value)))) : null;
}

function details(label, body) {
  return h('details', { className: 'pg-validation-details' }, h('summary', null, label), body);
}

function list(items) {
  return items.length ? h('ol', { className: 'pg-validation-list' }, items.map((item, index) => h('li', { key: index }, item))) : null;
}

function ValidationPlan({ plan, ready, confirm, busy }) {
  const steps = list(plan.steps);
  const body = steps || plan.criterion ? fields([
    [msg('步骤', 'Steps'), steps],
    [msg('判定标准', 'Success criterion'), plan.criterion],
  ]) : null;
  return h('div', { className: 'pg-validation-card pg-validation-plan' },
    h('h3', null, msg('验证计划', 'Validation plan')),
    h('p', { className: 'pg-validation-body' }, plan.summary),
    ready || !body ? body : details(msg('查看计划详情', 'View plan details'), body),
    ready && confirm ? h('div', { className: 'pg-validation-actions' },
      button(msg('确认并派工', 'Confirm and dispatch'), confirm, { primary: true, disabled: busy })) : null);
}

function ValidationRecord({ result, note, saveNote, busy }) {
  const [draft, setDraft] = React.useState(null);
  const [copyFeedback, setCopyFeedback] = React.useState(null);
  const noteId = React.useId();
  const editButton = React.useRef(null);
  const editor = React.useRef(null);
  const restoreFocus = React.useRef(false);
  const editing = draft !== null && Boolean(saveNote);

  React.useEffect(() => {
    if (editing) editor.current?.focus();
    else if (restoreFocus.current) {
      restoreFocus.current = false;
      editButton.current?.focus();
    }
  }, [editing]);

  const closeEditor = () => {
    restoreFocus.current = true;
    setDraft(null);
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

  const changes = list(result.changes);
  return h('div', { className: 'pg-validation-card pg-validation-record' },
    h('h3', null, msg('验证记录', 'Validation record')),
    h('p', { className: 'pg-validation-body' }, h('strong', null, result.summary)),
    result.outcome ? h('p', { className: 'pg-validation-body' }, result.outcome) : null,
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
          saveNote ? button(note ? msg('编辑备注', 'Edit note') : msg('补充备注', 'Add note'),
            () => setDraft(note ?? ''), { ref: editButton }) : null)) : null,
    h('div', { className: 'pg-validation-actions' },
      button(msg('复制验证结果', 'Copy validation result'), copy),
      h('span', { className: 'pg-validation-muted', role: 'status' },
        copyFeedback === 'copied' ? msg('已复制', 'Copied') : copyFeedback === 'failed' ? msg('无法复制验证结果', 'Could not copy validation result') : null)));
}

function ValidationEntry({ entry, pending, error, start, confirm, saveNote, openController, openScore, openSubmission, variant }) {
  const heading = React.useId();
  const constraintId = React.useId();
  const actionFocus = React.useRef(null);
  const [constraint, setConstraint] = React.useState('');
  const [working, setWorking] = React.useState(false);
  const [failure, setFailure] = React.useState(null);
  const busy = Boolean(pending || working);
  const status = entry?.status;
  const statusLabel = status && (Object.hasOwn(statuses, status) ? statuses[status] : statuses.unknown);
  const isController = variant === 'controller';
  const errorValue = error || failure;
  const errorText = errorValue && (safeMessage(errorValue.message ?? errorValue)
    || msg('验证操作失败。', 'The validation action failed.'));

  const run = async (action, moveFocus = false) => {
    if (busy) return false;
    setFailure(null);
    setWorking(true);
    if (moveFocus) actionFocus.current?.focus();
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

  if (!entry && !start && !error) return null;

  const score = entry?.score;
  const scoreText = score == null ? null : entry.scoreMax == null ? String(score) : `${score} / ${entry.scoreMax}`;
  const attempt = entry?.attemptId;
  const navigate = isController ? openScore : openController;
  return h('section', { className: 'pg-validation', 'aria-labelledby': heading },
    h('header', { className: 'pg-validation-header' },
      h('h2', { id: heading, tabIndex: -1, ref: statusLabel ? undefined : actionFocus }, isController && attempt != null
        ? msg(`提交 #${attempt} 的验证`, `Validation for submission #${attempt}`)
        : msg('下一轮验证', 'Next validation')),
      navigate ? button(isController ? msg('查看评分', 'View score') : msg('查看主控对话', 'View controller chat'), () => navigate()) : null),
    fields([
      [msg('参考提交', 'Reference submission'), !isController && attempt != null ? `#${attempt}` : null],
      [msg('平台评分', 'Platform score'), scoreText],
      [msg('原任务', 'Original task'), entry?.taskLabel],
    ]),
    h('div', { className: 'pg-validation-status', 'data-status': statusLabel ? status : undefined,
      role: 'status', tabIndex: -1, ref: statusLabel ? actionFocus : undefined, 'aria-label': msg('验证状态', 'Validation status') },
      statusLabel ? msg(...statusLabel) : null),
    errorText ? h('p', { className: 'pg-validation-error', role: 'alert' }, errorText) : null,
    start ? h('form', { className: 'pg-validation-form', onSubmit: (event) => {
      event.preventDefault();
      void run(() => start(constraint.trim()), true);
    } },
    h('label', { htmlFor: constraintId }, msg('限制（可选）', 'Constraint (optional)')),
    h('input', { id: constraintId, type: 'text', maxLength: 1000, value: constraint, readOnly: busy,
      onChange: (event) => setConstraint(event.target.value) }),
    h('div', { className: 'pg-validation-actions' },
      button(msg('交给主控拟验证计划', 'Ask controller for a validation plan'), undefined,
        { type: 'submit', primary: true, disabled: busy }))) : null,
    entry?.plan ? h(ValidationPlan, { plan: entry.plan, ready: status === 'plan_ready', busy,
      confirm: confirm && (() => run(() => confirm(), true)) }) : null,
    entry?.result ? h(ValidationRecord, { result: entry.result, note: entry.note, busy,
      saveNote: saveNote && ((value) => run(() => saveNote(value))) }) : null,
    status === 'completed' && openSubmission ? h('div', { className: 'pg-validation-actions' },
      button(msg('前往提交评测', 'Go to evaluation submission'), () => openSubmission())) : null,
    entry?.id != null ? details(msg('验证详情', 'Validation details'), fields([
      [msg('验证编号', 'Validation ID'), entry.id],
      [msg('赛题编号', 'Challenge ID'), entry.challengeId],
      [msg('主控编号', 'Controller ID'), entry.controllerId],
      [msg('任务编号', 'Task ID'), entry.taskId],
      [msg('状态代码', 'Status code'), entry.code],
    ])) : null);
}

export function ValidationPanel({ entry, pending, error, start, confirm, saveNote, openController, openScore, openSubmission, variant = 'score' }) {
  usePluginLanguage();
  const key = JSON.stringify([entry?.challengeId, entry?.attemptId, entry?.id]);
  return h(ValidationEntry, { key, entry, pending, error, start, confirm, saveNote, openController, openScore, openSubmission, variant });
}
