import { defineConfig } from '@playwright/test';
import defaults from './playwright.config';
export default defineConfig({
  ...defaults,
  testDir: './e2e/subpath',
  testIgnore: [],
  outputDir: 'test-results/subpath',
  use: { ...defaults.use, baseURL: 'http://127.0.0.1:3111' },
  webServer: {
    ...defaults.webServer,
    command: 'node scripts/workspace.mjs --production',
    url: 'http://127.0.0.1:3111/x-pulse/login',
    env: {
      ...(defaults.webServer && !Array.isArray(defaults.webServer) ? defaults.webServer.env : {}),
      WEB_PORT: '3111', PORT: '4111', API_BASE_URL: 'http://127.0.0.1:4111',
      ALLOWED_WEB_ORIGINS: 'http://127.0.0.1:3111',
      NEXT_PUBLIC_BASE_PATH: '/x-pulse', COOKIE_PATH: '/x-pulse',
      UPLOAD_DIR: 'test-results/subpath/media',
    },
  },
});
