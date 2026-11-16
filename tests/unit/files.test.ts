import { describe, expect, it } from 'vitest';
import { strToU8, zipSync } from 'fflate';
import { identify } from '../../src/files/identify';
import { inspectFile, sanitizedCopy } from '../../src/files/inspect';
import { newBudget } from '../../src/files/limits';
import { extractOoxml } from '../../src/files/ooxml';
import { collect, hasRevisions, isGarbled } from '../../src/files/pdf';
import {
  DEMO_LINES,
  DEMO_SECRETS,
  makeDocx,
  makePdf,
  makePptx,
  makeXlsx,
  para,
} from '../fixtures/files';

const file = (bytes: Uint8Array | string, name: string, type = '') =>
  new File([typeof bytes === 'string' ? bytes : (bytes as Uint8Array<ArrayBuffer>)], name, {
    type,
  });
const types = (i: { findings: { type: string }[] }) =>
  [...new Set(i.findings.map((f) => f.type))].sort();
const read = async (f: File | undefined) => (f ? await f.text() : '');
const absent = (text: string) => DEMO_SECRETS.forEach((s) => expect(text).not.toContain(s));

describe('file identification uses bytes, not names or MIME types', () => {
  it.each([
    [makePdf({ pages: [['x']] }), 'pdf'],
    [makeDocx({ body: para('x') }), 'zip'],
    [new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0]), 'cfb'],
    [new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2]), 'image'],
    [new Uint8Array([0xff, 0xd8, 0xff, 0xe0]), 'image'],
    [strToU8('{\\rtf1 hello}'), 'rtf'],
    [strToU8('plain ñ 中文 text'), 'text'],
    [new Uint8Array([0x41, 0, 0x42]), 'binary'],
    [new Uint8Array([0xc3, 0x28]), 'binary'], // invalid UTF-8
    [new Uint8Array(), 'empty'],
  ])('%#', (bytes, kind) => expect(identify(bytes)).toBe(kind));

  it('a PDF named .txt with a text MIME type is still inspected as a PDF', async () => {
    const r = await inspectFile(
      file(makePdf({ pages: [DEMO_LINES] }), 'notes.txt', 'text/plain'),
      [],
    );
    expect(r.format).toBe('pdf');
    expect(r.status).toBe('blocked');
  });
  it('a binary disguised as .csv is unscannable', async () => {
    const r = await inspectFile(file(new Uint8Array([1, 0, 2, 0, 3]), 'data.csv', 'text/csv'), []);
    expect(r).toMatchObject({ status: 'unscannable', reason: 'unsupported_type' });
  });
});

