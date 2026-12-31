import assert from 'node:assert/strict';
import test from 'node:test';
import {
  deferred,
  diagnosticsFixture,
  findAll,
  releasePanel,
  releaseReply,
  submitFixture,
  text,
} from './harness.mjs';

test('copy feedback ignores out-of-order writes and stale timers, including after unmount', async (t) => {
  const pending = deferred();
  const clipboard = { writeText: () => pending.promise };
  const h = await diagnosticsFixture(t, { clipboard });
  const timers = [];
  const { setTimeout, clearTimeout } = globalThis;
  t.mock.method(globalThis, 'setTimeout', (run, delay, ...args) => {
    if (delay !== 2500) return setTimeout(run, delay, ...args);
    const timer = { run, cleared: false };
    timers.push(timer);
    return timer;
  });
  t.mock.method(globalThis, 'clearTimeout', (timer) => {
    if (timers.includes(timer)) timer.cleared = true;
    else clearTimeout(timer);
  });
  const first = h.copy();
  clipboard.writeText = async () => {};
  await h.copy();
  pending.reject(new Error('late denial'));
  await first;
  assert.equal(text(h.copyButton()), '已复制');
  await h.copy();
  assert.equal(timers.length, 2);
  assert.ok(timers[0].cleared);
  timers[0].run();
  assert.equal(text(h.copyButton()), '已复制');
  timers[1].run();
  assert.equal(text(h.copyButton()), '复制诊断信息');
  await h.copy();
  h.f.unmount(h.component().type);
  assert.ok(timers[2].cleared);
  const writes = h.f.stateWrites.length;
  timers[2].run();
  assert.equal(h.f.stateWrites.length, writes);
});

test('copy feedback offers manual fallback without a clipboard and ignores writes resolved after unmount', async (t) => {
  const clipboard = {};
  const h = await diagnosticsFixture(t, { clipboard });
  await h.copy();
  assert.match(text(h.panel()), /手动复制/);
  const pending = deferred();
  clipboard.writeText = () => pending.promise;
  const copy = h.copy();
  h.f.unmount(h.component().type);
  const writes = h.f.stateWrites.length;
  pending.resolve();
  await copy;
  assert.equal(h.f.stateWrites.length, writes);
});

for (const denied of [false, true]) {
  test(`[review-139] first diagnostics ${denied ? 'manual fallback' : 'copy'} includes a sibling token rejection`, async (t) => {
    const token = 'pg_synthetic_preview_fixture_only';
    const privatePath = '/home/fixture/private-preview.txt';
    let panel, copied;
    const h = await diagnosticsFixture(t, {
      onStoreChange: () => { if (panel) panel = h.panel(); },
      clipboard: { writeText(value) {
        copied = value;
        if (denied) throw new Error('clipboard denied');
      } },
    });
    const element = h.f.find(h.render(), (node) => node.type?.name === 'AuthStatusPanel');
    const props = { ...element.props, query: async () => ({
      authenticated: true, tokenSource: 'dsh', user: { id: 'original' },
    }), previewToken: async (value) => {
      assert.equal(value, token);
      return { authenticated: false, reason: 'rejected', message: token + ' ' + privatePath };
    }, saveToken: () => assert.fail('a rejected token must not be saved') };
    const auth = () => h.f.render(element.type, props);
    await h.f.mount({ ...element, props });
    h.f.find(auth(), (node) => node.type === 'input' && node.props.type === 'password').props.onChange({ target: { value: token } });
    const form = h.f.find(auth(), (node) => node.type === 'form' && node.props['aria-label'] === '切换账号');
    panel = h.panel();
    const beforePanel = panel;
    const before = h.store.getSnapshot();
    await form.props.onSubmit({ preventDefault() {} });
    assert.match(text(auth()), /Playground 拒绝了新令牌/);
    assert.equal(before.length, 0);
    assert.equal(h.store.getSnapshot().length, 1);
    assert.notEqual(panel, beforePanel);

    // Use the subscribed tree. Calling h.copy() would render the panel before clicking.
    const clickTime = '2026-12-31T01:02:03.004Z';
    t.mock.method(Date.prototype, 'toISOString', () => clickTime);
    await h.copyButton(panel).props.onClick();
    assert.equal(copied.split('\n')[0], '生成时间：' + clickTime);
    assert.match(copied, /最近错误：\n- .*登录检测 · 凭据被拒绝/);
    assert.equal(copied.includes(token), false);
    assert.equal(copied.includes(privatePath), false);
    const result = h.panel();
    const manual = h.f.find(result, (node) => node.type === 'textarea');
    if (denied) {
      assert.equal(manual.props.readOnly, true);
      assert.equal(manual.props.value, copied);
      assert.equal(text(h.copyButton(result)), '复制诊断信息');
    } else {
      assert.equal(manual, undefined);
      assert.equal(text(h.copyButton(result)), '已复制');
    }
  });
}

