import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';
import { chmod, copyFile, link, mkdir, mkdtemp, readFile, rm, rmdir, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';
import { cliDiagnosticVersion, compareVersions, createPlaygroundCli, displayCredentialsPath, parseCliUpdate } from '../lib/cli.js';
import { windowsJobLaunch } from '../lib/windows-process.js';
import { normalizeSettings } from '../lib/host/settings.js';

// Polling and watchdogs must keep real time while CLI deadlines are mocked.
const realSetTimeout = setTimeout;

const warnings = [];
process.on('warning', (warning) => warnings.push(warning));
// The directory name has Chinese and a space so every launch path has to keep it intact.
const root = await mkdtemp(join(tmpdir(), 'playground-cli 测试-'));
// Marker files live in a path without spaces, so an unquoted redirect would hit them exactly.
const markers = await mkdtemp(join(tmpdir(), 'playground-cli-marker-'));
test.after(() => Promise.all([root, markers].map((path) => rm(path, { recursive: true, force: true }))));

const PRINT_ARGV = 'console.log(JSON.stringify(process.argv.slice(2)));';
// Fake CLI: prints the argv it received, so tests compare it with what the plugin passed.
async function fakeCli(path, source = PRINT_ARGV) {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, `#!/usr/bin/env node\n${source}\n`);
  await chmod(path, 0o755);
  return path;
}

