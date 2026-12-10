import { readFileSync } from 'node:fs';
import { readBoundedResponse } from './api.js';
import { compareVersions, parseVersion } from './release-versions.js';

export { compareVersions, parseVersion } from './release-versions.js';

const repository = 'tjyyy3/dsh-playground';
const releasesApi = `https://api.github.com/repos/${repository}/releases`;
const releasesPage = `https://github.com/${repository}/releases`;
const distTagsApi = 'https://registry.npmjs.org/-/package/dsh-playground/dist-tags';
const pageSize = 50;
const maxPages = 5;
const cacheMs = 3 * 60 * 1000;
function releaseCandidate(release, channel) {
  if (release?.draft !== false || typeof release.tag_name !== 'string') return null;
  const tag = release.tag_name;
  const version = tag.startsWith('v') ? tag.slice(1) : tag;
  const parsed = parseVersion(version);
  if (!parsed) return null;
  const prerelease = parsed.prerelease.length > 0;
  if (prerelease !== release.prerelease) return { warning: 'prerelease_mismatch' };
  if (channel === 'stable' && prerelease) return null;

  // Only the published Release can supply the install commit, never a mutable tag ref.
  const commits = [...(typeof release.body === 'string' ? release.body : '').matchAll(/^Commit: ([0-9a-f]{40})\r?$/gm)];
  const commit = commits.length === 1 ? commits[0][1] : null;
  const gitSpec = commit ? `github:${repository}#${commit}` : null;
  return { parsed, target: { version, prerelease, notesUrl: `${releasesPage}/tag/${tag}`, commit, gitSpec } };
}

