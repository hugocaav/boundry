import { defineConfig } from 'wxt';

export default defineConfig({
  manifest: {
    name: 'Boundry — Core Protection Prototype',
    description: 'Local sensitive-data checks before supported AI prompt submissions.',
    version: '0.1.0',
    permissions: ['storage', 'activeTab'],
    action: { default_title: 'Boundry' },
  },
});
