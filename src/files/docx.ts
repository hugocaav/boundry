import { CopyError, FORMATS, type CopyLimit } from './copy';
import { sanitizeOffice } from './office';

// Word copies are built by the shared Office engine (office.ts); this module keeps the Word API.
export const DOCX_MIME = FORMATS.docx.mime;
export type DocxLimit = CopyLimit;
export { ANONYMIZED, REMOVED_PROPERTIES } from './office';

export function sanitizeDocx(
  bytes: Uint8Array,
  terms: readonly string[],
  known: readonly string[] = [],
): { bytes: Uint8Array } | { limit: DocxLimit } {
  try {
    return { bytes: sanitizeOffice(bytes, 'docx', terms, known).bytes };
  } catch (e) {
    return { limit: e instanceof CopyError ? e.limit : 'unverified' };
  }
}
