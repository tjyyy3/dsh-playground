import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  createQaProxyServer,
  getDefaultRuntimeCandidates,
  parseQaArgs,
  prepareQaProfile,
  resolveDshRuntime,
  runQaCli,
  validateQaPlan,
} from '../scripts/qa-dsh.mjs';

const REPO_ROOT = fileURLToPath(new URL('../', import.meta.url));

async function listenServer(server) {
  await new Promise((resolveListen, rejectListen) => {
    server.once('error', rejectListen);
    server.listen(0, '127.0.0.1', resolveListen);
  });
  const { port } = server.address();
  return `http://127.0.0.1:${port}`;
}

async function closeServer(server) {
  await new Promise((resolveClose) => server.close(resolveClose));
}

function makeTempDir(t, prefix) {
  mkdirSync(join(REPO_ROOT, '_scratch'), { recursive: true });
  const dir = mkdtempSync(join(REPO_ROOT, '_scratch', prefix));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function createFakeRuntime(rootDir, platform = process.platform) {
  if (platform === 'darwin') {
    const appDir = join(rootDir, 'DeepSeek Harness.app');
    mkdirSync(join(appDir, 'Contents', 'MacOS'), { recursive: true });
    mkdirSync(join(appDir, 'Contents', 'Resources'), { recursive: true });
    writeFileSync(join(appDir, 'Contents', 'MacOS', 'DeepSeek Harness'), '');
    writeFileSync(join(appDir, 'Contents', 'Resources', 'app.asar'), '');
    return appDir;
  }
  const runtimeDir = join(rootDir, 'fake-dsh-runtime');
  mkdirSync(join(runtimeDir, 'resources'), { recursive: true });
  const exe = platform === 'win32' ? 'DeepSeek Harness.exe' : 'deepseek-harness';
  writeFileSync(join(runtimeDir, exe), '');
  writeFileSync(join(runtimeDir, 'resources', 'app.asar'), '');
  return runtimeDir;
}

function createFakeStage(rootDir, { withClient = true, version = '0.9.0' } = {}) {
  const stageDir = join(rootDir, 'fake-stage');
  mkdirSync(stageDir, { recursive: true });
  writeFileSync(join(stageDir, 'package.json'), JSON.stringify({ name: 'dsh-playground', version }, null, 2));
  if (withClient) {
    writeFileSync(join(stageDir, 'client.js'), '// stub built client\n');
  }
  return stageDir;
}

test('QA proxy blocks non-GET/HEAD requests with HTTP 403 by default and passes GET/HEAD through to mock upstream', async (t) => {
  const upstreamRequests = [];
  const upstreamServer = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    upstreamRequests.push({
      method: req.method,
      url: req.url,
      authorization: req.headers.authorization || null,
      accept: req.headers.accept || null,
      body: Buffer.concat(chunks).toString('utf8'),
    });
    if (req.url === '/api/challenges?page=1' && req.method === 'GET') {
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'x-upstream-hit': 'yes' });
      res.end(JSON.stringify({ items: [{ id: 'ch-1' }] }));
      return;
    }
    if (req.url === '/api/health' && req.method === 'HEAD') {
      res.writeHead(204, { 'x-health': 'ok' });
      res.end();
      return;
    }
    res.writeHead(404, { 'content-type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ error: 'not_found' }));
  });
  const upstreamUrl = await listenServer(upstreamServer);
  t.after(() => closeServer(upstreamServer));

  const { server: proxyServer } = createQaProxyServer({ upstream: upstreamUrl, allowWrites: false });
  const proxyUrl = await listenServer(proxyServer);
  t.after(() => closeServer(proxyServer));

  // Status endpoint reports write blocking mode
  const statusRes = await fetch(`${proxyUrl}/__qa/`);
  assert.equal(statusRes.status, 200);
  const statusBody = await statusRes.json();
  assert.deepEqual(statusBody, {
    ok: true,
    upstream: upstreamUrl,
    allowWrites: false,
    writeMode: 'block',
  });

  // GET passthrough preserves status, headers, query string, and body
  const getRes = await fetch(`${proxyUrl}/api/challenges?page=1`, {
    headers: { authorization: 'Bearer mock-token', accept: 'application/json' },
  });
  assert.equal(getRes.status, 200);
  assert.equal(getRes.headers.get('x-upstream-hit'), 'yes');
  assert.deepEqual(await getRes.json(), { items: [{ id: 'ch-1' }] });

  // HEAD passthrough preserves status and headers with empty body
  const headRes = await fetch(`${proxyUrl}/api/health`, { method: 'HEAD' });
  assert.equal(headRes.status, 204);
  assert.equal(headRes.headers.get('x-health'), 'ok');
  assert.equal(await headRes.text(), '');

  // All mutating HTTP verbs are blocked with 403 and NEVER reach upstream
  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
    const blockedRes = await fetch(`${proxyUrl}/api/submissions`, {
      method,
      headers: { 'content-type': 'application/json' },
      body: method === 'DELETE' ? undefined : JSON.stringify({ attempt: 1 }),
    });
    assert.equal(blockedRes.status, 403, `${method} must be blocked with HTTP 403`);
    assert.deepEqual(await blockedRes.json(), {
      error: 'write_blocked_by_qa_proxy',
      method,
      path: '/api/submissions',
    });
  }

  // Open-proxy / mismatched origin paths are rejected with HTTP 400
  const badPathRes = await new Promise((resolveReq, rejectReq) => {
    const req = http.request(`${proxyUrl}//example.com/steal`, { method: 'GET' }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => resolveReq({ status: res.statusCode, body: JSON.parse(Buffer.concat(chunks).toString('utf8')) }));
    });
    req.on('error', rejectReq);
    req.end();
  });
  assert.equal(badPathRes.status, 400);
  assert.equal(badPathRes.body.error, 'invalid_proxy_path');

  // Upstream only saw the GET and HEAD requests
  assert.equal(upstreamRequests.length, 2);
  assert.equal(upstreamRequests[0].method, 'GET');
  assert.equal(upstreamRequests[0].authorization, 'Bearer mock-token');
  assert.equal(upstreamRequests[1].method, 'HEAD');
});