test('[settings-diagnostics] a new error invalidates a pending copy and unmount stops updates', async (t) => {
  const pending = deferred();
  let panel;
  const h = await diagnosticsFixture(t, {
    onStoreChange: () => { if (panel) panel = h.panel(); },
    clipboard: { writeText: () => pending.promise },
  });
  const component = h.component().type;
  panel = h.panel();
  const copying = h.copyButton(panel).props.onClick();
  h.store.recordDetail('releases', 'Connection failed');
  const writes = h.f.stateWrites.length;
  pending.resolve();
  await copying;
  assert.equal(h.f.stateWrites.length, writes);
  assert.equal(text(h.copyButton(panel)), '复制诊断信息');
  h.f.unmount(component);
  const lastPanel = panel;
  h.store.recordDetail('auth', 'Credentials rejected');
  assert.equal(panel, lastPanel);
});

test('[settings-diagnostics] copies runtime, installed version, source, channel, system and UTC time', async (t) => {
  let copied;
  const h = await diagnosticsFixture(t, { clipboard: { writeText: (value) => { copied = value; } },
    configuredBase: 'https://play.bohrium.com/api/', releaseInfo: { currentVersion: '0.6.0', installedVersion: '0.7.0-beta.1',
      source: 'registry', channel: 'beta', restartRequired: true } });
  await h.copy();
  for (const label of ['界面语言：zh', '系统：Linux', 'DSH 版本：未核实（最低要求 >=0.2.1-rc.5）', '插件运行版本：0.6.0',
    '磁盘上已安装版本：0.7.0-beta.1', '是否待重启：是', '安装来源：npm', '更新渠道：Beta',
    'API 地址：默认（play.bohrium.com）', '登录状态：已登录']) assert.ok(copied.split('\n').includes(label), label);
  assert.match(copied, /^生成时间：\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z\n/);
});

test('[settings-diagnostics] handles unavailable environment and release fields', async (t) => {
  let copied;
  const h = await diagnosticsFixture(t, { clipboard: { writeText: (value) => { copied = value; } },
    browserPlatform: 'corrupt platform field', configuredBase: '', authStatus: 'checking' });
  await h.copy();
  assert.match(copied, /系统：未提供\nDSH 版本：未核实（最低要求 >=0\.2\.1-rc\.5）/);
  assert.doesNotMatch(copied, /插件运行版本|磁盘上已安装版本/);
  assert.match(copied, /API 地址：未提供\n登录状态：检测中\n最近错误：无/);
});

test('[settings-diagnostics] masks arbitrary credentials, account details, endpoints and both path formats', async (t) => {
  let copied;
  const secrets = ['pg_saved_value', 'pg_pasted_value', '00000000-0000-4000-8000-000000000007',
    'PLAYGROUND_SWITCH_00000001', '测试账号甲', 'other-user', 'private@example.test', '912031',
    'https://private.example.test/api', '/home/name/private-run', 'C:\\Users\\Other\\Files',
    '/private.txt', 'BareSecret42'];
  const h = await diagnosticsFixture(t, { clipboard: { writeText: (value) => { copied = value; } },
    configuredBase: secrets[8], authStatus: 'invalid' });
  h.store.recordDetail('submission', ['Upload failed', ...secrets.slice(0, 9),
    secrets[9] + '/bundle.zip', secrets[10] + '\\bundle.zip', ...secrets.slice(11)].join(' '));
  await h.copy();
  assert.match(copied, /API 地址：自定义\n登录状态：凭据失效/);
  assert.match(copied, /bundle\.zip/);
  for (const secret of secrets) assert.ok(!copied.includes(secret), secret);
});

test('[settings-diagnostics] records the latest five errors in order after cleaning and bounding the text', async (t) => {
  let copied;
  const h = await diagnosticsFixture(t, { clipboard: { writeText: (value) => { copied = value; } } });
  let second = 0;
  const clock = t.mock.method(Date.prototype, 'toISOString', () => `2026-11-29T00:00:0${second}.000Z`);
  for (; second < 6; second++) {
    h.store.recordDetail('submission', 'upload failed /home/fixture/bundle.zip ghp_Fixture0Diagnostics0Token0000000000 ' + 'x'.repeat(500));
  }
  clock.mock.restore();
  await h.copy();
  const lines = copied.split('\n').filter((line) => line.startsWith('- '));
  assert.equal(lines.length, 5);
  assert.deepEqual(lines.map((line) => line.match(/T00:00:0(\d)\.000Z/)[1]), ['5', '4', '3', '2', '1']);
  for (const line of lines) {
    assert.match(line, /提交.*bundle\.zip/);
    assert.doesNotMatch(line, /ghp_|\/home\/|xxxx/);
    assert.ok(line.split(' · ').at(-1).length <= 200);
  }
});

