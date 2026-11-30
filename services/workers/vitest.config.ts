import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    testTimeout: 30_000,
    hookTimeout: 120_000,
    coverage: {
      provider: 'v8',
      // Everything counts (R3-43): server.ts boots against the stack's queue and object store
      // (test/server.test.ts) and pdf.ts's rules are tested without a browser (test/pdf.test.ts).
      include: ['src/**'],
      thresholds: { lines: 80, branches: 80, functions: 80, statements: 80 },
    },
  },
});
