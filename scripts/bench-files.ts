// Measures local file inspection (extraction + scan + sanitized copy) in Node. Writes
// test-results/file-benchmarks.json. Browser timing differs; see docs/FILE-PROTECTION.md.
import { performance } from 'node:perf_hooks';
import { mkdir, writeFile } from 'node:fs/promises';
import { format } from 'prettier';
import { inspectFile, sanitizedCopy } from '../src/files/inspect';
import { DEMO_LINES, makeDocx, makePdf, para } from '../tests/fixtures/files';

const lines = (n: number) =>
  Array.from({ length: n }, (_, i) => `Line ${i}: routine status text for the quarterly review.`);
const pdf = (pages: number) =>
  makePdf({
    pages: Array.from({ length: pages }, (_, p) => (p === pages - 1 ? DEMO_LINES : lines(40))),
  });
const docx = (paragraphs: number) =>
  makeDocx({
    body:
      lines(paragraphs)
        .map((l) => para(l))
        .join('') + DEMO_LINES.map((l) => para(l)).join(''),
  });
const cases: [string, string, Uint8Array][] = [
  ['pdf-small', 'small.pdf', pdf(1)],
  ['pdf-medium', 'medium.pdf', pdf(50)],
  ['pdf-large', 'large.pdf', pdf(300)],
  ['docx-small', 'small.docx', docx(20)],
  ['docx-medium', 'medium.docx', docx(2_000)],
  ['docx-large', 'large.docx', docx(20_000)],
  ['pdf-malformed', 'broken.pdf', new TextEncoder().encode('%PDF-1.7\nbroken')],
];
const results = [];
for (const [id, name, bytes] of cases) {
  const samples: number[] = [];
  let status = '';
  let heap = 0;
  for (let i = 0; i < 3; i++) {
    const before = process.memoryUsage().heapUsed;
    const start = performance.now();
    const r = await inspectFile(new File([bytes as Uint8Array<ArrayBuffer>], name), []);
    if (r.status !== 'clean' || !r.scanComplete) sanitizedCopy(r, []);
    samples.push(performance.now() - start);
    heap = Math.max(heap, process.memoryUsage().heapUsed - before);
    status = `${r.status}${r.scanComplete ? '' : ` (${r.reason})`}`;
  }
  samples.sort((a, b) => a - b);
  results.push({
    id,
    fileBytes: bytes.length,
    status,
    medianMs: Number(samples[1]!.toFixed(1)),
    maxMs: Number(samples[2]!.toFixed(1)),
    heapGrowthMbApprox: Number((heap / 1e6).toFixed(1)),
  });
}
const many = Array.from(
  { length: 10 },
  (_, i) => new File([pdf(5) as Uint8Array<ArrayBuffer>], `f${i}.pdf`),
);
const start = performance.now();
for (const f of many) await inspectFile(f, []);
const report = {
  generatedAt: new Date().toISOString(),
  environment: { node: process.version, platform: process.platform, arch: process.arch },
  note: 'Node.js, one process, synthetic documents; includes extraction, detection and (when needed) sanitized-copy generation. Heap growth is an approximate upper bound from process.memoryUsage().',
  cases: results,
  multiFile: {
    files: many.length,
    pagesEach: 5,
    totalMs: Number((performance.now() - start).toFixed(1)),
  },
};
await mkdir('test-results', { recursive: true });
await writeFile(
  'test-results/file-benchmarks.json',
  await format(JSON.stringify(report), { parser: 'json' }),
);
console.log(JSON.stringify(report, null, 2));
