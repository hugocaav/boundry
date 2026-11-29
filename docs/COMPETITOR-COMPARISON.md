# Comparison with existing extensions

Read on 19 Nov 2026 from each extension's own Chrome Web Store listing. Everything about the other
extensions is what their developers **claim**; none was installed or tested. "Not stated" means the
listing does not say.

| Extension (version, users)                      | What it detects (per listing)                                                                                                                                                                                                                        | Scans files?                                                                                                  | AI tools named                                                                                                 | Where checking happens                                                                                                                                              | On detection                                                                                                                                                  |
| ----------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Strac Browser DLP** (2.0.13, 3,000)           | "PII, PCI, PHI or any sensitive data"                                                                                                                                                                                                                | Yes: PDF parsing and OCR; other formats not stated                                                            | ChatGPT, Claude (also Gmail)                                                                                   | Not stated; requires sign-up, redact mode submits to "third party server", audit alerts imply a backend                                                             | Block, redact/mask, or allow and alert security/IT                                                                                                            |
| **InputGuard** (0.1.1, 8)                       | SSN, cards, bank/routing, email, phone, API keys, private keys, passwords, connection strings, custom terms                                                                                                                                          | Text attachments only                                                                                         | None named ("supported AI sites may vary")                                                                     | Local; no account for individuals; admin portal with metadata-only audit for organisations                                                                          | Warn, require redaction or justification, or block (policy)                                                                                                   |
| **CipherPrompt DLP** (5.43.0, not stated)       | API keys (OpenAI, AWS, Anthropic, Slack), JWTs, DB URIs, PEM certs, cards, PESEL; custom regex                                                                                                                                                       | Dropped text files; blocks key-file types (.pem, .kdbx…)                                                      | ChatGPT, Claude, Gemini, custom/self-hosted                                                                    | Local ("browser memory", never uploaded)                                                                                                                            | Redact secrets, block                                                                                                                                         |
| **Prompt Privacy Guard** (0.4.1, 5)             | Email, phone, government/tax/passport IDs, bank, cards, API keys, passwords, tokens, private keys, IPs, internal refs, terms                                                                                                                         | Not stated (text only described)                                                                              | None named                                                                                                     | Local; "does not send prompts to any server"                                                                                                                        | Passive warn or active stop; suggests placeholders (`[Email Address]`)                                                                                        |
| **ChatGPT Privacy Shield** (1.0.2, 18)          | Names, emails, phones, addresses, SSN/IDs/passports/licences, cards, bank, crypto wallets, API keys, health data                                                                                                                                     | Not stated (typed text only)                                                                                  | ChatGPT only (others "coming soon")                                                                            | Local; "We do not have servers"                                                                                                                                     | Alert, redact with placeholders (`[EMAIL]`), unmask                                                                                                           |
| **Boundry 1.0** (this project, MIT Open Source) | Core: SSN, cards, tokens/API keys, passwords, private keys, email, phone, custom terms; **Compliance Packs** (HIPAA MRN/Patient ID/DOB, Dev/SecOps DB URIs/webhooks/.env, PCI IBAN/CVV, Legal/NDA); hidden-text prompt injection & PNG/JPEG metadata | Yes: **DOCX, XLSX, PPTX, PDF, CSV/TSV, JSON/JSONL, TXT/Markdown**; image metadata scanned, pixels fail-closed | ChatGPT, Claude, Gemini, Copilot, M365 Copilot (tested live in Edge + 123 real-extension Playwright E2E tests) | **Zero-egress local** (`connect-src 'self'` CSP enforced in manifest), isolated offscreen worker, zero servers/accounts, `chrome.storage.managed` IT policy support | Block/warn; classic redact or **Round-Trip Session Vault + live DOM unmask**; **same-format sanitized copies**; **verifiable SHA-256 audit receipts (.json)** |

## How Boundry 1.0 differs

1. **Same-format sanitized copies.** None of the five listings claims to rebuild an Office or PDF
   file locally. Boundry produces a `.docx`/`.xlsx`/`.pptx`/`.pdf` with values replaced and author
   metadata/thumbnails removed, keeping headings, tables and layout, verified by independent
   re-inspection with 0 residual leaks.
2. **Round-Trip Session Vault + live DOM unmask across all supported AI sites.** Instead of breaking
   conversation context with generic `[REDACTED]` labels, Boundry assigns consistent RAM-only
   numbered placeholders (`[EMAIL_1]`, `[EMAIL_2]`, `[PHONE_1]`) and automatically restores real
   values visually in AI responses with 1-click **Show masked / Show real** and **Clear vault**
   controls.
3. **Trust by Proof (Zero-Egress CSP + Verifiable SHA-256 Receipts).** Manifest CSP enforces
   `connect-src 'self'`, verified by Playwright zero-egress network tests, and every sanitized file
   review can export a zero-secret `.json` receipt with original vs. sanitized SHA-256 hashes.
4. **Zero-server enterprise governance & Compliance Packs.** Built-in local packs (**HIPAA**,
   **Dev/SecOps**, **PCI-DSS**, **Legal/NDA**) plus `chrome.storage.managed` (Intune/GPO) let
   organisations enforce policies with zero backend infrastructure.
5. **Inbound + outbound defense, empirically proven.** Detects concealed white/tiny/vanished
   prompt-injection text in OOXML and sensitive PNG/JPEG metadata; backed by 672 unit/integration
   tests, 123 real-extension Playwright E2E tests, and a **90-file (10 per type × 9 formats)**
   credibility matrix verified both in Node and byte-for-byte on the HTTP receiver in Chromium
   (`docs/results/CREDIBILITY-BENCHMARK.md`, `docs/results/e2e-credibility-report.json`).

## Where others are ahead

- **Pixel OCR on images:** Strac claims cloud OCR; Boundry scans PNG/JPEG metadata locally and
  includes a local Canvas pixel-burning engine (`src/files/image-redact.ts`), while keeping raw
  uninspected image pixels fail-closed until opt-in offline WASM OCR ships.
- **Free-text NER (names/addresses):** ChatGPT Privacy Shield lists names/addresses; Boundry uses
  deterministic rules + Compliance Packs (local on-device WebGPU/ONNX NER is planned for v1.1).
- **Store distribution:** All five are published on the Chrome Web Store; Boundry is Open Source
  (MIT) with reproducible local builds.

## Sources

- [Strac Browser DLP](https://chromewebstore.google.com/detail/strac-browser-dlp/gclaopgdekbeakgcjpbdondnpgopmifg)
- [InputGuard](https://chromewebstore.google.com/detail/aomcggaidnbbnjbbamokkbjhbeiggbak)
- [CipherPrompt DLP](https://chromewebstore.google.com/detail/ejcmkbjghjlbbgcdnnnmajneooplbnbn)
- [Prompt Privacy Guard](https://chromewebstore.google.com/detail/ihkplkjmnffekojjjjjlgbacpnahdcnp)
- [ChatGPT Privacy Shield](https://chromewebstore.google.com/detail/chatgpt-privacy-shield/dphnbciedkeahabnlioegndnnkkejigb)
