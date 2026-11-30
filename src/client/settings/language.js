import { currentHostLanguage, languagePreference, msg, setLanguage, usePluginLanguage } from '../shared/language.js';
import { h } from '../shared/react.js';
import { PreferenceMenu } from './preference-menu.js';

export function LanguageMenu() {
  usePluginLanguage();
  const follow = msg('跟随 DSH', 'Follow DSH') + ' · ' + (currentHostLanguage() === 'en' ? 'English' : '中文');
  return h(PreferenceMenu, { label: msg('界面语言', 'Interface language'), preference: languagePreference(), select: setLanguage,
    options: [[null, follow], ['zh', '中文', 'zh'], ['en', 'English', 'en']],
    icon: h('svg', { width: 18, height: 18, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.7,
      strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true },
      h('path', { d: 'M3 5h12M9 2v3m3 0c-.7 5.4-4.3 9.2-9 12m2-9c1.3 3.2 3.5 5.6 6.5 7.4M13 21l4.5-11L22 21m-7.4-3.5h5.8' })),
  });
}
