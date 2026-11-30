// The product guide's screenshots (docs/guide): each step of a flow, captured as the suite's own
// device sees it, with the words the guide prints beside it. A step is a JPEG of the page at rest
// plus one line of `steps.jsonl` (its number, title, caption and route), both in the suite's
// test-results under `guide/<app>/<flow>/`, which the gate collects (`pnpm guide:collect`).
// Playwright is only a type here (see screens.ts).
import { readFileSync } from 'node:fs';
import { appendFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import type { Locator, Page, TestInfo } from '@playwright/test';
import { loadImages, settle } from './screens';

/**
 * A photo for the guide's uploads, so a step that shows one shows a room, not a 1×1 dot: a sunlit
 * room drawn for the guide (640 × 480 PNG). Its back wall and floor are where the visualiser's
 * guide scene marks them (back wall 0.3–0.7 across, 0.1–0.55 down; floor from there to 0.95).
 * Read when asked for, not on import: unit tests load this module where it is not a file.
 */
export function guidePhoto(): Buffer<ArrayBuffer> {
  return readFileSync(new URL('./fixtures/room.png', import.meta.url));
}
/** One oak-look tile of four planks (256 × 256 PNG): the visualiser lays it at its real size. */
export function guideTexture(): Buffer<ArrayBuffer> {
  return readFileSync(new URL('./fixtures/oak-tile.png', import.meta.url));
}

const NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** What the guide says about one step. */
export interface GuideStep {
  /** The app whose screen it is: web, pro, seller, ops or cms. */
  app: string;
  /** The flow it belongs to, in kebab case: `hire-a-professional`. */
  flow: string;
  /** Its place in the flow, from 1; the file name and the guide's order. */
  step: number;
  /** A short heading: "Compare the quotes". */
  title: string;
  /** One or two sentences for the reader: what they see and what to do. */
  caption: string;
  /** The whole page instead of the viewport (long forms, reports). */
  fullPage?: boolean;
  /** Only this part of the page, e.g. a dialog. */
  target?: Locator;
}

/** One line of a flow's `steps.jsonl`. */
export interface GuideRecord {
  app: string;
  flow: string;
  step: number;
  title: string;
  caption: string;
  route: string;
  file: string;
  width: number;
  height: number;
}

/** A step's file: `<nn>-<title in kebab case>.jpg`, at most 60 letters of title. */
export function guideFile(step: number, title: string): string {
  const slug = title
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 60)
    .replace(/-$/, '');
  return `${String(step).padStart(2, '0')}-${slug || 'step'}.jpg`;
}

/** Where a flow's steps go: the suite's own test-results, which the gate collects. */
export const guideDir = (testInfo: TestInfo, app: string, flow: string) =>
  join(testInfo.project.outputDir, 'guide', app, flow);

/** The path a route is shown as: ids of 20 or more letters and digits read as `:id`. */
export function guideRoute(url: string): string {
  const { pathname } = new URL(url);
  return pathname
    .split('/')
    .map((part) => (/^[A-Za-z0-9_-]{20,}$/.test(part) || /^\d{4,}$/.test(part) ? ':id' : part))
    .join('/');
}

/**
 * In the page (so it names nothing outside itself): readies it for a capture of a section or the
 * whole page, which is stitched under one viewport. It scrolls to the top, lays each sticky element
 * out where it sits in the page (a sticky header would otherwise be drawn wherever the viewport
 * last was) and hides what is fixed in the lower half: the phone menu pinned to the bottom and
 * small floating buttons such as the help chat's, remembering what it changed. Returns how many
 * elements it changed.
 */
function holdBars(): number {
  window.scrollTo(0, 0);
  let count = 0;
  for (const el of Array.from(document.body.querySelectorAll<HTMLElement>('*'))) {
    const { position, visibility } = getComputedStyle(el);
    if (position === 'sticky') {
      el.setAttribute('data-guide-position', el.style.position);
      el.style.position = 'static';
      count += 1;
      continue;
    }
    if (position !== 'fixed' || visibility === 'hidden') continue;
    const box = el.getBoundingClientRect();
    if (box.height === 0 || box.top < window.innerHeight / 2) continue;
    // A bar pinned to the bottom (not a full-height side menu that merely reaches it), or a small
    // button floating above it.
    const pinned = box.bottom >= window.innerHeight - 2;
    const floating = box.width <= window.innerWidth / 3 && box.height <= window.innerHeight / 4;
    if (!pinned && !floating) continue;
    el.setAttribute('data-guide-hidden', el.style.visibility);
    el.style.visibility = 'hidden';
    count += 1;
  }
  return count;
}

