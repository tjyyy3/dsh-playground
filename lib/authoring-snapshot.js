import { createHash } from 'node:crypto';
import { constants, createWriteStream } from 'node:fs';
import { lstat, mkdir, open, readdir, realpath } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { safePackagePath } from './authoring-archive.js';

export const fault = (code) => Object.assign(new Error(code), { code });
export const metadata = (path) => lstat(path, { bigint: true });
export const identity = (stat) => `${stat.dev}:${stat.ino}:${stat.birthtimeNs}`;
export const fingerprint = (stat) => `${identity(stat)}:${stat.mode}:${stat.size}:${stat.mtimeNs}:${stat.ctimeNs}`;
const linux = process.platform === 'linux';
const readFlags = constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0);
const directoryFlags = readFlags | (constants.O_DIRECTORY ?? 0);
const exactPath = async (path, canonical) => relative(await realpath(path), canonical) === '';

export async function withRegularFile(path, expected, read) {
  const file = await open(path, readFlags);
  try {
    const check = async () => {
      const stat = await file.stat({ bigint: true });
      if (!stat.isFile() || fingerprint(stat) !== fingerprint(expected)) throw fault('source_changed');
    };
    await check();
    const result = await read(file);
    await check();
    return result;
  } finally {
    await file.close();
  }
}

async function fileDigest(path, stat, target, signal) {
  const sha = createHash('sha256');
  let size = 0;
  await withRegularFile(path, stat, async (file) => {
    const stream = file.createReadStream({ autoClose: false, signal });
    if (target) {
      const hash = new Transform({ transform(chunk, _encoding, done) {
        sha.update(chunk);
        size += chunk.length;
        done(null, chunk);
      } });
      await pipeline(stream, hash, createWriteStream(target, { flags: 'wx', mode: 0o600 }), { signal });
    } else {
      for await (const chunk of stream) {
        size += chunk.length;
        sha.update(chunk);
      }
    }
  });
  if (BigInt(size) !== stat.size) throw fault('source_changed');
  return { size, sha256: sha.digest('hex') };
}

function same(left, right) {
  return left?.type === right.type && left.stat === right.stat && left.sha256 === right.sha256;
}

export async function scanTask(root, { destination, expected, afterCopyFile, signal } = {}) {
  const tree = new Map();
  async function visit(path, canonical, name, stat) {
    signal?.throwIfAborted();
    if (name && !safePackagePath(name)) throw fault('unsafe_source');
    if ((!stat.isFile() && !stat.isDirectory()) || !await exactPath(path, canonical)) throw fault('unsafe_source');
    const entry = { type: stat.isDirectory() ? 'directory' : 'file', stat: fingerprint(stat) };
    tree.set(name, entry);
    const was = expected?.get(name);
    if (expected && (was?.stat !== entry.stat || was.type !== entry.type)) throw fault('source_changed');
    const target = destination && join(destination, ...name.split('/'));
    if (entry.type === 'file') {
      Object.assign(entry, await fileDigest(path, stat, target, signal));
      if (expected && !same(was, entry)) throw fault('source_changed');
      if (target) await afterCopyFile?.(name);
    } else {
      if (target) await mkdir(target, { mode: 0o700 });
      // Linux directory descriptors keep children anchored if an ancestor is
      // renamed mid-scan. Other platforms also recheck canonical paths and identity.
      const dir = linux ? await open(path, directoryFlags) : undefined;
      try {
        const anchor = dir ? `/proc/self/fd/${dir.fd}` : path;
        if (dir && fingerprint(await dir.stat({ bigint: true })) !== entry.stat) throw fault('source_changed');
        if (!await exactPath(anchor, canonical)) throw fault('source_changed');
        const names = await readdir(anchor, { encoding: 'buffer' });
        names.sort(Buffer.compare);
        for (const bytes of names) {
          const child = bytes.toString('utf8');
          if (!Buffer.from(child).equals(bytes)) throw fault('unsafe_source');
          const childPath = join(anchor, child);
          await visit(childPath, join(canonical, child), name ? `${name}/${child}` : child, await metadata(childPath));
        }
      } finally {
        await dir?.close();
      }
    }
    if (fingerprint(await metadata(path)) !== entry.stat || !await exactPath(path, canonical)) throw fault('source_changed');
  }
  const stat = await metadata(root);
  if (!stat.isDirectory()) throw fault('unsafe_source');
  await visit(root, root, '', stat);
  if (expected && tree.size !== expected.size) throw fault('source_changed');
  return tree;
}

export function filesIn(tree) {
  return new Map([...tree].filter(([, entry]) => entry.type === 'file'));
}

export async function sealTask(source, copy, { signal, afterCopyFile }) {
  let initial;
  try {
    initial = await scanTask(source, { signal });
    await scanTask(source, { destination: copy, expected: initial, afterCopyFile, signal });
    await scanTask(source, { expected: initial, signal });
  } catch (error) {
    signal?.throwIfAborted();
    if ((initial && error.code === 'unsafe_source')
      || ['source_changed', 'ENOENT', 'ENOTDIR', 'ELOOP', 'ESTALE'].includes(error.code)) throw fault('source_changed');
    throw error;
  }
  const sealed = await scanTask(copy, { signal });
  if (sealed.size !== initial.size || [...initial].some(([path, entry]) => {
    const candidate = sealed.get(path);
    return candidate?.type !== entry.type || candidate.size !== entry.size || candidate.sha256 !== entry.sha256;
  })) throw fault('source_changed');
  return sealed;
}

export async function canonicalSource(workspace, input) {
  // Map an explicitly registered workspace alias to its real root, then reject
  // symlinks on every task path component below it.
  const root = await realpath(workspace);
  let rest = relative(workspace, input);
  if (rest === '..' || rest.startsWith(`..${sep}`)) rest = relative(root, input);
  const candidate = join(root, rest);
  if (!await exactPath(candidate, candidate)) throw fault('unsafe_source');
  let path = root;
  for (const part of rest ? rest.split(sep) : []) {
    path = join(path, part);
    if (!(await metadata(path)).isDirectory()) throw fault('unsafe_source');
  }
  return candidate;
}
