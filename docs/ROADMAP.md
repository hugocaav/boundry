# Roadmap and research opportunities

## Implemented in v0.1

Local detector; independent policy/redaction engines; strict JSON organization rules; MV3 extension; shadow modal; popup/settings; actual HTTP demo receiver; unit/integration/browser tests; restart persistence; measured synthetic evaluation. ChatGPT is experimental code with a recorded access-limited unsuccessful probe.

## Before a provider pilot

1. Manually validate current authenticated ChatGPT Enter/Send/form paths in Chrome. Exercise editor-state synchronization, SPA changes and repeated attempts. Use synthetic fixtures and network inspection. Record exact browser/provider/date. Selectors alone do not prove coverage.
2. Improve visible status for missing/changed composers and redaction write failures. Never equate installed extension with whole-site protection.
3. Assemble an independently labeled, larger corpus with separate development and held-out sets. Measure exact entity spans, category errors, policy decisions and redaction completeness. Include multilingual text, multiline secrets, ambiguity, obfuscation and dense inputs.
4. Validate actual stable Chrome and Edge, keyboard/screen-reader usability, managed browsers, updates/reloads, storage failures and incognito.

## After core reliability

- Internationalized email/phone and contextual secret detection, with measured false-positive tradeoffs.
- Local aggregate decision counters with explicit retention; never prompt/credential values.
- Easier policy editor, validated import/export and administrator-managed deployment.
- Synthetic pilot with a small organization, measuring warning comprehension and disruption.
- Claude/Gemini only after each adapter meets equivalent transmission tests.

## Deliberately unimplemented

Cloud backend/database, remote classification, local LLM, file/OCR inspection, native apps, network enforcement, centralized telemetry, store publication, managed policy deployment and tamper resistance. No production deployment or store submission occurred. Public release/licensing is a separate decision; repository remains private.

## Proposed research

| Question                            | Method                                             | Measure                                            |
| ----------------------------------- | -------------------------------------------------- | -------------------------------------------------- |
| How well does detection generalize? | Independent synthetic/consented labels             | Per-category span precision/recall and error rates |
| Do contexts reduce disruption?      | Rule ablation on frozen data                       | Error changes and warning count                    |
| Does redaction preserve utility?    | Human-rated paired synthetic prompts               | Utility ratings and residual sensitive spans       |
| What is latency cost?               | Fixed hardware/browser, warm/cold and dense inputs | Median/p95 scan and interaction latency            |
| Are warnings understandable?        | Consented usability study                          | Correct next action, comprehension and time        |
| Can small teams maintain policies?  | Timed configuration tasks                          | Success rate and maintenance effort                |

These are future studies. The current 60-case corpus does not establish organizational effectiveness or broad DLP coverage.
