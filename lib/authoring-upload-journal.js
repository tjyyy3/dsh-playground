import { createHash, randomUUID } from 'node:crypto';
import { closeSync, constants, fstatSync, fsyncSync, linkSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync,
  renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fault, fingerprint, identity, withRegularFile } from './authoring-snapshot.js';
import { ownerExited, privateDirectory, privateFile, uploadMarker } from './authoring-storage.js';

export const uploadJournalVersion = 2;

const packageChanged = (error) => ['source_changed', 'ENOENT', 'ENOTDIR', 'ELOOP'].includes(error?.code);
const stat = (path) => lstatSync(path, { bigint: true, throwIfNoEntry: false });
const filePattern = /^([a-f0-9]{64})\.([1-9]\d*)\.json$/;
const recordFile = (path, id, attempt) => join(path, `${id}.${attempt}.json`);
const packageReserveFile = (path, scopeId) => join(path, `${scopeId}.pkg.json`);
const lockWait = new Int32Array(new SharedArrayBuffer(4));
const lockEmptyGraceMs = 2 * 1000;

function sleepSync(ms) {
  Atomics.wait(lockWait, 0, 0, ms);
}

function replaceJournalFile(temp, final) {
  for (let retry = 0; ; retry++) {
    try {
      renameSync(temp, final);
      return;
    } catch (error) {
      if (process.platform !== 'win32' || error.code !== 'EPERM' || retry === 2) throw error;
      // Preserve synchronous journal publication and bound the wait to 50 ms.
      sleepSync(25);
    }
  }
}

function lockStale(lockPath, info, now = Date.now()) {
  const age = now - Number(info.mtimeMs);
  if (info.size === 0n || info.size > 4096n) return age >= lockEmptyGraceMs;
  let contents;
  try {
    contents = readFileSync(lockPath, 'utf8');
  } catch {
    return false;
  }
  try {
    const owner = JSON.parse(contents);
    if (Number.isInteger(owner?.pid) && owner.pid > 0) {
      // Never reclaim a valid lockfile while its owning process is still alive.
      return ownerExited(owner.pid);
    }
    return age >= lockEmptyGraceMs;
  } catch {
    return age >= lockEmptyGraceMs;
  }
}

function reclaimStaleLock(lockPath) {
  const info = stat(lockPath);
  if (!info) return true;
  if (!privateFile(info, 2n)) throw fault('unsafe_storage');
  if (!lockStale(lockPath, info)) return false;
  const expected = fingerprint(info);
  // Serialize reclamation of a specific stale lock fingerprint via a per-fingerprint
  // O_EXCL guard file so two reclaimers can never both unlink a newly acquired lock.
  const claimId = createHash('sha256').update(expected).digest('hex').slice(0, 16);
  const claimPath = `${lockPath}.reclaim-${claimId}`;
  let claimFd;
  try {
    claimFd = openSync(claimPath, 'wx', 0o600);
  } catch {
    // Only the guard creator can safely unlink it, even if it appears stale.
    return false;
  }
  try {
    try {
      writeFileSync(claimFd, JSON.stringify({ version: 1, pid: process.pid }));
      fsyncSync(claimFd);
    } finally {
      closeSync(claimFd);
    }
    const current = stat(lockPath);
    if (!current || fingerprint(current) !== expected) return false;
    rmSync(lockPath, { force: true });
    return true;
  } catch {
    return false;
  } finally {
    try { rmSync(claimPath, { force: true }); } catch { /* Best-effort reclaim guard cleanup. */ }
  }
}

export function validReceiptId(value) {
  return typeof value === 'string' && !['.', '..'].includes(value) && /^[A-Za-z0-9._:-]{1,200}$/.test(value);
}