test('QA proxy forwards mutating requests only when allowWrites is explicitly enabled', async (t) => {
  const received = [];
  const upstreamServer = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    received.push({ method: req.method, url: req.url, body: Buffer.concat(chunks).toString('utf8') });
    res.writeHead(201, { 'content-type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ created: true }));
  });
  const upstreamUrl = await listenServer(upstreamServer);
  t.after(() => closeServer(upstreamServer));

  const { server: proxyServer } = createQaProxyServer({ upstream: upstreamUrl, allowWrites: true });
  const proxyUrl = await listenServer(proxyServer);
  t.after(() => closeServer(proxyServer));

  const res = await fetch(`${proxyUrl}/api/test-write`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ hello: 'world' }),
  });
  assert.equal(res.status, 201);
  assert.deepEqual(await res.json(), { created: true });
  assert.equal(received.length, 1);
  assert.equal(received[0].method, 'POST');
  assert.equal(received[0].body, JSON.stringify({ hello: 'world' }));
});

test('CLI flags and environment variables resolve with expected defaults and precedence', () => {
  const fakeExists = (p) => (
    p === '/opt/DeepSeek Harness/deepseek-harness' ||
    p === '/opt/DeepSeek Harness/resources/app.asar'
  );

  // Defaults on linux auto-discover standard install path
  const defaults = parseQaArgs([], {
    env: {},
    repoRoot: '/workspace/plugin',
    platform: 'linux',
    homedir: '/home/tester',
    exists: fakeExists,
  });
  assert.equal(defaults.stageDir, '/workspace/plugin');
  assert.equal(defaults.qaHome, '/workspace/plugin/.qa-dsh');
  assert.equal(defaults.port, 0);
  assert.equal(defaults.proxyPort, 0);
  assert.equal(defaults.allowWrites, false);
  assert.equal(defaults.dryRun, false);
  assert.equal(defaults.runtime.found, true);
  assert.equal(defaults.runtime.source, 'auto');
  assert.equal(defaults.runtime.runtimeDir, '/opt/DeepSeek Harness');

  // Environment variables override defaults
  const fromEnv = parseQaArgs([], {
    env: {
      QA_DSH_RUNTIME: '/custom/dsh',
      QA_STAGE_DIR: '/custom/stage',
      QA_DSH_HOME: '/custom/home',
      QA_DSH_PORT: '45123',
      QA_PROXY_PORT: '45124',
      QA_PROXY_UPSTREAM: 'http://127.0.0.1:9999/',
      QA_ALLOW_WRITES: '1',
    },
    repoRoot: '/workspace/plugin',
    platform: 'linux',
    homedir: '/home/tester',
    exists: (p) => p === '/custom/dsh/deepseek-harness' || p === '/custom/dsh/resources/app.asar',
  });
  assert.equal(fromEnv.stageDir, '/custom/stage');
  assert.equal(fromEnv.qaHome, '/custom/home');
  assert.equal(fromEnv.port, 45123);
  assert.equal(fromEnv.proxyPort, 45124);
  assert.equal(fromEnv.upstream, 'http://127.0.0.1:9999');
  assert.equal(fromEnv.allowWrites, true);
  assert.equal(fromEnv.runtime.found, true);
  assert.equal(fromEnv.runtime.source, 'env');

  // CLI flags take precedence over environment variables
  const fromFlags = parseQaArgs([
    '--dsh-runtime', '/flag/dsh',
    '--stage-dir', '/flag/stage',
    '--qa-home', '/flag/home',
    '--port', '46000',
    '--proxy-port', '46001',
    '--upstream', 'http://127.0.0.1:8888',
    '--dry-run',
  ], {
    env: {
      QA_DSH_RUNTIME: '/custom/dsh',
      QA_STAGE_DIR: '/custom/stage',
      QA_DSH_HOME: '/custom/home',
      QA_DSH_PORT: '45123',
      QA_PROXY_PORT: '45124',
    },
    repoRoot: '/workspace/plugin',
    platform: 'linux',
    homedir: '/home/tester',
    exists: (p) => p === '/flag/dsh/deepseek-harness' || p === '/flag/dsh/resources/app.asar',
  });
  assert.equal(fromFlags.stageDir, '/flag/stage');
  assert.equal(fromFlags.qaHome, '/flag/home');
  assert.equal(fromFlags.port, 46000);
  assert.equal(fromFlags.proxyPort, 46001);
  assert.equal(fromFlags.upstream, 'http://127.0.0.1:8888');
  assert.equal(fromFlags.dryRun, true);
  assert.equal(fromFlags.allowWrites, false);
  assert.equal(fromFlags.runtime.source, 'flag');
  assert.equal(fromFlags.runtime.runtimeDir, '/flag/dsh');

  // Invalid port or upstream fails fast
  assert.throws(() => parseQaArgs(['--port', '99999'], { env: {}, platform: 'linux', repoRoot: '/w', exists: () => false }), /Invalid --port/);
  assert.throws(() => parseQaArgs(['--proxy-port=-1'], { env: {}, platform: 'linux', repoRoot: '/w', exists: () => false }), /Invalid --proxy-port/);
  assert.throws(() => parseQaArgs(['--proxy-port', 'abc'], { env: {}, platform: 'linux', repoRoot: '/w', exists: () => false }), /Invalid --proxy-port/);
  assert.throws(() => parseQaArgs(['--upstream', 'file:///etc/passwd'], { env: {}, platform: 'linux', repoRoot: '/w', exists: () => false }), /must use http or https/);
});

