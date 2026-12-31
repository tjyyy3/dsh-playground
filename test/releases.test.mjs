import assert from 'node:assert/strict';
import { mkdtemp, mkdir, copyFile, cp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import test from 'node:test';
import { createReleaseQuery, classifyInstallSource, createReleaseInstaller } from '../lib/releases.js';
import { createReleaseChecks } from '../src/client/settings/release-checks.js';
import { DEFAULT_MAX_RESPONSE_BYTES } from '../lib/api.js';

const sha = 'a'.repeat(40);

test('automatic release checks persist a verified badge, throttle per channel and respect opt-out', async () => {
  const info = { channel: 'beta', source: 'registry', currentVersion: '1.0.0', installedVersion: '1.0.0' };
  const result = { status: 'ready', compatible: true, registry: { status: 'ready' },
    comparison: 'upgrade', target: { version: '1.0.1' } };
  let count = 0;
  let time = 1000;
  let saved;
  const make = () => createReleaseChecks(async ({ check }) => {
    if (check) count++;
    return { ...info, ...(check ? result : { status: 'unchecked' }) };
  }, () => ({ getItem: () => saved, setItem: (_, value) => { saved = value; } }), () => time);
  let checks = make();
  await Promise.all([checks.check(), checks.check()]);
  assert.equal(count, 1);
  checks = make();
  await checks.check();
  assert.equal(checks.getSnapshot().version, '1.0.1');
  assert.equal(count, 1);
  info.channel = 'stable';
  result.compatible = false;
  await checks.check();
  assert.equal(count, 2);
  assert.equal(checks.getSnapshot().version, null);
  time += 86400000;
  result.compatible = true;
  result.registry.status = 'pending';
  await checks.check();
  assert.equal(count, 3);
  assert.equal(checks.getSnapshot().version, null);
  checks.setEnabled(false);
  checks = make();
  info.channel = 'beta';
  await checks.check();
  assert.equal(count, 3);
  assert.equal(checks.getSnapshot().enabled, false);
});

test('current and older releases need no compatibility decision to cache the absence of an upgrade', async () => {
  for (const comparison of ['current', 'downgrade']) {
    const info = { channel: 'beta', source: 'registry', currentVersion: '1.0.1', installedVersion: '1.0.1' };
    let count = 0;
    let time = 0;
    const checks = createReleaseChecks(async ({ check }) => {
      if (!check) return info;
      count++;
      return { ...info, status: 'ready', registry: { status: 'ready' }, comparison,
        target: { version: comparison === 'current' ? '1.0.1' : '1.0.0' } };
    }, () => null, () => time);
    await checks.check();
    time += 23 * 60 * 60 * 1000;
    await checks.check();
    assert.equal(count, 1);
    assert.equal(checks.getSnapshot().version, null);
  }
});

test('automatic release checks retry provisional results before the next day', async () => {
  const info = { channel: 'beta', source: 'registry', currentVersion: '1.0.0', installedVersion: '1.0.0' };
  const ready = { status: 'ready', compatible: true, registry: { status: 'ready' }, comparison: 'upgrade', target: { version: '1.0.1' } };
  for (const provisional of [
    { status: 'unavailable', error: 'failed' },
    { status: 'unavailable', error: 'timeout' },
    { ...ready, registry: { status: 'pending', stage: 'tarball' } },
    { ...ready, incomplete: true },
  ]) {
    let count = 0;
    let time = 1000;
    let saved;
    const make = () => createReleaseChecks(async ({ check }) => check
      ? { ...info, ...(count++ === 0 ? provisional : ready) } : { ...info, status: 'unchecked' },
    () => ({ getItem: () => saved, setItem: (_, value) => { saved = value; } }), () => time);
    const checks = make();
    await checks.check();
    assert.equal(checks.getSnapshot().version, null);
    const reopened = make();
    await reopened.check();
    assert.equal(count, 1);
    time += 5 * 60 * 1000;
    await reopened.check();
    assert.equal(count, 2, provisional.error || provisional.registry?.status || 'incomplete');
    assert.equal(reopened.getSnapshot().version, '1.0.1');
  }
});

test('automatic release checks wait until the GitHub rate limit resets', async () => {
  const info = { channel: 'stable', source: 'registry', currentVersion: '1.0.0', installedVersion: '1.0.0' };
  const reset = 30 * 60 * 1000;
  let checks = 0;
  let time = 1000;
  let saved;
  const make = () => createReleaseChecks(async ({ check }) => check ? { ...info, ...(checks++ === 0
    ? { status: 'unavailable', error: 'rate_limited', resetAt: new Date(reset).toISOString() }
    : { status: 'ready', compatible: true, registry: { status: 'ready' }, comparison: 'upgrade', target: { version: '1.0.1' } }) }
    : { ...info, status: 'unchecked' },
  () => ({ getItem: () => saved, setItem: (_, value) => { saved = value; } }), () => time);
  await make().check();
  const reopened = make();
  time = reset - 1;
  await reopened.check();
  assert.equal(checks, 1);
  time = reset;
  await reopened.check();
  assert.equal(checks, 2);
  assert.equal(reopened.getSnapshot().version, '1.0.1');
});

test('a provisional manual check does not overwrite a verified badge or postpone refresh until tomorrow', async () => {
  const info = { channel: 'stable', source: 'git_pinned', currentVersion: '1.0.0', installedVersion: '1.0.0' };
  const result = { ...info, status: 'ready', compatible: true, registry: { status: 'ready' },
    comparison: 'upgrade', target: { version: '1.0.1', gitSpec: `github:tjyyy3/dsh-playground#${sha}` } };
  let count = 0;
  let time = 1000;
  const checks = createReleaseChecks(async ({ check }) => {
    if (!check) return { ...info, status: 'unchecked' };
    count++;
    return result;
  }, () => null, () => time);
  checks.checked(result);
  checks.checked({ ...result, registry: { status: 'pending', stage: 'tarball' }, compatible: undefined });
  assert.equal(checks.getSnapshot().version, '1.0.1');
  await checks.check();
  assert.equal(count, 0);
  time += 5 * 60 * 1000;
  await checks.check();
  assert.equal(count, 1);
  assert.equal(checks.getSnapshot().version, '1.0.1');
});

test('an automatic RPC that stalls can retry after its timeout', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1000 });
  const info = { channel: 'stable', source: 'registry', currentVersion: '1.0.0', installedVersion: '1.0.0' };
  let count = 0;
  let signal;
  const checks = createReleaseChecks(async ({ check }, requestSignal) => {
    if (!check) return { ...info, status: 'unchecked' };
    if (count++ > 0) return { ...info, status: 'ready', target: null, comparison: null };
    signal = requestSignal;
    return new Promise(() => {});
  }, () => null);
  const pending = checks.check();
  await new Promise(resolve => setImmediate(resolve));
  assert.ok(signal);
  t.mock.timers.tick(150000);
  await new Promise(resolve => setImmediate(resolve));
  assert.ok(signal.aborted);
  assert.equal(count, 1);
  t.mock.timers.tick(5 * 60 * 1000);
  await checks.check();
  assert.equal(count, 2);
  await pending;
});

