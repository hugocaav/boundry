// Fidelity harness (workstream B). Runs inspectFile + nativeCopy (and the text-only fallback,
// as the gate does) over the evaluation corpora, read-only, and writes copies to OUT and a
// result row per file to results.json next to this script. Synthetic data only.
// Usage: tsx docs/remediation/evidence/fidelity/run.mts <evaluation dir> <output dir>
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { inspectFile, nativeCopy, sanitizedCopy } from '../../../../src/files/inspect';

const here = path.dirname(fileURLToPath(import.meta.url));
const [evalDir, out] = process.argv.slice(2) as [string, string];
fs.mkdirSync(out, { recursive: true });
const MIME: Record<string, string> = {
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  pdf: 'application/pdf',
};
interface Case {
  id: string;
  format: string;
  path: string;
}
const cases = (file: string): Case[] => JSON.parse(fs.readFileSync(file, 'utf8')).cases;
const corpus = [
  ...cases(path.join(evalDir, '02-ground-truth.json')).map((c) => ({
    corpus: '99',
    id: c.id,
    format: c.format,
    path: path.join(evalDir, c.path),
  })),
  ...cases(path.join(evalDir, 'live-expanded', 'ground-truth.json')).map((c) => ({
    corpus: 'expanded',
    id: c.id,
    format: c.format,
    path: path.join(evalDir, 'live-expanded', c.path),
  })),
];
const rows: Record<string, unknown>[] = [];
for (const c of corpus) {
  const name = path.basename(c.path);
  const file = new File([fs.readFileSync(c.path)], name, { type: MIME[c.format] ?? '' });
  const item = await inspectFile(file, []);
  const row: Record<string, unknown> = {
    corpus: c.corpus,
    id: c.id,
    format: c.format,
    identified: item.format,
    status: item.status,
    complete: item.scanComplete,
    reason: item.reason ?? null,
    uninspected: item.uninspected ?? [],
    findings: [...new Set(item.findings.map((f) => `${f.type}:${f.origin}`))],
  };
  // Gate rule: a clean, completely inspected original is delivered as is; anything else needs a copy.
  if (item.status === 'clean' && item.scanComplete) row.kind = 'original';
  else {
    const r = await nativeCopy(item, []);
    let output: File | null;
    if ('copy' in r) {
      row.kind = 'native';
      row.changes = r.copy.changes;
      output = r.copy.file;
    } else {
      row.limit = r.limit;
      output = sanitizedCopy(item, []);
      row.kind = output ? 'markdown' : 'refused';
    }
    if (output) {
      const rel = `${c.id}-${output.name}`;
      row.output = rel; // relative to the output dir
      fs.writeFileSync(path.join(out, rel), Buffer.from(await output.arrayBuffer()));
    }
  }
  rows.push(row);
}
fs.writeFileSync(path.join(here, 'results.json'), JSON.stringify(rows, null, 1));
const count = (k: string, v: string) => rows.filter((r) => r[k] === v).length;
console.log(
  JSON.stringify({
    files: rows.length,
    original: count('kind', 'original'),
    native: count('kind', 'native'),
    markdown: count('kind', 'markdown'),
    refused: count('kind', 'refused'),
  }),
);
