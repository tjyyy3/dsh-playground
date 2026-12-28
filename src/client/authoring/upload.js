import * as React from 'react';
import { h } from '../shared/react.js';
import { msg, usePluginLanguage } from '../shared/preferences.js';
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
    account_mismatch: msg('请在连接设置中核实 Playground 账号。', 'Verify your Playground account in Connection settings.'),
    account_identity_missing: msg('当前账号缺少用户编号或邮箱，无法核实上传身份。请在连接设置中切换到有用户编号或邮箱的账号。',
      'This account needs a user ID or email to verify uploads. In Connection settings, switch to an account with a user ID or email.'),
    account_verification_failed: msg('暂时无法核实 Playground 账号，请稍后刷新状态。',
      'Could not verify your Playground account right now. Refresh status in a moment.'),
    cli_not_found: msg('找不到 Playground CLI，请安装或检查工作台中的 CLI 路径。',
      'Playground CLI was not found. Install it or check the workbench CLI path.'),
    cli_launch_failed: msg('无法启动 Playground CLI，请检查工作台中的 CLI 路径和权限。',
      'Could not start Playground CLI. Check the workbench CLI path and permissions.'),
    cli_upload_unsupported: msg('当前 Playground CLI 版本不支持题包上传或幂等键，请升级到 0.1.61 或更高版本。',
      'This Playground CLI version does not support task package upload with idempotency keys. Upgrade to 0.1.61 or newer.'),
    local_preparation_only: msg('当前宿主仅启用本地预检、打包预览和只读回执核对。',
      'This host currently runs local preflight, package previews and read-only receipt checks only.'),
    confirm_again: msg('确认已失效。请检查当前账号和上传设置，再次核对。', 'Review the current account and upload settings, then open confirmation again.'),
    retry_target_changed: msg('当前上传端点与原记录不一致，无法沿用原幂等键重试。请检查上传端点配置，或通过「核对上传信息」重新发起上传。',
      'The current upload endpoint differs from the original record, so this operation cannot be retried with the same key. Check your upload endpoint settings or use Review upload for a new upload.'),
    insecure_endpoint: msg('完整题包含隐藏评测材料，需要 HTTPS 上传端点。', 'Complete packages include hidden grading files and require an HTTPS upload endpoint.'),
    upload_record_failed: msg('无法读写 Host 的上传记录，请检查准备目录。', 'Could not access the Host upload record. Check the preparation directory.'),
    upload_worker_not_configured: msg('请为当前 Playground 站点配置匹配的上传端点。', 'Configure an upload endpoint for the current Playground site.'),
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

