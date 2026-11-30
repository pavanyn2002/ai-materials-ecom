// A supplier's performance from its orders' records (docs/design/supplier-statements.md S8 to
// S10; plan TD-18): eight figures, each with its formula as published, its counts, the orders
// left out and why, and "not enough history" said plainly; one figure's orders with the facts
// used; and corrections: an owner asks for an order to be left out of a figure, our team decides.
// There is no overall score, and no buyer's name anywhere.
import type { Metadata } from 'next';
import Link from 'next/link';
import { AlertIcon, CheckIcon } from '../../../components/icons';
import {
  Alert,
  Field,
  HINT,
  HUB_CONTROL,
  HubHead,
  ListCard,
  Muted,
  NotDone,
  Page,
  Panel,
  ROW_LINK,
  TABLE,
  TableBox,
  cn,
  hubCta,
} from '../../../components/ds';
import { LINE, LINES } from '../../../components/desk';
import { day } from '../../../lib/format';
import { errorCode, errorText, noticeText } from '../../../lib/messages';
import {
  CORRECTION_STATUS_TEXT,
  EXCLUSION_TEXT,
  exclusionsText,
  isMetric,
  METRIC_TEXT,
  metricCounts,
  metricHeadline,
  type CorrectionView,
  type EvidenceView,
  type MetricKey,
  type PerformanceView,
} from '../../../lib/performance';
import { coreApi, requireSeller } from '../../../lib/session';
import { askCorrection } from './actions';

export const metadata: Metadata = { title: 'Performance' };

type Search = Promise<{ metric?: string; notice?: string; error?: string }>;

function Figure({ m, view }: { m: PerformanceView['metrics'][number]; view: PerformanceView }) {
  const words = METRIC_TEXT[m.key];
  const left = exclusionsText(m);
  return (
    <Panel id={m.key} title={words.title}>
      <p className="font-heading text-xl font-semibold text-ink tabular-nums">
        {metricHeadline(m, view.minSample)}
      </p>
      <ul className={LINES}>
        <li className={LINE}>{metricCounts(m)}</li>
        {left ? <li className={LINE}>{left}</li> : null}
        {m.disputed > 0 ? (
          <li className={LINE}>
            {m.disputed} counted while a correction you asked for waits for our team.
          </li>
        ) : null}
      </ul>
      <p className={HINT}>{words.formula}</p>
      <Link href={`/performance?metric=${m.key}#orders`} className={hubCta('outline', 'sm')}>
        See the orders
      </Link>
    </Panel>
  );
}

