import { randomUUID } from 'node:crypto';
import { lstatSync, mkdtempSync, renameSync, writeFileSync } from 'node:fs';
import { mkdir, readdir, realpath, rm, unlink } from 'node:fs/promises';
import { basename, dirname, join, relative } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { within } from './material-access.js';
import { fault, fingerprint, identity, metadata, withRegularFile } from './authoring-snapshot.js';

const windows = process.platform === 'win32';
const ownerFile = 'owner.json';
const runName = /^prepare-[A-Za-z0-9]{6}(?:\.reap-[a-f0-9-]{36})?$/;
const removalRecord = /^(prepare-[A-Za-z0-9]{6}\.reap-[a-f0-9-]{36})\.reap\.json$/;
const markerSuffix = '.reap.json';
export const uploadMarker = 'uploads/pinned';
const retiredMarker = 'uploads/retired';
export const retentionMs = 60 * 60 * 1000;

export function privateDirectory(stat) {
  return stat.isDirectory() && (windows || (stat.mode & 0o777n) === 0o700n && stat.uid === BigInt(process.getuid()));
}

export function privateFile(stat, maxLinks = 1n) {
  return stat.isFile() && stat.nlink > 0n && stat.nlink <= maxLinks
    && (windows || (stat.mode & 0o777n) === 0o600n && stat.uid === BigInt(process.getuid()));
}

async function prospectivePath(path) {
  try { return await realpath(path); } catch (error) {
    if (error.code !== 'ENOENT' || dirname(path) === path) throw error;
    return join(await prospectivePath(dirname(path)), basename(path));
  }
}

// A reused PID delays reclamation of abandoned runs. The preview lifecycle
// can explicitly retire a run while its owner is still alive.
export function ownerExited(pid) {
  if (!Number.isInteger(pid) || pid < 1 || pid > 0x7fffffff || pid === process.pid) return false;
  try { process.kill(pid, 0); } catch (error) { return error.code === 'ESRCH'; }
  return false;
}

const statSync = (path) => lstatSync(path, { bigint: true });
const matches = (stat, id) => privateDirectory(stat) && identity(stat) === id;

function markRetired(folder) {
  if (!privateDirectory(statSync(join(folder, 'uploads')))) throw fault('unsafe_storage');
  const marker = join(folder, retiredMarker);
  try { writeFileSync(marker, '', { flag: 'wx', mode: 0o600 }); }
  catch (error) { if (error.code !== 'EEXIST' || !privateFile(statSync(marker))) throw error; }
}