export function classifyInstallSource(bundle) {
  if (bundle?.update === 'registry') return 'registry';
  if (bundle?.update === 'git') return 'git_pinned';
  const prefix = 'dsh-playground@';
  const source = typeof bundle?.source === 'string' ? bundle.source.trim() : '';
  const spec = source.startsWith(prefix) ? source.slice(prefix.length) : source;
  if (/^link:/i.test(spec)) return 'link';
  if (/^file:|^(?:\/|[a-z]:[\\/]|\\\\|\.{1,2}[\\/])/i.test(spec)) return 'file';
  if (/^(?:github|gitlab|bitbucket|gist):|^git(?:\+[a-z]+)?:\/\/|^git@[^:]+:|^https?:\/\/(?:www\.)?(?:github\.com|gitlab\.com|bitbucket\.org)\/[^/]+\/[^/#]+(?:\.git)?(?:#.*)?$|^https?:\/\/[^?#]+\.git(?:[?#]|$)/i.test(spec)) {
    return /#[0-9a-f]{40}(?:&path:[^&]+)?$/i.test(spec) ? 'git_pinned' : 'git_unpinned';
  }
  if (/^https?:\/\//i.test(spec)) return /\.(?:tgz|tar(?:\.gz)?|zip)(?:[?#]|$)/i.test(spec) ? 'file' : 'unknown';
  if (spec && /^(?:[~^>=<*\d]|latest$|beta$|next$)/.test(spec)) return 'registry';
  return 'unknown';
}

const sourceHints = {
  registry: '通过 npm 安装。检查更新会核实目标版本及其公开安装包是否已在 npm 就绪。',
  git_pinned: '通过固定 commit 的 Git spec 安装。将发布版本的 Git spec 交给 DSH 插件管理器更新；目标必须来自同一仓库和目录。',
  git_unpinned: '当前 Git spec 未固定完整 commit，DSH 无法更新该来源。检查发布版本后复制固定 Git spec，填入 DSH 第三方插件安装框覆盖安装当前副本，可能提示重启。仅当返回 already-installed 时才移除后重新安装。',
  link: '当前为本地链接开发版。请在链接目录更新代码，再按 DSH 提示重新加载或重启。',
  file: '当前为本地文件或压缩包安装，DSH 无法更新该来源。请从 GitHub Release 页面复制固定 Git spec，填入 DSH 第三方插件安装框覆盖安装，可能提示重启。仅当返回 already-installed 时才移除后重新安装。',
  unknown: '无法确认安装来源。请在 DSH 插件管理器核对来源后选择安装或更新方式。',
};

function manifestVersion() {
  try {
    const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
    return parseVersion(version) ? version : null;
  } catch { return null; }
}

export function createReleaseQuery({ channel = 'stable', pluginManager = () => undefined, compatibility, canInstall,
  readVersion = manifestVersion, fetchImpl = globalThis.fetch, timeoutMs = 20000, now = Date.now } = {}) {
  const currentVersion = readVersion();
  const runningVersion = parseVersion(currentVersion);
  const cache = new Map();
  let rateLimit = null;

  return async function query({ check, verifyPackage }, { signal } = {}) {
    signal?.throwIfAborted();
    let installedVersion = readVersion();
    let source = 'unknown';
    try {
      const manager = pluginManager();
      const bundles = await manager?.listBundles?.();
      const bundle = bundles?.find((bundle) => bundle?.name === 'dsh-playground');
      source = classifyInstallSource(bundle);
      if (parseVersion(bundle?.version)) installedVersion = bundle.version;
    } catch { /* The host service can be absent during startup or shutdown. */ }
    const disk = parseVersion(installedVersion);
    const versionInfo = { currentVersion, currentChannel: runningVersion?.prerelease.length ? 'beta' : 'stable',
      installedVersion, restartRequired: Boolean(disk && runningVersion && compareVersions(disk, runningVersion) > 0),
      source, sourceHint: sourceHints[source], channel, target: null, comparison: null };
    const unavailable = (error, fields = {}) => ({ ...versionInfo, status: 'unavailable', error, ...fields });
    if (!runningVersion || !disk) return unavailable('version_unavailable');
    if (!check) return { ...versionInfo, status: 'unchecked' };
    const cacheKey = `${source}:${channel}`;
    const verifyRegistry = async (result) => {
      if (!result.target || (verifyPackage !== true && (source !== 'registry' || result.comparison !== 'upgrade'))) return result;
      const version = result.target.version;
      const tarball = `https://registry.npmjs.org/dsh-playground/-/dsh-playground-${version}.tgz`;
      let compatible;
      let registryTimeout;
      let stage = 'version';
      try {
        for (const url of [`https://registry.npmjs.org/dsh-playground/${encodeURIComponent(version)}`, tarball]) {
          registryTimeout = AbortSignal.timeout(timeoutMs);
          const requestSignal = signal ? AbortSignal.any([signal, registryTimeout]) : registryTimeout;
          requestSignal.throwIfAborted();
          const response = await fetchImpl(url, { method: stage === 'version' ? 'GET' : 'HEAD',
            headers: { accept: stage === 'version' ? 'application/json' : 'application/octet-stream' },
            credentials: 'omit', redirect: 'error', signal: requestSignal });
          if (!response.ok) {
            await response.body?.cancel();
            requestSignal.throwIfAborted();
            return { ...result, registry: { status: response.status === 404 ? 'pending' : 'error', stage } };
          }
          if (stage === 'version') {
            const metadata = JSON.parse(await readBoundedResponse(response));
            if (metadata?.name !== 'dsh-playground' || metadata.version !== version || metadata.dist?.tarball !== tarball) {
              throw new Error('Invalid registry version');
            }
            if (compatibility) compatible = await compatibility(metadata);
          } else await response.body?.cancel();
          requestSignal.throwIfAborted();
          stage = 'tarball';
        }
        return { ...result, compatible, canInstall: source === 'registry' && compatible === true && canInstall?.() === true,
          registry: { status: 'ready' } };
      } catch {
        signal?.throwIfAborted();
        return { ...result, registry: { status: 'error', stage, error: registryTimeout?.aborted ? 'timeout' : 'failed' } };
      }
    };
    const finish = async (value, until = now() + cacheMs) => {
      const result = await verifyRegistry(value);
      // Keep provisional package checks retryable while caching successful verification in full.
      if (value.status === 'ready') cache.set(cacheKey, { until, value: result.registry?.status === 'ready' ? result : value });
      return { ...versionInfo, ...result };
    };
    if (source !== 'registry' && rateLimit && rateLimit.until > now()) return unavailable('rate_limited', { resetAt: rateLimit.resetAt });
    const cached = cache.get(cacheKey);
    if (cached && cached.until > now()) {
      if (cached.value.registry?.status === 'ready') return { ...versionInfo, ...cached.value };
      return finish(cached.value, cached.until);
    }
    let timeout;
    let latest = null;
    const warnings = new Set();
    const ready = (incomplete = false) => ({ status: 'ready', target: latest?.target ?? null, incomplete, warnings: [...warnings],
      comparison: latest ? ['downgrade', 'current', 'upgrade'][compareVersions(latest.parsed, runningVersion) + 1] : null });
    try {
      if (source === 'registry') {
        timeout = AbortSignal.timeout(timeoutMs);
        const requestSignal = signal ? AbortSignal.any([signal, timeout]) : timeout;
        requestSignal.throwIfAborted();
        const response = await fetchImpl(distTagsApi, { method: 'GET', headers: { accept: 'application/json' },
          credentials: 'omit', redirect: 'error', signal: requestSignal });
        if (!response.ok) {
          await response.body?.cancel();
          throw new Error('Dist-tags request failed');
        }
        const distTags = JSON.parse(await readBoundedResponse(response));
        if (!distTags || typeof distTags !== 'object' || Array.isArray(distTags)) throw new Error('Invalid dist-tags');
        requestSignal.throwIfAborted();
        for (const version of channel === 'beta' ? [distTags.beta, distTags.latest] : [distTags.latest]) {
          const parsed = parseVersion(version);
          if (parsed && (channel !== 'stable' || parsed.prerelease.length === 0)
              && (!latest || compareVersions(parsed, latest.parsed) > 0)) {
            latest = { parsed, target: { version, prerelease: parsed.prerelease.length > 0,
              notesUrl: `${releasesPage}/tag/v${version}`, commit: null, gitSpec: null } };
          }
        }
        return finish(ready());
      }
      for (let page = 1; page <= maxPages; page += 1) {
        timeout = AbortSignal.timeout(timeoutMs);
        const requestSignal = signal ? AbortSignal.any([signal, timeout]) : timeout;
        requestSignal.throwIfAborted();
        const response = await fetchImpl(`${releasesApi}?per_page=${pageSize}&page=${page}`, {
          headers: { accept: 'application/vnd.github+json' }, redirect: 'error', signal: requestSignal,
        });
        if (!response.ok) {
          await response.body?.cancel();
          if ([403, 429].includes(response.status) && response.headers.get('x-ratelimit-remaining') === '0') {
            const reset = Number(response.headers.get('x-ratelimit-reset')) * 1000;
            const until = Number.isFinite(reset) && reset > now() ? reset : now() + cacheMs;
            rateLimit = { until, resetAt: new Date(until).toISOString() };
            return unavailable('rate_limited', { resetAt: rateLimit.resetAt });
          }
          throw new Error('Release list request failed');
        }
        const releases = JSON.parse(await readBoundedResponse(response));
        if (!Array.isArray(releases)) throw new Error('Invalid release list');
        requestSignal.throwIfAborted();
        for (const release of releases) {
          const candidate = releaseCandidate(release, channel);
          if (candidate?.warning) { warnings.add(candidate.warning); continue; }
          if (candidate && (!latest || compareVersions(candidate.parsed, latest.parsed) > 0)) latest = candidate;
        }
        if (!/<[^>]*>;\s*rel="next"/i.test(response.headers.get('link') ?? '')) {
          return finish(ready());
        }
      }
      const value = latest ? ready(true) : { status: 'unavailable', error: 'incomplete' };
      return finish(value);
    } catch {
      signal?.throwIfAborted();
      return unavailable(timeout?.aborted ? 'timeout' : 'failed');
    }
  };
}

export function createReleaseInstaller(query, pluginManager) {
  let busy = false;
  return async ({ version }, { signal } = {}) => {
    if (busy) return { status: 'busy' };
    busy = true;
    try {
      const release = await query({ check: true }, { signal });
      if (!release.canInstall || release.source !== 'registry' || release.registry?.status !== 'ready'
          || release.comparison !== 'upgrade' || release.restartRequired || release.incomplete
          || release.target?.version !== version) return { status: 'unavailable' };
      signal?.throwIfAborted();
      const manager = pluginManager();
      const update = typeof manager.updateBundle === 'function' ? await manager.updateBundle('dsh-playground', version) : null;
      if (update?.restore) {
        const bundles = await manager.listBundles();
        const restored = ['applied', 'restart-required'].includes(update.restore.application)
          && bundles.some(bundle => bundle.name === 'dsh-playground' && bundle.version === release.installedVersion);
        return { status: restored ? 'restored' : 'unverified' };
      }
      const outcome = typeof manager.updateBundle === 'function' ? update?.result
        : await manager.installBundle(`dsh-playground@${version}`, { saveExact: true });
      if (!['applied', 'restart-required'].includes(outcome?.application)) return { status: 'failed' };
      const bundles = await manager.listBundles();
      if (!bundles.some(bundle => bundle.name === 'dsh-playground' && bundle.version === version)) return { status: 'unverified' };
      return { status: outcome.application };
    } finally { busy = false; }
  };
}

let defaultQuery;
export function queryReleases(input, exec) {
  defaultQuery ??= createReleaseQuery();
  return defaultQuery(input, exec);
}