describe('PDF', () => {
  it('extracts every page and detects the demo values', async () => {
    const pdf = makePdf({ pages: [DEMO_LINES.slice(0, 3), DEMO_LINES.slice(3)] });
    const r = await inspectFile(file(pdf, 'customer-report.pdf'), []);
    expect(r).toMatchObject({ format: 'pdf', status: 'blocked', scanComplete: true });
    expect(types(r)).toEqual(['email', 'ssn', 'token']);
    expect(r.text).toContain('## Page 2');
    expect(r.text).toContain('Customer: Jane Smith');
  });
  it('the sanitized copy is a new Markdown file without any original value and re-scans clean', async () => {
    const r = await inspectFile(file(makePdf({ pages: [DEMO_LINES] }), 'customer-report.pdf'), []);
    const copy = sanitizedCopy(r, []);
    expect(copy?.name).toBe('customer-report.boundry-redacted.md');
    expect(copy?.type).toBe('text/markdown');
    const text = await read(copy!);
    absent(text);
    expect(text).toContain('SSN: [REDACTED_SSN]');
    expect(text).toContain('Customer: Jane Smith');
    expect(text).not.toContain('%PDF');
    const again = await inspectFile(copy!, []);
    expect(again).toMatchObject({ status: 'clean', scanComplete: true, findings: [] });
  });
  it('a value broken across lines is still detected, and no unverifiable copy is offered', async () => {
    const r = await inspectFile(
      file(makePdf({ pages: [['SSN: 123-45-', '6789']] }), 'wrap.pdf'),
      [],
    );
    expect(r.status).toBe('blocked');
    expect(sanitizedCopy(r, [])).toBeNull();
  });
  it('a page with an image is only partially inspectable: original never deliverable', async () => {
    const r = await inspectFile(
      file(makePdf({ pages: [['Quarterly summary']], image: 'with-text' }), 'logo.pdf'),
      [],
    );
    expect(r).toMatchObject({ status: 'clean', scanComplete: false, reason: 'images' });
    expect(await read(sanitizedCopy(r, [])!)).toContain('Quarterly summary');
  });
  it('an image-only (scanned) PDF has no readable text and is unscannable', async () => {
    const r = await inspectFile(file(makePdf({ pages: [['x']], image: 'only' }), 'scan.pdf'), []);
    expect(r).toMatchObject({ status: 'unscannable', reason: 'no_text' });
  });
  it('annotation text is scanned', async () => {
    const r = await inspectFile(
      file(makePdf({ pages: [['Public page']], annotation: 'reviewer SSN 321-54-9876' }), 'a.pdf'),
      [],
    );
    expect(r.status).toBe('blocked');
  });
  it('document properties are scanned', async () => {
    const r = await inspectFile(
      file(makePdf({ pages: [['Hello']], title: 'For ana@example.com' }), 'p.pdf'),
      [],
    );
    expect(r.status).toBe('warning');
  });
  it('embedded file attachments make the original undeliverable', async () => {
    const r = await inspectFile(
      file(makePdf({ pages: [['Hello']], attachment: 'secret' }), 'e.pdf'),
      [],
    );
    expect(r).toMatchObject({ scanComplete: false, reason: 'embedded' });
  });
  it('encrypted PDFs are unscannable', async () => {
    const r = await inspectFile(
      file(makePdf({ pages: [['Hello']], encrypt: true }), 'locked.pdf'),
      [],
    );
    expect(r).toMatchObject({ status: 'unscannable', reason: 'encrypted' });
  });
  it('malformed PDFs are unscannable', async () => {
    const r = await inspectFile(file('%PDF-1.7\nnot really a pdf', 'broken.pdf'), []);
    expect(r).toMatchObject({ status: 'unscannable', reason: 'malformed' });
  });
});

