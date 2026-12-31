import { createHash } from 'node:crypto';

export const ANON_SCOPE = 'anon';

const SCOPE_HASH_RE = /^[a-f0-9]{16}$/;

/**
 * Derive a fixed-length, non-reversible scope hash for an account ID or token.
 * Raw tokens or account secrets are never stored in cache keys, memory, or disk.
 */
export function scopeHashFor(identity) {
  if (identity === undefined || identity === null) return ANON_SCOPE;
  const text = String(identity).trim();
  if (!text) return ANON_SCOPE;
  return createHash('sha256').update(text, 'utf8').digest('hex').slice(0, 16);
}

/** Normalize a base URL so equivalent spellings share one cache partition. */
export function normalizeCacheBaseUrl(baseUrl) {
  const raw = String(baseUrl ?? '').trim();
  if (!raw) return '';
  try {
    const parsed = new URL(raw);
    parsed.search = '';
    parsed.hash = '';
    return parsed.toString().replace(/\/+$/, '');
  } catch {
    return raw.replace(/\/+$/, '');
  }
}

export function isValidScopeHash(visibility, scopeHash) {
  if (visibility === 'public') return scopeHash === ANON_SCOPE;
  if (visibility === 'private') return typeof scopeHash === 'string' && SCOPE_HASH_RE.test(scopeHash);
  return false;
}

export function createDescriptorNormalizer({ schemaVersion, resolvedDiskDir }) {
  return function normalizeDescriptor(descriptor) {
    const visibility = descriptor?.visibility === 'private'
      ? 'private'
      : descriptor?.visibility === 'public'
        ? 'public'
        : '';
    const baseUrl = normalizeCacheBaseUrl(descriptor?.baseUrl);
    const namespace = String(descriptor?.namespace ?? 'default');
    const key = String(descriptor?.key ?? '');
    const rawScope = visibility === 'public' ? ANON_SCOPE : descriptor?.scopeHash;
    const scopeHash = visibility === 'public'
      ? ANON_SCOPE
      : visibility === 'private' && typeof rawScope === 'string' && SCOPE_HASH_RE.test(rawScope)
        ? rawScope
        : '';
    const isolated = Boolean(visibility) && isValidScopeHash(visibility, scopeHash);
    const entryKey = isolated
      ? JSON.stringify([schemaVersion, baseUrl, visibility, scopeHash, namespace, key])
      : null;
    return {
      schemaVersion,
      baseUrl,
      visibility,
      scopeHash,
      namespace,
      key,
      isolated,
      entryKey,
      persist: isolated && Boolean(baseUrl) && descriptor?.persist !== false && Boolean(resolvedDiskDir),
      validate: typeof descriptor?.validate === 'function' ? descriptor.validate : undefined,
    };
  };
}