test('a late check cannot redisplay an update after the user opts out', async () => {
  let complete;
  const info = { channel: 'stable', source: 'registry', currentVersion: '1.0.0', installedVersion: '1.0.0' };
  const checks = createReleaseChecks(async ({ check }) => check
    ? new Promise(resolve => { complete = resolve; }) : { ...info, status: 'unchecked' }, () => null);
  const pending = checks.check();
  await new Promise(resolve => setImmediate(resolve));
  checks.setEnabled(false);
  complete({ ...info, status: 'ready', comparison: 'upgrade', compatible: true, registry: { status: 'ready' }, target: { version: '2' } });
  await pending;
  assert.deepEqual(checks.getSnapshot(), { enabled: false, version: null, upgradeNotice: null });
});

const pendingUpgradeKey = 'playground.pending-upgrade.v1';
function upgradeStorage(pending, enabled = false) {
  const values = new Map([['playground.release-checks.v1', JSON.stringify({ enabled })]]);
  if (pending !== undefined) values.set(pendingUpgradeKey, JSON.stringify(pending));
  return { values, getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value), removeItem: (key) => values.delete(key) };
}

test('pending upgrades survive reload and confirm the running version using SemVer', async () => {
  for (const currentVersion of ['0.8.0-beta.2', '0.8.0-beta.10', '0.8.0', '0.9.0']) {
    const storage = upgradeStorage();
    const initial = createReleaseChecks(() => assert.fail('no automatic installation or query'), () => storage, () => 1000);
    const target = { version: '0.8.0-beta.2', notesUrl: 'https://example.test/release' };
    initial.beginUpgrade({ currentVersion: '0.8.0-beta.1' }, target);
    assert.deepEqual(JSON.parse(storage.values.get(pendingUpgradeKey)), {
      from: '0.8.0-beta.1', to: target.version, startedAt: 1000, notesUrl: target.notesUrl,
    });
    const calls = [];
    const reloaded = createReleaseChecks(async (input) => { calls.push(input); return { currentVersion }; }, () => storage);
    await reloaded.checkPending();
    assert.deepEqual(calls, [{ action: 'releases', check: false }]);
    assert.deepEqual(reloaded.getSnapshot().upgradeNotice, { kind: 'applied', version: currentVersion, notesUrl: target.notesUrl });
    assert.equal(storage.values.has(pendingUpgradeKey), false);
    reloaded.dismissUpgrade();
    assert.equal(reloaded.getSnapshot().upgradeNotice, null);
    assert.equal(createReleaseChecks(() => {}, () => storage).getSnapshot().upgradeNotice, null);
  }
});

test('stale upgrade hints wait two minutes and do not claim a restart-required update failed', async () => {
  let time = 121000;
  const pending = { from: '0.8.0-beta.2', to: '0.8.0-beta.10', startedAt: 1000 };
  const storage = upgradeStorage(pending);
  const checks = createReleaseChecks(() => {}, () => storage, () => time);
  checks.observed({ currentVersion: pending.from });
  assert.equal(checks.getSnapshot().upgradeNotice, null);
  time++;
  checks.observed({ currentVersion: pending.from, restartRequired: true });
  assert.equal(checks.getSnapshot().upgradeNotice, null);
  checks.observed({ currentVersion: '0.8.0-beta.1' });
  assert.equal(checks.getSnapshot().upgradeNotice, null);
  checks.observed({ currentVersion: pending.from, restartRequired: false });
  assert.deepEqual(checks.getSnapshot().upgradeNotice, { kind: 'pending', version: pending.to });
  assert.equal(storage.values.has(pendingUpgradeKey), true);
  checks.dismissUpgrade();
  assert.equal(storage.values.has(pendingUpgradeKey), false);
});

test('terminal installation failures clear pending upgrades while uncertain results remain reconcilable', () => {
  for (const status of ['busy', 'restored', 'failed', 'unavailable', 'applied', 'restart-required', 'unverified']) {
    const storage = upgradeStorage();
    const checks = createReleaseChecks(() => {}, () => storage);
    checks.beginUpgrade({ currentVersion: '0.7.0' }, { version: '0.8.0-beta.1' });
    checks.finishUpgrade(status);
    assert.equal(storage.values.has(pendingUpgradeKey), ['applied', 'restart-required', 'unverified'].includes(status));
  }
});

test('pending upgrade reconciliation ignores invalid records and tolerates unavailable storage', async () => {
  for (const pending of [null, [], {}, { from: 'bad', to: '0.8.0', startedAt: 0 },
    { from: '0.8.0', to: '0.7.0', startedAt: 0 }, { from: '0.7.0', to: '0.8.0', startedAt: 'yesterday' }]) {
    const checks = createReleaseChecks(() => assert.fail('invalid pending records must not trigger queries'), () => upgradeStorage(pending));
    await checks.checkPending();
    checks.observed({ currentVersion: '0.8.0' });
    assert.equal(checks.getSnapshot().upgradeNotice, null);
  }
  const checks = createReleaseChecks(() => {}, () => { throw Error('storage blocked'); });
  checks.beginUpgrade({ currentVersion: '0.7.0' }, { version: '0.8.0' });
  checks.observed({ currentVersion: '0.8.0' });
  assert.equal(checks.getSnapshot().upgradeNotice.version, '0.8.0');
  checks.dismissUpgrade();
  assert.equal(checks.getSnapshot().upgradeNotice, null);
});

