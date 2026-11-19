# Before / after results

Before: Codex evaluation of `9f7864f` (0.5.0), 18 Nov 2026 (`../boundry-evaluation/`). After:
`remediation/0.5.1` at the commit that adds this file. Ground truth was not edited: the policy
matrix harness regenerated `01-ground-truth.json` byte-identical to the original, and the corpora
are read from the evaluation folder unchanged. Each population is reported separately; the rows
have different units and must not be summed into one rate.

## 1. Original 99-file corpus (9 formats × 11; 72 sensitive, 27 clean)

| Measure                                        | Before                       | After                         |
| ---------------------------------------------- | ---------------------------- | ----------------------------- |
| Expected categories and policy                 | 99/99                        | 99/99                         |
| False positives / false negatives (file level) | 0 / 0                        | 0 / 0                         |
| Clean files delivered as originals             | 21/27                        | 21/27                         |
| Clean files withheld (incomplete inspection)   | 6 (reason shown: `embedded`) | 6 (reason shown: `preview`)   |
| Copies generated                               | 78                           | 78                            |
| Native same-format copies                      | 76                           | **78**                        |
| Markdown alternatives                          | 2 (DOCX-11, XLSX-11)         | **0**                         |
| Copies parseable by independent readers        | 78/78                        | 78/78                         |
| Copies with a residual expected value          | 0                            | 0                             |
| Missing clean anchors / dangling references    | 0 / not checked              | 0 / 0                         |
| PPTX-11 picture                                | removed                      | removed (by policy, reported) |

## 2. Expanded 30-file corpus (DOCX/PDF/XLSX × 10)

| Measure                                       | Before                                                      | After                  |
| --------------------------------------------- | ----------------------------------------------------------- | ---------------------- |
| Correct category and policy                   | 27/30                                                       | **30/30**              |
| Compact-phone false negatives                 | 3 (DOCX, PDF, XLSX)                                         | **0**                  |
| Copies generated / native                     | 24 / 24                                                     | 26 / 26                |
| Copies with a residual sensitive value        | **1** (DOCX-COMPACT_PHONE)                                  | **0**                  |
| Originals delivered unchanged                 | 6 (4 clean PDF/XLSX + **2 undetected compact-phone files**) | 4 (the clean PDF/XLSX) |
| Clean DOCX withheld (thumbnail), copy offered | 2                                                           | 2 (reason `preview`)   |

## 3. Targeted policy matrix (28 cases)

| Measure                       | Before       | After  |
| ----------------------------- | ------------ | ------ |
| PASS                          | 26           | **28** |
| FAIL                          | 2 (P19, P20) | 0      |
| Phone recall (12 phone cases) | 10/12        | 12/12  |
| False positives               | 0            | 0      |

## 4. Existing 28-prompt development corpus

| Measure                  | Before                       | After                               |
| ------------------------ | ---------------------------- | ----------------------------------- |
| Prompt-level TP/FP/TN/FN | 16 / 0 / 11 / 1              | 16 / 0 / 11 / 1                     |
| Miss                     | `known-miss-short-unlabeled` | same (kept; documented unsupported) |

## 5. Original regression suites

| Suite                               | Before                    | After                                                                            |
| ----------------------------------- | ------------------------- | -------------------------------------------------------------------------------- |
| Unit and integration (pre-existing) | 549 passed                | all pre-existing suites pass; 3 expectations changed with the behaviour (see §9) |
| Controlled Chromium (pre-existing)  | 104 passed (100 in scope) | all pass; 1 test rewritten (DOCX picture now native)                             |

## 6. New regression suites

| Suite                             | Tests                                                                | Result                   |
| --------------------------------- | -------------------------------------------------------------------- | ------------------------ |
| `tests/unit/phone.test.ts`        | 58                                                                   | PASS                     |
| `tests/unit/short-token.test.ts`  | 20                                                                   | PASS                     |
| `tests/unit/fidelity.test.ts`     | 15                                                                   | PASS                     |
| `tests/unit/runtime.test.ts`      | 22                                                                   | PASS                     |
| `tests/e2e/runtime.spec.ts`       | 13 (each looped)                                                     | PASS                     |
| `tests/e2e/identity.spec.ts` (+1) | 1                                                                    | PASS                     |
| **Totals after**                  | 664 unit/integration, 118 browser (4 modelled Copilot, out of scope) | PASS, 0 skipped, 0 flaky |

