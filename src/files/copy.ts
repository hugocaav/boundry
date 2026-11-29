/**
 * The shared contract for sanitized copies. Inspection (inspect.ts) decides what a file is and what
 * it contains; a transformer builds a new file of the SAME format from the inspected bytes; the
 * exact output bytes are then verified (structure, an independent value check, and a complete
 * re-inspection with zero findings) before anything can be delivered. A text-only rendition is a
 * separate, explicitly labelled fallback (sanitizedCopy), never a substitute for these.
 */

/** Formats with a native (same-format) copy. */
export type CopyFormat =
  'docx' | 'xlsx' | 'pptx' | 'pdf' | 'csv' | 'json' | 'jsonl' | 'text' | 'image';

/** What the copy keeps: page layout, data structure, or only the text. */
export type Fidelity = 'layout' | 'structure' | 'text';

/** Visible differences between the original and its copy, reported per file. */
export type CopyChange =
  | 'metadata_removed' // author, last modified by, company, manager
  | 'authors_anonymized' // comment / revision authors
  | 'thumbnail_removed'
  | 'printer_settings_removed'
  | 'pictures_removed'
  | 'chart_data_removed' // embedded chart workbooks or sensitive chart caches
  | 'formulas_recalculated' // cached results dropped, recalculated when opened
  | 'formulas_replaced' // a formula holding a sensitive value became text
  | 'numbers_to_text' // a sensitive number became a placeholder string
  | 'sheets_renamed'
  | 'names_removed' // defined names / properties / validations holding a value
  | 'keys_renamed' // JSON keys made unique after redaction
  | 'text_may_reflow' // placeholders are longer than the values they replace
  | 'annotations_removed'
  | 'values_blacked_out' // PDF: glyphs removed and covered
  | 'pixels_blacked_out'; // Image: sensitive regions burned into opaque black pixels + EXIF stripped

/** Why no native copy is offered. The original stays quarantined either way. */
export type CopyLimit =
  | 'images'
  | 'embedded'
  | 'macros'
  | 'signed'
  | 'encrypted'
  | 'external_data' // external links, connections, queries, pivot caches, data models
  | 'fonts' // PDF text whose glyphs cannot be mapped reliably
  | 'unsupported'
  | 'unverified'
  | 'too_large'
  | 'timeout'
  // The isolated sanitizer (isolate.ts) could not produce a verified copy:
  | 'context_invalidated' // Boundry was reloaded or updated; this page must be refreshed
  | 'init' // the offscreen document did not start or answer
  | 'messaging' // the request or its reply was lost (e.g. the document closed mid-job)
  | 'processing' // the worker crashed or threw
  | 'cancelled'; // the attempt was abandoned

export class CopyError extends Error {
  constructor(readonly limit: CopyLimit) {
    super(limit);
  }
}
export const refuse = (limit: CopyLimit): never => {
  throw new CopyError(limit);
};

export interface FormatInfo {
  mime: string;
  ext: string;
  fidelity: Fidelity;
}
export const FORMATS: Record<CopyFormat, FormatInfo> = {
  docx: {
    mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    ext: '.docx',
    fidelity: 'layout',
  },
  xlsx: {
    mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    ext: '.xlsx',
    fidelity: 'structure',
  },
  pptx: {
    mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    ext: '.pptx',
    fidelity: 'layout',
  },
  pdf: { mime: 'application/pdf', ext: '.pdf', fidelity: 'layout' },
  csv: { mime: 'text/csv', ext: '.csv', fidelity: 'structure' },
  json: { mime: 'application/json', ext: '.json', fidelity: 'structure' },
  jsonl: { mime: 'application/jsonl', ext: '.jsonl', fidelity: 'structure' },
  text: { mime: 'text/plain', ext: '.txt', fidelity: 'structure' },
  image: { mime: 'image/png', ext: '.png', fidelity: 'layout' },
};

/** Output of a transformer, before verification. */
export interface Built {
  bytes: Uint8Array;
  changes: CopyChange[];
  /** Every value that was replaced; the independent check proves none remains. */
  values: string[];
}

/** A verified copy, ready for delivery. */
export interface NativeCopy {
  file: File;
  format: CopyFormat;
  fidelity: Fidelity;
  changes: CopyChange[];
}

/** Output larger than this (relative to the input) is refused: no runaway generation. */
export const maxOutputBytes = (inputBytes: number) =>
  Math.max(2 * inputBytes, inputBytes + 2_000_000);

/** Values worth checking for (shorter ones occur by chance). Whitespace and case ignored. */
export const needles = (values: Iterable<string>) => [
  ...new Set(
    [...values].map((v) => v.replace(/\s+/g, '').toLowerCase()).filter((v) => v.length >= 4),
  ),
];
