# Boundry 1.0 — Final Demo & Technical Presentation Report (Cybersecurity Clinic)

**Repository:** Open Source (MIT License) — `https://github.com/hugocaav/boundry`  
**Version:** `1.0.0` (Local Verifiable AI Airlock — Edge & Chrome Manifest V3)  
**Production dependencies:** 3 (`@cantoo/pdf-lib`, `fflate`, `pdfjs-dist`), `npm audit --omit=dev`: **0 advisories**

---

## 1. Executive Positioning: Why Boundry 1.0 Is Fundamentally Different

Existing browser AI-DLP tools force an unacceptable trade-off:

- **Cloud SaaS DLP (e.g., Strac):** Scans files, but **uploads your sensitive documents to a third-party server** for redaction and requires accounts/telemetry.
- **Local regex extensions (InputGuard, CipherPrompt, Prompt Privacy Guard, ChatGPT Privacy Shield):** Run locally, but **cannot reconstruct Office/PDF documents**, offer no verifiable proof of zero egress, and destroy conversation context with generic `[REDACTED]` labels.

**Boundry 1.0** introduces a new category: a **Local Verifiable AI Airlock**, 100% Open Source (MIT), with five capabilities no competitor combines locally:

1. **Same-format local document reconstruction:** Rebuilds sanitized `DOCX`, `XLSX`, `PPTX`, `PDF`, `CSV`, `JSON`, `JSONL`, and `TXT/MD` inside a terminable offscreen Worker and independently re-inspects every output byte before delivery.
2. **Round-Trip Session Vault & Live DOM Unmask:** Assigns consistent RAM-only numbered placeholders (`[EMAIL_1]`, `[EMAIL_2]`, `[PHONE_1]`, `[TERM_1]`, `[SSN_1]`) so AI replies keep full referential integrity, then restores the real values visually in your browser DOM with 1-click **Show masked / Show real** and **Clear vault** controls (zero persistence to storage or disk).
3. **Trust by Proof (Zero-Egress CSP + SHA-256 Receipts):** Manifest-enforced `connect-src 'self'` CSP blocks all external network egress from extension pages/workers, and every file review offers **Export receipt (.json)** containing SHA-256 hashes of original vs. sanitized bytes, category counts, and verification status — with **zero raw sensitive values**.
4. **One-Click Local Compliance Packs + Zero-Server IT Governance:** Built-in local packs (**Healthcare / HIPAA**, **Dev / SecOps**, **Finance / PCI-DSS**, **Legal / Clinic NDA**) plus `chrome.storage.managed` support so IT teams can deploy locked policies via Intune/GPO with **zero backend servers**.
5. **Inbound & Hidden-Metadata Defense:** Flags concealed white-on-white / microscopic / vanished indirect prompt-injection text in OOXML documents and scans PNG `tEXt/iTXt/zTXt` and JPEG `EXIF/XMP/COM` metadata while keeping uninspected image pixels strictly fail-closed.

---

## 2. Empirical Credibility Answers for the TA

### A. Max File Size & Resource Limits (`src/files/limits.ts`)

All limits operate strictly **fail-closed**: exceeding any limit marks the file `unscannable (too_large)` and **never** releases it as clean.

| Limit                                     | Configured Value                                                     | Practical Implication                                                                 |
| ----------------------------------------- | -------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| Max single file (`maxFileBytes`)          | **25,000,000 bytes (~25 MB / 23.84 MiB)**                            | Container ceiling for `DOCX`, `XLSX`, `PPTX`, `PDF`; `25 MB + 1 B` rejected in `0 ms` |
| Max extracted text (`maxExtractedChars`)  | **5,000,000 chars (~5 MB UTF-8)**                                    | Effective ceiling for plain text (`TXT`, `MD`, `CSV`, `JSON`, `JSONL`)                |
| Max files per upload attempt (`maxFiles`) | **10 files**                                                         | Attempts with 11+ files are rejected fail-closed before the site sees them            |
| Max PDF pages (`maxPdfPages`)             | **300 pages**                                                        | 300-page PDF scanned completely; 301-page PDF rejected in `< 5 ms`                    |
| ZIP / OOXML safety                        | **2,000 entries**, **50 MB/entry**, **150 MB total**, **100x ratio** | Rejects zip bombs from declared headers before inflating                              |
| Isolated worker timeouts                  | **30 s** inspect / **60 s** copy build                               | Terminable worker; timeout/crash never releases the original                          |

### B. Multi-Upload Credibility Proof (10 Files × 9 Formats = 90 Files)

Verified in **two independent layers**:

1. **Node.js Deterministic Benchmark (`npm run bench:credibility` → `docs/results/CREDIBILITY-BENCHMARK.md`):**
   - **90/90 exact classifications (100%)** across `TXT`, `MD`, `CSV`, `JSON`, `JSONL`, `DOCX`, `XLSX`, `PPTX`, `PDF` (3 clean, 4 warning, 3 blocked per type).
   - **100% precision, 100% recall, 0% false positives**.
   - **63/63 verified same-format native copies**, **0 residual leaks**, **6/6 boundary probes passed**, total runtime **~1.0 s**.