// A value of undefined removes the variable while `run` runs; the previous values come back afterwards.
async function withEnv(values, run) {
  const previous = Object.fromEntries(Object.keys(values).map((key) => [key, process.env[key]]));
  for (const [key, value] of Object.entries(values)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  try {
    return await run();
  } finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

const withPath = (directory, run) => withEnv({ PATH: `${directory}${delimiter}${process.env.PATH}` }, run);

// Node needs to be reachable from a directory the test controls; a hard link avoids a copy.
async function placeNode(path) {
  await mkdir(dirname(path), { recursive: true });
  await link(process.execPath, path).catch(() => copyFile(process.execPath, path));
  return path;
}

const TRICKY = ['DSH Playground plugin', 'a & b', 'a | b', 'a ^ b', '%PATH%', 'say "hi" now', '中文 参数',
  'C:\\dir with space\\', '(paren) ok', '!PATH!', 'a < b > c'];
const loginArgv = (value) => ['auth', 'login', '--email', value];
async function expectArgv(cli, values, { drop = 0, cwd } = {}) {
  for (const value of values) {
    const argv = await cli.authLogin(value, 'synthetic-password', { cwd });
    assert.deepEqual(argv, loginArgv(value).slice(drop), JSON.stringify(value));
  }
}
// Pass the first value through the Windows Job Object supervisor. Start the
// remaining commands directly to avoid recompiling the helper for each value.
const uncontained = async (launch) => launch;
async function expectArgvEach(command, [supervisedValue, ...otherValues], options) {
  await expectArgv(createPlaygroundCli({ command }), [supervisedValue], options);
  await expectArgv(createPlaygroundCli({ command, launchWindowsJob: uncontained }), otherValues, options);
}

const npmShim = (entry) => [
  '@ECHO off', 'GOTO start', ':find_dp0', 'SET dp0=%~dp0', 'EXIT /b', ':start', 'SETLOCAL', 'CALL :find_dp0', '',
  'IF EXIST "%dp0%\\node.exe" (', '  SET "_prog=%dp0%\\node.exe"', ') ELSE (', '  SET "_prog=node"',
  '  SET PATHEXT=%PATHEXT:;.JS;=;%', ')', '',
  `endLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "%_prog%"  "%dp0%\\${entry}" %*`, '',
].join('\r\n');

const pnpmShim = (entry) => [
  '@SETLOCAL', '@IF NOT DEFINED NODE_PATH (', '  @SET "NODE_PATH=%~dp0\\..\\node_modules"', ') ELSE (',
  '  @SET "NODE_PATH=%NODE_PATH%;%~dp0\\..\\node_modules"', ')', '@IF EXIST "%~dp0\\node.exe" (',
  `  "%~dp0\\node.exe"  "%~dp0\\..\\${entry}" %*`, ') ELSE (', '  @SET PATHEXT=%PATHEXT:;.JS;=;%',
  `  node  "%~dp0\\..\\${entry}" %*`, ')', '',
].join('\r\n');

test('CLI receives every argument unchanged, including spaces, shell characters and Chinese', async () => {
  const command = await fakeCli(join(root, 'direct', 'fake-cli.mjs'));
  await expectArgvEach(command, ['name+tag&x@example.test', ...TRICKY]);
});

test('Windows: the Job Object supervisor passes every argument unchanged', { skip: process.platform !== 'win32' }, async () => {
  const script = await fakeCli(join(root, 'supervised', 'argv.mjs'));
  const values = [...TRICKY, '', 'trailing \\\\', '\\"quoted\\"'];
  const launch = await windowsJobLaunch({ file: process.execPath, args: [script, ...values] });
  try {
    const { stdout } = await promisify(execFile)(launch.file, launch.args, {
      env: { ...process.env, ...launch.env },
      windowsHide: true,
      timeout: 10000,
      killSignal: 'SIGKILL',
    });
    assert.deepEqual(JSON.parse(stdout), values);
    assert.equal(launch.notStarted(), false);
    assert.equal(launch.exitCode(), 0);
  } finally {
    await launch.dispose();
  }
});

test('an argument with & does not run another command', async () => {
  const cli = createPlaygroundCli({ command: await fakeCli(join(root, 'marker', 'fake-cli.mjs')) });
  const marker = join(markers, 'direct.txt');
  const method = `x & echo marker> ${marker}`;
  const argv = await cli.authLogin(method, 'synthetic-password');
  assert.deepEqual(argv, ['auth', 'login', '--email', method]);
  assert.equal(existsSync(marker), false);
});

test('a null byte in CLI arguments is refused before any process starts', async () => {
  const marker = join(markers, 'null-argument.txt');
  const cli = createPlaygroundCli({
    command: await fakeCli(join(root, 'null-argument', 'cli.mjs'), `import { writeFileSync } from 'node:fs';
writeFileSync(${JSON.stringify(marker)}, 'started'); console.log('[]');`),
  });
  await assert.rejects(() => cli.authLogin('synthetic\0@example.test', 'synthetic-password'),
    (error) => error.code === 'ERR_INVALID_ARG_VALUE' && error.started === false);
  assert.equal(existsSync(marker), false);
});

test('a missing CLI is still reported as before', async () => {
  const command = `playground-missing-${process.pid}`;
  const cli = createPlaygroundCli({ command, baseUrl: 'http://offline.invalid' });
  await assert.rejects(() => cli.authLogin('demo', 'synthetic-password', {}),
    (error) => error.code === (process.platform === 'win32' ? 'cli_not_found' : 'ENOENT') && error.started === false
      && (process.platform !== 'win32' || !error.message.includes(command)));
});

test('Windows: a helper failure before the CLI starts is reported as unavailable', { skip: process.platform !== 'win32' }, async () => {
  const marker = join(markers, 'helper-failure.txt');
  const command = await fakeCli(join(root, 'helper-failure', 'cli.mjs'), `import { writeFileSync } from 'node:fs';
writeFileSync(${JSON.stringify(marker)}, 'started'); console.log('[]');`);
  const helper = await fakeCli(join(root, 'helper-failure', 'helper.mjs'), `import { writeFileSync } from 'node:fs';
const launch = JSON.parse(process.env.PLAYGROUND_CLI_LAUNCH);
writeFileSync(launch.receipt + '.nostart', '');
console.error('synthetic Add-Type compiler failure'); process.exit(1);`);
  const cli = createPlaygroundCli({ command, launchWindowsJob: async (launch) => ({
    ...await windowsJobLaunch(launch), file: process.execPath, args: [helper],
  }) });
  await assert.rejects(() => cli.authLogin('synthetic@example.test', 'synthetic-password'), (error) => {
    assert.equal(error.code, 'cli_job_unavailable');
    assert.equal(error.started, false);
    assert.equal(error.jobState, 'nostart_marker');
    assert.match(error.stderr, /synthetic Add-Type compiler failure/);
    assert.doesNotMatch(JSON.stringify(error), /synthetic Add-Type compiler failure|nostart_marker/);
    assert.match(error.message, /Windows PowerShell.*Add-Type/);
    assert.doesNotMatch(error.message, /synthetic|not found|Install.*CLI/);
    return true;
  });
  assert.equal(existsSync(marker), false);
});

test('Windows: a helper exiting without a marker never reports that the CLI started', { skip: process.platform !== 'win32' }, async () => {
  const marker = join(markers, 'helper-no-marker.txt');
  const command = await fakeCli(join(root, 'helper-no-marker', 'cli.mjs'), `import { writeFileSync } from 'node:fs';
writeFileSync(${JSON.stringify(marker)}, 'started'); console.log('[]');`);
  const helper = await fakeCli(join(root, 'helper-no-marker', 'helper.mjs'), 'process.exit(1);');
  const cli = createPlaygroundCli({ command, launchWindowsJob: async (launch) => ({
    ...await windowsJobLaunch(launch), file: process.execPath, args: [helper],
  }) });
  await assert.rejects(() => cli.authLogin('synthetic@example.test', 'password'),
    (error) => error.code === 'cli_job_unavailable' && error.started === false && error.jobState === 'missing_started_marker');
  assert.equal(existsSync(marker), false);
});

test('Windows: a recorded supervisor failure survives a later stop', { skip: process.platform !== 'win32', timeout: 20000 }, async () => {
  const marker = join(markers, 'failed-then-stopped.txt');
  const helperPid = `${marker}.helper`;
  const command = await fakeCli(join(root, 'failed-then-stopped', 'cli.mjs'), `import { writeFileSync } from 'node:fs';
writeFileSync(${JSON.stringify(marker)}, 'started'); console.log('[]');`);
  const helper = await fakeCli(join(root, 'failed-then-stopped', 'helper.mjs'), `import { writeFileSync } from 'node:fs';
const launch = JSON.parse(process.env.PLAYGROUND_CLI_LAUNCH);
writeFileSync(launch.receipt + '.nostart', '');
console.error('synthetic Add-Type compiler failure');
writeFileSync(${JSON.stringify(helperPid)}, String(process.pid)); setInterval(() => {}, 1000);`);
  const cli = createPlaygroundCli({ command, killGraceMs: 1000, launchWindowsJob: async (launch) => ({
    ...await windowsJobLaunch(launch), file: process.execPath, args: [helper],
  }) });
  const controller = new AbortController();
  const outcome = cli.authLogin('synthetic@example.test', 'password', { signal: controller.signal }).then(
    () => assert.fail('expected the failed helper to reject'), (error) => error,
  );
  try {
    assert.equal(await waitUntil(() => existsSync(helperPid), 10000), true, 'the helper never started');
    controller.abort();
    const error = await outcome;
    assert.equal(error.code, 'cli_job_unavailable');
    assert.equal(error.started, false);
    assert.equal(error.jobState, 'nostart_marker');
    assert.match(error.message, /Windows PowerShell.*Add-Type/);
    assert.match(error.stderr, /synthetic Add-Type compiler failure/);
    assert.doesNotMatch(JSON.stringify(error), /synthetic Add-Type compiler failure|nostart_marker/);
    assert.equal(existsSync(marker), false);
  } finally {
    controller.abort();
    await killRecorded(helperPid);
  }
});

for (const reason of ['cancelled', 'timed out']) {
  test(`Windows: stopping a preparing helper is ${reason} before the CLI starts`, { skip: process.platform !== 'win32', timeout: 20000 }, async (t) => {
    const marker = join(markers, `startup-${reason}.txt`);
    const helperPid = `${marker}.helper`;
    const command = await fakeCli(join(root, `startup-${reason}`, 'cli.mjs'), `import { writeFileSync } from 'node:fs';
writeFileSync(${JSON.stringify(marker)}, 'started'); console.log('[]');`);
    const helper = await fakeCli(join(root, `startup-${reason}`, 'helper.mjs'), `import { writeFileSync } from 'node:fs';
writeFileSync(${JSON.stringify(helperPid)}, String(process.pid)); setInterval(() => {}, 1000);`);
    const options = { command, timeoutMs: 300, killGraceMs: 1000 };
    const cli = createPlaygroundCli({ ...options, launchWindowsJob: async (launch) => ({
      ...await windowsJobLaunch(launch), file: process.execPath, args: [helper],
    }) });
    const controller = new AbortController();
    t.mock.timers.enable({ apis: ['setTimeout'] });
    try {
      const outcome = cli.authLogin('synthetic@example.test', 'password', { signal: controller.signal }).then(
        () => assert.fail('expected the preparing helper to be stopped'), (error) => error,
      );
      assert.equal(await waitUntil(() => existsSync(helperPid), 10000), true, 'the helper never started');
      if (reason === 'cancelled') controller.abort();
      else t.mock.timers.tick(options.timeoutMs);
      await sleep(50);
      t.mock.timers.tick(options.killGraceMs);
      const error = await outcome;
      assert.equal(error.code, 'cli_terminated');
      assert.equal(error.started, false);
      assert.match(error.message, reason === 'cancelled' ? /was cancelled before it started/ : /was stopped at its timeout before it started/);
      assert.doesNotMatch(error.message, /PowerShell|Add-Type/);
      assert.equal(existsSync(marker), false);
    } finally {
      controller.abort();
      t.mock.timers.reset();
      await killRecorded(helperPid);
    }
  });
}

test('Windows: a supervisor failure after the CLI starts keeps its stack out of the public message', { skip: process.platform !== 'win32', timeout: 20000 }, async () => {
  const marker = join(markers, 'after-start.pid');
  const release = `${marker}.release`;
  const command = await fakeCli(join(root, 'after-start', 'cli.mjs'), `import { existsSync, writeFileSync } from 'node:fs';
writeFileSync(${JSON.stringify(marker)}, String(process.pid));
const ready = setInterval(() => {
  if (!existsSync(${JSON.stringify(release)})) return;
  clearInterval(ready); console.log('[]');
}, 20);`);
  let receipt;
  const cli = createPlaygroundCli({ command, launchWindowsJob: async (launch) => {
    const job = await windowsJobLaunch(launch);
    receipt = JSON.parse(job.env.PLAYGROUND_CLI_LAUNCH).receipt;
    return job;
  } });
  const outcome = cli.authLogin('synthetic@example.test', 'password').then(
    () => assert.fail('expected the supervisor receipt write to fail'), (error) => error,
  );
  try {
    assert.equal(await waitUntil(() => existsSync(marker), 10000), true, 'the CLI never started');
    await mkdir(`${receipt}.tmp`);
    await writeFile(release, 'done');
    const error = await outcome;
    assert.equal(error.code, 'cli_error');
    assert.equal(error.started, true);
    assert.match(error.message, /Windows process job/);
    assert.doesNotMatch(error.message, /Exception|PlaygroundCliJob|playground-cli-job-/);
    assert.doesNotMatch(error.stderr, /Exception|PlaygroundCliJob|playground-cli-job-/);
  } finally {
    await killRecorded(marker);
  }
});

test('Windows: an invalid executable fails before the CLI starts', { skip: process.platform !== 'win32' }, async () => {
  const command = join(root, 'invalid.exe');
  await writeFile(command, 'This is not a Windows executable.');
  await assert.rejects(() => createPlaygroundCli({ command }).authLogin('synthetic@example.test', 'synthetic-password'),
    (error) => {
      assert.equal(error.code, 'cli_job_unavailable');
      assert.equal(error.started, false);
      assert.equal(error.jobState, 'nostart_marker');
      assert.match(error.message, /Windows PowerShell.*Add-Type/);
      assert.match(error.stderr, /Win32Exception/);
      assert.doesNotMatch(JSON.stringify(error), /Win32Exception|nostart_marker/);
      return true;
    });
});

test('Windows: supervisor exceptions retain Unicode diagnostic paths', { skip: process.platform !== 'win32' }, async () => {
  const marker = join(markers, 'unicode-helper.txt');
  const tempRoot = join(root, 'helper 诊断路径');
  await mkdir(tempRoot);
  const command = await fakeCli(join(root, 'unicode-helper', 'cli.mjs'), `import { writeFileSync } from 'node:fs';
writeFileSync(${JSON.stringify(marker)}, 'started'); console.log('[]');`);
  const cli = createPlaygroundCli({ command, launchWindowsJob: async (launch) => {
    const job = await windowsJobLaunch(launch, { tempRoot });
    await rmdir(dirname(JSON.parse(job.env.PLAYGROUND_CLI_LAUNCH).receipt));
    return job;
  } });
  await assert.rejects(() => cli.authLogin('synthetic@example.test', 'password'), (error) => {
    assert.equal(error.code, 'cli_job_unavailable');
    assert.equal(error.started, false);
    assert.match(error.stderr, /DirectoryNotFoundException/);
    assert.ok(error.stderr.includes('诊断路径'), error.stderr);
    assert.doesNotMatch(JSON.stringify(error), /诊断路径|DirectoryNotFoundException/);
    return true;
  });
  assert.equal(existsSync(marker), false);
});

test('Windows: a missing PowerShell or unusable helper temp directory is not a missing CLI', { skip: process.platform !== 'win32' }, async () => {
  const marker = join(markers, 'helper-unavailable.txt');
  const command = await fakeCli(join(root, 'helper-unavailable', 'cli.mjs'), `import { writeFileSync } from 'node:fs';
writeFileSync(${JSON.stringify(marker)}, 'started'); console.log('[]');`);
  for (const options of [{ powerShell: join(root, 'missing', 'powershell.exe') }, { tempRoot: join(root, 'missing-temp') }]) {
    const cli = createPlaygroundCli({ command, launchWindowsJob: (launch) => windowsJobLaunch(launch, options) });
    await assert.rejects(() => cli.authLogin('synthetic@example.test', 'synthetic-password'),
      (error) => error.code === 'cli_job_unavailable' && error.started === false && /Windows PowerShell.*Add-Type/.test(error.message));
  }
  assert.equal(existsSync(marker), false);
});

test('stale Windows job directories are removed without deleting recent or unrelated temp entries', async () => {
  const tempRoot = await mkdtemp(join(root, 'job-sweep-'));
  const stale = join(tempRoot, 'playground-cli-job-stale');
  const recent = join(tempRoot, 'playground-cli-job-recent');
  const unrelated = join(tempRoot, 'other-stale');
  const file = join(tempRoot, 'playground-cli-job-file');
  await Promise.all([stale, recent, unrelated].map((path) => mkdir(path)));
  await writeFile(file, 'keep');
  const old = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000);
  await Promise.all([stale, unrelated, file].map((path) => utimes(path, old, old)));
  const launch = await windowsJobLaunch({ file: process.execPath, args: [] }, { tempRoot });
  try {
    assert.equal(existsSync(stale), false);
    for (const path of [recent, unrelated, file]) assert.equal(existsSync(path), true, path);
  } finally { await launch.dispose(); }
});

test('Windows: a missing CLI path is cli_not_found, not ENOENT', { skip: process.platform !== 'win32' }, async () => {
  for (const command of [join(root, 'missing', 'playground.cmd'), join(root, 'missing', 'cli.js'), join(root, 'missing', 'playground')]) {
    await assert.rejects(() => createPlaygroundCli({ command }).authLogin('demo', 'synthetic-password', {}),
      (error) => error.code === 'cli_not_found' && error.started === false && !error.message.includes(root), command);
  }
});

test('a relative cliPath runs from the CLI working directory, not the host directory', async () => {
  const host = join(root, 'relative host');
  const workspace = join(root, 'relative 工作区');
  await fakeCli(join(host, 'tools', 'cli.mjs'), "console.log(JSON.stringify(['host']));");
  await fakeCli(join(workspace, 'tools', 'cli.mjs'), "console.log(JSON.stringify(['workspace']));");
  const previous = process.cwd();
  process.chdir(host);
  try {
    const cli = createPlaygroundCli({ command: 'tools/cli.mjs' });
    assert.deepEqual(await cli.authLogin('demo', 'synthetic-password', { cwd: workspace }), ['workspace']);
    // The same instance follows the working directory instead of reusing the first resolution.
    assert.deepEqual(await cli.authLogin('demo', 'synthetic-password', { cwd: host }), ['host']);
  } finally {
    process.chdir(previous);
  }
});

// The explicit timeout makes a hang (a login that is never ended) fail the test instead of the CI job.
test('errors say whether the CLI process started', { timeout: 60000 }, async (t) => {
  const bin = join(root, 'started');
  const notStarted = (error) => error.started === false;
  const started = (code) => (error) => {
    const diagnostic = JSON.stringify({ code: error.code, message: error.message, jobState: error.jobState, stderr: error.stderr });
    assert.equal(error.started, true, diagnostic);
    assert.equal(error.code, code, diagnostic);
    return true;
  };
  const cli = createPlaygroundCli({ command: await fakeCli(join(bin, 'argv.mjs')) });
  // The working directory does not exist, so spawning fails before a process exists.
  await assert.rejects(() => cli.authLogin('demo', 'synthetic-password', { cwd: join(bin, 'no such dir') }), notStarted);
  const failing = createPlaygroundCli({ command: await fakeCli(join(bin, 'fail.mjs'), "console.error('rejected'); process.exit(3);") });
  await assert.rejects(() => failing.authLogin('demo', 'synthetic-password', {}), started('cli_error'));
  const text = createPlaygroundCli({ command: await fakeCli(join(bin, 'text.mjs'), "console.log('not json');") });
  await assert.rejects(() => text.authLogin('demo', 'synthetic-password'), started(undefined));
  // The Windows helper compiles before the CLI starts. Advance only the parent's deadline after
  // the CLI records its PID, so startup speed cannot change the expected `started` value.
  const options = { timeoutMs: 300, killGraceMs: 1000 };
  const loginBoundMs = 10000;
  const pidFile = join(markers, 'started-login.pid');
  const slowPidFile = join(markers, 'started-slow-login.pid');
  const hanging = createPlaygroundCli({ ...options,
    command: await fakeCli(join(bin, 'hang.mjs'), `import { writeFileSync } from 'node:fs'; writeFileSync(${JSON.stringify(pidFile)}, String(process.pid)); setInterval(() => {}, 1000);`) });
  const slow = createPlaygroundCli({ ...options, timeoutMs: 30000,
    command: await fakeCli(join(bin, 'slow.mjs'), `import { writeFileSync } from 'node:fs'; writeFileSync(${JSON.stringify(slowPidFile)}, String(process.pid)); setTimeout(() => console.log(JSON.stringify(['done'])), 3000);`) });
  let watchdog;
  t.mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const login = hanging.authLogin('name@example.test', 'synthetic-password');
    await assert.rejects(async () => {
      assert.equal(await Promise.race([waitUntil(() => existsSync(pidFile), loginBoundMs), login]), true, 'the login CLI never started');
      const unbounded = new Promise((_, reject) => {
        watchdog = realSetTimeout(() => reject(new Error(`login did not settle after its ${options.timeoutMs} ms deadline and ${options.killGraceMs} ms kill grace period within ${loginBoundMs} ms of real time`)), loginBoundMs);
      });
      t.mock.timers.tick(options.timeoutMs);
      await sleep(50);
      t.mock.timers.tick(options.killGraceMs);
      return Promise.race([login, unbounded]);
    }, started('cli_terminated'));
    const slowLogin = slow.authLogin('name@example.test', 'synthetic-password');
    assert.equal(await Promise.race([waitUntil(() => existsSync(slowPidFile), loginBoundMs), slowLogin]), true, 'the slower login CLI never started');
    t.mock.timers.tick(options.timeoutMs);
    await sleep(50);
    t.mock.timers.tick(options.killGraceMs);
    assert.deepEqual(await slowLogin, ['done']);
  } finally {
    t.mock.timers.reset();
    clearTimeout(watchdog);
    await killRecorded(pidFile, slowPidFile);
  }
});