test('[settings-diagnostics] places Environment health & diagnostics right below Account and focuses/scrolls to its section', async (t) => {
  const h = await diagnosticsFixture(t);
  const tree = h.render();
  const nav = h.f.find(tree, (node) => node.type === 'nav');
  const sections = findAll(tree, (node) => node.props?.['data-section']);
  assert.deepEqual(sections.map((node) => node.props['data-section']).slice(0, 2), ['account', 'diagnostics']);
  const target = sections[1];
  const buttons = findAll(nav, (node) => node.type === 'button');
  assert.equal(text(buttons[0]).trim(), '账号与令牌');
  const button = buttons[1];
  assert.equal(text(button).trim(), '环境体检与诊断');
  assert.equal(button.props['aria-controls'], target.props.id);
  assert.equal(findAll(button, (node) => node.props?.role === 'img').length, 0);
  assert.ok(h.f.find(target, (node) => node.type === 'h2' && node.props.id === target.props['aria-labelledby']));
  const events = [];
  target.props.ref({ focus: (options) => events.push(options), scrollIntoView: (options) => events.push(options) });
  button.props.onClick();
  assert.deepEqual(events, [{ preventScroll: true }, { block: 'start', behavior: 'instant' }]);
});

for (const [language, label, success] of [['zh', '复制诊断信息', '已复制'], ['en', 'Copy diagnostics', 'Copied']]) {
  test(`[settings-diagnostics] shows success on the button and manual copy only on failure in ${language}`, async (t) => {
    let copied, fail;
    const h = await diagnosticsFixture(t, { language, clipboard: { async writeText(value) {
      copied = value;
      if (fail) throw new Error('clipboard denied');
    } } });
    assert.equal(text(h.copyButton()), label);
    await h.copy();
    const button = h.copyButton();
    assert.equal(text(button), success);
    assert.equal(button.props['aria-live'], 'polite');
    assert.equal(button.props['data-copied'], 'true');
    assert.equal(button.props['data-copy-label'], label);
    assert.equal(h.f.find(h.panel(), (node) => node.type === 'textarea'), undefined);
    assert.equal(h.f.find(h.panel(), (node) => node.props?.role === 'status' && /已复制|copied/i.test(text(node))), undefined);
    assert.doesNotMatch(text(h.panel()), /已复制诊断信息|Diagnostics copied/);
    fail = true;
    await h.copy();
    const manual = h.f.find(h.panel(), (node) => node.type === 'textarea');
    assert.equal(manual.props.readOnly, true);
    assert.equal(manual.props.value, copied);
    assert.equal(text(h.copyButton()), label);
    assert.equal(h.copyButton().props['data-copied'], undefined);
  });
}

for (const change of ['sign-out', 'language', 'release']) {
  test(`[settings-diagnostics] ignores pending clipboard feedback after a ${change} change`, async (t) => {
    const pending = deferred();
    const h = await diagnosticsFixture(t, { clipboard: { writeText: () => pending.promise } });
    const copying = h.copy();
    const node = h.component();
    if (change === 'language') {
      const language = h.f.find(h.render(), (n) => n.type?.name === 'PreferenceSetting' && n.props.kind === 'language');
      h.f.find(h.f.render(language.type, language.props), (n) => n.type === 'button' && text(n) === 'English').props.onClick();
    }
    const render = () => h.f.render(node.type, { ...node.props,
      authStatus: change === 'sign-out' ? 'unauthenticated' : 'authenticated',
      releaseInfo: change === 'release' ? { currentVersion: '1.0.0' } : undefined });
    render();
    const writes = h.f.stateWrites.length;
    pending.resolve();
    await copying;
    assert.equal(h.f.stateWrites.length, writes);
    const button = h.f.find(render(), (n) => n.type === 'button' && n.props['data-copy-label']);
    assert.equal(text(button), change === 'language' ? 'Copy diagnostics' : '复制诊断信息');
    assert.equal(button.props['data-copied'], undefined);
  });
}

test('[settings-diagnostics] ignores the previous copy and completion after unmount', async (t) => {
  const first = deferred(), last = deferred();
  const pending = [first.promise, Promise.resolve(), last.promise];
  const h = await diagnosticsFixture(t, { clipboard: { writeText: () => pending.shift() } });
  const previous = h.copy();
  await h.copy();
  first.reject(new Error('late'));
  await previous;
  assert.equal(text(h.copyButton()), '已复制');
  assert.equal(h.f.find(h.panel(), (node) => node.type === 'textarea'), undefined);

  const latest = h.copy();
  h.f.unmount(h.component().type);
  h.f.stateWrites.length = 0;
  last.resolve();
  await latest;
  assert.equal(h.f.stateWrites.length, 0);
});

test('[settings-diagnostics] records a visible version-check failure, once per response', async (t) => {
  const panel = await releasePanel(t, (input) => releaseReply(input, input.check
    ? { status: 'unavailable', error: 'timeout' } : {}));
  await panel.check();
  assert.match(text(panel.render()), /检查发布版本超时/);
  panel.render();
  const entries = panel.element.props.diagnostics.recent();
  assert.equal(entries.length, 1);
  assert.equal(entries[0].source, 'releases');
  assert.equal(entries[0].detail[1], 'Timed out');
});

