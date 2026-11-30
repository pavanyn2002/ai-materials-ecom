// The customer's in-app notification centre (docs/design/communications.md §7.1, TP-17): what
// Comms told them on the site and the links in it, newest first, a page at a time. Opening one
// marks it read and goes where it points; the settings stay on the notifications page. In the
// site's look (TF-UI-12) around @brand/ui's inbox.
import { inboxCursor, NotificationInbox, olderInboxHref, INBOX_PAGE } from '@brand/ui';
import type { Metadata } from 'next';
import Link from 'next/link';
import { AccountHead, AccountPage, Notice } from '../../../../../components/account/ds';
import { cta } from '../../../../../components/ds/styles';
import { messagesIn } from '../../../../../i18n/catalogue';
import { accountInbox } from '../../../../../i18n/messages/account-inbox';
import { uiInbox } from '../../../../../i18n/messages/ui-inbox';
import { getLocale, getT } from '../../../../../i18n/server';
import { runtimeBrand } from '../../../../../lib/brand';
import { errorText } from '../../../../../lib/account/messages';
import { comms, requireCustomer } from '../../../../../lib/account/session';
import { markAllNotificationsRead, markNotificationRead, openNotification } from './actions';

const PAGE = '/account/notifications/inbox';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT(accountInbox);
  return { title: t('metaTitle') };
}

type Search = Promise<{ before?: string; beforeId?: string; error?: string }>;

export default async function InboxPage({ searchParams }: { searchParams: Search }) {
  const customer = await requireCustomer(PAGE);
  const search = await searchParams;
  const cursor = inboxCursor(search);
  const client = comms(customer.token);
  const locale = await getLocale();
  const [listed, counted, brand, t] = await Promise.all([
    client.GET('/v1/me/notifications', {
      params: { query: { app: 'web', limit: INBOX_PAGE, locale, ...cursor } },
    }),
    client.GET('/v1/me/notifications/unread-count', { params: { query: { app: 'web' } } }),
    runtimeBrand(),
    getT(accountInbox),
  ]);
  const items = listed.data?.notifications ?? [];
  const names = {
    web: brand.names.product,
    pro: brand.names.pro,
    seller: brand.names.seller,
    ops: brand.names.ops,
  };
  return (
    <AccountPage hostsLegacy>
      <AccountHead title={t('title')} lede={t('lede')}>
        <Link href="/account/notifications" className={cta('outline', 'sm')}>
          {t('settings')}
        </Link>
      </AccountHead>
      {search.error ? <Notice tone="danger">{errorText(search.error, locale)}</Notice> : null}
      {listed.data ? (
        // @brand/ui's inbox, shared with the other apps: legacy markup, so in no `data-ds` root.
        <div className="min-w-0 rounded-container border border-border bg-surface p-5 sm:p-6">
          <NotificationInbox
            items={items}
            app="web"
            appNames={names}
            open={openNotification}
            markRead={markNotificationRead}
            markAllRead={markAllNotificationsRead}
            unread={counted.data?.unread ?? 0}
            shownAt={new Date().toISOString()}
            olderHref={olderInboxHref(PAGE, items)}
            newestHref={cursor.before ? PAGE : null}
            text={messagesIn(locale, uiInbox)}
          />
        </div>
      ) : (
        <Notice tone="danger">{t('readFailed')}</Notice>
      )}
    </AccountPage>
  );
}
