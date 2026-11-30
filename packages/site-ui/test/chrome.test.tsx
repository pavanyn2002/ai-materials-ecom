// The chrome (TF-UI-03, re-skinned in TB-02): which item is current, the navigation bar's and the
// bottom bar's marks, the disclosures' dismissal, the menus' keyboard and pointer paths, the
// console's drawer, and the server pieces rendering with no client code.
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ConsoleLayout,
  FloatingAction,
  MenuDisclosure,
  MobileBottomBar,
  ProfileMenu,
  SearchBar,
  SiteFooter,
  SiteFrame,
  SiteHeader,
  SiteNav,
  activeNavId,
  type ChromeLinkProps,
  type ChromeNavItem,
} from '../src/index';

afterEach(cleanup);

const ITEMS: ChromeNavItem[] = [
  { id: 'home', href: '/', label: 'Home', exact: true },
  { id: 'services', href: '/services', label: 'Services' },
  { id: 'jobs', href: '/jobs?view=open', label: 'Jobs', also: ['/projects', '/calendar'] },
  { id: 'job-new', href: '/jobs/new', label: 'New job' },
  { id: 'inbox', href: '/inbox', label: 'Inbox', badge: { text: '3', label: '3 unread' } },
];

describe('activeNavId', () => {
  it('marks home only on its own path', () => {
    expect(activeNavId(ITEMS, '/')).toBe('home');
    expect(activeNavId(ITEMS, '/about')).toBeUndefined();
  });

  it('takes the longest path that covers the page, query and hash aside', () => {
    expect(activeNavId(ITEMS, '/services/tiling?city=blr')).toBe('services');
    expect(activeNavId(ITEMS, '/jobs')).toBe('jobs');
    expect(activeNavId(ITEMS, '/jobs/new#top')).toBe('job-new');
    expect(activeNavId(ITEMS, '/jobs/42')).toBe('jobs');
  });

  it('counts the paths an item also covers, and no near miss', () => {
    expect(activeNavId(ITEMS, '/projects/7/milestones')).toBe('jobs');
    expect(activeNavId(ITEMS, '/calendar')).toBe('jobs');
    expect(activeNavId(ITEMS, '/servicesx')).toBeUndefined();
    expect(activeNavId([{ id: 'a', href: '/a/' }], '/a/b')).toBe('a');
  });

  it('never marks a link to a section of a page', () => {
    expect(activeNavId([...ITEMS, { id: 'how', href: '/#how', label: 'How' }], '/')).toBe('home');
    expect(activeNavId([{ id: 'how', href: '/#how' }], '/')).toBeUndefined();
  });

  it('honours an exact item that is not home', () => {
    expect(activeNavId([{ id: 'x', href: '/x', exact: true }], '/x/y')).toBeUndefined();
  });
});

