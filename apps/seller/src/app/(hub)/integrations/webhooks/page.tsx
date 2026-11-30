// Webhooks (docs/design/seller-api.md §4.3, §5): the seller's endpoints and their events, a test
// send, the delivery log with each attempt, and the dead-letter list to replay from. Owners only.
// In the app's look (TF-UI-40): each endpoint a white card with its actions, the delivery opened
// in a surface, and the log in a table's box under its view switch.
import type { Metadata } from 'next';
import Link from 'next/link';
import {
  CELL_SUB,
  CODE,
  Done,
  HubHead,
  NotDone,
  Page,
  ROW_LINK,
  SECTION_TITLE,
  StateBadge,
  Surface,
  TABLE,
  TableBox,
  ViewSwitch,
  cn,
  hubCta,
} from '../../../../components/ds';
import { moment } from '../../../../lib/format';
import { attemptError, DELIVERY_STATES, eventLabel } from '../../../../lib/integrations';
import { errorText, noticeText } from '../../../../lib/messages';
import { coreApi, requireSeller } from '../../../../lib/session';
import { IntegrationsNav, OwnersOnly } from '../integrations-nav';
import { deleteEndpoint, replayDelivery, switchEndpoint, testEndpoint } from './actions';
import { NewEndpoint, RotateSecret } from './endpoint-forms';

/** A titled part of the page, its heading's id the anchor. */
// i18n-ignore: class names
const SECTION = 'flex min-w-0 flex-col gap-3';

/** A line of muted text. */
// i18n-ignore: class names
const MUTED = 'text-sm text-ink-muted';

export const metadata: Metadata = { title: 'Webhooks' };

type Search = Promise<Record<string, string | undefined>>;
const DELIVERY_ID = /^whd_[0-9A-HJKMNP-TV-Z]{26}$/;

type Api = ReturnType<typeof coreApi>;

/** The business's endpoints; null when core-api does not answer. */
const endpointsOf = (api: Api, orgId: string) =>
  api.GET('/v1/orgs/{orgId}/webhooks', { params: { path: { orgId } } }).then((r) => r.data ?? null);

/** The delivery log, or only the ones it gave up on. */
const deliveriesOf = (api: Api, orgId: string, deadOnly: boolean) =>
  api
    .GET('/v1/orgs/{orgId}/webhooks/deliveries', {
      params: { path: { orgId }, query: deadOnly ? { status: 'dead' } : {} },
    })
    .then((r) => r.data?.deliveries ?? null);

/** One delivery with its payload and every try. */
const deliveryOf = (api: Api, orgId: string, deliveryId: string) =>
  api
    .GET('/v1/orgs/{orgId}/webhooks/deliveries/{deliveryId}', {
      params: { path: { orgId, deliveryId } },
    })
    .then((r) => r.data ?? null);

type EndpointView = NonNullable<Awaited<ReturnType<typeof endpointsOf>>>['endpoints'][number];
type DeliveryView = NonNullable<Awaited<ReturnType<typeof deliveriesOf>>>[number];
type DeliveryDetail = NonNullable<Awaited<ReturnType<typeof deliveryOf>>>;

