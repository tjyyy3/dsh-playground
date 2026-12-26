import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { createRequire } from 'node:module';

const SAFE_HOST_VERSION = /^\d{1,9}\.\d{1,9}\.\d{1,9}(?:-[0-9A-Za-z-]{1,24}(?:\.[0-9A-Za-z-]{1,24})*)?$/;
export const FALLBACK_HOST_MINIMUM = '>=0.2.1-rc.5';

export function sanitizeHostVersion(value) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim().replace(/^v(?=\d)/, '');
  return SAFE_HOST_VERSION.test(trimmed) ? trimmed : null;
}

export function readPluginManifest() {
  try {
    return JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'));
  } catch {
    return {};
  }
}

export function readHostMinimum(manifest = readPluginManifest()) {
  const minimum = typeof manifest?.engines?.dsh === 'string' ? manifest.engines.dsh.trim() : '';
  return minimum || FALLBACK_HOST_MINIMUM;
}

function readPackageVersionNear(entryPath, expectedName) {
  if (typeof entryPath !== 'string' || !entryPath) return null;
  let dir = dirname(entryPath);
  for (let depth = 0; depth < 4; depth += 1) {
    try {
      const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
      const version = sanitizeHostVersion(pkg?.version);
      if (version && (!expectedName || pkg?.name === expectedName || String(pkg?.name || '').startsWith('@deepseek-ai/dsh'))) {
        return version;
      }
    } catch { /* walk up */ }
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return null;
}

function readVersionFromBoot(boot) {
  if (!boot || typeof boot !== 'object') return null;
  const candidates = [
    boot.DSH_VERSION,
    boot.APP_VERSION,
    boot.HOST_VERSION,
    boot.hostVersion,
    boot.appVersion,
    boot.version,
  ];
  for (const getter of [boot.getHostVersion, boot.getAppVersion]) {
    if (typeof getter === 'function') {
      try { candidates.push(getter()); } catch { /* ignore */ }
    }
  }
  for (const candidate of candidates) {
    const version = sanitizeHostVersion(candidate);
    if (version) return version;
  }
  return null;
}

function readVersionFromContext(ctx) {
  if (!ctx) return null;
  const candidates = [];
  try { candidates.push(ctx.get?.('appVersion')); } catch { /* ignore */ }
  let profileContext;
  try { profileContext = ctx.get?.('profileContext'); } catch { /* ignore */ }
  if (profileContext && typeof profileContext === 'object') {
    candidates.push(profileContext.dshVersion, profileContext.hostVersion, profileContext.appVersion, profileContext.version);
  }
  for (const candidate of candidates) {
    const version = sanitizeHostVersion(candidate);
    if (version) return version;
  }
  const installAnchor = profileContext?.installAnchor;
  if (typeof installAnchor === 'string' && installAnchor) {
    try {
      const req = createRequire(installAnchor);
      try {
        const bootPkgPath = req.resolve('@deepseek-ai/dsh-app-boot/package.json');
        const pkg = JSON.parse(readFileSync(bootPkgPath, 'utf8'));
        const version = sanitizeHostVersion(pkg?.version);
        if (version) return version;
      } catch { /* try main entry */ }
      try {
        const bootEntry = req.resolve('@deepseek-ai/dsh-app-boot');
        const version = readPackageVersionNear(bootEntry, '@deepseek-ai/dsh-app-boot');
        if (version) return version;
      } catch { /* ignore */ }
    } catch { /* ignore */ }
    const anchorVersion = readPackageVersionNear(installAnchor);
    if (anchorVersion) return anchorVersion;
  }
  return null;
}

/**
 * Inspect the running DSH host version and plugin compatibility without exposing local paths or secrets.
 */
export async function inspectHostEnvironment({ ctx, hostModule, manifest = readPluginManifest() } = {}) {
  const hostMinimum = readHostMinimum(manifest);
  let boot = null;
  if (typeof hostModule === 'function') {
    try {
      boot = await hostModule('@deepseek-ai/dsh-app-boot');
    } catch {
      boot = null;
    }
  }
  let hostCompatible = null;
  if (typeof boot?.evaluatePluginCompatibility === 'function') {
    try {
      hostCompatible = boot.evaluatePluginCompatibility(manifest) === undefined;
    } catch {
      hostCompatible = null;
    }
  }
  const hostVersion = readVersionFromBoot(boot) ?? readVersionFromContext(ctx) ?? null;
  return {
    hostVersion,
    hostCompatible,
    hostMinimum,
  };
}
