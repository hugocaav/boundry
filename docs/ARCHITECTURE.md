# Architecture

Boundry is a Manifest V3 browser extension built with **WXT** and **TypeScript**. Everything runs locally in the browser with no external network access (`connect-src 'self'`).

## High-Level Flow

```text
AI Chat Page (content script at document_start)
 ├── src/adapters/          Finds composer, Send/Stop buttons, attachment chips, and AI replies
 ├── src/protection.ts      Intercepts Enter / click / submit / paste before page handlers
 ├── src/core/              Runs deterministic detection, policy, and redaction
 ├── src/vault/             Maps placeholders in RAM and unmasks AI responses in the DOM
 ├── src/ui/                Renders isolated Shadow DOM review dialogs, notices, and status badge
 └── src/files/gate.ts      Quarantines file picker, drop, and paste events before the page sees them
        │
        ▼ (runtime messaging)
 Background Service Worker (entrypoints/background.ts)
 └── Offscreen Document (entrypoints/offscreen/)
        └── Terminable Web Worker (entrypoints/sanitizer.ts)
              ├── File inspection (PDF, OOXML, CSV, JSON, text, image metadata & offline OCR)
              ├── Same-format sanitized copy generation
              └── Independent zero-leak re-inspection
```

## Core Modules

### Detection & Policy (`src/core/`, `src/profile.ts`, `src/compliance/`)

- **`src/core/detector.ts`**, **`ssn.ts`**, **`phone.ts`**: Deterministic pattern matching for SSNs (dashed and context-labelled), email addresses, NANP and international phone numbers, Luhn-valid payment cards, password assignments, known API key prefixes, Bearer tokens, private key blocks, and custom company terms (whole-term, case- and accent-insensitive).
- **`src/profile.ts`**: Applies the fixed policy table (`BLOCK` vs. `WARN`), JWT detection, conservative high-entropy token rules, and windowed scanning (`assessFile`) for large documents.
- **`src/compliance/packs.ts`**: Optional local rule packs (**HIPAA**, **Dev/SecOps**, **PCI-DSS**, **Legal/NDA**) merged cleanly into detection without external calls.

### Site Adapters (`src/adapters/index.ts`)

- One declarative configuration per supported host: **ChatGPT**, **Claude**, **Gemini**, **Copilot**, and **Microsoft 365 Copilot**.
- Handles plain `<textarea>`, `ProseMirror`, `Quill`, and `Lexical`/inline `contenteditable` editors.
- If a page's layout changes and no single composer or Send control can be recognized, Boundry fails closed and displays **Boundry unavailable**.

### Message Protection (`src/protection.ts`)

- Registers capture-phase listeners (`keydown`, `click`, `submit`, `paste`) at `document_start`, before host scripts run.
- Ties each approval to a snapshot `(editor, route, text, settings revision)`.
- `BLOCK` findings cannot be bypassed; `WARN` findings allow one-attempt approval only.
- Redaction updates the draft in place and never submits automatically.

### Session Vault & Live DOM Unmask (`src/vault/`)

- **`session-vault.ts`**: Maintains a RAM-only bidirectional map of consistent placeholders (`[EMAIL_1]`, `[PHONE_1]`, etc.) per tab session.
- **`unmask.ts`**: Observes assistant response containers and renders placeholders by default and reveals originals on request in closed shadow roots, with floating **Show masked / Show real** and **Clear vault** controls.

### Isolated File Airlock (`src/files/`, `entrypoints/offscreen/`, `entrypoints/sanitizer.ts`)

- **`gate.ts`**: Intercepts file input, drag-and-drop, and clipboard paste events in the capture phase, snapshots file bytes, clears the input immediately, and only re-delivers approved or sanitized bytes.
- **`isolate.ts`** & **`protocol.ts`**: Sends file bytes to a terminable Web Worker inside a Chrome offscreen document with strict timeouts (`30 s` inspect / `60 s` copy build) and automatic recovery if the offscreen document is recycled.
- **`receipts.ts`**: Generates zero-secret JSON audit receipts containing original and sanitized SHA-256 hashes, category counts, and verification status.

## Storage & Permissions

- **Permissions:** `storage`, `offscreen`.
- **Host matches:** Only the supported AI chat origins listed in `wxt.config.ts` and `entrypoints/content.ts`.
- **Stored locally (`chrome.storage.local`):** `enabled`, `terms`, `packs`, `vaultEnabled`, `language`, and 30-day per-day event/category counts.
- **Enterprise policy (`chrome.storage.managed`):** Optional read-only policy override for IT deployments via [managed storage](../public/managed-schema.json). Boolean fields lock the corresponding controls. Managed terms take priority within the 50-term limit. Packs are additive. The panel edits personal lists only.
- **Excluded from persistent extension logs:** Prompt text, file contents, vault mappings, or detected sensitive values.
