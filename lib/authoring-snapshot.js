import { createHash } from 'node:crypto';
import { constants, createWriteStream } from 'node:fs';
import { lstat, mkdir, open, readdir, realpath } from 'node:fs/promises';
import nodePath, { join, relative } from 'node:path';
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
const comparablePath = (path, paths = nodePath) => paths === nodePath.win32 ? paths.normalize(path)
  .replace(/^\\\\\?\\UNC\\/i, '\\\\')
  .replace(/^\\\\\?\\(?=[a-z]:\\)/i, '') : path;
const exactPath = async (path, canonical) => relative(comparablePath(await realpath(path)), comparablePath(canonical)) === '';

export async function withRegularFile(path, expected, read, signal) {
  signal?.throwIfAborted();
  const file = await open(path, readFlags);
  try {
    const check = async () => {
      signal?.throwIfAborted();
      const stat = await file.stat({ bigint: true });
      signal?.throwIfAborted();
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
  function update(chunk) {
    size += chunk.length;
    if (size > Number(stat.size)) throw fault('source_changed');
    sha.update(chunk);
  }
  await withRegularFile(path, stat, async (file) => {
    const stream = file.createReadStream({ autoClose: false, signal });
    if (target) {
      const hash = new Transform({ transform(chunk, _encoding, done) {
        try {
          update(chunk);
          done(null, chunk);
        } catch (error) {
          done(error);
        }
      } });
      await pipeline(stream, hash, createWriteStream(target, { flags: 'wx', mode: 0o600 }), { signal });
    } else {
      for await (const chunk of stream) update(chunk);
    }
  });
  if (BigInt(size) !== stat.size) throw fault('source_changed');
  return { size, sha256: sha.digest('hex') };
}

export async function scanTask(root, { destination, expected, afterCopyFile, signal, metadataOnly = false } = {}) {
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
      entry.size = Number(stat.size);
      if (!metadataOnly) Object.assign(entry, await fileDigest(path, stat, target, signal));
      if (was?.sha256 !== undefined && was.sha256 !== entry.sha256) throw fault('source_changed');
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

// Match the official local CLI's task layout and content-size limits.
const requiredPaths = [
  ['instruction.md', 'file'], ['task.toml', 'file'], ['environment', 'directory'], ['tests/test.sh', 'file'],
];
const maxFileBytes = 64 * 1024 * 1024;
const maxTotalBytes = 512 * 1024 * 1024;

function checkPreparation(tree) {
  const findings = [];
  const add = (code, message, fix, path) => findings.push({ severity: 'error', code, message, fix, ...(path ? { path } : {}) });
  for (const [path, type] of requiredPaths) {
    if (tree.get(path)?.type !== type) {
      add('REQUIRED_PATH_MISSING', `Required ${type} is missing: ${path}.`, `Add ${path} as a regular ${type}.`, path);
    }
  }
  let files = 0;
  let totalBytes = 0;
  for (const [path, entry] of tree) {
    if (entry.type !== 'file') continue;
    files++;
    totalBytes += entry.size;
    if (entry.size > maxFileBytes) {
      add('FILE_TOO_LARGE', 'This file exceeds the 64 MiB local limit.', 'Reduce this file or provision it externally.', path);
    }
  }
  if (totalBytes > maxTotalBytes) {
    add('PACKAGE_TOO_LARGE', 'Task files exceed the 512 MiB local limit.', 'Reduce the total size of the task files.');
  }
  if (findings.length) throw Object.assign(fault('local_preflight'), {
    preflight: { findings, summary: { errors: findings.length, warnings: 0, files, totalBytes }, metadata: {} },
  });
}

export async function sealTask(source, copy, { signal, afterCopyFile }) {
  let initial;
  try {
    initial = await scanTask(source, { metadataOnly: true, signal });
    checkPreparation(initial);
    initial = await scanTask(source, { expected: initial, signal });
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
  return { sealed, sourceTree: initial };
}

export async function canonicalSource(workspace, input, {
  paths = nodePath, resolvePath = realpath, stat = metadata,
} = {}) {
  function relativeWithin(root, selected) {
    const rest = paths.relative(root, selected);
    if (!paths.isAbsolute(rest) && rest !== '..' && !rest.startsWith(`..${paths.sep}`)) return rest;
  }

  const realRoot = await resolvePath(workspace);
  const root = comparablePath(realRoot, paths);
  const selected = comparablePath(input, paths);
  const windows = paths === nodePath.win32;
  const parts = (value) => value ? value.split(paths.sep) : [];

  async function sameDirectory(candidate, canonical, directory) {
    if (!directory.isDirectory()) return false;
    if (paths.relative(candidate, canonical) === '') return true;
    if (!windows) return false;
    const alias = await stat(candidate);
    return alias.isDirectory() && identity(alias) === identity(directory)
      && paths.relative(comparablePath(await resolvePath(candidate), paths), canonical) === '';
  }

  async function shortRelativeWithin(prefix) {
    const volume = paths.parse(prefix).root;
    if (paths.relative(volume, paths.parse(selected).root) !== '') return;
    const workspaceParts = parts(paths.relative(volume, prefix));
    const inputParts = parts(paths.relative(volume, selected));
    if (inputParts.length < workspaceParts.length) return;

    try {
      // Compare each abbreviated component with the registered entry before
      // resolving the prefix, including when an entry is a registered junction.
      let parent = volume;
      for (const [index, segment] of workspaceParts.entries()) {
        const candidate = paths.join(parent, inputParts[index]);
        const canonical = paths.join(parent, segment);
        if (paths.relative(candidate, canonical) !== ''
          && identity(await stat(candidate)) !== identity(await stat(canonical))) return;
        parent = canonical;
      }
      const selectedRoot = await resolvePath(paths.join(volume, ...inputParts.slice(0, workspaceParts.length)));
      if (paths.relative(comparablePath(selectedRoot, paths), root) !== ''
        || (selectedRoot !== realRoot && identity(await stat(selectedRoot)) !== identity(await stat(realRoot)))) return;
      return inputParts.slice(workspaceParts.length).join(paths.sep);
    } catch (error) {
      if (!['ENOENT', 'ENOTDIR', 'ELOOP'].includes(error.code)) throw error;
    }
  }

  const registered = comparablePath(workspace, paths);
  let lexical = relativeWithin(registered, selected) ?? relativeWithin(root, selected);
  if (lexical === undefined && windows) {
    lexical = await shortRelativeWithin(registered);
    if (lexical === undefined && paths.relative(registered, root) !== '') lexical = await shortRelativeWithin(root);
  }
  if (lexical === undefined) throw fault('directory_outside_workspace');

  // Allow the registered root alias itself. Below it, validate the input one
  // directory at a time so a short name cannot bypass the link checks.
  const realSelected = await resolvePath(input);
  const resolved = comparablePath(realSelected, paths);
  const rest = relativeWithin(root, resolved);
  if (rest === undefined) throw fault('unsafe_source');
  const canonicalParts = parts(rest);
  const inputParts = parts(lexical);
  if (inputParts.length !== canonicalParts.length) throw fault('unsafe_source');

  let path = root;
  let directory = await stat(root);
  if (!directory.isDirectory() || (realRoot !== root && identity(await stat(realRoot)) !== identity(directory))) {
    throw fault('unsafe_source');
  }
  for (const [index, segment] of canonicalParts.entries()) {
    const candidate = paths.join(path, inputParts[index]);
    path = paths.join(path, segment);
    directory = await stat(path);
    if (!await sameDirectory(candidate, path, directory)) throw fault('unsafe_source');
  }
  // Normalizing an extended Windows path can change how the filesystem opens
  // it. Verify the directory we will actually scan is the selected one.
  if (realSelected !== path && identity(await stat(realSelected)) !== identity(directory)) throw fault('unsafe_source');
  return path;
}
