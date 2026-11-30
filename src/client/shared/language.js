import { getPreference, setHostLanguage, usePreference } from './preferences.js';

export const languagePreference = () => getPreference('language');

export const currentHostLanguage = () => (/^en(?:-|$)/i.test(getPreference('hostLanguage') ?? globalThis.document?.documentElement?.lang ?? '') ? 'en' : 'zh');
export const currentLanguage = () => languagePreference() ?? currentHostLanguage();
export const msg = (chinese, english) => currentLanguage() === 'en' ? english : chinese;

export function followHostLocale(locale) {
  if (!locale?.getSnapshot || !locale.subscribe) return;
  const update = () => setHostLanguage(locale.getSnapshot().active);
  update();
  const unsubscribe = locale.subscribe(update);
  return () => { unsubscribe(); setHostLanguage(undefined); };
}

const snapshot = () => `${languagePreference() ?? 'follow'}-${currentHostLanguage()}`;

export function usePluginLanguage() {
  usePreference(snapshot);
  return currentLanguage();
}
