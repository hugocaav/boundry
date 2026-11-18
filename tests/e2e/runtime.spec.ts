// Runtime isolation and resource safety with the real built extension: offscreen start-up and
// recovery, service-worker restarts, concurrency, cancellation, forced failures, an extension
// reload under an open tab, and a rewritten build folder. Every scenario runs in a loop and checks
// what the page's handlers and the upload endpoint received. Synthetic data only.
import {
  test as base,
  chromium,
  type BrowserContext,
  type Page,
  type Worker,
} from '@playwright/test';
import { cpSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, expect } from './fixtures';
import { decodedPackage, decodedPdf } from './decode';
import { makeDocx, makePdf, para } from '../fixtures/files';
import { makeWorkbook } from '../fixtures/office';

const BUILD = path.resolve(process.env.BOUNDRY_EXTENSION ?? '.output/chrome-mv3');
const EVIDENCE = 'docs/remediation/evidence/runtime';
const SSN = '123-45-6789';
const MIME = {
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pdf: 'application/pdf',
};
const provider = `<!doctype html><html><body>
<div class="input-area"><fieldset class="input-area-fieldset"><div class="text-input-field">
<rich-textarea><div class="ql-editor textarea" role="textbox" aria-label="Enter a prompt for Gemini" contenteditable="true"><p><br></p></div></rich-textarea>
<div class="trailing"><input type="file" id="file" multiple><button aria-label="Send message">Send</button></div>
</div></fieldset></div>
<script>
window.seen = [];
const input = document.querySelector('#file');
input.addEventListener('change', () => {
  for (const f of input.files) {
    window.seen.push(f.name);
    fetch('/upload?name=' + encodeURIComponent(f.name), { method: 'POST', body: f });
  }
});
</script></body></html>`;
type Upload = { name: string; body: Buffer };
async function site(context: BrowserContext) {
  const uploads: Upload[] = [];
  await context.route('https://gemini.google.com/**', async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === '/upload') {
      uploads.push({
        name: url.searchParams.get('name')!,
        body: route.request().postDataBuffer()!,
      });
      await route.fulfill({ status: 200, body: '{}' });
    } else await route.fulfill({ status: 200, body: provider, contentType: 'text/html' });
  });
  return uploads;
}
const seen = (p: Page) => p.evaluate(() => (window as unknown as { seen: string[] }).seen);

// Synthetic inputs, each with one SSN, one email and a phone number.
const FILES = {
  docx: () => ({
    name: 'memo.docx',
    mimeType: MIME.docx,
    buffer: Buffer.from(
      makeDocx({ body: para(`SSN: ${SSN}`) + para('Contact ana.lopez@example.com, 555-0100') }),
    ),
  }),
  pdf: (pages = 1) => ({
    name: 'report.pdf',
    mimeType: MIME.pdf,
    buffer: Buffer.from(
      makePdf({
        pages: Array.from({ length: pages }, (_, i) =>
          i === 0
            ? [`SSN: ${SSN}`, 'Contact ana.lopez@example.com']
            : [`Page ${i + 1}: public quarterly summary.`],
        ),
      }),
    ),
  }),
  xlsx: (rows = 3) => ({
    name: 'book.xlsx',
    mimeType: MIME.xlsx,
    buffer: Buffer.from(
      makeWorkbook({
        sheets: [
          {
            name: 'Data',
            rows: [
              ['Name', 'Value'],
              ['SSN', SSN],
              ...Array.from({ length: rows }, (_, i) => [`row ${i}`, i]),
            ],
          },
        ],
      }),
    ),
  }),
};
type Kind = keyof typeof FILES;
const decoded = async (kind: Kind, body: Buffer) =>
  kind === 'pdf' ? decodedPdf(body) : Object.values(decodedPackage(body)).join('\n');

