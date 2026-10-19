import { LABELS, type OrganizationRule, type SensitiveDataType, type SensitiveFinding } from './types';

export const MAX_PROMPT_LENGTH = 100_000;
export function luhn(value: string): boolean {
  const digits = value.replace(/[ -]/g, '');
  if (!/^\d{13,19}$/.test(digits) || /^(\d)\1+$/.test(digits)) return false;
  let sum = 0;
  let double = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let n = Number(digits[i]);
    if (double) { n *= 2; if (n > 9) n -= 9; }
    sum += n;
    double = !double;
  }
  return sum % 10 === 0;
}

/** All ranges use UTF-16 offsets, matching JS string slicing and DOM text values. */
export function detect(text: string, organizationRules: OrganizationRule[] = []): SensitiveFinding[] {
  if (text.length > MAX_PROMPT_LENGTH) throw new RangeError('Prompt exceeds local scan limit.');
  const findings: SensitiveFinding[] = [];
  const add = (type: SensitiveDataType, start: number, end: number, ruleId: string, confidence: SensitiveFinding['confidence'] = 'high') => {
    if (end <= start || findings.some(f => f.type === type && f.start === start && f.end === end)) return;
    const critical = ['password', 'api_key', 'bearer_token', 'private_key'].includes(type);
    findings.push({ id: `${ruleId}:${start}:${end}`, type, start, end, confidence, severity: critical ? 'critical' : ['ssn','payment_card','customer_id','employee_id'].includes(type) ? 'high' : 'low', ruleId, explanation: `${LABELS[type]} detected locally. Review before sharing.` });
  };
  for (const m of text.matchAll(/(?<!\d)(\d{3})-(\d{2})-(\d{4})(?!\d)/g)) {
    if (m[1] !== '000' && m[1] !== '666' && Number(m[1]) < 900 && m[2] !== '00' && m[3] !== '0000') add('ssn', m.index, m.index + m[0].length, 'us-ssn');
  }
  // Compact SSNs require explicit context; generic nine-digit numbers are not classified.
  for (const m of text.matchAll(/\b(?:SSN|social security(?: number)?)\s*[:=]?\s*(\d{9})(?!\d)/gi)) {
    const v = m[1]!;
    if (!['000','666'].includes(v.slice(0,3)) && Number(v.slice(0,3)) < 900 && v.slice(3,5) !== '00' && v.slice(5) !== '0000') add('ssn', m.index + m[0].lastIndexOf(v), m.index + m[0].length, 'context-ssn');
  }
  for (const m of text.matchAll(/\b[A-Z0-9._%+-]{1,64}@[A-Z0-9](?:[A-Z0-9-]{0,61}[A-Z0-9])?(?:\.[A-Z0-9](?:[A-Z0-9-]{0,61}[A-Z0-9])?){1,8}\b/gi)) add('email', m.index, m.index + m[0].length, 'email', 'medium');
  for (const m of text.matchAll(/(?<![\d\w])(?:\+1[ .-]?)?(?:\([2-9]\d{2}\)|[2-9]\d{2})[ .-][2-9]\d{2}[ .-]\d{4}(?!\d)|(?<![\d\w])\+[2-9]\d{9,14}(?!\d)/g)) add('phone', m.index, m.index + m[0].length, 'identifiable-phone', 'medium');
  for (const m of text.matchAll(/(?<!\d)(?<!\d[ -])\d(?:[ -]?\d){12,18}(?![ -]?\d)/g)) {
    if (luhn(m[0])) add('payment_card', m.index, m.index + m[0].length, 'luhn-card');
  }
  for (const m of text.matchAll(/\b(?:password|passwd|pwd)["']?\s*(?:=|:|\bis\b)\s*["']?([^\s"'`,;<>]{6,128})/gi)) {
    const value = m[1]!.replace(/[.!?]+$/, '');
    if (!/^(?:\[REDACTED_|policy\b|requires?\b|example\b|undefined\b|null\b|false\b|true\b)/i.test(value)) {
      const start = m.index + m[0].lastIndexOf(m[1]!);
      add('password', start, start + value.length, 'password-assignment');
    }
  }
  const secretPatterns = [
    /\bgh[pousr]_[A-Za-z0-9]{36,255}\b/g,
    /\bgithub_pat_[A-Za-z0-9_]{22,255}\b/g,
    /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g,
    /\bsk-(?:proj-|ant-api\d{2}-)?[A-Za-z0-9_-]{20,180}\b/g,
    /\bxox[baprs]-[A-Za-z0-9-]{16,200}\b/g,
    /\bBOUNDRY_TEST_TOKEN_[A-Z0-9]{16,64}\b/g,
  ];
  secretPatterns.forEach((pattern, i) => {
    for (const m of text.matchAll(pattern)) add('api_key', m.index, m.index + m[0].length, `known-secret-${i}`);
  });
  for (const m of text.matchAll(/\b(?:api[_ -]?(?:key|token)|access[_ -]?token|client[_ -]?secret)["']?\s*(?:=|:|\bis\b)\s*["']?([A-Za-z0-9_./+~=-]{12,256})/gi)) {
    const start = m.index + m[0].lastIndexOf(m[1]!);
    add('api_key', start, start + m[1]!.length, 'assigned-secret');
  }
  for (const m of text.matchAll(/\bBearer\s+([A-Za-z0-9_./+~=-]{12,2048})/gi)) {
    const start = m.index + m[0].indexOf(m[1]!);
    add('bearer_token', start, start + m[1]!.length, 'bearer');
  }
  for (const m of text.matchAll(/-----BEGIN (?:RSA |EC |OPENSSH |DSA |ENCRYPTED )?PRIVATE KEY-----/g)) {
    const endMarker = m[0].replace('BEGIN', 'END');
    const end = text.indexOf(endMarker, m.index + m[0].length);
    add('private_key', m.index, end < 0 ? text.length : end + endMarker.length, 'private-key-block');
  }
  // Index-preserving ASCII folding: Unicode lowercasing can change string length.
  const folded = text.replace(/[A-Z]/g, c => c.toLowerCase());
  for (const rule of organizationRules) {
    const term = rule.value.replace(/[A-Z]/g, c => c.toLowerCase());
    let offset = 0;
    while (offset < text.length) {
      const start = folded.indexOf(term, offset);
      if (start < 0) break;
      let end = start + term.length;
      if (rule.kind === 'identifier') {
        while (end < text.length && /[0-9]/.test(text[end]!)) end++;
      }
      if ((rule.kind === 'literal' || end > start + term.length) && (start === 0 || !/[\w]/.test(text[start-1]!)) && (end === text.length || !/[\w]/.test(text[end]!))) add(rule.type, start, end, `org-${rule.id}`, 'medium');
      offset = Math.max(end, start + 1);
    }
  }
  return findings.sort((a,b) => a.start - b.start || b.end - a.end || a.type.localeCompare(b.type));
}