test('cross-platform runtime discovery covers Windows, macOS, and Linux standard locations', () => {
  const winCandidates = getDefaultRuntimeCandidates({
    platform: 'win32',
    env: { LOCALAPPDATA: 'C:\\Users\\tester\\AppData\\Local', PROGRAMFILES: 'C:\\Program Files' },
  });
  assert.ok(winCandidates.includes('C:\\Users\\tester\\AppData\\Local\\Programs\\DeepSeek Harness'));
  assert.ok(winCandidates.includes('C:\\Program Files\\DeepSeek Harness'));

  const macRuntime = resolveDshRuntime({
    platform: 'darwin',
    homedir: '/Users/tester',
    exists: (p) => (
      p === '/Applications/DeepSeek Harness.app/Contents/MacOS/DeepSeek Harness' ||
      p === '/Applications/DeepSeek Harness.app/Contents/Resources/app.asar'
    ),
  });
  assert.equal(macRuntime.found, true);
  assert.equal(macRuntime.runtimeDir, '/Applications/DeepSeek Harness.app');
  assert.equal(macRuntime.executablePath, '/Applications/DeepSeek Harness.app/Contents/MacOS/DeepSeek Harness');
});

test('--dry-run validates stage and runtime without modifying qa-home or spawning DSH', async (t) => {
  const tmp = makeTempDir(t, 'qa-dsh-dryrun-');
  const runtimeDir = createFakeRuntime(tmp);
  const stageDir = createFakeStage(tmp, { withClient: true });
  const qaHome = join(tmp, 'untouched-qa-home');

  const okRun = spawnSync(process.execPath, [
    join(REPO_ROOT, 'scripts', 'qa-dsh.mjs'),
    '--dry-run',
    '--dsh-runtime', runtimeDir,
    '--stage-dir', stageDir,
    '--qa-home', qaHome,
  ], { encoding: 'utf8', windowsHide: true });

  assert.equal(okRun.status, 0, okRun.stderr || okRun.stdout);
  const parsed = JSON.parse(okRun.stdout);
  assert.equal(parsed.dryRun, true);
  assert.equal(parsed.valid, true);
  assert.deepEqual(parsed.errors, []);
  assert.equal(parsed.allowWrites, false);
  assert.equal(parsed.runtime.found, true);
  assert.equal(existsSync(qaHome), false, '--dry-run must not create qa-home');

  // Missing client.js causes --dry-run to exit non-zero with an actionable error
  const stageWithoutClient = createFakeStage(join(tmp, 'missing-client'), { withClient: false });
  let output = '';
  const badCode = await runQaCli([
    '--dry-run',
    '--dsh-runtime', runtimeDir,
    '--stage-dir', stageWithoutClient,
    '--qa-home', qaHome,
  ], {
    env: {},
    stdout: { write(chunk) { output += chunk; } },
    stderr: { write() {} },
  });
  assert.equal(badCode, 1);
  const badSummary = JSON.parse(output);
  assert.equal(badSummary.valid, false);
  assert.ok(badSummary.errors.some((e) => e.includes('client.js')));

  // Missing runtime also fails validation
  const missingRuntimePlan = parseQaArgs([
    '--dry-run',
    '--dsh-runtime', join(tmp, 'nonexistent-dsh'),
    '--stage-dir', stageDir,
    '--qa-home', qaHome,
  ], { env: {} });
  const missingValidation = validateQaPlan(missingRuntimePlan);
  assert.equal(missingValidation.ok, false);
  assert.ok(missingValidation.errors.some((e) => e.includes('DSH runtime not found')));
});

