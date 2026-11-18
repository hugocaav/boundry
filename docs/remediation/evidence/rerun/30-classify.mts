// Classification-only rerun of the 99-file corpus against 02-ground-truth.json (read-only source).
import { readFileSync, writeFileSync } from 'node:fs';
import { inspectFile } from '../Boundry/src/files/inspect.ts';
const ev = '../boundry-evaluation/';
const gt = JSON.parse(readFileSync(ev + 'live-expanded/ground-truth.json', 'utf8'));
const cases = Array.isArray(gt) ? gt : gt.cases;
const policy = (s: string) => (s === 'blocked' ? 'BLOCK' : s === 'warning' ? 'WARN' : s === 'clean' ? 'ALLOW' : s.toUpperCase());
const rows = [];
for (const c of cases) {
  const i = await inspectFile(new File([readFileSync(ev + 'live-expanded/' + c.path)], c.path.split('/').pop()), []);
  const got = [...new Set(i.findings.map((f) => f.type))].sort();
  const want = [...c.expected_categories].sort();
  rows.push({ id: c.id, expected: want, actual: got, expectedPolicy: c.expected_policy, actualPolicy: policy(i.status), scanComplete: i.scanComplete, reason: i.reason ?? null,
    pass: JSON.stringify(got) === JSON.stringify(want) && policy(i.status) === c.expected_policy });
}
writeFileSync('30-classify.json', JSON.stringify(rows, null, 2));
const fail = rows.filter((r) => !r.pass);
console.log('cases', rows.length, 'pass', rows.length - fail.length, 'fail', fail.length);
for (const r of fail) console.log(JSON.stringify(r));
console.log('incomplete clean:', rows.filter((r) => r.actualPolicy === 'ALLOW' && !r.scanComplete).map((r) => r.id).join(' '));