test('a failed CLI keeps its output streams for classification but hides them from serialization', async () => {
  const failing = createPlaygroundCli({
    command: await fakeCli(join(root, 'streams', 'fail.mjs'), "console.log('stub-stdout'); console.error('error: stub-stderr'); process.exit(1);"),
  });
  const error = await failing.authLogin('demo', 'synthetic-password', {}).then(
    () => assert.fail('expected the stub CLI to fail'),
    (failure) => failure,
  );
  assert.equal(error.started, true);
  assert.equal(error.code, 'cli_error');
  assert.equal(Object.keys(error).includes('stdout'), false);
  assert.equal(Object.keys(error).includes('stderr'), false);
  assert.match(error.stdout, /stub-stdout/);
  assert.match(error.stderr, /error: stub-stderr/);
  assert.doesNotMatch(JSON.stringify(error), /stub-stdout|stub-stderr/);
});

test('upload plans preserve chunked Unicode stdout at maxOutput and reject one extra character', async () => {
  const limit = 64 * 1024;
  const command = await fakeCli(join(root, 'streams', 'plan.mjs'), `
const output = JSON.stringify('测试'.repeat(${limit / 2 - 1}));
for (let i = 0; i < output.length; i += 1024) process.stdout.write(output.slice(i, i + 1024));
process.stderr.write('d'.repeat(${limit}));
if (process.argv.includes('extra-stdout')) process.stdout.write(' ');
if (process.argv.includes('extra-stderr')) process.stderr.write(' ');
if (process.argv.includes('fail')) {
  process.stdout.write('discarded');
  process.stderr.write('discarded');
  process.exitCode = 1;
}
`);
  const cli = createPlaygroundCli({ command });
  const options = { packagePath: join(root, 'plan.zip'), visibility: 'private' };
  const expected = '测试'.repeat(limit / 2 - 1);
  assert.equal(await cli.taskUploadPlan(options), expected);
  for (const idempotencyKey of ['extra-stdout', 'extra-stderr']) {
    await assert.rejects(cli.taskUploadPlan({ ...options, idempotencyKey }), { code: 'cli_output_truncated' });
  }
  await assert.rejects(cli.taskUploadPlan({ ...options, idempotencyKey: 'fail' }), {
    code: 'cli_error', stdout: JSON.stringify(expected), stderr: 'd'.repeat(limit),
  });
});