test('an explicit upgrade revalidates the exact target and checks the installed version through DSH', async () => {
  const version = '1.0.1';
  const target = { canInstall: true, source: 'registry', comparison: 'upgrade', registry: { status: 'ready' }, target: { version } };
  let installed = '1.0.0';
  const calls = [];
  const manager = { listBundles: () => [{ name: 'dsh-playground', version: installed }],
    updateBundle(name, version) { calls.push([name, version]); return { result: { application: 'restart-required' } }; } };
  const install = createReleaseInstaller(async () => target, () => manager);
  assert.equal((await install({ version: 'latest' })).status, 'unavailable');
  target.restartRequired = true;
  assert.equal((await install({ version })).status, 'unavailable');
  assert.deepEqual(calls, []);
  target.restartRequired = false;
  assert.equal((await install({ version })).status, 'unverified');
  installed = version;
  assert.equal((await install({ version })).status, 'restart-required');
  assert.deepEqual(calls, [['dsh-playground', version], ['dsh-playground', version]]);
  manager.updateBundle = () => ({ result: { application: 'failed' }, restore: { application: 'applied' } });
  target.installedVersion = '1.0.0';
  assert.equal((await install({ version })).status, 'unverified');
  installed = target.installedVersion;
  assert.equal((await install({ version })).status, 'restored');
});
const api = 'https://api.github.com/repos/tjyyy3/dsh-playground/releases';
const release = (version, fields = {}) => ({ tag_name: `v${version}`, draft: false,
  prerelease: version.split('+')[0].includes('-'), body: `Commit: ${sha}\nGit spec: github:tjyyy3/dsh-playground#${sha}\n`, ...fields });
const query = (options = {}) => createReleaseQuery({ readVersion: () => '0.5.0-preview.7', ...options });
const check = (channel, releases) => query({ channel, fetchImpl: async () => Response.json(releases) })({ check: true });

test('install source classification distinguishes every host source class', () => {
  for (const [source, update, expected] of [
    ['dsh-playground@1.0.0', 'registry', 'registry'],
    ['dsh-playground@^1.0.0', undefined, 'registry'],
    ['dsh-playground@^0.6.0-beta.1', undefined, 'registry'],
    ['dsh-playground@beta', undefined, 'registry'],
    [`github:tjyyy3/dsh-playground#${sha}`, 'git', 'git_pinned'],
    [`git+https://github.com/tjyyy3/dsh-playground.git#${sha}`, 'git', 'git_pinned'],
    [`https://github.com/tjyyy3/dsh-playground.git#${sha}&path:plugin`, 'git', 'git_pinned'],
    ['github:tjyyy3/dsh-playground', undefined, 'git_unpinned'],
    ['github:tjyyy3/dsh-playground#main', undefined, 'git_unpinned'],
    ['github:tjyyy3/dsh-playground#v1.0.0', undefined, 'git_unpinned'],
    ['github:tjyyy3/dsh-playground#semver:^1', undefined, 'git_unpinned'],
    ['https://gitee.com/user/dsh-playground.git', undefined, 'git_unpinned'],
    ['https://codeberg.org/user/dsh-playground.git#main', undefined, 'git_unpinned'],
    [`https://gitee.com/user/dsh-playground.git#${sha}`, undefined, 'git_pinned'],
    ['https://gitee.com/user/dsh-playground#main', undefined, 'unknown'],
    ['link:../plugin', undefined, 'link'],
    ['file:../plugin', undefined, 'file'],
    ['C:\\plugin\\bundle.tgz', undefined, 'file'],
    ['https://example.test/plugin.tgz', undefined, 'file'],
    [undefined, undefined, 'unknown'],
  ]) assert.equal(classifyInstallSource({ source, update }), expected, source);
  assert.equal(classifyInstallSource(undefined), 'unknown');
});

test('unchecked reads only local versions and host bundles, with distinct source hints', async () => {
  const hints = new Set();
  for (const source of ['1.0.0', `github:tjyyy3/dsh-playground#${sha}`, 'github:tjyyy3/dsh-playground', 'link:../plugin', 'file:../plugin', undefined]) {
    const result = await query({ pluginManager: () => ({ listBundles: () => [{ name: 'dsh-playground', source }] }),
      fetchImpl: () => assert.fail('unchecked must not access the network') })({ check: false });
    assert.equal(result.status, 'unchecked');
    hints.add(result.sourceHint);
    if (result.source === 'git_unpinned' || result.source === 'file') {
      assert.match(result.sourceHint, /无法更新该来源.*覆盖安装.*仅当返回 already-installed 时才移除后重新安装/);
      assert.doesNotMatch(result.sourceHint, /先卸载/);
    }
    if (result.source === 'file') assert.match(result.sourceHint, /从 GitHub Release 页面复制/);
    if (result.source === 'registry') {
      assert.match(result.sourceHint, /npm.*核实目标版本及其公开安装包/);
      assert.doesNotMatch(result.sourceHint, /卸载|重新安装/);
    }
  }
  assert.equal(hints.size, 6);
  for (const pluginManager of [() => undefined, () => ({ listBundles: () => [] }), () => ({ listBundles() { throw Error('missing'); } })]) {
    assert.equal((await query({ pluginManager })({ check: false })).source, 'unknown');
  }
});

const npmVersion = '0.6.0-beta.2';
const distTagsUrl = 'https://registry.npmjs.org/-/package/dsh-playground/dist-tags';
const npmUrl = `https://registry.npmjs.org/dsh-playground/${npmVersion}`;
const npmTarball = `https://registry.npmjs.org/dsh-playground/-/dsh-playground-${npmVersion}.tgz`;
const npmDistTags = () => Response.json({ latest: '0.5.0', beta: npmVersion });
const npmMetadata = (version = npmVersion) => Response.json({ name: 'dsh-playground', version,
  dist: { tarball: `https://registry.npmjs.org/dsh-playground/-/dsh-playground-${version}.tgz` } });
const registryQuery = (options) => query({ channel: 'beta',
  pluginManager: () => ({ listBundles: () => [{ name: 'dsh-playground', update: 'registry' }] }), ...options });

