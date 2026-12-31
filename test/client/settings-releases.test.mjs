import assert from 'node:assert/strict';
import test from 'node:test';
import { createReleaseQuery } from '../../lib/releases.js';
import {
  buttonLabeled,
  clientFixture,
  deferred,
  findAll,
  releasePanel,
  releaseReply,
  releaseTarget,
  runningRelease,
  settle,
  text,
} from './harness.mjs';

const pendingUpgradeKey = 'playground.pending-upgrade.v1';
const findsBetaPrompt = (panel) => Boolean(findAll(panel.render(), (node) => node.type === 'button' && text(node) === '一键切换至 Beta 渠道').length);
function upgradeStorage(pending) {
  const values = new Map([['playground.release-checks.v1', JSON.stringify({ enabled: false })]]);
  if (pending) values.set(pendingUpgradeKey, JSON.stringify(pending));
  return { values, getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value), removeItem: (key) => values.delete(key) };
}

test('Update now saves its pending record before dispatch and explains the temporary reload', async (t) => {
  const storage = upgradeStorage();
  const installation = deferred();
  const target = releaseTarget('0.8.0-beta.1');
  let dispatches = 0;
  const panel = await releasePanel(t, (input) => {
    if (input.version) {
      dispatches++;
      assert.equal(JSON.parse(storage.values.get(pendingUpgradeKey)).to, input.version);
      return installation.promise;
    }
    return releaseReply(input, { source: 'registry', installedVersion: '0.7.0', currentVersion: '0.7.0', restartRequired: false,
      ...(input.check ? { target, comparison: 'upgrade', registry: { status: 'ready' }, compatible: true, canInstall: true } : {}) });
  }, { storage });
  await panel.check();
  assert.equal(storage.values.has(pendingUpgradeKey), false);
  const updating = buttonLabeled(panel, panel.render(), '立即更新').props.onClick();
  await settle();
  const pending = JSON.parse(storage.values.get(pendingUpgradeKey));
  assert.equal(pending.from, '0.7.0');
  assert.equal(pending.to, target.version);
  assert.equal(pending.notesUrl, target.notesUrl);
  assert.equal(typeof pending.startedAt, 'number');
  assert.equal(dispatches, 1);
  assert.match(text(panel.render()), /正在校验并交由 DSH 安装 0\.8\.0-beta\.1….*5–15 秒.*请勿关闭 DSH/);
  assert.equal(panel.checkButton().props.disabled, true);
  installation.resolve({ ok: true, value: { status: 'unverified' } });
  await updating;
  assert.match(text(panel.render()), /暂时无法确认更新结果/);
  assert.equal(storage.values.has(pendingUpgradeKey), true);
});

test('an explicit unavailable installation clears its pending reload confirmation', async (t) => {
  const storage = upgradeStorage();
  const panel = await releasePanel(t, (input) => input.version ? { ok: true, value: { status: 'unavailable' } }
    : releaseReply(input, { source: 'registry', currentVersion: '0.7.0', installedVersion: '0.7.0', restartRequired: false,
      ...(input.check ? { target: releaseTarget('0.8.0-beta.1'), comparison: 'upgrade', registry: { status: 'ready' }, compatible: true, canInstall: true } : {}) }), { storage });
  await panel.check();
  await buttonLabeled(panel, panel.render(), '立即更新').props.onClick();
  assert.equal(storage.values.has(pendingUpgradeKey), false);
  assert.match(text(panel.render()), /此版本暂时无法安装/);
});

test('the workbench confirms a reloaded version once, permits dismissal and links only safe release notes', async (t) => {
  const storage = upgradeStorage({ from: '0.8.0-beta.1', to: '0.8.0-beta.2', startedAt: Date.now(), notesUrl: 'https://example.test/release' });
  const queries = [];
  const f = await clientFixture(t, { connection: { rpc: { call: async (_route, _method, { args: { input } }) => {
    queries.push(input); return releaseReply(input, { currentVersion: '0.8.0-beta.10' });
  } } } }, { localStorage: storage });
  const main = f.registrations.get('main');
  const root = f.render(main.Component, { ...main.definition.inject(), useControllerTarget: (fn) => fn(null),
    useWorkspaces: (fn) => fn({ phase: 'ready', items: [] }), useSessions: (fn) => fn({ ids: [], byId: {} }), renderSlot: () => null });
  const notice = f.find(root, (node) => node.type?.name === 'ReleaseUpgradeNotice');
  const tree = await f.mount(notice);
  assert.match(text(tree), /已更新至 0\.8\.0-beta\.10/);
  assert.equal(f.find(tree, (node) => node.type === 'a').props.href, 'https://example.test/release');
  assert.deepEqual(queries, [{ action: 'releases', check: false }]);
  assert.equal(storage.values.has(pendingUpgradeKey), false);
  buttonLabeled(f, tree, '关闭提示').props.onClick();
  assert.equal(text(f.render(notice.type, notice.props)), '');
  for (const notesUrl of ['javascript:alert(1)', 'http://example.test/release']) {
    notice.props.checks.beginUpgrade({ currentVersion: '0.7.0' }, { version: '0.8.0', notesUrl });
    notice.props.checks.observed({ currentVersion: '0.8.0' });
    const unsafe = f.render(notice.type, notice.props);
    assert.match(text(unsafe), /已更新至 0\.8\.0/);
    assert.equal(f.find(unsafe, (node) => node.type === 'a'), undefined);
  }
});

