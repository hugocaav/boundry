# Remediation changelog: Boundry 0.5.0 → 0.5.1

Branch `remediation/0.5.1`, from `9f7864f`. All data is synthetic. Status labels: PASS, FAIL,
PARTIAL, UNVERIFIED, BLOCKED, NOT_APPLICABLE.

## A. Phone false negatives — PASS

- **Original failure.** P19 `2025550147` and P20 `+44 7700 900123` returned ALLOW (both runs).
  `Emergency contact: 2025550147` returned clean in DOCX, PDF and XLSX; a direct DOCX copy kept
  the number in `word/document.xml`.
- **Root cause.** `src/core/detector.ts` had two phone rules: separated NANP or `+` plus 10–15
  digits without spaces, and compact NANP directly after `phone|telephone|tel`. Extraction kept the
  value intact (verified by printing the extracted text), and messages and files share `detect()`,
  so every route had the same gap. The deny list is a separate rule (`confidential`) and played no
  part.
- **Files.** `src/core/phone.ts` (new), `src/core/detector.ts`, `docs/TECHNICAL-REPORT.md` §3.1.
- **Solution.** Four documented rules: separated NANP; `+` international (8–15 digits, with
  separators; 10–15 without); a 9–15 digit number whose _nearest_ label in the same sentence/row is
  a telephone word, or whose table column header (tab, comma, single column) is one — identifier
  labels (invoice, order, account, ID, ref, `#`…) win when nearer, dates never match, and broad
  words (call, contact, SMS) only vouch for phone-shaped numbers; a text that is only a compact
  NANP number. No fixture values are referenced.
- **Tests.** `tests/unit/phone.test.ts` (58 tests: supported formats, the five evaluation misses,
  21 negative controls, 2,000-row ID and phone columns, adversarial inputs, deny-list separation,
  independent-review regressions).
- **Validation.** Policy matrix 28/28 (was 26/28). 99-file corpus 99/99, 30-file corpus 30/30
  (was 27/30). Repo-text scan (729k characters including `package-lock.json`): the new rules hit
  only example phones written in documentation. Worst adversarial 100k window: 25 ms.
- **Fixed during review.** Three automated review findings (backtracking on long `+` runs; missed
  `+4420 …`; a following number swallowed) and four independent-review findings (stack overflow on
  a 12k-row sparse CSV; comma CSVs with numeric neighbours; single-column lists; broad-word false
  positives).
- **Remaining risk.** Unlabelled compact numbers inside other text, national formats without a
  label, extensions and vanity numbers are not detected. A lone 10-digit NANP-valid message is
  treated as a phone (WARN) even if it is an ID. CSV header association is position-based (no
  quote parsing); sparse rows get no header (a miss, not a false association).

## B. Short unlabelled token — PARTIAL (documented unsupported case)

- **Original failure.** `known-miss-short-unlabeled` (`aB3dE4fG5hI6`) not detected.
- **Root cause.** Token heuristics need a credential label with an operator, a known prefix, a JWT
  header, or 24+ random characters. A bare 12-character string has no evidence beyond its shape.
- **Decision.** Kept unsupported: the same shape covers video IDs, short-link slugs and order
  references, and token findings BLOCK. The corpus expectation is unchanged (`['token']`), so the
  case still counts as a miss (27/28). The adjacent real gap — a credential word followed directly
  by its value (`my api key aB3dE4fG5hI6`) — is now detected when the value mixes upper case, lower
  case and digits, is not mostly words, and does not start like a path; after a password word
  word-like values also count.
- **Files.** `src/profile.ts`. **Tests.** `tests/unit/short-token.test.ts` (8 positives, 11
  negatives, the unchanged unsupported case).

## C. Clean Office files with incomplete inspection — PASS (accurate outcome; original still withheld)

- **Original failure.** DOCX-07..09 and PPTX-07..09: clean, `scanComplete=false`, original
  withheld; reason reported as `embedded`.
