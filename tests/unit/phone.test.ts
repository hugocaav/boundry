import { describe, expect, it } from 'vitest';
import { assessDemo, assessFile } from '../../src/profile';

// All numbers are fictional (NANP 555-01xx, Ofcom drama ranges) or arbitrary identifiers.
const phones = (text: string) =>
  assessFile(text)
    .findings.filter((f) => f.type === 'phone')
    .map((f) => text.slice(f.start, f.end));

describe('phone detection: supported formats', () => {
  it.each([
    ['Call 303-555-0142', '303-555-0142'],
    ['Call (212) 555-0123', '(212) 555-0123'],
    ['Office +1 303.555.0100', '+1 303.555.0100'],
    ['Call +442079460958', '+442079460958'],
    // P20 (evaluation): formatted UK mobile with a leading "+"
    ['Call our coordinator on +44 7700 900123.', '+44 7700 900123'],
    ['Bureau: +33 1 23 45 67 89', '+33 1 23 45 67 89'],
    ['+44 (0)20 7946 0958', '+44 (0)20 7946 0958'],
    ['Office +4420 7946 0958', '+4420 7946 0958'],
    ['+1-303-555-0142.', '+1-303-555-0142'],
    ['Call +44 7700 900123 2025 hours', '+44 7700 900123'],
    ['+44 7700 900123 then 12', '+44 7700 900123'],
    ['Telephone: 3035550142', '3035550142'],
    // Expanded corpus (DOCX/PDF/XLSX-COMPACT_PHONE): unformatted, "contact" label
    ['Emergency contact: 2025550147', '2025550147'],
    ['Evaluation entry\tEmergency contact: 2025550147', '2025550147'],
    ['Mobile 07700 900123', '07700 900123'],
    ['Teléfono: 612 345 678', '612 345 678'],
    ['mi celular es 6123456789', '6123456789'],
    ['Reach me at 2025550147 (mobile) after six', '2025550147'],
    ['Phone\t2025550147', '2025550147'],
  ])('%s', (text, value) => expect(phones(text)).toEqual([value]));

  it('P19: a message that is only a compact NANP number', () => {
    expect(phones('2025550147')).toEqual(['2025550147']);
    expect(phones('  +1 2025550147\n')).toEqual(['+1 2025550147']);
    expect(assessDemo('2025550147').decision).toBe('WARN');
  });

  it('uses a table column header', () => {
    const sheet = ['Name\tPhone\tCity', 'Ana\t2025550147\tBoston', 'Bo\t3035550142\tDenver'].join(
      '\n',
    );
    expect(phones(sheet)).toEqual(['2025550147', '3035550142']);
    expect(phones('name,mobile number\nAna,2025550147\n')).toEqual(['2025550147']);
  });
});

describe('phone detection: negative controls', () => {
  it.each([
    'Invoice 2025550147 is overdue',
    'Transaction ID: 4155550123',
    'Order #3105550199 shipped',
    'Account 2025550147 reconciled',
    'Contact ID: 2025550147',
    'Call about invoice 2025550147',
    'Ref no. 7185550100 attached',
    'SKU 4006381333931 restocked',
    'ZIP 94105-1234 and 10001',
    'Meeting on 2025-11-18 10:30, then 18/11/2025',
    'Timestamp 20251118103000',
    'Inventory 381714620.', // the expanded corpus's clean control
    'Random values 8675309123 and 9876543210 appear in the log',
    'Pi is 3.141592653589',
    'Total 1,234,567,890.00 USD',
    'Population grew +15 percent',
    'Version 10.2.3.4567 released',
    'Call me tomorrow',
    'ISBN 978-3-16-148410-0',
    '1234567890', // invalid NANP area code: not a standalone phone
    '2115550147', // N11 area code
  ])('%s', (text) => expect(phones(text)).toEqual([]));

  it('ignores identifier columns in spreadsheets, also at scale', () => {
    const rows = ['Record\tTransaction ID\tAmount'];
    for (let i = 0; i < 2000; i++) rows.push(`${i}\t${4155550000 + i}\t${i % 97}`);
    const started = performance.now();
    expect(phones(rows.join('\n'))).toEqual([]);
    expect(performance.now() - started).toBeLessThan(2000);
  });

  it.each([
    ['long "+" digit runs', ('+1' + '2'.repeat(40) + 'x ').repeat(2000)],
    ['one huge tab-separated row', 'phone\t' + '4155550123\t'.repeat(9000)],
    ['dense formatted phones', 'Call 303-555-0142; '.repeat(5000)],
  ])('stays fast on adversarial input: %s', (_name, text) => {
    const started = performance.now();
    phones(text.slice(0, 100_000));
    expect(performance.now() - started).toBeLessThan(500);
  });

  it('a phone column inside a large sheet is found row by row', () => {
    const rows = ['Record\tPhone\tAmount'];
    for (let i = 0; i < 2000; i++) rows.push(`${i}\t${2025550000 + (i % 100)}\t${i % 97}`);
    expect(phones(rows.join('\n'))).toHaveLength(2000);
  });

  it('deny-list terms stay separate from automatic phone detection', () => {
    const plain = assessDemo('Invoice 2025550147 is overdue', ['2025550147']);
    expect(plain.findings.map((f) => f.type)).toEqual(['confidential']);
    const both = assessDemo('Emergency contact: 2025550147', ['2025550147']);
    expect(both.findings.map((f) => f.type).sort()).toEqual(['confidential', 'phone']);
    expect(both.decision).toBe('WARN');
  });
});

describe('independent review regressions', () => {
  it('a long sparse contact list does not overflow the stack', () => {
    const csv = 'Name,Phone\n' + 'Ana,\n'.repeat(20000) + 'Bo,2025550147\n';
    expect(() => phones(csv)).not.toThrow();
    expect(assessFile(csv).reason).toBeUndefined();
  });

  it.each([
    ['id,phone\n7,2025550147', '2025550147'],
    ['phone,id\n2025550147,7', '2025550147'],
    ['Phone,Total\n2025550147,123456789012', '2025550147'],
    ['Phone\n2025550147\n3035550142', '2025550147,3035550142'],
  ])('comma and single-column tables: %j', (text, values) =>
    expect(phones(text).join(',')).toBe(values),
  );

  it.each([
    'call stack depth 123456789012',
    'The SMS code is 123456789',
    'total +123456789',
    'Total\n1,234,567,890',
    'Transaction ID\n2025550147\n3035550142',
  ])('broad words and thousands separators stay clean: %j', (text) =>
    expect(phones(text)).toEqual([]),
  );
});
