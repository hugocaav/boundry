// File type comes from the bytes. Names and MIME types are attacker-controlled and only used for naming.
export type FileKind = 'empty' | 'text' | 'pdf' | 'zip' | 'cfb' | 'image' | 'rtf' | 'binary';

const starts = (b: Uint8Array, sig: number[], at = 0) => sig.every((v, i) => b[at + i] === v);

export function identify(bytes: Uint8Array): FileKind {
  if (!bytes.length) return 'empty';
  // %PDF- may follow up to 1 KB of junk; pdf.js accepts that, so do we.
  const head = new TextDecoder('latin1').decode(bytes.subarray(0, 1024));
  if (head.includes('%PDF-')) return 'pdf';
  if (starts(bytes, [0x50, 0x4b, 0x03, 0x04]) || starts(bytes, [0x50, 0x4b, 0x05, 0x06]))
    return 'zip';
  if (starts(bytes, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])) return 'cfb'; // .doc/.xls/encrypted OOXML
  if (
    starts(bytes, [0x89, 0x50, 0x4e, 0x47]) || // PNG
    starts(bytes, [0xff, 0xd8, 0xff]) || // JPEG
    starts(bytes, [0x47, 0x49, 0x46, 0x38]) || // GIF
    (starts(bytes, [0x52, 0x49, 0x46, 0x46]) && starts(bytes, [0x57, 0x45, 0x42, 0x50], 8)) || // WEBP
    starts(bytes, [0x42, 0x4d]) || // BMP
    starts(bytes, [0x49, 0x49, 0x2a, 0x00]) ||
    starts(bytes, [0x4d, 0x4d, 0x00, 0x2a]) // TIFF
  )
    return 'image';
  if (head.startsWith('{\\rtf')) return 'rtf';
  return decodeText(bytes) === null ? 'binary' : 'text';
}

/** Strict decode: UTF-8 (optional BOM) or UTF-16 with BOM; NUL bytes mean binary. */
export function decodeText(bytes: Uint8Array): string | null {
  try {
    if (starts(bytes, [0xff, 0xfe]))
      return new TextDecoder('utf-16le', { fatal: true }).decode(bytes);
    if (starts(bytes, [0xfe, 0xff]))
      return new TextDecoder('utf-16be', { fatal: true }).decode(bytes);
    if (bytes.includes(0)) return null;
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes); // strips a UTF-8 BOM
  } catch {
    return null;
  }
}
