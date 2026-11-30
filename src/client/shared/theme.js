import { useSyncExternalStore } from 'react';

const storageKey = 'dsh-playground.ui-theme';
const listeners = new Set();

function readTheme() {
  try {
    const value = globalThis.window?.localStorage?.getItem(storageKey);
    return value === 'light' || value === 'dark' ? value : 'follow';
  } catch {
    return 'follow';
  }
}

let preference = readTheme();
const snapshot = () => preference;

function subscribe(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useThemePreference() {
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}

export function useThemeClass(base) {
  const theme = useThemePreference();
  return theme === 'follow' ? base : base + ' pg-theme-' + theme;
}

export function setThemePreference(value) {
  if (value === preference || !['follow', 'light', 'dark'].includes(value)) return;
  preference = value;
  try {
    const storage = globalThis.window?.localStorage;
    if (value === 'follow') storage?.removeItem(storageKey);
    else storage?.setItem(storageKey, value);
  } catch {}
  for (const notify of listeners) notify();
}
