// Isolated local QA launcher for dsh-playground.
//
// Starts:
//   1. A local read-through Playground QA proxy that blocks all non-GET/HEAD
//      requests with HTTP 403 (`write_blocked_by_qa_proxy`) unless
//      `--allow-writes` is explicitly passed.
//   2. An isolated DSH `web` profile under `--qa-home` (default: `<repo>/.qa-dsh`)
//      linking `dsh-playground` directly to `--stage-dir` (default: repo root)
//      so local edits only need `npm run build:client` and a restart.

import { spawn, spawnSync } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path, { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const DEFAULT_REPO_ROOT = resolve(fileURLToPath(new URL('../', import.meta.url)));
export const DEFAULT_UPSTREAM = 'https://play.bohrium.com';
const FORWARDED_REQUEST_HEADERS = ['authorization', 'accept', 'accept-language', 'content-type', 'user-agent'];
const HOP_BY_HOP_HEADERS = new Set(['transfer-encoding', 'content-encoding', 'connection', 'keep-alive']);

const HELP_TEXT = `Usage: npm run qa:dsh -- [options]

Launch an isolated DSH web profile linked to this plugin checkout behind a
write-blocking local QA proxy (GET/HEAD pass through; mutations return HTTP 403).

Options:
  --dsh-runtime <dir>   DeepSeek Harness install directory (env: QA_DSH_RUNTIME)
  --stage-dir <dir>     Plugin checkout to link (env: QA_STAGE_DIR, default: repo root)
  --qa-home <dir>       Isolated DSH_HOME directory (env: QA_DSH_HOME, default: <repo>/.qa-dsh)
  --port <number>       DSH web host port (env: QA_DSH_PORT, default: 0 = ephemeral)
  --proxy-port <number> Local QA proxy port (env: QA_PROXY_PORT, default: 0 = ephemeral)
  --upstream <url>      Upstream Playground API base URL (env: QA_PROXY_UPSTREAM, default: ${DEFAULT_UPSTREAM})
  --allow-writes        Forward non-GET/HEAD requests upstream (env: QA_ALLOW_WRITES=1; OFF by default)
  --dry-run             Validate resolved paths and runtime without starting proxy or DSH
  --setup-only          Prepare isolated profile, plugin link, and proxy patch, then exit
  -h, --help            Show this help message
`;

function pathApi(platform) {
  return platform === 'win32' ? path.win32 : path.posix;
}

export function getDefaultRuntimeCandidates({
  platform = process.platform,
  env = process.env,
  homedir = os.homedir(),
} = {}) {
  const p = pathApi(platform);
  const candidates = [];
  if (platform === 'win32') {
    if (env.LOCALAPPDATA) {
      candidates.push(p.join(env.LOCALAPPDATA, 'Programs', 'DeepSeek Harness'));
      candidates.push(p.join(env.LOCALAPPDATA, 'DeepSeek Harness'));
    }
    candidates.push(p.join(env.PROGRAMFILES || 'C:\\Program Files', 'DeepSeek Harness'));
    candidates.push(p.join(env['PROGRAMFILES(X86)'] || 'C:\\Program Files (x86)', 'DeepSeek Harness'));
  } else if (platform === 'darwin') {
    candidates.push('/Applications/DeepSeek Harness.app');
    if (homedir) candidates.push(p.join(homedir, 'Applications', 'DeepSeek Harness.app'));
  } else {
    candidates.push('/opt/DeepSeek Harness');
    candidates.push('/usr/lib/deepseek-harness');
    if (homedir) candidates.push(p.join(homedir, '.local', 'share', 'DeepSeek Harness'));
  }
  return [...new Set(candidates)];
}

export function inspectRuntimeDir(dir, {
  platform = process.platform,
  exists = existsSync,
} = {}) {
  const p = pathApi(platform);
  let executablePath;
  let resourcesDir;

  if (platform === 'win32') {
    executablePath = p.join(dir, 'DeepSeek Harness.exe');
    resourcesDir = p.join(dir, 'resources');
  } else if (platform === 'darwin') {
    const appExecutable = p.join(dir, 'Contents', 'MacOS', 'DeepSeek Harness');
    const contentsExecutable = p.join(dir, 'MacOS', 'DeepSeek Harness');
    if (dir.endsWith('.app') || exists(appExecutable)) {
      executablePath = appExecutable;
      resourcesDir = p.join(dir, 'Contents', 'Resources');
    } else {
      executablePath = contentsExecutable;
      resourcesDir = p.join(dir, 'Resources');
    }
  } else {
    const candidates = [p.join(dir, 'deepseek-harness'), p.join(dir, 'DeepSeek Harness')];
    executablePath = candidates.find((candidate) => exists(candidate)) || candidates[0];
    resourcesDir = p.join(dir, 'resources');
  }

  const asarPath = p.join(resourcesDir, 'app.asar');
  const cliPath = p.join(asarPath, 'dsh', 'node_modules', '@deepseek-ai', 'dsh-desktop-host', 'lib', 'cli.js');
  const valid = Boolean(exists(executablePath) && exists(asarPath));
  return { valid, runtimeDir: dir, executablePath, resourcesDir, asarPath, cliPath };
}

export function resolveDshRuntime({
  runtimeDir,
  source = 'auto',
  platform = process.platform,
  env = process.env,
  homedir = os.homedir(),
  exists = existsSync,
} = {}) {
  const p = pathApi(platform);
  if (runtimeDir) {
    const resolvedDir = p.resolve(runtimeDir);
    const inspected = inspectRuntimeDir(resolvedDir, { platform, exists });
    return {
      found: inspected.valid,
      source,
      runtimeDir: resolvedDir,
      executablePath: inspected.executablePath,
      resourcesDir: inspected.resourcesDir,
      asarPath: inspected.asarPath,
      cliPath: inspected.cliPath,
      searched: [resolvedDir],
    };
  }

  const candidates = getDefaultRuntimeCandidates({ platform, env, homedir });
  for (const candidate of candidates) {
    const inspected = inspectRuntimeDir(candidate, { platform, exists });
    if (inspected.valid) {
      return {
        found: true,
        source: 'auto',
        runtimeDir: candidate,
        executablePath: inspected.executablePath,
        resourcesDir: inspected.resourcesDir,
        asarPath: inspected.asarPath,
        cliPath: inspected.cliPath,
        searched: candidates,
      };
    }
  }

  return {
    found: false,
    source: 'auto',
    runtimeDir: null,
    executablePath: null,
    resourcesDir: null,
    asarPath: null,
    cliPath: null,
    searched: candidates,
  };
}

function parsePort(raw, label) {
  if (raw === undefined || raw === null || raw === '') return 0;
  const text = String(raw).trim();
  if (!/^(?:0|[1-9][0-9]*)$/.test(text)) {
    throw new Error(`[qa-dsh] Invalid ${label}: ${raw} (expected integer 0-65535).`);
  }
  const value = Number(text);
  if (value > 65535) {
    throw new Error(`[qa-dsh] Invalid ${label}: ${raw} (expected integer 0-65535).`);
  }
  return value;
}

function parseUpstreamUrl(raw) {
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error(`[qa-dsh] Invalid upstream URL: ${raw}`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`[qa-dsh] Upstream URL must use http or https: ${raw}`);
  }
  return parsed.toString().replace(/\/+$/, '');
}