/** Select a file; returns the review dialog's text and the selection-to-dialog time. */
async function review(p: Page, file: { name: string; mimeType: string; buffer: Buffer }) {
  const t0 = Date.now();
  await p.locator('#file').setInputFiles(file);
  const dialog = p.getByRole('dialog');
  await expect(dialog)
    .toContainText(file.name, { timeout: 90_000 })
    .catch(async (e: Error) => {
      const notice = await p.locator('[data-boundry-notice]').allInnerTexts();
      throw new Error(`${e.message}\nseen=${JSON.stringify(await seen(p))} notice=${notice}`);
    });
  const ms = Date.now() - t0;
  return { text: (await dialog.innerText()).replace(/\s+/g, ' '), ms };
}
const redacted = (name: string) => name.replace(/(\.[a-z]+)$/, '.boundry-redacted$1');
/** One full round: review offers the verified copy; only its bytes reach the site. */
async function sanitize(p: Page, uploads: Upload[], kind: Kind, file = FILES[kind]()) {
  const before = uploads.length;
  const r = await review(p, file);
  expect(r.text).toContain(`attaches ${redacted(file.name)}`);
  await p.getByRole('button', { name: 'Attach sanitized copy' }).click();
  await expect.poll(() => uploads.length).toBe(before + 1);
  const up = uploads.at(-1)!;
  expect(up.name).toBe(redacted(file.name));
  const text = await decoded(kind, up.body);
  expect(text).not.toContain(SSN);
  expect(text).not.toContain('ana.lopez@example.com');
  expect(uploads.some((u) => u.name === file.name)).toBe(false);
  return r.ms;
}
async function cancel(p: Page) {
  await p.getByRole('button', { name: 'Cancel' }).click();
  await expect(p.getByRole('dialog')).toHaveCount(0);
}
const sw = async (context: BrowserContext): Promise<Worker> =>
  context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
type Chrome = {
  chrome: {
    runtime: { sendMessage(m: unknown): Promise<unknown> };
    offscreen: {
      closeDocument(): Promise<void>;
      createDocument(o: unknown): Promise<void>;
    };
  };
};
const closeOffscreen = async (context: BrowserContext) =>
  (await sw(context)).evaluate(() =>
    (globalThis as unknown as Chrome).chrome.offscreen.closeDocument().then(
      () => 'closed',
      () => 'none',
    ),
  );
async function stopServiceWorker(context: BrowserContext) {
  const cdp = await context.browser()!.newBrowserCDPSession();
  const { targetInfos } = (await cdp.send('Target.getTargets')) as {
    targetInfos: { targetId: string; type: string }[];
  };
  for (const t of targetInfos.filter((t) => t.type === 'service_worker'))
    await cdp.send('Target.closeTarget', { targetId: t.targetId });
  await cdp.detach();
}
/** An extension page, to talk to the offscreen document directly. */
async function extensionPage(context: BrowserContext) {
  const worker = await sw(context);
  const page = await context.newPage();
  await page.goto(`chrome-extension://${new URL(worker.url()).host}/options.html`);
  return page;
}
const ping = (ext: Page) =>
  ext.evaluate(() =>
    (globalThis as unknown as Chrome).chrome.runtime
      .sendMessage({ type: 'boundry-offscreen-ping' })
      .catch(() => null),
  ) as Promise<{ protocol: number; jobs: number; running: number } | null>;
/** No job (and so no worker) is left in the offscreen document. */
async function noJobs(ext: Page) {
  await expect.poll(async () => (await ping(ext))?.jobs ?? 0).toBe(0);
}

/** One JSON file per scenario (synthetic data only), kept as evidence of the loops and timings. */
function record(name: string, data: unknown) {
  const dir = path.join(EVIDENCE, process.env.BOUNDRY_EXTENSION ? 'other-build' : 'current-build');
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    path.join(dir, `${name}.json`),
    JSON.stringify({ generated: new Date().toISOString(), ...(data as object) }, null, 2),
  );
}

test('cold and warm start: DOCX, PDF and XLSX copies through the runtime, bytes checked', async ({
  context,
}) => {
  test.setTimeout(120_000);
  const uploads = await site(context);
  const p = await context.newPage();
  await p.goto('https://gemini.google.com/app');
  const rounds: Record<string, number>[] = [];
  for (let i = 0; i < 3; i++) {
    const round: Record<string, number> = {};
    for (const kind of ['docx', 'pdf', 'xlsx'] as const)
      round[kind] = await sanitize(p, uploads, kind);
    rounds.push(round);
  }
  expect(await seen(p)).toEqual(
    Array.from({ length: 3 }, () => [
      'memo.boundry-redacted.docx',
      'report.boundry-redacted.pdf',
      'book.boundry-redacted.xlsx',
    ]).flat(),
  );
  record('coldWarm', { loops: 3, msSelectionToDialog: rounds, note: 'round 0 docx is cold' });
});

