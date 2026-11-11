# Boundry verification notes

This file is a running history: each section describes the tests added in that version and is kept as written. Current counts are in `results/tests.json`; the current file-protection evidence is in `FILE-PROTECTION.md`. Browser tests use modeled provider pages and are never live-provider verification.

## v0.2

Run `npm run verify`. `docs/results/tests.json` records current runner counts, and `evaluation.json` records the three-category development corpus and detector-only latency. The corpus is small, synthetic, implementation-informed and not a production accuracy estimate. A known miss is retained: short unlabeled secrets. Internationalized email now has explicit positive coverage.

Unit/integration coverage includes legacy detector regression, fixed profile selection, SSN variants, API/Bearer/JWT formats, entropy threshold/exclusions, explicit-context precedence, mixed findings, Unicode ranges, overlap redaction, scan cap and settings migration.

Actual MV3 browser tests run in isolated bundled Chromium profiles, never the personal Edge profile. The optional loopback receiver is independent of the extension. The ChatGPT-shaped fixture uses a contenteditable ProseMirror class, no id and no form; its controlled model reads input events and its routed conversation endpoint captures synthetic transmitted bodies. It is a model, not the real ProseMirror library or ChatGPT backend.

Acceptance coverage: Enter/click/nested icon/form chain, no generic BLOCK bypass, manual-send redaction, exact sanitized bodies, one-operation email consent, stale text/navigation/editor/settings invalidation, multiple pages, duplicate attempts, newline/IME, empty/oversized text, attachment marker rejection, Stop isolation, failure timeout, storage privacy and full browser restart persistence. See individual tests for assertions. Separate real OS windows require live verification; multiple pages alone do not establish that result.

Live results belong in `docs/results/chatgpt-live.json`, with the date, browser, case, observed request count and exact-match booleans. Observe only requests from deliberately synthetic test messages; never export authorization headers, cookies or unrelated conversations. Blocked sends must have zero conversation-generation submissions; sanitized sends must contain precisely the reviewed text and exclude the original values. UI-only observations are not marked as body verification.

Host autosave, direct APIs, attachments not identified by the adapter, unsupported voice/editing/unknown controls and deliberate bypass remain out of scope. Historical screenshots and the old unauthenticated access-challenge report are not current acceptance evidence.

## Coverage expansion after the user-reported SSN miss

`tests/unit/coverage.test.ts` crosses sentence structures with formats and wrappers across all three categories. It checks numeric digit forms, Spanish/English context before and after SSNs, JSON, quotes, newlines, known token families, labeled low-entropy tokens, internationalized email, negative examples and mixed repeated findings. Each positive asserts the exact redacted text, preserving punctuation and Unicode; sanitized output is rescanned where applicable. The browser fixture separately checks exact submitted bodies for representative expanded cases.

The matrix is a deterministic development regression set. Passing it is not proof of detection of every secret or a production recall estimate. Contextual compact SSNs require a label within 80 UTF-16 units in the same sentence, and intervening numbers stop association. Generic nine-digit identifiers remain allowed without SSN context. Tokens below supported length/pattern thresholds, deliberately obfuscated values, semantic confidential prose and unknown transmission channels remain unsupported. Actual Edge acceptance is recorded separately for each build; earlier examples cannot certify new formats.

## v0.3.0 additions

`tests/unit/v03.test.ts` covers the new categories (card, password, private key without token noise, phone), company terms (case-insensitive, whole words, never weakening BLOCK), settings term validation and migration, windowed file scanning past the prompt cap and across window boundaries, and the activity counter (per-day counts, pruning, 7-day summary, message validation that rejects anything carrying free text).

`tests/e2e/v03.spec.ts` drives the real extension against modeled pages: a Gemini page built from the live composer structure (SSN block, safe send, sensitive/clean/review-only text files via file picker, non-text files, drag-and-drop, paste notice), modeled Claude and Copilot composers (block on Enter and click, redact, manual send), company terms set in Settings, and popup activity counts with an export that contains no message text.

Live checks for 0.3.0 are in `results/live-0.3.0.json`: signed-out Gemini showed the block dialog, exact redaction and a normal answer to a safe message (UI evidence; Gemini's send request was not observable for body inspection). ChatGPT presented a Cloudflare human check to automation and was not run; Claude and Copilot require sign-in. Use `docs/TEST-GUIDE.md` for manual checks in your own Edge.

Microsoft 365 Copilot (`copilot.cloud.microsoft`) is modeled from element ids, classes and labels read in a signed-in session: an inline `span` Lexical-style editor inside `#m365-chat-input-shared-container` and a `fai-SendButton`. Chrome cannot natively edit block children of an inline host, so redaction there goes through the editor's paste handler; a separate test confirms that an inline editor which ignores it keeps the draft and reports "editor did not confirm".

A live agent run (ChatGPT, Claude, Gemini, M365 Copilot) found that redaction on M365 Copilot appended the sanitized text instead of replacing the draft: Lexical copies the DOM selection only on the asynchronous `selectionchange`, so a paste dispatched immediately landed at the old caret. Boundry refused to send ("editor did not confirm"), but redaction did not work. The fix waits for `selectionchange` before pasting and lets the confirmation check run for up to 500 ms. `tests/e2e/lexical.spec.ts` reproduces it against the real Lexical library on an M365-shaped `span` root (needs network: `LEXICAL=1 npx playwright test tests/e2e/lexical.spec.ts`); the offline M365 model now imitates the same selection timing and fails with the old behaviour.

**0.3.3, never block silently.** A live demo showed only the paste notice and no dialog. Several paths stopped a send without explanation: site still answering, previous send not yet confirmed, settings still loading, composer not recognized, and (a leak) a send-like button that could not be singled out was not checked at all. Each path now shows the dialog whenever the draft holds sensitive data, and the paste notice clears as soon as the box is emptied. The "never block silently" browser tests fail on 0.3.2 and pass on 0.3.3.

**0.4.0, file protection.** `tests/unit/files.test.ts` and `tests/e2e/files.spec.ts` cover the attachment quarantine, PDF/OOXML extraction, limits and sanitized copies; the exfiltration tests assert both the page-handler boundary and captured upload bodies and fail on 0.3.3. Details and the support matrix: `FILE-PROTECTION.md`.

**0.4.4, stabilization review.** Three confirmed defects and related issues, each with regressions (`tests/unit/stabilization.test.ts`, `tests/e2e/stabilization.spec.ts`):

- A Word part encoded as UTF-16 was decoded as UTF-8 with replacement characters, so an SSN passed as clean and complete. Parts are now decoded as UTF-8 or UTF-16 LE/BE; inconsistent, unsupported or invalid encodings make the file partial. Reproduced on 0.4.3 (`clean, complete, 0 findings`) before the fix.
- A clean attachment approved every later attachment through a global flag. Approval is now bound to the delivery's indicators, composer, route and settings revision. Six browser regressions fail on the pre-fix build.
- File names were only scanned when a sanitized copy was built. They are now part of the first decision; a file whose only finding is its name is offered under a safe name with the same bytes. Reproduced on 0.4.3 before the fix.
- Also covered: merged findings from every pass without double counting, Unicode company-term matching, budgeted extraction (deadline, incremental size limit, cancellation), duplicate zip entries, file-review badge state and activity counts for withheld files, and an unrecognized Send control shown as unavailable.