export default async function WebhooksPage({ searchParams }: { searchParams: Search }) {
  const params = await searchParams;
  const seller = await requireSeller('/integrations/webhooks');
  const deadOnly = params.status === 'dead';
  const opened = params.delivery && DELIVERY_ID.test(params.delivery) ? params.delivery : null;
  const orgId = seller.org.id;
  const api = coreApi(seller.token);
  const [endpoints, deliveries, detail] = seller.isOwner
    ? await Promise.all([
        endpointsOf(api, orgId),
        deliveriesOf(api, orgId, deadOnly),
        opened ? deliveryOf(api, orgId, opened) : Promise.resolve(null),
      ])
    : [null, null, null];

  return (
    <Page>
      <HubHead
        title="Webhooks"
        lede="We tell your system the moment an order, a return or a payout moves. Each request is signed with your endpoint’s secret; a failed one is tried again for about 8 hours, then waits here for you to send it again."
      >
        <IntegrationsNav current="/integrations/webhooks" />
      </HubHead>
      <Done text={noticeText(params.notice)} />
      <NotDone text={errorText(params.error)} />
      {!seller.isOwner ? (
        <OwnersOnly />
      ) : !endpoints || !deliveries ? (
        <NotDone text="Your webhooks are unavailable for a moment; refresh to try again." />
      ) : (
        <>
          <section className={SECTION} aria-labelledby="endpoints">
            <h2 id="endpoints" className={SECTION_TITLE}>
              Endpoints{' '}
              <span className="font-normal text-ink-muted">
                ({endpoints.endpoints.length} of 5)
              </span>
            </h2>
            {endpoints.endpoints.length === 0 ? (
              <p className={MUTED}>No endpoints yet.</p>
            ) : (
              <ul className="flex min-w-0 flex-col gap-3">
                {endpoints.endpoints.map((e) => (
                  <Endpoint key={e.id} endpoint={e} orgId={orgId} />
                ))}
              </ul>
            )}
          </section>
          {endpoints.endpoints.length < 5 ? (
            <section className={SECTION} aria-labelledby="new-endpoint">
              <h2 id="new-endpoint" className={SECTION_TITLE}>
                Add an endpoint
              </h2>
              <NewEndpoint orgId={orgId} />
              <p className={CELL_SUB}>
                Check each request:{' '}
                <code className={CODE}>Webhook-Signature: t=&lt;time&gt;,v1=&lt;hex&gt;</code> is
                HMAC-SHA256 of <code className={CODE}>&lt;time&gt;.&lt;body&gt;</code> under your
                secret. Refuse one more than 5 minutes old, and use{' '}
                <code className={CODE}>Webhook-Id</code> to ignore a repeat.
              </p>
            </section>
          ) : null}
          {detail ? <Delivery detail={detail} /> : null}
          <section className={SECTION} aria-labelledby="deliveries">
            <h2 id="deliveries" className={SECTION_TITLE}>
              {deadOnly ? 'Gave up: send again' : 'Deliveries'}
            </h2>
            <div>
              <ViewSwitch
                label="Deliveries"
                views={[
                  { href: '/integrations/webhooks', label: 'All', current: !deadOnly },
                  {
                    href: '/integrations/webhooks?status=dead',
                    label: 'Gave up',
                    current: deadOnly,
                  },
                ]}
              />
            </div>
            {deliveries.length === 0 ? (
              <p className={MUTED}>Nothing here yet.</p>
            ) : (
              <Deliveries deliveries={deliveries} />
            )}
          </section>
        </>
      )}
    </Page>
  );
}

/** One endpoint: its address, state and events, its last delivery, and what can be done. */
function Endpoint({ endpoint: e, orgId }: { endpoint: EndpointView; orgId: string }) {
  const on = e.status === 'active';
  return (
    <li className="flex min-w-0 flex-col gap-2 rounded-container border border-border bg-surface p-5 shadow-xs">
      <p className="font-mono text-sm font-semibold break-all text-ink">{e.url}</p>
      <p className="text-sm text-ink-muted">
        <StateBadge tone={on ? 'done' : 'muted'}>{on ? 'On' : 'Off'}</StateBadge>{' '}
        {e.description ? `${e.description} · ` : ''}
        {e.events.map(eventLabel).join(', ')}
      </p>
      {e.lastDelivery ? (
        <p className={CELL_SUB}>
          Last: {eventLabel(e.lastDelivery.type)},{' '}
          {DELIVERY_STATES[e.lastDelivery.status]?.label ?? e.lastDelivery.status},{' '}
          {moment(e.lastDelivery.at)}
        </p>
      ) : null}
      {e.previousSecretUntil ? (
        <p className={CELL_SUB}>
          Signed with the old secret too until {moment(e.previousSecretUntil)}.
        </p>
      ) : null}
      <div className="flex flex-wrap items-start gap-2 pt-1">
        {on ? (
          <form action={testEndpoint}>
            <input type="hidden" name="endpointId" value={e.id} />
            <button type="submit" className={hubCta('outline', 'sm')}>
              Send a test
            </button>
          </form>
        ) : null}
        <form action={switchEndpoint}>
          <input type="hidden" name="endpointId" value={e.id} />
          <input type="hidden" name="status" value={on ? 'disabled' : 'active'} />
          <button type="submit" className={hubCta('ghost', 'sm')}>
            {on ? 'Turn off' : 'Turn on'}
          </button>
        </form>
        <RotateSecret orgId={orgId} endpointId={e.id} />
        <form action={deleteEndpoint}>
          <input type="hidden" name="endpointId" value={e.id} />
          <button type="submit" className={hubCta('danger', 'sm')}>
            Delete
          </button>
        </form>
      </div>
    </li>
  );
}

