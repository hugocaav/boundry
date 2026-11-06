export const DATA_TYPES = [
  'ssn',
  'token',
  'email',
  'phone',
  'payment_card',
  'password',
  'api_key',
  'bearer_token',
  'private_key',
  'customer_id',
  'employee_id',
  'project',
  'confidential',
] as const;
export type SensitiveDataType = (typeof DATA_TYPES)[number];
export type Decision = 'ALLOW' | 'WARN' | 'REDACT' | 'BLOCK';
export interface SensitiveFinding {
  id: string;
  type: SensitiveDataType;
  start: number;
  end: number;
  confidence: 'low' | 'medium' | 'high';
  severity: 'low' | 'medium' | 'high' | 'critical';
  ruleId: string;
  explanation: string;
}
export interface OrganizationRule {
  id: string;
  type: 'customer_id' | 'employee_id' | 'project' | 'confidential';
  kind: 'literal' | 'identifier';
  value: string;
}
export interface PolicyConfig {
  organization: string;
  policies: Record<SensitiveDataType, Decision>;
  organizationRules: OrganizationRule[];
}
export interface Assessment {
  decision: Decision;
  findings: SensitiveFinding[];
  reason?:
    | 'too_long'
    | 'scan_error'
    | 'attachments'
    | 'sync_error'
    | 'send_timeout'
    | 'unavailable'
    | 'file_sensitive'
    | 'file_review'
    | 'file_unscannable'
    | 'file_incomplete';
}
export const LABELS: Record<SensitiveDataType, string> = {
  ssn: 'Social Security number',
  token: 'Token',
  email: 'Email address',
  phone: 'Telephone number',
  payment_card: 'Payment card number',
  password: 'Password assignment',
  api_key: 'API key or access token',
  bearer_token: 'Bearer token',
  private_key: 'Private authentication key',
  customer_id: 'Customer identifier',
  employee_id: 'Employee identifier',
  project: 'Internal project',
  confidential: 'Confidential label',
};
