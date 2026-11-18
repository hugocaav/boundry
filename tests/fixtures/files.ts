// Synthetic document builders for tests and the demo. Every value is fictional.
import { strToU8, zipSync, type Zippable } from 'fflate';
import { makeDeck, makeWorkbook } from './office';

const pdfString = (s: string) => `(${s.replace(/[\\()]/g, (c) => `\\${c}`)})`;

export interface PdfOptions {
  pages: string[][]; // lines per page
  image?: 'with-text' | 'only'; // inline image on page 1 (with or without its text)
  annotation?: string;
  attachment?: string; // embedded file contents
  encrypt?: boolean; // standard security handler with an unknown user password
  title?: string;
  info?: Record<string, string>; // extra Info dictionary keys (custom properties)
  outline?: string[]; // bookmark titles
  xmp?: string; // raw XMP packet in the catalog /Metadata stream
  javascript?: string; // document-level OpenAction script
  revisions?: boolean; // append an incremental-update marker (earlier revision kept in the file)
}

/** A minimal, valid PDF 1.4 (Helvetica text, correct xref) built by hand. */
export function makePdf(o: PdfOptions): Uint8Array {
  const objects: string[] = [];
  const add = (body: string) => objects.push(body);
  const catalog = add('');
  const pages = add('');
  const font = add(
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
  );
  const kids: number[] = [];
  o.pages.forEach((lines, i) => {
    let content =
      o.image === 'only' && i === 0
        ? ''
        : `BT /F1 12 Tf 14 TL 72 720 Td ${lines.map((l) => `${pdfString(l)} Tj T*`).join(' ')} ET`;
    if (o.image && i === 0)
      content += '\nq 20 0 0 20 400 700 cm BI /W 1 /H 1 /CS /G /BPC 8 ID \xff EI Q';
    const stream = add(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
    let annots = '';
    if (o.annotation && i === 0)
      annots = ` /Annots [${add(`<< /Type /Annot /Subtype /Text /Rect [72 72 92 92] /Contents ${pdfString(o.annotation)} >>`)} 0 R]`;
    kids.push(
      add(
        `<< /Type /Page /Parent ${pages} 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 ${font} 0 R >> >> /Contents ${stream} 0 R${annots} >>`,
      ),
    );
  });
  objects[pages - 1] =
    `<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(' ')}] /Count ${kids.length} >>`;
  let names = '';
  if (o.attachment !== undefined) {
    const data = add(
      `<< /Type /EmbeddedFile /Length ${o.attachment.length} >>\nstream\n${o.attachment}\nendstream`,
    );
    const spec = add(
      `<< /Type /Filespec /F (notes.txt) /UF (notes.txt) /EF << /F ${data} 0 R >> >>`,
    );
    names = ` /Names << /EmbeddedFiles << /Names [(notes.txt) ${spec} 0 R] >> >>`;
  }
  let extras = '';
  if (o.outline?.length) {
    const root = add('');
    const items = o.outline.map((t) =>
      add(`<< /Title ${pdfString(t)} /Parent ${root} 0 R /Dest [${kids[0]} 0 R /Fit] >>`),
    );
    items.forEach((id, i) => {
      const links = `${i ? ` /Prev ${items[i - 1]} 0 R` : ''}${i < items.length - 1 ? ` /Next ${items[i + 1]} 0 R` : ''}`;
      objects[id - 1] = objects[id - 1]!.replace(' >>', `${links} >>`);
    });
    objects[root - 1] =
      `<< /Type /Outlines /First ${items[0]} 0 R /Last ${items.at(-1)} 0 R /Count ${items.length} >>`;
    extras += ` /Outlines ${root} 0 R`;
  }
  if (o.xmp)
    extras += ` /Metadata ${add(`<< /Type /Metadata /Subtype /XML /Length ${o.xmp.length} >>
stream
${o.xmp}
endstream`)} 0 R`;
  if (o.javascript) extras += ` /OpenAction << /S /JavaScript /JS ${pdfString(o.javascript)} >>`;
  objects[catalog - 1] = `<< /Type /Catalog /Pages ${pages} 0 R${names}${extras} >>`;
  const infoEntries = { ...(o.title ? { Title: o.title } : {}), ...o.info };
  const info = Object.keys(infoEntries).length
    ? add(
        `<< ${Object.entries(infoEntries)
          .map(([k, v]) => `/${k} ${pdfString(v)}`)
          .join(' ')} >>`,
      )
    : 0;
  const encrypt = o.encrypt
    ? add(
        `<< /Filter /Standard /V 1 /R 2 /O <${'ab'.repeat(32)}> /U <${'cd'.repeat(32)}> /P -44 >>`,
      )
    : 0;
  let out = '%PDF-1.4\n%\xe2\xe3\xcf\xd3\n';
  const offsets = objects.map((body, i) => {
    const at = out.length;
    out += `${i + 1} 0 obj\n${body}\nendobj\n`;
    return at;
  });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((at) => `${String(at).padStart(10, '0')} 00000 n \n`).join('')}`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root ${catalog} 0 R${info ? ` /Info ${info} 0 R` : ''}${
    encrypt ? ` /Encrypt ${encrypt} 0 R /ID [<${'01'.repeat(16)}> <${'01'.repeat(16)}>]` : ''
  } >>\nstartxref\n${xref}\n%%EOF\n`;
  if (o.revisions) out += '% earlier revision follows an update\n%%EOF\n';
  return Uint8Array.from(out, (c) => c.charCodeAt(0) & 0xff);
}

