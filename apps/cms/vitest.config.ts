import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    testTimeout: 60_000,
    hookTimeout: 240_000,
    // The Playwright suite in e2e/ runs against the local stack (playwright.config.ts).
    include: ['test/**/*.test.ts'],
    // One Payload instance per process: run the files one after another.
    fileParallelism: false,
    coverage: {
      provider: 'v8',
      include: ['src/**'],
      // Next.js glue and generated files: exercised by the local stack and the smoke suite.
      exclude: [
        'src/app/**',
        'src/payload.config.ts',
        'src/payload-types.ts',
        'src/migrations/**',
        'src/components/**',
      ],
      thresholds: { lines: 80, branches: 80, functions: 80, statements: 80 },
    },
  },
});
