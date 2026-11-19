# File protection (Boundry 0.5.0)

## 1. The problem that was fixed

Up to 0.3.3, only text files were inspected. Any batch containing a PDF, DOCX, image or other binary file was **passed straight to the page**, and Boundry only blocked the later Send. Sites such as ChatGPT upload a file the moment it is selected, so the file had already left. Measured with a modeled upload-on-select page (`docs/results/file-security-evidence.json`):

| Build | Uploads received after selecting `customer-report.pdf` and `screenshot.png`                                |
| ----- | ---------------------------------------------------------------------------------------------------------- |
| 0.3.3 | `customer-report.pdf` (850 bytes, **contains the SSN**) and `screenshot.png`; the page's handlers saw both |
| 0.4.0 | nothing; the page's handlers saw nothing                                                                   |

## 2. Security boundary

**Invariant.** Through the intercepted pathways (file picker, drag-and-drop, clipboard file paste), no original file that is blocked, unscannable or awaiting approval reaches the page's upload handlers or the network.

How it is enforced (`src/files/gate.ts`):

1. **Quarantine before the page.** The content script registers capture listeners on `window` at `document_start`, before any page script. For `input`/`change` on `<input type=file>`, `drop` and `paste` events carrying files, Boundry calls `preventDefault()` + `stopImmediatePropagation()`, copies the `File` list, and **clears the input immediately** (`input.value = ''`). The `change` that follows a quarantined `input` is also stopped.
2. **Inspect a byte snapshot.** Each file is read once into memory. Delivery uses a new `File` built from exactly those bytes, and every copy is built from those same bytes (no time-of-check/time-of-use gap). The original is never modified.
3. **Deliver only approved bytes.** Approved files are re-delivered by re-dispatching the same kind of event. Delivered sets are only: clean and completely inspected originals; review-only originals the user approved ("Attach anyway"); verified same-format copies; and, only through their own explicitly labelled action, text-only copies.
4. **Bound to the attempt.** Delivery happens only if the attempt is still current: same URL, target still connected, protection still on, no newer attempt. Navigation, cancel, settings change, teardown or closing the dialog deliver nothing, and cancel the attempt's isolated copy jobs (their worker is terminated).
5. **Fail closed.** Unknown types, images, archives, encrypted/legacy Office files, malformed or oversized files, parser errors and timeouts are **unscannable** and never delivered. A copy that cannot be built or verified is never replaced by the original.

**Residual risks (not covered; never advertised as covered):**

- Uploads that do not go through these DOM events: the File System Access API (`showOpenFilePicker`), cloud-drive pickers, native apps, direct API calls, or file inputs inside cross-origin iframes the content script does not run in.
- A page script that registered capture listeners before `document_start` (not possible for normal page scripts).
- After the extension is updated or reloaded, already-open tabs lose protection until they are reloaded (the badge disappears).
- When protection is switched off, files pass through unchanged (by design).
- Attachments that appear without passing through the gate (e.g. a cloud picker) have already reached the site. Boundry blocks the recognized Send path and explains why (section "Attachment approval"), but it cannot recall the file.
- A file added through another channel **with exactly the same name** as a delivered file, in an _earlier_ DOM update than the delivery's own indicator, takes the delivered file's slot. (0.5.1: when both arrive in the same update the slot is spent and Send stays blocked.) Indicators are identified by name; a site that shows truncated or no names gets every Send with attachments blocked (identity cannot be established).
- **Inspection** of the original runs in the same terminable worker as copies (0.5.1, 30 s from receipt). Only when the sanitizer cannot be started at all (extension reloaded under the tab, offscreen document cannot be created) is the file inspected on the page, with the same decision but only soft time bounds; a run past the deadline is unscannable. Once a job was handed to the worker, a lost reply, timeout, crash or cancellation leaves the file withheld.

## 3. Architecture

