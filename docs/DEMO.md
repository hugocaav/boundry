# Five-minute demonstration — Friday, October 23, 2026

## Prepare

Run `npm ci`, `npm run build`, then `npm run demo`. Load `.output/chrome-mv3` as an unpacked extension in Chrome. Open `http://127.0.0.1:4173` and reload. Restore/save defaults in extension settings. Check enabled protection and recognized controlled-demo composer in the popup. Use built-in fictional scenarios only. Keep the terminal running.

Run `npm run verify` before the meeting. The fixture UI does not perform detection. Have `docs/screenshots/` and `docs/results/` as backup evidence, clearly labeled as prior local recordings.

## 0:00–0:40 — Problem

“Employees use AI to write, summarize and solve problems. They can accidentally include customer records or credentials. Boundry adds a local checkpoint before supported text submissions. This cybersecurity clinic prototype is not an enterprise DLP guarantee.”

Point out the loopback receiver, a real HTTP destination independent of the detector. No external AI provider is called here.

## 0:40–1:15 — Safe productivity

Choose **Safe question** and Send. The log gains the synthetic question. Choose **Password policy** and Send: discussion about passwords is allowed without a critical alert.

## 1:15–2:15 — Stop a disclosure

Clear the log, choose **Customer SSN**, press Enter. The extension says **Submission blocked** and identifies the category. Receiver remains empty. Close with Escape and try Send again: still blocked. BLOCK has no generic Continue/Send anyway.

“The number is fictional. The detector checks structure, not whether a real person owns it.”

## 2:15–3:05 — Correct the prompt

Choose **Redact & continue**. Show `[REDACTED_SSN]` in the composer and one received entry with redacted/custom content omitted from the log. The sanitized composer was rechecked before sending. Browser tests inspect the actual HTTP body and confirm the original SSN is absent.

“Only detected ranges are removed. An undetected name or confidential idea could remain.”

## 3:05–3:55 — Credentials and policy

Clear the log, choose **Synthetic credential**, send: BLOCK. After editing/closing, choose **Multiple findings**: multiple categories and strongest decision wins. Optionally use **Customer identifier** for mandatory REDACT and **Email warning** for explicit one-time consent. Consent never bypasses an SSN or credential BLOCK under defaults.

## 3:55–4:25 — Privacy and deployment

Open settings. Show organization and category decisions. Only configuration is saved locally; prompts are not retained, classified remotely or collected for analytics. The controlled receiver is the intended destination and displays predefined fictional fixtures only.

Explain unpacked installation for a pilot. Users can disable or change policies; administrator enforcement is future work.

## 4:25–5:00 — Evidence and next steps

Show `docs/results/tests.json` and `evaluation.json`. Explain the 60-case development corpus and two remaining misses. Do not present these metrics as real-world accuracy.

“The controlled application is verified. ChatGPT has an experimental adapter, but its live probe encountered an access challenge, so authenticated provider testing is not passed. Files, unsupported apps, direct network sends, names and semantic confidentiality are not covered. Next are live provider verification, an independent dataset and a small pilot.”

## Acceptance evidence

| Test            | Evidence                                                                       |
| --------------- | ------------------------------------------------------------------------------ |
| A Safe          | Safe prompt reaches controlled receiver                                        |
| B SSN           | Warning, zero receiver requests                                                |
| C Credential    | Synthetic credential blocked                                                   |
| D Redaction     | Sanitized request, re-evaluation, original value absent                        |
| E Context       | Password-policy discussion allowed                                             |
| F Privacy       | No third-party requests in tested flow; no prompt in extension/browser storage |
| G Persistence   | Full browser shutdown/restart retains policy and blocking                      |
| H Real provider | **Not passed**; access challenge prevented composer verification               |

If inactive, check enabled settings, installation, reload and port 4173. If controls cannot be checked, do not present protection as active. Never troubleshoot with real customer records.
