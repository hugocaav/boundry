import { describe, expect, it } from 'vitest';
import { assessDemo } from '../../src/profile';
import { redact } from '../../src/core/redactor';

// Deterministic variation matrix. This is development coverage, not held-out accuracy.
const ssnValues = [
  '123456789',
  '123-45-6789',
  '123 45 6789',
  '123–45–6789',
  '１２３４５６７８９',
  '١٢٣٤٥٦٧٨٩',
];
const ssnPhrases = [
  'mi SSN es VALUE',
  'My SSN is VALUE',
  'Mi SSN completo es: "VALUE"',
  'My social security number happens to be VALUE',
  'Mi número de seguro social es VALUE',
  'SSN:\nVALUE',
  '{"ssn": "VALUE"}',
  'VALUE es mi SSN',
];
const ssnCases = ssnPhrases.flatMap((phrase) =>
  ssnValues.map((value) => ({
    text: `😀 ${phrase.replace('VALUE', value)} 中文`,
    value,
  })),
);
const emailValues = [
  'alex@example.com',
  'alex+demo@sub.example.org',
  'ALEX@EXAMPLE.COM',
  'user_name@example.co.uk',
  '用户@例子.公司',
];
const wrappers = [
  'VALUE',
  'Mi dato es "VALUE".',
  'Data:\nVALUE',
  '{"value":"VALUE"}',
  '😀 VALUE 中文',
];
const knownTokens = [
  'BOUNDRY_TEST_TOKEN_0123456789ABCDEF',
  'ghp_' + 'A'.repeat(36),
  'AKIAIOSFODNN7EXAMPLE',
  'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY',
  'sk-' + 'A'.repeat(24),
  'xoxb-' + 'A'.repeat(24),
  'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJmaWN0aW9uYWwifQ.ZmFrZXNpZ25hdHVyZQ',
];
const assignedTokens = [
  'token is "abcdefghijklmnop"',
  'mi token es "abcdefghijklmnop"',
  'mi token de acceso es: "abcdefghijklmnop"',
  'API key: "abcdefghijklmnop"',
  'mi clave de API es "abcdefghijklmnop"',
  'access token = "abcdefghijklmnop"',
  '{"api_key": "abcdefghijklmnop"}',
  'My current access token is "abcdefghijklmnop"',
];

describe('three-category variation matrix', () => {
  it.each(ssnCases)('SSN phrase/format: $text', ({ text, value }) => {
    const result = assessDemo(text);
    expect(result.decision).toBe('BLOCK');
    expect(redact(text, result.findings)).toBe(text.replace(value, '[REDACTED_SSN]'));
    expect(assessDemo(redact(text, result.findings)).decision).toBe('ALLOW');
  });
  it.each(
    emailValues.flatMap((value) =>
      wrappers.map((wrapper) => ({ text: wrapper.replace('VALUE', value), value })),
    ),
  )('email wrapper: $text', ({ text, value }) => {
    const result = assessDemo(text);
    expect(result.decision).toBe('WARN');
    expect(redact(text, result.findings)).toBe(text.replace(value, '[REDACTED_EMAIL]'));
  });
  it.each(
    knownTokens.flatMap((value) =>
      wrappers.map((wrapper) => ({ text: wrapper.replace('VALUE', value), value })),
    ),
  )('known token wrapper: $text', ({ text, value }) => {
    const result = assessDemo(text);
    expect(result.decision).toBe('BLOCK');
    expect(redact(text, result.findings)).toBe(text.replace(value, '[REDACTED_TOKEN]'));
  });
  it.each(assignedTokens)('token assignment grammar: %s', (text) => {
    const result = assessDemo(text);
    expect(result.decision).toBe('BLOCK');
    expect(redact(text, result.findings)).toBe(
      text.replace('abcdefghijklmnop', '[REDACTED_TOKEN]'),
    );
  });
  it.each([
    'Explain SSN and token security policies.',
    'Mi SSN es privado y no lo compartiré.',
    'An access token is required for this service.',
    'Order number: 123456789. Explain SSN policy.',
    'Invoice 123456789',
    'My SSN is 000000000',
    'My SSN is 123006789',
    'My SSN is 123450000',
    'My SSN is 900456789',
    'My SSN is 1234567890',
    'alex@local',
    'alex@example',
    '[REDACTED_SSN] [REDACTED_TOKEN] [REDACTED_EMAIL]',
    '550e8400-e29b-41d4-a716-446655440000',
    '0123456789abcdef0123456789abcdef',
    'https://example.com/kR7mQ2vN9xL4pT8cW6yH3sD5',
    'Fix the import in src/components/UserProfileCard2Header.tsx please',
    'Why does getUserAccountSettings2FactorAuth fail?',
    'The token expiry is configurable via settings.json file',
  ])('safe/unrelated/invalid examples: %s', (text) => {
    expect(assessDemo(text).decision).toBe('ALLOW');
  });
  it('repeated mixed findings preserve surrounding text and do not survive redaction', () => {
    const text =
      '😀 mi SSN completo es 123456789; user: 用户@例子.公司; mi token es abcdefghijklmnop.\nSSN: 321549876 中文';
    const result = assessDemo(text);
    expect(result.decision).toBe('BLOCK');
    expect(redact(text, result.findings)).toBe(
      '😀 mi SSN completo es [REDACTED_SSN]; user: [REDACTED_EMAIL]; mi token es [REDACTED_TOKEN].\nSSN: [REDACTED_SSN] 中文',
    );
    expect(assessDemo(redact(text, result.findings)).decision).toBe('ALLOW');
  });
});

describe('token punctuation boundaries', () => {
  it.each([
    ['My API key is abcdefghijklmnop.', 'My API key is [REDACTED_TOKEN].'],
    ['Authorization: Bearer abcdefghijklmnop.', 'Authorization: Bearer [REDACTED_TOKEN].'],
    ['mi token es (abcdefghijklmnop).', 'mi token es ([REDACTED_TOKEN]).'],
    ['token is "abcdefghijklmnop."', 'token is "[REDACTED_TOKEN]"'],
  ])('keeps prose punctuation while removing the full value: %s', (text, expected) => {
    const result = assessDemo(text);
    expect(result.decision).toBe('BLOCK');
    expect(redact(text, result.findings)).toBe(expected);
  });
});