describe('Word, Excel, PowerPoint', () => {
  const docx = () =>
    makeDocx({
      body:
        para('Incident summary for ', 'Acme Corporation') +
        para('Customer SSN: 123-45', '-67', '89') + // split across three runs
        '<w:tbl><w:tr><w:tc>' +
        para('Card') +
        '</w:tc><w:tc>' +
        para('4111 1111 1111 1111') +
        '</w:tc></w:tr></w:tbl>' +
        '<w:p><w:del><w:r><w:delText>password: Hunter2Hunter2</w:delText></w:r></w:del></w:p>',
      header: para('Prepared by jane.smith@example.com'),
      footer: para('Call (303) 555-0100'),
      comments: para('Use api_key = BOUNDRY_TEST_TOKEN_0123456789ABCDEF'),
      title: 'Internal report',
    });
  it('scans body, split runs, tables, tracked deletions, headers, footers, comments and terms', async () => {
    const r = await inspectFile(file(docx(), 'internal-report.docx'), ['Acme Corporation']);
    expect(r).toMatchObject({ format: 'docx', status: 'blocked', scanComplete: true });
    expect(types(r)).toEqual([
      'confidential',
      'email',
      'password',
      'payment_card',
      'phone',
      'ssn',
      'token',
    ]);
    expect(r.text).toContain('Card\t4111 1111 1111 1111');
  });
  it('the sanitized copy keeps the readable text and none of the values', async () => {
    const r = await inspectFile(file(docx(), 'internal-report.docx'), ['Acme Corporation']);
    const text = await read(sanitizedCopy(r, ['Acme Corporation'])!);
    for (const v of [
      '123-45-6789',
      '4111 1111 1111 1111',
      'Hunter2Hunter2',
      'jane.smith@example.com',
      'Acme Corporation',
      'BOUNDRY_TEST_TOKEN',
    ])
      expect(text).not.toContain(v);
    expect(text).toContain('Incident summary for [REDACTED_CONFIDENTIAL]');
  });
  it('images, embedded objects and macros make the original undeliverable', async () => {
    expect(
      await inspectFile(file(makeDocx({ body: para('Hi'), media: true }), 'm.docx'), []),
    ).toMatchObject({
      status: 'clean',
      scanComplete: false,
      reason: 'embedded',
    });
    expect(
      await inspectFile(file(makeDocx({ body: para('Hi'), macro: true }), 'm.docm'), []),
    ).toMatchObject({
      scanComplete: false,
      reason: 'macros',
    });
  });
  it('external hyperlink targets and document properties are scanned', async () => {
    const link = await inspectFile(
      file(
        makeDocx({
          body: para('see link'),
          link: 'https://x.example/?api_key=BOUNDRY_TEST_TOKEN_0123456789ABCDEF',
        }),
        'l.docx',
      ),
      [],
    );
    expect(link.status).toBe('blocked');
    const props = await inspectFile(
      file(makeDocx({ body: para('Hi'), title: 'SSN 123-45-6789' }), 't.docx'),
      [],
    );
    expect(props.status).toBe('blocked');
  });
  it('Excel: numeric cells and shared strings are scanned, rows and cells kept apart', async () => {
    const r = await inspectFile(
      file(
        makeXlsx([
          ['Name', 'Card'],
          ['Ana', 4111111111111111],
          ['SSN', '123-45-6789'],
        ]),
        'c.xlsx',
      ),
      [],
    );
    expect(r).toMatchObject({ format: 'xlsx', status: 'blocked', scanComplete: true });
    expect(types(r)).toEqual(['payment_card', 'ssn']);
    expect(r.text).toContain('Ana\t4111111111111111');
  });
  it('PowerPoint: slides and speaker notes are scanned', async () => {
    const r = await inspectFile(
      file(makePptx([['Roadmap'], ['Q2']], 'notes: password: Hunter2Hunter2'), 'deck.pptx'),
      [],
    );
    expect(r).toMatchObject({ format: 'pptx', status: 'blocked' });
    expect(r.text!.indexOf('Roadmap')).toBeLessThan(r.text!.indexOf('Q2'));
  });
  it('unicode text survives extraction', async () => {
    const r = await inspectFile(
      file(makeDocx({ body: para('Correo: 用户@例子.公司 — ñandú 😀') }), 'u.docx'),
      [],
    );
    expect(r.text).toContain('ñandú 😀');
    expect(r.status).toBe('warning');
  });
});

describe('archives and resource limits', () => {
  it('a zip bomb is rejected from its declared size before inflating', async () => {
    const bomb = zipSync({
      '[Content_Types].xml': strToU8('<Types/>'),
      'word/document.xml': new Uint8Array(60_000_000),
    });
    expect(bomb.length).toBeLessThan(200_000);
    expect(await extractOoxml(bomb, newBudget())).toEqual({ reason: 'too_large' });
  });
  it('path traversal entries are rejected', async () => {
    expect(await extractOoxml(zipSync({ '../evil.xml': strToU8('<x/>') }), newBudget())).toEqual({
      reason: 'malformed',
    });
  });
  it('too many entries are rejected', async () => {
    const many = Object.fromEntries(
      Array.from({ length: 2_001 }, (_, i) => [`p/${i}.xml`, strToU8('<x/>')]),
    );
    expect(await extractOoxml(zipSync(many), newBudget())).toEqual({ reason: 'too_large' });
  });
  it('a plain zip archive and a malformed zip are unscannable', async () => {
    expect(await inspectFile(file(zipSync({ 'a.txt': strToU8('hi') }), 'a.zip'), [])).toMatchObject(
      {
        status: 'unscannable',
        reason: 'archive',
      },
    );
    expect(
      await inspectFile(file(new Uint8Array([0x50, 0x4b, 0x03, 0x04, 9, 9, 9]), 'x.docx'), []),
    ).toMatchObject({ status: 'unscannable', reason: 'malformed' });
  });
  it('encrypted Office files and legacy .doc are unscannable', async () => {
    const cfb = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];
    const encrypted = new Uint8Array([
      ...cfb,
      ...[...'EncryptedPackage'].flatMap((c) => [c.charCodeAt(0), 0]),
    ]);
    expect(await inspectFile(file(encrypted, 'locked.docx'), [])).toMatchObject({
      reason: 'encrypted',
    });
    expect(await inspectFile(file(new Uint8Array(cfb), 'old.doc'), [])).toMatchObject({
      reason: 'legacy_office',
    });
  });
  it('oversized files are rejected without being read', async () => {
    const big = new File([new Uint8Array(26_000_000)], 'big.pdf');
    expect(await inspectFile(big, [])).toMatchObject({
      status: 'unscannable',
      reason: 'too_large',
    });
  });
  it('images are unscannable (no OCR)', async () => {
    expect(
      await inspectFile(file(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 1]), 'shot.png'), []),
    ).toMatchObject({
      status: 'unscannable',
      reason: 'image',
    });
  });
});