test('large stderr is drained on success and bounded on failure without splitting Unicode diagnostics', async () => {
  const command = await fakeCli(join(root, 'streams', 'noisy.mjs'), `
process.stderr.write('error: ');
for (let i = 0; i < 128; i++) process.stderr.write('诊'.repeat(8192));
console.log('{"ok":true}');
if (process.argv.includes('fail')) process.exitCode = 1;
`);
  const cli = createPlaygroundCli({ command, launchWindowsJob: uncontained });
  const result = await cli.taskUploadPackage({
    packagePath: join(root, 'noisy.zip'), visibility: 'private', endpoint: 'https://worker.invalid/task-packages',
    idempotencyKey: 'noisy', token: 'synthetic',
  });
  assert.deepEqual(result, { ok: true });
  await assert.rejects(cli.authLogin('fail', 'synthetic'), (error) => {
    assert.equal(error.code, 'cli_error');
    assert.ok(Buffer.byteLength(error.stderr) <= 256 * 1024);
    assert.ok(error.stderr.startsWith('error: 诊'));
    assert.ok(error.stderr.endsWith('\n[stderr truncated]'));
    assert.ok(!error.stderr.includes('\uFFFD'));
    return true;
  });
});

test('Windows: the current directory is never searched for the CLI or node', { skip: process.platform !== 'win32' }, async () => {
  const cwd = join(root, 'planted 工作区');
  const marker = join(markers, 'planted.txt');
  await mkdir(cwd, { recursive: true });
  for (const name of ['node.cmd', 'node.bat', 'playground.cmd', 'fakeplanted.cmd', 'fakecwd.cmd', 'fakecwdother.cmd']) {
    await writeFile(join(cwd, name), `@echo planted> "${marker}"\r\n`);
  }
  // Only the planted copy exists, so the lookup fails without running it.
  await assert.rejects(() => createPlaygroundCli({ command: 'fakeplanted' }).authLogin('demo', 'synthetic-password', { cwd }),
    (error) => error.code === 'cli_not_found');
  const bin = join(root, 'planted bin');
  const entry = await fakeCli(join(bin, 'node_modules', '@fake', 'cli', 'dist', 'index.js'));
  await writeFile(join(bin, 'fakecwd.cmd'), npmShim('node_modules\\@fake\\cli\\dist\\index.js'));
  await fakeCli(join(bin, 'entry'));
  // Unrecognized, so it runs through the cmd fallback, where `node` would otherwise match cwd\node.cmd.
  await writeFile(join(bin, 'fakecwdother.cmd'), '@node "%~dp0entry" %*\r\n');
  await expectArgv(createPlaygroundCli({ command: entry }), ['DSH Playground plugin'], { cwd });
  await withPath(bin, async () => {
    await expectArgv(createPlaygroundCli({ command: 'fakecwd' }), ['DSH Playground plugin'], { cwd });
    await expectArgv(createPlaygroundCli({ command: 'fakecwdother' }), ['DSH Playground plugin'], { cwd });
  });
  assert.equal(existsSync(marker), false);
});

test('Windows: a missing Node.js is cli_node_missing for a .js cliPath and a recognized shim', { skip: process.platform !== 'win32' }, async () => {
  const bin = join(root, 'no node 目录');
  const script = await fakeCli(join(bin, 'node_modules', '@fake', 'cli', 'dist', 'index.js'));
  const shim = join(bin, 'fakenonode.cmd');
  await writeFile(shim, npmShim('node_modules\\@fake\\cli\\dist\\index.js'));
  const empty = join(root, 'empty path');
  await mkdir(empty, { recursive: true });
  await withEnv({ PATH: empty }, async () => {
    for (const command of [script, shim]) {
      await assert.rejects(() => createPlaygroundCli({ command }).authLogin('demo', 'synthetic-password', {}),
        (error) => error.code === 'cli_node_missing' && error.started === false && !error.message.includes(root), command);
    }
  });
});

test('Windows: a quoted PATH entry containing ; and spaced PATHEXT items are honored', { skip: process.platform !== 'win32' }, async () => {
  const bin = join(root, 'quoted;path 目录');
  await fakeCli(join(bin, 'node_modules', '@fake', 'cli', 'dist', 'index.js'));
  await writeFile(join(bin, 'fakequoted.cmd'), npmShim('node_modules\\@fake\\cli\\dist\\index.js'));
  await withEnv({ PATH: `"${bin}";${process.env.PATH}`, PATHEXT: '.COM; .EXE ; .BAT; .CMD ' }, () =>
    expectArgv(createPlaygroundCli({ command: 'fakequoted' }), ['DSH Playground plugin']));
});

test('Windows: one CLI instance follows PATH changes', { skip: process.platform !== 'win32' }, async () => {
  const cli = createPlaygroundCli({ command: 'fakecache' });
  for (const name of ['a', 'b']) {
    const bin = join(root, `cache ${name}`);
    await fakeCli(join(bin, 'node_modules', '@fake', 'cli', 'dist', 'index.js'), `console.log(JSON.stringify(['${name}']));`);
    await writeFile(join(bin, 'fakecache.cmd'), npmShim('node_modules\\@fake\\cli\\dist\\index.js'));
    assert.deepEqual(await withPath(bin, () => cli.authLogin('demo', 'synthetic-password', {})), [name]);
  }
});

test('Windows: npm shim on PATH in a directory with Chinese and spaces runs its JS entry', { skip: process.platform !== 'win32' }, async () => {
  const bin = join(root, '全局 npm', 'bin');
  await fakeCli(join(bin, 'node_modules', '@fake', 'cli', 'dist', 'index.js'));
  await writeFile(join(bin, 'fakeplayground.cmd'), npmShim('node_modules\\@fake\\cli\\dist\\index.js'));
  await withPath(bin, () => expectArgvEach('fakeplayground', TRICKY));
});

test('Windows: pnpm shim with a parent-relative entry runs its JS entry', { skip: process.platform !== 'win32' }, async () => {
  const home = join(root, 'pnpm 目录');
  await fakeCli(join(home, '@fake', 'cli', 'dist', 'index.mjs'));
  const shim = join(home, 'bin', 'fakepnpm.cmd');
  await mkdir(dirname(shim), { recursive: true });
  await writeFile(shim, pnpmShim('@fake\\cli\\dist\\index.mjs'));
  await expectArgvEach(shim, TRICKY);
});

test('Windows: a shim directory node.exe is preferred over PATH node', { skip: process.platform !== 'win32' }, async () => {
  const bin = join(root, '自带 node');
  await fakeCli(join(bin, 'node_modules', '@fake', 'cli', 'dist', 'index.js'), 'console.log(JSON.stringify([process.execPath]));');
  await writeFile(join(bin, 'fakeplayground.cmd'), npmShim('node_modules\\@fake\\cli\\dist\\index.js'));
  const node = await placeNode(join(bin, 'node.exe'));
  const [execPath] = await createPlaygroundCli({ command: join(bin, 'fakeplayground.cmd') }).authLogin('demo', 'synthetic-password', {});
  assert.equal(execPath.toLowerCase(), node.toLowerCase());
});

test('Windows: an npm shim saved as .bat runs its JS entry', { skip: process.platform !== 'win32' }, async () => {
  const bin = join(root, 'bat 目录');
  await fakeCli(join(bin, 'node_modules', '@fake', 'cli', 'dist', 'index.js'));
  await writeFile(join(bin, 'fakebat.bat'), npmShim('node_modules\\@fake\\cli\\dist\\index.js'));
  await expectArgvEach(join(bin, 'fakebat.bat'), TRICKY);
});