test('the workbench offers a calm dismissible hint when the old version persists after reload', async (t) => {
  const storage = upgradeStorage({ from: '0.7.0', to: '0.8.0-beta.1', startedAt: Date.now() - 120001 });
  const f = await clientFixture(t, { connection: { rpc: { call: async (_route, _method, { args: { input } }) =>
    releaseReply(input, { currentVersion: '0.7.0', restartRequired: false }) } } }, { localStorage: storage });
  const main = f.registrations.get('main');
  const root = f.render(main.Component, { ...main.definition.inject(), useControllerTarget: (fn) => fn(null),
    useWorkspaces: (fn) => fn({ phase: 'ready', items: [] }), useSessions: (fn) => fn({ ids: [], byId: {} }), renderSlot: () => null });
  const notice = f.find(root, (node) => node.type?.name === 'ReleaseUpgradeNotice');
  const tree = await f.mount(notice);
  assert.match(text(tree), /新版本 0\.8\.0-beta\.1 尚未生效.*重新检查更新.*重启 DSH/);
  assert.doesNotMatch(text(tree), /升级失败|已更新至/);
  buttonLabeled(f, tree, '关闭提示').props.onClick();
  assert.equal(storage.values.has(pendingUpgradeKey), false);
  assert.equal(text(f.render(notice.type, notice.props)), '');
});

test('verified update entry opens the release panel and only Update now dispatches installation', async (t) => {
  const installs = [];
  const target = releaseTarget('0.6.0-beta.4');
  const f = await clientFixture(t, { connection: { rpc: { call: async (_route, method, { args: { input } }) => {
    if (method.endsWith('/installRelease')) {
      installs.push(input); return { ok: true, value: { status: 'restart-required' } };
    }
    return releaseReply(input, { source: 'registry', restartRequired: false, installedVersion: '0.6.0-beta.3',
      ...(input.check ? { target, comparison: 'upgrade', registry: { status: 'ready' }, compatible: true, canInstall: true } : {}) });
  } } } });
  const main = f.registrations.get('main');
  const props = { ...main.definition.inject(), controllerSelection: { view: 'controller' }, useControllerTarget: fn => fn(null),
    useWorkspaces: fn => fn({ phase: 'ready', items: [] }), useSessions: fn => fn({ ids: [], byId: {} }), renderSlot: () => null };
  const render = () => f.render(main.Component, props);
  const entry = f.find(render(), node => node.type?.name === 'ReleaseIndicator');
  const button = await f.mount(entry);
  assert.equal(text(button).trim(), '有新版本');
  button.props.onClick();
  const panel = f.find(render(), node => node.type?.name === 'ReleaseStatusPanel');
  assert.ok(panel.props.visit);
  const tree = await f.mount(panel);
  assert.equal(installs.length, 0);
  await f.find(tree, node => node.type === 'button' && text(node) === '立即更新').props.onClick();
  assert.deepEqual(installs, [{ version: target.version }]);
  assert.match(text(f.render(panel.type, panel.props)), /下次重启 DSH 时生效/);
});

test('[review-139] a finished installation clears its update indicator after leaving Settings', async (t) => {
  const installation = deferred();
  const target = releaseTarget('0.7.0');
  const offers = { channel: 'stable', source: 'registry', restartRequired: false, currentVersion: '0.6.0', installedVersion: '0.6.0',
    target, comparison: 'upgrade', registry: { status: 'ready' }, compatible: true, canInstall: true };
  const f = await clientFixture(t, { connection: { rpc: { call: async (_route, method, { args: { input } }) => {
    if (method.endsWith('/installRelease')) {
      assert.deepEqual(input, { version: target.version });
      return installation.promise;
    }
    return releaseReply(input, offers);
  } } } });
  const main = f.registrations.get('main');
  const props = { ...main.definition.inject(), controllerSelection: { view: 'controller' }, useControllerTarget: fn => fn(null),
    useWorkspaces: fn => fn({ phase: 'ready', items: [] }), useSessions: fn => fn({ ids: [], byId: {} }), renderSlot: () => null };
  const render = () => f.render(main.Component, props);
  const indicator = () => f.find(render(), (node) => node.type?.name === 'ReleaseIndicator');
  const entry = await f.mount(indicator());
  assert.equal(text(entry).trim(), '有新版本');
  entry.props.onClick();
  const panel = f.find(render(), (node) => node.type?.name === 'ReleaseStatusPanel');
  const tree = await f.mount(panel);
  const update = buttonLabeled(f, tree, '立即更新').props.onClick();
  const settings = f.find(render(), (node) => node.type?.name === 'SettingsPage');
  settings.props.onBack();
  assert.equal(f.find(render(), (node) => node.type?.name === 'ReleaseStatusPanel'), undefined);
  f.unmount(panel.type);
  const writes = f.stateWrites.length;
  installation.resolve({ ok: true, value: { status: 'restart-required' } });
  await update;
  const entryAfter = indicator();
  assert.equal(f.render(entryAfter.type, entryAfter.props), null);
  assert.equal(f.stateWrites.length, writes);
});

test('[review-139] a late installation preserves an update for a newer version or another channel', async () => {
  const { createReleaseChecks } = await import("../../src/client/settings/release-checks.js");
  const checks = createReleaseChecks(() => assert.fail('unexpected release query'), () => undefined);
  const offer = (channel, version) => ({ ...runningRelease, channel, source: 'registry', restartRequired: false,
    status: 'ready', target: releaseTarget(version), comparison: 'upgrade', compatible: true, registry: { status: 'ready' } });
  checks.checked(offer('stable', '0.7.0'));
  checks.checked(offer('stable', '0.8.0'));
  checks.installed('stable', '0.7.0');
  assert.equal(checks.getSnapshot().version, '0.8.0');
  checks.checked(offer('beta', '0.9.0-beta.1'));
  checks.installed('stable', '0.8.0');
  assert.equal(checks.getSnapshot().version, '0.9.0-beta.1');
  checks.checked(offer('stable', '0.8.0'));
  assert.equal(checks.getSnapshot().version, null);
});

