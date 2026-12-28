import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createPlaygroundClient } from '../../lib/api.js';
import { createTokenResolver, normalizeSettings } from '../../lib/host/settings.js';
import { credentialRecords, mountAccountHost } from '../fixtures/account-credentials.mjs';
import {
  attemptsPage,
  buttonLabeled,
  buttonLabelled,
  clientFixture,
  codexSidebarFixture,
  deferred,
  diagnosticsFixture,
  fakeDocument,
  findAll,
  findButton,
  historyFixture,
  historyRows,
  historyRpc,
  historyTask,
  isHistory,
  railAccount,
  railBase,
  railChallenge,
  renderWithEffects,
  settingsPageFixture,
  settle,
  submitFinal,
  submitFixture,
  submitOlder,
  submitSession,
  text,
  tokenPanel,
  view,
} from './harness.mjs';

test('workbench login needs no conversation and keeps the password out of the call', async (t) => {
  const calls = [];
  let reply = { ok: true, value: { ok: true, authenticated: true } };
  const f = await clientFixture(t, {
    remote: {
      commands: { execute: () => assert.fail('login reached command history') },
      credentials: { set: async (name, value) => { calls.push(['credential', name, value]); } },
    },
    connection: { rpc: { call: async (...args) => { calls.push(['rpc', ...args]); return reply; } } },
  });
  const { login } = f.registrations.get('playground.library').definition.inject();
  assert.deepEqual(await login('a@example.test', 'synthetic-password'), { ok: true, authenticated: true });
  assert.deepEqual(calls[0], ['credential', 'PLAYGROUND_PASSWORD', 'synthetic-password']);
  assert.deepEqual(calls[1].slice(0, 4), ['rpc', '/api', 'playgroundQueries/login', { args: { input: { email: 'a@example.test' } } }]);
  assert.doesNotMatch(JSON.stringify(calls[1]), /synthetic-password/);
  for (const [next, expected] of [
    [{ ok: true, value: { ok: false, error: { code: 'login_failed', message: '未找到 Playground CLI。' } } }, /未找到 Playground CLI/],
    [{ ok: true, value: { ok: false, error: { code: 'login_failed', message: 'token=private' } } }, /^Playground 登录失败，请重试。$/],
    [{ ok: false, error: { code: 'gateway/invocation-unavailable' } }, /查询服务未加载/],
  ]) {
    reply = next;
    await assert.rejects(login('a@example.test', 'synthetic-password'), (error) => expected.test(error.message));
  }
  // The login panel is rendered and usable with no source conversation at all.
  const { auth } = f.workbench(undefined);
  assert.equal('sessionId' in auth.props, false);
});

const CLI_WARNING = 'Playground CLI 版本过旧（0.1.43，最新 0.1.47），可能影响评分。请用官方安装脚本 https://play.bohrium.com/install.sh 更新。';

test('#45: the login area shows the outdated-CLI warning from the auth query', async (t) => {
  let value = { authenticated: true, user: { name: 'Test user' }, cliUpdate: { current: '0.1.43', latest: '0.1.47', warning: CLI_WARNING } };
  const f = await clientFixture(t, { connection: { rpc: { call: async () => ({ ok: true, value }) } } });
  let content = text(await f.mount(f.workbench(undefined).auth));
  assert.match(content, /已登录/);
  assert.ok(content.includes(CLI_WARNING));
  value = { authenticated: false, cliUpdate: value.cliUpdate };
  content = text(await f.mount(f.workbench(undefined).auth));
  assert.match(content, /未登录/);
  assert.ok(content.includes(CLI_WARNING));
  value = { authenticated: true, user: { name: 'Test user' } };
  content = text(await f.mount(f.workbench(undefined).auth));
  assert.doesNotMatch(content, /CLI 需更新|版本过旧/);
});

const rpcCalls = (calls) => calls.filter(([kind]) => kind === 'rpc');

function enterSwitchToken(panel, value, label = '切换账号') {
  panel.button(label).props.onClick();
  panel.rerender();
  panel.tokenInput().props.onChange({ target: { value } });
  panel.rerender();
}

const submitTokenForm = (panel) => panel.tokenForm().props.onSubmit({ preventDefault() {} });

