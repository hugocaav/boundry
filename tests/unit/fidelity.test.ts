// Inspection completeness and same-format copy fidelity for Office packages: what was not
// inspected is named precisely (preview parts vs pictures vs embedded objects), originals stay
// withheld, and copies drop pictures with every reference to them. Synthetic data only.
import { describe, expect, it } from 'vitest';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { inspectFile, nativeCopy } from '../../src/files/inspect';
import { sanitizeOffice } from '../../src/files/office';
import { docxPicture, makeDocx, para, PNG } from '../fixtures/files';
import { makeDeck, makeWorkbook } from '../fixtures/office';

const MIME = {
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
};
type Fmt = keyof typeof MIME;
const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const PKG = 'http://schemas.openxmlformats.org/package/2006/relationships';
const file = (bytes: Uint8Array, name: string) =>
  new File([bytes as Uint8Array<ArrayBuffer>], name, {
    type: MIME[name.slice(name.lastIndexOf('.') + 1) as Fmt] ?? '',
  });
const parts = (bytes: Uint8Array) =>
  Object.fromEntries(Object.entries(unzipSync(bytes)).map(([n, v]) => [n, strFromU8(v)]));

/** Add a part with a content type (Default for its extension) and a relationship to it. */
function addPart(
  bytes: Uint8Array,
  name: string,
  data: Uint8Array<ArrayBuffer>,
  type: string,
  rel?: { from: string; id: string; type: string; target: string },
) {
  const p = unzipSync(bytes);
  p[name] = data;
  const ext = name.slice(name.lastIndexOf('.') + 1);
  const types = strFromU8(p['[Content_Types].xml']!);
  if (!types.includes(`Extension="${ext}"`))
    p['[Content_Types].xml'] = strToU8(
      types.replace('<Default ', `<Default Extension="${ext}" ContentType="${type}"/><Default `),
    );
  if (rel) {
    const existing = p[rel.from]
      ? strFromU8(p[rel.from]!)
      : `<Relationships xmlns="${PKG}"></Relationships>`;
    p[rel.from] = strToU8(
      existing.replace(
        '</Relationships>',
        `<Relationship Id="${rel.id}" Type="${rel.type}" Target="${rel.target}"/></Relationships>`,
      ),
    );
  }
  return zipSync(p);
}
const thumbnail = (bytes: Uint8Array) =>
  addPart(
    bytes,
    'docProps/thumbnail.jpeg',
    new Uint8Array([0xff, 0xd8, 0xff, 0xe0]),
    'image/jpeg',
    {
      from: '_rels/.rels',
      id: 'rIdThumb',
      type: `${PKG}/metadata/thumbnail`,
      target: 'docProps/thumbnail.jpeg',
    },
  );
const printer = (bytes: Uint8Array) =>
  addPart(
    bytes,
    'ppt/printerSettings/printerSettings1.bin',
    new Uint8Array([0x4d, 0, 0x79, 0, 0, 0]),
    'application/vnd.openxmlformats-officedocument.presentationml.printerSettings',
    {
      from: 'ppt/_rels/presentation.xml.rels',
      id: 'rIdPrint',
      type: `${R}/printerSettings`,
      target: 'printerSettings/printerSettings1.bin',
    },
  );

