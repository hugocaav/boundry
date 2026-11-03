import { expect, it, vi } from 'vitest';
vi.mock('../../src/core/detector', () => ({
  MAX_PROMPT_LENGTH: 100000,
  detect: () => {
    throw new Error('synthetic detector failure');
  },
}));
import { assessDemo } from '../../src/profile';
it('detector failure produces a blocking assessment', () =>
  expect(assessDemo('Public question')).toEqual({
    decision: 'BLOCK',
    findings: [],
    reason: 'scan_error',
  }));
