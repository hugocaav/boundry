import { defineConfig } from 'wxt';

export default defineConfig({
  manifest: {
    name: 'Boundry',
    description:
      'Local sensitive-data checks before prompts and attached files reach ChatGPT, Claude, Gemini or Copilot.',
    version: '0.5.1',
    permissions: ['storage', 'activeTab', 'offscreen'],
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
