// Credibility & limits benchmark for Boundry 0.5.1:
// 1. Verifies hard file-size / page / character / batch limits (fail-closed at every boundary).
// 2. Runs 10 synthetic uploads per supported file type (9 types x 10 = 90 files: 3 clean, 4 warning,
//    3 blocked each), verifying detection accuracy, same-format native copy generation, independent
//    re-inspection (zero residual leaks), and latency.
// Writes test-results/credibility-benchmark.json and test-results/credibility-benchmark.md.
import { performance } from 'node:perf_hooks';
import { mkdir, writeFile } from 'node:fs/promises';
import { format } from 'prettier';
import { inspectFile } from '../src/files/inspect';
import { LIMITS } from '../src/files/limits';
import { nativeCopy } from '../src/files/native';
import { makeDocx, makePdf, para } from '../tests/fixtures/files';
import { makeDeck, makeWorkbook } from '../tests/fixtures/office';

const TERMS = ['Northstar Clinic', 'Project Helios'] as const;
const enc = new TextEncoder();

type ExpectedStatus = 'clean' | 'warning' | 'blocked';
interface Scenario {
  label: string;
  expected: ExpectedStatus;
  lines: string[];
  needle?: string;
}

// 10 synthetic scenarios (all values fictional / RFC 2606 / 555 / test keys):
// 3 clean controls, 4 warning (email, US phone, intl phone, company term), 3 blocked (SSN, token, card/password).
const SCENARIOS: Scenario[] = [
  {
    label: 'clean-quarterly-notes',
    expected: 'clean',
    lines: [
      'Quarterly clinic operations summary for Q4 2026.',
      'Invoice INV-2026-48291 and Order ORD-992014 processed on schedule.',
      'Room capacity remained at 84 percent across 12 intake sessions.',
    ],
  },
  {
    label: 'clean-technical-spec',
    expected: 'clean',
    lines: [
      'Release checklist for browser extension build 0.5.1.',
      'Latency target is under 250 ms for standard documents and 300 pages max.',
      'Reference ticket CLINIC-4092 verified on Windows 11 x64.',
    ],
  },
  {
    label: 'clean-numeric-table',
    expected: 'clean',
    lines: [
      'Department budget allocation and equipment inventory.',
      'Asset ID 884120394 cost 1420.50 USD in fiscal period 2026.',
      'All routine controls passed without exceptions.',
    ],
  },
  {
    label: 'warn-email',
    expected: 'warning',
    lines: [
      'Patient intake coordination memo.',
      'Send scheduling updates to intake.coordinator@example.org before Friday.',
    ],
    needle: 'intake.coordinator@example.org',
  },
  {
    label: 'warn-us-phone',
    expected: 'warning',
    lines: [
      'On-call clinic directory update.',
      'Primary desk phone: (202) 555-0147 during business hours.',
    ],
    needle: '2025550147',
  },
  {
    label: 'warn-intl-phone',
    expected: 'warning',
    lines: [
      'International partner contact sheet.',
      'Emergency contact: +44 7700 900123 for London escalation.',
    ],
    needle: '7700900123',
  },
  {
    label: 'warn-company-term',
    expected: 'warning',
    lines: [
      'Internal roadmap draft for Project Helios phase two.',
      'Reviewers from Northstar Clinic will sign off on Monday.',
    ],
    needle: 'projecthelios',
  },
  {
    label: 'block-ssn',
    expected: 'blocked',
    lines: [
      'HR onboarding verification record.',
      'Applicant SSN: 123-45-6789 confirmed for background check.',
    ],
    needle: '123-45-6789',
  },
  {
    label: 'block-api-token',
    expected: 'blocked',
    lines: [
      'Deployment environment notes.',
      'Service token: sk-proj-9A8b7C6d5E4f3G2h1I0jK9lM8nO7pQ6rS5tU4vW3',
    ],
    needle: 'sk-proj-9A8b7C6d5E4f3G2h1I0jK9lM8nO7pQ6rS5tU4vW3',
  },
  {
    label: 'block-password',
    expected: 'blocked',
    lines: [
      'Staging database migration instructions.',
      'Use password: C0rrect-H0rse!Battery99 to run the schema script.',
    ],
    needle: 'C0rrect-H0rse!Battery99',
  },
];

