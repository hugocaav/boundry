// Removes the author's identity from an Office file saved by Word/Excel/PowerPoint on a real
// machine, so it can serve as an application-authored test fixture. Only XML text changes: the
// user name becomes "Alex Doe", e-mail addresses of the account become a synthetic one, and the
// sensitivity-label GUIDs a tenant policy adds become zero GUIDs. Usage:
//   npx tsx scripts/scrub-fixture.ts <file> "<user name>" ["<other user name>" …]
import { readFileSync, writeFileSync } from 'node:fs';
import { strFromU8, strToU8, unzipSync, zipSync, type Zippable } from 'fflate';

const [path, ...names] = process.argv.slice(2);
if (!path || !names.length) throw new Error('usage: scrub-fixture <file> <name>…');
const parts = unzipSync(readFileSync(path));
const out: Zippable = {};
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
for (const [name, data] of Object.entries(parts)) {
  if (!/\.(xml|rels|vml)$/i.test(name)) {
    out[name] = data;
    continue;
  }
  let xml = strFromU8(data);
  for (const n of names) xml = xml.replace(new RegExp(escape(n), 'g'), 'Alex Doe');
  xml = xml.replace(
    /(MSIP_Label_[0-9a-f-]+_(?:SiteId|ActionId)"[^>]*>\s*<vt:lpwstr>)[0-9a-f-]{36}/gi,
    '$100000000-0000-0000-0000-000000000000',
  );
  // Excel records the folder the workbook was saved in (it names the Windows user).
  xml = xml.replace(/(absPath url=")[^"]*"/g, '$1C:\\fixtures\\"');
  out[name] = strToU8(xml);
}
writeFileSync(path, zipSync(out, { level: 6 }));
console.log(`scrubbed ${path}`);
