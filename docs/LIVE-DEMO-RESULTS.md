# Live Edge verification — 2026-10-22

> **Historical evidence.** Live results for Boundry 0.2.x, kept as recorded. They do not cover later features or versions.

## 0.2.2 follow-up: user-reported SSN miss

The user reported that a compact SSN in the sentence `mi SSN es …` was transmitted in 0.2.1. Earlier live acceptance covered `SSN: …` and must not be interpreted as comprehensive SSN detection. The detector required the value immediately after the SSN label; connecting words `es` and `is` caused a miss.

Version 0.2.2 uses bounded nearby Spanish/English SSN context rather than fixed sentence templates. The consolidated coverage update also handles supported Unicode digits, natural-language token assignments and internationalized email, with exact punctuation-preserving redaction. Regression tests use fictional values, verify exact redaction ranges and verify blocked/sanitized browser request bodies. No value from the user's screenshot is retained in these tests or retransmitted.

The new version is compiled. The consolidated update passed 282 unit/integration tests (including a 132-case variation matrix) and 35 actual-extension isolated browser tests. Types, lint, production builds, formatting and synthetic evaluation also completed. The small evaluation corpus retains one known miss: a short unlabeled token. The final `demo-coverage-1` marker was verified in personal Edge, and scoped live acceptance passed. Personal Edge reload and scoped live verification of the consolidated build are complete.

### Final 0.2.2 live checks

| Check                                                                               | Result                                                                                       |
| ----------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| Compact Spanish SSN with `es`, long phrase, JSON, label after value, Unicode digits | Blocked; zero generation submissions for each tested variant                                 |
| Spanish low-entropy token assignment and known token                                | Blocked; zero generation submissions                                                         |
| Mixed SSN, internationalized email and token                                        | Blocked; zero generation submissions                                                         |
| Mixed redaction                                                                     | Exact reviewed text preserved; zero generation submissions before explicit Send              |
| Explicit sanitized send                                                             | One request; exact reviewed body, original values absent; normal OK response                 |
| Internationalized email                                                             | Zero requests before approval; one exact request after approval; repeat requires new consent |
| Safe invoice number                                                                 | One exact request and normal OK response; unrelated number not misclassified                 |

Derived counts and booleans are in `results/coverage-live-0.2.2.json`. Inspection used enabled CDP Network events, untruncated cursor reads and real positive-control requests. No raw headers, cookies or unrelated prompt bodies were exported. The screenshot is `results/edge-0.2.2-proof.png`. The Spanish scope explanation is `COBERTURA-DEMO.md`.

## Earlier 0.2.1 scoped evidence

Current build: **Boundry 0.2.1**, `demo-send-fix-1`, user Microsoft Edge Profile 2. Tests used the authenticated user browser, with synthetic text only. No in-app browser was used. Machine-readable evidence: `results/chatgpt-live.json`.

| Check                                                      | Result                                                                                                    |
| ---------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| Unit/integration                                           | 129 passed                                                                                                |
| Actual-extension isolated browser suite                    | 29 passed                                                                                                 |
| Protection active and normal ChatGPT response              | Passed in 0.2.1; user confirmation and visible assistant response                                         |
| SSN Enter/click, known token, possible token, mixed values | Passed in 0.2.1; zero generation requests in each scoped attempt                                          |
| Redact draft without Send                                  | Exact sanitized draft; zero generation requests                                                           |
| Explicit sanitized Send                                    | Exactly one generation request; exact reviewed text; original SSN absent                                  |
| Email before/after approval                                | Zero generation requests before; exactly one request with the exact synthetic email prompt after approval |
| Repeat email consent                                       | Passed in 0.2.1; repeat attempt warns again, zero generation requests                                     |
| Two actual Edge windows                                    | Independent reviews/approvals observed in 0.2.0; automated page isolation in 0.2.1                        |

The response-loading regression is resolved in the tested flow. In 0.2.0, ordinary clicks could match Send when neither side of the comparison contained a button. Version 0.2.1 requires an actual Send button; a dedicated browser regression covers this case. The user confirmed normal replies with protection enabled.

Network inspection initially failed during automated navigation. It subsequently became available on an already loaded user tab. `Network.requestWillBeSent` cursor reads were not truncated and had no further pages. A real `POST /backend-api/f/conversation` request was captured as a positive control. Its `messages[].content.parts` exactly matched the sanitized draft. Only synthetic test text and derived counts/booleans were retained; authorization headers and cookies were not exported.

These earlier core-flow results remain historical evidence for the tested examples; the later user-reported miss limits their interpretation. These checks do not establish universal protection: autosave, direct network calls, unrecognized send paths, voice, previous-message edits and uploaded file contents are outside coverage. Heuristic detection can miss secrets and produce false positives. The reports distinguish final-build network checks from earlier window/UI checks.

Final live screenshot: `results/edge-0.2.1-proof.png` (active protection and successful assistant response).