test('service worker stopped between jobs: every job still gets a verified copy', async ({
  context,
}) => {
  test.setTimeout(120_000);
  const uploads = await site(context);
  const p = await context.newPage();
  await p.goto('https://gemini.google.com/app');
  const ms: number[] = [];
  for (let i = 0; i < 6; i++) {
    await stopServiceWorker(context);
    ms.push(await sanitize(p, uploads, (['docx', 'xlsx', 'pdf'] as const)[i % 3]!));
  }
  record('serviceWorkerStopped', { loops: 6, ms });
});

test('offscreen document closed between jobs: recreated, every job succeeds', async ({
  context,
}) => {
  test.setTimeout(120_000);
  const uploads = await site(context);
  const p = await context.newPage();
  await p.goto('https://gemini.google.com/app');
  const ms: number[] = [];
  for (let i = 0; i < 6; i++) {
    await closeOffscreen(context);
    ms.push(await sanitize(p, uploads, (['xlsx', 'pdf', 'docx'] as const)[i % 3]!));
  }
  record('offscreenClosed', { loops: 6, ms });
});

test('offscreen document closed or service worker stopped mid-job: retried once, still verified', async ({
  context,
}) => {
  test.setTimeout(180_000);
  const uploads = await site(context);
  const p = await context.newPage();
  await p.goto('https://gemini.google.com/app');
  const results: string[] = [];
  for (let i = 0; i < 6; i++) {
    const file = FILES.xlsx(4000); // long enough to be interrupted
    const done = sanitize(p, uploads, 'xlsx', file);
    await p.waitForTimeout(150 + 100 * (i % 3));
    results.push(i % 2 ? await closeOffscreen(context) : (await stopServiceWorker(context), 'sw'));
    await done;
  }
  record('interruptedMidJob', { loops: 6, interruptions: results });
});

test('20+ sequential sanitizations leave no job or worker behind', async ({ context }) => {
  test.setTimeout(240_000);
  const uploads = await site(context);
  const p = await context.newPage();
  await p.goto('https://gemini.google.com/app');
  const ms: number[] = [];
  for (let i = 0; i < 21; i++)
    ms.push(await sanitize(p, uploads, (['docx', 'xlsx', 'pdf'] as const)[i % 3]!));
  const ext = await extensionPage(context);
  await noJobs(ext);
  expect(uploads).toHaveLength(21);
  record('sequential', { loops: 21, ms, leftoverJobs: (await ping(ext))?.jobs });
});

test('concurrent requests: at most two workers run, all jobs finish, none leak', async ({
  context,
}) => {
  test.setTimeout(180_000);
  const ext = await extensionPage(context);
  const data = FILES.xlsx(1500).buffer.toString('base64');
  const runs = [];
  for (let loop = 0; loop < 3; loop++) {
    const r = await ext.evaluate(async (data) => {
      const runtime = (globalThis as unknown as Chrome).chrome.runtime;
      await runtime.sendMessage({ type: 'boundry-copy-ready' });
      let max = 0;
      let polling = true;
      const poll = (async () => {
        while (polling) {
          const s = (await runtime.sendMessage({ type: 'boundry-offscreen-ping' })) as {
            running: number;
          };
          max = Math.max(max, s.running);
          await new Promise((r) => setTimeout(r, 20));
        }
      })();
      const t0 = Date.now();
      const jobs = await Promise.all(
        Array.from({ length: 6 }, (_, i) =>
          runtime.sendMessage({
            type: i % 2 ? 'boundry-inspect' : 'boundry-copy',
            id: `c${i}-${Math.random()}`,
            name: 'book.xlsx',
            mime: '',
            data,
            terms: [],
          }),
        ),
      );
      polling = false;
      await poll;
      return {
        max,
        ms: Date.now() - t0,
        results: jobs.map((j) => {
          const x = j as { ok: boolean; name?: string; inspection?: { status: string } };
          return x.ok ? (x.name ?? x.inspection?.status) : 'failed';
        }),
      };
    }, data);
    expect(r.max).toBeLessThanOrEqual(2);
    expect(r.max).toBeGreaterThan(0);
    expect(r.results).toEqual([
      'book.boundry-redacted.xlsx',
      'blocked',
      'book.boundry-redacted.xlsx',
      'blocked',
      'book.boundry-redacted.xlsx',
      'blocked',
    ]);
    await noJobs(ext);
    runs.push(r);
  }
  record('concurrency', { loops: 3, jobsPerLoop: 6, maxRunning: 2, runs });
});

