export class PlaygroundApiError extends Error {
  constructor(message, { code = 'request_failed', status, url, cause } = {}) {
    super(message);
    this.name = 'PlaygroundApiError';
    this.code = code;
    this.status = status;
    this.url = url;
    if (cause !== undefined) this.cause = cause;
  }
}

export function positiveInteger(value, fallback, { min = 1, max = Number.MAX_SAFE_INTEGER } = {}) {
  if (value === undefined || value === null || value === '') return fallback;
  const parsed = typeof value === 'number' ? value : Number(value);
  if (!Number.isInteger(parsed) || parsed < min) {
    throw new PlaygroundApiError(`expected an integer >= ${min}, received ${String(value)}`, { code: 'invalid_argument' });
  }
  return Math.min(parsed, max);
}

export function cleanString(value) {
  return typeof value === 'string' ? value.trim() : '';
}

export function finiteNumber(value) {
  if (value === null || value === undefined || value === '') return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

export function booleanOrUndefined(value) {
  return typeof value === 'boolean' ? value : undefined;
}

export function compactObject(value) {
  const out = {};
  for (const [key, entry] of Object.entries(value)) {
    if (entry === undefined || entry === null || entry === '') continue;
    out[key] = entry;
  }
  return out;
}

export function booleanOf(value) {
  if (typeof value === 'boolean') return value;
  if (value === 'true' || value === 1) return true;
  if (value === 'false' || value === 0) return false;
  return undefined;
}

export const plainObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
export const firstDefined = (...values) => values.find((value) => value !== undefined && value !== null);
