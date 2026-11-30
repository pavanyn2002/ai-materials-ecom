// The customer's support requests (support.md §4), newest first: what each is, its state, and when
// we answer or that it is resolved. In the site's look (TF-UI-12): support requests with
// replies, deadlines and ratings.
import type { Metadata } from 'next';
import Link from 'next/link';
import {
  AccountHead,
  AccountPage,
  EmptyState,
  Notice,
  RecordList,
} from '../../../../components/account/ds';
import { cta } from '../../../../components/ds/styles';
import { careSupport } from '../../../../i18n/messages/care-support';
import { tradeVoice } from '../../../../i18n/messages/trade-voice';
import { getLocale, getT } from '../../../../i18n/server';
import { day, TONE_BADGE } from '../../../../lib/account/format';
import { coreApi, requireCustomer } from '../../../../lib/account/session';
import { kinds, promiseLine, ticketStatus } from '../../../../lib/account/support';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT(careSupport);
  return { title: t('yourRequests') };
}

export default async function SupportPage() {
  const [locale, t, tv] = await Promise.all([getLocale(), getT(careSupport), getT(tradeVoice)]);
  const customer = await requireCustomer('/account/support');
  const api = coreApi(customer.token);
  // TD-25 (voice-support.md V1): the links to asking about orders and to saying an order are
  // shown only where core-api says the capability is in force; a failed read shows neither.
  const [{ data }, voice] = await Promise.all([
    api.GET('/v1/support/tickets'),
    api
      .GET('/v1/voice')
      .then((r) => r.data)
      .catch(() => undefined),
  ]);
  const tickets = data?.tickets ?? [];
  const kindWords = kinds(locale);
  return (
    <AccountPage>
      <AccountHead eyebrow={t('help')} title={t('yourRequests')}>
        {voice?.supportAnswers.enabled ? (
          <Link href="/account/support/ask" className={cta('outline', 'md')}>
            {tv('askLink')}
          </Link>
        ) : null}
        {voice?.orderDrafts.enabled ? (
          <Link href="/account/voice" className={cta('outline', 'md')}>
            {tv('voiceLink')}
          </Link>
        ) : null}
        <Link href="/account/support/new" className={cta('signal', 'md')}>
          {t('getHelp')}
        </Link>
      </AccountHead>
      {!data ? (
        <Notice tone="danger">{t('loadError')}</Notice>
      ) : tickets.length === 0 ? (
        <EmptyState title={t('emptyTitle')}>{t('emptyText')}</EmptyState>
      ) : (
        <RecordList
          label={t('listLabel')}
          rows={tickets.map((ticket) => {
            const state = ticketStatus(ticket.status, locale);
            return {
              key: ticket.id,
              href: `/account/support/${ticket.id}`,
              title: <span className="[overflow-wrap:anywhere]">{ticket.subject}</span>,
              meta: [
                kindWords[ticket.kind].label,
                t('opened', { date: day(ticket.createdAt) }),
                promiseLine(ticket, locale),
              ].join(' · '),
              status: { label: state.label, tone: TONE_BADGE[state.tone] },
            };
          })}
        />
      )}
    </AccountPage>
  );
}
