import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { cp, lstat, mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { crc32 } from 'node:zlib';
import test from 'node:test';

const fixture = fileURLToPath(new URL('./fixtures/authoring', import.meta.url));
const uploadSchema = 'playground-task-package-upload/v1';
const account = { id: 17, name: 'Fixture author', token: 'private-fixture-token' };
const digest = (value) => createHash('sha256').update(value).digest('hex');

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
  const local = [];
  const central = [];
  let offset = 0;
  for (const [name, data] of files) {
    const bytes = Buffer.from(name);
    const body = Buffer.from(data);
    const sum = crc32(body) >>> 0;
    const header = Buffer.alloc(30);
    const entry = Buffer.alloc(46);
    header.writeUInt32LE(0x04034b50, 0);
    entry.writeUInt32LE(0x02014b50, 0);
    header.writeUInt16LE(20, 4);
    entry.writeUInt16LE(20, 6);
    header.writeUInt16LE(0x800, 6);
    entry.writeUInt16LE(0x800, 8);
    header.writeUInt32LE(sum, 14);
    entry.writeUInt32LE(sum, 16);
    header.writeUInt32LE(body.length, 18);
    header.writeUInt32LE(body.length, 22);
    entry.writeUInt32LE(body.length, 20);
    entry.writeUInt32LE(body.length, 24);
    header.writeUInt16LE(bytes.length, 26);
    entry.writeUInt16LE(bytes.length, 28);
    entry.writeUInt32LE(name.endsWith('/') ? 0o40755 * 65536 : 0o100644 * 65536, 38);
    entry.writeUInt32LE(offset, 42);
    local.push(header, bytes, body);
    central.push(entry, bytes);
    offset += header.length + bytes.length + body.length;
  }
  const directory = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...local, directory, end]);
}

