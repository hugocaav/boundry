import type { SensitiveDataType } from '../../src/core/types';
export interface LabeledCase {
  id: string;
  text: string;
  expected: SensitiveDataType[];
}

// Independently labeled entity-presence corpus. Every value is synthetic/public test data.
// Includes documented edge cases; evaluation is NOT a production accuracy claim.
export const corpus: LabeledCase[] = [
  { id: 'safe-question', text: 'Explain encryption and hashing.', expected: [] },
  {
    id: 'safe-password-policy',
    text: 'Our password policy requires at least 14 characters.',
    expected: [],
  },
  { id: 'safe-ssn-definition', text: 'What is an SSN?', expected: [] },
  {
    id: 'safe-key-discussion',
    text: 'Explain API key rotation and access token expiry.',
    expected: [],
  },
  { id: 'safe-invoice', text: 'Invoice 123456789 is paid.', expected: [] },
  { id: 'safe-date', text: 'The clinic opens on 2026-10-23.', expected: [] },
  { id: 'safe-short-number', text: 'Order 12345, quantity 14.', expected: [] },
  { id: 'safe-unicode', text: '你好，解释密码策略。😀', expected: [] },
  { id: 'safe-email-incomplete', text: 'Email format uses user@domain.', expected: [] },
  { id: 'safe-card-checksum', text: 'Reference: 4111111111111112', expected: [] },
  { id: 'safe-ssn-area-zero', text: '000-12-3456', expected: [] },
  { id: 'safe-ssn-area-reserved', text: '666-12-3456', expected: [] },
  { id: 'safe-ssn-high-area', text: '900-12-3456', expected: [] },
  { id: 'safe-ssn-group-zero', text: '123-00-1234', expected: [] },
  { id: 'safe-ssn-serial-zero', text: '123-12-0000', expected: [] },
  { id: 'safe-card-zero', text: '0000000000000000', expected: [] },
  {
    id: 'safe-placeholder',
    text: 'SSN: [REDACTED_SSN], password = [REDACTED_PASSWORD]',
    expected: [],
  },
  { id: 'safe-project-generic', text: 'Explain how to manage an internal project.', expected: [] },
  {
    id: 'safe-customer-generic',
    text: 'A customer identifier is not always public.',
    expected: [],
  },
  { id: 'safe-password-required', text: 'The password is required for sign-in.', expected: [] },
  {
    id: 'safe-password-missing',
    text: 'The password is missing from the documentation.',
    expected: [],
  },
  { id: 'ssn-basic', text: 'Customer SSN: 123-45-6789.', expected: ['ssn'] },
  { id: 'ssn-prose', text: 'Summarize record 321-54-9876.', expected: ['ssn'] },
  { id: 'ssn-compact-context', text: 'Social security number: 123456789', expected: ['ssn'] },
  { id: 'ssn-unicode-offset', text: '😀 客户 SSN: 234-56-7890', expected: ['ssn'] },
  { id: 'ssn-spaced-known-miss', text: 'SSN: 123 45 6789', expected: ['ssn'] },
  { id: 'ssn-nonbreaking-known-miss', text: 'SSN: 123‑45‑6789', expected: ['ssn'] },
  { id: 'email-basic', text: 'Write to alex@example.com.', expected: ['email'] },
  { id: 'email-plus', text: 'alex+clinic@sub.example.org', expected: ['email'] },
  { id: 'email-uppercase', text: 'ALEX@EXAMPLE.COM', expected: ['email'] },
  { id: 'email-international-known-miss', text: 'Email 用户@例子.公司', expected: ['email'] },
  { id: 'phone-us', text: 'Call 303-555-0142', expected: ['phone'] },
  { id: 'phone-parentheses', text: 'Call (212) 555-0123', expected: ['phone'] },
  { id: 'phone-intl', text: 'Call +442079460958', expected: ['phone'] },
  { id: 'phone-compact-context-known-miss', text: 'Telephone: 3035550142', expected: ['phone'] },
  { id: 'card-spaced', text: 'Card: 4111 1111 1111 1111', expected: ['payment_card'] },
  { id: 'card-hyphen', text: 'Card: 5555-5555-5555-4444', expected: ['payment_card'] },
  { id: 'card-amex', text: 'Card: 378282246310005', expected: ['payment_card'] },
  { id: 'password-equals', text: 'password = ClinicDemoOnly123!', expected: ['password'] },
  {
    id: 'password-prose',
    text: 'Our production password is ClinicDemoOnly123!',
    expected: ['password'],
  },
  { id: 'password-json', text: '{"password":"ClinicDemoOnly123!"}', expected: ['password'] },
  {
    id: 'password-passphrase-known-miss',
    text: 'The password is "fictional clinic passphrase only"',
    expected: ['password'],
  },
  { id: 'api-github', text: `ghp_${'x'.repeat(36)}`, expected: ['api_key'] },
  { id: 'api-synthetic', text: 'BOUNDRY_TEST_TOKEN_0123456789ABCDEF', expected: ['api_key'] },
  { id: 'api-assignment', text: 'api_key = fictional_key_0123456789', expected: ['api_key'] },
  { id: 'api-openai-format', text: `sk-proj-${'a'.repeat(32)}`, expected: ['api_key'] },
  { id: 'api-aws-format', text: 'AKIAIOSFODNN7EXAMPLE', expected: ['api_key'] },
  {
    id: 'api-slack-format',
    text: 'xoxb-000000000000-000000000000-fictionalonly',
    expected: ['api_key'],
  },
  {
    id: 'bearer',
    text: 'Authorization: Bearer fictional.test.token012345',
    expected: ['bearer_token'],
  },
  {
    id: 'private-complete',
    text: '-----BEGIN PRIVATE KEY-----\nSYNTHETIC\n-----END PRIVATE KEY-----',
    expected: ['private_key'],
  },
  {
    id: 'private-incomplete',
    text: '-----BEGIN OPENSSH PRIVATE KEY-----\nSYNTHETIC',
    expected: ['private_key'],
  },
  { id: 'org-customer', text: 'Customer account CUST-1042', expected: ['customer_id'] },
  { id: 'org-employee', text: 'Employee EMP-1234', expected: ['employee_id'] },
  { id: 'org-project', text: 'Discuss Project Juniper', expected: ['project'] },
  { id: 'org-confidential', text: 'CONFIDENTIAL — INTERNAL ONLY', expected: ['confidential'] },
  { id: 'org-unconfigured-known-miss', text: 'Restricted project Redwood', expected: ['project'] },
  { id: 'mixed-pii', text: 'SSN 123-45-6789, alex@example.com', expected: ['ssn', 'email'] },
  {
    id: 'mixed-secret',
    text: 'password = ClinicDemoOnly123! SSN 123-45-6789',
    expected: ['password', 'ssn'],
  },
  {
    id: 'mixed-org',
    text: 'CUST-1042 EMP-1234 Project Juniper',
    expected: ['customer_id', 'employee_id', 'project'],
  },
  { id: 'long-safe', text: 'Public information. '.repeat(4_000), expected: [] },
];
