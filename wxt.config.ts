import { defineConfig } from 'wxt';

export default defineConfig({
  manifest: {
    name: 'Boundry',
    description:
      'Local sensitive-data checks before prompts and attached files reach ChatGPT, Claude, Gemini or Copilot.',
    version: '1.0.0',
    permissions: ['storage', 'activeTab', 'offscreen'],
    content_security_policy: {
      extension_pages:
        "script-src 'self' 'wasm-unsafe-eval'; object-src 'self'; connect-src 'self'; default-src 'self';",
    },
    action: { default_title: 'Boundry' },
    web_accessible_resources: [
      {
        resources: ['fonts/dm-sans.ttf'],
        matches: [
          'https://chatgpt.com/*',
          'https://chat.openai.com/*',
          'https://claude.ai/*',
          'https://gemini.google.com/*',
          'https://copilot.microsoft.com/*',
          'https://copilot.com/*',
          'https://copilot.cloud.microsoft/*',
          'https://m365.cloud.microsoft/*',
          'http://localhost/*',
          'http://127.0.0.1/*',
        ],
      },
    ],
  },
});
