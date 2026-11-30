import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    testTimeout: 30_000,
    hookTimeout: 180_000,
    // One OpenSearch container for every test file; each file uses its own aliases.
    globalSetup: ['test/global-setup.ts'],
    coverage: {
      provider: 'v8',
      include: ['src/**'],
      // Entrypoints only wire config to buildApp and the indexer; the local stack runs them.
      exclude: ['src/server.ts', 'src/rebuild.ts'],
      thresholds: { lines: 80, branches: 80, functions: 80, statements: 80 },
    },
  },
});
