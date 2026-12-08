// One business's credit account with you (docs/design/supplier-credit.md §6, D7, D8, D10, D11;
// TD-17): what it owes you by age, its orders with their due days and standing, the payments you
// recorded (record one, or reverse one recorded wrongly with a reason), its requests to order above
// the limit to approve or refuse, and its limit, days and state to change (a new limit or days
// waits for the business to accept again), and its statement month by month (§12). Another
// supplier's account is absent (SC7).
import type { Metadata } from 'next';
import { randomUUID } from 'node:crypto';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import {
  Alert,
  CELL_SUB,
  CHECK,
  CHECK_BOX,
  CODE,
  Field,
  Figures,
  FIELD_ROW,
  FORM,
  HINT,
  HUB_CONTROL,
  HubHead,
  ListCard,
  Muted,
  Page,
  ROW_LINK,
  StateBadge,
  TABLE,
  TableBox,
  hubCta,
} from '../../../../components/ds';
import { AlertIcon, CheckIcon } from '../../../../components/icons';
import { monthOf, thisMonth } from '../../../../lib/csv';
import { day, moment, rupees, rupeesField } from '../../../../lib/format';
import { coreApi, requireSeller } from '../../../../lib/session';
import {
  ACCOUNT_ID,
  ACCOUNT_STATE,
  daysPast,
  errorOf,
  istToday,
  METHOD_TEXT,
  METHODS,
  msmeHint,
  noticeOf,
  OVER_LIMIT_TEXT,
  owedByAge,
  REASON_MAX,
  REASON_MIN,
  REFERENCE_MAX,
  STANDING,
  TERMS_MAX,
  TERMS_MIN,
  type CreditDetail,
} from '../../../../lib/supplier-credit';
import {
  changeCreditAccount,
  decideCreditOverLimit,
  recordCreditPayment,
  reverseCreditPayment,
} from '../actions';
import { CreditBook } from './book';

export const metadata: Metadata = { title: 'Credit account' };

type Params = Promise<{ id: string }>;
type Search = Promise<{ notice?: string; error?: string; month?: string }>;

