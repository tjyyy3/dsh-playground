import * as React from 'react';
import { cleanDetail } from '../../../lib/redaction.js';
import { useFeedbackLink } from '../shared/feedback.js';
import {
  browserSystem,
  cliVersionLabel,
  driftStatusLabel,
  EnvironmentHealthList,
  evaluateHealthCheck,
  HealthCheckRunButton,
  hostVersionSummary,
  publicVersion,
  useEnvironmentDiagnostics,
} from '../shared/health-check.js';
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

const valueFor = (labels, key) => Object.hasOwn(labels, key) ? labels[key] : undefined;

function summary({ diagnostics, releaseInfo, releaseStatus, configuredBase, authStatus, browser, cliDiag, credentialDrift, envDiag }) {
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
    [msg('DSH 版本', 'DSH version'), hostVersionSummary(envDiag)],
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
  const {
    query, cliResult, cliUpdate, checkCli, credentialDrift, authStatus, authReason,
    workspace, inspection, diagnosticsResult, diagnosticsChecking, onRunDiagnostics, diagnosticsQuery, onDiagnosticsResult,
    onOpenAccount, onOpenUpdates, onSelectWorkspace, onRecheckSubagent,
  } = props;
  const scope = useRequestScope([]);
  const [copyResult, setCopyResult] = React.useState(null);
  const feedback = useFeedbackLink({ copyOnOpenFailure: false });
  const { diagnostics: envDiag, checking: checkingDiag, runCheck } = useEnvironmentDiagnostics({
    query,
    checkCli,
    externalResult: diagnosticsResult,
    externalChecking: diagnosticsChecking,
    externalRunCheck: onRunDiagnostics,
    externalQuery: diagnosticsQuery,
    onResult: onDiagnosticsResult,
  });
  const health = evaluateHealthCheck({
    diagnostics: envDiag,
    checkingDiagnostics: checkingDiag,
    workspace,
    inspection,
    cliResult,
    cliUpdate,
    authStatus,
    authReason,
    credentialDrift,
  });

  const copy = async () => {
    const request = scope.begin('copy');
    if (!request) return;
    const browser = globalThis.navigator;
    const value = summary({
      ...props,
      authStatus: health.effectiveAuthStatus,
      browser,
      cliDiag: health.cliDiag,
      credentialDrift: health.effectiveDrift,
      envDiag,
    });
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
      h(EnvironmentHealthList, {
        summary: health,
        layout: 'stack',
        checking: checkingDiag || health.cliDiag.state === 'checking',
        onOpenAccount,
        onOpenUpdates,
        onSelectWorkspace,
        onRecheckSubagent,
        onRunCheck: runCheck,
        onCheckCli: checkCli,
      }),
      h('div', { className: 'pg-settings-diagnostics-row' },
        h('p', null, msg('遇到异常时可检测环境或复制脱敏摘要用于反馈。',
          'Run a check or copy a token-free summary when troubleshooting or reporting an issue.')),
        h('div', { className: 'pg-settings-diagnostics-actions' },
          HealthCheckRunButton({
            checking: checkingDiag || health.cliDiag.state === 'checking',
            hasResult: Boolean(envDiag),
            onRunCheck: typeof query === 'function' || typeof checkCli === 'function' ? runCheck : undefined,
            idleLabel: msg('检测环境', 'Run check'),
            checkingLabel: msg('正在检测…', 'Checking…'),
          }),
          h('button', { type: 'button', className: 'pg-button', onClick: copy }, msg('复制诊断信息', 'Copy diagnostics')),
          feedback.link)),
      feedback.fallback),
    copyResult?.copied ? h('p', { className: 'pg-note', role: 'status' }, msg('已复制诊断信息', 'Diagnostics copied')) : null,
    copyResult?.value ? h('label', { className: 'pg-settings-field' },
      msg('无法访问剪贴板。请选中文本手动复制。', 'Clipboard access failed. Select and copy the text manually.'),
      h('textarea', { className: 'pg-input pg-settings-diagnostics-text', rows: 8, 'aria-label': label,
        value: copyResult.value, readOnly: true })) : null);
}
