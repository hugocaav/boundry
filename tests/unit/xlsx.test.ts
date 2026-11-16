import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { strFromU8, unzipSync } from 'fflate';
import { FORMATS } from '../../src/files/copy';
import { inspectFile, nativeCopy } from '../../src/files/inspect';
import { makeWorkbook, type WorkbookSpec } from '../fixtures/office';

const XLSX = FORMATS.xlsx.mime;
const file = (bytes: Uint8Array, name: string) =>
  new File([bytes as Uint8Array<ArrayBuffer>], name, { type: XLSX });
const parts = (bytes: Uint8Array) =>
  Object.fromEntries(Object.entries(unzipSync(bytes)).map(([n, v]) => [n, strFromU8(v)]));
async function copyOf(bytes: Uint8Array, name = 'book.xlsx', terms: string[] = []) {
  const item = await inspectFile(file(bytes, name), terms);
  const r = await nativeCopy(item, terms);
  if (!('copy' in r)) throw new Error(`no copy: ${r.limit}`);
  const out = new Uint8Array(await r.copy.file.arrayBuffer());
  return { item, copy: r.copy, out, p: parts(out) };
}
const limitOf = async (spec: WorkbookSpec) => {
  const r = await nativeCopy(await inspectFile(file(makeWorkbook(spec), 'b.xlsx'), []), []);
  return 'limit' in r ? r.limit : 'copy';
};
const absent = (p: Record<string, string>, values: string[]) => {
  const all = Object.values(p).join('\n');
  for (const v of values) expect(all).not.toContain(v);
};
/** Cell XML by reference. */
const cell = (sheet: string, ref: string) =>
  new RegExp(`<c r="${ref}"[^>]*?(?:/>|>.*?</c>)`).exec(sheet)?.[0];

describe('Excel-authored workbook (Excel 16)', () => {
  const book = () => new Uint8Array(readFileSync('tests/fixtures/office/excel-authored.xlsx'));
  it('becomes a new .xlsx with every detected value replaced, in every part', async () => {
    const { item, copy, out, p } = await sanitized();
    expect(item.scanComplete).toBe(false); // printer settings could not be inspected…
    expect(copy.file.name).toBe('excel-authored.boundry-redacted.xlsx'); // …and are dropped
    expect(copy.file.type).toBe(XLSX);
    expect(copy.format).toBe('xlsx');
    absent(p, [
      'ana.lopez@example.com',
      '123-45-6789',
      '4111 1111 1111 1111',
      'ben.ortiz',
      'BOUNDRY_TEST_TOKEN',
      '5555 5555 5555 4444',
      '321-54-9876',
      'jane.smith@example.com',
      'help@example.com',
      'Alex Doe',
      'absPath',
    ]);
    expect(Object.keys(p)).not.toContain('xl/printerSettings/printerSettings1.bin');
    expect(Object.keys(p)).not.toContain('xl/calcChain.xml');
    expect(await inspectFile(copy.file, [])).toMatchObject({
      status: 'clean',
      scanComplete: true,
      findings: [],
    });
    expect(out.length).toBeGreaterThan(1000);
  });
  async function sanitized() {
    return copyOf(book(), 'excel-authored.xlsx');
  }
  it('keeps sheets, their order and visibility, merged cells, styles, the note, link and chart', async () => {
    const { p } = await sanitized();
    expect(p['xl/workbook.xml']).toMatch(
      /<sheet name="Customers"[^>]*\/><sheet name="Hidden"[^>]*state="hidden"[^>]*\/><sheet name="Archive"[^>]*state="veryHidden"/,
    );
    expect(p['xl/worksheets/sheet1.xml']).toContain('<mergeCell ref="A1:E1"/>');
    expect(p['xl/sharedStrings.xml']).toContain('<t>Customer report (synthetic)</t>');
    expect(p['xl/comments1.xml']).toContain('<author>Author</author>');
    expect(p['xl/comments1.xml']).toContain('Verified against SSN [REDACTED_SSN]');
    expect(Object.keys(p)).toEqual(
      expect.arrayContaining([
        'xl/charts/chart1.xml',
        'xl/drawings/vmlDrawing1.vml',
        'xl/styles.xml',
      ]),
    );
    expect(p['xl/worksheets/_rels/sheet1.xml.rels']).toContain('mailto:%5BREDACTED_EMAIL%5D');
    expect(p['xl/worksheets/sheet1.xml']).not.toMatch(/<pageSetup[^>]*r:id/);
  });
  it('formulas: a formula whose result held a value becomes text; others recalculate on open', async () => {
    const { p, copy } = await sanitized();
    const sheet = p['xl/worksheets/sheet1.xml']!;
    expect(cell(sheet, 'B5')).toMatch(
      /t="inlineStr"><is><t xml:space="preserve">\[REDACTED_EMAIL\]<\/t><\/is><\/c>$/,
    );
    expect(cell(sheet, 'E5')).toMatch(/<f>SUM\(E3:E4\)<\/f><\/c>$/); // formula kept, stale cache dropped
    expect(p['xl/workbook.xml']).toMatch(/<calcPr[^>]*fullCalcOnLoad="1"/);
    expect(p['xl/workbook.xml']).not.toContain('SupportEmail'); // defined name holding a value
    expect(copy.changes).toEqual(
      expect.arrayContaining([
        'formulas_replaced',
        'formulas_recalculated',
        'names_removed',
        'printer_settings_removed',
        'authors_anonymized',
        'metadata_removed',
      ]),
    );
  });
  it('rich text split across runs keeps its runs; the placeholder sits in the first one', async () => {
    const { p } = await sanitized();
    expect(p['xl/sharedStrings.xml']).toMatch(
      /<t xml:space="preserve">Backup: <\/t><\/r><r><rPr><b\/>.*?<t xml:space="preserve">\[REDACTED_EMAIL\]<\/t><\/r><r><rPr><i\/>.*?<t xml:space="preserve"><\/t>/,
    );
  });
});

