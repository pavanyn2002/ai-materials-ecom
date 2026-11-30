import { defineConfig } from 'vitest/config';

export default defineConfig({
  // The app's tsconfig preserves JSX for Next.js; tests compile it here.
  oxc: { jsx: { runtime: 'automatic' } },
  test: {
    include: ['test/**/*.test.{ts,tsx}'],
    coverage: {
      provider: 'v8',
      include: ['src/lib/**'],
      // Next.js glue (the session and API clients) and the browser's IndexedDB adapter run on the
      // local stack in Playwright; the rules behind the screens are unit-tested here.
      exclude: ['src/lib/server.ts', 'src/lib/field-idb.ts'],
      thresholds: { lines: 80, branches: 80, functions: 80, statements: 80 },
    },
  },
});