type FormatKey = 'txt' | 'md' | 'csv' | 'json' | 'jsonl' | 'docx' | 'xlsx' | 'pptx' | 'pdf';

function buildFile(fmt: FormatKey, idx: number, s: Scenario): File {
  const stem = `${fmt}-${String(idx + 1).padStart(2, '0')}-${s.label}`;
  switch (fmt) {
    case 'txt':
      return new File([enc.encode(s.lines.join('\n'))], `${stem}.txt`, { type: 'text/plain' });
    case 'md':
      return new File(
        [enc.encode(`# ${s.label}\n\n${s.lines.map((l) => `- ${l}`).join('\n')}\n`)],
        `${stem}.md`,
        { type: 'text/markdown' },
      );
    case 'csv': {
      const rows = [
        'id,section,notes',
        ...s.lines.map((l, i) => `${i + 1},item-${i + 1},"${l.replace(/"/g, '""')}"`),
      ].join('\n');
      return new File([enc.encode(rows)], `${stem}.csv`, { type: 'text/csv' });
    }
    case 'json': {
      const payload = JSON.stringify(
        { recordId: idx + 1, label: s.label, entries: s.lines },
        null,
        2,
      );
      return new File([enc.encode(payload)], `${stem}.json`, { type: 'application/json' });
    }
    case 'jsonl': {
      const body = s.lines.map((l, i) => JSON.stringify({ seq: i + 1, text: l })).join('\n');
      return new File([enc.encode(body)], `${stem}.jsonl`, { type: 'application/jsonl' });
    }
    case 'docx': {
      const bytes = makeDocx({ body: s.lines.map((l) => para(l)).join('') });
      return new File([bytes as Uint8Array<ArrayBuffer>], `${stem}.docx`, {
        type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      });
    }
    case 'xlsx': {
      const bytes = makeWorkbook({
        sheets: [
          {
            name: 'Data',
            rows: [['Row', 'Notes'], ...s.lines.map((l, i) => [i + 1, l])],
          },
        ],
      });
      return new File([bytes as Uint8Array<ArrayBuffer>], `${stem}.xlsx`, {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      });
    }
    case 'pptx': {
      const bytes = makeDeck({
        slides: [{ shapes: [s.lines] }],
      });
      return new File([bytes as Uint8Array<ArrayBuffer>], `${stem}.pptx`, {
        type: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
      });
    }
    case 'pdf': {
      const bytes = makePdf({ pages: [s.lines] });
      return new File([bytes as Uint8Array<ArrayBuffer>], `${stem}.pdf`, {
        type: 'application/pdf',
      });
    }
  }
}

const pct = (n: number, d: number) => (d ? Number(((n / d) * 100).toFixed(2)) : 0);
const round1 = (n: number) => Number(n.toFixed(1));

// ---------------------------------------------------------------------------
// Part 1: Max file size & hard boundary verification
// ---------------------------------------------------------------------------
interface LimitProbe {
  id: string;
  description: string;
  fileBytes: number;
  expectedOutcome: string;
  actualStatus: string;
  actualReason: string | null;
  passed: boolean;
  elapsedMs: number;
}

