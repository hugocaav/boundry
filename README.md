# Boundry v0.1 — Core Protection Prototype

Boundry checks recognized AI prompt composers **before supported text submissions**. It detects personal information, credentials and configured organization terms on the device, applies an organization policy, and offers editing or redaction. It is a university cybersecurity clinic prototype for small organizations, not comprehensive enterprise DLP.

**Verified:** the real Manifest V3 extension in Playwright Chromium against a controlled loopback receiver. **Experimental:** ChatGPT adapter. The live-site probe encountered an access challenge; authenticated ChatGPT interception has not been verified. Claude and Gemini are not implemented.

![Actual extension warning using fictional data](docs/screenshots/warning-desktop.png)

## Quick start on Windows

Prerequisites: Node.js 24 LTS, npm, Git, and Chrome or Edge. Versions are pinned in `package.json` and `package-lock.json`. No account, API key, backend service or database is required for the local demo.

```powershell
git clone https://github.com/hugocaav/boundry.git
cd boundry
npm ci
npm run build
npm run demo
```

The repository is private; GitHub authentication is needed to clone it. An exported source archive can be extracted instead. The receiver listens only on loopback at [http://127.0.0.1:4173](http://127.0.0.1:4173). Keep the terminal running. Only use synthetic information in this application.

## Install the unpacked extension

1. Build with `npm run build`.
2. Open `chrome://extensions` or `edge://extensions` in your browser.
3. Enable **Developer mode**, select **Load unpacked**, then choose the project's `.output/chrome-mv3` folder. Select the folder containing `manifest.json`, not the source root or ZIP file.
4. Open the demo at `http://127.0.0.1:4173` and reload it after installation. Pin Boundry if desired.
5. Open the popup to see protection state and recognized-composer status. **Open policy settings** shows the editable JSON policy.

The same Chrome MV3 build can be loaded in Edge. `npm run build:edge` also produces `.output/edge-mv3`; Edge-specific behavior has not been tested. Do not enable extension access in incognito for the demonstration; incognito is unverified.

## Try the core flow

1. Click **Safe question**, then **Send message**: the receiver log gains an entry.
2. Clear the receiver log. Click **Customer SSN**, then press Enter: the extension blocks it and the receiver stays empty.
3. Click **Redact & continue**: the composer changes to `Customer SSN: [REDACTED_SSN].`, is checked again, and only the sanitized text is sent.
4. Try **Synthetic credential**, **Multiple findings**, and **Email warning**. BLOCK and REDACT have no generic bypass. Only WARN offers **Send anyway**, for that exact prompt and synchronous submission operation.
5. Try **Password policy**: ordinary policy discussion is allowed.

The demo application contains no detection or policy gate of its own. Without the extension, it accepts all sends. Its actual HTTP receiver stores at most 50 in-memory entries and displays canonical predefined synthetic fixtures only. Custom and redacted bodies are omitted from the log. Browser tests additionally inspect request bodies to verify sanitation; no trace recordings are enabled.

## Implemented features

- Standalone deterministic TypeScript detector with UTF-16 ranges and value-free findings.
- Structural U.S. SSN checks; context-labeled compact, spaced and Unicode-hyphen forms; ASCII email; identifiable telephone numbers; Luhn-checked 13–19 digit payment cards.
- Explicit password assignments including quoted passphrases, explicit API credentials, selected GitHub/AWS/Slack/key formats, bearer tokens, private-key blocks and a clearly synthetic demo token format.
- JSON policies with `BLOCK > REDACT > WARN > ALLOW` precedence, atomic validation and safe defaults.
- Bounded literal organization terms and digit-suffixed identifier prefixes. No user-supplied regular expressions.
- Overlap-safe redaction, current-text checks and re-evaluation before automatic sanitized submission.
- Synchronous capture of Enter, recognized Send clicks and form `submit` events; delegated handling survives composer replacement and SPA navigation.
- Shadow DOM modal with keyboard focus management, Escape support, category explanations and policy-appropriate actions.
- Popup and local settings page; Chrome Storage API persistence verified across a full browser restart.
- No prompt telemetry, prompt persistence, remote classification or production network client in the extension.

## Development and verification

```powershell
npm ci
npx playwright install chromium
npm run verify
```

`verify` runs strict TypeScript checks, ESLint, unit/integration tests, production extension and demo builds, formatting checks, actual-extension browser tests, and synthetic evaluation. Run `npm audit` separately for dependency advisories. Playwright uses its bundled Chromium because current Chrome/Edge releases do not support its extension sideload flags. Tests do not alter your personal browser profile.

| Command                 | Purpose                                                            |
| ----------------------- | ------------------------------------------------------------------ |
| `npm run dev`           | WXT extension development mode                                     |
| `npm run build`         | Production Chrome MV3 bundle                                       |
| `npm run demo`          | Local demo **with receiver**                                       |
| `npm run demo:build`    | Static demo assets; these alone have no receiver                   |
| `npm test`              | Unit/integration tests; JSON result in `test-results/`             |
| `npm run test:e2e`      | Browser tests; build extension first                               |
| `npm run evaluate`      | Recalculate labeled synthetic metrics and latency                  |
| `npm run screenshots`   | Capture real demo/extension UI; requires running demo              |
| `npm run probe:chatgpt` | Fresh unauthenticated provider probe; stops at access restrictions |
| `npm run format`        | Apply Prettier                                                     |
| `npm run zip`           | WXT extension ZIP                                                  |

The evaluation corpus is small and informed by development. It contains known misses and is not a held-out sample of real employee prompts. Latest measured numbers, formulas, test results and residual errors are in [Testing](docs/TESTING.md) and [machine-readable results](docs/results/evaluation.json).

## Architecture and privacy

`src/core/` is independent of the DOM and browser APIs. `src/adapters/` locates only approved composers; `src/protection.ts` evaluates current text synchronously and owns warning/replay state. `entrypoints/` connects these to WXT, popup and settings. No employee text is sent to the background worker. Only configuration is saved in extension local storage. The demo's HTTP request is the explicitly intended simulated destination, not a classification backend.

Details: [Architecture](docs/ARCHITECTURE.md) · [Testing](docs/TESTING.md) · [Five-minute demo](docs/DEMO.md) · [Roadmap](docs/ROADMAP.md).

## Limitations

- **Live ChatGPT protection is not validated.** Selectors and controlled-editor behavior can change. Use the controlled demo for the October 23, 2026 demonstration and present ChatGPT as experimental until manual verification succeeds.
- Only recognized composers and tested Enter/click/form paths are covered. No guarantee for `form.submit()`, direct fetch/XHR/WebSocket calls, pointer-only handlers, unknown buttons, iframes, closed shadow roots, alternate accessibility/voice flows, native apps, terminal tools or external API clients.
- The host page can read typed text, autosave it or send it independently of the protected submission paths. This extension is not a network enforcement boundary and does not resist deliberate bypass.
- Attachments, OCR, spreadsheets, file uploads, names, full records, semantic confidentiality, obfuscation and arbitrary secret formats are outside scope. Internationalized email and unconfigured project terms are known misses. Luhn validates a checksum, not card ownership; SSN checks do not establish whether a number was issued.
- Redaction removes detected ranges only. It does not prove all remaining text is safe. An undetected customer name remains.
- Users can change policies or disable/uninstall the extension. Administrator enforcement and aggregate activity counters are future work.
- Scans are capped at 100,000 UTF-16 code units; larger prompts remain blocked. Storage read failures keep supported sends closed; invalid stored configuration restores enabled defaults.
- Browser matching cannot restrict localhost permissions by port. Injection is declared for loopback hosts; the script returns immediately unless the demo port is 4173. No other sites or browser history are monitored.

## Troubleshooting

Verify the extension is enabled, reload it after rebuilding, and reload the demo tab. Confirm port 4173. Inspect the popup's composer status. Avoid running `npm run dev` alongside production build tests. If the receiver is unavailable, run `npm run demo`; static hosting has no receiver endpoint. On Windows, keep the checkout path reasonably short; Chromium profile storage can fail in deeply nested paths.

## Next priorities

Manually verify authenticated ChatGPT flows; create a larger independent evaluation set; improve international/contextual coverage; then pilot with synthetic organizational data before considering managed deployment. See [Roadmap](docs/ROADMAP.md).