/** The delivery opened from the log: its payload and each try. */
function Delivery({ detail }: { detail: DeliveryDetail }) {
  return (
    <section className={SECTION} aria-labelledby="delivery">
      <h2 id="delivery" className={SECTION_TITLE}>
        {eventLabel(detail.delivery.type)}{' '}
        <span className="font-mono text-sm font-normal break-all text-ink-muted">
          {detail.delivery.eventId}
        </span>
      </h2>
      <Surface>
        <pre className="relative overflow-x-auto font-mono text-xs text-ink">
          {JSON.stringify(detail.payload, null, 2)}
        </pre>
      </Surface>
      <ul className="flex min-w-0 flex-col divide-y divide-border rounded-container border border-border bg-surface">
        {detail.attempts.map((a) => (
          <li key={`${a.attempt}-${a.at}`} className="flex min-w-0 flex-col gap-0.5 px-5 py-3">
            <p className="text-sm font-semibold text-ink">
              Try {a.attempt}: {a.statusCode ? `HTTP ${a.statusCode}` : 'no answer'} after{' '}
              {a.durationMs} ms
            </p>
            <p className={cn(MUTED, '[overflow-wrap:anywhere]')}>
              {moment(a.at)}
              {a.error ? ` · ${attemptError(a.error, a.statusCode)}` : ''}
            </p>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** The delivery log: each event, its state and tries, and a way to send it again. */
function Deliveries({ deliveries }: { deliveries: readonly DeliveryView[] }) {
  return (
    <TableBox label="Webhook deliveries">
      <table className={TABLE.table}>
        <caption className={TABLE.caption}>Webhook deliveries</caption>
        <thead>
          <tr>
            <th scope="col" className={TABLE.th}>
              Event
            </th>
            <th scope="col" className={TABLE.th}>
              State
            </th>
            <th scope="col" className={TABLE.th}>
              Tries
            </th>
            <th scope="col" className={TABLE.th}>
              Last try
            </th>
            <th scope="col" className={TABLE.th}>
              <span className="sr-only">Actions</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {deliveries.map((d) => {
            const state = DELIVERY_STATES[d.status] ?? { label: d.status, tone: 'muted' };
            return (
              <tr key={d.id}>
                <td className={TABLE.td}>
                  <Link href={`/integrations/webhooks?delivery=${d.id}`} className={ROW_LINK}>
                    {eventLabel(d.type)}
                  </Link>
                  <span className={cn(CELL_SUB, 'font-mono break-all')}>{d.eventId}</span>
                </td>
                <td className={TABLE.td}>
                  <StateBadge tone={state.tone}>{state.label}</StateBadge>
                  {d.lastError ? (
                    <span className={cn(CELL_SUB, 'min-w-48')}>
                      {attemptError(d.lastError, d.lastStatusCode)}
                    </span>
                  ) : null}
                </td>
                <td className={cn(TABLE.td, TABLE.num)}>{d.attempts}</td>
                <td className={cn(TABLE.td, 'whitespace-nowrap')}>
                  {d.lastAttemptAt ? (
                    moment(d.lastAttemptAt)
                  ) : (
                    <span className="text-ink-muted">Not yet</span>
                  )}
                </td>
                <td className={TABLE.td}>
                  {d.status !== 'pending' ? (
                    <form action={replayDelivery}>
                      <input type="hidden" name="deliveryId" value={d.id} />
                      <button type="submit" className={hubCta('outline', 'sm')}>
                        Send again
                      </button>
                    </form>
                  ) : null}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </TableBox>
  );
}
