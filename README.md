# Boundry

**A local privacy airlock for AI chat sites.**

Boundry is an open-source Chrome/Edge (Manifest V3) extension that inspects prompts, documents, and images **entirely on your device** before they reach **ChatGPT, Claude, Gemini, Copilot, or Microsoft 365 Copilot**.

There is no backend server, no account, and no telemetry. The extension manifest enforces `connect-src 'self'`, preventing extension pages and workers from making any external network requests.

---

[Release notes and screenshot](docs/RELEASE-NOTES.md)

## Features

- **Prompt Guardrails** — Intercepts Enter, Send clicks, and form submissions before the site's own scripts run. Redacts sensitive values in place and never sends automatically.
- **Same-Format Document Sanitization** — Quarantines selected, dropped, or pasted files (`DOCX`, `XLSX`, `PPTX`, `PDF`, `CSV`, `TSV`, `JSON`, `JSONL`, `TXT`, `MD`) before the page sees them, rebuilds a sanitized copy in the same format inside an isolated worker, and re-inspects the output for remaining matches under the active rules.
- **100% Offline Image OCR & Pixel Redaction** — Uses bundled WASM OCR (`tesseract.js`) to detect sensitive text inside screenshots and images (including dark-mode terminals and small fonts) and burns opaque black boxes over detected regions locally.
- **Session Vault & Live DOM Unmask** — Replaces sensitive values with consistent, RAM-only numbered placeholders (`[EMAIL_1]`, `[PHONE_1]`, `[SSN_1]`) so AI replies keep context, then lets you reveal real values in your browser with one-click **Show masked / Show real** and **Clear vault** controls.
- **Compliance Packs & Zero-Server IT Policy** — One-click local rule packs (**Healthcare / HIPAA**, **Dev / SecOps**, **Finance / PCI-DSS**, **Legal / NDA**), custom company terms, and `chrome.storage.managed` support for GPO/Intune deployment.
- **Verifiable Sanitization Receipts** — Exports a local `.json` audit receipt containing original vs. sanitized SHA-256 hashes, category counts, and verification status.
- **Hidden-Text & Metadata Defense** — Detects concealed white/microscopic/vanished indirect prompt-injection text in Office documents and inspects PNG/JPEG metadata.
- **Local Activity Summary** — 7-day counts in the toolbar popup with JSON export and clear controls (counts and category names only — never prompt text or detected values).

---

## Default Detection Policy

| Category                                                      | Action     | User Options                                     |
| ------------------------------------------------------------- | ---------- | ------------------------------------------------ |
| SSN, tokens & API keys, passwords, private keys, card numbers | **Block**  | Cancel, Edit, Redact draft, or Redact with vault |
| Email addresses, phone numbers, custom company terms          | **Review** | Redact draft, Redact with vault, or Send anyway  |

---

## Supported Sites

- **ChatGPT** (`chatgpt.com`, `chat.openai.com`)
- **Claude** (`claude.ai`)
- **Gemini** (`gemini.google.com`)
- **Microsoft Copilot** (`copilot.microsoft.com`, `copilot.com`)
- **Microsoft 365 Copilot** (`copilot.cloud.microsoft`, `m365.cloud.microsoft`)

---

## Quick Start

### Prerequisites

- Node.js 24+

### Build and Load in Chrome or Edge

```bash
npm ci
npm run build
```

1. Open `chrome://extensions` (or `edge://extensions`).
2. Enable **Developer mode**.
3. Click **Load unpacked** and select `.output/chrome-mv3`.
4. Reload any open AI chat tabs. Look for the **Boundry active** badge in the bottom-right corner.

To package a distributable zip:

```bash
npm run zip
```

---

## Privacy & Limitations

**Stored locally on your device:** protection toggle, enabled compliance packs, custom company terms, UI language, vault preference, and daily activity counts. The popup shows seven days. On each new event, Boundry prunes counts older than the 30-day window.

**Boundry does not log drafts or attachments.** The chat site can read its own editor and receives what you approve. Revealing values makes them visible on screen. See the [privacy policy](PRIVACY.md) for details.

Boundry is a browser-side guardrail, not network-level DLP:

- It does not cover cloud-drive pickers, the File System Access API, direct API calls, native desktop apps, voice input, edits to earlier messages, site draft autosave, or cross-origin frames where the extension does not run.
- Detection is deterministic and pattern-based; obfuscated strings or meaning-level confidentiality can still bypass rules.
- Always confirm the **Boundry active** badge is visible. If a site changes its layout and Boundry cannot recognize the composer, it displays **Boundry unavailable**.

See [SECURITY.md](SECURITY.md) for the full threat model and security policy.

---

## Development & Testing

```bash
npx playwright install chromium
npm run typecheck      # TypeScript check
npm run lint           # ESLint
npm test               # Unit and integration tests (Vitest)
npm run test:e2e       # Real-extension browser tests (Playwright + Chromium)
npm run verify         # Full check: types, lint, unit, build, format, E2E, evaluation
```

All generated test reports and benchmark outputs are written to `test-results/`.

---

## Documentation

- [Architecture](docs/ARCHITECTURE.md) — How Boundry's modules, worker isolation, and vault work.
- [File Protection](docs/FILE-PROTECTION.md) — Attachment quarantine, supported formats, offline OCR, and fail-closed limits.
- [Testing](docs/TESTING.md) — Test suites and verification workflow.
- [Security Policy](SECURITY.md) — Security guarantees, limitations, and vulnerability reporting.
- [Contributing](CONTRIBUTING.md) — Local development workflow and pull request guidelines.

---

## License

MIT — see [LICENSE](LICENSE). Bundled components retain their [own licenses](public/THIRD-PARTY-NOTICES.txt). See the [release checklist](docs/RELEASE.md).