export function createRunStorage(dataDir, { removeTree = rm,
  checkPin = () => ({ protectedRun: () => true }), forgetRun = () => {} } = {}) {
  const canonical = async () => join(await prospectivePath(dirname(dataDir)), basename(dataDir));
  const pendingRemoval = new Map();
  const removing = new Map();

  async function removeMarked(run, marker, markerStat) {
    const parent = dirname(run.folder);
    if (!matches(statSync(parent), run.parentIdentity)) return;
    const current = lstatSync(run.folder, { bigint: true, throwIfNoEntry: false });
    if (current) {
      if (!matches(current, run.identity)) return;
      await removeTree(run.folder, { recursive: true, force: true });
    }
    if (!matches(statSync(parent), run.parentIdentity)
      || lstatSync(run.folder, { throwIfNoEntry: false })) return;
    const record = lstatSync(marker, { bigint: true, throwIfNoEntry: false });
    if (record && fingerprint(record) === fingerprint(markerStat)) await unlink(marker);
  }

  function removeRun(run, options) {
    if (!run) return;
    let removal = removing.get(run.identity);
    if (!removal) {
      removal = removeOwnedRun(run, options).finally(() => removing.delete(run.identity));
      removing.set(run.identity, removal);
    }
    return removal;
  }

  async function removeOwnedRun(run, options = {}, retries = 2) {
    const { retiredOnly = false, signal, deferPinned } = options;
    let folder = run.folder;
    try {
      const parent = dirname(folder);
      if (!matches(statSync(parent), run.parentIdentity) || !matches(statSync(folder), run.identity)) {
        pendingRemoval.delete(run.identity);
        return;
      }
      if (retiredOnly) {
        const marker = lstatSync(join(folder, retiredMarker), { bigint: true, throwIfNoEntry: false });
        if (!marker || !privateFile(marker)) return;
      }
      const pinned = lstatSync(join(folder, uploadMarker), { throwIfNoEntry: false });
      let observed;
      if (pinned) {
        if (deferPinned) {
          deferPinned(run);
          return;
        }
        // This run is past the preview lifecycle. A later sweep can retry
        // reclamation after the upload settles or local storage recovers.
        markRetired(folder);
        const check = await checkPin(parent, run, signal);
        if (!matches(statSync(parent), run.parentIdentity) || !matches(statSync(folder), run.identity)
          || check.protectedRun()) return;
        observed = check.observed;
      }
      // Detach the exact run before recursive removal. If another directory won
      // the rename race, preserve it and restore the original name when free.
      const stem = basename(folder).split('.reap-')[0];
      const detached = join(parent, stem + '.reap-' + randomUUID());
      try {
        renameSync(folder, detached);
      } catch (error) {
        if (!windows || error.code !== 'EPERM' || retries === 0) throw error;
        // A transient Windows sharing violation can block the detach.
        // Recheck the run's ownership and pins before trying again.
        await delay(50);
        return removeOwnedRun(run, options, retries - 1);
      }
      folder = detached;
      if (!matches(statSync(folder), run.identity) || !matches(statSync(parent), run.parentIdentity)) {
        if (!lstatSync(run.folder, { throwIfNoEntry: false })) renameSync(folder, run.folder);
        pendingRemoval.delete(run.identity);
        return;
      }
      const detachedRun = { ...run, folder };
      let preserve = false;
      try {
        if (pinned || lstatSync(join(folder, uploadMarker), { throwIfNoEntry: false })) {
          const check = await checkPin(parent, detachedRun, signal, observed ?? new Set());
          preserve = check.protectedRun();
        }
      } catch { preserve = true; }
      if (!matches(statSync(folder), run.identity) || !matches(statSync(parent), run.parentIdentity)) return;
      if (preserve) {
        if (!lstatSync(run.folder, { throwIfNoEntry: false })) renameSync(folder, run.folder);
        forgetRun(folder);
        pendingRemoval.delete(run.identity);
        return;
      }
      // Recursive removal can delete owner.json before Windows reports a busy ZIP.
      // Keep the verified identity outside the tree before removing any contents.
      const marker = folder + markerSuffix;
      writeFileSync(marker, JSON.stringify({ version: 1, identity: run.identity, parentIdentity: run.parentIdentity }),
        { flag: 'wx', mode: 0o600, flush: true });
      forgetRun(run.folder);
      forgetRun(folder);
      pendingRemoval.delete(run.identity);
      try {
        await removeMarked(detachedRun, marker, statSync(marker));
      } catch { /* A later sweep can retry the persisted record. */ }
    } catch (error) {
      if (error.code === 'ENOENT') pendingRemoval.delete(run.identity);
      else pendingRemoval.set(run.identity, { ...run, folder });
    }
  }

  async function create(source) {
    const path = await canonical();
    // A workspace can encompass both directories, as with a home workspace.
    if (within(source, path) || within(path, source)) throw fault('unsafe_storage');
    await mkdir(path, { recursive: true, mode: 0o700 });
    const parent = await metadata(path);
    if (!privateDirectory(parent) || relative(await realpath(path), path)) throw fault('unsafe_storage');
    // Allocate and mark ownership before writing any task data.
    const folder = mkdtempSync(join(path, 'prepare-'));
    const run = { folder, identity: identity(statSync(folder)), parentIdentity: identity(parent) };
    try {
      writeFileSync(join(folder, ownerFile), JSON.stringify({
        version: 1, pid: process.pid, identity: run.identity, parentIdentity: run.parentIdentity,
      }), { flag: 'wx', mode: 0o600 });
      return run;
    } catch (error) {
      await removeRun(run);
      throw error;
    }
  }

  async function sweep(signal, deferPinned) {
    for (const run of [...pendingRemoval.values()]) await removeRun(run, { signal, deferPinned });
    try {
      const path = await canonical();
      const parent = await metadata(path);
      if (!privateDirectory(parent) || relative(await realpath(path), path)) return;
      const parentIdentity = identity(parent);
      const cutoff = Date.now() - retentionMs;
      const entries = await readdir(path);
      const marked = new Set();
      for (const name of entries) {
        const match = removalRecord.exec(name);
        if (!match) continue;
        const folder = join(path, match[1]);
        const marker = join(path, name);
        try {
          const stat = await metadata(marker);
          if (!privateFile(stat) || stat.size > 512n) continue;
          const record = await withRegularFile(marker, stat, async (file) => JSON.parse(await file.readFile('utf8')));
          if (record?.version !== 1 || typeof record.identity !== 'string' || record.parentIdentity !== parentIdentity) continue;
          marked.add(match[1]);
          await removeMarked({ folder, identity: record.identity, parentIdentity }, marker, stat);
        } catch { /* Ignore invalid records and retry busy directories on the next sweep. */ }
      }
      for (const name of entries) {
        if (!runName.test(name) || marked.has(name)) continue;
        try {
          const folder = join(path, name);
          const dir = await metadata(folder);
          if (!privateDirectory(dir)) continue;
          const marker = join(folder, ownerFile);
          const stat = await metadata(marker);
          if (!privateFile(stat) || stat.size > 512n) continue;
          const markerInfo = lstatSync(join(folder, retiredMarker), { bigint: true, throwIfNoEntry: false });
          const retired = markerInfo && privateFile(markerInfo);
          if (!retired && Number(stat.mtimeMs) > cutoff) continue;
          const owner = await withRegularFile(marker, stat, async (file) => JSON.parse(await file.readFile('utf8')));
          if (owner?.version !== 1 || owner.identity !== identity(dir)
            || owner.parentIdentity !== parentIdentity || pendingRemoval.has(owner.identity)) continue;
          if (!retired && !ownerExited(owner.pid)) continue;
          await removeRun({ folder, identity: owner.identity, parentIdentity }, { signal, deferPinned });
        } catch { /* Ignore entries without a readable, matching ownership record. */ }
      }
    } catch { /* The private root may not have been created yet. */ }
  }

  async function directory() {
    const path = await canonical();
    try {
      if (privateDirectory(await metadata(path)) && !relative(await realpath(path), path)) return path;
    } catch (error) {
      if (error.code === 'ENOENT') return;
      throw error;
    }
    throw fault('unsafe_storage');
  }

  return { create, directory, removeRun, sweep };
}
