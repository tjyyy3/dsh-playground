export const PANORAMA_OVERRIDES_KEY = 'playground:panorama-overrides:v1';

const MAX_WORKSPACES = 50;
const MAX_ENTRIES = 200;
const memoryStore = new Map();

export const EMPTY_OVERRIDES = Object.freeze({ hidden: Object.freeze([]), reassigned: Object.freeze({}) });

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function sanitizeChallenge(raw) {
  if (!isPlainObject(raw)) return null;
  const id = typeof raw.id === 'string' ? raw.id.trim() : '';
  const baseUrl = typeof raw.baseUrl === 'string' ? raw.baseUrl.trim() : '';
  if (!id || id.length > 200 || !baseUrl || baseUrl.length > 2000) return null;
  try {
    const parsed = new URL(baseUrl);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
  } catch {
    return null;
  }
  const title = typeof raw.title === 'string' && raw.title.trim() ? raw.title.trim().slice(0, 500) : undefined;
  const titleZh = typeof raw.titleZh === 'string' && raw.titleZh.trim() ? raw.titleZh.trim().slice(0, 500) : undefined;
  return {
    id,
    baseUrl,
    ...(title ? { title } : {}),
    ...(titleZh && titleZh !== title ? { titleZh } : {}),
  };
}

function sanitizeWorkspaceOverrides(raw) {
  if (!isPlainObject(raw)) return { hidden: [], reassigned: {} };
  const hidden = Array.isArray(raw.hidden)
    ? [...new Set(raw.hidden.filter((id) => typeof id === 'string' && id.trim() && id.length <= 200))].slice(-MAX_ENTRIES)
    : [];
  const reassigned = {};
  if (isPlainObject(raw.reassigned)) {
    for (const [sessionId, value] of Object.entries(raw.reassigned).slice(-MAX_ENTRIES)) {
      if (!sessionId || sessionId.length > 200) continue;
      const challenge = sanitizeChallenge(value);
      if (challenge) reassigned[sessionId] = challenge;
    }
  }
  return { hidden, reassigned };
}

function getStorage() {
  try {
    return globalThis.window?.localStorage ?? null;
  } catch {
    return null;
  }
}

function readAllFromStorage() {
  const storage = getStorage();
  if (typeof storage?.getItem === 'function') {
    try {
      const raw = storage.getItem(PANORAMA_OVERRIDES_KEY);
      if (typeof raw === 'string' && raw.trim().startsWith('{')) {
        const parsed = JSON.parse(raw);
        if (isPlainObject(parsed)) return parsed;
      }
    } catch {}
  }
  return null;
}

export function loadPanoramaOverrides(workspaceId) {
  if (!workspaceId) return { hidden: [], reassigned: {} };
  if (memoryStore.has(workspaceId)) {
    return sanitizeWorkspaceOverrides(memoryStore.get(workspaceId));
  }
  const fromStorage = readAllFromStorage();
  if (fromStorage && Object.hasOwn(fromStorage, workspaceId)) {
    return sanitizeWorkspaceOverrides(fromStorage[workspaceId]);
  }
  return { hidden: [], reassigned: {} };
}

export function savePanoramaOverrides(workspaceId, overrides) {
  if (!workspaceId) return;
  const clean = sanitizeWorkspaceOverrides(overrides);
  const empty = clean.hidden.length === 0 && Object.keys(clean.reassigned).length === 0;
  const storage = getStorage();
  if (typeof storage?.setItem === 'function') {
    try {
      const all = { ...(readAllFromStorage() ?? {}) };
      if (empty) delete all[workspaceId];
      else all[workspaceId] = clean;
      const keys = Object.keys(all);
      const bounded = keys.length > MAX_WORKSPACES
        ? Object.fromEntries(keys.slice(-MAX_WORKSPACES).map((key) => [key, all[key]]))
        : all;
      storage.setItem(PANORAMA_OVERRIDES_KEY, JSON.stringify(bounded));
      memoryStore.delete(workspaceId);
      return;
    } catch {}
  }
  if (empty && !readAllFromStorage()?.[workspaceId]) memoryStore.delete(workspaceId);
  else {
    memoryStore.delete(workspaceId);
    memoryStore.set(workspaceId, clean);
    while (memoryStore.size > MAX_WORKSPACES) memoryStore.delete(memoryStore.keys().next().value);
  }
}

export function hideAutoStandalone(overrides, sessionId) {
  const current = sanitizeWorkspaceOverrides(overrides);
  if (!sessionId || current.hidden.includes(sessionId)) return current;
  return { ...current, hidden: [...current.hidden, sessionId].slice(-MAX_ENTRIES) };
}

export function restoreAutoStandalone(overrides, sessionId) {
  const current = sanitizeWorkspaceOverrides(overrides);
  if (!sessionId) return { ...current, hidden: [] };
  return { ...current, hidden: current.hidden.filter((id) => id !== sessionId) };
}

export function reassignAutoStandalone(overrides, sessionId, challenge) {
  const current = sanitizeWorkspaceOverrides(overrides);
  if (!sessionId) return current;
  const next = { ...current.reassigned };
  const clean = challenge ? sanitizeChallenge(challenge) : null;
  if (clean) next[sessionId] = clean;
  else delete next[sessionId];
  return { ...current, reassigned: next };
}

export function applyPanoramaOverrides(rows, overrides) {
  if (!Array.isArray(rows)) return { rows, hiddenRows: [] };
  const hiddenSet = new Set(overrides?.hidden ?? []);
  const reassigned = overrides?.reassigned ?? {};
  const visible = [];
  const hiddenRows = [];
  for (const row of rows) {
    if (!row || row.source !== 'standalone' || row.recognition !== 'auto') {
      visible.push(row);
      continue;
    }
    if (hiddenSet.has(row.childId)) {
      hiddenRows.push(row);
      continue;
    }
    const override = Object.hasOwn(reassigned, row.childId) ? sanitizeChallenge(reassigned[row.childId]) : null;
    if (override && (override.id !== row.challenge?.id || override.baseUrl !== row.challenge?.baseUrl)) {
      visible.push({
        ...row,
        challenge: override,
        originalChallenge: row.challenge,
        reassigned: true,
      });
    } else {
      visible.push(row);
    }
  }
  return { rows: visible, hiddenRows };
}
