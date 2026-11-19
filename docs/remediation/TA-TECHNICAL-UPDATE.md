# Boundry 0.5.1 — technical update for the Cybersecurity Clinic

**Scope.** Remediation of the defects found in the 18 November 2026 evaluation of Boundry 0.5.0
(commit `9f7864f`). All tests used synthetic data. Copilot was excluded.

## What was found

The evaluation confirmed missed phone numbers (an unformatted US number, a spaced UK mobile, and
“Emergency contact: 2025550147” in Word, PDF and Excel), one missed short unlabelled token, six
clean Office files that could not be passed through, two documents that fell back to Markdown, a
lost picture in PowerPoint, an intermittent “isolated sanitizer unavailable” failure in Edge, and
an inspection timeout that did not cover the whole operation.

## What was fixed and why the bugs occurred

- **Phones.** The detector only knew separated US numbers, `+` numbers without spaces, and
  compact numbers right after “phone/tel”. It now also recognises spaced international numbers,
  numbers whose nearest label is a telephone word (identifier labels such as invoice, order or
  account win when nearer), numbers under a “Phone” column header, and a message that is only a
  US number. Result: all five confirmed misses detected; no new false positives on either corpus.
- **Clean Office files.** Their only uninspected parts are a preview thumbnail and printer
  settings. These cannot be read safely (the thumbnail is an image of a possibly older version),
  so the original is still withheld, but the dialog now names the exact reason instead of
  implying the file is clean, and offers the verified copy without those parts.
- **Word and Excel fidelity.** Word refused any picture; Excel did not recognise drawings written
  with a default XML namespace. Both now produce native copies with the pictures removed and
  disclosed (the Excel chart is kept). PowerPoint pictures are still removed by policy.
- **Sanitizer reliability.** In controlled Chromium we reproduced several ways the 0.5.0 runtime
  reported “unavailable”, including the build folder being rewritten while the extension was
  loaded — which happened during the evaluation session. The background now verifies the
  offscreen document answers before each job, replaces a dead one, retries start-up/transport
  failures once, and reports a specific reason (for example “Boundry was updated; refresh this
  page”). The exact cause in Edge was not reproduced.
- **Timeouts.** The initial inspection now runs in the same terminable worker as copy generation,
  with hard 30 s / 60 s budgets. Timeouts and crashes never release an original.
- **Attachments.** A same-named file arriving through an unchecked path together with a checked
  one can no longer inherit its approval.

## Evidence

- `npm run verify` passes: 664 unit/integration and 118 browser tests (real extension, modelled
  provider pages), typecheck, lint, format and builds.
- Targeted policy matrix 28/28 (was 26/28); 99-file corpus 99/99 with 78 native copies and no
  Markdown (was 76 + 2); expanded corpus 30/30 (was 27/30) with no residual values (was 1).
- 104 generated copies parsed by independent Python readers with zero residual expected values,
  zero missing clean text and zero broken references.
- A separate read-only reviewer found nine issues in the remediation itself; seven were fixed with
  tests and two are documented.

## What remains unsupported

OCR and image redaction; encrypted, legacy-Office and archive files; embedded objects, macros,
external data; PDF images, scripts and unusual fonts; unlabelled compact phones inside text;
unlabelled short random tokens (blocking them would overblock ordinary IDs). Attachment identity
still relies on file names shown by the provider.

## Real AI platforms

The 0.5.0 evaluation observed visible interception and dialogs in ChatGPT, Claude and Gemini in
Edge, plus the sanitizer failure. On 19 Nov 2026, 0.5.1 was run in Edge on all three with seven
synthetic files each: every visible outcome matched the controlled tests, native copies were
offered for DOCX, PDF and XLSX, and the sanitizer failure did not occur in 21 attachments (one
session). No message was sent. No claim is made about
provider-side receipt, autosave or telemetry; a visible dialog does not prove that nothing was
transmitted.

Details: `REMEDIATION-PLAN.md`, `REMEDIATION-CHANGELOG.md`, `BEFORE-AFTER-RESULTS.md`,
`SECURITY-VERIFICATION.md`.
