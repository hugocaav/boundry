# Roadmap (after 0.5.0)

Done since the previous roadmap: same-format sanitized copies for Word, Excel, PowerPoint, PDF (a defined subset), CSV, JSON, JSON Lines and text, built and verified in a terminable offscreen worker; strict ZIP/XML/package reading; attachment approval by identity (0.5.0). Layout-preserving redaction for Word documents (0.4.x).

Open, in rough priority order:

1. **Live verification with recorded evidence**: file handling on each provider; attachment-chip names on each provider (approval now depends on them); Claude and consumer Copilot selectors; Microsoft 365 Copilot redaction and attachment indicators.
2. **Hard inspection timeout for originals**: copies already run in a terminable worker; the inspection of the original still runs on the page thread (bounded by size limits and checked between steps). Move it into the same worker.
3. **Wider PDF subset**: Type3 and symbolic fonts, text in form XObjects, annotation appearance streams; image redaction (with OCR) for scans and pictures, which today get no PDF copy.
4. **Pictures in Word copies** (removed safely, as in Excel and PowerPoint) instead of refusing the Word copy.
5. **Column-aware detection** for spreadsheets and CSV (a nine-digit number under an "SSN" header several rows up is not detected today).
6. **Reversible pseudonymization**: consistent placeholders sent to the AI and restored on screen in its answers.
7. **Hidden-text visibility detection** in documents (white-on-white, tiny or off-page text) as a prompt-injection warning.
8. **IT-managed policy** (`storage.managed`): force protection on, push company terms, prevent disabling.
9. **False-positive study** on a large public set of everyday prompts; calibrate the token heuristic.
10. Cloud-drive pickers and the File System Access API; edits to previous messages; additional providers; optional organization export of activity counts.