2. **Real Chromium Browser + Unpacked MV3 Extension (`tests/e2e/v1-airlock.spec.ts` → `docs/results/e2e-credibility-report.json`):**
   - Uploaded **10 files per type across all 9 formats (90 files total)** through real `<input type="file" multiple>` batches in Chromium with the real built Boundry 1.0 extension and offscreen worker.
   - Decoded **all 90 HTTP upload payloads** received by the mock provider endpoint (`/upload`):
     - **27/27 clean originals** passed intact (`0%` false positives).
     - **63/63 sensitive files** arrived exclusively as verified `.boundry-redacted.*` same-format copies with **0 residual sensitive bytes**.
     - **>10 files batch** and **>25 MB file** rejected fail-closed with **0 bytes uploaded**.
     - **Zero external network requests** observed (`connect-src 'self'` enforced).

---

## 3. Seven-Minute Live Demo Script for Your TA

### Pre-Demo Checklist (5 minutes before the meeting)

- [ ] Run `npm run build` and click **Reload** on Boundry (`v1.0.0`) in `edge://extensions` (loaded from `.output/chrome-mv3`).
- [ ] Open and reload tabs for **ChatGPT** (`chatgpt.com`) and/or **Gemini** (`gemini.google.com`) and verify the bottom-right badge reads **Boundry active**.
- [ ] Start the **Plan B controlled receiver** in a terminal (`npm run demo` → `http://127.0.0.1:4173`) in another tab so you have an instant live byte-level receiver fallback.
- [ ] Open `edge://inspect/#extensions` (or DevTools → _Network_ tab) to prove **0 external extension requests** live.
- [ ] Have synthetic demo files ready in `docs/test-files/` (never use real PII).

### Minute-by-Minute Script

| Time            | Act & Action                                                   | What to Point Out to the TA                                                                                                                                                                                                                                                                                                                                                                    |
| --------------- | -------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **0:00 – 0:45** | **Opening & Positioning**                                      | Show the updated competitor comparison table (`docs/COMPETITOR-COMPARISON.md`). Highlight the gap: cloud DLP uploads secrets to a third party; local tools only regex text. Boundry 1.0 is a **Local Verifiable AI Airlock** (MIT Open Source, 0 servers, 0 advisories).                                                                                                                       |
| **0:45 – 2:15** | **Act 1: Round-Trip Session Vault + Live Unmask**              | In ChatGPT (or demo), paste: `Follow up with alice@example.org and bob@example.org; desk (202) 555-0147.` Click **Redact with vault**. Open DevTools _Network → Payload_ to prove only `[EMAIL_1]`, `[EMAIL_2]`, `[PHONE_1]` leave the browser. Send and watch Boundry **automatically unmask** the AI's reply in the DOM. Click **Show masked / Show real** and **Clear vault** on the badge. |
| **2:15 – 3:45** | **Act 2: Same-Format Document Sanitization + SHA-256 Receipt** | Drop a synthetic `.docx` or `.xlsx` containing SSNs, hidden metadata/thumbnails, or comments. Show the itemized dialog changes. Click **Export receipt (.json)** and open it to show original vs. sanitized SHA-256 hashes with **zero raw secrets**. Click **Attach sanitized copy** and let the AI summarize the intact file.                                                                |
| **3:45 – 4:45** | **Act 3: Compliance Packs + Hidden Prompt-Injection Defense**  | Open **Settings** → check **Healthcare / HIPAA** and **Dev / SecOps** (note the `Zero-egress · Local only` pill and `chrome.storage.managed` support). Show a `MRN: CLINIC-778812` or `postgres://admin:pass@host/db` prompt get blocked immediately. Optionally show a DOCX with white-on-white prompt injection get caught.                                                                  |
| **4:45 – 6:15** | **Act 4: Empirical Credibility (Max Size + 90-File Matrix)**   | Present the exact `LIMITS` table (25 MB container / ~5 MB text / 300 PDF pages / 10 files max) and show `docs/results/CREDIBILITY-BENCHMARK.md` + `docs/results/e2e-credibility-report.json`: **90/90 files (10 per type × 9 formats)** tested both in Node and in real Chromium with Playwright — **0 residual leaks, 0% false positives**.                                                   |
| **6:15 – 7:00** | **Honest Security Boundaries & Q&A**                           | State clearly what Boundry does _not_ claim to solve: direct APIs/native apps outside the browser, cloud-drive pickers, site draft autosave before send, unlabelled free-text names (no local NER yet), and pixel OCR on raw images (kept fail-closed by design, while PNG/JPEG metadata is scanned). Close with `npm run verify` reproducibility.                                             |

---

## 4. Live-Browser Verification Protocol (Edge / Chrome)

Before tagging the final release, record your live session results against real AI sites:

1. **ChatGPT (`chatgpt.com`), Claude (`claude.ai`), Gemini (`gemini.google.com`):**
   - Verify **Boundry active** badge after tab reload.
   - Run 1 **Round-Trip Vault** prompt (`[EMAIL_1]` sent in DevTools Network payload → real email restored visually in AI reply).
   - Run 1 **DOCX + 1 XLSX + 1 PDF** native copy upload + **Export receipt (.json)**.
   - Run 1 **>25 MB** file check (instant fail-closed rejection).
   - Inspect extension worker Network tab (`edge://inspect/#extensions`): verify **0 outbound requests**.
