import { createHash, randomUUID } from 'node:crypto';
import { closeSync, constants, fstatSync, fsyncSync, linkSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync,
  renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fault, fingerprint, identity, withRegularFile } from './authoring-snapshot.js';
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
// the sealed manifest locate candidates, including copies whose bytes changed.
function pinnedPackage(folder, record) {
  const before = stat(folder);
  if (!before || !privateDirectory(before)) return;
  if (record.run && identity(before) !== record.run.identity) return;
  const uploads = join(folder, 'uploads');
  const uploadDir = stat(uploads);
  if (!uploadDir || !privateDirectory(uploadDir)) return;
  const pinPath = join(folder, uploadMarker);
  const pin = stat(pinPath);
  const zipPath = join(folder, 'task.zip');
  const zip = stat(zipPath);
  if (!pin || !privateFile(pin) || !zip || !privateFile(zip) || Number(zip.size) !== record.sizeBytes) return;
  const path = join(folder, 'task.zip.manifest.json');
  const manifest = stat(path);
  if (!manifest || !privateFile(manifest) || manifest.size > 64n * 1024n * 1024n) return;
  const unchanged = () => {
    const folderNow = stat(folder);
    const uploadsNow = stat(uploads);
    return folderNow && privateDirectory(folderNow) && identity(folderNow) === identity(before)
      && uploadsNow && privateDirectory(uploadsNow) && identity(uploadsNow) === identity(uploadDir)
      && [[path, manifest], [zipPath, zip], [pinPath, pin]].every(([path, original]) => {
        const current = stat(path);
        return current && privateFile(current) && fingerprint(current) === fingerprint(original);
      });
  };
  let file;
  try {
    file = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
    const expected = fingerprint(manifest);
    if (fingerprint(fstatSync(file, { bigint: true })) !== expected) return;
    const { schema_version, archive } = JSON.parse(readFileSync(file, 'utf8'));
    if (schema_version === 'playground-task-package/v1' && archive?.path === 'task.zip'
      && archive.sha256 === record.sha256 && archive.size_bytes === record.sizeBytes
      && fingerprint(fstatSync(file, { bigint: true })) === expected && unchanged()) return { zipPath, zip, unchanged };
  } catch (error) {
    if (error instanceof SyntaxError || ['ENOENT', 'ENOTDIR', 'ELOOP'].includes(error.code)) return;
    throw error;
  } finally { if (file !== undefined) closeSync(file); }
}

async function verifiedPinnedPackage(folder, record) {
  try {
    const candidate = pinnedPackage(folder, record);
    if (!candidate) return false;
    const { zipPath, zip, unchanged } = candidate;
    const hash = createHash('sha256');
    let bytes = 0;
    await withRegularFile(zipPath, zip, async (file) => {
      for await (const chunk of file.createReadStream({ autoClose: false })) {
        bytes += chunk.length;
        if (bytes > record.sizeBytes) throw fault('source_changed');
        hash.update(chunk);
      }
      if (!unchanged()) throw fault('source_changed');
    });
    return bytes === record.sizeBytes && hash.digest('hex') === record.sha256 && Boolean(unchanged());
  } catch (error) {
    if (['source_changed', 'ENOENT', 'ENOTDIR', 'ELOOP'].includes(error.code)) return false;
    throw error;
  }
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

  async function packageRetained(record) {
    const parent = stat(root);
    if (!parent || !privateDirectory(parent)) return false;
    const sameParent = () => {
      const current = stat(root);
      return current && privateDirectory(current) && identity(current) === identity(parent);
    };
    const { run } = record;
    if (run) {
      if (typeof run.folder !== 'string' || dirname(run.folder) !== root) return false;
      return Boolean(identity(parent) === run.parentIdentity
        && await verifiedPinnedPackage(run.folder, record) && sameParent());
    }
    for (const entry of readdirSync(root, { withFileTypes: true })) {
      if (entry.isDirectory() && /^prepare-[A-Za-z0-9]{6}$/.test(entry.name)
        && await verifiedPinnedPackage(join(root, entry.name), record)) return Boolean(sameParent());
    }
    return false;
  }

  function protects(run) {
    return read().some((record) => {
      if (record.status === 'received' || record.status === 'rejected') return false;
      if (record.receiptUnverified && !record.run) return Boolean(pinnedPackage(run.folder, record));
      if (!record.run?.identity || !record.run.parentIdentity) throw fault('unsafe_storage');
      return record.run.identity === run.identity && record.run.parentIdentity === run.parentIdentity;
    });
  }

  return { read, write, pin, associate, packageRetained, protects };
}
