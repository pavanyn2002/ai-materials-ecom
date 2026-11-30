// The in-app notification centre (communications.md §7.1, TP-17): the inbox lists the person's
// notifications with the unread ones marked in words, opens one with a link through the page's
// action, marks one without a link or all of them read, and pages back; the badge says the count in
// figures and words; and the rules the apps share keep a crafted query or link from going anywhere.
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import {
  INBOX_PAGE,
  inboxCursor,
  inboxTarget,
  inboxTime,
  NotificationInbox,
  olderInboxHref,
  UnreadBadge,
  type InboxItem,
} from '../src/index';

afterEach(cleanup);

const NAMES = { web: 'Brand', pro: 'Brand Pro', seller: 'Brand Seller Hub', ops: 'Brand Ops' };
const ID = (n: number) => `ntf_01M4T${'0'.repeat(20)}${n}`;
const noop = async () => undefined;

const items: InboxItem[] = [
  {
    id: ID(1),
    title: 'Brand: New quote for your project',
    link: {
      app: 'web',
      path: '/account/projects/prj_1/quotes',
      url: 'https://brand.example/account/projects/prj_1/quotes',
    },
    createdAt: '2026-10-25T06:00:00.000Z',
    readAt: null,
  },
  {
    id: ID(2),
    title: null,
    link: null,
    createdAt: '2026-10-24T06:00:00.000Z',
    readAt: null,
  },
  {
    id: ID(3),
    title: 'Brand Pro: a lead for you',
    link: { app: 'pro', path: '/leads/l_1', url: 'https://pro.brand.example/leads/l_1' },
    createdAt: '2026-10-23T06:00:00.000Z',
    readAt: '2026-10-23T07:00:00.000Z',
  },
];

const inbox = (over: Partial<Parameters<typeof NotificationInbox>[0]> = {}) =>
  render(
    <NotificationInbox
      items={items}
      app="web"
      appNames={NAMES}
      open={noop}
      markRead={noop}
      markAllRead={noop}
      unread={2}
      shownAt="2026-10-25T07:00:00.000Z"
      {...over}
    />,
  );

describe('the inbox', () => {
  it('lists each with its title, time and state, and opens one with a link', () => {
    const { container } = inbox();
    const list = screen.getByRole('list', { name: 'Your notifications' });
    const rows = within(list).getAllByRole('listitem');
    expect(rows).toHaveLength(3);
    // A link opens through the action, carrying only the id.
    const open = within(rows[0]!).getByRole('button', {
      name: 'Brand: New quote for your project',
    });
    const form = open.closest('form')!;
    expect([...form.querySelectorAll('input')].map((i) => [i.name, i.value])).toEqual([
      ['notificationId', ID(1)],
    ]);
    expect(within(rows[0]!).getByText('New')).toBeTruthy();
    expect(within(rows[0]!).getByText(/^25 Oct 2026, 11:30\sam$/i)).toBeTruthy();
    // Purged: a plain title, and a button to mark it read.
    expect(within(rows[1]!).getByText('A notification')).toBeTruthy();
    expect(
      within(rows[1]!).getByRole('button', { name: 'Mark “A notification” as read' }),
    ).toBeTruthy();
    // Read, and in another app: no "New", and it says where it opens.
    expect(within(rows[2]!).queryByText('New')).toBeNull();
    expect(within(rows[2]!).getByText('Opens in Brand Pro')).toBeTruthy();
    expect(within(rows[2]!).queryByRole('button', { name: /Mark/ })).toBeNull();
    // Mark all carries the time the page was shown.
    const all = screen.getByRole('button', { name: 'Mark all as read' }).closest('form')!;
    expect(all.querySelector('input')?.value).toBe('2026-10-25T07:00:00.000Z');
    expect(container.querySelectorAll('.ui-inbox__item--unread')).toHaveLength(2);
  });

  it('says when there is nothing, offers no "mark all" with none unread, and pages', () => {
    inbox({ items: [], unread: 0 });
    expect(screen.getByText(/Nothing here yet/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Mark all as read' })).toBeNull();
    cleanup();
    inbox({ items: [], unread: 0, newestHref: '/inbox' });
    expect(screen.getByText('No older notifications.')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Back to the newest' }).getAttribute('href')).toBe(
      '/inbox',
    );
    cleanup();
    inbox({ olderHref: '/inbox?before=x', text: { older: 'पुरानी सूचनाएँ' } });
    const pages = screen.getByRole('navigation', { name: 'More notifications' });
    expect(within(pages).getByRole('link', { name: 'पुरानी सूचनाएँ' }).getAttribute('href')).toBe(
      '/inbox?before=x',
    );
  });
});

describe('the unread badge', () => {
  it('shows the count in figures and words, caps the figure, and is absent at none', () => {
    const { container, rerender } = render(<UnreadBadge count={3} />);
    expect(container.textContent).toBe('33 unread');
    expect(container.querySelector('[aria-hidden="true"]')?.textContent).toBe('3');
    rerender(<UnreadBadge count={150} text={{ unreadCount: '{n} अपठित' }} />);
    expect(container.querySelector('[aria-hidden="true"]')?.textContent).toBe('99+');
    expect(screen.getByText('150 अपठित')).toBeTruthy();
    rerender(<UnreadBadge count={0} />);
    expect(container.innerHTML).toBe('');
  });
});

describe('the shared rules', () => {
  it('take a cursor only when both parts are well formed', () => {
    const before = '2026-10-25T06:00:00.000Z';
    expect(inboxCursor({ before, beforeId: ID(1) })).toEqual({ before, beforeId: ID(1) });
    expect(inboxCursor({ before })).toEqual({});
    expect(inboxCursor({ before: 'yesterday', beforeId: ID(1) })).toEqual({});
    expect(inboxCursor({ before, beforeId: 'ntf_<script>' })).toEqual({});
    expect(inboxCursor({ before: [before], beforeId: [ID(1)] })).toEqual({});
    expect(inboxTime('2026-02-30T00:00:00Z')).toBeUndefined();
    expect(inboxTime(42)).toBeUndefined();
  });

  it('link the next page only from a full one', () => {
    expect(olderInboxHref('/inbox', items)).toBeNull();
    const full = Array.from({ length: INBOX_PAGE }, () => items[0]!);
    expect(olderInboxHref('/inbox', full)).toBe(
      `/inbox?before=2026-10-25T06%3A00%3A00.000Z&beforeId=${ID(1)}`,
    );
  });

  it('open a path on this app, another app by its URL, and nothing that leaves', () => {
    const link = items[0]!.link!;
    expect(inboxTarget(link, 'web')).toBe('/account/projects/prj_1/quotes');
    expect(inboxTarget(link, 'pro')).toBe('https://brand.example/account/projects/prj_1/quotes');
    expect(inboxTarget(null, 'web')).toBeNull();
    expect(inboxTarget({ ...link, path: '//evil.example/x' }, 'web')).toBeNull();
    expect(inboxTarget({ ...link, path: '/\\evil.example' }, 'web')).toBeNull();
    expect(inboxTarget({ ...link, path: 'relative' }, 'web')).toBeNull();
    expect(inboxTarget({ ...link, app: 'ops', url: 'javascript:alert(1)' }, 'web')).toBeNull();
    expect(inboxTarget({ ...link, app: 'ops', url: 'not a url' }, 'web')).toBeNull();
  });
});
