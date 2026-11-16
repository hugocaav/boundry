import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFString,
  StandardFonts,
  decodePDFRawStream,
  PDFRawStream,
} from '@cantoo/pdf-lib';
import { inspectFile, nativeCopy } from '../../src/files/inspect';
import { hasRevisions } from '../../src/files/pdf';
import { makePdf, DEMO_LINES, DEMO_SECRETS } from '../fixtures/files';

const file = (bytes: Uint8Array, name = 'doc.pdf') =>
  new File([bytes as Uint8Array<ArrayBuffer>], name, { type: 'application/pdf' });
async function copyOf(bytes: Uint8Array, name = 'doc.pdf') {
  const item = await inspectFile(file(bytes, name), []);
  const r = await nativeCopy(item, []);
  if (!('copy' in r)) throw new Error(`no copy: ${r.limit}`);
  const out = new Uint8Array(await r.copy.file.arrayBuffer());
  const again = await inspectFile(r.copy.file, []);
  return { item, copy: r.copy, out, again };
}
const limitOf = async (bytes: Uint8Array) => {
  const r = await nativeCopy(await inspectFile(file(bytes), []), []);
  return 'limit' in r ? r.limit : 'copy';
};
/** Every decoded stream and string of a PDF, for absence checks independent of any text layer. */
async function decodedEverything(bytes: Uint8Array) {
  const doc = await PDFDocument.load(bytes, { updateMetadata: false });
  const out: string[] = [];
  for (const [, o] of doc.context.enumerateIndirectObjects()) {
    if (o instanceof PDFRawStream) out.push(String.fromCharCode(...decodePDFRawStream(o).decode()));
    const take = (x: unknown) => {
      if (x instanceof PDFString || x instanceof PDFHexString) out.push(x.decodeText());
      else if (x instanceof PDFArray) x.asArray().forEach(take);
      else if (x instanceof PDFDict) for (const [, v] of x.entries()) take(v);
    };
    take(o instanceof PDFRawStream ? o.dict : o);
  }
  return out.join('\n');
}
/** A one-page PDF (Helvetica, WinAnsi) with this content stream; `more` adds objects. */
async function pdfWith(content: string, more?: (doc: PDFDocument) => void) {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage([612, 792]);
  page.node.setFontDictionary(PDFName.of('F1'), font.ref);
  page.node.set(PDFName.of('Contents'), doc.context.register(doc.context.flateStream(content)));
  more?.(doc);
  return new Uint8Array(await doc.save({ useObjectStreams: false }));
}

