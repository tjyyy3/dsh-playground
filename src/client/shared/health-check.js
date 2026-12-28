import * as React from 'react';
import { DEFAULT_HOST_MINIMUM, sanitizeHostVersion } from '../../../lib/host/compatibility.js';
import { msg, usePluginLanguage } from './preferences.js';
import { h } from './react.js';
import { useRequestScope } from './request-scope.js';
import { subagentCheck } from './subagent-check.js';
import { visibleCliAdvisory } from '../settings/cli.js';
import { healthCheckCss } from './health-check-styles.js';

export { DEFAULT_HOST_MINIMUM, healthCheckCss };
export const CLI_GUIDE_URL = 'https://github.com/tjyyy3/dsh-playground/blob/main/guide/reference.md#install-or-update-the-playground-cli';
export const CLI_POSIX_INSTALL_CMD = 'curl -fsSL https://play.bohrium.com/install.sh | bash';
export const HEALTH_DISMISS_STORAGE_KEY = 'dsh-playground.health-check-dismissed.v1';

let diagnosticsSequence = 0;

export function nextDiagnosticsSequence() {
  diagnosticsSequence += 1;
  return diagnosticsSequence;
}

export function isStaleCliResult(incoming, current) {
  if (!current) return false;
  if (Number.isFinite(incoming?.observedAt) && Number.isFinite(current.observedAt)) {
    if (incoming.observedAt !== current.observedAt) return incoming.observedAt < current.observedAt;
  }
  if (Number.isFinite(incoming?.requestSeq) && Number.isFinite(current.requestSeq)) {
    return incoming.requestSeq < current.requestSeq;
  }
  return false;
}

export function browserSystem(browser = globalThis.navigator) {
  const reported = browser?.userAgentData?.platform || browser?.platform;
  if (typeof reported !== 'string') return undefined;
  // Platform strings can be overridden by the browser. Emit only recognized OS families.
  if (/^android(?:$|\b)/i.test(reported)) return 'Android';
  if (/^(?:iOS|iPhone|iPad|iPod)(?:$|\b)/i.test(reported)) return 'iOS';
  if (/^(?:macOS|macintel|macppc|mac)(?:$|\b)/i.test(reported)) return 'macOS';
  if (/^(?:windows|win32|win64)(?:$|\b)/i.test(reported)) return 'Windows';
  if (/^(?:chrome os|cros)(?:$|\b)/i.test(reported)) return 'ChromeOS';
  if (/^linux(?:$|\b)/i.test(reported)) return 'Linux';
  if (/^freebsd(?:$|\b)/i.test(reported)) return 'FreeBSD';
  return undefined;
}

export const publicVersion = (value) => typeof value === 'string'
  && /^(?:\d{1,9}\.){2}\d{1,9}(?:-(?:alpha|beta|rc|dev|preview)(?:\.\d{1,9})*)?$/.test(value) ? value.trim() : undefined;

export const publicHostVersion = (value) => sanitizeHostVersion(value) ?? undefined;

export const publicCliVersion = (value) => typeof value === 'string'
  && /^\d+(?:\.\d+){1,3}(?:-[0-9A-Za-z.]{1,20})?$/.test(value.trim()) ? value.trim() : undefined;

export function cliInstallCopyInfo(browser = globalThis.navigator) {
  const isWindows = browserSystem(browser) === 'Windows';
  if (isWindows) {
    return {
      isWindows: true,
      command: msg(
        '官方安装脚本：https://play.bohrium.com/install.sh\n步骤：打开脚本查看 PACKAGE_URL 下载 .tgz 安装包，运行 Get-FileHash -Algorithm SHA256 <文件> 核对 PACKAGE_SHA256，再执行 npm install -g <文件>。',
        'Official install script: https://play.bohrium.com/install.sh\nSteps: open the script, download the .tgz from PACKAGE_URL, verify PACKAGE_SHA256 with Get-FileHash -Algorithm SHA256 <file>, then run npm install -g <file>.',
      ),
      buttonLabel: msg('复制 Windows 安装步骤', 'Copy Windows install steps'),
    };
  }
  return {
    isWindows: false,
    command: CLI_POSIX_INSTALL_CMD,
    buttonLabel: msg('复制安装命令', 'Copy install command'),
  };
}

