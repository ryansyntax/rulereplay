import {
  defineConfig,
} from '@rulereplay/core';

export default defineConfig({
  laws: [
    'examples/**/*.law.ts',
  ],
  runs: {
    pure: 200,
    model: 40,
    postgres: 10,
    route: 10,
    worker: 10,
    browser: 3,
  },
  performance: {
    pureWorkers: 'auto',
    postgresWorkers: 2,
    browserWorkers: 1,
    cache: true,
  },
});
