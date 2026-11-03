import {
  DATA_TYPES,
  type Decision,
  type OrganizationRule,
  type PolicyConfig,
  type SensitiveFinding,
} from './types';

export const DEFAULT_POLICY: PolicyConfig = {
  organization: 'Demo Organization',
  policies: {
    ssn: 'BLOCK',
    token: 'BLOCK',
    email: 'WARN',
    phone: 'WARN',
    payment_card: 'REDACT',
    password: 'BLOCK',
    api_key: 'BLOCK',
    bearer_token: 'BLOCK',
    private_key: 'BLOCK',
    customer_id: 'REDACT',
    employee_id: 'REDACT',
    project: 'WARN',
    confidential: 'WARN',
  },
  organizationRules: [
    { id: 'demo-customer', type: 'customer_id', kind: 'identifier', value: 'CUST-' },
    { id: 'demo-employee', type: 'employee_id', kind: 'identifier', value: 'EMP-' },
    { id: 'demo-project', type: 'project', kind: 'literal', value: 'Project Juniper' },
    {
      id: 'demo-confidential',
      type: 'confidential',
      kind: 'literal',
      value: 'CONFIDENTIAL — INTERNAL ONLY',
    },
  ],
};
const decisions: Decision[] = ['ALLOW', 'WARN', 'REDACT', 'BLOCK'];
const rank: Record<Decision, number> = { ALLOW: 0, WARN: 1, REDACT: 2, BLOCK: 3 };
const record = (x: unknown): x is Record<string, unknown> =>
  typeof x === 'object' && x !== null && !Array.isArray(x);

/** Reject malformed configuration as a whole; never silently accept a weakened subset. */
export function parsePolicy(input: unknown): PolicyConfig {
  if (
    !record(input) ||
    Object.keys(input).some((k) => !['organization', 'policies', 'organizationRules'].includes(k))
  )
    throw new Error('Unknown policy fields.');
  if (
    typeof input.organization !== 'string' ||
    !input.organization.trim() ||
    input.organization.length > 100
  )
    throw new Error('Organization must be 1–100 characters.');
  if (!record(input.policies)) throw new Error('policies must be an object.');
  const policies = { ...DEFAULT_POLICY.policies };
  for (const [key, value] of Object.entries(input.policies)) {
    if (
      !DATA_TYPES.includes(key as (typeof DATA_TYPES)[number]) ||
      !decisions.includes(value as Decision)
    )
      throw new Error('Unknown category or decision.');
    policies[key as (typeof DATA_TYPES)[number]] = value as Decision;
  }
  const rules = input.organizationRules ?? DEFAULT_POLICY.organizationRules;
  if (!Array.isArray(rules) || rules.length > 32)
    throw new Error('Use at most 32 organization rules.');
  const ids = new Set<string>();
  const organizationRules: OrganizationRule[] = rules.map((r: unknown) => {
    if (
      !record(r) ||
      Object.keys(r).some((k) => !['id', 'type', 'kind', 'value'].includes(k)) ||
      typeof r.id !== 'string' ||
      !/^[a-z0-9_-]{1,48}$/i.test(r.id) ||
      ids.has(r.id) ||
      !['customer_id', 'employee_id', 'project', 'confidential'].includes(String(r.type)) ||
      !['literal', 'identifier'].includes(String(r.kind)) ||
      typeof r.value !== 'string' ||
      r.value.trim().length < 3 ||
      r.value.length > 100 ||
      /[\r\n\u0000]/.test(r.value)
    )
      throw new Error('Invalid organization rule. Use unique IDs and terms of 3–100 characters.');
    if (r.kind === 'identifier' && !/^[a-z][a-z0-9_-]{2,31}$/i.test(r.value))
      throw new Error(
        'Identifier prefixes must use 3–32 ASCII letters, digits, underscores or hyphens.',
      );
    ids.add(r.id);
    return {
      id: r.id,
      type: r.type as OrganizationRule['type'],
      kind: r.kind as OrganizationRule['kind'],
      value: r.value,
    };
  });
  return { organization: input.organization.trim(), policies, organizationRules };
}

export function safePolicy(input: unknown): PolicyConfig {
  try {
    return parsePolicy(input);
  } catch {
    return structuredClone(DEFAULT_POLICY);
  }
}

export function evaluatePolicy(findings: SensitiveFinding[], config: PolicyConfig): Decision {
  return findings.reduce<Decision>((result, finding) => {
    const action = config.policies[finding.type] ?? 'BLOCK';
    return rank[action] > rank[result] ? action : result;
  }, 'ALLOW');
}
