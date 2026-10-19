# Verification and measured results

## Repeatable commands

```powershell
npm ci
npx playwright install chromium
npm run verify
npm audit
```

`verify` checks TypeScript, ESLint, formatting, core tests, production builds, actual-extension browser tests and evaluation. Machine-readable summaries: [tests.json](results/tests.json), [evaluation.json](results/evaluation.json), [ChatGPT probe](results/chatgpt-probe.json). Raw test runner JSON lives in ignored `test-results/`.

## Test strategy

Unit tests cover structurally valid/invalid SSNs, compact/context forms, ASCII emails, identifiable phones, Luhn cards, explicit/known credential patterns, password policy/status context, full quoted passphrase redaction, private key blocks, Unicode offsets, repeated findings, organization boundaries, empty/long prompts and the 100,000-code-unit cap. Redaction tests cover overlap, containment, adjacency, ordering, invalid ranges, idempotence and preserving undetected names. Policy tests verify precedence, overrides and malformed configuration.

Integration tests exercise all eight demo scenarios through detector → policy → redaction → second assessment, plus partial redaction that leaves a BLOCK.

Browser tests sideload the actual production MV3 extension into isolated Playwright Chromium persistent contexts. The controlled receiver is a real HTTP endpoint that accepts all input absent the extension. Tests check no POST occurs for blocked text, and inspect actual transmitted sanitized bodies. They also cover Enter/Send/form events, repeats, contenteditable replacement, SPA/form changes, Shift+Enter, IME composition, stale consent, residual blocking redaction, host input mutation, oversized text, Escape/focus, policy updates, deliberate disabling, invalid stored settings, storage privacy, no third-party requests in the tested flow, popup and full browser restart persistence.

The restart test keeps its synthetic-only Chromium profile in ignored `work/` to avoid Windows path-length problems. It never uses a personal profile. Tests are serialized because they share a loopback receiver. Screenshots on failure and intentional captures contain synthetic values only; traces are disabled. Do not substitute real customer information into tests.

## Current results

The completed validation run is recorded in `results/tests.json`. The initial suite has 101 core unit/integration cases and 26 browser cases. Earlier defects found during development (quoted JSON passwords, full quoted passphrase coverage, natural-language password status, and a Windows test-profile path issue) were corrected and regression-tested. Final failed/skipped counts are taken from the runner summary rather than inferred from a build.

Production extension and demo builds, strict TypeScript and lint checks are required independently of test success. `npm audit` reported zero advisories in the installed dependency set on October 19, 2026; this is not a security audit of the product.

## Evaluation dataset and formulas

`tests/evaluation/corpus.ts` contains **60 hand-labeled synthetic prompts**: 38 positive, 22 negative. Positive means at least one sensitive entity category is present, not that a real secret is valid. The corpus includes public test card numbers, fictional personal/credential values, safe discussions, structural invalids, organization terms and known coverage gaps. It is small, intentionally constructed and informed by development; it is **not held-out data** or a production accuracy estimate.

Prompt-level measurements from the current detector:

| Measure                              | Actual value  |
| ------------------------------------ | ------------- |
| True positives / false positives     | 36 / 0        |
| True negatives / false negatives     | 22 / 2        |
| Precision = TP / (TP + FP)           | 100%          |
| Recall = TP / (TP + FN)              | 94.74%        |
| False-positive rate = FP / (FP + TN) | 0%            |
| False-negative rate = FN / (FN + TP) | 5.26%         |
| Category micro precision / recall    | 100% / 95.24% |

Category measurements compare sets per prompt; repeated values count once per category. These metrics do not assess exact span boundaries, all redaction utility, policy appropriateness or every undetected type. Relevant exact-span/redaction regressions are separately unit-tested.

Residual misses are retained in the corpus and report: an internationalized email address and an unconfigured restricted project name. An unconfigured concept cannot be recovered by literal organization rules. Names, dates of birth and full-document confidentiality are outside the labeled categories; excluding them from these metrics does not imply protection.

## Latency

`npm run evaluate` measures Node.js detector time on this Windows x64 machine with Node 24.11.1 and default organization rules. Each safe-text length uses 20 warm-ups and 100 samples. Median/p95 for 100, 1,000, 10,000 and 100,000 characters, plus a single 90,000-character/5,000-finding stress run, are saved in `evaluation.json`. Values vary between runs. This excludes browser event, UI, storage and editor-update latency; it is not an employee-experience benchmark.

## Browser and provider limitations

Screenshots in `docs/screenshots/` were captured from the actual extension and demo at desktop and 390-pixel mobile viewport sizes, then visually inspected for wrapping, focus, layout and readable controls. Native browser popup panels, actual Chrome/Edge manual installation and screen readers have not been manually exercised. Automated Chromium loading and extension-page rendering are verified.

The fresh-browser ChatGPT probe on October 19, 2026 returned **“Just a moment…”**, with no recognized composer. It stopped there without bypassing access restrictions. **Real-provider Test H is not passed.** No authenticated account, actual ChatGPT Send path, provider-side editor synchronization or provider redaction submission has been verified. Claude/Gemini and files are unimplemented.

## Manual ChatGPT checklist before claiming support

1. In your normally authenticated Chrome profile, install/reload Boundry and reload ChatGPT. Confirm the popup recognizes the composer and label the adapter experimental.
2. With synthetic content only, inspect browser Network activity. Test SSN and synthetic token Enter, Send click and any form path; confirm warning **before** a conversation/transmission request and no sensitive body reaches the provider.
3. Test repeated attempts, Shift+Enter, IME, new chat/navigation and composer replacement. A warning after a request is a failure.
4. Verify redaction updates both visible text and provider editor state, then inspect the actual sanitized request. Stop if state diverges.
5. Verify WARN consent, settings changes, missing-composer status and extension reload. Record exact Chrome/provider/date and unsupported paths. Do not inspect or export unrelated personal conversations or cookies.

These steps require a user-authorized authenticated browser session; the automated fresh-profile probe does not satisfy them.
