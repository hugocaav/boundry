export const scenarios = [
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