test('release settings display running and disk versions and copy the pinned Git spec', async (t) => {
  const target = releaseTarget('0.4.4');
  const nextTarget = releaseTarget('0.4.5', { gitSpec: `github:tjyyy3/dsh-playground#${'b'.repeat(40)}` });
  let checks = 0;
  const panel = await releasePanel(t, (input) => releaseReply(input, input.check ? { target: ++checks === 1 ? target : nextTarget, comparison: 'downgrade' } : {}));
  assert.deepEqual(panel.calls.map(({ method, input }) => [method, input]), [['playgroundQueries/query', { action: 'releases', check: false }]]);
  assert.equal(panel.find(panel.render(), (node) => node.type === 'select'), undefined);
  assert.match(text(panel.render()), /当前版本\s+0\.5\.0-preview\.7/);
  assert.match(text(panel.render()), /磁盘版本 0\.5\.1-beta\.1.*需要重启/);
  assert.match(text(panel.render()), /DSH 无法更新该来源.*覆盖安装/);
  assert.match(text(panel.render()), /尚未检查更新/);
  assert.equal(panel.writes.length, 0);

  await panel.check();
  const tree = panel.render();
  assert.match(text(tree), /此渠道最新版本 0\.4\.4.*降级前请核对兼容性/);
  const links = findAll(tree, (node) => node.type === 'a');
  assert.deepEqual(links.map((node) => [node.props.href, node.props.target, node.props.rel]),
    [[target.notesUrl, '_blank', 'noopener noreferrer']]);
  assert.match(text(tree), /github:tjyyy3\/dsh-playground#[a-f0-9]{40}/);
  assert.doesNotMatch(text(tree), /下载|\.tgz|完整路径|手动安装步骤/);
  const copied = [];
  const navigatorDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { clipboard: { writeText: async (value) => copied.push(value) } } });
  t.after(() => { if (navigatorDescriptor) Object.defineProperty(globalThis, 'navigator', navigatorDescriptor); else delete globalThis.navigator; });
  await panel.find(tree, (node) => node.type === 'button' && text(node) === '复制 Git spec').props.onClick();
  assert.deepEqual(copied, [target.gitSpec]);
  assert.deepEqual(panel.calls.map(({ method, input }) => [method, input.check]), [['playgroundQueries/query', false], ['playgroundQueries/query', true]]);
  assert.equal(panel.writes.length, 1);
  assert.ok(buttonLabeled(panel, panel.render(), '已复制'));
  await panel.check();
  assert.ok(text(panel.render()).includes(nextTarget.gitSpec));
  assert.doesNotMatch(text(panel.render()), /已复制/);
});

test('Git copy feedback follows the exact SHA and button across a pending refresh', async (t) => {
  const first = releaseTarget('0.4.4');
  const replacement = releaseTarget(first.version, { gitSpec: `github:tjyyy3/dsh-playground#${'b'.repeat(40)}` });
  const refresh = deferred();
  const write = deferred();
  const copied = [];
  t.mock.getter(globalThis, 'navigator', () => ({ clipboard: { writeText: (value) => {
    copied.push(value);
    return write.promise;
  } } }));
  let checks = 0;
  const panel = await releasePanel(t, (input) => {
    if (!input.check) return releaseReply(input);
    if (++checks === 1) return releaseReply(input, { target: first, comparison: 'downgrade' });
    return refresh.promise;
  });
  await panel.check();
  const checking = panel.check();
  const copying = buttonLabeled(panel, panel.render(), '复制 Git spec').props.onClick();
  assert.deepEqual(copied, [first.gitSpec]);
  refresh.resolve(releaseReply({ check: true }, { target: replacement, comparison: 'downgrade' }));
  await checking;
  assert.ok(text(panel.render()).includes(replacement.gitSpec));
  const writes = panel.stateWrites.length;
  write.resolve();
  await copying;
  assert.equal(panel.stateWrites.length, writes);
  const tree = panel.render();
  assert.ok(buttonLabeled(panel, tree, '复制 Git spec'));
  assert.ok(buttonLabeled(panel, tree, '复制正式版安装命令'));
  assert.doesNotMatch(text(tree), /已复制/);
  await buttonLabeled(panel, tree, '复制 Git spec').props.onClick();
  assert.equal(buttonLabeled(panel, panel.render(), '已复制').props['data-copy-label'], '复制 Git spec');
  assert.ok(buttonLabeled(panel, panel.render(), '复制正式版安装命令'));
  await buttonLabeled(panel, panel.render(), '复制正式版安装命令').props.onClick();
  assert.ok(buttonLabeled(panel, panel.render(), '✓ 已复制正式版命令'));
  assert.ok(buttonLabeled(panel, panel.render(), '复制 Git spec'));
  assert.deepEqual(copied, [first.gitSpec, replacement.gitSpec, replacement.gitSpec]);
});

