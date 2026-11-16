// Decoded content of delivered files, so absence checks never rely on compressed bytes.
import { strFromU8, unzipSync } from 'fflate';
import {
  decodePDFRawStream,
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFHexString,
  PDFRawStream,
  PDFString,
} from '@cantoo/pdf-lib';

/** Every decoded stream and string of a PDF (it must parse). */
export async function decodedPdf(bytes: Buffer | Uint8Array): Promise<string> {
  const doc = await PDFDocument.load(new Uint8Array(bytes), { updateMetadata: false });
  const out: string[] = [];
  const take = (x: unknown) => {
    if (x instanceof PDFString || x instanceof PDFHexString) out.push(x.decodeText());
    else if (x instanceof PDFArray) x.asArray().forEach(take);
    else if (x instanceof PDFDict) for (const [, v] of x.entries()) take(v);
  };
  for (const [, o] of doc.context.enumerateIndirectObjects()) {
    if (o instanceof PDFRawStream) {
      out.push(Buffer.from(decodePDFRawStream(o).decode()).toString('latin1'));
      take(o.dict);
    } else take(o);
  }
  return out.join('\n');
}

/** Every part of an Office package, decoded (it must unzip). */
export const decodedPackage = (bytes: Buffer | Uint8Array) =>
  Object.fromEntries(
    Object.entries(unzipSync(new Uint8Array(bytes))).map(([n, v]) => [n, strFromU8(v)]),
  );
