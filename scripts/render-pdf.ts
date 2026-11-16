// Renders the first pages of PDFs to PNG with pdf.js in headless Chromium (visual evidence for
// sanitized copies). Usage: npx tsx scripts/render-pdf.ts <in.pdf> <out.png> [page=1] [scale=1.5]
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { chromium } from '@playwright/test';

const [input, output, pageArg, scaleArg] = process.argv.slice(2);
if (!input || !output) throw new Error('usage: render-pdf <in.pdf> <out.png> [page] [scale]');
const root = path.resolve('node_modules/pdfjs-dist/legacy/build');
const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  await page.route('http://render.local/**', async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === '/doc.pdf')
      return route.fulfill({ body: readFileSync(input), contentType: 'application/pdf' });
    if (url.pathname.endsWith('.mjs'))
      return route.fulfill({
        body: readFileSync(path.join(root, path.basename(url.pathname))),
        contentType: 'text/javascript',
      });
    return route.fulfill({
      body: '<!doctype html><body style="margin:0;background:#888"><canvas id="c"></canvas></body>',
      contentType: 'text/html',
    });
  });
  await page.goto('http://render.local/');
  const size = await page.evaluate(
    async ({ n, scale }) => {
      const pdfjs = await import('http://render.local/pdf.mjs' as string);
      pdfjs.GlobalWorkerOptions.workerSrc = 'http://render.local/pdf.worker.mjs';
      const doc = await pdfjs.getDocument({ url: 'http://render.local/doc.pdf' }).promise;
      const p = await doc.getPage(n);
      const viewport = p.getViewport({ scale });
      const canvas = document.getElementById('c') as HTMLCanvasElement;
      canvas.width = viewport.width;
      canvas.height = viewport.height;
      await p.render({ canvasContext: canvas.getContext('2d')!, viewport }).promise;
      return { w: viewport.width, h: viewport.height };
    },
    { n: Number(pageArg ?? 1), scale: Number(scaleArg ?? 1.5) },
  );
  await page.setViewportSize({ width: Math.ceil(size.w), height: Math.ceil(size.h) });
  await page.locator('#c').screenshot({ path: output });
  console.log(`rendered ${output}`);
} finally {
  await browser.close();
}