test('release settings copy only the confirmed exact npm version for a registry install', async (t) => {
  const replies = [{ target: releaseTarget('0.6.0-beta.2'), comparison: 'upgrade' }, { target: releaseTarget('0.6.0'), comparison: 'upgrade' }];
  const panel = await releasePanel(t, (input) => releaseReply(input, { source: 'registry', sourceHint: '通过 npm 安装。', registry: { status: 'ready' },
    installedVersion: runningRelease.currentVersion, restartRequired: false,
    ...(input.check ? replies.shift() : {}) }));
  assert.doesNotMatch(text(panel.render()), /dsh-playground@beta|复制/);
  const copied = [];
  const navigatorDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { clipboard: { writeText: async (value) => copied.push(value) } } });
  t.after(() => { if (navigatorDescriptor) Object.defineProperty(globalThis, 'navigator', navigatorDescriptor); else delete globalThis.navigator; });
  await panel.check();
  assert.match(text(panel.render()), /可更新至 0\.6\.0-beta\.2/);
  assert.doesNotMatch(text(panel.render()), /github:|Git spec/);
  assert.match(text(panel.render()), /公开安装包已就绪.*先在 DSH 插件管理器卸载.*配置会保留/);
  await panel.find(panel.render(), (node) => node.type === 'button' && text(node) === '复制 npm spec').props.onClick();
  assert.deepEqual(copied, ['dsh-playground@0.6.0-beta.2']);
  assert.equal(buttonLabeled(panel, panel.render(), '已复制').props['data-copy-label'], '复制 npm spec');
  await panel.check();
  const stable = findAll(panel.render(), (node) => node.type === 'code').map(text);
  assert.deepEqual(stable, ['dsh-playground@0.6.0']);
  assert.doesNotMatch(text(panel.render()), /也可填/);
});

test('registry settings withhold upgrade and uninstall guidance until both npm checks succeed', async (t) => {
  let registry = { status: 'pending', stage: 'version' };
  const panel = await releasePanel(t, (input) => releaseReply(input, { source: 'registry', sourceHint: '通过 npm 安装。',
    installedVersion: runningRelease.currentVersion, restartRequired: false,
    ...(input.check ? { target: releaseTarget('0.6.0-beta.2'), comparison: 'upgrade', registry } : {}) }));
  const withheld = () => assert.doesNotMatch(text(panel.render()), /可升级至|可更新至|卸载|重新安装|复制 npm spec|dsh-playground@/);
  withheld();
  await panel.check();
  withheld();
  assert.match(text(panel.render()), /npm 已标记.*版本元数据尚未就绪（404）/);
  assert.equal(panel.checkButton().props.disabled, false);
  assert.equal(findAll(panel.render(), (node) => node.type === 'a').length, 1);
  registry = { status: 'pending', stage: 'tarball' };
  await panel.check();
  withheld();
  assert.match(text(panel.render()), /npm 已标记.*安装包尚未就绪（404）/);
  for (const error of ['failed', 'timeout']) {
    registry = { status: 'error', stage: 'tarball', error };
    await panel.check();
    withheld();
    assert.match(text(panel.render()), /无法确认版本及安装包.*重试/);
    assert.doesNotMatch(text(panel.render()), /404/);
    assert.equal(panel.checkButton().props.disabled, false);
  }
  registry = { status: 'ready' };
  await panel.check();
  assert.match(text(panel.render()), /可更新至.*复制 npm spec.*卸载/);
  registry = { status: 'pending', stage: 'tarball' };
  const pending = panel.check();
  withheld();
  await pending;
  withheld();
});

test('registry settings recommend manual reinstallation only for an upgrade that can be applied', async (t) => {
  const cases = [
    { target: releaseTarget('0.5.0-preview.7'), comparison: 'current' },
    { target: releaseTarget('0.4.0'), comparison: 'downgrade' },
    { target: releaseTarget('0.6.0'), comparison: 'upgrade', restartRequired: true },
    { target: releaseTarget('0.6.0'), comparison: 'upgrade', incomplete: true },
    { target: releaseTarget('0.6.0'), comparison: 'upgrade' },
  ];
  const panel = await releasePanel(t, (input) => releaseReply(input, { source: 'registry', sourceHint: '通过 npm 安装。',
    restartRequired: false, ...(input.check ? { registry: { status: 'ready' }, compatible: true, canInstall: false, ...cases.shift() } : {}) }));
  const recommendations = [];
  while (cases.length) {
    const current = cases[0].comparison === 'current';
    await panel.check();
    if (current) assert.ok(buttonLabeled(panel, panel.render(), '复制 npm spec'));
    recommendations.push(/先在 DSH 插件管理器卸载/.test(text(panel.render())));
  }
  assert.deepEqual(recommendations, [false, false, false, false, true]);
});

test('a manual Git release check verifies the public npm package and host compatibility without a badge', async (t) => {
  const target = releaseTarget('0.6.0');
  const tarball = 'https://registry.npmjs.org/dsh-playground/-/dsh-playground-0.6.0.tgz';
  const requests = [];
  const compatibility = [];
  const read = createReleaseQuery({ channel: 'stable', readVersion: () => '0.5.0',
    pluginManager: () => ({ listBundles: () => [{ name: 'dsh-playground', update: 'git' }] }),
    compatibility: (metadata) => { compatibility.push(metadata.version); return false; },
    fetchImpl: async (url, { method }) => {
      requests.push([url, method]);
      if (url.startsWith('https://api.github.com/')) return Response.json([{ draft: false, tag_name: 'v0.6.0', prerelease: false,
        body: `Commit: ${'a'.repeat(40)}` }]);
      if (url === tarball) return new Response(null);
      return Response.json({ name: 'dsh-playground', version: '0.6.0', dist: { tarball } });
    } });
  const panel = await releasePanel(t, async (input) => ({ ok: true, value: await read(input) }));
  assert.deepEqual(requests, []);
  await panel.check();
  assert.deepEqual(requests.slice(1), [['https://registry.npmjs.org/dsh-playground/0.6.0', 'GET'], [tarball, 'HEAD']]);
  assert.deepEqual(compatibility, [target.version]);
  assert.match(text(panel.render()), /与当前 DSH 不兼容/);
});