test('[settings-diagnostics] records a visible failure from the task detail submission button', async (t) => {
  const reply = 'Upload failed reading /home/fixture/bundle.zip';
  const f = await submitFixture(t, { submission: async () => ({ ok: false, error: { message: reply } }) });
  const workflow = f.workflow();
  const diagnostics = f.page.props.diagnostics;
  await f.btn(f.renderElement(workflow).props.controls, '提交').props.onClick();
  const pane = f.renderElement(workflow);
  assert.match(text(f.renderElement(pane)), /Upload failed reading/);
  const entries = diagnostics.recent();
  assert.equal(entries.length, 1);
  assert.equal(entries[0].source, 'submission');
  assert.equal(entries[0].detail[1], 'Upload failed · bundle.zip');
});

test('[settings-diagnostics] displays unified 4-item health check on demand in zh and en without leaking accounts or tokens', async (t) => {
  let copied;
  const queries = [];
  let diagReply = {
    ok: true,
    hostVersion: '0.2.1-rc.5',
    hostCompatible: true,
    hostMinimum: '>=0.2.1-rc.5',
    cliVersion: '0.1.47',
    cliStatus: 'runnable',
    credentialDrift: {
      status: 'account_mismatch',
      dshAccount: { id: 'secret-dsh-id', name: 'Secret Alice' },
      cliAccount: { id: 'secret-cli-id', name: 'Secret Bob' },
      cliFilePath: '~/.config/playground/credentials.env',
    },
  };
  const h = await diagnosticsFixture(t, { clipboard: { writeText: (value) => { copied = value; } } });
  const renderWithQuery = () => {
    const node = h.component();
    return h.f.expand(h.f.render(node.type, {
      ...node.props,
      authStatus: 'authenticated',
      workspace: { workspaceId: 'ws', title: 'Lab' },
      inspection: { kind: 'existing', codex: 'registered' },
      query: async (input) => { queries.push(input); return diagReply; },
    }), ['EnvironmentHealthList']);
  };
  // Initial render shows all 4 health items in [host, cli, account, subagent] order with zero background polling; unverified host is NOT a pass.
  const initialTree = renderWithQuery();
  const initialItems = findAll(initialTree, (node) => node.props?.className === 'pg-health-item');
  assert.equal(initialItems.length, 4);
  assert.deepEqual(initialItems.map((node) => node.props['data-check']), ['host', 'cli', 'account', 'subagent']);
  assert.equal(initialItems[3].props.key, 'subagent');
  assert.equal(h.f.find(initialTree, (node) => node.props?.['data-check'] === 'host').props['data-status'], 'optional');
  assert.match(text(initialTree), /DSH 宿主版本与兼容性.*未核实.*>=0\.2\.1-rc\.5/);
  assert.doesNotMatch(text(initialTree), /已满足最低要求/);
  assert.match(text(initialTree), /Playground CLI.*尚未检测/);
  assert.equal(queries.length, 0);

  // Clicking on-demand check queries diagnostics once and renders host version, CLI version + drift warning with account jump action.
  await h.f.find(initialTree, (node) => node.type === 'button' && text(node) === '检测环境').props.onClick();
  assert.deepEqual(queries, [{ action: 'diagnostics' }]);
  const updated = renderWithQuery();
  assert.match(text(updated), /0\.2\.1-rc\.5.*>=0\.2\.1-rc\.5/);
  assert.match(text(updated), /可运行 · 0\.1\.47/);
  assert.match(text(updated), /账号不一致/);
  assert.ok(h.f.find(updated, (node) => node.type === 'button' && text(node) === '前往账号设置'));

  // Copying diagnostics includes host version, CLI version and fixed drift label, never account names/IDs/paths.
  await h.f.find(updated, (node) => node.type === 'button' && text(node) === '复制诊断信息').props.onClick();
  assert.ok(copied.split('\n').includes('DSH 版本：0.2.1-rc.5（兼容 >=0.2.1-rc.5）'));
  assert.ok(copied.split('\n').includes('CLI 版本：0.1.47'));
  assert.ok(copied.split('\n').includes('凭据一致性：账号不一致（非阻塞）'));
  for (const secret of ['Secret Alice', 'Secret Bob', 'secret-dsh-id', 'secret-cli-id', 'credentials.env']) {
    assert.equal(copied.includes(secret), false, secret);
  }

  // Absent CLI is non-blocking optional and offers 1-click copy of official install script (never @paper2arm/playground-cli).
  diagReply = { ok: true, hostVersion: null, hostCompatible: true, hostMinimum: '>=0.2.1-rc.5', cliVersion: 'not_found', cliStatus: 'not_found' };
  await h.f.find(renderWithQuery(), (node) => node.type === 'button' && text(node) === '重新体检').props.onClick();
  const missingCli = renderWithQuery();
  const cliItem = h.f.find(missingCli, (node) => node.props?.['data-check'] === 'cli');
  assert.equal(cliItem.props['data-status'], 'optional');
  assert.match(text(cliItem), /未检测到本机 CLI/);
  await h.f.find(cliItem, (node) => node.type === 'button' && text(node) === '复制安装命令').props.onClick();
  assert.equal(copied, 'curl -fsSL https://play.bohrium.com/install.sh | bash');
  const copiedCli = h.f.find(renderWithQuery(), (node) => node.props?.['data-check'] === 'cli');
  assert.equal(text(h.f.find(copiedCli, (node) => node.props?.['data-copy-label'] === '复制安装命令')), '已复制');
  assert.doesNotMatch(text(copiedCli), /已复制到剪贴板/);
  assert.equal(copied.includes('@paper2arm/playground-cli'), false);

  // Explicitly incompatible host marks host check as fail and reflects incompatibility in copied diagnostics.
  diagReply = { ok: true, hostVersion: '0.1.9', hostCompatible: false, hostMinimum: '>=0.2.1-rc.5', cliVersion: 'not_found', cliStatus: 'not_found' };
  await h.f.find(renderWithQuery(), (node) => node.type === 'button' && text(node) === '重新体检').props.onClick();
  const badHost = renderWithQuery();
  assert.equal(h.f.find(badHost, (node) => node.props?.['data-check'] === 'host').props['data-status'], 'fail');
  await h.copyButton(badHost).props.onClick();
  assert.ok(copied.split('\n').includes('DSH 版本：0.1.9（不兼容，要求 >=0.2.1-rc.5）'));

  // Unverified hostCompatible: null with a known old version MUST stay optional/unverified, never pass or "Meets minimum".
  diagReply = { ok: true, hostVersion: '0.1.9', hostCompatible: null, hostMinimum: '>=0.2.1-rc.5', cliVersion: '0.1.48', cliStatus: 'runnable' };
  await h.f.find(renderWithQuery(), (node) => node.type === 'button' && text(node) === '重新体检').props.onClick();
  const unverifiedOld = renderWithQuery();
  const unverifiedHostItem = h.f.find(unverifiedOld, (node) => node.props?.['data-check'] === 'host');
  assert.equal(unverifiedHostItem.props['data-status'], 'optional');
  assert.match(text(unverifiedHostItem), /未核实/);
  assert.match(text(unverifiedHostItem), /0\.1\.9/);
  assert.doesNotMatch(text(unverifiedHostItem), /已满足最低要求/);
  await h.copyButton(unverifiedOld).props.onClick();
  assert.ok(copied.split('\n').includes('DSH 版本：0.1.9（未核实，最低要求 >=0.2.1-rc.5）'));

  // A failed diagnostics query preserves previously detected prop-supplied credentialDrift and reports transport failure without falsely blaming the CLI.
  const preservedHost = await diagnosticsFixture(t, { clipboard: { writeText: (value) => { copied = value; } } });
  const renderPreserved = () => {
    const node = preservedHost.component();
    return preservedHost.f.expand(preservedHost.f.render(node.type, {
      ...node.props,
      authStatus: 'authenticated',
      credentialDrift: { status: 'account_mismatch', dshAccount: { id: 'u1' }, cliAccount: { id: 'u2' } },
      query: async () => ({ ok: false, error: 'failed' }),
    }), ['EnvironmentHealthList']);
  };
  await preservedHost.f.find(renderPreserved(), (node) => node.type === 'button' && text(node) === '检测环境').props.onClick();
  const preservedTree = renderPreserved();
  assert.match(text(preservedTree), /环境体检通信失败/);
  assert.doesNotMatch(text(preservedTree), /无法运行本机 Playground CLI/);
  assert.equal(preservedHost.f.find(preservedTree, (node) => node.props?.['data-check'] === 'cli').props['data-status'], 'optional');
  assert.match(text(preservedTree), /账号不一致/);

  // Windows platform copies official Windows install steps referencing install.sh and never @paper2arm/playground-cli.
  const winHost = await diagnosticsFixture(t, { clipboard: { writeText: (value) => { copied = value; } }, browserPlatform: 'Win32' });
  const renderWin = () => {
    const node = winHost.component();
    return winHost.f.expand(winHost.f.render(node.type, {
      ...node.props,
      authStatus: 'authenticated',
      cliResult: { status: 'not_found' },
    }), ['EnvironmentHealthList']);
  };
  await winHost.f.find(renderWin(), (node) => node.type === 'button' && text(node) === '复制 Windows 安装步骤').props.onClick();
  assert.match(copied, /https:\/\/play\.bohrium\.com\/install\.sh/);
  assert.match(copied, /Get-FileHash -Algorithm SHA256/);
  assert.equal(copied.includes('@paper2arm/playground-cli'), false);

  // English localization check.
  const enHost = await diagnosticsFixture(t, { clipboard: { writeText: (value) => { copied = value; } }, language: 'en' });
  const renderEn = () => {
    const node = enHost.component();
    return enHost.f.expand(enHost.f.render(node.type, {
      ...node.props,
      authStatus: 'authenticated',
      query: async () => ({ ok: true, hostVersion: '0.2.1-rc.5', hostCompatible: true, hostMinimum: '>=0.2.1-rc.5', cliVersion: 'not_found', cliStatus: 'not_found', credentialDrift: { status: 'aligned' } }),
    }), ['EnvironmentHealthList']);
  };
  await enHost.f.find(renderEn(), (node) => node.type === 'button' && text(node) === 'Run check').props.onClick();
  const enTree = renderEn();
  const enText = text(enTree);
  assert.match(enText, /DSH host compatibility/);
  assert.match(enText, /0\.2\.1-rc\.5/);
  assert.match(enText, /Playground CLI.*Not found/i);
  assert.match(enText, /Account & credential alignment.*Aligned/i);
  assert.match(enText, /token-free summary/i);
  assert.doesNotMatch(enText, /shell-free DSH preset/i);
  assert.doesNotMatch(enText, /[\u4e00-\u9fff]/);
  const zhTree = renderWithQuery();
  assert.match(text(zhTree), /检测环境或复制脱敏摘要/);
  assert.doesNotMatch(text(zhTree), /编排建议/);
});