export function resolveCliDiagnostic({ liveCheck, cliResult, cliUpdate, checking = false } = {}) {
  if (checking) return { state: 'checking', rawStatus: 'checking' };
  if (liveCheck && (liveCheck.cliStatus !== undefined || liveCheck.cliVersion !== undefined)) {
    if (liveCheck.cliStatus === 'checking') return { state: 'checking', rawStatus: 'checking' };
    const version = publicCliVersion(liveCheck.cliVersion);
    if (version) return { state: 'version', version, rawStatus: 'runnable' };
    if (liveCheck.cliVersion === 'not_found' || liveCheck.cliStatus === 'not_found') {
      return { state: 'not_found', rawStatus: 'not_found' };
    }
    return { state: 'unknown', rawStatus: liveCheck.cliStatus || 'unknown' };
  }
  if (cliResult) {
    if (cliResult.status === 'checking') return { state: 'checking', rawStatus: 'checking' };
    if (cliResult.status === 'runnable') {
      const version = publicCliVersion(cliResult.version);
      if (version) return { state: 'version', version, rawStatus: 'runnable' };
    }
    if (cliResult.status === 'not_found') return { state: 'not_found', rawStatus: 'not_found' };
    return { state: 'unknown', rawStatus: cliResult.status || 'unknown' };
  }
  const fromUpdate = publicCliVersion(cliUpdate?.current);
  if (fromUpdate) return { state: 'version', version: fromUpdate, rawStatus: 'runnable' };
  return { state: 'unchecked', rawStatus: undefined };
}

export function cliVersionLabel(cliDiag, { forSummary = false } = {}) {
  switch (cliDiag?.state) {
    case 'version': return cliDiag.version;
    case 'not_found': return msg('未安装', 'Not found');
    case 'checking': return forSummary ? msg('检测中', 'Checking') : msg('检测中…', 'Checking…');
    case 'unknown': return msg('未知', 'Unknown');
    default: return forSummary ? undefined : msg('尚未检测', 'Not checked yet');
  }
}

export function driftStatusLabel(drift) {
  switch (drift?.status) {
    case 'aligned': return msg('已一致（DSH 与 CLI 令牌相同）', 'Aligned (same token in DSH and CLI)');
    case 'same_account': return msg('同一账号（令牌不同）', 'Same account (different tokens)');
    case 'account_mismatch': return msg('账号不一致（非阻塞）', 'Account mismatch (non-blocking)');
    case 'cli_token_invalid': return msg('CLI 令牌无效或已过期', 'CLI token invalid or expired');
    case 'cli_check_unavailable': return msg('CLI 凭据暂无法核对', 'CLI check unavailable');
    case 'single_source': return drift.cliFileMissing
      ? msg('仅工作台凭据（未检测到 CLI 凭据文件）', 'Workbench token only (no CLI credentials file)')
      : msg('单一来源（CLI 凭据文件）', 'Single source (CLI credentials file)');
    default: return undefined;
  }
}

export function resolveHostDiagnostic(diagnostics) {
  const minimum = typeof diagnostics?.hostMinimum === 'string' && diagnostics.hostMinimum.trim()
    ? diagnostics.hostMinimum.trim() : DEFAULT_HOST_MINIMUM;
  const version = publicHostVersion(diagnostics?.hostVersion);
  const compatible = typeof diagnostics?.hostCompatible === 'boolean' ? diagnostics.hostCompatible : null;
  return { version, compatible, minimum };
}

export function hostVersionSummary(diagnostics) {
  const { version, compatible, minimum } = resolveHostDiagnostic(diagnostics);
  if (compatible === false) {
    return version
      ? msg(`${version}（不兼容，要求 ${minimum}）`, `${version} (incompatible, requires ${minimum})`)
      : msg(`不兼容（要求 ${minimum}）`, `Incompatible (requires ${minimum})`);
  }
  if (compatible === true) {
    return version
      ? msg(`${version}（兼容 ${minimum}）`, `${version} (compatible with ${minimum})`)
      : msg(`已满足最低要求（${minimum}）`, `Meets minimum (${minimum})`);
  }
  return version
    ? msg(`${version}（未核实，最低要求 ${minimum}）`, `${version} (unverified, minimum ${minimum})`)
    : msg(`未核实（最低要求 ${minimum}）`, `Unverified (minimum ${minimum})`);
}

