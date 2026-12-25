import { createHash } from 'node:crypto';
import { mkdir, realpath, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, join, relative } from 'node:path';
import { fullyQualified } from './material-access.js';
import { isCount, isRecord, validPreflightMetadata } from './authoring-metadata.js';
import { checkInventory, checkZip, packageCheck, safePackagePath, sha256 } from './authoring-archive.js';
import { canonicalSource, fault, filesIn, fingerprint, identity, metadata, scanTask, sealTask, withRegularFile } from './authoring-snapshot.js';
import { createAuthoringUploads, uploadWriterActive } from './authoring-upload.js';
import { createUploadRetention, uploadJournal } from './authoring-upload-journal.js';
import { createRunStorage, privateDirectory, privateFile, retentionMs } from './authoring-storage.js';
import { sendAuthoringChat } from './authoring-chat.js';

const windows = process.platform === 'win32';
const userData = () => windows ? process.env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local')
  : process.platform === 'darwin' ? join(homedir(), 'Library', 'Application Support')
    : (fullyQualified(process.env.XDG_DATA_HOME) ? process.env.XDG_DATA_HOME : join(homedir(), '.local', 'share'));
const rejected = (error, preflight) => ({ status: 'unavailable', error, ...(preflight ? { preflight } : {}) });

async function inspectArtifact(path, expectedSize, read) {
  const stat = await metadata(path);
  packageCheck(privateFile(stat) && stat.size <= BigInt(expectedSize));
  const value = await withRegularFile(path, stat, read);
  packageCheck(fingerprint(await metadata(path)) === fingerprint(stat));
  return { value, stat: fingerprint(stat) };
}

async function digestFile(file, signal) {
  signal?.throwIfAborted();
  const hash = createHash('sha256');
  for await (const chunk of file.createReadStream({ autoClose: false, signal })) hash.update(chunk);
  return hash.digest('hex');
}

function preflightSummary(report) {
  const { findings, summary, public_metadata: task, profile } = report ?? {};
  if (report?.schema_version !== 'playground-task-preflight/v1' || !Array.isArray(findings)) throw fault('cli_response');
  const safeFindings = findings.map((finding) => {
    if (!isRecord(finding)) throw fault('cli_response');
    const { severity, code, path, message, fix } = finding;
    if (!['error', 'warning'].includes(severity) || ![code, message, fix].every((text) => typeof text === 'string')
      || (path !== undefined && !safePackagePath(path))) throw fault('cli_response');
    return { severity, code, ...(path ? { path } : {}), message, fix };
  });
  const errors = safeFindings.filter(({ severity }) => severity === 'error').length;
  const warnings = safeFindings.length - errors;
  if (summary?.errors !== errors || summary?.warnings !== warnings || !isCount(summary.files)
    || (summary.total_bytes !== undefined && !isCount(summary.total_bytes))
    || (summary.optional_present !== undefined && (!Array.isArray(summary.optional_present)
      || !summary.optional_present.every((path) => typeof path === 'string')))) throw fault('cli_response');

  const metadata = { profile, title: task?.title, workflowSteps: task?.workflow_steps, outputs: task?.outputs,
    checks: task?.checks, claims: task?.claims };
  if (Array.isArray(metadata.outputs)) {
    metadata.outputs = metadata.outputs.filter((output) => {
      if (!isRecord(output) || typeof output.file !== 'string' || output.file.trim()) return true;
      safeFindings.push({ severity: 'error', code: 'OUTPUT_FILE_BLANK', path: 'task_spec.json',
        message: 'An output in task_spec.json has a blank file field.', fix: 'Set file to a relative output filename.' });
      return false;
    });
  }
  const totalErrors = safeFindings.length - warnings;
  const validMetadata = (task === undefined || isRecord(task)) && validPreflightMetadata(metadata);
  if (!validMetadata && !totalErrors) throw fault('cli_response');
  if (validMetadata) {
    metadata.outputs = metadata.outputs?.map(({ file, format, schema_declared }) => ({ file, format, schema_declared }));
  }
  return { summary: { errors: totalErrors, warnings, files: summary.files, totalBytes: summary.total_bytes,
    optionalPresent: summary.optional_present }, findings: safeFindings, metadata: validMetadata ? metadata : {} };
}

const expectedErrors = new Set(['source_changed', 'unsafe_source', 'directory_outside_workspace', 'workspace_missing',
  'directory_missing', 'unsafe_storage', 'cli_response', 'package_mismatch', 'superseded']);

