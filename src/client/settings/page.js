import * as React from 'react';
import { msg } from '../shared/preferences.js';
import { h } from '../shared/react.js';
import { useRequestScope } from '../shared/request-scope.js';
import { PreferenceSetting } from './appearance.js';
import { DiagnosticsPanel } from './diagnostics.js';
import { cliStatus } from './cli.js';
import { settingsCss, releaseSettingsCss, sectionScrollMargin } from './styles.js';

const cliGuide = 'https://github.com/tjyyy3/dsh-playground/blob/main/guide/reference.md#install-or-update-the-playground-cli';

export function SettingsPage({ active, brand, onBack, checks, cliUpdate, cliResult, checkCli, configuredBase, authStatus, authReason, releaseAvailable, releaseVisit,
  diagnostics, diagnosticRelease, children }) {
  const id = React.useId();
  const root = React.useRef(null);
  const back = React.useRef(null);
  const scroll = React.useRef(null);
  const navigationOffset = React.useRef(null);
  const sections = React.useRef(new Map());
  const [selected, setSelected] = React.useState('account');
  const [upgradeCopy, setUpgradeCopy] = React.useState(null);
  const { version } = React.useSyncExternalStore(checks.subscribe, checks.getSnapshot);
  const [auth, notices, release] = children;
  const lastCliResult = cliResult?.status === 'checking' ? cliResult.previous : cliResult;
  const matchingVersion = lastCliResult?.version === cliUpdate?.current;
  const canCompareObservations = Number.isFinite(lastCliResult?.observedAt) && Number.isFinite(cliUpdate?.observedAt);
  const newerAdvisory = canCompareObservations ? cliUpdate.observedAt > lastCliResult.observedAt
    : cliUpdate !== lastCliResult?.updateAtCheck && lastCliResult?.version !== cliUpdate?.latest;
  const cliWarning = cliUpdate?.current && cliUpdate?.latest && (matchingVersion || newerAdvisory);
  const upgradeGuideId = id + '-cli-upgrade-guide';
  const upgradeScope = useRequestScope([active, cliWarning ? cliUpdate : null]);
  const copyUpgradeRequest = async () => {
    const operation = upgradeScope.begin('copy');
    if (!operation) return;
    setUpgradeCopy(null);
    const request = msg(
      '请帮我升级本机的 Playground CLI。先确认正在使用的 CLI 路径、版本和安装方式，参考官方安装或更新说明。执行前列出拟执行的命令和会修改的位置，等我确认后再升级。完成后用 playground --version 核对版本。\n',
      'Help me upgrade the local Playground CLI. Identify the CLI path in use, its version, and how it was installed. Follow the official installation or update instructions. Show me the proposed commands and what they will change, then wait for my confirmation. After upgrading, verify with playground --version.\n');
    try {
      await navigator.clipboard.writeText(request + cliGuide);
      if (operation.isCurrent()) setUpgradeCopy({ scope: upgradeScope, copied: true });
    } catch {
      if (operation.isCurrent()) setUpgradeCopy({ scope: upgradeScope, copied: false });
    } finally {
      operation.finish();
    }
  };
  const labels = {
    account: msg('账号与令牌', 'Account and token'),
    cli: msg('Playground CLI', 'Playground CLI'),
    api: msg('API 地址', 'API address'),
    prefs: msg('外观与提醒', 'Appearance and alerts'),
    updates: msg('版本与更新', 'Version and updates'),
    diagnostics: msg('诊断与反馈', 'Diagnostics and feedback'),
  };
  const attention = {
    cli: cliWarning ? ['warning', msg('CLI 需更新', 'CLI update needed')] : null,
    updates: (releaseAvailable ?? version) ? ['info', msg('有新版本', 'Update available')] : null,
  };
  function revealSection(key, focus) {
    const target = sections.current.get(key);
    if (!target) return;
    setSelected(key);
    if (focus) target.focus({ preventScroll: true });
    target.scrollIntoView({ block: 'start', behavior: 'instant' });
    navigationOffset.current = scroll.current?.scrollTop;
  }
  React.useLayoutEffect(() => {
    if (!active) return;
    if (releaseVisit) {
      revealSection('updates', false);
    } else {
      if (scroll.current) scroll.current.scrollTop = 0;
      navigationOffset.current = null;
      setSelected('account');
      back.current?.focus({ preventScroll: true });
    }
  }, [active, releaseVisit]);
  const selectVisibleSection = ({ currentTarget }) => {
    const { scrollTop, clientHeight, scrollHeight } = currentTarget;
    // Keep a clicked section selected when its heading cannot reach the top.
    if (navigationOffset.current === scrollTop) return;
    navigationOffset.current = null;
    if (scrollTop > 0 && scrollHeight - clientHeight - scrollTop <= 1) {
      setSelected('diagnostics');
      return;
    }
    const threshold = currentTarget.getBoundingClientRect().top + sectionScrollMargin + 1;
    let visible = 'account';
    for (const key of Object.keys(labels)) {
      if (sections.current.get(key)?.getBoundingClientRect().top <= threshold) visible = key;
    }
    setSelected(visible);
  };
  const closeOnEscape = (event) => {
    if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing || event.nativeEvent?.isComposing) return;
    event.preventDefault();
    event.stopPropagation();
    onBack();
  };
  React.useEffect(() => {
    if (!active || !globalThis.document) return;
    const onBodyKey = (event) => {
      if (event.target === document.body && root.current?.getClientRects().length) closeOnEscape(event);
    };
    document.addEventListener('keydown', onBodyKey);
    return () => document.removeEventListener('keydown', onBodyKey);
  }, [active, onBack]);

  const section = (key, ...content) => h('section', {
    id: id + '-' + key, 'data-section': key, className: 'pg-settings-section', tabIndex: -1,
    'aria-labelledby': key === 'updates' ? undefined : id + '-' + key + '-heading',
    'aria-label': key === 'updates' ? labels[key] : undefined,
    ref: (node) => { if (node) sections.current.set(key, node); else sections.current.delete(key); },
  }, key !== 'updates' ? h('h2', { id: id + '-' + key + '-heading' }, labels[key]) : null, ...content);

  return h('div', { className: 'pg-settings-page', ref: root, hidden: !active, onKeyDown: closeOnEscape },
  h('style', null, settingsCss + releaseSettingsCss),
  active ? h('header', { className: 'pg-settings-header' }, brand,
    h('button', { type: 'button', className: 'pg-button pg-settings-back', ref: back, onClick: onBack },
      h('svg', { width: 12, height: 12, viewBox: '0 0 12 12', fill: 'none', 'aria-hidden': true },
        h('path', { d: 'M7.5 2.5 4 6l3.5 3.5', stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round', strokeLinejoin: 'round' })),
      msg('返回工作台', 'Back to workbench')),
    h('h1', null, msg('连接设置', 'Connection settings')),
    h('span', { className: 'pg-settings-escape' }, msg('Esc 返回', 'Esc to go back'))) : null,
  h('div', { className: 'pg-settings-scroll', ref: scroll, onScroll: selectVisibleSection },
    active ? h('nav', { className: 'pg-settings-nav', 'aria-label': msg('设置分区', 'Settings sections') },
      Object.entries(labels).map(([key, label]) => h('button', { key, type: 'button', 'aria-controls': id + '-' + key,
        'aria-current': key === selected ? 'true' : undefined,
        onClick: () => revealSection(key, true),
      }, label, attention[key] ? h('span', { className: 'pg-settings-dot', 'data-tone': attention[key][0], title: attention[key][1], role: 'img',
        'aria-label': attention[key][1] }) : null))) : null,
    h('main', { className: 'pg-settings-main' },
      h('div', { className: 'pg-settings-content' },
        section('account', auth),
        active ? h(React.Fragment, null,
          section('cli',
            h('div', { className: 'pg-settings-cli', 'data-tone': cliWarning ? 'warning' : undefined },
              h('div', { className: 'pg-settings-cli-reading' },
                h('div', { className: 'pg-settings-cli-status', role: 'status' },
                  cliResult || !cliWarning ? h('p', { className: 'pg-settings-cli-manual' },
                    cliResult && cliResult.status !== 'checking' ? msg('上次手动检测 · ', 'Last manual check · ') : '', cliStatus(cliResult)) : null,
                  cliWarning ? h('p', { className: 'pg-settings-cli-state' },
                    msg('更新提示 · CLI 需更新', 'Update advisory · CLI update needed'), ' ',
                    h('code', null, cliUpdate.current, ' → ', cliUpdate.latest)) : null,
                  cliWarning && upgradeCopy?.scope === upgradeScope ? h('p', { className: 'pg-settings-cli-manual' },
                    upgradeCopy.copied ? msg('升级请求已复制。', 'Upgrade request copied.')
                      : msg('无法复制，可打开安装或更新说明。', 'Could not copy. Open the installation and update instructions.')) : null),
                cliWarning ? h('p', { id: upgradeGuideId, className: 'pg-settings-cli-guide' }, msg(
                  '想请助手升级？复制请求并粘贴到助手对话。助手会按本机安装方式拟定方案，等你确认后再执行。',
                  'Want help upgrading? Copy the request, then paste it into an assistant chat. The assistant will propose a plan based on how your CLI was installed and wait for your confirmation before proceeding.')) : null),
              h('div', { className: 'pg-settings-cli-actions' },
                h('button', { type: 'button', className: 'pg-button', onClick: checkCli, disabled: cliResult?.status === 'checking' },
                  cliResult && !['checking', 'runnable', 'not_found'].includes(cliResult.status)
                    ? msg('重试', 'Retry') : msg('检测本机 CLI', 'Check local CLI')),
                cliWarning ? h('button', { type: 'button', className: 'pg-button', onClick: copyUpgradeRequest,
                  'aria-describedby': upgradeGuideId }, msg('复制升级请求', 'Copy upgrade request')) : null,
                h('a', { className: 'pg-button', href: cliGuide, target: '_blank', rel: 'noopener noreferrer' },
                  msg('查看安装或更新说明', 'Installation and update instructions')))),
            h('p', { className: 'pg-note' }, msg('浏览公开赛题和用 API 令牌登录都不需要 CLI。这里保存的令牌只供 DSH 使用。插件配置和 DSH 均未提供令牌时，工作台可使用 CLI 已登录的凭据。',
              'Browsing public challenges and signing in with an API token work without the CLI. Tokens saved here are for DSH. When neither the plugin configuration nor DSH supplies a token, the workbench can use the CLI login.')),
          ),
          section('api',
            h('label', { className: 'pg-settings-field' },
              msg('远程 API 必须使用 HTTPS；本机 HTTP 仅用于调试。', 'Remote APIs require HTTPS. Local HTTP is for debugging.'),
              h('input', { className: 'pg-input', type: 'url', value: configuredBase ?? '', readOnly: true,
                placeholder: msg('地址暂不可用', 'Address unavailable') }))),
          section('prefs', h(PreferenceSetting, { kind: 'language' }), h(PreferenceSetting, { kind: 'theme' }), notices),
          section('updates', release),
          section('diagnostics', h(DiagnosticsPanel, { diagnostics, configuredBase,
            authStatus: authStatus === 'unauthenticated' && ['rejected', 'forbidden'].includes(authReason) ? 'invalid' : authStatus,
            releaseInfo: diagnosticRelease?.info, releaseStatus: diagnosticRelease?.status }))) : null))));
}
