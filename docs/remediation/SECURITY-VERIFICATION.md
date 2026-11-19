# Security verification — Boundry 0.5.1 remediation

Synthetic data only. Labels: PASS, FAIL, PARTIAL, UNVERIFIED, BLOCKED, NOT_APPLICABLE.

## 1. Original versus sanitized output

| Check                                                                                                                                                                             | Result                       | Evidence                                           |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------- | -------------------------------------------------- |
| Every generated copy (78 in the 99-file corpus, 26 in the expanded corpus) parses with readers that share no code with Boundry (python-docx, openpyxl, python-pptx, pypdf strict) | PASS                         | `evidence/fidelity/verify.py`, `verification.json` |
| No expected protected value in any zip member (raw bytes, UTF-16, XML text and attributes) or PDF stream/object                                                                   | PASS (0 of 104)              | same                                               |
| Designated clean anchors retained                                                                                                                                                 | PASS (0 missing)             | same                                               |
| No relationship reference left dangling                                                                                                                                           | PASS (0)                     | same                                               |
| A value detected in the original is absent from its copy (DOCX-COMPACT_PHONE regression)                                                                                          | PASS (was FAIL in 0.5.0)     | same                                               |
| Copy rejected if any binary/uninspected part remains (`verifyOffice`)                                                                                                             | PASS (unchanged; unit tests) | `tests/unit/fidelity.test.ts`, `docx.test.ts`      |
| Copies opened in desktop Word/Excel/PowerPoint                                                                                                                                    | UNVERIFIED in this pass      | —                                                  |

The independent check proves absence of _known_ values. It cannot certify absence of values the
detector does not recognise (e.g. an unlabelled compact phone inside prose).

## 2. Browser delivery

| Check                                                                                                                                                                                                                            | Result                                                                                                                                                                                         | Evidence                                                              |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| Controlled Chromium with the real built extension: sensitive originals never reach the page or the intercepted network request; only clean originals, approved WARN originals or verified copies arrive (decoded bytes compared) | PASS (118/118)                                                                                                                                                                                 | `files.spec.ts`, `formats.spec.ts`, `docx.spec.ts`, `runtime.spec.ts` |
| Same-name unchecked attachment arriving with a delivered one is never approved                                                                                                                                                   | PASS                                                                                                                                                                                           | `identity.spec.ts`                                                    |
| Live ChatGPT/Claude/Gemini with 0.5.1                                                                                                                                                                                            | PASS (21/21 visible outcomes, 7 files × 3 providers; no sanitizer failure; one sanitized copy attached on ChatGPT). Same-name identity, drag-and-drop and paste not exercised live: UNVERIFIED | `BEFORE-AFTER-RESULTS.md` §8                                          |
| Provider-side receipt / network non-transmission on live providers                                                                                                                                                               | UNVERIFIED (not observable from the page; a visible dialog is not proof of non-transmission)                                                                                                   | —                                                                     |

Out of scope by design: cloud-drive pickers, site autosave of typed drafts, direct API calls,
native desktop apps, voice. A provider can observe what is typed directly into its editor.

## 3. Failure handling

| Path                                                                                  | Behaviour                                                                                | Result             |
| ------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- | ------------------ |
| Worker timeout, crash, cancellation during inspection                                 | file unscannable, withheld; not re-run on the page                                       | PASS (unit + e2e)  |
| Reply lost after the job was handed over (retried once)                               | withheld                                                                                 | PASS (unit)        |
| Sanitizer cannot start (extension reloaded under the tab, document cannot be created) | same decision computed on the page with soft bounds; past the deadline → unscannable     | PASS (unit + e2e)  |
| Copy failure of any kind                                                              | no copy; reason shown; original withheld; text-only copy only by its own labelled action | PASS               |
| Dead / foreign offscreen document, creation race, document closed mid-job, SW stopped | recovered (ping + recreate once / retry once) or withheld                                | PASS (e2e, looped) |
| Malformed worker reply                                                                | unscannable                                                                              | PASS (unit)        |
| Logging                                                                               | no `console.*` in `src/` or `entrypoints/`; messages carry codes and categories only     | PASS (review)      |

## 4. Resource limits

25 MB per file, 10 files per attempt, 5M extracted characters, 300 PDF pages, ZIP entry/total and
compression-ratio limits (unchanged). Inspection 30 s and copy 60 s hard budgets in the worker,
counted from receipt; page timeout = budget + 5 s; ready 10 s. At most two workers run; every job
has a timer and its worker is terminated on completion. Detector: worst measured adversarial
100k-character window 25 ms (`phone.test.ts` locks three adversarial shapes under 500 ms).
Measured selection-to-dialog times are in `REMEDIATION-CHANGELOG.md` §F.

## 5. Unsupported content (explicit outcomes)

Images and scans (no OCR), encrypted files, legacy Office, RTF, archives: unscannable. Office
thumbnails and printer settings: never inspected; original withheld, copy drops them. Embedded
OLE objects, video/audio, macros, signatures, external data/pivots: no same-format copy. PDF with
images, attachments, JavaScript, XFA or unmapped fonts: no PDF copy. Unlabelled short random
strings (< 24 characters) and unlabelled compact phones inside other text: not detected.

## 6. Independent review

A read-only reviewer examined `git diff 9f7864f` with probes. Confirmed findings and their fixes:

| Finding                                                                                           | Severity          | Status                                                                                   |
| ------------------------------------------------------------------------------------------------- | ----------------- | ---------------------------------------------------------------------------------------- |
| Recursive header walk overflowed the stack on a 12k-row sparse CSV (file → error, prompt → BLOCK) | Medium            | Fixed, test added                                                                        |
| Labelled-token rule BLOCKed identifiers and paths                                                 | Medium            | Fixed; a follow-up automated finding (slash exclusion failing open on base64) also fixed |
| Comma CSV with numeric neighbour / single-column phone lists missed                               | Low–medium        | Fixed                                                                                    |
| Broad words caused WARN false positives                                                           | Low               | Fixed (phone-shaped numbers only)                                                        |
| Dangling picture reference with an unknown namespace                                              | Low               | Fixed (copy refused)                                                                     |
| Alt text of removed pictures kept when it holds no detected value                                 | Low               | Documented                                                                               |
| Base64 on the offscreen thread could starve the ping (P1)                                         | Plausible, medium | Fixed (decode in worker)                                                                 |
| In-page fallback after a lost job (P2)                                                            | Plausible, low    | Fixed (withheld)                                                                         |
| Same-name twin in an earlier DOM update (P3)                                                      | Plausible, low    | Documented                                                                               |

The reviewer also confirmed: only snapshot bytes are delivered; worker replies cannot substitute
bytes; `preview` changes only the reason, not completeness; changed test expectations reflect
deliberate behaviour changes (none weakened); `known-miss-short-unlabeled` still expects `token`.

## 7. Residual security risks

1. Name-based attachment identity (provider chips expose only names).
2. Detection is pattern-based; misses and WARN false positives remain possible.
3. The in-page inspection fallback has only soft time bounds.
4. Live checks of 0.5.1 cover visible outcomes only (one session, 21 attachments); the Edge root
   cause of the 0.5.0 isolation failure is not demonstrated (best match: build folder rewritten
   while loaded), so absence in one session is not proof it cannot recur.
5. Unpacked-development build skew fails closed without a dedicated "reload the extension" message.