describe('layout-preserving PDF copies', () => {
  it('the demo report: values removed from the page text and covered; layout and the rest kept', async () => {
    const { copy, out, again } = await copyOf(
      makePdf({ pages: [DEMO_LINES] }),
      'customer-report.pdf',
    );
    expect(copy.file.name).toBe('customer-report.boundry-redacted.pdf');
    expect(copy.file.type).toBe('application/pdf');
    expect(copy).toMatchObject({ format: 'pdf', fidelity: 'layout' });
    expect(copy.changes).toContain('values_blacked_out');
    expect(again).toMatchObject({
      format: 'pdf',
      status: 'clean',
      scanComplete: true,
      findings: [],
    });
    expect(again.text).toContain('Customer: Jane Smith');
    expect(again.text).toContain('Summary: renewal expected in January.');
    const everything = await decodedEverything(out);
    for (const s of DEMO_SECRETS) expect(everything).not.toContain(s);
    expect(everything).toMatch(/ re f|\d l h f/); // black boxes drawn
    expect(hasRevisions(out)).toBe(false);
  });
  it('a value split across operators, kerned TJ arrays, \' and " operators, escapes', async () => {
    const content =
      'BT /F1 12 Tf 72 700 Td (SSN: 123-) Tj (45-) Tj [(67) -20 (89)] TJ ( ok) Tj ET\n' +
      'BT /F1 12 Tf 14 TL 72 650 Td (first line) Tj (email: ana@example.com) \' 2 0 (and 321-54-9876 too) " ET\n' +
      'BT /F1 12 Tf 72 600 Td (\\(R&D\\) \\361and\\372 done) Tj ET';
    const { again, out } = await copyOf(await pdfWith(content));
    expect(again).toMatchObject({ status: 'clean', scanComplete: true });
    expect(again.text).toContain('SSN:');
    expect(again.text).toContain(' ok');
    expect(again.text).toContain('(R&D) ñandú done');
    const everything = await decodedEverything(out);
    for (const s of ['123-', '6789', 'ana@example.com', '321-54-9876'])
      expect(everything).not.toContain(s);
  });
  it('rotated text: the box follows the rotation', async () => {
    const { out } = await copyOf(
      await pdfWith('BT /F1 12 Tf 0 1 -1 0 300 200 Tm (SSN 123-45-6789) Tj ET'),
    );
    const content = (await decodedEverything(out)).split('\n').find((l) => / l h f/.test(l))!;
    const [x1, , , x2] = content.split(' ').map(Number); // "x1 y1 m x2 y2 l …"
    expect(Math.abs(x1! - x2!)).toBeLessThan(20); // a vertical bar, not a horizontal one
  });
  it('annotations holding a value are removed; harmless ones are kept', async () => {
    const { item, copy, again } = await copyOf(
      makePdf({ pages: [['Public page']], annotation: 'reviewer SSN 321-54-9876' }),
    );
    expect(item.status).toBe('blocked');
    expect(copy.changes).toContain('annotations_removed');
    expect(again).toMatchObject({ status: 'clean', findings: [] });
  });
  it('metadata: Author and XMP always go; a property holding a value goes; outline titles too', async () => {
    const bytes = makePdf({
      pages: [['Hello']],
      title: 'For ana@example.com',
      info: { Author: 'Jane Smith', Subject: 'Quarterly' },
      outline: ['Intro', 'Call 303-555-0100'],
      xmp: '<x:xmpmeta xmlns:x="adobe:ns:meta/"><dc:creator>Jane Smith</dc:creator></x:xmpmeta>',
    });
    const { copy, out } = await copyOf(bytes);
    const everything = await decodedEverything(out);
    for (const s of ['ana@example.com', 'Jane Smith', '303-555-0100', 'xmpmeta'])
      expect(everything).not.toContain(s);
    expect(everything).toContain('Quarterly');
    expect(copy.changes).toEqual(
      expect.arrayContaining(['metadata_removed', 'annotations_removed']),
    );
  });
  it('an earlier revision (incremental update) is not carried over: one revision, rewritten', async () => {
    const bytes = makePdf({ pages: [DEMO_LINES], revisions: true });
    const item = await inspectFile(file(bytes), []);
    expect(item).toMatchObject({ scanComplete: false, reason: 'revisions' });
    const { out, again } = await copyOf(bytes);
    expect(hasRevisions(out)).toBe(false);
    expect(again).toMatchObject({ scanComplete: true, status: 'clean' });
  });
  it('Word-exported and Chromium-printed PDFs (application producers)', async () => {
    for (const name of ['word-exported.pdf', 'chrome-printed.pdf']) {
      const bytes = new Uint8Array(readFileSync(`tests/fixtures/office/${name}`));
      const { again, out } = await copyOf(bytes, name);
      expect(again).toMatchObject({ status: 'clean', scanComplete: true, findings: [] });
      const everything = await decodedEverything(out);
      for (const s of [
        '123-45',
        '6789',
        'ana.lopez@example.com',
        '4111 1111',
        'BOUNDRY_TEST_TOKEN',
      ])
        expect(everything).not.toContain(s);
      expect(again.text).toMatch(/Customer report \(synthetic\)|Support ticket \(synthetic\)/);
    }
  });
});

describe('outside the supported PDF subset: no PDF copy', () => {
  it('attachments, scripts and images', async () => {
    expect(await limitOf(makePdf({ pages: [['SSN 123-45-6789']], attachment: 'x' }))).toBe(
      'embedded',
    );
    expect(
      await limitOf(makePdf({ pages: [['SSN 123-45-6789']], javascript: 'app.alert(1)' })),
    ).toBe('embedded');
    expect(await limitOf(makePdf({ pages: [['SSN 123-45-6789']], image: 'with-text' }))).toBe(
      'images',
    );
  });
  it('encrypted PDFs are not inspected, so never copied', async () => {
    const item = await inspectFile(file(makePdf({ pages: [['Hello']], encrypt: true })), []);
    expect(item.status).toBe('unscannable');
    expect(await nativeCopy(item, [])).toEqual({ limit: 'unsupported' });
  });
  it('a font whose glyphs cannot be mapped (Type3) refuses rather than guesses', async () => {
    const bytes = await pdfWith('BT /F2 12 Tf 72 700 Td (SSN 123-45-6789) Tj ET', (doc) => {
      const t3 = doc.context.obj({
        Type: 'Font',
        Subtype: 'Type3',
        FontBBox: [0, 0, 1, 1],
        FontMatrix: [0.001, 0, 0, 0.001, 0, 0],
        CharProcs: {},
        Encoding: { Type: 'Encoding', Differences: [] },
        FirstChar: 0,
        LastChar: 0,
        Widths: [0],
      });
      doc.getPage(0).node.setFontDictionary(PDFName.of('F2'), doc.context.register(t3));
    });
    expect(await limitOf(bytes)).not.toBe('copy');
  });
});
