import { expect, it } from 'vitest';
import { assess } from '../../src/core/assess';
import { DEFAULT_POLICY } from '../../src/core/policy';
import { redact } from '../../src/core/redactor';
import { scenarios } from '../../demo/scenarios';

it.each(scenarios)('evaluates fixture: $name', (scenario) => {
  const original = assess(scenario.text, DEFAULT_POLICY);
  expect(original.decision).toBe(scenario.expected);
  if (original.decision !== 'ALLOW') {
    const sanitized = redact(scenario.text, original.findings);
    expect(assess(sanitized, DEFAULT_POLICY).decision).toBe('ALLOW');
    for (const finding of original.findings)
      expect(sanitized).not.toContain(scenario.text.slice(finding.start, finding.end));
  }
});
it('does not assume partial redaction resolves other blocking findings', () => {
  const text = 'SSN: 123-45-6789 password = ClinicDemoOnly123!';
  const before = assess(text, DEFAULT_POLICY);
  const partial = redact(
    text,
    before.findings.filter((f) => f.type === 'ssn'),
  );
  expect(assess(partial, DEFAULT_POLICY).decision).toBe('BLOCK');
});
