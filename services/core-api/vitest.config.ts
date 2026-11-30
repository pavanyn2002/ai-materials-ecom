import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // The batch gate runs this suite with coverage beside the other packages on a 4-core VM, where
    // a whole-journey test (projects-pro's work list, 5 s alone) took 36 s; 60 s keeps such tests
    // from failing on load alone while a hang still fails.
    testTimeout: 60_000,
    hookTimeout: 120_000,
    coverage: {
      provider: 'v8',
      include: ['src/**'],
      // Entrypoints only wire config to buildApp; they are exercised by the local stack (R0-14).
      exclude: [
        'src/server.ts',
        'src/migrate.ts',
        'src/seed-templates.ts',
        'src/seed-catalogue.ts',
        'src/seed-demo.ts',
      ],
      thresholds: { lines: 80, branches: 80, functions: 80, statements: 80 },
    },
  },
});
