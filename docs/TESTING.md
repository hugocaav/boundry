# Testing

Boundry is verified across unit tests, integration tests, real-extension browser E2E tests, and synthetic benchmarks.

## Running Tests

```bash
# TypeScript, ESLint, Vitest unit/integration tests, and production build
npm run check

# Prettier formatting check
npm run format:check

# Real-extension Playwright E2E tests in headless Chromium
npm run test:e2e

# Full verification pipeline (check + format + E2E + evaluation + summary)
npm run verify
```

### Optional Benchmarks & Live-Library Tests

```bash
# File size limits & 90-file multi-format credibility benchmark (Node.js)
npm run bench:credibility

# File inspection latency benchmark (Node.js)
npm run bench:files

# Opt-in real Lexical editor test (loads Lexical from esm.sh; requires network)
LEXICAL=1 npx playwright test tests/e2e/lexical.spec.ts
```

## Test Suites

- **`tests/unit/`** (Vitest) — Core detectors (SSN, phone, cards, tokens, passwords, private keys, company terms), redaction offsets, compliance packs, session vault, strict ZIP/XML/OPC parsing, OOXML/PDF extraction and sanitized copy fidelity, and resource limits.
- **`tests/integration/`** (Vitest) — End-to-end detection, policy, and redaction flows.
- **`tests/e2e/`** (Playwright) — Launches headless Chromium with the real built Manifest V3 extension (`.output/chrome-mv3`) against locally mocked AI chat pages (`page.route`, zero external traffic):
  - Prompt blocking, redaction, one-attempt review approval, and invalidation
  - File quarantine, same-format sanitized copies (`DOCX`, `XLSX`, `PPTX`, `PDF`, `CSV`, `JSON`, `TXT`), and 90-file credibility matrix
  - Offline WASM OCR pixel redaction on light and dark-mode screenshots
  - Round-trip Session Vault & live DOM unmasking
  - Zero-egress network verification & manifest CSP assertions
  - Offscreen worker recovery, concurrency, cancellation, and persistence across browser restarts

## Output Artifacts

All test reports, JSON summaries, and failure screenshots are written to `test-results/` (gitignored) so running tests never modifies tracked files.