test('registry card waits for the exact public tarball before exposing installation guidance', async (t) => {
  const tarball = deferred();
  const requests = [];
  const read = createReleaseQuery({ channel: 'beta', readVersion: () => '0.6.0-beta.1',
    pluginManager: () => ({ listBundles: () => [{ name: 'dsh-playground', update: 'registry' }] }),
    fetchImpl: async (url, init) => {
      requests.push({ url, init });
      if (url === 'https://registry.npmjs.org/-/package/dsh-playground/dist-tags') {
        return Response.json({ latest: '0.5.0', beta: '0.6.0-beta.2' });
      }
      if (url.endsWith('/0.6.0-beta.2')) return Response.json({ name: 'dsh-playground', version: '0.6.0-beta.2',
        dist: { tarball: 'https://registry.npmjs.org/dsh-playground/-/dsh-playground-0.6.0-beta.2.tgz' } });
      return tarball.promise;
    } });
  const panel = await releasePanel(t, async (input) => ({ ok: true, value: await read(input) }));
  assert.deepEqual(requests, []);
  const checking = panel.check();
  await settle();
  assert.deepEqual(requests.map(({ url }) => url), ['https://registry.npmjs.org/-/package/dsh-playground/dist-tags',
    'https://registry.npmjs.org/dsh-playground/0.6.0-beta.2',
    'https://registry.npmjs.org/dsh-playground/-/dsh-playground-0.6.0-beta.2.tgz']);
  assert.equal(requests[2].init.method, 'HEAD');
  assert.equal(panel.checkButton().props.disabled, true);
  assert.doesNotMatch(text(panel.render()), /可升级至|卸载|复制 npm spec/);
  tarball.resolve(new Response(null));
  await checking;
  assert.match(text(panel.render()), /可更新至\s+0\.6\.0-beta\.2.*复制 npm spec.*卸载/);
});

test('the host chooses the channel while the browser records completed checks', async (t) => {
  const panel = await releasePanel(t, (input) => releaseReply(input, { channel: 'beta' }));
  assert.match(text(panel.render()), /更新渠道 Beta.*插件配置 releaseChannel/);
  assert.match(text(panel.render()), /Beta 提供抢先功能/);
  await panel.check();
  assert.match(text(panel.render()), /Beta 渠道暂无发布/);
  assert.equal(JSON.parse(panel.writes.at(-1)[1]).records.beta.version, null);
  assert.ok(panel.calls.every(({ input }) => !('channel' in input)));
});

test('the segmented channel control saves once, disables in flight, and checks the new channel after settling', async (t) => {
  const saving = deferred();
  let channel = 'stable';
  t.after(() => saving.resolve({ ok: true, value: { ok: true, channel: 'beta' } }));
  const panel = await releasePanel(t, (input, method) => {
    if (method?.endsWith('/setReleaseChannel')) return saving.promise;
    return releaseReply(input, { channel, currentVersion: '0.8.0-beta.1' });
  });
  const beta = () => buttonLabeled(panel, panel.render(), '测试版(Beta)');
  assert.ok(findsBetaPrompt(panel));
  const pending = beta().props.onClick();
  assert.equal(beta().props.disabled, true);
  assert.match(text(panel.render()), /正在切换更新渠道/);
  await beta().props.onClick();
  assert.equal(panel.calls.filter(({ method }) => method.endsWith('/setReleaseChannel')).length, 1);
  channel = 'beta';
  saving.resolve({ ok: true, value: { ok: true, channel: 'beta' } });
  await pending;
  assert.doesNotMatch(text(panel.render()), /正在重载配置|正在按新渠道检查更新/);
  assert.equal(buttonLabeled(panel, panel.render(), '正式版').props['aria-pressed'], false);
  assert.equal(beta().props['aria-pressed'], true);
  assert.equal(beta().props.disabled, false);
  assert.doesNotMatch(text(panel.render()), /当前运行的是 Beta 测试版/);
  assert.deepEqual(panel.calls.filter(({ input }) => input.check).map(({ input }) => input), [{ action: 'releases', check: true, verifyPackage: true }]);
  await buttonLabeled(panel, panel.render(), '正式版').props.onClick();
  assert.deepEqual(panel.calls.filter(({ method }) => method.endsWith('/setReleaseChannel')).map(({ input }) => input), [{ channel: 'beta' }, { channel: 'stable' }]);
});

test('the channel switch reports read-only and save failures with manual plugin config guidance', async (t) => {
  for (const reason of ['user_action_required', 'editor_unavailable', 'entry_unavailable', 'editor_path_incompatible', 'save_failed', 'unexpected_internal_code']) {
    const panel = await releasePanel(t, (_input, method) => method?.endsWith('/setReleaseChannel')
      ? { ok: true, value: { ok: false, reason } } : releaseReply(_input, { channel: 'stable', currentVersion: '0.8.0' }));
    await buttonLabeled(panel, panel.render(), '测试版(Beta)').props.onClick();
    const message = text(panel.render());
    const expected = {
      user_action_required: /无法核实浏览器操作。请重新打开 Playground 工作台后重试。/,
      editor_unavailable: /当前安装方式不支持从工作台直接修改更新渠道。请在插件配置中设置 releaseChannel: beta。/,
      entry_unavailable: /当前安装方式不支持从工作台直接修改更新渠道。请在插件配置中设置 releaseChannel: beta。/,
      editor_path_incompatible: /当前安装方式不支持从工作台直接修改更新渠道。请在插件配置中设置 releaseChannel: beta。/,
      save_failed: /未能保存更新渠道（当前配置可能被只读覆写或暂时不可写）。请重试，或在插件配置中设置 releaseChannel: beta。/,
      unexpected_internal_code: /未能保存更新渠道（当前配置可能被只读覆写或暂时不可写）。请重试，或在插件配置中设置 releaseChannel: beta。/,
    }[reason];
    assert.match(message, expected);
    assert.doesNotMatch(message, /save_failed|editor_unavailable|entry_unavailable|editor_path_incompatible|unexpected_internal_code/);
    assert.equal(message.includes(reason), false);
    assert.equal(panel.calls.filter(({ input }) => input.check).length, 0);
    assert.equal(buttonLabeled(panel, panel.render(), '正式版').props['aria-pressed'], true);
    assert.doesNotMatch(text(panel.render()), /当前运行的是 Beta 测试版/);
  }
});

