// The seller's in-app notification centre (docs/design/communications.md §7.1, TP-17): what Comms
// told this person in Seller Hub and the links in it, newest first, a page at a time. Opening one
// marks it read and goes where it points; the settings stay on the notifications page. Seller Hub
// is in English (D31), so the list keeps @brand/ui's own words. In the app's look (TF-UI-40): the
// head and the messages are `data-ds` blocks; @brand/ui's inbox (not yet rebuilt) sits outside one.
import { inboxCursor, NotificationInbox, olderInboxHref, INBOX_PAGE } from '@brand/ui';
import type { Metadata } from 'next';
import Link from 'next/link';
import { Alert, HubHead, NotDone, Page, TEXT_LINK } from '../../../../components/ds';
import { runtimeBrand } from '../../../../lib/brand';
import { errorText } from '../../../../lib/messages';
import { comms, requireSeller } from '../../../../lib/session';
import { markAllNotificationsRead, markNotificationRead, openNotification } from './actions';

const PAGE = '/notifications/inbox';

export const metadata: Metadata = { title: 'Inbox' };

type Search = Promise<{ before?: string; beforeId?: string; error?: string }>;

export default async function InboxPage({ searchParams }: { searchParams: Search }) {
  const search = await searchParams;
  const seller = await requireSeller(PAGE);
  const cursor = inboxCursor(search);
  const client = comms(seller.token);
  const [listed, counted, brand] = await Promise.all([
    client.GET('/v1/me/notifications', {
      params: { query: { app: 'seller', limit: INBOX_PAGE, ...cursor } },
    }),
    client.GET('/v1/me/notifications/unread-count', { params: { query: { app: 'seller' } } }),
    runtimeBrand(),
  ]);
  const items = listed.data?.notifications ?? [];
  const names = {
    web: brand.names.product,
    pro: brand.names.pro,
    seller: brand.names.seller,
    ops: brand.names.ops,
  };
  return (
    <Page hostsLegacy>
      <HubHead
        title="Inbox"
        lede={
          <>
            What we have told you about your orders, offers and payouts in the last six months.{' '}
            <Link href="/notifications" className={TEXT_LINK}>
              Notification settings
            </Link>
          </>
        }
      />
      <NotDone text={errorText(search.error)} />
      {listed.data ? (
        <section className="min-w-0">
          <NotificationInbox
            items={items}
            app="seller"
            appNames={names}
            open={openNotification}
            markRead={markNotificationRead}
            markAllRead={markAllNotificationsRead}
            unread={counted.data?.unread ?? 0}
            shownAt={new Date().toISOString()}
            olderHref={olderInboxHref(PAGE, items)}
            newestHref={cursor.before ? PAGE : null}
          />
        </section>
      ) : (
        <Alert tone="warning">Your notifications could not be read; try again.</Alert>
      )}
    </Page>
  );
}
