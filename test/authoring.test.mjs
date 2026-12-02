import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs, { renameSync } from 'node:fs';
import { cp, lstat, mkdir, mkdtemp, open, readFile, readdir, realpath, rename, rm, symlink, truncate, utimes, writeFile } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { basename, dirname, join, win32 } from 'node:path';
import { fileURLToPath } from 'node:url';
import { crc32 } from 'node:zlib';
import test from 'node:test';
import { promisify } from 'node:util';

const tag = '[authoring-local]';
const fixture = fileURLToPath(new URL('./fixtures/authoring/', import.meta.url));
const digest = (data) => createHash('sha256').update(data).digest('hex');
const modules = async () => ({
  ...(await import('../lib/authoring.js')),
  ...(await import('../lib/cli.js')),
});

async function withWindowsRenameDeniedOnce(t, matchesSource, operation) {
  if (process.platform !== 'win32') return operation();
  const rename = fs.renameSync;
  let denied = false;
  const simulatedRename = t.mock.method(fs, 'renameSync', (source, target) => {
    if (!denied && matchesSource(source)) {
      denied = true;
      throw Object.assign(new Error('Temporary Windows rename failure'), { code: 'EPERM' });
    }
    return rename(source, target);
  });
  syncBuiltinESMExports();
  try {
    const result = await operation();
    assert.equal(denied, true);
    return result;
  } finally {
    simulatedRename.mock.restore();
    syncBuiltinESMExports();
  }
}

function archive(files) {
  const local = [], central = [];
  let offset = 0;
  for (const { path, bytes } of files) {
    const name = Buffer.from(path);
    const crc = crc32(bytes);
    const a = Buffer.alloc(30), b = Buffer.alloc(46);
    a.writeUInt32LE(0x04034b50, 0);
    b.writeUInt32LE(0x02014b50, 0);
    a.writeUInt16LE(20, 4);
    b.writeUInt16LE(20, 6);
    a.writeUInt16LE(0x800, 6);
    b.writeUInt16LE(0x800, 8);
    a.writeUInt32LE(crc, 14);
    b.writeUInt32LE(crc, 16);
    a.writeUInt32LE(bytes.length, 18);
    a.writeUInt32LE(bytes.length, 22);
    b.writeUInt32LE(bytes.length, 20);
    b.writeUInt32LE(bytes.length, 24);
    a.writeUInt16LE(name.length, 26);
    b.writeUInt16LE(name.length, 28);
    b.writeUInt32LE(path.endsWith('/') ? 0o40755 * 65536 : 0o100644 * 65536, 38);
    b.writeUInt32LE(offset, 42);
    local.push(a, name, bytes);
    central.push(b, name);
    offset += a.length + name.length + bytes.length;
  }
  const metadata = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(metadata.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...local, metadata, end]);
}

const finding = (severity) => ({ severity, code: 'TEST_FINDING', path: 'instruction.md', message: 'Check the instruction.', fix: 'Describe the goal.' });

async function inspect(taskDir, errors) {
  const paths = (await readdir(taskDir, { recursive: true, withFileTypes: true }))
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name).slice(taskDir.length + 1).replaceAll('\\', '/')).sort();
  const files = await Promise.all(paths.map(async (path) => ({ path, bytes: await readFile(join(taskDir, path)) })));
  const inventory = files.map(({ path, bytes }) => ({
    path, size_bytes: bytes.length, sha256: digest(bytes),
    classification: path === 'task.toml' ? 'trusted_runtime' : path.startsWith('tests/') || path.startsWith('solution/')
      ? 'hidden_grading' : 'public_agent_visible',
  }));
  return { files, report: { schema_version: 'playground-task-preflight/v1', task_root: taskDir, profile: 'standard',
    status: errors ? 'error' : 'warning', summary: { errors, warnings: 1, files: files.length }, inventory,
    findings: [...(errors ? [finding('error')] : []), finding('warning')], public_metadata: { title: 'Fixture task' } } };
}

async function example(t, { errors = 0, duringCopy, beforePackage, alterFiles, realCli, homeWorkspace = false } = {}) {
  const { createAuthoring, createPlaygroundCli } = await modules();
  const root = await mkdtemp(join(await realpath(tmpdir()), 'dsh-authoring-'));
  const services = [];
  t.after(async () => {
    for (const service of services) await service.dispose();
    await rm(root, { recursive: true, force: true });
  });
  const workspace = homeWorkspace ? root : join(root, 'workspace');
  const dataDir = homeWorkspace ? join(root, '.local', 'share', 'authoring') : join(root, 'data');
  const taskDir = join(workspace, 'task');
  await mkdir(workspace, { recursive: true });
  await cp(fixture, taskDir, { recursive: true });
  const calls = [];
  let zipPath;
  const cli = realCli ? createPlaygroundCli({ command: realCli }) : {
    async taskPreflight({ taskDir }) {
      calls.push('task preflight');
      return (await inspect(taskDir, errors)).report;
    },
    async taskPackage({ taskDir, out }) {
      calls.push('task package');
      zipPath = out;
      const { report, files } = await inspect(taskDir, errors);
      await beforePackage?.(out);
      if (!files.some(({ path }) => path.startsWith('environment/'))) files.unshift({ path: 'environment/', bytes: Buffer.alloc(0) });
      const bytes = archive(alterFiles ? alterFiles(files) : files);
      await writeFile(out, bytes);
      await writeFile(out + '.manifest.json', JSON.stringify({ schema_version: 'playground-task-package/v1',
        archive: { path: 'task.zip', size_bytes: bytes.length, sha256: digest(bytes) }, preflight: report }));
    },
  };
  const workspaces = [{ id: 'workspace', path: workspace }];
  const makeService = (options = {}) => {
    const service = createAuthoring({ dataDir, workspaceRegistry: { list: () => workspaces }, cli,
      afterCopyFile: duringCopy && ((path) => duringCopy(taskDir, path)), ...options });
    services.push(service);
    return service;
  };
  const service = makeService();
  const input = { workspaceId: 'workspace', draftId: 'draft', taskDir };
  return { root, workspace, taskDir, dataDir, input, workspaces, calls, makeService, service, cli,
    prepare: (options, peerSignal) => service.prepare({ ...input, ...options }, undefined, peerSignal),
    preview: (peerSignal) => service.preview(input, undefined, peerSignal),
    get zip() { return zipPath; } };
}