function verifiedReceipt(record) {
  const attestation = record.receiptAttestation;
  const field = record.receipt?.challengeId === undefined ? 'sourceQuestionId' : 'challengeId';
  const reference = attestation?.[field];
  return record.version === uploadJournalVersion && validReceiptId(reference)
    && reference === record.receipt?.[field] && typeof attestation.sha256 === 'string'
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
      && archive.size_bytes === record.sizeBytes && fingerprint(fstatSync(file, { bigint: true })) === expected
      && unchanged()) return { zipPath, zip, unchanged, sha256: archive.sha256 };
  } catch (error) {
    if (error instanceof SyntaxError || packageChanged(error)) return;
    throw error;
  } finally { if (file !== undefined) closeSync(file); }
}

async function digestZip({ zipPath, zip }, signal) {
  const hash = createHash('sha256');
  const size = Number(zip.size);
  let bytes = 0;
  await withRegularFile(zipPath, zip, async (file) => {
    signal.throwIfAborted();
    for await (const chunk of file.createReadStream({ autoClose: false, signal })) {
      bytes += chunk.length;
      if (bytes > size) throw fault('source_changed');
      hash.update(chunk);
    }
  }, signal);
  signal.throwIfAborted();
  if (bytes !== size) throw fault('source_changed');
  return hash.digest('hex');
}

async function waitForCheck(promise, signal) {
  if (!signal) return promise;
  signal.throwIfAborted();
  let abort;
  try {
    return await new Promise((resolve, reject) => {
      abort = () => reject(signal.reason);
      signal.addEventListener('abort', abort, { once: true });
      promise.then(resolve, reject);
    });
  } finally {
    signal.removeEventListener('abort', abort);
  }
}

export function createUploadRetention() {
  const checks = new Map();

  function cached({ zipPath, zip }) {
    const check = checks.get(zipPath);
    return check?.fingerprint === fingerprint(zip) ? check : undefined;
  }

  function forget({ zipPath }, check) {
    if (checks.get(zipPath) === check) checks.delete(zipPath);
  }

  async function verify(candidate, signal) {
    signal?.throwIfAborted();
    const { zipPath, zip, unchanged, sha256 } = candidate;
    const matches = (digest) => digest === sha256 && Boolean(unchanged());
    let pending = checks.get(zipPath);
    while (pending && pending.digest === undefined
      && (pending.controller.signal.aborted || pending.fingerprint !== fingerprint(zip))) {
      // A cancelled request can return while open, stat, or close is still
      // pending. Keep its slot until the underlying file operation settles.
      await waitForCheck(pending.promise.catch(() => {}), signal);
      pending = checks.get(zipPath);
    }
    signal?.throwIfAborted();
    let check = cached(candidate);
    if (!check) {
      const controller = new AbortController();
      check = { fingerprint: fingerprint(zip), controller, waiters: 0 };
      checks.set(zipPath, check);
      check.promise = digestZip(candidate, controller.signal).then((digest) => {
        if (check.evict) forget(candidate, check);
        check.digest = digest;
        return digest;
      }, (error) => {
        forget(candidate, check);
        throw error;
      });
    }
    if (check.digest !== undefined) return matches(check.digest);

    check.waiters++;
    try {
      const digest = await waitForCheck(check.promise, signal);
      signal?.throwIfAborted();
      return matches(digest);
    } finally {
      // A cancelled request must leave the shared stream running for other callers.
      if (--check.waiters === 0 && check.digest === undefined) check.controller.abort();
    }
  }

  return {
    verify,
    mightBeRetained(candidate) {
      const digest = cached(candidate)?.digest;
      return digest === undefined || digest === candidate.sha256;
    },
    forgetRun(folder) {
      const zipPath = join(folder, 'task.zip');
      const check = checks.get(zipPath);
      if (check?.digest !== undefined) checks.delete(zipPath);
      else if (check) check.evict = true;
    },
  };
}

function stripForbiddenFields(record) {
  if (!record || typeof record !== 'object') return record;
  const { token, authorization, password, secret, ...safe } = record;
  return safe;
}