function packageFacts(value) {
  return facts([
    [msg('账号', 'Account'), value.accountName],
    [msg('站点', 'Playground site'), value.site],
    [msg('Worker 上传端点', 'Worker upload endpoint'), h('code', null, value.endpoint)],
    [msg('可见性', 'Visibility'), visibilityLabel(value.visibility)],
    [msg('包摘要', 'Package digest'), h(React.Fragment, null, `ZIP · ${value.sizeBytes.toLocaleString()} B`,
      h('code', { className: 'pg-author-upload-sha' }, value.sha256))],
    [msg('幂等键', 'Idempotency key'), h('code', { title: value.idempotencyKey }, shortKey(value.idempotencyKey))],
    [msg('最多发送次数', 'Maximum sends per confirmation'), value.maxSends],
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

function Receipt({ operation, workspaceId, authoring, canRetry, onRetry, busy }) {
  const scope = useRequestScope([authoring, workspaceId, operation.id, operation.attempt]);
  const [details, setDetails] = React.useState(null);
  const check = async () => {
    const request = scope.begin('details');
    if (!request) return;
    setDetails({ status: 'checking' });
    try {
      const value = await authoring({ action: 'refreshDetails', workspaceId, operationId: operation.id, attempt: operation.attempt }, request.signal);
      if (request.isCurrent()) setDetails(value);
    } catch {
      if (request.isCurrent()) setDetails({ status: 'unavailable' });
    } finally { request.finish(); }
  };
  const { receipt, status, startedAt } = operation;
  const timestamp = new Date(startedAt).toLocaleString();
  return h('article', { className: 'pg-author-upload-record' },
    h('div', { className: 'pg-author-upload-status', 'data-state': status },
      h('strong', null, statusLabel(status)), h('time', { dateTime: startedAt }, timestamp)),
    h('details', null, h('summary', null, msg('查看上传记录', 'Upload record')), packageFacts(operation)),
    receipt ? facts([
      [msg('赛题编号', 'Challenge ID'), receipt.challengeId],
      [msg('来源题目编号', 'Source question ID'), receipt.sourceQuestionId],
      [msg('题包编号', 'Package ID'), receipt.packageId],
      [msg('题包版本', 'Package version'), receipt.version],
      [msg('平台处理', 'Platform processing'), receipt.wenyon === 'pending' ? msg('等待处理', 'Pending') : null],
    ]) : null,
    status === 'received' ? h(React.Fragment, null,
      action(msg('核对赛题详情', 'Check challenge details'), check, { disabled: details?.status === 'checking' }),
      details?.status === 'readable' ? facts([
        [msg('详情可查看', 'Details readable'), h('a', { href: details.challengeUrl, target: '_blank', rel: 'noopener noreferrer' },
          msg(`在 Playground 查看 · ${details.challengeId}`, `View in Playground · ${details.challengeId}`))],
        [msg('审核状态', 'Review status'), new Map([
          ['pending', msg('待审核', 'Pending')], ['approved', msg('已通过', 'Approved')],
          ['rejected', msg('已拒绝', 'Rejected')],
        ]).get(details.reviewStatus) ?? details.reviewStatus],
        [msg('平台可见范围', 'Platform visibility'), new Map([
          ['private', msg('私有', 'Private')], ['public', msg('公开', 'Public')],
          ['unlisted', msg('仅凭链接可见', 'Unlisted')],
        ]).get(details.visibility) ?? details.visibility],
      ]) : details?.status === 'unavailable' ? h('p', null, msg('尚未核实同题号的可读题面。已保留接收回执。',
        'Readable challenge details could not be verified. The Worker receipt is retained.')) : null) : null,
    status === 'rejected' ? h(React.Fragment, null,
      h('p', null, refusal(operation.httpStatus), ' ',
        msg('修正后请重新核对同一份题包并确认上传。', 'After resolving the issue, review the same package and confirm again.')),
      canRetry ? action(msg('核对并重试', 'Review and retry'), onRetry, { disabled: Boolean(busy) }) : null) : null,
    status === 'unknown' ? h(React.Fragment, null,
      h('p', null, retentionText(operation)),
      canRetry ? action(msg('沿用幂等键重试', 'Retry with same key'), onRetry, { disabled: Boolean(busy) }) : null) : null);
}

function retentionText({ packageRetained }) {
  if (packageRetained === false) {
    return msg('原题包已不可用。请在 Playground 核对这笔上传，再重新准备并核对题包。',
      'The original ZIP is unavailable. Check this upload in Playground, then prepare and review the package again.');
  }
  if (packageRetained !== true) {
    return msg('暂时无法检查 Host 上的原题包。请检查准备目录或刷新状态，并在 Playground 核对这笔上传。',
      'Could not check the original ZIP on the Host. Check the preparation directory or refresh, and review this upload in Playground.');
  }
  return msg('上传结果尚未确认。原题包与幂等键已保留，可沿用同一幂等键重新核对并安全重试，或在 Playground 核对。',
    'Upload outcome is unconfirmed. The original ZIP and idempotency key are retained; you can review and retry safely with the same key or check Playground.');
}

const progress = { uploading: 0, unknown: 1, received: 2, rejected: 2 };
// A legacy receipt downgrade takes precedence over cached responses for that attempt.
const operationProgress = (item) => item.receiptUnverified ? 3 : progress[item.status];

function mergeOperations(before, updates, replace = false) {
  const byId = new Map(before.map((item) => [item.id, item]));
  for (const item of updates) {
    const current = byId.get(item.id);
    const attempt = item.attempt ?? 0;
    const currentAttempt = current?.attempt ?? 0;
    if (!current || attempt > currentAttempt || (attempt === currentAttempt && operationProgress(item) >= operationProgress(current))) {
      byId.set(item.id, item);
    }
  }
  const operations = replace ? updates.map(({ id }) => byId.get(id)) : [...byId.values()];
  return operations.sort((a, b) => b.startedAt.localeCompare(a.startedAt));
}

const IDENTITY_CLEARING_ERRORS = new Set(['account_required', 'account_identity_missing', 'account_mismatch']);

function uploadAccountKey(account) {
  if (!account || typeof account !== 'object') return '';
  if (typeof account.accountId === 'string' && account.accountId) return `id:${account.accountId}`;
  if (typeof account.accountEmail === 'string' && account.accountEmail) return `email:${account.accountEmail}`;
  return '';
}

export function UploadPanel({ authoring, workspaceId, draft, ready, snapshotAt, archiveSha256, uploadAvailable, accountVerified, uploadAccount, accountIdentityMissing, authStatus, warnings, onHasHistory, expirePreview }) {
  usePluginLanguage();
  const accountKey = uploadAccountKey(uploadAccount);
  const scope = useRequestScope([authoring, workspaceId, draft?.id, draft?.directory, accountKey]);
  const bound = () => ({ workspaceId, draftId: draft?.id, taskDir: draft?.directory || '' });
  const [confirmation, setConfirmation] = React.useState(null);
  const [operations, setOperations] = React.useState([]);
  const [error, setError] = React.useState('');
  const [refreshError, setRefreshError] = React.useState('');
  const [busy, setBusy] = React.useState('');
  const [accountDiverged, setAccountDiverged] = React.useState(false);
  const busyRef = React.useRef(busy);
  busyRef.current = busy;
  const accountVerifiedRef = React.useRef(accountVerified);
  accountVerifiedRef.current = accountVerified;
  const accountDivergedRef = React.useRef(accountDiverged);
  accountDivergedRef.current = accountDiverged;
  const held = React.useRef(null);
  const operationUpdates = React.useRef(0);
  const planEpochRef = React.useRef(0);
  const uploadEpochRef = React.useRef(0);
  const statusEpochRef = React.useRef(0);
  const canRefresh = Boolean(workspaceId && authoring && accountVerified);

  function cancelServerConfirmation(authoringFn, target, confirmationId) {
    if (!confirmationId) return;
    void Promise.resolve().then(() => authoringFn({ action: 'cancelUpload', ...target, confirmationId })).catch(() => {});
  }

  function releaseHeldConfirmation() {
    const entry = held.current;
    held.current = null;
    if (entry) void Promise.resolve().then(() => entry.authoring(entry.request)).catch(() => {});
  }

  function clear() {
    releaseHeldConfirmation();
    setConfirmation(null);
  }

  const isDivergentAccount = (value) => {
    const responseAccount = uploadAccountKey(value?.account);
    return Boolean(accountKey && responseAccount && responseAccount !== accountKey);
  };

  function fenceAccountDivergence(errorCode = 'account_required') {
    planEpochRef.current++;
    uploadEpochRef.current++;
    statusEpochRef.current++;
    scope.abort('status');
    scope.abort('upload');
    scope.abort('stop');
    operationUpdates.current++;
    clear();
    setBusy('');
    setOperations([]);
    accountDivergedRef.current = true;
    setAccountDiverged(true);
    setRefreshError(errorCode);
    setError('');
  }

  const prevScopeRef = React.useRef(scope);
  const scopeChanged = prevScopeRef.current !== scope;
  React.useLayoutEffect(() => {
    if (prevScopeRef.current === scope) return;
    prevScopeRef.current = scope;
    planEpochRef.current++;
    uploadEpochRef.current++;
    statusEpochRef.current++;
    releaseHeldConfirmation();
    operationUpdates.current = 0;
    accountDivergedRef.current = false;
    setAccountDiverged(false);
    setConfirmation(null);
    setOperations([]);
    setError('');
    setRefreshError('');
    setBusy('');
  }, [scope]);

  const prevVerifiedRef = React.useRef(accountVerified);
  const signedOutWithoutKey = Boolean(prevVerifiedRef.current && !accountVerified && !accountKey);
  const unverifiedReset = Boolean(prevVerifiedRef.current && !accountVerified && accountKey && busyRef.current !== 'upload');
  React.useLayoutEffect(() => {
    const wasVerified = prevVerifiedRef.current;
    prevVerifiedRef.current = accountVerified;
    if (wasVerified && !accountVerified) {
      planEpochRef.current++;
      if (!accountKey) {
        uploadEpochRef.current++;
        statusEpochRef.current++;
        scope.abort('status');
        scope.abort('upload');
        scope.abort('stop');
        releaseHeldConfirmation();
        operationUpdates.current = 0;
        accountDivergedRef.current = false;
        setAccountDiverged(false);
        setConfirmation(null);
        setOperations([]);
        setError('');
        setRefreshError('');
        setBusy('');
      } else if (busyRef.current !== 'upload') {
        scope.abort('upload');
        releaseHeldConfirmation();
        setConfirmation(null);
        setBusy('');
      }
    }
  }, [accountVerified, accountKey, scope]);

  const previewKey = JSON.stringify([Boolean(ready), snapshotAt ?? '', archiveSha256 ?? '', Boolean(uploadAvailable)]);
  const prevPreviewRef = React.useRef(previewKey);
  const previewChanged = prevPreviewRef.current !== previewKey;
  React.useLayoutEffect(() => {
    if (prevPreviewRef.current === previewKey) return;
    prevPreviewRef.current = previewKey;
    planEpochRef.current++;
    scope.abort('upload');
    scope.abort('stop');
    releaseHeldConfirmation();
    setConfirmation(null);
    setError('');
    setBusy('');
  }, [previewKey, scope]);

  const resetAll = scopeChanged || signedOutWithoutKey;
  const visibleOperations = resetAll ? [] : operations;
  const visibleConfirmation = resetAll || unverifiedReset || previewChanged ? null : confirmation;
  const visibleError = resetAll || previewChanged ? '' : error;
  const visibleRefreshError = resetAll ? '' : refreshError;
  const visibleBusy = resetAll || unverifiedReset || previewChanged ? '' : busy;
  const visibleAccountDiverged = resetAll ? false : accountDiverged;

  const refresh = async () => {
    if (!canRefresh) return;
    const operation = scope.begin('status');
    if (!operation) return;
    const revision = operationUpdates.current;
    const statusEpoch = statusEpochRef.current;
    try {
      const value = await authoring({ action: 'uploadStatus', workspaceId, ...(draft?.id ? { draftId: draft.id } : {}) }, operation.signal);
      if (!operation.isCurrent() || statusEpoch !== statusEpochRef.current) return;
      if (!value || typeof value !== 'object') {
        setRefreshError('upload_status_failed');
        return;
      }
      if (value.error) {
        if (IDENTITY_CLEARING_ERRORS.has(value.error)) {
          fenceAccountDivergence(value.error);
          return;
        }
        setRefreshError(value.error);
        return;
      }
      if (!Array.isArray(value.operations)) {
        setRefreshError('upload_status_failed');
        return;
      }
      if (isDivergentAccount(value) || value.operations.some(isDivergentAccount)) {
        fenceAccountDivergence('account_required');
        return;
      }
      accountDivergedRef.current = false;
      setAccountDiverged(false);
      // A status read started before a confirmation response may omit its operation.
      const replace = revision === operationUpdates.current;
      if (value.operations.length) onHasHistory?.();
      setOperations((before) => mergeOperations(before, value.operations, replace));
      setRefreshError('');
    } catch {
      if (operation.isCurrent() && statusEpoch === statusEpochRef.current) setRefreshError('upload_status_failed');
    } finally { operation.finish(); }
  };
  React.useEffect(() => releaseHeldConfirmation, []);
  React.useEffect(() => {
    if (!canRefresh) return;
    void refresh();
    const timer = setInterval(() => {
      if (!scope.pending('status')) void refresh();
    }, 10000);
    return () => {
      clearInterval(timer);
      scope.abort('status');
    };
  }, [scope, canRefresh]);

  function record(value) {
    operationUpdates.current++;
    onHasHistory?.();
    setOperations((before) => mergeOperations(before, [value]));
  }

  async function open(retryOperationId) {
    if (!accountVerifiedRef.current || accountDivergedRef.current) return;
    const operation = scope.begin('upload');
    if (!operation) return;
    const planEpoch = planEpochRef.current;
    const uploadEpoch = uploadEpochRef.current;
    clear();
    setBusy('dry-run');
    setError('');
    const target = bound();
    try {
      const value = await authoring({
        action: 'plan',
        ...target,
        visibility: 'private',
        ...(retryOperationId ? { retryOperationId } : {}),
      }, operation.signal);
      if (scope.isCurrent() && uploadEpoch === uploadEpochRef.current) {
        if (isDivergentAccount(value)) {
          if (value?.status === 'confirm_upload') cancelServerConfirmation(authoring, target, value.confirmationId);
          fenceAccountDivergence('account_required');
          return;
        }
        if (IDENTITY_CLEARING_ERRORS.has(value?.error)) {
          fenceAccountDivergence(value.error);
          return;
        }
      }
      const stale = !operation.isCurrent() || planEpoch !== planEpochRef.current
        || !accountVerifiedRef.current || accountDivergedRef.current;
      if (stale) {
        if (value?.status === 'confirm_upload') cancelServerConfirmation(authoring, target, value.confirmationId);
        return;
      }
      if (value.status === 'confirm_upload') {
        held.current = { authoring, request: { action: 'cancelUpload', ...target, confirmationId: value.confirmationId } };
        setConfirmation(value);
      } else if (value.id) record(value);
      else if (value.error === 'prepare_again') expirePreview();
      else setError(value.error || 'upload_plan_failed');
    } catch {
      if (operation.isCurrent() && planEpoch === planEpochRef.current) setError('upload_plan_failed');
    } finally {
      if (operation.isCurrent() && planEpoch === planEpochRef.current) setBusy('');
      operation.finish();
    }
  }

  async function submit() {
    const entry = held.current;
    if (!entry || !confirmation?.canUpload || scope.pending('upload')
      || !accountVerifiedRef.current || accountDivergedRef.current) return;
    const operation = scope.begin('upload');
    if (!operation) return;
    const uploadEpoch = uploadEpochRef.current;
    onHasHistory?.();
    setBusy('upload');
    setError('');
    try {
      const value = await entry.authoring({ ...entry.request, action: 'confirm' }, operation.signal);
      if (!operation.isCurrent() || uploadEpoch !== uploadEpochRef.current) return;
      if (isDivergentAccount(value)) {
        fenceAccountDivergence('account_required');
        return;
      }
      if (IDENTITY_CLEARING_ERRORS.has(value?.error)) {
        fenceAccountDivergence(value.error);
        return;
      }
      if (accountDivergedRef.current) return;
      if (value.id) record(value);
      else if (value.status === 'cancelled') { /* Stopped before dispatch. */ }
      else if (value.error === 'prepare_again') expirePreview();
      else setError(value.error || 'upload_status_failed');
    } catch {
      if (operation.isCurrent() && uploadEpoch === uploadEpochRef.current && !accountDivergedRef.current) {
        setError('upload_status_failed');
        void refresh();
      }
    } finally {
      if (operation.isCurrent() && uploadEpoch === uploadEpochRef.current) {
        clear();
        setBusy('');
      }
      operation.finish();
    }
  }

  async function stop() {
    const entry = held.current;
    if (!entry || busy !== 'upload') return;
    const operation = scope.begin('stop');
    if (!operation) return;
    try {
      const value = await entry.authoring({ ...entry.request, action: 'stopUpload' }, operation.signal);
      if (!operation.isCurrent()) return;
      if (isDivergentAccount(value)) {
        fenceAccountDivergence('account_required');
        return;
      }
      if (IDENTITY_CLEARING_ERRORS.has(value?.error)) {
        fenceAccountDivergence(value.error);
        return;
      }
      if (held.current === entry && value?.error) setError(value.error);
    } catch {
      if (operation.isCurrent() && held.current === entry) setError('upload_status_failed');
    } finally { operation.finish(); }
  }

  const showConfirmation = accountVerified && !visibleAccountDiverged && ready && uploadAvailable;
  const showHistory = canRefresh || Boolean(workspaceId && authoring && accountKey && visibleOperations.length);
  const notes = [
    ready && !uploadAvailable && errorText('local_preparation_only'),
    !ready && msg('请先生成有效的打包预览。', 'Prepare a valid package preview first.'),
    !accountVerified && (accountIdentityMissing
      ? errorText('account_identity_missing')
      : authStatus === 'unavailable'
        ? errorText('account_verification_failed')
        : authStatus === 'checking'
          ? msg('正在核实 Playground 账号…', 'Verifying your Playground account…')
          : errorText('account_required')),
  ].filter(Boolean);
  return h('div', { className: 'pg-author-upload' },
    showConfirmation ? h('section', { className: 'pg-author-upload-card', 'aria-label': title() },
      h('h2', null, title()),
      visibleConfirmation ? h(React.Fragment, null,
        packageFacts(visibleConfirmation),
        visibleConfirmation.retryOf ? h('p', null, msg(
          '本次将沿用已记录的幂等键重试上传，平台会按原幂等键自动去重。',
          'This retry reuses the recorded idempotency key so Playground deduplicates safely.',
        )) : null,
        h('p', null, msg('完整 ZIP 包含隐藏评测材料。网络错误或可重试响应会使同一次 CLI 调用沿用原包和幂等键重发。',
          'The ZIP includes hidden grading files. On a network error or retryable response, the same CLI call resends the original ZIP with the same key.')),
        warnings ? h('p', null, msg(`此题包有 ${warnings} 条预检警告，请核对。`,
          `Review the ${warnings} preflight warnings for this package.`)) : null,
        !visibleConfirmation.canUpload ? h('p', { className: 'pg-author-upload-alert', role: 'alert' },
          msg('完整题包含隐藏评测材料，不能明文传输。请平台提供 HTTPS 上传端点。',
            'Complete packages contain hidden grading files. The platform must provide an HTTPS upload endpoint.')) : null,
        h('div', { className: 'pg-author-actions' },
          visibleBusy === 'upload' ? action(msg('请求停止上传', 'Request upload stop'), stop)
            : action(msg('取消', 'Cancel'), clear, { disabled: Boolean(visibleBusy) }),
          action(msg('确认上传', 'Confirm upload'), submit, { primary: true, disabled: !visibleConfirmation.canUpload || Boolean(visibleBusy) })))
        : action(msg('核对上传信息', 'Review upload'), () => open(), { primary: true, disabled: Boolean(visibleBusy) })) : null,
    notes.length && !visibleConfirmation ? h('p', null, notes.join(' ')) : null,
    visibleBusy ? h('p', { role: 'status' }, visibleBusy === 'upload' ? statusLabel('uploading') : msg('正在核对上传信息…', 'Checking upload details…')) : null,
    visibleError ? h('p', { className: 'pg-author-upload-alert', role: 'alert' }, errorText(visibleError)) : null,
    showHistory ? h('section', { className: 'pg-author-upload-history', 'aria-label': msg('上传记录', 'Upload history') },
      h('header', null, h('h2', null, msg('上传记录', 'Upload history')),
        action(msg('刷新', 'Refresh'), refresh, { disabled: !canRefresh })),
      visibleRefreshError ? h('p', { className: 'pg-author-upload-alert', role: 'alert' }, errorText(visibleRefreshError)) : null,
      visibleOperations.map((item) => h(Receipt, {
        key: JSON.stringify([item.id, item.attempt]),
        operation: item,
        workspaceId,
        authoring,
        busy: visibleBusy,
        canRetry: showConfirmation && Boolean(archiveSha256) && item.sha256 === archiveSha256
          && (item.status === 'unknown' || item.status === 'rejected'),
        onRetry: () => open(item.id),
      }))) : null);
}
