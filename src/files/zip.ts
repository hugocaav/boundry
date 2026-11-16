import { Inflate } from 'fflate';
import { expired, LIMITS, type Budget } from './limits';

/**
 * A strict ZIP reader for untrusted packages. Everything comes from the central directory, and
 * each local header must agree with it. Encrypted, ZIP64, multi-disk and unknown-method entries,
 * duplicate names (case-insensitive, as OPC part names are), overlapping entries and data outside
 * the archive are rejected. Entries are inflated with the ACTUAL output counted as it streams: an
 * entry that inflates past its declared size, short of it, or to a different CRC is rejected, so a
 * lying directory cannot exhaust memory.
 */
export class ZipError extends Error {
  constructor(readonly reason: 'malformed' | 'too_large' | 'encrypted' | 'timeout') {
    super(reason);
  }
}
export interface ZipEntry {
  name: string;
  method: number;
  crc: number;
  size: number; // compressed
  originalSize: number;
  offset: number; // of the compressed data
}

const u16 = (b: Uint8Array, i: number) => b[i]! | (b[i + 1]! << 8);
const u32 = (b: Uint8Array, i: number) =>
  (b[i]! | (b[i + 1]! << 8) | (b[i + 2]! << 16) | (b[i + 3]! << 24)) >>> 0;
const bad = (reason: ZipError['reason'] = 'malformed'): never => {
  throw new ZipError(reason);
};

const TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
export function crc32(data: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) c = TABLE[(c ^ data[i]!) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** List the entries of a ZIP archive (directories excluded). Nothing is inflated. */
export function listZip(bytes: Uint8Array): ZipEntry[] {
  // End of central directory: the last signature whose record fits the file exactly.
  let eocd = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 22 - 0xffff); i--)
    if (u32(bytes, i) === 0x06054b50 && i + 22 + u16(bytes, i + 20) === bytes.length) {
      eocd = i;
      break;
    }
  if (eocd < 0) bad();
  if (eocd >= 20 && u32(bytes, eocd - 20) === 0x07064b50) bad(); // ZIP64
  const disk = u16(bytes, eocd + 4);
  const cdDisk = u16(bytes, eocd + 6);
  const here = u16(bytes, eocd + 8);
  const count = u16(bytes, eocd + 10);
  const cdSize = u32(bytes, eocd + 12);
  const cdOffset = u32(bytes, eocd + 16);
  if (disk || cdDisk || here !== count || count === 0xffff || cdOffset === 0xffffffff) bad();
  if (cdOffset + cdSize !== eocd) bad();
  if (count > LIMITS.maxZipEntries) bad('too_large');
  const entries: ZipEntry[] = [];
  const names = new Set<string>();
  const spans: [number, number][] = [];
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let p = cdOffset;
  let declared = 0;
  for (let k = 0; k < count; k++) {
    if (p + 46 > eocd || u32(bytes, p) !== 0x02014b50) bad();
    const flags = u16(bytes, p + 8);
    const method = u16(bytes, p + 10);
    const crc = u32(bytes, p + 16);
    const size = u32(bytes, p + 20);
    const originalSize = u32(bytes, p + 24);
    const n = u16(bytes, p + 28);
    const m = u16(bytes, p + 30);
    const c = u16(bytes, p + 32);
    const diskStart = u16(bytes, p + 34);
    const local = u32(bytes, p + 42);
    if (p + 46 + n + m + c > eocd) bad();
    if (flags & 0x41) bad('encrypted'); // traditional or strong encryption
    if (diskStart || size === 0xffffffff || originalSize === 0xffffffff || local === 0xffffffff)
      bad();
    let name: string;
    try {
      name = decoder.decode(bytes.subarray(p + 46, p + 46 + n));
    } catch {
      return bad();
    }
    p += 46 + n + m + c;
    if (!name || /[\0\\]/.test(name) || /(^|\/)\.\.?(\/|$)|^\//.test(name)) bad();
    const key = name.toLowerCase();
    if (names.has(key)) bad();
    names.add(key);
    if (name.endsWith('/')) {
      if (originalSize) bad();
      continue;
    }
    if (method !== 0 && method !== 8) bad();
    if (method === 0 && size !== originalSize) bad();
    if (originalSize > LIMITS.maxZipEntryBytes) bad('too_large');
    if (originalSize > 1_000_000 && originalSize / Math.max(size, 1) > LIMITS.maxCompressionRatio)
      bad('too_large');
    declared += originalSize;
    if (declared > LIMITS.maxZipTotalBytes) bad('too_large');
    // The local header must name the same entry with the same method.
    if (local + 30 > cdOffset || u32(bytes, local) !== 0x04034b50) bad();
    const ln = u16(bytes, local + 26);
    const lm = u16(bytes, local + 28);
    if (u16(bytes, local + 8) !== method || ln !== n) bad();
    for (let i = 0; i < n; i++) if (bytes[local + 30 + i] !== bytes[p - m - c - n + i]) bad();
    const offset = local + 30 + ln + lm;
    if (offset + size > cdOffset) bad();
    spans.push([local, offset + size]);
    entries.push({ name, method, crc, size, originalSize, offset });
  }
  spans.sort((a, b) => a[0] - b[0]);
  for (let i = 1; i < spans.length; i++) if (spans[i]![0] < spans[i - 1]![1]) bad(); // overlap
  return entries;
}

/** Inflate one entry, counting the real output; checks size and CRC. */
export function readEntry(bytes: Uint8Array, e: ZipEntry, budget?: Budget): Uint8Array {
  if (budget && expired(budget)) bad('timeout');
  const data = bytes.subarray(e.offset, e.offset + e.size);
  let out: Uint8Array;
  if (e.method === 0) out = data.slice();
  else {
    out = new Uint8Array(e.originalSize);
    let at = 0;
    const inflate = new Inflate((chunk) => {
      if (at + chunk.length > e.originalSize) bad('too_large');
      out.set(chunk, at);
      at += chunk.length;
    });
    try {
      for (let i = 0; i < data.length; i += 65_536)
        inflate.push(
          data.subarray(i, Math.min(i + 65_536, data.length)),
          i + 65_536 >= data.length,
        );
      if (!data.length) inflate.push(new Uint8Array(), true);
    } catch (err) {
      if (err instanceof ZipError) throw err;
      bad();
    }
    if (at !== e.originalSize) bad();
  }
  if (crc32(out) !== e.crc) bad();
  return out;
}

/** Every file entry of an archive, inflated under the limits (actual total included). */
export function readZip(bytes: Uint8Array, budget?: Budget): Map<string, Uint8Array> {
  const files = new Map<string, Uint8Array>();
  let total = 0;
  for (const e of listZip(bytes)) {
    const data = readEntry(bytes, e, budget);
    total += data.length;
    if (total > LIMITS.maxZipTotalBytes) bad('too_large');
    files.set(e.name, data);
  }
  return files;
}
