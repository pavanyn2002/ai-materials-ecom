// Seller Hub's end-to-end suite (R1-30, docs/design/seller-hub.md §8). Needs the local stack:
// `docker compose up -d`, `pnpm db:reset` and `pnpm dev` (started below if not running). The spec
// makes its own category, products and seller, so it needs no smoke run first.
import { defineConfig, devices } from '@playwright/test';
import { specEdition, specsLeftOut } from '@platform/kernel/edition-specs';

// The edition's specs (docs/design/editions.md §7): untagged ones in every edition, `@materials`
// and `@projects` with their product, `@combined` only in Combined, by PLATFORM_EDITION (or
// EDITION). Combined leaves nothing out.
const leftOut = specsLeftOut(specEdition(process.env));

export default defineConfig({
  testDir: 'e2e',
  // The product guide's captures (e2e/guide) run only in the guide gate: GUIDE=1, docs/guide.
  testIgnore: process.env.GUIDE ? [] : ['**/e2e/guide/**'],
  ...(leftOut ? { grepInvert: leftOut } : {}),
  fullyParallel: false,
  workers: 1,
  retries: 0,
  // Generous: the sign-in may wait out Identity's code limit between back-to-back runs.
  timeout: 1_500_000,
  // Dev servers compile a route on its first visit.
  expect: { timeout: 20_000 },
  globalSetup: './e2e/global-setup.ts',
  reporter: process.env.CI ? [['github'], ['html', { open: 'never' }]] : 'list',
  use: {
    // The guide's captures show dates as a reader in India sees them (dd/mm/yyyy in date fields).
    // Chromium draws native date fields in its own UI language, so it starts in it too.
    ...(process.env.GUIDE ? { locale: 'en-IN', launchOptions: { args: ['--lang=en-IN'] } } : {}),
    baseURL: process.env.SELLER_URL ?? 'http://localhost:3002',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    acceptDownloads: true,
  },
  projects: [
    // A supplier's desk; the spec also checks the narrow widths (ui-direction.md §8).
    { name: 'desk', use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } } },
  ],
  webServer: {
    command: 'pnpm --dir ../.. dev',
    url: 'http://localhost:3002/sign-in',
    reuseExistingServer: true,
    timeout: 240_000,
  },
});
