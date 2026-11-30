import { createHash } from 'node:crypto';
import { crc32, inflateRawSync } from 'node:zlib';

export const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

export function packageCheck(condition) {
  if (!condition) throw Object.assign(new Error('The archive does not match the sealed task.'), { code: 'package_mismatch' });
}

export function safePackagePath(path) {
  return typeof path === 'string' && !/[\\:\x00-\x1f\x7f]/.test(path)
    && path.split('/').every((part) => part && part !== '.' && part !== '..');
}

function classify(path) {
  const top = path.split('/')[0];
  if (path === 'instruction.md' || top === 'environment') return 'public_agent_visible';
  if (['task.toml', 'README.md', 'task_spec.json'].includes(path)) return 'trusted_runtime';
  if (['tests', 'solution', 'calibration', 'paper'].includes(top)) return 'hidden_grading';
  return 'unknown';
}

export function checkInventory(inventory, files) {
  packageCheck(Array.isArray(inventory) && inventory.length === files.size);
  const seen = new Set();
  const counts = { agent: 0, runtime: 0, hidden: 0, unknown: 0 };
  const buckets = { public_agent_visible: 'agent', trusted_runtime: 'runtime', hidden_grading: 'hidden', unknown: 'unknown' };
  for (const item of inventory) {
    const file = files.get(item?.path);
    const classification = file && classify(item.path);
    packageCheck(file && !seen.has(item.path) && item.size_bytes === file.size
      && item.sha256 === file.sha256 && item.classification === classification);
    seen.add(item.path);
    counts[buckets[classification]]++;
  }
  return counts;
}

const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

// The CLI emits ZIP32 with UTF-8 names, no extras, comments, descriptors or other
// records. Verify the local headers and data against the central directory as well
// as the sealed file inventory. Support stored and raw DEFLATE entries.
export function checkZip(zip, files, emptyEnvironment) {
  try {
    const end = zip.length - 22;
    packageCheck(end >= 0 && zip.readUInt32LE(end) === 0x06054b50
      && zip.readUInt32LE(end + 4) === 0 && zip.readUInt16LE(end + 20) === 0);
    const count = zip.readUInt16LE(end + 10);
    const central = zip.readUInt32LE(end + 16);
    packageCheck(count === zip.readUInt16LE(end + 8) && count === files.size + Number(emptyEnvironment)
      && central + zip.readUInt32LE(end + 12) === end);
    const seen = new Set();
    const spans = [];
    let cursor = central;
    for (let index = 0; index < count; index++) {
      packageCheck(cursor + 46 <= end && zip.readUInt32LE(cursor) === 0x02014b50);
      const flags = zip.readUInt16LE(cursor + 8);
      const method = zip.readUInt16LE(cursor + 10);
      const crc = zip.readUInt32LE(cursor + 16);
      const packed = zip.readUInt32LE(cursor + 20);
      const size = zip.readUInt32LE(cursor + 24);
      const nameSize = zip.readUInt16LE(cursor + 28);
      const attributes = zip.readUInt32LE(cursor + 38);
      const offset = zip.readUInt32LE(cursor + 42);
      packageCheck(flags === 0x800 && (method === 0 || method === 8) && cursor + 46 + nameSize <= end
        && zip.readUInt16LE(cursor + 30) === 0 && zip.readUInt16LE(cursor + 32) === 0 && zip.readUInt16LE(cursor + 34) === 0);
      const nameBytes = zip.subarray(cursor + 46, cursor + 46 + nameSize);
      const name = utf8.decode(nameBytes);
      const empty = emptyEnvironment && name === 'environment/';
      const file = files.get(name);
      packageCheck(!seen.has(name) && ((safePackagePath(name) && file && size === file.size) || (empty && size === 0))
        && ((attributes >>> 16) & 0o170000) === (empty ? 0o040000 : 0o100000));

      const dataStart = offset + 30 + nameSize;
      const dataEnd = dataStart + packed;
      packageCheck(dataEnd <= central && zip.readUInt32LE(offset) === 0x04034b50
        && zip.readUInt16LE(offset + 6) === flags && zip.readUInt16LE(offset + 8) === method
        && zip.readUInt32LE(offset + 14) === crc && zip.readUInt32LE(offset + 18) === packed
        && zip.readUInt32LE(offset + 22) === size && zip.readUInt16LE(offset + 26) === nameSize
        && zip.readUInt16LE(offset + 28) === 0 && zip.subarray(offset + 30, dataStart).equals(nameBytes));
      const payload = zip.subarray(dataStart, dataEnd);
      let bytes = payload;
      if (method === 8) {
        const inflated = inflateRawSync(payload, { maxOutputLength: Math.max(size, 1), info: true });
        packageCheck(inflated.engine.bytesWritten === packed);
        bytes = inflated.buffer;
      }
      packageCheck(bytes.length === size && crc32(bytes) === crc && (empty || sha256(bytes) === file.sha256));
      seen.add(name);
      spans.push([offset, dataEnd]);
      cursor += 46 + nameSize;
    }
    packageCheck(cursor === end);
    let position = 0;
    for (const [start, finish] of spans.sort(([a], [b]) => a - b)) {
      packageCheck(start === position);
      position = finish;
    }
    packageCheck(position === central);
  } catch {
    packageCheck(false);
  }
}
