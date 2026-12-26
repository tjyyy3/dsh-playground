import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { createRequire } from 'node:module';
import { DEFAULT_HOST_MINIMUM, sanitizeHostVersion } from './compatibility.js';

export const FALLBACK_HOST_MINIMUM = DEFAULT_HOST_MINIMUM;
export { sanitizeHostVersion };

const VERIFIED_DSH_HOST_PACKAGES = new Set([
  '@deepseek-ai/dsh-app-boot',
  '@deepseek-ai/dsh-desktop-host',
  '@deepseek-ai/dsh-desktop',
  '@deepseek-ai/dsh-host',
  '@deepseek-ai/dsh-app',
  '@deepseek-ai/dsh',
]);

function isVerifiedHostPackage(name, expectedName) {
  if (typeof name !== 'string' || !name) return false;
  if (expectedName) return name === expectedName;
  return VERIFIED_DSH_HOST_PACKAGES.has(name);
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
      if (version && isVerifiedHostPackage(pkg?.name, expectedName)) {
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
  const candidates = [];
  for (const getter of [boot.getDshRuntimeVersion, boot.getHostVersion, boot.getAppVersion]) {
    if (typeof getter === 'function') {
      try { candidates.push(getter()); } catch { /* ignore */ }
    }
  }
  candidates.push(
    boot.DSH_VERSION,
    boot.APP_VERSION,
    boot.HOST_VERSION,
    boot.hostVersion,
    boot.appVersion,
    boot.version,
  );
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
        if (version && isVerifiedHostPackage(pkg?.name, '@deepseek-ai/dsh-app-boot')) return version;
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