export function createAuthoring({
  dataDir = join(userData(), 'dsh-playground', 'authoring'), workspaceRegistry, cli, uploadCli, readClient,
  afterCopyFile, removeTree, identifyUploadAccount, site, sessionController, sessionApi,
}) {
  const sessions = new Map();
  const pending = new Set();
  const host = new AbortController();
  const retention = createUploadRetention();
  const storage = createRunStorage(dataDir, { removeTree, forgetRun: retention.forgetRun,
    checkPin: (root, run, signal, before) => uploadJournal(root, retention, uploadWriterActive).checkPin(run, signal, before) });
  const { removeRun } = storage;
  const workspaceFor = (id) => workspaceRegistry.list().find((workspace) => workspace.id === id);

  function track(operation) {
    pending.add(operation);
    operation.then(() => pending.delete(operation), () => pending.delete(operation));
    return operation;
  }

  function closeSession(peerSignal, session) {
    peerSignal?.removeEventListener('abort', session.disconnect);
    sessions.delete(peerSignal);
    const runs = [...session.drafts.values()].map((draft) => draft.ready?.run);
    session.drafts.clear();
    session.chats.clear();
    session.confirmations.clear();
    return track(Promise.all(runs.map((run) => removeRun(run, { signal: host.signal }))));
  }

  function sessionFor(peerSignal) {
    let session = sessions.get(peerSignal);
    if (!session) {
      session = { drafts: new Map(), chats: new Map(), confirmations: new Map(), disconnect: () => { void closeSession(peerSignal, session); } };
      sessions.set(peerSignal, session);
      peerSignal?.addEventListener('abort', session.disconnect, { once: true });
    }
    return session;
  }

  const deferred = [];
  const startup = track(storage.sweep(host.signal, (run) => deferred.push(run)));
  // Discover abandoned runs at startup. Verify pinned ZIPs serially in the
  // background so unrelated previews can start after the lightweight sweep.
  let sweeping = track(startup.then(async () => {
    for (const run of deferred.splice(0)) {
      if (host.signal.aborted) break;
      await removeRun(run, { signal: host.signal });
    }
  }).finally(() => { sweeping = undefined; }));
  function reapAbandoned() {
    sweeping ??= track(storage.sweep(host.signal).finally(() => { sweeping = undefined; }));
    return sweeping;
  }

  const timer = setInterval(() => {
    const now = Date.now();
    for (const { drafts, confirmations } of sessions.values()) {
      for (const [key, { ready }] of drafts) {
        if (ready && now >= ready.expires) {
          drafts.delete(key);
          confirmations.delete(key);
          track(removeRun(ready.run, { signal: host.signal }));
        }
      }
    }
    void reapAbandoned();
  }, retentionMs / 4);
  timer.unref();

  function dispose() {
    host.abort();
    clearInterval(timer);
    for (const [peerSignal, session] of sessions) closeSession(peerSignal, session);
    return Promise.allSettled(pending);
  }

  async function checkRun(run, expected) {
    const folder = await metadata(run.folder);
    const parent = await metadata(dirname(run.folder));
    packageCheck(privateDirectory(folder) && privateDirectory(parent)
      && identity(parent) === run.parentIdentity && identity(folder) === run.identity
      && relative(await realpath(run.folder), run.folder) === ''
      && (!expected || fingerprint(folder) === expected));
    return fingerprint(folder);
  }

  async function sourceFor(input) {
    const workspace = workspaceFor(input.workspaceId);
    if (!workspace) throw fault('workspace_missing');
    if (!fullyQualified(input.taskDir)) throw fault('directory_outside_workspace');
    try {
      return await canonicalSource(workspace.path, input.taskDir);
    } catch (error) {
      if (['ENOENT', 'ENOTDIR'].includes(error.code)) throw fault('directory_missing');
      if (error.code === 'ELOOP') throw fault('unsafe_source');
      throw error;
    }
  }

  async function reclaimRetiredUploads(input, signal, previousRun) {
    const root = await storage.directory();
    if (!root) return;
    const journal = uploadJournal(root, retention);
    for (const record of journal.read()) {
      signal.throwIfAborted();
      const { run } = record;
      if (run && run.identity !== previousRun?.identity && typeof run.folder === 'string' && dirname(run.folder) === root
        && record.draftId === input.draftId && journal.associate(record, input)) {
        await removeRun(run, { retiredOnly: true, signal });
      }
    }
  }

  async function prepareDraft(input, signal, drafts) {
    const key = input.draftId;
    const previous = drafts.get(key);
    const current = { workspaceId: input.workspaceId };
    // Reserve the slot synchronously. Even if the new run fails, the previous
    // preparation is no longer a usable preview.
    drafts.set(key, current);
    let run;
    let preflight;
    let packageStarted = false;
    const latest = () => {
      signal?.throwIfAborted();
      if (drafts.get(key) !== current) throw fault('superseded');
    };
    try {
      const previousRun = previous?.ready?.run;
      await removeRun(previousRun, { signal });
      await startup;
      latest();
      const source = await sourceFor(input);
      // Earlier previews may have been intact when retired, including across a Host restart.
      await reclaimRetiredUploads(input, signal, previousRun).catch(() => { /* A later sweep can retry cleanup. */ });
      latest();
      run = await storage.create(source);
      await checkRun(run);
      const taskDir = join(run.folder, 'snapshot');
      const { sealed, sourceTree } = await sealTask(source, taskDir, { signal, afterCopyFile });
      const snapshotAt = new Date().toISOString();
      try {
        if (source !== await sourceFor(input)) throw fault('source_changed');
      } catch (error) {
        if (['directory_missing', 'unsafe_source'].includes(error.code)) throw fault('source_changed');
        throw error;
      }
      const files = filesIn(sealed);
      latest();

      const report = await cli.taskPreflight({ taskDir, cwd: run.folder, signal });
      preflight = preflightSummary(report);
      latest();
      if (preflight.summary.errors) return { status: 'preflight_failed', source, snapshotAt, preflight };
      const counts = checkInventory(report.inventory, files);
      const out = join(run.folder, 'task.zip');
      const manifest = out + '.manifest.json';
      await writeFile(out, '', { flag: 'wx', mode: 0o600 });
      await writeFile(manifest, '', { flag: 'wx', mode: 0o600 });
      try {
        await cli.taskPackage({ taskDir, out, cwd: run.folder, signal });
        packageStarted = true;
      } catch (error) {
        packageStarted = error.started === true;
        throw error;
      }
      latest();

      if (uploadCli) await mkdir(join(run.folder, 'uploads'), { mode: 0o700 });
      const folderStat = await checkRun(run);
      await scanTask(taskDir, { expected: sealed, signal }).catch(() => { throw fault('package_mismatch'); });
      const manifestFile = await inspectArtifact(manifest, 64 * 1024 * 1024, (file) => file.readFile());
      let parsed;
      try { parsed = JSON.parse(manifestFile.value); } catch { throw fault('package_mismatch'); }
      packageCheck(parsed?.schema_version === 'playground-task-package/v1' && parsed.archive?.path === basename(out));
      checkInventory(parsed.preflight?.inventory, files);
      const emptyEnvironment = sealed.get('environment')?.type === 'directory'
        && ![...files.keys()].some((path) => path.startsWith('environment/'));
      const zipLimit = 22 + Number(emptyEnvironment) * (76 + 2 * 'environment/'.length)
        + [...files].reduce((bytes, [path, file]) => bytes + file.size + 76 + 2 * Buffer.byteLength(path), 0);
      // The CLI currently stores each entry. Allow modest DEFLATE overhead while
      // bounding allocations by the independently measured source.
      const zip = await inspectArtifact(out, zipLimit + 1024 * 1024, (file) => file.readFile());
      const sha = sha256(zip.value);
      packageCheck(parsed.archive.size_bytes === zip.value.length && parsed.archive.sha256 === sha);
      checkZip(zip.value, files, emptyEnvironment);
      await checkRun(run, folderStat);
      packageCheck(fingerprint(await metadata(out)) === zip.stat && fingerprint(await metadata(manifest)) === manifestFile.stat);
      latest();
      const summary = { status: 'ready', uploadAvailable: Boolean(uploadCli), source, snapshotAt, preflight, archive: { sha256: sha, sizeBytes: zip.value.length, counts } };
      current.ready = { run, folderStat, taskDir, sealed, sourceTree, summary, out, manifest, zipStat: zip.stat,
        manifestStat: manifestFile.stat, manifestSize: manifestFile.value.length, manifestSha: sha256(manifestFile.value),
        expires: Date.now() + retentionMs };
      return structuredClone(summary);
    } catch (error) {
      if (signal?.aborted || drafts.get(key) !== current) return rejected('superseded');
      if (error.code === 'local_preflight') {
        preflight = error.preflight;
        return { status: 'preflight_failed', preflight };
      }
      if (error.started === false) {
        const missing = ['ENOENT', 'cli_not_found'].includes(error.code);
        return rejected(missing ? 'cli_not_found' : 'cli_launch_failed', preflight);
      }
      const damagedArtifact = packageStarted && ['source_changed', 'ENOENT', 'ENOTDIR', 'ELOOP'].includes(error.code);
      return rejected(damagedArtifact ? 'package_mismatch' : expectedErrors.has(error.code) ? error.code : 'prepare_failed', preflight);
    } finally {
      // On reconnect, only a completed preflight on this browser can re-establish
      // a draft's directory for chat recovery. No failed snapshot is retained.
      if (!signal.aborted && preflight?.findings.length) current.fixDirectory = input.taskDir;
      if (!current.ready) {
        await removeRun(run);
        if (!current.fixDirectory && drafts.get(key) === current) drafts.delete(key);
      }
    }
  }

  async function previewDraft(input, signal, drafts) {
    const key = input.draftId;
    const current = drafts.get(key);
    const ready = current?.ready;
    if (!ready || current.workspaceId !== input.workspaceId) return rejected('prepare_again');
    if (ready.expires <= Date.now()) {
      drafts.delete(key);
      await removeRun(ready.run, { signal });
      return rejected('prepare_again');
    }
    const { run, folderStat, taskDir, sealed, out, manifest, zipStat, manifestStat, manifestSize, manifestSha, summary } = ready;
    try {
      signal?.throwIfAborted();
      if (await sourceFor(input) !== summary.source) return rejected('prepare_again');
      await checkRun(run, folderStat);
      await scanTask(taskDir, { expected: sealed, signal });
      signal?.throwIfAborted();
      const digest = (file) => digestFile(file, signal);
      const zip = await inspectArtifact(out, summary.archive.sizeBytes, digest);
      signal?.throwIfAborted();
      const report = await inspectArtifact(manifest, manifestSize, digest);
      await checkRun(run, folderStat);
      packageCheck(zip.value === summary.archive.sha256 && zip.stat === zipStat && report.value === manifestSha
        && report.stat === manifestStat && fingerprint(await metadata(out)) === zipStat
        && fingerprint(await metadata(manifest)) === manifestStat);
      signal?.throwIfAborted();
      if (drafts.get(key) === current) return structuredClone(summary);
    } catch {
      if (!signal?.aborted && drafts.get(key) === current) {
        drafts.delete(key);
        await removeRun(run);
      }
    }
    return rejected('prepare_again');
  }

  async function checkUploadZip({ run, folderStat, zipStat, sha256, sizeBytes }, signal) {
    await checkRun(run, folderStat);
    const path = join(run.folder, 'task.zip');
    const zip = await inspectArtifact(path, sizeBytes, (file) => digestFile(file, signal));
    packageCheck(zip.value === sha256 && zip.stat === zipStat);
    await checkRun(run, folderStat);
    packageCheck(fingerprint(await metadata(path)) === zipStat);
    signal.throwIfAborted();
  }

  async function invalidate(input, session, ready, signal) {
    if (session.drafts.get(input.draftId)?.ready !== ready) return;
    session.drafts.delete(input.draftId);
    session.confirmations.delete(input.draftId);
    await removeRun(ready.run, { signal });
  }

  async function trustedDraft(input, signal, session) {
    const ready = session.drafts.get(input.draftId)?.ready;
    if (!ready) return;
    const preview = await previewDraft(input, signal, session.drafts);
    if (preview.status !== 'ready') return;
    try {
      await scanTask(preview.source, { expected: ready.sourceTree, signal });
      if (await sourceFor(input) !== preview.source) throw fault('source_changed');
    } catch {
      if (!signal.aborted) await invalidate(input, session, ready, signal);
      return;
    }
    if (!signal.aborted && session.drafts.get(input.draftId)?.ready === ready) return ready;
  }

  const requestSignal = (signal, peerSignal) => AbortSignal.any([host.signal, signal, peerSignal].filter(Boolean));
  function dispatchChat(input, signal, peerSignal) {
    const active = requestSignal(signal, peerSignal);
    if (active.aborted) return Promise.resolve(rejected('superseded'));
    const { chats, drafts } = sessionFor(peerSignal);
    return track(sendAuthoringChat({ workspaceRegistry, sessionController, sessionApi, sourceFor, chats, drafts }, input, active));
  }

  const uploads = createAuthoringUploads({ storage, cli: uploadCli, readClient, identifyUploadAccount, site, hostSignal: host.signal,
    track, workspaceFor, sessionFor, requestSignal, trustedDraft, invalidateDraft: invalidate, checkZip: checkUploadZip, retention });
  return {
    ...uploads,
    start: dispatchChat,
    fixPreflight: dispatchChat,
    invalidateUploadConfirmations() {
      for (const session of sessions.values()) session.confirmations.clear();
    },
    prepare(input, signal, peerSignal) {
      const active = requestSignal(signal, peerSignal);
      if (active.aborted) return Promise.resolve(rejected('superseded'));
      const session = sessionFor(peerSignal);
      session.confirmations.delete(input.draftId);
      return track(prepareDraft(input, active, session.drafts));
    },
    preview(input, signal, peerSignal) {
      const active = requestSignal(signal, peerSignal);
      const session = sessions.get(peerSignal);
      if (active.aborted || !session) return Promise.resolve(rejected('prepare_again'));
      return track(previewDraft(input, active, session.drafts));
    },
    dispose,
  };
}
