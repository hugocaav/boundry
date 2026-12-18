# File Protection

Boundry quarantines every file chosen via a file picker, dragged and dropped, or pasted from the clipboard **before** the AI chat site's own scripts or upload handlers can read it.

## Security Boundary

1. **Quarantine before the page** (`src/files/gate.ts`): Capture-phase listeners registered at `document_start` stop `input`/`change`, `drop`, and file `paste` events, snapshot file bytes in memory, and immediately clear `<input type="file">`.
2. **Isolated inspection**: Bytes are sent to a terminable Web Worker inside an offscreen document (`entrypoints/sanitizer.ts`).
3. **Byte-level typing** (`src/files/identify.ts`): File types are identified from magic bytes and structure, never trusted from file extensions or MIME labels.
4. **Verified delivery**: Only clean originals, user-approved review-only originals, verified sanitized copies, or explicitly chosen text-only copies are re-delivered to the page.
5. **Fail closed**: Unreadable, encrypted, oversized, malformed, or timed-out files are rejected and never passed through as safe.

## Supported Formats

| Format                                          | Inspection                                                              | Same-Format Sanitized Copy                                                         |
| ----------------------------------------------- | ----------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| **DOCX** (Word)                                 | Strict ZIP + XML/OPC parsing, split-run text, headers/footers, metadata | New `.docx` preserving layout, tables, and headings; uninspectable images stripped |
| **XLSX** (Excel)                                | Strict ZIP + XML/OPC parsing, shared strings, inline cells, formulas    | New `.xlsx` preserving workbook/sheet structure; cached formula results cleared    |
| **PPTX** (PowerPoint)                           | Strict ZIP + XML/OPC parsing, slide text, speaker notes, metadata       | New `.pptx` preserving slide layout; uninspectable images stripped                 |
| **PDF**                                         | `pdfjs-dist` text extraction across pages + metadata                    | Layout-preserving `.pdf` (supported font subset) with values removed & blacked out |
| **CSV / TSV**                                   | Full text & structured cell inspection                                  | Same-format `.csv`/`.tsv` with sensitive values replaced                           |
| **JSON / JSONL**                                | Full text & structured value inspection                                 | Valid `.json`/`.jsonl` with sensitive values replaced                              |
| **TXT / Markdown**                              | Full text inspection                                                    | Same-format `.txt`/`.md` with sensitive values replaced                            |
| **PNG / JPEG**                                  | Metadata scan (`tEXt`/`iTXt`/`zTXt`, `EXIF`/`XMP`/`COM`) + offline OCR  | New `.png`/`.jpg` with opaque black boxes burned over detected text regions        |
| **Archives, encrypted, legacy Office, unknown** | Rejected fail-closed as unscannable                                     | Not delivered                                                                      |

When a same-format sanitized copy cannot be generated (for example, a PDF using unsupported fonts or an OOXML file with embedded objects), Boundry offers a clearly labelled **text-only copy** (`.md`) as a separate choice.

## Offline Image OCR & Pixel Redaction

- Uses bundled `tesseract.js` WASM and English language data (`public/ocr/`) with **zero network calls**.
- Automatically upscales small-font screenshots (2x–3x) and detects/inverts dark-mode images (such as terminals or dark UIs) to improve OCR accuracy.
- Draws opaque black redaction boxes over detected bounding boxes via Canvas (`src/files/image-redact.ts`) and strips image metadata.

## Hidden-Text Prompt Injection Defense

`src/files/injection.ts` inspects OOXML documents for concealed text commonly used in indirect prompt-injection attacks, including:

- White-on-white or near-invisible font colors
- Microscopic font sizes
- Hidden/vanished XML text runs (`w:vanish`)

## Independent Verification & Receipts

Boundry checks sanitized output against its detection rules. OCR and pattern matching can miss sensitive content. Review the copy before sharing. Exported receipts use numbered file labels and include site, time, file sizes, categories and SHA-256 hashes. The verification flag records successful copy generation under the active checks and cannot certify that a document contains no sensitive information.

## Fail-Closed Limits (`src/files/limits.ts`)

| Limit                              | Default Value           | Behavior When Exceeded                       |
| ---------------------------------- | ----------------------- | -------------------------------------------- |
| Max single file size               | 25 MB                   | Rejected immediately as `unscannable`        |
| Max extracted text                 | 5,000,000 chars (~5 MB) | Stops extraction; marked `unscannable`       |
| Max files per upload attempt       | 10 files                | Batch rejected before the site sees any file |
| Max PDF pages                      | 300 pages               | Rejected as `unscannable`                    |
| Max ZIP entries                    | 2,000 entries           | Rejected as `unscannable`                    |
| Max uncompressed ZIP entry / total | 50 MB / 150 MB          | Rejected as `unscannable`                    |
| Max ZIP compression ratio          | 100x                    | Rejected as potential zip bomb               |
| Worker timeout (inspect / copy)    | 30 s / 60 s             | Worker terminated; original never delivered  |
