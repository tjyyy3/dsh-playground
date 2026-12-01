export const zonedTimestamp = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})$/;

export function validZonedTimestamp(value) {
  if (typeof value !== 'string' || !zonedTimestamp.test(value) || !Number.isFinite(Date.parse(value))) return undefined;
  const day = value.slice(0, 10);
  return new Date(day).toISOString().slice(0, 10) === day ? value : undefined;
}
