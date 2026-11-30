import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // Property tests run a hundred cases each; on a busy CI runner with coverage that can pass
    // the default five seconds.
    testTimeout: 30_000,
    coverage: {
      provider: 'v8',
      include: ['src/**'],
      thresholds: { lines: 80, branches: 80, functions: 80, statements: 80 },
    },
  },
});
