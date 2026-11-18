import { describe, expect, it } from 'vitest';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { DOCX_MIME, sanitizeDocx } from '../../src/files/docx';
import { inspectFile, nativeCopy, wordCopy } from '../../src/files/inspect';
import { assessDemo } from '../../src/profile';
import { makeDocx, para } from '../fixtures/files';

const file = (bytes: Uint8Array, name: string) =>
  new File([bytes as Uint8Array<ArrayBuffer>], name, { type: DOCX_MIME });
const parts = (bytes: Uint8Array) =>
  Object.fromEntries(Object.entries(unzipSync(bytes)).map(([n, v]) => [n, strFromU8(v)]));
const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
const head = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
/** Visible text of a part as Word shows it: w:t content, paragraphs on their own lines. */
const visible = (xml: string) =>
  [...xml.matchAll(/<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>|<\/w:p>/g)]
    .map((m) => (m[1] === undefined ? '\n' : m[1]))
    .join('');
async function sanitized(bytes: Uint8Array, name = 'file.docx', terms: string[] = []) {
  const item = await inspectFile(file(bytes, name), terms);
  const copy = await wordCopy(item, terms);
  if (!('file' in copy)) throw new Error(`no Word copy: ${copy.limit}`);
  return { item, copy: copy.file, out: new Uint8Array(await copy.file.arrayBuffer()) };
}
const absent = (out: Uint8Array, values: string[]) => {
  const all = Object.values(parts(out)).join('\n');
  for (const v of values) expect(all).not.toContain(v);
};

const core = (creator: string, title = 'Plan') =>
  strToU8(
    `${head}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>${title}</dc:title><dc:creator>${creator}</dc:creator><cp:lastModifiedBy>${creator}</cp:lastModifiedBy></cp:coreProperties>`,
  );
const MSIP = 'MSIP_Label_b73649dc-6fee-4eb8-a128-734c3c842ea8';
const custom = (props: [string, string][]) =>
  strToU8(
    `${head}<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/custom-properties" xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes">${props
      .map(
        ([name, value], i) =>
          `<property fmtid="{D5CDD505-2E9C-101B-9397-08002B2CF9AE}" pid="${i + 2}" name="${name}"><vt:lpwstr>${value}</vt:lpwstr></property>`,
      )
      .join('')}</Properties>`,
  );

