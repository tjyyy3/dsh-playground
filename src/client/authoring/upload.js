import * as React from 'react';
import { h } from '../shared/react.js';
import { msg } from '../shared/language.js';
import { useRequestScope } from '../shared/request-scope.js';

const title = () => msg('上传到平台', 'Upload to Playground');
const visibilityLabel = (value) => value === 'public' ? msg('公开', 'Public') : msg('私有', 'Private');
const shortKey = (key) => key.length > 27 ? `${key.slice(0, 20)}…${key.slice(-6)}` : key;
const statusLabel = (value) => ({
  uploading: msg('上传中', 'Uploading'),
  received: msg('题包已接收', 'Package received'),
  rejected: msg('上传被拒绝', 'Upload rejected'),
  unknown: msg('结果待核对', 'Upload result unconfirmed'),
}[value]);

function errorText(code) {
  return {
    account_required: msg('请在连接设置中核实 Playground 账号。', 'Verify your Playground account in Connection settings.'),
    account_identity_missing: msg('当前账号缺少用户编号或邮箱，无法核实上传身份。请在连接设置中切换到有用户编号或邮箱的账号。',
      'This account needs a user ID or email to verify uploads. In Connection settings, switch to an account with a user ID or email.'),
    confirm_again: msg('确认已失效。请检查当前账号和上传设置，再次核对。', 'Review the current account and upload settings, then open confirmation again.'),
    insecure_endpoint: msg('完整题包含隐藏评测材料，需要 HTTPS 上传端点。', 'Complete packages include hidden grading files and require an HTTPS upload endpoint.'),
    upload_record_failed: msg('无法读写 Host 的上传记录，请检查私有目录。', 'Could not access the Host upload record. Check the private storage directory.'),
    upload_plan_failed: msg('无法生成确认信息。请检查 CLI、题包大小和上传端点。', 'Could not prepare confirmation. Check the CLI, package size and upload endpoint.'),
  }[code] || msg('暂时无法核对上传。请刷新状态。', 'Could not check the upload. Refresh its status.');
}

function action(label, onClick, { primary, disabled } = {}) {
  return h('button', { type: 'button', className: primary ? 'pg-button pg-primary' : 'pg-button', onClick, disabled }, label);
}

function facts(rows) {
  return h('dl', null, rows.filter(([, value]) => value != null).map(([label, value]) =>
    h('div', { key: label }, h('dt', null, label), h('dd', null, value))));
}

function packageFacts(value, visibilityPicker) {
  return facts([
    [msg('账号', 'Account'), value.accountName],
    [msg('上传端点', 'Upload endpoint'), h('code', null, value.endpoint)],
    [msg('可见性', 'Visibility'), visibilityPicker || visibilityLabel(value.visibility)],
    [msg('包摘要', 'Package digest'), h(React.Fragment, null, `ZIP · ${value.sizeBytes.toLocaleString()} B`,
      h('code', { className: 'pg-author-upload-sha' }, value.sha256))],
    [msg('幂等键', 'Idempotency key'), h('code', { title: value.idempotencyKey }, shortKey(value.idempotencyKey))],
    [msg('上传总时限', 'Upload time limit'), msg(`${value.timeout / 60000} 分钟`, `${value.timeout / 60000} minutes`)],
  ]);
}

function refusal(status) {
  const reason = {
    400: msg('请求格式无效。', 'The request was invalid.'),
    401: msg('身份验证失败。', 'The Worker did not accept the current sign-in.'),
    403: msg('当前账号无权上传。', 'The current account lacks upload permission.'),
    404: msg('上传端点不存在。', 'The upload endpoint was not found.'),
    409: msg('提交与平台已有记录冲突。', 'The request conflicts with an existing platform record.'),
    413: msg('题包超出平台大小限制。', 'The package exceeds the platform size limit.'),
    415: msg('平台不接受该题包格式。', 'The platform does not accept this package format.'),
    422: msg('平台无法处理该题包。', 'The platform could not process the package.'),
  }[status] || msg('Worker 拒绝了该请求。', 'The Worker rejected the request.');
  return `${reason} (HTTP ${status})`;
}

