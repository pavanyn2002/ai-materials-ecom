// One counter bill (seller-pos.md §4, P8): its lines, customer and payments; a return at the
// counter against a credit note in your series (resaleable goods back on the shelf); and its
// credit on your book, settled when the customer pays. In the app's look (TF-UI-40): the bill's
// lines in a white card, then settling its credit, its credit notes and a return, each a panel.
import { randomUUID } from 'node:crypto';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import {
  CHECK,
  CHECK_BOX,
  Done,
  FIELD,
  FIELD_ROW,
  HUB_CONTROL,
  HubHead,
  NotDone,
  Page,
  Panel,
  STEP_FORM,
  TABLE,
  TableBox,
  cn,
  hubCta,
} from '../../../../../components/ds';
import { moment, rupees } from '../../../../../lib/format';
import { errorText, noticeText } from '../../../../../lib/messages';
import { flagName, returnable, tenderName } from '../../../../../lib/pos-report';
import { coreApi, requireSeller } from '../../../../../lib/session';
import { returnGoods, settleCredit } from '../../actions';
import { PosNav } from '../../pos-nav';

export const metadata: Metadata = { title: 'Counter bill' };

type Params = Promise<{ billId: string }>;
type Search = Promise<Record<string, string | undefined>>;

const BILL_ID = /^pbl_[0-9A-HJKMNP-TV-Z]{26}$/;

async function read(token: string, orgId: string, billId: string) {
  return coreApi(token).GET('/v1/orgs/{orgId}/pos/bills/{billId}', {
    params: { path: { orgId, billId } },
  });
}

type Bill = NonNullable<Awaited<ReturnType<typeof read>>['data']>;