test('[settings-diagnostics] changing query while a diagnostics check is pending resets checking state cleanly', async (t) => {
  const firstPending = deferred();
  const h = await diagnosticsFixture(t);
  let activeQuery = async () => firstPending.promise;
  const renderPanel = () => {
    const node = h.component();
    return h.f.expand(h.f.render(node.type, {
      ...node.props,
      authStatus: 'authenticated',
      query: activeQuery,
    }), ['EnvironmentHealthList']);
  };
  const before = renderPanel();
  const runPromise = h.f.find(before, (node) => node.type === 'button' && text(node) === '检测环境').props.onClick();
  const whileChecking = renderPanel();
  assert.equal(h.f.find(whileChecking, (node) => node.type === 'button' && text(node) === '正在检测…').props.disabled, true);

  // Swap query while the first check is still pending: checking must reset immediately instead of sticking true.
  activeQuery = async () => ({ ok: true, hostVersion: '0.2.2-rc.5', hostCompatible: true, hostMinimum: '>=0.2.1-rc.5', cliVersion: '0.1.49', cliStatus: 'runnable' });
  const afterSwap = renderPanel();
  const buttonAfterSwap = h.f.find(afterSwap, (node) => node.type === 'button' && text(node) === '检测环境');
  assert.ok(buttonAfterSwap, 'checking state must reset when query identity changes');
  assert.equal(buttonAfterSwap.props.disabled, false);

  firstPending.resolve({ ok: true, hostVersion: '0.1.0', hostCompatible: false, cliVersion: '0.1.0', cliStatus: 'runnable' });
  await runPromise;
  assert.equal(h.f.find(renderPanel(), (node) => node.props?.['data-check'] === 'host').props['data-status'], 'optional');
});