describe('the server pieces', () => {
  it('have no client directive and import no React Aria', () => {
    for (const file of ['nav.tsx', 'site-header.tsx', 'site-nav.tsx', 'site-footer.tsx']) {
      const source = readFileSync(join(process.cwd(), 'src/chrome', file), 'utf8');
      expect(source.startsWith("'use client'"), file).toBe(false);
      expect(source, file).not.toContain('react-aria-components');
      expect(source, file).not.toContain('primitives/utils');
    }
  });

  it('order header, navigation bar, content and footer, above the bottom bar', () => {
    const html = renderToStaticMarkup(
      <SiteFrame
        header={<SiteHeader brand={<a href="/">Site works</a>}>actions</SiteHeader>}
        nav={<p>navigation</p>}
        overlays={<p>overlays</p>}
        footer={<p>footer</p>}
        hasBottomBar
      >
        <main>content</main>
      </SiteFrame>,
    );
    expect(html).toContain('<header');
    // Sticky and opaque: nothing scrolls under a see-through surface, and no frame padding.
    expect(html).toContain('sticky top-0');
    expect(html).not.toMatch(/backdrop|ds-glass/);
    expect(html.indexOf('navigation')).toBeLessThan(html.indexOf('content'));
    expect(html).toContain('pb-[calc(4.5rem+env(safe-area-inset-bottom))]');
    expect(html.indexOf('content')).toBeLessThan(html.indexOf('footer'));
    expect(html).not.toContain('use client');
  });

  it('leave the content its whole width with no bottom bar', () => {
    const html = renderToStaticMarkup(
      <SiteFrame header={<SiteHeader brand="Site works" />}>
        <main>content</main>
      </SiteFrame>,
    );
    expect(html).not.toContain('safe-area-inset-bottom');
  });

  it('render the menu disclosure, the search and the footer without scripts', () => {
    const Link = ({ children, ...props }: ChromeLinkProps) => (
      <a data-router="" {...props}>
        {children}
      </a>
    );
    render(
      <>
        <MenuDisclosure label="Menu" navLabel="Menu" items={ITEMS} link={Link} />
        <SearchBar action="/search" id="q" label="Search materials" defaultValue="tile" />
        <SiteFooter
          brand="Site works"
          tagline="Paid one milestone at a time."
          contact={<a href="mailto:a@example.com">a@example.com</a>}
          columns={[{ title: 'Shop', links: [{ href: '/products', label: 'Materials' }] }]}
          legal={<p>Example Builders Private Limited</p>}
          link={Link}
        />
      </>,
    );
    const menu = screen.getByRole('navigation', { name: 'Menu' });
    expect(within(menu).getAllByRole('link')).toHaveLength(ITEMS.length);
    expect(menu.closest('details')?.querySelector('summary')?.textContent).toBe('Menu');
    expect(within(menu).getByRole('link', { name: 'Services' }).hasAttribute('data-router')).toBe(
      true,
    );

    const search = screen.getByRole('search');
    expect(search.getAttribute('action')).toBe('/search');
    const input = screen.getByLabelText('Search materials') as HTMLInputElement;
    expect([input.name, input.value, input.type]).toEqual(['q', 'tile', 'search']);

    const footer = screen.getByRole('contentinfo');
    expect(within(footer).getByRole('heading', { name: 'Shop' })).toBeDefined();
    expect(within(footer).getByRole('link', { name: 'Materials' }).getAttribute('href')).toBe(
      '/products',
    );
    expect(footer.textContent).toContain('Example Builders Private Limited');
  });

  it('leave out the footer parts it is not given', () => {
    render(<SiteFooter brand="Site works" />);
    const footer = screen.getByRole('contentinfo');
    expect(within(footer).queryByRole('heading')).toBeNull();
    expect(within(footer).queryByRole('link')).toBeNull();
  });
});

describe('the disclosures', () => {
  it('close on Escape with focus back on the summary, on a press outside and on a choice', () => {
    render(
      <>
        <MenuDisclosure label="More" navLabel="More" items={ITEMS} variant="more" />
        <button type="button">Elsewhere</button>
      </>,
    );
    const details = screen.getByRole('navigation', { name: 'More' }).closest('details')!;
    const summary = details.querySelector('summary')!;
    details.open = true;
    fireEvent.keyDown(within(details).getByRole('link', { name: 'Home' }), { key: 'Escape' });
    expect(details.open).toBe(false);
    expect(document.activeElement).toBe(summary);

    details.open = true;
    fireEvent.pointerDown(screen.getByRole('button', { name: 'Elsewhere' }));
    expect(details.open).toBe(false);

    details.open = true;
    fireEvent.pointerDown(within(details).getByRole('link', { name: 'Services' }));
    expect(details.open).toBe(true);
    fireEvent.click(within(details).getByRole('link', { name: 'Services' }));
    expect(details.open).toBe(false);
  });
});