describe('text files', () => {
  it('UTF-16 with BOM is decoded and scanned', async () => {
    const s = 'SSN 123-45-6789';
    const bytes = new Uint8Array([0xff, 0xfe, ...[...s].flatMap((c) => [c.charCodeAt(0), 0])]);
    expect((await inspectFile(file(bytes, 'u16.txt'), [])).status).toBe('blocked');
  });
  it('empty and whitespace-only files are clean and complete', async () => {
    expect(await inspectFile(file('', 'e.txt'), [])).toMatchObject({
      status: 'clean',
      scanComplete: true,
    });
    expect(await inspectFile(file(' \n\t ', 'w.txt'), [])).toMatchObject({
      status: 'clean',
      scanComplete: true,
    });
  });
  it('thousands of findings are handled and fully redacted; CSV stays CSV', async () => {
    const csv =
      'name,ssn\n' +
      Array.from({ length: 5_000 }, (_, i) => `p${i},123-45-${String(1000 + i).slice(-4)}`).join(
        '\n',
      );
    const r = await inspectFile(file(csv, 'people.csv', 'text/csv'), []);
    expect(r.findings.length).toBe(5_000);
    const copy = sanitizedCopy(r, [])!;
    expect(copy.name).toBe('people.boundry-redacted.csv');
    const text = await copy.text();
    expect(text.split('\n')[1]).toBe('p0,[REDACTED_SSN]');
    expect(text).not.toMatch(/\d{3}-\d{2}-\d{4}/);
  });
  it('a sensitive file name is not carried into the sanitized copy', async () => {
    const r = await inspectFile(file('SSN 123-45-6789', 'ssn 123-45-6789.txt'), []);
    expect(sanitizedCopy(r, [])!.name).toBe('ssn [REDACTED_SSN].boundry-redacted.txt');
  });
  it('the inspected bytes are an in-memory copy, not the user file handle', async () => {
    const original = file('hello', 'h.txt');
    const r = await inspectFile(original, []);
    expect(r.file).not.toBe(original);
    expect(await r.file.text()).toBe('hello');
  });
});

describe('PDF text that cannot be decoded', () => {
  it('replacement and private-use glyphs count as unreadable; ordinary Unicode does not', () => {
    expect(isGarbled('Total ' + String.fromCharCode(0xfffd) + ' due')).toBe(true);
    expect(isGarbled('Total ' + String.fromCharCode(0xe0f1) + ' due')).toBe(true);
    expect(isGarbled('Total €• due — ñandú 中文 😀')).toBe(false);
  });
});