test('prepareQaProfile refuses to overwrite a non-symlink plugin directory', (t) => {
  const tmp = makeTempDir(t, 'qa-dsh-profile-unsafe-');
  const stageDir = createFakeStage(tmp, { withClient: true, version: '0.9.0' });
  const unsafeHome = join(tmp, 'unsafe-home');
  const unsafeProfile = join(unsafeHome, 'profiles', 'web');
  mkdirSync(join(unsafeProfile, 'node_modules', 'dsh-playground'), { recursive: true });
  writeFileSync(join(unsafeProfile, 'package.json'), JSON.stringify({ name: 'dsh-web-profile' }, null, 2));
  assert.throws(
    () => prepareQaProfile({ stageDir, qaHome: unsafeHome, proxyUrl: 'http://127.0.0.1:45555' }),
    /Refusing to replace existing non-link plugin path/,
  );
});

test('prepareQaProfile links plugin, registers bundle in manifest, writes proxy patch, and is idempotent', (t) => {
  const tmp = makeTempDir(t, 'qa-dsh-profile-');
  const stageDir = createFakeStage(tmp, { withClient: true, version: '0.9.0' });
  const qaHome = join(tmp, 'qa-home');
  const profileDir = join(qaHome, 'profiles', 'web');
  mkdirSync(profileDir, { recursive: true });
  writeFileSync(join(profileDir, 'package.json'), JSON.stringify({ name: 'dsh-web-profile', dependencies: {} }, null, 2));

  let prepared;
  try {
    prepared = prepareQaProfile({
      stageDir,
      qaHome,
      proxyUrl: 'http://127.0.0.1:45555',
    });
  } catch (error) {
    if (process.platform === 'win32' && error?.code === 'EPERM') {
      t.skip('Windows junction privilege is unavailable in this sandbox.');
      return;
    }
    throw error;
  }

  assert.equal(lstatSync(prepared.pluginLink).isSymbolicLink(), true);
  assert.equal(realpathSync(prepared.pluginLink), realpathSync(stageDir));

  const manifest = JSON.parse(readFileSync(prepared.manifestPath, 'utf8'));
  assert.equal(manifest.dependencies['dsh-playground'], '0.9.0');
  assert.ok(manifest.dsh.profile.bundles.includes('dsh-playground'));

  const patch = JSON.parse(readFileSync(prepared.patchPath, 'utf8'));
  assert.deepEqual(patch, [{ id: 'playground-competition', config: { baseUrl: 'http://127.0.0.1:45555' } }]);

  // Re-running with the same stageDir is idempotent
  assert.doesNotThrow(() => prepareQaProfile({ stageDir, qaHome, proxyUrl: 'http://127.0.0.1:45555' }));
});

