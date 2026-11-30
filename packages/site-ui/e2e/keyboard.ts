// TF-UI-50's keyboard check (WCAG 2.1.1, 2.4.1, 2.4.3, 2.4.7, 2.4.11), in two passes over a
// freshly loaded page:
// 1. The first Tab reaches a visible "skip" link; Enter on it and Tab land in its target (main).
// 2. From the page's start again (a reload), Tab walks the chrome and then the content. Each stop
//    has a size, is on screen, is not covered by fixed chrome, and shows a focus indicator: once
//    focus has moved on, its outline, shadow, border, background, underline, colour, clip or size
//    (or its parent's, a neighbour's or its label's) differs from what it was while focused. The
//    resting state is read from the real next Tab, two frames later, so React Aria's
//    `data-focus-visible` has settled and no handler sees a synthetic blur. Transitions are off for
//    the walk, so both states are at rest. Playwright is only a type here (see screens.ts).
import type { Page } from '@playwright/test';

export interface KeyboardAuditOptions {
  /** Tabs in the second pass; the walk ends early when focus leaves the page. */
  stops?: number;
  /** The skip link's text. */
  skip?: RegExp;
}

export interface KeyboardAudit {
  /** Each problem as "<pass> stop n, <element>: what is wrong". */
  problems: string[];
  /** The elements the second pass focused, in order, for the report. */
  visited: string[];
}

interface Focused {
  label: string;
  tag: string;
  href: string | null;
  text: string;
  sized: boolean;
  large: boolean;
  inView: boolean;
  coveredBy: string | null;
  /** Focus is where it was at the previous stop. */
  stuck: boolean;
}

interface Stop {
  /** The previous stop's verdict, now that focus has left it; null when there was none. */
  previous: { label: string; indicated: boolean } | null;
  /** What has focus now; null when focus has left the page. */
  current: Focused | null;
}

const NO_MOTION_ID = 'tf-ui-50-no-motion';

/** Call right after the page loads; the page is reloaded once for the second pass. */
export async function keyboardAudit(
  page: Page,
  { stops = 40, skip = /skip/i }: KeyboardAuditOptions = {},
): Promise<KeyboardAudit> {
  const problems = await skipPass(page, skip);
  await page.reload();
  const walk = await walkPass(page, stops);
  return { problems: [...problems, ...walk.problems], visited: walk.visited };
}

async function skipPass(page: Page, skip: RegExp): Promise<string[]> {
  await calm(page);
  const problems: string[] = [];
  try {
    await page.keyboard.press('Tab');
    const first = (await page.evaluate(inspectStop)).current;
    if (!first) return ['skip: the first Tab reaches nothing'];
    const target = first.tag === 'a' && first.href?.startsWith('#') ? first.href.slice(1) : null;
    if (!target || !skip.test(first.text)) {
      return [`skip, ${first.label}: the first Tab does not reach a skip link`];
    }
    if (!first.large || !first.inView)
      problems.push(`skip, ${first.label}: not visible when focused`);
    await page.keyboard.press('Enter');
    await page.keyboard.press('Tab');
    const inside = await page.evaluate((id) => {
      const host = document.getElementById(id);
      return Boolean(host && document.activeElement && host.contains(document.activeElement));
    }, target);
    if (!inside) problems.push(`skip, ${first.label}: Tab after it is not inside #${target}`);
    return problems;
  } finally {
    await uncalm(page);
  }
}

async function walkPass(page: Page, stops: number): Promise<KeyboardAudit> {
  await calm(page);
  const problems: string[] = [];
  const visited: string[] = [];
  try {
    for (let stop = 0; stop <= stops; stop += 1) {
      await page.keyboard.press('Tab');
      // The last Tab only settles the previous stop's verdict.
      const { previous, current: seen } = await page.evaluate(inspectStop);
      if (previous && !previous.indicated) {
        problems.push(`walk stop ${stop - 1}, ${previous.label}: no visible focus indicator`);
      }
      if (!seen || stop === stops) break;
      visited.push(seen.label);
      if (seen.stuck) {
        problems.push(`walk stop ${stop}, ${seen.label}: Tab does not move focus on`);
        break;
      }
      if (!seen.sized) problems.push(`walk stop ${stop}, ${seen.label}: focused but has no size`);
      else if (!seen.inView) problems.push(`walk stop ${stop}, ${seen.label}: focused off screen`);
      if (seen.coveredBy)
        problems.push(`walk stop ${stop}, ${seen.label}: covered by ${seen.coveredBy}`);
    }
  } finally {
    await uncalm(page);
  }
  return { problems, visited };
}

