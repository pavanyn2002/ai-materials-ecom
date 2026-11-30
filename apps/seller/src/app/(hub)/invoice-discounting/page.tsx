// Invoice discounting (docs/design/lender-financing.md §1, §3, §6; TX-05 screens): a regulated
// lender may advance money against a delivered invoice whose buyer's payment is held at the payment
// aggregator. The page says whether it is on offer, with which lender and within which limits, lists
// the business's requests with their state (the lender's decisions as the lender's), and lists the
// invoices with whether each may be offered and, if not, why. An owner asks from an eligible
// invoice; the consent is given on the next page. We are the lender's lending service provider: we
// never lend, decide, hold or collect money. Kept apart from the credit you give your buyers.
import type { Metadata } from 'next';
import Link from 'next/link';
import {
  Alert,
  CELL_SUB,
  EmptyState,
  Figures,
  HINT,
  HubHead,
  ListCard,
  Page,
  StateBadge,
  TABLE,
  TableBox,
  hubCta,
} from '../../../components/ds';
import { AlertIcon, CheckIcon } from '../../../components/icons';
import { day, rupees } from '../../../lib/format';
import {
  askHref,
  CONSENT_STATE,
  decisionLine,
  errorOf,
  HOME,
  isOpen,
  lenderOf,
  noticeOf,
  PROBLEM_TEXT,
  requestHref,
  STATUS,
  type DiscountRequest,
  type Invoice,
} from '../../../lib/invoice-discounting';
import { coreApi, requireSeller } from '../../../lib/session';

export const metadata: Metadata = { title: 'Invoice discounting' };

type Search = Promise<{ notice?: string; error?: string }>;

const LEDE =
  'A regulated lender may pay you early against a delivered invoice whose payment we hold. The lender decides and sets its terms; you repay it from your own bank account. We only pass on what you consent to: we do not lend, decide, hold or collect the money.';

