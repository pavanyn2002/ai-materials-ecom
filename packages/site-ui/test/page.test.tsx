// The page blocks (TF-UI-11, shared with Pro in TF-UI-20): server components with no client code,
// `data-ds` roots, and the app's link component wherever a block links.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  CONTROL,
  Facts,
  ListCard,
  Page,
  PageHead,
  Panel,
  RecordList,
  TableBox,
  ViewSwitch,
  cta,
  type ChromeLinkProps,
} from '../src/index';

function AppLink({ href, className, children, ...rest }: ChromeLinkProps): ReactNode {
  return (
    <a href={href} className={className} data-app-link="" {...rest}>
      {children}
    </a>
  );
}

describe('the page blocks', () => {
  it('stay server components (no directive, no hooks, no React Aria)', () => {
    for (const file of ['blocks.tsx', 'controls.ts']) {
      const source = readFileSync(join(__dirname, '../src/page', file), 'utf8');
      expect(source).not.toMatch(/^['"]use client['"]/m);
      expect(source).not.toMatch(/\buse(State|Effect|Ref|Context)\(/);
      expect(source).not.toMatch(/react-aria/);
    }
  });

  it('mark their roots data-ds', () => {
    const html = renderToStaticMarkup(
      <Page>
        <Panel id="p" title="T">
          <Facts items={[{ label: 'a', value: 'b' }]} />
        </Panel>
        <TableBox label="t">
          <table />
        </TableBox>
      </Page>,
    );
    expect(html.match(/data-ds="true"/g)?.length).toBe(4);
    expect(html).toContain('aria-labelledby="p-title"');
  });

  it('name a list card by its title, its toolbar and footer around the table', () => {
    const html = renderToStaticMarkup(
      <ListCard id="orders" title="Orders" toolbar={<p>Filter</p>} footer={<p>Older</p>}>
        <table />
      </ListCard>,
    );
    expect(html).toContain('aria-labelledby="orders-title"');
    expect(html).toContain('<h2 id="orders-title"');
    expect(html.indexOf('Filter')).toBeLessThan(html.indexOf('<table'));
    expect(html.indexOf('<table')).toBeLessThan(html.indexOf('Older'));
    const plain = renderToStaticMarkup(
      <ListCard>
        <table />
      </ListCard>,
    );
    expect(plain).not.toContain('aria-labelledby');
  });

  it('link with a plain anchor by default', () => {
    const html = renderToStaticMarkup(<PageHead title="T" back={{ href: '/x', label: 'Back' }} />);
    expect(html).toContain('<a href="/x"');
  });

  it("link with the app's component when given one", () => {
    const head = renderToStaticMarkup(
      <PageHead link={AppLink} title="T" back={{ href: '/x', label: 'Back' }} />,
    );
    const list = renderToStaticMarkup(
      <RecordList link={AppLink} label="L" rows={[{ key: 'a', href: '/a', title: 'A' }]} />,
    );
    const views = renderToStaticMarkup(
      <ViewSwitch
        link={AppLink}
        label="V"
        views={[
          { href: '/a', label: 'A', current: true },
          { href: '/b', label: 'B', current: false },
        ]}
      />,
    );
    for (const html of [head, list, views]) expect(html).toContain('data-app-link');
    expect(views).toContain('aria-current="page"');
  });

  it('give controls and calls to action a visible keyboard focus', () => {
    expect(CONTROL).toContain('focus-visible:ring-3');
    expect(cta('signal')).toContain('focus-visible:ring-3');
    expect(cta('outline', 'md')).toContain('hover:bg-surface-sunken');
  });
});