test('an install reuses a fresh verified registry check and still requires the exact target', async () => {
  const requests = [];
  const installs = [];
  let installed = '0.5.0';
  const manager = { listBundles: () => [{ name: 'dsh-playground', update: 'registry', version: installed }],
    updateBundle(name, version) { installs.push([name, version]); installed = version; return { result: { application: 'applied' } }; } };
  const read = registryQuery({ readVersion: () => '0.5.0', pluginManager: () => manager, compatibility: () => true, canInstall: () => true,
    fetchImpl: async (url) => {
      requests.push(url);
      if (url === distTagsUrl) return npmDistTags();
      if (url === npmUrl) return npmMetadata();
      assert.equal(url, npmTarball);
      return new Response(null);
    } });
  await read({ check: true, verifyPackage: true });
  const install = createReleaseInstaller(read, () => manager);
  assert.equal((await install({ version: 'latest' })).status, 'unavailable');
  assert.deepEqual(installs, []);
  assert.equal((await install({ version: npmVersion })).status, 'applied');
  assert.deepEqual(installs, [['dsh-playground', npmVersion]]);
  assert.deepEqual(requests, [distTagsUrl, npmUrl, npmTarball]);
});

test('an expired registry check is refreshed before installation and cannot install an outdated target', async () => {
  let time = 1000;
  let selected = npmVersion;
  const requests = [];
  const read = registryQuery({ now: () => time, compatibility: () => true, canInstall: () => true,
    fetchImpl: async (url) => {
      requests.push(url);
      if (url === distTagsUrl) return Response.json({ beta: selected });
      if (url.endsWith('.tgz')) return new Response(null);
      return npmMetadata(selected);
    } });
  await read({ check: true });
  selected = '0.6.0-beta.3';
  time += 180000;
  const install = createReleaseInstaller(read, () => assert.fail('outdated targets must not reach DSH'));
  assert.equal((await install({ version: npmVersion })).status, 'unavailable');
  assert.equal(requests.length, 6);
});

test('registry upgrades cache full verification for three minutes without any GitHub requests', async () => {
  const calls = [];
  let time = 1000;
  let version = '0.5.0-preview.7';
  let compatibilityChecks = 0;
  const read = registryQuery({ now: () => time, readVersion: () => version, canInstall: () => true,
    compatibility: (metadata) => { compatibilityChecks++; assert.equal(metadata.version, npmVersion); return true; },
    fetchImpl: async (url, init) => {
      calls.push(url);
      assert.equal(init.credentials, 'omit');
      assert.equal(init.redirect, 'error');
      assert.equal(new Headers(init.headers).has('authorization'), false);
      assert.equal(new Headers(init.headers).has('cookie'), false);
      assert.ok(init.signal);
      if (url === distTagsUrl) {
        assert.equal(init.method, 'GET');
        assert.equal(new Headers(init.headers).get('accept'), 'application/json');
        return npmDistTags();
      }
      if (url === npmUrl) return npmMetadata();
      assert.equal(url, npmTarball);
      assert.equal(init.method, 'HEAD');
      return new Response(null);
    } });
  await read({ check: false });
  assert.deepEqual(calls, []);
  const first = await read({ check: true });
  assert.equal(first.comparison, 'upgrade');
  assert.equal(first.compatible, true);
  assert.equal(first.canInstall, true);
  assert.deepEqual(first.registry, { status: 'ready' });
  assert.deepEqual(first.target, { version: npmVersion, prerelease: true,
    notesUrl: `https://github.com/tjyyy3/dsh-playground/releases/tag/v${npmVersion}`, commit: null, gitSpec: null });
  assert.deepEqual(await read({ check: true, verifyPackage: true }), first);
  version = '0.5.1';
  time += 179999;
  const cached = await read({ check: true });
  assert.equal(cached.currentVersion, first.currentVersion);
  assert.equal(cached.installedVersion, version);
  assert.equal(cached.restartRequired, true);
  assert.equal(cached.canInstall, true);
  assert.deepEqual(calls, [distTagsUrl, npmUrl, npmTarball]);
  assert.equal(compatibilityChecks, 1);
  time++;
  await read({ check: true });
  assert.deepEqual(calls, [distTagsUrl, npmUrl, npmTarball, distTagsUrl, npmUrl, npmTarball]);
  assert.equal(compatibilityChecks, 2);
});

test('registry channels select dist-tags using SemVer and verify only the selected upgrade', async () => {
  for (const [channel, tags, version] of [
    ['stable', { latest: '0.6.0', beta: '0.7.0-beta.10' }, '0.6.0'],
    ['beta', { latest: '0.6.0', beta: '0.7.0-beta.10' }, '0.7.0-beta.10'],
    ['beta', { latest: '0.7.0', beta: '0.7.0-beta.10' }, '0.7.0'],
    ['beta', { latest: '1.10.0', beta: '1.9.0-beta.99' }, '1.10.0'],
    ['beta', { latest: '0.6.0' }, '0.6.0'],
    ['beta', { beta: npmVersion }, npmVersion],
    ['beta', { latest: 'invalid', beta: npmVersion }, npmVersion],
    ['beta', { latest: '0.6.0', beta: '0.7.0-beta.01' }, '0.6.0'],
  ]) {
    const calls = [];
    const read = registryQuery({ channel, compatibility: (metadata) => metadata.version === version, canInstall: () => true,
      fetchImpl: async (url) => {
        calls.push(url);
        if (url === distTagsUrl) return Response.json(tags);
        if (url === `https://registry.npmjs.org/dsh-playground/${encodeURIComponent(version)}`) return npmMetadata(version);
        assert.equal(url, `https://registry.npmjs.org/dsh-playground/-/dsh-playground-${version}.tgz`);
        return new Response(null);
      } });
    const result = await read({ check: true });
    assert.equal(result.status, 'ready');
    assert.equal(result.comparison, 'upgrade');
    assert.equal(result.target.version, version);
    assert.equal(result.target.prerelease, version.includes('-'));
    assert.equal(result.compatible, true);
    assert.equal(result.canInstall, true);
    assert.deepEqual(result.registry, { status: 'ready' });
    await read({ check: true, verifyPackage: true });
    assert.equal(calls.length, 3);
    assert.equal(calls.filter((url) => url === distTagsUrl).length, 1);
  }
});

