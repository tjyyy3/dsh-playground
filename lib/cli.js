import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { mkdtemp, readFile, realpath, rm, stat } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { dirname, extname, isAbsolute, join, resolve } from 'node:path';
import { DEFAULT_BASE_URL, normalizeApiBase } from './api.js';
import { createReadCache, scopeHashFor } from './read-cache.js';
import { windowsJobLaunch } from './windows-process.js';

export const DEFAULT_CLI_CREDENTIALS_PATH = join(homedir(), '.config', 'playground', 'credentials.env');

function decodeEnvValue(value) {
  if (value.startsWith("'") && value.endsWith("'")) return value.slice(1, -1).replace(/'\"'\"'/g, "'");
  if (value.startsWith('"') && value.endsWith('"')) return value.slice(1, -1);
  return value;
}

export async function readCliCredential(name, credentialsPath = DEFAULT_CLI_CREDENTIALS_PATH) {
  const text = await readFile(credentialsPath, 'utf8').catch(() => '');
  const match = text.match(new RegExp(`^${name}=(.*)$`, 'm'));
  return match?.[1] ? decodeEnvValue(match[1].trim()) : '';
}

/** The credentials file path for display, with the home directory written as `~`. */
export function displayCredentialsPath(credentialsPath = DEFAULT_CLI_CREDENTIALS_PATH, home = homedir()) {
  const path = String(credentialsPath || '');
  const base = String(home || '').replace(/[\\/]+$/, '');
  if (!base) return path;
  const same = process.platform === 'win32' ? (a, b) => a.toLowerCase() === b.toLowerCase() : (a, b) => a === b;
  if (same(path, base)) return '~';
  const head = path.slice(0, base.length);
  return same(head, base) && /^[\\/]/.test(path.slice(base.length)) ? `~${path.slice(base.length)}` : path;
}

function cliBaseUrl(baseUrl) {
  return String(baseUrl || '').replace(/\/api\/?$/, '');
}

function taskUploadTarget(baseUrl) {
  const worker = process.env.PLAYGROUND_WORKER_API_BASE;
  const workerSite = process.env.PLAYGROUND_WORKER_SITE_BASE;
  try {
    const site = normalizeApiBase(baseUrl);
    if (!worker && !workerSite && site === normalizeApiBase(DEFAULT_BASE_URL)) return '';
    if (!worker || !workerSite || normalizeApiBase(workerSite) !== site || /[?#]/.test(worker)) return null;
    const url = new URL(worker);
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) return null;
    return url.href.replace(/\/+$/, '');
  } catch { return null; }
}

function cliError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

// `started` tells callers whether a CLI process ever existed. When it is false, nothing can have
// reached the platform.
function markStarted(error, started) {
  if (error !== null && typeof error === 'object') error.started = started;
  return error;
}

// Callers classify these streams; they must not show or record them. Non-enumerable, so
// serializing or logging the error does not copy the CLI output.
function withStreams(error, stdout, stderr) {
  return Object.defineProperties(error, {
    stdout: { value: stdout, writable: true, configurable: true },
    stderr: { value: stderr, writable: true, configurable: true },
  });
}

const isRunning = (child) => child.pid !== undefined && child.exitCode === null && child.signalCode === null;

// POSIX CLIs lead their own process group, so a host that exits no longer takes them along with
// its terminal. Live groups are tracked and sent SIGTERM from a single exit hook, which can only
// run synchronous code. Children leave the registry when they close.
const liveChildren = new Set();
let exitHookInstalled = false;
function trackGroup(child) {
  if (process.platform === 'win32' || child.pid === undefined) return;
  if (!exitHookInstalled) {
    exitHookInstalled = true;
    process.once('exit', () => {
      for (const live of liveChildren) {
        try { process.kill(-live.pid, 'SIGTERM'); } catch { /* already gone */ }
      }
    });
  }
  liveChildren.add(child);
  child.once('close', () => liveChildren.delete(child));
}

// The group exists while any member is alive; ESRCH means it is gone and its id may be reused.
function groupExists(pid) {
  try { process.kill(-pid, 0); return true; } catch (error) { return error.code !== 'ESRCH'; }
}

// Ends the child and everything it started. `terminated` is false when the child had already
// exited, so a recycled PID is never signalled as a child. Windows kills the whole tree with
// taskkill and falls back to child.kill() if taskkill fails; `expire()` is the last resort once the
// grace period is over, and only acts after taskkill has finished. POSIX children lead their own process group: SIGTERM goes to the group,
// and SIGKILL follows after `graceMs` for processes that ignore it, only while the group still
// exists. A child that exited while its children still hold the output pipes gets the same
// signals but is not counted as terminated, so its own exit code is kept.
function terminate(child, graceMs) {
  const terminated = isRunning(child);
  if (process.platform === 'win32') {
    if (!terminated) return { terminated, expire() {} };
    const taskkill = join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'taskkill.exe');
    const killer = spawn(taskkill, ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
    // taskkill finds the descendants through their parent id, so the root must not be killed while
    // it may still be walking the tree: that would orphan everything below the root. Every
    // child.kill() here therefore runs only after taskkill has exited or failed to start.
    // run() can return at the end of the grace period before a slow taskkill has finished. The
    // exit handler still fires afterwards and falls back to child.kill() if taskkill failed.
    let killerDone = false;
    killer.on('error', () => {
      killerDone = true;
      if (isRunning(child)) child.kill();
    });
    killer.once('exit', (code) => {
      killerDone = true;
      if (code !== 0 && isRunning(child)) child.kill();
    });
    return { terminated, expire() { if (killerDone && isRunning(child)) child.kill(); } };
  }
  if (child.pid === undefined || (!terminated && !groupExists(child.pid))) return { terminated, expire() {} };
  const signalGroup = (name) => {
    try { process.kill(-child.pid, name); } catch { child.kill(name); }
  };
  signalGroup('SIGTERM');
  const killTimer = setTimeout(() => {
    if (groupExists(child.pid)) signalGroup('SIGKILL');
  }, graceMs);
  killTimer.unref();
  return { terminated, expire() {} };
}

const isFile = (path) => {
  try { return statSync(path).isFile(); } catch { return false; }
};

const MAX_STDERR_BYTES = 256 * 1024;
const STDERR_TRUNCATED = '\n[stderr truncated]';
const VERSION_TIMEOUT_MS = 10000;
const GUIDE_LIMIT = 32 * 1024;
const UPDATE_TTL_MS = 3600000;
const UPDATE_FAILED_TTL_MS = 300000;
const VERSION_RECHECK_MS = 30000;
export const AUTH_STATUS_TTL_MS = 60_000;

const VERSION_TEXT = /^\d+(?:\.\d+){1,3}(?:-[0-9A-Za-z.]{1,20})?$/;
const versionText = (value) => typeof value === 'string' && VERSION_TEXT.test(value.trim()) ? value.trim() : undefined;

/** Normalize a checkVersion() outcome into a safe diagnostic string: 'x.y.z', 'not_found', or 'unknown'. */
export function cliDiagnosticVersion(result) {
  if (result?.status === 'runnable') {
    const parsed = versionText(result.version);
    if (parsed) return parsed;
  }
  if (result?.status === 'not_found') return 'not_found';
  return 'unknown';
}

/** Compares dotted numeric versions; a pre-release suffix sorts before its release. */
export function compareVersions(a, b) {
  const parts = (value) => value.split('-')[0].split('.').map(Number);
  const [left, right] = [parts(a), parts(b)];
  for (let index = 0; index < Math.max(left.length, right.length); index += 1) {
    const difference = (left[index] || 0) - (right[index] || 0);
    if (difference) return Math.sign(difference);
  }
  return Number(b.includes('-')) - Number(a.includes('-'));
}

/**
 * Reads the CLI's "Playground CLI x is outdated; latest is y." notice. Only the two version numbers
 * are kept, and only when they look like versions, so no other CLI text is carried along.
 */
export function parseCliUpdate(text) {
  const match = String(text || '').match(/Playground CLI (\S{1,40}) is outdated; latest is (\S{1,40}?)\.?(?:\s|$)/);
  const current = versionText(match?.[1]);
  const latest = versionText(match?.[2]);
  return current && latest ? { current, latest } : undefined;
}

// PATH entries are separated by ';', but an entry may be quoted and contain ';' itself.
function splitWindowsPath(value) {
  const entries = [];
  let entry = '';
  let quoted = false;
  for (const character of String(value || '')) {
    if (character === '"') quoted = !quoted;
    else if (character === ';' && !quoted) {
      entries.push(entry);
      entry = '';
    } else entry += character;
  }
  entries.push(entry);
  return entries.map((item) => item.trim()).filter(Boolean);
}

const windowsExtensions = () => String(process.env.PATHEXT || '.COM;.EXE;.BAT;.CMD')
  .split(';').map((item) => item.trim()).filter(Boolean);

const hasSlash = (command) => /[\\/]/.test(command);

// Look the command up with PATH and PATHEXT, never in the current directory. A command with a
// slash is resolved against `base`, the directory the CLI will run in, as POSIX does. `where` is
// not used: it prints paths in the console code page, which garbles non-ASCII directory names.
function findWindowsCommand(command, base) {
  const names = [...(extname(command) ? [command] : []), ...windowsExtensions().map((extension) => command + extension)];
  const directories = hasSlash(command) ? [base ?? ''] : splitWindowsPath(process.env.PATH);
  for (const directory of directories) {
    for (const name of names) {
      const path = resolve(directory, name);
      if (isFile(path)) return path;
    }
  }
  return undefined;
}

// npm and pnpm shims run node on a quoted script path relative to the shim, followed by `%*`.
// Any other wrapper may set variables or add arguments, so it is left to the cmd fallback.
function shimEntry(shimPath) {
  let text;
  try { text = readFileSync(shimPath, 'utf8'); } catch { return undefined; }
  const quoted = text.match(/"([^"\r\n]*\.[cm]?js)"[ \t]+%\*/i)?.[1];
  if (!quoted) return undefined;
  const path = quoted.replace(/%~dp0|%dp0%/gi, `${dirname(shimPath)}\\`);
  return !path.includes('%') && isAbsolute(path) && isFile(path) ? resolve(path) : undefined;
}

// cmd.exe parses its command line again, so the fallback accepts only arguments that a quoted
// cmd token passes through literally. Trailing backslashes are doubled so they do not escape the
// closing quote.
const CMD_UNSAFE = /["%!^&|<>\r\n]/;
const cmdQuote = (value) => `"${value.replace(/\\+$/, '$&$&')}"`;

const nodeMissing = () => cliError('cli_node_missing', 'Node.js was not found on PATH; the Playground CLI needs it to run.');

function pathNode() {
  const node = findWindowsCommand('node.exe');
  return node && extname(node).toLowerCase() === '.exe' ? node : undefined;
}

// Node refuses to start .cmd/.bat files without a shell, and a shell would split and interpret
// the arguments. Run the CLI's JS entry with node instead, and use cmd only as a last resort.
// The plan depends only on the command and the environment, so it can be reused across calls;
// `files` lists what must still exist for a reused plan to be valid.
function windowsPlan(command, cwd) {
  const path = findWindowsCommand(command, cwd);
  if (!path) throw cliError('cli_not_found', 'Playground CLI was not found. Install it or check the cliPath setting.');
  const extension = extname(path).toLowerCase();
  if (extension === '.exe') return { file: path, prefix: [], files: [path] };
  if (/^\.[cm]?js$/.test(extension)) {
    const node = pathNode();
    if (!node) throw nodeMissing();
    return { file: node, prefix: [path], files: [node, path] };
  }
  const entry = /^\.(cmd|bat)$/.test(extension) ? shimEntry(path) : undefined;
  if (entry) {
    const local = join(dirname(path), 'node.exe');
    const node = isFile(local) ? local : pathNode();
    if (!node) throw nodeMissing();
    return { file: node, prefix: [entry], files: [node, entry, path] };
  }
  return { shell: path, files: [path] };
}

function windowsLaunch(plan, args) {
  if (!plan.shell) return { file: plan.file, args: [...plan.prefix, ...args] };
  const line = [plan.shell, ...args].map(String);
  if (line.some((value) => CMD_UNSAFE.test(value))) {
    throw cliError('cli_unsafe_argument', 'Playground CLI arguments contain characters that cmd.exe would interpret. '
      + "Set cliPath to the CLI's JavaScript entry file (for example ...\\dist\\index.js) so it can run without cmd.exe.");
  }
  return {
    file: process.env.ComSpec || join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'cmd.exe'),
    args: ['/d', '/s', '/c', `"${line.map(cmdQuote).join(' ')}"`],
    windowsVerbatimArguments: true,
    // cmd searches the current directory (the workspace) before PATH unless this is set, so a
    // node.cmd in the workspace would replace node inside the shim.
    env: { NoDefaultCurrentDirectoryInExePath: '1' },
  };
}

// The child's environment: the process environment with each override applied. An override of
// `undefined` removes the variable. Windows names are case-insensitive, so there an override also
// replaces a variable spelled in another case.
function childEnv(...overrides) {
  const env = { ...process.env };
  for (const [key, value] of overrides.flatMap((layer) => Object.entries(layer || {}))) {
    if (process.platform === 'win32') {
      for (const name of Object.keys(env)) if (name !== key && name.toUpperCase() === key.toUpperCase()) delete env[name];
    }
    if (value === undefined) delete env[key];
    else env[key] = value;
  }
  return env;
}

// Keep only process-launch variables. The CLI initializes its config and credentials
// before dispatch, even for local commands. Both paths point into the private run.
function localTaskEnvironment(cwd) {
  const allowed = /^(PATH|PATHEXT|SYSTEMROOT|WINDIR|COMSPEC|LANG|LC_ALL)$/i;
  return {
    ...Object.fromEntries(Object.entries(process.env).filter(([key]) => allowed.test(key))),
    HOME: cwd,
    USERPROFILE: cwd,
    TMP: cwd,
    TEMP: cwd,
    TMPDIR: cwd,
    PLAYGROUND_CONFIG_PATH: join(cwd, 'config.disabled'),
    PLAYGROUND_CREDENTIALS_PATH: join(cwd, 'credentials.disabled'),
    PLAYGROUND_NO_UPDATE_CHECK: '1',
  };
}

export function createPlaygroundCli({
  command = 'playground',
  credentialsPath = process.env.PLAYGROUND_CREDENTIALS_PATH || DEFAULT_CLI_CREDENTIALS_PATH,
  baseUrl,
  timeoutMs = 120000,
  killGraceMs = 5000,
  launchWindowsJob = windowsJobLaunch,
  authStatusTtlMs = AUTH_STATUS_TTL_MS,
  readCache,
} = {}) {
  const apiBase = cliBaseUrl(baseUrl);
  const argsWithBase = (args) => apiBase ? [...args, '--api-base', apiBase] : args;
  // In-memory read cache for CLI authStatus: never persists CLI auth status to disk.
  const authStatusCache = readCache ?? createReadCache({ diskDir: null });

  // Resolving the command scans PATH synchronously, so reuse the plan while the inputs match.
  // A path with a slash is keyed on the working directory too: even a root-relative path such as
  // \tools\cli.js takes its drive from it. The cache only notices files that disappeared; a better
  // candidate installed while DSH runs (an earlier PATH entry, a node.exe next to the shim) is
  // picked up after restarting DSH.
  let cachedPlan;
  function cachedWindowsPlan(cwd) {
    const key = JSON.stringify([command, process.env.PATH ?? '', process.env.PATHEXT ?? '', hasSlash(command) ? resolve(cwd ?? '') : '']);
    if (cachedPlan?.key === key && cachedPlan.plan.files.every(isFile)) return cachedPlan.plan;
    cachedPlan = undefined;
    const plan = windowsPlan(command, cwd);
    cachedPlan = { key, plan };
    return plan;
  }

  // `full` also returns stderr. `maxOutput` limits each decoded stream independently.
  // The separate diagnostic byte cap keeps the prefix used to classify CLI errors.
  async function run(args, {
    env = {}, cwd, commandCwd = cwd, signal, timeout = timeoutMs, full = false, maxOutput = Infinity,
    contain = false, localTask = false, strictTermination = false,
  } = {}) {
    if (signal?.aborted) {
      throw markStarted(withStreams(cliError('cli_terminated', 'Playground CLI was cancelled before it started.'), '', ''), false);
    }
    // Windows resolves the command before starting it, so a missing command is cli_not_found
    // rather than ENOENT. POSIX spawns without a shell, so a missing command fails with ENOENT.
    let launch;
    let child;
    try {
      if (localTask) cwd = await realpath(cwd);
      launch = process.platform === 'win32'
        ? windowsLaunch(cachedWindowsPlan(commandCwd), args)
        : { file: commandCwd !== cwd && !isAbsolute(command) && command.includes('/') ? resolve(commandCwd, command) : command, args };
      if (process.platform === 'win32' && contain) launch = await launchWindowsJob(launch);
      if (signal?.aborted) {
        throw withStreams(cliError('cli_terminated', 'Playground CLI was cancelled before it started.'), '', '');
      }
      child = spawn(launch.file, launch.args, {
        cwd,
        env: localTask ? { ...localTaskEnvironment(cwd), ...env, ...launch.env } : childEnv(env, launch.env),
        windowsHide: true,
        // Its own process group lets terminate() reach the CLI's children. Not on Windows, where
        // it opens a console window.
        detached: process.platform !== 'win32',
        windowsVerbatimArguments: Boolean(launch.windowsVerbatimArguments),
      });
    } catch (error) {
      await launch?.dispose?.();
      throw markStarted(error?.code === 'cli_terminated' ? error : launch?.startError?.() ?? error, false);
    }
    trackGroup(child);
    let started = false;
    child.once('spawn', () => { started = true; });
    let terminated = false;
    let truncated = false;
    function capture(stream, maxBytes = Infinity) {
      const chunks = [];
      let length = 0;
      let bytes = 0;
      stream.setEncoding('utf8');
      stream.on('data', (chunk) => {
        // Keep counting while draining. Only maxOutput invalidates a successful upload.
        const remaining = maxOutput - length;
        length += chunk.length;
        if (length > maxOutput) truncated = true;
        if (remaining <= 0 || bytes > maxBytes) return;
        if (chunk.length > remaining) chunk = chunk.slice(0, remaining);
        chunks.push(chunk);
        if (maxBytes === Infinity) return;
        bytes += Buffer.byteLength(chunk);
        if (bytes <= maxBytes) return;
        // Buffer.write stops before a partial UTF-8 character.
        const prefix = Buffer.alloc(maxBytes - Buffer.byteLength(STDERR_TRUNCATED));
        const written = prefix.write(chunks.join(''));
        chunks.length = 0;
        chunks.push(prefix.toString('utf8', 0, written), STDERR_TRUNCATED);
      });
      return () => chunks.join('');
    }
    const result = await new Promise((resolve, reject) => {
      let graceTimer;
      let stopReason;
      const cleanup = () => {
        clearTimeout(timer);
        clearTimeout(graceTimer);
        if (signal) signal.removeEventListener('abort', stop);
      };
      const settle = (code, closeSignal) => {
        cleanup();
        const stdout = readStdout();
        const stderr = readStderr();
        if (launch.notStarted?.()) {
          const startError = launch.startError();
          const error = stopReason && startError.jobState !== 'nostart_marker'
            ? cliError('cli_terminated', `Playground CLI was ${stopReason} before it started.`) : startError;
          reject(markStarted(withStreams(error, stdout, stderr), false));
          return;
        }
        code = launch.exitCode?.() ?? code;
        // After a kill, taskkill and SIGKILL report a non-zero exit code or a signal. That code is
        // replaced by null so the run counts as cut short; an exit code of 0 is kept.
        resolve({ code: (strictTermination && stopReason) || (terminated && code !== 0) ? null : code, signal: closeSignal, stdout, stderr });
      };
      // `close` waits for every holder of the output pipes, including the CLI's own children, so
      // give up on it after the grace period.
      function stop() {
        if (graceTimer) return;
        stopReason = signal?.aborted ? 'cancelled' : 'stopped at its timeout';
        const ending = terminate(child, killGraceMs);
        terminated = ending.terminated && launch.exitCode?.() === undefined;
        graceTimer = setTimeout(() => {
          ending.expire();
          child.stdout.destroy();
          child.stderr.destroy();
          settle(child.exitCode, child.signalCode);
        }, killGraceMs);
      }
      const timer = setTimeout(stop, timeout);
      if (signal) signal.addEventListener('abort', stop, { once: true });
      const readStdout = capture(child.stdout);
      const readStderr = capture(child.stderr, MAX_STDERR_BYTES);
      // `on`, not `once`: a later error (for example child.kill() failing) must not go unhandled.
      child.on('error', (error) => {
        // A process that never started emits no close event, so stop the timer here.
        if (!started) cleanup();
        reject(markStarted(!started && launch.startError ? launch.startError() : error, started));
      });
      child.once('close', settle);
    }).finally(() => launch.dispose?.());
    if (result.code !== 0) {
      const message = result.stderr.trim() || result.stdout.trim() || `playground exited with code ${result.code ?? 'unknown'}`;
      const error = new Error(message);
      Object.defineProperty(error, 'exitCode', { value: result.code });
      error.code = result.code === null ? 'cli_terminated' : 'cli_error';
      throw markStarted(withStreams(error, result.stdout, result.stderr), true);
    }
    return full ? { stdout: result.stdout.trim(), stderr: result.stderr, truncated } : result.stdout.trim();
  }

  async function json(args, options) {
    const text = await run(argsWithBase(args), options);
    try {
      return JSON.parse(text);
    } catch {
      throw markStarted(new Error(`Playground CLI returned invalid JSON: ${text.slice(0, 500)}`), true);
    }
  }

  // A notice keeps its version observation through cache reads and failed rechecks.
  // Cache timing still tracks when the entry was made and when to try another version check.
  let updateCache;
  let updateInFlight;
  let lastObservation = 0;
  const observeVersion = () => (lastObservation = Math.max(Date.now(), lastObservation + 1));
  const remember = (update) => { if (update) updateCache = { value: update, at: Date.now() }; };
  const credentialEnv = () => ({ PLAYGROUND_CREDENTIALS_PATH: credentialsPath });

  async function credentialFingerprint(effectiveEnv, cwd) {
    const hasPath = Object.hasOwn(effectiveEnv, 'PLAYGROUND_CREDENTIALS_PATH') && effectiveEnv.PLAYGROUND_CREDENTIALS_PATH !== undefined;
    const effectivePath = hasPath ? String(effectiveEnv.PLAYGROUND_CREDENTIALS_PATH) : '';
    let filePart = 'empty';
    if (effectivePath.trim().length > 0) {
      try {
        const info = await stat(effectivePath);
        const raw = await readFile(effectivePath, 'utf8');
        const digest = createHash('sha256').update(raw, 'utf8').digest('hex').slice(0, 16);
        filePart = `${Math.trunc(info.mtimeMs)}:${info.size}:${digest}`;
      } catch {
        filePart = 'missing';
      }
    }
    const envToken = Object.hasOwn(effectiveEnv, 'PLAYGROUND_TOKEN')
      ? effectiveEnv.PLAYGROUND_TOKEN
      : process.env.PLAYGROUND_TOKEN;
    const tokenPart = typeof envToken === 'string' && envToken.trim() ? scopeHashFor(envToken) : 'none';
    const effectiveCwd = cwd !== undefined ? resolve(cwd) : process.cwd();
    const pathHash = scopeHashFor(String(effectiveEnv.PATH ?? process.env.PATH ?? ''));
    return {
      effectivePath,
      scopeHash: scopeHashFor(`${command}\0${effectiveCwd}\0${pathHash}\0${effectivePath}\0${filePart}\0${tokenPart}`),
      key: JSON.stringify([command, effectiveCwd, pathHash, effectivePath, filePart, tokenPart]),
    };
  }

  function invalidateAuthStatus() {
    authStatusCache.invalidate({ namespace: 'cli-auth-status' });
  }

  let guide;
  async function readTaskGuide() {
    const cwd = await mkdtemp(join(tmpdir(), 'playground-guide-'));
    try {
      const { stdout, truncated } = await run(['task', 'guide'], {
        cwd, commandCwd: process.cwd(), localTask: true, full: true, maxOutput: GUIDE_LIMIT,
        timeout: Math.min(timeoutMs, 5000), strictTermination: true,
      });
      // run bounds characters. Count UTF-8 bytes too and never inject a partial guide or CLI help.
      if (truncated || Buffer.byteLength(stdout) > GUIDE_LIMIT || !/paper2arm-forge|Paper2Task|Harbor/i.test(stdout)) return '';
      return stdout;
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  }

  return {
    command,
    credentialsPath,
    invalidateAuthStatus,
    async authStatus(options = {}) {
      const { refresh = false, signal, env = {}, timeout = Math.min(timeoutMs, VERSION_TIMEOUT_MS), cwd } = options;
      signal?.throwIfAborted();
      const effectiveEnv = { ...credentialEnv(), ...env };
      const fp = await credentialFingerprint(effectiveEnv, cwd);
      signal?.throwIfAborted();
      const outcome = await authStatusCache.read(
        {
          namespace: 'cli-auth-status',
          key: fp.key,
          baseUrl: apiBase || 'default',
          visibility: 'private',
          scopeHash: fp.scopeHash,
          persist: false,
        },
        () => json(['auth', 'status', '--json'], {
          cwd,
          timeout,
          env: effectiveEnv,
        }),
        {
          freshMs: authStatusTtlMs,
          staleMs: 0,
          staleIfErrorMs: 0,
          refresh: refresh === true,
          signal,
        },
      );
      return outcome.value;
    },
    async checkVersion(signal, { includeObservation = false } = {}) {
      const observedAt = observeVersion();
      const deadline = AbortSignal.timeout(Math.min(timeoutMs, VERSION_TIMEOUT_MS));
      const probe = signal ? AbortSignal.any([signal, deadline]) : deadline;
      try {
        const version = versionText(await run(['--version'], { signal: probe, env: credentialEnv() }));
        probe.throwIfAborted();
        return version ? { status: 'runnable', version, ...(includeObservation && { observedAt }) } : { status: 'invalid_version' };
      } catch (error) {
        signal?.throwIfAborted();
        if (deadline.aborted) return { status: 'timeout' };
        // cmd may double or wrap the command's quotes, while its diagnostic uses a non-UTF-8 code page.
        const missingWrapperNode = cachedPlan?.plan.shell && [1, 9009].includes(error.exitCode)
          && /["']+node(?:\.exe)?["']+/i.test(error.stderr) && !pathNode();
        if (error.code === 'cli_node_missing' || missingWrapperNode || (error.exitCode === 127 && /\bnode\b.*(?:not found|no such file)/i.test(error.stderr))) {
          return { status: 'node_missing' };
        }
        if (error.code === 'ENOENT' || error.code === 'cli_not_found') return { status: 'not_found' };
        return { status: 'failed' };
      }
    },
    /**
     * Whether the installed CLI reports a newer release, as { current, latest }, or null. Runs
     * `playground update-check` (one release-notice request; the CLI caches the answer in its own
     * file) at most once an hour, every five minutes after a failure, which includes the CLI
     * answering with an `error` or without a `latest` version. A positive result is checked
     * against the installed version (`--version`), at most every 30 seconds, so it ends soon
     * after the user updates the CLI. If that check itself fails, the positive result is kept for
     * the failed-result lifetime. Concurrent callers share one run. Never throws.
     */
    async updateStatus({ includeObservation = false } = {}) {
      const result = (value) => includeObservation || !value ? value : { current: value.current, latest: value.latest };
      if (updateInFlight) return result(await updateInFlight);
      const hit = updateCache && Date.now() - updateCache.at < (updateCache.failed ? UPDATE_FAILED_TTL_MS : UPDATE_TTL_MS) ? updateCache : undefined;
      if (hit && !hit.value) return null;
      if (hit && Date.now() - (hit.verifiedAt ?? hit.at) < VERSION_RECHECK_MS) return result(hit.value);
      updateInFlight = (async () => {
        try {
          if (hit) {
            let installed;
            const observedAt = observeVersion();
            try {
              installed = versionText(await run(['--version'], { timeout: Math.min(timeoutMs, VERSION_TIMEOUT_MS), env: credentialEnv() }));
              if (!installed) throw new Error('Version recheck returned no usable version');
            } catch {
              // Nothing is known about the installed version now; the warning stays for a while.
              // `at` stays at the first failure, so repeated failures do not extend the lifetime.
              updateCache = { value: hit.value, failed: true, at: hit.failed ? hit.at : Date.now(), verifiedAt: Date.now() };
              return hit.value;
            }
            if (installed === hit.value.current) {
              const now = Date.now();
              const value = { ...hit.value, observedAt };
              updateCache = hit.failed ? { value, at: now, verifiedAt: now } : { ...hit, value, verifiedAt: now };
              return value;
            }
            updateCache = undefined;
          }
          const observedAt = observeVersion();
          const parsed = JSON.parse(await run(['update-check'], { timeout: Math.min(timeoutMs, VERSION_TIMEOUT_MS), env: credentialEnv() }));
          const current = versionText(parsed?.current);
          const latest = versionText(parsed?.latest);
          // The CLI exits 0 when its own fetch fails and reports it in `error`.
          if (parsed?.error || !latest) throw new Error('update-check gave no usable result');
          updateCache = { value: parsed?.update_available === true && current && compareVersions(latest, current) > 0 ? { current, latest, observedAt } : null, at: Date.now() };
        } catch {
          updateCache = { value: null, failed: true, at: Date.now() };
        } finally {
          updateInFlight = undefined;
        }
        return updateCache.value;
      })();
      return result(await updateInFlight);
    },
    taskGuide() {
      // Share the first read, including the fallback on missing or older CLIs, for this Host instance.
      return guide ??= readTaskGuide().catch(() => '');
    },
    async taskPreflight({ taskDir, cwd = dirname(taskDir), signal }) {
      const args = ['task', 'preflight', '--task-dir', taskDir, '--json'];
      let text;
      try {
        text = await run(args, { cwd, commandCwd: process.cwd(), signal, localTask: true });
      } catch (error) {
        if (error.exitCode !== 1) throw error;
        try {
          const report = JSON.parse(error.stdout);
          if (report?.schema_version === 'playground-task-preflight/v1' && report.summary?.errors > 0) return report;
        } catch { /* Preserve the CLI failure if it did not return a report. */ }
        throw error;
      }
      return JSON.parse(text);
    },
    async taskPackage({ taskDir, out, cwd = dirname(out), signal }) {
      await run(['task', 'package', '--task-dir', taskDir, '--out', out],
        { cwd, commandCwd: process.cwd(), signal, localTask: true });
    },
    taskUploadTarget: () => taskUploadTarget(baseUrl),
    async taskUploadPlan({ packagePath, visibility, target, idempotencyKey, signal }) {
      const cwd = dirname(packagePath);
      const args = ['task', 'upload-package', '--package', packagePath, '--visibility', visibility, '--dry-run', '--json'];
      if (idempotencyKey) args.push('--idempotency-key', idempotencyKey);
      let result;
      try {
        result = await run(args, { cwd, commandCwd: process.cwd(), signal, localTask: true, full: true, maxOutput: 64 * 1024,
          env: target ? { PLAYGROUND_WORKER_API_BASE: target } : {} });
      } catch (error) {
        if (error.started === false) {
          const missing = ['ENOENT', 'cli_not_found'].includes(error.code);
          throw markStarted(cliError(missing ? 'cli_not_found' : 'cli_launch_failed', error.message), false);
        }
        const detail = `${error.stderr ?? ''}\n${error.stdout ?? ''}`;
        if (error.code === 'cli_error'
          && /(?:unknown|unrecognized|invalid|unexpected)\s+(?:command|subcommand|option|flag|argument)/i.test(detail)) {
          throw markStarted(cliError('cli_upload_unsupported', 'Playground CLI does not support task upload-package with --idempotency-key.'), true);
        }
        throw error;
      }
      if (result.truncated) throw cliError('cli_output_truncated', 'Upload plan output exceeded the limit.');
      return JSON.parse(result.stdout);
    },
    async taskUploadPackage({ packagePath, endpoint, visibility, idempotencyKey, token, timeout, signal }) {
      const cwd = dirname(packagePath);
      const workerBase = endpoint.slice(0, -'/task-packages'.length);
      const args = ['task', 'upload-package', '--package', packagePath, '--visibility', visibility,
        '--idempotency-key', idempotencyKey, '--worker-api-base', workerBase, '--token-env', 'PLAYGROUND_TOKEN', '--json'];
      try {
        const result = await run(args, { cwd, commandCwd: process.cwd(), signal, timeout, contain: true, strictTermination: true,
          localTask: true, full: true, maxOutput: 2 * 1024 * 1024, env: { PLAYGROUND_TOKEN: token } });
        return result.truncated ? null : JSON.parse(result.stdout);
      } catch (error) {
        // CLI prints this prefix for Worker HTTP errors. Keep only the numeric status.
        const match = error.exitCode === 1 && /^error: Worker HTTP ([345]\d\d)(?::|\s*$)/.exec(error.stderr ?? '');
        const status = Number(match?.[1]);
        if (status >= 300 && status < 500 && status !== 408 && status !== 429) return { rejection: status };
        return null;
      }
    },
    async authLogin(email, password, options = {}) {
      invalidateAuthStatus();
      try {
        return await json(['auth', 'login', '--email', email], {
          ...options,
          contain: true,
          env: { PLAYGROUND_PASSWORD: password, PLAYGROUND_CREDENTIALS_PATH: credentialsPath, ...options.env },
        });
      } finally {
        invalidateAuthStatus();
      }
    },
  };
}