describe('cells', () => {
  it('a sensitive number becomes an inline string with its style; nothing else in the row moves', async () => {
    const bytes = makeWorkbook({ sheets: [{ name: 'S', rows: [['Card', 4111111111111111, 7]] }] });
    const { p, copy } = await copyOf(bytes);
    const sheet = p['xl/worksheets/sheet1.xml']!;
    expect(cell(sheet, 'B1')).toBe(
      '<c r="B1" t="inlineStr"><is><t xml:space="preserve">[REDACTED_PAYMENT_CARD]</t></is></c>',
    );
    expect(cell(sheet, 'C1')).toBe('<c r="C1"><v>7</v></c>');
    expect(copy.changes).toContain('numbers_to_text');
  });
  it('a shared string used by several cells is replaced once for all of them', async () => {
    const { p } = await copyOf(
      makeWorkbook({ sheets: [{ name: 'S', rows: [['ana@example.com'], ['ana@example.com']] }] }),
    );
    expect(p['xl/sharedStrings.xml']).toContain('[REDACTED_EMAIL]');
    expect(cell(p['xl/worksheets/sheet1.xml']!, 'A2')).toContain('t="s"');
  });
  it('inline strings and context across cells', async () => {
    const { p } = await copyOf(
      makeWorkbook({
        sheets: [{ name: 'S', rows: [[{ inline: 'SSN' }, { inline: '123-45-6789' }]] }],
      }),
    );
    expect(cell(p['xl/worksheets/sheet1.xml']!, 'B1')).toContain(
      '<t xml:space="preserve">[REDACTED_SSN]</t>',
    );
  });
  it('a formula holding a value is replaced by text; its cached result goes too', async () => {
    const { p, copy } = await copyOf(
      makeWorkbook({
        sheets: [
          {
            name: 'S',
            rows: [
              [
                { f: 'CONCAT("x","ana@example.com")', v: 'xana@example.com' },
                { f: '1+1', v: 2 },
              ],
            ],
          },
        ],
        calcChain: true,
      }),
    );
    const sheet = p['xl/worksheets/sheet1.xml']!;
    expect(cell(sheet, 'A1')).toContain('[REDACTED_EMAIL]');
    expect(cell(sheet, 'A1')).not.toContain('<f>');
    expect(cell(sheet, 'B1')).toBe('<c r="B1"><f>1+1</f></c>');
    expect(Object.keys(p)).not.toContain('xl/calcChain.xml');
    expect(p['xl/_rels/workbook.xml.rels']).not.toContain('calcChain');
    expect(p['[Content_Types].xml']).not.toContain('calcChain');
    expect(copy.changes).toEqual(
      expect.arrayContaining(['formulas_replaced', 'formulas_recalculated']),
    );
  });
  it('a shared formula definition holding a value: no Excel copy (other cells depend on it)', async () => {
    expect(
      await limitOf({
        sheets: [
          {
            name: 'S',
            rows: [
              [{ f: 'A2&"ana@example.com"', v: 'x', shared: { si: 0, ref: 'A1:A2' } }],
              [{ f: '', v: 'y', shared: { si: 0 } }],
            ],
          },
        ],
      }),
    ).toBe('unsupported');
  });
});

