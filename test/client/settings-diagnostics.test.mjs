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

test('[review-139] diagnostics include a rejected token preview using fixed text', async (t) => {
  const token = 'pg_synthetic_preview_fixture_only';
  const privatePath = '/home/fixture/private-preview.txt';
  let copied;
  const h = await diagnosticsFixture(t, { clipboard: { writeText: (value) => { copied = value; } } });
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
  await form.props.onSubmit({ preventDefault() {} });
  assert.match(text(auth()), /Playground 拒绝了新令牌/);
  auth();
  await h.copy();
  assert.match(copied, /最近错误：\n- .*登录检测 · 凭据被拒绝/);
  assert.equal(h.store.recent().length, 1);
  assert.equal(copied.includes(token), false);
  assert.equal(copied.includes(privatePath), false);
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

test('[settings-diagnostics] announces clipboard success and renders the same read-only text on failure', async (t) => {
  let copied, fail;
  const h = await diagnosticsFixture(t, { clipboard: { async writeText(value) {
    copied = value;
    if (fail) throw new Error('clipboard denied');
  } } });
  const status = () => h.f.find(h.panel(), (node) => node.props?.role === 'status' && text(node) === '已复制诊断信息');
  await h.copy();
  assert.equal(text(status()), '已复制诊断信息');
  fail = true;
  await h.copy();
  const manual = h.f.find(h.panel(), (node) => node.type === 'textarea');
  assert.equal(manual.props.readOnly, true);
  assert.equal(manual.props.value, copied);
  assert.doesNotMatch(text(status()), /已复制诊断信息/);
});

test('[settings-diagnostics] ignores the previous copy and completion after unmount', async (t) => {
  const first = deferred(), last = deferred();
  const pending = [first.promise, Promise.resolve(), last.promise];
  const h = await diagnosticsFixture(t, { clipboard: { writeText: () => pending.shift() } });
  const previous = h.copy();
  await h.copy();
  first.reject(new Error('late'));
  await previous;
  assert.match(text(h.panel()), /已复制诊断信息/);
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
  // Initial render shows all 4 health items with zero background polling; unverified host is NOT a pass.
  const initialTree = renderWithQuery();
  assert.equal(findAll(initialTree, (node) => node.props?.className === 'pg-health-item').length, 4);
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
  await h.f.find(renderWithQuery(), (node) => node.type === 'button' && text(node) === '检测环境').props.onClick();
  const missingCli = renderWithQuery();
  const cliItem = h.f.find(missingCli, (node) => node.props?.['data-check'] === 'cli');
  assert.equal(cliItem.props['data-status'], 'optional');
  assert.match(text(cliItem), /未检测到本机 CLI/);
  await h.f.find(cliItem, (node) => node.type === 'button' && text(node) === '复制安装命令').props.onClick();
  assert.equal(copied, 'curl -fsSL https://play.bohrium.com/install.sh | bash');
  assert.equal(copied.includes('@paper2arm/playground-cli'), false);

  // Explicitly incompatible host marks host check as fail and reflects incompatibility in copied diagnostics.
  diagReply = { ok: true, hostVersion: '0.1.9', hostCompatible: false, hostMinimum: '>=0.2.1-rc.5', cliVersion: 'not_found', cliStatus: 'not_found' };
  await h.f.find(renderWithQuery(), (node) => node.type === 'button' && text(node) === '检测环境').props.onClick();
  const badHost = renderWithQuery();
  assert.equal(h.f.find(badHost, (node) => node.props?.['data-check'] === 'host').props['data-status'], 'fail');
  await h.f.find(badHost, (node) => node.type === 'button' && text(node) === '复制诊断信息').props.onClick();
  assert.ok(copied.split('\n').includes('DSH 版本：0.1.9（不兼容，要求 >=0.2.1-rc.5）'));

  // Unverified hostCompatible: null with a known old version MUST stay optional/unverified, never pass or "Meets minimum".
  diagReply = { ok: true, hostVersion: '0.1.9', hostCompatible: null, hostMinimum: '>=0.2.1-rc.5', cliVersion: '0.1.48', cliStatus: 'runnable' };
  await h.f.find(renderWithQuery(), (node) => node.type === 'button' && text(node) === '检测环境').props.onClick();
  const unverifiedOld = renderWithQuery();
  const unverifiedHostItem = h.f.find(unverifiedOld, (node) => node.props?.['data-check'] === 'host');
  assert.equal(unverifiedHostItem.props['data-status'], 'optional');
  assert.match(text(unverifiedHostItem), /未核实/);
  assert.match(text(unverifiedHostItem), /0\.1\.9/);
  assert.doesNotMatch(text(unverifiedHostItem), /已满足最低要求/);
  await h.f.find(unverifiedOld, (node) => node.type === 'button' && text(node) === '复制诊断信息').props.onClick();
  assert.ok(copied.split('\n').includes('DSH 版本：0.1.9（未核实，最低要求 >=0.2.1-rc.5）'));

  // A failed diagnostics query preserves previously detected prop-supplied credentialDrift instead of hiding it.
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
  assert.match(text(renderPreserved()), /无法运行本机 Playground CLI/);
  assert.match(text(renderPreserved()), /账号不一致/);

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
