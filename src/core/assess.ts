import { detect, MAX_PROMPT_LENGTH } from './detector';
import { evaluatePolicy } from './policy';
import type { Assessment, PolicyConfig } from './types';

export function assess(text: string, config: PolicyConfig): Assessment {
  if (text.length > MAX_PROMPT_LENGTH)
    return { decision: 'BLOCK', findings: [], reason: 'too_long' };
  try {
    const findings = detect(text, config.organizationRules);
    return { decision: evaluatePolicy(findings, config), findings };
  } catch {
    return { decision: 'BLOCK', findings: [], reason: 'scan_error' };
  }
}