export function uploadJournal(root, retention = createUploadRetention(), writerActive = () => false) {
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

  function read(id, { matchesHistorySite } = {}) {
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
    return [...latest].flatMap(([id, { attempt, name }]) => {
      const file = join(dir, name);
      const info = stat(file);
      // An exclusive publication briefly has a second name in this private directory.
      if (!info || !privateFile(info, 2n) || info.size > 64n * 1024n) throw fault('unsafe_storage');
      let record;
      try {
        record = JSON.parse(readFileSync(file, 'utf8'));
      } catch {
        throw fault('unsafe_storage');
      }
      if (!record || typeof record !== 'object'
        || ![1, uploadJournalVersion].includes(record.version) || record.id !== id || record.attempt !== attempt) {
        throw fault('unsafe_storage');
      }
      // Keep the original attempt on disk and use an unresolved record for
      // projection, duplicate prevention, and reclamation.
      const sanitized = record.status === 'received' && !verifiedReceipt(record)
        ? { ...record, status: 'unknown', receipt: undefined, receiptUnverified: true }
        : record;
      // History alone can check a v1 receipt's site link before it is removed.
      const historyScope = record.version === 1 ? record : sanitized;
      return matchesHistorySite && !matchesHistorySite(historyScope) ? [] : [sanitized];
    });
  }

  function acquireLock(lock, final) {
    for (let retry = 0; retry < 6; retry++) {
      let handle;
      try {
        handle = openSync(lock, 'wx', 0o600);
      } catch (error) {
        if (error.code !== 'EEXIST') throw error;
        if (final && stat(final)) return null;
        if (reclaimStaleLock(lock)) continue;
        if (retry < 5) sleepSync(25);
        continue;
      }
      try {
        writeFileSync(handle, JSON.stringify({ version: 1, pid: process.pid, startedAt: new Date().toISOString() }));
        fsyncSync(handle);
        return fingerprint(fstatSync(handle, { bigint: true }));
      } catch (error) {
        rmSync(lock, { force: true });
        throw error;
      } finally {
        closeSync(handle);
      }
    }
    if (final && stat(final)) return null;
    throw fault('upload_lock_busy');
  }

  function releaseLock(lock, expectedFingerprint) {
    try {
      const current = stat(lock);
      if (current && fingerprint(current) === expectedFingerprint) rmSync(lock, { force: true });
    } catch { /* Best-effort cleanup of our own lock file. */ }
  }

  function publish(dir, final, value, exclusive) {
    const payload = JSON.stringify(stripForbiddenFields(value));
    const temp = join(dir, `.${randomUUID()}.tmp`);
    try {
      const file = openSync(temp, 'wx', 0o600);
      try {
        writeFileSync(file, payload);
        fsyncSync(file);
      } finally { closeSync(file); }
      if (!exclusive) {
        replaceJournalFile(temp, final);
        return true;
      }
      // Every exclusive writer coordinates through a single non-expiring live-PID
      // lockfile and publishes a fully written, fsynced temp file (preferring
      // kernel-atomic linkSync and falling back to guarded rename when hard links
      // are disallowed), so final can never be empty/partial or overwritten.
      const lock = `${final}.lock`;
      const held = acquireLock(lock, final);
      if (!held) return false;
      try {
        if (stat(final)) return false;
        try {
          linkSync(temp, final);
          return true;
        } catch (error) {
          if (error.code === 'EEXIST') return false;
          if (['EPERM', 'ENOTSUP', 'EXDEV'].includes(error.code)) {
            if (stat(final)) return false;
            replaceJournalFile(temp, final);
            return true;
          }
          throw error;
        }
      } finally {
        releaseLock(lock, held);
      }
    } finally { rmSync(temp, { force: true }); }
  }

  function write(record, exclusive = false) {
    const dir = directory(true);
    return publish(dir, recordFile(dir, record.id, record.attempt), record, exclusive);
  }

  function readPackageReservation(scopeId) {
    const dir = directory(false);
    if (!dir) return undefined;
    const file = packageReserveFile(dir, scopeId);
    const info = stat(file);
    if (!info) return undefined;
    if (!privateFile(info, 2n) || info.size > 16n * 1024n) throw fault('unsafe_storage');
    let value;
    try {
      value = JSON.parse(readFileSync(file, 'utf8'));
    } catch {
      throw fault('unsafe_storage');
    }
    if (!value || typeof value !== 'object' || value.version !== uploadJournalVersion
      || typeof value.id !== 'string' || !/^[a-f0-9]{64}$/.test(value.id)
      || typeof value.idempotencyKey !== 'string') {
      throw fault('unsafe_storage');
    }
    return value;
  }

  function reservePackage(scopeId, { id, idempotencyKey }) {
    const dir = directory(true);
    const file = packageReserveFile(dir, scopeId);
    const entry = { version: uploadJournalVersion, id, idempotencyKey, pid: process.pid };
    const created = publish(dir, file, entry, true);
    if (created) return { owner: true, ...entry };
    const existing = readPackageReservation(scopeId);
    if (!existing) throw fault('unsafe_storage');
    return { owner: false, ...existing };
  }

  function reclaimOrphanedPackageReservation(scopeId) {
    const dir = directory(false);
    if (!dir) return false;
    const file = packageReserveFile(dir, scopeId);
    if (!stat(file)) return false;
    const lock = `${file}.lock`;
    const held = acquireLock(lock);
    try {
      const current = readPackageReservation(scopeId);
      if (!current || !Number.isInteger(current.pid) || !ownerExited(current.pid)) return false;
      if (read(current.id).length > 0) return false;
      rmSync(file, { force: true });
      return true;
    } finally {
      releaseLock(lock, held);
    }
  }

  function writeReserved(scopeId, record) {
    const dir = directory(true);
    const file = packageReserveFile(dir, scopeId);
    const lock = `${file}.lock`;
    const held = acquireLock(lock);
    try {
      const current = readPackageReservation(scopeId);
      if (!current || current.id !== record.id) {
        return { status: 'reservation_lost', reservation: current };
      }
      const written = publish(dir, recordFile(dir, record.id, record.attempt), record, true);
      return { status: written ? 'written' : 'exists' };
    } finally {
      releaseLock(lock, held);
    }
  }

  function releasePackageReservation(scopeId, expectedId) {
    try {
      const dir = directory(false);
      if (!dir) return;
      const file = packageReserveFile(dir, scopeId);
      const lock = `${file}.lock`;
      const held = acquireLock(lock);
      try {
        const current = readPackageReservation(scopeId);
        if (current?.id === expectedId && !read(expectedId).length) rmSync(file, { force: true });
      } finally {
        releaseLock(lock, held);
      }
    } catch { /* Preserve the reservation on contention or unreadable history. */ }
  }

  function associate(record, input, create = false) {
    const hasDraft = typeof input.draftId === 'string' && input.draftId.length > 0;
    const sameWorkspace = record.workspaceId === input.workspaceId;
    const sameDraft = !hasDraft || record.draftId === input.draftId;
    if (sameWorkspace && sameDraft) return true;
    const dir = directory(create);
    if (!dir) return false;
    const refPath = (parts, suffix) => join(dir, createHash('sha256').update(JSON.stringify(parts)).digest('hex') + suffix);
    let workspaceOk = sameWorkspace;
    if (!sameWorkspace) {
      const wsRef = refPath([record.id, input.workspaceId], '.ref');
      if (create) publish(dir, wsRef, {}, true);
      const wsInfo = stat(wsRef);
      workspaceOk = Boolean(wsInfo && privateFile(wsInfo, 2n));
    }
    if (!hasDraft) return workspaceOk;
    const draftRef = refPath([record.id, input.workspaceId, input.draftId], '.draft.ref');
    if (create) publish(dir, draftRef, {}, true);
    const draftInfo = stat(draftRef);
    return workspaceOk && Boolean(draftInfo && privateFile(draftInfo, 2n));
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

  let prepareFolders;
  const legacyCandidates = new Map();

  function matchingPackage(folder, record, legacy = false) {
    let candidate;
    if (legacy) {
      // A status response can contain several old records without run references.
      // Read each candidate manifest once per size while it remains unchanged.
      const key = JSON.stringify([folder, record.sizeBytes]);
      candidate = legacyCandidates.get(key);
      if (!candidate || !candidate.unchanged()) {
        candidate = pinnedPackage(folder, record);
        if (candidate) legacyCandidates.set(key, candidate);
        else legacyCandidates.delete(key);
      }
    } else {
      candidate = pinnedPackage(folder, record);
    }
    return candidate?.sha256 === record.sha256 ? candidate : undefined;
  }

  async function packageRetained(record, signal) {
    signal?.throwIfAborted();
    const parent = root && stat(root);
    if (!parent) return false;
    if (!privateDirectory(parent)) throw fault('unsafe_storage');
    const sameParent = () => {
      const current = stat(root);
      return current && privateDirectory(current) && identity(current) === identity(parent);
    };
    const verify = async (folder, legacy) => {
      signal?.throwIfAborted();
      try {
        const candidate = matchingPackage(folder, record, legacy);
        return candidate ? await retention.verify(candidate, signal) : false;
      } catch (error) {
        signal?.throwIfAborted();
        if (packageChanged(error)) return false;
        throw error;
      }
    };
    const { run } = record;
    if (run) {
      if (typeof run.folder !== 'string' || dirname(run.folder) !== root) return false;
      return Boolean(identity(parent) === run.parentIdentity && await verify(run.folder) && sameParent());
    }
    const listFolders = () => new Set(readdirSync(root, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && /^prepare-[A-Za-z0-9]{6}$/.test(entry.name))
      .map(({ name }) => join(root, name)));
    const known = prepareFolders ??= listFolders();
    for (const folder of known) {
      if (await verify(folder, true)) return Boolean(sameParent());
    }
    prepareFolders = listFolders();
    for (const folder of prepareFolders) {
      if (!known.has(folder) && await verify(folder, true)) return Boolean(sameParent());
    }
    return false;
  }

  function recordsFor(run) {
    return read().filter((record) => {
      if (record.status === 'received' || record.status === 'rejected') return false;
      if (record.receiptUnverified && !record.run) return true;
      if (!record.run?.identity || !record.run.parentIdentity) throw fault('unsafe_storage');
      return record.run.identity === run.identity && record.run.parentIdentity === run.parentIdentity;
    });
  }

  async function checkPin(run, signal, before) {
    const records = recordsFor(run);
    const observed = new Set(records.map((record) => JSON.stringify(record)));
    const protectRecord = (record) => writerActive(root, record) || (before && !before.has(JSON.stringify(record)));
    if (!records.some(protectRecord)) {
      for (const record of records) {
        const candidate = matchingPackage(run.folder, record);
        try {
          if (candidate && await retention.verify(candidate, signal)) break;
        } catch (error) {
          signal?.throwIfAborted();
          if (!packageChanged(error)) throw error;
        }
      }
    }
    // Re-read the journal and fingerprints after any asynchronous reads.
    // An active writer or a candidate changed since inspection keeps its pin.
    return {
      observed,
      protectedRun: () => recordsFor(run).some((record) => {
        if (protectRecord(record)) return true;
        const candidate = matchingPackage(run.folder, record);
        return Boolean(candidate && retention.mightBeRetained(candidate));
      }),
    };
  }

  return { read, write, writeReserved, pin, associate, packageRetained, checkPin,
    readPackageReservation, reservePackage, reclaimOrphanedPackageReservation, releasePackageReservation };
}
