import { describe, expect, it } from 'vitest';
import { strToU8, zipSync } from 'fflate';
import { inspectFile } from '../../src/files/inspect';
import { decodeXmlPart } from '../../src/files/ooxml';
import { PackageError, readPackage } from '../../src/files/opc';
import { parseXml, XmlError } from '../../src/files/xml';
import { listZip, readZip, ZipError } from '../../src/files/zip';
import { makeDocx, para } from '../fixtures/files';

const file = (bytes: Uint8Array, name: string) =>
  new File([bytes as Uint8Array<ArrayBuffer>], name);
const find = (b: Uint8Array, sig: number, from = 0) => {
  for (let i = from; i < b.length - 4; i++)
    if ((b[i]! | (b[i + 1]! << 8) | (b[i + 2]! << 16) | (b[i + 3]! << 24)) >>> 0 === sig) return i;
  return -1;
};
const put32 = (b: Uint8Array, at: number, v: number) => {
  b[at] = v & 0xff;
  b[at + 1] = (v >> 8) & 0xff;
  b[at + 2] = (v >> 16) & 0xff;
  b[at + 3] = (v >>> 24) & 0xff;
};
const zipError = (fn: () => unknown) => {
  try {
    fn();
  } catch (e) {
    return e instanceof ZipError ? e.reason : 'other';
  }
  return 'none';
};
const CD = 0x02014b50;
const LOCAL = 0x04034b50;

describe('strict ZIP reading (actual sizes, not declarations)', () => {
  const sample = () => zipSync({ 'a.xml': strToU8('<a>' + 'x'.repeat(5000) + '</a>') });
  it('reads a normal archive', () => {
    expect(new TextDecoder().decode(readZip(sample()).get('a.xml')!)).toMatch(/^<a>x+<\/a>$/);
  });
  it('an entry that inflates past its declared size is rejected while inflating', () => {
    const z = sample();
    put32(z, find(z, CD) + 24, 100); // the directory claims 100 bytes
    expect(zipError(() => readZip(z))).toBe('too_large');
  });
  it('an entry that inflates to less than declared, or to another CRC, is rejected', () => {
    const short = sample();
    put32(short, find(short, CD) + 24, 9000);
    expect(zipError(() => readZip(short))).toBe('malformed');
    const crc = sample();
    put32(crc, find(crc, CD) + 16, 12345);
    expect(zipError(() => readZip(crc))).toBe('malformed');
  });
  it('local and central names must agree; names may not repeat in any case', () => {
    const z = sample();
    z[find(z, LOCAL) + 30] = 'b'.charCodeAt(0);
    expect(zipError(() => listZip(z))).toBe('malformed');
    const dup = zipSync({ 'A.xml': strToU8('<a/>'), 'a.xml': strToU8('<b/>') });
    expect(zipError(() => listZip(dup))).toBe('malformed');
  });
  it('encrypted entries and traversal names are rejected', () => {
    const z = sample();
    z[find(z, CD) + 8] = 1;
    expect(zipError(() => listZip(z))).toBe('encrypted');
    expect(zipError(() => listZip(zipSync({ '../x.xml': strToU8('<a/>') })))).toBe('malformed');
  });
  it('the inspector uses the same reader: a lying size makes the file unscannable', async () => {
    const z = makeDocx({ body: para('x'.repeat(4000)) });
    const at = (() => {
      for (let i = find(z, CD); i >= 0; i = find(z, CD, i + 4)) {
        const n = z[i + 28]! | (z[i + 29]! << 8);
        if (new TextDecoder().decode(z.subarray(i + 46, i + 46 + n)) === 'word/document.xml')
          return i;
      }
      return -1;
    })();
    put32(z, at + 24, 50);
    expect(await inspectFile(file(z, 'lie.docx'), [])).toMatchObject({
      status: 'unscannable',
      reason: 'too_large',
    });
  });
});

describe('XML well-formedness', () => {
  it.each([
    ['undeclared prefix', '<w:a/>'],
    ['duplicate attribute', '<a x="1" x="2"/>'],
    ['DOCTYPE', '<!DOCTYPE a [<!ENTITY e "x">]><a>&e;</a>'],
    ['unknown entity', '<a>&nbsp;</a>'],
    ['two roots', '<a/><b/>'],
    ['unbalanced', '<a><b></a></b>'],
    ['illegal character', '<a>\u0001</a>'],
    ['text outside root', 'x<a/>'],
    ['attribute without quotes', '<a x=1/>'],
    ['"--" in a comment', '<a><!-- a -- b --></a>'],
  ])('%s is rejected', (_n, xml) => expect(() => parseXml(xml)).toThrow(XmlError));
  it('a namespaced, escaped, commented document is accepted', () => {
    expect(
      parseXml(
        '<?xml version="1.0"?><w:d xmlns:w="u"><!-- ok --><w:t xml:space="preserve">a &amp; &#x41; &lt;</w:t><b xmlns:x="v" x:y="1"/></w:d>',
      ).length,
    ).toBeGreaterThan(3);
  });
  it('an explicit UTF-16 byte order must match the bytes', () => {
    const le = (s: string) =>
      new Uint8Array([0xff, 0xfe, ...[...s].flatMap((c) => [c.charCodeAt(0), 0])]);
    expect(decodeXmlPart(le('<?xml version="1.0" encoding="UTF-16LE"?><a/>'))).not.toBeNull();
    expect(decodeXmlPart(le('<?xml version="1.0" encoding="UTF-16BE"?><a/>'))).toBeNull();
  });
  it('an ill-formed part leaves the inspection partial (its text is still scanned)', async () => {
    const r = await inspectFile(
      file(makeDocx({ body: '<w:p><w:r><w:t>SSN 123-45-6789</w:r></w:p>' }), 'bad.docx'),
      [],
    );
    expect(r).toMatchObject({ status: 'blocked', scanComplete: false, reason: 'unreadable' });
  });
});

describe('package (OPC) consistency', () => {
  const types = (extra = '') =>
    strToU8(
      `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${extra}</Types>`,
    );
  const rels = (target: string, id = 'rId1', more = '') =>
    strToU8(
      `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="${id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="${target}"/>${more}</Relationships>`,
    );
  const ok = {
    '[Content_Types].xml': types(),
    '_rels/.rels': rels('word/document.xml'),
    'word/document.xml': strToU8('<d/>'),
  };
  const rejects = (z: Record<string, Uint8Array>) =>
    expect(() => readPackage(zipSync(z))).toThrow(PackageError);
  it('a consistent package reads', () => expect(readPackage(zipSync(ok)).order).toHaveLength(3));
  it('a part without a content type is rejected', () =>
    rejects({ ...ok, 'word/x.bin': new Uint8Array([1]) }));
  it('an override for a missing part is rejected', () =>
    rejects({
      ...ok,
      '[Content_Types].xml': types('<Override PartName="/word/gone.xml" ContentType="x"/>'),
    }));
  it('a relationship to a missing internal part is rejected', () =>
    rejects({ ...ok, '_rels/.rels': rels('word/gone.xml') }));
  it('duplicate relationship ids are rejected', () =>
    rejects({
      ...ok,
      '_rels/.rels': rels(
        'word/document.xml',
        'rId1',
        '<Relationship Id="rId1" Type="t" Target="word/document.xml"/>',
      ),
    }));
  it('a relationship escaping the package is rejected', () =>
    rejects({ ...ok, '_rels/.rels': rels('../../x.xml') }));
});
