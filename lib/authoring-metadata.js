import { cleanDetail } from './redaction.js';

export const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
export const isCount = (value) => Number.isSafeInteger(value) && value >= 0;

export const fixLimits = { count: 20, code: 64, path: 240, message: 240, fix: 240 };

// Send only diagnostic fields. Redact before clipping so a cut cannot
// conceal a credential prefix from the redactor.
export function preflightFixPayload(findings) {
  let truncated = findings.length > fixLimits.count;
  function field(value, limit) {
    if (value.length > limit) truncated = true;
    const text = cleanDetail(value, { maxChars: limit })
      .replace(/<(?:已隐藏|路径|邮箱)>/g, '[redacted]')
      .replace(/\btoken["']?\s*:\s*.+/i, 'token: [redacted]');
    if (text.length <= limit) return text || '[unavailable]';
    truncated = true;
    return text.slice(0, limit - 1).replace(/[\ud800-\udbff]$/, '') + '…';
  }
  const items = findings.slice(0, fixLimits.count).map(({ severity, code, path, message, fix }) => ({
    severity, code: field(code, fixLimits.code), ...(path ? { path: field(path, fixLimits.path) } : {}),
    message: field(message, fixLimits.message), fix: field(fix, fixLimits.fix),
  }));
  return { findings: items, ...(truncated && { truncated }) };
}

export function validPreflightMetadata(value) {
  if (value === undefined) return true;
  if (!isRecord(value)) return false;
  const { profile, title, workflowSteps, checks, claims, outputs } = value;
  return [profile, title].every((text) => text === undefined || typeof text === 'string')
    && [workflowSteps, checks, claims].every((count) => count === undefined || isCount(count))
    && (outputs === undefined || Array.isArray(outputs) && outputs.every((output) => isRecord(output)
      && typeof output.file === 'string' && output.file.trim() !== ''
      && (output.format === undefined || typeof output.format === 'string')
      && (output.schema_declared === undefined || typeof output.schema_declared === 'boolean')));
}
