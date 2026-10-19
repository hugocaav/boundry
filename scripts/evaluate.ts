import { performance } from 'node:perf_hooks';
import { mkdir, writeFile } from 'node:fs/promises';
import { detect } from '../src/core/detector';
import { DEFAULT_POLICY } from '../src/core/policy';
import { corpus } from '../tests/evaluation/corpus';
import { format } from 'prettier';

let tp = 0,
  fp = 0,
  fn = 0,
  tn = 0;
let categoryTP = 0,
  categoryFP = 0,
  categoryFN = 0;
const errors: { id: string; expected: string[]; detected: string[] }[] = [];
for (const row of corpus) {
  const detected = new Set(detect(row.text, DEFAULT_POLICY.organizationRules).map((f) => f.type));
  if (row.expected.length) {
    if (detected.size) tp++;
    else fn++;
  } else {
    if (detected.size) fp++;
    else tn++;
  }
  for (const type of detected)
    if (row.expected.includes(type)) categoryTP++;
    else categoryFP++;
  for (const type of row.expected) if (!detected.has(type)) categoryFN++;
  if (
    row.expected.some((t) => !detected.has(t)) ||
    [...detected].some((t) => !row.expected.includes(t))
  )
    errors.push({ id: row.id, expected: row.expected, detected: [...detected] });
}
const ratio = (a: number, b: number) => (b === 0 ? null : Number((a / b).toFixed(6)));
const lengths = [100, 1_000, 10_000, 100_000];
const latency = lengths.map((length) => {
  const text = 'Public clinic question. '
    .repeat(Math.ceil(length / 24))
    .padEnd(length, ' ')
    .slice(0, length);
  for (let i = 0; i < 20; i++) detect(text, DEFAULT_POLICY.organizationRules);
  const samples: number[] = [];
  for (let i = 0; i < 100; i++) {
    const start = performance.now();
    detect(text, DEFAULT_POLICY.organizationRules);
    samples.push(performance.now() - start);
  }
  samples.sort((a, b) => a - b);
  return {
    characters: text.length,
    samples: samples.length,
    medianMs: Number(samples[50]!.toFixed(3)),
    p95Ms: Number(samples[95]!.toFixed(3)),
  };
});
const dense = 'SSN: 123-45-6789; '.repeat(5000).slice(0, 100_000);
const denseStart = performance.now();
const denseCount = detect(dense, DEFAULT_POLICY.organizationRules).length;
const denseMs = performance.now() - denseStart;
const report = {
  generatedAt: new Date().toISOString(),
  node: process.version,
  platform: process.platform,
  architecture: process.arch,
  dataset: {
    cases: corpus.length,
    positive: tp + fn,
    negative: tn + fp,
    description:
      'Synthetic, hand-labeled entity-presence prompts. Small, implementation-informed development corpus, not held-out production data. A positive means any configured sensitive category is present. Includes known unsupported forms and contextual negatives. Names and document semantics are outside these labels.',
  },
  promptLevel: {
    tp,
    fp,
    fn,
    tn,
    precision: ratio(tp, tp + fp),
    recall: ratio(tp, tp + fn),
    falsePositiveRate: ratio(fp, fp + tn),
    falseNegativeRate: ratio(fn, fn + tp),
  },
  categoryLevel: {
    tp: categoryTP,
    fp: categoryFP,
    fn: categoryFN,
    precision: ratio(categoryTP, categoryTP + categoryFP),
    recall: ratio(categoryTP, categoryTP + categoryFN),
  },
  latency: {
    description:
      'Node.js local detector only; default org rules, 20 warm-ups and 100 measurements per safe-text length. Excludes browser UI and storage.',
    safeText: latency,
    denseSynthetic: {
      characters: dense.length,
      findings: denseCount,
      elapsedMs: Number(denseMs.toFixed(3)),
      samples: 1,
    },
  },
  errors,
};
await mkdir('docs/results', { recursive: true });
await writeFile(
  'docs/results/evaluation.json',
  await format(JSON.stringify(report), { parser: 'json' }),
);
console.log(JSON.stringify(report, null, 2));
