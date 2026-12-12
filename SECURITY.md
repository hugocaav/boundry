# Security Policy

## Security Model

Boundry is designed as a **zero-egress, fail-closed browser guardrail**:

- **Zero external network egress** — Extension pages and workers enforce `connect-src 'self'` via the Manifest V3 Content Security Policy (`wxt.config.ts`). No prompts, files, or telemetry are sent to any server.
- **Minimal host permissions** — Content scripts run exclusively on supported AI chat origins (`chatgpt.com`, `chat.openai.com`, `claude.ai`, `gemini.google.com`, `copilot.microsoft.com`, `copilot.com`, `copilot.cloud.microsoft`, `m365.cloud.microsoft`).
- **Isolated file processing** — File inspection, sanitization, and offline WASM OCR run inside a terminable worker hosted in an offscreen document under strict time and memory budgets (`src/files/limits.ts`).
- **Fail-closed defaults** — Encrypted files, archives, unsupported formats, malformed OOXML packages, oversized files, and worker timeouts are rejected rather than passed through as safe.
- **RAM-only session vault** — Vault mappings (`[EMAIL_1]` ↔ original value) live strictly in page memory and are cleared on navigation, reload, or user click. They are never written to `chrome.storage` or disk.

## Out of Scope / Known Limitations

Boundry operates inside the browser DOM on supported AI web apps and cannot protect against:

- Cloud-drive pickers (Google Drive, OneDrive) and the File System Access API (`showOpenFilePicker`).
- Direct API usage, CLI tools, native desktop apps, or voice input.
- Host-side draft autosave that transmits text before submission.
- Cross-origin iframes where the content script does not run.
- Deliberate obfuscation or semantic-level confidentiality not matched by deterministic rules.
- Users disabling or uninstalling the extension (unless locked via enterprise browser policies).

## Reporting a Vulnerability

If you discover a security issue — such as a bypass of the file quarantine boundary, a residual leak in sanitized document output, or an unintended network request — please report it responsibly:

1. **Do not** open a public issue with exploit details.
2. Open a [GitHub Security Advisory](https://github.com/hugocaav/boundry/security/advisories/new) on this repository with reproduction steps and the affected version.
3. Use synthetic data only in any test files or screenshots you attach.
