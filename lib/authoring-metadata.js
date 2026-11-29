export const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
export const isCount = (value) => Number.isSafeInteger(value) && value >= 0;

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