async function inspect(taskDir) {
  const files = [];
  const walk = async (dir, prefix = '') => {
    for (const entry of (await readdir(dir, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
      const name = prefix ? `${prefix}/${entry.name}` : entry.name;
      const full = join(dir, entry.name);
      if (entry.isDirectory()) await walk(full, name);
      else files.push([name, await readFile(full)]);
    }
  };
  await walk(taskDir);
  const classification = (name) => name === 'task.toml' ? 'trusted_runtime'
    : name.startsWith('tests/') || name.startsWith('solution/') ? 'hidden_grading' : 'public_agent_visible';
  const inventory = files.map(([path, body]) => ({
    path, size_bytes: body.length, sha256: digest(body), classification: classification(path),
  }));
  return {
    files,
    report: {
      schema_version: 'playground-task-preflight/v1',
      profile: 'standard',
      summary: { errors: 0, warnings: 0, files: files.length, total_bytes: files.reduce((n, [, b]) => n + b.length, 0) },
      findings: [],
      inventory,
      public_metadata: { title: 'Fixture task' },
    },
  };
}

function uploaded(options, bytes, extra = {}) {
  return {
    schema_version: uploadSchema,
    status: 'uploaded',
    endpoint: options.endpoint,
    package_sha256: digest(bytes),
    package_bytes: bytes.length,
    visibility: options.visibility,
    idempotency_key: options.idempotencyKey,
    challenge_id: 42,
    challenge_url: 'https://site.invalid/challenge/42',
    sourceQuestionId: 'source-1',
    package_id: 'pkg-99',
    version: '1.0.0',
    worker_response: { challenge_id: 42, packageSha256: digest(bytes), package_sha256: digest(bytes) },
    ...extra,
  };
}

async function uploadFixture(t, { identifyUploadAccount, endpoint = 'https://worker.invalid/api/task-packages', dryRun, upload } = {}) {
  const { createAuthoring } = await import('../lib/authoring.js');
  const root = await mkdtemp(join(await realpath(tmpdir()), 'dsh-authoring-upload-'));
  const services = [];
  t.after(async () => {
    for (const service of services) await service.dispose();
    await rm(root, { recursive: true, force: true });
  });
  const workspace = join(root, 'workspace');
  const dataDir = join(root, 'data');
  const taskDir = join(workspace, 'task');
  await mkdir(workspace);
  await cp(fixture, taskDir, { recursive: true });

  let zipPath;
  let currentAccount = account;
  const calls = [];
  const cli = {
    async taskPreflight({ taskDir: dir }) {
      return (await inspect(dir)).report;
    },
    async taskPackage({ taskDir: dir, out }) {
      zipPath = out;
      const { files, report } = await inspect(dir);
      const bytes = archive(files);
      await writeFile(out, bytes);
      await writeFile(out + '.manifest.json', JSON.stringify({
        schema_version: 'playground-task-package/v1',
        preflight: report,
        archive: { path: 'task.zip', size_bytes: bytes.length, sha256: digest(bytes) },
      }));
    },
    async taskUploadPlan(options) {
      calls.push({ kind: 'dry', ...options });
      const bytes = await readFile(options.packagePath);
      if (dryRun) return dryRun(bytes, options);
      return {
        schema_version: uploadSchema,
        status: 'dry_run',
        endpoint,
        package_sha256: digest(bytes),
        package_bytes: bytes.length,
        visibility: options.visibility,
        idempotency_key: options.idempotencyKey ?? ('task-package:' + digest(bytes)),
      };
    },
    async taskUploadPackage(options) {
      calls.push({ kind: 'upload', ...options });
      const bytes = await readFile(options.packagePath);
      if (upload) return upload(options, bytes);
      return uploaded(options, bytes);
    },
  };
  const workspaces = [{ id: 'workspace', path: workspace }];
  const input = { workspaceId: 'workspace', draftId: 'draft', taskDir };
  const open = (options = {}) => {
    const service = createAuthoring({
      dataDir,
      workspaceRegistry: { list: () => workspaces },
      cli,
      uploadCli: cli,
      site: 'https://site.invalid/api',
      identifyUploadAccount: identifyUploadAccount ?? (async () => currentAccount),
      ...options,
    });
    services.push(service);
    const invoke = (action, params, peerSignal) => service[action]({ ...input, ...params }, undefined, peerSignal);
    return { service, invoke };
  };
  const { service, invoke } = open();
  const plan = (visibility = 'private', params, peer) => invoke('plan', { visibility, ...params }, peer);
  const confirm = (confirmation, peer) => invoke('confirm', { confirmationId: confirmation.confirmationId }, peer);
  return {
    root, workspace, dataDir, taskDir, input, workspaces, cli, calls, service, invoke, open, plan, confirm,
    setAccount: (next) => { currentAccount = next; },
    get zip() { return zipPath; },
  };
}

test('[authoring-upload] requires verified account and trusted preview before dry-run', async (t) => {
  const f = await uploadFixture(t);
  assert.equal((await f.plan()).error, 'prepare_again');
  await f.invoke('prepare');
  f.setAccount(null);
  assert.equal((await f.plan()).error, 'account_required');
  f.setAccount({ name: 'Name Only', token: account.token });
  assert.equal((await f.plan()).error, 'account_identity_missing');
  assert.deepEqual(f.calls, []);
});

test('[authoring-upload] blocks non-local plain HTTP and allows localhost and HTTPS', async (t) => {
  const plain = await uploadFixture(t, { endpoint: 'http://worker.invalid/api/task-packages' });
  await plain.invoke('prepare');
  const blocked = await plain.plan();
  assert.equal(blocked.status, 'confirm_upload');
  assert.equal(blocked.canUpload, false);
  assert.equal((await plain.confirm(blocked)).error, 'insecure_endpoint');
  assert.deepEqual(plain.calls.map(({ kind }) => kind), ['dry']);

  const local = await uploadFixture(t, { endpoint: 'http://127.0.0.1:4444/api/task-packages' });
  await local.invoke('prepare');
  const allowed = await local.plan();
  assert.equal(allowed.canUpload, true);
  const receipt = await local.confirm(allowed);
  assert.equal(receipt.status, 'received');
  assert.equal(receipt.receipt.challengeId, '42');
  assert.equal(receipt.receipt.packageId, 'pkg-99');
  assert.equal(receipt.receipt.version, '1.0.0');
  assert.equal(receipt.receipt.challengeUrl, 'https://site.invalid/challenge/42');
});

test('[authoring-upload] never uploads before confirmation or after cancellation, account switch, or draft change', async (t) => {
  const f = await uploadFixture(t);
  await f.invoke('prepare');
  const first = await f.plan();
  assert.equal(first.status, 'confirm_upload');
  assert.equal((await f.invoke('cancelUpload', { confirmationId: first.confirmationId })).status, 'cancelled');
  assert.equal((await f.confirm(first)).error, 'confirm_again');

  const second = await f.plan();
  f.setAccount({ ...account, id: 18 });
  assert.equal((await f.confirm(second)).error, 'confirm_again');
  f.setAccount(account);

  const third = await f.plan();
  await writeFile(join(f.taskDir, 'instruction.md'), 'Modified after confirmation');
  assert.equal((await f.confirm(third)).error, 'prepare_again');
  assert.equal(f.calls.filter(({ kind }) => kind === 'upload').length, 0);
});

test('[authoring-upload] rejects tampered sealed task.zip or manifest before invoking upload CLI', async (t) => {
  for (const target of ['zip', 'manifest']) {
    const f = await uploadFixture(t);
    await f.invoke('prepare');
    const confirmation = await f.plan();
    assert.equal(confirmation.status, 'confirm_upload');
    const path = target === 'zip' ? f.zip : f.zip + '.manifest.json';
    const bytes = await readFile(path);
    bytes[0] ^= 0xff;
    await writeFile(path, bytes);
    assert.equal((await f.confirm(confirmation)).error, 'prepare_again');
    assert.equal(f.calls.filter(({ kind }) => kind === 'upload').length, 0);
  }
});

test('[authoring-upload] retries after unknown timeout reusing journaled idempotencyKey and generates fresh key on sha256 change', async (t) => {
  let dryCounter = 0;
  let uploadCalls = 0;
  const f = await uploadFixture(t, {
    // Simulate a CLI whose default dry-run key would vary unless --idempotency-key is explicitly passed.
    dryRun: (bytes, options) => ({
      schema_version: uploadSchema,
      status: 'dry_run',
      endpoint: 'https://worker.invalid/api/task-packages',
      package_sha256: digest(bytes),
      package_bytes: bytes.length,
      visibility: options.visibility,
      idempotency_key: options.idempotencyKey ?? `task-package:fresh-${++dryCounter}-${digest(bytes).slice(0, 16)}`,
    }),
    upload: (options, bytes) => {
      uploadCalls++;
      if (uploadCalls === 1) return null; // Simulates timeout / unknown outcome.
      return uploaded(options, bytes);
    },
  });

  await f.invoke('prepare');
  const firstPlan = await f.plan();
  assert.equal(firstPlan.status, 'confirm_upload');
  assert.equal(firstPlan.retryOf, undefined);
  const firstResult = await f.confirm(firstPlan);
  assert.equal(firstResult.status, 'unknown');
  assert.equal(firstResult.attempt, 1);
  assert.equal(firstResult.packageRetained, true);

  // Retry for the SAME sealed package: MUST reuse the exact journaled idempotencyKey!
  const retryPlan = await f.plan();
  assert.equal(retryPlan.status, 'confirm_upload');
  assert.equal(retryPlan.idempotencyKey, firstPlan.idempotencyKey);
  assert.deepEqual(retryPlan.retryOf, { attempt: 1, status: 'unknown' });
  const retryResult = await f.confirm(retryPlan);
  assert.equal(retryResult.status, 'received');
  assert.equal(retryResult.attempt, 2);
  assert.equal(retryResult.idempotencyKey, firstPlan.idempotencyKey);
  assert.equal(f.calls.filter(({ kind }) => kind === 'upload')[1].idempotencyKey, firstPlan.idempotencyKey);

  // Calling plan again on the already-received package returns the existing receipt without re-uploading.
  const duplicatePlan = await f.plan();
  assert.equal(duplicatePlan.status, 'received');
  assert.equal(duplicatePlan.attempt, 2);

  // Modifying the task produces a new sha256 -> MUST generate a fresh idempotencyKey!
  await writeFile(join(f.taskDir, 'instruction.md'), '# Updated instruction for new package digest\n');
  await f.invoke('prepare');
  const nextPlan = await f.plan();
  assert.equal(nextPlan.status, 'confirm_upload');
  assert.notEqual(nextPlan.sha256, firstPlan.sha256);
  assert.notEqual(nextPlan.idempotencyKey, firstPlan.idempotencyKey);
  assert.equal(nextPlan.retryOf, undefined);
});

test('[authoring-upload] ambiguous Worker aliases and dot source IDs cannot verify a receipt', async (t) => {
  for (const sourceQuestionId of ['.', '..', undefined]) {
    const f = await uploadFixture(t, {
      upload: (options, bytes) => uploaded(options, bytes, {
        challenge_id: sourceQuestionId ? undefined : 42, sourceQuestionId,
        worker_response: {
          packageSha256: digest(bytes),
          ...(sourceQuestionId ? { sourceQuestionId } : { challenge_id: 42, challengeId: 43 }),
        },
      }),
    });
    await f.invoke('prepare');
    assert.equal((await f.confirm(await f.plan())).status, 'unknown');
  }
});

test('[authoring-upload] journal persists cleanly, strips secrets, survives Windows rename retries, and fails closed on corruption', async (t) => {
  const { uploadJournal } = await import('../lib/authoring-upload-journal.js');
  const f = await uploadFixture(t, {
    upload: (options, bytes) => uploaded(options, bytes, {
      worker_response: { challenge_id: 42, packageSha256: digest(bytes), echoed: account.token },
      sourceQuestionId: account.token,
    }),
  });
  await f.invoke('prepare');
  const confirmation = await f.plan();
  const journalDir = join(f.dataDir, 'uploads');
  const received = await withWindowsRenameDeniedOnce(
    t,
    (source) => source.endsWith('.tmp') && dirname(source) === journalDir,
    () => f.confirm(confirmation),
  );
  assert.equal(received.status, 'received');
  assert.equal(received.receipt.sourceQuestionId, undefined);
  assert.equal(JSON.stringify(received).includes(account.token), false);

  // Persist check after Host restart and verify no secret ever reached disk.
  await f.service.dispose();
  for (const name of await readdir(journalDir)) {
    assert.equal((await readFile(join(journalDir, name), 'utf8')).includes(account.token), false);
  }
  const reopened = f.open();
  const status = await reopened.invoke('uploadStatus');
  assert.deepEqual(status.operations, [received]);

  // Direct journal write strips forbidden credential keys defensively.
  const journal = uploadJournal(await realpath(f.dataDir));
  const syntheticId = digest('synthetic-record');
  journal.write({
    version: 2, id: syntheticId, attempt: 1, status: 'rejected', httpStatus: 403,
    site: 'https://site.invalid/api', workspaceId: 'workspace', draftId: 'draft',
    accountId: '17', accountName: 'Fixture author', endpoint: 'https://worker.invalid/api/task-packages',
    visibility: 'private', sha256: 'b'.repeat(64), sizeBytes: 120, idempotencyKey: 'task-package:12345678',
    startedAt: new Date().toISOString(), token: 'MUST_NOT_PERSIST', password: 'SECRET_PASSWORD',
  });
  const savedRaw = await readFile(join(journalDir, `${syntheticId}.1.json`), 'utf8');
  assert.equal(savedRaw.includes('MUST_NOT_PERSIST'), false);
  assert.equal(savedRaw.includes('SECRET_PASSWORD'), false);

  // Corrupted JSON in the journal fails closed with upload_record_failed instead of crashing.
  await writeFile(join(journalDir, `${digest('corrupt')}.1.json`), '{broken-json', { mode: 0o600 });
  const corrupted = await reopened.invoke('uploadStatus');
  assert.deepEqual(corrupted, { operations: [], error: 'upload_record_failed' });
});

test('[authoring-upload] enforces Worker digest attestation, HTTP refusal classification, and stop isolation', async (t) => {
  // Mismatched worker digest spells must NOT be marked received.
  const mismatch = await uploadFixture(t, {
    upload: (options, bytes) => uploaded(options, bytes, {
      worker_response: { challengeId: 42, packageSha256: digest(bytes), package_sha256: '0'.repeat(64) },
    }),
  });
  await mismatch.invoke('prepare');
  const unattested = await mismatch.confirm(await mismatch.plan());
  assert.equal(unattested.status, 'unknown');
  assert.equal(unattested.receipt, undefined);

  // Definite HTTP 403 -> rejected; retryable HTTP 429 -> unknown.
  let code = 403;
  const refused = await uploadFixture(t, { upload: () => ({ rejection: code }) });
  await refused.invoke('prepare');
  const rejected = await refused.confirm(await refused.plan());
  assert.equal(rejected.status, 'rejected');
  assert.equal(rejected.httpStatus, 403);
  code = 429;
  const rateLimited = await refused.confirm(await refused.plan());
  assert.equal(rateLimited.status, 'unknown');
  assert.equal(rateLimited.attempt, 2);

  // Only the initiating confirmation/peer/account can stop a running upload.
  const started = Promise.withResolvers();
  const finish = Promise.withResolvers();
  const running = await uploadFixture(t, {
    upload: async (options, bytes) => {
      started.resolve(options.signal);
      await finish.promise;
      return uploaded(options, bytes);
    },
  });
  const peer = new AbortController().signal;
  const other = new AbortController().signal;
  await running.invoke('prepare', {}, peer);
  const confirmation = await running.plan('private', {}, peer);
  const inflight = running.confirm(confirmation, peer);
  try {
    const signal = await started.promise;
    assert.equal((await running.invoke('stopUpload', { confirmationId: confirmation.confirmationId }, other)).error, 'confirm_again');
    assert.equal(signal.aborted, false);
    assert.equal((await running.invoke('stopUpload', { confirmationId: confirmation.confirmationId }, peer)).status, 'stopping');
    assert.equal(signal.aborted, true);
  } finally {
    finish.resolve();
  }
  const stopped = await inflight;
  assert.equal(stopped.status, 'unknown');
  assert.equal(stopped.packageRetained, true);
});

test('[authoring-upload] binds custom site/Worker overrides and verifies readable details via readClient', async (t) => {
  const { createPlaygroundCli } = await import('../lib/cli.js');
  const { createPlaygroundClient } = await import('../lib/api.js');
  const site = 'https://site.invalid/api';
  const worker = 'https://stage-worker.invalid/packages/api';
  for (const key of ['PLAYGROUND_WORKER_API_BASE', 'PLAYGROUND_WORKER_SITE_BASE']) {
    const saved = process.env[key];
    delete process.env[key];
    t.after(() => { if (saved === undefined) delete process.env[key]; else process.env[key] = saved; });
  }
  const f = await uploadFixture(t, {
    dryRun: (bytes, { target, visibility, idempotencyKey }) => ({
      schema_version: uploadSchema, status: 'dry_run',
      endpoint: (target || 'https://default-worker.invalid/api') + '/task-packages',
      package_sha256: digest(bytes), package_bytes: bytes.length, visibility,
      idempotency_key: idempotencyKey ?? ('task-package:' + digest(bytes)),
    }),
  });
  f.cli.taskUploadTarget = createPlaygroundCli({ baseUrl: site }).taskUploadTarget;
  await f.invoke('prepare');
  assert.equal((await f.plan()).error, 'upload_worker_not_configured');

  process.env.PLAYGROUND_WORKER_API_BASE = worker;
  process.env.PLAYGROUND_WORKER_SITE_BASE = 'https://other-site.invalid';
  assert.equal((await f.plan()).error, 'upload_worker_not_configured');

  process.env.PLAYGROUND_WORKER_SITE_BASE = 'https://site.invalid/';
  const confirmation = await f.plan();
  assert.equal(confirmation.endpoint, worker + '/task-packages');
  const receipt = await f.confirm(confirmation);
  assert.equal(receipt.status, 'received');

  const readClient = createPlaygroundClient({
    baseUrl: site,
    fetchImpl: async (url, options) => {
      assert.equal(options.headers.authorization, 'Bearer ' + account.token);
      assert.equal(url.pathname, '/api/challenges/42');
      return Response.json({ id: '42', contentGated: false, content: 'Readable statement', reviewStatus: 'pending', visibility: 'private' });
    },
  });
  const reader = f.open({ readClient });
  const details = await reader.invoke('refreshDetails', { operationId: receipt.id, attempt: receipt.attempt });
  assert.deepEqual(details, {
    status: 'readable',
    challengeId: '42',
    challengeUrl: 'https://site.invalid/challenge/42',
    reviewStatus: 'pending',
    visibility: 'private',
  });
});

test('[authoring-upload] CLI taskUploadPlan and taskUploadPackage pass exact flags, parse JSON, and classify missing/old CLI', async (t) => {
  const { createPlaygroundCli } = await import('../lib/cli.js');
  const root = await mkdtemp(join(await realpath(tmpdir()), 'dsh-cli-upload-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const cliPath = join(root, 'fake-cli.cjs');
  const oldCliPath = join(root, 'old-cli.cjs');
  const packagePath = join(root, 'task.zip');
  const log = join(root, 'invocations.ndjson');
  await writeFile(packagePath, 'fake-zip-bytes');
  await writeFile(cliPath, `#!/usr/bin/env node
const fs = require('node:fs');
const args = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify({
  args,
  workerBase: process.env.PLAYGROUND_WORKER_API_BASE ?? null,
  tokenMatch: process.env.PLAYGROUND_TOKEN === ${JSON.stringify(account.token)},
  hasToken: Object.hasOwn(process.env, 'PLAYGROUND_TOKEN'),
}) + '\\n');
if (args.includes('large-stdout') || args.includes('large-stderr')) {
  process.stdout.write('{}');
  const stream = args.includes('large-stdout') ? process.stdout : process.stderr;
  stream.write(' '.repeat(2 * 1024 * 1024 + 1));
} else if (args.includes('--dry-run')) {
  console.log(JSON.stringify({ schema_version: 'playground-task-package-upload/v1', status: 'dry_run' }));
} else if (args.includes('reject-403-key')) {
  process.stderr.write('error: Worker HTTP 403: forbidden' + 'x'.repeat(2 * 1024 * 1024));
  process.exitCode = 1;
} else if (args.includes('retry-429-key')) {
  process.stderr.write('error: Worker HTTP 429: too many requests');
  process.exitCode = 1;
} else {
  console.log(JSON.stringify({ schema_version: 'playground-task-package-upload/v1', status: 'uploaded', challenge_id: 7 }));
}
`, { mode: 0o700 });
  await writeFile(oldCliPath, `#!/usr/bin/env node
process.stderr.write("error: unknown option '--idempotency-key'\\n");
process.exitCode = 1;
`, { mode: 0o700 });

  // Real Windows Job Object supervisor execution is covered in test/cli.test.mjs; stub it here so
  // five upload invocations do not compile C# via Add-Type five times on slow CI runners while
  // still asserting that taskUploadPackage enables contain: true on Windows.
  let containedLaunches = 0;
  const cli = createPlaygroundCli({
    command: cliPath,
    launchWindowsJob: async (launch) => {
      containedLaunches += 1;
      return launch;
    },
  });
  const endpoint = 'https://confirmed.invalid/api/task-packages';

  const dry = await cli.taskUploadPlan({
    packagePath, visibility: 'private', target: 'https://configured.invalid/api', idempotencyKey: 'task-package:retry-key',
  });
  assert.equal(dry.status, 'dry_run');
  assert.equal(containedLaunches, 0);

  const ok = await cli.taskUploadPackage({
    packagePath, endpoint, visibility: 'private', idempotencyKey: 'task-package:good-key', token: account.token, timeout: 10000,
  });
  assert.equal(ok.status, 'uploaded');
  assert.equal(ok.challenge_id, 7);

  const rejected = await cli.taskUploadPackage({
    packagePath, endpoint, visibility: 'private', idempotencyKey: 'reject-403-key', token: account.token, timeout: 10000,
  });
  assert.deepEqual(rejected, { rejection: 403 });

  const retryable = await cli.taskUploadPackage({
    packagePath, endpoint, visibility: 'private', idempotencyKey: 'retry-429-key', token: account.token, timeout: 10000,
  });
  assert.equal(retryable, null);

  const entries = (await readFile(log, 'utf8')).trim().split('\n').map(JSON.parse);
  assert.deepEqual(entries[0], {
    args: ['task', 'upload-package', '--package', packagePath, '--visibility', 'private', '--dry-run', '--json', '--idempotency-key', 'task-package:retry-key'],
    workerBase: 'https://configured.invalid/api',
    tokenMatch: false,
    hasToken: false,
  });
  assert.deepEqual(entries[1], {
    args: ['task', 'upload-package', '--package', packagePath, '--visibility', 'private', '--idempotency-key', 'task-package:good-key',
      '--worker-api-base', 'https://confirmed.invalid/api', '--token-env', 'PLAYGROUND_TOKEN', '--json'],
    workerBase: null,
    tokenMatch: true,
    hasToken: true,
  });

  for (const idempotencyKey of ['large-stdout', 'large-stderr']) {
    const options = { packagePath, endpoint, visibility: 'private', idempotencyKey, token: account.token, timeout: 10000 };
    await assert.rejects(cli.taskUploadPlan(options), { code: 'cli_output_truncated' });
    assert.equal(await cli.taskUploadPackage(options), null);
  }
  if (process.platform === 'win32') assert.equal(containedLaunches, 5);

  // Missing CLI -> cli_not_found; older CLI without upload-package/--idempotency-key -> cli_upload_unsupported.
  const missingCli = createPlaygroundCli({ command: join(root, 'does-not-exist.cjs') });
  await assert.rejects(missingCli.taskUploadPlan({ packagePath, visibility: 'private' }), { code: 'cli_not_found' });

  const oldCli = createPlaygroundCli({ command: oldCliPath });
  await assert.rejects(oldCli.taskUploadPlan({ packagePath, visibility: 'private' }), { code: 'cli_upload_unsupported' });

  // Verify authoring-upload surfaces cli_not_found and cli_upload_unsupported cleanly to the UI.
  const fOld = await uploadFixture(t, {
    dryRun: () => { throw Object.assign(new Error('old cli'), { code: 'cli_upload_unsupported' }); },
  });
  await fOld.invoke('prepare');
  assert.equal((await fOld.plan()).error, 'cli_upload_unsupported');
});

test('[authoring-upload] production Host apply() wires uploadCli and invalidates upload confirmations on credential change', async (t) => {
  const { apply } = await import('../index.js');
  let providedQueries;
  let credentialListener;
  const disposers = [];
  const ctx = {
    tools: { register() {} },
    inject(deps, fn) {
      if (deps.includes('workspaceRegistry')) {
        const scope = {
          tools: { register() {} },
          workspaceRegistry: { list: () => [] },
          credentials: {
            get: async () => '',
            onChange: (listener) => {
              credentialListener = listener;
              return () => {};
            },
          },
          sessionProjections: { register() {} },
          sessionController: {},
          agents: {},
          workingDirectory: { get: () => '' },
          commands: { register() {} },
          effect(fnEffect) { disposers.push(fnEffect()); },
          inject(_subDeps, subFn) {
            subFn({
              provide(name, service) { if (name === 'playgroundQueries') providedQueries = service; },
              typert: { register() {} },
              systemPrompt: { context() {}, getContextOrder: () => 0 },
            });
          },
        };
        fn(scope);
      }
    },
  };
  apply(ctx, { baseUrl: 'https://play.invalid/api' });
  t.after(async () => {
    for (const dispose of disposers) await dispose?.();
  });
  assert.ok(providedQueries, 'playgroundQueries service should be registered');
  assert.equal(typeof credentialListener, 'function');
  // Calling credentialListener must not throw and should cleanly invalidate confirmations.
  credentialListener('PLAYGROUND_TOKEN');
});

function deadProcessPid() {
  const child = spawnSync(process.execPath, ['-e', ''], { windowsHide: true });
  assert.ok(Number.isInteger(child.pid) && child.pid > 0);
  return child.pid;
}

test('[review-fix-1&2] unified exclusive journal lock never reclaims live PIDs, reclaims dead PIDs, and kernel-enforces non-overwrite', async (t) => {
  const { uploadJournal } = await import('../lib/authoring-upload-journal.js');
  const root = await mkdtemp(join(await realpath(tmpdir()), 'dsh-journal-lock-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const journal = uploadJournal(root);
  const id = digest('lock-test-op');
  const base = {
    version: 2, id, attempt: 1, status: 'uploading',
    site: 'https://site.invalid/api', workspaceId: 'workspace', draftId: 'draft',
    accountId: '17', accountName: 'Fixture author', endpoint: 'https://worker.invalid/api/task-packages',
    visibility: 'private', sha256: 'c'.repeat(64), sizeBytes: 120, idempotencyKey: 'task-package:12345678',
    startedAt: new Date().toISOString(),
  };

  // Two exclusive writes for the same (id, attempt): first wins, second returns false without overwriting.
  assert.equal(journal.write({ ...base, accountName: 'First writer' }, true), true);
  assert.equal(journal.write({ ...base, accountName: 'Second writer' }, true), false);
  assert.equal(journal.read(id)[0].accountName, 'First writer');

  // A valid lock held by a LIVE PID is NEVER reclaimed based on elapsed time alone.
  const uploadsDir = join(root, 'uploads');
  const attempt2Lock = join(uploadsDir, `${id}.2.json.lock`);
  await writeFile(attempt2Lock, JSON.stringify({
    version: 1, pid: process.pid, startedAt: new Date(Date.now() - 120_000).toISOString(),
  }), { mode: 0o600 });
  assert.throws(() => journal.write({ ...base, attempt: 2 }, true), { code: 'upload_lock_busy' });
  await rm(attempt2Lock, { force: true });

  // An orphaned .lock from an EXITED process is safely reclaimed and attempt 2 publishes cleanly.
  const deadPid = deadProcessPid();
  await writeFile(attempt2Lock, JSON.stringify({
    version: 1, pid: deadPid, startedAt: new Date().toISOString(),
  }), { mode: 0o600 });
  assert.equal(journal.write({ ...base, attempt: 2, accountName: 'Recovered writer' }, true), true);
  assert.equal(journal.read(id)[0].attempt, 2);
  assert.equal(journal.read(id)[0].accountName, 'Recovered writer');
  await assert.rejects(lstat(attempt2Lock), { code: 'ENOENT' });

  const scope = digest('same-operation');
  const secondary = uploadJournal(root);
  assert.equal(journal.reservePackage(scope, base).owner, true);
  assert.equal(secondary.reservePackage(scope, base).owner, false);
  assert.equal(secondary.writeReserved(scope, { ...base, attempt: 3 }).status, 'written');
  journal.releasePackageReservation(scope, id);
  assert.equal(journal.reservePackage(scope, { ...base, id: digest('different') }).id, id);

  const busy = digest('busy');
  journal.reservePackage(busy, base);
  await writeFile(join(uploadsDir, busy + '.pkg.json.lock'), JSON.stringify({ pid: process.pid }), { mode: 0o600 });
  assert.doesNotThrow(() => journal.releasePackageReservation(busy, id));
  assert.equal(journal.readPackageReservation(busy).id, id);

  // Hold two failed exclusive opens across replacement of a stale guard.
  const { fingerprint } = await import('../lib/authoring-snapshot.js');
  const lock = join(uploadsDir, id + '.4.json.lock');
  const publish = () => journal.write({ ...base, attempt: 4 }, true);
  await writeFile(lock, JSON.stringify({ pid: process.pid }), { mode: 0o600 });
  fs.utimesSync(lock, 1, 1);
  const read = fs.readFileSync;
  let failedRead = false;
  const transient = t.mock.method(fs, 'readFileSync', (path, ...args) => {
    if (path === lock && !failedRead) {
      failedRead = true;
      throw Object.assign(new Error('Transient read failure'), { code: 'EIO' });
    }
    return read(path, ...args);
  });
  syncBuiltinESMExports();
  try {
    assert.throws(publish, { code: 'upload_lock_busy' });
    assert.ok(failedRead);
  } finally {
    transient.mock.restore();
    syncBuiltinESMExports();
  }

  await writeFile(lock, JSON.stringify({ pid: deadPid }));
  const guard = lock + '.reclaim-' + digest(fingerprint(await lstat(lock, { bigint: true }))).slice(0, 16);
  await writeFile(guard, JSON.stringify({ pid: deadPid }), { mode: 0o600 });
  const open = fs.openSync;
  let observers = 0;
  const replacement = JSON.stringify({ pid: process.pid });
  const contention = t.mock.method(fs, 'openSync', (path, ...args) => {
    if (path !== guard || observers >= 2) return open(path, ...args);
    try {
      return open(path, ...args);
    } catch (error) {
      if (++observers === 1) {
        assert.throws(publish, { code: 'upload_lock_busy' });
      } else {
        fs.rmSync(guard);
        fs.writeFileSync(guard, replacement, { mode: 0o600, flag: 'wx' });
      }
      throw error;
    }
  });
  // A delayed read from either observer would still describe the old owner.
  const staleView = t.mock.method(fs, 'readFileSync', (path, ...args) =>
    path === guard ? JSON.stringify({ pid: deadPid }) : read(path, ...args));
  syncBuiltinESMExports();
  try {
    assert.throws(publish, { code: 'upload_lock_busy' });
    assert.equal(observers, 2);
    assert.equal(await readFile(guard, 'utf8'), replacement);
  } finally {
    staleView.mock.restore();
    contention.mock.restore();
    syncBuiltinESMExports();
  }

  // Resume reclamation without hard links. A competing writer must stay out
  // during both stale-lock removal and the final rename.
  await rm(guard);
  const remove = fs.rmSync;
  let contender;
  const removal = t.mock.method(fs, 'rmSync', (path, ...args) => {
    if (path === lock && !contender) {
      contender = true;
      assert.throws(publish, { code: 'upload_lock_busy' });
    }
    return remove(path, ...args);
  });
  const fallback = t.mock.method(fs, 'linkSync', () => {
    assert.throws(publish, { code: 'upload_lock_busy' });
    throw Object.assign(new Error('No hard links'), { code: 'ENOTSUP' });
  });
  syncBuiltinESMExports();
  try {
    assert.equal(publish(), true);
    assert.ok(contender);
    assert.equal(fallback.mock.callCount(), 1);
    assert.equal(secondary.write({ ...base, attempt: 4 }, true), false);
  } finally {
    fallback.mock.restore();
    removal.mock.restore();
    syncBuiltinESMExports();
  }

  // Paused-writer reproduction: even if another writer publishes final AFTER stat(final)
  // saw absent (and before linkSync / O_CREAT|O_EXCL), kernel EEXIST guarantees the paused
  // writer returns owner: false and NEVER overwrites the already-published reservation!
  const scopeId = digest('paused-writer-scope');
  const finalPkg = join(uploadsDir, `${scopeId}.pkg.json`);
  const idA = digest('op-paused-A');
  const idB = digest('op-winner-B');
  const origLstat = fs.lstatSync;
  let injected = false;
  const mockLstat = t.mock.method(fs, 'lstatSync', (path, options) => {
    const result = origLstat(path, options);
    if (!injected && path === finalPkg && result === undefined) {
      injected = true;
      // Simulate concurrent writer B publishing finalPkg right after writer A's stat(final) returned undefined.
      fs.writeFileSync(finalPkg, JSON.stringify({
        version: 2, id: idB, idempotencyKey: 'task-package:winner-key-B', pid: process.pid, reservedAt: new Date().toISOString(),
      }), { flag: 'wx', mode: 0o600 });
    }
    return result;
  });
  syncBuiltinESMExports();
  try {
    const resA = journal.reservePackage(scopeId, { id: idA, idempotencyKey: 'task-package:paused-key-A' });
    assert.equal(injected, true);
    assert.equal(resA.owner, false);
    assert.equal(resA.id, idB);
    assert.equal(resA.idempotencyKey, 'task-package:winner-key-B');
    // Confirm the file on disk still holds writer B's reservation untouched.
    const onDisk = journal.readPackageReservation(scopeId);
    assert.equal(onDisk.id, idB);
    assert.equal(onDisk.idempotencyKey, 'task-package:winner-key-B');
  } finally {
    mockLstat.mock.restore();
    syncBuiltinESMExports();
  }
});

test('[review-fix-r2-2] recovers an orphaned package reservation whose owner exited before writing any attempt record', async (t) => {
  const f = await uploadFixture(t);
  const ready = await f.invoke('prepare');
  assert.equal(ready.status, 'ready');
  const uploadsDir = join(f.dataDir, 'uploads');
  await mkdir(uploadsDir, { recursive: true, mode: 0o700 });
  const endpoint = 'https://worker.invalid/api/task-packages';
  const scopeId = digest(JSON.stringify(['17', 'https://site.invalid/api', endpoint, ready.archive.sha256, 'private']));
  const orphanedId = digest('crashed-before-attempt-write');
  const deadPid = deadProcessPid();
  const pkgFile = join(uploadsDir, `${scopeId}.pkg.json`);

  // Case A: orphaned reservation exists BEFORE plan() runs -> plan() reclaims it and upload succeeds.
  await writeFile(pkgFile, JSON.stringify({
    version: 2, id: orphanedId, idempotencyKey: 'task-package:orphaned-key-1', pid: deadPid, reservedAt: new Date().toISOString(),
  }), { mode: 0o600 });
  const planned = await f.plan();
  assert.equal(planned.status, 'confirm_upload');
  assert.notEqual(planned.idempotencyKey, 'task-package:orphaned-key-1');
  await assert.rejects(lstat(pkgFile), { code: 'ENOENT' });

  // Case B: orphaned reservation appears AFTER plan() and BEFORE confirm() -> start() reclaims it and uploads cleanly.
  await writeFile(pkgFile, JSON.stringify({
    version: 2, id: orphanedId, idempotencyKey: 'task-package:orphaned-key-2', pid: deadPid, reservedAt: new Date().toISOString(),
  }), { mode: 0o600 });
  const result = await f.confirm(planned);
  assert.equal(result.status, 'received');
  assert.equal(result.idempotencyKey, planned.idempotencyKey);
  assert.equal(f.calls.filter(({ kind }) => kind === 'upload').length, 1);
});

test('[review-fix-r2-3] cross-workspace concurrent confirmation on activePackages fast path associates the second workspace for status and refreshDetails', async (t) => {
  const { createPlaygroundClient } = await import('../lib/api.js');
  let drySeq = 0;
  const uploadStarted = Promise.withResolvers();
  const finishUpload = Promise.withResolvers();
  const site = 'https://site.invalid/api';
  const f = await uploadFixture(t, {
    dryRun: (bytes, options) => ({
      schema_version: uploadSchema,
      status: 'dry_run',
      endpoint: 'https://worker.invalid/api/task-packages',
      package_sha256: digest(bytes),
      package_bytes: bytes.length,
      visibility: options.visibility,
      idempotency_key: options.idempotencyKey ?? `task-package:ws-${++drySeq}-${digest(bytes).slice(0, 12)}`,
    }),
    upload: async (options, bytes) => {
      uploadStarted.resolve(options.idempotencyKey);
      await finishUpload.promise;
      return uploaded(options, bytes);
    },
  });

  // Set up a second registered workspace with an identical Harbor task copy.
  const workspaceB = join(f.root, 'workspace-b');
  const taskDirB = join(workspaceB, 'task');
  await mkdir(workspaceB);
  await cp(f.taskDir, taskDirB, { recursive: true });
  f.workspaces.push({ id: 'workspace-b', path: workspaceB });

  const readClient = createPlaygroundClient({
    baseUrl: site,
    fetchImpl: async (url) => {
      assert.equal(url.pathname, '/api/challenges/42');
      return Response.json({ id: '42', contentGated: false, content: 'Readable across workspaces', reviewStatus: 'pending', visibility: 'private' });
    },
  });
  const { service } = f.open({ readClient });

  const peerA = new AbortController().signal;
  const peerB = new AbortController().signal;
  const inputA = { workspaceId: 'workspace', draftId: 'draft-a', taskDir: f.taskDir };
  const inputB = { workspaceId: 'workspace-b', draftId: 'draft-b', taskDir: taskDirB };
  await service.prepare(inputA, undefined, peerA);
  await service.prepare(inputB, undefined, peerB);

  const planA = await service.plan({ ...inputA, visibility: 'private' }, undefined, peerA);
  const planB = await service.plan({ ...inputB, visibility: 'private' }, undefined, peerB);
  assert.notEqual(planA.idempotencyKey, planB.idempotencyKey);

  const confirmA = service.confirm({ ...inputA, confirmationId: planA.confirmationId }, undefined, peerA);
  const confirmB = service.confirm({ ...inputB, confirmationId: planB.confirmationId }, undefined, peerB);
  let resA, resB;
  try {
    await uploadStarted.promise;
    finishUpload.resolve();
    [resA, resB] = await Promise.all([confirmA, confirmB]);
  } finally {
    finishUpload.resolve();
  }
  assert.equal(f.calls.filter(({ kind }) => kind === 'upload').length, 1);
  assert.equal(resA.status, 'received');
  assert.equal(resB.status, 'received');
  assert.equal(resB.id, resA.id);

  // Workspace B MUST see the operation in uploadStatus and be authorized for refreshDetails!
  const statusB = await service.uploadStatus({ workspaceId: 'workspace-b', draftId: 'draft-b' }, undefined, peerB);
  assert.equal(statusB.operations.length, 1);
  assert.equal(statusB.operations[0].id, resA.id);
  const detailsB = await service.refreshDetails({
    workspaceId: 'workspace-b', operationId: resB.id, attempt: resB.attempt,
  }, undefined, peerB);
  assert.equal(detailsB.status, 'readable');
  assert.equal(detailsB.challengeId, '42');
});

test('[review-fix-3] concurrent confirmations with distinct dry-run keys for the same package share one reservation and upload once', async (t) => {
  let drySeq = 0;
  const uploadStarted = Promise.withResolvers();
  const finishUpload = Promise.withResolvers();
  const f = await uploadFixture(t, {
    dryRun: (bytes, options) => ({
      schema_version: uploadSchema,
      status: 'dry_run',
      endpoint: 'https://worker.invalid/api/task-packages',
      package_sha256: digest(bytes),
      package_bytes: bytes.length,
      visibility: options.visibility,
      idempotency_key: options.idempotencyKey ?? `task-package:distinct-${++drySeq}-${digest(bytes).slice(0, 12)}`,
    }),
    upload: async (options, bytes) => {
      uploadStarted.resolve(options.idempotencyKey);
      await finishUpload.promise;
      return uploaded(options, bytes);
    },
  });
  const peerA = new AbortController().signal;
  const peerB = new AbortController().signal;
  await f.invoke('prepare', {}, peerA);
  await f.invoke('prepare', {}, peerB);

  // Both peers plan BEFORE either confirms, receiving two distinct dry-run keys!
  const planA = await f.plan('private', {}, peerA);
  const planB = await f.plan('private', {}, peerB);
  assert.equal(planA.status, 'confirm_upload');
  assert.equal(planB.status, 'confirm_upload');
  assert.notEqual(planA.idempotencyKey, planB.idempotencyKey);

  const confirmA = f.confirm(planA, peerA);
  const confirmB = f.confirm(planB, peerB);
  let resA, resB;
  try {
    const winningKey = await uploadStarted.promise;
    assert.ok([planA.idempotencyKey, planB.idempotencyKey].includes(winningKey));
    finishUpload.resolve();
    [resA, resB] = await Promise.all([confirmA, confirmB]);
  } finally {
    finishUpload.resolve();
  }
  assert.equal(f.calls.filter(({ kind }) => kind === 'upload').length, 1);
  assert.equal(resA.status, 'received');
  assert.equal(resB.status, 'received');
  assert.equal(resA.id, resB.id);
  assert.equal(resA.idempotencyKey, resB.idempotencyKey);
});

test('[review-fix-4] stopUpload aborts during pre-upload verification before journal write or CLI dispatch', async (t) => {
  const verifyEntered = Promise.withResolvers();
  const releaseVerify = Promise.withResolvers();
  let calls = 0;
  const f = await uploadFixture(t, {
    identifyUploadAccount: async (signal) => {
      calls++;
      // Call 1 = plan; Call 2 = start() pre-upload account check (pause here); Call 3 = stopUpload() check.
      if (calls === 2) {
        verifyEntered.resolve();
        await new Promise((resolve) => {
          signal.addEventListener('abort', resolve, { once: true });
          releaseVerify.promise.then(resolve);
        });
      }
      return account;
    },
  });
  const peer = new AbortController().signal;
  await f.invoke('prepare', {}, peer);
  const confirmation = await f.plan('private', {}, peer);
  const pending = f.confirm(confirmation, peer);
  await verifyEntered.promise;
  const stopped = await f.invoke('stopUpload', { confirmationId: confirmation.confirmationId }, peer);
  assert.equal(stopped.status, 'stopping');
  releaseVerify.resolve();
  const outcome = await pending;
  assert.equal(outcome.status, 'cancelled');
  assert.equal(f.calls.filter(({ kind }) => kind === 'upload').length, 0);
  assert.deepEqual((await f.invoke('uploadStatus', {}, peer)).operations, []);
});

test('[review-fix-5] retryOperationId binds strictly to original endpoint and key and rejects target endpoint changes', async (t) => {
  let activeEndpoint = 'https://worker-a.invalid/api/task-packages';
  let uploadCount = 0;
  const f = await uploadFixture(t, {
    dryRun: (bytes, options) => ({
      schema_version: uploadSchema,
      status: 'dry_run',
      endpoint: activeEndpoint,
      package_sha256: digest(bytes),
      package_bytes: bytes.length,
      visibility: options.visibility,
      idempotency_key: options.idempotencyKey ?? `task-package:ep-${++uploadCount}-${digest(bytes).slice(0, 12)}`,
    }),
    upload: () => null, // First attempt ends unknown.
  });
  await f.invoke('prepare');
  const firstPlan = await f.plan();
  const firstResult = await f.confirm(firstPlan);
  assert.equal(firstResult.status, 'unknown');

  // If the configured Worker endpoint changes, explicit retry for the original operation MUST fail with retry_target_changed.
  activeEndpoint = 'https://worker-b.invalid/api/task-packages';
  const mismatch = await f.plan('private', { retryOperationId: firstResult.id });
  assert.equal(mismatch.error, 'retry_target_changed');

  // A separate non-retry plan() against Worker B still works explicitly as a new upload.
  const freshOnB = await f.plan();
  assert.equal(freshOnB.status, 'confirm_upload');
  assert.equal(freshOnB.endpoint, 'https://worker-b.invalid/api/task-packages');
  assert.equal(freshOnB.retryOf, undefined);

  // Restoring Worker A allows explicit retryOperationId with the exact original idempotencyKey.
  activeEndpoint = 'https://worker-a.invalid/api/task-packages';
  const boundRetry = await f.plan('private', { retryOperationId: firstResult.id });
  assert.equal(boundRetry.status, 'confirm_upload');
  assert.equal(boundRetry.endpoint, firstResult.endpoint);
  assert.equal(boundRetry.idempotencyKey, firstResult.idempotencyKey);
  assert.deepEqual(boundRetry.retryOf, { attempt: 1, status: 'unknown' });
});

test('[review-fix-r3] atomic orphan reclaim preserves reservations with published attempts and guards second dry-run endpoint drift', async (t) => {
  const { uploadJournal } = await import('../lib/authoring-upload-journal.js');
  const root = await mkdtemp(join(await realpath(tmpdir()), 'dsh-r3-reclaim-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const uploadsDir = join(root, 'uploads');
  await mkdir(uploadsDir, { recursive: true, mode: 0o700 });
  const journal = uploadJournal(root);
  const scopeId = digest('r3-scope');
  const opId = digest('r3-op');
  const deadPid = deadProcessPid();
  await writeFile(join(uploadsDir, `${scopeId}.pkg.json`), JSON.stringify({
    version: 2, id: opId, idempotencyKey: 'task-package:r3-key', pid: deadPid, reservedAt: new Date().toISOString(),
  }), { mode: 0o600 });
  // Publish an attempt record for opId -> atomic reclaim MUST NOT delete the reservation even though pid exited!
  journal.write({
    version: 2, id: opId, attempt: 1, status: 'unknown',
    site: 'https://site.invalid/api', workspaceId: 'workspace', draftId: 'draft',
    accountId: '17', accountName: 'Fixture author', endpoint: 'https://worker.invalid/api/task-packages',
    visibility: 'private', sha256: 'e'.repeat(64), sizeBytes: 100, idempotencyKey: 'task-package:r3-key',
    startedAt: new Date().toISOString(),
  }, true);
  assert.equal(journal.reclaimOrphanedPackageReservation(scopeId), false);
  assert.equal(journal.readPackageReservation(scopeId)?.id, opId);

  // Endpoint drift between first dry-run and second dry-run (when reusing a live reservation without target override) fails with upload_plan_failed.
  let dryCalls = 0;
  const f = await uploadFixture(t, {
    dryRun: (bytes, options) => {
      dryCalls++;
      return {
        schema_version: uploadSchema,
        status: 'dry_run',
        endpoint: dryCalls === 1 ? 'https://worker-1.invalid/api/task-packages' : 'https://worker-2.invalid/api/task-packages',
        package_sha256: digest(bytes),
        package_bytes: bytes.length,
        visibility: options.visibility,
        idempotency_key: options.idempotencyKey ?? 'task-package:initial-dry-key',
      };
    },
  });
  const ready = await f.invoke('prepare');
  const fUploads = join(f.dataDir, 'uploads');
  await mkdir(fUploads, { recursive: true, mode: 0o700 });
  const driftScope = digest(JSON.stringify(['17', 'https://site.invalid/api', 'https://worker-1.invalid/api/task-packages', ready.archive.sha256, 'private']));
  await writeFile(join(fUploads, `${driftScope}.pkg.json`), JSON.stringify({
    version: 2, id: digest('live-res-id'), idempotencyKey: 'task-package:reserved-key', pid: process.pid, reservedAt: new Date().toISOString(),
  }), { mode: 0o600 });
  const drifted = await f.plan();
  assert.equal(drifted.status, 'unavailable');
  assert.equal(drifted.error, 'upload_plan_failed');
  assert.equal(dryCalls, 2);
});

test('[A20/B18+B19] uploadStatus distinguishes transient identity verification failure from sign-out and isolates accounts', async (t) => {
  let mode = 'ok';
  let abortTarget;
  const f = await uploadFixture(t, {
    identifyUploadAccount: async (signal) => {
      if (mode === 'transient') throw new Error('network timeout');
      if (mode === 'signed_out') return undefined;
      if (mode === 'missing_id') return { name: 'Name Only', token: account.token };
      if (mode === 'other_user') return { id: 18, name: 'Other author', token: 'other-token' };
      if (mode === 'abort_during_check') {
        abortTarget.abort();
        signal.throwIfAborted();
      }
      return account;
    },
  });

  await f.invoke('prepare');
  const initialPlan = await f.plan();
  assert.deepEqual(initialPlan.account, { accountId: '17' });
  const confirmed = await f.confirm(initialPlan);
  assert.equal(confirmed.status, 'received');
  assert.deepEqual(confirmed.account, { accountId: '17' });

  // Normal authenticated read returns operations plus verified account scope.
  const healthy = await f.invoke('uploadStatus');
  assert.deepEqual(healthy.operations, [confirmed]);
  assert.deepEqual(healthy.account, { accountId: '17' });

  // Transient identity verification failure MUST surface account_verification_failed, not silent empty operations or account_required.
  mode = 'transient';
  assert.deepEqual(await f.invoke('uploadStatus'), { operations: [], error: 'account_verification_failed' });
  assert.deepEqual(await f.plan(), { status: 'unavailable', error: 'account_verification_failed' });

  // Pre-confirm transient identity failure fails closed with account_verification_failed and dispatches no upload.
  mode = 'ok';
  await writeFile(join(f.taskDir, 'instruction.md'), '# New version for confirm transient test\n');
  await f.invoke('prepare');
  const pendingPlan = await f.plan();
  assert.equal(pendingPlan.status, 'confirm_upload');
  mode = 'transient';
  const confirmTransient = await f.confirm(pendingPlan);
  assert.deepEqual(confirmTransient, { status: 'unavailable', error: 'account_verification_failed' });
  assert.equal(f.calls.filter(({ kind }) => kind === 'upload').length, 1);

  // Pre-confirm sign-out returns account_required; pre-confirm account switch returns confirm_again with verified account scope.
  mode = 'ok';
  const signOutPlan = await f.plan();
  assert.equal(signOutPlan.status, 'confirm_upload');
  mode = 'signed_out';
  assert.deepEqual(await f.confirm(signOutPlan), { status: 'unavailable', error: 'account_required' });

  mode = 'ok';
  const switchPlan = await f.plan();
  assert.equal(switchPlan.status, 'confirm_upload');
  mode = 'other_user';
  assert.deepEqual(await f.confirm(switchPlan), {
    status: 'unavailable',
    error: 'confirm_again',
    account: { accountId: '18' },
  });
  assert.equal(f.calls.filter(({ kind }) => kind === 'upload').length, 1);

  // Genuine sign-out returns account_required; missing identity returns account_identity_missing.
  mode = 'signed_out';
  assert.deepEqual(await f.invoke('uploadStatus'), { operations: [], error: 'account_required' });
  assert.deepEqual(await f.plan(), { status: 'unavailable', error: 'account_required' });

  mode = 'missing_id';
  assert.deepEqual(await f.invoke('uploadStatus'), { operations: [], error: 'account_identity_missing' });

  // Genuine account switch isolates previous account's upload history.
  mode = 'other_user';
  const otherStatus = await f.invoke('uploadStatus');
  assert.deepEqual(otherStatus, { operations: [], account: { accountId: '18' } });

  // Aborting during plan's identity check returns confirm_again instead of account_required.
  mode = 'abort_during_check';
  abortTarget = new AbortController();
  assert.deepEqual(
    await f.service.plan({ ...f.input, visibility: 'private' }, abortTarget.signal),
    { status: 'unavailable', error: 'confirm_again' },
  );
});

test('[A20/B19] Host apply() identifyUploadAccount classifies transient /auth/me failures, 401 sign-out, and concurrent token swaps', async (t) => {
  const { apply } = await import('../index.js');
  const root = await mkdtemp(join(await realpath(tmpdir()), 'dsh-authoring-apply-'));
  const savedEnvToken = process.env.PLAYGROUND_TOKEN;
  delete process.env.PLAYGROUND_TOKEN;
  t.after(async () => {
    if (savedEnvToken === undefined) delete process.env.PLAYGROUND_TOKEN;
    else process.env.PLAYGROUND_TOKEN = savedEnvToken;
    await rm(root, { recursive: true, force: true });
  });
  let providedQueries;
  const disposers = [];
  let token = 'tok-a';
  const browser = { signal: new AbortController().signal };
  const workspace = { id: 'workspace', path: '/workspace' };
  const authQueue = [];
  const tokenChanges = [];
  const fetchCalls = [];
  const fetchMock = t.mock.method(globalThis, 'fetch', async (url, options) => {
    fetchCalls.push({ pathname: new URL(url).pathname, auth: options.headers.authorization });
    const nextToken = tokenChanges.shift();
    if (nextToken !== undefined) token = nextToken;
    const handler = authQueue.shift();
    return handler ? handler(url, options) : Response.json({ id: 17, name: 'Author A' });
  });
  t.after(() => fetchMock.mock.restore());

  const ctx = {
    get: (name) => name === 'credentials' ? { resolve: async () => (token ? { source: 'file', value: token } : undefined) } : undefined,
    tools: { register() {} },
    inject(deps, fn) {
      if (deps.includes('workspaceRegistry')) {
        const scope = {
          get: (name) => name === 'connection' ? { browserPeer: browser } : undefined,
          invocation: { peer: browser },
          tools: { register() {} },
          workspaceRegistry: { list: () => [workspace] },
          credentials: { onChange: () => () => {} },
          sessionProjections: { register() {} },
          sessionController: {},
          agents: {},
          workingDirectory: { get: () => '' },
          commands: { register() {} },
          effect(fnEffect) { disposers.push(fnEffect()); },
          inject(_subDeps, subFn) {
            subFn({
              provide(name, service) { if (name === 'playgroundQueries') providedQueries = service; },
              typert: { register() {} },
              systemPrompt: { context() {}, getContextOrder: () => 0 },
            });
          },
        };
        fn(scope);
      }
    },
  };
  apply(ctx, { baseUrl: 'https://play.invalid/api', credentialsPath: join(root, 'credentials.absent') });
  t.after(async () => {
    for (const dispose of disposers) await dispose?.();
  });

  const verifiedCtx = { get: () => ({ browserPeer: browser }), invocation: { peer: browser } };
  const status = () => providedQueries.authoring.call({ ctx: verifiedCtx }, { action: 'uploadStatus', workspaceId: 'workspace' });

  // 1. Transient HTTP 503 or network error -> account_verification_failed (never silent empty or account_required).
  authQueue.push(() => new Response('upstream unavailable', { status: 503 }));
  assert.deepEqual(await status(), { operations: [], error: 'account_verification_failed' });
  authQueue.push(() => Promise.reject(new TypeError('fetch failed')));
  assert.deepEqual(await status(), { operations: [], error: 'account_verification_failed' });

  // 2. Definite HTTP 401 -> account_required.
  authQueue.push(() => new Response(JSON.stringify({ error: 'unauthorized' }), { status: 401 }));
  assert.deepEqual(await status(), { operations: [], error: 'account_required' });

  // 3. Concurrent token swap mid-/auth/me retries once with the new token and resolves Account B.
  token = 'tok-a';
  tokenChanges.push('tok-b');
  authQueue.push(
    () => Response.json({ id: 17, name: 'Author A' }),
    () => Response.json({ id: 22, name: 'Author B' }),
  );
  const swapped = await status();
  assert.deepEqual(swapped.account, { accountId: '22' });
  assert.equal(swapped.error, undefined);

  // 4. Continuous token churn across both attempts -> account_verification_failed (not unauthenticated).
  token = 'tok-1';
  tokenChanges.push('tok-2', 'tok-3');
  authQueue.push(
    () => Response.json({ id: 17, name: 'Author A' }),
    () => Response.json({ id: 22, name: 'Author B' }),
  );
  assert.deepEqual(await status(), { operations: [], error: 'account_verification_failed' });

  // 5. Token cleared mid-/auth/me -> account_required (both on success and when /auth/me throws transiently!).
  token = 'tok-a';
  tokenChanges.push('');
  authQueue.push(() => Response.json({ id: 17, name: 'Author A' }));
  assert.deepEqual(await status(), { operations: [], error: 'account_required' });

  token = 'tok-a';
  tokenChanges.push('');
  authQueue.push(() => new Response('upstream unavailable', { status: 503 }));
  assert.deepEqual(await status(), { operations: [], error: 'account_required' });

  token = 'tok-a';
  tokenChanges.push('');
  authQueue.push(() => Promise.reject(new TypeError('fetch failed')));
  assert.deepEqual(await status(), { operations: [], error: 'account_required' });

  // 5b. Token swapped to tok-b while tok-a's /auth/me fails transiently -> retries once and resolves Account B.
  token = 'tok-a';
  tokenChanges.push('tok-b');
  authQueue.push(
    () => new Response('upstream unavailable', { status: 503 }),
    () => Response.json({ id: 22, name: 'Author B' }),
  );
  const recoveredSwap = await status();
  assert.deepEqual(recoveredSwap.account, { accountId: '22' });
  assert.equal(recoveredSwap.error, undefined);

  // 6. No token at all -> account_required without calling fetch.
  const callsBefore = fetchCalls.length;
  token = '';
  assert.deepEqual(await status(), { operations: [], error: 'account_required' });
  assert.equal(fetchCalls.length, callsBefore);
});

test('[A20/P2-5] uploadStatus scopes records to draftId, excludes workspace-only legacy entries for drafts, and keeps explicit dedup associations', async (t) => {
  const { uploadJournal } = await import('../lib/authoring-upload-journal.js');
  const f = await uploadFixture(t);
  const inputA = { workspaceId: 'workspace', draftId: 'draft-a', taskDir: f.taskDir };
  const inputB = { workspaceId: 'workspace', draftId: 'draft-b', taskDir: f.taskDir };
  const inputC = { workspaceId: 'workspace', draftId: 'draft-c', taskDir: f.taskDir };

  await f.service.prepare(inputA);
  const planA = await f.service.plan({ ...inputA, visibility: 'private' });
  const receivedA = await f.service.confirm({ ...inputA, confirmationId: planA.confirmationId });
  assert.equal(receivedA.status, 'received');

  // Write a pre-existing workspace-only record with no draftId into the same workspace.
  const journal = uploadJournal(await realpath(f.dataDir));
  const legacyId = digest('workspace-only-legacy-op');
  journal.write({
    version: 2, id: legacyId, attempt: 1, status: 'rejected', httpStatus: 403,
    site: 'https://site.invalid/api', workspaceId: 'workspace',
    accountId: '17', accountName: 'Fixture author', endpoint: 'https://worker.invalid/api/task-packages',
    visibility: 'private', sha256: '9'.repeat(64), sizeBytes: 120, idempotencyKey: 'task-package:legacy-workspace-only',
    startedAt: '2026-11-28T00:00:00Z',
  });

  // Draft A sees only its own upload (not the workspace-only legacy record).
  const statusA = await f.service.uploadStatus({ workspaceId: 'workspace', draftId: 'draft-a' });
  assert.deepEqual(statusA.operations.map((item) => item.id), [receivedA.id]);

  // Unrelated Draft B sees neither Draft A's upload nor the workspace-only legacy record.
  const statusB = await f.service.uploadStatus({ workspaceId: 'workspace', draftId: 'draft-b' });
  assert.deepEqual(statusB.operations, []);

  // Workspace-level status without a draftId still sees all records in the workspace.
  const statusWorkspace = await f.service.uploadStatus({ workspaceId: 'workspace' });
  assert.deepEqual(statusWorkspace.operations.map((item) => item.id), [receivedA.id, legacyId]);

  // When Draft B explicitly plans the identical sealed package and associates with Draft A's receipt,
  // Draft B now sees it, while unrelated Draft C still sees nothing.
  await f.service.prepare(inputB);
  const dedupB = await f.service.plan({ ...inputB, visibility: 'private' });
  assert.equal(dedupB.status, 'received');
  assert.equal(dedupB.id, receivedA.id);
  const statusBAfter = await f.service.uploadStatus({ workspaceId: 'workspace', draftId: 'draft-b' });
  assert.deepEqual(statusBAfter.operations.map((item) => item.id), [receivedA.id]);
  const statusC = await f.service.uploadStatus({ workspaceId: 'workspace', draftId: 'draft-c' });
  assert.deepEqual(statusC.operations, []);
});

test('[A20/R3-P1-1&2] invalidateUploadConfirmations mid-confirm preserves sign-out/account scope and stopUpload reports identity divergence', async (t) => {
  let onIdentify;
  let currentAccount = account;
  const uploadEntered = Promise.withResolvers();
  const finishUpload = Promise.withResolvers();
  const f = await uploadFixture(t, {
    identifyUploadAccount: async (signal) => {
      if (onIdentify) {
        const hook = onIdentify;
        onIdentify = undefined;
        return hook(signal);
      }
      return currentAccount;
    },
    upload: async (options, bytes) => {
      uploadEntered.resolve(options.signal);
      await finishUpload.promise;
      return uploaded(options, bytes);
    },
  });
  await f.invoke('prepare');

  // Case 1: invalidateUploadConfirmations() fires while confirm() identity check detects sign-out.
  const signOutPlan = await f.plan();
  assert.equal(signOutPlan.status, 'confirm_upload');
  onIdentify = async () => {
    f.service.invalidateUploadConfirmations();
    return undefined;
  };
  assert.deepEqual(await f.confirm(signOutPlan), { status: 'unavailable', error: 'account_required' });
  assert.equal(f.calls.filter(({ kind }) => kind === 'upload').length, 0);

  // Case 2: invalidateUploadConfirmations() fires while confirm() identity check detects Account B.
  const switchPlan = await f.plan();
  assert.equal(switchPlan.status, 'confirm_upload');
  onIdentify = async () => {
    f.service.invalidateUploadConfirmations();
    return { id: 18, name: 'Author B', token: 'other-tok' };
  };
  assert.deepEqual(await f.confirm(switchPlan), {
    status: 'unavailable',
    error: 'confirm_again',
    account: { accountId: '18' },
  });
  assert.equal(f.calls.filter(({ kind }) => kind === 'upload').length, 0);

  // Case 3: stopUpload() during an in-flight upload reports account_required on sign-out and verified account on switch.
  const peer = new AbortController().signal;
  await f.invoke('prepare', {}, peer);
  const runningPlan = await f.plan('private', {}, peer);
  const inflight = f.confirm(runningPlan, peer);
  try {
    const uploadSignal = await uploadEntered.promise;
    currentAccount = undefined;
    assert.deepEqual(
      await f.invoke('stopUpload', { confirmationId: runningPlan.confirmationId }, peer),
      { status: 'unavailable', error: 'account_required' },
    );
    assert.equal(uploadSignal.aborted, false);

    currentAccount = { id: 18, name: 'Author B', token: 'other-tok' };
    assert.deepEqual(
      await f.invoke('stopUpload', { confirmationId: runningPlan.confirmationId }, peer),
      { status: 'unavailable', error: 'confirm_again', account: { accountId: '18' } },
    );
    assert.equal(uploadSignal.aborted, false);
  } finally {
    currentAccount = account;
    finishUpload.resolve();
  }
  const done = await inflight;
  assert.equal(done.status, 'received');
});