// Regression tests for an automated security review: content outside the readable rendition must
// still be scanned, and anything not extracted must make the original undeliverable.
describe('hidden content (security review)', () => {
  const XMP = `<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description rdf:about="" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:description>SSN 123-45-6789</dc:description></rdf:Description></rdf:RDF></x:xmpmeta>`;
  it.each([
    ['custom Info key', { info: { Reviewer: 'SSN 123-45-6789' } }],
    ['XMP metadata', { xmp: XMP }],
    ['outline (bookmarks)', { outline: ['Intro', 'Card 4111 1111 1111 1111'] }],
  ])('PDF %s is scanned', async (_name, extra) => {
    const r = await inspectFile(file(makePdf({ pages: [['Public page']], ...extra }), 'h.pdf'), []);
    expect(r.status).toBe('blocked');
  });
  it('PDF JavaScript makes the original undeliverable', async () => {
    const r = await inspectFile(
      file(makePdf({ pages: [['Public page']], javascript: "app.alert('hi')" }), 'js.pdf'),
      [],
    );
    expect(r).toMatchObject({ scanComplete: false, reason: 'embedded' });
  });
  it('PDF earlier revisions make the original undeliverable', async () => {
    const r = await inspectFile(
      file(makePdf({ pages: [['Public page']], revisions: true }), 'rev.pdf'),
      [],
    );
    expect(r).toMatchObject({ status: 'clean', scanComplete: false, reason: 'revisions' });
    expect(hasRevisions(makePdf({ pages: [['x']] }))).toBe(false);
  });
  it.each([
    [
      'image alt text (attribute)',
      para('Logo') +
        '<w:drawing><wp:docPr id="1" name="Logo" descr="SSN 123-45-6789"/></w:drawing>',
    ],
    [
      'field instruction (attribute)',
      '<w:p><w:fldSimple w:instr="HYPERLINK mailto:ana@example.com"><w:r><w:t>contact</w:t></w:r></w:fldSimple></w:p>',
    ],
    [
      'element outside the text list',
      '<w:p><w:customData>password: Hunter2Hunter2</w:customData></w:p>',
    ],
    ['CDATA section', '<w:p><w:r><w:t><![CDATA[SSN 123-45-6789]]></w:t></w:r></w:p>'],
    ['XML comment', para('Hello') + '<!-- api_key = BOUNDRY_TEST_TOKEN_0123456789ABCDEF -->'],
  ])('DOCX %s is scanned and never delivered as clean', async (_name, body) => {
    const r = await inspectFile(file(makeDocx({ body }), 'h.docx'), []);
    expect(r.status).not.toBe('clean');
    const copy = sanitizedCopy(r, []);
    if (copy)
      for (const v of ['123-45-6789', 'ana@example.com', 'Hunter2Hunter2', 'BOUNDRY_TEST_TOKEN'])
        expect(await copy.text()).not.toContain(v);
  });
  it('relationships are parsed regardless of attribute order and quote style', async () => {
    const rels = `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship TargetMode='External' Target='https://x.example/?api_key=BOUNDRY_TEST_TOKEN_0123456789ABCDEF' Id="rId9" Type="hyperlink"/></Relationships>`;
    const r = await inspectFile(
      file(
        makeDocx({
          body: para('see link'),
          extra: { 'word/_rels/document.xml.rels': strToU8(rels) },
        }),
        'r.docx',
      ),
      [],
    );
    expect(r.status).toBe('blocked');
    // Scanned as hidden content; link targets are not document text and never enter a text copy.
    expect(r.findings).toMatchObject([{ type: 'token', origin: 'hidden' }]);
    expect(r.text).toBe('see link');
  });
  it('ordinary documents stay clean despite attribute scanning', async () => {
    const r = await inspectFile(
      file(
        makeDocx({ body: para('Project plan') + para('Milestone 1: prototype.'), title: 'Plan' }),
        'p.docx',
      ),
      [],
    );
    expect(r).toMatchObject({ status: 'clean', scanComplete: true });
  });
});

