import { detect, MAX_PROMPT_LENGTH } from './core/detector';
import type { Assessment, Decision, SensitiveFinding } from './core/types';
import { scanCompliancePacks, type PackId } from './compliance/packs';
// Fixed product policy. Company terms come from Settings and only warn.
export const POLICY = {
  ssn: 'BLOCK',
  token: 'BLOCK',
  password: 'BLOCK',
  private_key: 'BLOCK',
  payment_card: 'BLOCK',
  email: 'WARN',
  phone: 'WARN',
  confidential: 'WARN',
} as const satisfies Record<string, Decision>;
export const CATEGORIES = Object.keys(POLICY) as (keyof typeof POLICY)[];
export type DemoCategory = (typeof CATEGORIES)[number];
export function assessDemo(
  text: string,
  terms: readonly string[] = [],
  packs: readonly PackId[] = [],
): Assessment {
  if (text.length > MAX_PROMPT_LENGTH)
    return { decision: 'BLOCK', findings: [], reason: 'too_long' };
  try {
    const rules = terms.map((value, i) => ({
      id: `term-${i}`,
      type: 'confidential' as const,
      kind: 'literal' as const,
      value,
    }));
    const findings = detect(text, rules).map((f) => ({
      ...f,
      type: (['api_key', 'bearer_token'].includes(f.type)
        ? 'token'
        : f.type) as SensitiveFinding['type'],
    }));
    const add = (
      start: number,
      end: number,
      ruleId: string,
      confidence: SensitiveFinding['confidence'],
    ) => {
      // Secret-like spans already covered (e.g. lines inside a private key) are not repeated.
      if (findings.some((f) => f.type !== 'email' && f.start <= start && f.end >= end)) return;
      findings.push({
        id: `${ruleId}:${start}:${end}`,
        type: 'token',
        start,
        end,
        ruleId,
        confidence,
        severity: 'critical',
        explanation: 'Possible token detected locally. Review before sharing.',
      });
    };
    // Explicit credential context wins over heuristic exclusions such as URLs.
    // The label must directly precede the operator: "token expiry is …" is prose, not an assignment.
    for (const m of text.matchAll(
      /\b(?:api[_ -]?(?:key|token)|access[_ -]?token|client[_ -]?secret|token|credential|secret|credencial|secreto|clave(?: de)? api|token de acceso)\b["']?[ \t]*(?:=|:|\bis\b|\bes\b)\s*:?\s*[("']?([^\s"'`,;<>(){}\u005b\u005d]{12,})/giu,
    )) {
      const start = m.index + m[0].lastIndexOf(m[1]!);
      const value = /["']/.test(text[start - 1] ?? '') ? m[1]! : m[1]!.replace(/[.!?]+$/, '');
      if (value.length >= 12) add(start, start + value.length, 'assigned-token', 'high');
    }
    // A credential word directly followed by its value, without "=", ":" or "is" ("my api key
    // aB3dE4fG5hI6"). Without an operator the value itself must look random: 12+ characters
    // mixing upper case, lower case and digits, so prose ("token expiry", "secret Santa") is not.
    for (const m of text.matchAll(
      /\b(api[_ -]?(?:key|token)|access[_ -]?token|client[_ -]?secret|token|credential|secret|password|passwd|pwd|credencial|secreto|contraseña|clave(?: de)? api|token de acceso)[ \t]+([A-Za-z0-9_./+~=-]{12,})(?![A-Za-z0-9_./+~=-])/giu,
    )) {
      const value = m[2]!.replace(/[.!?]+$/, '');
      // Identifiers ("GetUserById2025") are mostly words and a path starts like one ("./Users/…");
      // base64 secrets may contain "/" anywhere else. After a password word any mixed value
      // counts: passwords are often word-like ("Summer2025Garden").
      const password = /^(?:password|passwd|pwd|contraseña)$/iu.test(m[1]!);
      const wordy = [...value.matchAll(/[A-Z][a-z]+|[a-z]{3,}/g)].reduce(
        (n, w) => n + w[0].length,
        0,
      );
      if (
        value.length >= 12 &&
        /[A-Z]/.test(value) &&
        /[a-z]/.test(value) &&
        /\d/.test(value) &&
        !/^(?:\.{1,2}[/\\]|~[/\\]|[/\\])/.test(value) &&
        (password || wordy / value.length < 0.5)
      ) {
        const start = m.index + m[0].length - m[2]!.length;
        add(start, start + value.length, 'labelled-token', 'high');
      }
    }
    for (const m of text.matchAll(
      /(?<![A-Za-z0-9_-])[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}(?![A-Za-z0-9_-])/g,
    )) {
      try {
        const header = JSON.parse(atob(m[0].split('.')[0]!.replace(/-/g, '+').replace(/_/g, '/')));
        if (header && typeof header === 'object' && typeof header.alg === 'string')
          add(m.index, m.index + m[0].length, 'jwt', 'high');
      } catch {
        /* A dotted identifier is not necessarily a JWT. */
      }
    }
    const excluded = [
      ...text.matchAll(/https?:\/\/[^\s<>"']+|\[(?:REDACTED_)?[A-Z_]+(?:_\d+)?\]/gi),
    ].map((m) => [m.index, m.index + m[0].length]);
    // GUIDs are identifiers, not secrets, also when embedded in a longer name such as Office's
    // sensitivity-label properties "MSIP_Label_<GUID>_Enabled". They are masked (offsets kept), so
    // only what surrounds them is judged; a random secret next to a GUID is still found.
    const masked = text.replace(
      /(?<![0-9a-f])[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(?![0-9a-f])/gi,
      (g) => ' '.repeat(g.length),
    );
    for (const m of masked.matchAll(/[A-Za-z0-9_+/=~-]{24,}/g)) {
      const value = m[0];
      if (
        !/[A-Z]/.test(value) ||
        !/[a-z]/.test(value) ||
        !/[0-9]/.test(value) ||
        /^[a-f0-9]+$/i.test(value)
      )
        continue;
      // Paths and camelCase identifiers are mostly readable words; random secrets are not.
      const wordy = [...value.matchAll(/[A-Z]?[a-z]{3,}/g)].reduce((n, w) => n + w[0].length, 0);
      if (wordy / value.length >= 0.5) continue;
      if (
        excluded.some(([start, end]) => m.index >= start! && m.index + value.length <= end!) ||
        findings.some(
          (f) => f.type === 'email' && m.index >= f.start && m.index + value.length <= f.end,
        )
      )
        continue;
      const counts = new Map<string, number>();
      for (const c of value) counts.set(c, (counts.get(c) ?? 0) + 1);
      const entropy = [...counts.values()].reduce(
        (sum, n) => sum - (n / value.length) * Math.log2(n / value.length),
        0,
      );
      if (counts.size >= 8 && entropy >= 3.8)
        add(m.index, m.index + value.length, 'possible-token', 'medium');
    }
    // A value explicitly assigned as a token takes precedence over its email shape.
    for (let i = findings.length - 1; i >= 0; i--) {
      const f = findings[i]!;
      if (
        f.type === 'email' &&
        findings.some((t) => t.type === 'token' && t.start <= f.start && t.end >= f.end)
      )
        findings.splice(i, 1);
    }
    let forceBlock = false;
    if (packs.length) {
      for (const pm of scanCompliancePacks(text, packs)) {
        const covered = findings.some(
          (f) =>
            f.start <= pm.finding.start && f.end >= pm.finding.end && f.type === pm.finding.type,
        );
        if (!covered) findings.push(pm.finding);
        if (pm.decision === 'BLOCK') forceBlock = true;
      }
    }
    findings.sort((a, b) => a.start - b.start || b.end - a.end);
    const decision = forceBlock ? 'BLOCK' : decide(findings);
    return { findings, decision };
  } catch {
    return { decision: 'BLOCK', findings: [], reason: 'scan_error' };
  }
}
export const decide = (findings: SensitiveFinding[]): Decision =>
  findings.some((f) => (POLICY[f.type as DemoCategory] ?? 'BLOCK') === 'BLOCK')
    ? 'BLOCK'
    : findings.length
      ? 'WARN'
      : 'ALLOW';
const OVERLAP = 1_000;
/** Files can exceed the prompt cap: scan overlapping windows. Offsets are file-relative. */
export function assessFile(
  text: string,
  terms: readonly string[] = [],
  packs: readonly PackId[] = [],
): Assessment {
  const findings: SensitiveFinding[] = [];
  const seen = new Set<string>(); // windows overlap: count a finding in the overlap once
  let forceBlock = false;
  for (
    let offset = 0;
    offset === 0 || offset < text.length;
    offset += MAX_PROMPT_LENGTH - OVERLAP
  ) {
    const result = assessDemo(text.slice(offset, offset + MAX_PROMPT_LENGTH), terms, packs);
    if (result.reason) return result;
    if (result.decision === 'BLOCK') forceBlock = true;
    for (const f of result.findings) {
      const key = `${f.type}:${f.start + offset}:${f.end + offset}`;
      if (seen.has(key)) continue;
      seen.add(key);
      findings.push({ ...f, start: f.start + offset, end: f.end + offset });
    }
  }
  return { findings, decision: forceBlock ? 'BLOCK' : decide(findings) };
}
