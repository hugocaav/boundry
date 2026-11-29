// Local, 100% offline image metadata extractor (PNG tEXt/iTXt/zTXt & JPEG EXIF/XMP/COM),
// offline Tesseract WASM OCR (strictly served from chrome-extension://<id>/ocr/, zero network),
// and opaque OffscreenCanvas pixel-burning redactor.
import { inflateSync, strFromU8 } from 'fflate';
import { createWorker, OEM, type Worker as OcrWorker } from 'tesseract.js';
import { assessFile } from '../profile';
import { needles, refuse, type Built, type CopyChange } from './copy';
import { expired, type Budget } from './limits';

export interface RedactBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface OcrWord {
  text: string;
  start: number;
  end: number;
  bbox: { x0: number; y0: number; x1: number; y1: number };
}

export interface OcrResult {
  text: string;
  words: OcrWord[];
  width: number;
  height: number;
}

const MIN_OCR_DIM = 20;
const MAX_OCR_PIXELS = 16_000_000; // 16 MP hard cap to protect memory/CPU

const u32be = (b: Uint8Array, o: number) =>
  ((b[o]! << 24) | (b[o + 1]! << 16) | (b[o + 2]! << 8) | b[o + 3]!) >>> 0;
const u16be = (b: Uint8Array, o: number) => ((b[o]! << 8) | b[o + 1]!) >>> 0;
const ascii = (b: Uint8Array, start: number, len: number) =>
  String.fromCharCode(...b.subarray(start, start + len));

const isPng = (b: Uint8Array) =>
  b.length > 24 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47;
const isJpeg = (b: Uint8Array) => b.length > 4 && b[0] === 0xff && b[1] === 0xd8;

/** Fast dimension check for PNG headers before invoking decode/OCR. */
function pngDimensions(b: Uint8Array): { width: number; height: number } | null {
  if (!isPng(b) || ascii(b, 12, 4) !== 'IHDR') return null;
  return { width: u32be(b, 16), height: u32be(b, 20) };
}

/**
 * Extracts text stored inside PNG chunks (tEXt, iTXt, zTXt) and JPEG metadata segments
 * (COM, APP1/EXIF/XMP, APP13/IPTC).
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
      if (marker === 0xd9 || marker === 0xda) break;
      const segLen = u16be(bytes, pos + 2);
      if (segLen < 2 || pos + 2 + segLen > bytes.length) break;
      const seg = bytes.subarray(pos + 4, pos + 2 + segLen);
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

let cachedWorker: Promise<OcrWorker> | null = null;

function isExtensionContext(): boolean {
  try {
    return (
      typeof window !== 'undefined' &&
      typeof window.location?.origin === 'string' &&
      window.location.origin.startsWith('chrome-extension://') &&
      typeof createImageBitmap === 'function' &&
      typeof OffscreenCanvas === 'function'
    );
  } catch {
    return false;
  }
}

export async function terminateOcrWorker(): Promise<void> {
  const pending = cachedWorker;
  cachedWorker = null;
  if (!pending) return;
  try {
    const w = await pending;
    await w.terminate();
  } catch {
    /* worker already stopped */
  }
}

async function getOfflineOcrWorker(): Promise<OcrWorker> {
  if (!cachedWorker) {
    const base = new URL('/ocr/', window.location.origin).href;
    cachedWorker = createWorker('eng', OEM.LSTM_ONLY, {
      workerBlobURL: false,
      workerPath: `${base}worker.min.js`,
      corePath: `${base}tesseract-core-lstm.wasm.js`,
      langPath: base.replace(/\/$/, ''),
      cacheMethod: 'none',
      gzip: true,
    }).catch((err) => {
      cachedWorker = null;
      throw err;
    });
  }
  return cachedWorker;
}

/**
 * Runs 100% offline Tesseract WASM OCR inside the extension worker.
 * Returns null if the runtime is not an extension worker, if the image is too small (<20px,
 * e.g. 1x1 blank fixtures) or exceeds pixel limits, or if OCR fails — keeping fail-closed safety.
 */
