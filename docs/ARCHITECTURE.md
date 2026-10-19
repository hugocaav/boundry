# Boundry v0.1 architecture

## Data flow and trust boundaries

```mermaid
flowchart TD
    A[Recognized composer: transient text] --> B[Capture: Enter, click, submit]
    S[Validated Chrome local policy] --> C
    B --> C[Local detector: categories and UTF-16 ranges]
    C --> D[Policy: BLOCK > REDACT > WARN > ALLOW]
    D -->|ALLOW| E[Original supported submission]
    D -->|WARN / REDACT / BLOCK| F[Shadow DOM warning: categories only]
    F -->|Cancel or edit| A
    F -->|Redact current text| G[Merge ranges and replace detected values]
    G --> H[Write composer and verify readback]
    H --> C
    F -->|WARN consent for exact reviewed text| E
    E --> I[Intended destination: demo or AI website]
```

There is no classification backend. The extension never sends a prompt through runtime messaging or records prompt/finding values in storage. The website already owns its composer: the extension cannot hide typed text from it or prevent unrelated site telemetry. Protection applies to the specified DOM operations only.

## Modules

| Module                           | Responsibility                                                              |
| -------------------------------- | --------------------------------------------------------------------------- |
| `src/core/types.ts`              | Categories, findings, decisions and labels                                  |
| `src/core/detector.ts`           | Bounded deterministic detection, checksums, contexts and organization terms |
| `src/core/policy.ts`             | Defaults, strict parsing and decision precedence                            |
| `src/core/redactor.ts`           | Validate, sort and merge ranges; replace without duplicating text           |
| `src/core/assess.ts`             | Orchestration; fail closed on errors/oversized text                         |
| `src/adapters/index.ts`          | Approved host/port resolution, composer/send lookup, text reads/writes      |
| `src/protection.ts`              | Synchronous gate, warning state and restricted replay                       |
| `src/ui/dialog.ts`               | Native modal inside Shadow DOM; no prompt rendering                         |
| `src/settings.ts`                | Chrome storage and change subscription                                      |
| `entrypoints/content.ts`         | `document_start` installation and lifecycle cleanup                         |
| `entrypoints/background.ts`      | Minimal MV3 worker; no prompt handling                                      |
| `entrypoints/popup/`, `options/` | Status and policy editor                                                    |
| `demo/`                          | Fixture UI and actual loopback HTTP receiver                                |

## Detection contracts

The detector accepts at most 100,000 UTF-16 code units and validated organization rules. Findings are sorted and deterministic, with offsets, category, confidence, severity, rule ID and static explanation. No finding includes the matched value. IDs encode rules/offsets rather than hashes of sensitive values. A structural match is not proof of a live credential or real identity.

Credential severity is critical; SSNs, cards and organization identifiers are high; general contact details and phrases have lower severity. Policy decisions remain independent. Confidence is heuristic, not a calibrated probability.

Organization rules support ASCII case folding with stable offsets, literal phrases and prefixes followed by digits. Boundaries reduce matches inside other tokens. Limits: 32 rules, 100-character phrases, 3–32 character ASCII identifier prefixes. No user regex execution. Internationalized detection remains limited.

## Configuration and startup

JSON contains organization, category decisions and optional rules. Missing decisions inherit defaults. Unknown fields/decisions, invalid types and duplicate rule IDs reject the whole configuration. Invalid stored settings restore enabled defaults. Storage read failure leaves the initialized gate closed. Changes close stale dialogs. A change subscription is established before the initial read, with a revision counter to prevent stale initialization overwriting updates.

Each finding contributes a decision; the strongest wins. WARN cannot override BLOCK. Deliberately changing a category to ALLOW is supported. This prototype has no immutable minimum restrictions or administrator enforcement.

## Gate and consent

Capture listeners on `window` are installed at `document_start`. Supported events scan current composer text synchronously before downstream handlers. Non-ALLOW decisions cancel the event with `preventDefault` and `stopImmediatePropagation`. ALLOW continues the original host operation. No cached verdict survives an edit.

Delegated listeners and fresh adapter lookup survive ordinary SPA navigation and composer replacement without polling unrelated content. Shift+Enter and composing/IME Enter remain editor operations. Submit events still pass through the gate. Native `form.submit()`, which emits no submit event, is unsupported.

Only WARN offers **Send anyway**. Consent binds the reviewed text and settings object, exists solely during synchronous button replay and is removed in `finally`. Replayed click/form events still scan. Changed content or a stronger verdict cannot reuse consent. Asynchronous host submission may warn again.

## Redaction and controlled editors

Ranges are checked, sorted and merged when overlapping. Adjacent matches stay separate. Mixed-category overlaps use `[REDACTED_SENSITIVE]`; single-category ranges use named placeholders. The gate re-scans current text when redaction is selected, avoiding stale offsets.

Textareas use the native value setter and input/change events. Contenteditable uses `insertText` for editor input/undo handling without HTML injection. This editing API is deprecated and must be verified on each real provider. Failed write/readback leaves the prompt unsent. On the next animation frame, the gate confirms the same composer, exact sanitized text and an ALLOW re-evaluation, then clicks its recognized Send button. That click also passes through the gate. Residual findings receive no bypass.

## UI, permissions and retention

The modal `dialog` lives in Shadow DOM. It renders static text/categories with `textContent`, never prompt values or injected HTML. Native focus containment, visible focus, Escape cancellation and focus restoration support keyboard access. Shadow DOM reduces style conflicts but is not an authenticity or anti-tampering boundary. Screenshots contain fictional fixtures only.

- `storage`: validated local configuration; no synced prompt data.
- `activeTab`: temporary active-page status lookup; no history collection.
- Site access: ChatGPT domains and HTTP localhost/127.0.0.1. Manifest matching covers all loopback ports, but runtime activation is restricted to 4173.
- No `tabs`, `history`, `webRequest`, unrestricted host wildcard, remote code or telemetry permissions.
- Status messages contain no prompts; the content script recognizes only the status message type.
- No prompt bodies, credential values or event histories in extension storage. Aggregate counters are unimplemented.
- Current text and findings exist transiently in browser memory. JavaScript cannot promise secure memory erasure.

The demo sends accepted text to its explicit intended loopback receiver. It binds to `127.0.0.1`, checks request format/size and present Origin headers, and retains only canonical fictional fixtures or an omission marker, up to 50 RAM entries. Restarting clears them. No prompt file/console logging, database or remote destination. It is a test fixture, not deployment infrastructure; static demo builds exclude the receiver.

## Security assumptions

The target is accidental disclosure through cooperating supported text composers. Browser/extension integrity and valid settings are assumed. Malicious host scripts, autosave, direct networking, deliberate evasion, extension disabling, attachments, iframe composers, native apps and semantic confidentiality are outside scope. A recognized selector cannot establish complete provider protection; authenticated manual checks must precede that claim.

## Official references consulted

- [WXT content scripts](https://wxt.dev/guide/essentials/content-scripts) and [entrypoints](https://wxt.dev/guide/essentials/entrypoints); installed package exports were inspected for exact import paths.
- [Chrome Storage API](https://developer.chrome.com/docs/extensions/reference/api/storage).
- [Playwright extension testing](https://playwright.dev/docs/chrome-extensions), including persistent contexts and bundled Chromium.
