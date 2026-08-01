import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const fromRoot = (path: string) =>
  fileURLToPath(new URL(path, import.meta.url));

export default defineConfig({
  resolve: {
    alias: {
      '@rulereplay/protocol': fromRoot('./packages/protocol/src/index.ts'),
      '@rulereplay/php': fromRoot('./packages/php/src/index.ts'),
      '@rulereplay/core': fromRoot('./packages/core/src/index.ts'),
      '@rulereplay/view-model': fromRoot('./packages/view-model/src/index.ts'),
      '@rulereplay/viewer': fromRoot('./packages/viewer/src/index.ts'),
      '@rulereplay/vitest': fromRoot('./packages/vitest/src/index.ts'),
      '@rulereplay/next': fromRoot('./packages/next/src/index.ts'),
      '@rulereplay/postgres': fromRoot('./packages/postgres/src/index.ts'),
      '@rulereplay/mysql': fromRoot('./packages/mysql/src/index.ts'),
      '@rulereplay/xstate': fromRoot('./packages/xstate/src/index.ts'),
      '@rulereplay/playwright': fromRoot('./packages/playwright/src/index.ts'),
      '@rulereplay/agent': fromRoot('./packages/agent/src/index.ts')
    }
  },
  test: {
    include: ['packages/**/*.test.ts'],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'json', 'html']
    }
  }
});