function Lines({ b }: { b: Bill }) {
  const end = cn(TABLE.th, 'text-right');
  return (
    <TableBox label="Lines">
      <table className={TABLE.table}>
        <caption className={TABLE.caption}>Lines</caption>
        <thead>
          <tr>
            <th scope="col" className={TABLE.th}>
              Item
            </th>
            <th scope="col" className={TABLE.th}>
              HSN
            </th>
            <th scope="col" className={end}>
              Quantity
            </th>
            <th scope="col" className={end}>
              Price before GST
            </th>
            <th scope="col" className={end}>
              GST
            </th>
            <th scope="col" className={end}>
              Amount
            </th>
          </tr>
        </thead>
        <tbody>
          {b.lines.map((l) => (
            <tr key={l.lineNo}>
              <td className={TABLE.td}>{l.description}</td>
              <td className={TABLE.td}>{l.hsn}</td>
              <td className={cn(TABLE.td, TABLE.num)}>
                {l.quantity} {l.unit}
              </td>
              <td className={cn(TABLE.td, TABLE.num)}>{rupees(l.unitPricePaise)}</td>
              <td className={cn(TABLE.td, TABLE.num)}>{l.gstRateBps / 100}%</td>
              <td className={cn(TABLE.td, TABLE.num)}>{rupees(l.totalPaise)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </TableBox>
  );
}

function SettleCredit({ b }: { b: Bill }) {
  return (
    <Panel id="pos-credit" title={`On your book: ${rupees(b.credit.outstandingPaise)}`}>
      <form action={settleCredit} className={STEP_FORM}>
        <input type="hidden" name="billId" value={b.id} />
        <div className={FIELD_ROW}>
          <label className={FIELD}>
            <span>Paid by</span>
            <select name="method" defaultValue="cash" className={HUB_CONTROL}>
              <option value="cash">Cash</option>
              <option value="upi">UPI</option>
              <option value="card">Card</option>
            </select>
          </label>
          <label className={FIELD}>
            <span>Reference (optional)</span>
            <input name="reference" maxLength={40} className={HUB_CONTROL} />
          </label>
        </div>
        <button type="submit" className={hubCta('brand')}>
          Settle credit
        </button>
      </form>
    </Panel>
  );
}

function CreditNotes({ b }: { b: Bill }) {
  return (
    <Panel id="pos-returns" title="Credit notes">
      <ul className="flex flex-col divide-y divide-border text-sm">
        {b.returns.map((r) => (
          <li key={r.id} className="py-2 [overflow-wrap:anywhere] text-ink">
            {r.number} · {moment(r.createdAt)} · {rupees(r.totalPaise)} back by{' '}
            {tenderName(r.refundMethod)} · {r.reason}
          </li>
        ))}
      </ul>
    </Panel>
  );
}

/** One line's quantity to take back, and whether it goes back on the shelf. */
function ReturnLine({ line, can }: { line: Bill['lines'][number]; can: number }) {
  return (
    <div className={cn(FIELD_ROW, 'items-end')}>
      <label className={FIELD}>
        <span>
          {line.description}: up to {can}
        </span>
        <input
          name={`qty-${line.lineNo}`}
          type="number"
          min={0}
          max={can}
          defaultValue={0}
          className={HUB_CONTROL}
        />
      </label>
      <label className={cn(CHECK, 'min-h-10 items-center')}>
        <input
          name={`restock-${line.lineNo}`}
          type="checkbox"
          defaultChecked
          className={cn(CHECK_BOX, 'mt-0')}
        />
        <span>Back on the shelf</span>
      </label>
    </div>
  );
}

function TakeReturn({ b, left }: { b: Bill; left: ReturnType<typeof returnable> }) {
  return (
    <Panel id="pos-return" title="Take a return">
      <form action={returnGoods} className={STEP_FORM}>
        <input type="hidden" name="billId" value={b.id} />
        <input type="hidden" name="clientId" value={randomUUID()} />
        {b.lines.map((l) => {
          const can = left.find((x) => x.lineNo === l.lineNo)?.left ?? 0;
          return can > 0 ? <ReturnLine key={l.lineNo} line={l} can={can} /> : null;
        })}
        <div className={FIELD_ROW}>
          <label className={FIELD}>
            <span>Refund by</span>
            <select name="refundMethod" defaultValue="cash" className={HUB_CONTROL}>
              <option value="cash">Cash</option>
              <option value="upi">UPI</option>
              <option value="card">Card</option>
              {b.credit.status === 'open' ? <option value="credit">Off their credit</option> : null}
            </select>
          </label>
          <label className={FIELD}>
            <span>Why</span>
            <input name="reason" minLength={3} maxLength={200} required className={HUB_CONTROL} />
          </label>
        </div>
        <button type="submit" className={hubCta('outline')}>
          Record the return
        </button>
      </form>
    </Panel>
  );
}

/** The line under the title: when, how much, and who it was billed to. */
function meta(b: Bill): string {
  return [
    `${moment(b.billedAt)} · ${rupees(b.totalPaise)} with GST`,
    b.customer.gstin ? ` · ${b.customer.legalName}, GSTIN ${b.customer.gstin}` : '',
    b.customer.name
      ? ` · ${b.customer.name}${b.customer.phone ? `, ${b.customer.phone}` : ''}`
      : '',
  ].join('');
}

function paidBy(b: Bill): string {
  return b.tenders
    .map(
      (t) =>
        `${tenderName(t.method)} ${rupees(t.amountPaise)}${t.reference ? ` (${t.reference})` : ''}`,
    )
    .join(', ');
}

export default async function BillPage({
  params,
  searchParams,
}: {
  params: Params;
  searchParams: Search;
}) {
  const { billId } = await params;
  const query = await searchParams;
  if (!BILL_ID.test(billId)) notFound();
  const seller = await requireSeller(`/pos/bills/${billId}`);
  const { data: b, response } = await read(seller.token, seller.org.id, billId);
  if (response.status === 404) notFound();
  if (!b) {
    return (
      <Page>
        <NotDone text="This bill is unavailable for a moment; refresh to try again." />
      </Page>
    );
  }
  const left = returnable(b);
  const anyLeft = left.some((l) => l.left > 0);

  return (
    <Page>
      <Done text={noticeText(query.notice)} />
      <NotDone text={errorText(query.error)} />
      <HubHead title={`Bill ${b.number}`} lede={meta(b)}>
        <PosNav current="/pos/bills" />
      </HubHead>
      {b.flags.length > 0 ? <NotDone text={b.flags.map(flagName).join('; ')} /> : null}
      <div className="flex min-w-0 flex-col gap-3">
        <Lines b={b} />
        <p className="text-sm text-ink">Paid by {paidBy(b)}.</p>
      </div>
      {b.credit.status === 'open' ? (
        <SettleCredit b={b} />
      ) : b.credit.status === 'settled' ? (
        <p className="text-sm text-ink">
          Credit settled{b.credit.settledAt ? ` ${moment(b.credit.settledAt)}` : ''}.
        </p>
      ) : null}
      {b.returns.length > 0 ? <CreditNotes b={b} /> : null}
      {anyLeft ? <TakeReturn b={b} left={left} /> : null}
    </Page>
  );
}
