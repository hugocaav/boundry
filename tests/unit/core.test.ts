import { describe, expect, it } from 'vitest';
import { detect, luhn, MAX_PROMPT_LENGTH } from '../../src/core/detector';
import { DEFAULT_POLICY, evaluatePolicy, parsePolicy, safePolicy } from '../../src/core/policy';
import { redact } from '../../src/core/redactor';
import { assess } from '../../src/core/assess';
import type { SensitiveFinding } from '../../src/core/types';

const types = (text: string) => detect(text).map((f) => f.type);
const finding = (
  start: number,
  end: number,
  type: SensitiveFinding['type'] = 'ssn',
): SensitiveFinding => ({
  id: `test:${start}`,
  type,
  start,
  end,
  confidence: 'high',
  severity: 'high',
  ruleId: 'test',
  explanation: 'Synthetic finding',
});

describe('detector', () => {
  it.each(['123-45-6789', '321-54-9876', '899-99-9999'])(
    'accepts structurally valid SSN %s',
    (text) => expect(types(text)).toContain('ssn'),
  );
  it.each([
    '000-45-6789',
    '666-45-6789',
    '900-45-6789',
    '123-00-6789',
    '123-45-0000',
    '1123-45-6789',
    '123-45-67890',
  ])('rejects invalid SSN %s', (text) => expect(types(text)).not.toContain('ssn'));
  it('detects compact SSN with context', () => expect(types('SSN: 123456789')).toContain('ssn'));
  it('ignores compact generic numbers', () =>
    expect(types('Invoice 123456789')).not.toContain('ssn'));
  it('detects emails with subdomains and plus addressing', () =>
    expect(types('Send to alex+clinic@demo.example.org')).toEqual(['email']));
  it('does not classify email as critical', () =>
    expect(detect('alex@example.com')[0]?.severity).toBe('low'));
  it('rejects incomplete email', () => expect(types('alex@local')).toEqual([]));
  it('detects formatted US telephone', () =>
    expect(types('Call (303) 555-0142')).toContain('phone'));
  it('detects E164 international telephone', () =>
    expect(types('Call +442079460958')).toContain('phone'));
  it('ignores generic unformatted 10 digit number', () =>
    expect(types('Order 3035550142')).toEqual([]));
  it.each(['4111111111111111', '4111 1111 1111 1111', '5555-5555-5555-4444', '378282246310005'])(
    'validates card %s',
    (text) => expect(luhn(text)).toBe(true),
  );
  it.each(['4111111111111112', '0000000000000000', '12345'])('rejects non-card %s', (text) =>
    expect(luhn(text)).toBe(false),
  );
  it('finds card in natural text', () =>
    expect(types('Card: 4111 1111 1111 1111.')).toContain('payment_card'));
  it('ignores 20 digit card-like run', () =>
    expect(types('41111111111111111111')).not.toContain('payment_card'));
  it.each([
    'password = ClinicDemoOnly123!',
    'password is ClinicDemoOnly123!',
    '"password": "ClinicDemoOnly123!"',
  ])('detects assignment %s', (text) => expect(types(text)).toContain('password'));
  it('ignores password policy context', () =>
    expect(types('Our password policy requires employees to use strong passwords.')).toEqual([]));
  it('redacts the entire quoted passphrase', () => {
    const text = 'password is "fictional clinic passphrase only"';
    expect(redact(text, detect(text))).toBe('password is "[REDACTED_PASSWORD]"');
  });
  it.each(['required', 'missing', 'incorrect'])('ignores unquoted password status %s', (value) =>
    expect(types(`The password is ${value} for this form.`)).toEqual([]),
  );
  it('treats a quoted status word as a credential', () =>
    expect(types('password = "required"')).toContain('password'));
  it('redacts punctuation in a quoted password', () => {
    const text = 'password = "ClinicDemoOnly123!"';
    expect(redact(text, detect(text))).toBe('password = "[REDACTED_PASSWORD]"');
  });
  it('redacts an entire long assigned token', () => {
    const text = `api_key = ${'x'.repeat(500)}`;
    expect(redact(text, detect(text))).toBe('api_key = [REDACTED_API_KEY]');
  });
  it('detects a context-labeled spaced SSN', () =>
    expect(types('SSN: 123 45 6789')).toContain('ssn'));
  it('detects a context-labeled Unicode-hyphen SSN', () =>
    expect(types('SSN: 123‑45‑6789')).toContain('ssn'));
  it('detects a context-labeled compact phone', () =>
    expect(types('Telephone: 3035550142')).toContain('phone'));
  it('ignores SSN explanation', () => expect(types('Explain what an SSN is.')).toEqual([]));
  it('ignores placeholder after redaction', () =>
    expect(types('password = [REDACTED_PASSWORD]')).toEqual([]));
  it('detects synthetic token', () =>
    expect(types('BOUNDRY_TEST_TOKEN_0123456789ABCDEF')).toContain('api_key'));
  it('detects GitHub format', () => expect(types(`ghp_${'a'.repeat(36)}`)).toContain('api_key'));
  it('detects AWS identifier format', () =>
    expect(types('AKIAIOSFODNN7EXAMPLE')).toContain('api_key'));
  it('detects generic explicit API assignment', () =>
    expect(types('api_key = fictional_key_value_012345')).toContain('api_key'));
  it('detects bearer tokens', () =>
    expect(types('Authorization: Bearer fictional.test.token012345')).toContain('bearer_token'));
  it('detects private key block', () =>
    expect(types('-----BEGIN PRIVATE KEY-----\nSYNTHETIC\n-----END PRIVATE KEY-----')).toContain(
      'private_key',
    ));
  it('detects incomplete private key block', () =>
    expect(types('-----BEGIN RSA PRIVATE KEY-----\nSYNTHETIC')).toContain('private_key'));
  it('finds repeated SSNs', () =>
    expect(detect('123-45-6789 123-45-6789').filter((f) => f.type === 'ssn')).toHaveLength(2));
  it('returns structured findings without sensitive values', () => {
    const [f] = detect('SSN: 123-45-6789');
    expect(f).toMatchObject({
      start: 5,
      end: 16,
      type: 'ssn',
      confidence: 'high',
      ruleId: 'us-ssn',
    });
    expect(JSON.stringify(f)).not.toContain('123-45-6789');
  });
  it('preserves Unicode offsets', () => {
    const text = '😀 İ Customer: 123-45-6789';
    const [f] = detect(text);
    expect(text.slice(f!.start, f!.end)).toBe('123-45-6789');
  });
  it('detects organization identifiers and literals', () =>
    expect(
      detect('CUST-1042 EMP-404 Project Juniper', DEFAULT_POLICY.organizationRules).map(
        (f) => f.type,
      ),
    ).toEqual(['customer_id', 'employee_id', 'project']));
  it('uses literal rules without evaluating regex', () =>
    expect(
      detect('private.*plan', [
        { id: 'literal', kind: 'literal', type: 'project', value: 'private.*plan' },
      ]),
    ).toHaveLength(1));
  it('preserves Unicode offsets for org rules', () => {
    const text = 'İ 😀 PROJECT JUNIPER';
    const [f] = detect(text, DEFAULT_POLICY.organizationRules);
    expect(text.slice(f!.start, f!.end)).toBe('PROJECT JUNIPER');
  });
  it('does not match identifier prefix alone', () =>
    expect(detect('CUST-', DEFAULT_POLICY.organizationRules)).toEqual([]));
  it('does not match organization term inside another word', () =>
    expect(detect('XCUST-1042', DEFAULT_POLICY.organizationRules)).toEqual([]));
  it('accepts an empty prompt', () => expect(detect('')).toEqual([]));
  it('handles ordinary long prompts', () => expect(detect('a '.repeat(40_000))).toEqual([]));
  it('enforces scan bound', () =>
    expect(() => detect('a'.repeat(MAX_PROMPT_LENGTH + 1))).toThrow(RangeError));
});