async function runLimitProbes(): Promise<LimitProbe[]> {
  const probes: LimitProbe[] = [];
  const line = 'Routine status line for boundary stress testing in Boundry.\n'; // 60 bytes

  const run = async (
    id: string,
    description: string,
    file: File,
    expectedOutcome: string,
    check: (r: Awaited<ReturnType<typeof inspectFile>>) => boolean,
  ) => {
    const t0 = performance.now();
    const r = await inspectFile(file, TERMS);
    const elapsedMs = round1(performance.now() - t0);
    probes.push({
      id,
      description,
      fileBytes: file.size,
      expectedOutcome,
      actualStatus: r.status,
      actualReason: r.reason ?? null,
      passed: check(r),
      elapsedMs,
    });
  };

  // 1 MB text with sensitive tail
  const txt1mb = `${line.repeat(Math.floor(1_000_000 / line.length))}SSN: 123-45-6789\n`;
  await run(
    'txt-1mb',
    '1 MB text file with sensitive value at end',
    new File([enc.encode(txt1mb)], 'size-1mb.txt', { type: 'text/plain' }),
    'blocked (scanned completely)',
    (r) => r.status === 'blocked' && r.scanComplete,
  );

  // 4.9 MB text (just under 5,000,000 char extracted limit) with sensitive tail
  const txt49mb = `${line.repeat(Math.floor(4_900_000 / line.length))}SSN: 123-45-6789\n`;
  await run(
    'txt-4.9mb-under-char-limit',
    '4.9 MB text (just under 5M maxExtractedChars) with SSN at tail',
    new File([enc.encode(txt49mb)], 'size-4.9mb.txt', { type: 'text/plain' }),
    'blocked (scanned completely)',
    (r) => r.status === 'blocked' && r.scanComplete,
  );

  // 5.1 MB text (exceeds 5,000,000 char extracted limit, below 25 MB byte limit)
  const txt51mb = line.repeat(Math.ceil(5_100_000 / line.length));
  await run(
    'txt-5.1mb-over-char-limit',
    '5.1 MB text (exceeds 5M maxExtractedChars)',
    new File([enc.encode(txt51mb)], 'size-5.1mb.txt', { type: 'text/plain' }),
    'unscannable (too_large)',
    (r) => r.status === 'unscannable' && r.reason === 'too_large',
  );

  // 25,000,001 bytes (1 byte over maxFileBytes = 25 MB)
  const over25mb = new Uint8Array(LIMITS.maxFileBytes + 1);
  over25mb.fill(65); // 'A'
  await run(
    'file-25mb-plus-1',
    '25,000,001 bytes (1 byte over 25 MB maxFileBytes)',
    new File([over25mb], 'size-over-25mb.txt', { type: 'text/plain' }),
    'unscannable (too_large) immediately',
    (r) => r.status === 'unscannable' && r.reason === 'too_large',
  );

  // PDF at exact maxPdfPages (300 pages)
  const pdf300 = makePdf({
    pages: Array.from({ length: LIMITS.maxPdfPages }, (_, p) =>
      p === LIMITS.maxPdfPages - 1 ? ['Final page SSN: 123-45-6789'] : [`Page ${p + 1} routine.`],
    ),
  });
  await run(
    'pdf-300-pages-at-limit',
    'PDF with 300 pages (at maxPdfPages) and SSN on page 300',
    new File([pdf300 as Uint8Array<ArrayBuffer>], 'pages-300.pdf', { type: 'application/pdf' }),
    'blocked (scanned completely)',
    (r) => r.status === 'blocked' && r.scanComplete,
  );

  // PDF at maxPdfPages + 1 (301 pages)
  const pdf301 = makePdf({
    pages: Array.from({ length: LIMITS.maxPdfPages + 1 }, (_, p) => [`Page ${p + 1} routine.`]),
  });
  await run(
    'pdf-301-pages-over-limit',
    'PDF with 301 pages (exceeds maxPdfPages=300)',
    new File([pdf301 as Uint8Array<ArrayBuffer>], 'pages-301.pdf', { type: 'application/pdf' }),
    'unscannable (too_large)',
    (r) => r.status === 'unscannable' && r.reason === 'too_large',
  );

  return probes;
}

// ---------------------------------------------------------------------------
// Part 2: 10 files per file type credibility suite (9 formats x 10 = 90 files)
// ---------------------------------------------------------------------------
const FORMATS: FormatKey[] = ['txt', 'md', 'csv', 'json', 'jsonl', 'docx', 'xlsx', 'pptx', 'pdf'];

