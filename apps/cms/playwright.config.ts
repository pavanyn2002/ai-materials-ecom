// The CMS's end-to-end suite (R3-43, docs/design/content.md): staff sign in through Identity and
// the mock IdP, edit in Payload's admin, and the results show on `web` and in Growth. Needs the
// local stack: `docker compose up -d`, `pnpm db:reset` and `pnpm dev` (started below if not
// running). The global setup runs the smoke suite once, which readies the catalogue's tiling
// service the service pages name.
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
  // Payload's admin compiles and hydrates large pages; publishing waits on Projects and Growth.
  timeout: 180_000,
  expect: { timeout: 20_000 },
  globalSetup: './e2e/global-setup.ts',
  reporter: process.env.CI ? [['github'], ['html', { open: 'never' }]] : 'list',
  use: {
    // The guide's captures show dates as a reader in India sees them (dd/mm/yyyy in date fields).
    // Chromium draws native date fields in its own UI language, so it starts in it too.
    ...(process.env.GUIDE ? { locale: 'en-IN', launchOptions: { args: ['--lang=en-IN'] } } : {}),
    baseURL: process.env.CMS_URL ?? 'http://localhost:3004',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    // Editors work at a desk; Payload's sidebar (the slug, the gallery's references) shows there.
    {
      name: 'desk',
      use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } },
    },
  ],
  webServer: {
    command: 'pnpm --dir ../.. dev',
    // Public: the redirects are read by `web` without a session.
    url: 'http://localhost:3004/api/redirects?limit=1',
    reuseExistingServer: true,
    timeout: 240_000,
  },
});
