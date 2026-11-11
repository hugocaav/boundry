# File protection (Boundry 0.4.4)

## 1. The problem that was fixed

Up to 0.3.3, only text files were inspected. Any batch containing a PDF, DOCX, image or other binary file was **passed straight to the page**, and Boundry only blocked the later Send. Sites such as ChatGPT upload a file the moment it is selected, so the file had already left. Measured with a modeled upload-on-select page (`docs/results/file-security-evidence.json`):

| Build | Uploads received after selecting `customer-report.pdf` and `screenshot.png`                                |
| ----- | ---------------------------------------------------------------------------------------------------------- |
| 0.3.3 | `customer-report.pdf` (850 bytes, **contains the SSN**) and `screenshot.png`; the page's handlers saw both |
| 0.4.0 | nothing; the page's handlers saw nothing                                                                   |

## 2. Security boundary

**Invariant.** Through the intercepted pathways (file picker, drag-and-drop, clipboard file paste), no original file that is blocked, unscannable or awaiting approval reaches the page's upload handlers or the network.

How it is enforced (`src/files/gate.ts`):

1. **Quarantine before the page.** The content script registers capture listeners on `window` at `document_start`, before any page script. For `input`/`change` on `<input type=file>`, `drop` and `paste` events carrying files, Boundry calls `preventDefault()` + `stopImmediatePropagation()`, copies the `File` list, and **clears the input immediately** (`input.value = ''`). The original is never left readable in the input while it is inspected. The `change` that follows a quarantined `input` is also stopped.
2. **Inspect a byte snapshot.** Each file is read once into memory. Delivery uses a new `File` built from exactly those bytes, so a file changed on disk after inspection cannot be swapped in (no time-of-check/time-of-use gap).
3. **Deliver only approved bytes.** Approved files are re-delivered by re-dispatching the same kind of event (input `files` set from a `DataTransfer`, then `input`+`change`; or a new `drop`/`paste` with a `DataTransfer`). Boundry marks its own replays so they are not re-inspected. Delivered sets are only: clean and completely inspected originals; review-only originals the user approved ("Attach anyway"); or verified sanitized copies.
4. **Bound to the attempt.** Delivery happens only if the attempt is still current: same URL, target element still connected, protection still on, no newer attempt. Navigation, cancel, settings change, extension teardown or closing the dialog deliver nothing. A second attempt during a review is refused ("Finish the current file review first").
5. **Fail closed.** Unknown types, images, archives, encrypted/legacy Office files, malformed or oversized files, parser errors and timeouts are **unscannable** and never delivered. A failed sanitized copy is never replaced by the original.

**Residual risks (not covered; never advertised as covered):**

- Uploads that do not go through these DOM events: the File System Access API (`showOpenFilePicker`), cloud-drive pickers (Google Drive/OneDrive integrations), native apps, direct API calls, or file inputs inside cross-origin iframes the content script does not run in.
- A page script that registered capture listeners before `document_start` (not possible for normal page scripts) or that reads files through other privileged channels.
- After the extension is updated or reloaded, already-open tabs lose protection until they are reloaded (the badge disappears).
- When protection is switched off, files pass through unchanged (by design).
- Attachments that appear without passing through the gate (e.g. a cloud picker) have already reached the site. Boundry then blocks the recognized Send path and explains why (section "Attachment approval"), but it cannot recall the file.
- While a delivery's indicators are still appearing (until their count has been stable for 1.5 s), an attachment added through another channel in that same moment would be attributed to the delivery.
- A timeout cancels inspection between steps (per PDF page, per zip entry). One synchronous step (inflating a single entry of up to 50 MB, one pdf.js call) cannot be interrupted from the page thread; it is bounded by the size limits. A hard kill needs parsing in a worker inside an offscreen document (roadmap).

## 3. Architecture

