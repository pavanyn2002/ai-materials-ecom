import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  // The app's tsconfig preserves JSX for Next.js; tests compile it here.
  oxc: { jsx: { runtime: 'automatic' } },
  resolve: {
    // `server-only` throws outside a React server build; the modules behind it are tested here.
    alias: {
      'server-only': fileURLToPath(new URL('./test/stubs/server-only.ts', import.meta.url)),
    },
  },
  test: {
    // Unit tests only: e2e/*.spec.ts are Playwright's (pnpm test:e2e).
    include: ['test/**/*.test.{ts,tsx}'],
    coverage: {
      provider: 'v8',
      include: ['src/**'],
      // Next.js glue (routes: pages, layouts, server actions, route handlers; and the server-only
      // loaders that only call the APIs) runs on the local stack in Playwright and the smoke suite.
      // The rules and components behind it are unit-tested here, as in Pro.
      exclude: [
        'src/app/**',
        'src/lib/content.ts',
        'src/lib/estimator-data.ts',
        'src/lib/places.ts',
        'src/lib/service-data.ts',
        'src/lib/types.ts',
        'src/lib/account/session.ts',
        // Custom fields' routes, typed by hand until the contracts are regenerated (R3-25).
        'src/lib/account/custom-fields-api.ts',
        'src/lib/account/services.ts',
        'src/lib/account/types.ts',
        // The shop's server glue: cookies, this deployment's URLs and `after` (storefront.md §6).
        'src/lib/storefront/data.ts',
        // The shared pages' server glue, moved out of storefront/data.ts (editions.md §4.4).
        'src/lib/site-data.ts',
        'src/lib/storefront/track.ts',
        'src/lib/storefront/guest-move.ts',
        'src/css.d.ts',
      ],
      thresholds: { lines: 80, branches: 80, functions: 80, statements: 80 },
    },
  },
});
