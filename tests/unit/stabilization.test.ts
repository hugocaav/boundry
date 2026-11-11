// Regression tests for the 0.4.4 stabilization review. Synthetic data only.
import { describe, expect, it } from 'vitest';
import { strToU8 } from 'fflate';
import { detect, termPattern } from '../../src/core/detector';
import { redact } from '../../src/core/redactor';
import { inspectFile, sanitizedCopy } from '../../src/files/inspect';
import { LIMITS, newBudget } from '../../src/files/limits';
import { decodeXmlPart, extractOoxml } from '../../src/files/ooxml';
import { assessDemo, assessFile } from '../../src/profile';
import { makeDocx, makePdf, para } from '../fixtures/files';

const file = (bytes: Uint8Array | string, name: string, type = '') =>
  new File([typeof bytes === 'string' ? bytes : (bytes as Uint8Array<ArrayBuffer>)], name, {
    type,
  });
const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
const documentXml = (text: string, encoding: string) =>
  `<?xml version="1.0" encoding="${encoding}"?><w:document ${W}><w:body>${para(text)}</w:body></w:document>`;
/** UTF-16 bytes of a string, with or without a byte-order mark. */
function utf16(text: string, bigEndian: boolean, bom = true): Uint8Array {
  const out = new Uint8Array(text.length * 2 + (bom ? 2 : 0));
  let at = 0;
  if (bom) {
    out[at++] = bigEndian ? 0xfe : 0xff;
    out[at++] = bigEndian ? 0xff : 0xfe;
  }
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    out[at++] = bigEndian ? code >> 8 : code & 0xff;
    out[at++] = bigEndian ? code & 0xff : code >> 8;
  }
  return out;
}
const docxWith = (part: Uint8Array) => makeDocx({ body: '', extra: { 'word/document.xml': part } });
const SSN = 'SSN: 123-45-6789';

describe('OOXML part encodings', () => {
  it.each([
    ['UTF-8', strToU8(documentXml(SSN, 'UTF-8'))],
    ['UTF-8 with BOM', new Uint8Array([0xef, 0xbb, 0xbf, ...strToU8(documentXml(SSN, 'UTF-8'))])],
    ['UTF-16 LE with BOM', utf16(documentXml(SSN, 'UTF-16'), false)],
    ['UTF-16 BE with BOM', utf16(documentXml(SSN, 'UTF-16'), true)],
    ['UTF-16 LE without BOM', utf16(documentXml(SSN, 'UTF-16LE'), false, false)],
    ['UTF-16 BE without BOM', utf16(documentXml(SSN, 'UTF-16BE'), true, false)],
  ])('%s: sensitive content is found', async (_name, part) => {
    const r = await inspectFile(file(docxWith(part), 'enc.docx'), []);
    expect(r.status).toBe('blocked');
    expect(r.findings.some((f) => f.type === 'ssn')).toBe(true);
    expect(r.text).toContain(SSN);
  });
  it.each([
    ['UTF-8', strToU8(documentXml('Público: reunión el lunes', 'UTF-8'))],
    ['UTF-16 LE', utf16(documentXml('Público: reunión el lunes', 'UTF-16'), false)],
    ['UTF-16 BE', utf16(documentXml('Público: reunión el lunes', 'UTF-16'), true)],
  ])('%s: benign content stays clean and complete', async (_name, part) => {
    const r = await inspectFile(file(docxWith(part), 'ok.docx'), []);
    expect(r).toMatchObject({ status: 'clean', scanComplete: true, findings: [] });
    expect(r.text).toContain('reunión el lunes');
  });
  it.each([
    ['declared UTF-8 but UTF-16 bytes', utf16(documentXml(SSN, 'UTF-8'), false)],
    ['declared UTF-16 but UTF-8 bytes', strToU8(documentXml(SSN, 'UTF-16'))],
    ['unsupported encoding', strToU8(documentXml(SSN, 'windows-1252'))],
    ['invalid UTF-8 bytes', new Uint8Array([...strToU8('<w:document>'), 0xc3, 0x28, 0x3e])],
    ['odd-length UTF-16', utf16(documentXml(SSN, 'UTF-16'), false).slice(0, -1)],
  ])('%s is never treated as completely inspected', async (_name, part) => {
    expect(decodeXmlPart(part)).toBeNull();
    const r = await inspectFile(file(docxWith(part), 'bad.docx'), []);
    expect(r.scanComplete).toBe(false);
    expect(r.reason).toBe('unreadable');
  });
  it('relationship parts are decoded the same way', async () => {
    const rels = `<?xml version="1.0" encoding="UTF-16"?><Relationships><Relationship Id="r1" TargetMode="External" Target="https://x.example/?api_key=BOUNDRY_TEST_TOKEN_0123456789ABCDEF"/></Relationships>`;
    const docx = makeDocx({
      body: para('see link'),
      extra: { 'word/_rels/document.xml.rels': utf16(rels, false) },
    });
    expect((await inspectFile(file(docx, 'rels.docx'), [])).status).toBe('blocked');
  });
  it('two entries with the same name are rejected', async () => {
    // Build two differently named parts, then patch the second name so both read "document.xml".
    const zip = makeDocx({
      body: para('Public'),
      extra: {
        'word/documenX.xml': strToU8('<w:document><w:t>SSN: 123-45-6789</w:t></w:document>'),
      },
    });
    for (let k = 0; k + 8 <= zip.length; k++)
      if (String.fromCharCode(...zip.subarray(k, k + 8)) === 'documenX') zip[k + 7] = 0x74; // "t"
    expect(await extractOoxml(zip, newBudget())).toEqual({ reason: 'malformed' });
    expect(await inspectFile(file(zip, 'dup.docx'), [])).toMatchObject({ status: 'unscannable' });
  });
});