/** D8, D11: each order on the account with its due day and standing, newest first. */
function Entries({ detail, today }: { detail: CreditDetail; today: string }) {
  if (detail.entries.length === 0) {
    return (
      <ListCard id="entries" title="Orders on credit">
        <p className={`${HINT} p-5`}>No orders on this account yet.</p>
      </ListCard>
    );
  }
  return (
    <ListCard id="entries" title="Orders on credit">
      <TableBox label="Orders on credit" className="border-0">
        <table className={TABLE.table} data-slot="credit-entries">
          <caption className={TABLE.caption}>Orders on credit</caption>
          <thead>
            <tr>
              <th scope="col" className={TABLE.th}>
                Order
              </th>
              <th scope="col" className={`${TABLE.th} ${TABLE.num}`}>
                Amount
              </th>
              <th scope="col" className={`${TABLE.th} ${TABLE.num}`}>
                Owed
              </th>
              <th scope="col" className={TABLE.th}>
                Due
              </th>
              <th scope="col" className={TABLE.th}>
                State
              </th>
            </tr>
          </thead>
          <tbody>
            {detail.entries.map((e) => {
              const standing = STANDING[e.standing];
              const late = e.standing === 'overdue' ? daysPast(e.dueOn, today) : 0;
              return (
                <tr key={e.id} data-standing={e.standing}>
                  <td className={TABLE.td}>
                    <Link href={`/seller-orders/${e.orderId}`} className={ROW_LINK}>
                      <code className={CODE}>{e.orderId}</code>
                    </Link>
                    <span className={CELL_SUB}>Placed {day(e.createdAt)}</span>
                  </td>
                  <td className={`${TABLE.td} ${TABLE.num}`}>{rupees(e.amountPaise)}</td>
                  <td className={`${TABLE.td} ${TABLE.num}`}>{rupees(e.owedPaise)}</td>
                  <td className={TABLE.td}>
                    {e.dueOn ? day(`${e.dueOn}T00:00:00+05:30`) : 'Set at delivery'}
                    {late > 0 ? <span className={CELL_SUB}>{late} days late</span> : null}
                  </td>
                  <td className={TABLE.td}>
                    <StateBadge tone={standing.tone}>{standing.label}</StateBadge>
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

/** D10: what the business paid you, recorded with the day, how and your reference. */
function RecordPayment({ accountId, today }: { accountId: string; today: string }) {
  return (
    <ListCard id="record" title="Record a payment you received">
      <form action={recordCreditPayment} className={`${FORM} p-5`}>
        <input type="hidden" name="accountId" value={accountId} />
        <input type="hidden" name="attempt" value={randomUUID()} />
        <div className={FIELD_ROW}>
          <Field label="Amount received (₹)">
            <input name="amount" required inputMode="decimal" className={HUB_CONTROL} />
          </Field>
          <Field label="Received on">
            <input
              name="receivedOn"
              type="date"
              required
              max={today}
              defaultValue={today}
              className={HUB_CONTROL}
            />
          </Field>
          <Field label="How">
            <select name="method" className={HUB_CONTROL} defaultValue="bank_transfer">
              {METHODS.map((m) => (
                <option key={m.value} value={m.value}>
                  {m.label}
                </option>
              ))}
            </select>
          </Field>
        </div>
        <div className={FIELD_ROW}>
          <Field label="Your reference (optional)" hint="The UTR, cheque number or receipt.">
            <input name="reference" maxLength={REFERENCE_MAX} className={HUB_CONTROL} />
          </Field>
          <Field label="Note (optional)">
            <input name="note" maxLength={REASON_MAX} className={HUB_CONTROL} />
          </Field>
        </div>
        <p className={HINT}>
          It pays the oldest orders due first; what is left is kept for the next order.
        </p>
        <button type="submit" className={`${hubCta('brand')} self-start`}>
          Record the payment
        </button>
      </form>
    </ListCard>
  );
}

/** D10: each payment recorded, its allocations, and reversing one recorded wrongly. */
function Payments({ detail, canManage }: { detail: CreditDetail; canManage: boolean }) {
  return (
    <ListCard id="payments" title="Payments recorded">
      {detail.payments.length === 0 ? (
        <p className={`${HINT} p-5`}>None yet.</p>
      ) : (
        <ul className="flex flex-col divide-y divide-border" data-slot="credit-payments">
          {detail.payments.map((p) => (
            <li key={p.id} className="flex flex-col gap-2 p-5">
              <p className="text-sm font-semibold text-ink">
                {rupees(p.amountPaise)} received {day(`${p.receivedOn}T00:00:00+05:30`)} by{' '}
                {METHOD_TEXT[p.method].toLowerCase()}
                {p.reference ? ` · ${p.reference}` : ''}
              </p>
              {p.status === 'recorded' ? (
                <Muted>
                  Applied to {p.allocations.length} order(s); {rupees(p.unallocatedPaise)} kept for
                  the next.
                </Muted>
              ) : (
                <Muted>Reversed: {p.reverseReason}</Muted>
              )}
              {p.flaggedAt ? (
                <Alert tone="warning" icon={<AlertIcon />}>
                  The business says this is not theirs ({moment(p.flaggedAt)}): {p.flagNote}
                </Alert>
              ) : null}
              {canManage && p.status === 'recorded' ? (
                <form action={reverseCreditPayment} className="flex flex-col gap-3">
                  <input type="hidden" name="accountId" value={detail.account.id} />
                  <input type="hidden" name="paymentId" value={p.id} />
                  <Field label="Why it was wrong">
                    <input
                      name="reason"
                      required
                      minLength={REASON_MIN}
                      maxLength={REASON_MAX}
                      className={HUB_CONTROL}
                    />
                  </Field>
                  <button type="submit" className={`${hubCta('outline', 'sm')} self-start`}>
                    Reverse<span className="sr-only"> the payment of {rupees(p.amountPaise)}</span>
                  </button>
                </form>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </ListCard>
  );
}

/** D7: requests to order above the limit, waiting for your decision or usable. */
function OverLimits({ detail }: { detail: CreditDetail }) {
  if (detail.overLimits.length === 0) return null;
  return (
    <ListCard id="over-limit" title="Requests above the limit">
      <ul className="flex flex-col divide-y divide-border" data-slot="credit-over-limits">
        {detail.overLimits.map((o) => (
          <li key={o.id} className="flex flex-col gap-3 p-5">
            <p className="text-sm text-ink">
              <strong>{rupees(o.amountPaise)}</strong> · {OVER_LIMIT_TEXT[o.status]} · asked{' '}
              {moment(o.createdAt)}
              {o.status === 'approved' && o.expiresAt
                ? ` · usable until ${moment(o.expiresAt)}`
                : ''}
            </p>
            {o.note ? <Muted>The business says: {o.note}</Muted> : null}
            {o.status === 'asked' ? (
              <form action={decideCreditOverLimit} className="flex flex-col gap-3">
                <input type="hidden" name="accountId" value={detail.account.id} />
                <input type="hidden" name="overLimitId" value={o.id} />
                <Field label="Reason (optional)">
                  <input
                    name="reason"
                    minLength={REASON_MIN}
                    maxLength={REASON_MAX}
                    className={HUB_CONTROL}
                  />
                </Field>
                <span className="flex flex-wrap gap-3">
                  <button
                    type="submit"
                    name="decision"
                    value="approve"
                    className={hubCta('brand', 'sm')}
                  >
                    Approve {rupees(o.amountPaise)}
                  </button>
                  <button
                    type="submit"
                    name="decision"
                    value="refuse"
                    className={hubCta('outline', 'sm')}
                  >
                    Refuse
                  </button>
                </span>
              </form>
            ) : null}
          </li>
        ))}
      </ul>
    </ListCard>
  );
}

/** D2, D3: a new limit or days, or the account paused (with a reason), reopened or closed. */
function ChangeTerms({ detail }: { detail: CreditDetail }) {
  const { account } = detail;
  return (
    <ListCard id="terms" title="Limit, days and state">
      <form action={changeCreditAccount} className={`${FORM} p-5`}>
        <input type="hidden" name="accountId" value={account.id} />
        <input type="hidden" name="buyer" value={account.buyerOrgId} />
        <input type="hidden" name="currentStatus" value={account.status} />
        <input
          type="hidden"
          name="currentWritten"
          value={account.writtenAgreement ? 'yes' : 'no'}
        />
        <div className={FIELD_ROW}>
          <Field label="Limit (₹)">
            <input
              name="limit"
              inputMode="decimal"
              defaultValue={rupeesField(account.limitPaise)}
              className={HUB_CONTROL}
            />
          </Field>
          <Field label="Days to pay" hint={msmeHint(account)}>
            <input
              name="days"
              type="number"
              min={TERMS_MIN}
              max={TERMS_MAX}
              defaultValue={account.termsDays}
              className={HUB_CONTROL}
            />
          </Field>
          <Field label="State">
            <select name="status" className={HUB_CONTROL} defaultValue={account.status}>
              <option value="active">Open</option>
              <option value="paused">Paused: no new orders</option>
              <option value="closed">Closed</option>
            </select>
          </Field>
        </div>
        <label className={CHECK}>
          <input
            type="checkbox"
            name="written"
            value="yes"
            defaultChecked={account.writtenAgreement}
            className={CHECK_BOX}
          />
          <span>These days are agreed with the business in writing</span>
        </label>
        <Field label="Why you pause it (needed to pause an open account)">
          <input
            name="reason"
            minLength={REASON_MIN}
            maxLength={REASON_MAX}
            className={HUB_CONTROL}
          />
        </Field>
        <p className={HINT}>
          A new limit or days applies to new orders once the business accepts it. Pausing or closing
          stops new orders; what is owed stays owed.
        </p>
        <button type="submit" className={`${hubCta('outline')} self-start`}>
          Save
        </button>
      </form>
    </ListCard>
  );
}

export default async function CreditAccountPage({
  params,
  searchParams,
}: {
  params: Params;
  searchParams: Search;
}) {
  const [{ id }, search] = await Promise.all([params, searchParams]);
  if (!ACCOUNT_ID.test(id)) notFound();
  const seller = await requireSeller(`/credit-accounts/${id}`);
  const month = monthOf(search.month) ?? thisMonth();
  const api = coreApi(seller.token);
  const [read, book] = await Promise.all([
    api.GET('/v1/orgs/{orgId}/credit-accounts/{accountId}', {
      params: { path: { orgId: seller.org.id, accountId: id } },
    }),
    api.GET('/v1/orgs/{orgId}/credit-accounts/{accountId}/statement', {
      params: { path: { orgId: seller.org.id, accountId: id }, query: { month } },
    }),
  ]);
  if (read.response.status === 404 || read.response.status === 403) notFound();
  if (!read.data) throw new Error(`credit account: HTTP ${read.response.status}`);
  const detail = read.data;
  const { account } = detail;
  const today = istToday();
  const age = owedByAge(detail.entries);
  const state = ACCOUNT_STATE[account.status];
  const told = noticeOf(search.notice);
  const problem = errorOf(search.error);
  const name = account.buyerName ?? 'A business';
  return (
    <Page>
      <HubHead
        back={{ href: '/credit-accounts', label: 'Credit accounts' }}
        title={name}
        lede={`${rupees(account.limitPaise)} limit · ${account.termsDays} days after delivery · ${
          account.accepted ? 'terms accepted' : 'terms not yet accepted'
        }`}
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
      <p className="flex flex-wrap items-center gap-2 text-sm text-ink">
        <StateBadge tone={state.tone}>{state.label}</StateBadge>
        {account.pausedReason ? <span>{account.pausedReason}</span> : null}
        {account.blocked ? <span>New orders blocked until what is overdue is paid.</span> : null}
      </p>
      <Figures
        label="What the business owes you"
        items={[
          { key: 'owed', label: 'Owed to you', value: rupees(account.exposurePaise) },
          { key: 'available', label: 'Available to it', value: rupees(account.availablePaise) },
          { key: 'not-due', label: 'Not due yet', value: rupees(age.notDuePaise) },
          { key: 'due', label: 'Due', value: rupees(age.duePaise) },
          { key: 'overdue', label: 'Overdue', value: rupees(age.overduePaise) },
          { key: 'disputed', label: 'Disputed', value: rupees(age.disputedPaise) },
          ...(BigInt(account.unallocatedPaise) > 0n
            ? [{ key: 'ahead', label: 'Paid ahead', value: rupees(account.unallocatedPaise) }]
            : []),
        ]}
      />
      <OverLimits detail={detail} />
      <Entries detail={detail} today={today} />
      {seller.isOwner && account.status !== 'closed' ? (
        <RecordPayment accountId={account.id} today={today} />
      ) : null}
      <Payments detail={detail} canManage={seller.isOwner} />
      {book.data ? <CreditBook book={book.data} month={month} buyer={name} /> : null}
      {seller.isOwner ? <ChangeTerms detail={detail} /> : null}
    </Page>
  );
}
