# Contributing to Boundry

Contributions are welcome! Boundry aims to stay small, auditable, fast, and 100% local.

## Prerequisites

- **Node.js 24+**
- **Playwright Chromium** (for E2E tests): `npx playwright install chromium`

## Project Layout

```text
entrypoints/         WXT extension entrypoints (background, content, offscreen, sanitizer, popup, options)
src/
  adapters/          Per-site DOM selectors and composer helpers for supported AI hosts
  compliance/        Built-in local compliance rule packs (HIPAA, Dev/SecOps, PCI-DSS, Legal)
  core/              Deterministic detectors, policy engine, and redactor
  files/             Attachment quarantine gate, parsers, sanitizers, OCR redaction, limits
  ui/                Shadow DOM dialogs, notices, status badge, and shared styles
  vault/             RAM-only Session Vault and live DOM unmasking
public/              Bundled static assets (DM Sans font, offline Tesseract WASM & English model)
tests/
  unit/              Vitest unit tests
  integration/       Vitest integration tests
  e2e/               Playwright real-extension browser tests
  fixtures/          Synthetic test fixtures
scripts/             Evaluation and benchmark scripts
```

## Development Workflow

```bash
npm ci                 # Install dependencies
npm run dev            # Start WXT development build
npm run build          # Production build (.output/chrome-mv3)
npm run check          # Typecheck, lint, unit tests, and build
npm run format         # Format code with Prettier
npm run test:e2e       # Run Playwright E2E tests against the built extension
npm run verify         # Full verification pipeline
```

## Pull Request Guidelines

- Keep all code, comments, tests, and documentation in clear, simple English.
- Never add external network calls, analytics, or remote assets — zero-egress CSP (`connect-src 'self'`) is a core invariant.
- Use synthetic/fictional data only in tests and fixtures.
- Ensure `npm run verify` passes before opening a pull request.