test('the beta-on-stable prompt disappears when beta is already selected', async (t) => {
  const panel = await releasePanel(t, (input) => releaseReply(input, { channel: 'beta', currentVersion: '0.8.0-beta.1' }));
  assert.doesNotMatch(text(panel.render()), /当前运行的是 Beta 测试版/);
});

test('switching a beta install to stable checks the latest stable release, offers rollback copy, and suppresses the beta prompt', async (t) => {
  const before = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  t.after(() => { if (before) Object.defineProperty(globalThis, 'navigator', before); else delete globalThis.navigator; });
  let copied;
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { clipboard: { writeText: async (value) => { copied = value; } } } });
  let channel = 'beta';
  const stableTarget = { ...releaseTarget('0.7.0'), prerelease: false };
  const panel = await releasePanel(t, (input, method) => {
    if (method?.endsWith('/setReleaseChannel')) {
      channel = input.channel;
      return { ok: true, value: { ok: true, channel } };
    }
    return releaseReply(input, { channel, source: 'registry', currentVersion: '0.8.0-beta.1',
      ...(input.check ? { target: stableTarget, comparison: 'downgrade', compatible: true, registry: { status: 'ready' } } : {}) });
  });
  await buttonLabeled(panel, panel.render(), '正式版').props.onClick();
  const tree = panel.render();
  assert.equal(findsBetaPrompt(panel), false, 'manual switch to stable does not immediately nag to return to beta');
  assert.match(text(tree), /最新正式版\s*0\.7\.0/);
  assert.match(text(tree), /早于运行版本.*不支持原地降级.*卸载再用右侧命令重装/);
  assert.doesNotMatch(text(tree), /正在重载配置|正在按新渠道检查更新/);
  const rollback = buttonLabeled(panel, tree, '复制正式版安装命令');
  assert.equal(rollback.props['aria-live'], 'polite');
  assert.equal(rollback.props['data-copy-label'], '复制正式版安装命令');
  await rollback.props.onClick();
  assert.equal(copied, 'dsh-playground@0.7.0');
  const success = buttonLabeled(panel, panel.render(), '✓ 已复制正式版命令');
  assert.equal(success.props['data-copy-label'], rollback.props['data-copy-label']);
  assert.equal(success.props['data-copied'], 'true');
  assert.equal(success.props['aria-live'], 'polite');
});

test('npm rollback requires a verified registry package and shows denied copy beside the rollback button', async (t) => {
  t.mock.getter(globalThis, 'navigator', () => ({ clipboard: { writeText: async () => { throw new Error('denied'); } } }));
  let registry;
  const panel = await releasePanel(t, (input) => releaseReply(input, {
    source: 'registry', channel: 'stable', currentVersion: '0.8.0-beta.1', restartRequired: false,
    ...(input.check ? { target: releaseTarget('0.7.0'), comparison: 'downgrade', compatible: true, registry } : {}),
  }));
  for (registry of [undefined, { status: 'pending', stage: 'version' }, { status: 'error', stage: 'tarball' }]) {
    await panel.check();
    assert.doesNotMatch(text(panel.render()), /复制正式版安装命令|复制 npm spec|dsh-playground@|卸载再用/);
  }
  assert.match(text(panel.render()), /无法确认版本及安装包/);
  registry = { status: 'ready' };
  await panel.check();
  await buttonLabeled(panel, panel.render(), '复制正式版安装命令').props.onClick();
  const tree = panel.render();
  const actions = panel.find(tree, (node) => node.props?.className === 'pg-release-actions');
  const fallback = panel.find(actions, (node) => node.props?.role === 'status');
  assert.match(text(fallback), /无法复制.*手动复制/);
  assert.equal(text(panel.find(fallback, (node) => node.type === 'code')), 'dsh-playground@0.7.0');
  assert.doesNotMatch(text(panel.find(tree, (node) => node.type === 'details')), /无法复制|已复制/);
});

test('the channel switch preserves config saving intent on a transport loss', async (t) => {
  const saving = deferred();
  t.after(() => saving.resolve({ ok: true, value: { ok: true, channel: 'stable' } }));
  const reply = (input, method) => method?.endsWith('/setReleaseChannel')
    ? { ok: false, error: { code: 'transport' } } : releaseReply(input, { channel: 'beta', currentVersion: '0.8.0-beta.1' });
  for (const result of [reply, (_input, method) => method?.endsWith('/setReleaseChannel') ? saving.promise : reply(_input, method)]) {
    const panel = await releasePanel(t, result);
    assert.equal(findsBetaPrompt(panel), false);
    saving.resolve({ ok: false, error: { code: 'transport' } });
    await buttonLabeled(panel, panel.render(), '正式版').props.onClick();
    assert.match(text(panel.render()), /未能确认渠道是否保存.*重载后核对/);
    assert.equal(buttonLabeled(panel, panel.render(), '测试版(Beta)').props.disabled, false);
  }
});

