# Boundry v0.4.1 — local checks before prompts and files reach AI chat sites

Boundry is an Edge/Chrome (Manifest V3) extension. It checks what you are about to send to **ChatGPT, Claude, Gemini or Copilot** on your own device, before it leaves the browser. No server, API key or account is involved.

| Category                                                      | What happens                                                |
| ------------------------------------------------------------- | ----------------------------------------------------------- |
| SSN, tokens & API keys, passwords, private keys, card numbers | **Block** — Cancel, Edit or Redact draft; no "send anyway"  |
| Email addresses, phone numbers, your company terms            | **Review** — Redact draft or Send anyway (one attempt only) |

New in 0.4.0 — **file protection** (details: [`docs/FILE-PROTECTION.md`](docs/FILE-PROTECTION.md)):

- Every file chosen, dropped or pasted is **quarantined before the site's code sees it**, inspected locally, and only approved bytes are delivered. Previously, PDFs, Word files and images reached sites that upload on selection.
- Real inspection of **PDF** (pdf.js) and **Word/Excel/PowerPoint** (OOXML), plus text formats. Images, scans, archives, encrypted and unknown files are rejected as uninspectable, never treated as safe.
- **Attach sanitized copy**: a new file built from the inspected text with every sensitive value replaced, re-scanned before delivery.

New in 0.3.0:

- **More categories**: payment cards (Luhn-checked), password assignments, private key blocks and phone numbers join SSN, token and email.
- **Company terms** (Settings): one per line — client names, project codenames, labels like "CONFIDENTIAL". Matches ask for review and can be redacted.
- **Activity summary** (popup): blocked / reviewed / redacted / sent-anyway / files-stopped counts for the last 7 days, with Export (JSON) and Clear. Counts and category names only — never message text.
- **More sites**: Claude, Gemini, Copilot and Microsoft 365 Copilot (`copilot.cloud.microsoft`, `m365.cloud.microsoft`) alongside ChatGPT.
- **Paste notice**: pasting sensitive text shows an early heads-up next to the message box; the send-time check still applies.

## Build and load in Edge

```powershell
npm ci
npm run build
```

Edge → `edge://extensions` → Developer mode → **Load unpacked** → `.output/chrome-mv3`. After updating, click **Reload** on the extension and reload each AI tab. The page badge must say **Boundry active** before you rely on it.

Step-by-step manual checks: [`docs/TEST-GUIDE.md`](docs/TEST-GUIDE.md).

## Verification

`npm run verify` runs types, lint, unit/integration tests, builds, formatting, real-extension browser tests and the synthetic evaluation. Browser tests use modeled pages for ChatGPT, Gemini (built from its live structure), Claude and Copilot, not the providers themselves. Live results are kept separately in `docs/results/` (`live-0.3.0.json`); a visible warning is not proof of what a provider received.

## Limits

This is a browser-side guardrail, not network DLP. Sites can read drafts/autosave independently; direct API calls, voice, edits to earlier messages, images/PDFs, obfuscated values and meaning-level confidentiality are not covered. Claude and consumer Copilot selectors are best-effort until verified signed-in (M365 Copilot editor/Send ids come from a signed-in session; its attachment chips are still unverified); unknown layouts fail closed (sends blocked, badge "Boundry unavailable"). Users can disable the extension. Detection is pattern-based: false positives and misses remain possible.

Stored locally: on/off, company terms, language and dated activity counts. Never stored or sent: prompt text, file contents, detected values.

See `docs/ARCHITECTURE.md`, `docs/TESTING.md`, `docs/TEST-GUIDE.md` and `docs/ROADMAP.md`.