```
src/files/
  limits.ts     resource limits (file size, extracted text, PDF pages, zip entries/sizes/ratio, time)
  identify.ts   type from bytes: PDF, ZIP, CFB (legacy/encrypted Office), images, RTF, strict UTF-8/16 text
  zip.ts        strict ZIP reader: central directory only, actual inflated sizes counted, CRC checked
  xml.ts        lossless XML tokenizer and well-formedness check (names, attributes, entities, namespaces)
  opc.ts        Office package model: content types, relationships, targets, strict reading and writing
  pdf.ts        pdf.js 6.4.299 in-process inspection (no worker file, no network)
  ooxml.ts      DOCX/XLSX/PPTX text extraction for inspection
  inspect.ts    FileInspection; text formats told apart by content (CSV, JSON, JSON Lines, text)
  copy.ts       the shared copy contract: formats, MIME types, fidelity, changes, limits
  textmap.ts    logical text over many pieces (runs, cells, glyphs) and the edits findings imply
  office.ts     same-format DOCX/XLSX/PPTX copies (policies per format)
  structured.ts same-format CSV/JSON/JSON Lines/text copies
  pdf-text.ts   PDF content streams, fonts and glyph positions (the supported subset)
  pdf-copy.ts   layout-preserving PDF redaction (@cantoo/pdf-lib 2.11.1, MIT)
  native.ts     build → independent check → complete re-inspection of the exact output bytes
  isolate.ts    runs native.ts in the offscreen document's worker; timeout and cancellation
  gate.ts       quarantine, attempt state, review actions, delivery
entrypoints/offscreen/  offscreen document hosting one terminable Worker per copy job
entrypoints/sanitizer.ts  the worker: inspect snapshot, build copy, verify
src/protection.ts  dialogs, notices, activity counts, attachment approval by identity
```

Detection is unchanged in policy: SSN, token, password, private key and card **BLOCK**; email, phone and company terms **WARN**.

### Attachment lifecycle

```
event with files ─► QUARANTINED (event stopped, input cleared)
   └─► read bytes ─► IDENTIFY (magic bytes, content validation) ─► EXTRACT ─► SCAN ─► DECISION
         clean + complete ───────────────► deliver in-memory original
         otherwise ──────────────────────► same-format copy (isolated worker) ─► verified, or a stated limit
                                            └─► no copy: text-only rendition (offered separately)
         dialog, one line per file: what attaches (format, layout/structure kept, changes) or why not
           Cancel · Attach sanitized copy (clean originals + same-format copies; others left out)
                  · Attach text-only copy / Attach, using text-only copies where needed
                  · Attach anyway (only if every finding is review-level and inspection complete)
   (navigation, cancel, newer attempt, settings change, teardown ─► nothing delivered)
```

`scanComplete` is false when anything the site could read was not inspected (PDF images, attachments or scripts, OOXML media, embedded objects, macros, printer settings, thumbnails, ill-formed XML). Such originals are **never** delivered. A same-format copy may still be possible when what was not inspected is removed from it (section 4); the copy's own re-inspection must then be complete. The two are kept apart: an original stays "partly inspected" even when its copy is verified complete.

### Extraction (inspection of the original)

- **PDF:** every page via `getTextContent`, annotation contents, form values, link URLs, outline titles; document properties, the XMP packet, every form field and scripts as hidden content. Image operators make the page partial. Revisions (incremental updates) make the file partial.
- **DOCX/XLSX/PPTX:** read through the strict ZIP reader: at most 2,000 entries, 50 MB per entry and 150 MB in total, **counted on the actual inflated output** (an entry that inflates past its declared size, short of it, or to another CRC is rejected while inflating), ratio ≤ 100 for entries over 1 MB, no encryption, ZIP64, traversal, case-insensitive duplicate names, overlapping entries or local/central disagreement. Every XML part (also `.vml`) is decoded (UTF-8, UTF-16 LE/BE; an explicit byte order must match the bytes) and checked for well-formedness; an ill-formed part or one with a DTD leaves the file partial. Document properties, custom XML, link targets and shared strings are scanned as hidden content, so a value is counted once. Word's `o:gfxdata` legacy drawing copy is unzipped and its XML scanned.
- **Text:** strict UTF-8 (optional BOM) or UTF-16 with BOM. CSV/TSV is recognised by name or type **and** a strict, rectangular parse (≥ 2 columns); JSON by content; JSON Lines by name and every line being valid JSON.

