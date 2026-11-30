// Ops end-to-end suite (R0-09). Needs the local stack: `docker compose up -d` and
// `pnpm db:reset`; the web server below starts every service and Ops, or reuses a running
// `pnpm dev`.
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
  retries: process.env.CI ? 1 : 0,
  // Dev servers compile a route on its first visit, slower still on a CI runner: a test there may
  // wait on several, so it has room for more than one 30-second wait.
  timeout: process.env.CI ? 120_000 : 30_000,
  // The CI job has 30 minutes, nine of them spent before this suite: stop in time to write the
  // report the job uploads.
  globalTimeout: process.env.CI ? 18 * 60_000 : 0,
  expect: { timeout: process.env.CI ? 30_000 : 10_000 },
  reporter: process.env.CI ? [['github'], ['html', { open: 'never' }]] : 'list',
  use: {
    // The guide's captures show dates as a reader in India sees them (dd/mm/yyyy in date fields).
    // Chromium draws native date fields in its own UI language, so it starts in it too.
    ...(process.env.GUIDE ? { locale: 'en-IN', launchOptions: { args: ['--lang=en-IN'] } } : {}),
    baseURL: process.env.OPS_URL ?? 'http://localhost:3003',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    // Cards rise and badges fade in; axe measuring mid-animation reads the colours as failing
    // contrast. Reduced motion shows every page at rest, as the other apps' specs do.
    contextOptions: { reducedMotion: 'reduce' },
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } },
    },
  ],
  webServer: {
    command: 'pnpm --dir ../.. dev',
    url: 'http://localhost:3003/login',
    reuseExistingServer: true,
    timeout: 180_000,
  },
});
