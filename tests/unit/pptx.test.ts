import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { strFromU8, unzipSync } from 'fflate';
import { FORMATS } from '../../src/files/copy';
import { inspectFile, nativeCopy } from '../../src/files/inspect';
import { makeDeck, type DeckSpec } from '../fixtures/office';

const PPTX = FORMATS.pptx.mime;
const file = (bytes: Uint8Array, name: string) =>
  new File([bytes as Uint8Array<ArrayBuffer>], name, { type: PPTX });
const parts = (bytes: Uint8Array) =>
  Object.fromEntries(Object.entries(unzipSync(bytes)).map(([n, v]) => [n, strFromU8(v)]));
async function copyOf(bytes: Uint8Array, name = 'deck.pptx', terms: string[] = []) {
  const item = await inspectFile(file(bytes, name), terms);
  const r = await nativeCopy(item, terms);
  if (!('copy' in r)) throw new Error(`no copy: ${r.limit}`);
  return { item, copy: r.copy, p: parts(new Uint8Array(await r.copy.file.arrayBuffer())) };
}
const limitOf = async (spec: DeckSpec) => {
  const r = await nativeCopy(await inspectFile(file(makeDeck(spec), 'd.pptx'), []), []);
  return 'limit' in r ? r.limit : 'copy';
};
const absent = (p: Record<string, string>, values: string[]) => {
  const all = Object.values(p).join('\n');
  for (const v of values) expect(all).not.toContain(v);
};
const texts = (xml: string) => [...xml.matchAll(/<a:t>([^<]*)<\/a:t>/g)].map((m) => m[1]);

describe('PowerPoint-authored deck (PowerPoint 16)', () => {
  const deck = () => new Uint8Array(readFileSync('tests/fixtures/office/powerpoint-authored.pptx'));
  it('becomes a new .pptx: slides, masters, layouts and positions kept; values replaced everywhere', async () => {
    const { item, copy, p } = await copyOf(deck(), 'powerpoint-authored.pptx');
    expect(item.scanComplete).toBe(false); // a picture and the thumbnail could not be inspected
    expect(copy.file.name).toBe('powerpoint-authored.boundry-redacted.pptx');
    expect(copy.file.type).toBe(PPTX);
    expect(copy.changes).toEqual(
      expect.arrayContaining([
        'pictures_removed',
        'thumbnail_removed',
        'metadata_removed',
        'text_may_reflow',
      ]),
    );
    absent(p, [
      '123-45-6789',
      '4111 1111 1111 1111',
      'BOUNDRY_TEST_TOKEN',
      '5555 5555 5555 4444',
      'jane.smith@example.com',
      'ana.lopez@example.com',
      'help@example.com',
      'Alex Doe',
    ]);
    expect(
      Object.keys(p).filter((n) => n.startsWith('ppt/slideLayouts/') && n.endsWith('.xml')),
    ).toHaveLength(11);
    expect(Object.keys(p)).not.toContain('ppt/media/image1.png');
    expect(p['ppt/slides/slide3.xml']).toContain('show="0"'); // hidden slide stays hidden
    expect(p['ppt/slides/slide2.xml']).not.toContain('<p:pic>');
    expect(texts(p['ppt/slides/slide2.xml']!)).toContain('[REDACTED_PAYMENT_CARD]');
    expect(await inspectFile(copy.file, [])).toMatchObject({
      status: 'clean',
      scanComplete: true,
      findings: [],
    });
  });
});