test('current and older registry versions skip package checks until verification is explicitly requested', async () => {
  for (const [version, comparison] of [[`${npmVersion}+rebuild`, 'current'], ['0.5.0', 'downgrade']]) {
    const calls = [];
    const read = registryQuery({ readVersion: () => npmVersion, compatibility: () => true, canInstall: () => true,
      fetchImpl: async (url) => {
        calls.push(url);
        if (url === distTagsUrl) return Response.json({ latest: version });
        if (url === `https://registry.npmjs.org/dsh-playground/${encodeURIComponent(version)}`) return npmMetadata(version);
        assert.equal(url, `https://registry.npmjs.org/dsh-playground/-/dsh-playground-${version}.tgz`);
        return new Response(null);
      } });
    const result = await read({ check: true });
    assert.equal(result.comparison, comparison);
    assert.equal(result.target.version, version);
    assert.equal(result.registry, undefined);
    assert.equal(result.compatible, undefined);
    assert.equal(result.canInstall, undefined);
    await read({ check: true });
    assert.deepEqual(calls, [distTagsUrl]);
    const verified = await read({ check: true, verifyPackage: true });
    assert.equal(verified.compatible, true);
    assert.deepEqual(verified.registry, { status: 'ready' });
    assert.deepEqual(await read({ check: true, verifyPackage: true }), verified);
    assert.equal(calls.length, 3);
  }
});

test('registry installation requires both compatible metadata and DSH installation support', async () => {
  for (const [compatible, supported] of [[false, true], [undefined, true], [true, false]]) {
    const result = await registryQuery({ compatibility: () => compatible, canInstall: () => supported,
      fetchImpl: async (url) => url === distTagsUrl ? npmDistTags() : url === npmUrl ? npmMetadata() : new Response(null),
    })({ check: true });
    assert.deepEqual(result.registry, { status: 'ready' });
    assert.equal(result.compatible, compatible);
    assert.equal(result.canInstall, false);
  }
});

test('invalid or unrelated dist-tag versions are ignored without package or GitHub requests', async () => {
  for (const tags of [{}, { latest: 'v1.0.0' }, { latest: '1.0' }, { latest: '1.0.0\n' }, { latest: '1.0.0-beta.1' },
    { latest: 1 }, { latest: null }, { latest: '1.0.0-beta.01' }, { beta: npmVersion }, { next: '9.0.0' }]) {
    let calls = 0;
    const result = await registryQuery({ channel: 'stable', fetchImpl: async (url) => {
      calls++;
      assert.equal(url, distTagsUrl);
      return Response.json(tags);
    } })({ check: true });
    assert.equal(result.status, 'ready');
    assert.equal(result.target, null);
    assert.equal(result.comparison, null);
    assert.equal(calls, 1);
  }
});

