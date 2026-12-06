import { defineConfig } from '@playwright/test';
import { existsSync } from 'node:fs';

const chrome = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
export default defineConfig({
  testDir: './e2e',
  testIgnore: '**/subpath/**',
  fullyParallel: false,
  workers: 1,
  timeout: 45_000,
  retries: 0,
  reporter: 'list',
  outputDir: 'test-results',
  use: {
    baseURL: 'http://127.0.0.1:3100',
    headless: true,
    viewport: { width: 1440, height: 1000 },
    screenshot: 'only-on-failure',
    launchOptions: { executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH ?? (process.platform === 'win32' && existsSync(chrome) ? chrome : undefined) },
  },
  webServer: {
    command: 'node scripts/workspace.mjs --production',
    url: 'http://127.0.0.1:3100/login',
    reuseExistingServer: false,
    timeout: 90_000,
    env: {
      WEB_PORT: '3100', PORT: '4100', API_BASE_URL: 'http://127.0.0.1:4100',
      MOCK_MODE: 'true', STORAGE_MODE: 'memory', HOST: '127.0.0.1',
      UPLOAD_DIR: 'test-results/media',
      ADMIN_TOKEN: '', ADMIN_USERNAME: '', ADMIN_PASSWORD_HASH: '', SESSION_SECRET: '', COOKIE_SECURE: 'false',
      ALLOWED_WEB_ORIGINS: 'http://127.0.0.1:3100',
      MASTER_KEY: '1111111111111111111111111111111111111111111111111111111111111111',
    },
  },
});
