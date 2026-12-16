import * as React from 'react';
import { cleanDetail } from '../../../lib/redaction.js';
import { useFeedbackLink } from '../shared/feedback.js';
import { currentLanguage, msg } from '../shared/preferences.js';
import { h } from '../shared/react.js';
import { useRequestScope } from '../shared/request-scope.js';
import { webRootOf } from '../shared/web-address.js';

const sourceLabels = {
  auth: ['登录检测', 'Sign-in check'],
  releases: ['版本检查', 'Release check'],
  submission: ['提交', 'Submission'],
};
const failureReasons = [
  [/额度|rate limit/i, '请求额度已用完', 'Rate limit reached'],
  [/超时|timed?\s*out|timeout/i, '操作超时', 'Timed out'],
  [/无法连接|网络|network|connection|transport/i, '连接失败', 'Connection failed'],
  [/令牌无效|凭据失效|凭据被拒绝|invalid credential|token (?:is )?(?:invalid|rejected)/i, '凭据被拒绝', 'Credentials rejected'],
  [/权限|permission|forbidden/i, '权限不足', 'Permission denied'],
  [/上传|upload/i, '上传失败', 'Upload failed'],
];
const conventionalFiles = ['bundle.zip', 'arm_manifest.json'];

export function createDiagnostics() {
  const errors = [];
  return {
    recordDetail(source, displayedText) {
      if (!Object.hasOwn(sourceLabels, source)) return;
      const cleaned = cleanDetail(displayedText);
      if (!cleaned) return;
      // Free-form replies can contain unlabelled names, short secrets or URLs. Retain only fixed
      // diagnostic wording and conventional artifact names, even after the general-purpose scrub.
      const [, zh, en] = failureReasons.find(([pattern]) => pattern.test(cleaned)) ?? [null, '操作失败', 'Operation failed'];
      const files = (cleaned.match(/(?<![\w./\\-])[\w.-]+\.(?:zip|json)(?![\w./\\-])/g) ?? [])
        .filter((name) => conventionalFiles.includes(name));
      const detail = (label) => Array.from([label, ...new Set(files)].join(' · ')).slice(0, 200).join('');
      errors.unshift({ time: new Date().toISOString(), source, detail: [detail(zh), detail(en)] });
      if (errors.length > 5) errors.pop();
    },
    recent() { return errors.slice(); },
  };
}

export function useDisplayedDiagnostic(diagnostics, source, description, event) {
  const seen = React.useMemo(() => new WeakSet(), [diagnostics]);
  React.useLayoutEffect(() => {
    if (!description || !diagnostics || seen.has(event)) return;
    seen.add(event);
    diagnostics.recordDetail(source, description);
  }, [diagnostics, source, description, event, seen]);
}

function browserSystem(browser) {
  const reported = browser?.userAgentData?.platform || browser?.platform;
  if (typeof reported !== 'string') return;
  // Platform strings can be overridden by the browser. Emit only recognized OS families.
  if (/^android(?:$|\b)/i.test(reported)) return 'Android';
  if (/^(?:iOS|iPhone|iPad|iPod)(?:$|\b)/i.test(reported)) return 'iOS';
  if (/^(?:macOS|macintel|macppc|mac)(?:$|\b)/i.test(reported)) return 'macOS';
  if (/^(?:windows|win32|win64)(?:$|\b)/i.test(reported)) return 'Windows';
  if (/^(?:chrome os|cros)(?:$|\b)/i.test(reported)) return 'ChromeOS';
  if (/^linux(?:$|\b)/i.test(reported)) return 'Linux';
  if (/^freebsd(?:$|\b)/i.test(reported)) return 'FreeBSD';
}

const publicVersion = (value) => typeof value === 'string'
  && /^(?:\d{1,9}\.){2}\d{1,9}(?:-(?:alpha|beta|rc|dev|preview)(?:\.\d{1,9})*)?$/.test(value) ? value.trim() : undefined;
const publicCliVersion = (value) => typeof value === 'string'
  && /^\d+(?:\.\d+){1,3}(?:-[0-9A-Za-z.]{1,20})?$/.test(value.trim()) ? value.trim() : undefined;
const valueFor = (labels, key) => Object.hasOwn(labels, key) ? labels[key] : undefined;

function resolveCliDiagnostic({ liveCheck, cliResult, cliUpdate }) {
  if (liveCheck) {
    if (liveCheck.cliStatus === 'checking') return { state: 'checking' };
    const version = publicCliVersion(liveCheck.cliVersion);
    if (version) return { state: 'version', version };
    if (liveCheck.cliVersion === 'not_found' || liveCheck.cliStatus === 'not_found') return { state: 'not_found' };
    return { state: 'unknown' };
  }
  if (cliResult) {
    if (cliResult.status === 'checking') return { state: 'checking' };
    if (cliResult.status === 'runnable') {
      const version = publicCliVersion(cliResult.version);
      if (version) return { state: 'version', version };
    }
    if (cliResult.status === 'not_found') return { state: 'not_found' };
    return { state: 'unknown' };
  }
  const fromUpdate = publicCliVersion(cliUpdate?.current);
  if (fromUpdate) return { state: 'version', version: fromUpdate };
  return { state: 'unchecked' };
}

