import { defineConfig } from 'vitest/config';

export default defineConfig({
  // The app's tsconfig preserves JSX for Next.js; tests compile it here.
  oxc: { jsx: { runtime: 'automatic' } },
  test: {
    include: ['test/**/*.test.{ts,tsx}'],
    coverage: {
      provider: 'v8',
      include: ['src/lib/**'],
      // Next.js glue (pages, actions, route handlers, server-only loaders and the counter's
      // IndexedDB adapter) runs on the local stack in Playwright; the rules behind it are
      // unit-tested here.
      exclude: [
        'src/lib/session.ts',
        'src/lib/api.ts',
        'src/lib/forwarded.ts',
        'src/lib/types.ts',
        'src/lib/pos-idb.ts',
      ],
      thresholds: { lines: 80, branches: 80, functions: 80, statements: 80 },
    },
  },
});
