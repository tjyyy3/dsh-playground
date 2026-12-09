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
  assert.match(text(panel.render()), /已复制 Git spec/);
  await panel.check();
  assert.ok(text(panel.render()).includes(nextTarget.gitSpec));
  assert.doesNotMatch(text(panel.render()), /已复制 Git spec/);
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
  assert.match(text(panel.render()), /已复制 npm spec/);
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
  assert.match(text(panel.render()), /npm 版本尚未就绪（404）/);
  assert.equal(panel.checkButton().props.disabled, false);
  assert.equal(findAll(panel.render(), (node) => node.type === 'a').length, 1);
  registry = { status: 'pending', stage: 'tarball' };
  await panel.check();
  withheld();
  assert.match(text(panel.render()), /npm 安装包尚未就绪（404）/);
  for (const error of ['failed', 'timeout']) {
    registry = { status: 'error', stage: 'tarball', error };
    await panel.check();
    withheld();
    assert.match(text(panel.render()), /无法确认 npm 版本及安装包.*重试/);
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
    await panel.check();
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
      if (url.startsWith('https://api.github.com/')) return Response.json([{ draft: false, tag_name: 'v0.6.0-beta.2', prerelease: true }]);
      if (url.endsWith('/0.6.0-beta.2')) return Response.json({ name: 'dsh-playground', version: '0.6.0-beta.2',
        dist: { tarball: 'https://registry.npmjs.org/dsh-playground/-/dsh-playground-0.6.0-beta.2.tgz' } });
      return tarball.promise;
    } });
  const panel = await releasePanel(t, async (input) => ({ ok: true, value: await read(input) }));
  assert.deepEqual(requests, []);
  const checking = panel.check();
  await settle();
  assert.equal(requests.length, 3);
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
