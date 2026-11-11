// Every file is untrusted input. Exceeding any limit makes the file unscannable (never "clean").
export const LIMITS = {
  maxFiles: 10, // per attachment attempt
  maxFileBytes: 25_000_000, // any single file, read into memory once
  maxExtractedChars: 5_000_000, // extracted text scanned per file
  maxPdfPages: 300,
  maxZipEntries: 2_000,
  maxZipEntryBytes: 50_000_000, // declared uncompressed size of one entry
  maxZipTotalBytes: 150_000_000, // declared uncompressed size of all inspected entries
  maxCompressionRatio: 100, // larger ratios on big entries are treated as zip bombs
  timeoutMs: 30_000, // whole inspection of one file
} as const;

/** Per-file inspection budget: a deadline, a running extracted-size count and a cancel hook. */
export interface Budget {
  deadline: number;
  cancelled: boolean;
  chars: number;
  abort?: () => void;
}
export const newBudget = (timeoutMs: number = LIMITS.timeoutMs): Budget => ({
  deadline: Date.now() + timeoutMs,
  cancelled: false,
  chars: 0,
});
export const expired = (b: Budget) => b.cancelled || Date.now() > b.deadline;
export const pause = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