async function copyOf(bytes: Uint8Array, name: string, terms: string[] = []) {
  const item = await inspectFile(file(bytes, name), terms);
  const r = await nativeCopy(item, terms);
  if (!('copy' in r)) throw new Error(`no copy: ${r.limit}`);
  const out = new Uint8Array(await r.copy.file.arrayBuffer());
  // The copy itself is fully inspected and clean (nativeCopy also checks this).
  expect(await inspectFile(r.copy.file, terms)).toMatchObject({
    status: 'clean',
    scanComplete: true,
    findings: [],
  });
  return { item, changes: r.copy.changes, out, p: parts(out) };
}
/** No relationship id used in a part may be missing from that part's relationships. */
function referencesResolve(p: Record<string, string>) {
  for (const [name, x] of Object.entries(p)) {
    if (!/\.xml$/.test(name)) continue;
    const slash = name.lastIndexOf('/');
    const relsPart = `${name.slice(0, slash + 1)}_rels/${name.slice(slash + 1)}.rels`;
    const ids = new Set([...(p[relsPart] ?? '').matchAll(/\bId="([^"]+)"/g)].map((m) => m[1]));
    for (const m of x.matchAll(/\s(?:r|rel):(?:embed|link|id|pict)="([^"]+)"/g))
      expect(ids, `${name} uses ${m[1]}`).toContain(m[1]);
  }
}

describe('inspection completeness: what could not be inspected is named precisely', () => {
  const clean = () => makeDocx({ body: para('Team lunch moved to Friday.') });
  it('a fully inspected clean file: complete, no reason (its original may be delivered)', async () => {
    expect(await inspectFile(file(clean(), 'a.docx'), [])).toMatchObject({
      status: 'clean',
      scanComplete: true,
      reason: undefined,
      uninspected: [],
    });
  });
  it('clean but with a thumbnail only: partial, reason "preview"; the original stays withheld', async () => {
    const item = await inspectFile(file(thumbnail(clean()), 'a.docx'), []);
    expect(item).toMatchObject({
      status: 'clean',
      scanComplete: false, // a picture of page one (maybe of an older version) was not inspected
      reason: 'preview',
      uninspected: ['docProps/thumbnail.jpeg'],
    });
    // The verified same-format copy drops it and is complete.
    const { changes, p } = await copyOf(thumbnail(clean()), 'a.docx');
    expect(changes).toContain('thumbnail_removed');
    expect(Object.keys(p)).not.toContain('docProps/thumbnail.jpeg');
    expect(p['_rels/.rels']).not.toContain('thumbnail');
  });
  it('PowerPoint with printer settings and a thumbnail only: reason "preview"; copy drops both', async () => {
    const deck = thumbnail(printer(makeDeck({ slides: [{ shapes: [['Roadmap']] }] })));
    const item = await inspectFile(file(deck, 'd.pptx'), []);
    expect(item).toMatchObject({ status: 'clean', scanComplete: false, reason: 'preview' });
    expect(item.uninspected!.sort()).toEqual([
      'docProps/thumbnail.jpeg',
      'ppt/printerSettings/printerSettings1.bin',
    ]);
    const { changes, p } = await copyOf(deck, 'd.pptx');
    expect(changes).toEqual(
      expect.arrayContaining(['thumbnail_removed', 'printer_settings_removed']),
    );
    expect(Object.keys(p).some((n) => /printerSettings|thumbnail/.test(n))).toBe(false);
    expect(p['ppt/_rels/presentation.xml.rels']).not.toContain('printerSettings');
  });
  it('a preview part never masks a real gap: pictures, objects and macros keep their reason', async () => {
    const reasonOf = async (bytes: Uint8Array, name: string) =>
      (await inspectFile(file(thumbnail(bytes), name), [])).reason;
    expect(await reasonOf(makeDocx({ body: para('Hi'), media: true }), 'a.docx')).toBe('images');
    expect(
      await reasonOf(
        makeDocx({
          body: para('Hi'),
          extra: { 'word/embeddings/oleObject1.bin': new Uint8Array([1]) },
        }),
        'a.docx',
      ),
    ).toBe('embedded');
    expect(await reasonOf(makeDocx({ body: para('Hi'), macro: true }), 'a.docm')).toBe('macros');
  });
  it('a sensitive file with a thumbnail: findings reported, reason "preview", value gone from the copy', async () => {
    const bytes = thumbnail(makeDocx({ body: para('Contact: ana.lopez@example.com') }));
    const { item, changes, out } = await copyOf(bytes, 's.docx');
    expect(item).toMatchObject({ status: 'warning', scanComplete: false, reason: 'preview' });
    expect(changes).toContain('thumbnail_removed');
    expect(Object.values(parts(out)).join('\n')).not.toContain('ana.lopez@example.com');
  });
  it('an unsupported file and a corrupt package are not inspected at all (no copy)', async () => {
    const binary = await inspectFile(file(new Uint8Array([0, 1, 2, 3, 0xfe, 0xff]), 'x.bin'), []);
    expect(binary).toMatchObject({ status: 'unscannable', reason: 'unsupported_type' });
    expect(await nativeCopy(binary, [])).toEqual({ limit: 'unsupported' });
    const corrupt = clean().slice(0, 200);
    const broken = await inspectFile(file(corrupt, 'c.docx'), []);
    expect(broken).toMatchObject({ status: 'unscannable', scanComplete: false });
    expect(await nativeCopy(broken, [])).toEqual({ limit: 'unsupported' });
  });
});

describe('Word pictures are removed with every reference (never kept uninspected)', () => {
  const docx = (body: string, more: Record<string, Uint8Array> = {}) =>
    makeDocx({
      body,
      extra: {
        '[Content_Types].xml': strToU8(
          `<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Default Extension="svg" ContentType="image/svg+xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/media/image1.png" ContentType="image/png"/></Types>`,
        ),
        'word/media/image1.png': PNG,
        'word/_rels/document.xml.rels': strToU8(
          `<Relationships xmlns="${PKG}"><Relationship Id="rIdImg" Type="${R}/image" Target="media/image1.png"/><Relationship Id="rIdSvg" Type="${R}/image" Target="media/image2.svg"/><Relationship Id="rIdLink" Type="${R}/image" Target="https://example.org/logo.png" TargetMode="External"/></Relationships>`,
        ),
        'word/media/image2.svg': strToU8('<svg xmlns="http://www.w3.org/2000/svg"/>'),
        ...more,
      },
    });
  const check = (p: Record<string, string>) => {
    expect(Object.keys(p).some((n) => n.startsWith('word/media/'))).toBe(false);
    expect(p['word/_rels/document.xml.rels']).not.toMatch(/media\//);
    expect(p['[Content_Types].xml']).not.toContain('/word/media/');
    referencesResolve(p);
  };

  it('an inline picture (DOCX with header, footer, comment and an email): native copy', async () => {
    const bytes = docx(
      para('Rehearsal notes for ana.lopez@example.com') +
        `<w:p>${para('Caption').slice(5, -6)}${docxPicture()}</w:p>`,
      {
        'word/header1.xml': strToU8(
          `<w:hdr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">${para('Header kept')}</w:hdr>`,
        ),
      },
    );
    const { item, changes, p } = await copyOf(bytes, 'd11.docx');
    expect(item).toMatchObject({ status: 'warning', scanComplete: false, reason: 'images' });
    expect(changes).toContain('pictures_removed');
    check(p);
    const doc = p['word/document.xml']!;
    expect(doc).not.toContain('w:drawing');
    expect(doc).not.toContain('Badge photo'); // alt text goes with the picture
    expect(doc).toContain('Caption');
    expect(doc).toContain('[REDACTED_EMAIL]');
    expect(p['word/header1.xml']).toContain('Header kept');
  });
  it('a legacy VML picture loses its image data; an SVG version goes with its blip', async () => {
    const vml = `<w:p><w:r><w:pict xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:r="${R}"><v:shape id="_x0000_i1025" type="#_x0000_t75" style="width:1pt;height:1pt"><v:imagedata r:id="rIdImg" o:title=""/></v:shape></w:pict></w:r></w:p>`;
    const svg = `<w:p>${docxPicture(
      `<a:blip r:embed="rIdImg"><a:extLst><a:ext uri="{96DAC541-7B7A-43D3-8B79-37D633B846F1}"><asvg:svgBlip xmlns:asvg="http://schemas.microsoft.com/office/drawing/2016/SVG/main" r:embed="rIdSvg"/></a:ext></a:extLst></a:blip>`,
    )}</w:p>`;
    const { changes, p } = await copyOf(docx(para('Plan') + vml + svg), 'v.docx');
    expect(changes).toContain('pictures_removed');
    check(p);
    expect(p['word/document.xml']).not.toMatch(/v:imagedata|svgBlip|w:drawing/);
    expect(p['word/document.xml']).toContain('v:shape'); // the (now empty) frame stays valid
  });
  it('a picture in a group leaves the group and its text in place', async () => {
    const group = docxPicture().replace(
      /<a:graphicData uri="[^"]*">([\s\S]*)<\/a:graphicData>/,
      (_m, pic: string) =>
        `<a:graphicData uri="http://schemas.microsoft.com/office/word/2010/wordprocessingGroup"><wpg:wgp xmlns:wpg="http://schemas.microsoft.com/office/word/2010/wordprocessingGroup" xmlns:wps="http://schemas.microsoft.com/office/word/2010/wordprocessingShape"><wpg:cNvGrpSpPr/><wpg:grpSpPr/><wps:wsp><wps:cNvSpPr/><wps:spPr/><wps:txbx><w:txbxContent><w:p><w:r><w:t>Group caption</w:t></w:r></w:p></w:txbxContent></wps:txbx><wps:bodyPr/></wps:wsp>${pic}</wpg:wgp></a:graphicData>`,
    );
    const { p } = await copyOf(docx(`<w:p>${group}</w:p>`), 'g.docx');
    check(p);
    expect(p['word/document.xml']).toContain('Group caption');
    expect(p['word/document.xml']).toContain('wpg:wgp');
    expect(p['word/document.xml']).not.toContain('pic:pic');
  });
  it('an externally linked picture (nothing stored in the file) keeps the copy complete', async () => {
    const bytes = makeDocx({
      body:
        para('Contact ana.lopez@example.com') +
        `<w:p>${docxPicture('<a:blip r:link="rIdLink"/>')}</w:p>`,
      extra: {
        'word/_rels/document.xml.rels': strToU8(
          `<Relationships xmlns="${PKG}"><Relationship Id="rIdLink" Type="${R}/image" Target="https://example.org/logo.png" TargetMode="External"/></Relationships>`,
        ),
      },
    });
    const { item, p } = await copyOf(bytes, 'l.docx');
    expect(item).toMatchObject({ status: 'warning', scanComplete: true });
    referencesResolve(p);
  });
  it('embedded objects (OLE) and audio/video are still refused, never dropped', () => {
    const ole = docx(para('Hi'), { 'word/embeddings/oleObject1.bin': new Uint8Array([1]) });
    expect(() => sanitizeOffice(ole, 'docx', [])).toThrow('embedded');
    const video = docx(para('Hi'), { 'word/media/media1.mp4': new Uint8Array([0, 0, 0, 0x18]) });
    expect(() => sanitizeOffice(video, 'docx', [])).toThrow('embedded');
  });
});

describe('Excel drawings written with a default namespace (as openpyxl writes them)', () => {
  // The same drawing without the xdr: prefix, and relationships under another prefix.
  const unprefixed = (bytes: Uint8Array) => {
    const p = unzipSync(bytes);
    p['xl/drawings/drawing1.xml'] = strToU8(
      strFromU8(p['xl/drawings/drawing1.xml']!)
        .replace(/xdr:/g, '')
        .replace('xmlns:xdr=', 'xmlns=')
        .replace(/xmlns:r=/g, 'xmlns:rel=')
        .replace(/\br:(embed|id)=/g, 'rel:$1='),
    );
    return zipSync(p);
  };
  const book = (picture: boolean, chart: boolean) =>
    unprefixed(
      makeWorkbook({
        sheets: [
          {
            name: 'Queue',
            rows: [
              ['Owner', 'ana.lopez@example.com'],
              ['Count', 5],
            ],
            picture,
            chartCache: chart ? 'Totals' : undefined,
          },
        ],
      }),
    );
  it.each([
    ['picture only', true, false],
    ['chart only', false, true],
    ['chart and picture', true, true],
  ])('%s: native copy, picture anchor removed, chart kept', async (_n, picture, chart) => {
    const { changes, p } = await copyOf(book(picture, chart), 'b.xlsx');
    const drawing = p['xl/drawings/drawing1.xml']!;
    if (picture) {
      expect(changes).toContain('pictures_removed');
      expect(drawing).not.toMatch(/<pic>|blip/);
      expect(Object.keys(p).some((n) => n.startsWith('xl/media/'))).toBe(false);
    }
    if (chart) {
      expect(drawing).toContain('<graphicFrame');
      expect(Object.keys(p)).toContain('xl/charts/chart1.xml');
    }
    expect(drawing.match(/<twoCellAnchor>/g)?.length ?? 0).toBe(chart ? 1 : 0);
    referencesResolve(p);
  });
});

describe('independent review: unresolved relationship namespace', () => {
  it('a picture whose r: prefix is bound to an unknown namespace gets no copy, not a dangling one', async () => {
    const bytes = makeDocx({
      body:
        para('Employee SSN: 123-45-6789') +
        `<w:p>${docxPicture('<a:blip xmlns:r="urn:not-rels" r:embed="rIdImg"/>')}</w:p>`,
      media: true,
    });
    const item = await inspectFile(file(bytes, 'odd.docx'), []);
    const r = await nativeCopy(item, []);
    expect(r).toEqual({ limit: 'unsupported' });
  });
});
