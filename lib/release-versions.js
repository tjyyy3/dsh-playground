const numeric = /^(?:0|[1-9][0-9]*)$/;
const versionPattern = /^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;

export function parseVersion(version) {
  if (typeof version !== 'string' || version.length > 256) return null;
  const match = versionPattern.exec(version);
  if (match?.[0] !== version) return null;
  const prerelease = match[4]?.split('.') ?? [];
  if (prerelease.some((identifier) => /^[0-9]+$/.test(identifier) && !numeric.test(identifier))) return null;
  return {
    core: match.slice(1, 4).map((identifier) => BigInt(identifier)),
    prerelease: prerelease.map((identifier) => numeric.test(identifier) ? BigInt(identifier) : identifier),
  };
}

export function compareVersions(left, right) {
  for (const [i, identifier] of left.core.entries()) {
    if (identifier !== right.core[i]) return identifier > right.core[i] ? 1 : -1;
  }
  const leftIds = left.prerelease;
  const rightIds = right.prerelease;
  if (leftIds.length === 0 || rightIds.length === 0) return Math.sign(rightIds.length - leftIds.length);
  for (let i = 0; i < Math.min(leftIds.length, rightIds.length); i += 1) {
    const a = leftIds[i];
    const b = rightIds[i];
    if (a === b) continue;
    if (typeof a !== typeof b) return typeof a === 'bigint' ? -1 : 1;
    return a > b ? 1 : -1;
  }
  return Math.sign(leftIds.length - rightIds.length);
}
