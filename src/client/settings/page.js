import * as React from 'react';
import { msg } from '../shared/preferences.js';
import { h } from '../shared/react.js';
import { PreferenceSetting } from './appearance.js';
import { DiagnosticsPanel } from './diagnostics.js';
import { cliStatus } from './cli.js';
import { settingsCss, releaseSettingsCss, sectionScrollMargin } from './styles.js';

const cliGuide = 'https://github.com/tjyyy3/dsh-playground/blob/main/guide/reference.md#install-or-update-the-playground-cli';

export function SettingsPage({ active, brand, onBack, checks, cliUpdate, cliResult, checkCli, initialSection, configuredBase, authStatus, authReason, releaseAvailable, releaseVisit,
  diagnostics, diagnosticRelease, children }) {
  const id = React.useId();
  const root = React.useRef(null);
  const back = React.useRef(null);
  const scroll = React.useRef(null);
  const navigationOffset = React.useRef(null);
  const sections = React.useRef(new Map());
  const [selected, setSelected] = React.useState('account');
  const { version } = React.useSyncExternalStore(checks.subscribe, checks.getSnapshot);
  const [auth, notices, release] = children;
  const matchingVersion = cliResult?.version === cliUpdate?.current;
  const canCompareObservations = Number.isFinite(cliResult?.observedAt) && Number.isFinite(cliUpdate?.observedAt);
  const newerAdvisory = canCompareObservations ? cliUpdate.observedAt > cliResult.observedAt
    : cliUpdate !== cliResult?.updateAtCheck && cliResult?.version !== cliUpdate?.latest;
  const cliWarning = cliUpdate?.current && cliUpdate?.latest && cliResult?.status !== 'checking'
    && (matchingVersion || newerAdvisory);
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
    if (initialSection) {
      revealSection(initialSection, true);
    } else if (releaseVisit) {
      revealSection('updates', false);
    } else {
      if (scroll.current) scroll.current.scrollTop = 0;
      navigationOffset.current = null;
      setSelected('account');
      back.current?.focus({ preventScroll: true });
    }
  }, [active, releaseVisit, initialSection]);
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
              h('span', { className: 'pg-settings-cli-state', role: 'status' },
                cliResult && cliResult.status !== 'checking' ? msg('上次手动检测 · ', 'Last manual check · ') : '', cliStatus(cliResult)),
              cliWarning ? h('span', null, msg('更新提示 · CLI 需更新', 'Update advisory · CLI update needed'), ' ',
                h('code', null, cliUpdate.current, ' → ', cliUpdate.latest)) : null,
              h('button', { type: 'button', className: 'pg-button', onClick: checkCli, disabled: cliResult?.status === 'checking' },
                cliResult && !['checking', 'runnable', 'not_found'].includes(cliResult.status)
                  ? msg('重试', 'Retry') : msg('检测本机 CLI', 'Check local CLI')),
              h('a', { className: 'pg-button', href: cliGuide, target: '_blank', rel: 'noopener noreferrer' },
                msg('查看安装或更新说明', 'Installation and update instructions'))),
            h('p', { className: 'pg-note' }, msg('浏览公开赛题和用 API 令牌登录都不需要 CLI。', 'Browsing public challenges and signing in with an API token work without the CLI.')),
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
