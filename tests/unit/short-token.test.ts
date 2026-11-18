import { describe, expect, it } from 'vitest';
import { assessDemo } from '../../src/profile';

const tokens = (text: string) =>
  assessDemo(text)
    .findings.filter((f) => f.type === 'token')
    .map((f) => text.slice(f.start, f.end));

describe('short credentials (corpus case known-miss-short-unlabeled)', () => {
  it.each([
    ['token: aB3dE4fG5hI6', 'aB3dE4fG5hI6'],
    ['my api key aB3dE4fG5hI6', 'aB3dE4fG5hI6'],
    ['token aB3dE4fG5hI6', 'aB3dE4fG5hI6'],
    ['use secret Xk9mP2qL7vR4 here', 'Xk9mP2qL7vR4'],
    ['mi token de acceso Zq81LmN4pR2s', 'Zq81LmN4pR2s'],
    ['client secret 7hQ2kP9wX4mZ.', '7hQ2kP9wX4mZ'],
    ['api key aB3d/E4fG+5hI6/kL9m', 'aB3d/E4fG+5hI6/kL9m'],
    ['my password Summer2025Garden', 'Summer2025Garden'],
  ])('labelled: %s', (text, value) => expect(tokens(text)).toEqual([value]));

  it.each([
    'the token expiry is 3600 seconds',
    'Secret Santa list 2026 v2',
    'API key rotation policy v2',
    'token dQw4w9WgXcQ refers to a video', // 11 characters: below the minimum
    'secret recipe ingredients',
    'token authentication requires TLS1.3',
    'credential managementPolicy',
    'the token GetUserById2025 endpoint',
    'token refreshTokenV2Handler',
    'secret SantaParty2025',
    'credential ./Users/Ana2025/keys',
  ])('not a credential: %s', (text) => expect(tokens(text)).toEqual([]));

  // Documented limitation, not relabelled: a bare 12-character mixed string is indistinguishable
  // from video IDs, short-link slugs and order references; blocking those would overblock.
  it('an unlabelled short random string stays unsupported', () => {
    expect(assessDemo('aB3dE4fG5hI6').decision).toBe('ALLOW');
  });
});