/** Transitions and animations off, and the walk's memory cleared. */
async function calm(page: Page): Promise<void> {
  await page.evaluate((id) => {
    const style = document.createElement('style');
    style.id = id;
    style.textContent =
      '*,*::before,*::after{transition:none!important;animation:none!important;scroll-behavior:auto!important}';
    document.head.append(style);
    delete (window as { __tfUi50?: unknown }).__tfUi50;
  }, NO_MOTION_ID);
}

/** Undoes `calm`; a page that has gone away is not an error worth hiding the real one for. */
async function uncalm(page: Page): Promise<void> {
  await page
    .evaluate((id) => document.getElementById(id)?.remove(), NO_MOTION_ID)
    .catch(() => undefined);
}

/**
 * Runs in the page (serialised alone: it may use nothing from this module), two frames after a
 * Tab: the previous stop's resting state against what it was while focused, then what has focus.
 */
async function inspectStop(): Promise<Stop> {
  await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
  type Memory = { el: Element; label: string; targets: Element[]; focused: string[] };
  const store = window as { __tfUi50?: Memory };
  const name = (node: Element) => {
    const labelled = (node as HTMLInputElement).labels?.[0]?.innerText;
    const aria = node.getAttribute('aria-label') ?? labelled;
    const text = (aria ?? (node as HTMLElement).innerText ?? '').replace(/\s+/g, ' ').trim();
    const id = node.id ? `#${node.id}` : '';
    return `${node.tagName.toLowerCase()}${id}${text ? ` "${text.slice(0, 40)}"` : ''}`;
  };
  const targetsOf = (node: Element) =>
    [
      node,
      node.parentElement,
      node.previousElementSibling,
      node.nextElementSibling,
      ...Array.from((node as HTMLInputElement).labels ?? []),
    ].filter((n): n is Element => n !== null);
  const snapshot = (nodes: Element[]) =>
    nodes.map((node) => {
      const s = getComputedStyle(node);
      const r = node.getBoundingClientRect();
      return [
        s.outlineStyle === 'none'
          ? 'none'
          : `${s.outlineStyle} ${s.outlineWidth} ${s.outlineColor}`,
        s.boxShadow,
        s.borderColor,
        s.backgroundColor,
        s.textDecorationLine,
        s.color,
        s.clip,
        s.clipPath,
        s.opacity,
        `${Math.round(r.width)}x${Math.round(r.height)}`,
      ].join('|');
    });
  const before = store.__tfUi50;
  const previous =
    before && before.el.isConnected
      ? {
          label: before.label,
          indicated: snapshot(before.targets).some((style, i) => style !== before.focused[i]),
        }
      : null;
  const el = document.activeElement;
  if (!el || el === document.body || el === document.documentElement) {
    delete store.__tfUi50;
    return { previous, current: null };
  }
  const rect = el.getBoundingClientRect();
  const sized = rect.width >= 1 && rect.height >= 1;
  const inView =
    rect.bottom > 0 && rect.right > 0 && rect.top < innerHeight && rect.left < innerWidth;
  let coveredBy: string | null = null;
  if (sized && inView) {
    const x = Math.min(Math.max(rect.left + rect.width / 2, 0), innerWidth - 1);
    const y = Math.min(Math.max(rect.top + rect.height / 2, 0), innerHeight - 1);
    const hit = document.elementFromPoint(x, y);
    const labels = Array.from((el as HTMLInputElement).labels ?? []);
    const related = (n: Element) => n === el || el.contains(n) || n.contains(el);
    if (hit && !related(hit) && !labels.some((l) => l === hit || l.contains(hit))) {
      coveredBy = name(hit);
    }
  }
  const label = name(el);
  const targets = targetsOf(el);
  store.__tfUi50 = { el, label, targets, focused: snapshot(targets) };
  const current: Focused = {
    label,
    tag: el.tagName.toLowerCase(),
    href: el.getAttribute('href'),
    text: ((el as HTMLElement).innerText ?? '').trim(),
    sized,
    large: rect.width >= 8 && rect.height >= 8,
    inView,
    coveredBy,
    stuck: before?.el === el,
  };
  return { previous, current };
}
