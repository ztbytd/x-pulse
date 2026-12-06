import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: { conditions: ['development', 'node'] },
  test: { include: ['packages/**/*.integration.test.ts', 'apps/**/*.integration.test.ts'], fileParallelism: false, testTimeout: 15000, hookTimeout: 30000 },
});