export async function ocrImage(
  bytes: Uint8Array,
  mime = 'image/png',
  budget?: Budget,
): Promise<OcrResult | null> {
  if (!isExtensionContext()) return null;
  if (budget && expired(budget)) return null;
  const quick = pngDimensions(bytes);
  if (quick && (quick.width < MIN_OCR_DIM || quick.height < MIN_OCR_DIM)) return null;
  if (quick && quick.width * quick.height > MAX_OCR_PIXELS) return null;

  const blob = new Blob([bytes as Uint8Array<ArrayBuffer>], { type: mime || 'image/png' });
  let width: number;
  let height: number;
  let scale = 1;
  let canvasBlob: Blob;
  try {
    const bmp = await createImageBitmap(blob);
    try {
      width = bmp.width;
      height = bmp.height;
      if (width < MIN_OCR_DIM || height < MIN_OCR_DIM || width * height > MAX_OCR_PIXELS) {
        return null;
      }
      // Upscale small screenshots (e.g. 12–16px terminal/UI crops) so Tesseract reads '@' and digits cleanly.
      if (width < 1200 && height < 1200) {
        scale = Math.min(3, Math.max(2, Math.floor(1200 / Math.max(width, height))));
      }
      const sw = Math.round(width * scale);
      const sh = Math.round(height * scale);
      const canvas = new OffscreenCanvas(sw, sh);
      const ctx = canvas.getContext('2d');
      if (!ctx) return null;
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(bmp, 0, 0, sw, sh);

      // Detect dark-mode screenshots (average luminance < 128) and invert to black-on-white for OCR.
      const imgData = ctx.getImageData(0, 0, sw, sh);
      const d = imgData.data;
      let lumSum = 0;
      const step = Math.max(4, Math.floor(d.length / 40_000) * 4);
      let samples = 0;
      for (let i = 0; i < d.length; i += step) {
        lumSum += 0.299 * d[i]! + 0.587 * d[i + 1]! + 0.114 * d[i + 2]!;
        samples++;
      }
      const isDark = samples > 0 && lumSum / samples < 128;
      if (isDark) {
        for (let i = 0; i < d.length; i += 4) {
          d[i] = 255 - d[i]!;
          d[i + 1] = 255 - d[i + 1]!;
          d[i + 2] = 255 - d[i + 2]!;
        }
        ctx.putImageData(imgData, 0, 0);
      }
      canvasBlob = await canvas.convertToBlob({ type: 'image/png' });
    } finally {
      bmp.close();
    }
  } catch {
    return null;
  }
  if (budget && expired(budget)) return null;

  try {
    const worker = await getOfflineOcrWorker();
    const res = await worker.recognize(canvasBlob, {}, { text: true, blocks: true });
    if (budget && expired(budget)) return null;
    const words: OcrWord[] = [];
    let text = '';
    for (const block of res.data.blocks ?? []) {
      for (const para of block.paragraphs ?? []) {
        for (const line of para.lines ?? []) {
          for (const w of line.words ?? []) {
            const clean = (w.text ?? '').trim();
            if (!clean) continue;
            if (text && !text.endsWith('\n')) text += ' ';
            const start = text.length;
            text += clean;
            const end = text.length;
            words.push({
              text: clean,
              start,
              end,
              bbox: {
                x0: w.bbox.x0 / scale,
                y0: w.bbox.y0 / scale,
                x1: w.bbox.x1 / scale,
                y1: w.bbox.y1 / scale,
              },
            });
          }
          if (text && !text.endsWith('\n')) text += '\n';
        }
      }
    }
    return { text: text.trimEnd(), words, width, height };
  } catch {
    return null;
  }
}

/**
 * Re-encodes an image onto a clean OffscreenCanvas, burning opaque black rectangles over every
 * specified bounding box and stripping all EXIF / PNG tEXt / XMP / GPS metadata.
 */
export async function burnImageRegions(
  file: Blob,
  boxes: readonly RedactBox[],
  padX = 6,
  padY = 3,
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
      const x = Math.max(0, Math.floor(box.x - padX));
      const y = Math.max(0, Math.floor(box.y - padY));
      const w = Math.min(bitmap.width - x, Math.ceil(box.width + padX * 2));
      const h = Math.min(bitmap.height - y, Math.ceil(box.height + padY * 2));
      if (w > 0 && h > 0) ctx.fillRect(x, y, w, h);
    }
    const cleanBlob = await canvas.convertToBlob({ type: 'image/png' });
    return new Uint8Array(await cleanBlob.arrayBuffer());
  } finally {
    bitmap.close();
  }
}

/**
 * Builds a verified pixel-redacted, metadata-free PNG copy of an image using offline OCR.
 * Fails closed (refuse('images')) if OCR cannot map every detected sensitive value to pixels.
 */
export async function sanitizeImage(
  bytes: Uint8Array,
  mime: string,
  terms: readonly string[],
  known: string[],
): Promise<Built> {
  const ocr = await ocrImage(bytes, mime);
  if (!ocr) return refuse('images');
  const scan = assessFile(ocr.text, terms);
  if (scan.reason) return refuse('unverified');

  const boxes: RedactBox[] = [];
  const replaced: string[] = [];
  for (const f of scan.findings) {
    const raw = ocr.text.slice(f.start, f.end);
    replaced.push(raw);
    const matchedWords = ocr.words.filter((w) => w.end > f.start && w.start < f.end);
    if (!matchedWords.length) return refuse('images');
    for (const w of matchedWords) {
      boxes.push({
        x: w.bbox.x0,
        y: w.bbox.y0,
        width: Math.max(1, w.bbox.x1 - w.bbox.x0),
        height: Math.max(1, w.bbox.y1 - w.bbox.y0),
      });
    }
  }

  const blob = new Blob([bytes as Uint8Array<ArrayBuffer>], { type: mime || 'image/png' });
  const outBytes = await burnImageRegions(blob, boxes, 6);

  // Independent check: verify no replaced needle survives in OCR of the burned output PNG.
  const checkNeedles = needles([...replaced, ...known]);
  if (checkNeedles.length) {
    const after = await ocrImage(outBytes, 'image/png');
    if (!after) return refuse('unverified');
    const compact = after.text.replace(/\s+/g, '').toLowerCase();
    if (checkNeedles.some((n) => compact.includes(n))) return refuse('unverified');
  }

  const changes: CopyChange[] = ['metadata_removed'];
  if (boxes.length) changes.unshift('pixels_blacked_out');
  return { bytes: outBytes, changes, values: replaced };
}
