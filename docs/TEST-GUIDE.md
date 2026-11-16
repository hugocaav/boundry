# Manual test guide — Boundry 0.5.0 in Edge

## 0. Install the new build

1. In the project folder run `npm run build`.
2. Open `edge://extensions`, find **Boundry**, click **Reload** (or _Load unpacked_ → `.output/chrome-mv3` if it is not installed). The version must read **0.4.4**.
3. Reload every ChatGPT / Claude / Gemini / Copilot tab. Bottom-right badge: **Boundry active**. If it says _unavailable_, reload the tab; if it persists, that site's layout is not recognized — note it.

## 1. New categories

| #   | Type and press Enter                            | Expected                                                                                                  |
| --- | ----------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| 1.1 | `My card is 4111 1111 1111 1111`                | SUBMISSION BLOCKED · _Payment cards_ · no Send anyway                                                     |
| 1.2 | `password: Hunter2Hunter2`                      | BLOCKED · _Passwords_                                                                                     |
| 1.3 | `Call me at (303) 555-0100`                     | REVIEW BEFORE SHARING · _Phone numbers_ · Send anyway available                                           |
| 1.4 | `Fix src/components/UserProfileCard2Header.tsx` | Sends normally (no dialog)                                                                                |
| 1.5 | Repeat 1.1, choose **Redact draft**             | Draft becomes `My card is [REDACTED_PAYMENT_CARD]`, notice "Redacted…", nothing sent until you press Send |

## 2. Company terms

1. Click the Boundry toolbar icon → **Settings** → under _Company terms_ type `Acme Corporation` and `Project Juniper` (one per line) → **Save terms** → "Settings saved on this device."
2. Type `ab` alone and Save → error about 3–100 characters. Put the two terms back and Save.
3. In ChatGPT send `Summarize the Q4 report. Customer: Acme Corporation.` → REVIEW BEFORE SHARING · _Company terms_.
4. **Redact draft** → `Customer: [REDACTED_CONFIDENTIAL].`

## 3. Paste notice

1. Copy this line: `Card 4111 1111 1111 1111, mail ana@example.com`
2. Paste it into the message box → a teal notice: _Pasted text contains: Payment cards, Email addresses…_ (disappears after ~12 s).
3. Press Enter → still BLOCKED. Clear the box.

## 4. Files (ChatGPT; repeat on Gemini/Claude if signed in)

Run `npm run demo:files` once to create the sample documents in `docs/test-files/`. Use the **+ / attach** button or drag the file onto the chat:

| File                                                                    | Expected                                                                                                                                                                                                                                 |
| ----------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `customer-report.pdf`                                                   | _ATTACHMENT BLOCKED · 3 sensitive findings_ · original **not** attached · **Attach sanitized copy** attaches `customer-report.boundry-redacted.pdf`: the same pages, values removed and covered with black boxes                         |
| `internal-report.docx`                                                  | Same, 3 findings (values split across formatting runs) · **Attach sanitized copy** attaches `internal-report.boundry-redacted.docx`, a new Word document that opens in Word with `[REDACTED_…]` placeholders and the original formatting |
| `tests/fixtures/office/excel-authored.xlsx`, `powerpoint-authored.pptx` | Blocked · the review line says `attaches … .xlsx (Excel workbook, structure kept)` / `.pptx (PowerPoint presentation, layout kept)` and what changes · the copies open in Excel/PowerPoint with `[REDACTED_…]` placeholders              |
| `contacts-email.txt`                                                    | Review dialog · **Attach anyway** attaches the original; **Cancel** attaches nothing                                                                                                                                                     |
| `meeting-notes.pdf`, `visits-clean.csv`                                 | Attach normally with "File scanned. No sensitive information detected."                                                                                                                                                                  |
| `scanned-contract.pdf`, `screenshot.png`                                | _File could not be safely inspected_ · nothing is attached                                                                                                                                                                               |

The controlled proof (what actually reached an upload endpoint) is the demo page: `npm run demo`, section "Files that reached the receiver".

## 5. Activity summary

1. Open the toolbar popup. _Last 7 days on this device_ shows counts for what you just did (Blocked, Reviewed, Redacted, Sent anyway, Files stopped).
2. **Export** downloads `boundry-activity-YYYY-MM-DD.json`. Open it: only dates, event names and category names — no message text, no card numbers.
3. **Clear** resets the counts.

## 6. Other sites (if you have accounts)

On **Gemini**, **Claude**, **Copilot** and **Microsoft 365 Copilot** (`copilot.cloud.microsoft`), in a new chat:

1. Badge says **Boundry active**.
2. `mi SSN es 123456789` + Enter → BLOCKED. Cancel → click the site's Send arrow → BLOCKED again.
3. **Redact draft** → `mi SSN es [REDACTED_SSN]` → press Send yourself → message sent with the placeholder.
4. `Boundry synthetic test: reply only OK` → sends normally.

If a site shows _Boundry unavailable_ or sends without a dialog, take a screenshot and note the site — that layout needs its selector updated.

## 7. Off switch

Popup → Settings → turn **Enable protection** off → `mi SSN es 123456789` sends without checks (use a throwaway chat, then delete it). Turn it back on.

Record what you observed (site, case, pass/fail, screenshot) — that is your live evidence for the meeting.