describe('the navigation', () => {
  it('marks the current page in words and with its rule, and reads a count', () => {
    render(<SiteNav items={ITEMS} activeId="services" label="Main" />);
    const nav = screen.getByRole('navigation', { name: 'Main' });
    const current = within(nav).getByRole('link', { name: 'Services' });
    expect(current.getAttribute('aria-current')).toBe('page');
    expect(current.className).toContain('border-b-brand');
    expect(within(nav).getByRole('link', { name: 'Home' }).getAttribute('aria-current')).toBeNull();
    // The badge's words are read with the link; its number is for the eye.
    expect(within(nav).getByRole('link', { name: 'Inbox, 3 unread' })).toBeDefined();
    expect(screen.queryByRole('navigation', { name: 'More' })).toBeNull();
  });

  it('marks nothing when the page is none of the items', () => {
    render(<SiteNav items={ITEMS} label="Main" />);
    expect(document.querySelector('[aria-current]')).toBeNull();
  });

  it('puts the other places behind More, outside the scrolling list, through the given link', () => {
    const seen: string[] = [];
    const Link = (props: ChromeLinkProps) => {
      seen.push(props.href);
      return <a {...props} />;
    };
    render(
      <SiteNav
        items={ITEMS.slice(0, 2)}
        label="Main"
        link={Link}
        end={<span>Vendor</span>}
        more={{ label: 'More', items: [{ id: 'cart', href: '/cart', label: 'Cart' }] }}
      />,
    );
    const more = screen.getByRole('navigation', { name: 'More' });
    expect(more.closest('details')?.querySelector('summary')?.textContent).toBe('More');
    expect(screen.getByRole('navigation', { name: 'Main' }).contains(more)).toBe(false);
    expect(seen).toEqual(['/', '/services', '/cart']);
    expect(screen.getByText('Vendor')).toBeDefined();
  });

  it('lays the bottom bar out as one column per item, through the given link', () => {
    const seen: string[] = [];
    const Link = (props: ChromeLinkProps) => {
      seen.push(props.href);
      return <a {...props} />;
    };
    render(
      <MobileBottomBar items={ITEMS.slice(0, 4)} activeId="jobs" label="Shortcuts" link={Link} />,
    );
    const nav = screen.getByRole('navigation', { name: 'Shortcuts' });
    expect(nav.querySelector('ul')?.style.gridTemplateColumns).toBe('repeat(4, minmax(0, 1fr))');
    const jobs = within(nav).getByRole('link', { name: 'Jobs' });
    expect(jobs.getAttribute('aria-current')).toBe('page');
    expect(jobs.className).toContain('border-brand');
    expect(seen).toContain('/jobs?view=open');
  });

  it('reads the badge in the bottom bar too', () => {
    render(<MobileBottomBar items={ITEMS.slice(4)} label="Shortcuts" />);
    expect(screen.getByRole('link', { name: 'Inbox, 3 unread' })).toBeDefined();
  });
});

describe('the menus', () => {
  it('open the profile menu, follow a link item and report an action', async () => {
    const user = userEvent.setup();
    const onAction = vi.fn();
    render(
      <ProfileMenu
        label="Your account"
        onAction={onAction}
        items={[
          { id: 'projects', label: 'Your projects', href: '/account/projects' },
          { id: 'inbox', label: 'Inbox', href: '/inbox', badge: { text: '2', label: '2 unread' } },
          { id: 'sign-out', label: 'Sign out' },
        ]}
      />,
    );
    const trigger = screen.getByRole('button', { name: 'Your account' });
    await user.click(trigger);
    const menu = await screen.findByRole('menu');
    const items = within(menu).getAllByRole('menuitem');
    expect(items.map((item) => item.textContent)).toEqual(['Your projects', 'Inbox2', 'Sign out']);
    expect(within(menu).getByRole('menuitem', { name: 'Inbox, 2 unread' })).toBeDefined();
    expect(items[0]?.getAttribute('href')).toBe('/account/projects');
    await user.click(within(menu).getByRole('menuitem', { name: 'Sign out' }));
    expect(onAction).toHaveBeenCalledWith('sign-out');
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
  });

  it('open the floating action from the keyboard and offer external links in a new tab', async () => {
    const user = userEvent.setup();
    render(
      <FloatingAction
        label="Talk to us"
        items={[
          { id: 'call', label: 'Call us', href: 'tel:+910000000000' },
          { id: 'chat', label: 'WhatsApp', href: 'https://wa.me/910000000000', isExternal: true },
        ]}
      />,
    );
    screen.getByRole('button', { name: 'Talk to us' }).focus();
    await user.keyboard('{Enter}');
    const menu = await screen.findByRole('menu');
    const chat = within(menu).getByRole('menuitem', { name: 'WhatsApp' });
    expect(chat.getAttribute('target')).toBe('_blank');
    expect(chat.getAttribute('rel')).toBe('noopener noreferrer');
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
  });
});