export function readHealthDismissed(storage) {
  try {
    const store = storage ?? globalThis.window?.localStorage;
    return store?.getItem?.(HEALTH_DISMISS_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

export function writeHealthDismissed(dismissed, storage) {
  try {
    const store = storage ?? globalThis.window?.localStorage;
    if (dismissed) store?.setItem?.(HEALTH_DISMISS_STORAGE_KEY, '1');
    else store?.removeItem?.(HEALTH_DISMISS_STORAGE_KEY);
  } catch { /* ignore storage errors */ }
}

/**
 * Evaluate the unified 4-item environment health check model.
 */
export function evaluateHealthCheck({
  diagnostics,
  checkingDiagnostics = false,
  workspace,
  inspection,
  cliResult,
  cliUpdate,
  authStatus,
  authReason,
  credentialDrift,
  browser = globalThis.navigator,
} = {}) {
  const host = resolveHostDiagnostic(diagnostics);
  const cliDiag = resolveCliDiagnostic({ liveCheck: diagnostics, cliResult, cliUpdate, checking: checkingDiagnostics });
  const cliAdvisory = visibleCliAdvisory(cliUpdate, cliResult);
  const effectiveDrift = diagnostics?.hasDrift ? diagnostics.credentialDrift : credentialDrift;
  const installCopy = cliInstallCopyInfo(browser);

  // 1. DSH host compatibility
  let hostItem;
  if (checkingDiagnostics) {
    hostItem = {
      id: 'host',
      title: msg('DSH 宿主版本与兼容性', 'DSH host compatibility'),
      status: 'checking',
      statusLabel: msg('检测中', 'Checking'),
      value: msg('检测中…', 'Checking…'),
      detail: msg('正在核对 DSH 宿主版本与兼容性…', 'Checking DSH host version and compatibility…'),
    };
  } else if (host.compatible === false) {
    hostItem = {
      id: 'host',
      title: msg('DSH 宿主版本与兼容性', 'DSH host compatibility'),
      status: 'fail',
      blocking: true,
      statusLabel: msg('不兼容', 'Incompatible'),
      value: hostVersionSummary(diagnostics),
      detail: host.version
        ? msg(`当前 DSH 版本 ${host.version} 不满足最低要求（${host.minimum}），请升级 DSH。`,
          `Current DSH version ${host.version} does not meet the minimum (${host.minimum}). Upgrade DSH to continue.`)
        : msg(`当前 DSH 宿主版本不满足最低要求（${host.minimum}），请升级 DSH。`,
          `Current DSH host does not meet the minimum (${host.minimum}). Upgrade DSH to continue.`),
      actionKind: 'updates',
    };
  } else if (host.compatible === true) {
    const label = host.version
      ? msg(`${host.version} · 已满足最低要求（${host.minimum}）`, `${host.version} · Meets minimum (${host.minimum})`)
      : msg(`已满足最低要求（${host.minimum}）`, `Meets minimum (${host.minimum})`);
    hostItem = {
      id: 'host',
      title: msg('DSH 宿主版本与兼容性', 'DSH host compatibility'),
      status: 'pass',
      statusLabel: msg('已就绪', 'Ready'),
      value: label,
      detail: label,
    };
  } else {
    hostItem = {
      id: 'host',
      title: msg('DSH 宿主版本与兼容性', 'DSH host compatibility'),
      status: 'optional',
      statusLabel: msg('未核实', 'Unverified'),
      value: hostVersionSummary(diagnostics),
      detail: host.version
        ? msg(`检测到 ${host.version}，尚未核实兼容性（最低要求 ${host.minimum}）。`,
          `Detected ${host.version}; compatibility is unverified (minimum ${host.minimum}).`)
        : msg(`尚未核实 DSH 宿主兼容性（最低要求 ${host.minimum}）。`,
          `DSH host compatibility is unverified (minimum ${host.minimum}).`),
    };
  }

  // 2. Codex / Subagents
  const agent = subagentCheck(workspace, inspection);
  let subagentItem;
  if (agent.ready) {
    subagentItem = {
      id: 'subagent',
      title: msg('Codex / 子智能体', 'Codex / Subagents'),
      status: 'pass',
      statusLabel: msg('已就绪', 'Ready'),
      value: msg('已检测到 Codex', 'Codex detected'),
      detail: agent.detail,
    };
  } else if (!workspace) {
    subagentItem = {
      id: 'subagent',
      title: msg('Codex / 子智能体', 'Codex / Subagents'),
      status: 'optional',
      statusLabel: msg('待选择', 'Select workspace'),
      value: msg('未选择工作区', 'No workspace selected'),
      detail: agent.detail,
      actionKind: 'workspace',
    };
  } else if (inspection?.codex === 'unavailable') {
    subagentItem = {
      id: 'subagent',
      title: msg('Codex / 子智能体', 'Codex / Subagents'),
      status: 'optional',
      statusLabel: msg('可选', 'Optional'),
      value: msg('待核实', 'Unverified'),
      detail: agent.detail,
      actionKind: 'recheck_subagent',
    };
  } else {
    subagentItem = {
      id: 'subagent',
      title: msg('Codex / 子智能体', 'Codex / Subagents'),
      status: 'optional',
      statusLabel: msg('待检测', 'Unchecked'),
      value: msg('尚无结果', 'No result yet'),
      detail: agent.detail,
      actionKind: 'recheck_subagent',
    };
  }

  // 3. Playground CLI
  let cliItem;
  if (checkingDiagnostics || cliDiag.state === 'checking') {
    cliItem = {
      id: 'cli',
      title: msg('Playground CLI', 'Playground CLI'),
      status: 'checking',
      statusLabel: msg('检测中', 'Checking'),
      value: msg('检测中…', 'Checking…'),
      detail: msg('正在检测本机 Playground CLI…', 'Checking local Playground CLI…'),
    };
  } else if (cliDiag.state === 'version') {
    cliItem = {
      id: 'cli',
      title: msg('Playground CLI', 'Playground CLI'),
      status: 'pass',
      statusLabel: cliAdvisory ? msg('可更新', 'Update available') : msg('已就绪', 'Ready'),
      value: cliDiag.version,
      detail: cliAdvisory
        ? msg(`已安装 ${cliDiag.version}，可更新至 ${cliAdvisory.latest}。`,
          `Installed ${cliDiag.version}; update available (${cliAdvisory.latest}).`)
        : msg(`可运行 · ${cliDiag.version}`, `Runnable · ${cliDiag.version}`),
      actionKind: cliAdvisory ? 'cli_guide' : undefined,
    };
  } else if (cliDiag.state === 'not_found') {
    cliItem = {
      id: 'cli',
      title: msg('Playground CLI', 'Playground CLI'),
      status: 'optional',
      statusLabel: msg('可选', 'Optional'),
      value: msg('未安装', 'Not found'),
      detail: installCopy.isWindows
        ? msg('未检测到本机 CLI（非阻塞）。浏览赛题与令牌登录无需 CLI；Windows 请按官方安装脚本步骤安装。',
          'Local CLI not found (optional). Browsing and token sign-in work without it; on Windows follow the official install script steps.')
        : msg('未检测到本机 CLI（非阻塞）。浏览赛题与令牌登录无需 CLI；需要时可一键复制官方安装命令。',
          'Local CLI not found (optional). Browsing and token sign-in work without it; copy the official install command when needed.'),
      actionKind: 'install_cli',
    };
  } else if (cliDiag.state === 'unchecked') {
    cliItem = {
      id: 'cli',
      title: msg('Playground CLI', 'Playground CLI'),
      status: 'optional',
      statusLabel: msg('待检测', 'Unchecked'),
      value: msg('尚未检测', 'Not checked yet'),
      detail: msg('尚未检测本机 CLI（非阻塞）。浏览公开赛题和令牌登录无需 CLI。',
        'Local CLI not checked yet (optional). Browsing public challenges and token sign-in work without it.'),
      actionKind: 'check_cli',
    };
  } else {
    const cliErrorDetail = cliDiag.rawStatus === 'node_missing'
      ? msg('缺少 Node.js，无法运行 Playground CLI。', 'Node.js is missing and Playground CLI cannot run.')
      : cliDiag.rawStatus === 'timeout'
        ? msg('Playground CLI 检测超时，可重新检测。', 'Playground CLI check timed out. Try again.')
        : cliDiag.rawStatus === 'invalid_version'
          ? msg('无法解析 Playground CLI 版本号，请核对 CLI 路径。', 'Could not read Playground CLI version. Check the CLI path.')
          : msg('无法运行本机 Playground CLI，请核对路径或按官方指南安装。', 'Could not run local Playground CLI. Check the path or follow the install guide.');
    cliItem = {
      id: 'cli',
      title: msg('Playground CLI', 'Playground CLI'),
      status: 'warn',
      blocking: true,
      statusLabel: msg('异常', 'Issue'),
      value: msg('未知', 'Unknown'),
      detail: cliErrorDetail,
      actionKind: 'install_cli_recheck',
    };
  }

  // 4. Playground account & credential alignment
  let effectiveAuthStatus = authStatus;
  if (authStatus === 'checking') {
    effectiveAuthStatus = 'checking';
  } else if (diagnostics?.auth) {
    if (diagnostics.auth.authenticated) effectiveAuthStatus = 'authenticated';
    else if (['rejected', 'forbidden'].includes(diagnostics.auth.reason)) effectiveAuthStatus = 'invalid';
    else if (['network', 'unavailable'].includes(diagnostics.auth.reason)) effectiveAuthStatus = 'unavailable';
    else effectiveAuthStatus = 'unauthenticated';
  } else if (authStatus === 'unauthenticated' && ['rejected', 'forbidden'].includes(authReason)) {
    effectiveAuthStatus = 'invalid';
  }

  let accountItem;
  if (checkingDiagnostics || effectiveAuthStatus === 'checking') {
    accountItem = {
      id: 'account',
      title: msg('Playground 账号与凭据一致性', 'Account & credential alignment'),
      status: 'checking',
      statusLabel: msg('检测中', 'Checking'),
      value: msg('检测中…', 'Checking…'),
      detail: msg('正在核实账号登录与凭据一致性…', 'Checking sign-in and credential alignment…'),
    };
  } else if (effectiveAuthStatus === 'invalid') {
    accountItem = {
      id: 'account',
      title: msg('Playground 账号与凭据一致性', 'Account & credential alignment'),
      status: 'fail',
      blocking: true,
      statusLabel: msg('凭据失效', 'Invalid token'),
      value: msg('凭据失效', 'Credentials invalid'),
      detail: msg('当前令牌无效、已过期或无权访问，请前往账号设置更新令牌。',
        'The current token is invalid, expired, or unauthorized. Update it in Account settings.'),
      actionKind: 'account',
    };
  } else if (effectiveAuthStatus === 'unavailable') {
    accountItem = {
      id: 'account',
      title: msg('Playground 账号与凭据一致性', 'Account & credential alignment'),
      status: 'warn',
      blocking: true,
      statusLabel: msg('检测失败', 'Check failed'),
      value: msg('检测失败', 'Check failed'),
      detail: msg('暂时无法连接 Playground 核实登录状态，请检查网络或前往账号设置重试。',
        'Could not reach Playground to verify sign-in. Check the network or open Account settings to retry.'),
      actionKind: 'account',
    };
  } else if (effectiveAuthStatus === 'authenticated') {
    const driftText = driftStatusLabel(effectiveDrift);
    if (effectiveDrift?.status === 'account_mismatch') {
      accountItem = {
        id: 'account',
        title: msg('Playground 账号与凭据一致性', 'Account & credential alignment'),
        status: 'warn',
        blocking: false,
        statusLabel: msg('账号不一致', 'Account mismatch'),
        value: driftText,
        detail: msg('DSH 与本机 CLI 登录了不同账号（非阻塞），建议前往账号设置统一凭据。',
          'DSH and the local CLI are signed in to different accounts (non-blocking). Align them in Account settings.'),
        actionKind: 'account',
      };
    } else if (effectiveDrift?.status === 'cli_token_invalid') {
      accountItem = {
        id: 'account',
        title: msg('Playground 账号与凭据一致性', 'Account & credential alignment'),
        status: 'warn',
        blocking: true,
        statusLabel: msg('CLI 令牌失效', 'CLI token invalid'),
        value: driftText,
        detail: msg('工作台已登录，但本机 CLI 凭据无效或已过期，建议前往账号设置核对。',
          'Workbench is signed in, but the local CLI token is invalid or expired. Review it in Account settings.'),
        actionKind: 'account',
      };
    } else {
      accountItem = {
        id: 'account',
        title: msg('Playground 账号与凭据一致性', 'Account & credential alignment'),
        status: 'pass',
        statusLabel: msg('已就绪', 'Ready'),
        value: driftText || msg('已登录', 'Signed in'),
        detail: driftText
          ? msg(`已登录 · ${driftText}`, `Signed in · ${driftText}`)
          : msg('已登录，凭据正常。', 'Signed in and credentials ready.'),
      };
    }
  } else {
    accountItem = {
      id: 'account',
      title: msg('Playground 账号与凭据一致性', 'Account & credential alignment'),
      status: 'optional',
      statusLabel: msg('可选', 'Optional'),
      value: msg('未登录', 'Signed out'),
      detail: msg('未登录（非阻塞）。浏览赛题与本地解题无需登录；查看个人提交或上传评测包时再登录即可。',
        'Signed out (optional). Browsing challenges and local solving work without signing in; sign in when viewing submissions or uploading packages.'),
      actionKind: 'account_signin',
    };
  }

  const items = [hostItem, subagentItem, cliItem, accountItem];
  const passCount = items.filter((item) => item.status === 'pass').length;
  const hasFail = items.some((item) => item.status === 'fail');
  const hasWarn = items.some((item) => item.status === 'warn');
  const hasBlocking = items.some((item) => Boolean(item.blocking));
  const hasAdvisory = items.some((item) => item.status === 'warn' && !item.blocking);
  const hasOptional = items.some((item) => item.status === 'optional');
  const isChecking = items.some((item) => item.status === 'checking');
  const allPassed = passCount === items.length;
  const overallTone = hasFail ? 'fail'
    : hasWarn ? 'warn'
      : allPassed ? 'pass'
        : isChecking ? 'checking'
          : 'optional';

  return {
    items,
    passCount,
    total: items.length,
    allPassed,
    hasFail,
    hasWarn,
    hasBlocking,
    hasAdvisory,
    hasOptional,
    isChecking,
    overallTone,
    cliDiag,
    effectiveDrift,
    host,
    installCopy,
  };
}

function preserveDiagnosticsSnapshot(previous, overrides) {
  return {
    ...(previous?.hasDrift ? { hasDrift: true, credentialDrift: previous.credentialDrift } : {}),
    ...(previous?.hostVersion ? { hostVersion: previous.hostVersion } : {}),
    ...(typeof previous?.hostCompatible === 'boolean' ? { hostCompatible: previous.hostCompatible } : {}),
    ...(previous?.hostMinimum ? { hostMinimum: previous.hostMinimum } : {}),
    ...overrides,
  };
}

export function useEnvironmentDiagnostics({
  query,
  checkCli,
  externalResult,
  externalChecking = false,
  externalRunCheck,
  externalQuery,
  onResult,
  autoRun = false,
  autoRunGuard,
} = {}) {
  const scope = useRequestScope([query]);
  const [localCheck, setLocalCheck] = React.useState(null);
  const [checkingScope, setCheckingScope] = React.useState(null);
  const autoTriggeredRef = React.useRef(null);
  const delegated = typeof externalRunCheck === 'function' && query === externalQuery;
  const checking = delegated ? Boolean(externalChecking) : checkingScope === scope;

  const activeCheck = localCheck && externalResult
    ? ((localCheck.revision ?? 0) > (externalResult.revision ?? 0) ? localCheck : externalResult)
    : (localCheck ?? externalResult ?? null);
  const activeCheckRef = React.useRef(activeCheck);
  activeCheckRef.current = activeCheck;
  const checkingRef = React.useRef(checking);
  checkingRef.current = checking;

  const commitFailure = (startedSeq) => {
    const failedSnapshot = preserveDiagnosticsSnapshot(activeCheckRef.current, {
      cliVersion: 'unknown',
      cliStatus: 'failed',
      startedSeq,
      revision: nextDiagnosticsSequence(),
      updatedAt: Date.now(),
    });
    setLocalCheck(failedSnapshot);
    onResult?.(failedSnapshot);
  };

  const runLocalCheck = async () => {
    if (checkingRef.current || scope.pending('diagnostics')) return;
    if (typeof query !== 'function') {
      if (typeof checkCli === 'function') await checkCli();
      return;
    }
    const request = scope.begin('diagnostics');
    if (!request) return;
    const startedSeq = nextDiagnosticsSequence();
    checkingRef.current = true;
    setCheckingScope(scope);
    try {
      const result = await query({ action: 'diagnostics' }, request.signal);
      if (!request.isCurrent()) return;
      if (result?.ok) {
        const snapshot = {
          cliVersion: result.cliVersion,
          cliStatus: result.cliStatus,
          ...(result.cliObservedAt !== undefined ? { cliObservedAt: result.cliObservedAt } : {}),
          hostVersion: publicHostVersion(result.hostVersion) ?? null,
          hostCompatible: typeof result.hostCompatible === 'boolean' ? result.hostCompatible : null,
          hostMinimum: typeof result.hostMinimum === 'string' && result.hostMinimum.trim()
            ? result.hostMinimum.trim() : DEFAULT_HOST_MINIMUM,
          hasDrift: true,
          credentialDrift: result.credentialDrift ?? null,
          ...(result.auth ? { auth: result.auth } : {}),
          startedSeq,
          revision: nextDiagnosticsSequence(),
          updatedAt: Date.now(),
        };
        setLocalCheck(snapshot);
        onResult?.(snapshot);
      } else {
        commitFailure(startedSeq);
      }
    } catch {
      if (request.isCurrent()) commitFailure(startedSeq);
    } finally {
      if (request.isCurrent()) {
        checkingRef.current = false;
        setCheckingScope(null);
      }
      request.finish();
    }
  };

  const runCheck = delegated ? externalRunCheck : runLocalCheck;
  const runCheckRef = React.useRef(runCheck);
  runCheckRef.current = runCheck;

  React.useEffect(() => {
    if (!autoRun || typeof query !== 'function') return;
    if (activeCheckRef.current) return;
    if (autoTriggeredRef.current === query) return;
    if (autoRunGuard && autoRunGuard.diagnosticsAutoCheckedQuery === query) return;
    autoTriggeredRef.current = query;
    if (autoRunGuard) autoRunGuard.diagnosticsAutoCheckedQuery = query;
    let settled = false;
    void Promise.resolve(runCheckRef.current()).finally(() => { settled = true; });
    return () => {
      if (!settled && !activeCheckRef.current) {
        if (autoTriggeredRef.current === query) autoTriggeredRef.current = null;
        if (autoRunGuard && autoRunGuard.diagnosticsAutoCheckedQuery === query) {
          autoRunGuard.diagnosticsAutoCheckedQuery = null;
        }
      }
    };
  }, [autoRun, query, autoRunGuard]);

  return { diagnostics: activeCheck, checking, runCheck };
}

function statusGlyph(status) {
  switch (status) {
    case 'pass': return '✓';
    case 'fail': return '×';
    case 'warn':
    case 'optional': return '!';
    default: return '…';
  }
}

export function EnvironmentHealthList({
  summary,
  layout = 'stack',
  onOpenAccount,
  onOpenUpdates,
  onSelectWorkspace,
  onRecheckSubagent,
  onRunCheck,
  onCheckCli,
  checking = false,
}) {
  usePluginLanguage();
  const copyScope = useRequestScope([]);
  const [copyState, setCopyState] = React.useState(null);

  const copyInstallCommand = async () => {
    const request = copyScope.begin('copy-install');
    if (!request) return;
    const { command } = summary.installCopy;
    setCopyState(null);
    try {
      if (!globalThis.navigator?.clipboard?.writeText) throw new Error('clipboard unavailable');
      await globalThis.navigator.clipboard.writeText(command);
      if (request.isCurrent()) setCopyState({ status: 'copied' });
    } catch {
      if (request.isCurrent()) setCopyState({ status: 'fallback', value: command });
    } finally {
      request.finish();
    }
  };

  const renderActions = (item) => {
    const controls = [];
    if (item.actionKind === 'updates' && onOpenUpdates) {
      controls.push(h('button', { key: 'updates', type: 'button', className: 'pg-button pg-health-action', onClick: onOpenUpdates },
        msg('查看版本', 'View version')));
    }
    if (item.actionKind === 'workspace' && onSelectWorkspace) {
      controls.push(h('button', { key: 'workspace', type: 'button', className: 'pg-button pg-health-action', onClick: onSelectWorkspace },
        msg('选择工作区', 'Choose workspace')));
    }
    if (item.actionKind === 'recheck_subagent' && (onRecheckSubagent || onRunCheck)) {
      controls.push(h('button', { key: 'recheck-subagent', type: 'button', className: 'pg-button pg-health-action', onClick: onRecheckSubagent || onRunCheck },
        msg('重新检查', 'Re-check')));
    }
    if (item.actionKind === 'check_cli' && (onRunCheck || onCheckCli)) {
      controls.push(h('button', { key: 'check-cli', type: 'button', className: 'pg-button pg-health-action', disabled: checking,
        onClick: onRunCheck || onCheckCli }, msg('检测 CLI', 'Check CLI')));
      controls.push(h('a', { key: 'guide', className: 'pg-button pg-health-action', href: CLI_GUIDE_URL, target: '_blank', rel: 'noopener noreferrer' },
        msg('安装指南', 'Install guide')));
    }
    if (item.actionKind === 'install_cli' || item.actionKind === 'install_cli_recheck') {
      if (item.actionKind === 'install_cli_recheck' && (onRunCheck || onCheckCli)) {
        controls.push(h('button', { key: 'recheck-cli', type: 'button', className: 'pg-button pg-health-action', disabled: checking,
          onClick: onRunCheck || onCheckCli }, msg('重新检测', 'Re-check')));
      }
      controls.push(h('button', { key: 'copy-cli', type: 'button', className: 'pg-button pg-health-action', onClick: copyInstallCommand },
        copyState?.status === 'copied' ? msg('已复制', 'Copied') : summary.installCopy.buttonLabel));
      controls.push(h('a', { key: 'guide', className: 'pg-button pg-health-action', href: CLI_GUIDE_URL, target: '_blank', rel: 'noopener noreferrer' },
        msg('安装指南', 'Install guide')));
    }
    if (item.actionKind === 'cli_guide') {
      controls.push(h('a', { key: 'guide', className: 'pg-button pg-health-action', href: CLI_GUIDE_URL, target: '_blank', rel: 'noopener noreferrer' },
        msg('更新指南', 'Update guide')));
    }
    if ((item.actionKind === 'account' || item.actionKind === 'account_signin') && onOpenAccount) {
      controls.push(h('button', { key: 'account', type: 'button', className: 'pg-button pg-health-action', onClick: onOpenAccount },
        item.actionKind === 'account_signin' ? msg('去登录', 'Sign in') : msg('前往账号设置', 'Account settings')));
    }
    if (!controls.length) return null;
    const showFallback = (item.actionKind === 'install_cli' || item.actionKind === 'install_cli_recheck') && copyState?.status === 'fallback';
    const showCopiedStatus = (item.actionKind === 'install_cli' || item.actionKind === 'install_cli_recheck') && copyState?.status === 'copied';
    return h('div', { className: 'pg-health-item-actions' },
      controls,
      showCopiedStatus ? h('span', { className: 'pg-health-copy-status', role: 'status' }, msg('已复制到剪贴板', 'Copied to clipboard')) : null,
      showFallback ? h('code', { className: 'pg-health-copy-fallback', role: 'status' }, copyState.value) : null);
  };

  return h('ul', { className: 'pg-health-list', 'data-layout': layout, 'aria-label': msg('环境体检项', 'Environment health checks') },
    summary.items.map((item) => h('li', { key: item.id, className: 'pg-health-item', 'data-check': item.id, 'data-status': item.status },
      h('span', { className: 'pg-health-mark', 'aria-hidden': true }, statusGlyph(item.status)),
      h('div', { className: 'pg-health-body' },
        h('div', { className: 'pg-health-row' },
          h('strong', { className: 'pg-health-title' }, item.title),
          h('span', { className: 'pg-health-pill', 'data-status': item.status }, item.statusLabel)),
        h('p', { className: 'pg-health-detail' }, item.detail),
        renderActions(item)))));
}

export function healthSummaryHeadline(summary) {
  if (summary.allPassed) {
    return msg(`环境就绪 · ${summary.passCount}/${summary.total}`, `Environment ready · ${summary.passCount}/${summary.total}`);
  }
  if (summary.isChecking) {
    return msg('环境体检 · 检测中…', 'Environment check · Checking…');
  }
  if (summary.hasBlocking) {
    return msg(`环境体检 · ${summary.passCount}/${summary.total}（需处理）`, `Environment check · ${summary.passCount}/${summary.total} (action needed)`);
  }
  if (summary.hasAdvisory) {
    return msg(`环境体检 · ${summary.passCount}/${summary.total}（有提示）`, `Environment check · ${summary.passCount}/${summary.total} (advisory)`);
  }
  return msg(`环境体检 · ${summary.passCount}/${summary.total}`, `Environment check · ${summary.passCount}/${summary.total}`);
}

export function MyWorkHealth({
  summary,
  diagnostics,
  checking = false,
  canCheck = false,
  onRunCheck,
  checkCli,
  actions,
}) {
  usePluginLanguage();
  const [dismissed, setDismissed] = React.useState(() => readHealthDismissed());
  const [expanded, setExpanded] = React.useState(false);

  const canDismiss = !summary.allPassed && !summary.hasBlocking && (summary.hasOptional || summary.hasAdvisory) && !dismissed;
  const primaryBlocker = summary.hasBlocking ? summary.items.find((item) => item.blocking) : null;

  const dismiss = () => {
    writeHealthDismissed(true);
    setDismissed(true);
    setExpanded(false);
  };

  const renderBlockerAction = () => {
    if (!primaryBlocker) return null;
    if (primaryBlocker.actionKind === 'account' && actions?.settings) {
      return h('button', { type: 'button', className: 'pg-button pg-primary', onClick: actions.settings },
        msg('前往账号设置', 'Account settings'));
    }
    if (primaryBlocker.actionKind === 'updates' && actions?.versions) {
      return h('button', { type: 'button', className: 'pg-button pg-primary', onClick: actions.versions },
        msg('查看版本', 'View version'));
    }
    if (primaryBlocker.actionKind === 'install_cli_recheck' && canCheck) {
      return h('button', { type: 'button', className: 'pg-button', disabled: checking, onClick: onRunCheck || checkCli },
        msg('重新检测', 'Re-check'));
    }
    return null;
  };

  const headline = healthSummaryHeadline(summary);
  const inlineNote = primaryBlocker
    ? primaryBlocker.statusLabel
    : null;

  return h('div', {
    className: 'pg-home-work-health',
    'data-tone': summary.overallTone,
    'data-blocking': summary.hasBlocking ? 'true' : 'false',
    'data-dismissed': dismissed && !summary.hasBlocking ? 'true' : 'false',
    'data-expanded': expanded ? 'true' : 'false',
    'aria-label': msg('环境体检', 'Environment health check'),
  },
    h('div', { className: 'pg-home-work-health-row' },
      h('div', { className: 'pg-home-work-health-lead' },
        h('span', { className: 'pg-health-dot', 'data-tone': summary.overallTone, 'aria-hidden': true }),
        h('strong', { className: 'pg-home-work-health-title' }, headline),
        inlineNote ? h('span', { className: 'pg-home-work-health-note' }, inlineNote) : null),
      h('div', { className: 'pg-home-work-health-controls' },
        renderBlockerAction(),
        canCheck && primaryBlocker?.actionKind !== 'install_cli_recheck'
          ? h('button', { type: 'button', className: 'pg-button', disabled: checking, onClick: onRunCheck },
            checking ? msg('正在体检…', 'Checking…') : diagnostics ? msg('重新体检', 'Re-check') : msg('一键体检', 'Run check'))
          : null,
        canDismiss
          ? h('button', { type: 'button', className: 'pg-button pg-health-dismiss', onClick: dismiss },
            msg('暂不处理', 'Dismiss'))
          : null,
        h('button', {
          type: 'button',
          className: 'pg-button',
          'aria-expanded': expanded,
          onClick: () => setExpanded((value) => !value),
        }, expanded ? msg('收起', 'Collapse') : msg('展开详情', 'Details')))),
    expanded
      ? h('div', { className: 'pg-home-work-health-panel' },
        h(EnvironmentHealthList, {
          summary,
          layout: 'compact',
          checking,
          onOpenAccount: actions?.settings,
          onOpenUpdates: actions?.versions,
          onSelectWorkspace: actions?.focusWorkspace,
          onRecheckSubagent: actions?.recheck,
          onRunCheck,
          onCheckCli: checkCli,
        }))
      : null);
}
