import { describe, it, expect, vi } from 'vitest';
import { assessDemo } from '../../src/profile';
import { redact } from '../../src/core/redactor';
vi.mock('wxt/browser', () => ({ browser: {} }));
import { normalizeSettings, defaultSettings } from '../../src/settings';
import { DEFAULT_POLICY } from '../../src/core/policy';
const random = 'kR7mQ2vN9xL4pT8cW6yH3sD5';
describe('demo profile', () => {
  it.each([
    'SSN 123-45-6789',
    'SSN 123456789',
    'SSN 123–45–6789',
    'Bearer AbCdEf0123456789',
    'api_key = AbCdEf0123456789',
    'BOUNDRY_TEST_TOKEN_0123456789ABCDEF',
    random,
    'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJmaWN0aW9uYWwifQ.ZmFrZXNpZ25hdHVyZQ',
    'password = ClinicDemoOnly123!',
    'Card 4111 1111 1111 1111, phone +1 303-555-0100',
  ])('blocks %s', (s) => expect(assessDemo(s).decision).toBe('BLOCK'));
  it.each([
    'Hello world',
    'Our password policy requires strong passwords.',
    'CUST-1042',
    'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ',
    '123456789012345678901234567890',
    '550e8400-e29b-41d4-a716-446655440000',
    '0123456789aBcDeF0123456789ABCDEF',
    'https://example.com/' + random,
    '[REDACTED_TOKEN]',
    'SSN: 000-00-0000',
  ])('allows %s', (s) => expect(assessDemo(s).decision).toBe('ALLOW'));
  it('explicit assignments override exclusions', () => {
    for (const s of [
      'api_key = https://example.com/' + random,
      'api_key = 0123456789abcdef0123456789abcdef',
      'token = alex@example.com',
    ])
      expect(assessDemo(s).decision).toBe('BLOCK');
  });
  it('email warns but mixtures block', () => {
    expect(assessDemo('alex@example.com').decision).toBe('WARN');
    expect(assessDemo('alex@example.com SSN 123-45-6789').decision).toBe('BLOCK');
  });
  it('redaction preserves Unicode, repeated spans and newline', () => {
    const s = '😀\n123-45-6789 / 123-45-6789 中文 alex@example.com ' + random;
    const clean = redact(s, assessDemo(s).findings);
    expect(clean).toBe(
      '😀\n[REDACTED_SSN] / [REDACTED_SSN] 中文 [REDACTED_EMAIL] [REDACTED_TOKEN]',
    );
    expect(assessDemo(clean).decision).toBe('ALLOW');
  });
  it('caps scanning and accepts empty input', () => {
    expect(assessDemo('x'.repeat(100001)).reason).toBe('too_long');
    expect(assessDemo('').decision).toBe('ALLOW');
  });
  it('migrates valid legacy activation without legacy organization rules', () => {
    expect(normalizeSettings({ enabled: false, policy: DEFAULT_POLICY })).toEqual({
      enabled: false,
      terms: [],
    });
  });
  it.each([
    null,
    { enabled: false, policy: { bad: true } },
    { version: 2, enabled: 'false' },
    { version: 7, enabled: false },
    { version: 2, enabled: false, terms: ['ok'] },
    { version: 2, enabled: false, terms: 'Acme' },
  ])('invalid config restores enabled defaults %#', (s) =>
    expect(normalizeSettings(s)).toEqual(defaultSettings()),
  );
  it('v2 ignores injected policy overrides', () =>
    expect(normalizeSettings({ version: 2, enabled: true, policy: { ssn: 'ALLOW' } })).toEqual({
      enabled: true,
      terms: [],
    }));
});

describe('SSN in natural-language sentences', () => {
  it.each([
    'mi SSN es 123456789',
    'My SSN is 123456789.',
    'SSN: 123456789',
    'SSN = 123456789',
    'SSN es: 123456789',
    'SSN: is 123456789',
    'SSN is "123456789"',
    "SSN es '123456789'",
    'Mi número de seguro social es 123456789.',
    'Mi numero de seguro social: 123 45 6789.',
    'Social security number is 123456789.',
    'Social security is 123–45–6789.',
    'mi ssn es\n123456789',
  ])('blocks and redacts only the value: %s', (text) => {
    const result = assessDemo(text);
    expect(result.decision).toBe('BLOCK');
    expect(result.findings.filter((f) => f.type === 'ssn')).toHaveLength(1);
    const finding = result.findings.find((f) => f.type === 'ssn')!;
    expect(text.slice(finding.start, finding.end).replace(/\D/g, '')).toBe('123456789');
    expect(redact(text, result.findings)).toBe(
      text.slice(0, finding.start) + '[REDACTED_SSN]' + text.slice(finding.end),
    );
  });
  it.each([
    'Invoice 123456789',
    'Explain what an SSN is.',
    'Mi SSN es privado.',
    'My SSN is 1234567890',
    'mi SSN es 000000000',
    'mi SSN es 666456789',
    'Explain SSN rules. Invoice 123456789',
  ])('does not classify unrelated or invalid values: %s', (text) => {
    expect(assessDemo(text).findings.filter((f) => f.type === 'ssn')).toEqual([]);
  });
  it('preserves surrounding Unicode and repeated natural-language values', () => {
    const text = '😀 mi SSN es 123456789.\nMy SSN is 321549876. 中文';
    const result = assessDemo(text);
    expect(result.decision).toBe('BLOCK');
    expect(redact(text, result.findings)).toBe(
      '😀 mi SSN es [REDACTED_SSN].\nMy SSN is [REDACTED_SSN]. 中文',
    );
  });
});