function RequestsTable({
  requests,
  lender,
}: {
  requests: readonly DiscountRequest[];
  lender: string | null;
}) {
  return (
    <ListCard id="requests" title="Your requests">
      <TableBox label="Your requests" className="border-0">
        <table className={TABLE.table} data-slot="discount-requests">
          <caption className={TABLE.caption}>Your requests</caption>
          <thead>
            <tr>
              <th scope="col" className={TABLE.th}>
                Invoice
              </th>
              <th scope="col" className={`${TABLE.th} ${TABLE.num}`}>
                Amount
              </th>
              <th scope="col" className={TABLE.th}>
                State
              </th>
              <th scope="col" className={TABLE.th}>
                <span className="sr-only">Open</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {requests.map((r) => {
              const name = lenderOf(r, lender);
              const state = STATUS[r.status];
              const consent = CONSENT_STATE[r.consent.state];
              const decision = decisionLine(r, name);
              return (
                <tr key={r.id} data-slot="discount-request">
                  <td className={TABLE.td}>
                    {r.invoiceNumber}
                    <span className={CELL_SUB}>
                      {name} · asked {day(r.createdAt)}
                    </span>
                  </td>
                  <td className={`${TABLE.td} ${TABLE.num}`}>{rupees(r.invoicePaise)}</td>
                  <td className={TABLE.td}>
                    <StateBadge tone={state.tone} wrap>
                      {state.label}
                    </StateBadge>
                    {decision ? <span className={CELL_SUB}>{decision}</span> : null}
                    <span className={CELL_SUB}>{consent.label}</span>
                  </td>
                  <td className={TABLE.td}>
                    <Link href={requestHref(r.id)} className={hubCta('outline', 'sm')}>
                      Open<span className="sr-only">: {r.invoiceNumber}</span>
                    </Link>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </TableBox>
    </ListCard>
  );
}

function InvoicesTable({
  invoices,
  canAsk,
  lender,
}: {
  invoices: readonly Invoice[];
  canAsk: boolean;
  lender: string;
}) {
  return (
    <ListCard id="invoices" title="Invoices">
      <TableBox label="Invoices" className="border-0">
        <table className={TABLE.table} data-slot="discount-invoices">
          <caption className={TABLE.caption}>Invoices</caption>
          <thead>
            <tr>
              <th scope="col" className={TABLE.th}>
                Invoice
              </th>
              <th scope="col" className={`${TABLE.th} ${TABLE.num}`}>
                Amount
              </th>
              <th scope="col" className={TABLE.th}>
                May be offered
              </th>
              <th scope="col" className={TABLE.th}>
                <span className="sr-only">Ask</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {invoices.map((i) => {
              const number = i.invoiceNumber ?? 'Invoice not issued';
              return (
                <tr key={i.orderId} data-slot="discount-invoice">
                  <td className={TABLE.td}>
                    <Link href={`/seller-orders/${i.orderId}`}>{number}</Link>
                    <span className={CELL_SUB}>
                      {i.releaseAt ? `Payment due to you ${day(i.releaseAt)}` : 'No payout day yet'}
                    </span>
                  </td>
                  <td className={`${TABLE.td} ${TABLE.num}`}>{rupees(i.amountPaise)}</td>
                  <td className={TABLE.td}>
                    {i.eligible ? (
                      <StateBadge tone="safe">Yes</StateBadge>
                    ) : (
                      <>
                        <StateBadge tone="later">Not now</StateBadge>
                        {i.problems.map((p) => (
                          <span key={p} className={CELL_SUB}>
                            {PROBLEM_TEXT[p]}
                          </span>
                        ))}
                      </>
                    )}
                  </td>
                  <td className={TABLE.td}>
                    {i.eligible && canAsk ? (
                      <Link href={askHref(i.orderId)} className={hubCta('brand', 'sm')}>
                        Ask {lender}
                        <span className="sr-only">: {number}</span>
                      </Link>
                    ) : null}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </TableBox>
    </ListCard>
  );
}

export default async function InvoiceDiscountingPage({ searchParams }: { searchParams: Search }) {
  const search = await searchParams;
  const seller = await requireSeller(HOME);
  const read = await coreApi(seller.token).GET('/v1/orgs/{orgId}/invoice-discounting', {
    params: { path: { orgId: seller.org.id } },
  });
  const head = <HubHead title="Invoice discounting" lede={LEDE} />;
  if (!read.data) {
    return (
      <Page>
        {head}
        <Alert tone="danger" icon={<AlertIcon />}>
          {read.response.status === 403
            ? 'Only members who see your business’s money may open invoice discounting.'
            : 'Invoice discounting cannot be read just now. Try again in a moment.'}
        </Alert>
      </Page>
    );
  }
  const { offered, lender, limits, invoices, requests } = read.data;
  const told = noticeOf(search.notice);
  const problem = errorOf(search.error);
  const lenderName = lender ?? 'the lender';
  const open = requests.filter((r) => isOpen(r.status));
  return (
    <Page>
      {head}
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
      {offered ? (
        <Figures
          label="Invoice discounting"
          items={[
            { key: 'lender', label: 'Lender', value: lenderName },
            {
              key: 'amounts',
              label: 'Invoices from',
              value: rupees(limits.minInvoicePaise),
              note: `up to ${rupees(limits.maxInvoicePaise)}`,
            },
            {
              key: 'open',
              label: 'Open requests',
              value: String(open.length),
              note: `of ${limits.maxOpenRequests}, up to ${rupees(limits.maxOpenPaise)} in all`,
            },
          ]}
        />
      ) : (
        <Alert tone="info" icon={<AlertIcon />}>
          Invoice discounting is not on offer for your business yet. Ask us to switch it on.
        </Alert>
      )}
      {offered && !seller.isOwner ? (
        <p className={HINT}>An owner of your business asks for an advance and gives the consent.</p>
      ) : null}
      {requests.length > 0 ? <RequestsTable requests={requests} lender={lender} /> : null}
      {invoices.length === 0 ? (
        <EmptyState title="No invoices to offer yet">
          A delivered order with its invoice issued, whose payment we still hold, shows here.
        </EmptyState>
      ) : (
        <InvoicesTable invoices={invoices} canAsk={offered && seller.isOwner} lender={lenderName} />
      )}
    </Page>
  );
}