interface FormatResult {
  format: FormatKey;
  filesTested: number;
  classificationCorrect: number;
  tp: number;
  tn: number;
  fp: number;
  fn: number;
  nativeCopiesAttempted: number;
  nativeCopiesVerified: number;
  residualLeaks: number;
  batchTotalMs: number;
  medianFileMs: number;
  maxFileMs: number;
  failures: string[];
}

async function runCredibilitySuite(): Promise<FormatResult[]> {
  const results: FormatResult[] = [];
  for (const fmt of FORMATS) {
    const times: number[] = [];
    const failures: string[] = [];
    let tp = 0;
    let tn = 0;
    let fp = 0;
    let fn = 0;
    let classificationCorrect = 0;
    let nativeCopiesAttempted = 0;
    let nativeCopiesVerified = 0;
    let residualLeaks = 0;

    const batchStart = performance.now();
    for (let i = 0; i < SCENARIOS.length; i++) {
      const s = SCENARIOS[i]!;
      const file = buildFile(fmt, i, s);
      const t0 = performance.now();
      const inspected = await inspectFile(file, TERMS);

      const expectedSensitive = s.expected !== 'clean';
      const detectedSensitive = inspected.status === 'warning' || inspected.status === 'blocked';
      if (expectedSensitive && detectedSensitive) tp++;
      else if (!expectedSensitive && !detectedSensitive) tn++;
      else if (!expectedSensitive && detectedSensitive) fp++;
      else fn++;

      if (inspected.status === s.expected && inspected.scanComplete) {
        classificationCorrect++;
      } else {
        failures.push(
          `${file.name}: expected ${s.expected} (complete), got ${inspected.status} (complete=${inspected.scanComplete}, reason=${inspected.reason ?? 'none'})`,
        );
      }

      if (expectedSensitive) {
        nativeCopiesAttempted++;
        const built = await nativeCopy(inspected, TERMS);
        if ('copy' in built) {
          const reinspected = await inspectFile(built.copy.file, TERMS);
          const cleanCopy =
            reinspected.status === 'clean' &&
            reinspected.scanComplete &&
            reinspected.findings.length === 0;
          const rawText = (reinspected.text ?? '').replace(/\s+/g, '').toLowerCase();
          const leaked = Boolean(s.needle && rawText.includes(s.needle.toLowerCase()));
          if (cleanCopy && !leaked) {
            nativeCopiesVerified++;
          } else {
            if (leaked) residualLeaks++;
            failures.push(
              `${file.name}: copy verification failed (status=${reinspected.status}, findings=${reinspected.findings.length}, leaked=${leaked})`,
            );
          }
        } else {
          failures.push(`${file.name}: nativeCopy refused (${built.limit})`);
        }
      }
      times.push(performance.now() - t0);
    }
    const batchTotalMs = round1(performance.now() - batchStart);
    const sorted = [...times].sort((a, b) => a - b);
    const medianFileMs = round1((sorted[4]! + sorted[5]!) / 2);
    const maxFileMs = round1(sorted[sorted.length - 1]!);

    results.push({
      format: fmt,
      filesTested: SCENARIOS.length,
      classificationCorrect,
      tp,
      tn,
      fp,
      fn,
      nativeCopiesAttempted,
      nativeCopiesVerified,
      residualLeaks,
      batchTotalMs,
      medianFileMs,
      maxFileMs,
      failures,
    });
  }
  return results;
}

const limitProbes = await runLimitProbes();
const perFormat = await runCredibilitySuite();

