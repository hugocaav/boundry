import type { Decision, SensitiveFinding } from '../core/types';

export type PackId = 'hipaa' | 'devsecops' | 'pci' | 'legal';

export interface PackRule {
  id: string;
  /** Mapped into Boundry's existing category taxonomy so UI/activity/redaction work seamlessly. */
  type: SensitiveFinding['type'];
  decision: Decision;
  pattern: RegExp;
  /** Optional capture group index containing only the sensitive value (defaults to full match 0). */
  group?: number;
  explanation: string;
}

export interface CompliancePack {
  id: PackId;
  name: { en: string; es: string };
  description: { en: string; es: string };
  rules: PackRule[];
}

export const PACK_IDS: readonly PackId[] = ['hipaa', 'devsecops', 'pci', 'legal'] as const;

export const COMPLIANCE_PACKS: Record<PackId, CompliancePack> = {
  hipaa: {
    id: 'hipaa',
    name: { en: 'Healthcare / HIPAA', es: 'Salud / HIPAA' },
    description: {
      en: 'Flags Medical Record Numbers (MRN), Patient IDs, labelled dates of birth and health plan IDs.',
      es: 'Detecta números de expediente médico (MRN), IDs de paciente, fechas de nacimiento etiquetadas e IDs de seguro.',
    },
    rules: [
      {
        id: 'pack-hipaa-mrn',
        type: 'confidential',
        decision: 'BLOCK',
        pattern:
          /\b(?:MRN|Medical\s+Record(?:\s+Number|\s*#)?|Expediente\s+M[eé]dico)\s*[:#=-]?\s*([A-Z0-9][A-Z0-9-]{4,19})\b/giu,
        group: 1,
        explanation: 'Medical Record Number (HIPAA pack) detected locally.',
      },
      {
        id: 'pack-hipaa-patient-id',
        type: 'confidential',
        decision: 'BLOCK',
        pattern:
          /\b(?:Patient\s+ID|ID\s+de\s+Paciente|Beneficiary\s+ID|Member\s+ID)\s*[:#=-]?\s*([A-Z0-9][A-Z0-9-]{4,19})\b/giu,
        group: 1,
        explanation: 'Patient or health-plan identifier (HIPAA pack) detected locally.',
      },
      {
        id: 'pack-hipaa-dob',
        type: 'confidential',
        decision: 'WARN',
        pattern:
          /\b(?:DOB|Date\s+of\s+Birth|Fecha\s+de\s+Nacimiento)\s*[:=-]?\s*(\d{4}[-/]\d{1,2}[-/]\d{1,2}|\d{1,2}[-/]\d{1,2}[-/]\d{2,4})\b/giu,
        group: 1,
        explanation: 'Labelled date of birth (HIPAA pack) detected locally.',
      },
    ],
  },
  devsecops: {
    id: 'devsecops',
    name: { en: 'Dev / SecOps', es: 'Dev / SecOps' },
    description: {
      en: 'Blocks database connection URIs with credentials, webhook secrets and .env secret assignments.',
      es: 'Bloquea URIs de bases de datos con credenciales, webhooks secretos y variables sensibles de .env.',
    },
    rules: [
      {
        id: 'pack-devsecops-db-uri',
        type: 'token',
        decision: 'BLOCK',
        pattern:
          /\b(?:postgres(?:ql)?|mysql|mariadb|mongodb(?:\+srv)?|redis|rediss|amqp|amqps):\/\/[^\s"'`<>:@]+:[^\s"'`<>@]+@[^\s"'`<>]+/gi,
        explanation: 'Database connection URI with embedded credentials (Dev/SecOps pack).',
      },
      {
        id: 'pack-devsecops-webhook',
        type: 'token',
        decision: 'BLOCK',
        pattern:
          /https:\/\/(?:hooks\.slack\.com\/services\/[A-Z0-9/]{15,}|discord(?:app)?\.com\/api\/webhooks\/\d+\/[A-Za-z0-9_-]{20,})/gi,
        explanation: 'Webhook secret URL (Dev/SecOps pack) detected locally.',
      },
      {
        id: 'pack-devsecops-env-secret',
        type: 'token',
        decision: 'BLOCK',
        pattern:
          /\b(?:DATABASE_URL|SUPABASE_SERVICE_ROLE_KEY|STRIPE_SECRET_KEY|AWS_SECRET_ACCESS_KEY|OPENAI_API_KEY|ANTHROPIC_API_KEY|GITHUB_TOKEN|JWT_SECRET|PRIVATE_KEY)\s*=\s*["']?([^\s"'`]{8,})["']?/g,
        group: 1,
        explanation: 'Environment secret assignment (Dev/SecOps pack) detected locally.',
      },
    ],
  },
  pci: {
    id: 'pci',
    name: { en: 'Finance / PCI-DSS', es: 'Finanzas / PCI-DSS' },
    description: {
      en: 'Flags IBANs, labelled bank routing/account numbers and card security codes (CVV/CVC).',
      es: 'Detecta IBANs, números bancarios/ruta etiquetados y códigos de seguridad de tarjeta (CVV/CVC).',
    },
    rules: [
      {
        id: 'pack-pci-iban',
        type: 'payment_card',
        decision: 'BLOCK',
        pattern: /\b[A-Z]{2}\d{2}[ \t]?(?:[A-Z0-9]{4}[ \t]?){3,7}[A-Z0-9]{1,4}\b/g,
        explanation: 'IBAN bank account number (PCI-DSS pack) detected locally.',
      },
      {
        id: 'pack-pci-routing-account',
        type: 'payment_card',
        decision: 'BLOCK',
        pattern:
          /\b(?:routing(?:\s+number|\s*#)?|bank\s+account(?:\s+number|\s*#)?|CLABE)\s*[:#=-]?\s*(\d{8,18})\b/giu,
        group: 1,
        explanation: 'Labelled bank routing or account number (PCI-DSS pack) detected locally.',
      },
      {
        id: 'pack-pci-cvv',
        type: 'payment_card',
        decision: 'BLOCK',
        pattern: /\b(?:CVV|CVC|CID|security\s+code)\s*[:#=-]?\s*(\d{3,4})\b/gi,
        group: 1,
        explanation: 'Card security code (PCI-DSS pack) detected locally.',
      },
    ],
  },
  legal: {
    id: 'legal',
    name: { en: 'Legal / Clinic NDA', es: 'Legal / NDA Clínica' },
    description: {
      en: 'Flags privileged legal markers and labelled case/docket numbers for review.',
      es: 'Marca leyendas legales privilegiadas y números de caso o expediente para revisión.',
    },
    rules: [
      {
        id: 'pack-legal-privilege',
        type: 'confidential',
        decision: 'WARN',
        pattern:
          /\b(?:attorney[- ]client\s+privileged|work\s+product\s+doctrine|strictly\s+confidential|confidencialidad\s+estricta|secreto\s+profesional)\b/giu,
        explanation: 'Legal confidentiality marker (Legal pack) detected locally.',
      },
      {
        id: 'pack-legal-docket',
        type: 'confidential',
        decision: 'WARN',
        pattern:
          /\b(?:Case\s+(?:No\.?|Number|#)|Docket\s+(?:No\.?|#)|Matter\s+(?:No\.?|ID))\s*[:#=-]?\s*([A-Z0-9][A-Z0-9-]{3,20})\b/giu,
        group: 1,
        explanation: 'Case or docket reference (Legal pack) detected locally.',
      },
    ],
  },
};

export function parsePacks(input: unknown): PackId[] {
  if (input === undefined) return [];
  if (!Array.isArray(input)) throw new Error('Invalid packs list.');
  const seen = new Set<PackId>();
  for (const item of input) {
    if (typeof item !== 'string' || !(PACK_IDS as readonly string[]).includes(item)) {
      throw new Error(`Unknown compliance pack: ${String(item)}`);
    }
    seen.add(item as PackId);
  }
  return [...seen];
}

export interface PackMatch {
  finding: SensitiveFinding;
  decision: Decision;
}

/** Run enabled compliance pack rules locally against text. */
export function scanCompliancePacks(text: string, packs: readonly PackId[]): PackMatch[] {
  if (!packs.length) return [];
  const matches: PackMatch[] = [];
  for (const packId of packs) {
    const pack = COMPLIANCE_PACKS[packId];
    if (!pack) continue;
    for (const rule of pack.rules) {
      const re = new RegExp(rule.pattern.source, rule.pattern.flags);
      for (const m of text.matchAll(re)) {
        const raw = rule.group ? m[rule.group] : m[0];
        if (!raw) continue;
        const start = rule.group ? m.index + m[0].lastIndexOf(raw) : m.index;
        const end = start + raw.length;
        if (end <= start) continue;
        matches.push({
          decision: rule.decision,
          finding: {
            id: `${rule.id}:${start}:${end}`,
            type: rule.type,
            start,
            end,
            ruleId: rule.id,
            confidence: 'high',
            severity: rule.decision === 'BLOCK' ? 'critical' : 'medium',
            explanation: rule.explanation,
          },
        });
      }
    }
  }
  return matches;
}
