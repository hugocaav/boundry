# Boundry 1.0.0

## Problem

A single pasted prompt, screenshot or document can expose credentials or personal information to an AI service. A separate cloud scanner would also need access to that content.

## Approach

Boundry checks drafts and supported attachments in the browser. It flags sensitive patterns, offers redaction and checks generated copies before handing them to the chat site. An optional in-memory vault keeps placeholders consistent within a document.

## What changed

This release keeps values masked until the user chooses to reveal them, removes filenames from exported receipts and separates personal preferences from organization settings. The build now checks packaged permissions, icons, licenses and offline OCR assets.

![Boundry reviewing a synthetic email address in a demonstration chat](boundry-review.png)

## Limits

Pattern matching and English OCR can miss sensitive content, especially short unlabeled tokens. Websites may save drafts before submission. Browser automation uses simulated chat pages. Confirm the active indicator and review each file before sharing.

See [installation instructions](../README.md#quick-start), [privacy policy](../PRIVACY.md) and [security reporting](../SECURITY.md).
