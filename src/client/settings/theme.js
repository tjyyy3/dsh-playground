import { msg, usePluginLanguage } from '../shared/language.js';
import { h } from '../shared/react.js';
import { setThemePreference, useThemePreference } from '../shared/theme.js';
import { PreferenceMenu } from './preference-menu.js';

function options() {
  return [['follow', msg('跟随 DSH', 'Follow DSH')], ['light', msg('日间', 'Light')], ['dark', msg('夜间', 'Dark')]];
}

function ThemeIcon() {
  return h('svg', { width: 18, height: 18, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.7,
    strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true },
    h('g', { className: 'pg-theme-sun' }, h('circle', { cx: 12, cy: 12, r: 4 }),
      h('path', { d: 'M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5' })),
    h('path', { className: 'pg-theme-moon', d: 'M20.9 13.35A9 9 0 0 1 10.65 3.1 9 9 0 1 0 20.9 13.35Z' }));
}

export function ThemeMenu() {
  usePluginLanguage();
  const preference = useThemePreference();
  return h(PreferenceMenu, { label: msg('界面主题', 'Interface theme'), preference, options: options(),
    select: setThemePreference, icon: h(ThemeIcon) });
}

export function ThemeSetting() {
  const preference = useThemePreference();
  const label = msg('界面主题', 'Interface theme');
  return h('div', { className: 'pg-settings-preference' }, h('div', null, label),
    h('div', { className: 'pg-settings-segmented', role: 'group', 'aria-label': label },
      options().map(([value, text]) => h('button', { key: value, type: 'button',
        'aria-pressed': preference === value, onClick: () => setThemePreference(value) }, text))));
}