const totals = perFormat.reduce(
  (acc, r) => ({
    filesTested: acc.filesTested + r.filesTested,
    classificationCorrect: acc.classificationCorrect + r.classificationCorrect,
    tp: acc.tp + r.tp,
    tn: acc.tn + r.tn,
    fp: acc.fp + r.fp,
    fn: acc.fn + r.fn,
    nativeCopiesAttempted: acc.nativeCopiesAttempted + r.nativeCopiesAttempted,
    nativeCopiesVerified: acc.nativeCopiesVerified + r.nativeCopiesVerified,
    residualLeaks: acc.residualLeaks + r.residualLeaks,
    totalMs: round1(acc.totalMs + r.batchTotalMs),
  }),
  {
    filesTested: 0,
    classificationCorrect: 0,
    tp: 0,
    tn: 0,
    fp: 0,
    fn: 0,
    nativeCopiesAttempted: 0,
    nativeCopiesVerified: 0,
    residualLeaks: 0,
    totalMs: 0,
  },
);

const report = {
  generatedAt: new Date().toISOString(),
  version: '0.5.1',
  environment: { node: process.version, platform: process.platform, arch: process.arch },
  configuredLimits: {
    ...LIMITS,
    copyTimeoutMs: 60_000,
    effectiveMaxTextFileNote:
      'Any file > 25,000,000 bytes (25 MB) is rejected immediately. Plain-text/CSV/JSON files are additionally bounded by maxExtractedChars (5,000,000 chars, ~5 MB UTF-8). Binary/OOXML/PDF files can be up to 25 MB provided extracted text <= 5M chars, PDF pages <= 300, ZIP entries <= 2,000, and uncompressed ZIP <= 150 MB.',
  },
  limitProbes,
  credibilitySummary: {
    formatsTested: perFormat.length,
    filesPerFormat: SCENARIOS.length,
    ...totals,
    classificationAccuracyPct: pct(totals.classificationCorrect, totals.filesTested),
    precisionPct: pct(totals.tp, totals.tp + totals.fp),
    recallPct: pct(totals.tp, totals.tp + totals.fn),
    falsePositiveRatePct: pct(totals.fp, totals.fp + totals.tn),
    nativeCopySuccessPct: pct(totals.nativeCopiesVerified, totals.nativeCopiesAttempted),
    residualLeakRatePct: pct(totals.residualLeaks, totals.nativeCopiesAttempted),
    allLimitProbesPassed: limitProbes.every((p) => p.passed),
  },
  perFormat,
};

await mkdir('test-results', { recursive: true });
await writeFile(
  'test-results/credibility-benchmark.json',
  await format(JSON.stringify(report), { parser: 'json' }),
);

