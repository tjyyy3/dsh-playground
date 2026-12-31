import { createSnapshotStore } from '@deepseek-ai/dsh-client-store';
import { useSyncExternalStore } from 'react';

const options = { language: ['zh', 'en'], theme: ['light', 'dark'] };
const storageKey = (kind) => 'dsh-playground.ui-' + kind;
const store = createSnapshotStore(Object.fromEntries(Object.entries(options).map(([kind, choices]) => {
  let saved;
  try { saved = globalThis.window?.localStorage?.getItem(storageKey(kind)); } catch {}
  return [kind, choices.includes(saved) ? saved : null];
})));

export const getPreference = (kind) => store.getSnapshot()[kind];
const updatePreference = (kind, value) => store.set({ ...store.getSnapshot(), [kind]: value });

export function syncPreferencesFromStorage() {
  const current = store.getSnapshot();
  const next = { ...current };
  let changed = false;
  for (const [kind, choices] of Object.entries(options)) {
    let saved;
    try { saved = globalThis.window?.localStorage?.getItem(storageKey(kind)); } catch {}
    const resolved = choices.includes(saved) ? saved : null;
    if (next[kind] !== resolved) {
      next[kind] = resolved;
      changed = true;
    }
  }
  if (changed) store.set(next);
}

export function setPreference(kind, value) {
  if (value === getPreference(kind) || (value !== null && !options[kind].includes(value))) return;
  try {
    const storage = globalThis.window?.localStorage;
    if (value === null) storage?.removeItem(storageKey(kind));
    else storage?.setItem(storageKey(kind), value);
  } catch {}
  updatePreference(kind, value);
}

const usePreference = (snapshot) => useSyncExternalStore(store.subscribe, snapshot, snapshot);

const themeSnapshot = () => getPreference('theme');
export function useThemeClass(base) {
  const theme = usePreference(themeSnapshot);
  return theme ? base + ' pg-theme-' + theme : base;
}

export const currentHostLanguage = () => (/^en(?:-|$)/i.test(getPreference('hostLanguage') ?? globalThis.document?.documentElement?.lang ?? '') ? 'en' : 'zh');
export const currentLanguage = () => getPreference('language') ?? currentHostLanguage();
export const msg = (chinese, english) => currentLanguage() === 'en' ? english : chinese;

export function followHostLocale(locale) {
  if (!locale?.getSnapshot || !locale.subscribe) return;
  const update = () => updatePreference('hostLanguage', locale.getSnapshot().active);
  update();
  const unsubscribe = locale.subscribe(update);
  return () => { unsubscribe(); updatePreference('hostLanguage', undefined); };
}

const languageSnapshot = () => `${getPreference('language') ?? 'follow'}-${currentHostLanguage()}`;

export function usePluginLanguage() {
  usePreference(languageSnapshot);
  return currentLanguage();
}