function Receipt({ operation, retry, disabled }) {
  const { receipt, status, startedAt } = operation;
  const timestamp = new Date(startedAt).toLocaleString();
  return h('article', { className: 'pg-author-upload-record' },
    h('div', { className: 'pg-author-upload-status', 'data-state': status },
      h('strong', null, statusLabel(status)), h('time', { dateTime: startedAt }, timestamp)),
    h('details', null, h('summary', null, msg('查看上传记录', 'Upload record')), packageFacts(operation)),
    receipt ? facts([
      [msg('赛题编号', 'Challenge ID'), receipt.challengeId],
      [msg('来源题目编号', 'Source question ID'), receipt.sourceQuestionId],
      [msg('平台处理', 'Platform processing'), receipt.wenyon === 'pending' ? msg('等待处理', 'Pending') : null],
      [msg('赛题链接', 'Challenge link'), receipt.challengeUrl && h('a', { href: receipt.challengeUrl, target: '_blank', rel: 'noopener noreferrer' },
        msg('在 Playground 查看', 'View in Playground'))],
    ]) : null,
    status === 'received' ? h('p', null, msg('赛题详情和发布状态请以平台为准。', 'Check Playground for challenge details and publication status.')) : null,
    status === 'rejected' ? h('p', null, refusal(operation.httpStatus)) : null,
    status === 'unknown' ? h(React.Fragment, null,
      h('p', null, msg('先核对平台是否已收到题包。再次尝试会沿用原题包与幂等键。',
        'Check whether Playground received the package. A retry uses the original ZIP and idempotency key.')),
      action(msg('再次尝试', 'Try again'), () => retry(operation.visibility, operation.id), { disabled })) : null);
}

const progress = { uploading: 0, unknown: 1, received: 2, rejected: 2 };

function mergeOperations(before, updates, replace = false) {
  const byId = new Map(before.map((item) => [item.id, item]));
  for (const item of updates) {
    const current = byId.get(item.id);
    const attempt = item.attempt ?? 0;
    const currentAttempt = current?.attempt ?? 0;
    if (!current || attempt > currentAttempt || (attempt === currentAttempt && progress[item.status] >= progress[current.status])) {
      byId.set(item.id, item);
    }
  }
  const operations = replace ? updates.map(({ id }) => byId.get(id)) : [...byId.values()];
  return operations.sort((a, b) => b.startedAt.localeCompare(a.startedAt));
}