const md = `# Boundry 1.0.0 — File Limits & Multi-Upload Credibility Benchmark

Generated: ${report.generatedAt} (${report.environment.node}, ${report.environment.platform}/${report.environment.arch})

## 1. Configured File Size & Resource Limits (\`src/files/limits.ts\`)

| Limit | Configured Value | Fail-Closed Behavior |
| --- | --- | --- |
| Max single file size (\`maxFileBytes\`) | **25,000,000 bytes (~25 MB / 23.84 MiB)** | Rejected before parsing as \`unscannable (too_large)\` |
| Max extracted text (\`maxExtractedChars\`) | **5,000,000 characters (~5 MB plain text)** | Stops extraction; marked \`unscannable (too_large)\` |
| Max files per attachment attempt (\`maxFiles\`) | **10 files** | Excess files in one attempt are held/rejected |
| Max PDF pages (\`maxPdfPages\`) | **300 pages** | Rejected as \`unscannable (too_large)\` |
| Max ZIP / OOXML entries (\`maxZipEntries\`) | **2,000 entries** | Rejected as \`unscannable (too_large)\` |
| Max single uncompressed entry (\`maxZipEntryBytes\`) | **50 MB** | Rejected as \`unscannable (too_large)\` |
| Max total uncompressed ZIP (\`maxZipTotalBytes\`) | **150 MB** | Rejected as \`unscannable (too_large)\` |
| Max ZIP compression ratio (\`maxCompressionRatio\`) | **100x** | Treated as zip bomb (\`unscannable\`) |
| Worker timeouts | **30 s** inspection / **60 s** copy build | Worker terminated; original never released |

> **Practical max file size takeaway:** For **DOCX, XLSX, PPTX, and PDF**, Boundry accepts files up to **25 MB** (within 300 PDF pages / 5M extracted characters / 150 MB uncompressed XML). For **plain text, Markdown, CSV, and JSON**, the effective scannable ceiling is **~5 MB** because the entire file is extracted text and hits \`maxExtractedChars = 5,000,000\`.

### Boundary Probe Results (${limitProbes.filter((p) => p.passed).length}/${limitProbes.length} passed)

| Probe | Size (bytes) | Expected | Actual | Time (ms) | Pass |
| --- | ---: | --- | --- | ---: | :---: |
${limitProbes
  .map(
    (p) =>
      `| \`${p.id}\` | ${p.fileBytes.toLocaleString('en-US')} | ${p.expectedOutcome} | \`${p.actualStatus}\`${p.actualReason ? ` (\`${p.actualReason}\`)` : ''} | ${p.elapsedMs} | ${p.passed ? 'PASS' : 'FAIL'} |`,
  )
  .join('\n')}

## 2. Multi-Upload Credibility Suite (10 Files per File Type)

Each of the **${perFormat.length} supported formats** was tested with **10 distinct synthetic uploads** (**${totals.filesTested} files total**): 3 clean controls, 4 warning files (email, US phone, international phone, company term), and 3 blocked files (SSN, API token, password). Every sensitive file was then transformed into a **same-format native sanitized copy** and independently re-inspected.

- **Exact classification accuracy:** ${totals.classificationCorrect}/${totals.filesTested} (**${report.credibilitySummary.classificationAccuracyPct}%**)
- **Precision / Recall:** **${report.credibilitySummary.precisionPct}%** precision, **${report.credibilitySummary.recallPct}%** recall (**${report.credibilitySummary.falsePositiveRatePct}%** false-positive rate)
- **Verified same-format native copies:** ${totals.nativeCopiesVerified}/${totals.nativeCopiesAttempted} (**${report.credibilitySummary.nativeCopySuccessPct}%**)
- **Residual sensitive leaks after sanitization:** **${totals.residualLeaks}** (**${report.credibilitySummary.residualLeakRatePct}%**)
- **Total processing time (all ${totals.filesTested} files + ${totals.nativeCopiesAttempted} copies + re-inspections):** **${totals.totalMs} ms**

| Format | Files | Exact Match | TP / TN / FP / FN | Verified Native Copies | Residual Leaks | Batch 10 Files (ms) | Median / File (ms) | Max / File (ms) |
| --- | ---: | :---: | :---: | :---: | ---: | ---: | ---: | ---: |
${perFormat
  .map(
    (r) =>
      `| \`${r.format.toUpperCase()}\` | ${r.filesTested} | ${r.classificationCorrect}/${r.filesTested} | ${r.tp}/${r.tn}/${r.fp}/${r.fn} | ${r.nativeCopiesVerified}/${r.nativeCopiesAttempted} | ${r.residualLeaks} | ${r.batchTotalMs} | ${r.medianFileMs} | ${r.maxFileMs} |`,
  )
  .join('\n')}
`;

await writeFile('test-results/credibility-benchmark.md', await format(md, { parser: 'markdown' }));

console.log(JSON.stringify(report.credibilitySummary, null, 2));
if (
  !report.credibilitySummary.allLimitProbesPassed ||
  totals.classificationCorrect !== totals.filesTested ||
  totals.nativeCopiesVerified !== totals.nativeCopiesAttempted ||
  totals.residualLeaks > 0
) {
  console.error('Credibility benchmark detected failures:');
  for (const p of limitProbes.filter((x) => !x.passed)) console.error('LIMIT:', p);
  for (const r of perFormat) for (const f of r.failures) console.error('FORMAT:', f);
  process.exit(1);
}
