# Boundry 0.5.1 — File Limits & Multi-Upload Credibility Benchmark

Generated: 2026-11-29T04:47:10.693Z (v24.11.1, win32/x64)

## 1. Configured File Size & Resource Limits (`src/files/limits.ts`)

| Limit                                              | Configured Value                            | Fail-Closed Behavior                                 |
| -------------------------------------------------- | ------------------------------------------- | ---------------------------------------------------- |
| Max single file size (`maxFileBytes`)              | **25,000,000 bytes (~25 MB / 23.84 MiB)**   | Rejected before parsing as `unscannable (too_large)` |
| Max extracted text (`maxExtractedChars`)           | **5,000,000 characters (~5 MB plain text)** | Stops extraction; marked `unscannable (too_large)`   |
| Max files per attachment attempt (`maxFiles`)      | **10 files**                                | Excess files in one attempt are held/rejected        |
| Max PDF pages (`maxPdfPages`)                      | **300 pages**                               | Rejected as `unscannable (too_large)`                |
| Max ZIP / OOXML entries (`maxZipEntries`)          | **2,000 entries**                           | Rejected as `unscannable (too_large)`                |
| Max single uncompressed entry (`maxZipEntryBytes`) | **50 MB**                                   | Rejected as `unscannable (too_large)`                |
| Max total uncompressed ZIP (`maxZipTotalBytes`)    | **150 MB**                                  | Rejected as `unscannable (too_large)`                |
| Max ZIP compression ratio (`maxCompressionRatio`)  | **100x**                                    | Treated as zip bomb (`unscannable`)                  |
| Worker timeouts                                    | **30 s** inspection / **60 s** copy build   | Worker terminated; original never released           |

> **Practical max file size takeaway:** For **DOCX, XLSX, PPTX, and PDF**, Boundry accepts files up to **25 MB** (within 300 PDF pages / 5M extracted characters / 150 MB uncompressed XML). For **plain text, Markdown, CSV, and JSON**, the effective scannable ceiling is **~5 MB** because the entire file is extracted text and hits `maxExtractedChars = 5,000,000`.

### Boundary Probe Results (6/6 passed)

| Probe                        | Size (bytes) | Expected                            | Actual                      | Time (ms) | Pass |
| ---------------------------- | -----------: | ----------------------------------- | --------------------------- | --------: | :--: |
| `txt-1mb`                    |      999,977 | blocked (scanned completely)        | `blocked`                   |     124.4 | PASS |
| `txt-4.9mb-under-char-limit` |    4,899,977 | blocked (scanned completely)        | `blocked`                   |     481.4 | PASS |
| `txt-5.1mb-over-char-limit`  |    5,100,000 | unscannable (too_large)             | `unscannable` (`too_large`) |      16.5 | PASS |
| `file-25mb-plus-1`           |   25,000,001 | unscannable (too_large) immediately | `unscannable` (`too_large`) |         0 | PASS |
| `pdf-300-pages-at-limit`     |       86,161 | blocked (scanned completely)        | `blocked`                   |    4535.3 | PASS |
| `pdf-301-pages-over-limit`   |       86,438 | unscannable (too_large)             | `unscannable` (`too_large`) |       4.7 | PASS |

## 2. Multi-Upload Credibility Suite (10 Files per File Type)

Each of the **9 supported formats** was tested with **10 distinct synthetic uploads** (**90 files total**): 3 clean controls, 4 warning files (email, US phone, international phone, company term), and 3 blocked files (SSN, API token, password). Every sensitive file was then transformed into a **same-format native sanitized copy** and independently re-inspected.

- **Exact classification accuracy:** 90/90 (**100%**)
- **Precision / Recall:** **100%** precision, **100%** recall (**0%** false-positive rate)
- **Verified same-format native copies:** 63/63 (**100%**)
- **Residual sensitive leaks after sanitization:** **0** (**0%**)
- **Total processing time (all 90 files + 63 copies + re-inspections):** **1013 ms**

| Format  | Files | Exact Match | TP / TN / FP / FN | Verified Native Copies | Residual Leaks | Batch 10 Files (ms) | Median / File (ms) | Max / File (ms) |
| ------- | ----: | :---------: | :---------------: | :--------------------: | -------------: | ------------------: | -----------------: | --------------: |
| `TXT`   |    10 |    10/10    |      7/3/0/0      |          7/7           |              0 |                14.1 |                1.1 |               4 |
| `MD`    |    10 |    10/10    |      7/3/0/0      |          7/7           |              0 |                 6.4 |                0.7 |               1 |
| `CSV`   |    10 |    10/10    |      7/3/0/0      |          7/7           |              0 |                 6.8 |                0.6 |             1.4 |
| `JSON`  |    10 |    10/10    |      7/3/0/0      |          7/7           |              0 |                 8.4 |                0.8 |             1.7 |
| `JSONL` |    10 |    10/10    |      7/3/0/0      |          7/7           |              0 |                 6.9 |                0.7 |             1.2 |
| `DOCX`  |    10 |    10/10    |      7/3/0/0      |          7/7           |              0 |               103.5 |                8.7 |            24.5 |
| `XLSX`  |    10 |    10/10    |      7/3/0/0      |          7/7           |              0 |               179.3 |               17.9 |            31.6 |
| `PPTX`  |    10 |    10/10    |      7/3/0/0      |          7/7           |              0 |               279.9 |               26.6 |            45.2 |
| `PDF`   |    10 |    10/10    |      7/3/0/0      |          7/7           |              0 |               407.7 |               45.7 |            63.6 |
