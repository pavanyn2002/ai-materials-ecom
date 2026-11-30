// The account navigation's link to the inbox (communications.md §7.1, TP-17), with how many
// notifications are unread. It streams in after the frame; without a session, or when Comms cannot
// be read, the link shows without a count rather than holding the page.
import { UnreadBadge } from '@brand/ui';
import Link from 'next/link';
import { comms, sessionToken } from '../../lib/account/session';

export const INBOX_PATH = '/account/notifications/inbox';

async function unreadCount(): Promise<number> {
  const token = await sessionToken();
  if (!token) return 0;
  try {
    const { data } = await comms(token).GET('/v1/me/notifications/unread-count', {
      params: { query: { app: 'web' } },
    });
    return data?.unread ?? 0;
  } catch {
    return 0;
  }
}

export async function InboxLink({ label, unreadText }: { label: string; unreadText: string }) {
  const count = await unreadCount();
  return (
    <Link href={INBOX_PATH}>
      {label}
      <UnreadBadge count={count} text={{ unreadCount: unreadText }} />
    </Link>
  );
}
