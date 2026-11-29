# Roadmap (after 0.5.1)

Done since the previous roadmap: same-format sanitized copies for Word, Excel, PowerPoint, PDF (a defined subset), CSV, JSON, JSON Lines and text, built and verified in a terminable offscreen worker; strict ZIP/XML/package reading; attachment approval by identity (0.5.0). In 0.5.1: moved initial file inspection into the same terminable offscreen worker (30 s / 60 s budgets), added offscreen handshake/recovery and structured error codes, enabled picture-safe native Word copies and namespace-safe Excel drawings, expanded phone and labelled short-token detection, and blocked ambiguous same-name attachment approval.

Open, in rough priority order:

1. **Live verification with recorded evidence**: provider-side receipt / delivered bytes checks; attachment-chip names on each provider (approval now depends on them); Claude and consumer Copilot selectors; Microsoft 365 Copilot redaction and attachment indicators.
2. **Wider PDF subset**: Type3 and symbolic fonts, text in form XObjects, annotation appearance streams; image redaction (with OCR) for scans and pictures, which today get no PDF copy.
3. **Column-aware detection** for spreadsheets and CSV (a nine-digit number under an "SSN" header several rows up is not detected today).
4. **Reversible pseudonymization**: consistent placeholders sent to the AI and restored on screen in its answers.
5. **Hidden-text visibility detection** in documents (white-on-white, tiny or off-page text) as a prompt-injection warning.
6. **IT-managed policy** (`storage.managed`): force protection on, push company terms, prevent disabling.
7. **False-positive study** on a large public set of everyday prompts; calibrate the token heuristic.
8. Cloud-drive pickers and the File System Access API; edits to previous messages; additional providers; optional organization export of activity counts.