export const xml = (s: string) =>
  s.replace(/[<>&"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' })[c]!);
/** A Word paragraph; each argument becomes its own run (so values can be split across runs). */
export const para = (...runs: string[]) =>
  `<w:p>${runs.map((r) => `<w:r><w:t xml:space="preserve">${xml(r)}</w:t></w:r>`).join('')}</w:p>`;
const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
const head = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';

export interface DocxOptions {
  body: string; // inner XML of <w:body>
  header?: string;
  footer?: string;
  comments?: string;
  title?: string;
  media?: boolean; // an inline picture (word/media/image1.png) after the body
  macro?: boolean;
  link?: string;
  extra?: Zippable;
}

// A real 1x1 PNG.
export const PNG = Uint8Array.from(
  atob(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  ),
  (c) => c.charCodeAt(0),
);
const NS_R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
/** A Word picture as Word writes it (w:drawing > wp:inline > pic:pic); `blip` is the a:blip. */
export const docxPicture = (blip = `<a:blip r:embed="rIdImg"/>`) =>
  `<w:r><w:drawing><wp:inline xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"><wp:extent cx="9525" cy="9525"/><wp:docPr id="1" name="Picture 1" descr="Badge photo"/><a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:nvPicPr><pic:cNvPr id="0" name="image1.png"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill xmlns:r="${NS_R}">${blip}<a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="9525" cy="9525"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`;

export function makeDocx(o: DocxOptions): Uint8Array {
  const files: Zippable = {
    '[Content_Types].xml': strToU8(
      `${head}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${o.media ? '<Default Extension="png" ContentType="image/png"/>' : ''}<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`,
    ),
    '_rels/.rels': strToU8(
      `${head}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`,
    ),
    'word/document.xml': strToU8(
      `${head}<w:document ${W}><w:body>${o.body}${o.media ? `<w:p>${docxPicture()}</w:p>` : ''}</w:body></w:document>`,
    ),
    'word/_rels/document.xml.rels': strToU8(
      `${head}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${
        o.link
          ? `<Relationship Id="rId9" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="${xml(o.link)}" TargetMode="External"/>`
          : ''
      }${o.media ? `<Relationship Id="rIdImg" Type="${NS_R}/image" Target="media/image1.png"/>` : ''}</Relationships>`,
    ),
  };
  if (o.header) files['word/header1.xml'] = strToU8(`${head}<w:hdr ${W}>${o.header}</w:hdr>`);
  if (o.footer) files['word/footer1.xml'] = strToU8(`${head}<w:ftr ${W}>${o.footer}</w:ftr>`);
  if (o.comments)
    files['word/comments.xml'] = strToU8(
      `${head}<w:comments ${W}><w:comment w:id="0">${o.comments}</w:comment></w:comments>`,
    );
  if (o.title)
    files['docProps/core.xml'] = strToU8(
      `${head}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>${xml(o.title)}</dc:title><dc:creator>Boundry demo</dc:creator></cp:coreProperties>`,
    );
  if (o.media) files['word/media/image1.png'] = PNG;
  if (o.macro) files['word/vbaProject.bin'] = new Uint8Array([0xd0, 0xcf, 0x11, 0xe0]);
  return zipSync({ ...files, ...o.extra });
}

/** Excel workbook with one sheet; strings go through sharedStrings.xml, numbers stay numeric. */
export const makeXlsx = (rows: (string | number)[][]): Uint8Array =>
  makeWorkbook({ sheets: [{ name: 'Customers', rows }] });

/** PowerPoint deck: slide texts plus optional speaker notes for slide 1. */
export const makePptx = (slides: string[][], notes?: string): Uint8Array =>
  makeDeck({
    slides: slides.map((lines, i) => ({ shapes: [lines], notes: i ? undefined : notes })),
  });

/** The synthetic content used in the security demo and exfiltration tests. */
export const DEMO_LINES = [
  'Customer report - Q4 (synthetic data)',
  'Customer: Jane Smith',
  'Email: jane.smith@example.com',
  'SSN: 123-45-6789',
  'Test Credential: BOUNDRY_TEST_TOKEN_DEMO123456',
  'Summary: renewal expected in January.',
];
export const DEMO_SECRETS = [
  '123-45-6789',
  'jane.smith@example.com',
  'BOUNDRY_TEST_TOKEN_DEMO123456',
];
