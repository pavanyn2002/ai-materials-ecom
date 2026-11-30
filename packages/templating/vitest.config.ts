import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // The validator cache test compiles hundreds of schemas; on a busy CI runner with coverage
    // that can pass the default five seconds.
    testTimeout: 30_000,
    coverage: {
      provider: 'v8',
      include: ['src/**'],
      thresholds: { lines: 80, branches: 80, functions: 80, statements: 80 },
    },
  },
});