```
src/files/
  limits.ts     resource limits (file size, extracted text, PDF pages, zip entries/sizes/ratio, time)
  identify.ts   type from bytes: PDF, ZIP, CFB (legacy/encrypted Office), images, RTF, strict UTF-8/16 text
  pdf.ts        pdf.js 6.4.299 in-process (no worker file, no network, eval disabled by default in v6)
  ooxml.ts      fflate 0.8.3 unzip with pre-inflate limits; DOCX/XLSX/PPTX text extraction
  inspect.ts    FileInspection (status + scanComplete + findings), sanitized copy + verification
  gate.ts       quarantine, attempt state, review actions, delivery
  types.ts      FileInspection, FileReason, Extraction
src/protection.ts  wires the gate to dialogs, notices and activity counts
src/ui/dialog.ts   per-file lines, "Attach sanitized copy", file-specific titles (EN/ES)
```

Detection is the existing engine (`assessFile` over windows of 100,000 characters with overlap), with the same policy table: SSN, token, password, private key and card **BLOCK**; email, phone and company terms **WARN**. One addition: `credential`, `secret`, `credencial` and `secreto` are now recognised as labels for assigned secrets. Without them, the required demo value `Test Credential: BOUNDRY_TEST_TOKEN_DEMO123456` was not detected.

### Attachment lifecycle

```
event with files ─► QUARANTINED (event stopped, input cleared)
   └─► read bytes ─► IDENTIFY (magic bytes) ─► EXTRACT ─► SCAN ─► DECISION
         clean + complete ───────────────► deliver in-memory original ─► "File scanned. No sensitive information detected."
         review-only + complete ─────────► dialog: Cancel · Attach sanitized copy · Attach anyway
         BLOCK finding / partial inspection ► dialog: Cancel · Attach sanitized copy
         unscannable / error ─────────────► dialog: Cancel (original never delivered)
   (navigation, cancel, newer attempt, settings change, teardown ─► nothing delivered)
```

`scanComplete` is false when anything the site could read was not inspected: PDF pages that paint images (scans, logos), PDF file attachments, XFA forms, OOXML media, embedded objects and macros. Such originals are **never** delivered, even with no findings. Only a sanitized text copy can be attached.

### Extraction

- **PDF:** every page via `getTextContent` (line breaks kept), plus annotation contents, form-field values, link URLs and document properties. Image operators mark the page as uninspectable. A document with no readable text is unscannable (`no_text`); encrypted (`PasswordException`) and malformed files are unscannable. Limits are 300 pages and 25 MB, and the page is given back to the browser between pages. A second scan of a variant with line breaks rejoined catches values split across PDF lines.
- **DOCX/XLSX/PPTX:** the zip central directory is checked **before** inflating: at most 2,000 entries, 50 MB per entry, 150 MB total, and compression ratio ≤ 100 for entries over 1 MB. Path traversal is rejected. Every `.xml` part is scanned (body, headers, footers, footnotes, endnotes, comments, glossary, custom XML, slides, notes, sheets, shared strings, document properties), plus external hyperlink targets from `.rels` parts. Runs are concatenated, so values split across formatting runs are found. Paragraph, table-row and cell boundaries are kept. Tracked deletions (`w:delText`) and field codes are scanned. Excel numeric cells (`<v>`) are scanned. Non-XML entries (media, embedded objects, `vbaProject.bin`) mark the file as partial. Macros are never executed (nothing is executed).
- **Hidden content (0.4.2, from an automated security review):** besides the readable rendition, every inspected OOXML part is scanned in full: all character data, CDATA, XML comments and **every attribute value** (image alt text, field instructions, elements outside the known text tags, relationship targets in any attribute order or quote style). For PDF, all Info keys (including custom properties), the XMP packet, outline titles, every form field (including multi-value and widget-less fields) and document scripts are scanned. PDFs with JavaScript or earlier revisions (incremental updates beyond a single or linearized save) are marked partial, so the original is never delivered. These extra findings count toward the decision but are never copied into a sanitized file. The regression tests in `tests/unit/files.test.ts` ("hidden content") fail on 0.4.1.
- **Fail-closed parsing (0.4.3, second automated review):** a PDF is partial whenever a metadata/outline/field/script call fails, a value collection hits its depth or count cap, or a metadata stream cannot be read. pdf.js returns an empty string for metadata it cannot parse, so uncompressed metadata streams are also scanned straight from the bytes. Revisions are detected from the cross-reference structure (more than one `startxref`/`%%EOF`, or any `/Prev`); the linearized exception applies only while its `/L` equals the real file length, so an appended update cannot reuse it. OOXML scanning also covers processing-instruction and declaration content, reads tags quote-aware (a `>` inside a value does not end the tag), and treats any part with a DTD/entity declaration as partial.
- **Text:** strict UTF-8 (optional BOM) or UTF-16 with BOM. NUL bytes or invalid UTF-8 mean binary, which is unscannable.