test('release settings distinguish an unavailable check, no releases, and the version already running', async (t) => {
  const replies = [
    { status: 'unavailable', error: 'failed' },
    {},
    { target: releaseTarget(runningRelease.currentVersion, { gitSpec: null }), comparison: 'current' },
    { target: releaseTarget(runningRelease.currentVersion, { notesUrl: 'javascript:void(0)', gitSpec: 'github:other/repo#main' }), comparison: 'current' },
  ];
  const panel = await releasePanel(t, (input) => releaseReply(input, { channel: 'beta', ...(input.check ? replies.shift() : {}) }));
  assert.deepEqual(panel.calls[0].input, { action: 'releases', check: false });
  await panel.check();
  assert.match(text(panel.render()), /无法读取发布版本/);
  assert.match(text(panel.render()), /检查更新/);
  assert.match(text(panel.render()), /0\.5\.0-preview\.7/);
  await panel.check();
  assert.match(text(panel.render()), /Beta 渠道暂无发布/);
  assert.equal(findAll(panel.render(), (node) => node.type === 'a').length, 0);
  await panel.check();
  assert.match(text(panel.render()), /当前已运行此版本/);
  assert.match(text(panel.render()), /未提供完整 commit SHA/);
  assert.deepEqual(findAll(panel.render(), (node) => node.type === 'a').map(text), ['发布说明']);
  await panel.check();
  assert.equal(findAll(panel.render(), (node) => node.type === 'a').length, 0);
  assert.ok(panel.writes.every(([key]) => key === 'playground.release-checks.v1'));
});

test('release settings show distinct errors and block checks during a GitHub rate limit', async (t) => {
  const errors = ['timeout', 'incomplete', 'version_unavailable', 'user_action_required', 'rate_limited'];
  const messages = [/超时/, /列表超过读取上限/, /无法读取本地插件版本/, /无法核实浏览器/, /额度已用完.*2030-01-01T00:00:00.000Z/];
  const panel = await releasePanel(t, (input) => releaseReply(input, input.check ? { status: 'unavailable', error: errors.shift(), resetAt: '2030-01-01T00:00:00.000Z' } : {}));
  for (const message of messages) { await panel.check(); assert.match(text(panel.render()), message); }
  assert.equal(panel.checkButton().props.disabled, true);
  assert.match(text(panel.checkButton()), /等待额度恢复/);
  assert.doesNotMatch(text(panel.render()), /重试/);
});

test('release settings keep a capped target visible and warn about inconsistent Release flags', async (t) => {
  const panel = await releasePanel(t, (input) => releaseReply(input, input.check ? { target: releaseTarget('0.5.1-beta.1'),
    comparison: 'upgrade', incomplete: true, warnings: ['prerelease_mismatch'] } : {}));
  await panel.check();
  assert.match(text(panel.render()), /可升级至 0\.5\.1-beta\.1/);
  assert.match(text(panel.render()), /已读取发布中的最高版本/);
  assert.match(text(panel.render()), /预发布标志与 tag 不一致/);
});

test('the rate-limit reset re-enables checks while preserving the shown release target and warnings', async (t) => {
  const now = Date.UTC(2026, 10, 20);
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now });
  let checks = 0;
  const panel = await releasePanel(t, (input) => releaseReply(input, !input.check ? {} : ++checks === 1
    ? { target: releaseTarget('0.5.1-beta.1'), comparison: 'upgrade', warnings: ['prerelease_mismatch'] }
    : { status: 'unavailable', error: 'rate_limited', resetAt: new Date(now + 1000).toISOString() }));
  await panel.check();
  await panel.check();
  assert.match(text(panel.render()), /0\.5\.1-beta\.1.*预发布标志与 tag 不一致/);
  assert.equal(panel.checkButton().props.disabled, true);
  const resetEffect = panel.effects.findLast((effect) => effect.deps?.[0] === 'rate_limited');
  assert.ok(resetEffect);
  const cleanup = resetEffect();
  t.after(cleanup);
  t.mock.timers.tick(1001);
  const tree = panel.render();
  assert.equal(panel.checkButton().props.disabled, false);
  assert.match(text(tree), /可升级至 0\.5\.1-beta\.1/);
  assert.match(text(tree), /预发布标志与 tag 不一致/);
  assert.match(text(tree), /github:tjyyy3\/dsh-playground#[a-f0-9]{40}/);
});

test('the release check RPC budget exceeds five host pages and two registry requests', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const panel = await releasePanel(t, (input) => input.check ? new Promise(() => {}) : releaseReply(input));
  const pending = panel.check();
  t.mock.timers.tick(140001);
  await settle();
  assert.equal(panel.calls[1].signal.aborted, false);
  assert.equal(panel.checkButton().props.disabled, true);
  t.mock.timers.tick(10000);
  await pending;
  assert.equal(panel.calls[1].signal.aborted, true);
  assert.equal(panel.checkButton().props.disabled, false);
  assert.match(text(panel.render()), /检查发布版本超时/);
});

test('the initial release RPC times out and cannot leave the check button disabled forever', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const hung = deferred();
  const panel = await releasePanel(t, (input) => input.check ? releaseReply(input) : hung.promise);
  assert.equal(panel.checkButton().props.disabled, true);
  t.mock.timers.tick(10001);
  await settle();
  assert.equal(panel.calls[0].signal.aborted, true);
  assert.equal(panel.checkButton().props.disabled, false);
  assert.match(text(panel.render()), /读取本地版本信息超时/);
  assert.doesNotMatch(text(panel.render()), /检查发布版本超时|GitHub/);
  await panel.check();
  hung.resolve(releaseReply({ check: false }, { currentVersion: 'stale' }));
  await settle();
  assert.doesNotMatch(text(panel.render()), /stale/);
  assert.match(text(panel.render()), /当前版本/);
});