describe('the console layout', () => {
  const sections = [
    { title: 'Work', items: [{ id: 'projects', href: '#projects', label: 'Projects' }] },
    { title: 'Finance', items: [{ id: 'payouts', href: '#payouts', label: 'Payouts' }] },
    { title: 'Admin', items: [] },
  ];

  it('shows the sections that have links, the header and the work area', () => {
    render(
      <ConsoleLayout
        brand="Site works Ops"
        sections={sections}
        activeId="payouts"
        navLabel="Ops modules"
        menuLabel="Open the menu"
        closeLabel="Close"
        footer="Environment: test"
        header={<p>Asha Admin</p>}
        headerClassName="shell__bar"
      >
        <p>Payouts waiting</p>
      </ConsoleLayout>,
    );
    const nav = screen.getByRole('navigation', { name: 'Ops modules' });
    expect(within(nav).getByRole('link', { name: 'Payouts' }).getAttribute('aria-current')).toBe(
      'page',
    );
    expect(nav.textContent).not.toContain('Admin');
    expect(screen.getByRole('banner').classList.contains('shell__bar')).toBe(true);
    expect(screen.getByRole('main').id).toBe('main');
    expect(screen.getByText('Environment: test')).toBeDefined();
  });

  it('shows an item’s count for the eye and in words for screen readers', () => {
    render(
      <ConsoleLayout
        brand="Seller Hub"
        sections={[
          {
            title: 'Orders',
            items: [
              {
                id: 'orders',
                href: '#orders',
                label: 'Orders',
                badge: { text: '3', label: '3 to accept' },
              },
            ],
          },
        ]}
        navLabel="Seller Hub"
        menuLabel="Open the menu"
        closeLabel="Close"
        header={null}
      >
        <p>Work</p>
      </ConsoleLayout>,
    );
    const nav = screen.getByRole('navigation', { name: 'Seller Hub' });
    const link = within(nav).getByRole('link', { name: 'Orders, 3 to accept' });
    // Named on the link itself: words in an sr-only span would be padded ("Orders , 3 ...").
    expect(link.getAttribute('aria-label')).toBe('Orders, 3 to accept');
  });

  it('opens the drawer from the menu button and closes it on a choice or the close button', async () => {
    const user = userEvent.setup();
    render(
      <ConsoleLayout
        brand="Site works Ops"
        sections={sections}
        navLabel="Ops modules"
        menuLabel="Open the menu"
        closeLabel="Close"
        header={null}
      >
        <p>Work</p>
      </ConsoleLayout>,
    );
    await user.click(screen.getByRole('button', { name: 'Open the menu' }));
    const drawer = await screen.findByRole('dialog', { name: 'Ops modules' });
    await user.click(within(drawer).getByRole('link', { name: 'Projects' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    await user.click(screen.getByRole('button', { name: 'Open the menu' }));
    const again = await screen.findByRole('dialog', { name: 'Ops modules' });
    await user.click(within(again).getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });
});