describe('sheets, notes, links, names, headers, charts, pictures', () => {
  it('hidden and very hidden sheets are sanitized and stay hidden', async () => {
    const { p } = await copyOf(
      makeWorkbook({
        sheets: [
          { name: 'Visible', rows: [['ok']] },
          { name: 'H', state: 'hidden', rows: [['api_key = BOUNDRY_TEST_TOKEN_0123456789ABCDEF']] },
          { name: 'V', state: 'veryHidden', rows: [['123-45-6789']] },
        ],
      }),
    );
    absent(p, ['BOUNDRY_TEST_TOKEN', '123-45-6789']);
    expect(p['xl/workbook.xml']).toMatch(/name="H" sheetId="2" state="hidden"/);
    expect(p['xl/workbook.xml']).toMatch(/name="V" sheetId="3" state="veryHidden"/);
  });
  it('notes are sanitized and their author anonymized; links, header text too', async () => {
    const { p } = await copyOf(
      makeWorkbook({
        author: 'Pat Lee',
        sheets: [
          {
            name: 'S',
            rows: [['x']],
            comments: [{ ref: 'A1', text: 'call 303-555-0100' }],
            links: [{ ref: 'A1', target: 'mailto:ana@example.com' }],
            header: '&LOwner: ana@example.com',
          },
        ],
      }),
    );
    absent(p, ['303-555-0100', 'ana@example.com', 'Pat Lee']);
    expect(p['xl/comments1.xml']).toContain('call [REDACTED_PHONE]');
    expect(p['xl/worksheets/sheet1.xml']).toContain(
      '<oddHeader>&amp;LOwner: [REDACTED_EMAIL]</oddHeader>',
    );
  });
  it('a sheet named with a value gets a neutral name; a defined name holding one is removed', async () => {
    const { p, copy } = await copyOf(
      makeWorkbook({
        sheets: [{ name: 'ana@example.com', rows: [['x']] }],
        names: { Safe: 'S!$A$1', Contact: '"ana@example.com"' },
      }),
    );
    expect(p['xl/workbook.xml']).toContain('<sheet name="Sheet 1"');
    expect(p['xl/workbook.xml']).toContain('name="Safe"');
    expect(p['xl/workbook.xml']).not.toContain('Contact');
    expect(copy.changes).toEqual(expect.arrayContaining(['sheets_renamed', 'names_removed']));
  });
  it('a chart cache holding a value is removed; Excel rebuilds it from the sheet', async () => {
    const { p, copy } = await copyOf(
      makeWorkbook({
        sheets: [{ name: 'S', rows: [['ana@example.com', 5]], chartCache: 'ana@example.com' }],
      }),
    );
    expect(p['xl/charts/chart1.xml']).not.toContain('c:strCache');
    expect(p['xl/charts/chart1.xml']).toContain('<c:numCache>'); // harmless cache kept
    expect(p['xl/charts/chart1.xml']).toContain('<a:t>Totals</a:t>');
    expect(copy.changes).toContain('chart_data_removed');
  });
  it('pictures (not inspectable) are removed with their anchors, parts and relationships', async () => {
    const { item, p, copy } = await copyOf(
      makeWorkbook({ sheets: [{ name: 'S', rows: [['ana@example.com']], picture: true }] }),
    );
    expect(item).toMatchObject({ scanComplete: false });
    expect(Object.keys(p)).not.toContain('xl/media/image1.png');
    expect(p['xl/drawings/drawing1.xml']).not.toContain('xdr:pic');
    expect(p['xl/drawings/_rels/drawing1.xml.rels']).not.toContain('image');
    expect(copy.changes).toContain('pictures_removed');
  });
  it('external links (with cached external data) and macros: no Excel copy', async () => {
    expect(
      await limitOf({ sheets: [{ name: 'S', rows: [['ana@example.com']] }], externalLink: true }),
    ).toBe('external_data');
    expect(
      await limitOf({ sheets: [{ name: 'S', rows: [['ana@example.com']] }], macro: true }),
    ).toBe('macros');
  });
  it('a company term and a sensitive file name', async () => {
    const { p, copy } = await copyOf(
      makeWorkbook({ sheets: [{ name: 'S', rows: [['Acme Corporation renewal']] }] }),
      'Acme Corporation.xlsx',
      ['Acme Corporation'],
    );
    expect(copy.file.name).toBe('[REDACTED_CONFIDENTIAL].boundry-redacted.xlsx');
    expect(p['xl/sharedStrings.xml']).toContain('[REDACTED_CONFIDENTIAL] renewal');
  });
});