describe('policy', () => {
  it('allows ordinary public text', () => expect(evaluatePolicy([], DEFAULT_POLICY)).toBe('ALLOW'));
  it('warns on email', () =>
    expect(evaluatePolicy(detect('alex@example.com'), DEFAULT_POLICY)).toBe('WARN'));
  it('blocks SSN', () =>
    expect(evaluatePolicy(detect('123-45-6789'), DEFAULT_POLICY)).toBe('BLOCK'));
  it('requires card redaction', () =>
    expect(evaluatePolicy(detect('4111111111111111'), DEFAULT_POLICY)).toBe('REDACT'));
  it('BLOCK wins over WARN and REDACT', () =>
    expect(assess('alex@example.com 123-45-6789 CUST-12', DEFAULT_POLICY).decision).toBe('BLOCK'));
  it('REDACT wins over WARN', () =>
    expect(assess('alex@example.com CUST-12', DEFAULT_POLICY).decision).toBe('REDACT'));
  it('supports organization override', () => {
    const p = parsePolicy({ organization: 'Clinic', policies: { email: 'ALLOW' } });
    expect(assess('alex@example.com', p).decision).toBe('ALLOW');
    expect(p.policies.ssn).toBe('BLOCK');
  });
  it.each([
    null,
    [],
    {},
    { organization: 'Clinic', policies: { ssn: 'allow' } },
    { organization: 'Clinic', policies: { typo: 'ALLOW' } },
    { organization: 'Clinic', policies: {}, surprise: true },
  ])('rejects invalid configuration %#', (x) => expect(() => parsePolicy(x)).toThrow());
  it('uses safe defaults for invalid configuration', () =>
    expect(
      safePolicy({ organization: 'Clinic', policies: { ssn: 'ALLOW', api_key: 'invalid' } }),
    ).toEqual(DEFAULT_POLICY));
  it('rejects regex-like identifier prefixes', () =>
    expect(() =>
      parsePolicy({
        organization: 'Clinic',
        policies: {},
        organizationRules: [{ id: 'bad', type: 'customer_id', kind: 'identifier', value: '.*+' }],
      }),
    ).toThrow());
  it('rejects duplicate rule ids', () =>
    expect(() =>
      parsePolicy({
        ...DEFAULT_POLICY,
        organizationRules: [
          DEFAULT_POLICY.organizationRules[0],
          DEFAULT_POLICY.organizationRules[0],
        ],
      }),
    ).toThrow());
  it('does not modify defaults on parse', () => {
    const p = parsePolicy(DEFAULT_POLICY);
    p.policies.ssn = 'ALLOW';
    expect(DEFAULT_POLICY.policies.ssn).toBe('BLOCK');
  });
  it('blocks too-long assessment', () =>
    expect(assess('a'.repeat(MAX_PROMPT_LENGTH + 1), DEFAULT_POLICY)).toEqual({
      decision: 'BLOCK',
      findings: [],
      reason: 'too_long',
    }));
});