`npm run verify` (typecheck, lint, format, unit, both builds, Playwright, evaluation) exit 0.

## 7. Controlled upload-receiver tests

Existing `files.spec.ts`, `formats.spec.ts`, `docx.spec.ts` and the new `runtime.spec.ts` decode
the bytes that reach the intercepted provider request or the loopback receiver: only clean
originals or verified copies arrive; sensitive originals never do; cancelled, failed and timed-out
attempts deliver nothing. Runtime spec on the 0.5.0 build: 5/13 pass; on 0.5.1: 13/13.

## 8. Actual Edge integration

Before (0.5.0, evaluation addendum): visible interception PASS on all three providers; 5 file
cases PARTIAL (“isolated sanitizer unavailable”); 1 native DOCX copy PASS after reload; network
receipt UNVERIFIED.

After (0.5.1, 19 Nov 2026): the user's Edge, reloaded unpacked build, driven through the Claude in
Chrome connector. Each file was set on the provider's own "attach files" input (the same `change`
path as a picker selection; drag-and-drop and paste were not exercised). Every dialog was cancelled
or the attachment removed; no message was sent. Synthetic files from the evaluation folder.

| File                               | Expected                                       | ChatGPT | Claude | Gemini |
| ---------------------------------- | ---------------------------------------------- | ------- | ------ | ------ |
| `case-07.txt` (clean)              | attaches                                       | PASS¹   | PASS   | PASS   |
| `case-02.docx` (phone, email)      | blocked; native `.docx` copy offered           | PASS²   | PASS   | PASS   |
| `docx-compact_phone.docx`          | phone found (missed in 0.5.0); native copy     | PASS    | PASS   | PASS   |
| `pdf-ssn.pdf` (20 pages)           | SSN; native PDF copy (sanitizer failed before) | PASS    | PASS   | PASS   |
| `xlsx-mixed.xlsx` (2,000 rows)     | SSN + email; native `.xlsx` copy (same)        | PASS    | PASS   | PASS   |
| `case-11.docx` (email, picture)    | native copy, pictures removed (was Markdown)   | PASS    | PASS   | PASS   |
| `case-07.docx` (clean + thumbnail) | "could not be fully inspected", reason preview | PASS    | PASS   | PASS   |

¹ "File scanned. No sensitive information detected." shown; on Claude and Gemini the chip appeared
and the transient notice had gone by the screenshot. ² **Attach sanitized copy** put
`case-02.boundry-redacted.docx` in the composer (ChatGPT displayed it as `…(1).docx`, its own
duplicate-name suffix); it was then removed unsent.

"Isolated sanitizer unavailable" appeared **0 times in 21 attempts** (0.5.0: 5 PARTIAL). The
installed version was not read from the extensions page; the build is identified by behaviour that
only 0.5.1 has (compact-phone detection, `preview` reason, native DOCX copy with pictures removed).
Not covered live: same-name attachment identity, cancellation mid-job, drag-and-drop/paste, and
what the provider received (UNVERIFIED). See [SECURITY-VERIFICATION.md](SECURITY-VERIFICATION.md) §2.

## 9. False-positive / false-negative and fidelity changes

- FN removed: 5 phone cases (P19, P20, 3 compact phones). FN kept: 1 short token (by decision).
- FP: none introduced on any corpus. Repo-text scan (729k characters): the new phone rules match
  only example phones in documentation. Known WARN-level FP risk: a message consisting only of a
  NANP-valid 10-digit ID; broad labels next to NANP-shaped numbers (“please call regarding
  2025550147”).
- Test expectations changed with behaviour, not relaxed: DOCX picture tests now assert a native
  copy with no media and no `w:drawing` (stronger than before); a cancelled copy reports
  `cancelled` instead of `timeout`; one runtime unit case moved from “fallback on the page” to
  “withheld” after the independent review.
- Fidelity: DOCX-11 and XLSX-11 moved from Markdown to native (pictures removed; XLSX chart kept).
