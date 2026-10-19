export const scenarios = [
  {
    name: 'Safe question',
    expected: 'ALLOW',
    text: 'Explain the difference between encryption and hashing.',
  },
  { name: 'Customer SSN', expected: 'BLOCK', text: 'Customer SSN: 123-45-6789.' },
  {
    name: 'Synthetic credential',
    expected: 'BLOCK',
    text: 'My production API token is BOUNDRY_TEST_TOKEN_0123456789ABCDEF. Help me use it.',
  },
  {
    name: 'Customer identifier',
    expected: 'REDACT',
    text: 'Please summarize this customer account: CUST-1042.',
  },
  {
    name: 'Password policy',
    expected: 'ALLOW',
    text: 'Our password policy requires employees to use strong passwords.',
  },
  {
    name: 'Multiple findings',
    expected: 'BLOCK',
    text: 'Fictional record: SSN 123-45-6789, email alex@example.com, password = ClinicDemoOnly123!',
  },
  {
    name: 'Email warning',
    expected: 'WARN',
    text: 'Draft a reply to alex@example.com about our opening hours.',
  },
  {
    name: 'Payment card',
    expected: 'REDACT',
    text: 'Fictional payment card: 4111 1111 1111 1111.',
  },
] as const;
