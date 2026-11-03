# After v0.3

1. Verify Claude and Copilot selectors signed in (and Gemini file upload signed in); record results in `docs/results/`.
2. IT-managed policy: read `storage.managed` so an administrator can force protection on, set company terms and prevent disabling (Edge/Chrome enterprise policy).
3. Measure false positives on a large public set of everyday prompts; calibrate the token heuristic.
4. PDF/DOCX text extraction for attachments; images remain out of scope.
5. Edits to previous messages and additional providers as separately validated adapters.
6. Optional organization export of activity counts (still counts only), if a pilot asks for it.
