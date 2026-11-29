// Local, zero-dependency image metadata extractor (PNG tEXt/iTXt/zTXt & JPEG EXIF/XMP/COM)
// and opaque Canvas pixel-burning helper for metadata-free sanitized PNG output.
import { inflateSync, strFromU8 } from 'fflate';

export interface RedactBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

const u32be = (b: Uint8Array, o: number) =>
  ((b[o]! << 24) | (b[o + 1]! << 16) | (b[o + 2]! << 8) | b[o + 3]!) >>> 0;
const u16be = (b: Uint8Array, o: number) => ((b[o]! << 8) | b[o + 1]!) >>> 0;
const ascii = (b: Uint8Array, start: number, len: number) =>
  String.fromCharCode(...b.subarray(start, start + len));

const isPng = (b: Uint8Array) =>
  b.length > 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47;
const isJpeg = (b: Uint8Array) => b.length > 4 && b[0] === 0xff && b[1] === 0xd8;

/**
 * Extracts text stored inside PNG chunks (tEXt, iTXt, zTXt) and JPEG metadata segments
 * (COM, APP1/EXIF/XMP, APP13/IPTC). Pixels themselves are not read (no OCR); callers
 * must keep images fail-closed unless pixels are explicitly verified.
 */
export function extractImageMetadata(bytes: Uint8Array): string {
  const parts: string[] = [];
  if (isPng(bytes)) {
    let pos = 8;
    while (pos + 12 <= bytes.length) {
      const len = u32be(bytes, pos);
      const type = ascii(bytes, pos + 4, 4);
      const dataStart = pos + 8;
      const dataEnd = dataStart + len;
      if (dataEnd + 4 > bytes.length) break;
      const data = bytes.subarray(dataStart, dataEnd);
      if (type === 'tEXt') {
        parts.push(strFromU8(data, true).replace(/\0/g, ': '));
      } else if (type === 'iTXt') {
        // keyword\0compressionFlag(1)\0compressionMethod(1)\0lang\0translated\0text
        const nul = data.indexOf(0);
        if (nul >= 0 && nul + 3 <= data.length) {
          const keyword = strFromU8(data.subarray(0, nul), true);
          const compressed = data[nul + 1] === 1;
          let idx = nul + 3;
          const langEnd = data.indexOf(0, idx);
          idx = langEnd >= 0 ? langEnd + 1 : idx;
          const transEnd = data.indexOf(0, idx);
          idx = transEnd >= 0 ? transEnd + 1 : idx;
          const payload = data.subarray(idx);
          try {
            const text = compressed ? strFromU8(inflateSync(payload)) : strFromU8(payload);
            parts.push(`${keyword}: ${text}`);
          } catch {
            /* malformed compressed iTXt chunk */
          }
        }
      } else if (type === 'zTXt') {
        const nul = data.indexOf(0);
        if (nul >= 0 && nul + 2 <= data.length) {
          const keyword = strFromU8(data.subarray(0, nul), true);
          try {
            const text = strFromU8(inflateSync(data.subarray(nul + 2)));
            parts.push(`${keyword}: ${text}`);
          } catch {
            /* malformed zTXt chunk */
          }
        }
      }
      if (type === 'IEND') break;
      pos = dataEnd + 4;
    }
  } else if (isJpeg(bytes)) {
    let pos = 2;
    while (pos + 4 <= bytes.length) {
      if (bytes[pos] !== 0xff) break;
      const marker = bytes[pos + 1]!;
      if (marker === 0xd9 || marker === 0xda) break; // EOI or SOS (image scan data)
      const segLen = u16be(bytes, pos + 2);
      if (segLen < 2 || pos + 2 + segLen > bytes.length) break;
      const seg = bytes.subarray(pos + 4, pos + 2 + segLen);
      // COM (0xFE), APP1 (0xE1: EXIF/XMP), APP13 (0xED: IPTC)
      if (marker === 0xfe || marker === 0xe1 || marker === 0xed) {
        const printable = strFromU8(seg, true)
          .replace(/[^\x20-\x7e\r\n\t]+/g, ' ')
          .replace(/\s+/g, ' ')
          .trim();
        if (printable.length >= 4) parts.push(printable);
      }
      pos += 2 + segLen;
    }
  }
  return parts.join('\n').trim();
}

/**
 * Re-encodes an image onto a clean OffscreenCanvas, burning opaque black rectangles over every
 * specified bounding box and stripping all EXIF / PNG tEXt / XMP / GPS metadata.
 * Runs 100% locally in browser/worker contexts with zero external network calls.
 */
export async function burnImageRegions(
  file: Blob,
  boxes: readonly RedactBox[],
  padding = 4,
): Promise<Uint8Array> {
  if (typeof createImageBitmap !== 'function' || typeof OffscreenCanvas !== 'function') {
    throw new Error('OffscreenCanvas image redaction requires a browser/worker runtime.');
  }
  const bitmap = await createImageBitmap(file);
  try {
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Could not acquire 2D canvas context.');
    ctx.drawImage(bitmap, 0, 0);
    ctx.fillStyle = '#000000';
    for (const box of boxes) {
      const x = Math.max(0, Math.floor(box.x - padding));
      const y = Math.max(0, Math.floor(box.y - padding));
      const w = Math.min(bitmap.width - x, Math.ceil(box.width + padding * 2));
      const h = Math.min(bitmap.height - y, Math.ceil(box.height + padding * 2));
      if (w > 0 && h > 0) ctx.fillRect(x, y, w, h);
    }
    const cleanBlob = await canvas.convertToBlob({ type: 'image/png' });
    return new Uint8Array(await cleanBlob.arrayBuffer());
  } finally {
    bitmap.close();
  }
}