test(`${tag} CLI wrappers use exact local arguments and a credential-free environment`, async (t) => {
  const { createPlaygroundCli } = await modules();
  assert.equal(typeof createPlaygroundCli().taskPreflight, 'function');
  const dir = await mkdtemp(join(await realpath(tmpdir()), 'dsh-cli-local-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const script = join(dir, 'fake-cli.cjs');
  await writeFile(script, `#!/usr/bin/env node
const fs = require('node:fs');
const args = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(join(dir, 'calls'))}, JSON.stringify({ args, env: Object.keys(process.env), noUpdate: process.env.PLAYGROUND_NO_UPDATE_CHECK, home: require('node:os').homedir(), credentials: process.env.PLAYGROUND_CREDENTIALS_PATH }) + '\\n');
if (args[1] === 'preflight') {
  console.log(JSON.stringify({ schema_version: 'playground-task-preflight/v1', status: 'error', summary: { errors: 1, warnings: 0 }, findings: [], inventory: [] }));
  process.exitCode = 1;
}
`, { mode: 0o700 });
  for (const name of ['PLAYGROUND_TOKEN', 'PLAYGROUND_PASSWORD', 'BOHRIUM_ACCESS_KEY', 'ARBITRARY_SECRET', 'NODE_OPTIONS']) {
    const original = process.env[name];
    t.after(() => { if (original === undefined) delete process.env[name]; else process.env[name] = original; });
    process.env[name] = 'must-not-cross';
  }
  const cli = createPlaygroundCli({ command: script, baseUrl: 'https://unused.invalid/api', credentialsPath: join(dir, 'secret.env') });
  const taskDir = join(dir, 'snapshot'), out = join(dir, 'task.zip');
  assert.equal((await cli.taskPreflight({ taskDir, cwd: dir })).summary.errors, 1);
  await cli.taskPackage({ taskDir, out, cwd: dir });
  const logs = (await readFile(join(dir, 'calls'), 'utf8')).trim().split('\n').map(JSON.parse);
  assert.deepEqual(logs.map(({ args }) => args), [
    ['task', 'preflight', '--task-dir', taskDir, '--json'], ['task', 'package', '--task-dir', taskDir, '--out', out],
  ]);
  for (const log of logs) {
    assert.equal(log.noUpdate, '1');
    assert.equal(log.home, dir);
    assert.equal(log.credentials, join(dir, 'credentials.disabled'));
    assert.ok(!log.env.some((key) => /^(PLAYGROUND_TOKEN|PLAYGROUND_PASSWORD|BOHRIUM_ACCESS_KEY|ARBITRARY_SECRET|NODE_OPTIONS)$/i.test(key)));
  }
});

test(`${tag} rejects unregistered and outside directories`, async (t) => {
  const f = await example(t);
  assert.equal((await f.prepare({ taskDir: f.root })).error, 'directory_outside_workspace');
  assert.equal((await f.prepare({ workspaceId: 'unknown' })).error, 'workspace_missing');
  assert.deepEqual(f.calls, []);
});

test(`${tag} rejects symlinks and special files before contacting the CLI`, { skip: process.platform === 'win32' }, async (t) => {
  const f = await example(t);
  const link = join(f.workspace, 'link');
  await symlink(f.taskDir, link);
  assert.equal((await f.prepare({ taskDir: link })).error, 'unsafe_source');
  const entry = join(f.taskDir, 'link');
  await symlink(f.root, entry);
  assert.equal((await f.prepare()).error, 'unsafe_source');
  await rm(entry);
  const socket = createServer();
  await new Promise((resolve) => socket.listen(join(f.workspace, 'socket'), resolve));
  t.after(() => socket.close());
  await rename(join(f.workspace, 'socket'), join(f.taskDir, 'socket'));
  assert.equal((await f.prepare()).error, 'unsafe_source');
  assert.deepEqual(f.calls, []);
});

for (const [label, mutation] of [
  ['simultaneous rewrite of public and hidden files', async (root) => {
    await writeFile(join(root, 'instruction.md'), 'new public');
    await writeFile(join(root, 'tests/test.sh'), 'new hidden');
  }],
  ['new file', (root) => writeFile(join(root, 'added.md'), 'added')],
  ['deleted file', (root) => rm(join(root, 'tests/test.sh'))],
]) {
  test(`${tag} rejects ${label} during copy`, async (t) => {
    let changed = false;
    const f = await example(t, { duringCopy: async (root) => {
      if (!changed) { changed = true; await mutation(root); }
    } });
    assert.equal((await f.prepare()).error, 'source_changed');
    assert.deepEqual(f.calls, []);
  });
}

test(`${tag} returns findings and stops packaging on preflight errors`, async (t) => {
  const f = await example(t, { errors: 1 });
  const result = await f.prepare();
  assert.equal(result.status, 'preflight_failed');
  assert.deepEqual(result.preflight.findings, [finding('error'), finding('warning')]);
  assert.deepEqual(f.calls, ['task preflight']);
});

for (const [label, tamper] of [
  ['both the ZIP and manifest', async (zip) => {
    const bytes = Buffer.from('arbitrary');
    await writeFile(zip, bytes);
    const manifest = JSON.parse(await readFile(zip + '.manifest.json'));
    Object.assign(manifest.archive, { sha256: digest(bytes), size_bytes: bytes.length });
    await writeFile(zip + '.manifest.json', JSON.stringify(manifest));
  }],
  ['the manifest alone', (zip) => writeFile(zip + '.manifest.json', '{}')],
  ['the ZIP alone', (zip) => writeFile(zip, 'altered')],
  ['the entire directory with identical bytes', async (zip) => {
    const dir = join(zip, '..');
    await rename(dir, dir + '-replaced');
    await cp(dir + '-replaced', dir, { recursive: true });
  }],
]) {
  test(`${tag} revokes previews after replacing ${label}`, async (t) => {
    const f = await example(t);
    const prepared = await f.prepare();
    assert.equal(prepared.status, 'ready');
    assert.equal((await f.preview()).status, 'ready');
    if (process.platform !== 'win32') {
      assert.equal((await lstat(join(f.zip, '..'))).mode & 0o777, 0o700);
      assert.equal((await lstat(f.zip)).mode & 0o777, 0o600);
      assert.equal((await lstat(f.zip + '.manifest.json')).mode & 0o777, 0o600);
    }
    await tamper(f.zip);
    assert.equal((await f.preview()).error, 'prepare_again');
    assert.equal((await f.preview()).error, 'prepare_again');
    assert.deepEqual(f.calls, ['task preflight', 'task package']);
  });
}

for (const [label, alterFiles] of [
  ['extra', (files) => [...files, { path: 'extra', bytes: Buffer.alloc(0) }]],
  ['missing', (files) => files.slice(1)],
  ['duplicate', (files) => [...files, files[0]]],
  ['illegal path', (files) => [...files, { path: '../escaped', bytes: Buffer.alloc(0) }]],
  ['wrong content', ([file, ...rest]) => [{ ...file, bytes: Buffer.alloc(file.bytes.length, 3) }, ...rest]],
]) {
  test(`${tag} rejects a self-consistent manifest archive hash with ${label} ZIP entries`, async (t) => {
    const f = await example(t, { alterFiles });
    assert.equal((await f.prepare()).error, 'package_mismatch');
    assert.equal((await f.preview()).error, 'prepare_again');
  });
}

test(`${tag} permits the official empty environment directory entry`, async (t) => {
  const f = await example(t);
  await rm(join(f.taskDir, 'environment', 'README.md'));
  assert.equal((await f.prepare()).status, 'ready');
});

for (const finishFirst of [false, true]) {
  test(`${tag} only publishes the latest preparation when the older package finishes ${finishFirst ? 'first' : 'last'}`, async (t) => {
    const starts = [Promise.withResolvers(), Promise.withResolvers()];
    const release = [Promise.withResolvers(), Promise.withResolvers()];
    let index = 0;
    const f = await example(t, { beforePackage: async (zip) => {
      const slot = index++;
      starts[slot].resolve(zip);
      await release[slot].promise;
    } });
    const first = f.prepare();
    const firstZip = await starts[0].promise;
    await writeFile(join(f.taskDir, 'instruction.md'), 'second preparation');
    const second = f.prepare();
    const secondZip = await starts[1].promise;
    assert.notEqual(firstZip, secondZip);
    assert.equal((await f.preview()).error, 'prepare_again');
    if (finishFirst) {
      release[0].resolve();
      assert.equal((await first).error, 'superseded');
      assert.equal((await f.preview()).error, 'prepare_again');
    }
    release[1].resolve();
    assert.equal((await second).status, 'ready');
    release[0].resolve();
    assert.equal((await first).error, 'superseded');
    assert.equal((await f.preview()).archive.sha256, digest(await readFile(secondZip)));
    assert.deepEqual(f.calls, ['task preflight', 'task package', 'task preflight', 'task package']);
  });
}

test(`${tag} prepares a task in a home workspace and refuses storage collisions`, async (t) => {
  const f = await example(t, { homeWorkspace: true });
  assert.equal((await f.prepare()).status, 'ready');
  assert.equal((await f.prepare({ taskDir: f.workspace })).error, 'unsafe_storage');

  const service = f.makeService({ dataDir: f.workspace });
  t.after(() => service.dispose?.());
  assert.equal((await service.prepare(f.input)).error, 'unsafe_storage');
});

test(`${tag} reports the missing CLI when it vanishes between preflight and packaging`, async (t) => {
  const f = await example(t);
  const { createPlaygroundCli } = await modules();
  const script = join(f.root, 'ephemeral-cli.cjs');
  const { report } = await inspect(f.taskDir, 0);
  await writeFile(script, `#!/usr/bin/env node
require('node:fs').unlinkSync(__filename);
console.log(${JSON.stringify(JSON.stringify(report))});
`, { mode: 0o700 });
  const service = f.makeService({ cli: createPlaygroundCli({ command: script }) });
  t.after(() => service.dispose?.());
  const result = await service.prepare(f.input);
  assert.equal(result.error, 'cli_not_found');
  assert.equal(result.preflight.summary.warnings, 1);
  assert.deepEqual(await readdir(f.dataDir), []);
});

test(`${tag} treats a source removed before the initial scan as a copy conflict`, async (t) => {
  const f = await example(t);
  const { canonicalSource, sealTask } = await import('../lib/authoring-snapshot.js');
  const source = await canonicalSource(f.workspace, f.taskDir);
  await rename(f.taskDir, f.taskDir + '-moved');
  await assert.rejects(sealTask(source, join(f.root, 'copy'), {}), { code: 'source_changed' });
});

test(`${tag} treats loss of the source root during sealing as a copy conflict`, async (t) => {
  let moved = false;
  const f = await example(t, { async duringCopy(source) {
    if (moved) return;
    moved = true;
    await rename(source, source + '-moved');
  } });
  assert.equal((await f.prepare()).error, 'source_changed');
  assert.deepEqual(f.calls, []);
});

test(`${tag} drops all previews when their browser peer disconnects`, async (t) => {
  const f = await example(t);
  const browser = new AbortController();
  assert.equal((await f.prepare({}, browser.signal)).status, 'ready');
  assert.equal((await f.prepare({ draftId: 'other-draft' }, browser.signal)).status, 'ready');
  const folders = await readdir(f.dataDir);
  assert.equal(folders.length, 2);
  const nextBrowser = new AbortController();
  assert.equal((await f.preview(nextBrowser.signal)).error, 'prepare_again');
  browser.abort();
  assert.equal((await f.preview(browser.signal)).error, 'prepare_again');
  for (const folder of folders) await assert.rejects(lstat(join(f.dataDir, folder)), { code: 'ENOENT' });
  await f.service.dispose();
  assert.deepEqual(await readdir(f.dataDir), []);
});

test(`${tag} expires a retained preview even if the browser stays connected`, async (t) => {
  const f = await example(t);
  const browser = new AbortController();
  const now = Date.now();
  const clock = t.mock.method(Date, 'now', () => now);
  assert.equal((await f.prepare({}, browser.signal)).status, 'ready');
  clock.mock.mockImplementation(() => now + 60 * 60 * 1000);
  assert.equal((await f.preview(browser.signal)).error, 'prepare_again');
  assert.deepEqual(await readdir(f.dataDir), []);
});

test(`${tag} disposes Host runs without removing a replacement Host's new preparation`, async (t) => {
  const entered = Promise.withResolvers();
  const release = Promise.withResolvers();
  const f = await example(t, { beforePackage: async (zip) => {
    entered.resolve(zip);
    await release.promise;
  } });
  const old = f.prepare();
  const oldZip = await entered.promise;
  const disposing = f.service.dispose();

  const { files, report } = await inspect(f.taskDir, 0);
  const bytes = archive(files);
  const next = f.makeService({ cli: {
    taskPreflight: () => report,
    async taskPackage({ out }) {
      await writeFile(out, bytes);
      await writeFile(out + '.manifest.json', JSON.stringify({ schema_version: 'playground-task-package/v1',
        archive: { path: 'task.zip', size_bytes: bytes.length, sha256: digest(bytes) }, preflight: report }));
    },
  } });
  t.after(() => next.dispose?.());
  const prepared = await next.prepare(f.input).finally(release.resolve);
  assert.equal(prepared.status, 'ready');
  assert.equal((await old).error, 'superseded');
  await disposing;
  assert.equal((await next.preview(f.input)).status, 'ready');
  await assert.rejects(lstat(oldZip), { code: 'ENOENT' });
});

test(`${tag} reaps expired preparations after Host restart and preserves copied or unmarked directories`, async (t) => {
  const f = await example(t);
  const { files, report } = await inspect(f.taskDir, 0);
  const bytes = archive(files);
  const { stdout } = await promisify(execFile)(process.execPath, ['--input-type=module', '-e', `
    import { readdir, writeFile } from 'node:fs/promises';
    import { createAuthoring } from ${JSON.stringify(new URL('../lib/authoring.js', import.meta.url).href)};
    const [dataDir, input, workspace, report, zip, sha] = process.argv.slice(1);
    const service = createAuthoring({ dataDir, workspaceRegistry: { list: () => [{ path: workspace, id: 'workspace' }] },
      cli: { taskPreflight: () => JSON.parse(report), async taskPackage({ out }) {
        const bytes = Buffer.from(zip, 'base64');
        await writeFile(out, bytes);
        await writeFile(out + '.manifest.json', JSON.stringify({ schema_version: 'playground-task-package/v1',
          archive: { path: 'task.zip', size_bytes: bytes.length, sha256: sha }, preflight: JSON.parse(report) }));
      } },
    });
    const result = await service.prepare(JSON.parse(input));
    if (result.status !== 'ready') throw new Error(JSON.stringify(result));
    console.log((await readdir(dataDir))[0]);
  `, f.dataDir, JSON.stringify(f.input), f.workspace, JSON.stringify(report), bytes.toString('base64'), digest(bytes)]);
  const abandoned = join(f.dataDir, stdout.trim());
  const lease = join(abandoned, 'owner.json');
  await utimes(lease, new Date(0), new Date(0));
  const unmarked = join(f.dataDir, 'prepare-Aaaaa1');
  const replaced = join(f.dataDir, 'prepare-Bbbbb2');
  await mkdir(unmarked, { mode: 0o700 });
  await cp(abandoned, replaced, { recursive: true, preserveTimestamps: true });

  assert.equal((await f.prepare()).status, 'ready');
  const live = join(f.zip, '..');
  await utimes(join(live, 'owner.json'), new Date(0), new Date(0));

  const restarted = f.makeService();
  t.after(() => restarted.dispose?.());
  assert.equal((await restarted.prepare(f.input)).status, 'ready');
  assert.equal((await restarted.preview(f.input)).status, 'ready');
  await assert.rejects(lstat(abandoned), { code: 'ENOENT' });
  assert.ok((await lstat(unmarked)).isDirectory());
  assert.ok((await lstat(replaced)).isDirectory());
  assert.ok((await lstat(live)).isDirectory());
  assert.equal((await f.preview()).status, 'ready');
});

test('[authoring-real-cli] prepares the Harbor fixture and verifies the archive and categories', { skip: !process.env.DSH_AUTHORING_REAL_CLI }, async (t) => {
  const f = await example(t, { realCli: process.env.DSH_AUTHORING_REAL_CLI });
  assert.equal((await f.prepare()).status, 'ready');
  const entries = await readdir(f.dataDir, { recursive: true });
  const zip = entries.find((entry) => entry.endsWith('task.zip'));
  const bytes = await readFile(join(f.dataDir, zip));
  const preview = await f.preview();
  assert.equal(preview.archive.sha256, digest(bytes));
  assert.equal(preview.archive.sizeBytes, bytes.length);
  assert.deepEqual(preview.archive.counts, { agent: 2, runtime: 1, hidden: 2, unknown: 0 });
  assert.equal(preview.preflight.summary.errors, 0);
  assert.equal(preview.preflight.summary.warnings, 5);
});


test('[review-142] retries a busy detached run after the browser disconnects', async (t) => {
  const f = await example(t);
  const attempts = [];
  let busy = true;
  t.mock.timers.enable({ apis: ['setInterval'] });
  // Make a new service so its recovery interval is controlled by this clock.
  const recovering = f.makeService({ async removeTree(folder, options) {
    attempts.push(folder);
    if (busy) throw Object.assign(new Error('ZIP still open'), { code: 'EBUSY' });
    await rm(folder, options);
  } });
  t.after(() => recovering.dispose());
  const peer = new AbortController();
  assert.equal((await recovering.prepare(f.input, undefined, peer.signal)).status, 'ready');
  peer.abort();
  assert.equal((await recovering.preview(f.input, undefined, peer.signal)).error, 'prepare_again');
  const folders = (await readdir(f.dataDir, { withFileTypes: true })).filter((entry) => entry.isDirectory());
  assert.equal(folders.length, 1, 'the blocked detached run remains on disk');
  const detached = join(f.dataDir, folders[0].name);
  assert.deepEqual(attempts, [detached]);
  assert.match(detached, /\.reap-/);
  busy = false;
  t.mock.timers.tick(15 * 60 * 1000);
  await recovering.dispose();
  assert.equal(attempts.length, 2);
  assert.match(attempts[1], /\.reap-/);
  assert.deepEqual(await readdir(f.dataDir), []);
});

test('[review-142] resolves a relative CLI from Host cwd and runs in the private cwd', async (t) => {
  const { createPlaygroundCli } = await modules();
  const f = await example(t);
  const bin = join(f.root, 'bin');
  const run = join(f.root, 'run');
  const alias = join(f.root, 'run-alias');
  const log = join(run, 'calls.jsonl');
  await mkdir(bin);
  await mkdir(run);
  await symlink(run, alias, 'junction');
  await writeFile(join(bin, 'playground.cjs'), `#!/usr/bin/env node
const fs = require('node:fs');
fs.appendFileSync('calls.jsonl', JSON.stringify({ cwd: process.cwd(), tmpdir: process.env.TMPDIR, action: process.argv[3] }) + '\\n');
console.log('{}');
`, { mode: 0o700 });
  t.mock.method(process, 'cwd', () => f.root);
  const cli = createPlaygroundCli({ command: join('bin', 'playground.cjs') });
  await cli.taskPreflight({ taskDir: f.taskDir, cwd: alias });
  await cli.taskPackage({ taskDir: f.taskDir, out: join(run, 'task.zip'), cwd: alias });
  const calls = (await readFile(log, 'utf8')).trim().split('\n').map(JSON.parse);
  const canonicalRun = await realpath(run);
  assert.deepEqual(calls, ['preflight', 'package'].map((action) => ({ cwd: canonicalRun, tmpdir: canonicalRun, action })));
});

test('[review-142] accepts Windows namespace aliases and rejects escapes and child aliases', async () => {
  const { canonicalSource } = await import('../lib/authoring-snapshot.js');
  const root = 'C:\\Workspace';
  const registered = '\\\\?\\' + root;
  const task = win32.join(root, 'task');
  const outside = 'D:\\outside\\task';
  const link = win32.join(root, 'link');
  const junction = win32.join(root, 'junction');
  let mismatched = false;
  const dirs = new Map([[registered, registered], [task, '\\\\?\\' + task], [registered + '\\task', task], [outside, outside], [link, outside], [junction, task]]);
  const options = { paths: win32, async resolvePath(path) {
    assert.ok(dirs.has(path), `unexpected realpath: ${path}`);
    return dirs.get(path);
  }, async stat(path) {
    assert.ok([root, task, junction, registered, '\\\\?\\' + task].includes(path), `unexpected lstat: ${path}`);
    const ino = path.endsWith('task') ? (mismatched && path !== task ? 3n : 2n) : 1n;
    return { dev: 1n, ino, birthtimeNs: 0n, isDirectory: () => path !== junction };
  } };
  assert.equal(await canonicalSource(registered, task, options), task);
  assert.equal(await canonicalSource(registered, registered + '\\task', options), task);
  await assert.rejects(canonicalSource(registered, outside, options), { code: 'directory_outside_workspace' });
  await assert.rejects(canonicalSource(registered, link, options), { code: 'unsafe_source' });
  await assert.rejects(canonicalSource(registered, junction, options), { code: 'unsafe_source' });
  mismatched = true;
  await assert.rejects(canonicalSource(registered, task, options), { code: 'unsafe_source' });
});

async function fileStreams(t, observe) {
  const file = await open(fixture + 'instruction.md', 'r');
  const prototype = Object.getPrototypeOf(file);
  await file.close();
  const original = prototype.createReadStream;
  t.mock.method(prototype, 'createReadStream', function (options) {
    const stream = original.call(this, options);
    observe(this, stream, options);
    return stream;
  });
}

test('[review-142] cancels the ZIP stream before opening the manifest and keeps a valid preview', async (t) => {
  const f = await example(t);
  const prepared = await f.prepare();
  assert.equal(prepared.status, 'ready');
  const { sizeBytes } = prepared.archive;
  const controller = new AbortController();
  const artifactStreams = [];
  const sizes = new Set([sizeBytes, (await lstat(f.zip + '.manifest.json')).size]);
  const fixtureSizes = await Promise.all((await readdir(f.taskDir, { recursive: true, withFileTypes: true }))
    .filter((entry) => entry.isFile()).map((entry) => lstat(join(entry.parentPath, entry.name)).then(({ size }) => size)));
  assert.ok(fixtureSizes.every((size) => !sizes.has(size)));
  await fileStreams(t, (file, stream, options) => {
    const read = file.stat().then(({ size }) => {
      if (!sizes.has(size)) return;
      artifactStreams.push({ size, signal: options.signal, stream });
      if (size === sizeBytes) controller.abort();
    });
    // Wait for the stat before the async iterator pulls its first chunk.
    const iterate = stream[Symbol.asyncIterator];
    stream[Symbol.asyncIterator] = async function* () {
      await read;
      yield* { [Symbol.asyncIterator]: () => iterate.call(this) };
    };
  });
  assert.equal((await f.service.preview(f.input, controller.signal)).error, 'prepare_again');
  assert.deepEqual(artifactStreams.map(({ size }) => size), [sizeBytes]);
  assert.ok(artifactStreams[0].signal?.aborted);
  assert.equal(artifactStreams[0].stream.errored?.name, 'AbortError');
  t.mock.restoreAll();
  assert.equal((await f.preview()).status, 'ready');
});

for (const [label, edit, findingCode, path] of [
  ['missing required file', (root) => rm(join(root, 'instruction.md')), 'REQUIRED_PATH_MISSING', 'instruction.md'],
  ['oversized file', async (root) => {
    const file = join(root, 'z-large.bin');
    await writeFile(file, '');
    await truncate(file, 64 * 1024 * 1024 + 1);
  }, 'FILE_TOO_LARGE', 'z-large.bin'],
  ['oversized total', async (root) => {
    for (let n = 0; n < 8; n++) {
      const file = join(root, `budget-${n}.bin`);
      await writeFile(file, '');
      await truncate(file, 64 * 1024 * 1024);
    }
  }, 'PACKAGE_TOO_LARGE', undefined],
]) {
  test(`[review-142] reports ${label} before reading or copying task contents`, async (t) => {
    let copies = 0, reads = 0;
    const f = await example(t, { duringCopy: () => { copies++; } });
    await edit(f.taskDir);
    await fileStreams(t, (_file, stream) => {
      reads++;
      stream.destroy();
      throw new Error('Task content was opened before the local check');
    });
    const result = await f.prepare();
    assert.equal(reads, 0);
    assert.equal(copies, 0);
    assert.deepEqual(f.calls, []);
    assert.equal(result.status, 'preflight_failed');
    assert.ok(result.preflight.findings.some((finding) => finding.severity === 'error'
      && finding.code === findingCode && finding.path === path && finding.fix));
  });
}

test('[review-142b] reclaims a partially deleted ZIP after the Host restarts', async (t) => {
  const f = await example(t);
  const peer = new AbortController();
  let detached;
  const first = f.makeService({ async removeTree(folder) {
    detached = folder;
    await rm(join(folder, 'owner.json'));
    throw Object.assign(new Error('ZIP still open'), { code: 'EBUSY' });
  } });
  assert.equal((await first.prepare(f.input, undefined, peer.signal)).status, 'ready');
  peer.abort();
  await first.dispose();
  assert.match(detached, /\.reap-/);
  assert.ok((await lstat(join(detached, 'task.zip'))).isFile());

  // A copy of a pending directory and its record cannot authorize deleting it.
  const entries = await readdir(f.dataDir);
  const replaced = join(f.dataDir, 'prepare-Abc123.reap-01234567-89ab-cdef-0123-456789abcdef');
  await cp(detached, replaced, { recursive: true });
  for (const entry of entries.filter((name) => name.endsWith('.reap.json'))) {
    await cp(join(f.dataDir, entry), replaced + '.reap.json');
  }

  const second = f.makeService();
  t.after(() => second.dispose());
  await second.dispose(); // Wait for its startup sweep without preparing another run.
  await assert.rejects(lstat(detached), { code: 'ENOENT' });
  assert.ok((await lstat(join(replaced, 'task.zip'))).isFile());
  assert.ok(!(await readdir(f.dataDir)).some((name) => name.startsWith(basename(detached))));
});

test('[review-142b] expands Windows short names per directory and rejects links and escapes', async () => {
  const { canonicalSource } = await import('../lib/authoring-snapshot.js');
  const drive = 'C:\\';
  const workspace = win32.join(drive, 'Workspace Long');
  const workspaceShort = win32.join(drive, 'WORKSP~1');
  const parent = win32.join(workspace, 'Task Projects');
  const task = win32.join(parent, 'Harbor Example');
  const shortParent = win32.join(workspace, 'TASKPR~1');
  const shortTask = win32.join(parent, 'HARBOR~1');
  const shortInput = win32.join(workspace, 'TASKPR~1', 'HARBOR~1');
  const allShort = win32.join(workspaceShort, 'TASKPR~1', 'HARBOR~1');
  const junction = win32.join(workspace, 'JUNCTI~1');
  const linkedTask = win32.join(junction, 'HARBOR~1');
  const outside = win32.join(drive, 'Outside', 'HARBOR~1');
  const unrelatedDrive = 'D:\\HARBOR~1';
  const real = new Map(Object.entries({ [workspaceShort]: workspace, [shortParent]: parent, [shortTask]: task,
    [shortInput]: task, [allShort]: task, [junction]: parent, [linkedTask]: task }));
  const directories = [drive, workspace, parent, task];
  const options = {
    paths: win32,
    resolvePath: async (path) => {
      assert.ok(path !== outside && path !== unrelatedDrive, 'reject foreign paths before resolving the selection');
      return real.get(path) ?? path;
    },
    stat: async (path) => {
      const index = directories.indexOf(real.get(path) ?? path);
      if (path === win32.dirname(outside)) throw Object.assign(new Error('Unknown directory'), { code: 'ENOENT' });
      assert.ok(index >= 0, path);
      return { dev: 1n, ino: BigInt(index + 1), birthtimeNs: 0n, isDirectory: () => path !== junction };
    },
  };
  for (const input of [task, shortInput, allShort]) {
    assert.equal(await canonicalSource(workspace, input, options), task);
  }
  await assert.rejects(canonicalSource(workspace, outside, options), { code: 'directory_outside_workspace' });
  await assert.rejects(canonicalSource(workspace, unrelatedDrive, options), { code: 'directory_outside_workspace' });
  await assert.rejects(canonicalSource(workspace, linkedTask, options), { code: 'unsafe_source' });
});

test('[review-142b] rejects malformed CLI preflight metadata before packaging', async (t) => {
  const f = await example(t);
  let alteration;
  const service = f.makeService({ cli: {
    async taskPreflight({ taskDir }) {
      const { report } = await inspect(taskDir, 0);
      return { ...report, ...alteration };
    },
    async taskPackage() { assert.fail('malformed preflight must stop packaging'); },
  } });
  t.after(() => service.dispose());
  for (const fields of [
    { profile: {} }, { public_metadata: [] },
    ...[{ title: {} }, { title: 42 }, { workflow_steps: {} }, { outputs: {} }, { outputs: [null] },
      { outputs: [{ file: 42 }] }, { checks: -1 }, { claims: '1' }].map((public_metadata) => ({ public_metadata })),
  ]) {
    alteration = fields;
    assert.deepEqual(await service.prepare(f.input), { status: 'unavailable', error: 'cli_response' }, JSON.stringify(fields));
  }
});


test('[review-142c] accepts a registered Windows junction through its long and short parent paths', async () => {
  const { canonicalSource } = await import('../lib/authoring-snapshot.js');
  const parent = 'C:\\Author Workspaces';
  const shortParent = 'C:\\AUTHOR~1';
  const workspace = win32.join(parent, 'Registered');
  const shortWorkspace = win32.join(shortParent, 'Registered');
  const otherWorkspace = win32.join(shortParent, 'Other');
  const target = 'D:\\Task Storage';
  const task = win32.join(target, 'Forge Task');
  const selected = win32.join(workspace, 'Forge Task');
  const selectedShort = win32.join(shortWorkspace, 'Forge Task');
  const selectedOther = win32.join(otherWorkspace, 'Forge Task');
  const resolved = new Map([
    [workspace, target], [shortWorkspace, target], [selected, task], [selectedShort, task],
  ]);
  const entries = new Map([
    [parent, [1n, true]], [shortParent, [1n, true]], [win32.join(parent, 'Other'), [2n, false]],
    [target, [3n, true]], [task, [4n, true]], [workspace, [5n, false]],
  ]);
  const options = {
    paths: win32,
    async resolvePath(path) {
      assert.ok(resolved.has(path), `Unexpected realpath: ${path}`);
      return resolved.get(path);
    },
    async stat(path) {
      assert.ok(entries.has(path), `Unexpected lstat: ${path}`);
      const [ino, directory] = entries.get(path);
      return { dev: 1n, ino, birthtimeNs: 0n, isDirectory: () => directory };
    },
  };
  assert.equal(await canonicalSource(workspace, selected, options), task);
  assert.equal(await canonicalSource(workspace, selectedShort, options), task);
  await assert.rejects(canonicalSource(workspace, selectedOther, options), { code: 'directory_outside_workspace' });
  resolved.set(shortWorkspace, 'D:\\Other Storage');
  await assert.rejects(canonicalSource(workspace, selectedShort, options), { code: 'directory_outside_workspace' });
});

const uploadTag = '[authoring-upload]';
const uploadSchema = 'playground-task-package-upload/v1';
const account = { id: 17, name: 'Fixture author', token: 'private-fixture-token' };

async function uploadExample(t, { identifyUploadAccount, endpoint = 'https://worker.invalid/api/task-packages', dryRun, upload, realCli } = {}) {
  const f = await example(t, { realCli });
  let currentAccount = account;
  const calls = [];
  if (!realCli) {
    f.cli.taskUploadPlan = async (options) => {
      calls.push({ kind: 'dry', ...options });
      const bytes = await readFile(options.packagePath);
      return dryRun?.(bytes, options) ?? {
        schema_version: uploadSchema, status: 'dry_run', endpoint, package_sha256: digest(bytes),
        package_bytes: bytes.length, visibility: options.visibility, idempotency_key: 'task-package:' + digest(bytes),
      };
    };
    f.cli.taskUploadPackage = async (options) => {
      calls.push({ kind: 'upload', ...options });
      const bytes = await readFile(options.packagePath);
      if (upload) return upload(options, bytes);
      return uploaded(options, bytes);
    };
  }
  const open = (options = {}) => {
    const service = f.makeService({ uploadCli: f.cli, identifyUploadAccount: identifyUploadAccount ?? (async () => currentAccount),
      site: 'https://site.invalid/api', ...options });
    const invoke = (action, params, peerSignal) => service[action]({ ...f.input, ...params }, undefined, peerSignal);
    return { service, invoke };
  };
  const { invoke, service } = open();
  const plan = (visibility = 'private', params, peer) => invoke('plan', { visibility, ...params }, peer);
  const confirm = (confirmation, peer) => invoke('confirm', { confirmationId: confirmation.confirmationId }, peer);
  return { ...f, open, service, invoke, calls, plan, confirm, setAccount: (value) => { currentAccount = value; },
    get zip() { return f.zip; } };
}

function uploaded(options, bytes, extra = {}) {
  return {
    schema_version: uploadSchema, status: 'uploaded', endpoint: options.endpoint,
    package_sha256: digest(bytes), package_bytes: bytes.length, visibility: options.visibility,
    idempotency_key: options.idempotencyKey, challenge_id: 42, challenge_url: 'https://site.invalid/challenge/42',
    sourceQuestionId: 'source-1',
    worker_response: { challenge_id: 42, packageSha256: digest(bytes), package_sha256: digest(bytes) },
    ...extra,
  };
}

test(`${uploadTag} requires both a verified account and a trusted preview before dry-run`, async (t) => {
  const f = await uploadExample(t);
  assert.equal((await f.plan()).error, 'prepare_again');
  await f.invoke('prepare');
  f.setAccount(null);
  assert.equal((await f.plan()).error, 'account_required');
  assert.deepEqual(f.calls, []);
});

for (const field of ['package_sha256', 'package_bytes']) {
  test(`${uploadTag} invalidates a preview when dry-run disagrees on ${field}`, async (t) => {
    const f = await uploadExample(t, { dryRun: (bytes, { visibility }) => ({
      schema_version: uploadSchema, status: 'dry_run', endpoint: 'https://worker.invalid/api/task-packages',
      package_sha256: digest(bytes), package_bytes: bytes.length, visibility, idempotency_key: 'task-package:1234',
      [field]: field === 'package_bytes' ? 1 : '0'.repeat(64),
    }) });
    await f.invoke('prepare');
    assert.equal((await f.plan()).error, 'prepare_again');
    assert.equal((await f.invoke('preview')).error, 'prepare_again');
    assert.deepEqual(f.calls.map(({ kind }) => kind), ['dry']);
  });
}

test(`${uploadTag} blocks non-local plain HTTP in the Host`, async (t) => {
  const f = await uploadExample(t, { endpoint: 'http://worker.invalid/api/task-packages' });
  await f.invoke('prepare');
  const plan = await f.plan();
  assert.equal(plan.canUpload, false);
  assert.equal((await f.confirm(plan)).error, 'insecure_endpoint');
  assert.deepEqual(f.calls.map(({ kind }) => kind), ['dry']);
});

test(`${uploadTag} does not upload before confirmation or after cancellation`, async (t) => {
  const f = await uploadExample(t);
  await f.invoke('prepare');
  const plan = await f.plan();
  assert.equal(plan.status, 'confirm_upload');
  await f.invoke('cancelUpload', { confirmationId: plan.confirmationId });
  assert.equal((await f.confirm(plan)).error, 'confirm_again');
  assert.deepEqual(f.calls.map(({ kind }) => kind), ['dry']);
});

test(`${uploadTag} invokes upload once for the exact private ZIP and exposes the normalized receipt`, async (t) => {
  const f = await uploadExample(t, { endpoint: 'http://127.0.0.1:4444/api/task-packages' });
  const preview = await f.invoke('prepare');
  const plan = await f.plan();
  const result = await f.confirm(plan);
  assert.equal(result.status, 'received');
  assert.deepEqual(result.receipt, { challengeId: '42', challengeUrl: 'https://site.invalid/challenge/42', sourceQuestionId: 'source-1' });
  const [dry, call] = f.calls;
  assert.equal(f.calls.length, 2);
  assert.equal(call.packagePath, dry.packagePath);
  assert.ok(call.packagePath.startsWith(join(f.dataDir, 'prepare-')));
  assert.equal(digest(await readFile(call.packagePath)), preview.archive.sha256);
  assert.equal(call.visibility, 'private');
  assert.equal(call.idempotencyKey, dry.idempotencyKey || 'task-package:' + preview.archive.sha256);
  assert.equal(call.timeout, 20 * 60 * 1000);
});

test(`${uploadTag} shares one running upload across peers and keeps its package through re-preparation`, async (t) => {
  const started = Promise.withResolvers();
  const finish = Promise.withResolvers();
  const f = await uploadExample(t, { upload: async (options, bytes) => {
    started.resolve(options.packagePath);
    await finish.promise;
    assert.deepEqual(await readFile(options.packagePath), bytes);
    return uploaded(options, bytes);
  } });
  const other = new AbortController();
  await f.invoke('prepare');
  f.workspaces.push({ id: 'other-workspace', path: f.workspace });
  const workspaceId = 'other-workspace';
  await f.invoke('prepare', { workspaceId }, other.signal);
  const a = await f.plan();
  const b = await f.plan('private', { workspaceId }, other.signal);
  const first = f.confirm(a);
  try {
    const zip = await started.promise;
    const again = f.confirm(a);
    const secondPeer = f.invoke('confirm', { workspaceId, confirmationId: b.confirmationId }, other.signal);
    await f.invoke('prepare');
    assert.ok((await lstat(zip)).isFile());
    finish.resolve();
    assert.deepEqual((await Promise.all([first, again, secondPeer])).map(({ status }) => status), ['received', 'received', 'received']);
    assert.equal(f.calls.filter(({ kind }) => kind === 'upload').length, 1);
    const reopened = f.open();
    const status = await reopened.invoke('uploadStatus', { workspaceId });
    assert.equal(status.operations.length, 1);
    assert.equal(status.operations[0].status, 'received');
  } finally {
    finish.resolve();
  }
});

test(`${uploadTag} invalidates the confirmation on account changes or a new plan`, async (t) => {
  const f = await uploadExample(t);
  await f.invoke('prepare');
  const first = await f.plan();
  f.setAccount({ ...account, id: 18 });
  assert.equal((await f.confirm(first)).error, 'confirm_again');
  const second = await f.plan();
  const third = await f.plan();
  assert.equal((await f.confirm(second)).error, 'confirm_again');
  assert.equal(third.visibility, 'private');
  assert.equal(f.calls.filter(({ kind }) => kind === 'upload').length, 0);
});

test(`${uploadTag} invalidates an unstarted confirmation when the source draft changes`, async (t) => {
  const f = await uploadExample(t);
  await f.invoke('prepare');
  const plan = await f.plan();
  await writeFile(join(f.taskDir, 'instruction.md'), 'changed after confirmation opened');
  assert.equal((await f.confirm(plan)).error, 'prepare_again');
  assert.deepEqual(f.calls.map(({ kind }) => kind), ['dry']);
});

for (const failure of ['timeout', 'crash', 'invalid-json']) {
  test(`${uploadTag} preserves the exact operation after ${failure} without retrying`, async (t) => {
    let attempts = 0;
    const f = await uploadExample(t, { upload: (options, bytes) => {
      if (++attempts === 1) {
        if (failure === 'invalid-json') return null;
        throw Object.assign(new Error(failure), { code: failure === 'timeout' ? 'cli_terminated' : 'cli_error' });
      }
      return uploaded(options, bytes);
    } });
    await f.invoke('prepare');
    const original = await f.plan();
    const pending = await f.confirm(original);
    assert.equal(pending.status, 'unknown');
    assert.equal((await f.confirm(original)).status, 'unknown');
    assert.equal(attempts, 1);
    const resume = await f.plan('private', { operationId: pending.id });
    assert.equal(resume.status, 'unknown');
    for (const field of ['idempotencyKey', 'endpoint', 'visibility', 'sha256', 'sizeBytes']) {
      assert.equal(resume[field], original[field], field);
    }
    assert.deepEqual(f.calls.map(({ kind }) => kind), ['dry', 'upload']);
    assert.equal(digest(await readFile(f.calls[1].packagePath)), original.sha256);
  });
}

test(`${uploadTag} reports definite HTTP refusal without returning untrusted CLI output`, async (t) => {
  const f = await uploadExample(t, { upload: () => ({ rejection: 403 }) });
  await f.invoke('prepare');
  const rejected = await f.confirm(await f.plan());
  assert.equal(rejected.status, 'rejected');
  assert.equal(rejected.httpStatus, 403);
});

test(`${uploadTag} recovers durable status by workspace and filters out credentials and raw receipt data`, async (t) => {
  const f = await uploadExample(t, { upload: (options, bytes) => uploaded(options, bytes, {
    worker_response: { challenge_id: 42, package_sha256: digest(bytes), echoed: account.token }, sourceQuestionId: account.token,
  }) });
  await f.invoke('prepare');
  const plan = await f.plan();
  const journal = join(f.dataDir, 'uploads');
  const result = await withWindowsRenameDeniedOnce(t, (source) => source.endsWith('.tmp')
    && dirname(source) === journal, () => f.confirm(plan));
  assert.equal(result.status, 'received');
  assert.equal(f.calls.filter(({ kind }) => kind === 'upload').length, 1);
  await f.service.dispose();
  const restarted = f.open();
  const status = await restarted.invoke('uploadStatus');
  assert.deepEqual(status.operations, [result]);
  assert.equal(JSON.stringify(status).includes(account.token), false);
  assert.equal(status.operations[0].receipt.sourceQuestionId, undefined);
  for (const name of await readdir(journal)) {
    assert.equal((await readFile(join(journal, name), 'utf8')).includes(account.token), false);
  }
  f.setAccount({ ...account, id: 18 });
  assert.deepEqual((await restarted.invoke('uploadStatus')).operations, []);
});

test('[upload-review] projects the attempt through confirmation, saved plan and status', async (t) => {
  let invocations = 0;
  const f = await uploadExample(t, { upload: (options, bytes) => ++invocations === 1 ? { rejection: 403 } : uploaded(options, bytes) });
  await f.invoke('prepare');
  const original = await f.confirm(await f.plan());
  const retry = await f.plan();
  const received = await f.confirm(retry);
  const status = await f.invoke('uploadStatus');
  assert.deepEqual([original.attempt, received.attempt, status.operations[0].attempt, (await f.plan()).attempt], [1, 2, 2, 2]);
});

test('[upload-review] authorizes normalized email identities and refuses name-only auth/me responses', async (t) => {
  const { createPlaygroundClient } = await import('../lib/api.js');
  let body = { user: { email: '  Fixture@Example.invalid  ' } };
  const client = createPlaygroundClient({ baseUrl: 'https://site.invalid/api',
    fetchImpl: async (url) => {
      assert.equal(String(url), 'https://site.invalid/api/auth/me');
      return Response.json(body);
    } });
  const f = await uploadExample(t, { identifyUploadAccount: async (signal) => {
    const { user } = await client.getCurrentUser({ token: account.token, signal });
    return { ...user, token: account.token };
  } });
  await f.invoke('prepare');
  const plan = await f.plan();
  assert.equal(plan.status, 'confirm_upload');
  body = { email: 'fixture@example.invalid' };
  const received = await f.confirm(plan);
  assert.equal(received.status, 'received');
  assert.equal((await f.invoke('uploadStatus')).operations[0].id, received.id);

  body = { id: 'fixture@example.invalid' };
  assert.deepEqual((await f.invoke('uploadStatus')).operations, []);
  body = { name: 'Fixture author' };
  assert.equal((await f.plan()).error, 'account_identity_missing');
  assert.deepEqual(f.calls.map(({ kind }) => kind), ['dry', 'upload']);
});

test('[upload-review] binds the receipt link to the returned challenge ID', async (t) => {
  let response = { challenge_url: 'https://site.invalid/api/user-submissions' };
  const f = await uploadExample(t, { upload: (options, bytes) => uploaded(options, bytes, response) });
  await f.invoke('prepare');
  const wrongRoute = await f.confirm(await f.plan());
  assert.equal(wrongRoute.status, 'received');
  assert.equal(wrongRoute.receipt.challengeUrl, 'https://site.invalid/challenge/42');

  response = { challenge_url: 'https://site.invalid/challenge/43' };
  await writeFile(join(f.taskDir, 'instruction.md'), 'Fixture task with an unrelated receipt URL');
  await f.invoke('prepare');
  const wrongChallenge = await f.confirm(await f.plan());
  assert.equal(wrongChallenge.receipt.challengeUrl, 'https://site.invalid/challenge/42');
  response = { challenge_id: undefined, challenge_url: 'https://site.invalid/challenge/42' };
  await writeFile(join(f.taskDir, 'instruction.md'), 'Another fixture task');
  await f.invoke('prepare');
  const noId = await f.confirm(await f.plan());
  assert.equal(noId.status, 'unknown');
  assert.equal(noId.receipt, undefined);
});

test('[upload-review] reclaims received and rejected packages and retains packages with unresolved outcomes', async (t) => {
  let outcome = 'received';
  const f = await uploadExample(t, { upload: (options, bytes) => {
    if (outcome === 'rejected') return { rejection: 403 };
    if (outcome === 'unknown') return null;
    return uploaded(options, bytes);
  } });
  await f.invoke('prepare');
  const received = await f.confirm(await f.plan());
  const receivedZip = f.zip;
  assert.equal(received.status, 'received');
  outcome = 'unknown';
  await writeFile(join(f.taskDir, 'instruction.md'), 'Changed task for the unknown outcome');
  await f.invoke('prepare');
  await assert.rejects(lstat(receivedZip), { code: 'ENOENT' });
  const unknownZip = f.zip;
  const unknown = await f.confirm(await f.plan());
  await writeFile(join(f.taskDir, 'instruction.md'), 'Changed task for the refusal case');
  await f.invoke('prepare');
  assert.ok((await lstat(unknownZip)).isFile(), 'the unknown upload pins its ZIP');
  outcome = 'rejected';
  const refusedZip = f.zip;
  const rejected = await f.confirm(await f.plan());
  assert.equal(rejected.status, 'rejected');
  await f.service.dispose();
  await assert.rejects(lstat(refusedZip), { code: 'ENOENT' });
  assert.ok((await lstat(unknownZip)).isFile());
  const reopened = f.open();
  const statuses = (await reopened.invoke('uploadStatus')).operations;
  assert.deepEqual(new Set(statuses.map(({ status }) => status)), new Set(['received', 'rejected', 'unknown']));
  const retry = await reopened.invoke('plan', { visibility: 'private', operationId: unknown.id });
  assert.equal(retry.status, 'unknown');
  assert.equal(digest(await readFile(unknownZip)), unknown.sha256);
  assert.equal(f.calls.filter(({ kind }) => kind === 'upload').length, 3);
});

test('[upload-review] reclaims a pin left before the journal record was published', async (t) => {
  const { uploadJournal } = await import('../lib/authoring-upload-journal.js');
  const f = await uploadExample(t);
  await f.invoke('prepare');
  const folder = join(f.zip, '..');
  const { identity, parentIdentity } = JSON.parse(await readFile(join(folder, 'owner.json'), 'utf8'));
  uploadJournal(await realpath(f.dataDir)).pin({ folder, identity, parentIdentity });
  assert.ok((await lstat(join(folder, 'uploads', 'pinned'))).isFile());
  await withWindowsRenameDeniedOnce(t, (source) => source === folder, () => f.service.dispose());
  await assert.rejects(lstat(folder), { code: 'ENOENT' });
  assert.deepEqual((await f.open().invoke('uploadStatus')).operations, []);
});

test('[authoring-upload-dryrun] real CLI reports the trusted prepared bytes and digest', {
  skip: !process.env.DSH_AUTHORING_REAL_CLI,
}, async (t) => {
  const f = await uploadExample(t, { realCli: process.env.DSH_AUTHORING_REAL_CLI });
  const ready = await f.invoke('prepare');
  assert.equal(ready.status, 'ready');
  const plan = await f.plan();
  assert.equal(plan.status, 'confirm_upload');
  assert.equal(plan.sha256, ready.archive.sha256);
  assert.equal(plan.sizeBytes, ready.archive.sizeBytes);
  assert.equal(plan.canUpload, false);
});

test(`${uploadTag} recovers an interrupted record as unknown without creating another attempt`, async (t) => {
  const f = await uploadExample(t, { upload: () => null });
  await f.invoke('prepare');
  const result = await f.confirm(await f.plan());
  await f.service.dispose();
  const path = join(f.dataDir, 'uploads', result.id + '.1.json');
  const persisted = JSON.parse(await readFile(path, 'utf8'));
  persisted.status = 'uploading';
  await writeFile(path, JSON.stringify(persisted));
  const reopened = f.open();
  const { operations } = await reopened.invoke('uploadStatus');
  assert.equal(operations[0].status, 'unknown');
  assert.equal(JSON.parse(await readFile(path, 'utf8')).status, 'unknown');
  assert.equal(operations[0].idempotencyKey, result.idempotencyKey);
  assert.ok((await lstat(persisted.run.folder)).isDirectory());
  assert.equal(f.calls.filter(({ kind }) => kind === 'upload').length, 1);
});

test(`${uploadTag} subprocess receives the pinned endpoint, exact flags and the verified credential via its environment`, {
  skip: process.platform === 'win32',
}, async (t) => {
  const { createPlaygroundCli } = await modules();
  const root = await mkdtemp(join(tmpdir(), 'dsh-cli-upload-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const cliPath = join(root, 'fake-cli.cjs');
  const packagePath = join(root, 'task.zip');
  const log = join(root, 'arguments.ndjson');
  await writeFile(packagePath, 'test package');
  await writeFile(cliPath, `#!/usr/bin/env node
const fs = require('node:fs');
const args = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify({ args, target: process.env.PLAYGROUND_WORKER_API_BASE,
  supplied: process.env.PLAYGROUND_TOKEN === ${JSON.stringify(account.token)},
  hasToken: Object.hasOwn(process.env, 'PLAYGROUND_TOKEN') }) + '\\n');
if (args.includes('--dry-run')) console.log('{}');
else {
  process.stderr.write('error: Worker HTTP 403: synthetic private response');
  process.exitCode = 1;
}
`, { mode: 0o700 });
  const cli = createPlaygroundCli({ command: cliPath });
  const endpoint = 'https://confirmed.invalid/api/task-packages';
  const idempotencyKey = 'task-package:fixture';
  assert.deepEqual(await cli.taskUploadPlan({ packagePath, visibility: 'private', target: 'https://configured.invalid/api' }), {});
  assert.deepEqual(await cli.taskUploadPackage({ packagePath, endpoint, idempotencyKey, visibility: 'private',
    token: account.token, timeout: 20 * 60 * 1000 }), { rejection: 403 });
  const [dry, uploaded] = (await readFile(log, 'utf8')).trim().split('\n').map(JSON.parse);
  assert.deepEqual(dry, { args: ['task', 'upload-package', '--package', packagePath, '--visibility', 'private', '--dry-run'],
    target: 'https://configured.invalid/api', supplied: false, hasToken: false });
  assert.deepEqual(uploaded, { args: ['task', 'upload-package', '--package', packagePath, '--visibility', 'private',
    '--idempotency-key', idempotencyKey, '--worker-api-base', 'https://confirmed.invalid/api', '--token-env', 'PLAYGROUND_TOKEN'],
    supplied: true, hasToken: true });
});

test('[review-147] rejects a public plan before any upload CLI call', async (t) => {
  const f = await uploadExample(t);
  assert.equal((await f.invoke('prepare')).status, 'ready');
  assert.equal((await f.plan('public')).status, 'unavailable');
  assert.deepEqual(f.calls, []);
});

test('[review-147] verifies the Worker receipt identity and package digest before releasing the ZIP', async (t) => {
  const cases = [
    { id: null, body: () => ({}), status: 'unknown' },
    { id: null, body: (sha) => ({ package_sha256: sha }), status: 'unknown' },
    { id: 42, body: () => ({ challenge_id: 42 }), status: 'unknown' },
    { id: 42, body: () => ({ challenge_id: 42, package_sha256: '0'.repeat(64) }), status: 'unknown' },
    { id: 42, body: (sha) => ({ challenge_id: 42, package_sha256: sha }), status: 'received' },
    { id: 42, body: (sha) => ({ challenge: { id: 42 }, packageSha256: sha }), status: 'received' },
    { id: 42, body: (sha) => ({ task: { challengeId: '42' }, package_sha256: sha }), status: 'received' },
    { id: 42, body: (sha) => ({ challenge: { id: 43 }, packageSha256: sha }), status: 'unknown' },
    { id: 42, body: (sha) => ({ challengeId: 42, packageSha256: sha, package_sha256: '0'.repeat(64) }), status: 'unknown' },
  ];
  for (const { id, body, status } of cases) {
    const f = await uploadExample(t, { upload: (options, bytes) => uploaded(options, bytes, {
      challenge_id: id, package: { sha256: digest(bytes), readiness: 'worker_accepted' },
      worker_response: body(digest(bytes)),
    }) });
    const ready = await f.invoke('prepare');
    const zip = f.zip;
    const plan = await f.plan();
    assert.equal(plan.sha256, ready.archive.sha256);
    const result = await f.confirm(plan);
    assert.equal(result.status, status);
    assert.equal(result.receipt?.challengeId, status === 'received' ? '42' : undefined);
    await f.service.dispose();
    if (status === 'unknown') {
      assert.equal(digest(await readFile(zip)), plan.sha256);
    } else {
      await assert.rejects(lstat(zip), { code: 'ENOENT' });
      const recordPath = join(f.dataDir, 'uploads', result.id + '.1.json');
      const record = JSON.parse(await readFile(recordPath, 'utf8'));
      assert.equal(record.version, 2);
      assert.deepEqual(record.receiptAttestation, { challengeId: '42', sha256: plan.sha256 });
      const reopened = f.open();
      const [verified] = (await reopened.invoke('uploadStatus')).operations;
      assert.equal(verified.status, 'received');
      record.receiptAttestation.sha256 = '0'.repeat(64);
      await writeFile(recordPath, JSON.stringify(record));
      const [unverified] = (await reopened.invoke('uploadStatus')).operations;
      assert.equal(unverified.status, 'unknown');
      assert.equal(unverified.receipt, undefined);
      assert.equal(unverified.packageRetained, false);
    }
  }
});

test('[review-147] reopens old received records as unconfirmed and preserves any remaining pinned ZIP', async (t) => {
  const { uploadJournal } = await import('../lib/authoring-upload-journal.js');
  for (const { label, receipt, available, hasRun } of [
    { label: 'empty Worker reply', receipt: {}, available: true, hasRun: true },
    { label: 'wrong Worker digest', receipt: { challengeId: '42' }, available: true, hasRun: false },
    { label: 'reclaimed ZIP', receipt: { challengeId: '42' }, available: false, hasRun: false },
  ]) {
    await t.test(label, async (t) => {
      const f = await uploadExample(t);
      const ready = await f.invoke('prepare');
      const zip = f.zip;
      const folder = join(zip, '..');
      const { identity, parentIdentity } = JSON.parse(await readFile(join(folder, 'owner.json'), 'utf8'));
      const plan = await f.plan();
      const id = digest(JSON.stringify(['17', plan.endpoint, plan.sha256, plan.visibility, plan.idempotencyKey]));
      const run = { folder, identity, parentIdentity };
      const journal = uploadJournal(await realpath(f.dataDir));
      journal.pin(run);
      journal.write({ version: 1, site: plan.site, id, attempt: 1, pid: process.pid, status: 'received', receipt,
        workspaceId: f.input.workspaceId, draftId: f.input.draftId, accountId: '17', accountName: account.name,
        startedAt: '2026-11-29T01:00:00Z', endpoint: plan.endpoint, visibility: plan.visibility,
        sha256: ready.archive.sha256, sizeBytes: ready.archive.sizeBytes, idempotencyKey: plan.idempotencyKey,
        ...(hasRun ? { run } : {}) });
      if (!available) await rm(folder, { recursive: true });
      await f.service.dispose();
      const reopened = f.open();
      const { operations: [result] } = await reopened.invoke('uploadStatus');
      assert.equal(result.status, 'unknown');
      assert.equal(result.receipt, undefined);
      assert.equal(result.packageRetained, available);
      assert.equal(result.idempotencyKey, plan.idempotencyKey);
      assert.equal((await reopened.invoke('plan', { visibility: 'private', operationId: id })).status, 'unknown');
      if (available) assert.equal(digest(await readFile(zip)), ready.archive.sha256);
      else await assert.rejects(lstat(zip), { code: 'ENOENT' });
      await reopened.invoke('prepare');
      assert.equal((await reopened.invoke('plan', { visibility: 'private' })).status, 'unknown');
      assert.equal(f.calls.filter(({ kind }) => kind === 'upload').length, 0);
    });
  }
});

test('[review-147] leaves a timeout unconfirmed when the platform has no supported lookup', async (t) => {
  const f = await uploadExample(t, { upload: () => { throw new Error('synthetic timeout'); } });
  assert.equal((await f.invoke('prepare')).status, 'ready');
  const original = await f.plan();
  const unknown = await f.confirm(original);
  assert.equal(unknown.status, 'unknown');
  const retry = await f.plan('private', { operationId: unknown.id });
  assert.equal(retry.status, 'unknown');
  assert.equal(retry.idempotencyKey, original.idempotencyKey);
  assert.equal((await f.confirm(retry)).status, 'unavailable');
  assert.equal((await f.plan()).status, 'unknown');
  assert.equal(digest(await readFile(f.zip)), original.sha256);
  assert.deepEqual(f.calls.map(({ kind }) => kind), ['dry', 'upload', 'dry']);
});

test('[review-147] requires a fresh confirmation for the same package after permission is restored', async (t) => {
  let allowed = false;
  const f = await uploadExample(t, { upload: (options, bytes) => allowed ? uploaded(options, bytes, {
    worker_response: { challenge_id: 42, package_sha256: digest(bytes) },
  }) : { rejection: 403 } });
  const other = new AbortController();
  const ready = await f.invoke('prepare');
  await f.invoke('prepare', {}, other.signal);
  const original = await f.plan();
  const stale = await f.plan('private', {}, other.signal);
  const refused = await f.confirm(original);
  assert.equal(refused.status, 'rejected');
  assert.equal(refused.httpStatus, 403);
  allowed = true;
  const duplicate = await f.confirm(stale, other.signal);
  assert.equal(duplicate.status, 'rejected');
  assert.equal(duplicate.attempt, 1);
  const rePrepared = await f.invoke('prepare');
  const zip = f.zip;
  assert.equal(rePrepared.archive.sha256, ready.archive.sha256);
  const updated = await f.plan();
  assert.equal(updated.status, 'confirm_upload');
  assert.notEqual(updated.confirmationId, original.confirmationId);
  assert.equal(updated.idempotencyKey, original.idempotencyKey);
  assert.equal(f.calls.filter(({ kind }) => kind === 'upload').length, 1);
  const result = await f.confirm(updated);
  assert.equal(result.status, 'received');
  assert.equal(result.id, refused.id);
  assert.equal(result.attempt, 2);
  assert.equal(f.calls.filter(({ kind }) => kind === 'upload').length, 2);
  assert.equal(f.calls.at(-1).packagePath, zip);
});

test('[review-147c] recovers a cross-process upload despite a live reused PID', async (t) => {
  const f = await uploadExample(t, { upload: () => null });
  await f.invoke('prepare');
  const result = await f.confirm(await f.plan());
  await f.service.dispose();
  const path = join(f.dataDir, 'uploads', result.id + '.1.json');
  const record = JSON.parse(await readFile(path, 'utf8'));
  const reopened = f.open();
  process.kill(process.ppid, 0);
  const records = [{ ...record, ownerStart: undefined, startedAt: new Date(Date.now() - 3_600_000).toISOString() }];
  if (process.platform === 'linux') records.unshift({ ...record, ownerStart: 'previous-writer-on-this-pid' });
  for (const abandoned of records) {
    await writeFile(path, JSON.stringify({ ...abandoned, pid: process.ppid, status: 'uploading' }));
    const { operations: [operation] } = await reopened.invoke('uploadStatus');
    assert.equal(operation.status, 'unknown');
    assert.equal(operation.idempotencyKey, result.idempotencyKey);
    assert.equal((await reopened.invoke('plan', { visibility: 'private', operationId: result.id })).status, 'unknown');
  }
  if (process.platform === 'linux') assert.ok(record.ownerStart, 'the writer records its start identity');
  assert.equal(f.calls.filter(({ kind }) => kind === 'upload').length, 1);
});

test('[review-147c] leaves an active in-process upload alone after its journal lease expires', async (t) => {
  const started = Promise.withResolvers();
  const finish = Promise.withResolvers();
  const f = await uploadExample(t, { upload: async () => {
    started.resolve();
    await finish.promise;
    return null;
  } });
  await f.invoke('prepare');
  const pending = f.confirm(await f.plan());
  try {
    await started.promise;
    const [name] = await readdir(join(f.dataDir, 'uploads'));
    const path = join(f.dataDir, 'uploads', name);
    const record = JSON.parse(await readFile(path, 'utf8'));
    await writeFile(path, JSON.stringify({ ...record, startedAt: new Date(Date.now() - 3_600_000).toISOString() }));
    const { operations: [operation] } = await f.open().invoke('uploadStatus');
    assert.equal(operation.status, 'uploading');
    assert.equal(operation.packageRetained, undefined);
    assert.equal(JSON.parse(await readFile(path, 'utf8')).status, 'uploading');
  } finally {
    finish.resolve();
    await pending;
  }
});

for (const damage of ['missing', 'same-size corrupted']) {
  test(`[review-147c] rechecks a ${damage} ZIP after an ordinary unknown upload`, async (t) => {
    const f = await uploadExample(t, { upload: () => {
      if (damage === 'missing') throw new Error('synthetic timeout');
      return null;
    } });
    await f.invoke('prepare');
    const zip = f.zip;
    const confirmed = await f.confirm(await f.plan());
    await f.service.dispose();
    const reopened = f.open();
    const { operations: [intact] } = await reopened.invoke('uploadStatus');

    if (damage === 'missing') {
      await rm(zip);
    } else {
      const bytes = await readFile(zip);
      bytes[0] ^= 0xff;
      await writeFile(zip, bytes);
    }

    const { operations: [damaged] } = await reopened.invoke('uploadStatus');
    assert.equal(damaged.status, 'unknown');
    assert.equal(damaged.packageRetained, false);
    assert.equal(damaged.receiptUnverified, undefined);
    assert.equal(damaged.idempotencyKey, confirmed.idempotencyKey);
    assert.equal(confirmed.packageRetained, true);
    assert.equal(intact.packageRetained, true);

    const plan = await reopened.invoke('plan', { visibility: 'private', operationId: damaged.id });
    assert.equal(plan.status, 'unknown');
    assert.equal(plan.packageRetained, false);
    assert.deepEqual(f.calls.map(({ kind }) => kind), ['dry', 'upload']);
  });
}

async function unverifiedPinnedPackage(t, version) {
  const { uploadJournal } = await import('../lib/authoring-upload-journal.js');
  const f = await uploadExample(t);
  await f.invoke('prepare');
  const zip = f.zip;
  const folder = join(zip, '..');
  const { identity, parentIdentity } = JSON.parse(await readFile(join(folder, 'owner.json'), 'utf8'));
  const run = { folder, identity, parentIdentity };
  const { endpoint, visibility, sha256, sizeBytes, idempotencyKey } = await f.plan();
  const id = digest(JSON.stringify(['17', endpoint, sha256, visibility, idempotencyKey]));
  const journal = uploadJournal(await realpath(f.dataDir));
  journal.pin(run);
  journal.write({ version, site: 'https://site.invalid/api', id, attempt: 1, status: 'received', receipt: { challengeId: '42' },
    workspaceId: f.input.workspaceId, draftId: f.input.draftId, accountId: '17', accountName: account.name,
    startedAt: new Date().toISOString(), endpoint, visibility, sha256, sizeBytes, idempotencyKey,
    ...(version === 2 ? { run } : {}) });
  const status = async () => (await f.invoke('uploadStatus')).operations[0];
  assert.equal((await status()).packageRetained, true);
  return { zip, status };
}

test('[review-147c] does not report a same-size corrupted ZIP as retained in v1 or v2 journals', async (t) => {
  for (const version of [1, 2]) {
    const { zip, status } = await unverifiedPinnedPackage(t, version);
    const bytes = await readFile(zip);
    bytes[0] ^= 0xff;
    await writeFile(zip, bytes);
    const result = await status();
    assert.equal(result.status, 'unknown');
    assert.equal(result.packageRetained, false, `journal v${version}`);
  }
});

test('[review-147c] rejects a legacy ZIP replaced during the digest read', async (t) => {
  const fs = (await import('node:fs/promises')).default;
  const { syncBuiltinESMExports } = await import('node:module');
  const { zip, status } = await unverifiedPinnedPackage(t, 1);
  const replacement = zip + '.replacement';
  const bytes = await readFile(zip);
  await writeFile(replacement, bytes, { mode: 0o600 });
  await utimes(zip, 1, 1);
  const originalOpen = fs.open;
  let replaced = false;
  t.mock.method(fs, 'open', async (path, ...args) => {
    const file = await originalOpen(path, ...args);
    if (path === zip && !replaced) {
      const stream = file.createReadStream.bind(file);
      file.createReadStream = (options) => {
        const input = stream(options);
        // Swap in a different inode with identical bytes as reading begins.
        const { read } = input;
        input.read = function (...args) {
          if (!replaced) {
            renameSync(zip, zip + '.original');
            renameSync(replacement, zip);
            replaced = true;
          }
          return read.apply(this, args);
        };
        return input;
      };
    }
    return file;
  });
  syncBuiltinESMExports();
  try {
    const result = await status();
    assert.equal(result.status, 'unknown');
    assert.equal(result.packageRetained, false);
    assert.equal(replaced, true);
  } finally {
    t.mock.restoreAll();
    syncBuiltinESMExports();
  }
});

test('[review-147d] distinguishes ZIP open and read failures from confirmed loss', async (t) => {
  const fs = (await import('node:fs/promises')).default;
  const { syncBuiltinESMExports } = await import('node:module');
  const f = await uploadExample(t, { upload: () => null });
  await f.invoke('prepare');
  const { id } = await f.confirm(await f.plan());
  const zip = f.zip;
  // Force a fresh integrity check without changing the archive contents.
  await utimes(zip, 1, 1);
  const originalOpen = fs.open;
  let faultAt, code, failures;
  t.mock.method(fs, 'open', async (path, ...args) => {
    if (path !== zip) return originalOpen(path, ...args);
    const failure = () => {
      failures++;
      return Object.assign(new Error('synthetic storage failure'), { code });
    };
    if (faultAt === 'open') throw failure();
    const file = await originalOpen(path, ...args);
    if (faultAt === 'read') file.createReadStream = async function* () { throw failure(); };
    return file;
  });
  syncBuiltinESMExports();
  try {
    for (faultAt of ['open', 'read']) {
      for (code of ['EIO', 'EACCES']) {
        failures = 0;
        const { operations: [polled] } = await f.invoke('uploadStatus');
        const planned = await f.plan('private', { operationId: id });
        for (const operation of [polled, planned]) {
          assert.equal(operation.status, 'unknown');
          assert.equal(operation.packageRetained, undefined, faultAt + ' ' + code);
          assert.equal(operation.retentionCheckFailed, true);
        }
        assert.equal(failures, 2, 'a transient failure is retried');
      }
    }
    faultAt = undefined;
    assert.equal((await f.invoke('uploadStatus')).operations[0].packageRetained, true);
  } finally {
    t.mock.restoreAll();
    syncBuiltinESMExports();
  }
});

test('[review-147d] shares unchanged checks and revalidates a same-size ZIP change', async (t) => {
  const fs = (await import('node:fs/promises')).default;
  const { syncBuiltinESMExports } = await import('node:module');
  const f = await uploadExample(t, { upload: () => null });
  await f.invoke('prepare');
  const { id } = await f.confirm(await f.plan());
  const zip = f.zip;
  const original = await readFile(zip);
  const originalOpen = fs.open;
  let reads = 0;
  t.mock.method(fs, 'open', async (path, ...args) => {
    const file = await originalOpen(path, ...args);
    if (path === zip) {
      const stream = file.createReadStream.bind(file);
      file.createReadStream = (options) => { reads++; return stream(options); };
    }
    return file;
  });
  syncBuiltinESMExports();
  try {
    const check = async () => (await f.invoke('uploadStatus')).operations[0].packageRetained;
    await utimes(zip, 1, 1);
    assert.deepEqual(await Promise.all([check(), check()]), [true, true]);
    assert.equal(await check(), true);
    assert.equal(reads, 1);
    const damaged = Buffer.from(original);
    damaged[0] ^= 0xff;
    await writeFile(zip, damaged);
    await utimes(zip, 1, 1);
    assert.equal(await check(), false);
    assert.equal((await f.plan('private', { operationId: id })).packageRetained, false);
    assert.equal(reads, 2);
    await writeFile(zip, original);
    assert.equal(await check(), true);
    assert.equal(reads, 3);
  } finally {
    t.mock.restoreAll();
    syncBuiltinESMExports();
  }
});

test('[review-147d] cancels retained ZIP reads with the request or the Host', async (t) => {
  const fs = (await import('node:fs/promises')).default;
  const { syncBuiltinESMExports } = await import('node:module');
  const { addAbortSignal, Readable } = await import('node:stream');
  const f = await uploadExample(t, { upload: () => null });
  await f.invoke('prepare');
  await f.confirm(await f.plan());
  const zip = f.zip;
  const originalOpen = fs.open;
  let opened;
  t.mock.method(fs, 'open', async (path, ...args) => {
    const file = await originalOpen(path, ...args);
    if (path === zip && opened) {
      const read = file.createReadStream.bind(file);
      file.createReadStream = (options) => {
        const stream = options.signal ? addAbortSignal(options.signal, new Readable({ read() {} })) : read(options);
        opened.resolve({ signal: options.signal, stream });
        return stream;
      };
    }
    return file;
  });
  syncBuiltinESMExports();
  try {
    const request = new AbortController();
    for (const cancel of [() => request.abort(), () => f.service.dispose()]) {
      await utimes(zip, 1, 1);
      opened = Promise.withResolvers();
      const status = f.service.uploadStatus(f.input, request.signal.aborted ? undefined : request.signal);
      const { signal, stream } = await opened.promise;
      assert.ok(signal, 'the stream receives a cancellation signal');
      const closed = new Promise((resolve) => stream.once('close', resolve));
      await cancel();
      await status;
      await closed;
      assert.equal(signal.aborted, true);
    }
  } finally {
    t.mock.restoreAll();
    syncBuiltinESMExports();
  }
});

for (const damage of ['missing', 'same-size corrupted']) {
  test(`[review-147d] reclaims a ${damage} retired ZIP while keeping the upload journal`, async (t) => {
    const f = await uploadExample(t, { upload: () => null });
    await f.invoke('prepare');
    const zip = f.zip;
    const folder = join(zip, '..');
    const original = await f.confirm(await f.plan());
    if (damage === 'missing') await rm(zip);
    else {
      const bytes = await readFile(zip);
      bytes[0] ^= 0xff;
      await writeFile(zip, bytes);
    }
    assert.equal((await f.invoke('uploadStatus')).operations[0].packageRetained, false);
    assert.equal((await f.invoke('prepare')).status, 'ready');
    await assert.rejects(lstat(folder), { code: 'ENOENT' });
    const operation = await f.plan('private', { operationId: original.id });
    assert.equal(operation.status, 'unknown');
    assert.equal(operation.idempotencyKey, original.idempotencyKey);
    assert.equal(operation.packageRetained, false);
    assert.deepEqual(f.calls.map(({ kind }) => kind), ['dry', 'upload']);
  });
}

test('[review-147d] reclaims a package damaged after the previous Host retired it', async (t) => {
  const f = await uploadExample(t, { upload: () => null });
  await f.invoke('prepare');
  const zip = f.zip;
  const folder = join(zip, '..');
  const original = await f.confirm(await f.plan());
  await f.service.dispose();
  const reopened = f.open();
  assert.equal((await reopened.invoke('prepare')).status, 'ready');
  assert.ok((await lstat(folder)).isDirectory(), 'the intact retired package is still protected');
  await rm(zip);
  assert.equal((await reopened.invoke('prepare')).status, 'ready');
  await assert.rejects(lstat(folder), { code: 'ENOENT' });
  const { operations: [operation] } = await reopened.invoke('uploadStatus');
  assert.equal(operation.status, 'unknown');
  assert.equal(operation.id, original.id);
  assert.equal(operation.idempotencyKey, original.idempotencyKey);
  assert.deepEqual(f.calls.map(({ kind }) => kind), ['dry', 'upload']);
});

test('[review-147d] keeps the old run pinned during an active upload even if its ZIP disappears', async (t) => {
  const started = Promise.withResolvers();
  const finish = Promise.withResolvers();
  const f = await uploadExample(t, { upload: async () => {
    started.resolve();
    await finish.promise;
    return null;
  } });
  await f.invoke('prepare');
  const zip = f.zip;
  const folder = join(zip, '..');
  const pending = f.confirm(await f.plan());
  try {
    await started.promise;
    await rm(zip);
    assert.equal((await f.invoke('prepare')).status, 'ready');
    assert.ok((await lstat(folder)).isDirectory());
    assert.equal((await f.invoke('uploadStatus')).operations[0].status, 'uploading');
    assert.deepEqual(f.calls.map(({ kind }) => kind), ['dry', 'upload']);
  } finally {
    finish.resolve();
    await pending;
  }
});

for (const update of ['repaired ZIP', 'new unresolved record', 'check failure']) {
  test('[review-147d] retains a detached run after a ' + update, async (t) => {
    const fs = (await import('node:fs')).default;
    const promises = (await import('node:fs/promises')).default;
    const { syncBuiltinESMExports } = await import('node:module');
    const { uploadJournal } = await import('../lib/authoring-upload-journal.js');
    const f = await uploadExample(t, { upload: () => null });
    await f.invoke('prepare');
    const result = await f.confirm(await f.plan());
    const zip = f.zip;
    const folder = join(zip, '..');
    const original = await readFile(zip);
    await writeFile(zip, Buffer.alloc(original.length));
    const journal = uploadJournal(f.dataDir);
    const [record] = journal.read(result.id);
    const originalRename = fs.renameSync;
    const originalOpen = promises.open;
    let raced = false;
    t.mock.method(fs, 'renameSync', (from, to) => {
      if (from === folder && !raced) {
        raced = true;
        if (update === 'new unresolved record') journal.write({ ...record, id: digest('second operation') });
        else fs.writeFileSync(zip, original);
      }
      return originalRename(from, to);
    });
    if (update === 'check failure') {
      t.mock.method(promises, 'open', (path, ...args) => {
        if (path.startsWith(folder + '.reap-') && basename(path) === 'task.zip') {
          throw Object.assign(new Error('synthetic storage failure'), { code: 'EIO' });
        }
        return originalOpen(path, ...args);
      });
    }
    syncBuiltinESMExports();
    try {
      assert.equal((await f.invoke('prepare')).status, 'ready');
      assert.equal(raced, true);
      assert.ok((await lstat(folder)).isDirectory(), 'the detached run is restored');
      assert.equal((await f.invoke('uploadStatus')).operations[0].packageRetained, update !== 'new unresolved record');
      assert.deepEqual(f.calls.map(({ kind }) => kind), ['dry', 'upload']);
    } finally {
      t.mock.restoreAll();
      syncBuiltinESMExports();
    }
  });
}

test('[review-147d] expires an unidentifiable writer lease with a reused live PID', async (t) => {
  const { uploadWriterActive } = await import('../lib/authoring-upload.js');
  const { uploadJournal } = await import('../lib/authoring-upload-journal.js');
  const f = await uploadExample(t, { upload: () => null });
  await f.invoke('prepare');
  const result = await f.confirm(await f.plan());
  const zip = f.zip;
  const folder = join(zip, '..');
  const journal = uploadJournal(f.dataDir);
  const [record] = journal.read(result.id);
  process.kill(process.ppid, 0);
  const writer = { ...record, status: 'uploading', pid: process.ppid, ownerStart: undefined };
  assert.equal(uploadWriterActive(f.dataDir, writer), true, 'a live writer without an identity has a lease');
  journal.write({ ...writer, startedAt: new Date(Date.now() - 3_600_000).toISOString() });
  assert.equal((await f.invoke('uploadStatus')).operations[0].status, 'unknown');
  assert.equal((await f.invoke('prepare')).status, 'ready');
  assert.ok((await lstat(folder)).isDirectory(), 'an expired writer still has an intact package');
  await rm(zip);
  assert.equal((await f.invoke('prepare')).status, 'ready');
  await assert.rejects(lstat(folder), { code: 'ENOENT' });
  assert.equal((await f.invoke('uploadStatus')).operations[0].idempotencyKey, result.idempotencyKey);
  assert.deepEqual(f.calls.map(({ kind }) => kind), ['dry', 'upload']);
});

test('[review-147d] prepares an unrelated draft during startup ZIP verification', async (t) => {
  const fs = (await import('node:fs/promises')).default;
  const { syncBuiltinESMExports } = await import('node:module');
  const { setTimeout } = await import('node:timers/promises');
  const f = await uploadExample(t, { upload: () => null });
  await f.invoke('prepare');
  await f.confirm(await f.plan());
  const zip = f.zip;
  await f.service.dispose();
  const checking = Promise.withResolvers();
  const release = Promise.withResolvers();
  const originalOpen = fs.open;
  t.mock.method(fs, 'open', async (path, ...args) => {
    if (path === zip) {
      checking.resolve();
      await release.promise;
    }
    return originalOpen(path, ...args);
  });
  syncBuiltinESMExports();
  try {
    const restarted = f.open();
    const prepared = restarted.invoke('prepare', { draftId: 'unrelated' });
    const deadline = setTimeout(2000, 'verification still blocking', { ref: false });
    assert.equal(await Promise.race([checking.promise, deadline]), undefined);
    const result = await Promise.race([prepared, deadline]);
    assert.equal(result?.status, 'ready');
  } finally {
    release.resolve();
    t.mock.restoreAll();
    syncBuiltinESMExports();
  }
});

for (const phase of ['open', 'stat']) {
  test('[review-147d] waits for a cancelled ZIP ' + phase + ' before opening again', async (t) => {
    const fs = (await import('node:fs/promises')).default;
    const { syncBuiltinESMExports } = await import('node:module');
    const { createUploadRetention } = await import('../lib/authoring-upload-journal.js');
    const { metadata } = await import('../lib/authoring-snapshot.js');
    const f = await uploadExample(t, { upload: () => null });
    await f.invoke('prepare');
    const zipPath = f.zip;
    const zip = await metadata(zipPath);
    const candidate = { zipPath, zip, unchanged: () => true, sha256: digest(await readFile(zipPath)) };
    const retention = createUploadRetention();
    const started = Promise.withResolvers();
    const release = Promise.withResolvers();
    const originalOpen = fs.open;
    let opens = 0;
    let closed = false;
    let reads = 0;
    t.mock.method(fs, 'open', async (path, ...args) => {
      if (path !== zipPath || ++opens > 1) return originalOpen(path, ...args);
      if (phase === 'open') {
        started.resolve();
        await release.promise;
      }
      const file = await originalOpen(path, ...args);
      const close = file.close.bind(file);
      const stat = file.stat.bind(file);
      const stream = file.createReadStream.bind(file);
      file.close = async () => { await close(); closed = true; };
      file.createReadStream = (options) => { reads++; return stream(options); };
      if (phase === 'stat') file.stat = async (options) => {
        started.resolve();
        await release.promise;
        return stat(options);
      };
      return file;
    });
    syncBuiltinESMExports();
    let retry;
    try {
      const request = new AbortController();
      const original = retention.verify(candidate, request.signal);
      await started.promise;
      request.abort();
      await assert.rejects(original, { name: 'AbortError' });
      retry = retention.verify(candidate);
      assert.equal(opens, 1, 'the previous file operation is still pending');
      release.resolve();
      assert.equal(await retry, true);
      assert.equal(opens, 2);
      assert.equal(closed, true, 'the obsolete handle was closed');
      assert.equal(reads, 0, 'the obsolete handle never started reading');
    } finally {
      release.resolve();
      await retry?.catch(() => {});
      t.mock.restoreAll();
      syncBuiltinESMExports();
    }
  });
}

for (const published of ['candidate ZIP', 'candidate folder']) {
  test('[review-147d] rediscovers a legacy ' + published + ' published during status', async (t) => {
    const fs = (await import('node:fs')).default;
    const promises = (await import('node:fs/promises')).default;
    const { syncBuiltinESMExports } = await import('node:module');
    const { uploadJournal } = await import('../lib/authoring-upload-journal.js');
    const f = await uploadExample(t, { upload: () => null });
    await f.invoke('prepare');
    const result = await f.confirm(await f.plan());
    const zip = f.zip;
    const folder = join(zip, '..');
    const added = join(f.dataDir, 'prepare-000000');
    await cp(folder, added, { recursive: true });
    const addedZip = join(added, 'task.zip');
    const bytes = await readFile(addedZip);
    bytes[0] ^= 0xff;
    const manifestPath = addedZip + '.manifest.json';
    const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
    manifest.archive.sha256 = digest(bytes);
    await writeFile(addedZip, bytes);
    await writeFile(manifestPath, JSON.stringify(manifest));
    const deferredPath = published === 'candidate ZIP' ? addedZip : added;
    const staged = join(f.root, 'pending');
    await rename(deferredPath, staged);
    const journal = uploadJournal(f.dataDir);
    const [{ run, ...record }] = journal.read(result.id);
    const legacy = { ...record, version: 1, status: 'received', startedAt: new Date().toISOString() };
    journal.write(legacy);
    journal.write({ ...legacy, id: digest('second legacy upload'), sha256: manifest.archive.sha256,
      startedAt: new Date(0).toISOString() });
    await utimes(zip, 1, 1);
    const originalRead = fs.readdirSync;
    const originalOpen = promises.open;
    t.mock.method(fs, 'readdirSync', (path, options) => {
      const entries = originalRead(path, options);
      if (path === f.dataDir && options?.withFileTypes) entries.sort((a, b) => a.name.localeCompare(b.name));
      return entries;
    });
    let publishedDuringCheck = false;
    t.mock.method(promises, 'open', async (path, ...args) => {
      if (path === zip && !publishedDuringCheck) {
        await rename(staged, deferredPath);
        publishedDuringCheck = true;
      }
      return originalOpen(path, ...args);
    });
    syncBuiltinESMExports();
    try {
      const { operations } = await f.invoke('uploadStatus');
      assert.equal(publishedDuringCheck, true);
      assert.deepEqual(operations.map(({ packageRetained }) => packageRetained), [true, true]);
    } finally {
      t.mock.restoreAll();
      syncBuiltinESMExports();
    }
  });
}

test('[review-147c] binds a custom site and Worker through dry-run, confirmation and receipt', async (t) => {
  const { createPlaygroundCli } = await modules();
  const site = 'https://site.invalid/api';
  const worker = 'https://stage-worker.invalid/packages/api';
  for (const key of ['PLAYGROUND_WORKER_API_BASE', 'PLAYGROUND_WORKER_SITE_BASE']) {
    const saved = process.env[key];
    delete process.env[key];
    t.after(() => { if (saved === undefined) delete process.env[key]; else process.env[key] = saved; });
  }
  let ignoreTarget = false;
  const f = await uploadExample(t, { dryRun: (bytes, { target, visibility }) => ({
    schema_version: uploadSchema, status: 'dry_run',
    endpoint: (target && !ignoreTarget ? target : 'https://default-worker.invalid/api') + '/task-packages',
    package_sha256: digest(bytes), package_bytes: bytes.length, visibility, idempotency_key: 'task-package:' + digest(bytes),
  }) });
  f.cli.taskUploadTarget = createPlaygroundCli({ baseUrl: site }).taskUploadTarget;
  await f.invoke('prepare');
  const unbound = await f.plan();
  assert.equal(unbound.error, 'upload_worker_not_configured');
  assert.equal((await f.confirm(unbound)).error, 'confirm_again');
  assert.deepEqual(f.calls, []);
  process.env.PLAYGROUND_WORKER_API_BASE = worker;
  process.env.PLAYGROUND_WORKER_SITE_BASE = 'https://other-site.invalid';
  assert.equal((await f.plan()).error, 'upload_worker_not_configured');
  assert.deepEqual(f.calls, []);

  process.env.PLAYGROUND_WORKER_SITE_BASE = 'https://site.invalid/';
  const obsolete = await f.plan();
  assert.equal(obsolete.endpoint, worker + '/task-packages');
  delete process.env.PLAYGROUND_WORKER_API_BASE;
  assert.equal((await f.confirm(obsolete)).error, 'confirm_again');
  assert.deepEqual(f.calls.map(({ kind }) => kind), ['dry']);

  process.env.PLAYGROUND_WORKER_API_BASE = worker;
  ignoreTarget = true;
  assert.equal((await f.plan()).error, 'upload_plan_failed');
  ignoreTarget = false;
  const plan = await f.plan();
  const result = await f.confirm(plan);
  assert.equal(result.status, 'received');
  assert.equal(result.receipt.challengeUrl, 'https://site.invalid/challenge/42');
  assert.equal(f.calls.at(-2).target + '/task-packages', plan.endpoint);
  assert.equal(f.calls.at(-1).endpoint, plan.endpoint);
  assert.equal(f.calls.filter(({ kind }) => kind === 'upload').length, 1);
});

test('[140] production composition keeps an ordinary directory local even with a working CLI and verified login', async (t) => {
  const f = await uploadExample(t);
  const production = f.open({ uploadCli: undefined });
  const ready = await production.invoke('prepare');
  assert.equal(ready.status, 'ready');
  assert.equal(ready.uploadAvailable, false);
  assert.deepEqual(await production.invoke('preview'), ready);
  assert.equal((await production.invoke('plan', { visibility: 'private' })).error, 'local_preparation_only');
  assert.equal((await production.invoke('confirm', { confirmationId: crypto.randomUUID() })).error, 'local_preparation_only');
  assert.deepEqual(f.calls, []);
});

test('[140] rejects a Worker receipt with mismatched digest spellings', async (t) => {
  const f = await uploadExample(t, { upload: (options, bytes) => uploaded(options, bytes, {
    worker_response: { challengeId: 42, packageSha256: digest(bytes), package_sha256: '0'.repeat(64) },
  }) });
  await f.invoke('prepare');
  const result = await f.confirm(await f.plan());
  assert.equal(result.status, 'unknown');
  assert.equal(result.receipt, undefined);
  assert.equal(f.calls.filter(({ kind }) => kind === 'upload').length, 1);
});

test('[140] receipt refresh uses the original site, workspace and pinned account token with explicit readable evidence', async (t) => {
  const { createPlaygroundClient } = await import('../lib/api.js');
  const f = await uploadExample(t);
  const site = 'https://site.invalid/api';
  let body = { id: '42', contentGated: false, content: 'Fixture statement', visibility: 'private', reviewStatus: 'pending' };
  let onRead;
  const reads = [];
  const client = (baseUrl) => createPlaygroundClient({ baseUrl, fetchImpl: async (url, options) => {
    reads.push([String(url), options.method, options.headers.authorization]);
    onRead?.();
    return body ? Response.json(body) : new Response(null, { status: 403 });
  } });
  await f.invoke('prepare');
  const received = await f.confirm(await f.plan());
  await f.service.dispose();
  const reader = f.open({ uploadCli: undefined, readClient: client(site) });
  const lookup = { operationId: received.id, attempt: received.attempt };
  const refresh = () => reader.invoke('refreshDetails', lookup);
  const wrongSite = 'https://other.invalid/api';
  const elsewhere = f.open({ uploadCli: undefined, site: wrongSite, readClient: client(wrongSite) });
  assert.deepEqual((await elsewhere.invoke('uploadStatus')).operations, []);
  assert.equal((await elsewhere.invoke('refreshDetails', lookup)).status, 'unavailable');
  f.workspaces.push({ id: 'unrelated', path: f.workspace });
  assert.equal((await reader.invoke('refreshDetails', { ...lookup, workspaceId: 'unrelated' })).status, 'unavailable');
  assert.equal((await reader.invoke('refreshDetails', { ...lookup, attempt: 2 })).status, 'unavailable');
  f.setAccount({ ...account, id: 18 });
  assert.equal((await refresh()).status, 'unavailable');
  assert.deepEqual(reads, []);
  f.setAccount(account);
  assert.deepEqual(await refresh(), { status: 'readable', challengeId: '42', challengeUrl: 'https://site.invalid/challenge/42',
    visibility: 'private', reviewStatus: 'pending' });
  assert.deepEqual(reads, [[site + '/challenges/42', 'GET', 'Bearer ' + account.token]]);
  for (body of [{ id: '43', contentGated: false, content: 'Wrong ID' }, { id: '42', content: 'Unspecified gate' }, { id: '42', contentGated: true, content: 'Restricted' },
    { id: '42', contentGated: false, hasContent: true, content: ' ' }, null]) {
    assert.equal((await refresh()).error, 'details_unverified');
    assert.equal((await reader.invoke('uploadStatus')).operations[0].status, 'received');
  }
  body = { id: '42', contentGated: false, content: 'Fixture statement' };
  onRead = () => f.setAccount({ ...account, id: 18 });
  assert.equal((await refresh()).status, 'unavailable');
  onRead = undefined;
  f.setAccount(account);
  const { uploadJournal } = await import('../lib/authoring-upload-journal.js');
  const journal = uploadJournal(await realpath(f.dataDir));
  const [{ site: originalSite, ...legacy }] = journal.read(received.id);
  assert.equal(originalSite, site);
  journal.write(legacy);
  assert.equal((await refresh()).status, 'readable');
  assert.deepEqual((await elsewhere.invoke('uploadStatus')).operations, []);
  const before = reads.length;
  delete legacy.receipt.challengeUrl;
  journal.write(legacy);
  assert.equal((await refresh()).status, 'unavailable');
  assert.deepEqual((await reader.invoke('uploadStatus')).operations, []);
  assert.equal(reads.length, before);
  assert.deepEqual(f.calls.map(({ kind }) => kind), ['dry', 'upload']);
});

test('[140] keeps site-less v1 receipts with a canonical site link in scoped history', async (t) => {
  const { uploadJournal } = await import('../lib/authoring-upload-journal.js');
  const f = await uploadExample(t);
  const site = 'https://site.invalid/api';
  const worker = 'https://worker.invalid/api';
  const receipt = { challengeId: '42', challengeUrl: 'https://site.invalid/challenge/42' };
  const legacy = { version: 1, id: digest('original operation'), attempt: 1, status: 'received', receipt,
    workspaceId: f.input.workspaceId, draftId: f.input.draftId, accountId: String(account.id), accountName: account.name,
    startedAt: '2026-11-29T01:00:00Z', endpoint: worker + '/task-packages', visibility: 'private',
    sha256: digest('fixture package'), sizeBytes: 15, idempotencyKey: 'task-package:legacy' };
  await mkdir(f.dataDir, { mode: 0o700 });
  const root = await realpath(f.dataDir);
  const journal = uploadJournal(root);
  journal.write(legacy);
  journal.write({ ...legacy, id: digest('no link'), receipt: { challengeId: '42' } });
  journal.write({ ...legacy, id: digest('wrong challenge link'),
    receipt: { ...receipt, challengeUrl: 'https://site.invalid/challenge/43' } });
  journal.write({ ...legacy, id: digest('explicit different site'), site: 'https://other.invalid/api' });

  const reads = [];
  const reader = f.open({ uploadCli: undefined, readClient: { baseUrl: site,
    async getChallenge(id) { reads.push(id); } } });
  const history = await reader.invoke('uploadStatus');
  assert.deepEqual(history.operations.map(({ id }) => id), [legacy.id]);
  const [operation] = history.operations;
  assert.equal(operation.status, 'unknown');
  assert.equal(operation.receiptUnverified, true);
  assert.equal(operation.receipt, undefined);
  assert.equal(operation.site, undefined);
  assert.equal(operation.idempotencyKey, legacy.idempotencyKey);
  assert.equal(operation.packageRetained, false);
  assert.deepEqual(await reader.invoke('refreshDetails', { operationId: legacy.id, attempt: 1 }),
    { status: 'unavailable', error: 'details_unverified' });
  assert.equal((await reader.invoke('plan', { operationId: legacy.id, visibility: 'private' })).error, 'confirm_again');
  assert.equal((await reader.invoke('confirm', { confirmationId: crypto.randomUUID() })).error, 'local_preparation_only');

  assert.deepEqual(await f.open({ site: worker, uploadCli: undefined }).invoke('uploadStatus'), { operations: [] });
  f.workspaces.push({ id: 'unrelated', path: f.workspace });
  assert.deepEqual(await reader.invoke('uploadStatus', { workspaceId: 'unrelated' }), { operations: [] });
  f.setAccount({ ...account, id: 18 });
  assert.deepEqual(await reader.invoke('uploadStatus'), { operations: [] });
  assert.deepEqual(reads, []);
  assert.deepEqual(f.calls, []);
  assert.deepEqual(JSON.parse(await readFile(join(root, 'uploads', `${legacy.id}.1.json`), 'utf8')), legacy);
});

test('[140] source-only Worker receipt needs one exact author-list match before reading detail', async (t) => {
  const { createPlaygroundClient } = await import('../lib/api.js');
  const source = 'worker-task-source';
  const f = await uploadExample(t, { upload: (options, bytes) => uploaded(options, bytes, {
    challenge_id: null, sourceQuestionId: source, worker_response: { sourceQuestionId: source, packageSha256: digest(bytes) },
  }) });
  await f.invoke('prepare');
  const received = await f.confirm(await f.plan());
  assert.equal(received.status, 'received');
  assert.deepEqual(received.receipt, { sourceQuestionId: source });
  const pages = [ [{ id: 'wrong', sourceQuestionId: source + '-old' }], [{ id: 'target', sourceQuestionId: source }] ];
  const paths = [];
  const site = 'https://site.invalid/api';
  const readClient = createPlaygroundClient({ baseUrl: site, fetchImpl: async (url, options) => {
    assert.equal(options.method, 'GET');
    assert.equal(options.headers.authorization, 'Bearer ' + account.token);
    paths.push(url.pathname);
    if (url.pathname === '/api/challenges/target') return Response.json({ id: 'target', contentGated: false, content: 'Readable' });
    assert.equal(url.pathname, '/api/users/me/challenges');
    const page = Number(url.searchParams.get('page'));
    return Response.json({ page, hasMore: page < pages.length, items: pages[page - 1] });
  } });
  const reader = f.open({ readClient, uploadCli: undefined });
  const refresh = () => reader.invoke('refreshDetails', { operationId: received.id, attempt: received.attempt });
  assert.equal((await refresh()).challengeId, 'target');
  assert.deepEqual(paths.splice(0), ['/api/users/me/challenges', '/api/users/me/challenges', '/api/challenges/target']);
  pages[0].push({ id: 'also-matches', sourceQuestionId: source });
  assert.equal((await refresh()).error, 'details_unverified');
  assert.ok(paths.every((path) => path === '/api/users/me/challenges'));
});

test('[140] only the initiating confirmation can stop its running invocation and its unknown key survives restart', async (t) => {
  const started = Promise.withResolvers();
  const finish = Promise.withResolvers();
  const f = await uploadExample(t, { upload: async (options, bytes) => {
    started.resolve(options.signal);
    await finish.promise;
    return uploaded(options, bytes);
  } });
  const peer = new AbortController().signal;
  const other = new AbortController().signal;
  await f.invoke('prepare', {}, peer);
  const plan = await f.plan('private', {}, peer);
  const result = f.confirm(plan, peer);
  try {
    const signal = await started.promise;
    const request = { confirmationId: plan.confirmationId };
    for (const params of [{ ...request, draftId: 'another' }, { ...request, workspaceId: 'another' },
      { ...request, taskDir: 'another' }, { confirmationId: crypto.randomUUID() }]) {
      assert.equal((await f.invoke('stopUpload', params, peer)).status, 'unavailable');
    }
    assert.equal((await f.invoke('stopUpload', request, other)).status, 'unavailable');
    f.setAccount({ ...account, id: 18 });
    assert.equal((await f.invoke('stopUpload', request, peer)).status, 'unavailable');
    assert.equal((await f.invoke('cancelUpload', request, peer)).status, 'uploading');
    assert.equal(signal.aborted, false);
    f.setAccount(account);
    assert.equal((await f.invoke('stopUpload', request, peer)).status, 'stopping');
    assert.equal(signal.aborted, true);
    assert.equal((await f.invoke('uploadStatus')).operations[0].status, 'uploading');
  } finally { finish.resolve(); }
  const stopped = await result;
  assert.equal(stopped.status, 'unknown');
  assert.equal(stopped.packageRetained, true);
  await f.service.dispose();
  const reader = f.open({ uploadCli: undefined });
  const [saved] = (await reader.invoke('uploadStatus')).operations;
  assert.equal(saved.status, 'unknown');
  assert.equal(saved.idempotencyKey, plan.idempotencyKey);
  assert.deepEqual(f.calls.map(({ kind }) => kind), ['dry', 'upload']);
});
