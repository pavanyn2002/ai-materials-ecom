// One support request (support.md §3, §4; the `/account/support/:id` deep link in messages): its
// deadlines, the replies and the customer's own messages (customer-visible entries only, S1), a
// reply box that reopens a resolved request within a week, and a rating once resolved (S6). TC-01
// (consumer-protection-2026.md CP8, CP9): the request's copy as recorded, and on a grievance the
// National Consumer Helpline. In the site's look (TF-UI-12): the
// replies as a conversation, the deadlines beside it.
import { Badge, cn } from '@brand/site-ui';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import {
  AccountHead,
  AccountPage,
  CHOICE_INPUT,
  CHOICE_PILL,
  Facts,
  Muted,
  Notice,
  Panel,
  Thread,
  ThreadMessage,
} from '../../../../../components/account/ds';
import { ConsumerHelplineBlock } from '../../../../../components/consumer-helpline';
import {
  CONTROL,
  cta,
  FIELD,
  FIELDSET,
  LEGEND,
  TEXT_LINK,
} from '../../../../../components/ds/styles';
import { careSupport } from '../../../../../i18n/messages/care-support';
import { getLocale, getT, serverT } from '../../../../../i18n/server';
import { day, moment, TONE_BADGE } from '../../../../../lib/account/format';
import { errorText, noticeText } from '../../../../../lib/account/messages';
import { coreApi, requireCustomer } from '../../../../../lib/account/session';
import {
  canRate,
  canWrite,
  entryLine,
  kinds,
  reopenUntil,
  TICKET_ID,
  ticketStatus,
  visibleEntries,
  type Ticket,
} from '../../../../../lib/account/support';
import { consumerHelpline, storefrontSettings } from '../../../../../lib/site-data';
import { rateTicket, writeOnTicket } from '../actions';
import { runtimeBrand } from '../../../../../lib/brand';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT(careSupport);
  return { title: t('yourRequest') };
}

type Params = Promise<{ id: string }>;
type Search = Promise<{ notice?: string; error?: string }>;

async function Deadlines({ ticket, resolveDays }: { ticket: Ticket; resolveDays: number }) {
  const [brand, t] = await Promise.all([runtimeBrand(), getT(careSupport)]);
  const done = ticket.status === 'resolved' || ticket.status === 'closed';
  return (
    <Panel id="deadlines" title={t('deadlinesTitle')}>
      <Facts
        className="sm:grid-cols-1"
        items={[
          {
            key: 'first',
            label: ticket.kind === 'grievance' ? t('acknowledged') : t('firstReply'),
            value: ticket.firstResponseAt
              ? moment(ticket.firstResponseAt)
              : t('byWhen', { when: moment(ticket.respondBy) }),
          },
          {
            key: 'resolved',
            label: t('resolved'),
            value:
              done && ticket.resolvedAt
                ? moment(ticket.resolvedAt)
                : done
                  ? t('yes')
                  : t('byWhen', { when: day(ticket.resolveBy) }),
          },
        ]}
      />
      {ticket.kind === 'grievance' ? (
        <Muted>
          {t('grievanceNote', { name: brand.support.grievanceOfficer.name, days: resolveDays })}
        </Muted>
      ) : null}
    </Panel>
  );
}

function Reply({ ticket, now, reopenDays }: { ticket: Ticket; now: Date; reopenDays: number }) {
  const t = serverT(careSupport);
  if (!canWrite(ticket, now, reopenDays)) {
    return (
      <Muted>
        {t.rich('closedText', {
          link: (chunks) => (
            <Link href="/account/support/new" className={TEXT_LINK}>
              {chunks}
            </Link>
          ),
        })}
      </Muted>
    );
  }
  const until = reopenUntil(ticket, reopenDays);
  return (
    <form action={writeOnTicket} className="flex flex-col items-start gap-3">
      <input type="hidden" name="ticketId" value={ticket.id} />
      <input type="hidden" name="resolved" value={String(until !== null)} />
      <label className={cn(FIELD, 'w-full')}>
        <span>{until ? t('notSorted') : t('writeToUs')}</span>
        <textarea
          className={CONTROL}
          name="body"
          rows={3}
          required
          minLength={2}
          maxLength={4000}
        />
      </label>
      {until ? <Muted>{t('reopenNote', { date: day(until) })}</Muted> : null}
      <button type="submit" className={cta('brand', 'md')}>
        {t('send')}
      </button>
    </form>
  );
}