test('Windows: a wrapper that adds its own arguments is not parsed as a shim', { skip: process.platform !== 'win32' }, async () => {
  const bin = join(root, 'wrapper 目录');
  await fakeCli(join(bin, 'entry.js'));
  await writeFile(join(bin, 'fakewrapper.cmd'), '@set PLAYGROUND_X=1\r\n@node "%~dp0entry.js" --profile lab %*\r\n');
  const cli = createPlaygroundCli({ command: join(bin, 'fakewrapper.cmd') });
  assert.deepEqual(await cli.authLogin('demo', 'synthetic-password', {}),
    ['--profile', 'lab', 'auth', 'login', '--email', 'demo']);
  // The guarded cmd fallback handles it, so cmd metacharacters are refused.
  await assert.rejects(() => cli.authLogin('a & b', 'synthetic-password'),
    (error) => error.code === 'cli_unsafe_argument');
});

test('Windows: an .exe found on PATH is started directly', { skip: process.platform !== 'win32' }, async () => {
  const bin = join(root, 'exe 目录');
  await placeNode(join(bin, 'fakeexe.exe'));
  // The renamed node runs ./auth from cwd, so argv starts after the subcommand.
  const cwd = join(root, 'exe 工作区');
  await fakeCli(join(cwd, 'auth'));
  await withPath(bin, () => expectArgvEach('fakeexe', TRICKY, { drop: 1, cwd }));
});

test('Windows: an unrecognized shim falls back to cmd and still passes safe arguments unchanged', { skip: process.platform !== 'win32' }, async () => {
  const bin = join(root, '未知 shim (x)');
  await fakeCli(join(bin, 'entry'));
  await writeFile(join(bin, 'fakeother.cmd'), '@node "%~dp0entry" %*\r\n');
  const command = join(bin, 'fakeother.cmd');
  await expectArgvEach(command, [
    '', 'DSH Playground plugin', '中文 参数', '(paren) ok', 'C:\\dir with space\\', 'C:\\a\\b',
    'name+tag@example.test', ',', ';', '=', 'a,b;c=d', ' , ; = ',
  ]);
});

test('Windows: the cmd fallback refuses arguments cmd would interpret', { skip: process.platform !== 'win32' }, async () => {
  const bin = join(root, 'fallback-unsafe');
  await fakeCli(join(bin, 'entry'), `require('node:fs').writeFileSync(${JSON.stringify(join(bin, 'started.txt'))}, '');`);
  await writeFile(join(bin, 'fakeother.cmd'), '@node "%~dp0entry" %*\r\n');
  const cli = createPlaygroundCli({ command: join(bin, 'fakeother.cmd') });
  const marker = join(markers, 'fallback.txt');
  for (const value of [`x & echo marker> ${marker}`, 'a|b', 'a^b', '%PATH%', '!PATH!', 'say "hi"', 'a<b', 'a>b', 'a\nb', 'a\rb']) {
    await assert.rejects(() => cli.authLogin(value, 'synthetic-password'),
      (error) => error.code === 'cli_unsafe_argument' && error.started === false && /cliPath/.test(error.message)
        && !error.message.includes(root), JSON.stringify(value));
  }
  await assert.rejects(() => cli.authLogin('a&b@example.test', 'synthetic-password'), (error) => error.code === 'cli_unsafe_argument');
  assert.equal(existsSync(marker), false);
  assert.equal(existsSync(join(bin, 'started.txt')), false);
});

const sleep = (ms) => new Promise((done) => realSetTimeout(done, ms));
const alive = (pid) => {
  try { return process.kill(pid, 0); } catch { return false; }
};
async function waitUntil(check, ms) {
  for (const end = Date.now() + ms; Date.now() < end && !(await check());) await sleep(50);
  return check();
}
const HANG = 'setInterval(() => {}, 1000);';

// Timing. TIMEOUT only drives the timeout tests; the tree tests abort once the process has really
// started, so slow start-up cannot make them fail. GRACE is short on purpose: the Windows kill
// path never kills the root before taskkill has exited, so the grace period does not have to
// outlast taskkill, which alone takes about 700 ms on a Windows development machine. Timing
// therefore cannot tell a working kill from the end of the grace period; the tests check that
// the processes are gone. BOUND is the contract: run() returns by TIMEOUT + GRACE, with 500 ms
// for timer jitter. MARKER_DELAY is when a surviving tree would write its marker.
const TIMEOUT = 1500;
const GRACE = 1000;
const BOUND = TIMEOUT + GRACE + 500;
const MARKER_DELAY = 4000;

const quote = (value) => JSON.stringify(value);
const readPid = async (file) => Number(await readFile(file, 'utf8').catch(() => '')) || 0;
// Cleanup for tests: ends the processes whose pids were recorded, if they are still alive.
async function killRecorded(...files) {
  for (const file of files) {
    const pid = await readPid(file);
    if (pid && alive(pid)) {
      try { process.kill(pid, 'SIGKILL'); } catch { /* gone in the meantime */ }
    }
  }
}

// Writes its pid to `marker`.started at once and `marker` itself MARKER_DELAY later.
const delayedMarker = (marker) => `const fs = require('node:fs'); fs.writeFileSync(${quote(`${marker}.started`)}, String(process.pid));`
  + ` setTimeout(() => fs.writeFileSync(${quote(marker)}, 'done'), ${MARKER_DELAY});`;

// Cancels the CLI once it has really started; whatever it started must be gone before the marker is due.
async function expectTreeEnded(cli, marker) {
  const controller = new AbortController();
  const outcome = cli.authLogin('demo', 'synthetic-password', { signal: controller.signal }).then(
    () => assert.fail('expected the CLI to be cancelled'),
    (failure) => failure,
  );
  try {
    assert.equal(await waitUntil(() => existsSync(`${marker}.started`), 10000), true, 'the process never started');
    controller.abort();
    const error = await outcome;
    assert.equal(error.code, 'cli_terminated');
    assert.equal(error.started, true);
    const pid = await readPid(`${marker}.started`);
    assert.ok(pid > 0, 'the descendant never recorded its pid');
    assert.equal(await waitUntil(() => !alive(pid), 2000), true, 'the descendant is still running');
    // Wait until the marker would have been written, counted from when the process really started.
    await sleep(Math.max(0, statSync(`${marker}.started`).mtimeMs + MARKER_DELAY + 500 - Date.now()));
    assert.equal(existsSync(marker), false);
  } finally {
    controller.abort();
    await killRecorded(`${marker}.started`, `${marker}.root`);
  }
}

test('a cancellation ends the CLI together with the processes it started', async () => {
  const marker = join(markers, 'grandchild.txt');
  // The grandchild keeps the output pipes open. Windows kills a Node process's attached children
  // when it dies, so only a detached one outlives the CLI there.
  const cli = createPlaygroundCli({
    command: await fakeCli(join(root, 'tree', 'tree.mjs'), `import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
writeFileSync(${quote(`${marker}.root`)}, String(process.pid));
spawn(process.execPath, ['-e', ${quote(delayedMarker(marker))}], { stdio: 'inherit', detached: ${process.platform === 'win32'} });
${HANG}`),
    killGraceMs: GRACE,
  });
  await expectTreeEnded(cli, marker);
});

test('Windows: a cancellation ends the Node process behind the cmd fallback', { skip: process.platform !== 'win32' }, async () => {
  const bin = join(root, 'timeout cmd');
  const marker = join(markers, 'behind-cmd.txt');
  await fakeCli(join(bin, 'entry'), delayedMarker(marker));
  await writeFile(join(bin, 'fakehang.cmd'), '@node "%~dp0entry" %*\r\n');
  const cli = createPlaygroundCli({ command: join(bin, 'fakehang.cmd'), killGraceMs: GRACE });
  await expectTreeEnded(cli, marker);
});

test('a timeout ends a hanging CLI within the grace period', async () => {
  const pidFile = join(markers, 'hang.pid');
  const cli = createPlaygroundCli({
    command: await fakeCli(join(root, 'hang', 'hang.mjs'),
      `import { writeFileSync } from 'node:fs'; writeFileSync(${quote(pidFile)}, String(process.pid)); ${HANG}`),
    timeoutMs: TIMEOUT,
    killGraceMs: GRACE,
  });
  const begin = Date.now();
  const error = await cli.authLogin('demo', 'synthetic-password', {}).then(
    () => assert.fail('expected the CLI to be terminated'),
    (failure) => failure,
  );
  const elapsed = Date.now() - begin;
  try {
    assert.equal(error.code, 'cli_terminated');
    assert.equal(error.started, true);
    assert.ok(elapsed < BOUND, `run() took ${elapsed} ms`);
    const pid = await readPid(pidFile);
    assert.ok(pid > 0, 'the CLI never started');
    assert.equal(await waitUntil(() => !alive(pid), 2000), true, 'the CLI is still running');
  } finally {
    await killRecorded(pidFile);
  }
});

