# Three-minute demo — Boundry v0.3.2

Before the meeting: Boundry 0.3.2 reloaded in Edge, ChatGPT tab reloaded, badge **Boundry active**, company terms `Acme Corporation` saved, activity cleared, `docs/test-files/` open in Explorer. Synthetic data only.

| Time      | Action                                                                                          | Expected                                                  |
| --------- | ----------------------------------------------------------------------------------------------- | --------------------------------------------------------- |
| 0:00–0:20 | "Checks run on this device, inside the normal chat box." Send `Boundry demo: reply only OK.`    | Normal answer.                                            |
| 0:20–0:50 | Paste `mi SSN es 123456789`, press Enter; Cancel; click Send.                                   | Blocked both times; nothing sent.                         |
| 0:50–1:15 | **Redact draft**, then press Send yourself.                                                     | Only `mi SSN es [REDACTED_SSN]` is sent.                  |
| 1:15–1:40 | Send `Summarize the Q4 report. Customer: Acme Corporation.` (matches slide 4).                  | Review: _Company terms_; Redact or Send anyway once.      |
| 1:40–2:10 | Attach `customers-ssn.csv`, then `visits-clean.csv`.                                            | First is refused before ChatGPT sees it; second attaches. |
| 2:10–2:35 | Open the popup.                                                                                 | 7-day counts; Export shows counts only, no text.          |
| 2:35–3:00 | Optional: same SSN test on Gemini. Close with limits: images/PDF, voice, autosave, direct APIs. | Same dialog on a second provider.                         |

If the badge says unavailable, reload the tab and do not present the page as protected.