function createTrackedProxyFactory() {
  const state = {
    server: null,
    closeAllConnectionsCalls: 0,
    closeEventFired: false,
  };
  const createProxyServer = (options) => {
    const result = createQaProxyServer(options);
    const { server } = result;
    const origCloseAll = server.closeAllConnections?.bind(server);
    server.closeAllConnections = () => {
      state.closeAllConnectionsCalls += 1;
      return origCloseAll?.();
    };
    server.once('close', () => {
      state.closeEventFired = true;
    });
    state.server = server;
    return result;
  };
  return { createProxyServer, state };
}

function createFakeHost() {
  const host = new EventEmitter();
  host.stdout = new PassThrough();
  host.stderr = new PassThrough();
  host.exitCode = null;
  host.signalCode = null;
  host.killed = false;
  host.kill = () => {
    host.killed = true;
    return true;
  };
  return host;
}

test('runQaCli closes proxyServer cleanly when prepareQaProfile throws', async (t) => {
  const tmp = makeTempDir(t, 'qa-dsh-prepare-throw-');
  const runtimeDir = createFakeRuntime(tmp);
  const stageDir = createFakeStage(tmp, { withClient: true });
  const qaHome = join(tmp, 'qa-home');
  const profileDir = join(qaHome, 'profiles', 'web');
  mkdirSync(join(profileDir, 'node_modules', 'dsh-playground'), { recursive: true });
  writeFileSync(join(profileDir, 'package.json'), JSON.stringify({ name: 'dsh-web-profile' }, null, 2));

  const { createProxyServer, state } = createTrackedProxyFactory();
  let spawnCalled = false;

  await assert.rejects(
    () => runQaCli([
      '--dsh-runtime', runtimeDir,
      '--stage-dir', stageDir,
      '--qa-home', qaHome,
    ], {
      env: {},
      stdout: { write() {} },
      stderr: { write() {} },
      createProxyServer,
      spawnImpl: () => {
        spawnCalled = true;
        return createFakeHost();
      },
    }),
    /Refusing to replace existing non-link plugin path/,
  );

  assert.equal(spawnCalled, false);
  assert.ok(state.server, 'proxyServer should have been created');
  assert.equal(state.server.listening, false, 'proxyServer must be closed when prepareQaProfile throws');
  assert.equal(state.closeEventFired, true);
  assert.ok(state.closeAllConnectionsCalls >= 1);
});

test('runQaCli closes proxyServer cleanly when spawn throws synchronously', async (t) => {
  const tmp = makeTempDir(t, 'qa-dsh-spawn-throw-');
  const runtimeDir = createFakeRuntime(tmp);
  const stageDir = createFakeStage(tmp, { withClient: true });
  const qaHome = join(tmp, 'qa-home');
  const profileDir = join(qaHome, 'profiles', 'web');
  mkdirSync(profileDir, { recursive: true });
  writeFileSync(join(profileDir, 'package.json'), JSON.stringify({ name: 'dsh-web-profile' }, null, 2));

  const { createProxyServer, state } = createTrackedProxyFactory();
  const sigintBefore = process.listenerCount('SIGINT');
  const sigtermBefore = process.listenerCount('SIGTERM');

  await assert.rejects(
    () => runQaCli([
      '--dsh-runtime', runtimeDir,
      '--stage-dir', stageDir,
      '--qa-home', qaHome,
    ], {
      env: {},
      stdout: { write() {} },
      stderr: { write() {} },
      createProxyServer,
      prepareProfile: () => ({
        profileDir,
        pluginLink: join(profileDir, 'node_modules', 'dsh-playground'),
        manifestPath: join(profileDir, 'package.json'),
        patchPath: join(qaHome, 'qa-proxy.patch.json'),
      }),
      spawnImpl: () => {
        throw new Error('simulated spawn failure');
      },
    }),
    /simulated spawn failure/,
  );

  assert.ok(state.server);
  assert.equal(state.server.listening, false, 'proxyServer must be closed when spawn throws');
  assert.equal(state.closeEventFired, true);
  assert.ok(state.closeAllConnectionsCalls >= 1);
  assert.equal(process.listenerCount('SIGINT'), sigintBefore);
  assert.equal(process.listenerCount('SIGTERM'), sigtermBefore);
});

