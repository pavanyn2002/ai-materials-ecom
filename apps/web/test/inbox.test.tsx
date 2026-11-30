// The inbox's link in the account navigation (communications.md §7.1, TP-17): the web inbox's
// unread count from Comms beside it, and the link alone without a session or when Comms fails.
// The session and Comms are faked.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderAsync } from './render-async';

const fake = vi.hoisted(() => ({ token: vi.fn(), get: vi.fn() }));

vi.mock('../src/lib/account/session', () => ({
  sessionToken: fake.token,
  comms: () => ({ GET: fake.get }),
}));

const { InboxLink } = await import('../src/components/account/inbox-link');
const link = () => renderAsync(<InboxLink label="Inbox" unreadText="{n} unread" />);

beforeEach(() => {
  fake.token.mockReset().mockResolvedValue('tok');
  fake.get.mockReset().mockResolvedValue({ data: { unread: 4 } });
});

describe('the inbox link', () => {
  it('shows the web inbox’s unread count, in figures and words', async () => {
    const html = await link();
    expect(html).toContain('href="/account/notifications/inbox"');
    expect(html).toContain('<span aria-hidden="true">4</span>');
    expect(html).toContain('4 unread');
    expect(fake.get).toHaveBeenCalledWith('/v1/me/notifications/unread-count', {
      params: { query: { app: 'web' } },
    });
  });

  it('shows the link alone with none unread, no session, or Comms down', async () => {
    fake.get.mockResolvedValue({ data: { unread: 0 } });
    expect(await link()).not.toContain('unread');
    fake.token.mockResolvedValue(undefined);
    expect(await link()).not.toContain('unread');
    fake.token.mockResolvedValue('tok');
    fake.get.mockRejectedValue(new Error('down'));
    const html = await link();
    expect(html).toContain('Inbox');
    expect(html).not.toContain('unread');
  });
});