describe('redaction', () => {
  it('preserves unmodified text', () => expect(redact('public text', [])).toBe('public text'));
  it('replaces a single sensitive value', () => {
    const text = 'SSN: 123-45-6789.';
    expect(redact(text, detect(text))).toBe('SSN: [REDACTED_SSN].');
  });
  it('handles repeated values', () => {
    const text = '123-45-6789 / 123-45-6789';
    expect(redact(text, detect(text))).toBe('[REDACTED_SSN] / [REDACTED_SSN]');
  });
  it('merges overlapping ranges without duplication', () =>
    expect(redact('abcdefghij', [finding(2, 7), finding(5, 9, 'api_key')])).toBe(
      'ab[REDACTED_SENSITIVE]j',
    ));
  it('handles containment regardless of input order', () =>
    expect(redact('abcdefghij', [finding(3, 5), finding(1, 9)])).toBe('a[REDACTED_SSN]j'));
  it('keeps adjacent matches separate', () =>
    expect(redact('abcdef', [finding(0, 3), finding(3, 6, 'email')])).toBe(
      '[REDACTED_SSN][REDACTED_EMAIL]',
    ));
  it('does not redact an undetected name', () => {
    const text = 'John Smith SSN: 123-45-6789';
    expect(redact(text, detect(text))).toBe('John Smith SSN: [REDACTED_SSN]');
  });
  it('is idempotent when re-detected', () => {
    const text = 'password = ClinicDemoOnly123!';
    const output = redact(text, detect(text));
    expect(redact(output, detect(output))).toBe(output);
  });
  it.each([finding(-1, 3), finding(0, 99), finding(3, 2), finding(1.5, 3)])(
    'rejects invalid ranges %#',
    (f) => expect(() => redact('abc', [f])).toThrow(RangeError),
  );
  it('preserves Unicode around redaction', () => {
    const text = '😀 123-45-6789 中文';
    expect(redact(text, detect(text))).toBe('😀 [REDACTED_SSN] 中文');
  });
});