describe('file names are part of the first decision', () => {
  it('a blocking value in the name blocks a file with harmless content', async () => {
    const r = await inspectFile(file('Public meeting notes', 'SSN 123-45-6789.txt'), []);
    expect(r).toMatchObject({ status: 'blocked', scanComplete: true });
    expect(r.findings).toMatchObject([{ type: 'ssn', origin: 'name' }]);
    const copy = sanitizedCopy(r, [])!;
    expect(copy.name).toBe('SSN [REDACTED_SSN].txt');
    expect(await copy.text()).toBe('Public meeting notes'); // same bytes, safe name
  });
  it('a review-level value in the name asks for review', async () => {
    const r = await inspectFile(file('Agenda', 'ana@example.com notes.txt'), []);
    expect(r.status).toBe('warning');
    expect(sanitizedCopy(r, [])!.name).toBe('[REDACTED_EMAIL] notes.txt');
  });
  it('a company term in the name asks for review', async () => {
    const r = await inspectFile(file('Agenda', 'Acme Corporation plan.txt'), ['Acme Corporation']);
    expect(r.status).toBe('warning');
    expect(r.findings).toMatchObject([{ type: 'confidential', origin: 'name' }]);
    expect(sanitizedCopy(r, ['Acme Corporation'])!.name).toBe('[REDACTED_CONFIDENTIAL] plan.txt');
  });
  it('a clean PDF with a sensitive name keeps its bytes and format under the safe name', async () => {
    const pdf = makePdf({ pages: [['Team lunch moved to Friday.']] });
    const r = await inspectFile(file(pdf, 'card 4111 1111 1111 1111.pdf'), []);
    expect(r.status).toBe('blocked');
    const copy = sanitizedCopy(r, [])!;
    expect(copy.name).toBe('card [REDACTED_PAYMENT_CARD].pdf');
    expect(new Uint8Array(await copy.arrayBuffer())).toEqual(pdf);
  });
  it('sensitive name and sensitive content: rebuilt copy, safe name, both redacted', async () => {
    const r = await inspectFile(file('SSN 321-54-9876 on file', 'SSN 123-45-6789.txt'), []);
    expect(r.findings.map((f) => f.origin).sort()).toEqual(['name', 'text']);
    const copy = sanitizedCopy(r, [])!;
    expect(copy.name).toBe('SSN [REDACTED_SSN].boundry-redacted.txt');
    expect(await copy.text()).toBe('SSN [REDACTED_SSN] on file');
  });
  it('a value that reaches into the extension drops the extension', async () => {
    const r = await inspectFile(file('Agenda', 'ana@example.com'), []);
    expect(sanitizedCopy(r, [])!.name).toBe('[REDACTED_EMAIL]');
  });
  it.each(['meeting-notes.txt', 'Q4 report (final) v2.pdf', 'résumé 2026.docx', 'data.tar.gz'])(
    'harmless name stays clean: %s',
    async (name) => {
      const r = await inspectFile(file('Agenda: kickoff', name), []);
      expect(r).toMatchObject({ status: 'clean', findings: [] });
      expect(sanitizedCopy(r, [])).toBeNull();
    },
  );
});

