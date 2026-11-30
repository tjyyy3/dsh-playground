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
const update = (kind, value) => store.set({ ...store.getSnapshot(), [kind]: value });
export const setHostLanguage = (value) => update('hostLanguage', value);

export function setPreference(kind, value) {
  if (value === getPreference(kind) || (value !== null && !options[kind].includes(value))) return;
  try {
    const storage = globalThis.window?.localStorage;
    if (value === null) storage?.removeItem(storageKey(kind));
    else storage?.setItem(storageKey(kind), value);
  } catch {}
  update(kind, value);
}

export const usePreference = (snapshot) => useSyncExternalStore(store.subscribe, snapshot, snapshot);

const themeSnapshot = () => getPreference('theme');
export function useThemeClass(base) {
  const theme = usePreference(themeSnapshot);
  return theme ? base + ' pg-theme-' + theme : base;
}
