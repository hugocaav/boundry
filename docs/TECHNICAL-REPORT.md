# Boundry — technical report (state at v0.3.3, 2026-11-06)

> **Historical document.** It describes Boundry 0.3.3 and is kept as written. Statements here that only text files are inspected, that other files pass to the page before Send is blocked, and that PDF/Word support is future work are no longer true. Current behaviour: `ARCHITECTURE.md` and `FILE-PROTECTION.md`.

> **Update 0.4.0:** file protection described in sections 6 and 10.1 below has been implemented and supersedes them; see [`FILE-PROTECTION.md`](FILE-PROTECTION.md) for the current attachment boundary, extraction, support matrix and evidence.

Context document for another engineer or AI model. It describes what the code does **now**, how it was verified, its known limits, and the planned work on documents (PDF, Word, other files). File paths are relative to the repository root.

---

## 1. Summary

Boundry is a Manifest V3 browser extension (Edge/Chrome, built with WXT + TypeScript, no runtime dependencies) that inspects what a user is about to send to an AI chat site **inside the browser, before the site receives it**. Detection is deterministic (regular expressions, checksums, context rules and an entropy heuristic) and runs entirely on the device. There is no backend, no API key, no ML model and no network call made by the extension.

|                     |                                                                                                                                                                         |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Sites               | ChatGPT, Claude, Gemini, Copilot (consumer), Microsoft 365 Copilot                                                                                                      |
| Inputs checked      | Text typed/pasted into the site's message box; text files attached via picker, drag-and-drop or paste                                                                   |
| Outcomes            | **BLOCK** (cannot send as-is), **WARN/Review** (send once after explicit approval), **Redact draft** (replace values with placeholders; user sends manually), **ALLOW** |
| Never sent anywhere | Prompt text, file contents, detected values                                                                                                                             |
| Stored locally      | On/off, company terms, UI language, per-day event/category **counts**                                                                                                   |
| Version / history   | 0.3.3; 8 commits on `main` (v0.1 → v0.3.3)                                                                                                                              |

---

## 2. Architecture

```
entrypoints/content.ts      Content script (document_start) on the AI hosts; wires everything below
  src/adapters/index.ts     Per-site config: composer, Send/Stop, attachments, guards; read/write composer text
  src/protection.ts         Event interception, decision flow, dialogs, redaction, file scanning, notices, badge
  src/profile.ts            Product detection profile: fixed policy table, token heuristics, assessFile
  src/core/detector.ts      Pattern detectors (SSN, email, phone, card, password, secrets, private keys, terms)
  src/core/ssn.ts           Context-labelled compact SSN candidates (Unicode digits, ES/EN labels)
  src/core/redactor.ts      Range merge + placeholder replacement
  src/ui/dialog.ts          Modal warning dialog (shadow DOM, <dialog>.showModal)
  src/i18n.ts, src/locale.ts  English/Spanish strings, language persistence
entrypoints/background.ts   Service worker: validates and serializes activity-count writes
entrypoints/popup, options  src/ui/panel.ts: status, rules, 7-day activity, settings (switch + company terms)
src/settings.ts             Settings schema v2, validation, migration
src/activity.ts             Count model: add, prune (30 days), 7-day summary, message validation
```

Data flow for a send attempt: user presses Enter / clicks Send → `protection.ts` capture listener on `window` (runs before any page handler) → identify composer and Send control via adapter → read logical text → `assessDemo(text, terms)` → ALLOW: let the event continue; otherwise `preventDefault()` + `stopImmediatePropagation()` and show the dialog.

Permissions: `storage`, `activeTab`. Content script hosts: `chatgpt.com`, `chat.openai.com`, `claude.ai`, `gemini.google.com`, `copilot.microsoft.com`, `copilot.com`, `copilot.cloud.microsoft`, `m365.cloud.microsoft`, plus `localhost`/`127.0.0.1` (only port 4173 activates, for the controlled demo page). One web-accessible resource: the bundled DM Sans font.

