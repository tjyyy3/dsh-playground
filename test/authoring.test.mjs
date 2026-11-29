import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cp, lstat, mkdir, mkdtemp, readFile, readdir, rename, rm, symlink, utimes, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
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
  const root = await mkdtemp(join(tmpdir(), 'dsh-authoring-'));
  t.after(() => rm(root, { recursive: true, force: true }));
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
  const makeService = (options = {}) => createAuthoring({ dataDir, workspaceRegistry: { list: () => workspaces }, cli,
    afterCopyFile: duringCopy && ((path) => duringCopy(taskDir, path)), ...options });
  const service = makeService();
  t.after(() => service.dispose?.());
  const input = { workspaceId: 'workspace', draftId: 'draft', taskDir };
  return { root, workspace, taskDir, dataDir, input, workspaces, calls, makeService, service,
    prepare: (options, peerSignal) => service.prepare({ ...input, ...options }, undefined, peerSignal),
    preview: (peerSignal) => service.preview(input, undefined, peerSignal),
    get zip() { return zipPath; } };
}

test(`${tag} CLI wrappers use exact local arguments and a credential-free environment`, async (t) => {
  const { createPlaygroundCli } = await modules();
  assert.equal(typeof createPlaygroundCli().taskPreflight, 'function');
  const dir = await mkdtemp(join(tmpdir(), 'dsh-cli-local-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const script = join(dir, 'fake-cli.js');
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
  const script = join(f.root, 'ephemeral-cli.js');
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
