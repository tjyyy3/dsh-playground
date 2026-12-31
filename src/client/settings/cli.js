import { Fragment, useId } from 'react';
import { currentLanguage, msg } from '../shared/preferences.js';
import { h } from '../shared/react.js';
import { copyButton, useCopyFeedback } from '../shared/clipboard.js';

const cliGuide = 'https://github.com/tjyyy3/dsh-playground/blob/main/guide/reference.md#install-or-update-the-playground-cli';

function cliStatus(result) {
  switch (result?.status) {
    case undefined: return msg('尚未手动检测', 'No manual check yet');
    case 'checking': return msg('正在检测…', 'Checking…');
    case 'runnable': return msg('可运行', 'Runnable') + ' · ' + result.version;
    case 'not_found': return msg('未找到 Playground CLI', 'Playground CLI not found');
    case 'node_missing': return msg('缺少 Node.js。请安装 Node.js 并确保 DSH 能找到它。', 'Node.js is missing. Install it and make sure DSH can find it.');
    case 'timeout': return msg('检测超时，请重试。', 'The check timed out. Try again.');
    case 'invalid_version': return msg('无法解析 CLI 版本号，请核对 CLI 路径后重试。', 'Could not read the CLI version. Check the CLI path and try again.');
    default: return msg('无法运行 CLI，请核对 CLI 路径后重试。', 'Could not run the CLI. Check the CLI path and try again.');
  }
}

export function visibleCliAdvisory(advisory, result) {
  if (!advisory?.current || !advisory.latest) return null;
  const lastResult = result?.status === 'checking' ? result.previous : result;
  const matchingVersion = lastResult?.version === advisory.current;
  const canCompareObservations = Number.isFinite(lastResult?.observedAt) && Number.isFinite(advisory.observedAt);
  const newerAdvisory = canCompareObservations ? advisory.observedAt > lastResult.observedAt
    : advisory !== lastResult?.updateAtCheck && lastResult?.version !== advisory.latest;
  return matchingVersion || newerAdvisory ? advisory : null;
}

export function CliSettings({ advisory, result, check }) {
  const descriptionId = useId();
  const { feedback, copyText } = useCopyFeedback([advisory, currentLanguage()]);
  const copy = () => {
    const request = msg(
      '请帮我升级本机的 Playground CLI。先确认正在使用的 CLI 路径、版本和安装方式，参考官方安装或更新说明。执行前列出拟执行的命令和会修改的位置，等我确认后再升级。完成后用 playground --version 核对版本。\n',
      'Help me upgrade the local Playground CLI. Identify the CLI path in use, its version, and how it was installed. Follow the official installation or update instructions. Show me the proposed commands and what they will change, then wait for my confirmation. After upgrading, verify with playground --version.\n');
    return copyText(request + cliGuide);
  };

  return h(Fragment, null,
    h('div', { className: 'pg-settings-cli', 'data-tone': advisory ? 'warning' : undefined },
      h('div', { className: 'pg-settings-cli-reading' },
        h('div', { className: 'pg-settings-cli-status', role: 'status' },
          result || !advisory ? h('p', { className: 'pg-settings-cli-manual' },
            result && result.status !== 'checking' ? msg('上次手动检测 · ', 'Last manual check · ') : '', cliStatus(result)) : null,
          advisory ? h('p', { className: 'pg-settings-cli-state' },
            msg('更新提示 · CLI 需更新', 'Update advisory · CLI update needed'), ' ',
            h('code', null, advisory.current, ' → ', advisory.latest)) : null),
        advisory ? h('p', { className: 'pg-settings-cli-guide' },
          msg('想请助手升级？', 'Want help upgrading? '),
          copyButton({ label: msg('复制请求', 'Copy the request'), copied: feedback?.status === 'copied',
            className: 'pg-settings-cli-copy', onClick: copy, 'aria-describedby': descriptionId }),
          h('span', { id: descriptionId }, msg('并粘贴到助手对话。助手会按本机安装方式拟定方案，等你确认后再执行。',
            ' and paste it into an assistant chat. The assistant will propose a plan based on your CLI installation and wait for your confirmation.')),
          h('span', { className: 'pg-settings-cli-copy-status', role: 'status' }, feedback?.status === 'fallback'
            ? msg('无法复制，请手动复制下方请求。', 'Could not copy. Select and copy the request below.') : null)) : null),
      h('div', { className: 'pg-settings-cli-actions' },
        h('button', { type: 'button', className: 'pg-button', onClick: check, disabled: result?.status === 'checking' },
          result && !['checking', 'runnable', 'not_found'].includes(result.status)
            ? msg('重试', 'Retry') : msg('检测本机 CLI', 'Check local CLI')),
        h('a', { className: 'pg-button', href: cliGuide, target: '_blank', rel: 'noopener noreferrer' },
          msg('查看安装或更新说明', 'Installation and update instructions')))),
    feedback?.status === 'fallback' ? h('textarea', { className: 'pg-input pg-settings-copy-text', rows: 6,
      'aria-label': msg('CLI 升级请求', 'CLI upgrade request'), value: feedback.value, readOnly: true }) : null,
    h('p', { className: 'pg-note' }, msg('浏览公开赛题和用 API 令牌登录都不需要 CLI。这里保存的令牌只供 DSH 使用。插件配置和 DSH 均未提供令牌时，工作台可使用 CLI 已登录的凭据。',
      'Browsing public challenges and signing in with an API token work without the CLI. Tokens saved here are for DSH. When neither the plugin configuration nor DSH supplies a token, the workbench can use the CLI login.')));
}