---

## 3. Detection engine

### 3.1 Policy (fixed, `src/profile.ts` → `POLICY`)

| Category                       | Decision | Main rules                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ------------------------------ | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `ssn`                          | BLOCK    | `NNN-NN-NNNN` (invalid area 000/666/9xx, group 00, serial 0000 rejected); compact/spaced/dotted/Unicode-digit forms only with an SSN label (EN/ES: "SSN", "social security (number)", "(número de) seguro social") within 80 UTF-16 units in the same sentence and no intervening number                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `token`                        | BLOCK    | Known formats (GitHub `ghp_…`/`github_pat_…`, AWS `AKIA/ASIA…`, OpenAI/Anthropic `sk-…`, Slack `xox?-…`, test `BOUNDRY_TEST_TOKEN_…`), `Bearer <value>`, label-assigned values (see 3.3), JWT (header must base64-decode to JSON with `alg`), high-entropy heuristic (3.3); a credential word directly followed by a 12+ character value mixing upper case, lower case and digits (`my api key aB3dE4fG5hI6`). Not supported: unlabelled random strings shorter than 24 characters (indistinguishable from video IDs, slugs, order references)                                                                                                                                                                                             |
| `password`                     | BLOCK    | `password/passwd/pwd` + `=`, `:` or `is` + value (quoted, or ≥6 chars unquoted); prose like "password is required", placeholders and `null/true/false` excluded                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `private_key`                  | BLOCK    | `-----BEGIN (RSA/EC/OPENSSH/DSA/ENCRYPTED )PRIVATE KEY-----` through its END marker (or end of text)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `payment_card`                 | BLOCK    | 13–19 digits with optional space/hyphen separators, Luhn-valid, not all one digit; must not be glued to adjacent digits                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `email`                        | WARN     | Unicode-aware local@domain (IDN supported, e.g. `用户@例子.公司`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `phone`                        | WARN     | `src/core/phone.ts`. (1) Separated NANP (`(303) 555-0100`, `+1 303-555-0100`); (2) `+` international, 8–15 digits, spaces/dots/hyphens/parentheses allowed (`+44 7700 900123`, `+4420 7946 0958`); (3) any 9–15 digit number whose nearest label in the same sentence/row is a telephone word (EN/ES: phone, tel, mobile, cell, fax, call, contact, WhatsApp, teléfono, móvil, celular, contacto, llamar…) or whose table column header (tab/comma rows) is one — a nearer identifier label (invoice, order, account, ID, ref, `#`…) wins and dates never match; (4) a text that is only a compact NANP number. Not supported: unlabelled compact numbers inside other text, national formats without a label, vanity numbers, extensions. |
| `confidential` (company terms) | WARN     | User-defined literal terms, ASCII case-insensitive, whole-word boundaries                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |

Overall decision: BLOCK if any finding maps to BLOCK, else WARN if any finding, else ALLOW. API-key and Bearer findings are reported as `token`. All offsets are UTF-16 code units (match DOM/JS strings).

### 3.2 Limits

- Prompt scan cap: **100,000 UTF-16 units**; longer drafts are BLOCKed with reason `too_long`.
- Detector exception → BLOCK with reason `scan_error` (fail closed).
- Files: up to **5 MB**, scanned in **100,000-unit windows with 1,000-unit overlap** (`assessFile`), so values straddling a window boundary are found.
- Latency (Node, detector only, 100,000-char safe text): median ≈ 2.2 ms, p95 ≈ 2.4 ms.

### 3.3 Token heuristics (false-positive control)

- **Assigned token**: label (`api key/token`, `access token`, `client secret`, `token`, `clave (de) api`, `token de acceso`) must be **immediately** followed by `=`, `:`, `is` or `es` and a value ≥12 chars. Words between label and verb are not allowed, so "The token expiry is configurable" is prose, not an assignment.
- **High-entropy "possible token"**: run of `[A-Za-z0-9_+/=~-]` ≥24 chars containing upper, lower and digit; not pure hex; ≥8 distinct characters; Shannon entropy ≥3.8 bits/char; not inside a URL, UUID, `[REDACTED_…]` placeholder or email; and **excluded when ≥50% of its characters are readable words** (`[A-Z]?[a-z]{3,}`), which keeps file paths and camelCase identifiers (`src/components/UserProfileCard2Header`, `getUserAccountSettings2FactorAuth`) allowed.
- Secret-like spans inside an existing token/password/private-key finding are not reported twice (a private key is one finding, not dozens of possible tokens).

### 3.4 Redaction (`src/core/redactor.ts`)

Overlapping ranges are merged; each range becomes `[REDACTED_<TYPE>]` (`SSN`, `TOKEN`, `PASSWORD`, `PRIVATE_KEY`, `PAYMENT_CARD`, `EMAIL`, `PHONE`, `CONFIDENTIAL`; mixed non-token ranges → `SENSITIVE`; any merged range containing a token → `TOKEN`). Surrounding punctuation and Unicode are preserved; redacted output re-assesses as ALLOW.

### 3.5 Evaluation (synthetic development corpus, `docs/results/evaluation.json`)

28 hand-labelled prompts (17 positive, 11 negative incl. paths, identifiers, UUIDs, hashes, URLs, placeholders, token prose). Prompt level: TP 16, FP 0, FN 1, TN 11 → precision 1.0, recall 0.94. Known miss kept on purpose: a short unlabelled 12-char token. Small and implementation-informed: **not** a production accuracy estimate.

---

## 4. Interception and decision flow (`src/protection.ts`)

- **Captured events** (window, capture phase): `keydown` (Enter without Shift/IME composition), `click` (Send control), `submit` (composer's form); plus `input`, `change`, `drop`, `paste` for notices and files.
- **Snapshot identity**: an approval or review is tied to composer element + exact text + URL + settings revision. Any change invalidates it; the dialog closes if its draft changes.
- **WARN approval** ("Send anyway") is valid for **one** send of exactly that draft; the next attempt warns again.
- **Pending send**: after an allowed send, Boundry waits for acknowledgement (editor cleared or site busy) for up to **15 s**; a timeout shows a "not confirmed" dialog. Re-sending identical text within **750 ms** is suppressed (double-click/Enter+click duplicates).
- **Never block silently (0.3.3)**: whenever an attempt is stopped for an operational reason (settings still loading, site still answering, previous send unconfirmed, composer not recognized), the dialog is still shown if the draft contains sensitive data. A **send-like button** inside the composer that cannot be identified as _the_ Send button is checked too: sensitive → dialog, clean → passes through.
- **Fail closed**: if no single composer is recognized on a supported page, configured Send controls and the editor's Enter are blocked and the badge reads "Boundry unavailable".
- **Dialog**: Cancel · Edit prompt · Redact draft · Send anyway (WARN only). File dialogs use Attach anyway (WARN files only). Initial focus on Cancel; Escape cancels.
- **Badge** (fixed, bottom-right, English): active / review / waiting / paused / unavailable.

### 4.1 Writing the redacted draft back (`writeComposer`)

1. `<textarea>`: native value setter + `input` event.
2. Block-level `contenteditable` (ProseMirror, Quill): select all, `execCommand('insertText')` / `insertLineBreak`.
3. **Inline host or Lexical editor** (`data-lexical-editor="true"`, e.g. M365 Copilot's `<span>` root): Chrome cannot natively edit block children of an inline host, and Lexical reverts DOM edits it did not make. Boundry selects the content, **waits for `selectionchange`** (Lexical syncs its selection asynchronously; pasting earlier appends instead of replacing), then dispatches a synthetic `paste` with `text/plain`.

The result is confirmed starting two animation frames later and retried each frame for up to **1.5 s**, comparing with invisible formatting characters removed and whitespace collapsed (NBSP, zero-width, trailing empty line). If it is never confirmed, a "The editor did not confirm this change" dialog appears, the draft is left untouched and nothing is sent. Redaction **never sends automatically**.

### 4.2 Notices

Floating label (fixed position above the composer, outside the site's layout, click-through):

- "Redacted. Review before sending." after a confirmed redaction (10 s).
- "Pasted text contains: <categories>. You will review it before sending." on pasting sensitive text (12 s). Early heads-up only; the paste is not blocked.

Both disappear immediately when a send starts or when the message box becomes empty.

---

## 5. Site adapters (`src/adapters/index.ts`)

Each site is a config: hosts, composer selector, scope (the composer's own container: nearest ancestor holding a Send/Stop control, or site-specific), Send and Stop selectors, attachment-chip selectors and where to look for them, unsupported-state selectors, and guard selectors for the unrecognized-composer case. A composer must be the **only** visible match, or the page is treated as unrecognized.

| Site                  | Composer                                                    | Send                                           | Verification status                                                                                                                                                                    |
| --------------------- | ----------------------------------------------------------- | ---------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| ChatGPT               | `#prompt-textarea` or ProseMirror in `[data-composer-body]` | `send-button` test id / submit / "Send" labels | Inspected live; agent run in signed-in Edge passed                                                                                                                                     |
| Claude                | `.ProseMirror[contenteditable]`                             | "Send message"                                 | Best-effort selectors; agent run in signed-in Edge passed                                                                                                                              |
| Gemini                | `rich-textarea .ql-editor[role=textbox]`                    | "Send message" (Stop: "Stop response")         | Inspected live; headless signed-out run + agent run passed                                                                                                                             |
| Copilot (consumer)    | `textarea#userInput` / `composer-input`                     | `submit-button`                                | Best-effort; not verified (user's browser redirects to M365)                                                                                                                           |
| Microsoft 365 Copilot | `#m365-chat-editor-target-element` (inline `span`, Lexical) | `button.fai-SendButton[aria-label="Send"]`     | Ids read from a signed-in session; blocking verified live; redaction fixed in 0.3.1–0.3.2 against real Lexical but **not yet re-confirmed live**; attachment-chip selectors unverified |

Unsupported states (ChatGPT): editing a previous message, voice mode → sends blocked.

---

## 6. File scanning (current)

- **Intercepted channels**: file `<input>` (`input` and `change`), drag-and-drop (`drop`), clipboard files (`paste`).
- **Text files only**: MIME `text/*` or `application/json`, or extension `txt csv tsv json jsonl md markdown log xml yaml yml ini cfg conf env sql html htm css js ts py java cs go rb php sh`, size ≤5 MB.
- **Mechanics**: events carrying only text files are stopped before the page sees them; files are read locally (`File.text()`) and scanned with `assessFile`. Outcomes:
  - clean → the original event is **re-dispatched** (marked so it is not re-scanned) and the page receives the files;
  - WARN-only (emails/phones/terms) → dialog with **Attach anyway**;
  - BLOCK → dialog "not attached", the file input is cleared; the page never receives the file.
- **Non-text files** (images, PDF, DOCX…): passed to the page unchanged, but the composer is then marked "unscanned" and **Send stays blocked** ("Remove the attachment") until the attachment chips disappear. State resets when no attachments remain for >5 s.
- Approved/clean file text is sent by the site exactly as the user attached it; Boundry does not modify files today.

---

## 7. Storage, privacy, activity

- `settings` (v2): `{ version: 2, enabled, terms: string[] }`. Terms: 3–100 chars, single line, ≤50, case-insensitive de-duplication; any invalid entry rejects the whole list. Legacy v1 (full policy object) migrates its on/off only. Invalid settings → defaults (enabled, no terms). Until settings are read, supported sends are blocked.
- `language`: `en`/`es` (popup opens in English by default).
- `activity`: `{ "YYYY-MM-DD": { events: {blocked, warned, redacted, sentAnyway, fileBlocked}, categories: {<category>: n} } }`, local dates, pruned after 30 days. Content scripts send only `{type:'boundry-activity', event, categories}`; the background worker accepts only known event names and category names (anything carrying free text is rejected) and serializes read-modify-write so concurrent tabs do not lose counts.
- Popup shows 7-day totals with **Export** (JSON download) and **Clear**.
- Verified by tests: raw prompt values never appear in extension storage, page `localStorage` or outbound requests from the extension.

---

## 8. Verification

| Layer                                                             | What                                                                                                                                                                                                                                                                                                                                     | Result (v0.3.3)                                                                                                                                                                                                                                              |
| ----------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Unit/integration (Vitest)                                         | Detector regressions, category matrix (formats × wrappers × languages), SSN context, token heuristics, redaction, settings validation/migration, file windows, activity model                                                                                                                                                            | 325 passed                                                                                                                                                                                                                                                   |
| Browser (Playwright, real built MV3 extension, isolated Chromium) | Modeled ChatGPT/Gemini/Claude/Copilot/M365 pages and the loopback demo: Enter/click/submit, redaction sync, exact request bodies, one-time approval, invalidation, duplicates, IME, timeouts, attachments, file picker/drop/paste, paste notice, company terms, activity/export, popup layout, persistence, "never block silently" cases | 60 passed                                                                                                                                                                                                                                                    |
| Opt-in real-Lexical test                                          | Real Lexical (esm.sh) on an M365-shaped span root: redaction replaces, sends redacted text (`LEXICAL=1 npx playwright test tests/e2e/lexical.spec.ts`)                                                                                                                                                                                   | Passes                                                                                                                                                                                                                                                       |
| Evaluation                                                        | Section 3.5                                                                                                                                                                                                                                                                                                                              | Precision 1.0, recall 0.94                                                                                                                                                                                                                                   |
| Live                                                              | Signed-in Edge (ChatGPT, Claude, Gemini, M365 Copilot) via a browser agent + manual checks; signed-out headless Gemini                                                                                                                                                                                                                   | Blocking/review/redaction/notice passed on ChatGPT, Claude, Gemini; M365 blocking passed, redaction re-test pending on ≥0.3.2. ChatGPT automation hits a Cloudflare human check (not bypassed). Gemini evidence is UI-level (request bodies not observable). |

`npm run verify` = typecheck + lint + unit + builds + format check + browser tests + evaluation + results summary. Each regression test for a live-found bug was confirmed to fail on the previous version.

---

## 9. Known limitations and open issues

- Browser-side guardrail, **not network DLP**: direct API use, other apps, voice, edits to earlier messages, site autosave/drafts, and deliberate obfuscation are out of scope. Users can disable or remove the extension.
- Pattern-based: semantic confidentiality ("our Q4 numbers are…") is not detected unless it matches a company term; short unlabelled secrets can be missed.
- Selectors depend on site DOM; layout changes make Boundry fail closed ("unavailable") rather than open, but still need maintenance.
- Non-text attachments block sending until removed (no PDF/DOCX/image inspection yet).
- M365 Copilot: redaction confirmation on ≥0.3.2 and attachment-chip selectors still need a live check. Consumer Copilot and Claude selectors are best-effort.
- Badge text is English-only.

---

## 10. Future plans

### 10.1 Documents: PDF, Word and other files (priority)

Observation: AI sites convert uploaded documents to text and feed that text to the model, so a document's sensitive content reaches the model (and costs tokens) even if the user only needed part of it. MCP servers or assistant skills cannot help here: they run inside an AI assistant, not in the browser at the moment of upload. The control point is the extension itself.

Planned pipeline (all local, inside the content script or a Web Worker):

1. **Extract text** by type:
   - Text formats: already supported.
   - **DOCX/XLSX/PPTX**: OOXML zip → `word/document.xml` (sheets/slides respectively); extract `w:t` runs with paragraph boundaries. Needs a small unzip (e.g. fflate, ~10 KB) or a minimal inflate.
   - **PDF**: pdf.js (`pdfjs-dist`, worker) `getTextContent()` per page; mark scanned/image-only pages as **uncheckable** (no text layer).
   - Images and scanned PDFs: optional later OCR (Tesseract.js, heavy; possibly opt-in).
2. **Scan** extracted text with `assessFile` (already windowed for large documents).
3. **Offer actions** in the file dialog:
   - **Attach redacted copy** (default for BLOCK): build a new `File` and attach it instead of the original. Text formats keep their format with `[REDACTED_*]` placeholders. For DOCX, the plan is to rewrite matched text inside the XML runs and re-zip, preserving layout, with run-spanning matches handled by redacting the whole run. For PDF, attach a **clean text/Markdown rendition** (`<name>.redacted.md`). True in-place PDF redaction is unsafe: overlays usually leave the text extractable underneath.
   - **Attach anyway** (WARN only), **Cancel**.
   - Uncheckable documents (encrypted, image-only, over limits): keep today's behaviour (Send blocked until removed), with a clearer message.
4. **Re-delivery**: replace the files in the intercepted channel. The file input gets `input.files = DataTransfer.files`; drop and paste are re-dispatched with a `DataTransfer` holding the new `File`. Re-dispatch is already implemented for clean files.
5. Side benefit: a redacted text rendition is usually much smaller than the original document, which reduces tokens and upload size.
6. Tests: fixtures for DOCX (tracked changes, tables, run-split values), PDF (multi-page, no text layer, encrypted) and large files; a modeled upload page asserting the page receives only the redacted file; and a live check per site.

### 10.2 Other planned work

- **IT-managed policy**: `storage.managed` (managed schema) so an administrator can force protection on, prevent disabling, and push company terms/categories via Edge/Chrome enterprise policy.
- **Real-world false-positive study** on a large public corpus of everyday prompts; calibrate the entropy/assignment heuristics and publish precision/recall with confidence intervals.
- **Live re-verification** of M365 Copilot (redaction, attachments), consumer Copilot and Claude selectors; selector health check that reports "unavailable" sites in the popup.
- **Edits to previous messages** and additional providers as separately validated adapters.
- **Optional organization reporting** of activity counts (still counts only, opt-in).
- Localized badge; per-category user preferences if a pilot needs them.

---

## 11. Repository map and commands

```
src/            core detection, profile, adapters, protection, UI, settings, activity, i18n
entrypoints/    content script, background worker, popup, options
tests/unit      Vitest suites (core, coverage matrix, profile, v03)
tests/e2e       Playwright suites (protection, edges, persistence, ui, v03, opt-in lexical)
tests/evaluation  synthetic labelled corpus
demo/           loopback test page + receiver (port 4173)
docs/           ARCHITECTURE, TESTING, TEST-GUIDE (manual), DEMO (3-minute script), ROADMAP, results/, test-files/
```

```bash
npm ci
npm run build          # .output/chrome-mv3 → Edge: Load unpacked
npm run verify         # full check suite
npm run demo           # loopback demo at http://127.0.0.1:4173
```

## 12. Version history

| Version     | Highlights                                                                                                                                      |
| ----------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| 0.1         | WXT prototype, local engines, controlled demo, verified redaction flows                                                                         |
| 0.2.x       | ChatGPT ProseMirror support, three-category profile (SSN/token/email), contextual compact SSN (ES/EN), bilingual UI, token false-positive fixes |
| 0.3.0       | Cards, passwords, private keys, phones, company terms; activity summary; Claude/Gemini/Copilot adapters; paste notice; text-file scanning       |
| 0.3.1–0.3.2 | Microsoft 365 Copilot (Lexical) adapter and redaction path; notices auto-hide and float                                                         |
| 0.3.3       | Never block silently (dialog on every stopped sensitive attempt); uncertain Send buttons checked; notice clears when the box is emptied         |
