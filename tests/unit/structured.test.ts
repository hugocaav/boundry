import { describe, expect, it } from 'vitest';
import { inspectFile, nativeCopy } from '../../src/files/inspect';
import { encodeAs, parseCsv } from '../../src/files/structured';

const file = (data: string | Uint8Array, name: string, type = '') =>
  new File([data as BlobPart], name, { type });
async function copyOf(data: string | Uint8Array, name: string, type = '', terms: string[] = []) {
  const item = await inspectFile(file(data, name, type), terms);
  const r = await nativeCopy(item, terms);
  if (!('copy' in r)) throw new Error(`no copy: ${r.limit}`);
  return {
    item,
    ...r.copy,
    text: await r.copy.file.text(),
    bytes: new Uint8Array(await r.copy.file.arrayBuffer()),
  };
}
const limitOf = async (data: string, name: string) => {
  const r = await nativeCopy(await inspectFile(file(data, name), []), []);
  return 'limit' in r ? r.limit : 'copy';
};

describe('CSV', () => {
  it('is identified by name AND a strict, rectangular parse', async () => {
    expect((await inspectFile(file('a,b\n1,2\n', 'x.csv'), [])).format).toBe('csv');
    expect((await inspectFile(file('a,b\n1,2\n', 'x.txt'), [])).format).toBe('text');
    expect((await inspectFile(file('a,b\n1,2,3\n', 'x.csv'), [])).format).toBe('text'); // ragged
    expect((await inspectFile(file('a,b"c\n1,2\n', 'x.csv'), [])).format).toBe('text'); // stray quote
  });
  it('quoting, escaped quotes, embedded newlines, empty fields and Unicode survive; values do not', async () => {
    const src =
      'name,"email, primary",note,ssn\r\n' +
      'Ana Núñez,ana@example.com,"said ""hi""\r\non two lines",123-45-6789\r\n' +
      'José 😀,,"",\r\n';
    const c = await copyOf(src, 'people.csv', 'text/csv');
    expect(c.file.name).toBe('people.boundry-redacted.csv');
    expect(c.file.type).toBe('text/csv');
    expect(c.format).toBe('csv');
    expect(c.text).toBe(
      'name,"email, primary",note,ssn\r\n' +
        'Ana Núñez,[REDACTED_EMAIL],"said ""hi""\r\non two lines",[REDACTED_SSN]\r\n' +
        'José 😀,,"",\r\n',
    );
    const rows = parseCsv(c.text, ',')!.rows;
    expect(rows.map((r) => r.fields.length)).toEqual([4, 4, 4]);
  });
  it('a sensitive header cell is replaced like any other cell', async () => {
    const c = await copyOf('id;ana@example.com\n1;x\n', 'h.csv');
    expect(c.text).toBe('id;[REDACTED_EMAIL]\n1;x\n');
  });
  it('a value split across cells is replaced in both, without merging them', async () => {
    const c = await copyOf('label,value\nSSN,123-45-6789\n', 's.csv');
    expect(c.text).toBe('label,value\nSSN,[REDACTED_SSN]\n');
  });
  it('encodings and BOMs are kept (UTF-8 BOM, UTF-16LE)', async () => {
    const bom = new Uint8Array([
      0xef,
      0xbb,
      0xbf,
      ...new TextEncoder().encode('a,b\nx,ana@example.com\n'),
    ]);
    const c1 = await copyOf(bom, 'b.csv');
    expect([...c1.bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    const c2 = await copyOf(encodeAs('a\tb\r\nx\tana@example.com\r\n', 'utf-16le'), 'w.tsv');
    expect([...c2.bytes.slice(0, 2)]).toEqual([0xff, 0xfe]);
    expect(new TextDecoder('utf-16le').decode(c2.bytes.slice(2))).toBe(
      'a\tb\r\nx\t[REDACTED_EMAIL]\r\n',
    );
  });
  it('a replacement never starts a formula; existing formulas are left as they were', async () => {
    const c = await copyOf('a,b\n=SUM(1),ana@example.com\n', 'f.csv');
    expect(c.text).toBe('a,b\n=SUM(1),[REDACTED_EMAIL]\n');
  });
  it('a company term in the file name and content', async () => {
    const c = await copyOf('client,notes\nAcme Corporation,ok\n', 'Acme Corporation list.csv', '', [
      'Acme Corporation',
    ]);
    expect(c.file.name).toBe('[REDACTED_CONFIDENTIAL] list.boundry-redacted.csv');
    expect(c.text).toBe('client,notes\n[REDACTED_CONFIDENTIAL],ok\n');
  });
});

describe('JSON', () => {
  it('nested objects, arrays, escapes and Unicode; untouched tokens keep their exact text', async () => {
    const src =
      '{\n  "user": {"name": "Zoë 😀", "contact": "ana\\u0040example.com"},\n' +
      '  "ids": [1, 2.50, 12345678901234567890],\n  "token": "api_key = BOUNDRY_TEST_TOKEN_0123456789ABCDEF",\n  "ok": true\n}\n';
    const c = await copyOf(src, 'data.json');
    expect(c.format).toBe('json');
    expect(c.file.type).toBe('application/json');
    expect(c.text).toBe(
      '{\n  "user": {"name": "Zoë 😀", "contact": "[REDACTED_EMAIL]"},\n' +
        '  "ids": [1, 2.50, 12345678901234567890],\n  "token": "api_key = [REDACTED_TOKEN]",\n  "ok": true\n}\n',
    );
    expect(() => JSON.parse(c.text)).not.toThrow();
  });
  it('a sensitive number becomes a placeholder string, and the change is reported', async () => {
    const c = await copyOf('{"card": 4111111111111111, "n": 7}', 'n.json');
    expect(JSON.parse(c.text)).toEqual({ card: '[REDACTED_PAYMENT_CARD]', n: 7 });
    expect(c.changes).toContain('numbers_to_text');
  });
  it('keys that collide after redaction are made unique, never overwritten', async () => {
    const c = await copyOf('{"ana@example.com": 1, "bob@example.com": 2}', 'k.json');
    expect(JSON.parse(c.text)).toEqual({ '[REDACTED_EMAIL]': 1, '[REDACTED_EMAIL] (2)': 2 });
    expect(c.changes).toContain('keys_renamed');
  });
  it('a value split between a key and its value (context) is found', async () => {
    const c = await copyOf('{"ssn": "123-45-6789"}', 'c.json');
    expect(JSON.parse(c.text)).toEqual({ ssn: '[REDACTED_SSN]' });
  });
  it('duplicate keys are ambiguous: no JSON copy', async () => {
    expect(await limitOf('{"a": "ana@example.com", "a": 2}', 'd.json')).toBe('unsupported');
  });
  it('JSON content is recognised whatever the extension', async () => {
    expect((await inspectFile(file('[{"a":1}]', 'export.txt'), [])).format).toBe('json');
  });
});

describe('JSON Lines', () => {
  it('each line stays one JSON document; blank lines and line endings are kept', async () => {
    const c = await copyOf(
      '{"e":"ana@example.com"}\r\n\r\n{"e":"x","n":123456789}\r\n',
      'log.jsonl',
    );
    expect(c.format).toBe('jsonl');
    expect(c.text).toBe('{"e":"[REDACTED_EMAIL]"}\r\n\r\n{"e":"x","n":123456789}\r\n');
    for (const l of c.text.split(/\r?\n/).filter(Boolean))
      expect(() => JSON.parse(l)).not.toThrow();
  });
  it('is claimed only for .jsonl/.ndjson names with valid lines', async () => {
    expect((await inspectFile(file('{"a":1}\n{"b":2}\n', 'x.txt'), [])).format).toBe('text');
    expect((await inspectFile(file('{"a":1}\nnot json\n', 'x.jsonl'), [])).format).toBe('text');
  });
});

describe('TXT and Markdown stay usable text', () => {
  it('line endings, Markdown structure and the extension are kept', async () => {
    const c = await copyOf('# Notes\r\n\r\n- SSN: 123-45-6789\r\n- **ok**\r\n', 'notes.md');
    expect(c.file.name).toBe('notes.boundry-redacted.md');
    expect(c.text).toBe('# Notes\r\n\r\n- SSN: [REDACTED_SSN]\r\n- **ok**\r\n');
  });
  it('a value wrapped across lines is replaced on both lines', async () => {
    const c = await copyOf('email: ana.smith@\nexample.com done\n', 'w.txt');
    expect(c.text).not.toContain('example.com');
    expect(c.text).toContain('[REDACTED_EMAIL]');
  });
  it('a file whose only finding is its name keeps its bytes under a safe name', async () => {
    const c = await copyOf('Agenda', 'SSN 123-45-6789.txt');
    expect(c.file.name).toBe('SSN [REDACTED_SSN].txt');
    expect(c.text).toBe('Agenda');
  });
});