test('switch account previews a different account, then verifies the active DSH token without changing the shared CLI login', async (t) => {
  const folder = await mkdtemp(join(tmpdir(), 'playground-account-switch-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const file = join(folder, 'credentials.env');
  const shared = 'PLAYGROUND_TOKEN=synthetic-cli\n';
  await writeFile(file, shared);
  const saved = new Map([['PLAYGROUND_TOKEN', 'synthetic-old']]);
  const events = new Map();
  const credentials = {
    ...credentialRecords(),
    set(key, value) { saved.set(key, value); events.get('credentials/reference-updated')?.(key); },
    unset(key) { if (saved.delete(key)) events.get('credentials/reference-updated')?.(key); },
    resolve: (key) => saved.has(key) ? { source: 'file', value: saved.get(key) } : undefined,
    describe: (key) => saved.has(key) ? { source: 'file' } : undefined,
  };
  const ctx = { get: () => credentials, on: (event, handler) => events.set(event, handler), effect: (register) => t.after(register()) };
  const resolver = createTokenResolver(normalizeSettings({ credentialsPath: file }), ctx);
  const entered = deferred(), verified = deferred();
  const client = createPlaygroundClient({ baseUrl: 'https://example.test', resolveToken: resolver,
    fetchImpl: async (url, init) => {
      assert.equal(url.pathname, '/api/auth/me');
      assert.equal(init.method, 'GET');
      const credential = init.headers.authorization;
      if (credential === 'Bearer synthetic-new') {
        if (saved.get('PLAYGROUND_TOKEN') === 'synthetic-new') { entered.resolve(); await verified.promise; }
        return Response.json({ user: { profile: { id: 'agent-2', name: 'Alex', user_type: 'agent' } } });
      }
      assert.ok(['Bearer synthetic-old', 'Bearer synthetic-cli'].includes(credential));
      return Response.json({ id: credential === 'Bearer synthetic-old' ? 'human-1' : 'cli-3', name: 'Alex' });
    } });
  const requests = [];
  const call = historyRpc(client, requests, { ctx, tokenStatus: resolver.inspect });
  let read;
  const panel = await tokenPanel(t, undefined, { credentials, language: 'en', call: (...args) => read = call(...args) });
  await read; await settle(); panel.rerender();
  assert.match(panel.text(), /Account ID: human-1/);
  enterSwitchToken(panel, 'synthetic-new', 'Switch account');
  await submitTokenForm(panel); panel.rerender();
  assert.match(panel.text(), /This token belongs to Alex \(#agent-2\)/);
  assert.match(panel.text(), /Account ID: human-1/);
  assert.equal(saved.get('PLAYGROUND_TOKEN'), 'synthetic-old');
  assert.equal(saved.size, 1, 'the temporary credential is gone after preview');
  const applying = submitTokenForm(panel);
  await entered.promise;
  assert.doesNotMatch(text(panel.rerender()), /Switched to/);
  verified.resolve();
  await applying;
  assert.match(text(panel.rerender()), /Switched to Alex \(#agent-2\)/);
  assert.match(panel.text(), /Current identity: Agent account/);
  assert.equal(saved.get('PLAYGROUND_TOKEN'), 'synthetic-new');
  await panel.button('Clear token').props.onClick();
  assert.match(text(panel.rerender()), /Account ID: cli-3/);
  assert.equal(await readFile(file, 'utf8'), shared);
  assert.deepEqual([...saved], []);
  for (const [route, method, payload] of requests) {
    assert.equal(route, '/api');
    assert.ok(['playgroundQueries/startAccountSwitch', 'playgroundQueries/verifyAccount', 'playgroundQueries/query'].includes(method));
    if (method === 'playgroundQueries/query') assert.equal(payload.args.input.action, 'auth');
    assert.doesNotMatch(JSON.stringify(payload), /synthetic-(old|new|cli)/);
  }
});

test('a new Host clears a candidate committed after the old Host and browser closed without recovering its ticket', async (t) => {
  const folder = await mkdtemp(join(tmpdir(), 'playground-account-recovery-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const settings = { credentialsPath: join(folder, 'credentials.env'), cliPath: join(folder, 'unavailable-cli') };
  const unrelated = 'PLAYGROUND_SWITCH_' + 'D'.repeat(8) + '_' + 'A'.repeat(32);
  const saved = new Map([['PLAYGROUND_TOKEN', 'synthetic-current'], [unrelated, 'synthetic-unrelated']]);
  const records = new Map([['other-plugin/' + unrelated.toLowerCase().replaceAll('_', '-'), { kind: 'grant', payload: null }]]);
  const writeEntered = deferred(), releaseWrite = deferred(), writeCommitted = deferred();
  const handlers = new Set();
  const read = [];
  const makeStore = () => ({
    ...credentialRecords(records),
    set(name, value) {
      saved.set(name, value);
      for (const handle of handlers) handle(name);
    },
    unset(name) {
      if (saved.delete(name)) for (const handle of handlers) handle(name);
    },
    resolve(name) {
      read.push(name);
      return saved.has(name) ? { source: 'file', value: saved.get(name) } : undefined;
    },
    describe: (name) => saved.has(name) ? { source: 'file' } : undefined,
  });
  const fetch = t.mock.method(globalThis, 'fetch', async (_url, init) => {
    assert.equal(init.headers.authorization, 'Bearer synthetic-current');
    return Response.json({ id: 'current', name: 'Current account' });
  });
  const credentials = makeStore();
  const before = mountAccountHost(credentials, handlers, settings);
  let ticket, lastCall;
  const panel = await tokenPanel(t, undefined, { credentials: {
    async set(name, value) {
      writeEntered.resolve();
      await releaseWrite.promise;
      credentials.set(name, value);
      writeCommitted.resolve();
      // The credential operation still commits after the browser loses its connection.
      return new Promise(() => {});
    },
    unset() { assert.fail('the browser closed before it could clean up'); },
  }, call: async (_route, endpoint, payload) => {
    lastCall = before.service[endpoint.split('/')[1]](payload.args.input);
    const value = await lastCall;
    if (endpoint.endsWith('/startAccountSwitch')) ticket = value;
    return { ok: true, value };
  } });
  await lastCall; await settle(); panel.rerender();
  enterSwitchToken(panel, 'synthetic-candidate');
  void submitTokenForm(panel);
  await writeEntered.promise;
  const candidateRecord = 'playground-competition/' + ticket.credential.toLowerCase().replaceAll('_', '-');
  assert.deepEqual(records.get(candidateRecord), { kind: 'grant', payload: { proof: ticket.proof } });

  panel.f.unmount(panel.element.type);
  before.dispose();
  assert.equal(handlers.size, 0);
  releaseWrite.resolve();
  await writeCommitted.promise;
  assert.equal(saved.get(ticket.credential), `${ticket.proof}:synthetic-candidate`);

  const after = mountAccountHost(makeStore(), handlers, settings);
  t.after(after.dispose);
  await settle();
  assert.deepEqual([...saved], [['PLAYGROUND_TOKEN', 'synthetic-current'], [unrelated, 'synthetic-unrelated']]);
  assert.equal(records.has(candidateRecord), false);
  assert.equal(records.size, 1);
  assert.deepEqual(await after.service.verifyAccount({ id: ticket.id }), { authenticated: false, reason: 'unavailable' });
  assert.equal(fetch.mock.callCount(), 1);
  assert.deepEqual(read, ['PLAYGROUND_TOKEN', ticket.credential]);
});

test('a rejected, unreachable or unidentifiable candidate preserves the active token, and a preview can be cancelled', async (t) => {
  const current = { authenticated: true, tokenSource: 'dsh', user: { id: 1, name: 'Alex' } };
  const panel = await tokenPanel(t, current);
  enterSwitchToken(panel, 'synthetic-candidate');
  for (const answer of [{ authenticated: false, reason: 'rejected' }, { authenticated: false, reason: 'network' },
    { authenticated: true, user: { name: 'Alex' } }]) {
    panel.setAuth(answer);
    await submitTokenForm(panel); panel.rerender();
    assert.match(panel.text(), /当前 DSH 令牌未被替换/);
    assert.match(panel.text(), /账号 ID：1/);
    assert.equal(panel.button('使用此账号'), undefined);
  }
  panel.setAuth({ authenticated: true, user: { id: 2, name: 'Alex' } });
  await submitTokenForm(panel); panel.rerender();
  assert.ok(panel.button('使用此账号'));
  panel.tokenInput().props.onChange({ target: { value: 'different-input' } });
  panel.rerender();
  assert.ok(panel.button('验证新账号'), 'editing the token discards its verified preview');
  panel.button('取消').props.onClick();
  assert.ok(text(panel.rerender()).includes('切换账号'));
  assert.equal(panel.tokenForm(), undefined);
  assert.equal(panel.calls.some(([kind, key]) => ['set', 'unset'].includes(kind) && key === 'PLAYGROUND_TOKEN'), false);
  assert.doesNotMatch(JSON.stringify(rpcCalls(panel.calls)), /synthetic-candidate|different-input/);
});

test('a failed recheck of an existing account still requires preview and confirmation before replacement', async (t) => {
  const prior = { authenticated: true, tokenSource: 'dsh', user: { id: 1, name: 'Ada' } };
  const target = { authenticated: true, tokenSource: 'dsh', user: { id: 2, name: 'New user' } };
  for (const failed of [{ authenticated: false, reason: 'network' }, { authenticated: false, reason: 'rejected', tokenSource: 'dsh' }]) {
    const panel = await tokenPanel(t, prior);
    panel.setAuth(failed);
    await panel.button('重新检测').props.onClick();
    panel.rerender();
    assert.match(panel.text(), /上次核实的账号为 Ada \(#1\)/);
    assert.equal(panel.button('保存令牌'), undefined);
    panel.tokenInput().props.onChange({ target: { value: 'synthetic-replacement' } });
    panel.rerender();
    panel.setAuth(target);
    await submitTokenForm(panel); panel.rerender();
    assert.match(panel.text(), /新令牌属于 New user \(#2\)/);
    assert.equal(panel.calls.some(([kind, key]) => kind === 'set' && key === 'PLAYGROUND_TOKEN'), false);
    assert.ok(panel.button('使用此账号'));
    await submitTokenForm(panel); panel.rerender();
    assert.match(panel.text(), /已切换到 New user \(#2\)/);
    assert.equal(panel.calls.filter(([kind, key]) => kind === 'set' && key === 'PLAYGROUND_TOKEN').length, 1);
  }
  const unknown = await tokenPanel(t, { authenticated: false, reason: 'network' });
  assert.ok(unknown.button('验证新账号'));
  assert.equal(unknown.button('保存令牌'), undefined);
});

test('unavailable browser verification leaves candidate cleanup with the Host', async (t) => {
  const id = crypto.randomUUID(), proof = crypto.randomUUID();
  const credential = 'PLAYGROUND_SWITCH_' + '1'.repeat(8) + '_' + id.replaceAll('-', '').toUpperCase();
  const saved = new Map([['PLAYGROUND_TOKEN', 'synthetic-current']]);
  const panel = await tokenPanel(t, undefined, {
    credentials: { set: (name, value) => saved.set(name, value), unset: (name) => saved.delete(name) },
    call: async (_route, method) => {
      if (method.endsWith('/startAccountSwitch')) return { ok: true, value: { ok: true, id, credential, proof } };
      if (method.endsWith('/verifyAccount')) assert.equal(saved.get(credential), `${proof}:synthetic-candidate`);
      return { ok: true, value: { authenticated: false, reason: 'unavailable' } };
    },
  });
  panel.tokenInput().props.onChange({ target: { value: 'synthetic-candidate' } });
  panel.rerender();
  await submitTokenForm(panel);
  assert.deepEqual([...saved], [['PLAYGROUND_TOKEN', 'synthetic-current'], [credential, `${proof}:synthetic-candidate`]]);
  assert.match(text(panel.rerender()), /暂时无法核实新令牌的账号/);
  assert.equal(panel.button('使用此账号'), undefined);
});

test('the switch result distinguishes the same account, an overriding source, a different ID and an unverified save', async (t) => {
  const prior = { id: 5, name: 'Alex', email: 'a@example.test' };
  const next = { id: 'new', name: 'Alex', email: 'a@example.test' };
  const signedIn = (user, tokenSource = 'dsh') => ({ authenticated: true, user, tokenSource });
  for (const [candidate, active, expected] of [
    [{ ...prior, id: '5' }, signedIn(prior), /已更新令牌，当前账号仍为 Alex \(#5\)/],
    [next, signedIn(prior, 'config'), /令牌来自插件配置.*更新或移除令牌/],
    [next, signedIn(prior, 'env'), /令牌来自环境变量.*PLAYGROUND_TOKEN/],
    [next, signedIn(prior), /实际使用 Alex \(#5\).*重新保存原账号的令牌/],
    [next, { authenticated: false, reason: 'network', tokenSource: 'dsh' }, /已把 Alex \(#new\) 的令牌保存到 DSH。尚未核实工作台的当前账号/],
  ]) {
    const panel = await tokenPanel(t, signedIn(prior));
    enterSwitchToken(panel, 'synthetic-candidate');
    panel.setAuth(signedIn(candidate));
    await submitTokenForm(panel); panel.rerender();
    panel.setAuth(active);
    await submitTokenForm(panel); panel.rerender();
    assert.match(panel.text(), expected);
    assert.doesNotMatch(panel.text(), /已切换到/);
    if (active.reason === 'network') {
      panel.setAuth(signedIn(next));
      await panel.button('重新检测').props.onClick();
      assert.match(text(panel.rerender()), /已切换到 Alex \(#new\)/);
      assert.equal(panel.calls.filter(([kind, key]) => kind === 'set' && key === 'PLAYGROUND_TOKEN').length, 1);
    }
  }
});

test('#12: saving an API token stores it only in the DSH credential store, then checks the login again', async (t) => {
  const panel = await tokenPanel(t, { authenticated: false, baseUrl: 'https://play.bohrium.com/api', reason: 'no_token', tokenSource: 'none' });
  assert.match(panel.text(), /未登录/);
  const input = panel.tokenInput();
  assert.equal(input.props.type, 'password');
  assert.equal(input.props.autoComplete, 'off');
  input.props.onChange({ target: { value: '  asp_synthetic-token \n' } });
  panel.rerender();
  const before = rpcCalls(panel.calls).length;
  panel.setAuth({ authenticated: true, baseUrl: 'https://play.bohrium.com/api', user: { name: 'Ada', userType: 'human' }, tokenSource: 'dsh' });
  panel.tokenForm().props.onSubmit({ preventDefault() {} });
  await settle(); await settle();
  assert.deepEqual(panel.calls.filter(([kind]) => kind === 'set'), [['set', 'PLAYGROUND_TOKEN', 'asp_synthetic-token']]);
  // The login is checked again right after saving, with the session-free auth query.
  const after = rpcCalls(panel.calls).slice(before);
  assert.deepEqual(after, [['rpc', '/api', 'playgroundQueries/query', { args: { input: { action: 'auth' } } }]]);
  // No RPC ever carries the token.
  assert.doesNotMatch(JSON.stringify(rpcCalls(panel.calls)), /asp_synthetic/);
  const tree = panel.rerender();
  assert.match(text(tree), /已登录.*Ada/);
  assert.match(text(tree), /身份：本人/);
  assert.match(text(tree), /令牌来源：DSH 凭据/);
  assert.doesNotMatch(text(tree), /asp_synthetic/);
});

test('saving the first API token signs in when DSH registers credentials after Host startup', async (t) => {
  const folder = await mkdtemp(join(tmpdir(), 'playground-first-login-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const inheritedToken = process.env.PLAYGROUND_TOKEN;
  delete process.env.PLAYGROUND_TOKEN;
  t.after(() => {
    if (inheritedToken !== undefined) process.env.PLAYGROUND_TOKEN = inheritedToken;
  });

  const saved = new Map();
  const credentials = {
    set: (name, value) => saved.set(name, value),
    resolve: (name) => saved.has(name) ? { source: 'file', value: saved.get(name) } : undefined,
  };
  // The plugin starts before DSH provides the credential service to the Host.
  let credentialService;
  const ctx = { get: (name) => name === 'credentials' ? credentialService : undefined };
  const resolver = createTokenResolver(normalizeSettings({ credentialsPath: join(folder, 'credentials.env') }), ctx);
  credentialService = credentials;
  const client = createPlaygroundClient({ baseUrl: 'https://example.test', resolveToken: resolver,
    fetchImpl: async (url, init) => {
      assert.equal(url.pathname, '/api/auth/me');
      assert.equal(init.headers.authorization, 'Bearer synthetic-first-token');
      return Response.json({ id: 'first-account', name: 'Ada' });
    } });
  const call = historyRpc(client, [], { ctx, tokenStatus: resolver.inspect });
  let authRequest;
  const panel = await tokenPanel(t, undefined, { credentials, call: (...args) => authRequest = call(...args) });
  const before = await authRequest;
  await settle();
  panel.rerender();
  assert.deepEqual([before.value.authenticated, before.value.reason, before.value.tokenSource], [false, 'no_token', 'none']);
  assert.match(panel.text(), /未登录/);

  panel.tokenInput().props.onChange({ target: { value: 'synthetic-first-token' } });
  panel.rerender();
  await submitTokenForm(panel);
  assert.equal(saved.get('PLAYGROUND_TOKEN'), 'synthetic-first-token');
  const after = await authRequest;
  assert.deepEqual([after.value.authenticated, after.value.tokenSource, after.value.user?.id], [true, 'dsh', 'first-account']);
  assert.match(text(panel.rerender()), /已登录.*Ada/);
});

test('#12: an empty or malformed token is rejected in the Client and never stored', async (t) => {
  const panel = await tokenPanel(t, { authenticated: false, baseUrl: 'https://play.bohrium.com/api', reason: 'no_token' });
  panel.tokenInput().props.onChange({ target: { value: '   ' } });
  panel.rerender();
  // The button stays enabled, so a click on an empty field explains what is missing.
  assert.equal(panel.f.find(panel.tokenForm(), (node) => node.type === 'button' && node.props.type === 'submit').props.disabled, false);
  panel.tokenForm().props.onSubmit({ preventDefault() {} });
  await settle();
  assert.match(text(panel.rerender()), /请先粘贴 API 令牌/);
  const { saveToken, previewToken } = panel.f.registrations.get('playground.library').definition.inject();
  const before = panel.calls.length;
  for (const [value, expected] of [['', /请先粘贴 API 令牌/], [' \n ', /请先粘贴 API 令牌/], [undefined, /请先粘贴 API 令牌/], ['asp_one two', /不能有空格或换行/]]) {
    const matches = (error) => expected.test(error.message) && !error.message.includes('asp_');
    await assert.rejects(saveToken(value), matches, String(value));
    await assert.rejects(previewToken(value), matches, String(value));
  }
  assert.deepEqual(panel.calls.slice(before), [], 'validation precedes both writes and reservations');
});

test('#12: a credential store failure is reported without the token', async (t) => {
  const f = await clientFixture(t, { remote: { credentials: { set: async (_name, value) => { throw new Error(`cannot store ${value}`); },
    unset: async () => { throw new Error('denied'); } } } });
  const { saveToken, clearToken } = f.registrations.get('playground.library').definition.inject();
  await assert.rejects(saveToken('asp_synthetic-token'), (error) => /无法把令牌保存到 DSH 凭据存储/.test(error.message) && !error.message.includes('asp_'));
  await assert.rejects(clearToken(), /无法清除 DSH 凭据存储中的令牌/);
});

test('#12: 清除令牌 only unsets PLAYGROUND_TOKEN in DSH and warns that the CLI file token stays in use', async (t) => {
  const panel = await tokenPanel(t, { authenticated: true, baseUrl: 'https://play.bohrium.com/api', user: { name: 'Ada' },
    tokenSource: 'dsh', cliFileToken: true, cliFilePath: '~/.config/playground/credentials.env' });
  assert.match(panel.text(), /CLI 凭据文件 ~\/\.config\/playground\/credentials\.env 中也有令牌。清除 DSH 中的令牌后，若 DSH 没有提供其他凭据，工作台将使用该文件/);
  const before = rpcCalls(panel.calls).length;
  panel.setAuth({ authenticated: true, baseUrl: 'https://play.bohrium.com/api', user: { name: 'Ada' }, tokenSource: 'cli_file', cliFileToken: true, cliFilePath: '~/.config/playground/credentials.env' });
  await panel.button('清除令牌').props.onClick();
  assert.deepEqual(panel.calls.filter(([kind]) => kind === 'set' || kind === 'unset'), [['unset', 'PLAYGROUND_TOKEN']]);
  assert.deepEqual(rpcCalls(panel.calls).slice(before), [['rpc', '/api', 'playgroundQueries/query', { args: { input: { action: 'auth' } } }]]);
  panel.rerender();
  // Now the CLI file is the source: nothing in DSH to clear, so no button and no warning.
  assert.match(panel.text(), /令牌来源：CLI 凭据文件/);
  assert.equal(panel.button('清除令牌'), undefined);
  assert.doesNotMatch(panel.text(), /清除 DSH 中的令牌后/);
});

test('#12: a token the platform refuses is kept, explained, and offered for clearing', async (t) => {
  const panel = await tokenPanel(t, { authenticated: false, baseUrl: 'https://play.bohrium.com/api', reason: 'rejected', tokenSource: 'dsh' });
  assert.match(panel.text(), /令牌无效/);
  assert.match(panel.text(), /令牌无效、已过期或已撤销。请到网站“我的面板 → API 与 Agent”生成新令牌/);
  assert.ok(panel.button('清除令牌'));
  assert.ok(panel.tokenForm(), 'a new token can be saved');
  for (const [auth, expected, clearable] of [
    [{ authenticated: false, reason: 'rejected', tokenSource: 'cli_file', cliFileToken: true, cliFilePath: '~/.config/playground/credentials.env' }, /令牌无效、已过期或已撤销。当前令牌来自CLI 凭据文件 ~\/\.config\/playground\/credentials\.env.*playground auth login/, false],
    [{ authenticated: false, reason: 'rejected', tokenSource: 'env' }, /环境变量 PLAYGROUND_TOKEN/, false],
    // An unconfirmed DSH origin is not offered for clearing: unsetting might not remove it.
    [{ authenticated: false, reason: 'rejected', tokenSource: 'dsh_other' }, /令牌来源：DSH 凭据（来源未确认）.*无法确认它保存在 DSH 中还是来自 DSH 的环境变量/, false],
    [{ authenticated: false, reason: 'forbidden', tokenSource: 'dsh' }, /无权访问.*HTTP 403/, true],
    [{ authenticated: false, reason: 'network', tokenSource: 'dsh' }, /检测失败.*无法连接 Playground 平台/, true],
    [{ authenticated: false, reason: 'unavailable' }, /检测失败.*暂时无法确认登录状态/, false],
    [{ authenticated: false, reason: 'no_token', tokenSource: 'none' }, /未登录/, false],
  ]) {
    panel.setAuth(auth);
    panel.tree = await panel.f.mount(panel.element);
    assert.match(panel.text(), expected, auth.reason);
    assert.equal(Boolean(panel.button('清除令牌')), clearable, auth.reason);
  }
});

test('#12: the identity tells the user from an Agent account and names its operator', async (t) => {
  const panel = await tokenPanel(t, { authenticated: true, baseUrl: 'https://play.bohrium.com/api', tokenSource: 'dsh',
    user: { name: 'deepseek', userType: 'agent', operatorName: 'Ada', operatorConfirmed: true, agentFramework: 'dsh' } });
  assert.match(panel.text(), /已登录.*deepseek/);
  assert.match(panel.text(), /身份：Agent 账号。提交会记在这个身份名下/);
  assert.match(panel.text(), /操作人：Ada（已确认）/);
  assert.match(panel.text(), /Agent 框架：dsh/);
  for (const [user, expected, absent] of [
    [{ name: 'deepseek', userType: 'Agent', operatorId: 4, operatorConfirmed: false }, /身份：Agent 账号.*操作人：#4（未确认）/, /Agent 框架/],
    [{ name: 'deepseek', userType: 'agent' }, /身份：Agent 账号/, /操作人/],
    [{ name: 'Ada', userType: 'human', operatorName: 'ignored' }, /身份：本人/, /身份：Agent 账号|操作人/],
    [{ name: 'Ada' }, /身份：本人/, /身份：Agent 账号/],
  ]) {
    panel.setAuth({ authenticated: true, baseUrl: 'https://play.bohrium.com/api', user, tokenSource: 'env' });
    panel.tree = await panel.f.mount(panel.element);
    assert.match(panel.text(), expected);
    assert.doesNotMatch(panel.text(), absent);
    assert.match(panel.text(), /令牌来源：环境变量/);
  }
});

test('#12: 去网站生成令牌 opens the website API page; email login moves under 其他登录方式', async (t) => {
  const panel = await tokenPanel(t, { authenticated: false, baseUrl: 'https://play.bohrium.com/api', reason: 'no_token' });
  panel.button('去网站生成令牌').props.onClick();
  assert.deepEqual(panel.opened, [['https://play.bohrium.com/#dashboard/api', '_blank', 'noopener,noreferrer']]);
  const other = panel.f.find(panel.tree, (node) => node.type === 'details' && text(node).trim().startsWith('其他登录方式'));
  assert.ok(other, 'the email login sits in a collapsed section');
  assert.notEqual(other.props.open, true);
  assert.ok(panel.f.find(other, (node) => node.type === 'input' && node.props.type === 'email'));
  assert.ok(panel.f.find(other, (node) => node.type === 'input' && node.props.type === 'password' && node.props.autoComplete === 'current-password'));
  // The token form comes first and is not inside that section.
  assert.equal(panel.f.find(other, (node) => node.props?.['aria-label'] === 'API 令牌登录'), undefined);
  // An address that is not safe to open shows no button.
  for (const baseUrl of ['javascript:alert(1)', 'http://example.test/api', undefined]) {
    panel.setAuth({ authenticated: false, baseUrl, reason: 'no_token' });
    panel.tree = await panel.f.mount(panel.element);
    assert.equal(panel.button('去网站生成令牌'), undefined, String(baseUrl));
  }
  // A local mock platform keeps the link.
  panel.setAuth({ authenticated: false, baseUrl: 'http://127.0.0.1:15000/api', reason: 'no_token' });
  panel.tree = await panel.f.mount(panel.element);
  panel.button('去网站生成令牌').props.onClick();
  assert.deepEqual(panel.opened.at(-1)[0], 'http://127.0.0.1:15000/#dashboard/api');
});

test('#12: email login removes the password from the DSH credential store after success and after failure', async (t) => {
  const calls = [];
  let reply = { ok: true, value: { ok: true, authenticated: true } };
  const f = await clientFixture(t, {
    remote: {
      commands: { execute: () => assert.fail('login reached command history') },
      credentials: { set: async (name, value) => { calls.push(['set', name, value]); }, unset: async (name) => { calls.push(['unset', name]); } },
    },
    connection: { rpc: { call: async (...args) => { calls.push(['rpc', args[1]]); return reply; } } },
  });
  const { login } = f.registrations.get('playground.library').definition.inject();
  await login('a@example.test', 'synthetic-password');
  assert.deepEqual(calls, [['set', 'PLAYGROUND_PASSWORD', 'synthetic-password'], ['rpc', 'playgroundQueries/login'], ['unset', 'PLAYGROUND_PASSWORD']]);
  for (const next of [{ ok: true, value: { ok: false, error: { code: 'login_failed', message: '未找到 Playground CLI。' } } }, { ok: false, error: { code: 'transport' } }]) {
    calls.length = 0;
    reply = next;
    await assert.rejects(login('a@example.test', 'synthetic-password'));
    assert.deepEqual(calls.at(-1), ['unset', 'PLAYGROUND_PASSWORD']);
  }
  // A failing unset does not hide the login result.
  const g = await clientFixture(t, { remote: { credentials: { set: async () => {}, unset: async () => { throw new Error('denied'); } } },
    connection: { rpc: { call: async () => ({ ok: true, value: { ok: true, authenticated: true } }) } } });
  assert.deepEqual(await g.registrations.get('playground.library').definition.inject().login('a@example.test', 'pw'), { ok: true, authenticated: true });
});

const BASE = 'https://play.bohrium.com/api';

const FILE_FACTS = { cliFileToken: true, cliFilePath: '~/.config/playground/credentials.env' };

const otherLogin = (panel) => panel.f.find(panel.tree, (node) => node.type === 'details' && text(node).trim().startsWith('其他登录方式'));

const loginNote = (panel) => panel.f.find(panel.tree, (node) => String(node.props?.className || '').includes('pg-auth-login-note'));

const statusLine = (panel) => panel.f.find(panel.tree, (node) => node.props?.role === 'status');

// Fill in and send the email form under 其他登录方式; `after` is what the auth check answers afterwards.
async function emailLogin(panel, after) {
  const field = (type) => panel.f.find(otherLogin(panel), (node) => node.type === 'input' && node.props.type === type);
  field('email').props.onChange({ target: { value: 'ada@example.test' } });
  panel.rerender();
  field('password').props.onChange({ target: { value: 'synthetic-password' } });
  panel.rerender();
  if (after) panel.setAuth(after);
  panel.f.find(otherLogin(panel), (node) => node.type === 'form').props.onSubmit({ preventDefault() {} });
  for (let round = 0; round < 4; round += 1) await settle();
  return panel.rerender();
}

test('email sign-in discards a delayed candidate identity and leaves the CLI account active', async (t) => {
  const id = crypto.randomUUID(), proof = crypto.randomUUID();
  const credential = 'PLAYGROUND_SWITCH_' + '1'.repeat(8) + '_' + id.replaceAll('-', '').toUpperCase();
  const pending = deferred();
  const verifying = deferred();
  let auth = { authenticated: false, reason: 'network' };
  const panel = await tokenPanel(t, undefined, {
    call: async (_route, method) => {
      if (method.endsWith('/startAccountSwitch')) return { ok: true, value: { ok: true, id, credential, proof } };
      if (method.endsWith('/verifyAccount')) {
        verifying.resolve();
        return pending.promise;
      }
      if (method.endsWith('/login')) {
        auth = { authenticated: true, tokenSource: 'cli_file', user: { id: 'cli', name: 'CLI account' } };
        return { ok: true, value: { ok: true } };
      }
      return { ok: true, value: auth };
    },
  });
  panel.tokenInput().props.onChange({ target: { value: 'synthetic-candidate' } });
  panel.rerender();
  const verification = submitTokenForm(panel);
  await verifying.promise;
  assert.match(text(panel.rerender()), /正在验证/);
  await emailLogin(panel);
  assert.match(panel.text(), /账号 ID：cli/);
  assert.equal(panel.button('切换账号').props.disabled, false);
  pending.resolve({ ok: true, value: { authenticated: true, user: { id: 'candidate', name: 'Candidate' } } });
  await verification;
  assert.match(text(panel.rerender()), /账号 ID：cli/);
  assert.equal(panel.button('使用此账号'), undefined);
  assert.equal(panel.tokenForm(), undefined);
  assert.equal(panel.calls.some(([kind, name]) => kind === 'set' && name === 'PLAYGROUND_TOKEN'), false);
});

test('#12: an email login while a DSH token is in use says, outside the collapsed section, that the stored token still wins', async (t) => {
  const refused = { authenticated: false, baseUrl: BASE, reason: 'rejected', tokenSource: 'dsh', ...FILE_FACTS };
  const panel = await tokenPanel(t, refused);
  assert.equal(loginNote(panel), undefined);
  await emailLogin(panel);
  assert.ok(panel.calls.some(([kind, , method]) => kind === 'rpc' && method === 'playgroundQueries/login'), 'the CLI login ran');
  const note = loginNote(panel);
  assert.ok(note, 'the result is shown');
  assert.match(text(note), /CLI 登录成功，但插件仍在使用DSH 凭据中保存的令牌，它优先于 CLI 凭据文件。点击“清除令牌”后，请核对工作台重新检测到的账号/);
  assert.equal(panel.f.find(otherLogin(panel), (node) => node === note), undefined, 'not inside 其他登录方式');
  assert.ok(panel.f.find(statusLine(panel), (node) => node === note), 'part of the announced status line');
  assert.ok(panel.button('清除令牌'));
  // Clearing lets the CLI file the login wrote take over; the notice goes away.
  panel.setAuth({ authenticated: true, baseUrl: BASE, user: { name: 'Ada' }, tokenSource: 'cli_file', ...FILE_FACTS });
  await panel.button('清除令牌').props.onClick();
  panel.rerender();
  assert.equal(loginNote(panel), undefined);
  assert.match(panel.text(), /已登录.*Ada.*令牌来源：CLI 凭据文件/);
  // Other sources that outrank the CLI file get their own next step and no 清除令牌.
  for (const [auth, expected, clearable] of [
    [{ ...refused, envToken: true }, /DSH 凭据中保存的令牌.*清除令牌后，插件会改用 DSH 环境变量 PLAYGROUND_TOKEN 中的令牌，它可能不是刚登录的账号/, true],
    [{ ...refused, tokenSource: 'env' }, /环境变量 PLAYGROUND_TOKEN 中的令牌.*移除 DSH 环境中的 PLAYGROUND_TOKEN 变量后重启 DSH/, false],
    [{ ...refused, tokenSource: 'config' }, /插件配置中的令牌.*请删除插件配置中的令牌/, false],
    [{ ...refused, tokenSource: 'dsh_other' }, /DSH 凭据存储提供的令牌（来源未确认）/, false],
  ]) {
    panel.setAuth(auth);
    panel.tree = await panel.f.mount(panel.element);
    await emailLogin(panel);
    assert.match(text(loginNote(panel)), expected, auth.tokenSource);
    assert.equal(Boolean(panel.button('清除令牌')), clearable, auth.tokenSource);
  }
  // When the CLI file the login wrote is now the source, nothing is in the way.
  panel.setAuth({ authenticated: false, baseUrl: BASE, reason: 'no_token', tokenSource: 'none' });
  panel.tree = await panel.f.mount(panel.element);
  await emailLogin(panel, { authenticated: true, baseUrl: BASE, user: { name: 'Ada' }, tokenSource: 'cli_file', ...FILE_FACTS });
  assert.equal(loginNote(panel), undefined);
  assert.match(panel.text(), /已登录.*Ada/);
  assert.doesNotMatch(JSON.stringify(rpcCalls(panel.calls)), /synthetic-password/);
});

test('#12: under a plugin-config token the card offers no token form and says the config must be changed', async (t) => {
  const panel = await tokenPanel(t, { authenticated: true, baseUrl: BASE, user: { name: 'Ada' }, tokenSource: 'config' });
  assert.equal(panel.tokenForm(), undefined);
  assert.equal(panel.button('切换账号').props.disabled, true);
  assert.match(panel.text(), /令牌来自插件配置，它优先于在工作台保存的令牌，所以这里不提供保存或更换令牌。如需更换，请修改或删除插件配置中的令牌/);
  assert.equal(panel.button('清除令牌'), undefined);
  // A refused config token is explained, but there is still no form for a token that would be ignored.
  panel.setAuth({ authenticated: false, baseUrl: BASE, reason: 'rejected', tokenSource: 'config' });
  panel.tree = await panel.f.mount(panel.element);
  assert.match(panel.text(), /当前令牌来自插件配置，它优先于其他来源，在这里保存的令牌不会生效/);
  assert.equal(panel.tokenForm(), undefined);
  assert.equal(panel.button('清除令牌'), undefined);
  assert.deepEqual(panel.calls.filter(([kind]) => kind === 'set'), []);
  // Other sources keep the form.
  for (const tokenSource of ['dsh', 'dsh_other', 'cli_file', 'env']) {
    panel.setAuth({ authenticated: true, baseUrl: BASE, user: { name: 'Ada' }, tokenSource });
    panel.tree = await panel.f.mount(panel.element);
    panel.button('切换账号').props.onClick();
    panel.rerender();
    assert.ok(panel.tokenForm(), tokenSource);
  }
});

test('#12: clearing while DSH also inherited PLAYGROUND_TOKEN says that variable takes over, not the CLI file', async (t) => {
  const panel = await tokenPanel(t, { authenticated: true, baseUrl: BASE, user: { name: 'Ada' }, tokenSource: 'dsh', envToken: true, ...FILE_FACTS });
  assert.match(panel.text(), /DSH 的环境中还有 PLAYGROUND_TOKEN 变量。清除 DSH 中保存的令牌后，插件会改用该变量中的令牌（它优先于 CLI 凭据文件）；插件不会修改环境变量或 CLI 凭据文件/);
  assert.doesNotMatch(panel.text(), /插件仍会使用该文件中的令牌/);
  panel.setAuth({ authenticated: true, baseUrl: BASE, user: { name: 'Env user' }, tokenSource: 'env', envToken: true, ...FILE_FACTS });
  await panel.button('清除令牌').props.onClick();
  assert.deepEqual(panel.calls.filter(([kind]) => kind === 'set' || kind === 'unset'), [['unset', 'PLAYGROUND_TOKEN']]);
  panel.rerender();
  assert.match(panel.text(), /已登录.*Env user.*令牌来源：环境变量/);
  assert.equal(panel.button('清除令牌'), undefined);
  assert.doesNotMatch(panel.text(), /清除 DSH 中保存的令牌后/);
  // Without the variable or a file token there is nothing to warn about.
  panel.setAuth({ authenticated: true, baseUrl: BASE, user: { name: 'Ada' }, tokenSource: 'dsh' });
  panel.tree = await panel.f.mount(panel.element);
  assert.doesNotMatch(panel.text(), /清除 DSH 中(保存)?的令牌后/);
});

test('#12: only the status line is a live region, and focus moves to it after a save or a clear', async (t) => {
  const panel = await tokenPanel(t, { authenticated: true, baseUrl: BASE, user: { name: 'Ada' }, tokenSource: 'dsh' });
  assert.equal(panel.tree.type, 'section');
  assert.equal(panel.tree.props['aria-live'], undefined);
  const live = findAll(panel.tree, (node) => node.props?.['aria-live']);
  assert.equal(live.length, 1);
  assert.equal(live[0].props.role, 'status');
  assert.equal(live[0].props.tabIndex, -1);
  assert.match(text(live[0]), /已登录.*Ada/);
  assert.equal(findAll(live[0], (node) => node.props?.role === 'alert').length, 0, 'no alert nested in the live region');
  let focused = 0;
  live[0].props.ref({ focus: () => { focused += 1; } });
  panel.setAuth({ authenticated: false, baseUrl: BASE, reason: 'no_token', tokenSource: 'none' });
  await panel.button('清除令牌').props.onClick();
  assert.equal(focused, 1, 'after 清除令牌 the removed button gives focus to the status line');
  panel.rerender();
  panel.tokenInput().props.onChange({ target: { value: 'asp_synthetic-token' } });
  panel.rerender();
  panel.setAuth({ authenticated: true, baseUrl: BASE, user: { name: 'Ada' }, tokenSource: 'dsh' });
  panel.tokenForm().props.onSubmit({ preventDefault() {} });
  for (let round = 0; round < 3; round += 1) await settle();
  assert.equal(focused, 2, 'after 保存令牌 too');
  // A failed save keeps focus where it is: the form and its error stay.
  panel.rerender();
  const failing = await tokenPanel(t, { authenticated: false, baseUrl: BASE, reason: 'no_token', tokenSource: 'none' });
  failing.f.find(failing.tree, (node) => node.props?.role === 'status').props.ref({ focus: () => { focused += 1; } });
  failing.tokenForm().props.onSubmit({ preventDefault() {} });
  await settle();
  assert.equal(focused, 2);
  assert.match(text(failing.rerender()), /请先粘贴 API 令牌/);
});

test('#12: a re-check keeps the card mounted, and a stale answer never replaces a newer one', async (t) => {
  const panel = await tokenPanel(t, { authenticated: false, baseUrl: BASE, reason: 'no_token', tokenSource: 'none' });
  let focused = 0;
  statusLine(panel).props.ref({ focus: () => { focused += 1; } });
  // An older check (重新检测) is still running when the token save starts its own.
  const older = deferred();
  panel.setAuth(older.promise);
  panel.button('重新检测').props.onClick();
  await settle();
  panel.rerender();
  assert.ok(panel.tokenForm(), 'the form stays mounted while checking');
  assert.match(panel.text(), /未登录.*正在重新检测登录状态/);
  assert.equal(panel.button('正在检测…').props.disabled, true);
  panel.tokenInput().props.onChange({ target: { value: 'asp_synthetic-token' } });
  panel.rerender();
  const newer = deferred();
  panel.setAuth(newer.promise);
  panel.tokenForm().props.onSubmit({ preventDefault() {} });
  await settle(); await settle();
  newer.resolve({ authenticated: true, baseUrl: BASE, user: { name: 'Agent' }, userType: 'agent', tokenSource: 'dsh' });
  await settle(); await settle();
  assert.match(text(panel.rerender()), /已登录.*Agent/);
  assert.equal(focused, 1);
  // The older answer arrives last and is ignored.
  older.resolve({ authenticated: false, baseUrl: BASE, reason: 'no_token', tokenSource: 'none' });
  await settle(); await settle();
  assert.match(text(panel.rerender()), /已登录.*Agent/);
  assert.doesNotMatch(panel.text(), /未登录|正在重新检测/);
  assert.equal(focused, 1);
});

// #57: playground_submit gets its own tool card; an approved submission shows its receipt like the 确认提交 card.


test('drawer shows the current account count below Submit using the same history read', async (t) => {
  const state = historyTask({ submissionLimits: [{ challengeId: 'fixture', source: 'platform', limit: 5 }] });
  const f = await historyFixture(t, () => attemptsPage([
    { id: 301, challenge_id: 'fixture', created_at: new Date().toISOString() },
    { id: 302, authorId: 'other', challenge_id: 'fixture', created_at: new Date().toISOString() },
  ]), state, { account: 'test-user' });
  assert.deepEqual(historyRows(f.panel).map((row) => row.match(/#(\d+)/)[1]), ['301']);
  const render = (element) => f.render(element.type, element.props);
  const drawer = render(f.drawer);
  const selected = f.find(drawer, (node) => node.type?.name === 'SelectedTask');
  const workflow = render(render(selected));
  const countLine = f.find(workflow, (node) => node.props?.className === 'pg-note pg-submission-counts');
  assert.match(text(countLine), /当前账号累计 1 次.*已提交 1 次，占名额次数未知。次数上限：平台曾返回上限 5 次/);
  const group = f.find(workflow, (node) => node.props?.children?.includes(countLine));
  assert.ok(findButton(group.props.children[group.props.children.indexOf(countLine) - 1], '提交'));
  assert.match(text(workflow), /留空不代表材料已经齐全/);
  assert.equal(f.find(render(f.find(drawer, isHistory)), (node) => node.props?.className === 'pg-note pg-submission-counts'), undefined);
  assert.equal(f.requests.length, 1);
  assert.equal(f.calls[0][2].args.input.expectedAccountId, 'test-user');
});

test('[score feedback] a credential write in another tab hides feedback until the account is checked again', async (t) => {
  const channels = new Set(), notices = [];
  class BroadcastChannel extends EventTarget {
    constructor(name) {
      super();
      this.name = name;
      channels.add(this);
    }
    postMessage(data) {
      notices.push(data);
      for (const channel of channels) {
        if (channel !== this && channel.name === this.name) channel.dispatchEvent(new MessageEvent('message', { data }));
      }
    }
  }
  const browser = { BroadcastChannel };
  const summary = { ...submitFinal, updatedAt: '2026-11-27T00:02:00Z' };
  let authReply = { authenticated: true, user: { id: 'reader-a' } };
  let detailReply = { ...summary, scoringDetails: { summary: 'Feedback for reader A' } };
  const reads = [];
  const f = await submitFixture(t, { browser, query: (input, signal) => {
    if (input.action === 'auth') return authReply;
    if (input.action === 'challenge_leaderboard') {
      assert.equal(input.expectedAccountId, undefined);
      return { ok: true, challengeId: input.challengeId, sota: null, sampleCount: 0 };
    }
    reads.push({ input, signal });
    if (input.action === 'my_attempts') return { ok: true, items: [summary] };
    return detailReply;
  } });
  let loginReply = { ok: true };
  const writer = await clientFixture(t, {
    remote: { credentials: { set: async () => {}, unset: async () => {} } },
    connection: { rpc: { call: async () => ({ ok: true, value: loginReply }) } },
  }, browser);
  const actions = writer.registrations.get('main').definition.inject();

  const main = f.registrations.get('main');
  let supplied;
  const controllerProps = { ...main.definition.inject(), query: f.page.props.query,
    useWorkspaces: (select) => select({ phase: 'ready', items: [] }),
    useSessions: (select) => select({ ids: [], byId: {} }),
    useControllerTarget: (select) => select(null),
    renderSlot: (name, input) => {
      if (name === 'playground.library' && input.section === 'submissions') supplied = input;
      return null;
    } };
  const controller = () => f.render(main.Component, controllerProps);
  f.find(controller(), buttonLabelled('提交')).props.onClick();
  const auth = renderWithEffects(f, f.component(controller(), 'AuthStatusPanel'));
  t.after(() => auth.unmount());
  const page = renderWithEffects(f, f.page);
  t.after(() => page.unmount());
  const showPage = () => { controller(); return page.update(supplied); };
  const pane = () => f.component(showPage(), 'ScoringPane');
  const card = () => f.component(f.renderElement(pane()), 'Scorecard');

  auth.update();
  await settle();
  f.btn(showPage(), '提交记录与评分').props.onClick();
  showPage();
  await settle();
  f.btn(f.renderElement(pane()), '#21').props.onClick();
  const first = renderWithEffects(f, card());
  first.update();
  await settle();
  assert.match(text(first.update()), /Feedback for reader A/);

  const late = deferred();
  const next = deferred();
  const oldFeedback = detailReply;
  detailReply = late.promise;
  const refresh = f.find(first.update(), (node) => node.type === 'button' && node.props?.['aria-label'] === '刷新此条提交结果').props.onClick();
  authReply = next.promise;
  await actions.saveToken('synthetic-new-token');
  assert.match(text(showPage()), /正在核对当前账号/);
  assert.equal(pane(), undefined);
  first.unmount();
  assert.equal(reads.at(-1).signal.aborted, true);
  late.resolve(oldFeedback);
  await refresh;

  detailReply = { ...summary, scoringDetails: { summary: 'Feedback for reader B' } };
  next.resolve({ authenticated: true, user: { id: 'reader-b' } });
  await settle();
  showPage();
  await settle();
  f.btn(f.renderElement(pane()), '#21').props.onClick();
  const second = renderWithEffects(f, card());
  second.update();
  await settle();
  assert.match(text(second.update()), /Feedback for reader B/);
  assert.doesNotMatch(text(second.update()), /Feedback for reader A/);
  assert.deepEqual(reads.map(({ input }) => [input.action, input.expectedAccountId]), [
    ['my_attempts', 'reader-a'], ['attempt', 'reader-a'], ['attempt', 'reader-a'],
    ['my_attempts', 'reader-b'], ['attempt', 'reader-b'],
  ]);
  authReply = { authenticated: true, user: { id: 'reader-b' } };
  detailReply = summary;
  await actions.saveToken('synthetic-token-for-same-reader');
  await settle();
  assert.ok(pane(), 'the same account has already been verified again');
  assert.equal(card(), undefined, 'the previous scorecard is hidden before its history is reread');
  second.unmount();
  await settle();
  const renewed = renderWithEffects(f, card());
  renewed.update();
  await settle();
  assert.doesNotMatch(text(renewed.update()), /Feedback for reader B/);
  renewed.unmount();

  authReply = { authenticated: false, reason: 'no_token' };
  await actions.clearToken();
  await settle();
  assert.match(text(showPage()), /登录后可查看提交历史/);
  await actions.login('synthetic@example.test', 'synthetic-password');
  assert.deepEqual(notices, [null, null, null, null]);
  loginReply = { ok: false, error: { code: 'identity_unavailable', message: '无法确认 Playground 身份。' } };
  await assert.rejects(actions.login('synthetic@example.test', 'synthetic-password'), /无法确认 Playground 身份/);
  assert.deepEqual(notices, [null, null, null, null, null]);
  loginReply = { ok: false, error: { code: 'login_failed', message: 'Playground 登录失败。' } };
  await assert.rejects(actions.login('synthetic@example.test', 'synthetic-password'), /Playground 登录失败/);
  assert.equal(notices.length, 5);
});

test('[score feedback] a detail response invalidating the account clears the entire scoring view', async (t) => {
  let detail = { ...submitOlder, scoringDetails: { summary: 'Previous reader feedback' } };
  const f = await submitFixture(t, { query: (input) => input.action === 'my_attempts'
    ? { ok: true, items: [submitFinal, submitOlder] } : detail });
  const page = renderWithEffects(f, f.page);
  t.after(() => page.unmount());
  f.btn(page.update(), '提交记录与评分').props.onClick();
  page.update();
  await settle();
  const scores = () => f.renderElement(f.component(page.update(), 'ScoringPane'));
  f.btn(scores(), '#20').props.onClick();
  const view = renderWithEffects(f, f.component(scores(), 'Scorecard'));
  t.after(() => view.unmount());
  view.update();
  await settle();
  assert.match(text(view.update()), /Previous reader feedback/);

  detail = { ok: false, error: { code: 'account_changed' } };
  await f.find(view.update(), (node) => node.type === 'button' && node.props?.['aria-label'] === '刷新此条提交结果').props.onClick();
  const blocked = scores();
  assert.match(text(f.renderElement(f.component(blocked, 'HistoryNotice'))), /账号已更改.*重新检测/);
  assert.equal(f.component(blocked, 'Scorecard'), undefined);
  assert.doesNotMatch(text(blocked), /#20|#21/);
});

test('[onboarding] the CLI runs on click and its result stays in settings across tab changes', async (t) => {
  const h = await settingsPageFixture(t, { view: 'home', cliUpdate: { current: '1.0.0', latest: '1.0.1' } });
  const reads = [];
  let result;
  h.props.query = async (input) => { reads.push(input); return result; };
  const section = h.renderCli;
  assert.match(text(section()), /CLI 需更新.*1\.0\.0.*1\.0\.1/);
  assert.doesNotMatch(text(section()), /尚未手动检测/);
  assert.deepEqual(reads, []);
  for (const [response, label, warning] of [
    [{ status: 'runnable', version: '1.0.0' }, /可运行.*1\.0\.0/, true],
    [{ status: 'runnable', version: '1.0.1' }, /可运行.*1\.0\.1/, false],
    [{ status: 'not_found' }, /未找到/, false],
    [{ status: 'node_missing' }, /缺少 Node.js/, false],
    [{ status: 'timeout' }, /检测超时/, false],
    [{ status: 'invalid_version' }, /无法解析 CLI 版本号/, false],
  ]) {
    result = response;
    const before = reads.length;
    await h.checkLocalCli();
    assert.match(text(section()), label);
    assert.equal(text(section()).includes('CLI 需更新'), warning);
    if (response.status === 'not_found') assert.ok(h.f.find(section(), (node) => node.type === 'a' && node.props.href.endsWith('#install-or-update-the-playground-cli')));
    if (['node_missing', 'timeout', 'invalid_version'].includes(response.status)) assert.ok(h.f.find(section(), buttonLabelled('重试')));
    h.getPage().props.onBack();
    const home = h.f.find(h.root(), (node) => node.type?.name === 'HomePanel');
    assert.doesNotMatch(text(h.f.render(home.type, home.props)), /本机 CLI（可选）|尚未手动检测/);
    h.open();
    assert.match(text(section()), label);
    assert.deepEqual(reads.slice(before), [{ action: 'cli_version' }]);
  }
  h.f.unmount(h.main.Component);
  assert.match(text(section()), /无法解析 CLI 版本号/);
});

test('[onboarding] settings follow the order of manual CLI checks and changed Host advisories', async (t) => {
  const h = await settingsPageFixture(t);
  const section = h.renderCli;
  const advisory = { current: '2.0.0', latest: '2.0.1' };
  let version = '1.0.0';
  const reads = [];
  h.props.query = async (input) => { reads.push(input); return { status: 'runnable', version }; };
  const probe = h.checkLocalCli;
  await probe();
  assert.match(text(section()), /可运行.*1\.0\.0/);
  h.reportCliUpdate(advisory);
  assert.match(text(section()), /CLI 需更新.*2\.0\.0.*2\.0\.1/);
  assert.match(text(section()), /上次手动检测.*可运行.*1\.0\.0/);
  version = '2.0.1';
  await probe();
  h.reportCliUpdate({ ...advisory });
  assert.match(text(section()), /可运行.*2\.0\.1/);
  assert.doesNotMatch(text(section()), /CLI 需更新/);
  assert.deepEqual(reads, [{ action: 'cli_version' }, { action: 'cli_version' }]);
  h.props.query = async () => ({ status: 'timeout' });
  await probe();
  h.reportCliUpdate({ current: '3.0.0', latest: '3.0.1' });
  assert.match(text(section()), /检测超时/);
  assert.match(text(section()), /CLI 需更新.*3\.0\.0.*3\.0\.1/);
  assert.ok(h.f.find(section(), buttonLabelled('重试')));
});

for (const version of ['2.0.1', '2.0.2']) {
  test(`[onboarding] settings distinguish cached and freshly rechecked warnings after detecting ${version}`, async (t) => {
    const h = await settingsPageFixture(t);
    const section = h.renderCli;
    const advisory = { current: '2.0.0', latest: '2.0.1', observedAt: 10 };
    const response = deferred();
    h.props.query = () => response.promise;

    const checking = h.checkLocalCli();
    h.reportCliUpdate(advisory);
    response.resolve({ status: 'runnable', version, observedAt: 20 });
    await checking;
    assert.doesNotMatch(text(section()), /CLI 需更新/);

    h.reportCliUpdate({ ...advisory, observedAt: 30 });
    assert.match(text(section()), /CLI 需更新.*2\.0\.0.*2\.0\.1/);
  });
}

test('[settings-diagnostics] puts the issue link with the diagnostics copy action', async (t) => {
  const clipboard = [];
  const h = await diagnosticsFixture(t, { clipboard: { async writeText(value) { clipboard.push(value); } } });
  const actions = h.f.find(h.panel(), (node) => node.props?.className === 'pg-settings-diagnostics-actions');
  assert.ok(h.f.find(actions, buttonLabelled('复制诊断信息')));
  const feedback = h.f.find(actions, (node) => node.type === 'a');
  assert.match(text(feedback), /反馈问题/);
  assert.equal(feedback.props.href, 'https://github.com/tjyyy3/dsh-playground/issues');
  await h.copy();
  globalThis.window.open = () => null;
  await feedback.props.onClick({ button: 0, preventDefault() {} });
  assert.equal(clipboard.length, 1);
  assert.match(clipboard[0], /最近错误/);
  assert.match(text(h.panel()), /无法打开链接/);
  const address = h.f.find(h.panel(), (node) => node.type === 'input' && node.props['aria-label'] === '反馈地址');
  assert.equal(address.props.readOnly, true);
  assert.equal(address.props.value, feedback.props.href);
});

test('[task-nav] pauses attempt polling until a pending destination has a verified account', async (t) => {
  const f = await clientFixture(t);
  const registered = f.registrations.get('playground.library');
  const session = submitSession({ task: { challengeId: 'fixture', baseUrl: railBase },
    receipt: { attemptId: 81, authorId: railAccount, baseUrl: railBase, scoringState: { state: 'evaluating' } } });
  const reads = [];
  const view = renderWithEffects(f, { type: registered.Component, props: { ...registered.definition.inject(),
    section: 'submissions', active: true, libraryOnly: true, platformBase: railBase,
    submissionDestination: { account: railAccount, baseUrl: railBase, challengeId: 'fixture' },
    useSessions: (select) => select({ ids: [session.id], byId: { [session.id]: session } }),
    query: async (input) => {
      reads.push(input);
      return { id: 81, challengeId: 'fixture', baseUrl: railBase, authorId: railAccount, scoringState: { state: 'evaluating' } };
    },
  } }, (node, props) => f.render(node.type, { ...node.props, ...props }));
  t.after(() => view.unmount());
  view.update({ authStatus: 'checking' });
  await settle();
  assert.deepEqual(reads, []);
  view.update({ authStatus: 'authenticated', account: railAccount });
  await settle();
  assert.deepEqual(reads, [{ action: 'attempt', attemptId: 81, challengeId: 'fixture', baseUrl: railBase }]);
});

test('[task-nav] details alone reads account results only after an explicit refresh', async (t) => {
  const panel = await codexSidebarFixture(t, undefined, { taskRows: [{ childId: 'linked', mode: 'continuable',
    state: 'running', challenge: railChallenge }] });
  const { f } = panel;
  const reads = [];
  panel.props.query = async (input) => {
    reads.push(input);
    return { ok: true, baseUrl: railBase, items: [], milestones: [{ ...submitFinal, challengeId: railChallenge.id, authorId: railAccount }] };
  };
  const readers = () => findAll(panel.render(), (n) => n.type?.name === 'ControllerResultsReader');
  f.find(panel.render(), (n) => n.type?.name === 'AuthStatusPanel').props.onStatusChange('authenticated', { id: railAccount }, railBase);
  f.find(panel.render(), (n) => n.props?.className === 'pg-controller-body').props.ref({ clientWidth: 600 });
  f.find(panel.render(), (n) => n.props?.['aria-label'] === '隐藏任务侧栏').props.onClick();
  assert.equal(readers().length, 0);
  panel.openMap();
  assert.match(text(panel.map()), /运行中/);
  assert.ok(!panel.sidebar() || panel.sidebar().props.hidden);
  assert.equal(readers().length, 1);
  const view = renderWithEffects(f, readers()[0], (node, extra) => f.render(node.type, { ...node.props, ...extra }));
  t.after(() => view.unmount());
  view.update(readers()[0].props);
  await settle();
  assert.deepEqual(reads, []);
  buttonLabeled(f, panel.map(), '刷新任务').props.onClick();
  view.update(readers()[0].props);
  await settle();
  assert.deepEqual(reads, [{ action: 'my_attempts', allChallenges: true, limit: 4, expectedAccountId: railAccount, baseUrl: railBase,
    includeAttemptEvidence: true }]);
  assert.match(text(panel.map()), /最佳/);
  buttonLabeled(f, panel.stage(), '对话').props.onClick();
  assert.equal(readers().length, 0);
  assert.equal(reads.length, 1);
});

test('[task-nav] opening the map with the narrow rail hidden stops automatic account history reads', async (t) => {
  const panel = await codexSidebarFixture(t, undefined, { taskRows: [{ childId: 'linked', mode: 'continuable',
    state: 'running', challenge: railChallenge }] });
  const { f } = panel;
  const reads = [];
  panel.props.query = async (input) => {
    reads.push(input);
    return { ok: true, baseUrl: railBase, items: [], milestones: [] };
  };
  const authAs = (id) => f.find(panel.render(), (n) => n.type?.name === 'AuthStatusPanel')
    .props.onStatusChange('authenticated', { id }, railBase);
  const reader = () => f.find(panel.render(), (n) => n.type?.name === 'ControllerResultsReader');
  authAs(railAccount);
  const view = renderWithEffects(f, reader(), (node, extra) => f.render(node.type, { ...node.props, ...extra }));
  t.after(() => view.unmount());
  view.update(reader().props);
  await settle();
  assert.equal(reads.length, 1);

  f.find(panel.render(), (n) => n.props?.className === 'pg-controller-body').props.ref({ clientWidth: 600 });
  buttonLabeled(f, panel.stage(), '协同图谱').props.onClick();
  view.update(reader().props);
  authAs('another-account');
  view.update({ ...reader().props, taskRevision: 'next-task-update' });
  await settle();
  assert.equal(reads.length, 1);

  buttonLabeled(f, panel.map(), '刷新任务').props.onClick();
  view.update(reader().props);
  await settle();
  assert.equal(reads.length, 2);
  assert.deepEqual(reads.map(({ expectedAccountId, baseUrl }) => [expectedAccountId, baseUrl]),
    [[railAccount, railBase], ['another-account', railBase]]);
});

test('[progress ownership] an Agent receipt advances only its verifying account', async (t) => {
  const challenge = { ...railChallenge, id: 'agent-attempt' };
  const taskRows = [{ childId: 'active', challenge, mode: 'continuable', state: 'running' }];
  const panel = await codexSidebarFixture(t, undefined, { taskRows });
  const { f } = panel;
  const receipt = { attemptId: 9, authorId: 'agent-account', identity: 'agent', tracked: true,
    scoringState: { state: 'evaluating' } };
  const state = { task: { challengeId: challenge.id, baseUrl: railBase }, receipt, attemptIds: [9] };
  const byId = { active: { id: 'active', parentId: 'controller', projectionValues: { playgroundTask: state } } };
  const catalog = { ids: ['active'], byId, projectionsBySession: {} };
  panel.props.useSessions = (select) => select(catalog);
  const authAs = (id) => f.find(panel.render(), (n) => n.type?.name === 'AuthStatusPanel')
    .props.onStatusChange('authenticated', { id }, railBase);
  panel.openMap();
  const card = () => f.find(panel.map(), (n) => n.props?.className === 'pg-collaboration-toolbar');
  authAs(railAccount);
  assert.doesNotMatch(text(card()), /最佳/);
  receipt.verifiedAccountId = railAccount;
  assert.doesNotMatch(text(card()), /最佳/);
  receipt.scoringState = { state: 'final', scoreIsFinal: true, displayScore: 0 };
  assert.match(text(card()), /最佳 0/);
  assert.equal((text(card()).match(/最佳 0/g) ?? []).length, 1);
  for (const state of ['idle', 'error']) {
    catalog.projectionsBySession.active = { state };
    assert.match(text(card()), /最佳 0/);
  }
  authAs('different-account');
  assert.doesNotMatch(text(card()), /最佳/);
  assert.doesNotMatch(text(card()), /#9|最终分 0/);
});

test('Settings and Connection status show non-blocking bilingual credential drift warnings for account_mismatch and cli_token_invalid, and stay silent for aligned/same_account', async (t) => {
  const mismatch = {
    status: 'account_mismatch',
    dshAccount: { id: 'dsh-1', name: 'Alice' },
    cliAccount: { id: 'cli-2', name: 'Bob' },
    cliFilePath: '~/.config/playground/credentials.env',
  };
  const invalid = {
    status: 'cli_token_invalid',
    cliFilePath: '~/.config/playground/credentials.env',
  };

  for (const [language, mismatchPattern, invalidPattern] of [
    ['zh', /DSH 与 CLI 账号不一致.*Alice \(#dsh-1\).*~\/\.config\/playground\/credentials\.env.*Bob \(#cli-2\).*双账号仍可正常使用/, /CLI 凭据无效或已过期.*playground auth login/],
    ['en', /DSH and CLI accounts differ.*Alice \(#dsh-1\).*~\/\.config\/playground\/credentials\.env.*Bob \(#cli-2\).*Dual-account setups still work/, /CLI token invalid or expired.*playground auth login/],
  ]) {
    const panel = await tokenPanel(t, {
      authenticated: true,
      baseUrl: BASE,
      tokenSource: 'dsh',
      user: { id: 'dsh-1', name: 'Alice' },
      credentialDrift: mismatch,
    }, { settings: true, language });
    assert.match(panel.text(), mismatchPattern);
    if (language === 'en') assert.doesNotMatch(panel.text(), /[\u4e00-\u9fff]/);

    panel.setAuth({
      authenticated: true,
      baseUrl: BASE,
      tokenSource: 'dsh',
      user: { id: 'dsh-1', name: 'Alice' },
      credentialDrift: invalid,
    });
    panel.tree = await panel.f.mount(panel.element);
    assert.match(panel.text(), invalidPattern);
    if (language === 'en') assert.doesNotMatch(panel.text(), /[\u4e00-\u9fff]/);

    for (const quiet of [
      { status: 'aligned', cliFilePath: '~/.config/playground/credentials.env' },
      { status: 'same_account', dshAccount: { id: 'dsh-1', name: 'Alice' }, cliAccount: { id: 'dsh-1', name: 'Alice' } },
      { status: 'single_source', activeSource: 'dsh', cliFileMissing: true },
      { status: 'cli_check_unavailable' },
    ]) {
      panel.setAuth({
        authenticated: true,
        baseUrl: BASE,
        tokenSource: 'dsh',
        user: { id: 'dsh-1', name: 'Alice' },
        credentialDrift: quiet,
      });
      panel.tree = await panel.f.mount(panel.element);
      assert.doesNotMatch(panel.text(), /DSH 与 CLI 账号不一致|DSH and CLI accounts differ|CLI 凭据无效|CLI token invalid/);
    }

    // Outside-home absolute paths are redacted across drift banner, clearNote (DSH+CLI file), and rejected CLI-file notices.
    const outsidePath = 'D:\\SecretHost\\credentials.env';
    panel.setAuth({
      authenticated: true,
      baseUrl: BASE,
      tokenSource: 'dsh',
      cliFileToken: true,
      cliFilePath: outsidePath,
      user: { id: 'dsh-1', name: 'Alice' },
      credentialDrift: { ...mismatch, cliFilePath: outsidePath },
    });
    panel.tree = await panel.f.mount(panel.element);
    assert.equal(panel.text().includes('SecretHost'), false);
    assert.match(panel.text(), language === 'zh' ? /自定义 CLI 凭据文件/ : /custom CLI credentials file/);
    assert.match(panel.text(), language === 'zh' ? /CLI 凭据文件中也有令牌/ : /The CLI credentials file also contains a token/);
    if (language === 'en') assert.doesNotMatch(panel.text(), /[\u4e00-\u9fff]/);

    panel.setAuth({
      authenticated: false,
      baseUrl: BASE,
      reason: 'rejected',
      tokenSource: 'cli_file',
      cliFileToken: true,
      cliFilePath: outsidePath,
    });
    panel.tree = await panel.f.mount(panel.element);
    assert.equal(panel.text().includes('SecretHost'), false);
    assert.match(panel.text(), language === 'zh' ? /当前令牌来自CLI 凭据文件。/ : /comes from the CLI credentials file\./);
    if (language === 'en') assert.doesNotMatch(panel.text(), /[\u4e00-\u9fff]/);
  }
});

test('auth check auto-retries up to 2 times on transient failures and recovers automatically; never retries rejected/forbidden/no_token', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_700_000_000_000 });
  const doc = fakeDocument(t);

  const mountAuth = async (responses) => {
    let authCalls = 0;
    const statuses = [];
    const f = await clientFixture(t, {
      connection: {
        rpc: {
          call: async () => {
            const next = typeof responses === 'function' ? responses(authCalls++) : responses[Math.min(authCalls++, responses.length - 1)];
            if (next instanceof Error) throw next;
            return { ok: true, value: next };
          },
        },
      },
    });
    const authElement = f.workbench(undefined).auth;
    const element = { ...authElement, props: { ...authElement.props, onStatusChange: (status, user) => statuses.push([status, user?.id]) } };
    const mounted = renderWithEffects(f, element, (node) => f.render(node.type, node.props));
    t.after(() => mounted.unmount());
    mounted.update();
    await settle();
    return { f, mounted, statuses, calls: () => authCalls };
  };

  // 1. Transient network -> thrown error -> recovers on 2nd auto-retry (2500ms, then 6000ms)
  const recovered = await mountAuth([
    { authenticated: false, reason: 'network' },
    new Error('TLS handshake timeout'),
    { authenticated: true, tokenSource: 'dsh', user: { id: 'u-1', name: 'Ada' } },
  ]);
  assert.equal(recovered.calls(), 1);
  assert.deepEqual(recovered.statuses, [['checking', undefined], ['unavailable', undefined]]);

  t.mock.timers.tick(2499);
  await settle();
  assert.equal(recovered.calls(), 1, 'first retry waits full 2500ms');

  t.mock.timers.tick(1);
  await settle();
  assert.equal(recovered.calls(), 2, 'first auto-retry fires at 2500ms');
  assert.deepEqual(recovered.statuses.at(-1), ['unavailable', undefined]);

  t.mock.timers.tick(5999);
  await settle();
  assert.equal(recovered.calls(), 2, 'second retry waits full 6000ms');

  t.mock.timers.tick(1);
  await settle();
  assert.equal(recovered.calls(), 3, 'second auto-retry fires at +6000ms and recovers');
  assert.deepEqual(recovered.statuses.at(-1), ['authenticated', 'u-1']);
  assert.match(text(recovered.mounted.update()), /已登录.*Ada/);

  t.mock.timers.tick(60_000);
  await settle();
  assert.equal(recovered.calls(), 3, 'no further retries after recovery');

  // 2. Persistent unavailable failure stops after 2 auto-retries; manual Check again resets budget
  let persistentMode = 'fail';
  const bounded = await mountAuth(() => persistentMode === 'fail'
    ? { authenticated: false, reason: 'unavailable' }
    : { authenticated: true, tokenSource: 'dsh', user: { id: 'u-2', name: 'Grace' } });
  assert.equal(bounded.calls(), 1);
  t.mock.timers.tick(2500);
  await settle();
  assert.equal(bounded.calls(), 2);
  t.mock.timers.tick(6000);
  await settle();
  assert.equal(bounded.calls(), 3);
  t.mock.timers.tick(60_000);
  await settle();
  assert.equal(bounded.calls(), 3, 'bounded to at most 2 automatic retries');

  // Manual click resets retry counter so a subsequent transient failure gets a fresh retry budget
  const recheckBtn = bounded.f.find(bounded.mounted.update(), (n) => n.type === 'button' && text(n).trim() === '重新检测');
  await recheckBtn.props.onClick();
  assert.equal(bounded.calls(), 4);
  persistentMode = 'ok';
  t.mock.timers.tick(2500);
  await settle();
  assert.equal(bounded.calls(), 5, 'manual click reset retry budget');
  assert.deepEqual(bounded.statuses.at(-1), ['authenticated', 'u-2']);

  // 3. Non-transient failures NEVER auto-retry
  for (const reason of ['rejected', 'forbidden', 'no_token']) {
    const terminal = await mountAuth([{ authenticated: false, reason, tokenSource: reason === 'no_token' ? 'none' : 'dsh' }]);
    assert.equal(terminal.calls(), 1, reason);
    t.mock.timers.tick(60_000);
    await settle();
    assert.equal(terminal.calls(), 1, `${reason} must never auto-retry`);
  }

  // 4. Hidden document skips firing pending auto-retry; unmount cancels pending timer cleanly
  doc.visibilityState = 'visible';
  const unmounted = await mountAuth([{ authenticated: false, reason: 'network' }]);
  assert.equal(unmounted.calls(), 1);
  unmounted.mounted.unmount();
  t.mock.timers.tick(60_000);
  await settle();
  assert.equal(unmounted.calls(), 1, 'unmount cancels scheduled retry timer');
});

test('auth check recovers on window online and document visibilitychange only when transiently unavailable, with 10s throttle and clean teardown', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_700_000_000_000 });
  const doc = fakeDocument(t);
  const onlineListeners = new Set();
  const browser = {
    addEventListener: (type, listener) => { if (type === 'online') onlineListeners.add(listener); },
    removeEventListener: (type, listener) => { if (type === 'online') onlineListeners.delete(listener); },
  };
  const fireOnline = () => { [...onlineListeners].forEach((listener) => listener()); };

  let authCalls = 0;
  let reply = { authenticated: false, reason: 'network' };
  const statuses = [];
  const f = await clientFixture(t, {
    connection: { rpc: { call: async () => { authCalls += 1; return { ok: true, value: await reply }; } } },
  }, browser);
  const authElement = f.workbench(undefined).auth;
  const element = { ...authElement, props: { ...authElement.props, onStatusChange: (status, user) => statuses.push([status, user?.id]) } };
  const mounted = renderWithEffects(f, element, (node) => f.render(node.type, node.props));
  t.after(() => mounted.unmount());

  // Start hidden so mount settles as transient unavailable without scheduling timers
  doc.visibilityState = 'hidden';
  mounted.update();
  await settle();
  assert.equal(authCalls, 1);
  assert.equal(onlineListeners.size, 1);
  assert.equal(doc.listeners.size, 1);

  // While hidden, online event does not fire background checks
  fireOnline();
  await settle();
  assert.equal(authCalls, 1);

  // Becoming visible triggers the deferred first retry immediately (consuming 1 of the 2 bounded retries)
  doc.setVisibility('visible');
  await settle();
  assert.equal(authCalls, 2);

  // Second (final) bounded auto-retry fires at +6000ms while still failing
  t.mock.timers.tick(6000);
  await settle();
  assert.equal(authCalls, 3);
  t.mock.timers.tick(2500);
  await settle();
  assert.equal(authCalls, 3, 'bounded retry budget stops after 2 automatic retries');

  // Within 10s of the last event recovery (only 8.5s elapsed), online is throttled
  fireOnline();
  await settle();
  assert.equal(authCalls, 3, 'recovery is throttled within 10s');

  // After 10s elapsed, online triggers recovery and restores the signed-in account
  t.mock.timers.tick(1500);
  reply = { authenticated: true, tokenSource: 'dsh', user: { id: 'recovered-1', name: 'Recovered' } };
  fireOnline();
  await settle();
  assert.equal(authCalls, 4);
  assert.deepEqual(statuses.at(-1), ['authenticated', 'recovered-1']);

  // Once authenticated, online and visibilitychange do NOT trigger extra auth checks
  t.mock.timers.tick(20_000);
  fireOnline();
  doc.setVisibility('hidden');
  doc.setVisibility('visible');
  await settle();
  assert.equal(authCalls, 4, 'signed-in status ignores online and visibilitychange');

  // Listeners are cleaned up on unmount
  mounted.unmount();
  assert.equal(onlineListeners.size, 0, 'online listener removed on unmount');
  assert.equal(doc.listeners.size, 0, 'visibilitychange listener removed on unmount');

  // Non-transient rejected status ignores online and visibilitychange too
  let rejectedCalls = 0;
  const f2 = await clientFixture(t, {
    connection: { rpc: { call: async () => { rejectedCalls += 1; return { ok: true, value: { authenticated: false, reason: 'rejected', tokenSource: 'dsh' } }; } } },
  }, browser);
  const el2 = f2.workbench(undefined).auth;
  const mounted2 = renderWithEffects(f2, el2, (node) => f2.render(node.type, node.props));
  t.after(() => mounted2.unmount());
  mounted2.update();
  await settle();
  assert.equal(rejectedCalls, 1);
  t.mock.timers.tick(20_000);
  fireOnline();
  doc.setVisibility('hidden');
  doc.setVisibility('visible');
  await settle();
  assert.equal(rejectedCalls, 1, 'rejected status never auto-recovers on online/visibilitychange');
});

test('auth recovery deferred while hidden resumes after the remaining throttle window on visibilitychange and cleans up on unmount', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_700_000_000_000 });
  const doc = fakeDocument(t);
  const onlineListeners = new Set();
  const browser = {
    addEventListener: (type, listener) => { if (type === 'online') onlineListeners.add(listener); },
    removeEventListener: (type, listener) => { if (type === 'online') onlineListeners.delete(listener); },
  };
  const fireOnline = () => { [...onlineListeners].forEach((listener) => listener()); };

  let authCalls = 0;
  let reply = { authenticated: false, reason: 'network' };
  const statuses = [];
  const f = await clientFixture(t, {
    connection: { rpc: { call: async () => { authCalls += 1; return { ok: true, value: await reply }; } } },
  }, browser);
  const authElement = f.workbench(undefined).auth;
  const element = { ...authElement, props: { ...authElement.props, onStatusChange: (status, user) => statuses.push([status, user?.id]) } };
  const mounted = renderWithEffects(f, element, (node) => f.render(node.type, node.props));
  t.after(() => mounted.unmount());

  // Mount visible -> initial check fails and schedules retry #1 at +2500ms
  mounted.update();
  await settle();
  assert.equal(authCalls, 1);

  // Trigger an online recovery immediately (sets lastRecoveryAt = t0), which also fails and schedules retry #1 at +2500ms
  fireOnline();
  await settle();
  assert.equal(authCalls, 2);

  // Hide the tab before the +2500ms retry fires; the timer fires while hidden and records deferred recovery
  doc.setVisibility('hidden');
  t.mock.timers.tick(2500);
  await settle();
  assert.equal(authCalls, 2, 'hidden tab suppresses scheduled retry without losing it');

  // Return to visible at t0 + 4000ms (still 6000ms remaining in the 10s throttle window)
  t.mock.timers.tick(1500);
  reply = { authenticated: true, tokenSource: 'dsh', user: { id: 'deferred-1', name: 'Deferred' } };
  doc.setVisibility('visible');
  await settle();
  assert.equal(authCalls, 2, 'respects remaining throttle window before firing deferred retry');

  t.mock.timers.tick(5999);
  await settle();
  assert.equal(authCalls, 2, 'does not fire before remaining throttle window expires');

  t.mock.timers.tick(1);
  await settle();
  assert.equal(authCalls, 3, 'fires deferred recovery automatically at end of throttle window');
  assert.deepEqual(statuses.at(-1), ['authenticated', 'deferred-1']);

  // Also verify unmount cancels a scheduled deferred-throttle timer cleanly
  let calls2 = 0;
  const f2 = await clientFixture(t, {
    connection: { rpc: { call: async () => { calls2 += 1; return { ok: true, value: { authenticated: false, reason: 'network' } }; } } },
  }, browser);
  const mounted2 = renderWithEffects(f2, f2.workbench(undefined).auth, (node) => f2.render(node.type, node.props));
  doc.visibilityState = 'visible';
  mounted2.update();
  await settle();
  fireOnline();
  await settle();
  assert.equal(calls2, 2);
  doc.setVisibility('hidden');
  t.mock.timers.tick(2500);
  await settle();
  t.mock.timers.tick(1500);
  doc.setVisibility('visible');
  mounted2.unmount();
  t.mock.timers.tick(60_000);
  await settle();
  assert.equal(calls2, 2, 'unmount cancels deferred throttle timer cleanly');
});
