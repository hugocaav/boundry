import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import globals from 'globals';

export default tseslint.config(
  { ignores: ['.wxt/**', '.output/**', 'demo-dist/**', 'test-results/**', 'playwright-report/**', 'work/**'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  { languageOptions: { globals: { ...globals.browser, ...globals.node } } },
  { files: ['src/core/policy.ts'], rules: { 'no-control-regex': 'off' } },
  { files: ['tests/e2e/fixtures.ts'], rules: { 'no-empty-pattern': 'off' } },
);
