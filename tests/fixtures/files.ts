// Synthetic document builders for tests and the demo. Every value is fictional.
import { strToU8, zipSync, type Zippable } from 'fflate';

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
  media?: boolean;
  macro?: boolean;
  link?: string;
  extra?: Zippable;
}

export function makeDocx(o: DocxOptions): Uint8Array {
  const files: Zippable = {
    '[Content_Types].xml': strToU8(
      `${head}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`,
    ),
    '_rels/.rels': strToU8(
      `${head}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`,
    ),
    'word/document.xml': strToU8(`${head}<w:document ${W}><w:body>${o.body}</w:body></w:document>`),
    'word/_rels/document.xml.rels': strToU8(
      `${head}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${
        o.link
          ? `<Relationship Id="rId9" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="${xml(o.link)}" TargetMode="External"/>`
          : ''
      }</Relationships>`,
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
  if (o.media)
    files['word/media/image1.png'] = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0]);
  if (o.macro) files['word/vbaProject.bin'] = new Uint8Array([0xd0, 0xcf, 0x11, 0xe0]);
  return zipSync({ ...files, ...o.extra });
}

/** Excel workbook with one sheet; strings go through sharedStrings.xml, numbers stay numeric. */
export function makeXlsx(rows: (string | number)[][]): Uint8Array {
  const shared: string[] = [];
  const cells = rows
    .map(
      (row, r) =>
        `<row r="${r + 1}">${row
          .map((v, c) => {
            const ref = `${String.fromCharCode(65 + c)}${r + 1}`;
            if (typeof v === 'number') return `<c r="${ref}"><v>${v}</v></c>`;
            shared.push(v);
            return `<c r="${ref}" t="s"><v>${shared.length - 1}</v></c>`;
          })
          .join('')}</row>`,
    )
    .join('');
  return zipSync({
    '[Content_Types].xml': strToU8(
      `${head}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>`,
    ),
    'xl/workbook.xml': strToU8(
      `${head}<workbook><sheets><sheet name="Customers" sheetId="1"/></sheets></workbook>`,
    ),
    'xl/sharedStrings.xml': strToU8(
      `${head}<sst>${shared.map((s) => `<si><t xml:space="preserve">${xml(s)}</t></si>`).join('')}</sst>`,
    ),
    'xl/worksheets/sheet1.xml': strToU8(
      `${head}<worksheet><sheetData>${cells}</sheetData></worksheet>`,
    ),
  });
}

/** PowerPoint deck: slide texts plus optional speaker notes for slide 1. */
export function makePptx(slides: string[][], notes?: string): Uint8Array {
  const A = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"';
  const shape = (lines: string[]) =>
    lines.map((l) => `<a:p><a:r><a:t>${xml(l)}</a:t></a:r></a:p>`).join('');
  const files: Zippable = {
    '[Content_Types].xml': strToU8(
      `${head}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>`,
    ),
    'ppt/presentation.xml': strToU8(`${head}<p:presentation xmlns:p="p"/>`),
  };
  slides.forEach((lines, i) => {
    files[`ppt/slides/slide${i + 1}.xml`] = strToU8(
      `${head}<p:sld ${A}><p:txBody>${shape(lines)}</p:txBody></p:sld>`,
    );
  });
  if (notes)
    files['ppt/notesSlides/notesSlide1.xml'] = strToU8(
      `${head}<p:notes ${A}>${shape([notes])}</p:notes>`,
    );
  return zipSync(files);
}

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