// SIGTERM does not exist on Windows, where the CLI is always ended with taskkill /F, so this
// only runs on macOS and Linux. SIGTERM is ignored, so SIGKILL and the end of the wait both
// come at TIMEOUT + GRACE; the bound leaves 1500 ms for timer jitter and process start-up.


test('Windows: a login ends detached descendants after their intermediate parent exited', { skip: process.platform !== 'win32', timeout: 20000 }, async () => {
  const marker = join(markers, 'orphaned-login.txt');
  const intermediatePidFile = `${marker}.parent`;
  const rootPidFile = `${marker}.root`;
  const grandchild = delayedMarker(marker);
  const intermediate = `const { spawn } = require('node:child_process'); const fs = require('node:fs');
fs.writeFileSync(${quote(intermediatePidFile)}, String(process.pid));
spawn(process.execPath, ['-e', ${quote(grandchild)}], { stdio: 'inherit', detached: true }).unref();
const ready = setInterval(() => {
  if (!fs.existsSync(${quote(`${marker}.started`)})) return;
  clearInterval(ready);
}, 20);`;
  const cli = createPlaygroundCli({
    command: await fakeCli(join(root, 'orphaned-login', 'login.mjs'), `import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
writeFileSync(${quote(rootPidFile)}, String(process.pid));
const intermediate = spawn(process.execPath, ['-e', ${quote(intermediate)}], { stdio: 'inherit', detached: true });
intermediate.once('exit', () => console.log(JSON.stringify({ status: 'authenticated' })));`),
    killGraceMs: GRACE,
    timeoutMs: 8000,
  });
  // This process belongs to the host, outside the CLI's job, and must survive its cleanup.
  const unrelated = spawn(process.execPath, ['-e', HANG], { stdio: 'ignore', windowsHide: true });
  try {
    assert.deepEqual(await cli.authLogin('synthetic@example.test', 'synthetic-password'), { status: 'authenticated' });
    assert.equal(alive(await readPid(rootPidFile)), false, 'the CLI root is still running');
    assert.equal(alive(await readPid(intermediatePidFile)), false, 'the intermediate parent is still running');
    const pid = await readPid(`${marker}.started`);
    assert.ok(pid > 0, 'the detached descendant never started');
    assert.equal(await waitUntil(() => !alive(pid), 2000), true, 'the detached descendant is still running');
    assert.equal(alive(unrelated.pid), true, 'cleanup ended a process outside the CLI job');
    await sleep(Math.max(0, statSync(`${marker}.started`).mtimeMs + MARKER_DELAY + 500 - Date.now()));
    assert.equal(existsSync(marker), false);
  } finally {
    unrelated.kill();
    await killRecorded(`${marker}.started`, intermediatePidFile, rootPidFile);
  }
});

test('a CLI wrapper may exit before its worker prints the result', async () => {
  const cli = createPlaygroundCli({
    command: await fakeCli(join(root, 'late-worker', 'wrapper.mjs'), `import { spawn } from 'node:child_process';
spawn(process.execPath, ['-e', "setTimeout(() => console.log(JSON.stringify(['worker-result'])), 300)"], {
  stdio: 'inherit', detached: ${process.platform === 'win32'},
}).unref();`),
  });
  assert.deepEqual(await cli.authLogin('synthetic@example.test', 'synthetic-password'), ['worker-result']);
});

test('Windows: a successful CLI does not wait for the call timeout when a background worker remains', { skip: process.platform !== 'win32', timeout: 15000 }, async () => {
  const marker = join(markers, 'background-worker.txt');
  const cli = createPlaygroundCli({
    command: await fakeCli(join(root, 'background-worker', 'login.mjs'), `import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
spawn(process.execPath, ['-e', ${quote(delayedMarker(marker))}], { stdio: 'ignore', detached: true }).unref();
const ready = setInterval(() => {
  if (!existsSync(${quote(`${marker}.started`)})) return;
  clearInterval(ready); console.log(JSON.stringify(['done']));
}, 20);`),
    timeoutMs: 30000,
  });
  const begin = Date.now();
  try {
    assert.deepEqual(await cli.authLogin('synthetic@example.test', 'synthetic-password'), ['done']);
    assert.ok(Date.now() - begin < 10000, 'the successful CLI waited for its call timeout');
    const pid = await readPid(`${marker}.started`);
    assert.ok(pid > 0, 'the background worker never started');
    assert.equal(await waitUntil(() => !alive(pid), 2000), true, 'the background worker is still running');
    await sleep(Math.max(0, statSync(`${marker}.started`).mtimeMs + MARKER_DELAY + 500 - Date.now()));
    assert.equal(existsSync(marker), false);
  } finally { await killRecorded(`${marker}.started`); }
});

test('Windows: cancellation after the CLI root exits ends its job and keeps the successful result', { skip: process.platform !== 'win32', timeout: 20000 }, async () => {
  const marker = join(markers, 'cancelled-orphan.txt');
  const rootPidFile = `${marker}.root`;
  const cli = createPlaygroundCli({
    command: await fakeCli(join(root, 'cancelled-orphan', 'login.mjs'), `import { spawn } from 'node:child_process';
import { existsSync, writeFileSync } from 'node:fs';
writeFileSync(${quote(rootPidFile)}, String(process.pid));
spawn(process.execPath, ['-e', ${quote(delayedMarker(marker))}], { stdio: 'inherit', detached: true }).unref();
const ready = setInterval(() => {
  if (!existsSync(${quote(`${marker}.started`)})) return;
  clearInterval(ready);
  console.log(JSON.stringify(['done']));
}, 20);`),
    killGraceMs: GRACE,
  });
  const controller = new AbortController();
  const outcome = cli.authLogin('synthetic@example.test', 'synthetic-password', { signal: controller.signal });
  try {
    assert.equal(await waitUntil(async () => {
      const pid = await readPid(rootPidFile);
      return pid > 0 && !alive(pid) && (await readPid(`${marker}.started`)) > 0;
    }, 10000), true, 'the CLI root never exited');
    const pid = await readPid(`${marker}.started`);
    assert.equal(alive(pid), true, 'the descendant did not outlive the CLI root');
    controller.abort();
    assert.deepEqual(await outcome, ['done']);
    assert.equal(await waitUntil(() => !alive(pid), 2000), true, 'the descendant is still running');
    await sleep(Math.max(0, statSync(`${marker}.started`).mtimeMs + MARKER_DELAY + 500 - Date.now()));
    assert.equal(existsSync(marker), false);
  } finally {
    controller.abort();
    await outcome.catch(() => {});
    await killRecorded(`${marker}.started`, rootPidFile);
  }
});

test('an abort signal stops the CLI, and an already aborted signal never starts it', async () => {
  const pidFile = join(markers, 'aborted.pid');
  const cli = createPlaygroundCli({
    command: await fakeCli(join(root, 'abort', 'abort.mjs'),
      `import { writeFileSync } from 'node:fs'; writeFileSync(${JSON.stringify(pidFile)}, String(process.pid)); ${HANG}`),
    killGraceMs: GRACE,
  });
  const cancelled = new AbortController();
  cancelled.abort();
  await assert.rejects(() => cli.authLogin('demo', 'synthetic-password', { signal: cancelled.signal }),
    (error) => error.code === 'cli_terminated' && error.started === false);
  await sleep(300);
  assert.equal(existsSync(pidFile), false);
  // Abort only once the CLI has written its pid, then check that this process is really gone.
  const running = new AbortController();
  const outcome = cli.authLogin('demo', 'synthetic-password', { signal: running.signal }).then(
    () => assert.fail('expected the CLI to be cancelled'),
    (failure) => failure,
  );
  let pid;
  try {
    const written = await waitUntil(async () => existsSync(pidFile) && (await readFile(pidFile, 'utf8')) !== '', 10000);
    assert.equal(written, true, 'the CLI never started');
    pid = Number(await readFile(pidFile, 'utf8'));
    const begin = Date.now();
    running.abort();
    const error = await outcome;
    assert.equal(error.code, 'cli_terminated');
    assert.equal(error.started, true);
    assert.ok(Date.now() - begin < BOUND, `run() took ${Date.now() - begin} ms`);
    assert.equal(await waitUntil(() => !alive(pid), 2000), true, 'the CLI is still running');
  } finally {
    running.abort();
    if (pid && alive(pid)) process.kill(pid, 'SIGKILL');
  }
});
test('starting the CLI emits no shell deprecation warning', () => {
  assert.deepEqual(warnings.filter((warning) => warning.code === 'DEP0190').map(String), []);
});