test('cancellation during processing: the worker is stopped and nothing is delivered', async ({
  context,
}) => {
  test.setTimeout(180_000);
  const uploads = await site(context);
  const p = await context.newPage();
  await p.goto('https://gemini.google.com/app');
  const ext = await extensionPage(context);
  const observed: { jobsWhileRunning: number; jobsAfter: number }[] = [];
  for (let i = 0; i < 4; i++) {
    await p.bringToFront();
    await p.locator('#file').setInputFiles(FILES.xlsx(20_000));
    await expect.poll(async () => (await ping(ext))?.running ?? 0).toBeGreaterThan(0);
    const during = (await ping(ext))!.jobs;
    // Any settings change abandons the attempt in flight (gate.reset()).
    await ext.evaluate(
      (i) =>
        (
          globalThis as unknown as {
            chrome: { storage: { local: { set(v: unknown): Promise<void> } } };
          }
        ).chrome.storage.local.set({
          settings: { version: 2, enabled: true, terms: [`term-${i}-x`] },
        }),
      i,
    );
    await noJobs(ext);
    observed.push({ jobsWhileRunning: during, jobsAfter: (await ping(ext))?.jobs ?? 0 });
    await p.waitForTimeout(500);
    await expect(p.getByRole('dialog')).toHaveCount(0);
  }
  expect(uploads).toEqual([]);
  expect(await seen(p)).toEqual([]);
  // The page is usable again afterwards.
  await sanitize(p, uploads, 'docx');
  record('cancellation', { loops: 4, observed });
});

test('offscreen creation race and a document at another URL are tolerated', async ({ context }) => {
  test.setTimeout(120_000);
  const uploads = await site(context);
  const p = await context.newPage();
  await p.goto('https://gemini.google.com/app');
  const ext = await extensionPage(context);
  const outcomes: unknown[] = [];
  for (let i = 0; i < 5; i++) {
    await closeOffscreen(context);
    // Race: the service worker itself starts creating the document while 8 callers ask.
    const worker = await sw(context);
    const ready = await Promise.all([
      worker.evaluate(() =>
        (globalThis as unknown as Chrome).chrome.offscreen
          .createDocument({
            url: '/offscreen.html',
            reasons: ['WORKERS'],
            justification: 'test race',
          })
          .then(
            () => 'created',
            (e: Error) => e.message.slice(0, 60),
          ),
      ),
      ext.evaluate(() =>
        Promise.all(
          Array.from({ length: 8 }, () =>
            (globalThis as unknown as Chrome).chrome.runtime.sendMessage({
              type: 'boundry-copy-ready',
            }),
          ),
        ),
      ),
    ]);
    expect(ready[1]).toEqual(Array(8).fill(true));
    // A stale document at another URL (no listener for our messages) is replaced.
    await closeOffscreen(context);
    await worker.evaluate(() =>
      (globalThis as unknown as Chrome).chrome.offscreen.createDocument({
        url: '/options.html',
        reasons: ['WORKERS'],
        justification: 'test stale document',
      }),
    );
    await sanitize(p, uploads, 'docx');
    outcomes.push(ready[0]);
  }
  record('createRace', { loops: 5, serviceWorkerCreate: outcomes });
});

// Builds a modified copy of the extension and loads it in its own browser.
async function launch(dir: string, extraArgs: string[] = []) {
  const context = await chromium.launchPersistentContext('', {
    channel: 'chromium',
    headless: !process.env.HEADED,
    args: [...extraArgs, `--disable-extensions-except=${dir}`, `--load-extension=${dir}`],
  });
  await sw(context);
  return context;
}
const copyBuild = () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'boundry-runtime-'));
  cpSync(BUILD, dir, { recursive: true });
  return dir;
};

