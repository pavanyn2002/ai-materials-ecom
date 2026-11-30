import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    testTimeout: 30_000,
    hookTimeout: 120_000,
    coverage: {
      provider: 'v8',
      include: ['src/**'],
      // Entrypoints and local scripts only wire config; the local stack exercises them (R0-14).
      exclude: [
        'src/server.ts',
        'src/migrate.ts',
        'src/create-service-client.ts',
        'src/create-staff.ts',
        'src/seed-local.ts',
      ],
      thresholds: { lines: 80, branches: 80, functions: 80, statements: 80 },
    },
  },
});
