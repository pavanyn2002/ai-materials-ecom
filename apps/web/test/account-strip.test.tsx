// The account's section strip (TF-UI-20): the section shown is the current link, the longest
// matching address wins (the inbox under notifications), and the inbox's slot renders in its place.
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

let path = '/account/statement';
vi.mock('next/navigation', () => ({ usePathname: () => path }));

const { AccountStrip } = await import('../src/components/account/account-strip');

const items = [
  { id: 'projects', href: '/account/projects', label: 'Projects' },
  { id: 'statement', href: '/account/statement', label: 'Statement' },
  { id: 'inbox', href: '/account/notifications/inbox', label: 'Inbox' },
  { id: 'notifications', href: '/account/notifications', label: 'Notifications' },
];

const render = () =>
  renderToStaticMarkup(
    <AccountStrip
      label="Your account"
      items={items}
      slotId="inbox"
      slot={<a href="/account/notifications/inbox">Inbox 2</a>}
    />,
  );

/** The one link marked current, whatever the attributes' order. */
const currentLink = (html: string) => html.match(/<a[^>]*aria-current="page"[^>]*>/)?.[0] ?? '';

describe('the account strip', () => {
  it('marks the section shown, and only it', () => {
    path = '/account/statement';
    const html = render();
    expect(html.match(/aria-current="page"/g)).toHaveLength(1);
    expect(currentLink(html)).toContain('href="/account/statement"');
  });

  it('marks a record under a section as that section', () => {
    path = '/account/projects/prj_1';
    expect(currentLink(render())).toContain('href="/account/projects"');
  });

  it('gives the inbox its slot and does not mark notifications on the inbox', () => {
    path = '/account/notifications/inbox';
    const html = render();
    expect(html).toContain('Inbox 2');
    expect(html).not.toContain('aria-current="page"');
  });
});