function cliVersionLabel(cliDiag, { forSummary = false } = {}) {
  switch (cliDiag.state) {
    case 'version': return cliDiag.version;
    case 'not_found': return msg('未安装', 'Not found');
    case 'checking': return forSummary ? msg('检测中', 'Checking') : msg('检测中…', 'Checking…');
    case 'unknown': return msg('未知', 'Unknown');
    default: return forSummary ? undefined : msg('尚未检测', 'Not checked yet');
  }
}

function driftStatusLabel(drift) {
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

function summary({ diagnostics, releaseInfo, releaseStatus, configuredBase, authStatus, browser, cliDiag, credentialDrift }) {
  const missing = msg('未提供', 'Not provided');
  const releaseMissing = !releaseInfo && (!releaseStatus || releaseStatus === 'loading' || releaseStatus === 'checking')
    ? msg('读取中', 'Loading') : missing;
  const installSources = {
    registry: 'npm', git_pinned: msg('Git（固定提交）', 'Git (pinned commit)'),
    git_unpinned: msg('Git（未固定提交）', 'Git (unpinned)'),
    file: msg('本地文件或安装包', 'Local file or archive'), link: msg('本地链接', 'Local link'),
  };
  const authLabels = {
    authenticated: msg('已登录', 'Signed in'), unauthenticated: msg('未登录', 'Signed out'),
    invalid: msg('凭据失效', 'Credentials invalid'), checking: msg('检测中', 'Checking'),
    unavailable: msg('检测失败', 'Check failed'),
  };
  const recent = diagnostics?.recent() ?? [];
  const cliText = cliDiag ? cliVersionLabel(cliDiag, { forSummary: true }) : undefined;
  const driftText = driftStatusLabel(credentialDrift);
  return [
    [msg('生成时间', 'Generated at'), new Date().toISOString()],
    [msg('界面语言', 'Interface language'), currentLanguage()],
    [msg('系统', 'System'), browserSystem(browser) ?? missing],
    [msg('DSH 版本', 'DSH version'), msg('未提供，请手动补充', 'Not provided. Please add it manually.')],
    [msg('插件运行版本', 'Running plugin version'), publicVersion(releaseInfo?.currentVersion)],
    [msg('磁盘上已安装版本', 'Installed plugin version'), publicVersion(releaseInfo?.installedVersion)],
    [msg('是否待重启', 'Restart required'), typeof releaseInfo?.restartRequired === 'boolean'
      ? (releaseInfo.restartRequired ? msg('是', 'Yes') : msg('否', 'No')) : releaseMissing],
    [msg('安装来源', 'Install source'), valueFor(installSources, releaseInfo?.source) ?? releaseMissing],
    [msg('更新渠道', 'Update channel'), valueFor({ stable: msg('正式版', 'Stable'), beta: 'Beta' }, releaseInfo?.channel) ?? releaseMissing],
    [msg('CLI 版本', 'CLI version'), cliText],
    [msg('凭据一致性', 'Credential alignment'), driftText],
    [msg('API 地址', 'API address'), !configuredBase ? missing : webRootOf(configuredBase) === 'https://play.bohrium.com'
      ? msg('默认（play.bohrium.com）', 'Default (play.bohrium.com)') : msg('自定义', 'Custom')],
    [msg('登录状态', 'Sign-in status'), valueFor(authLabels, authStatus) ?? missing],
    [msg('最近错误', 'Recent errors'), recent.length ? '' : msg('无', 'None')],
  ].filter(([, value]) => value !== undefined).map(([label, value]) => label + msg('：', ': ') + value).concat(
    recent.map(({ time, source, detail }) => `- ${time} · ${msg(...sourceLabels[source])} · ${msg(...detail)}`),
  ).join('\n');
}

export function DiagnosticsPanel(props) {
  const { query, cliResult, cliUpdate, checkCli, credentialDrift } = props;
  const scope = useRequestScope([]);
  const [copyResult, setCopyResult] = React.useState(null);
  const [liveCheck, setLiveCheck] = React.useState(null);
  const [checkingDiag, setCheckingDiag] = React.useState(false);
  const feedback = useFeedbackLink({ copyOnOpenFailure: false });
  const cliDiag = resolveCliDiagnostic({ liveCheck, cliResult, cliUpdate });
  const effectiveDrift = liveCheck?.hasDrift ? liveCheck.credentialDrift : credentialDrift;
  const driftText = driftStatusLabel(effectiveDrift);
  const runCheck = async () => {
    if (checkingDiag) return;
    if (typeof query !== 'function') {
      if (typeof checkCli === 'function') await checkCli();
      return;
    }
    const request = scope.begin('diagnostics');
    if (!request) return;
    setCheckingDiag(true);
    setLiveCheck((previous) => ({ ...(previous?.hasDrift ? { hasDrift: true, credentialDrift: previous.credentialDrift } : {}), cliStatus: 'checking' }));
    try {
      const result = await query({ action: 'diagnostics' }, request.signal);
      if (!request.isCurrent()) return;
      if (result?.ok) {
        setLiveCheck({
          cliVersion: result.cliVersion,
          cliStatus: result.cliStatus,
          hasDrift: true,
          credentialDrift: result.credentialDrift ?? null,
        });
      } else {
        setLiveCheck((previous) => ({ ...(previous?.hasDrift ? { hasDrift: true, credentialDrift: previous.credentialDrift } : {}), cliVersion: 'unknown', cliStatus: 'failed' }));
      }
    } catch {
      if (request.isCurrent()) {
        setLiveCheck((previous) => ({ ...(previous?.hasDrift ? { hasDrift: true, credentialDrift: previous.credentialDrift } : {}), cliVersion: 'unknown', cliStatus: 'failed' }));
      }
    } finally {
      if (request.isCurrent()) setCheckingDiag(false);
      request.finish();
    }
  };
  const copy = async () => {
    const request = scope.begin('copy');
    if (!request) return;
    const browser = globalThis.navigator;
    const value = summary({ ...props, browser, cliDiag, credentialDrift: effectiveDrift });
    setCopyResult(null);
    try {
      await browser.clipboard.writeText(value);
      if (request.isCurrent()) setCopyResult({ copied: true });
    } catch {
      if (request.isCurrent()) setCopyResult({ value });
    } finally {
      request.finish();
    }
  };
  const label = msg('诊断信息', 'Diagnostics');
  return h(React.Fragment, null,
    h('div', { className: 'pg-settings-diagnostics' },
      h('dl', { className: 'pg-settings-diagnostics-checks' },
        h('div', { className: 'pg-settings-diagnostics-item' },
          h('dt', null, msg('CLI 版本', 'CLI version')),
          h('dd', null, cliVersionLabel(cliDiag))),
        driftText ? h('div', { className: 'pg-settings-diagnostics-item', 'data-tone': effectiveDrift?.status === 'account_mismatch' ? 'warning' : undefined },
          h('dt', null, msg('凭据一致性', 'Credential alignment')),
          h('dd', null, driftText)) : null),
      h('p', { className: 'pg-note', 'data-orchestration-tip': 'true' },
        msg('编排建议：为主控选用仅开放委派（subagent/subagent_codex）与 Playground 工具、关闭终端与文件编辑的无终端（shell-free）DSH 预设，可从工具层面防止主控绕过子智能体直接执行重活。',
          'Orchestration tip: choose a shell-free DSH preset that exposes only delegation (subagent/subagent_codex) and Playground tools (without shell or file-edit tools) so controllers cannot bypass child delegation.')),
      h('div', { className: 'pg-settings-diagnostics-row' },
        h('p', null, msg('复制一份不含令牌的环境摘要（系统、DSH 与插件版本、CLI 版本、安装来源、最近错误），附在 GitHub Issue 或试用群反馈里。',
          'Copy a token-free environment summary (system, DSH, plugin and CLI versions, install source, and recent errors) for a GitHub issue or feedback in the trial group.')),
        h('div', { className: 'pg-settings-diagnostics-actions' },
          typeof query === 'function' || typeof checkCli === 'function'
            ? h('button', { type: 'button', className: 'pg-button', disabled: checkingDiag || cliDiag.state === 'checking', onClick: runCheck },
              checkingDiag || cliDiag.state === 'checking' ? msg('正在检测…', 'Checking…') : msg('检测环境', 'Run check'))
            : null,
          h('button', { type: 'button', className: 'pg-button', onClick: copy }, msg('复制诊断信息', 'Copy diagnostics')),
          feedback.link)),
      feedback.fallback),
    copyResult?.copied ? h('p', { className: 'pg-note', role: 'status' }, msg('已复制诊断信息', 'Diagnostics copied')) : null,
    copyResult?.value ? h('label', { className: 'pg-settings-field' },
      msg('无法访问剪贴板。请选中文本手动复制。', 'Clipboard access failed. Select and copy the text manually.'),
      h('textarea', { className: 'pg-input pg-settings-diagnostics-text', rows: 8, 'aria-label': label,
        value: copyResult.value, readOnly: true })) : null);
}