function Orders({
  metric,
  evidence,
  corrections,
  isOwner,
}: {
  metric: MetricKey;
  evidence: EvidenceView;
  corrections: readonly CorrectionView[];
  isOwner: boolean;
}) {
  const standing = new Map(
    corrections
      .filter((c) => c.metric === metric && c.status !== 'rejected')
      .map((c) => [c.orderId, c]),
  );
  return (
    <ListCard id="orders" title={`${METRIC_TEXT[metric].title}: the orders behind it`}>
      {evidence.rows.length === 0 ? (
        <p className={cn(HINT, 'px-5 py-4')}>No orders in the window.</p>
      ) : (
        <TableBox label="Orders behind the figure" className="border-0">
          <table className={TABLE.table}>
            <caption className={TABLE.caption}>Orders behind the figure</caption>
            <thead>
              <tr>
                <th scope="col" className={TABLE.th}>
                  Order
                </th>
                <th scope="col" className={TABLE.th}>
                  Counted as
                </th>
                <th scope="col" className={TABLE.th}>
                  Facts used
                </th>
                <th scope="col" className={TABLE.th}>
                  Correction
                </th>
              </tr>
            </thead>
            <tbody>
              {evidence.rows.map((r) => {
                const asked = standing.get(r.orderId);
                return (
                  <tr key={r.orderId}>
                    <td className={TABLE.td}>
                      <Link href={`/seller-orders/${r.orderId}`} className={ROW_LINK}>
                        Paid {day(r.paidAt)}
                      </Link>
                    </td>
                    <td className={TABLE.td}>
                      {r.excluded
                        ? `Left out: ${EXCLUSION_TEXT[r.excluded]}`
                        : r.hours.length > 0
                          ? `${r.hours.map((h) => `${h} h`).join(', ')}`
                          : `${r.numerator} of ${r.denominator}`}
                    </td>
                    <td className={TABLE.td}>
                      {[
                        r.promisedDate ? `promised ${day(r.promisedDate)}` : null,
                        r.deliveredAt ? `delivered ${day(r.deliveredAt)}` : null,
                        r.confirmedAt ? `accepted ${day(r.confirmedAt)}` : null,
                        r.cancelledBy ? `cancelled by ${r.cancelledBy}` : null,
                        `ordered ${r.ordered}, accepted ${r.accepted}, short ${r.short + r.notShipped}, rejected ${r.damaged + r.rejected}, returned for quality ${r.qualityReturned}`,
                        r.disputes.length > 0 ? `${r.disputes.length} disputes` : null,
                        r.match ? `invoice match: ${r.match}` : null,
                      ]
                        .filter(Boolean)
                        .join('; ')}
                    </td>
                    <td className={TABLE.td}>
                      {asked ? (
                        CORRECTION_STATUS_TEXT[asked.status]
                      ) : r.excluded || !isOwner ? (
                        <Muted>None</Muted>
                      ) : (
                        <form action={askCorrection} className="flex w-64 flex-col gap-2">
                          <input type="hidden" name="metric" value={metric} />
                          <input type="hidden" name="orderId" value={r.orderId} />
                          <Field label="Why this order should be left out">
                            <textarea
                              name="reason"
                              required
                              minLength={3}
                              maxLength={500}
                              rows={2}
                              className={HUB_CONTROL}
                            />
                          </Field>
                          <button type="submit" className={hubCta('outline', 'sm')}>
                            Ask for a correction
                          </button>
                        </form>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </TableBox>
      )}
      {evidence.total > evidence.rows.length ? (
        <p className={cn(HINT, 'px-5 py-4')}>
          Showing the newest {evidence.rows.length} of {evidence.total} orders.
        </p>
      ) : null}
    </ListCard>
  );
}

export default async function PerformancePage({ searchParams }: { searchParams: Search }) {
  const search = await searchParams;
  const metric = isMetric(search.metric) ? search.metric : null;
  const seller = await requireSeller('/performance');
  const api = coreApi(seller.token);
  const path = { orgId: seller.org.id };
  const [figures, asked, evidence] = await Promise.all([
    api.GET('/v1/orgs/{orgId}/supplier-performance', { params: { path } }),
    api.GET('/v1/orgs/{orgId}/supplier-performance/corrections', { params: { path } }),
    metric
      ? api.GET('/v1/orgs/{orgId}/supplier-performance/{metric}/evidence', {
          params: { path: { ...path, metric } },
        })
      : Promise.resolve(null),
  ]);
  const view = figures.data;
  const corrections = asked.data?.corrections ?? [];
  const told = noticeText(search.notice);
  const problem = errorText(search.error);

  return (
    <Page>
      <HubHead
        title="Performance"
        lede="Worked out from your orders’ own records: promises, receipts, returns, claims and invoices. Every figure shows its counts and its orders; there is no overall score, and only you and our team see this page."
      />
      {told ? (
        <Alert tone="success" icon={<CheckIcon />}>
          {told}
        </Alert>
      ) : null}
      {problem ? (
        <Alert tone="danger" icon={<AlertIcon />}>
          {problem}
        </Alert>
      ) : null}
      {!view ? (
        <NotDone
          text={
            errorCode(figures.error) === 'PERFORMANCE_OFF'
              ? errorText('PERFORMANCE_OFF')
              : 'Your figures are unavailable for a moment; refresh to try again.'
          }
        />
      ) : (
        <>
          <p className={HINT}>
            Orders paid from {day(`${view.window.from}T00:00:00+05:30`)} to today (
            {view.window.days} days): {view.orders}
            {view.truncated ? ' (the newest 5,000 are counted)' : ''}. A figure needs{' '}
            {view.minSample} orders before it shows a rate.
          </p>
          <div className="grid gap-4 lg:grid-cols-2">
            {view.metrics.map((m) => (
              <Figure key={m.key} m={m} view={view} />
            ))}
          </div>
          {metric && evidence?.data ? (
            <Orders
              metric={metric}
              evidence={evidence.data}
              corrections={corrections}
              isOwner={seller.isOwner}
            />
          ) : null}
          <Panel id="corrections" title="Corrections you asked for">
            {corrections.length === 0 ? (
              <Muted>
                None. If an order should not count against you (the carrier was late, the site was
                closed), open its figure’s orders and say why; our team decides.
              </Muted>
            ) : (
              <ul className={LINES}>
                {corrections.map((c) => (
                  <li key={c.id} className={LINE}>
                    <Link href={`/seller-orders/${c.orderId}`} className={ROW_LINK}>
                      {METRIC_TEXT[c.metric].title}
                    </Link>
                    {' · '}
                    {CORRECTION_STATUS_TEXT[c.status]}
                    {c.decisionNote ? ` (${c.decisionNote})` : ''}
                    {' · asked '}
                    {day(c.requestedAt)}
                  </li>
                ))}
              </ul>
            )}
          </Panel>
        </>
      )}
    </Page>
  );
}
