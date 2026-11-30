// The printed counter bill (seller-pos.md §4.1; CGST Rule 46): the seller's name, GSTIN and
// address, the shop, the number and date, each line with its HSN, the GST by rate in CGST and
// SGST halves (the shop is the place of supply), the total, how it was paid, and the customer's
// GSTIN on a business bill. A tax invoice of the seller's own supply; {Brand} is not a party.
// In the app's look (TF-UI-40): plain rules on white, black on paper when printed.
import { day, moment, rupees } from '../../lib/format';
import { priceLine, taxByRate, type PosItem, type SyncBill } from '../../lib/pos-bill';
import { cn } from '../ds';
import { NUM } from './till-styles';

export interface Heading {
  legalName: string;
  gstin: string;
  registeredAddress: string | null;
}

export interface Shop {
  name: string;
  line1: string;
  line2: string | null;
  city: string;
  pincode: string;
}

const METHOD: Record<string, string> = {
  cash: 'Cash',
  upi: 'UPI',
  card: 'Card',
  credit: 'On credit',
};

const pct = (bps: number) => `${bps / 100}%`;

/** A receipt cell: hairline rules, regular weight (a row head too). */
// i18n-ignore: class names
const CELL =
  'border-border border-b px-1 py-1.5 text-left align-top font-normal print:border-black';

/** The lines' box: it scrolls sideways on a phone, never on paper. */
// i18n-ignore: class names
const LINES_BOX =
  'focus-visible:ring-focus-ring relative min-w-0 overflow-x-auto outline-none focus-visible:ring-3 print:overflow-visible';

/** A key and its value on one line. */
// i18n-ignore: class names
const META_ROW = 'flex flex-wrap gap-x-2.5';

export function Receipt({
  bill,
  heading,
  shop,
  items,
}: {
  bill: SyncBill;
  heading: Heading | null;
  shop: Shop | null;
  items: ReadonlyMap<string, PosItem>;
}) {
  const lines = bill.lines.map((l) =>
    priceLine({
      offerId: l.offerId,
      quantity: l.quantity,
      unitPricePaise: BigInt(l.unitPricePaise),
      gstRateBps: l.gstRateBps,
      mrpPaise: l.mrpPaise === null ? null : BigInt(l.mrpPaise),
    }),
  );
  return (
    <article
      className="flex max-w-2xl min-w-0 flex-col gap-3 text-sm text-ink print:text-black"
      aria-label={`Bill ${bill.number}`}
    >
      <header className="flex flex-col gap-0.5 [overflow-wrap:anywhere]">
        <p className="text-xs tracking-wider text-ink-muted uppercase print:text-black">
          Tax invoice
        </p>
        <h2 className="font-heading text-lg font-semibold">
          {heading?.legalName ?? 'Your business'}
        </h2>
        {heading ? <p>GSTIN {heading.gstin}</p> : null}
        {heading?.registeredAddress ? <p>{heading.registeredAddress}</p> : null}
        {shop ? (
          <p>
            Sold at {shop.name}, {shop.line1}
            {shop.line2 ? `, ${shop.line2}` : ''}, {shop.city} {shop.pincode}
          </p>
        ) : null}
      </header>
      <dl className="flex flex-col gap-1">
        <div className={META_ROW}>
          <dt className="text-ink-muted print:text-black">Bill</dt>
          <dd>{bill.number}</dd>
        </div>
        <div className={META_ROW}>
          <dt className="text-ink-muted print:text-black">Date</dt>
          <dd>
            {day(bill.billedAt)}, {moment(bill.billedAt).split(', ').at(-1)}
          </dd>
        </div>
        {bill.customer.gstin ? (
          <div className={META_ROW}>
            <dt className="text-ink-muted print:text-black">Billed to</dt>
            <dd>
              {bill.customer.legalName}, GSTIN {bill.customer.gstin}
            </dd>
          </div>
        ) : bill.customer.name ? (
          <div className={META_ROW}>
            <dt className="text-ink-muted print:text-black">Customer</dt>
            <dd>{bill.customer.name}</dd>
          </div>
        ) : null}
      </dl>
      <div role="region" aria-label="Lines" tabIndex={0} className={LINES_BOX}>
        <table className="w-full min-w-[24rem] border-collapse print:min-w-0">
          <thead>
            <tr>
              <th scope="col" className={CELL}>
                Item
              </th>
              <th scope="col" className={CELL}>
                HSN
              </th>
              <th scope="col" className={cn(CELL, NUM)}>
                Qty
              </th>
              <th scope="col" className={cn(CELL, NUM)}>
                Rate
              </th>
              <th scope="col" className={cn(CELL, NUM)}>
                Taxable
              </th>
            </tr>
          </thead>
          <tbody>
            {lines.map((l, i) => {
              const item = items.get(l.offerId);
              return (
                <tr key={`${l.offerId}:${i}`}>
                  <td className={CELL}>{item?.description ?? l.offerId}</td>
                  <td className={CELL}>{item?.hsn ?? ''}</td>
                  <td className={cn(CELL, NUM)}>
                    {l.quantity} {item?.unit ?? ''}
                  </td>
                  <td className={cn(CELL, NUM)}>{rupees(l.unitPricePaise)}</td>
                  <td className={cn(CELL, NUM)}>{rupees(l.taxablePaise)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <table className="w-full border-collapse">
        <tbody>
          {taxByRate(lines).map((r) => (
            <tr key={r.rateBps}>
              <th scope="row" className={CELL}>
                GST {pct(r.rateBps)} on {rupees(r.taxablePaise)}
              </th>
              <td className={cn(CELL, 'text-right tabular-nums')}>
                CGST {pct(r.rateBps / 2)} {rupees(r.cgstPaise)} · SGST {pct(r.rateBps / 2)}{' '}
                {rupees(r.sgstPaise)}
              </td>
            </tr>
          ))}
          <tr className="text-base font-semibold">
            <th scope="row" className={cn(CELL, 'font-semibold')}>
              Total
            </th>
            <td className={cn(CELL, NUM, 'font-semibold')}>{rupees(bill.totals.totalPaise)}</td>
          </tr>
          {bill.tenders.map((t) => (
            <tr key={t.method}>
              <th scope="row" className={CELL}>
                {METHOD[t.method] ?? t.method}
              </th>
              <td className={cn(CELL, NUM)}>{rupees(t.amountPaise)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="text-xs text-ink-muted print:text-black">
        Place of supply: the shop. Goods once sold are returned only against this bill.
      </p>
    </article>
  );
}