export function parseQaArgs(argv = process.argv.slice(2), {
  env = process.env,
  repoRoot = DEFAULT_REPO_ROOT,
  platform = process.platform,
  homedir = os.homedir(),
  exists = existsSync,
} = {}) {
  const { values } = parseArgs({
    args: argv,
    strict: true,
    allowPositionals: false,
    options: {
      'dsh-runtime': { type: 'string' },
      'stage-dir': { type: 'string' },
      'qa-home': { type: 'string' },
      port: { type: 'string' },
      'proxy-port': { type: 'string' },
      upstream: { type: 'string' },
      'allow-writes': { type: 'boolean', default: false },
      'dry-run': { type: 'boolean', default: false },
      'setup-only': { type: 'boolean', default: false },
      help: { type: 'boolean', short: 'h', default: false },
    },
  });

  const p = pathApi(platform);
  const stageDir = p.resolve(values['stage-dir'] || env.QA_STAGE_DIR || repoRoot);
  const qaHome = p.resolve(values['qa-home'] || env.QA_DSH_HOME || p.join(repoRoot, '.qa-dsh'));
  const port = parsePort(values.port ?? env.QA_DSH_PORT, '--port');
  const proxyPort = parsePort(values['proxy-port'] ?? env.QA_PROXY_PORT ?? env.DEV_PROXY_PORT, '--proxy-port');
  const upstream = parseUpstreamUrl(values.upstream || env.QA_PROXY_UPSTREAM || env.DEV_PROXY_UPSTREAM || DEFAULT_UPSTREAM);
  const allowWrites = Boolean(values['allow-writes'] || env.QA_ALLOW_WRITES === '1');
  const explicitRuntime = values['dsh-runtime'] || env.QA_DSH_RUNTIME || '';
  const runtimeSource = values['dsh-runtime'] ? 'flag' : (env.QA_DSH_RUNTIME ? 'env' : 'auto');
  const runtime = resolveDshRuntime({
    runtimeDir: explicitRuntime || undefined,
    source: runtimeSource,
    platform,
    env,
    homedir,
    exists,
  });

  return {
    help: Boolean(values.help),
    dryRun: Boolean(values['dry-run']),
    setupOnly: Boolean(values['setup-only']),
    allowWrites,
    port,
    proxyPort,
    upstream,
    stageDir,
    qaHome,
    runtime,
  };
}