### Attachment approval (0.5.0: by identity)

The 0.4.4 approval followed indicator **counts** in a timing window, so an attachment added during that window, or one swapped for an approved one in a single update, was approved; a Send button Boundry could not single out skipped the attachment check. All three were reproduced on 0.4.4 (`tests/e2e/identity.spec.ts`) and are fixed:

- A gate delivery records which indicators already existed and one **slot per delivered file name**.
- At Send, every top-level attachment indicator must have appeared after a delivery and **name** a file of it (whole name, not part of a longer one); it then takes that file's slot. A slot whose indicator disappears is spent. Inner indicators (remove buttons) belong to their chip.
- Any other indicator (cloud pick, a same-count swap, a renamed or unnamed chip, a duplicate of a delivered name beyond its slot) blocks the recognized Send path, including a Send-like control Boundry could not single out, with "An attachment here was not checked by Boundry…". Navigation, a different composer or a settings change drop every approval.

## 4. Same-format copies

"Attach sanitized copy" attaches a **new file of the same format** with detected values replaced (or, in PDF, removed). It is built from the exact inspected bytes, never by renaming another format. A **text-only copy** (Markdown, or `.txt` for JSON) exists only as a separate, labelled action for files that have no same-format copy; the review line names it and says why there is no same-format copy.

### Verification of every copy (before delivery)

1. **Structure:** the output is read back with the same strict readers (ZIP + XML + package relationships and content types; PDF: one revision, same page count; CSV/JSON: it parses). Office copies may hold no part that cannot be inspected.
2. **Independent value check** (not the detector): no replaced value, and no value the original's inspection reported, may appear in any decoded representation: raw and decoded XML, attributes, all character data run together (Office); decoded streams, every string object and the page text read again from the new content streams (PDF); parsed values (CSV, JSON). Whitespace and case are ignored. Compressed bytes are never searched.
3. **Re-inspection** of the exact bytes, under the delivered name and MIME type, must identify the same format, be **complete**, and have **zero** findings.
4. The output may not exceed max(2 × input, input + 2 MB).

### Isolation

Inspection and copies run in a dedicated Worker inside the extension's offscreen document (MV3 `offscreen` permission, reason `WORKERS`), never on the AI site's page thread. Each job has its own worker (at most two at once, others queue); it is **terminated** at its budget (inspection 30 s, copy 60 s, counted from receipt) or when its attempt is cancelled, so a stuck parse or transformation cannot hang the page. Before each job the background checks that the document exists and answers a ping from the same build; a dead or foreign document is replaced once, and start-up or transport failures are retried once. When no copy can be made the review says why: Boundry was updated or reloaded (refresh the page), the sanitizer could not start, did not respond, stopped while building the copy, the copy was cancelled, or timed out. Base64 transport is decoded inside the worker.

### Package hardening (shared by all Office copies)

Lossless tokenization (tokens must concatenate back to the part); well-formedness (element/attribute names, unique attributes, quoted values, only predefined and numeric entities, legal characters, one root, balanced tags, every namespace prefix declared in scope); no DTD/ENTITY; content types for every part and no override for a missing part; relationship ids unique, internal targets present and inside the package. Structural identifiers (namespaces, relationship ids, cell references, part names) are never rewritten: a finding there refuses the copy. GUIDs are masked before the token heuristic (Office sensitivity-label property names), without hiding a random secret beside them.

### Word (`.docx`)