/**
 * In the page: for a capture of the screen as it is, hides each small floating button in the lower
 * half (the help chat's launcher), which would cover what the step shows; the phone menu and
 * notices stay. Remembers what it hid. Returns how many.
 */
function holdFloatingButtons(): number {
  let count = 0;
  for (const el of Array.from(document.body.querySelectorAll<HTMLElement>('*'))) {
    const { position, visibility } = getComputedStyle(el);
    if (position !== 'fixed' || visibility === 'hidden') continue;
    const box = el.getBoundingClientRect();
    if (box.height === 0 || box.top < window.innerHeight / 2) continue;
    if (box.width > window.innerWidth / 3 || box.height > window.innerHeight / 4) continue;
    // A button, not a notice.
    if (!el.querySelector('button, a') && !el.matches('button, a')) continue;
    if (el.closest('[aria-live], [role="status"], [role="alert"]')) continue;
    if (el.querySelector('[aria-live], [role="status"], [role="alert"]')) continue;
    el.setAttribute('data-guide-hidden', el.style.visibility);
    el.style.visibility = 'hidden';
    count += 1;
  }
  return count;
}

/** In the page: puts back what holdBars or holdFloatingButtons changed. */
function releaseBars(): void {
  for (const el of Array.from(document.querySelectorAll<HTMLElement>('[data-guide-hidden]'))) {
    el.style.visibility = el.getAttribute('data-guide-hidden') ?? '';
    el.removeAttribute('data-guide-hidden');
  }
  for (const el of Array.from(document.querySelectorAll<HTMLElement>('[data-guide-position]'))) {
    el.style.position = el.getAttribute('data-guide-position') ?? '';
    el.removeAttribute('data-guide-position');
  }
}

/**
 * Captures the page as it is now (after images load and animations finish) as one step of a flow,
 * and records its words. Returns the record. The page is not reloaded: the step shows exactly what
 * the test just did, an open dialog or a filled form included.
 */
export async function guideStep(
  page: Page,
  testInfo: TestInfo,
  step: GuideStep,
): Promise<GuideRecord> {
  if (!NAME.test(step.app) || !NAME.test(step.flow)) {
    throw new Error(`a guide step's app and flow are kebab-case words: ${step.app}, ${step.flow}`);
  }
  if (!Number.isInteger(step.step) || step.step < 1 || step.step > 99) {
    throw new Error(`a guide step is numbered 1 to 99: ${step.step}`);
  }
  if (!step.title.trim() || !step.caption.trim()) {
    throw new Error(`guide step ${step.flow} ${step.step} needs a title and a caption`);
  }
  const dir = guideDir(testInfo, step.app, step.flow);
  await mkdir(dir, { recursive: true });
  await loadImages(page);
  await settle(page);
  const file = guideFile(step.step, step.title);
  const path = join(dir, file);
  const options = { path, type: 'jpeg', quality: 82, animations: 'disabled' } as const;
  if (step.target || step.fullPage) {
    // A section or the whole page can be taller than the screen and is then stitched too.
    const changed = await page.evaluate(holdBars);
    try {
      if (step.target) await step.target.screenshot(options);
      else await page.screenshot({ ...options, fullPage: true });
    } finally {
      if (changed > 0) await page.evaluate(releaseBars);
    }
  } else {
    const changed = await page.evaluate(holdFloatingButtons);
    try {
      await page.screenshot(options);
    } finally {
      if (changed > 0) await page.evaluate(releaseBars);
    }
  }
  const viewport = page.viewportSize() ?? { width: 0, height: 0 };
  const record: GuideRecord = {
    app: step.app,
    flow: step.flow,
    step: step.step,
    title: step.title.trim(),
    caption: step.caption.trim(),
    route: guideRoute(page.url()),
    file,
    width: viewport.width,
    height: viewport.height,
  };
  await appendFile(join(dir, 'steps.jsonl'), `${JSON.stringify(record)}\n`);
  await testInfo.attach(`${step.flow} ${step.step}: ${record.title}`, {
    path,
    contentType: 'image/jpeg',
  });
  return record;
}