describe('synthetic decks', () => {
  it('a value split across formatted runs: placeholder in the first run, later runs emptied', async () => {
    const { p } = await copyOf(
      makeDeck({ slides: [{ shapes: [['Agenda']], runs: ['SSN: 123-', '45-67', '89 on file'] }] }),
    );
    const slide = p['ppt/slides/slide1.xml']!;
    expect(texts(slide)).toEqual(['Agenda', 'SSN: [REDACTED_SSN]', '', ' on file']);
    expect(slide).toContain('<a:rPr lang="en-US" b="1"/>'); // formatting of the bold run kept
  });
  it('tables, notes, hidden slides, masters and layouts', async () => {
    const { p } = await copyOf(
      makeDeck({
        masterText: 'Confidential for ana@example.com',
        layoutText: 'Template by 303-555-0100',
        slides: [
          {
            shapes: [['Q3']],
            table: [
              ['Name', 'Email'],
              ['Ana', 'ana@example.com'],
            ],
            notes: 'password: Hunter2Hunter2',
          },
          { shapes: [['SSN 123-45-6789']], hidden: true },
        ],
      }),
    );
    absent(p, ['ana@example.com', '303-555-0100', 'Hunter2Hunter2', '123-45-6789']);
    expect(p['ppt/slides/slide1.xml']).toContain('<a:tbl>');
    expect(texts(p['ppt/notesSlides/notesSlide1.xml']!)).toEqual(['password: [REDACTED_PASSWORD]']);
    expect(p['ppt/slides/slide2.xml']).toContain('show="0"');
    expect(texts(p['ppt/slideMasters/slideMaster1.xml']!)).toEqual([
      'Confidential for [REDACTED_EMAIL]',
    ]);
  });
  it('link display text and target, alt text, comments and comment authors', async () => {
    const { p, copy } = await copyOf(
      makeDeck({
        author: 'Pat Lee',
        slides: [
          {
            shapes: [['Intro']],
            alt: 'Photo of ana@example.com',
            link: { text: 'ana@example.com', target: 'mailto:ana@example.com' },
            comment: 'Ask 303-555-0100',
          },
        ],
      }),
    );
    absent(p, ['ana@example.com', '303-555-0100', 'Pat Lee', '"JS"']);
    expect(p['ppt/slides/_rels/slide1.xml.rels']).toContain('mailto:%5BREDACTED_EMAIL%5D');
    expect(p['ppt/slides/slide1.xml']).toContain('descr="Photo of [REDACTED_EMAIL]"');
    expect(p['ppt/comments/comment1.xml']).toContain('<p:text>Ask [REDACTED_PHONE]</p:text>');
    expect(p['ppt/commentAuthors.xml']).toContain('name="Author" initials="A"');
    expect(copy.changes).toContain('authors_anonymized');
  });
  it('pictures are removed with their media and relationships; a picture background becomes plain', async () => {
    const { p, copy } = await copyOf(
      makeDeck({
        backgroundPicture: true,
        slides: [{ shapes: [['SSN 123-45-6789']], picture: true }],
      }),
    );
    expect(Object.keys(p).some((n) => n.startsWith('ppt/media/'))).toBe(false);
    expect(p['ppt/slides/slide1.xml']).not.toContain('<p:pic>');
    expect(p['ppt/slides/_rels/slide1.xml.rels']).not.toContain('image');
    expect(p['ppt/slideMasters/slideMaster1.xml']).toContain(
      '<p:bgPr><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill><a:effectLst/></p:bgPr>',
    );
    expect(copy.changes).toContain('pictures_removed');
  });
  it('charts: the embedded workbook is removed; a cache holding a value too', async () => {
    const { p, copy } = await copyOf(
      makeDeck({ slides: [{ shapes: [['Sales']], chartCache: 'ana@example.com' }] }),
    );
    expect(Object.keys(p).some((n) => n.includes('/embeddings/'))).toBe(false);
    expect(p['ppt/charts/chart1.xml']).not.toContain('c:externalData');
    expect(p['ppt/charts/chart1.xml']).not.toContain('c:strCache');
    expect(p['ppt/charts/chart1.xml']).toContain('<c:numCache>');
    expect(copy.changes).toContain('chart_data_removed');
  });
  it('video and macros: no PowerPoint copy', async () => {
    expect(await limitOf({ slides: [{ shapes: [['SSN 123-45-6789']] }], video: true })).toBe(
      'embedded',
    );
    expect(await limitOf({ slides: [{ shapes: [['SSN 123-45-6789']] }], macro: true })).toBe(
      'macros',
    );
  });
  it('Unicode and XML-special characters', async () => {
    const { p } = await copyOf(
      makeDeck({ slides: [{ shapes: [['R&D <team> “Q4” — ñandú 😀 ana@example.com']] }] }),
    );
    expect(p['ppt/slides/slide1.xml']).toContain(
      '<a:t>R&amp;D &lt;team&gt; “Q4” — ñandú 😀 [REDACTED_EMAIL]</a:t>',
    );
  });
});
