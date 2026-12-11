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
        // The other product's modules (Projects): this product keeps only their tables
        // (docs/design/editions.md, E3). Nothing here runs that code; its tests stayed there.
        'src/modules/projects/**',
        'src/modules/design/**',
        'src/modules/costing/**',
        'src/modules/plant/**',
        'src/modules/labour/**',
        'src/modules/permits/**',
        'src/modules/toolkit/**',
        'src/modules/scorecards/**',
        'src/modules/feedback/**',
        'src/modules/enquiries/**',
        'src/editions/projects/**',
      ],
      // Floors, not targets: the target is 80 on every measure. The first four are all of core-api.
      // The rest are the modules where a mistake costs money or breaks a statutory duty: 80, or,
      // where the tests are not there yet, what CI measured on 2026-12-11 (in the comment, in the
      // order lines, branches, functions, statements), so that nothing falls while they are written.
      // Raise a number when its tests land; never lower one.
      thresholds: {
        // All of core-api (measured 83.13 / 71.25 / 77.34 / 80.85).
        lines: 82,
        branches: 70,
        functions: 77,
        statements: 80,
        // Money.
        'src/modules/commerce/**': { lines: 80, branches: 76, functions: 80, statements: 80 }, // branches 77.0
        'src/modules/pricing/**': { lines: 80, branches: 77, functions: 78, statements: 80 }, // 78.2, 79.3
        'src/modules/financing/**': { lines: 75, branches: 57, functions: 68, statements: 71 }, // 75.6 58.1 69.1 72.4
        'src/modules/statement/**': { lines: 80, branches: 78, functions: 71, statements: 80 }, // 78.7, 72.4
        'src/modules/payments-client/**': {
          lines: 80,
          branches: 80,
          functions: 80,
          statements: 80,
        },
        'src/modules/pos/**': { lines: 80, branches: 80, functions: 80, statements: 80 },
        'src/modules/rentals/**': { lines: 80, branches: 79, functions: 80, statements: 80 }, // branches 80.5
        'src/modules/sellerapi/**': { lines: 80, branches: 80, functions: 80, statements: 80 },
        // Statutory duties: GST, e-way bills, personal data, breach notices, takedowns.
        'src/modules/gst/**': { lines: 80, branches: 80, functions: 68, statements: 80 }, // functions 69.2
        'src/modules/logistics/**': { lines: 80, branches: 80, functions: 80, statements: 80 },
        'src/modules/privacy/**': { lines: 80, branches: 71, functions: 80, statements: 80 }, // branches 71.8
        'src/modules/breaches/**': { lines: 80, branches: 78, functions: 80, statements: 80 }, // branches 79.0
        'src/modules/takedowns/**': { lines: 45, branches: 35, functions: 29, statements: 43 }, // 45.9 36.1 29.7 43.9
      },
    },
  },
});