export function validateQaPlan(plan, {
  platform = process.platform,
  exists = existsSync,
} = {}) {
  const p = pathApi(platform);
  const errors = [];
  const stagePkg = p.join(plan.stageDir, 'package.json');
  const stageClient = p.join(plan.stageDir, 'client.js');

  if (!exists(stagePkg)) {
    errors.push(`Stage directory is missing package.json: ${stagePkg}`);
  }
  if (!exists(stageClient)) {
    errors.push(`Stage directory is missing built client.js: ${stageClient}. Run "npm run build:client" first.`);
  }
  if (!plan.runtime?.found) {
    const searched = (plan.runtime?.searched || []).join(', ');
    errors.push(`DSH runtime not found (searched: ${searched || 'none'}). Set QA_DSH_RUNTIME or pass --dsh-runtime <dir>.`);
  }

  return { ok: errors.length === 0, errors };
}

export function createQaProxyServer({
  upstream = DEFAULT_UPSTREAM,
  allowWrites = false,
  fetchImpl = globalThis.fetch,
} = {}) {
  const base = parseUpstreamUrl(upstream);
  const upstreamOrigin = new URL(base).origin;
  const writesAllowed = Boolean(allowWrites);

  const server = http.createServer(async (req, res) => {
    const method = (req.method || 'GET').toUpperCase();
    const urlPath = req.url || '/';

    if (urlPath === '/__qa' || urlPath === '/__qa/' || urlPath === '/__dev' || urlPath === '/__dev/') {
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({
        ok: true,
        upstream: base,
        allowWrites: writesAllowed,
        writeMode: writesAllowed ? 'allow' : 'block',
      }));
      return;
    }

    if (method !== 'GET' && method !== 'HEAD' && !writesAllowed) {
      res.writeHead(403, { 'content-type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({
        error: 'write_blocked_by_qa_proxy',
        method,
        path: urlPath,
      }));
      return;
    }

    let target;
    try {
      target = new URL(urlPath, `${base}/`);
    } catch {
      res.writeHead(400, { 'content-type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: 'invalid_proxy_path', path: urlPath }));
      return;
    }

    if (target.origin !== upstreamOrigin) {
      res.writeHead(400, { 'content-type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: 'invalid_proxy_path', path: urlPath }));
      return;
    }

    try {
      const headers = {};
      for (const key of FORWARDED_REQUEST_HEADERS) {
        if (req.headers[key]) headers[key] = req.headers[key];
      }

      const chunks = [];
      if (method !== 'GET' && method !== 'HEAD') {
        for await (const chunk of req) chunks.push(chunk);
      }

      const upstreamRes = await fetchImpl(target, {
        method,
        headers,
        body: chunks.length ? Buffer.concat(chunks) : undefined,
        redirect: 'manual',
      });

      const outHeaders = {};
      for (const [k, v] of upstreamRes.headers.entries()) {
        if (HOP_BY_HOP_HEADERS.has(k.toLowerCase())) continue;
        outHeaders[k] = v;
      }

      if (method === 'HEAD') {
        await upstreamRes.body?.cancel();
        res.writeHead(upstreamRes.status, outHeaders);
        res.end();
        return;
      }

      const buf = Buffer.from(await upstreamRes.arrayBuffer());
      outHeaders['content-length'] = String(buf.length);
      res.writeHead(upstreamRes.status, outHeaders);
      res.end(buf);
    } catch (err) {
      res.writeHead(502, { 'content-type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({
        error: 'proxy_error',
        message: String(err?.message || err),
      }));
    }
  });

  return { server };
}

export function prepareQaProfile({
  stageDir,
  qaHome,
  proxyUrl,
  platform = process.platform,
}) {
  const profileDir = join(qaHome, 'profiles', 'web');
  const manifestPath = join(profileDir, 'package.json');
  if (!existsSync(manifestPath)) {
    throw new Error(`[qa-dsh] Isolated web profile manifest not found: ${manifestPath}`);
  }

  const realHome = realpathSync(qaHome);
  if (relative(realHome, realpathSync(profileDir)) !== join('profiles', 'web')) {
    throw new Error(`[qa-dsh] Refusing profile outside the expected QA home path: ${profileDir}`);
  }

  const nodeModulesDir = join(profileDir, 'node_modules');
  mkdirSync(nodeModulesDir, { recursive: true });
  if (relative(realHome, realpathSync(nodeModulesDir)) !== join('profiles', 'web', 'node_modules')) {
    throw new Error(`[qa-dsh] Refusing node_modules outside the expected QA profile path: ${nodeModulesDir}`);
  }

  const pluginLink = join(nodeModulesDir, 'dsh-playground');
  const realStage = realpathSync(stageDir);
  const pluginStat = lstatSync(pluginLink, { throwIfNoEntry: false });
  if (pluginStat) {
    if (!pluginStat.isSymbolicLink()) {
      throw new Error(`[qa-dsh] Refusing to replace existing non-link plugin path: ${pluginLink}`);
    }
    if (relative(realStage, realpathSync(pluginLink)) !== '') {
      throw new Error(`[qa-dsh] Refusing plugin link pointing to a different target: ${pluginLink}`);
    }
  } else {
    symlinkSync(realStage, pluginLink, platform === 'win32' ? 'junction' : 'dir');
  }

  const stagePkg = JSON.parse(readFileSync(join(stageDir, 'package.json'), 'utf8'));
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8').replace(/^\uFEFF/, ''));
  manifest.dependencies ||= {};
  manifest.dependencies['dsh-playground'] = stagePkg.version;
  manifest.dsh ||= {};
  manifest.dsh.profile ||= {};
  manifest.dsh.profile.bundles ||= [];
  if (!manifest.dsh.profile.bundles.includes('dsh-playground')) {
    manifest.dsh.profile.bundles.push('dsh-playground');
  }
  writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n', 'utf8');

  const patchPath = join(qaHome, 'qa-proxy.patch.json');
  writeFileSync(patchPath, JSON.stringify([
    { id: 'playground-competition', config: { baseUrl: proxyUrl } },
  ], null, 2) + '\n', 'utf8');

  return { profileDir, pluginLink, manifestPath, patchPath };
}

export async function runQaCli(argv = process.argv.slice(2), {
  env = process.env,
  repoRoot = DEFAULT_REPO_ROOT,
  platform = process.platform,
  homedir = os.homedir(),
  exists = existsSync,
  stdout = process.stdout,
  stderr = process.stderr,
  createProxyServer = createQaProxyServer,
  prepareProfile = prepareQaProfile,
  spawnImpl = spawn,
} = {}) {
  const plan = parseQaArgs(argv, { env, repoRoot, platform, homedir, exists });
  if (plan.help) {
    stdout.write(HELP_TEXT);
    return 0;
  }

  const validation = validateQaPlan(plan, { platform, exists });
  if (plan.dryRun) {
    const summary = {
      dryRun: true,
      valid: validation.ok,
      errors: validation.errors,
      stageDir: plan.stageDir,
      qaHome: plan.qaHome,
      port: plan.port,
      proxyPort: plan.proxyPort,
      upstream: plan.upstream,
      allowWrites: plan.allowWrites,
      runtime: {
        found: plan.runtime.found,
        source: plan.runtime.source,
        runtimeDir: plan.runtime.runtimeDir,
        executablePath: plan.runtime.executablePath,
        asarPath: plan.runtime.asarPath,
      },
    };
    stdout.write(JSON.stringify(summary, null, 2) + '\n');
    return validation.ok ? 0 : 1;
  }

  if (!validation.ok) {
    for (const error of validation.errors) stderr.write(`[qa-dsh] ${error}\n`);
    return 1;
  }

  mkdirSync(plan.qaHome, { recursive: true });
  const profileDir = join(plan.qaHome, 'profiles', 'web');
  const manifestPath = join(profileDir, 'package.json');
  const hostEnv = {
    ...env,
    DSH_HOME: plan.qaHome,
    ELECTRON_RUN_AS_NODE: '1',
    DSH_TELEMETRY_DISABLED: '1',
  };

  if (!existsSync(manifestPath)) {
    stdout.write('[qa-dsh] Bootstrapping isolated QA web profile (one-time)...\n');
    const boot = spawnSync(
      plan.runtime.executablePath,
      ['--expose-internals', plan.runtime.cliPath, '--profile', 'web', '--dump-default-config'],
      {
        cwd: plan.qaHome,
        env: hostEnv,
        encoding: 'utf8',
        windowsHide: true,
        timeout: 60_000,
      },
    );
    if (boot.error) throw boot.error;
    if (boot.status !== 0) {
      stderr.write(`[qa-dsh] Profile bootstrap failed: ${boot.stderr || boot.stdout}\n`);
      return 1;
    }
  }

  if (plan.setupOnly) {
    const placeholderUrl = `http://127.0.0.1:${plan.proxyPort || 0}`;
    const prepared = prepareProfile({
      stageDir: plan.stageDir,
      qaHome: plan.qaHome,
      proxyUrl: placeholderUrl,
      platform,
    });
    stdout.write(`[qa-dsh] Profile ready: ${prepared.profileDir}\n`);
    stdout.write(`[qa-dsh] Linked plugin: ${prepared.pluginLink} -> ${plan.stageDir}\n`);
    stdout.write('[qa-dsh] --setup-only complete.\n');
    return 0;
  }

  const { server: proxyServer } = createProxyServer({
    upstream: plan.upstream,
    allowWrites: plan.allowWrites,
  });

  await new Promise((resolveListen, rejectListen) => {
    const onListenError = (err) => rejectListen(err);
    proxyServer.once('error', onListenError);
    proxyServer.listen(plan.proxyPort, '127.0.0.1', () => {
      proxyServer.off('error', onListenError);
      resolveListen();
    });
  });

  const closeProxy = () => new Promise((resolveClose) => {
    proxyServer.closeAllConnections?.();
    if (!proxyServer.listening) {
      resolveClose();
      return;
    }
    proxyServer.close(() => resolveClose());
  });

  let proxyUrl;
  let prepared;
  let host;
  try {
    const address = proxyServer.address();
    const actualProxyPort = typeof address === 'object' && address ? address.port : plan.proxyPort;
    proxyUrl = `http://127.0.0.1:${actualProxyPort}`;
    prepared = prepareProfile({
      stageDir: plan.stageDir,
      qaHome: plan.qaHome,
      proxyUrl,
      platform,
    });

    stdout.write(`[qa-dsh] Profile ready: ${prepared.profileDir}\n`);
    stdout.write(`[qa-dsh] Linked plugin: ${prepared.pluginLink} -> ${plan.stageDir}\n`);
    stdout.write(`[qa-proxy] Listening on ${proxyUrl} (writeMode=${plan.allowWrites ? 'allow' : 'block'})\n`);
    stdout.write(`[qa-proxy] Status endpoint: ${proxyUrl}/__qa/\n`);

    host = spawnImpl(plan.runtime.executablePath, [
      '--expose-internals',
      plan.runtime.cliPath,
      '--profile', 'web',
      '--patch', prepared.patchPath,
      '--no-open',
      '--host', '127.0.0.1',
      '--port', String(plan.port),
    ], {
      cwd: prepared.profileDir,
      env: { ...hostEnv, PLAYGROUND_API_BASE: proxyUrl },
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
  } catch (err) {
    await closeProxy();
    throw err;
  }

  const urlPattern = /http:\/\/127\.0\.0\.1:\d+\/\?token=[^\s\x1b]+/;
  let announced = false;
  let stdoutBuffer = '';
  const checkReadyLine = (rawLine) => {
    if (announced) return;
    const line = rawLine.replace(/\x1b\[[0-9;]*m/g, '');
    const match = line.match(urlPattern);
    if (match) {
      announced = true;
      stdout.write('\n============================================================\n');
      stdout.write(`[qa-dsh] QA DSH Ready : ${match[0]}\n`);
      stdout.write(`[qa-dsh] Proxy Status : ${proxyUrl}/__qa/\n`);
      stdout.write(`[qa-dsh] Write Mode   : ${plan.allowWrites ? 'ALLOW (--allow-writes)' : 'BLOCK (HTTP 403 on mutations)'}\n`);
      stdout.write('============================================================\n');
      stdout.write('Press Ctrl+C to stop both QA DSH and the local QA proxy.\n');
    }
  };
  host.stdout?.on('data', (chunk) => {
    if (announced) return;
    stdoutBuffer += chunk.toString('utf8');
    let newlineIndex = stdoutBuffer.indexOf('\n');
    while (newlineIndex !== -1) {
      const line = stdoutBuffer.slice(0, newlineIndex);
      stdoutBuffer = stdoutBuffer.slice(newlineIndex + 1);
      checkReadyLine(line);
      if (announced) {
        stdoutBuffer = '';
        return;
      }
      newlineIndex = stdoutBuffer.indexOf('\n');
    }
  });
  host.stdout?.on('end', () => {
    if (!announced && stdoutBuffer) {
      checkReadyLine(stdoutBuffer);
      stdoutBuffer = '';
    }
  });
  host.stderr?.on('data', (chunk) => stderr.write(chunk));

  return await new Promise((resolveExit) => {
    let closed = false;
    const onSigint = () => shutdown(0);
    const onSigterm = () => shutdown(0);
    const shutdown = (code = 0) => {
      if (closed) return;
      closed = true;
      process.off('SIGINT', onSigint);
      process.off('SIGTERM', onSigterm);
      if (host.exitCode === null && host.signalCode == null) host.kill?.();
      proxyServer.closeAllConnections?.();
      if (proxyServer.listening) {
        proxyServer.close(() => resolveExit(code));
      } else {
        resolveExit(code);
      }
    };
    process.once('SIGINT', onSigint);
    process.once('SIGTERM', onSigterm);
    host.once('error', (err) => {
      stderr.write(`[qa-dsh] Failed to start DSH host: ${err.message}\n`);
      shutdown(1);
    });
    host.once('exit', (code) => shutdown(code ?? 0));
  });
}

const isMain = Boolean(process.argv[1]) && (
  process.platform === 'win32'
    ? resolve(process.argv[1]).toLowerCase() === resolve(fileURLToPath(import.meta.url)).toLowerCase()
    : resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))
);

if (isMain) {
  runQaCli().then((code) => {
    process.exitCode = code;
  }).catch((err) => {
    process.stderr.write(`${err?.message || err}\n`);
    process.exitCode = 1;
  });
}
