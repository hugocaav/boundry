# Release checklist

## Build from a clean checkout

Use Node.js 24 and run the following commands from the repository root.

```sh
npm ci
npx playwright install chromium
npm run verify
npm audit
npm run build:edge
npm run zip
npm run verify:zip
```

The ZIP check compares the release version, packaged resources, permissions, host list, local OCR assets and policy schema. Keep the printed SHA-256 alongside the release. Only distribute the extension archive. Personal notes, test data and browser profiles belong outside it.

## Before publishing

- Confirm CI passes on the release commit. Review dependency licenses and update third-party notices when changing bundled libraries or model files.
- Load the release in clean Chrome and Edge profiles. On each advertised service, use synthetic data to check the active badge, send and cancel, document review, vault reveal and clearing. Automated browser tests use simulated pages. Also verify managed settings on an enrolled device before promising enterprise support.
- Verify the private security reporting link is enabled. Publish the privacy policy at a public URL and use that URL for store submissions.
- Prepare the store listing, screenshot, data-use disclosures and permission explanations. Explain that storage saves preferences and counters, offscreen runs local file processing, and site access covers supported chat editors.
- Upload the verified ZIP to the intended channel after review. Confirm the version is newer than any existing store release. Record the release tag, commit and archive checksum.

See the [Chrome submission guide](https://developer.chrome.com/docs/webstore/publish) and [listing image guidance](https://developer.chrome.com/docs/webstore/images).
