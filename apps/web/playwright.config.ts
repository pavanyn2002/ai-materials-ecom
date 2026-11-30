// The customer area's end-to-end suite (R1-23). Needs the local stack: `docker compose up -d`,
// `pnpm db:reset` and `pnpm dev` (started below if not running). The global setup runs the smoke
// suite once, which verifies the demo vendor and sets up tiling, its rates and quote template.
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
  timeout: 300_000,
  // Dev servers compile a route on its first visit; events cross queues between services.
  expect: { timeout: 20_000 },
  globalSetup: './e2e/global-setup.ts',
  reporter: process.env.CI ? [['github'], ['html', { open: 'never' }]] : 'list',
  use: {
    // The guide's captures show dates as a reader in India sees them (dd/mm/yyyy in date fields).
    // Chromium draws native date fields in its own UI language, so it starts in it too.
    ...(process.env.GUIDE ? { locale: 'en-IN', launchOptions: { args: ['--lang=en-IN'] } } : {}),
    baseURL: process.env.WEB_URL ?? 'http://localhost:3000',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    // A mid-range phone: the customer area is used on site (ui-direction.md §8).
    { name: 'mobile', use: { ...devices['Pixel 7'] } },
  ],
  webServer: {
    command: 'pnpm --dir ../.. dev',
    url: 'http://localhost:3000/account/sign-in',
    reuseExistingServer: true,
    timeout: 240_000,
  },
});
