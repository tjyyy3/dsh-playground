import { createSnapshotStore } from '@deepseek-ai/dsh-client-store';
import { useSyncExternalStore } from 'react';
import { msg } from './preferences.js';
import { h } from './react.js';

const storageKey = 'dsh-playground.bookmarks.v1';
const limit = 100;

function publicMetadata(challenge) {
  return {
    ...Object.fromEntries(['origin', 'discipline', 'status'].filter((key) => typeof challenge[key] === 'string')
      .map((key) => [key, challenge[key]])),
    ...Object.fromEntries(['difficulty', 'attempts'].filter((key) => Number.isFinite(challenge[key]))
      .map((key) => [key, challenge[key]])),
    ...(Array.isArray(challenge.tags) ? { tags: challenge.tags.filter((tag) => typeof tag === 'string') } : {}),
  };
}

function readBookmarks() {
  try {
    const saved = JSON.parse(globalThis.window?.localStorage?.getItem(storageKey) ?? '[]');
    if (!Array.isArray(saved)) return [];
    const seen = new Set();
    return saved.filter((item) => item && typeof item.id === 'string' && item.id.trim() && item.id.length <= 200
      && typeof item.title === 'string' && typeof item.titleZh === 'string' && Number.isFinite(item.savedAt))
      .sort((a, b) => b.savedAt - a.savedAt)
      .filter(({ id }) => !seen.has(id) && seen.add(id)).slice(0, limit)
      .map((item) => ({ id: item.id, title: item.title, titleZh: item.titleZh, savedAt: item.savedAt, ...publicMetadata(item) }));
  } catch { return []; }
}

const store = createSnapshotStore(readBookmarks());
export const useBookmarks = () => useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);

function save(items) {
  try { globalThis.window?.localStorage?.setItem(storageKey, JSON.stringify(items)); } catch {}
  store.set(items);
}

export function removeBookmark(id) {
  save(store.getSnapshot().filter((item) => item.id !== String(id)));
}

export function BookmarkStar({ filled = false }) {
  return h('svg', { width: 16, height: 16, viewBox: '0 0 24 24', fill: filled ? 'currentColor' : 'none', stroke: 'currentColor',
    strokeWidth: 1.7, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true, focusable: 'false' },
  h('path', { d: 'm12 3 2.78 5.63 6.22.91-4.5 4.38 1.06 6.19L12 17.18l-5.56 2.93 1.06-6.19L3 9.54l6.22-.91L12 3Z' }));
}

export function BookmarkButton({ challenge }) {
  const bookmarks = useBookmarks();
  const id = String(challenge.id);
  const saved = bookmarks.some((item) => item.id === id);
  const title = msg(challenge.titleZh || challenge.title, challenge.title || challenge.titleZh) || id;
  const label = msg(saved ? '取消收藏' : '收藏赛题', saved ? 'Remove bookmark' : 'Bookmark challenge');
  return h('button', { type: 'button', className: 'pg-button pg-bookmark', 'aria-pressed': saved,
    'aria-label': msg(`${label}：${title}`, `${label}: ${title}`), title: label,
    onClick: (event) => {
      event.stopPropagation();
      if (saved) removeBookmark(id);
      else save([{ id, title: challenge.title || '', titleZh: challenge.titleZh || '', savedAt: Date.now(), ...publicMetadata(challenge) },
        ...store.getSnapshot().filter((item) => item.id !== id)].slice(0, limit));
    } }, h(BookmarkStar, { filled: saved }));
}