### Attachment approval (0.4.4)

A delivery by the gate approves the attachment indicators it produces, for that composer, route and settings revision. Indicators already present and not covered by an approval stay unapproved. The approved count follows the indicators until they have been stable for 1.5 s, then it is fixed and can only go down (removals). Send is allowed with attachments only while every indicator is covered. An indicator added without a delivery, a removed-and-replaced attachment, navigation, a different composer or a settings change all remove the approval: the recognized Send path is blocked with "An attachment here was not checked by Boundry…" until the attachments are removed and attached again from the device.

### Encodings, names and merged findings (0.4.4)

- OOXML parts are decoded as UTF-8 (optional BOM) or UTF-16 LE/BE (BOM or recognisable start). Invalid bytes, an encoding declaration that disagrees with the bytes, or any other encoding make that part unreadable and the file partial: the original is never delivered. Two zip entries with the same name are rejected as malformed.
- The file name is scanned with the same policy as the content, in the first decision. When the name is the only finding and the file was completely inspected, the copy offered is the **same bytes under a redacted name**; otherwise the rebuilt copy also gets a safe name.
- Findings from the readable text, its line-rejoined variant, hidden content and the file name are all kept, each tagged with its origin. A value already found in the readable text is not counted again by another pass. Origins are never used as offsets into the body text.

### Sanitized copies (`sanitizedCopy`)

Built **only from the inspected text**, never from original bytes. Text files keep their format (`people.boundry-redacted.csv`). Documents become Markdown (`customer-report.boundry-redacted.md`) with a header stating that layout, images and embedded objects were removed. The copy is rejected (and the original is not delivered either) unless:

1. a full re-scan of the output finds **zero** findings, including the line-rejoined variant;
2. none of the original detected values appears anywhere in the output;
3. a sensitive file name is itself redacted.

## 4. File support matrix

Legend: VERIFIED = automated tests on the real built extension (modeled pages) and/or unit tests with real parsers; PARTIAL = works with stated gaps; UNSUPPORTED = deliberately blocked; UNTESTED = no evidence.