test('[B13] cli_check_unavailable is never treated as a passed check in zh or en', async (t) => {
  const diag = {
    ok: true,
    hostVersion: '0.2.2-rc.5',
    hostCompatible: true,
    hostMinimum: '>=0.2.1-rc.5',
    cliVersion: '0.1.61',
    cliStatus: 'runnable',
    hasDrift: true,
    credentialDrift: { status: 'cli_check_unavailable' },
    auth: { authenticated: true },
  };
  for (const [language, runLabel, copyLabel, expectedPill, expectedDrift, expectedAuth] of [
    ['zh', '检测环境', '复制诊断信息', /未核实/, '凭据一致性：CLI 凭据暂无法核对', '登录状态：已登录'],
    ['en', 'Run check', 'Copy diagnostics', /Unverified/, 'Credential alignment: CLI check unavailable', 'Sign-in status: Signed in'],
  ]) {
    await t.test(language, async (t) => {
      let copied;
      const h = await diagnosticsFixture(t, { language, clipboard: { writeText: (value) => { copied = value; } } });
      const renderPanel = () => {
        const node = h.component();
        return h.f.expand(h.f.render(node.type, {
          ...node.props,
          authStatus: 'authenticated',
          workspace: { workspaceId: 'ws', title: 'Lab' },
          inspection: { kind: 'existing', codex: 'registered' },
          query: async () => diag,
        }), ['EnvironmentHealthList']);
      };
      await h.f.find(renderPanel(), (node) => node.type === 'button' && text(node) === runLabel).props.onClick();
      const tree = renderPanel();
      const accountRow = h.f.find(tree, (node) => node.props?.['data-check'] === 'account');
      assert.equal(accountRow.props['data-status'], 'warn');
      assert.match(text(accountRow), expectedPill);
      assert.ok(h.f.find(accountRow, (node) => node.type === 'button' && text(node) === (language === 'zh' ? '前往账号设置' : 'Account settings')));
      const items = findAll(tree, (node) => node.props?.className === 'pg-health-item');
      assert.equal(items.filter((node) => node.props['data-status'] === 'pass').length, 3);
      await h.f.find(tree, (node) => node.type === 'button' && text(node) === copyLabel).props.onClick();
      assert.ok(copied.split('\n').includes(expectedDrift), copied);
      assert.ok(copied.split('\n').includes(expectedAuth), copied);
    });
  }
});

