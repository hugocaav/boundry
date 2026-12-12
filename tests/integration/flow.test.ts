import { expect, it } from 'vitest';
import { assessDemo as assess } from '../../src/profile';
import { redact } from '../../src/core/redactor';

const scenarios = [
  {
    name: 'Safe question',
    expected: 'ALLOW',
    text: 'Explain the difference between encryption and hashing.',
  },
  { name: 'Customer SSN', expected: 'BLOCK', text: 'Customer SSN: 123-45-6789.' },
  {
    name: 'Synthetic token',
    expected: 'BLOCK',
    text: 'My API token is BOUNDRY_TEST_TOKEN_0123456789ABCDEF. Help me use it.',
  },
  {
    name: 'Email warning',
    expected: 'WARN',
    text: 'Draft a reply to alex@example.com about our opening hours.',
  },
  {
    name: 'Possible token',
    expected: 'BLOCK',
    text: 'Review this value: kR7mQ2vN9xL4pT8cW6yH3sD5.',
  },
  {
    name: 'Multiple findings',
    expected: 'BLOCK',
    text: 'Fictional record: SSN 123-45-6789, email alex@example.com, token BOUNDRY_TEST_TOKEN_0123456789ABCDEF.',
  },
] as const;

it.each(scenarios)('evaluates fixture: $name', (scenario) => {
  const original = assess(scenario.text);
  expect(original.decision).toBe(scenario.expected);
  if (original.decision !== 'ALLOW') {
    const sanitized = redact(scenario.text, original.findings);
    expect(assess(sanitized).decision).toBe('ALLOW');
    for (const finding of original.findings)
      expect(sanitized).not.toContain(scenario.text.slice(finding.start, finding.end));
  }
});

it('does not assume partial redaction resolves other blocking findings', () => {
  const text = 'SSN: 123-45-6789 token BOUNDRY_TEST_TOKEN_0123456789ABCDEF';
  const before = assess(text);
  const partial = redact(
    text,
    before.findings.filter((f) => f.type === 'ssn'),
  );
  expect(assess(partial).decision).toBe('BLOCK');
});