As in 0.4.x (unchanged behavior): text nodes edited in place, split runs, tracked changes (both versions), tables, headers/footers, notes, comments, text boxes, hyperlinks (display text and target), fields, alt text; author/last-modified-by/company/manager removed, comment/revision authors anonymized, `o:gfxdata` and thumbnail dropped. 0.5.1: pictures (inline, anchored, in groups, VML, SVG, linked) are removed with their relationships and drawing (`pictures_removed`); a VML picture leaves an empty shape frame, and alt text without a detected value stays. A picture in a holder Boundry does not recognize, or bound through an unknown namespace, refuses the copy. Embedded objects, video/audio, chart workbooks, macros, signatures, templates: no Word copy. 0.5.0: a Word file whose only uninspected part is its thumbnail (Office's picture of page one) now gets a Word copy without it (the original stays partly inspected and is never delivered).

### Excel (`.xlsx`)

- **Kept:** sheet order, names and visibility (hidden and very hidden sheets are sanitized and stay hidden), cell coordinates, rows, columns, styles, number formats, merged cells, tables, charts, notes, hyperlinks, unaffected formulas.
- **Cells:** each sheet is read row by row with shared strings resolved (as the inspector reads it), so context across cells is found. A shared string is replaced once for every cell that uses it; rich-text runs keep their formatting (placeholder in the first run). A **sensitive number** becomes an inline string with the cell's style (`numbers_to_text`); placeholder text never goes into a numeric value node.
- **Formula policy:** formulas are never executed. A formula whose text or cached result holds a value is **replaced by its placeholder as text** (`formulas_replaced`). If any value was replaced, every other formula's cached result is dropped and the workbook asks Excel to recalculate on open (`fullCalcOnLoad`), and the calculation chain is removed (`formulas_recalculated`); results that depended on replaced cells change. A shared/array formula definition holding a value refuses the copy (other cells depend on it).
- **Other places:** sheet names holding a value become `Sheet N`; defined names, data validations, conditional formats and chart caches holding a value are removed; headers/footers, notes (author anonymized), threaded comments, link targets and properties are redacted; the saved folder path (`x15ac:absPath`) and printer settings are removed.
- **Removed safely:** pictures (with their drawing anchor, relationships and parts).
- **No Excel copy:** external links, data connections, query tables, pivot caches/tables, data models, Power Query (`DataMashup`), embedded objects, macros, signatures.

### PowerPoint (`.pptx`)

- **Kept:** slide order, size, themes, masters, layouts, shape positions, tables, text structure and formatting; hidden slides are sanitized and stay hidden.
- **Text:** slides, notes, masters, layouts, comments (authors anonymized), chart titles and diagrams; split runs as in Word; link display text and targets; alt text.
- **Removed safely:** pictures (`p:pic`; a picture background becomes plain white, a picture fill becomes no fill) and charts' embedded workbooks (the chart keeps its saved values); chart caches holding a value.
- **No PowerPoint copy:** audio/video, OLE objects, embedded fonts, macros, signatures.
- **Layout limit:** placeholders are longer than most values, so text may reflow or overflow its box (`text_may_reflow`, shown in the review).

### PDF — layout-preserving redaction for a defined subset

- **How:** each page's content streams are parsed (operators with exact spans), every shown glyph is decoded and placed on the page (text matrix, CTM, font size, character/word spacing, horizontal scaling, rise). A logical text with inferred spaces and line breaks is scanned. Each glyph of a value is **removed from the content stream** and replaced by an equal text-space advance (`TJ` displacement), so the rest of the line keeps its position; a **black box** is painted where the glyphs were (rotation followed). Nothing is merely covered.
- **Also:** annotations and form fields holding a value are removed (with popups and the fields), bookmarks or accessibility tags holding a value are removed, the XMP packet and Author/Creator entries always go, other Info entries holding a value go. Unreachable objects are deleted and the file is **rewritten in full** (no incremental update): earlier revisions are not carried over. A catch-all refuses the copy if any remaining string object still holds a value.
- **Supported fonts:** simple Type1/TrueType fonts with WinAnsi, MacRoman or Standard encoding, `/Differences` with known glyph names, or a single-byte ToUnicode map; the standard 14 fonts (metrics bundled); composite fonts with `Identity-H` and a ToUnicode map (Word and Chromium exports).
- **No PDF copy:** encrypted files, attachments, JavaScript, XFA, images or scans on a page (no OCR, no image redaction), inline images, Type3 or symbolic fonts, unknown glyph names, other CMaps, text inside form XObjects, undecodable stream filters. A text-only copy is then available separately; there is no "text-only PDF".
- **Fidelity limits:** boxes use font-independent ascent/descent estimates; kerning and spacing of the remaining text are exact; text-selection order follows the original content order.

### CSV, JSON, JSON Lines, TXT/Markdown

- **CSV/TSV:** strict RFC 4180 parse with the content's delimiter (`,` `;` tab `|`), quoting, escaped quotes, embedded newlines, empty fields and original line endings kept; headers are cells like any other; a value split across cells is replaced in each. A replacement never makes a cell start with a formula character (`= + - @`). Encoding and BOM are kept (UTF-8, UTF-8 BOM, UTF-16 LE/BE).
- **JSON:** lossless tokenizer: untouched tokens keep their exact text (key order, whitespace, large numbers). Keys and values are scanned with their keys as context. A sensitive **number becomes a string** placeholder (`numbers_to_text`). Keys that become equal after redaction get ` (2)`, ` (3)`… (`keys_renamed`); never overwritten. Duplicate keys in the original are ambiguous: no JSON copy.
- **JSON Lines:** each line stays one JSON document; blank lines and line endings kept.
- **TXT/Markdown and other text:** stay usable text, redacted line by line with line endings, structure and extension kept.

### Native versus text-only output

| Input                                    | "Attach sanitized copy" delivers   | Fidelity  | Text-only alternative (separate action) |
| ---------------------------------------- | ---------------------------------- | --------- | --------------------------------------- |
| DOCX                                     | `.docx` (pictures removed if any)  | layout    | `.md` if no Word copy                   |
| XLSX                                     | `.xlsx`                            | structure | `.md` if no Excel copy                  |
| PPTX                                     | `.pptx` (pictures removed if any)  | layout    | `.md` if no PowerPoint copy             |
| PDF (supported subset)                   | `.pdf`, values removed and boxed   | layout    | `.md` if no PDF copy                    |
| PDF with images/scans, unsupported fonts | nothing                            | —         | `.md` (text layer only, labelled)       |
| CSV/TSV, JSON, JSON Lines                | same format                        | structure | `.txt`/`.md` if no copy                 |
| TXT, Markdown, logs, code                | same format and extension          | structure | —                                       |
| Images, archives, encrypted, legacy, RTF | nothing (original never delivered) | —         | —                                       |
| Only the file name was sensitive (text)  | same bytes under a redacted name   | —         | —                                       |

## 5. File support matrix

Legend: VERIFIED = automated tests on the real built extension (modeled pages) and/or unit tests with real parsers, plus application opening where stated; PARTIAL = works with stated gaps; UNSUPPORTED = deliberately blocked; UNTESTED = no evidence.

| Format                                                     | Inspection                   | Same-format copy                       | Opened in the application        | Secure delivery (modeled sites) | Live providers |
| ---------------------------------------------------------- | ---------------------------- | -------------------------------------- | -------------------------------- | ------------------------------- | -------------- |
| PDF (text layer, supported fonts)                          | VERIFIED                     | VERIFIED (layout-preserving redaction) | Word 16 (text), pdf.js render    | VERIFIED                        | UNTESTED       |
| PDF with images / scans / unsupported fonts / scripts      | PARTIAL (original withheld)  | UNSUPPORTED (text-only copy, labelled) | —                                | VERIFIED                        | UNTESTED       |
| DOCX                                                       | VERIFIED                     | VERIFIED                               | Word 16, no repair               | VERIFIED                        | UNTESTED       |
| DOCX with pictures (0.5.1)                                 | PARTIAL (original withheld)  | VERIFIED (pictures removed)            | UNVERIFIED (Python readers only) | VERIFIED                        | UNTESTED       |
| DOCX with objects/macros/signature                         | PARTIAL                      | UNSUPPORTED (text-only copy, labelled) | —                                | VERIFIED                        | UNTESTED       |
| XLSX (incl. hidden sheets, formulas, notes, charts)        | VERIFIED                     | VERIFIED                               | Excel 16, no repair              | VERIFIED                        | UNTESTED       |
| XLSX with external data / pivots / macros / objects        | VERIFIED                     | UNSUPPORTED (text-only copy, labelled) | —                                | VERIFIED                        | UNTESTED       |
| PPTX (incl. masters, notes, hidden slides, charts)         | VERIFIED                     | VERIFIED (pictures removed)            | PowerPoint 16, no repair         | VERIFIED                        | UNTESTED       |
| PPTX with video/audio/OLE/fonts/macros                     | PARTIAL                      | UNSUPPORTED (text-only copy, labelled) | —                                | VERIFIED                        | UNTESTED       |
| CSV/TSV, JSON, JSON Lines                                  | VERIFIED (content-validated) | VERIFIED                               | parsed                           | VERIFIED                        | UNTESTED       |
| TXT, Markdown, logs, code                                  | VERIFIED                     | VERIFIED                               | —                                | VERIFIED                        | UNTESTED       |
| Encrypted OOXML/PDF, .doc/.xls/.ppt, RTF, images, archives | UNSUPPORTED (unscannable)    | —                                      | —                                | VERIFIED (blocked)              | UNTESTED       |

### Application-opening and rendering evidence (2026-11-16)

Microsoft 365 apps, version 16.0 (Word, Excel, PowerPoint), automated through COM with alerts off. Each was calibrated with a deliberately corrupted copy, which fails to open on the same path, so an open without error means no repair. Generated copies were opened read-only, their structures listed and compared with the originals, and the documents exported to PDF to look at.

- **Word:** see 0.4.x evidence (`docs/results/docx-word-copy-rendered.pdf`).
- **Excel** (rendering: `docs/results/xlsx-copy-rendered.pdf`): `tests/fixtures/office/excel-authored.xlsx` (authored by Excel 16) and a synthetic workbook with pictures, a chart cache, notes, links, formulas and a renamed sheet. Sheets, visibility, merged cells, styles, number formats, chart, note and link matched; `=SUM` recalculated; values replaced everywhere. Columns narrower than a placeholder clip it on screen.
- **PowerPoint:** `tests/fixtures/office/powerpoint-authored.pptx` (authored by PowerPoint 16) and a synthetic deck with a picture background, a chart with an embedded workbook, comments, a hidden slide. Slides, size, 11 layouts, positions, tables, notes and hidden state matched; the picture was removed as reported. Rendering: `docs/results/pptx-copy-rendered.pdf`.
- **PDF:** `tests/fixtures/office/word-exported.pdf` (Word's PDF export) and `chrome-printed.pdf` (Chromium print-to-PDF, Identity-H fonts) and the synthetic demo PDF. Rendered with pdf.js in Chromium (`docs/results/pdf-copy-word.png`, `pdf-copy-chrome.png`); text extracted independently by pdf.js (re-inspection), by Boundry's own content parser, and by **Microsoft Word's PDF import**: none of the values appear in any of the three.
- Fixtures were made on a real machine; the user name, saved folder path and tenant sensitivity-label GUIDs were replaced afterwards by synthetic values (`scripts/scrub-fixture.ts`). Everything else is the application's own output.

## 6. Test results

`npm run verify` (0.5.0, 2026-11-16): **549 unit/integration tests passed, 104 browser tests passed, 0 failed, 0 skipped, 0 flaky** (`docs/results/tests.json`). Real-provider file tests: **none run** (UNTESTED). New suites in 0.5.0:

- `tests/unit/package.test.ts`: lying ZIP sizes, CRC, duplicates, local/central mismatch, encryption flags, XML well-formedness, UTF-16 byte order, OPC consistency.
- `tests/unit/structured.test.ts`, `xlsx.test.ts`, `pptx.test.ts`, `pdf-copy.test.ts`: every behavior in section 4, on application-authored and synthetic files.
- `tests/unit/docx.test.ts`: unchanged Word behavior plus the thumbnail regression.
- `tests/e2e/formats.spec.ts`: XLSX, PPTX, PDF, CSV/JSON at the upload boundary (names, MIME types, decoded bytes), a mixed batch per action, worker termination on timeout and cancellation.
- `tests/e2e/identity.spec.ts`: the three approval issues (fail on 0.4.4) and the legitimate flows.

## 7. Performance (0.4.0 measurements)

`docs/results/file-benchmarks.json` and `docs/results/file-security-evidence.json`:

| Case                                | File size       | Node median     | Browser (select → dialog) |
| ----------------------------------- | --------------- | --------------- | ------------------------- |
| PDF 1 page                          | 850 B           | 4 ms            | 62 ms                     |
| PDF 50 pages                        | 137 KB          | 377 ms          | 324 ms                    |
| PDF 300 pages (limit)               | 830 KB          | 2.2 s           | 1.9 s                     |
| DOCX 20 / 2,000 / 20,000 paragraphs | 1.4 / 7 / 58 KB | 1 / 14 / 148 ms | 187 ms (20,000)           |

Copies add a second inspection in the worker. The worker bundle (`sanitizer.js`) is about 2 MB; it loads only in the offscreen document when a copy is needed.

## 8. Demo (UTEP Cybersecurity Clinic)

```bash
npm ci
npm run build
npm run demo:files
npm run demo
```

1. `npm run build`, then Edge → `edge://extensions` → **Reload** Boundry (version **0.5.0**).
2. `npm run demo:files`, then `npm run demo` → open http://127.0.0.1:4173 and confirm the badge reads **Boundry active**.
3. **Demo 1 – sensitive PDF:** "Attach files" → `customer-report.pdf`. Dialog: _ATTACHMENT BLOCKED · 3 sensitive findings … attaches customer-report.boundry-redacted.pdf (PDF, layout kept) · values removed from the page and covered with black boxes_. The receiver shows nothing until **Attach sanitized copy**, then `customer-report.boundry-redacted.pdf · … · no demo secrets` (the receiver decodes PDF streams).
4. **Demo 2 – Word:** `internal-report.docx`. Same flow, ending with `internal-report.boundry-redacted.docx · no demo secrets`.
5. **Demo 3 – unreadable:** `scanned-contract.pdf` and `screenshot.png` together: _File could not be safely inspected_, "this file will not be attached" per file. **Cancel**.
6. Control: `meeting-notes.pdf` attaches immediately with "File scanned. No sensitive information detected."

**Contingency.** If a live AI site changes its layout or blocks automation, run the same files on the demo page. If the badge says _Boundry unavailable_, reload the tab. Never present a live site as protected without the badge.

## 9. Release notes

- **0.5.1 (remediation, see `docs/remediation/`):** phone recognition for spaced international, labelled and column-header numbers and a lone compact NANP number (`src/core/phone.ts`); labelled short tokens without an operator; precise `preview` reason for thumbnail/printer-settings-only gaps, with wording that never presents a partial inspection as clean; Word copies remove pictures instead of falling back to Markdown; drawings with a default namespace (XLSX) no longer refuse the copy; initial inspection in the terminable worker; offscreen ping handshake, single retry and structured failure codes; same-name attachment ambiguity fails closed.
- **0.5.0:** same-format copies for XLSX, PPTX, PDF (subset), CSV, JSON, JSON Lines and text, on a shared contract with independent verification; copies built in a terminable offscreen worker; strict ZIP/XML/package reading (actual inflated sizes); attachment approval by identity (count window, same-count swap and ambiguous Send fixed); review lines per file (format, fidelity, changes, limits, text-only alternative) and separate actions for text-only copies (EN/ES). New runtime dependency: `@cantoo/pdf-lib@2.11.1` (MIT; maintained fork of pdf-lib, which last released in 2022). MuPDF (true redaction API) was not used: AGPL-3.0. New permission: `offscreen`.
- **0.4.0 (historical):** universal attachment quarantine; PDF/DOCX/XLSX/PPTX extraction; byte-level type identification; resource limits; verified sanitized copies; per-file review dialog; demo upload receiver. Dependencies `pdfjs-dist@6.4.299` (Apache-2.0) and `fflate@0.8.3` (MIT).