test('[B15] rendered DiagnosticsPanel and copied diagnostic report use the exact same unified auth status', async (t) => {
  const cases = [
    {
      name: 'diagnostics rejected overrides stale authenticated prop',
      propAuthStatus: 'authenticated',
      propAuthReason: '',
      diagAuth: { authenticated: false, reason: 'rejected' },
      expectedStatus: 'fail',
      expectedRendered: /凭据失效/,
      expectedCopied: '登录状态：凭据失效',
    },
    {
      name: 'diagnostics unavailable overrides stale authenticated prop',
      propAuthStatus: 'authenticated',
      propAuthReason: '',
      diagAuth: { authenticated: false, reason: 'unavailable' },
      expectedStatus: 'warn',
      expectedRendered: /检测失败/,
      expectedCopied: '登录状态：检测失败',
    },
    {
      name: 'diagnostics authenticated overrides stale unauthenticated prop',
      propAuthStatus: 'unauthenticated',
      propAuthReason: '',
      diagAuth: { authenticated: true },
      diagDrift: { status: 'aligned' },
      expectedStatus: 'pass',
      expectedRendered: /已就绪/,
      expectedCopied: '登录状态：已登录',
    },
    {
      name: 'authReason rejected normalizes unauthenticated prop without live diagnostics',
      propAuthStatus: 'unauthenticated',
      propAuthReason: 'rejected',
      diagAuth: null,
      expectedStatus: 'fail',
      expectedRendered: /凭据失效/,
      expectedCopied: '登录状态：凭据失效',
    },
    {
      name: 'checking prop takes precedence over stale diagnostics auth',
      propAuthStatus: 'checking',
      propAuthReason: '',
      diagAuth: { authenticated: false, reason: 'rejected' },
      expectedStatus: 'checking',
      expectedRendered: /检测中/,
      expectedCopied: '登录状态：检测中',
    },
    {
      name: 'unknown authStatus renders Unverified and copies Unverified without claiming Signed out or Not provided',
      propAuthStatus: 'unknown',
      propAuthReason: '',
      diagAuth: null,
      expectedStatus: 'optional',
      expectedRendered: /未核实/,
      expectedCopied: '登录状态：未核实',
    },
    {
      name: 'error authStatus normalizes to Check failed in both rendered panel and copied report',
      propAuthStatus: 'error',
      propAuthReason: '',
      diagAuth: null,
      expectedStatus: 'warn',
      expectedRendered: /检测失败/,
      expectedCopied: '登录状态：检测失败',
    },
    {
      name: 'diagnostics auth with error reason normalizes to Check failed in both rendered panel and copied report',
      propAuthStatus: 'authenticated',
      propAuthReason: '',
      diagAuth: { authenticated: false, reason: 'error' },
      expectedStatus: 'warn',
      expectedRendered: /检测失败/,
      expectedCopied: '登录状态：检测失败',
    },
    {
      name: 'diagnostics auth with unrecognized reason normalizes to Unverified in both rendered panel and copied report',
      propAuthStatus: 'authenticated',
      propAuthReason: '',
      diagAuth: { authenticated: false, reason: 'unknown' },
      expectedStatus: 'optional',
      expectedRendered: /未核实/,
      expectedCopied: '登录状态：未核实',
    },
  ];

  for (const tc of cases) {
    await t.test(tc.name, async (t) => {
      let copied;
      const h = await diagnosticsFixture(t, { clipboard: { writeText: (value) => { copied = value; } } });
      const renderPanel = () => {
        const node = h.component();
        return h.f.expand(h.f.render(node.type, {
          ...node.props,
          authStatus: tc.propAuthStatus,
          authReason: tc.propAuthReason,
          ...(tc.diagAuth ? {
            diagnosticsResult: {
              hostVersion: '0.2.2-rc.5',
              hostCompatible: true,
              hostMinimum: '>=0.2.1-rc.5',
              cliVersion: '0.1.61',
              cliStatus: 'runnable',
              hasDrift: true,
              credentialDrift: tc.diagDrift ?? null,
              auth: tc.diagAuth,
              revision: 1,
            },
          } : {}),
        }), ['EnvironmentHealthList']);
      };
      const tree = renderPanel();
      const accountRow = h.f.find(tree, (node) => node.props?.['data-check'] === 'account');
      assert.equal(accountRow.props['data-status'], tc.expectedStatus);
      assert.match(text(accountRow), tc.expectedRendered);
      await h.f.find(tree, (node) => node.type === 'button' && text(node) === '复制诊断信息').props.onClick();
      assert.ok(copied.split('\n').includes(tc.expectedCopied), `expected ${tc.expectedCopied} in:\n${copied}`);
    });
  }
});