const UPDATE_NOTICE = 'Playground CLI 0.1.43 is outdated; latest is 0.1.47.\nPlease update as soon as possible; otherwise, your score may be affected.\n请尽快更新，否则会影响评分。\nUpgrade with / 更新命令：\n  curl -fsSL https://play.bohrium.com/install.sh | bash\n';
const loggedCalls = async (log) => (await readFile(log, 'utf8').catch(() => '')).trim().split('\n').filter(Boolean).map((line) => JSON.parse(line));

test('compareVersions orders dotted versions numerically and puts a pre-release before its release', () => {
  for (const [a, b, expected] of [
    ['0.1.100', '0.1.43', 1], ['0.1.43', '0.1.43', 0], ['0.1.42', '0.1.43', -1], ['0.1.9', '0.1.10', -1],
    ['1.0', '1.0.0', 0], ['0.2', '0.1.99', 1], ['0.2.0-beta.1', '0.2.0', -1], ['0.2.0', '0.2.0-beta.1', 1], ['0.2.0-beta.1', '0.1.99', 1],
  ]) {
    assert.equal(compareVersions(a, b), expected, `${a} vs ${b}`);
    assert.equal(compareVersions(b, a), -expected || 0, `${b} vs ${a}`);
  }
});

// A fake whose answers come from a state file, so a test can "update the CLI" between calls.
async function statefulCli(name) {
  const dir = join(root, `stateful ${name}`);
  const state = join(dir, 'state.json');
  const log = join(dir, 'calls.log');
  const set = (version, update, failVersion = false) => writeFile(state, JSON.stringify({ version, update, failVersion }));
  await mkdir(dir, { recursive: true });
  await set('0.1.43', { current: '0.1.43', latest: '0.1.47', checked: true, update_available: true });
  const command = await fakeCli(join(dir, 'cli.mjs'), `import { appendFileSync, readFileSync } from 'node:fs';
const argv = process.argv.slice(2);
appendFileSync(${quote(log)}, JSON.stringify(argv) + '\\n');
const state = JSON.parse(readFileSync(${quote(state)}, 'utf8'));
if (argv[0] === '--version' && state.failVersion) process.exit(2);
if (argv[0] === '--version') console.log(state.version);
if (argv[0] === 'update-check') console.log(JSON.stringify(state.update));`);
  return { log, set, cli: createPlaygroundCli({ command }) };
}
const minutes = (count) => count * 60 * 1000;
const OUTDATED = { current: '0.1.43', latest: '0.1.47', checked: true, update_available: true };
const UP_TO_DATE = { current: '0.1.47', latest: '0.1.47', checked: true, update_available: false };

test('[onboarding] local CLI checks return version facts and classify failures without relaying command output', async () => {
  const { cli, set, log } = await statefulCli('local version');
  assert.deepEqual(await cli.checkVersion(), { status: 'runnable', version: '0.1.43' });
  assert.deepEqual(await cli.updateStatus(), { current: '0.1.43', latest: '0.1.47' });
  assert.deepEqual(await cli.checkVersion(), { status: 'runnable', version: '0.1.43' });
  await set('unrecognized output', OUTDATED);
  assert.deepEqual(await cli.checkVersion(), { status: 'invalid_version' });
  await set('', OUTDATED, true);
  assert.deepEqual(await cli.checkVersion(), { status: 'failed' });
  assert.deepEqual(await loggedCalls(log), [['--version'], ['update-check'], ['--version'], ['--version'], ['--version']]);
  const missing = createPlaygroundCli({ command: join(root, 'does-not-exist') });
  assert.deepEqual(await missing.checkVersion(), { status: 'not_found' });
  const command = await fakeCli(join(root, 'probe', 'slow.mjs'), HANG);
  const slow = createPlaygroundCli({ command, timeoutMs: 100, killGraceMs: GRACE });
  assert.deepEqual(await slow.checkVersion(), { status: 'timeout' });
  await withEnv({ PATH: root }, async () => {
    assert.deepEqual(await createPlaygroundCli({ command }).checkVersion(), { status: 'node_missing' });
  });
});

test('[onboarding] configured CLI timeouts produce valid millisecond deadlines', async () => {
  for (const [input, expected] of [[1200.5, 1200], ['1200.5', 1200], ['3000', 3000], [0.5, 1],
    [2 ** 31, 2147483647], [0, 120000], [-1, 120000], [Infinity, 120000], ['invalid', 120000]]) {
    assert.equal(normalizeSettings({ cliTimeoutMs: input }).cliTimeoutMs, expected);
  }
  const command = await fakeCli(join(root, 'probe', 'version.mjs'), "console.log('2.0.0');");
  const { cliTimeoutMs } = normalizeSettings({ cliTimeoutMs: 1200.5 });
  assert.deepEqual(await createPlaygroundCli({ command, timeoutMs: cliTimeoutMs }).checkVersion(), { status: 'runnable', version: '2.0.0' });
});

test('[onboarding] Windows cmd wrappers identify missing Node across localized diagnostics', { skip: process.platform !== 'win32' }, async (t) => {
  const wrapperRoot = await mkdtemp(join(process.cwd(), '.cli-probe-'));
  const command = join(wrapperRoot, 'probe.cmd');
  t.after(async () => {
    await rm(command, { force: true });
    await rmdir(wrapperRoot);
  });
  const cli = createPlaygroundCli({ command, baseUrl: 'http://offline.invalid' });
  await withEnv({ PATH: wrapperRoot }, async () => {
    for (const [line, status] of [
      ['node --version', 'node_missing'],
      ["echo 'node.exe' 不是内部或外部命令，也不是可运行的程序 1>&2", 'node_missing'],
      ['echo ""node.exe"" 不是内部或外部命令，也不是可运行的程序 1>&2', 'node_missing'],
      ['other-missing-command --version', 'failed'],
      ['echo node configuration failed 1>&2', 'failed'],
    ]) {
      await writeFile(command, `@echo off\r\n${line}\r\nexit /b 1\r\n`);
      assert.deepEqual(await cli.checkVersion(), { status }, line);
    }
  });
});

test('[onboarding] cached advisories retain their version observation until a successful recheck', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1_700_000_000_000 });
  const { cli, set } = await statefulCli('advisory-observation');
  const showEvidence = { includeObservation: true };
  const cached = await cli.updateStatus(showEvidence);
  assert.equal(cached.current, OUTDATED.current);
  await set(UP_TO_DATE.current, UP_TO_DATE);
  const installed = await cli.checkVersion(undefined, showEvidence);
  assert.equal(installed.version, UP_TO_DATE.current);
  assert.ok(cached.observedAt < installed.observedAt);
  assert.deepEqual(await cli.updateStatus(showEvidence), cached);

  await set(OUTDATED.current, OUTDATED, true);
  t.mock.timers.tick(31_000);
  assert.deepEqual(await cli.updateStatus(showEvidence), cached);

  await set('unparseable version', OUTDATED);
  t.mock.timers.tick(31_000);
  assert.deepEqual(await cli.updateStatus(showEvidence), cached);

  await set(OUTDATED.current, OUTDATED);
  t.mock.timers.tick(31_000);
  const rechecked = await cli.updateStatus(showEvidence);
  assert.equal(rechecked.current, cached.current);
  assert.equal(rechecked.latest, cached.latest);
  assert.ok(rechecked.observedAt > installed.observedAt);
  assert.deepEqual(await cli.updateStatus(), { current: cached.current, latest: cached.latest });
});

