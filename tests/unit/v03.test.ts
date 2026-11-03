import { describe, expect, it, vi } from 'vitest';
vi.mock('wxt/browser', () => ({ browser: {} }));
import { assessDemo, assessFile } from '../../src/profile';
import { redact } from '../../src/core/redactor';
import { normalizeSettings, parseTerms } from '../../src/settings';
import { addActivity, isActivityMessage, summarize } from '../../src/activity';

const types = (text: string, terms: string[] = []) =>
  [...new Set(assessDemo(text, terms).findings.map((f) => f.type))].sort();

describe('expanded categories', () => {
  it.each([
    ['Card 4111 1111 1111 1111', 'BLOCK', ['payment_card']],
    ['password: Hunter2Hunter2', 'BLOCK', ['password']],
    ['Call me at (303) 555-0100', 'WARN', ['phone']],
    ['Office +1 303-555-0100', 'WARN', ['phone']],
  ])('%s → %s', (text, decision, expected) => {
    expect(assessDemo(text).decision).toBe(decision);
    expect(types(text)).toEqual(expected);
  });
  it('a private key is one finding, not dozens of possible tokens', () => {
    const key = `-----BEGIN PRIVATE KEY-----\nMIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQC7VJTUt9Us8cKj\nMzEfYyjiWA4R4/M2bS1GB4t7NXp98C3SC6dVMvDuictGeurT8jNbvJZHtCSuYEvu\n-----END PRIVATE KEY-----`;
    const result = assessDemo(`Use this key:\n${key}`);
    expect(result.decision).toBe('BLOCK');
    expect(result.findings.map((f) => f.type)).toEqual(['private_key']);
    expect(redact(`Use this key:\n${key}`, result.findings)).toBe(
      'Use this key:\n[REDACTED_PRIVATE_KEY]',
    );
  });
  it.each([
    'Our password policy requires strong passwords.',
    'Order 1234 5678 shipped',
    'Version 2.10.3 released on 2026-11-03',
  ])('ordinary text stays allowed: %s', (text) => expect(assessDemo(text).decision).toBe('ALLOW'));
});

describe('company terms', () => {
  const terms = ['Acme Corporation', 'Project Juniper'];
  it('the deck example warns on the client name, case-insensitively', () => {
    const text = 'Summarize the Q4 report. Customer: ACME corporation. Revenue: $2,450,000.';
    const result = assessDemo(text, terms);
    expect(result.decision).toBe('WARN');
    expect(redact(text, result.findings)).toBe(
      'Summarize the Q4 report. Customer: [REDACTED_CONFIDENTIAL]. Revenue: $2,450,000.',
    );
  });
  it('matches whole words only', () => {
    expect(types('XAcme Corporations', terms)).toEqual([]);
    expect(types('Status of project juniper?', terms)).toEqual(['confidential']);
  });
  it('terms never weaken blocking categories', () =>
    expect(assessDemo('Acme Corporation SSN 123-45-6789', terms).decision).toBe('BLOCK'));
  it('without terms the same text is allowed', () =>
    expect(assessDemo('Customer: Acme Corporation').decision).toBe('ALLOW'));
});

describe('settings terms', () => {
  it('trims and de-duplicates case-insensitively', () =>
    expect(parseTerms([' Acme ', 'acme', 'Juniper'])).toEqual(['Acme', 'Juniper']));
  it.each([[['ab']], [['x'.repeat(101)]], [['two\nlines']], [[1]], [Array(51).fill('abc')]])(
    'rejects invalid lists %#',
    (input) => expect(() => parseTerms(input)).toThrow(),
  );
  it('round-trips through stored v2 settings', () =>
    expect(normalizeSettings({ version: 2, enabled: true, terms: ['Acme'] })).toEqual({
      enabled: true,
      terms: ['Acme'],
    }));
});

describe('file scanning', () => {
  it('finds values beyond the prompt cap with file-relative offsets', () => {
    const text = 'a, b\n'.repeat(40_000) + 'SSN 123-45-6789\n' + 'c, d\n'.repeat(10_000);
    const result = assessFile(text);
    expect(result.decision).toBe('BLOCK');
    const ssn = result.findings.find((f) => f.type === 'ssn')!;
    expect(text.slice(ssn.start, ssn.end)).toBe('123-45-6789');
  });
  it('catches a value straddling a window boundary', () => {
    const text = 'x '.repeat(49_996) + 'SSN 123-45-6789 ' + 'y '.repeat(10);
    expect(assessFile(text).decision).toBe('BLOCK');
  });
  it('clean and warn-only files', () => {
    expect(assessFile('name,city\nAna,Lima\n').decision).toBe('ALLOW');
    expect(assessFile('name,email\nAna,ana@example.com\n').decision).toBe('WARN');
    expect(assessFile('').decision).toBe('ALLOW');
  });
});

describe('activity counts', () => {
  const now = new Date('2026-11-03T12:00:00');
  it('counts events and categories per local day', () => {
    let a = addActivity(undefined, 'blocked', ['ssn', 'ssn', 'token'], now);
    a = addActivity(a, 'blocked', ['email'], now);
    a = addActivity(a, 'redacted', ['ssn'], now);
    expect(a['2026-11-03']).toEqual({
      events: { blocked: 2, redacted: 1 },
      categories: { ssn: 2, token: 1, email: 1 },
    });
  });
  it('prunes days older than 30 and junk keys', () => {
    const a = addActivity(
      { '2026-09-01': { events: { blocked: 9 }, categories: {} }, junk: 1 },
      'warned',
      [],
      now,
    );
    expect(Object.keys(a)).toEqual(['2026-11-03']);
  });
  it('summarizes the last 7 days only', () => {
    const a = {
      '2026-11-03': { events: { blocked: 1, sentAnyway: 2 }, categories: {} },
      '2026-10-28': { events: { blocked: 4 }, categories: {} },
      '2026-10-27': { events: { blocked: 100 }, categories: {} },
    };
    expect(summarize(a, 7, now)).toMatchObject({ blocked: 5, sentAnyway: 2, warned: 0 });
  });
  it.each([
    { type: 'boundry-activity', event: 'blocked', categories: ['ssn'] },
    { type: 'boundry-activity', event: 'fileBlocked', categories: [] },
  ])('accepts valid messages %#', (m) => expect(isActivityMessage(m)).toBe(true));
  it.each([
    null,
    { type: 'boundry-activity', event: 'deleted', categories: [] },
    { type: 'boundry-activity', event: 'blocked', categories: ['123-45-6789'] },
    { type: 'boundry-activity', event: 'blocked', categories: 'ssn' },
    { type: 'other', event: 'blocked', categories: [] },
  ])('rejects anything carrying free text %#', (m) => expect(isActivityMessage(m)).toBe(false));
});
