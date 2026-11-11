# Roadmap (after 0.4.4)

Done since the previous roadmap: PDF, Word, Excel and PowerPoint inspection, attachment quarantine and sanitized copies (0.4.x).

Open, in rough priority order:

1. **Live verification with recorded evidence**: file handling on each provider; Claude and consumer Copilot selectors; Microsoft 365 Copilot redaction and attachment indicators.
2. **Hard inspection timeout**: parse files in a worker inside an offscreen document so a hung parser can be terminated. Today a timeout cancels between steps; a single synchronous step is bounded only by the size limits.
3. **Reversible pseudonymization**: consistent placeholders sent to the AI and restored on screen in its answers.
4. **Hidden-text visibility detection** in documents (white-on-white, tiny or off-page text) as a prompt-injection warning.
5. **OCR** for images and scanned PDFs, which are rejected today.
6. **IT-managed policy** (`storage.managed`): force protection on, push company terms, prevent disabling.
7. **False-positive study** on a large public set of everyday prompts; calibrate the token heuristic.
8. Cloud-drive pickers and the File System Access API; edits to previous messages; additional providers.
9. Layout-preserving redaction for Word documents; optional organization export of activity counts.