test('[B13] absent credentialDrift only passes when CLI is confirmed not_found, never when CLI is runnable or unchecked', async (t) => {
  for (const [name, cliPatch, expectedStatus, expectedText] of [
    ['runnable CLI with omitted drift warns as unverified', { cliVersion: '0.1.61', cliStatus: 'runnable' }, 'warn', /未核实/],
    ['unchecked CLI with omitted drift stays optional unverified', {}, 'optional', /未核实/],
    ['not_found CLI with omitted drift passes as intentionally non-applicable', { cliVersion: 'not_found', cliStatus: 'not_found' }, 'pass', /已就绪/],
  ]) {
    await t.test(name, async (t) => {
      const h = await diagnosticsFixture(t);
      const node = h.component();
      const tree = h.f.expand(h.f.render(node.type, {
        ...node.props,
        authStatus: 'authenticated',
        workspace: { workspaceId: 'ws', title: 'Lab' },
        inspection: { kind: 'existing', codex: 'registered' },
        diagnosticsResult: {
          hostVersion: '0.2.2-rc.5',
          hostCompatible: true,
          hostMinimum: '>=0.2.1-rc.5',
          hasDrift: true,
          credentialDrift: null,
          auth: { authenticated: true },
          revision: 1,
          ...cliPatch,
        },
      }), ['EnvironmentHealthList']);
      const accountRow = h.f.find(tree, (item) => item.props?.['data-check'] === 'account');
      assert.equal(accountRow.props['data-status'], expectedStatus);
      assert.match(text(accountRow), expectedText);
    });
  }
});

test('[R04] shared HealthCheckActions renders unified list actions with bilingual copy and accessibility attributes', async (t) => {
  const clicked = [];
  const h = await diagnosticsFixture(t, {
    language: 'en',
    clipboard: { writeText: async () => { throw new Error('denied'); } },
  });
  const renderPanel = (overrides = {}) => {
    const node = h.component();
    return h.f.expand(h.f.render(node.type, {
      ...node.props,
      authStatus: 'unauthenticated',
      workspace: null,
      cliResult: { status: 'failed' },
      diagnosticsResult: {
        hostVersion: '0.1.9',
        hostCompatible: false,
        hostMinimum: '>=0.2.1-rc.5',
        cliVersion: 'unknown',
        cliStatus: 'failed',
        hasDrift: true,
        credentialDrift: null,
        revision: 1,
      },
      onOpenUpdates: () => clicked.push('updates'),
      onSelectWorkspace: () => clicked.push('workspace'),
      onOpenAccount: () => clicked.push('account'),
      checkCli: () => clicked.push('check_cli'),
      ...overrides,
    }), ['EnvironmentHealthList']);
  };

  const tree = renderPanel();
  const hostItem = h.f.find(tree, (n) => n.props?.['data-check'] === 'host');
  const subagentItem = h.f.find(tree, (n) => n.props?.['data-check'] === 'subagent');
  const cliItem = h.f.find(tree, (n) => n.props?.['data-check'] === 'cli');
  const accountItem = h.f.find(tree, (n) => n.props?.['data-check'] === 'account');

  const updatesBtn = h.f.find(hostItem, (n) => n.type === 'button' && text(n) === 'View version');
  const workspaceBtn = h.f.find(subagentItem, (n) => n.type === 'button' && text(n) === 'Choose workspace');
  const cliRecheckBtn = h.f.find(cliItem, (n) => n.type === 'button' && text(n) === 'Re-check');
  const cliCopyBtn = h.f.find(cliItem, (n) => n.type === 'button' && text(n) === 'Copy install command');
  const cliGuideLink = h.f.find(cliItem, (n) => n.type === 'a' && text(n) === 'Install guide');
  const signInBtn = h.f.find(accountItem, (n) => n.type === 'button' && text(n) === 'Sign in');

  for (const btn of [updatesBtn, workspaceBtn, cliRecheckBtn, cliCopyBtn, signInBtn]) {
    assert.ok(btn);
    assert.equal(btn.props.type, 'button');
  }
  assert.equal(cliGuideLink.props.rel, 'noopener noreferrer');
  assert.equal(cliGuideLink.props.target, '_blank');

  updatesBtn.props.onClick();
  workspaceBtn.props.onClick();
  signInBtn.props.onClick();
  await cliCopyBtn.props.onClick();
  assert.deepEqual(clicked, ['updates', 'workspace', 'account']);

  const afterFallback = renderPanel();
  const fallback = h.f.find(afterFallback, (n) => n.type === 'code' && n.props.className === 'pg-health-copy-fallback');
  assert.ok(fallback);
  assert.equal(fallback.props.role, 'status');
  assert.equal(text(fallback), 'curl -fsSL https://play.bohrium.com/install.sh | bash');

  // Update guide action renders when CLI has an advisory update.
  const updateTree = renderPanel({
    cliResult: { status: 'runnable', version: '0.1.40' },
    cliUpdate: { current: '0.1.40', latest: '0.1.62' },
    diagnosticsResult: {
      hostVersion: '0.2.2-rc.5',
      hostCompatible: true,
      hostMinimum: '>=0.2.1-rc.5',
      cliVersion: '0.1.40',
      cliStatus: 'runnable',
      hasDrift: true,
      credentialDrift: null,
      revision: 2,
    },
  });
  const updateGuide = h.f.find(updateTree, (n) => n.type === 'a' && text(n) === 'Update guide');
  assert.ok(updateGuide);
  assert.equal(updateGuide.props.rel, 'noopener noreferrer');
});