export function UploadPanel({ authoring, workspaceId, draft, ready, accountVerified, accountIdentityMissing, warnings, expirePreview }) {
  const scope = useRequestScope([authoring, workspaceId, draft?.id, draft?.directory]);
  const bound = () => ({ workspaceId, draftId: draft?.id, taskDir: draft?.directory || '' });
  const [confirmation, setConfirmation] = React.useState(null);
  const [operations, setOperations] = React.useState([]);
  const [error, setError] = React.useState('');
  const [busy, setBusy] = React.useState('');
  const held = React.useRef(null);
  const operationUpdates = React.useRef(0);
  const refresh = async () => {
    if (!workspaceId || !authoring || !accountVerified) return;
    const operation = scope.begin('status');
    if (!operation) return;
    const revision = operationUpdates.current;
    try {
      const value = await authoring({ action: 'uploadStatus', workspaceId, ...(draft?.id ? { draftId: draft.id } : {}) }, operation.signal);
      if (operation.isCurrent()) {
        // A status read started before a confirmation response may omit its operation.
        const replace = revision === operationUpdates.current;
        setOperations((before) => mergeOperations(before, value.operations || [], replace));
        if (value.error) setError(value.error);
      }
    } catch {
      if (operation.isCurrent()) setError('upload_status_failed');
    } finally { operation.finish(); }
  };
  React.useEffect(() => {
    void refresh();
    return () => {
      const request = held.current;
      held.current = null;
      if (request) void Promise.resolve().then(() => authoring(request)).catch(() => {});
    };
  }, []);
  const uploading = operations.some(({ status }) => status === 'uploading');
  React.useEffect(() => {
    if (!uploading) return;
    const timer = setInterval(() => { void refresh(); }, 10000);
    return () => clearInterval(timer);
  }, [uploading]);

  function clear() {
    const request = held.current;
    held.current = null;
    setConfirmation(null);
    if (request) void Promise.resolve().then(() => authoring(request)).catch(() => {});
  }

  function record(value) {
    operationUpdates.current++;
    setOperations((before) => mergeOperations(before, [value]));
  }

  async function open(visibility = 'private', operationId) {
    const operation = scope.begin('upload');
    if (!operation) return;
    clear();
    setBusy('dry-run');
    setError('');
    // A saved operation can be reviewed after restart, before a draft is opened.
    const target = bound();
    if (!target.draftId && operationId) target.draftId = globalThis.crypto.randomUUID();
    try {
      const value = await authoring({ action: 'plan', ...target, visibility, ...(operationId ? { operationId } : {}) }, operation.signal);
      if (!operation.isCurrent()) return;
      if (value.status === 'confirm_upload') {
        held.current = { action: 'cancelUpload', ...target, confirmationId: value.confirmationId };
        setConfirmation({ ...value, retry: Boolean(operationId) });
      } else if (value.id) record(value);
      else if (value.error === 'prepare_again' && !operationId) expirePreview();
      else setError(value.error || 'upload_plan_failed');
    } catch {
      if (operation.isCurrent()) setError('upload_plan_failed');
    } finally {
      if (operation.isCurrent()) setBusy('');
      operation.finish();
    }
  }

  async function submit() {
    const request = held.current;
    if (!request || !confirmation?.canUpload || scope.pending('upload')) return;
    const operation = scope.begin('upload');
    if (!operation) return;
    setBusy('upload');
    setError('');
    try {
      const value = await authoring({ ...request, action: 'confirm' }, operation.signal);
      if (!operation.isCurrent()) return;
      if (value.id) record(value);
      else if (value.error === 'prepare_again' && !confirmation.retry) expirePreview();
      else setError(value.error || 'upload_status_failed');
    } catch {
      if (operation.isCurrent()) {
        setError('upload_status_failed');
        void refresh();
      }
    } finally {
      if (operation.isCurrent()) {
        clear();
        setBusy('');
      }
      operation.finish();
    }
  }

  const showConfirmation = accountVerified && (ready || confirmation?.retry);
  const notes = [
    !ready && msg('请先生成有效的打包预览。', 'Prepare a valid package preview first.'),
    !accountVerified && errorText(accountIdentityMissing ? 'account_identity_missing' : 'account_required'),
  ].filter(Boolean);
  const selector = confirmation && !confirmation.retry ? h('select', {
    'aria-label': msg('可见性', 'Visibility'), value: confirmation.visibility, disabled: Boolean(busy),
    onChange: (event) => { void open(event.target.value); },
  }, ['private', 'public'].map((value) => h('option', { key: value, value }, visibilityLabel(value)))) : null;

  return h('div', { className: 'pg-author-upload' },
    showConfirmation ? h('section', { className: 'pg-author-upload-card', 'aria-label': title() },
      h('h2', null, title()),
      confirmation ? h(React.Fragment, null,
        packageFacts(confirmation, selector),
        warnings && !confirmation.retry ? h('p', null, msg(`此题包有 ${warnings} 条预检警告，请核对。`,
          `Review the ${warnings} preflight warnings for this package.`)) : null,
        !confirmation.canUpload ? h('p', { className: 'pg-author-upload-alert', role: 'alert' },
          msg('完整题包含隐藏评测材料，不能明文传输。请平台提供 HTTPS 上传端点。',
            'Complete packages contain hidden grading files. The platform must provide an HTTPS upload endpoint.')) : null,
        h('div', { className: 'pg-author-actions' },
          action(msg('取消', 'Cancel'), clear, { disabled: Boolean(busy) }),
          action(msg('确认上传', 'Confirm upload'), submit, { primary: true, disabled: !confirmation.canUpload || Boolean(busy) })))
        : action(msg('核对上传信息', 'Review upload'), () => open(), { primary: true, disabled: Boolean(busy) })) : null,
    notes.length && !confirmation ? h('p', null, notes.join(' ')) : null,
    busy ? h('p', { role: 'status' }, busy === 'upload' ? statusLabel('uploading') : msg('正在核对上传信息…', 'Checking upload details…')) : null,
    error ? h('p', { className: 'pg-author-upload-alert', role: 'alert' }, errorText(error)) : null,
    operations.length ? h('section', { className: 'pg-author-upload-history', 'aria-label': msg('上传记录', 'Upload history') },
      h('header', null, h('h2', null, msg('上传记录', 'Upload history')), action(msg('刷新', 'Refresh'), refresh)),
      operations.map((item) => h(Receipt, { key: item.id, operation: item, retry: open, disabled: Boolean(busy) }))) : null);
}