test('runQaCli handles host error event, removes signal listeners, and closes proxyServer', async (t) => {
  const tmp = makeTempDir(t, 'qa-dsh-host-error-');
  const runtimeDir = createFakeRuntime(tmp);
  const stageDir = createFakeStage(tmp, { withClient: true });
  const qaHome = join(tmp, 'qa-home');
  const profileDir = join(qaHome, 'profiles', 'web');
  mkdirSync(profileDir, { recursive: true });
  writeFileSync(join(profileDir, 'package.json'), JSON.stringify({ name: 'dsh-web-profile' }, null, 2));

  const { createProxyServer, state } = createTrackedProxyFactory();
  const fakeHost = createFakeHost();
  const sigintBefore = process.listenerCount('SIGINT');
  const sigtermBefore = process.listenerCount('SIGTERM');
  let errOut = '';

  const exitCode = await runQaCli([
    '--dsh-runtime', runtimeDir,
    '--stage-dir', stageDir,
    '--qa-home', qaHome,
  ], {
    env: {},
    stdout: { write() {} },
    stderr: { write(chunk) { errOut += chunk; } },
    createProxyServer,
    prepareProfile: () => ({
      profileDir,
      pluginLink: join(profileDir, 'node_modules', 'dsh-playground'),
      manifestPath: join(profileDir, 'package.json'),
      patchPath: join(qaHome, 'qa-proxy.patch.json'),
    }),
    spawnImpl: () => {
      setImmediate(() => {
        fakeHost.emit('error', Object.assign(new Error('spawn ENOENT'), { code: 'ENOENT' }));
      });
      return fakeHost;
    },
  });

  assert.equal(exitCode, 1);
  assert.match(errOut, /\[qa-dsh\] Failed to start DSH host: spawn ENOENT/);
  assert.ok(state.server);
  assert.equal(state.server.listening, false, 'proxyServer must be closed when host emits error');
  assert.equal(state.closeEventFired, true);
  assert.ok(state.closeAllConnectionsCalls >= 1);
  assert.equal(process.listenerCount('SIGINT'), sigintBefore);
  assert.equal(process.listenerCount('SIGTERM'), sigtermBefore);
});

test('runQaCli buffers host stdout by newline before matching the ready URL', async (t) => {
  const tmp = makeTempDir(t, 'qa-dsh-stdout-buffer-');
  const runtimeDir = createFakeRuntime(tmp);
  const stageDir = createFakeStage(tmp, { withClient: true });
  const qaHome = join(tmp, 'qa-home');
  const profileDir = join(qaHome, 'profiles', 'web');
  mkdirSync(profileDir, { recursive: true });
  writeFileSync(join(profileDir, 'package.json'), JSON.stringify({ name: 'dsh-web-profile' }, null, 2));

  const { createProxyServer, state } = createTrackedProxyFactory();
  const fakeHost = createFakeHost();
  const sigintBefore = process.listenerCount('SIGINT');
  const sigtermBefore = process.listenerCount('SIGTERM');
  let out = '';

  const exitCode = await runQaCli([
    '--dsh-runtime', runtimeDir,
    '--stage-dir', stageDir,
    '--qa-home', qaHome,
  ], {
    env: {},
    stdout: { write(chunk) { out += chunk; } },
    stderr: { write() {} },
    createProxyServer,
    prepareProfile: () => ({
      profileDir,
      pluginLink: join(profileDir, 'node_modules', 'dsh-playground'),
      manifestPath: join(profileDir, 'package.json'),
      patchPath: join(qaHome, 'qa-proxy.patch.json'),
    }),
    spawnImpl: () => {
      setImmediate(() => {
        fakeHost.stdout.write('\x1b[32mListening at http://127.0.0.1:41234/?token=abc');
        assert.equal(out.includes('QA DSH Ready'), false, 'partial chunk without newline must not emit a truncated URL');
        setImmediate(() => {
          fakeHost.stdout.write('def_full_token\x1b[0m\r\n');
          fakeHost.stdout.end();
          fakeHost.exitCode = 0;
          fakeHost.emit('exit', 0);
        });
      });
      return fakeHost;
    },
  });

  assert.equal(exitCode, 0);
  assert.ok(
    out.includes('[qa-dsh] QA DSH Ready : http://127.0.0.1:41234/?token=abcdef_full_token\n'),
    `Expected full token in ready banner, got:\n${out}`,
  );
  assert.equal(state.server.listening, false);
  assert.equal(state.closeEventFired, true);
  assert.equal(process.listenerCount('SIGINT'), sigintBefore);
  assert.equal(process.listenerCount('SIGTERM'), sigtermBefore);
});