describe('findings from every pass are kept without double counting', () => {
  it('categories found only in hidden content are added to those in the text', async () => {
    const body =
      para('Contact ana@example.com') +
      '<w:drawing><wp:docPr id="1" name="x" descr="SSN 123-45-6789"/></w:drawing>';
    const r = await inspectFile(file(makeDocx({ body }), 'mix.docx'), []);
    expect(r.status).toBe('blocked');
    expect(r.findings.map((f) => `${f.type}/${f.origin}`).sort()).toEqual([
      'email/text',
      'ssn/hidden',
    ]);
  });
  it('the same value seen by several passes is counted once per occurrence in the text', async () => {
    const r = await inspectFile(file(makeDocx({ body: para(SSN) + para(SSN) }), 'twice.docx'), []);
    expect(r.findings.filter((f) => f.type === 'ssn')).toHaveLength(2);
    expect(r.findings.every((f) => f.origin === 'text')).toBe(true);
  });
  it('a value only visible after rejoining lines is reported once, as "joined"', async () => {
    const r = await inspectFile(file(makePdf({ pages: [['SSN: 123-45-', '6789']] }), 'w.pdf'), []);
    expect(r.findings).toMatchObject([{ type: 'ssn', origin: 'joined' }]);
  });
  it('overlapping scan windows do not duplicate a finding', () => {
    const text = 'x '.repeat(49_700) + 'SSN 123-45-6789 ' + 'y '.repeat(2_000);
    expect(assessFile(text).findings.filter((f) => f.type === 'ssn')).toHaveLength(1);
  });
});

describe('company terms: Unicode whole-term matching', () => {
  const hit = (text: string, term: string) =>
    assessDemo(text, [term]).findings.filter((f) => f.type === 'confidential');
  it.each([
    ['Proyecto ÁGUILA aprobado', 'Proyecto Águila'],
    ['el proyecto águila sigue', 'Proyecto Águila'],
    ['Reunión de Müller GmbH hoy', 'müller gmbh'],
    ['Plan for Acme   Corporation', 'Acme Corporation'], // any whitespace run
    ['Acme\nCorporation', 'Acme Corporation'],
    ['Στρατηγική ΑΛΦΑ', 'Αλφα'],
    ['(Projet Élan)', 'projet élan'],
  ])('%s matches term %s', (text, term) => expect(hit(text, term)).toHaveLength(1));
  it('composed and decomposed accents match each other, with exact offsets', () => {
    const decomposed = 'Informe de Café Rojo listo';
    const [f] = hit(decomposed, 'Café Rojo');
    expect(decomposed.slice(f!.start, f!.end)).toBe('Café Rojo');
    expect(redact(decomposed, [f!])).toBe('Informe de [REDACTED_CONFIDENTIAL] listo');
    expect(hit('Informe de Café Rojo listo', 'Café Rojo')).toHaveLength(1);
  });
  it.each([
    ['Águilas del norte', 'Águila'], // longer word
    ['preÁguila', 'Águila'],
    ['Águila_2', 'Águila'],
    ['café', 'cafe'], // the accent continues the word
    ['Élancourt', 'Élan'],
    ['Acme-Corporation', 'Acme Corporation'],
  ])('%s does not match term %s', (text, term) => expect(hit(text, term)).toHaveLength(0));
  it('repeated matches each get exact UTF-16 offsets, also after emoji', () => {
    const text = '😀 Águila, ÁGUILA y águila. 中文 Águila';
    const found = hit(text, 'Águila');
    expect(found).toHaveLength(4);
    expect(found.map((f) => text.slice(f.start, f.end))).toEqual([
      'Águila',
      'ÁGUILA',
      'águila',
      'Águila',
    ]);
    expect(redact(text, found)).toBe(
      '😀 [REDACTED_CONFIDENTIAL], [REDACTED_CONFIDENTIAL] y [REDACTED_CONFIDENTIAL]. 中文 [REDACTED_CONFIDENTIAL]',
    );
  });
  it('regex characters in a term are literal', () => {
    expect(hit('Budget for C++ (Core) team', 'C++ (Core)')).toHaveLength(1);
    expect(termPattern('a.b').test('axb')).toBe(false);
  });
  it('identifier rules keep their ASCII prefix-plus-digits behaviour', () =>
    expect(
      detect('CUST-1042 and XCUST-7', [
        { id: 'c', type: 'customer_id', kind: 'identifier', value: 'CUST-' },
      ]).map((f) => f.type),
    ).toEqual(['customer_id']));
});

describe('inspection budget', () => {
  it('a timed-out inspection is unscannable and its late result is discarded', async () => {
    const pdf = makePdf({ pages: Array.from({ length: 120 }, (_, i) => [`Page ${i}`, SSN]) });
    const r = await inspectFile(file(pdf, 'slow.pdf'), [], 1);
    expect(r).toMatchObject({ status: 'unscannable', reason: 'timeout', scanComplete: false });
    expect(r.text).toBeUndefined();
  });
  it('a cancelled budget stops OOXML extraction before the next part', async () => {
    const budget = newBudget();
    budget.cancelled = true;
    expect(await extractOoxml(makeDocx({ body: para('Hi') }), budget)).toEqual({
      reason: 'timeout',
    });
  });
  it('the extracted-text limit stops extraction while it runs', async () => {
    const budget = newBudget();
    budget.chars = LIMITS.maxExtractedChars - 10;
    expect(await extractOoxml(makeDocx({ body: para('x'.repeat(500)) }), budget)).toEqual({
      reason: 'too_large',
    });
  });
});