test('updateStatus: a warning ends when the CLI is updated, and each result keeps its own lifetime', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1_700_000_000_000 });
  const { log, set, cli } = await statefulCli('positive');
  assert.deepEqual(await cli.updateStatus(), { current: '0.1.43', latest: '0.1.47' });
  // Same installed version: the cached warning stands, after a --version check only.
  t.mock.timers.tick(minutes(10));
  assert.deepEqual(await cli.updateStatus(), { current: '0.1.43', latest: '0.1.47' });
  assert.deepEqual(await loggedCalls(log), [['update-check'], ['--version']]);
  // The user installs 0.1.47: the next call after the 30 s window drops the warning, without waiting for the hour.
  await set('0.1.47', UP_TO_DATE);
  t.mock.timers.tick(31_000);
  assert.equal(await cli.updateStatus(), null);
  assert.deepEqual((await loggedCalls(log)).slice(2), [['--version'], ['update-check']]);
  // "No update" is kept for an hour.
  t.mock.timers.tick(minutes(59));
  assert.equal(await cli.updateStatus(), null);
  assert.equal((await loggedCalls(log)).length, 4);
  t.mock.timers.tick(minutes(2));
  assert.equal(await cli.updateStatus(), null);
  assert.deepEqual((await loggedCalls(log)).slice(4), [['update-check']]);
  // A positive result also expires after an hour and is then looked up again.
  await set('0.1.43', OUTDATED);
  t.mock.timers.tick(minutes(61));
  assert.deepEqual(await cli.updateStatus(), { current: '0.1.43', latest: '0.1.47' });
  t.mock.timers.tick(minutes(61));
  assert.deepEqual(await cli.updateStatus(), { current: '0.1.43', latest: '0.1.47' });
  assert.deepEqual((await loggedCalls(log)).slice(5), [['update-check'], ['update-check']]);
});

test('updateStatus: --version is not run again within 30 s of the last confirmation', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1_700_000_000_000 });
  const { log, cli } = await statefulCli('throttle');
  for (let round = 0; round < 3; round += 1) assert.deepEqual(await cli.updateStatus(), { current: '0.1.43', latest: '0.1.47' });
  t.mock.timers.tick(29_000);
  assert.deepEqual(await cli.updateStatus(), { current: '0.1.43', latest: '0.1.47' });
  assert.deepEqual(await loggedCalls(log), [['update-check']]);
  // The window restarts at each confirmation.
  t.mock.timers.tick(2_000);
  await cli.updateStatus();
  t.mock.timers.tick(29_000);
  await cli.updateStatus();
  assert.deepEqual(await loggedCalls(log), [['update-check'], ['--version']]);
  t.mock.timers.tick(2_000);
  await cli.updateStatus();
  assert.deepEqual(await loggedCalls(log), [['update-check'], ['--version'], ['--version']]);
});

test('updateStatus: a failing --version keeps a known warning for five minutes, from the first failure', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1_700_000_000_000 });
  const { log, set, cli } = await statefulCli('keep');
  assert.deepEqual(await cli.updateStatus(), { current: '0.1.43', latest: '0.1.47' });
  await set('0.1.43', OUTDATED, true);
  t.mock.timers.tick(31_000);
  assert.deepEqual(await cli.updateStatus(), { current: '0.1.43', latest: '0.1.47' });
  assert.deepEqual(await loggedCalls(log), [['update-check'], ['--version']]);
  // Still failing 40 s later: the warning stays, and the lifetime is not extended.
  t.mock.timers.tick(40_000);
  assert.deepEqual(await cli.updateStatus(), { current: '0.1.43', latest: '0.1.47' });
  assert.equal((await loggedCalls(log)).length, 3);
  // --version works again with the same version: the warning goes on as a normal one.
  await set('0.1.43', OUTDATED);
  t.mock.timers.tick(31_000);
  assert.deepEqual(await cli.updateStatus(), { current: '0.1.43', latest: '0.1.47' });
  t.mock.timers.tick(minutes(30));
  assert.deepEqual(await cli.updateStatus(), { current: '0.1.43', latest: '0.1.47' });
  assert.equal((await loggedCalls(log)).some((call, index) => index > 0 && call[0] === 'update-check'), false);
  // A fresh failure that lasts past five minutes ends the warning (update-check is asked and says no update).
  const lasting = await statefulCli('keep lasting');
  await lasting.cli.updateStatus();
  await lasting.set('0.1.43', { checked: true, error: 'fetch failed', update_available: false }, true);
  t.mock.timers.tick(31_000);
  assert.deepEqual(await lasting.cli.updateStatus(), { current: '0.1.43', latest: '0.1.47' });
  t.mock.timers.tick(minutes(5));
  assert.equal(await lasting.cli.updateStatus(), null);
});

test('updateStatus: a failed check, including one the CLI reports itself, is retried after five minutes', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1_700_000_000_000 });
  // The CLI exits 0 and reports a failed fetch in `error`; a payload without a latest version is no answer either.
  for (const [name, payload] of [
    ['error field', { checked: true, error: 'fetch failed', update_available: false }],
    ['no latest', { checked: true, update_available: false }],
  ]) {
    const { log, set, cli } = await statefulCli(`failed ${name}`);
    await set('0.1.43', payload);
    assert.equal(await cli.updateStatus(), null, name);
    t.mock.timers.tick(minutes(4));
    assert.equal(await cli.updateStatus(), null, name);
    assert.equal((await loggedCalls(log)).length, 1, `${name} is not asked again within five minutes`);
    // The network is back and the release is newer.
    await set('0.1.43', OUTDATED);
    t.mock.timers.tick(minutes(2));
    assert.deepEqual(await cli.updateStatus(), { current: '0.1.43', latest: '0.1.47' }, name);
    assert.equal((await loggedCalls(log)).length, 2, name);
  }
});

test('parseCliUpdate keeps only the two version numbers of the outdated notice', () => {
  assert.deepEqual(parseCliUpdate(`${UPDATE_NOTICE}error: synthetic diagnostic`), { current: '0.1.43', latest: '0.1.47' });
  assert.deepEqual(parseCliUpdate('Playground CLI 0.1.43 is outdated; latest is 0.2.0-beta.1.'), { current: '0.1.43', latest: '0.2.0-beta.1' });
  for (const text of ['', undefined, 'error: could not derive normalized trace steps', 'Playground CLI $(whoami) is outdated; latest is 0.1.47.',
    'Playground CLI 0.1.43 is outdated; latest is <script>.']) {
    assert.equal(parseCliUpdate(text), undefined, String(text));
  }
});

// Fake CLI that answers like precheckSource and reports the PLAYGROUND_TOKEN it received with its argv.
const PRINT_TOKEN = `const argv = process.argv.slice(2);
if (argv[0] === '--version') { console.log('0.1.47'); process.exit(0); }
if (argv.includes('--help')) { console.log('playground submit [--dry-run]'); process.exit(0); }
const token = process.env.PLAYGROUND_TOKEN ?? null;
const worker = process.env.PLAYGROUND_WORKER_TOKEN ?? null;
console.log(JSON.stringify(argv.includes('--dry-run') ? { status: 'dry_run', argv, token, worker } : { argv, token, worker }));`;

// Windows names are case-insensitive, and a child given two spellings of one name sees whichever sorts first.


test('#12: the credentials file path is shown with ~ for the home directory', () => {
  const home = process.platform === 'win32' ? 'C:\\Users\\Someone' : '/home/someone';
  const sep = process.platform === 'win32' ? '\\' : '/';
  const inside = [home, '.config', 'playground', 'credentials.env'].join(sep);
  assert.equal(displayCredentialsPath(inside, home), ['~', '.config', 'playground', 'credentials.env'].join(sep));
  assert.equal(displayCredentialsPath(`${home}${sep}`, `${home}${sep}`), `~${sep}`);
  // A sibling directory that only shares the prefix is not the home directory.
  assert.equal(displayCredentialsPath(`${home}-other${sep}credentials.env`, home), `${home}-other${sep}credentials.env`);
  const outside = process.platform === 'win32' ? 'D:\\creds\\credentials.env' : '/etc/playground/credentials.env';
  assert.equal(displayCredentialsPath(outside, home), outside);
  if (process.platform === 'win32') assert.equal(displayCredentialsPath('c:\\users\\someone\\x.env', home), '~\\x.env');
});

test('cliDiagnosticVersion reports runnable semver, not_found, or unknown safely without echoing raw text', () => {
  assert.equal(cliDiagnosticVersion({ status: 'runnable', version: '0.1.47' }), '0.1.47');
  assert.equal(cliDiagnosticVersion({ status: 'runnable', version: ' 1.2.3-beta.4 ' }), '1.2.3-beta.4');
  assert.equal(cliDiagnosticVersion({ status: 'runnable', version: 'leaked token=secret' }), 'unknown');
  assert.equal(cliDiagnosticVersion({ status: 'not_found' }), 'not_found');
  for (const status of ['timeout', 'failed', 'invalid_version', 'node_missing', undefined]) {
    assert.equal(cliDiagnosticVersion({ status }), 'unknown', String(status));
  }
  assert.equal(cliDiagnosticVersion(null), 'unknown');
});
