import type { SensitiveFinding } from '../core/types';

export type FileReason =
  | 'unsupported_type' // binary or unknown format
  | 'image' // images need OCR, which is not implemented
  | 'encrypted' // password-protected PDF or OOXML
  | 'legacy_office' // .doc/.xls/.ppt (CFB container)
  | 'rtf'
  | 'archive' // zip that is not a Word/Excel/PowerPoint document
  | 'too_large'
  | 'too_many'
  | 'no_text' // e.g. a scanned PDF without a text layer
  | 'malformed'
  | 'timeout'
  | 'error'
  // Partial inspection: text was read, but part of the original could not be.
  | 'preview' // only a thumbnail picture and/or printer settings (copies drop them)
  | 'images'
  | 'embedded'
  | 'macros'
  | 'unreadable' // text that could not be decoded (e.g. PDF fonts without Unicode maps)
  | 'revisions' // PDF incremental updates: earlier versions of the text remain in the file
  | 'hidden_injection'; // concealed white/tiny/vanished text carrying prompt-injection instructions

/** Output of a format extractor. No text means the file could not be inspected at all. */
export interface Extraction {
  format?: string;
  text?: string;
  /**
   * Content scanned but not part of the readable rendition (attributes, XMP, hidden parts). Its
   * findings count toward the decision; it is never copied into a sanitized file.
   */
  extra?: string;
  /** True only when every byte of the original that the site could read was inspected. */
  complete?: boolean;
  reason?: FileReason;
  /** Package parts that were not inspected (a copy may still drop them safely). */
  uninspected?: string[];
}

/** Where a finding was seen: readable text, line-rejoined text, hidden content or the file name. */
export type FileFinding = SensitiveFinding & { origin: 'text' | 'joined' | 'hidden' | 'name' };

export type FileStatus = 'clean' | 'warning' | 'blocked' | 'unscannable' | 'error';

export interface FileInspection {
  name: string;
  /** In-memory copy of exactly the bytes that were inspected; only this is ever delivered. */
  file: File;
  format: string;
  status: FileStatus;
  /** False when images/embedded objects/etc. could not be inspected: the original is never delivered. */
  scanComplete: boolean;
  /**
   * Findings from every pass, for the decision and for display. `origin` says where each was
   * found; offsets are relative to that source only and are never used to edit the body text.
   */
  findings: FileFinding[];
  reason?: FileReason;
  /** Extracted text (sanitized copies are built from it). Absent when nothing could be read. */
  text?: string;
  /** Parts of the original that were not inspected (see Extraction.uninspected). */
  uninspected?: string[];
}