- **Root cause.** `src/files/ooxml.ts` counts every non-XML part as uninspected. These packages
  only add `docProps/thumbnail.jpeg` (and `ppt/printerSettings/printerSettings1.bin`). All 10 DOCX
  and 11 PPTX fixtures carry the same parts.
- **Decision.** The parts stay uninspected: a thumbnail is a raster of the first page, possibly of
  an earlier version (reading it needs OCR); printer settings are an opaque DEVMODE structure. The
  original stays withheld; the verified copy drops both and re-inspects complete.
- **Solution.** New reason `preview` when these are the only gaps; otherwise macros → unreadable
  XML → `images` (only pictures) → `embedded`. UI: the file line now says “no sensitive
  information found in the parts that could be inspected; inspection incomplete, so the original
  is not attached” plus the precise reason, instead of reading as clean.
- **Files.** `src/files/ooxml.ts`, `src/files/types.ts`, `src/i18n.ts`, `src/protection.ts`.
- **Tests.** `tests/unit/fidelity.test.ts`: fully inspected clean, thumbnail-only, printer
  settings + thumbnail, preview never hiding images/OLE/macros, sensitive with thumbnail,
  unsupported binary, corrupt package, verified copy.

## D. Document fidelity — PASS for DOCX-11 and XLSX-11; PPTX-11 by design; desktop Office UNVERIFIED

- **DOCX-11 root cause.** `office.ts classify()` refused any `word/media/*`. **Fix.** Pictures are
  removed with their relationships, content types and referencing elements (`w:drawing`,
  `v:imagedata`, `pic:pic` in groups), reported as `pictures_removed`. OLE, ActiveX and media are
  still refused (`embedded`). A picture holder that is not recognised still refuses
  (`unsupported`), and an unresolved relationship namespace now refuses instead of leaving a
  dangling id.
- **XLSX-11 root cause.** Not the chart. openpyxl writes the drawing with a default namespace
  (`<wsDr xmlns=…><oneCellAnchor><pic>`); element matching compared literal prefixes, so the
  picture fell through to `unsupported`. **Fix.** `resolved()` maps names through their namespace
  (transitional and strict URIs). Chart kept, picture removed.
- **PPTX-11.** Picture removal by policy, reported. No change.
- **Validation.** Fidelity harness + independent Python readers (python-docx, openpyxl,
  python-pptx, pypdf): 99-file corpus 78 native / 0 Markdown (was 76 / 2); expanded 26 native;
  104 copies parse, 0 residual expected values, 0 missing clean anchors, 0 dangling references.
- **Remaining risk.** Copies were not opened in desktop Office in this pass (UNVERIFIED). VML
  pictures leave an empty shape frame; alt text of a removed picture inside a group or VML shape is
  kept when it contains no detected value. Chart workbooks embedded in DOCX are still refused.
  PDF: images, attachments, JavaScript, XFA and unmapped fonts still get no PDF copy.

## E. Intermittent isolated-sanitizer failure — PARTIAL (hardened; Edge root cause not demonstrated)

- **Original failure.** Live Edge: DOCX, 20-page PDF and 2,000-row XLSX detected correctly but
  reported “isolated sanitizer unavailable”; after an extension reload, a native copy worked.
- **Reproduced in Playwright Chromium (on 0.5.0):** (b) the unpacked build folder rewritten while
  loaded — exactly “isolated sanitizer unavailable”; and a persistent variant where an offscreen
  document created while its script chunk was missing stays listener-less until reload. The
  evaluator ran `npm run verify` (which rebuilds `.output/chrome-mv3`, the folder Edge loads) in
  that session, so this is the best-matching cause, but it was not demonstrated in Edge. Also
  reproduced: (a) orphaned content script after reload — 0.5.0 showed _no_ dialog at all; (c)
  createDocument race; (d) unresponsive document; (f) document closed mid-job. (e) SW suspension
  was not a cause. (g) Edge-specific behaviour UNVERIFIED.
- **Files.** `entrypoints/background.ts`, `entrypoints/offscreen/main.ts`,
  `entrypoints/sanitizer.ts`, `src/files/isolate.ts`, `src/files/protocol.ts` (new),
  `src/files/copy.ts`, `src/protection.ts`, `src/i18n.ts`.
