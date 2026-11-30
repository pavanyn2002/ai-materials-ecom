// TF-UI-50's e2e helpers: the parts that need no browser. The captures and the keyboard walk run
// in the apps' Playwright suites.
import { join } from 'node:path';
import type { Page, TestInfo } from '@playwright/test';
import { describe, expect, it } from 'vitest';
import { captureScreen, SCREEN_WIDTHS, screenFile, screensDir } from '../e2e';

describe('screen captures', () => {
  it('are taken at a phone’s and a desk’s widths and named app--name--width', () => {
    expect(SCREEN_WIDTHS).toEqual([390, 1440]);
    expect(screenFile('web', 'account-projects', 390)).toBe('web--account-projects--390.png');
  });

  it('go into the suite’s own test results', () => {
    const info = { project: { outputDir: '/repo/apps/web/test-results' } } as TestInfo;
    expect(screensDir(info)).toBe(join('/repo/apps/web/test-results', 'screens'));
  });

  it('refuse a name the report could not pair, before touching the page', async () => {
    const page = {} as Page;
    const info = {} as TestInfo;
    await expect(captureScreen(page, info, 'web', 'Account Projects')).rejects.toThrow(
      'kebab-case',
    );
    await expect(captureScreen(page, info, 'Web', 'home')).rejects.toThrow('kebab-case');
  });

  it('need a page from a launched browser', async () => {
    const page = { context: () => ({ browser: () => null }) } as unknown as Page;
    await expect(captureScreen(page, {} as TestInfo, 'web', 'home')).rejects.toThrow(
      'launched browser',
    );
  });
});
