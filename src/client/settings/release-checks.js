import { compareVersions, parseVersion } from '../../../lib/release-versions.js';

const key = ['playground', 'release-checks', 'v1'].join('.');
const pendingKey = 'playground.pending-upgrade.v1';
const day = 24 * 60 * 60 * 1000;
const retryDelay = 3 * 60 * 1000;
const channels = ['stable', 'beta'];
const supported = ['registry', 'git_pinned', 'git_unpinned', 'file'];

export function pinnedReleaseSpec(target) {
  return /^github:tjyyy3\/dsh-playground#[0-9a-f]{40}$/.test(target?.gitSpec) ? target.gitSpec : null;
}

export function isEligibleReleaseUpgrade(release) {
  return release.status === 'ready' && release.comparison === 'upgrade' && Boolean(release.target?.version)
    && !release.incomplete && !release.restartRequired && release.compatible === true
    && release.registry?.status === 'ready' && supported.includes(release.source)
    && (release.source === 'registry' || Boolean(pinnedReleaseSpec(release.target)));
}

export function createReleaseChecks(query, storage, now = Date.now) {
  let saved;
  try { saved = JSON.parse(storage()?.getItem(key)); } catch { /* Private browsing. */ }
  let pending;
  try { pending = JSON.parse(storage()?.getItem(pendingKey)); } catch { /* Storage can be unavailable. */ }
  const from = parseVersion(pending?.from);
  const to = parseVersion(pending?.to);
  if (!from || !to || compareVersions(to, from) <= 0 || !Number.isFinite(pending?.startedAt) || pending.startedAt < 0) pending = null;
  const records = { ...saved?.records };
  const installedVersions = new Map();
  let channel = saved?.channel;
  let rateLimitUntil = Number.isFinite(saved?.rateLimitUntil) ? saved.rateLimitUntil : 0;
  let infoRetryAt = 0;
  let state = { enabled: saved?.enabled !== false, version: null, upgradeNotice: null };
  let active;
  const listeners = new Set();
  const publish = (version, enabled = state.enabled, upgradeNotice = state.upgradeNotice) => {
    if (enabled === state.enabled && version === state.version && upgradeNotice === state.upgradeNotice) return;
    state = { enabled, version, upgradeNotice };
    for (const listener of listeners) listener();
  };
  const save = () => {
    try { storage()?.setItem(key, JSON.stringify({ enabled: state.enabled, channel, records, rateLimitUntil })); } catch { /* Keep in memory. */ }
  };
  const clearPending = () => {
    pending = null;
    try { storage()?.removeItem(pendingKey); } catch { /* Keep the in-memory state accurate. */ }
  };
  function observed(info) {
    const current = parseVersion(info?.currentVersion);
    if (!pending || !current) return;
    if (compareVersions(current, parseVersion(pending.to)) >= 0) {
      const notice = { kind: 'applied', version: info.currentVersion, notesUrl: pending.notesUrl };
      clearPending();
      publish(state.version, state.enabled, notice);
    } else if (info.currentVersion === pending.from && !info.restartRequired && now() - pending.startedAt > 120000) {
      publish(state.version, state.enabled, { kind: 'pending', version: pending.to });
    }
  }
  const identity = info => [info.channel, info.currentVersion, info.installedVersion, info.source].join('/');
  const fresh = (entry, time) => entry?.checkedAt <= time && time - entry.checkedAt < day;
  function record(result) {
    observed(result);
    if (!channels.includes(result?.channel)) return;
    channel = result.channel;
    const time = now();
    const id = identity(result);
    const authoritative = result.status === 'ready' && !result.incomplete
      && (!result.target || result.comparison === 'current' || result.comparison === 'downgrade'
        || (result.registry?.status === 'ready' && typeof result.compatible === 'boolean'));
    if (authoritative) {
      const targetVersion = isEligibleReleaseUpgrade(result) ? result.target.version : null;
      records[channel] = { identity: id, checkedAt: time,
        version: targetVersion === installedVersions.get(channel) ? null : targetVersion };
    } else {
      const previous = records[channel];
      const resetAt = result.error === 'rate_limited' ? Date.parse(result.resetAt) : NaN;
      if (resetAt > time) rateLimitUntil = Math.max(rateLimitUntil, resetAt);
      records[channel] = { ...(previous?.identity === id && fresh(previous, time) ? previous : { identity: id }),
        retryAt: resetAt > time ? resetAt : time + retryDelay };
    }
    const entry = records[channel];
    publish(state.enabled && fresh(entry, time) ? entry.version : null);
    save();
  }
  function cancel() { active?.abort(); active = null; }
  async function check() {
    if ((!state.enabled && !pending) || active || infoRetryAt > now()) return;
    const controller = new AbortController();
    active = controller;
    const timer = setTimeout(() => controller.abort(), 150000);
    const aborted = new Promise((_, reject) => controller.signal.addEventListener('abort', () => reject(controller.signal.reason), { once: true }));
    let info;
    try {
      info = await Promise.race([query({ action: 'releases', check: false }, controller.signal), aborted]);
      if (controller.signal.aborted) return;
      observed(info);
      if (!state.enabled) return;
      if (!channels.includes(info?.channel) || info.status === 'unavailable') { infoRetryAt = now() + retryDelay; publish(null); return; }
      if (info.restartRequired || !supported.includes(info.source)) { publish(null); return; }
      const entry = records[info.channel];
      const time = now();
      const matches = entry?.identity === identity(info);
      const cached = channel === info.channel && matches && fresh(entry, time);
      publish(cached ? entry.version : null);
      if ((info.source !== 'registry' && rateLimitUntil > time) || (matches && entry.retryAt > time) || (cached && entry.retryAt === undefined)) return;
      const result = await Promise.race([query({ action: 'releases', check: true,
        ...(info.source !== 'registry' ? { verifyPackage: true } : {}) }, controller.signal), aborted]);
      if (!controller.signal.aborted) record(channels.includes(result?.channel) ? result : info);
    } catch {
      if (active !== controller) return;
      if (info) record(info);
      else { infoRetryAt = now() + retryDelay; publish(null); }
    }
    finally { clearTimeout(timer); if (active === controller) active = null; }
  }
  return {
    getSnapshot: () => state,
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    check, cancel,
    checkPending() { if (pending) return check(); },
    observed,
    beginUpgrade(info, target) {
      pending = { from: info.currentVersion, to: target.version, startedAt: now(), notesUrl: target.notesUrl };
      try { storage()?.setItem(pendingKey, JSON.stringify(pending)); } catch { /* Installation still works without persistence. */ }
      publish(state.version, state.enabled, null);
    },
    finishUpgrade(status) {
      if (['busy', 'restored', 'failed', 'unavailable'].includes(status)) clearPending();
    },
    dismissUpgrade() { clearPending(); publish(state.version, state.enabled, null); },
    setEnabled(enabled) {
      cancel();
      publish(null, enabled);
      save();
      if (enabled) void check();
    },
    checked(result) { cancel(); infoRetryAt = 0; record(result); },
    installed(installedChannel, version) {
      if (!channels.includes(installedChannel) || !version) return;
      installedVersions.set(installedChannel, version);
      if (records[installedChannel]?.version !== version) return;
      delete records[installedChannel];
      if (channel === installedChannel) publish(null);
      save();
    },
  };
}
