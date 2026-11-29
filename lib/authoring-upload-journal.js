import { createHash, randomUUID } from 'node:crypto';
import { closeSync, constants, fstatSync, fsyncSync, linkSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync,
  renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fault, fingerprint, identity } from './authoring-snapshot.js';
import { privateDirectory, privateFile, uploadMarker } from './authoring-storage.js';

export const uploadJournalVersion = 2;

const stat = (path) => lstatSync(path, { bigint: true, throwIfNoEntry: false });
const filePattern = /^([a-f0-9]{64})\.([1-9]\d*)\.json$/;
const recordFile = (path, id, attempt) => join(path, `${id}.${attempt}.json`);

function verifiedReceipt(record) {
  const attestation = record.receiptAttestation;
  return record.version === uploadJournalVersion && typeof attestation?.challengeId === 'string'
    && /^[A-Za-z0-9._:-]{1,200}$/.test(attestation.challengeId) && !['.', '..'].includes(attestation.challengeId)
    && attestation.challengeId === record.receipt?.challengeId && typeof attestation.sha256 === 'string'
    && /^[a-f0-9]{64}$/.test(attestation.sha256) && attestation.sha256 === record.sha256;
}

// Old terminal summaries dropped the run reference. The private upload pin and
// the manifest checked when the ZIP was sealed identify any remaining copy.
function matchesPinnedPackage(folder, record) {
  const before = stat(folder);
  if (!before || !privateDirectory(before)) return false;
  const uploadDir = stat(join(folder, 'uploads'));
  if (!uploadDir || !privateDirectory(uploadDir)) return false;
  const pin = stat(join(folder, uploadMarker));
  const zip = stat(join(folder, 'task.zip'));
  if (!pin || !privateFile(pin) || !zip || !privateFile(zip) || Number(zip.size) !== record.sizeBytes) return false;
  const path = join(folder, 'task.zip.manifest.json');
  const manifest = stat(path);
  if (!manifest || !privateFile(manifest) || manifest.size > 64n * 1024n * 1024n) return false;
  let file;
  try {
    file = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
    const expected = fingerprint(manifest);
    if (fingerprint(fstatSync(file, { bigint: true })) !== expected) return false;
    const { schema_version, archive } = JSON.parse(readFileSync(file, 'utf8'));
    const after = stat(folder);
    return after && identity(after) === identity(before) && fingerprint(fstatSync(file, { bigint: true })) === expected
      && schema_version === 'playground-task-package/v1' && archive?.path === 'task.zip'
      && archive.sha256 === record.sha256 && archive.size_bytes === record.sizeBytes;
  } catch (error) {
    if (error instanceof SyntaxError || ['ENOENT', 'ENOTDIR', 'ELOOP'].includes(error.code)) return false;
    throw error;
  } finally { if (file !== undefined) closeSync(file); }
}

export function uploadJournal(root) {
  const path = root && join(root, 'uploads');

  function directory(create) {
    if (!path) return;
    if (create) {
      try { mkdirSync(path, { mode: 0o700 }); }
      catch (error) { if (error.code !== 'EEXIST') throw error; }
    }
    const info = stat(path);
    if (!info) return;
    if (!privateDirectory(info)) throw fault('unsafe_storage');
    return path;
  }

  function read(id) {
    const dir = directory(false);
    if (!dir) return [];
    const latest = new Map();
    for (const name of readdirSync(dir)) {
      const match = filePattern.exec(name);
      if (!match || (id && id !== match[1])) continue;
      const attempt = Number(match[2]);
      const before = latest.get(match[1]);
      if (!before || attempt > before.attempt) latest.set(match[1], { attempt, name });
    }
    return [...latest].map(([id, { attempt, name }]) => {
      const file = join(dir, name);
      const info = stat(file);
      // An exclusive publication briefly has a second name in this private directory.
      if (!info || !privateFile(info, 2n) || info.size > 64n * 1024n) throw fault('unsafe_storage');
      const record = JSON.parse(readFileSync(file, 'utf8'));
      if (![1, uploadJournalVersion].includes(record.version) || record.id !== id || record.attempt !== attempt) {
        throw fault('unsafe_storage');
      }
      if (record.status === 'received' && !verifiedReceipt(record)) {
        // Keep the original attempt on disk while treating it as unresolved for
        // projection, duplicate prevention, and reclamation.
        return { ...record, status: 'unknown', receipt: undefined, receiptUnverified: true };
      }
      return record;
    });
  }

  function publish(dir, final, value, exclusive) {
    const temp = join(dir, `.${randomUUID()}.tmp`);
    try {
      const file = openSync(temp, 'wx', 0o600);
      try {
        writeFileSync(file, JSON.stringify(value));
        fsyncSync(file);
      } finally { closeSync(file); }
      // Publishing the attempt as a new name is atomic even across Host processes.
      if (exclusive) linkSync(temp, final);
      else renameSync(temp, final);
      return true;
    } catch (error) {
      if (exclusive && error.code === 'EEXIST') return false;
      throw error;
    } finally { rmSync(temp, { force: true }); }
  }

  function write(record, exclusive = false) {
    const dir = directory(true);
    return publish(dir, recordFile(dir, record.id, record.attempt), record, exclusive);
  }

  function associate(record, input, create = false) {
    if (record.workspaceId === input.workspaceId) return true;
    const dir = directory(false);
    if (!dir) return false;
    const ref = createHash('sha256').update(JSON.stringify([record.id, input.workspaceId])).digest('hex');
    const path = join(dir, ref + '.ref');
    if (create) publish(dir, path, { workspaceId: input.workspaceId, draftId: input.draftId, operationId: record.id }, true);
    const info = stat(path);
    return Boolean(info && privateFile(info, 2n));
  }

  function pin(run) {
    const info = stat(run.folder);
    const marker = join(run.folder, uploadMarker);
    const directory = stat(join(run.folder, 'uploads'));
    const parent = stat(root);
    if (!parent || !privateDirectory(parent) || identity(parent) !== run.parentIdentity
      || !info || !privateDirectory(info) || identity(info) !== run.identity || !directory || !privateDirectory(directory)) {
      throw fault('unsafe_storage');
    }
    try { writeFileSync(marker, '', { flag: 'wx', mode: 0o600 }); }
    catch (error) { if (error.code !== 'EEXIST' || !privateFile(stat(marker))) throw error; }
  }

  function packageRetained(record) {
    const { run } = record;
    if (run) {
      if (typeof run.folder !== 'string' || dirname(run.folder) !== root) return false;
      const parent = stat(root);
      const folder = stat(run.folder);
      return Boolean(parent && folder && identity(parent) === run.parentIdentity && identity(folder) === run.identity
        && matchesPinnedPackage(run.folder, record));
    }
    return readdirSync(root, { withFileTypes: true }).some((entry) => entry.isDirectory()
      && /^prepare-[A-Za-z0-9]{6}$/.test(entry.name) && matchesPinnedPackage(join(root, entry.name), record));
  }

  function protects(run) {
    return read().some((record) => {
      if (record.status === 'received' || record.status === 'rejected') return false;
      if (record.receiptUnverified && !record.run) return matchesPinnedPackage(run.folder, record);
      if (!record.run?.identity || !record.run.parentIdentity) throw fault('unsafe_storage');
      return record.run.identity === run.identity && record.run.parentIdentity === run.parentIdentity;
    });
  }

  return { read, write, pin, associate, packageRetained, protects };
}