test('version card displays bilingual npm official registry tip on npm check failure and manual npm reinstall guidance', async (t) => {
  for (const [language, failurePattern, manualPattern] of [
    ['zh', /自定义 npm 镜像源.*https:\/\/registry\.npmjs\.org/, /先在 DSH 插件管理器卸载.*https:\/\/registry\.npmjs\.org/],
    ['en', /Custom npm mirror registries may lag.*https:\/\/registry\.npmjs\.org/, /remove this plugin and reinstall.*https:\/\/registry\.npmjs\.org/],
  ]) {
    let reply = {
      source: 'registry',
      sourceHint: '通过 npm 安装。',
      installedVersion: runningRelease.currentVersion,
      restartRequired: false,
      target: releaseTarget('0.8.0-beta.5'),
      comparison: 'upgrade',
      registry: { status: 'error', stage: 'version', error: 'failed' },
    };
    const panel = await releasePanel(t, (input) => releaseReply(input, input.check ? reply : {
      source: 'registry',
      sourceHint: '通过 npm 安装。',
      installedVersion: runningRelease.currentVersion,
      restartRequired: false,
    }), { language });
    await panel.check();
    const failureText = text(panel.render());
    assert.match(failureText, failurePattern);
    if (language === 'en') assert.doesNotMatch(failureText, /[\u4e00-\u9fff]/);

    reply = {
      source: 'registry',
      sourceHint: '通过 npm 安装。',
      installedVersion: runningRelease.currentVersion,
      restartRequired: false,
      target: releaseTarget('0.8.0-beta.5'),
      comparison: 'upgrade',
      registry: { status: 'ready' },
      compatible: true,
      canInstall: false,
    };
    await panel.check();
    const manualText = text(panel.render());
    assert.match(manualText, manualPattern);
    if (language === 'en') assert.doesNotMatch(manualText, /[\u4e00-\u9fff]/);
  }
});

for (const failure of ['transport', 'malformed', 'mismatch']) {
  test('[A4] switchChannel keeps beta and clears stale target on ' + failure, async (t) => {
    let channel = 'stable';
    let checkCount = 0;
    const stableTarget = { ...releaseTarget('0.7.0'), prerelease: false };
    const panel = await releasePanel(t, (input, method) => {
      if (method?.endsWith('/setReleaseChannel')) {
        channel = input.channel;
        return { ok: true, value: { ok: true, channel } };
      }
      if (input.check) {
        checkCount += 1;
        if (checkCount === 1) {
          return releaseReply(input, { channel: 'stable', source: 'registry', currentVersion: '0.6.0',
            target: stableTarget, comparison: 'upgrade', registry: { status: 'ready' }, compatible: true });
        }
        if (failure === 'malformed') return releaseReply(input, { status: 'invalid' });
        if (failure === 'mismatch') return releaseReply(input, { channel: 'stable', target: stableTarget });
        return { ok: false, error: { code: 'transport' } };
      }
      return releaseReply(input, { channel, source: 'registry', currentVersion: '0.6.0' });
    });

    // First check populates stable target 0.7.0
    await panel.check();
    assert.match(text(panel.render()), /0\.7\.0/);

    // Switch to beta; post-switch check fails -> must stay on beta and NOT show stale 0.7.0 target from stable!
    await buttonLabeled(panel, panel.render(), '测试版(Beta)').props.onClick();
    const tree = panel.render();
    assert.equal(buttonLabeled(panel, tree, '测试版(Beta)').props['aria-pressed'], true, 'channel stays beta after failed post-switch check');
    assert.doesNotMatch(text(tree), /0\.7\.0/, 'stale target from previous stable channel is cleared');
    assert.match(text(tree), /无法读取发布版本/);
  });
}

test('[A3] ReleaseIndicator skips checks when document is hidden and resumes when visible', async (t) => {
  const docListeners = new Set();
  const prevDoc = globalThis.document;
  globalThis.document = {
    visibilityState: 'hidden',
    addEventListener: (type, fn) => { if (type === 'visibilitychange') docListeners.add(fn); },
    removeEventListener: (type, fn) => { if (type === 'visibilitychange') docListeners.delete(fn); },
  };
  t.after(() => {
    if (prevDoc === undefined) delete globalThis.document;
    else globalThis.document = prevDoc;
  });

  let checkCalls = 0;
  const f = await clientFixture(t);
  const main = f.registrations.get('main');
  const root = f.render(main.Component, {
    ...main.definition.inject(),
    controllerSelection: { view: 'controller' },
    useControllerTarget: (fn) => fn(null),
    useWorkspaces: (fn) => fn({ phase: 'ready', items: [] }),
    useSessions: (fn) => fn({ ids: [], byId: {} }),
    renderSlot: () => null,
  });
  const ReleaseIndicator = f.find(root, (node) => node.type?.name === 'ReleaseIndicator').type;
  const checks = {
    subscribe: () => () => {},
    getSnapshot: () => ({ version: null }),
    check: async () => { checkCalls += 1; },
  };
  f.effects.length = 0;
  f.render(ReleaseIndicator, { checks, active: true, open: () => {} });
  const cleanups = f.effects.splice(0).map((effect) => effect());
  t.after(() => cleanups.forEach((cleanup) => cleanup?.()));
  assert.equal(checkCalls, 0, 'does not run check while document is hidden');

  globalThis.document.visibilityState = 'visible';
  for (const fn of [...docListeners]) fn();
  assert.equal(checkCalls, 1, 'runs check when document becomes visible');
});
