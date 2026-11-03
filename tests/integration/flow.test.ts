import { expect, it } from 'vitest';
import { assessDemo as assess } from '../../src/profile';
import { redact } from '../../src/core/redactor';
import { scenarios } from '../../demo/scenarios';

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
