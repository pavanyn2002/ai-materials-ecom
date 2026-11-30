// Every story renders (ADR-0025 D7, the composed-stories pattern of ADR-0014), and the server
// components stay server components: they render to HTML with no React Aria and no 'use client'.
import { composeStories } from '@storybook/react-vite';
import { cleanup, render } from '@testing-library/react';
import { Bell } from 'lucide-react';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it } from 'vitest';
import * as stories from '../src/primitives/primitives.stories';
import * as valueStories from '../src/primitives/values.stories';
import * as chromeStories from '../src/chrome/chrome.stories';
import {
  Alert,
  Badge,
  Card,
  CardTitle,
  cn,
  Icon,
  Separator,
  Skeleton,
  SkipLinks,
} from '../src/index';

afterEach(cleanup);

describe('the stories', () => {
  const rendered = { ...composeStories(stories), ...composeStories(chromeStories) };
  for (const [name, Story] of Object.entries(rendered)) {
    it(`renders ${name}`, () => {
      const { container } = render(<Story />);
      expect(container.firstElementChild).not.toBeNull();
    });
  }
});

// React Aria renders a date field's native input for the form beside the field's root, not inside
// it: out of the tab order, in an aria-hidden, visually hidden (1 px, absolutely placed)
// container, so no browser default the legacy layer restores can show on it.
function isVisuallyHiddenInput(element: Element): boolean {
  if (!(element instanceof HTMLInputElement) || element.tabIndex !== -1) return false;
  for (let node = element.parentElement; node; node = node.parentElement) {
    const { position, width, height } = node.style;
    const isOnePixel = position === 'absolute' && width === '1px' && height === '1px';
    if (isOnePixel || node.getAttribute('aria-hidden') === 'true') return true;
  }
  return false;
}

// The apps' legacy layer puts the browser's defaults back outside `[data-ds]` (legacy-base.css);
// every primitive marks its root, so its controls, links, lists, headings and tables keep
// Tailwind's preflight wherever a screen places them.
describe('the data-ds roots', () => {
  const all = {
    ...composeStories(stories),
    ...composeStories(valueStories),
    ...composeStories(chromeStories),
  };
  const reverted = 'button, input, select, textarea, a, ul, ol, table, h1, h2, h3, h4, h5, h6, svg';
  for (const [name, Story] of Object.entries(all)) {
    it(`cover every control and list in ${name}`, () => {
      const { baseElement } = render(<Story />);
      const outside = [...baseElement.querySelectorAll(reverted)].filter(
        (element) => !element.closest('[data-ds]') && !isVisuallyHiddenInput(element),
      );
      expect(outside.map((element) => element.outerHTML.slice(0, 80))).toEqual([]);
    });
  }
});

const serverSafeModules = ['button-styles', 'paise', 'toast-timing', 'rich-text-state'];

describe('the server components', () => {
  it('have no client directive and import no React Aria', () => {
    const serverSafe = [
      'layout.tsx',
      'icon.tsx',
      'cn.ts',
      'button-styles.ts',
      'paise.ts',
      'toast-timing.ts',
      'rich-text-state.ts',
    ];
    for (const file of serverSafe) {
      // The tests run from the package's folder.
      const source = readFileSync(join(process.cwd(), 'src/primitives', file), 'utf8');
      expect(source.startsWith("'use client'"), file).toBe(false);
      expect(source, file).not.toContain('react-aria-components');
      expect(source, file).not.toContain("from './utils'");
    }
  });

  it('mark every module with React Aria or hooks as client code, and the index takes values a server may call from server-safe modules', () => {
    // Components (.tsx) with React Aria or hooks are client modules. A helper (.ts) may import a
    // React Aria function, as utils.ts imports composeRenderProps, as long as only client modules
    // import the helper. Stories are Storybook's, never imported by an app.
    const modules = ['src/primitives', 'src/chrome'].flatMap((dir) =>
      readdirSync(join(process.cwd(), dir))
        .filter((name) => /\.tsx?$/.test(name) && !name.endsWith('.stories.tsx'))
        .map((name) => join(dir, name)),
    );
    for (const file of modules) {
      const source = readFileSync(join(process.cwd(), file), 'utf8');
      const isClient = source.startsWith("'use client'");
      if (
        file.endsWith('.tsx') &&
        /react-aria-components'|use(State|Effect|Context|Id|Ref)\(/.test(source)
      ) {
        expect(isClient, file).toBe(true);
      }
      if (source.includes("from './utils'")) expect(isClient, file).toBe(true);
    }
    const index = readFileSync(join(process.cwd(), 'src/index.ts'), 'utf8');
    for (const value of ['button', 'TOAST_DURATION_MS', 'paiseToRupees', 'allowedFormat']) {
      const pattern = new RegExp(
        String.raw`export \{[^}]*\b${value}\b[^}]*\} from '\./primitives/([a-z-]+)'`,
      );
      const from = pattern.exec(index)?.[1];
      expect(from, value).toBeDefined();
      expect(serverSafeModules, value).toContain(from);
    }
  });

  it('render to HTML on the server', () => {
    const html = renderToStaticMarkup(
      <Card>
        <CardTitle as="h2">Kitchen</CardTitle>
        <Badge tone="success">Paid</Badge>
        <Alert tone="danger" title="Not done." />
        <Separator />
        <Skeleton className="h-4" />
        <Icon icon={Bell} label="Notifications" />
      </Card>,
    );
    expect(html).toContain('<h2');
    expect(html).toContain('role="alert"');
    expect(html).toContain('role="separator"');
    expect(html).toContain('aria-hidden="true"');
    expect(html).toContain('role="img"');
    expect(html).toContain('aria-label="Notifications"');
    // No frosted surface since TB-02.
    expect(html).not.toContain('ds-glass');
  });

  it('give an alert a polite role unless it is a danger', () => {
    const polite = renderToStaticMarkup(<Alert title="Saved" />);
    expect(polite).toContain('role="status"');
    expect(renderToStaticMarkup(<Alert tone="warning" />)).toContain('role="status"');
  });

  it('hide a decorative separator and orient a vertical one', () => {
    expect(renderToStaticMarkup(<Separator decorative />)).toContain('aria-hidden="true"');
    expect(renderToStaticMarkup(<Separator orientation="vertical" />)).toContain(
      'aria-orientation="vertical"',
    );
  });

  it('list skip links to the page’s landmarks', () => {
    const html = renderToStaticMarkup(
      <SkipLinks label="Skip links" links={[{ href: '#main', label: 'Skip to content' }]} />,
    );
    expect(html).toContain('aria-label="Skip links"');
    expect(html).toContain('href="#main"');
  });

  it('merge classes, the caller’s winning a conflict', () => {
    expect(cn('px-2 text-ink', false, undefined, 'px-4')).toBe('text-ink px-4');
    expect(renderToStaticMarkup(<Badge className="px-4">x</Badge>)).toContain('px-4');
  });
});
