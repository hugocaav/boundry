// Writes the synthetic demo documents to docs/test-files. Every value is fictional.
import { mkdir, writeFile } from 'node:fs/promises';
import { DEMO_LINES, makeDocx, makePdf, para } from '../tests/fixtures/files';

const dir = 'docs/test-files';
await mkdir(dir, { recursive: true });
const files: Record<string, Uint8Array> = {
  // Demo 1: sensitive PDF (name, email, SSN, credential).
  'customer-report.pdf': makePdf({ pages: [DEMO_LINES], title: 'Customer report Q4' }),
  // Demo 2: Word document; the credential and SSN are split across formatting runs.
  'internal-report.docx': makeDocx({
    body:
      para('Internal incident report (synthetic)') +
      para('Deploy token: ', 'BOUNDRY_TEST_TOKEN_', 'DEMO123456') +
      para('Affected employee SSN: 123-45', '-6789') +
      '<w:tbl><w:tr><w:tc>' +
      para('Contact') +
      '</w:tc><w:tc>' +
      para('jane.smith@example.com') +
      '</w:tc></w:tr></w:tbl>' +
      para('Next steps: rotate the token and notify the employee.'),
    header: para('Internal - Boundry demo'),
    title: 'Internal report',
  }),
  // Demo 3: unreadable inputs.
  'scanned-contract.pdf': makePdf({ pages: [['(scanned page)']], image: 'only' }),
  'screenshot.png': Uint8Array.from(
    atob(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
    ),
    (c) => c.charCodeAt(0),
  ),
  // Clean controls: attach normally.
  'meeting-notes.pdf': makePdf({
    pages: [['Team sync notes (synthetic)', 'Demo rehearsal Thursday 10:00.', 'Bring the slides.']],
  }),
  'project-plan.docx': makeDocx({
    body:
      para('Project plan (synthetic)') +
      para('Milestone 1: prototype.') +
      para('Milestone 2: pilot.'),
  }),
};
for (const [name, bytes] of Object.entries(files)) await writeFile(`${dir}/${name}`, bytes);
console.log(`Wrote ${Object.keys(files).length} demo files to ${dir}`);
