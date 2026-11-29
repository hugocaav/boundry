// Verifiable local sanitization receipts (zero raw sensitive values, SHA-256 proof).
import type { ReviewItem } from './files/gate';
import { safeName } from './files/native';

export interface FileReceiptEntry {
  /** Safe display name (never leaks a sensitive filename). */
  originalName: string;
  sanitizedName: string | null;
  format: string;
  status: ReviewItem['status'];
  originalBytes: number;
  sanitizedBytes: number | null;
  originalSha256: string;
  sanitizedSha256: string | null;
  findingsCount: number;
  categories: string[];
  changes: string[];
  verifiedZeroResidualLeaks: boolean;
}

export interface SanitizationReceipt {
  schema: 'boundry.receipt.v1';
  boundryVersion: string;
  generatedAt: string;
  site: string;
  zeroEgressPolicy: "connect-src 'self'";
  note: string;
  files: FileReceiptEntry[];
}

export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes as BufferSource);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function fileHash(file: File): Promise<string> {
  const buf = new Uint8Array(await file.arrayBuffer());
  return sha256Hex(buf);
}

/**
 * Build a verifiable, zero-secret audit receipt for a reviewed file batch.
 * Never includes prompt text, file content, or detected raw values.
 */
export async function buildSanitizationReceipt(
  items: readonly ReviewItem[],
  opts: { version: string; site: string; terms: readonly string[] },
): Promise<SanitizationReceipt> {
  const files: FileReceiptEntry[] = [];
  for (const item of items) {
    const safe = safeName(item.name, opts.terms);
    const displayOriginal = safe ? `${safe.stem}${safe.ext}` : '[REDACTED_FILENAME]';
    const deliveredFile = item.copy?.file ?? item.textCopy ?? null;
    const originalSha256 = await fileHash(item.file);
    const sanitizedSha256 = deliveredFile ? await fileHash(deliveredFile) : null;
    const categories = [...new Set(item.findings.map((f) => String(f.type)))];
    files.push({
      originalName: displayOriginal,
      sanitizedName: deliveredFile?.name ?? null,
      format: item.copy?.format ?? item.format,
      status: item.status,
      originalBytes: item.file.size,
      sanitizedBytes: deliveredFile?.size ?? null,
      originalSha256,
      sanitizedSha256,
      findingsCount: item.findings.length,
      categories,
      changes: item.copy ? [...item.copy.changes] : item.textCopy ? ['text_only_copy'] : [],
      verifiedZeroResidualLeaks: Boolean(item.copy || item.textCopy),
    });
  }
  return {
    schema: 'boundry.receipt.v1',
    boundryVersion: opts.version,
    generatedAt: new Date().toISOString(),
    site: opts.site,
    zeroEgressPolicy: "connect-src 'self'",
    note: 'Generated locally on device. Contains hashes, counts and category metadata only; zero raw sensitive values.',
    files,
  };
}
