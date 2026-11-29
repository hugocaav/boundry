# Boundry v1.0.0 — Local Verifiable AI Airlock (Open Source / MIT)

Boundry is an Open Source Edge/Chrome (Manifest V3) extension that acts as a **local verifiable privacy airlock** before prompts and files reach **ChatGPT, Claude, Gemini, Copilot or Microsoft 365 Copilot**. Everything runs on your device with manifest-enforced zero external egress (`connect-src 'self'`). No server, API key or account is involved.

| Category                                                      | What happens                                                |
| ------------------------------------------------------------- | ----------------------------------------------------------- |
| SSN, tokens & API keys, passwords, private keys, card numbers | **Block** — Cancel, Edit or Redact draft; no "send anyway"  |
| Email addresses, phone numbers, your company terms            | **Review** — Redact draft or Send anyway (one attempt only) |

## What it does today

- **Messages**: Enter, the Send button and form submits are checked before the site's own code runs. Redaction replaces values in the draft and never sends by itself.
- **Files** ([`docs/FILE-PROTECTION.md`](docs/FILE-PROTECTION.md)): every file chosen, dropped or pasted is held back before the site's code sees it and inspected locally. This covers PDF, Word, Excel, PowerPoint and text formats, including the file name. Images, scans, archives, encrypted, legacy-Office and unknown files are rejected as uninspectable, never treated as safe.
- **Sanitized copies**: instead of a blocked original you can attach a new file of the same format (Word, Excel, PowerPoint, a PDF subset, CSV, JSON, text) with sensitive values replaced and pictures that cannot be inspected removed, or the same file under a safe name when only its name was sensitive. Each copy is verified independently and re-inspected before delivery, and the review lists what changed. When no same-format copy is possible, a text-only copy is a separate, labelled choice that loses layout, formatting, pictures and charts.
- **Round-Trip Session Vault & Live DOM Unmask**: click **Redact with vault** (or enable in Settings) to replace sensitive values with consistent RAM-only numbered placeholders (`[EMAIL_1]`, `[EMAIL_2]`, `[PHONE_1]`) so AI replies keep context, then restore real values visually in your browser DOM with 1-click **Show masked / Show real** and **Clear vault** controls.
- **Compliance Packs & Zero-Server IT Policy**: one-click local rule packs (**Healthcare / HIPAA**, **Dev / SecOps**, **Finance / PCI-DSS**, **Legal / Clinic NDA**) plus `chrome.storage.managed` support for Intune/GPO deployment without any backend server.
- **Verifiable Sanitization Receipts**: export a zero-secret `.json` audit receipt containing original vs. sanitized SHA-256 hashes, transformation list, and zero-residual-leak verification.
- **Hidden-text & Image Metadata Defense**: catches concealed white/tiny/vanished indirect prompt-injection text inside OOXML documents and scans PNG (`tEXt`/`iTXt`/`zTXt`) and JPEG (`EXIF`/`XMP`/`COM`) metadata while keeping raw uninspected image pixels fail-closed.
- **Company terms** (Settings): whole-term, case-insensitive matching, including accented text.
- **Activity summary** (popup): 7-day counts with Export and Clear. Counts and category names only.
- **English/Spanish** interface.

## What it does not do

Boundry is a browser-side guardrail, **not network DLP and not a guarantee against every disclosure**:

- Not covered: cloud-drive pickers and the File System Access API, direct API calls, native apps, voice, edits to earlier messages, site autosave of drafts, frames the extension does not run in, obfuscated values and meaning-level confidentiality. Attachments Boundry did not check (for example from a cloud picker) keep the recognized Send path blocked, but the file itself has already reached the site.
- Detection is pattern-based: false positives and misses remain possible. "Inspected" means the extractable text and hidden fields were scanned; images inside documents are not read (no OCR), so such originals are withheld. "Attach sanitized copy" attaches a new file of the same format (Word, Excel, PowerPoint, PDF for a defined subset, CSV, JSON, text) with values replaced, built and verified in an isolated worker; a text-only copy is a separate, labelled choice (see `docs/FILE-PROTECTION.md`).
- An unknown page layout shows **Boundry unavailable**. Enter in a recognized message box is still checked, but a Send control Boundry cannot identify is not. Do not rely on a page without the **Boundry active** badge.
- Users can disable or remove the extension.

**Verification status.** Automated browser tests run the real built extension against _modeled_ provider pages, not the providers. Recorded live checks cover messages on ChatGPT, Claude, Gemini and Microsoft 365 Copilot (see `docs/results/`). For 0.5.0 the November 2026 evaluation recorded visible attachment handling in ChatGPT/Claude/Gemini in Edge, including the intermittent "isolated sanitizer unavailable" failure addressed in 0.5.1; no provider-side receipt or delivered bytes were captured. 0.5.1 was checked in Edge on the same three providers with seven synthetic files each (21/21 visible outcomes as expected, no sanitizer failure); delivered bytes remain unverified there. Consumer Copilot is out of scope. Remediation details and results: `docs/remediation/`.

## Build and load in Edge

```powershell
npm ci
npm run build
```

Edge → `edge://extensions` → Developer mode → **Load unpacked** → `.output/chrome-mv3`. After updating, click **Reload** on the extension and reload each AI tab.

Manual checks: [`docs/TEST-GUIDE.md`](docs/TEST-GUIDE.md). Demo script: [`docs/DEMO.md`](docs/DEMO.md).

## Verification

`npm run verify` runs types, lint, unit/integration tests, builds, formatting, real-extension browser tests and the synthetic evaluation; results are written to `docs/results/tests.json`. The real-Lexical editor test is opt-in (`LEXICAL=1`, needs network) and is not part of that run.

The controlled demo (`npm run demo`, http://127.0.0.1:4173) needs the Vite **development server**: its receiver endpoints (`/api/submissions`, `/api/uploads`) live there. The static `demo-dist` build has the page but no receiver.

`npm audit --omit=dev` reports no advisories. The full tree reports one moderate advisory (minimatch < 11.0.1, GHSA-g3hv-75wg-m249) reached only through ESLint and typescript-eslint, whose latest releases still require minimatch 10.x; it affects linting on a developer machine, not the extension.

Stored locally: on/off, company terms, language and dated activity counts. Never stored or sent: prompt text, file contents, detected values.

## Documents

Current: `docs/TA-FINAL-DEMO-REPORT.md` (v1.0.0 TA presentation & live demo playbook), `docs/COMPETITOR-COMPARISON.md`, `docs/results/CREDIBILITY-BENCHMARK.md` & `docs/results/e2e-credibility-report.json` (max file size limits and 10-files-per-type credibility proof in Node & real Chromium), `docs/remediation/` (0.5.1 remediation evidence), `docs/ARCHITECTURE.md`, `docs/FILE-PROTECTION.md`, `docs/TESTING.md`, `docs/TEST-GUIDE.md`, `docs/DEMO.md`, `docs/ROADMAP.md`.
Historical (kept as written, not current behaviour): `docs/TECHNICAL-REPORT.md` (0.3.3), `docs/LIVE-DEMO-RESULTS.md` and `docs/COBERTURA-DEMO.md` (0.2.x), and dated files in `docs/results/`.

## License

MIT — see [`LICENSE`](LICENSE).
