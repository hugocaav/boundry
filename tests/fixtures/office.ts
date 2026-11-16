// Structurally valid synthetic Excel and PowerPoint packages for tests (content types,
// relationships and namespaces as Office writes them). Every value is fictional.
import { strToU8, zipSync, type Zippable } from 'fflate';

export const xml = (s: string) =>
  s.replace(/[<>&"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' })[c]!);
const head = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const PKG = 'http://schemas.openxmlformats.org/package/2006/relationships';
const rel = (id: string, type: string, target: string, external = false) =>
  `<Relationship Id="${id}" Type="${R}/${type}" Target="${xml(target)}"${external ? ' TargetMode="External"' : ''}/>`;
const rels = (list: string[]) =>
  strToU8(`${head}<Relationships xmlns="${PKG}">${list.join('')}</Relationships>`);
// A real 1x1 PNG, so Office opens the originals that tests compare copies against.
const PNG = Uint8Array.from(
  atob(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  ),
  (c) => c.charCodeAt(0),
);
const core = (author: string) =>
  strToU8(
    `${head}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>Synthetic</dc:title><dc:creator>${xml(author)}</dc:creator><cp:lastModifiedBy>${xml(author)}</cp:lastModifiedBy></cp:coreProperties>`,
  );

// ---------------------------------------------------------------- Excel

export type Cell =
  | string // shared string
  | number
  | null
  | { inline: string }
  | { rich: string[] } // shared string split into runs (bold, italic, …)
  | { f: string; v?: string | number; shared?: { si: number; ref?: string } };
export interface SheetSpec {
  name: string;
  state?: 'hidden' | 'veryHidden';
  rows: Cell[][];
  comments?: { ref: string; text: string }[];
  links?: { ref: string; target: string }[];
  header?: string;
  picture?: boolean;
  chartCache?: string; // a chart whose cached category holds this text
}
export interface WorkbookSpec {
  sheets: SheetSpec[];
  names?: Record<string, string>;
  externalLink?: boolean;
  calcChain?: boolean;
  printerSettings?: boolean;
  author?: string;
  macro?: boolean;
}
const col = (c: number) => String.fromCharCode(65 + c);
const MAIN_NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const CT = 'application/vnd.openxmlformats-officedocument';

export function makeWorkbook(o: WorkbookSpec): Uint8Array {
  const files: Zippable = {};
  const shared: string[] = [];
  const share = (si: string) => (shared.push(si), shared.length - 1);
  const overrides: string[] = [
    `<Override PartName="/xl/workbook.xml" ContentType="${o.macro ? 'application/vnd.ms-excel.sheet.macroEnabled.main+xml' : `${CT}.spreadsheetml.sheet.main+xml`}"/>`,
    `<Override PartName="/xl/styles.xml" ContentType="${CT}.spreadsheetml.styles+xml"/>`,
    `<Override PartName="/xl/sharedStrings.xml" ContentType="${CT}.spreadsheetml.sharedStrings+xml"/>`,
    `<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>`,
  ];
  const bookRels = [
    rel('rIdStyles', 'styles', 'styles.xml'),
    rel('rIdStrings', 'sharedStrings', 'sharedStrings.xml'),
  ];
  const sheetEls: string[] = [];
  const formulaCells: string[] = []; // calcChain entries: Excel rejects a chain naming a non-formula cell
  o.sheets.forEach((s, k) => {
    const n = k + 1;
    const sheetRels: string[] = [];
    const cells = s.rows
      .map(
        (row, r) =>
          `<row r="${r + 1}">${row
            .map((v, c) => {
              const ref = `${col(c)}${r + 1}`;
              if (v === null) return '';
              if (typeof v === 'number') return `<c r="${ref}"><v>${v}</v></c>`;
              if (typeof v === 'string')
                return `<c r="${ref}" t="s"><v>${share(`<t xml:space="preserve">${xml(v)}</t>`)}</v></c>`;
              if ('inline' in v)
                return `<c r="${ref}" t="inlineStr"><is><t>${xml(v.inline)}</t></is></c>`;
              if ('rich' in v)
                return `<c r="${ref}" t="s"><v>${share(
                  v.rich
                    .map(
                      (t, i) =>
                        `<r>${i ? `<rPr><${i % 2 ? 'b' : 'i'}/></rPr>` : ''}<t xml:space="preserve">${xml(t)}</t></r>`,
                    )
                    .join(''),
                )}</v></c>`;
              formulaCells.push(`<c r="${ref}" i="${n}"/>`);
              const fAttrs = v.shared
                ? ` t="shared" si="${v.shared.si}"${v.shared.ref ? ` ref="${v.shared.ref}"` : ''}`
                : '';
              const f = v.shared && !v.shared.ref ? `<f${fAttrs}/>` : `<f${fAttrs}>${xml(v.f)}</f>`;
              return typeof v.v === 'string'
                ? `<c r="${ref}" t="str">${f}<v>${xml(v.v)}</v></c>`
                : `<c r="${ref}">${f}${v.v === undefined ? '' : `<v>${v.v}</v>`}</c>`;
            })
            .join('')}</row>`,
      )
      .join('');
    let tail = '';
    if (s.links?.length) {
      tail += `<hyperlinks>${s.links
        .map((l, i) => {
          sheetRels.push(rel(`rIdLink${i}`, 'hyperlink', l.target, true));
          return `<hyperlink ref="${l.ref}" r:id="rIdLink${i}"/>`;
        })
        .join('')}</hyperlinks>`;
    }
    tail +=
      '<pageMargins left="0.7" right="0.7" top="0.75" bottom="0.75" header="0.3" footer="0.3"/>';
    if (o.printerSettings && k === 0) {
      files[`xl/printerSettings/printerSettings${n}.bin`] = new Uint8Array([1, 2, 3, 4]);
      sheetRels.push(
        rel('rIdPrint', 'printerSettings', `../printerSettings/printerSettings${n}.bin`),
      );
      tail += '<pageSetup orientation="portrait" r:id="rIdPrint"/>';
    }
    if (s.header) tail += `<headerFooter><oddHeader>${xml(s.header)}</oddHeader></headerFooter>`;
    if (s.picture || s.chartCache !== undefined) {
      const anchors: string[] = [];
      const drawingRels: string[] = [];
      const anchor = (inner: string) =>
        `<xdr:twoCellAnchor><xdr:from><xdr:col>4</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>1</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from><xdr:to><xdr:col>7</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>8</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:to>${inner}<xdr:clientData/></xdr:twoCellAnchor>`;
      if (s.picture) {
        files[`xl/media/image${n}.png`] = PNG;
        drawingRels.push(rel('rIdImg', 'image', `../media/image${n}.png`));
        anchors.push(
          anchor(
            `<xdr:pic><xdr:nvPicPr><xdr:cNvPr id="2" name="Logo" descr="Company logo"/><xdr:cNvPicPr/></xdr:nvPicPr><xdr:blipFill><a:blip r:embed="rIdImg"/><a:stretch><a:fillRect/></a:stretch></xdr:blipFill><xdr:spPr><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></xdr:spPr></xdr:pic>`,
          ),
        );
      }
      if (s.chartCache !== undefined) {
        files[`xl/charts/chart${n}.xml`] = strToU8(
          `${head}<c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="${R}"><c:chart><c:title><c:tx><c:rich><a:bodyPr/><a:p><a:r><a:t>Totals</a:t></a:r></a:p></c:rich></c:tx></c:title><c:plotArea><c:layout/><c:barChart><c:barDir val="col"/><c:grouping val="clustered"/><c:ser><c:idx val="0"/><c:order val="0"/><c:cat><c:strRef><c:f>'${xml(s.name)}'!$A$1</c:f><c:strCache><c:ptCount val="1"/><c:pt idx="0"><c:v>${xml(s.chartCache)}</c:v></c:pt></c:strCache></c:strRef></c:cat><c:val><c:numRef><c:f>'${xml(s.name)}'!$B$1</c:f><c:numCache><c:formatCode>General</c:formatCode><c:ptCount val="1"/><c:pt idx="0"><c:v>5</c:v></c:pt></c:numCache></c:numRef></c:val></c:ser><c:axId val="1"/><c:axId val="2"/></c:barChart><c:catAx><c:axId val="1"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="b"/><c:crossAx val="2"/></c:catAx><c:valAx><c:axId val="2"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="l"/><c:crossAx val="1"/></c:valAx></c:plotArea></c:chart></c:chartSpace>`,
        );
        overrides.push(
          `<Override PartName="/xl/charts/chart${n}.xml" ContentType="${CT}.drawingml.chart+xml"/>`,
        );
        drawingRels.push(rel('rIdChart', 'chart', `../charts/chart${n}.xml`));
        anchors.push(
          anchor(
            `<xdr:graphicFrame macro=""><xdr:nvGraphicFramePr><xdr:cNvPr id="3" name="Chart 1"/><xdr:cNvGraphicFramePr/></xdr:nvGraphicFramePr><xdr:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/></xdr:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" r:id="rIdChart"/></a:graphicData></a:graphic></xdr:graphicFrame>`,
          ),
        );
      }
      files[`xl/drawings/drawing${n}.xml`] = strToU8(
        `${head}<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="${R}">${anchors.join('')}</xdr:wsDr>`,
      );
      files[`xl/drawings/_rels/drawing${n}.xml.rels`] = rels(drawingRels);
      overrides.push(
        `<Override PartName="/xl/drawings/drawing${n}.xml" ContentType="${CT}.drawing+xml"/>`,
      );
      sheetRels.push(rel('rIdDrawing', 'drawing', `../drawings/drawing${n}.xml`));
      tail += '<drawing r:id="rIdDrawing"/>';
    }
    if (s.comments?.length) {
      files[`xl/comments${n}.xml`] = strToU8(
        `${head}<comments xmlns="${MAIN_NS}"><authors><author>${xml(o.author ?? 'Jane Smith')}</author></authors><commentList>${s.comments
          .map(
            (c) =>
              `<comment ref="${c.ref}" authorId="0"><text><r><t>${xml(c.text)}</t></r></text></comment>`,
          )
          .join('')}</commentList></comments>`,
      );
      files[`xl/drawings/vmlDrawing${n}.vml`] = strToU8(
        `<xml xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel">${s.comments
          .map(
            (c, i) =>
              `<v:shape id="_x0000_s${1025 + i}" type="#_x0000_t202" style="visibility:hidden"><v:textbox><div style="text-align:left"></div></v:textbox><x:ClientData ObjectType="Note"><x:Row>${Number(c.ref.slice(1)) - 1}</x:Row><x:Column>${c.ref.charCodeAt(0) - 65}</x:Column></x:ClientData></v:shape>`,
          )
          .join('')}</xml>`,
      );
      overrides.push(
        `<Override PartName="/xl/comments${n}.xml" ContentType="${CT}.spreadsheetml.comments+xml"/>`,
      );
      sheetRels.push(
        rel('rIdComments', 'comments', `../comments${n}.xml`),
        rel('rIdVml', 'vmlDrawing', `../drawings/vmlDrawing${n}.vml`),
      );
      tail += '<legacyDrawing r:id="rIdVml"/>';
    }
    files[`xl/worksheets/sheet${n}.xml`] = strToU8(
      `${head}<worksheet xmlns="${MAIN_NS}" xmlns:r="${R}"><sheetData>${cells}</sheetData>${tail}</worksheet>`,
    );
    if (sheetRels.length) files[`xl/worksheets/_rels/sheet${n}.xml.rels`] = rels(sheetRels);
    overrides.push(
      `<Override PartName="/xl/worksheets/sheet${n}.xml" ContentType="${CT}.spreadsheetml.worksheet+xml"/>`,
    );
    bookRels.push(rel(`rIdSheet${n}`, 'worksheet', `worksheets/sheet${n}.xml`));
    sheetEls.push(
      `<sheet name="${xml(s.name)}" sheetId="${n}"${s.state ? ` state="${s.state}"` : ''} r:id="rIdSheet${n}"/>`,
    );
  });
  let extra = '';
  if (o.externalLink) {
    files['xl/externalLinks/externalLink1.xml'] = strToU8(
      `${head}<externalLink xmlns="${MAIN_NS}"><externalBook xmlns:r="${R}" r:id="rId1"><sheetDataSet><sheetData sheetId="0"><row r="1"><cell r="A1" t="str"><v>ana@example.com</v></cell></row></sheetData></sheetDataSet></externalBook></externalLink>`,
    );
    files['xl/externalLinks/_rels/externalLink1.xml.rels'] = rels([
      rel('rId1', 'externalLinkPath', 'other.xlsx', true),
    ]);
    overrides.push(
      `<Override PartName="/xl/externalLinks/externalLink1.xml" ContentType="${CT}.spreadsheetml.externalLink+xml"/>`,
    );
    bookRels.push(rel('rIdExt', 'externalLink', 'externalLinks/externalLink1.xml'));
    extra += '<externalReferences><externalReference r:id="rIdExt"/></externalReferences>';
  }
  if (o.names)
    extra += `<definedNames>${Object.entries(o.names)
      .map(([n, v]) => `<definedName name="${xml(n)}">${xml(v)}</definedName>`)
      .join('')}</definedNames>`;
  if (o.calcChain && formulaCells.length) {
    files['xl/calcChain.xml'] = strToU8(
      `${head}<calcChain xmlns="${MAIN_NS}">${formulaCells.join('')}</calcChain>`,
    );
    overrides.push(
      `<Override PartName="/xl/calcChain.xml" ContentType="${CT}.spreadsheetml.calcChain+xml"/>`,
    );
    bookRels.push(rel('rIdCalc', 'calcChain', 'calcChain.xml'));
  }
  if (o.macro) {
    files['xl/vbaProject.bin'] = new Uint8Array([0xd0, 0xcf, 0x11, 0xe0]);
    bookRels.push(
      rel('rIdVba', 'vbaProject', 'vbaProject.bin').replace(
        `${R}/vbaProject`,
        'http://schemas.microsoft.com/office/2006/relationships/vbaProject',
      ),
    );
  }
  files['xl/workbook.xml'] = strToU8(
    `${head}<workbook xmlns="${MAIN_NS}" xmlns:r="${R}"><workbookPr/><bookViews><workbookView/></bookViews><sheets>${sheetEls.join('')}</sheets>${extra}<calcPr calcId="191029"/></workbook>`,
  );
  files['xl/_rels/workbook.xml.rels'] = rels(bookRels);
  files['xl/styles.xml'] = strToU8(
    `${head}<styleSheet xmlns="${MAIN_NS}"><fonts count="1"><font><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/></cellXfs></styleSheet>`,
  );
  files['xl/sharedStrings.xml'] = strToU8(
    `${head}<sst xmlns="${MAIN_NS}" count="${shared.length}" uniqueCount="${shared.length}">${shared.map((s) => `<si>${s}</si>`).join('')}</sst>`,
  );
  files['docProps/core.xml'] = core(o.author ?? 'Jane Smith');
  files['_rels/.rels'] = rels([
    rel('rId1', 'officeDocument', 'xl/workbook.xml'),
    `<Relationship Id="rId2" Type="${PKG}/metadata/core-properties" Target="docProps/core.xml"/>`,
  ]);
  files['[Content_Types].xml'] = strToU8(
    `${head}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Default Extension="bin" ContentType="${CT}.spreadsheetml.printerSettings"/><Default Extension="vml" ContentType="${CT}.vmlDrawing"/>${overrides.join('')}</Types>`,
  );
  // [Content_Types].xml first, as Office writes it.
  const ordered: Zippable = { '[Content_Types].xml': files['[Content_Types].xml']! };
  for (const [k, v] of Object.entries(files)) if (k !== '[Content_Types].xml') ordered[k] = v;
  return zipSync(ordered);
}

// ---------------------------------------------------------------- PowerPoint

export interface SlideSpec {
  shapes: string[][]; // text boxes, one paragraph per line
  runs?: string[]; // one paragraph whose value is split across runs
  table?: string[][];
  notes?: string;
  hidden?: boolean;
  picture?: boolean;
  link?: { text: string; target: string };
  alt?: string;
  chartCache?: string; // chart with an embedded workbook and this cached category
  comment?: string;
}
export interface DeckSpec {
  slides: SlideSpec[];
  masterText?: string;
  layoutText?: string;
  author?: string;
  backgroundPicture?: boolean;
  video?: boolean;
  macro?: boolean;
}
const P = 'http://schemas.openxmlformats.org/presentationml/2006/main';
const A = 'http://schemas.openxmlformats.org/drawingml/2006/main';
const ns = `xmlns:a="${A}" xmlns:r="${R}" xmlns:p="${P}"`;
const sp = (id: number, paragraphs: string, name = `TextBox ${id}`, descr?: string) =>
  `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${xml(name)}"${descr ? ` descr="${xml(descr)}"` : ''}/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="${457200 + id * 10000}" y="${457200 * (id % 8)}"/><a:ext cx="6000000" cy="500000"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr><p:txBody><a:bodyPr wrap="square"/><a:lstStyle/>${paragraphs}</p:txBody></p:sp>`;
const para = (line: string) => `<a:p><a:r><a:rPr lang="en-US"/><a:t>${xml(line)}</a:t></a:r></a:p>`;
const tree = (inner: string) =>
  `<p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>${inner}</p:spTree></p:cSld>`;

export function makeDeck(o: DeckSpec): Uint8Array {
  const files: Zippable = {};
  const overrides: string[] = [
    `<Override PartName="/ppt/presentation.xml" ContentType="${o.macro ? 'application/vnd.ms-powerpoint.presentation.macroEnabled.main+xml' : `${CT}.presentationml.presentation.main+xml`}"/>`,
    `<Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="${CT}.presentationml.slideMaster+xml"/>`,
    `<Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="${CT}.presentationml.slideLayout+xml"/>`,
    `<Override PartName="/ppt/theme/theme1.xml" ContentType="${CT}.theme+xml"/>`,
    `<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>`,
  ];
  const presRels = [
    rel('rIdMaster', 'slideMaster', 'slideMasters/slideMaster1.xml'),
    rel('rIdTheme', 'theme', 'theme/theme1.xml'),
  ];
  files['ppt/theme/theme1.xml'] = strToU8(
    `${head}<a:theme xmlns:a="${A}" name="Office"><a:themeElements><a:clrScheme name="Office"><a:dk1><a:srgbClr val="000000"/></a:dk1><a:lt1><a:srgbClr val="FFFFFF"/></a:lt1><a:dk2><a:srgbClr val="1F497D"/></a:dk2><a:lt2><a:srgbClr val="EEECE1"/></a:lt2><a:accent1><a:srgbClr val="4F81BD"/></a:accent1><a:accent2><a:srgbClr val="C0504D"/></a:accent2><a:accent3><a:srgbClr val="9BBB59"/></a:accent3><a:accent4><a:srgbClr val="8064A2"/></a:accent4><a:accent5><a:srgbClr val="4BACC6"/></a:accent5><a:accent6><a:srgbClr val="F79646"/></a:accent6><a:hlink><a:srgbClr val="0000FF"/></a:hlink><a:folHlink><a:srgbClr val="800080"/></a:folHlink></a:clrScheme><a:fontScheme name="Office"><a:majorFont><a:latin typeface="Calibri"/><a:ea typeface=""/><a:cs typeface=""/></a:majorFont><a:minorFont><a:latin typeface="Calibri"/><a:ea typeface=""/><a:cs typeface=""/></a:minorFont></a:fontScheme><a:fmtScheme name="Office"><a:fillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:fillStyleLst><a:lnStyleLst><a:ln><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln></a:lnStyleLst><a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst><a:bgFillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>`,
  );
  const masterRels = [
    rel('rIdLayout', 'slideLayout', '../slideLayouts/slideLayout1.xml'),
    rel('rIdTheme', 'theme', '../theme/theme1.xml'),
  ];
  let background = '';
  if (o.backgroundPicture) {
    files['ppt/media/background.png'] = PNG;
    masterRels.push(rel('rIdBg', 'image', '../media/background.png'));
    background = `<p:bg><p:bgPr><a:blipFill><a:blip r:embed="rIdBg"/><a:stretch><a:fillRect/></a:stretch></a:blipFill><a:effectLst/></p:bgPr></p:bg>`;
  }
  files['ppt/slideMasters/slideMaster1.xml'] = strToU8(
    `${head}<p:sldMaster ${ns}><p:cSld>${background}<p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>${o.masterText ? sp(2, para(o.masterText), 'Footer') : ''}</p:spTree></p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/><p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rIdLayout"/></p:sldLayoutIdLst></p:sldMaster>`,
  );
  files['ppt/slideMasters/_rels/slideMaster1.xml.rels'] = rels(masterRels);
  files['ppt/slideLayouts/slideLayout1.xml'] = strToU8(
    `${head}<p:sldLayout ${ns}>${tree(o.layoutText ? sp(2, para(o.layoutText), 'Layout note') : '')}<p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`,
  );
  files['ppt/slideLayouts/_rels/slideLayout1.xml.rels'] = rels([
    rel('rIdMaster', 'slideMaster', '../slideMasters/slideMaster1.xml'),
  ]);
  const ids: string[] = [];
  o.slides.forEach((s, k) => {
    const n = k + 1;
    const slideRels = [rel('rIdLayout', 'slideLayout', '../slideLayouts/slideLayout1.xml')];
    let shapes = s.shapes
      .map((lines, i) =>
        sp(i + 2, lines.map(para).join(''), undefined, i === 0 ? s.alt : undefined),
      )
      .join('');
    if (s.runs)
      shapes += sp(
        20,
        `<a:p>${s.runs.map((r, i) => `<a:r><a:rPr lang="en-US"${i % 2 ? ' b="1"' : ''}/><a:t>${xml(r)}</a:t></a:r>`).join('')}</a:p>`,
      );
    if (s.link) {
      slideRels.push(rel('rIdLink', 'hyperlink', s.link.target, true));
      shapes += sp(
        21,
        `<a:p><a:r><a:rPr lang="en-US"><a:hlinkClick r:id="rIdLink"/></a:rPr><a:t>${xml(s.link.text)}</a:t></a:r></a:p>`,
      );
    }
    if (s.table)
      shapes += `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="30" name="Table 1"/><p:cNvGraphicFramePr><a:graphicFrameLocks noGrp="1"/></p:cNvGraphicFramePr><p:nvPr/></p:nvGraphicFramePr><p:xfrm><a:off x="457200" y="2743200"/><a:ext cx="6000000" cy="740000"/></p:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table"><a:tbl><a:tblPr firstRow="1"/><a:tblGrid>${s.table[0]!.map(() => '<a:gridCol w="3000000"/>').join('')}</a:tblGrid>${s.table
        .map(
          (row) =>
            `<a:tr h="370000">${row.map((c) => `<a:tc><a:txBody><a:bodyPr/><a:lstStyle/>${para(c)}</a:txBody><a:tcPr/></a:tc>`).join('')}</a:tr>`,
        )
        .join('')}</a:tbl></a:graphicData></a:graphic></p:graphicFrame>`;
    if (s.picture) {
      files[`ppt/media/image${n}.png`] = PNG;
      slideRels.push(rel('rIdImg', 'image', `../media/image${n}.png`));
      shapes += `<p:pic><p:nvPicPr><p:cNvPr id="40" name="Picture 1" descr="Signed form scan"/><p:cNvPicPr/><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="rIdImg"/><a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr><a:xfrm><a:off x="6858000" y="457200"/><a:ext cx="1828800" cy="1828800"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>`;
    }
    if (o.video && k === 0) {
      files['ppt/media/media1.mp4'] = new Uint8Array([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70]);
      slideRels.push(rel('rIdVideo', 'video', '../media/media1.mp4'));
    }
    if (s.chartCache !== undefined) {
      files[`ppt/charts/chart${n}.xml`] = strToU8(
        `${head}<c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:a="${A}" xmlns:r="${R}"><c:chart><c:plotArea><c:layout/><c:barChart><c:barDir val="col"/><c:grouping val="clustered"/><c:ser><c:idx val="0"/><c:order val="0"/><c:cat><c:strRef><c:f>Sheet1!$A$2</c:f><c:strCache><c:ptCount val="1"/><c:pt idx="0"><c:v>${xml(s.chartCache)}</c:v></c:pt></c:strCache></c:strRef></c:cat><c:val><c:numRef><c:f>Sheet1!$B$2</c:f><c:numCache><c:formatCode>General</c:formatCode><c:ptCount val="1"/><c:pt idx="0"><c:v>4</c:v></c:pt></c:numCache></c:numRef></c:val></c:ser><c:axId val="1"/><c:axId val="2"/></c:barChart><c:catAx><c:axId val="1"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="b"/><c:crossAx val="2"/></c:catAx><c:valAx><c:axId val="2"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="l"/><c:crossAx val="1"/></c:valAx></c:plotArea></c:chart><c:externalData r:id="rIdData"><c:autoUpdate val="0"/></c:externalData></c:chartSpace>`,
      );
      files[`ppt/embeddings/Microsoft_Excel_Worksheet${n}.xlsx`] = makeWorkbook({
        sheets: [
          {
            name: 'Sheet1',
            rows: [
              ['Category', 'Value'],
              [s.chartCache, 4],
            ],
          },
        ],
      });
      files[`ppt/charts/_rels/chart${n}.xml.rels`] = rels([
        rel('rIdData', 'package', `../embeddings/Microsoft_Excel_Worksheet${n}.xlsx`).replace(
          `${R}/package`,
          `${R}/package`,
        ),
      ]);
      overrides.push(
        `<Override PartName="/ppt/charts/chart${n}.xml" ContentType="${CT}.drawingml.chart+xml"/>`,
      );
      slideRels.push(rel('rIdChart', 'chart', `../charts/chart${n}.xml`));
      shapes += `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="50" name="Chart 1"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr><p:xfrm><a:off x="457200" y="3657600"/><a:ext cx="4572000" cy="2743200"/></p:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" r:id="rIdChart"/></a:graphicData></a:graphic></p:graphicFrame>`;
    }
    if (s.comment) {
      files['ppt/commentAuthors.xml'] = strToU8(
        `${head}<p:cmAuthorLst ${ns}><p:cmAuthor id="0" name="${xml(o.author ?? 'Jane Smith')}" initials="JS" lastIdx="1" clrIdx="0"/></p:cmAuthorLst>`,
      );
      files[`ppt/comments/comment${n}.xml`] = strToU8(
        `${head}<p:cmLst ${ns}><p:cm authorId="0" dt="2026-01-01T00:00:00.000" idx="1"><p:pos x="10" y="10"/><p:text>${xml(s.comment)}</p:text></p:cm></p:cmLst>`,
      );
      overrides.push(
        `<Override PartName="/ppt/commentAuthors.xml" ContentType="${CT}.presentationml.commentAuthors+xml"/>`,
        `<Override PartName="/ppt/comments/comment${n}.xml" ContentType="${CT}.presentationml.comments+xml"/>`,
      );
      slideRels.push(rel('rIdComments', 'comments', `../comments/comment${n}.xml`));
      if (!presRels.some((r) => r.includes('commentAuthors')))
        presRels.push(rel('rIdAuthors', 'commentAuthors', 'commentAuthors.xml'));
    }
    files[`ppt/slides/slide${n}.xml`] = strToU8(
      `${head}<p:sld ${ns}${s.hidden ? ' show="0"' : ''}>${tree(shapes)}<p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`,
    );
    if (s.notes) {
      files[`ppt/notesSlides/notesSlide${n}.xml`] = strToU8(
        `${head}<p:notes ${ns}>${tree(sp(3, para(s.notes), 'Notes Placeholder 2'))}</p:notes>`,
      );
      files[`ppt/notesSlides/_rels/notesSlide${n}.xml.rels`] = rels([
        rel('rIdSlide', 'slide', `../slides/slide${n}.xml`),
      ]);
      overrides.push(
        `<Override PartName="/ppt/notesSlides/notesSlide${n}.xml" ContentType="${CT}.presentationml.notesSlide+xml"/>`,
      );
      slideRels.push(rel('rIdNotes', 'notesSlide', `../notesSlides/notesSlide${n}.xml`));
    }
    files[`ppt/slides/_rels/slide${n}.xml.rels`] = rels(slideRels);
    overrides.push(
      `<Override PartName="/ppt/slides/slide${n}.xml" ContentType="${CT}.presentationml.slide+xml"/>`,
    );
    presRels.push(rel(`rIdSlide${n}`, 'slide', `slides/slide${n}.xml`));
    ids.push(`<p:sldId id="${255 + n}" r:id="rIdSlide${n}"/>`);
  });
  if (o.macro) files['ppt/vbaProject.bin'] = new Uint8Array([0xd0, 0xcf, 0x11, 0xe0]);
  files['ppt/presentation.xml'] = strToU8(
    `${head}<p:presentation ${ns}><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rIdMaster"/></p:sldMasterIdLst><p:sldIdLst>${ids.join('')}</p:sldIdLst><p:sldSz cx="9144000" cy="6858000"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>`,
  );
  files['ppt/_rels/presentation.xml.rels'] = rels(presRels);
  files['docProps/core.xml'] = core(o.author ?? 'Jane Smith');
  files['_rels/.rels'] = rels([
    rel('rId1', 'officeDocument', 'ppt/presentation.xml'),
    `<Relationship Id="rId2" Type="${PKG}/metadata/core-properties" Target="docProps/core.xml"/>`,
  ]);
  files['[Content_Types].xml'] = strToU8(
    `${head}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Default Extension="mp4" ContentType="video/mp4"/><Default Extension="bin" ContentType="application/vnd.ms-office.vbaProject"/><Default Extension="xlsx" ContentType="${CT}.spreadsheetml.sheet"/>${overrides.join('')}</Types>`,
  );
  const ordered: Zippable = { '[Content_Types].xml': files['[Content_Types].xml']! };
  for (const [k, v] of Object.entries(files)) if (k !== '[Content_Types].xml') ordered[k] = v;
  return zipSync(ordered);
}
