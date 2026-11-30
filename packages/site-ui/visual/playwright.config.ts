// Component visual baselines and axe (ADR-0025 D7): Playwright on the built Storybook, run on the
// gate VM only (Linux, the self-hosted fonts), through vm-gate's visual gate. Every
// story at 390 and 1440 px. A missing baseline is written and the run fails, so the first run's
// baselines come back as a patch to review and commit.
import { defineConfig, devices } from '@playwright/test';

const PORT = 6008;

export default defineConfig({
  testDir: '.',
  testMatch: '*.visual.ts',
  snapshotPathTemplate: '{testDir}/baselines/{projectName}/{arg}{ext}',
  updateSnapshots: 'missing',
  fullyParallel: true,
  workers: 2,
  reporter: [['list'], ['html', { open: 'never', outputFolder: 'playwright-report' }]],
  outputDir: 'test-results',
  expect: { toHaveScreenshot: { animations: 'disabled', caret: 'hide', maxDiffPixelRatio: 0.001 } },
  use: { baseURL: `http://127.0.0.1:${PORT}`, colorScheme: 'light', locale: 'en-IN' },
  projects: [
    {
      name: 'phone',
      use: { ...devices['Desktop Chrome'], viewport: { width: 390, height: 844 } },
    },
    {
      name: 'desktop',
      use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } },
    },
  ],
  webServer: {
    // Playwright runs it from this folder.
    command: 'node serve.mjs',
    url: `http://127.0.0.1:${PORT}/index.json`,
    reuseExistingServer: false,
    env: { VISUAL_PORT: String(PORT) },
  },
});
