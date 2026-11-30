// TF-UI-50's screen captures: a screen of scripts/screens.json rendered at a phone's and a desk's
// width, for the screens gallery (scripts/screens-report.ts). Each width opens in its own context with the page's cookies, so the
// render is the width's own (no mobile emulation of the suite's device), and the app's checks run
// on it there. Playwright is only a type here: the suite passes its own page, so one copy of
// @playwright/test runs the tests.
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import type { Page, TestInfo } from '@playwright/test';

/** The widths the gallery shows: a phone's and a desk's. */
export const SCREEN_WIDTHS = [390, 1440] as const;
export type ScreenWidth = (typeof SCREEN_WIDTHS)[number];

const HEIGHT = 900;

/** A screen's file name: `<app>--<name>--<width>.png`, the report's key. */
export const screenFile = (app: string, name: string, width: ScreenWidth) =>
  `${app}--${name}--${width}.png`;

/** Where a suite's captures go: its own test-results, which the gate collects. */
export const screensDir = (testInfo: TestInfo) => join(testInfo.project.outputDir, 'screens');

const NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export interface CaptureOptions {
  /** Runs on each width's page after it settles: the suite's axe check, for instance. */
  check?: (page: Page, width: ScreenWidth) => Promise<void>;
}

/**
 * Captures the page's current URL at 390 and 1440 px, full height, into `screensDir`, attached to
 * the test's report too. Returns the files written.
 */
export async function captureScreen(
  page: Page,
  testInfo: TestInfo,
  app: string,
  name: string,
  options: CaptureOptions = {},
): Promise<string[]> {
  if (!NAME.test(app) || !NAME.test(name)) {
    throw new Error(`a screen's app and name are kebab-case words: ${app}, ${name}`);
  }
  const browser = page.context().browser();
  if (!browser) throw new Error('captureScreen needs a page from a launched browser');
  const state = await page.context().storageState();
  const dir = screensDir(testInfo);
  await mkdir(dir, { recursive: true });
  const written: string[] = [];
  for (const width of SCREEN_WIDTHS) {
    const context = await browser.newContext({
      storageState: state,
      viewport: { width, height: HEIGHT },
      deviceScaleFactor: 1,
      isMobile: false,
      hasTouch: width < 768,
      reducedMotion: 'reduce',
      locale: 'en-IN',
      timezoneId: 'Asia/Kolkata',
    });
    try {
      const shot = await context.newPage();
      await shot.goto(page.url(), { waitUntil: 'load' });
      await loadImages(shot);
      await settle(shot);
      await options.check?.(shot, width);
      const file = join(dir, screenFile(app, name, width));
      await shot.screenshot({ path: file, fullPage: true, animations: 'disabled' });
      await testInfo.attach(`${name} at ${width}px`, { path: file, contentType: 'image/png' });
      written.push(file);
    } finally {
      await context.close();
    }
  }
  return written;
}

/** How long a capture waits for the page to come to rest before taking it as it is. */
const SETTLE_MS = 5_000;

/**
 * Fonts loaded and every finite animation finished, so a capture is the page at rest. A paused
 * animation never finishes: after SETTLE_MS the page is taken as it is.
 */
export async function settle(page: Page): Promise<void> {
  await page.evaluate(async (limit) => {
    const rest = Promise.all([
      document.fonts.ready,
      ...document
        .getAnimations()
        .filter(
          (a) =>
            a.timeline === document.timeline && a.effect?.getComputedTiming().endTime !== Infinity,
        )
        .map((a) => a.finished.catch(() => undefined)),
    ]);
    await Promise.race([rest, new Promise((done) => setTimeout(done, limit))]);
  }, SETTLE_MS);
}

/**
 * Below-the-fold images load lazily, and a full-page capture does not scroll: the page is scrolled
 * through a screen at a time, back to the top, and its images given SETTLE_MS to arrive.
 */
export async function loadImages(page: Page): Promise<void> {
  await page.evaluate(async (limit) => {
    const frame = () => new Promise((done) => requestAnimationFrame(() => done(undefined)));
    for (let y = 0; y < document.documentElement.scrollHeight; y += innerHeight) {
      scrollTo({ top: y, behavior: 'instant' });
      await frame();
    }
    scrollTo({ top: 0, behavior: 'instant' });
    const arrived = (image: HTMLImageElement) =>
      new Promise((done) => {
        image.addEventListener('load', done, { once: true });
        image.addEventListener('error', done, { once: true });
      });
    const pending = Array.from(document.images).filter((image) => !image.complete);
    await Promise.race([
      Promise.all(pending.map(arrived)),
      new Promise((done) => setTimeout(done, limit)),
    ]);
  }, SETTLE_MS);
}
