const SAFE_HOST_VERSION = /^\d{1,9}\.\d{1,9}\.\d{1,9}(?:-[0-9A-Za-z-]{1,24}(?:\.[0-9A-Za-z-]{1,24})*)?$/;

export const DEFAULT_HOST_MINIMUM = '>=0.2.1-rc.5';

export function sanitizeHostVersion(value) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim().replace(/^v(?=\d)/, '');
  return SAFE_HOST_VERSION.test(trimmed) ? trimmed : null;
}