// Second automated security review: nothing may look "completely inspected" after a cap, a parser
// error or content the scanner skipped.
describe('fail-closed inspection (second security review)', () => {
  it('capped value collection is reported as truncated', () => {
    let deep: unknown = 'SSN 123-45-6789';
    for (let i = 0; i < 12; i++) deep = [deep];
    expect(collect(deep, { out: [], truncated: false }).truncated).toBe(true);
    const many = Array.from({ length: 50_001 }, (_, i) => `v${i}`);
    expect(collect(many, { out: [], truncated: false }).truncated).toBe(true);
    expect(
      collect([['a', { str: 'b' }], new Map([['k', 'c']]), 3, null], { out: [], truncated: false }),
    ).toEqual({
      out: ['a', 'b', 'c'],
      truncated: false,
    });
  });
  const latin = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0) & 0xff);
  const base = new TextDecoder('latin1').decode(makePdf({ pages: [['x']] }));
  it.each([
    ['a single save', base, false],
    [
      'a removed %%EOF but two startxref',
      base.replace('%%EOF', '') + 'xref\ntrailer\n<<>>\nstartxref\n0\n%%EOF\n',
      true,
    ],
    ['a /Prev back-pointer', base.replace('trailer\n<<', 'trailer\n<< /Prev 9'), true],
  ])('revision detection: %s', (_n, pdf, revised) =>
    expect(hasRevisions(latin(pdf))).toBe(revised),
  );
  it('the linearized exception only holds while /L equals the file length', () => {
    const lin = (L: number) =>
      `%PDF-1.7\n%\xe2\xe3\n1 0 obj\n<< /Linearized 1 /L ${L} /O 3 /E 1 /N 1 /T 1 >>\nendobj\nstartxref\n0\n%%EOF\nstartxref\n0\n%%EOF\n`;
    let n = 0;
    while (lin(n).length !== n) n = lin(n).length; // fixed point: /L equals the real length
    expect(hasRevisions(latin(lin(n)))).toBe(false);
    expect(hasRevisions(latin(lin(n) + 'startxref\n0\n%%EOF\n'))).toBe(true); // appended update
    expect(hasRevisions(latin(lin(n + 5)))).toBe(true); // /L does not match
  });
  it('an XMP packet pdf.js cannot parse is still scanned from the bytes', async () => {
    const r = await inspectFile(
      file(makePdf({ pages: [['Public']], xmp: '<x:xmpmeta>SSN 123-45-6789 <unclosed' }), 'x.pdf'),
      [],
    );
    expect(r.status).toBe('blocked');
  });
  it('a /Metadata stream that is not XML is still scanned as raw text', async () => {
    const r = await inspectFile(
      file(makePdf({ pages: [['Public']], xmp: 'not xml, SSN 123-45-6789' }), 'm.pdf'),
      [],
    );
    expect(r.status).toBe('blocked');
  });
  it('a compressed metadata stream pdf.js cannot read makes the original undeliverable', async () => {
    const pdf = new TextDecoder('latin1')
      .decode(makePdf({ pages: [['Public']], xmp: 'zzzz not deflate data' }))
      .replace('/Subtype /XML', '/Subtype /XML /Filter /FlateDecode');
    const r = await inspectFile(
      file(
        Uint8Array.from(pdf, (c) => c.charCodeAt(0) & 0xff),
        'c.pdf',
      ),
      [],
    );
    expect(r.scanComplete).toBe(false);
  });
  it('processing-instruction content is scanned', async () => {
    const r = await inspectFile(
      file(makeDocx({ body: para('Hi') + '<?mso-note SSN 123-45-6789?>' }), 'pi.docx'),
      [],
    );
    expect(r.status).not.toBe('clean');
  });
  it('a quoted ">" does not end a tag early', async () => {
    const body = para('Logo') + '<wp:docPr id="1" descr="a > b" name="SSN 123-45-6789"/>';
    expect((await inspectFile(file(makeDocx({ body }), 'q.docx'), [])).status).toBe('blocked');
  });
  it('a part with a DTD is not considered fully inspected', async () => {
    const dtd = strToU8('<?xml version="1.0"?><!DOCTYPE s [<!ENTITY e "x">]><s>&e;</s>');
    const r = await inspectFile(
      file(makeDocx({ body: para('Hi'), extra: { 'word/settings.xml': dtd } }), 'd.docx'),
      [],
    );
    expect(r).toMatchObject({ scanComplete: false });
  });
});
