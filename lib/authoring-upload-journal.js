import { createHash, randomUUID } from 'node:crypto';
import { closeSync, fsyncSync, linkSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync,
  renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fault, identity } from './authoring-snapshot.js';
import { privateDirectory, privateFile, uploadMarker } from './authoring-storage.js';

const stat = (path) => lstatSync(path, { bigint: true, throwIfNoEntry: false });
const filePattern = /^([a-f0-9]{64})\.([1-9]\d*)\.json$/;
const recordFile = (path, id, attempt) => join(path, `${id}.${attempt}.json`);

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
      if (record.version !== 1 || record.id !== id || record.attempt !== attempt) throw fault('unsafe_storage');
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

  function protects(run) {
    return read().some((record) => {
      if (record.status === 'received' || record.status === 'rejected') return false;
      if (!record.run?.identity || !record.run.parentIdentity) throw fault('unsafe_storage');
      return record.run.identity === run.identity && record.run.parentIdentity === run.parentIdentity;
    });
  }

  return { read, write, pin, associate, protects };
}