function Rating({ ticket }: { ticket: Ticket }) {
  const t = serverT(careSupport);
  if (ticket.csatScore !== null) {
    return <Muted>{t('rated', { score: ticket.csatScore })}</Muted>;
  }
  if (!canRate(ticket)) return null;
  return (
    <Panel id="rate" title={t('rateTitle')} tone="raised">
      <form action={rateTicket} className="flex flex-col items-start gap-4">
        <input type="hidden" name="ticketId" value={ticket.id} />
        <fieldset className={FIELDSET}>
          <legend className={LEGEND}>{t('rateLegend')}</legend>
          <div className="flex flex-wrap gap-2">
            {[1, 2, 3, 4, 5].map((n) => (
              <label key={n} className={CHOICE_PILL}>
                <input className={CHOICE_INPUT} type="radio" name="score" value={n} required />
                <span aria-hidden="true">{'★'.repeat(n)}</span>
                <span className="sr-only">{t('outOfFive', { n })}</span>
              </label>
            ))}
          </div>
          <Muted>{t('rateScale')}</Muted>
        </fieldset>
        <label className={cn(FIELD, 'w-full')}>
          <span>{t('commentLabel')}</span>
          <textarea className={CONTROL} name="comment" rows={2} maxLength={1000} />
        </label>
        <button type="submit" className={cta('outline', 'md')}>
          {t('sendRating')}
        </button>
      </form>
    </Panel>
  );
}

export default async function TicketPage({
  params,
  searchParams,
}: {
  params: Params;
  searchParams: Search;
}) {
  const [{ id }, { notice, error }, locale, t] = await Promise.all([
    params,
    searchParams,
    getLocale(),
    getT(careSupport),
  ]);
  if (!TICKET_ID.test(id)) notFound();
  const customer = await requireCustomer(`/account/support/${id}`);
  const [{ data, response }, settings, helpline] = await Promise.all([
    coreApi(customer.token).GET('/v1/support/tickets/{id}', { params: { path: { id } } }),
    storefrontSettings(),
    consumerHelpline(),
  ]);
  if (response.status === 404) notFound();
  if (!data) throw new Error(`support ticket failed with HTTP ${response.status}`);
  const { ticket } = data;
  const state = ticketStatus(ticket.status, locale);
  return (
    <AccountPage>
      <AccountHead
        back={{ href: '/account/support', label: t('yourRequests') }}
        title={<span className="[overflow-wrap:anywhere]">{ticket.subject}</span>}
        meta={
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span>
              {kinds(locale)[ticket.kind].label} · {t('opened', { date: day(ticket.createdAt) })}
            </span>
            <Badge tone={TONE_BADGE[state.tone]}>{state.label}</Badge>
            <Link href={`/account/support/${ticket.id}/copy`} className={TEXT_LINK}>
              {t('copyLink')}
            </Link>
          </span>
        }
      />
      {noticeText(notice, locale) ? (
        <Notice tone="success">{noticeText(notice, locale)}</Notice>
      ) : null}
      {error ? <Notice tone="danger">{errorText(error, locale)}</Notice> : null}
      <div className="grid grid-cols-[minmax(0,1fr)] gap-6 sm:gap-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,22rem)] lg:items-start">
        <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-6">
          {ticket.resolution && ticket.status !== 'open' && ticket.status !== 'waiting' ? (
            <Panel id="resolution" title={t('resolutionTitle')}>
              <blockquote className="border-l-4 border-success-border pl-4 text-sm leading-relaxed break-words whitespace-pre-line text-ink">
                {ticket.resolution}
              </blockquote>
            </Panel>
          ) : null}
          <Rating ticket={ticket} />
          <Panel id="messages" title={t('messages')}>
            <Thread label={t('messages')}>
              {visibleEntries(data.entries).map((entry) => {
                const line = entryLine(entry, locale);
                return (
                  <ThreadMessage
                    key={entry.id}
                    who={line.who}
                    at={entry.createdAt}
                    atText={moment(entry.createdAt)}
                    mine={line.mine}
                  >
                    {line.text || null}
                  </ThreadMessage>
                );
              })}
            </Thread>
            <Reply ticket={ticket} now={new Date()} reopenDays={settings.reopenDays} />
          </Panel>
        </div>
        <aside
          className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-6"
          aria-label={t('requestDetails')}
        >
          <Deadlines ticket={ticket} resolveDays={settings.grievanceResolveDays} />
          {ticket.kind === 'grievance' ? (
            <ConsumerHelplineBlock helpline={helpline} className="mt-0" />
          ) : null}
        </aside>
      </div>
    </AccountPage>
  );
}
