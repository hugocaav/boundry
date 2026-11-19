# Comparison with existing extensions

Read on 19 Nov 2026 from each extension's own Chrome Web Store listing. Everything about the other
extensions is what their developers **claim**; none was installed or tested. "Not stated" means the
listing does not say.

| Extension (version, users)                    | What it detects (per listing)                                                                                                | Scans files?                                                                       | AI tools named                                                      | Where checking happens                                                                                  | On detection                                                           |
| --------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- | ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| **Strac Browser DLP** (2.0.13, 3,000)         | "PII, PCI, PHI or any sensitive data"                                                                                        | Yes: PDF parsing and OCR; other formats not stated                                 | ChatGPT, Claude (also Gmail)                                        | Not stated; requires sign-up, redact mode submits to "third party server", audit alerts imply a backend | Block, redact/mask, or allow and alert security/IT                     |
| **InputGuard** (0.1.1, 8)                     | SSN, cards, bank/routing, email, phone, API keys, private keys, passwords, connection strings, custom terms                  | Text attachments only                                                              | None named ("supported AI sites may vary")                          | Local; no account for individuals; admin portal with metadata-only audit for organisations              | Warn, require redaction or justification, or block (policy)            |
| **CipherPrompt DLP** (5.43.0, not stated)     | API keys (OpenAI, AWS, Anthropic, Slack), JWTs, DB URIs, PEM certs, cards, PESEL; custom regex                               | Dropped text files; blocks key-file types (.pem, .kdbx…)                           | ChatGPT, Claude, Gemini, custom/self-hosted                         | Local ("browser memory", never uploaded)                                                                | Redact secrets, block                                                  |
| **Prompt Privacy Guard** (0.4.1, 5)           | Email, phone, government/tax/passport IDs, bank, cards, API keys, passwords, tokens, private keys, IPs, internal refs, terms | Not stated (text only described)                                                   | None named                                                          | Local; "does not send prompts to any server"                                                            | Passive warn or active stop; suggests placeholders (`[Email Address]`) |
| **ChatGPT Privacy Shield** (1.0.2, 18)        | Names, emails, phones, addresses, SSN/IDs/passports/licences, cards, bank, crypto wallets, API keys, health data             | Not stated (typed text only)                                                       | ChatGPT only (others "coming soon")                                 | Local; "We do not have servers"                                                                         | Alert, redact with placeholders (`[EMAIL]`), unmask                    |
| **Boundry 0.5.1** (this project, unpublished) | SSN, cards, tokens/API keys, passwords, private keys (block); email, phone (warn); user-added company terms (confidential)   | Yes: DOCX, XLSX, PPTX, PDF, CSV/TSV, JSON/JSONL, TXT/Markdown/code; images blocked | ChatGPT, Claude, Gemini (tested live in Edge; Copilot out of scope) | Local, in an isolated extension worker; no server, no account                                           | Block or warn; redact text; **sanitized copy in the same file format** |

## How Boundry differs

1. **Same-format sanitized copies.** None of the five listings claims to rebuild an Office or PDF
   file. Boundry produces a `.docx`/`.xlsx`/`.pptx`/`.pdf` with values replaced and author metadata
   removed, keeping headings, tables and layout (pictures removed because they cannot be inspected).
   In the 99-file test set all 78 copies were same-format and contained 0 remaining sensitive values,
   checked with independent Python readers.
2. **Office and PDF parsed on the device.** The local tools (InputGuard, CipherPrompt) only claim
   text files. Strac claims PDF and OCR but needs an account and does not say where scanning happens.
3. **Fail closed on files.** If part of a file cannot be inspected (pictures, thumbnails, macros,
   encrypted, timeout), the original is never attached; the reason is shown.
4. **Measured, not just claimed.** Published test sets with per-file results (99 + 30 files, 28
   policy cases), browser tests that check the bytes reaching a modeled provider, and live checks on
   ChatGPT, Claude and Gemini (`docs/remediation/`).

## Where others are ahead

- **OCR / images:** Strac claims OCR; Boundry blocks images and scans instead.
- **Breadth of categories:** ChatGPT Privacy Shield and Prompt Privacy Guard list names, addresses,
  passports, health data and IPs; Boundry does not detect those.
- **Organisation features:** InputGuard and Strac offer admin policies and audit logs; Boundry is
  single-user.
- **Distribution:** all five are published in the store; Boundry is a local unpacked build.

## Sources

- [Strac Browser DLP](https://chromewebstore.google.com/detail/strac-browser-dlp/gclaopgdekbeakgcjpbdondnpgopmifg)
- [InputGuard](https://chromewebstore.google.com/detail/aomcggaidnbbnjbbamokkbjhbeiggbak)
- [CipherPrompt DLP](https://chromewebstore.google.com/detail/ejcmkbjghjlbbgcdnnnmajneooplbnbn)
- [Prompt Privacy Guard](https://chromewebstore.google.com/detail/ihkplkjmnffekojjjjjlgbacpnahdcnp)
- [ChatGPT Privacy Shield](https://chromewebstore.google.com/detail/chatgpt-privacy-shield/dphnbciedkeahabnlioegndnnkkejigb)