test('failed dist-tags checks retry without falling back to GitHub or its rate-limit state', async () => {
  for (const failure of [() => Response.json(null), () => Response.json([]), () => Response.json('invalid'),
    () => new Response('{'), () => { throw Error('offline'); },
    ...[404, 403, 429, 500].map((status) => () => new Response(null, { status,
      headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': '2000' } }))]) {
    let calls = 0;
    const read = registryQuery({ fetchImpl: async (url) => {
      assert.equal(url, distTagsUrl);
      return ++calls === 1 ? failure() : Response.json({ latest: '0.5.0-preview.7' });
    } });
    assert.equal((await read({ check: true })).error, 'failed');
    assert.equal((await read({ check: true })).comparison, 'current');
    assert.equal(calls, 2);
  }
});

test('registry version and tarball availability retry independently of the cached dist-tags', async () => {
  const calls = [];
  let available = 'neither';
  const read = registryQuery({ fetchImpl: async (url, init) => {
    calls.push(url);
    if (url === distTagsUrl) return npmDistTags();
    assert.equal(new Headers(init.headers).has('authorization'), false);
    assert.equal(new Headers(init.headers).has('cookie'), false);
    assert.equal(init.credentials, 'omit');
    assert.equal(init.redirect, 'error');
    assert.ok(init.signal);
    if (url === npmUrl) {
      assert.equal(init.method, 'GET');
      return available === 'neither' ? new Response(null, { status: 404 }) : npmMetadata();
    }
    assert.equal(url, npmTarball);
    assert.equal(init.method, 'HEAD');
    return new Response(null, { status: available === 'both' ? 200 : 404 });
  } });
  await read({ check: false });
  assert.deepEqual(calls, []);
  assert.deepEqual((await read({ check: true })).registry, { status: 'pending', stage: 'version' });
  available = 'metadata';
  assert.deepEqual((await read({ check: true })).registry, { status: 'pending', stage: 'tarball' });
  available = 'both';
  assert.deepEqual((await read({ check: true })).registry, { status: 'ready' });
  await read({ check: true });
  assert.equal(calls.filter((url) => url === distTagsUrl).length, 1);
  assert.equal(calls.filter((url) => url.startsWith(api)).length, 0);
  assert.equal(calls.filter((url) => url === npmUrl).length, 3);
});

test('registry failures stay retryable and do not masquerade as pending publication', async () => {
  for (const stage of ['version', 'tarball']) {
    for (const failure of [() => new Response(null, { status: 500 }), () => new Response(null, { status: 429 }),
      () => { throw Error('offline'); }, () => new Response(null, { status: 302 })]) {
      let broken = true;
      const read = registryQuery({ fetchImpl: async (url) => {
        if (url === distTagsUrl) return npmDistTags();
        if (broken && url === (stage === 'version' ? npmUrl : npmTarball)) return failure();
        return url === npmUrl ? npmMetadata() : new Response(null);
      } });
      const failed = (await read({ check: true })).registry;
      assert.equal(failed.status, 'error');
      assert.equal(failed.stage, stage);
      broken = false;
      assert.deepEqual((await read({ check: true })).registry, { status: 'ready' });
    }
  }
});

test('registry metadata must identify the exact package version and canonical public tarball', async () => {
  for (const metadata of [null, {}, { name: 'wrong', version: npmVersion, dist: { tarball: npmTarball } },
    { name: 'dsh-playground', version: '0.6.0-beta.1', dist: { tarball: npmTarball } },
    { name: 'dsh-playground', version: npmVersion, dist: { tarball: 'https://private.test/file.tgz' } }]) {
    const calls = [];
    const result = await registryQuery({ fetchImpl: async (url) => {
      calls.push(url);
      return url === distTagsUrl ? npmDistTags() : Response.json(metadata);
    } })({ check: true });
    assert.equal(result.registry.status, 'error');
    assert.equal(calls.length, 2);
  }
});

test('Git, link, file and unknown installs never request registry readiness', async () => {
  for (const source of [`github:tjyyy3/dsh-playground#${sha}`, 'github:tjyyy3/dsh-playground', 'link:../plugin', 'file:../plugin', undefined]) {
    let calls = 0;
    const read = query({ pluginManager: () => ({ listBundles: () => [{ name: 'dsh-playground', source }] }),
      fetchImpl: async (url) => { calls++; assert.ok(url.startsWith(api)); return Response.json([release('1.0.0')]); } });
    const result = await read({ check: true });
    assert.equal(result.registry, undefined);
    assert.equal(result.target.gitSpec, `github:tjyyy3/dsh-playground#${sha}`);
    assert.deepEqual(await read({ check: true }), result);
    assert.equal(calls, 1);
  }
});

test('release caches stay separate when the install source changes between Git and npm', async () => {
  let update = 'git';
  const calls = [];
  const read = query({ channel: 'beta',
    pluginManager: () => ({ listBundles: () => [{ name: 'dsh-playground', update }] }),
    fetchImpl: async (url) => {
      calls.push(url);
      if (url === `${api}?per_page=50&page=1`) return Response.json([release('0.7.0')]);
      if (url === distTagsUrl) return npmDistTags();
      if (url === npmUrl) return npmMetadata();
      assert.equal(url, npmTarball);
      return new Response(null);
    } });
  const git = await read({ check: true });
  assert.equal(git.source, 'git_pinned');
  assert.equal(git.target.version, '0.7.0');
  assert.equal(git.target.gitSpec, `github:tjyyy3/dsh-playground#${sha}`);
  update = 'registry';
  const npm = await read({ check: true });
  assert.equal(npm.source, 'registry');
  assert.equal(npm.target.version, npmVersion);
  assert.equal(npm.target.gitSpec, null);
  assert.deepEqual(npm.registry, { status: 'ready' });
  update = 'git';
  assert.deepEqual(await read({ check: true }), git);
  update = 'registry';
  assert.deepEqual(await read({ check: true, verifyPackage: true }), npm);
  assert.deepEqual(calls, [`${api}?per_page=50&page=1`, distTagsUrl, npmUrl, npmTarball]);
});

test('GitHub rate limits cannot block checks after switching to a registry install', async () => {
  let update = 'git';
  const calls = [];
  const read = query({ channel: 'beta', now: () => 1000000,
    pluginManager: () => ({ listBundles: () => [{ name: 'dsh-playground', update }] }),
    fetchImpl: async (url) => {
      calls.push(url);
      if (url === `${api}?per_page=50&page=1`) return new Response(null, { status: 429,
        headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': '2000' } });
      if (url === distTagsUrl) return npmDistTags();
      if (url === npmUrl) return npmMetadata();
      assert.equal(url, npmTarball);
      return new Response(null);
    } });
  assert.equal((await read({ check: true })).error, 'rate_limited');
  update = 'registry';
  assert.equal((await read({ check: true })).registry.status, 'ready');
  update = 'git';
  assert.equal((await read({ check: true })).error, 'rate_limited');
  assert.deepEqual(calls, [`${api}?per_page=50&page=1`, distTagsUrl, npmUrl, npmTarball]);
});

test('explicit Git package verification is cached while retaining the pinned Git spec', async () => {
  const calls = [];
  const read = query({ channel: 'beta', compatibility: () => true, canInstall: () => true,
    pluginManager: () => ({ listBundles: () => [{ name: 'dsh-playground', update: 'git' }] }),
    fetchImpl: async (url) => {
      calls.push(url);
      if (url === `${api}?per_page=50&page=1`) return Response.json([release(npmVersion)]);
      if (url === npmUrl) return npmMetadata();
      assert.equal(url, npmTarball);
      return new Response(null);
    } });
  assert.equal((await read({ check: true })).registry, undefined);
  const verified = await read({ check: true, verifyPackage: true });
  assert.equal(verified.source, 'git_pinned');
  assert.equal(verified.target.gitSpec, `github:tjyyy3/dsh-playground#${sha}`);
  assert.equal(verified.compatible, true);
  assert.equal(verified.canInstall, false);
  assert.deepEqual(verified.registry, { status: 'ready' });
  assert.deepEqual(await read({ check: true, verifyPackage: true }), verified);
  assert.deepEqual(calls, [`${api}?per_page=50&page=1`, npmUrl, npmTarball]);
});

test('dist-tags response budgets cover oversized and stalled bodies', async () => {
  let cancelled = false;
  const oversized = await registryQuery({ fetchImpl: async (url) => {
    assert.equal(url, distTagsUrl);
    return new Response(new ReadableStream({
      start(controller) { controller.enqueue(new Uint8Array(DEFAULT_MAX_RESPONSE_BYTES + 1)); },
      cancel() { cancelled = true; },
    }));
  } })({ check: true });
  assert.equal(oversized.error, 'failed');
  assert.equal(cancelled, true);
  const keepAlive = setTimeout(() => {}, 1000);
  try {
    let hung = true;
    const read = registryQuery({ timeoutMs: 10, fetchImpl: async (url, { signal }) => {
      assert.equal(url, distTagsUrl);
      return hung ? new Response(new ReadableStream({
        start(controller) { signal.addEventListener('abort', () => controller.error(signal.reason), { once: true }); },
      })) : Response.json({ latest: '0.5.0-preview.7' });
    } });
    assert.equal((await read({ check: true })).error, 'timeout');
    hung = false;
    assert.equal((await read({ check: true })).comparison, 'current');
  } finally { clearTimeout(keepAlive); }
});

test('registry metadata is bounded and registry requests obey timeout and caller cancellation', async () => {
  let cancelled = false;
  const oversized = await registryQuery({ fetchImpl: async (url) => url === distTagsUrl
    ? npmDistTags() : new Response(new ReadableStream({
      start(controller) { controller.enqueue(new Uint8Array(DEFAULT_MAX_RESPONSE_BYTES + 1)); },
      cancel() { cancelled = true; },
    })) })({ check: true });
  assert.equal(oversized.registry.status, 'error');
  assert.equal(cancelled, true);
  const keepAlive = setTimeout(() => {}, 1000);
  try {
    for (const stage of ['dist-tags', 'version', 'tarball']) {
      const result = await registryQuery({ timeoutMs: 10, fetchImpl: async (url, { signal }) => {
        if (stage !== 'dist-tags' && url === distTagsUrl) return npmDistTags();
        if (stage === 'tarball' && url === npmUrl) return npmMetadata();
        return new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }));
      } })({ check: true });
      if (stage === 'dist-tags') assert.equal(result.error, 'timeout');
      else assert.deepEqual(result.registry, { status: 'error', stage, error: 'timeout' });
    }
  } finally { clearTimeout(keepAlive); }
  for (const urlToCancel of [distTagsUrl, npmUrl, npmTarball]) {
    const controller = new AbortController();
    const reason = Error('panel closed');
    const read = registryQuery({ fetchImpl: async (url, { signal }) => {
      if (url === urlToCancel) { controller.abort(reason); signal.throwIfAborted(); }
      if (url === distTagsUrl) return npmDistTags();
      return npmMetadata();
    } });
    await assert.rejects(read({ check: true }, { signal: controller.signal }), (error) => error === reason);
  }
});

test('running version stays fixed while the on-disk manifest triggers restart only when newer', async () => {
  let version = '0.5.0-preview.7';
  const read = query({ readVersion: () => version });
  version = '0.5.1-beta.1';
  const next = await read({ check: false });
  assert.equal(next.currentVersion, '0.5.0-preview.7');
  assert.equal(next.installedVersion, '0.5.1-beta.1');
  assert.equal(next.restartRequired, true);
  version = '0.4.4';
  assert.equal((await read({ check: false })).restartRequired, false);
});

test('stable selects the highest normal release and beta includes prereleases and stable releases', async () => {
  const releases = ['3.10.0', '3.9.0', '3.11.0-beta.2', '3.11.0-beta.10'].map((v) => release(v));
  assert.equal((await check('stable', releases)).target.version, '3.10.0');
  assert.equal((await check('beta', releases)).target.version, '3.11.0-beta.10');
  assert.equal((await check('beta', [...releases, release('3.11.0')])).target.version, '3.11.0');
  assert.equal((await check('beta', [release('0.5.0-beta.99')])).comparison, 'downgrade');
  assert.equal((await check('beta', [release('0.5.1-beta.1')])).comparison, 'upgrade');
  assert.equal((await check('beta', [release('0.5.0-preview.7+rebuild')])).comparison, 'current');
});

test('the pinned Git spec comes only from a single full commit SHA in the Release body', async () => {
  const target = (await check('stable', [release('1.0.0', { target_commitish: 'main' })])).target;
  assert.equal(target.commit, sha);
  assert.equal(target.gitSpec, `github:tjyyy3/dsh-playground#${sha}`);
  for (const body of ['', 'Commit: main', `Commit: ${sha}evil`, `Commit: ${sha}\nCommit: ${sha}`, `Commit: ${'a'.repeat(39)}`]) {
    const result = await check('stable', [release('1.0.0', { body, target_commitish: sha })]);
    assert.equal(result.target.gitSpec, null);
    assert.equal(result.target.commit, null);
  }
});

test('mismatched Release prerelease flags are reported instead of silently disappearing', async () => {
  const result = await check('stable', [release('1.0.0', { prerelease: true }), release('0.9.0')]);
  assert.equal(result.target.version, '0.9.0');
  assert.deepEqual(result.warnings, ['prerelease_mismatch']);
});

test('pagination uses only the public repository and retains the target when the page cap is reached', async () => {
  let calls = 0;
  const result = await query({ fetchImpl: async (url, init) => {
    assert.equal(url, `${api}?per_page=50&page=${++calls}`);
    assert.equal(new Headers(init.headers).has('authorization'), false);
    assert.equal(init.redirect, 'error');
    return Response.json([release(`${calls}.0.0`)], { headers: { link: '<https://other.test/>; rel="next"' } });
  } })({ check: true });
  assert.equal(calls, 5);
  assert.equal(result.status, 'ready');
  assert.equal(result.incomplete, true);
  assert.equal(result.target.version, '5.0.0');
  const incomplete = await query({ fetchImpl: async () => Response.json([], { headers: { link: '<https://other.test/>; rel="next"' } }) })({ check: true });
  assert.equal(incomplete.error, 'incomplete');
});

test('empty releases, failed requests, and unreadable local versions have distinct results', async () => {
  assert.equal((await check('stable', [])).target, null);
  assert.equal((await check('stable', [])).status, 'ready');
  for (const fetchImpl of [async () => { throw Error('private proxy'); }, async () => new Response('bad', { status: 403 }),
    async () => new Response('bad', { status: 429 }), async () => Response.json({}), async () => new Response('bad')]) {
    assert.equal((await query({ fetchImpl })({ check: true })).error, 'failed');
  }
  const result = await query({ readVersion: () => null, fetchImpl: () => assert.fail('unreadable versions must not fetch') })({ check: true });
  assert.equal(result.status, 'unavailable');
  assert.equal(result.error, 'version_unavailable');
});

test('release results are cached for three minutes without hiding fresh disk information', async () => {
  let time = 1000000;
  let calls = 0;
  let version = '0.5.0-preview.7';
  const read = query({ now: () => time, readVersion: () => version, fetchImpl: async () => {
    calls++;
    return Response.json([release('1.0.0')]);
  } });
  await read({ check: true });
  version = '0.5.1-beta.1';
  assert.equal((await read({ check: true })).restartRequired, true);
  assert.equal(calls, 1);
  time += 180001;
  await read({ check: true });
  assert.equal(calls, 2);
});

test('failed and incomplete release checks can retry immediately and only ready results are cached', async () => {
  let calls = 0;
  const retry = query({ fetchImpl: async () => {
    if (++calls === 1) throw Error('temporarily offline');
    return Response.json([release('1.0.0')]);
  } });
  assert.equal((await retry({ check: true })).error, 'failed');
  assert.equal((await retry({ check: true })).target.version, '1.0.0');
  assert.equal(calls, 2);
  await retry({ check: true });
  assert.equal(calls, 2);

  let pages = 0;
  const incomplete = query({ fetchImpl: async () => ++pages <= 5
    ? Response.json([], { headers: { link: '<https://other.test/>; rel="next"' } })
    : Response.json([release('1.0.0')]) });
  assert.equal((await incomplete({ check: true })).error, 'incomplete');
  assert.equal((await incomplete({ check: true })).target.version, '1.0.0');
  assert.equal(pages, 6);
});

test('each release page gets its own twenty-second budget independent of earlier pages', async (t) => {
  const timeouts = [];
  t.mock.method(AbortSignal, 'timeout', (ms) => {
    const controller = new AbortController();
    timeouts.push({ ms, controller });
    return controller.signal;
  });
  let pages = 0;
  const result = await query({ fetchImpl: async (_url, { signal }) => {
    pages++;
    if (pages === 2) {
      timeouts[0].controller.abort(new DOMException('first page budget elapsed', 'TimeoutError'));
      assert.equal(signal.aborted, false);
    }
    return Response.json([release(`${pages}.0.0`)], pages === 1
      ? { headers: { link: '<https://other.test/>; rel="next"' } } : {});
  } })({ check: true });
  assert.deepEqual(timeouts.map(({ ms }) => ms), [20000, 20000]);
  assert.equal(result.status, 'ready');
  assert.equal(result.target.version, '2.0.0');
});

test('403 and 429 rate limits include reset time and block requests until reset', async () => {
  for (const status of [403, 429]) {
    let time = 1000000;
    let calls = 0;
    const read = query({ now: () => time, fetchImpl: async () => {
      calls++;
      return new Response('rate limited', { status, headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': '2000' } });
    } });
    const first = await read({ check: true });
    assert.equal(first.error, 'rate_limited');
    assert.equal(first.resetAt, new Date(2000000).toISOString());
    time += 180001;
    assert.equal((await read({ check: true })).resetAt, first.resetAt);
    assert.equal(calls, 1);
    time = 2000001;
    await read({ check: true });
    assert.equal(calls, 2);
  }
});

test('the shared eight MiB response budget cancels oversized release bodies', async () => {
  let cancelled = false;
  const result = await query({ fetchImpl: async () => new Response(new ReadableStream({
    start(controller) { controller.enqueue(new Uint8Array(DEFAULT_MAX_RESPONSE_BYTES + 1)); },
    cancel() { cancelled = true; },
  })) })({ check: true });
  assert.equal(result.error, 'failed');
  assert.equal(cancelled, true);
});

test('timeout covers reading the release body and caller cancellation propagates', async () => {
  const keepAlive = setTimeout(() => {}, 1000);
  try {
    let hung = true;
    const read = query({ timeoutMs: 20, fetchImpl: async (_url, { signal }) => hung ? new Response(new ReadableStream({
      start(controller) { signal.addEventListener('abort', () => controller.error(signal.reason), { once: true }); },
    })) : Response.json([release('1.0.0')]) });
    const result = await read({ check: true });
    assert.equal(result.error, 'timeout');
    hung = false;
    assert.equal((await read({ check: true })).status, 'ready');
  } finally { clearTimeout(keepAlive); }
  const controller = new AbortController();
  const reason = Error('closed');
  await assert.rejects(query({ fetchImpl: async (_url, { signal }) => { controller.abort(reason); signal.throwIfAborted(); } })({ check: true }, { signal: controller.signal }), (error) => error === reason);
});

test('importing the release module never reads the package version or fails on an unreadable manifest', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'pg-release-import-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  await mkdir(join(directory, 'lib', 'task'), { recursive: true });
  await writeFile(join(directory, 'package.json'), '{"type":"module","version":"broken"}');
  for (const file of ['releases.js', 'release-versions.js', 'api.js', 'redaction.js', 'timestamp.js', 'task/evidence.js']) await copyFile(new URL(`../lib/${file}`, import.meta.url), join(directory, 'lib', file));
  await cp(new URL('../lib/api/', import.meta.url), join(directory, 'lib', 'api'), { recursive: true });
  const imported = await import(pathToFileURL(join(directory, 'lib/releases.js')).href);
  const importedApi = await import(pathToFileURL(join(directory, 'lib/api.js')).href);
  await writeFile(join(directory, 'package.json'), '{"type":"module","version":"1.0.0"}');
  assert.equal((await imported.queryReleases({ check: false })).currentVersion, '1.0.0');
  assert.equal(importedApi.readManifestVersion(), '1.0.0');
  await writeFile(join(directory, 'package.json'), 'not json');
  assert.equal((await imported.queryReleases({ check: false })).error, 'version_unavailable');
  assert.equal(importedApi.readManifestVersion(), null);
});

test('[G0] release checks send RFC 9110 User-Agent on npm dist-tags, metadata, tarball HEAD, and GitHub Releases', async () => {
  const npmSeen = [];
  const npmCheck = createReleaseQuery({
    channel: 'stable',
    readVersion: () => '0.8.0',
    pluginManager: () => ({ listBundles: async () => [{ name: 'dsh-playground', version: '0.8.0', update: 'registry' }] }),
    fetchImpl: async (url, init) => {
      const headers = new Headers(init?.headers);
      npmSeen.push({ url, method: init?.method, userAgent: headers.get('user-agent') });
      if (url.endsWith('/dist-tags')) return Response.json({ latest: '0.9.0' });
      if (url.endsWith('/0.9.0')) {
        return Response.json({
          name: 'dsh-playground',
          version: '0.9.0',
          dist: { tarball: 'https://registry.npmjs.org/dsh-playground/-/dsh-playground-0.9.0.tgz' },
        });
      }
      return new Response(null, { status: 200 });
    },
  });
  const npmResult = await npmCheck({ check: true });
  assert.equal(npmResult.status, 'ready');
  assert.equal(npmSeen.length, 3);
  for (const entry of npmSeen) {
    assert.equal(entry.userAgent, 'dsh-playground/0.8.0 (+https://github.com/tjyyy3/dsh-playground)', entry.url);
  }

  const githubSeen = [];
  const githubCheck = createReleaseQuery({
    channel: 'beta',
    readVersion: () => '0.9.0-beta.3',
    pluginManager: () => ({ listBundles: async () => [{ name: 'dsh-playground', version: '0.9.0-beta.3', update: 'git' }] }),
    fetchImpl: async (url, init) => {
      githubSeen.push({ url, userAgent: new Headers(init?.headers).get('user-agent') });
      return Response.json([{
        draft: false,
        prerelease: true,
        tag_name: 'v0.9.0-beta.4',
        body: `Commit: ${sha}`,
      }]);
    },
  });
  const githubResult = await githubCheck({ check: true });
  assert.equal(githubResult.status, 'ready');
  assert.equal(githubSeen.length, 1);
  assert.equal(githubSeen[0].userAgent, 'dsh-playground/0.9.0-beta.3 (+https://github.com/tjyyy3/dsh-playground)');
});
