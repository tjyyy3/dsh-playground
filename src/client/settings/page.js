import * as React from 'react';
import { msg, usePluginLanguage } from '../shared/preferences.js';
import { h } from '../shared/react.js';
import { PreferenceSetting } from './appearance.js';
import { DiagnosticsPanel } from './diagnostics.js';
import { CliSettings, visibleCliAdvisory } from './cli.js';
import { settingsCss, releaseSettingsCss, sectionScrollMargin } from './styles.js';

export function SettingsPage({ active, brand, onBack, checks, cliUpdate, cliResult, checkCli, configuredBase, authStatus, authReason, credentialDrift, query, releaseAvailable, releaseVisit,
  diagnostics, diagnosticRelease, workspace, inspection, diagnosticsResult, diagnosticsChecking, onRunDiagnostics, diagnosticsQuery, onDiagnosticsResult, onRecheckSubagent, onSelectWorkspace, children }) {
  usePluginLanguage();
  const id = React.useId();
  const root = React.useRef(null);
  const back = React.useRef(null);
  const scroll = React.useRef(null);
  const navigationOffset = React.useRef(null);
  const sections = React.useRef(new Map());
  const [selected, setSelected] = React.useState('account');
  const { version } = React.useSyncExternalStore(checks.subscribe, checks.getSnapshot);
  const [auth, notices, release] = children;
  const cliAdvisory = visibleCliAdvisory(cliUpdate, cliResult);
  const labels = {
    account: msg('账号与令牌', 'Account and token'),
    diagnostics: msg('环境体检与诊断', 'Environment health & diagnostics'),
    cli: msg('Playground CLI', 'Playground CLI'),
    api: msg('API 地址', 'API address'),
    prefs: msg('外观与提醒', 'Appearance and alerts'),
    updates: msg('版本与更新', 'Version and updates'),
  };
  const attention = {
    account: credentialDrift?.status === 'account_mismatch' ? ['warning', msg('DSH 与 CLI 账号不一致', 'DSH and CLI accounts differ')] : null,
    cli: cliAdvisory ? ['warning', msg('CLI 需更新', 'CLI update needed')] : null,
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
    const keys = Object.keys(labels);
    if (scrollTop > 0 && scrollHeight - clientHeight - scrollTop <= 1) {
      setSelected(keys.at(-1));
      return;
    }
    const threshold = currentTarget.getBoundingClientRect().top + sectionScrollMargin + 1;
    let visible = keys[0];
    for (const key of keys) {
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
    h('h1', null, msg('设置', 'Settings')),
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
          section('diagnostics', h(DiagnosticsPanel, { diagnostics, configuredBase, query, cliResult, cliUpdate, checkCli, credentialDrift,
            authStatus: authStatus === 'unauthenticated' && ['rejected', 'forbidden'].includes(authReason) ? 'invalid' : authStatus,
            authReason, workspace, inspection, diagnosticsResult, diagnosticsChecking, onRunDiagnostics, diagnosticsQuery, onDiagnosticsResult, onRecheckSubagent, onSelectWorkspace,
            onOpenAccount: () => revealSection('account', true),
            onOpenUpdates: () => revealSection('updates', true),
            releaseInfo: diagnosticRelease?.info, releaseStatus: diagnosticRelease?.status })),
          section('cli', h(CliSettings, { advisory: cliAdvisory, result: cliResult, check: checkCli })),
          section('api',
            h('label', { className: 'pg-settings-field' },
              msg('远程 API 必须使用 HTTPS；本机 HTTP 仅用于调试。', 'Remote APIs require HTTPS. Local HTTP is for debugging.'),
              h('input', { className: 'pg-input', type: 'url', value: configuredBase ?? '', readOnly: true,
                placeholder: msg('地址暂不可用', 'Address unavailable') }))),
          section('prefs', h(PreferenceSetting, { kind: 'language' }), h(PreferenceSetting, { kind: 'theme' }), notices),
          section('updates', release)) : null))));
}
