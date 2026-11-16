// Writes tests/fixtures/office/chrome-printed.pdf: a synthetic page printed to PDF by Chromium
// (Skia/PDF, composite Identity-H fonts). Every value is fictional.
import { chromium } from '@playwright/test';

const html = `<!doctype html><html><body style="font-family:Arial,sans-serif;margin:48px">
<h1>Support ticket (synthetic)</h1>
<p>Customer SSN: <b>123-45-6789</b> confirmed by phone.</p>
<p>Reply to <a href="mailto:ana.lopez@example.com">ana.lopez@example.com</a> before Friday.</p>
<table border="1" cellpadding="6" style="border-collapse:collapse">
<tr><th>Field</th><th>Value</th></tr>
<tr><td>Card</td><td>4111 1111 1111 1111</td></tr>
<tr><td>Token</td><td>api_key = BOUNDRY_TEST_TOKEN_0123456789ABCDEF</td></tr></table>
<p>Résumé: ñandú — “quoted” &amp; done.</p></body></html>`;
const browser = await chromium.launch();
const page = await browser.newPage();
await page.setContent(html);
await page.pdf({ path: 'tests/fixtures/office/chrome-printed.pdf', format: 'Letter' });
await browser.close();
console.log('wrote tests/fixtures/office/chrome-printed.pdf');