| Format                                                                     | Detection (by bytes)                 | Content extraction                                                                                          | Sensitive scan       | Sanitized output                | Secure delivery (modeled sites)                            | Blocked when unsupported | Live providers |
| -------------------------------------------------------------------------- | ------------------------------------ | ----------------------------------------------------------------------------------------------------------- | -------------------- | ------------------------------- | ---------------------------------------------------------- | ------------------------ | -------------- |
| PDF (text layer)                                                           | VERIFIED                             | VERIFIED (text, annotations, form values, links, properties)                                                | VERIFIED             | VERIFIED (.md)                  | VERIFIED                                                   | —                        | UNTESTED       |
| PDF with images                                                            | VERIFIED                             | PARTIAL (images not OCR'd → original never delivered)                                                       | VERIFIED (text only) | VERIFIED (.md)                  | VERIFIED                                                   | VERIFIED (original)      | UNTESTED       |
| PDF scanned / image-only                                                   | VERIFIED                             | UNSUPPORTED (no OCR)                                                                                        | —                    | —                               | —                                                          | VERIFIED                 | UNTESTED       |
| PDF encrypted / malformed                                                  | VERIFIED                             | UNSUPPORTED                                                                                                 | —                    | —                               | —                                                          | VERIFIED                 | UNTESTED       |
| PDF with embedded files                                                    | VERIFIED                             | PARTIAL (attachments not opened)                                                                            | VERIFIED (text)      | VERIFIED                        | VERIFIED                                                   | VERIFIED (original)      | UNTESTED       |
| DOCX                                                                       | VERIFIED                             | VERIFIED (all XML parts, split runs, tables, headers/footers, comments, tracked changes, properties, links) | VERIFIED             | VERIFIED (.md)                  | VERIFIED                                                   | —                        | UNTESTED       |
| DOCX with images/objects/macros                                            | VERIFIED                             | PARTIAL (non-XML parts not inspected)                                                                       | VERIFIED (text)      | VERIFIED                        | VERIFIED                                                   | VERIFIED (original)      | UNTESTED       |
| XLSX                                                                       | VERIFIED                             | VERIFIED (shared strings, numeric cells, all parts)                                                         | VERIFIED             | PARTIAL (unit-tested only, .md) | PARTIAL (path shared with DOCX, no dedicated browser test) | —                        | UNTESTED       |
| PPTX                                                                       | VERIFIED                             | VERIFIED (slides, notes, comments)                                                                          | VERIFIED             | PARTIAL (unit-tested only)      | PARTIAL                                                    | —                        | UNTESTED       |
| Encrypted OOXML, .doc/.xls/.ppt                                            | VERIFIED                             | UNSUPPORTED                                                                                                 | —                    | —                               | —                                                          | VERIFIED                 | UNTESTED       |
| TXT, CSV/TSV, JSON/JSONL, Markdown, XML, YAML, LOG, ENV, HTML, source code | VERIFIED (by content, not extension) | VERIFIED                                                                                                    | VERIFIED             | VERIFIED (same format)          | VERIFIED                                                   | —                        | UNTESTED       |
| RTF                                                                        | VERIFIED                             | UNSUPPORTED                                                                                                 | —                    | —                               | —                                                          | VERIFIED (unit)          | UNTESTED       |
| Images (PNG, JPEG, GIF, WEBP, BMP, TIFF)                                   | VERIFIED                             | UNSUPPORTED (no OCR)                                                                                        | —                    | —                               | —                                                          | VERIFIED                 | UNTESTED       |
| ZIP and other archives                                                     | VERIFIED                             | UNSUPPORTED (blocked, not unpacked)                                                                         | —                    | —                               | —                                                          | VERIFIED (unit)          | UNTESTED       |
| Zip bombs, path traversal, >2,000 entries                                  | VERIFIED                             | rejected before inflating                                                                                   | —                    | —                               | —                                                          | VERIFIED (unit)          | —              |
| Executables, video, unknown binary                                         | VERIFIED (as binary)                 | UNSUPPORTED                                                                                                 | —                    | —                               | —                                                          | VERIFIED                 | UNTESTED       |

Pathways (modeled pages, real extension): file picker **VERIFIED**, drag-and-drop **VERIFIED**, clipboard file paste **VERIFIED**, multiple files **VERIFIED**, cancel **VERIFIED**, repeated attempt during review **VERIFIED** (refused), navigation during inspection **VERIFIED** (nothing delivered), misleading extension **VERIFIED**. File System Access API and cloud pickers **UNSUPPORTED** (see residual risks).

## 5. Test results

`npm run verify`: **440 unit/integration tests passed, 88 browser tests passed, 0 failed, 0 skipped, 0 flaky** (0.4.4, 2026-11-11) (`docs/results/tests.json`). Real-provider file tests: **none run** (UNTESTED). Key evidence:

- `tests/unit/files.test.ts` (65 tests): identification, MIME/extension spoofing, real pdf.js parsing of hand-built PDFs (multi-page, images, image-only, annotations, metadata, embedded files, encrypted, malformed, line-split values), DOCX/XLSX/PPTX extraction (split runs, tables, tracked deletions, headers/footers/comments, hyperlinks, properties, media, macros, Unicode), zip bombs, path traversal, entry limits, malformed zips, encrypted/legacy Office, oversize, images, UTF-16, empty/whitespace, 5,000 findings, sanitized-copy verification and naming, in-memory snapshot.
- `tests/e2e/files.spec.ts` (13 tests): upload-on-select model, asserting **both** the page-handler boundary and the captured request bodies. Covers PDF, DOCX by drop, image by picker and paste, clean PDF (exact bytes), "Attach anyway", multiple files, cancel and refusal of a second attempt, navigation during inspection, disguised PDF, and the three demo scenarios against the real demo receiver.
- The core exfiltration tests fail on 0.3.3 (verified by running them against the previous code).

## 6. Performance (measured, not estimated)

`docs/results/file-benchmarks.json` (Node, `npm run bench:files`) and `docs/results/file-security-evidence.json` (browser):

| Case                                | File size       | Node median     | Browser (select → dialog) |
| ----------------------------------- | --------------- | --------------- | ------------------------- |
| PDF 1 page                          | 850 B           | 4 ms            | 62 ms                     |
| PDF 50 pages                        | 137 KB          | 377 ms          | 324 ms                    |
| PDF 300 pages (limit)               | 830 KB          | 2.2 s           | 1.9 s                     |
| DOCX 20 / 2,000 / 20,000 paragraphs | 1.4 / 7 / 58 KB | 1 / 14 / 148 ms | 187 ms (20,000)           |
| Malformed PDF                       | 15 B            | 0.2 ms          | —                         |
| 10 PDFs × 5 pages                   | —               | 323 ms total    | —                         |

Responsiveness: the longest gap between animation frames during inspection was 29 ms (50 pages) and 79 ms (300 pages). Cost: pdf.js grows the content script to **1.79 MB**, loaded on supported AI pages. Moving parsing into an extension-origin worker or iframe is a follow-up.

## 7. Demo (UTEP Cybersecurity Clinic)

```bash
npm ci
npm run build
npm run demo:files
npm run demo
```

1. `npm run build`, then Edge → `edge://extensions` → **Reload** Boundry (version **0.4.4**).
2. `npm run demo:files` (writes the synthetic files to `docs/test-files/`), then `npm run demo` → open http://127.0.0.1:4173 and confirm the badge reads **Boundry active**.
3. **Demo 1 – sensitive PDF:** "Attach files" → `customer-report.pdf`. Dialog: _ATTACHMENT BLOCKED · 3 sensitive findings: Email addresses, Social Security number, Tokens & API keys · The original file was not attached._ Point at "Files that reached the receiver": **No files received**. Click **Attach sanitized copy**. The receiver shows `customer-report.boundry-redacted.md · … · no demo secrets`.
4. **Demo 2 – Word:** `internal-report.docx` (token and SSN split across formatting runs). Same flow, ending with `internal-report.boundry-redacted.md · no demo secrets`.
5. **Demo 3 – unreadable:** select `scanned-contract.pdf` and `screenshot.png` together. Dialog: _File could not be safely inspected_ with one reason per file. **Cancel**. The receiver still shows nothing new.
6. Control: `meeting-notes.pdf` attaches immediately with "File scanned. No sensitive information detected."
7. Optional: open DevTools → Network to show that no request was made for the blocked originals.

**Contingency.** If a live AI site changes its layout or blocks automation, run the same files on the demo page, which is the controlled evidence. If the badge says _Boundry unavailable_, reload the tab. If nothing happens on file selection, check that the extension was reloaded (version 0.4.0) and the tab reopened. Never present a live site as protected without the badge.

## 8. Release summary for 0.4.0 (historical)

- **Changed:** universal attachment quarantine; PDF/DOCX/XLSX/PPTX extraction; byte-level type identification; resource limits; verified sanitized copies; per-file review dialog (EN/ES); upload receiver in the demo page; synthetic demo files; credential/secret labels in detection; version 0.4.0. Two runtime dependencies were added: `pdfjs-dist@6.4.299` (Apache-2.0) and `fflate@0.8.3` (MIT). Runtime `npm audit --omit=dev` reports 0 vulnerabilities. The full `npm audit` reports a moderate `minimatch` advisory in the ESLint development toolchain, which is not shipped; the CI job runs the full audit and will flag it.
- **Tested:** 390 unit/integration + 74 browser tests pass after a clean `npm ci`; invariant verified at the page-handler and network boundaries on modeled sites and on the demo page; performance measured (section 6).
- **Remaining risk:** residual pathways (section 2); live providers UNTESTED for files; no OCR, so images and scans are blocked rather than inspected. PDF text that pdf.js cannot decode (U+FFFD or private-use glyphs) marks the file as partial, so the original is never delivered. A font whose mapping produces _wrong but valid_ characters cannot be recognized, and such a PDF would look clean. A bare "key:" label is not treated as a credential label.
- **Readiness:** the three demo scenarios pass end to end on the controlled demo page with the real extension and real upload receiver (`tests/e2e/files.spec.ts`, "demo page" tests). Live-provider file behaviour is unverified, so present file protection on the demo page.