- **Solution.** Readiness = document exists _and_ answers a protocol ping; create races tolerated
  by re-checking; a dead/foreign document is closed and recreated once; one bounded retry for
  `init`/`messaging` only; at most two workers, the rest queue; base64 work inside the worker so
  the offscreen thread stays responsive. The generic `isolation` code is replaced by
  `context_invalidated` (with “refresh this page”), `init`, `messaging`, `processing`,
  `unverified`, `timeout`, `cancelled`. No names or contents are logged. No automatic extension
  reload; no copy generation on the page; nothing delivered after a failure.
- **Tests.** `tests/unit/runtime.test.ts`; `tests/e2e/runtime.spec.ts` (13 looped scenarios:
  cold/warm with DOCX/PDF/XLSX bytes checked, SW stopped, offscreen closed between and during
  jobs, 21 sequential, concurrency, cancellation, create race, forced failure, missing sanitizer,
  dead document after rewrite, extension reload under an open tab, timings). Against 0.5.0 the
  same spec fails 8 of 13.
- **Live check (19 Nov 2026).** Reloaded 0.5.1 in the user's Edge: DOCX, 20-page PDF and
  2,000-row XLSX produced native copies on ChatGPT, Claude and Gemini; 0 of 21 attachments showed
  a sanitizer failure (`BEFORE-AFTER-RESULTS.md` §8). One session, so PASS for the session, not a
  proof the failure cannot recur.
- **Remaining risk.** Edge not reproduced. A build-skew state (folder rewritten with a different
  build, no reload) fails closed as “could not start” without a dedicated reload message. One
  unexplained e2e timeout was seen once during development and not reproduced in later runs.

## F. Timeout coverage — PASS (hard bound in the worker; soft bound only for the in-page fallback)

- **Original failure.** The 30 s timer covered only extraction on the page thread.
- **Solution.** The initial inspection runs in the terminable worker (30 s, counted from receipt);
  copies 60 s. `inspectFile` has one whole-operation deadline and returns unscannable/`timeout`
  past it. The page falls back to in-page inspection only when the sanitizer cannot be started
  (`init`, `context_invalidated`); once a job was handed over, a lost reply, timeout, crash or
  cancellation leaves the file withheld. Attempt ids are re-checked after every file.
- **Validation.** Selection-to-dialog (Chromium headless): DOCX ~330 ms, 20-page PDF ~830 ms,
  2,000-row XLSX ~820 ms, 20,000-row XLSX ~1.9 s, 4M-character text ~5.2 s, 20 MB binary ~3.1 s
  (unscannable), truncated DOCX ~210 ms.
- **Remaining risk.** Worst case per file ≈ 2 × (10 s ready + 35 s job) for inspection plus copy;
  bounds are per file, not per attempt. The in-page fallback has only soft bounds.

## G. Attachment identity — PASS (controlled); live same-name case UNVERIFIED

- **Finding.** A same-named file arriving through an unchecked path in the same DOM update as a
  delivered file could take the delivered file's slot; removing the real chip then left the
  unchecked one approved.
- **Solution.** If more new indicators carry a delivered name than free slots, those slots are
  spent; Send stays blocked until the user re-attaches through the check (`src/protection.ts`).
- **Test.** `tests/e2e/identity.spec.ts` “a same-named unchecked attachment arriving with the
  delivered one is never approved”.
- **Live.** Ordinary attach/cancel/remove and a sanitized-copy attachment behaved correctly on all
  three providers; the same-name race was not attempted live (UNVERIFIED).
- **Remaining risk.** If the same-named twin lands in an _earlier_ DOM update than the real chip,
  it can still take the slot; identity is name-based because provider chips expose only names.

## UI and versioning

- Partial-inspection wording, text-only loss wording (“layout, formatting, pictures and charts
  are lost”), generic incomplete heading, new failure-code texts, `fileReason_preview`; EN and ES.
- Version 0.5.1 (package, lockfile, manifest, `VERSION`). `.prettierignore` covers generated
  evidence.