describe('Word copy of the two-line example', () => {
  const doc = () =>
    makeDocx({
      body: para('Employee SSN: 123-45-6789') + para('Employee email: alex@example.com'),
      extra: { 'docProps/core.xml': core('Alex Doe') },
    });
  it('is a new, valid .docx with the values replaced and nothing appended', async () => {
    const original = doc();
    const before = original.slice();
    const { item, copy, out } = await sanitized(original, 'file.docx');
    expect(item.findings.map((f) => f.type).sort()).toEqual(['email', 'ssn']);
    expect(copy.name).toBe('file.boundry-redacted.docx');
    expect(copy.type).toBe(DOCX_MIME);
    const p = parts(out);
    expect(Object.keys(p).sort()).toEqual(Object.keys(parts(original)).sort());
    expect(visible(p['word/document.xml']!)).toBe(
      'Employee SSN: [REDACTED_SSN]\nEmployee email: [REDACTED_EMAIL]\n',
    );
    absent(out, ['123-45-6789', 'alex@example.com', 'Alex Doe']);
    expect(p['word/document.xml']).not.toMatch(/##|docProps|Sanitized/);
    expect(original).toEqual(before); // the original bytes are never modified
    expect(await inspectFile(copy, [])).toMatchObject({
      status: 'clean',
      scanComplete: true,
      findings: [],
    });
  });
});

describe('document text', () => {
  it('a value split across differently formatted runs becomes one placeholder in the first run', async () => {
    const body =
      '<w:p><w:r><w:t xml:space="preserve">SSN: 123-</w:t></w:r>' +
      '<w:r><w:rPr><w:b/><w:color w:val="FF0000"/></w:rPr><w:t>45-67</w:t></w:r>' +
      '<w:r><w:rPr><w:i/></w:rPr><w:t xml:space="preserve">89 on file</w:t></w:r></w:p>';
    const { out } = await sanitized(makeDocx({ body }));
    const xml = parts(out)['word/document.xml']!;
    expect(visible(xml)).toBe('SSN: [REDACTED_SSN] on file\n');
    // Run structure and formatting are untouched; only text node contents changed.
    expect(xml).toContain('<w:r><w:t xml:space="preserve">SSN: [REDACTED_SSN]</w:t></w:r>');
    expect(xml).toContain(
      '<w:rPr><w:b/><w:color w:val="FF0000"/></w:rPr><w:t xml:space="preserve"></w:t>',
    );
    expect(xml).toContain('<w:rPr><w:i/></w:rPr><w:t xml:space="preserve"> on file</w:t>');
  });
  it('adds xml:space="preserve" where a rewritten node needs its edge spaces', async () => {
    const body = '<w:p><w:r><w:t>Card 4111 1111 1111 1111</w:t></w:r></w:p>';
    const xml = parts((await sanitized(makeDocx({ body }))).out)['word/document.xml']!;
    expect(xml).toContain('<w:t xml:space="preserve">Card [REDACTED_PAYMENT_CARD]</w:t>');
  });
  it('non-breaking hyphens inside a value are removed with it', async () => {
    const body =
      '<w:p><w:r><w:t xml:space="preserve">SSN 123</w:t><w:noBreakHyphen/><w:t>45</w:t><w:noBreakHyphen/><w:t>6789.</w:t></w:r></w:p>';
    const r = await inspectFile(file(makeDocx({ body }), 'h.docx'), []);
    expect(r.findings).toMatchObject([{ type: 'ssn', origin: 'text' }]);
    const xml = parts((await sanitized(makeDocx({ body }))).out)['word/document.xml']!;
    expect(xml).not.toContain('noBreakHyphen');
    expect(visible(xml)).toBe('SSN [REDACTED_SSN].\n');
  });
  it('tables, headers, footers, comments, footnotes and text boxes are all rewritten in place', async () => {
    const box =
      '<w:p><w:r><mc:AlternateContent xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"><mc:Choice Requires="wps"><w:drawing><wps:txbx xmlns:wps="http://schemas.microsoft.com/office/word/2010/wordprocessingShape"><w:txbxContent>' +
      para('Box SSN 222-33-4444') +
      '</w:txbxContent></wps:txbx></w:drawing></mc:Choice><mc:Fallback><w:pict><w:txbxContent>' +
      para('Box SSN 222-33-4444') +
      '</w:txbxContent></w:pict></mc:Fallback></mc:AlternateContent></w:r></w:p>';
    const bytes = makeDocx({
      body:
        '<w:tbl><w:tr><w:tc>' +
        para('Card') +
        '</w:tc><w:tc>' +
        para('4111 1111 1111 1111') +
        '</w:tc></w:tr></w:tbl>' +
        box,
      header: para('Owner: jane.smith@example.com'),
      footer: para('Call (303) 555-0100'),
      comments: para('password: Hunter2Hunter2'),
      extra: {
        'word/footnotes.xml': strToU8(
          `${head}<w:footnotes ${W}><w:footnote w:id="1">${para('Footnote SSN 321-54-9876')}</w:footnote></w:footnotes>`,
        ),
      },
    });
    const { out } = await sanitized(bytes);
    const p = parts(out);
    absent(out, [
      '4111 1111',
      'jane.smith',
      '555-0100',
      'Hunter2Hunter2',
      '321-54-9876',
      '222-33-4444',
    ]);
    expect(p['word/document.xml']).toContain('<w:tbl><w:tr><w:tc>');
    expect(visible(p['word/document.xml']!)).toContain('[REDACTED_PAYMENT_CARD]');
    expect(visible(p['word/document.xml']!).match(/Box SSN \[REDACTED_SSN\]/g)).toHaveLength(2);
    expect(visible(p['word/header1.xml']!)).toBe('Owner: [REDACTED_EMAIL]\n');
    expect(visible(p['word/footer1.xml']!)).toBe('Call [REDACTED_PHONE]\n');
    expect(visible(p['word/comments.xml']!)).toBe('password: [REDACTED_PASSWORD]\n');
    expect(visible(p['word/footnotes.xml']!)).toBe('Footnote SSN [REDACTED_SSN]\n');
  });
  it('hyperlinks: display text and the external target are both replaced', async () => {
    const body =
      '<w:p><w:hyperlink r:id="rId9" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><w:r><w:t>alex@example.com</w:t></w:r></w:hyperlink></w:p>';
    const { item, out } = await sanitized(makeDocx({ body, link: 'mailto:alex@example.com' }));
    // One value shown and linked: one finding, not two.
    expect(item.findings).toHaveLength(1);
    const p = parts(out);
    expect(p['word/_rels/document.xml.rels']).toContain('Target="mailto:%5BREDACTED_EMAIL%5D"');
    expect(p['word/_rels/document.xml.rels']).toContain('TargetMode="External"');
    expect(visible(p['word/document.xml']!)).toBe('[REDACTED_EMAIL]\n');
  });
  it('tracked changes: deleted and inserted text, field codes and their authors', async () => {
    const body =
      '<w:p><w:del w:id="1" w:author="Jane Smith" w:date="2026-01-01T00:00:00Z"><w:r><w:delText>Old SSN 444-55-6666 </w:delText></w:r></w:del>' +
      '<w:ins w:id="2" w:author="Jane Smith"><w:r><w:t>New SSN 333-22-1111</w:t></w:r></w:ins></w:p>' +
      '<w:p><w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> HYPERLINK "mailto:ana@example.com" </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t>write to us</w:t></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r></w:p>';
    const { out } = await sanitized(makeDocx({ body }));
    const xml = parts(out)['word/document.xml']!;
    absent(out, ['444-55-6666', '333-22-1111', 'ana@example.com', 'Jane Smith']);
    expect(xml).toContain('<w:delText xml:space="preserve">Old SSN [REDACTED_SSN] </w:delText>');
    expect(xml).toContain('w:author="Author"');
    expect(xml).toContain('HYPERLINK "mailto:[REDACTED_EMAIL]"');
    expect(xml).toContain('<w:t>write to us</w:t>'); // untouched nodes keep their exact bytes
  });
  it('a value present only before a tracked change is still found and replaced', async () => {
    // Final text "SSN 123-45-6789"; before the change it read "SSN 456-78-9012".
    const body =
      '<w:p><w:r><w:t xml:space="preserve">SSN </w:t></w:r><w:del w:id="1" w:author="A"><w:r><w:delText>456-78-9012</w:delText></w:r></w:del><w:ins w:id="2" w:author="A"><w:r><w:t>123-45-6789</w:t></w:r></w:ins></w:p>';
    const { out } = await sanitized(makeDocx({ body }));
    absent(out, ['456-78-9012', '123-45-6789']);
  });
  it('Unicode and XML-special characters survive; escaping stays valid', async () => {
    const body = para('R&D <team> “Q4” — ñandú 😀 SSN 123-45-6789 \'ok\' "fine"');
    const { out } = await sanitized(makeDocx({ body }));
    const xml = parts(out)['word/document.xml']!;
    expect(xml).toContain('R&amp;D &lt;team&gt; “Q4” — ñandú 😀 SSN [REDACTED_SSN] \'ok\' "fine"');
  });
  it('several and overlapping findings: one placeholder per value, merged where they overlap', async () => {
    const body =
      para('SSN 123-45-6789 and 321-54-9876 in one run') +
      para('api_key = BOUNDRY_TEST_TOKEN_0123456789ABCDEF'); // assigned-token and known secret overlap
    const { out } = await sanitized(makeDocx({ body }));
    expect(visible(parts(out)['word/document.xml']!)).toBe(
      'SSN [REDACTED_SSN] and [REDACTED_SSN] in one run\napi_key = [REDACTED_TOKEN]\n',
    );
  });
  it('alt text and other attribute values are rewritten without touching structure', async () => {
    const body =
      para('Logo') +
      '<w:p><w:r><w:drawing><wp:docPr xmlns:wp="x" id="1" name="Picture 1" descr="SSN 123-45-6789"/></w:drawing></w:r></w:p>';
    const xml = parts((await sanitized(makeDocx({ body }))).out)['word/document.xml']!;
    expect(xml).toContain(
      '<wp:docPr xmlns:wp="x" id="1" name="Picture 1" descr="SSN [REDACTED_SSN]"/>',
    );
  });
});

describe('metadata', () => {
  it('author and last-modified-by are removed; sensitive properties are replaced or removed', async () => {
    const bytes = makeDocx({
      body: para('SSN 123-45-6789'),
      extra: {
        'docProps/core.xml': core('Alex Doe', 'Report for ana@example.com'),
        'docProps/app.xml': strToU8(
          `${head}<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Template>Normal.dotm</Template><Company>Acme Corporation</Company><Manager>Pat Lee</Manager></Properties>`,
        ),
        'docProps/custom.xml': custom([
          ['DeployKey', 'sk-proj-QWERTYUIOPASDFGHJKLZXCVB9876'],
          ['Department', 'Finance'],
          [`${MSIP}_Enabled`, 'true'],
        ]),
      },
    });
    const { out } = await sanitized(bytes);
    const p = parts(out);
    expect(p['docProps/core.xml']).not.toMatch(/creator|lastModifiedBy|Alex Doe/);
    expect(p['docProps/core.xml']).toContain('<dc:title>Report for [REDACTED_EMAIL]</dc:title>');
    expect(p['docProps/app.xml']).toContain('<Template>Normal.dotm</Template>');
    expect(p['docProps/app.xml']).not.toMatch(/Company|Manager|Acme|Pat Lee/);
    expect(p['docProps/custom.xml']).not.toContain('DeployKey');
    expect(p['docProps/custom.xml']).toContain('name="Department"');
    expect(p['docProps/custom.xml']).toContain(`name="${MSIP}_Enabled"`);
  });
  it('comment and revision authors are anonymized, the people list too', async () => {
    const bytes = makeDocx({
      body: para('SSN 123-45-6789'),
      extra: {
        'word/comments.xml': strToU8(
          `${head}<w:comments ${W}><w:comment w:id="0" w:author="Jane Smith" w:initials="JS">${para('ok')}</w:comment></w:comments>`,
        ),
        'word/people.xml': strToU8(
          `${head}<w15:people xmlns:w15="http://schemas.microsoft.com/office/word/2012/wordml"><w15:person w15:author="Jane Smith"><w15:presenceInfo w15:providerId="AD" w15:userId="S::jane.smith@example.com::1b2c"/></w15:person></w15:people>`,
        ),
      },
    });
    const { out } = await sanitized(bytes);
    absent(out, ['Jane Smith', 'jane.smith@example.com', '"JS"']);
    expect(parts(out)['word/comments.xml']).toContain('w:author="Author" w:initials="A"');
  });
  it('a sensitive file name gets a safe name; content and metadata are still sanitized', async () => {
    const bytes = makeDocx({
      body: para('Team lunch on Friday.'),
      extra: { 'docProps/core.xml': core('Alex Doe') },
    });
    const { item, copy, out } = await sanitized(bytes, 'SSN 123-45-6789.docx');
    expect(item.findings).toMatchObject([{ type: 'ssn', origin: 'name' }]);
    expect(copy.name).toBe('SSN [REDACTED_SSN].boundry-redacted.docx');
    absent(out, ['Alex Doe']);
    expect(visible(parts(out)['word/document.xml']!)).toBe('Team lunch on Friday.\n');
  });
});

describe('the reported 11 findings: structural identifiers are not secrets', () => {
  const labelled = (extra: [string, string][] = []) =>
    makeDocx({
      body: para('Employee SSN: 123-45-6789') + para('Employee email: alex@example.com'),
      link: 'mailto:alex@example.com',
      extra: {
        'docProps/custom.xml': custom([
          ...[
            'Enabled',
            'SetDate',
            'Method',
            'Name',
            'SiteId',
            'ActionId',
            'ContentBits',
            'Tag',
          ].map((k): [string, string] => [
            `${MSIP}_${k}`,
            k === 'SiteId' ? '72f988bf-86f1-41af-91ab-2d7cd011db47' : 'x',
          ]),
          ...extra,
        ]),
      },
    });
  it('sensitivity-label properties and a linked copy of the email add no findings', async () => {
    const r = await inspectFile(file(labelled(), 'file.docx'), []);
    expect(r.findings.map((f) => `${f.type}/${f.origin}`).sort()).toEqual([
      'email/text',
      'ssn/text',
    ]);
  });
  it('a real secret in a custom property is still found', async () => {
    const r = await inspectFile(
      file(labelled([['Build', 'Xq7Rt2Lp9Vn4Kd8Wm3Zs6Hb1Jc5Fg0Ty']]), 'file.docx'),
      [],
    );
    expect(r.findings.filter((f) => f.type === 'token')).toMatchObject([{ origin: 'hidden' }]);
  });
  it('GUIDs embedded in names are masked; secrets beside them are not', () => {
    expect(assessDemo(`${MSIP}_ContentBits`).findings).toEqual([]);
    expect(
      assessDemo('b73649dc-6fee-4eb8-a128-734c3c842ea8_Xq7Rt2Lp9Vn4Kd8Wm3Zs6Hb1Jc5Fg0Ty').findings,
    ).toMatchObject([{ type: 'token', ruleId: 'possible-token' }]);
  });
  it("Word's legacy drawing copy (o:gfxdata) is decoded and scanned, not flagged as base64", async () => {
    const gfx = (inner: string) =>
      btoa(
        String.fromCharCode(
          ...zipSync({
            'drs/downrev.xml': strToU8(
              `${head}<a:downRevStg xmlns:a="x" shapeCheckSum="MWXqEFOY0Xebli5vl7hJzb==" ver="1">${inner}</a:downRevStg>`,
            ),
          }),
        ),
      );
    const shape = (inner: string) =>
      `<w:p><w:r><w:pict><v:shape xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office" id="s1" o:gfxdata="${gfx(inner)}"/></w:pict></w:r></w:p>`;
    const plain = await inspectFile(file(makeDocx({ body: para('Hi') + shape('') }), 'g.docx'), []);
    expect(plain).toMatchObject({ status: 'clean', scanComplete: true, findings: [] });
    const hidden = await inspectFile(
      file(makeDocx({ body: para('Hi') + shape('<a:t>SSN 123-45-6789</a:t>') }), 'g.docx'),
      [],
    );
    expect(hidden.findings).toMatchObject([{ type: 'ssn', origin: 'hidden' }]);
    const { out } = await sanitized(
      makeDocx({ body: para('Hi') + shape('<a:t>SSN 123-45-6789</a:t>') }),
    );
    expect(parts(out)['word/document.xml']).not.toContain('gfxdata');
    const broken = await inspectFile(
      file(
        makeDocx({
          body: para('Hi') + shape('').replace(/gfxdata="[^"]*"/, 'gfxdata="!!notbase64"'),
        }),
        'g.docx',
      ),
      [],
    );
    expect(broken).toMatchObject({ scanComplete: false });
  });
});

describe('content that cannot be rewritten safely gets no Word copy', () => {
  it.each([
    [
      'media that is not a picture (video)',
      makeDocx({
        body: para('SSN 123-45-6789'),
        extra: { 'word/media/media1.mp4': new Uint8Array([0, 0, 0, 0x18]) },
      }),
      'embedded',
    ],
    ['macros', makeDocx({ body: para('SSN 123-45-6789'), macro: true }), 'macros'],
    [
      'embedded objects',
      makeDocx({
        body: para('SSN 123-45-6789'),
        extra: { 'word/embeddings/oleObject1.bin': new Uint8Array([1]) },
      }),
      'embedded',
    ],
    [
      'a digital signature',
      makeDocx({
        body: para('SSN 123-45-6789'),
        extra: { '_xmlsignatures/sig1.xml': strToU8(`${head}<Signature/>`) },
      }),
      'signed',
    ],
    [
      'inline VML picture data',
      makeDocx({
        body:
          para('SSN 123-45-6789') +
          '<w:p><w:r><w:pict><w:binData w:name="a.png">AAAA</w:binData></w:pict></w:r></w:p>',
      }),
      'images',
    ],
    [
      'a finding inside CDATA',
      makeDocx({ body: '<w:p><w:r><w:t><![CDATA[SSN 123-45-6789]]></w:t></w:r></w:p>' }),
      'unsupported',
    ],
    [
      'malformed XML',
      makeDocx({ body: '<w:p><w:r><w:t>SSN 123-45-6789</w:r></w:p>' }),
      'unsupported',
    ],
    ['not a zip', strToU8('PK not really'), 'unsupported'],
  ])('%s', (_name, bytes, limit) => {
    expect(sanitizeDocx(bytes, [])).toEqual({ limit });
  });
  it('a template or macro-enabled main part is not turned into a .docx', () => {
    const bytes = makeDocx({ body: para('SSN 123-45-6789') });
    const p = unzipSync(bytes);
    p['[Content_Types].xml'] = strToU8(
      strFromU8(p['[Content_Types].xml']!).replace('document.main+xml', 'template.main+xml'),
    );
    expect(sanitizeDocx(zipSync(p), [])).toEqual({ limit: 'unsupported' });
  });
  it('a value the detector does not replace fails the independent package check', () => {
    // The caller knows "Project Falcon" was sensitive (e.g. reported by the inspection); it is
    // still in the document, so the copy is refused rather than delivered.
    const bytes = makeDocx({ body: para('SSN 123-45-6789 for Project Falcon') });
    expect(sanitizeDocx(bytes, [], ['Project Falcon'])).toEqual({ limit: 'unverified' });
  });
  it('a picture is removed from the Word copy (never kept uninspected), and reported', async () => {
    const item = await inspectFile(
      file(makeDocx({ body: para('SSN 123-45-6789'), media: true }), 'm.docx'),
      [],
    );
    expect(item).toMatchObject({ scanComplete: false, reason: 'images' });
    const r = await nativeCopy(item, []);
    if (!('copy' in r)) throw new Error(r.limit);
    expect(r.copy.changes).toContain('pictures_removed');
    const p = parts(new Uint8Array(await r.copy.file.arrayBuffer()));
    expect(Object.keys(p)).not.toContain('word/media/image1.png');
    expect(p['word/document.xml']).not.toContain('w:drawing');
  });
  const withThumbnail = () =>
    makeDocx({
      body: para('SSN 123-45-6789'),
      extra: {
        '[Content_Types].xml': strToU8(
          `${head}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="jpeg" ContentType="image/jpeg"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`,
        ),
        'docProps/thumbnail.jpeg': new Uint8Array([0xff, 0xd8, 0xff]),
        '_rels/.rels': strToU8(
          `${head}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/thumbnail" Target="docProps/thumbnail.jpeg"/></Relationships>`,
        ),
      },
    });
  it('thumbnail end to end: the original stays partly inspected; the copy drops it and verifies complete', async () => {
    const item = await inspectFile(file(withThumbnail(), 'thumb.docx'), []);
    // The original kept a picture nobody inspected: it is never delivered as-is.
    expect(item).toMatchObject({ scanComplete: false, uninspected: ['docProps/thumbnail.jpeg'] });
    const r = await nativeCopy(item, []);
    if (!('copy' in r)) throw new Error(r.limit);
    expect(r.copy.changes).toContain('thumbnail_removed');
    const again = await inspectFile(r.copy.file, []);
    expect(again).toMatchObject({ scanComplete: true, status: 'clean', findings: [] });
    expect(Object.keys(parts(new Uint8Array(await r.copy.file.arrayBuffer())))).not.toContain(
      'docProps/thumbnail.jpeg',
    );
  });
  it('the thumbnail (a picture of page one) is dropped with its references', async () => {
    const built = sanitizeDocx(withThumbnail(), []);
    if (!('bytes' in built)) throw new Error(built.limit);
    const p = parts(built.bytes);
    expect(Object.keys(p)).not.toContain('docProps/thumbnail.jpeg');
    expect(p['_rels/.rels']).not.toContain('thumbnail');
    expect(p['_rels/.rels']).toContain('Target="word/document.xml"');
  });
});

describe('benign documents', () => {
  it('stay byte-identical part by part and fully readable', () => {
    const bytes = makeDocx({
      body:
        para('Project plan') +
        '<w:tbl><w:tr><w:tc>' +
        para('Milestone') +
        '</w:tc><w:tc>' +
        para('Q3') +
        '</w:tc></w:tr></w:tbl>' +
        '<w:sectPr><w:pgSz w:w="12240" w:h="15840"/></w:sectPr>',
      header: para('Team handbook'),
    });
    const built = sanitizeDocx(bytes, []);
    if (!('bytes' in built)) throw new Error(built.limit);
    const before = unzipSync(bytes);
    const after = unzipSync(built.bytes);
    expect(Object.keys(after)).toEqual(Object.keys(before));
    for (const name of Object.keys(before)) expect(after[name]).toEqual(before[name]);
  });
});