base('forced sanitizer failure (copy step crashes): nothing is delivered', async () => {
  base.setTimeout(180_000);
  const dir = copyBuild();
  // The worker answers inspections normally but crashes on every copy request.
  cpSync(path.join(dir, 'sanitizer.js'), path.join(dir, 'sanitizer-real.js'));
  writeFileSync(
    path.join(dir, 'sanitizer.js'),
    `self.addEventListener('message', (e) => { if (e.data && e.data.kind === 'boundry-copy') throw new Error('forced'); });\nimportScripts('/sanitizer-real.js');\n`,
  );
  const context = await launch(dir);
  try {
    const uploads = await site(context);
    const p = await context.newPage();
    await p.goto('https://gemini.google.com/app');
    const texts: string[] = [];
    for (let i = 0; i < 6; i++) {
      const kind = (['docx', 'pdf', 'xlsx'] as const)[i % 3]!;
      const { text } = await review(p, FILES[kind]());
      expect(text).toContain('the isolated sanitizer stopped while building the copy');
      await expect(p.getByRole('button', { name: 'Attach sanitized copy' })).toHaveCount(0);
      await expect(p.getByRole('button', { name: /anyway/i })).toHaveCount(0);
      texts.push(text.replace(/.*?(no [^·]*copy: [^·]*)·.*/, '$1').trim());
      await cancel(p);
    }
    await p.waitForTimeout(500);
    expect(uploads).toEqual([]);
    expect(await seen(p)).toEqual([]);
    record('forcedCopyFailure', { loops: 6, reasons: texts });
  } finally {
    await context.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

base(
  'sanitizer missing or broken: files stay withheld, even clean ones; recovery after restore',
  async () => {
    base.setTimeout(180_000);
    const dir = copyBuild();
    const context = await launch(dir);
    try {
      const uploads = await site(context);
      const p = await context.newPage();
      await p.goto('https://gemini.google.com/app');
      const reasons: string[] = [];
      for (let i = 0; i < 3; i++) {
        rmSync(path.join(dir, 'sanitizer.js'));
        for (const file of [
          FILES.docx(),
          { name: 'clean.txt', mimeType: 'text/plain', buffer: Buffer.from('public') },
        ]) {
          const { text } = await review(p, file);
          expect(text).toContain('could not be inspected · inspection failed');
          await expect(p.getByRole('button', { name: /Attach/ })).toHaveCount(0);
          reasons.push(
            text.replace(/.*could not be inspected · ([^·]*?) (Cancel|Copies|A text).*/, '$1'),
          );
          await cancel(p);
        }
        cpSync(path.join(BUILD, 'sanitizer.js'), path.join(dir, 'sanitizer.js'));
        await sanitize(p, uploads, 'docx');
      }
      expect(uploads.map((u) => u.name)).toEqual(Array(3).fill('memo.boundry-redacted.docx'));
      record('sanitizerMissing', { loops: 3, reasons });
    } finally {
      await context.close();
      rmSync(dir, { recursive: true, force: true });
    }
  },
);

base(
  'build folder rewritten while loaded: a dead offscreen document is detected and replaced',
  async () => {
    base.setTimeout(180_000);
    const dir = copyBuild();
    const context = await launch(dir);
    try {
      const uploads = await site(context);
      const p = await context.newPage();
      await p.goto('https://gemini.google.com/app');
      const chunk = readdirSync(path.join(dir, 'chunks')).find((f) => f.startsWith('offscreen-'))!;
      const during: string[] = [];
      for (let i = 0; i < 3; i++) {
        // Mid-rewrite: offscreen.html exists but its script does not, so a document created now
        // loads without a listener. It must not stay in place after the folder is complete again.
        rmSync(path.join(dir, 'chunks', chunk));
        await closeOffscreen(context);
        const { text } = await review(p, FILES.docx());
        expect(text).not.toContain('attaches memo.boundry-redacted.docx');
        expect(text).toContain('the isolated sanitizer could not start');
        during.push(text.replace(/.*?(no [^·]*copy: [^·]*)·.*/, '$1').trim());
        await cancel(p);
        cpSync(path.join(BUILD, 'chunks', chunk), path.join(dir, 'chunks', chunk));
        await sanitize(p, uploads, 'docx');
      }
      expect(uploads).toHaveLength(3);
      record('deadOffscreenDocument', { loops: 3, duringRewrite: during });
    } finally {
      await context.close();
      rmSync(dir, { recursive: true, force: true });
    }
  },
);

base(
  'extension reloaded under an open tab: explicit refresh message, nothing delivered',
  async () => {
    base.setTimeout(180_000);
    const context = await launch(BUILD, ['--enable-unsafe-extension-debugging']);
    try {
      const cdp = await context.browser()!.newBrowserCDPSession();
      const uploads = await site(context);
      const reasons: string[] = [];
      for (let i = 0; i < 3; i++) {
        const p = await context.newPage();
        await p.goto('https://gemini.google.com/app');
        await sanitize(p, uploads, 'docx');
        await cdp.send('Extensions.loadUnpacked' as never, { path: BUILD } as never); // reload
        const before = uploads.length;
        for (const kind of ['docx', 'xlsx'] as const) {
          const { text } = await review(p, FILES[kind]());
          expect(text).toContain(
            'Boundry was updated or reloaded; refresh this page to create copies',
          );
          await expect(p.getByRole('button', { name: 'Attach sanitized copy' })).toHaveCount(0);
          reasons.push(text.replace(/.*?(no [^·]*copy: [^·]*)·.*/, '$1').trim());
          await cancel(p);
        }
        await p.waitForTimeout(300);
        expect(uploads).toHaveLength(before);
        await p.reload(); // after a refresh the page works again
        await sanitize(p, uploads, 'xlsx');
        await p.close();
      }
      record('extensionReloaded', { loops: 3, reasons });
    } finally {
      await context.close();
    }
  },
);

base('selection-to-dialog time for large and malformed inputs', async () => {
  base.setTimeout(600_000);
  const context = await launch(BUILD);
  try {
    await site(context);
    const p = await context.newPage();
    await p.goto('https://gemini.google.com/app');
    const big = 'Public text line without values. '.repeat(30);
    const zip = Buffer.from(FILES.docx().buffer);
    const inputs = [
      FILES.docx(),
      { ...FILES.pdf(20), name: 'pdf-20-pages.pdf' },
      { ...FILES.xlsx(2000), name: 'xlsx-2000-rows.xlsx' },
      { ...FILES.xlsx(20_000), name: 'xlsx-20000-rows.xlsx' },
      {
        name: 'docx-2000-paragraphs.docx',
        mimeType: MIME.docx,
        buffer: Buffer.from(
          makeDocx({
            body: Array.from({ length: 2000 }, (_, i) =>
              para(i === 7 ? `SSN: ${SSN}` : `${big} item ${i} user${i}@example.com`),
            ).join(''),
          }),
        ),
      },
      { name: 'truncated.docx', mimeType: MIME.docx, buffer: zip.subarray(0, zip.length >> 1) },
      {
        name: 'text-4m-chars.txt',
        mimeType: 'text/plain',
        buffer: Buffer.from(
          Array.from({ length: 40_000 }, (_, i) => `line ${i} contact user${i}@example.com ${big}`)
            .join('\n')
            .slice(0, 4_000_000),
        ),
      },
      { name: 'random-20mb.bin', mimeType: '', buffer: Buffer.alloc(20_000_000, 7) },
    ];
    const timings: {
      input: string;
      bytes: number;
      msSelectionToDialog: number;
      outcome: string;
    }[] = [];
    for (const file of inputs)
      for (let run = 0; run < 2; run++) {
        const { text, ms } = await review(p, file);
        const line = text.slice(text.indexOf(file.name), text.indexOf(file.name) + 220);
        timings.push({
          input: file.name,
          bytes: file.buffer.length,
          msSelectionToDialog: ms,
          outcome: line
            .replace(file.name, '')
            .replace(/ (Cancel|Copies|A text-only).*/, '')
            .trim(),
        });
        await cancel(p);
      }
    record('timings', { runs: timings });
  } finally {
    await context.close();
  }
});
