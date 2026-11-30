// A packing slip to print and put in the box (seller-hub.md §9 Q9): who it is from (the seller's
// legal name and GSTIN, K3), where it goes, the order, the invoice and the tracking, and the goods
// without prices. When the platform's carrier delivers, the label is the carrier's and the slip
// names the city and PIN code only (the buyer's address stays with the carrier). In the app's look
// (TF-UI-40): one white sheet on the screen; on paper (A4 or a thermal roll) the sheet alone, black
// on white, the way back and the print button hidden.
import Link from 'next/link';
import { day } from '../lib/format';
import { UNIT_WORDS } from '../lib/offers';
import { Actions, CODE, Facts, TABLE, TableBox, cn, hubCta } from './ds';
import { PrintButton } from './print-button';

export interface SlipLine {
  lineNo: number;
  description: string;
  sku: string;
  hsn: string;
  quantity: number;
  unit: string;
}

/** A party's heading on the slip: small capitals, as a form's box label. */
// i18n-ignore: class names
const PARTY_TITLE = 'text-ink-muted text-xs font-semibold tracking-wide uppercase';

/** The order, the invoice and the tracking, as label and value. */
function slipFacts(
  orderId: string,
  orderedAt: string,
  invoiceNumber: string | null,
  tracking: readonly string[],
) {
  return [
    {
      key: 'order',
      label: 'Order',
      value: (
        <>
          <code className={CODE}>{orderId}</code> of {day(orderedAt)}
        </>
      ),
    },
    ...(invoiceNumber ? [{ key: 'invoice', label: 'Tax invoice', value: invoiceNumber }] : []),
    ...tracking.map((t) => ({
      key: t,
      label: t.split(':')[0],
      value: t.split(':').slice(1).join(':').trim(),
    })),
  ];
}

export function PackingSlip({
  back,
  from,
  shipTo,
  orderId,
  orderedAt,
  invoiceNumber,
  tracking,
  lines,
}: {
  back: string;
  from: { name: string; gstin: string | null; place: string | null };
  shipTo: { lines: string[]; contact: string | null };
  orderId: string;
  orderedAt: string;
  invoiceNumber: string | null;
  tracking: string[];
  lines: readonly SlipLine[];
}) {
  return (
    <>
      <Actions className="print:hidden">
        <Link href={back} className={hubCta('outline')}>
          ← Back to the order
        </Link>
        <PrintButton />
      </Actions>
      <article
        aria-labelledby="slip-title"
        className="flex min-w-0 flex-col gap-5 rounded-container border border-border bg-surface p-6 text-ink shadow-xs print:border-0 print:p-0 print:text-black print:shadow-none"
      >
        <h1 id="slip-title" className="font-heading text-2xl font-bold tracking-tight">
          Packing slip
        </h1>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <section className="flex min-w-0 flex-col gap-0.5 text-sm">
            <h2 className={PARTY_TITLE}>From</h2>
            <p>{from.name}</p>
            {from.gstin ? <p>GSTIN {from.gstin}</p> : null}
            {from.place ? <p>{from.place}</p> : null}
          </section>
          <section className="flex min-w-0 flex-col gap-0.5 text-sm [overflow-wrap:anywhere]">
            <h2 className={PARTY_TITLE}>To</h2>
            {shipTo.lines.map((line) => (
              <p key={line}>{line}</p>
            ))}
            {shipTo.contact ? <p>{shipTo.contact}</p> : null}
          </section>
        </div>
        <Facts items={slipFacts(orderId, orderedAt, invoiceNumber, tracking)} />
        <TableBox
          label="Goods in the box"
          className="print:overflow-visible print:rounded-none print:border-0"
        >
          <table className={TABLE.table}>
            <caption className={TABLE.caption}>Goods in the box</caption>
            <thead>
              <tr>
                <th scope="col" className={TABLE.th}>
                  Item
                </th>
                <th scope="col" className={TABLE.th}>
                  SKU
                </th>
                <th scope="col" className={TABLE.th}>
                  HSN
                </th>
                <th scope="col" className={cn(TABLE.th, 'text-right')}>
                  Quantity
                </th>
                <th scope="col" className={TABLE.th}>
                  Packed
                </th>
              </tr>
            </thead>
            <tbody>
              {lines.map((l) => (
                <tr key={l.lineNo} className="break-inside-avoid">
                  <td className={TABLE.td}>{l.description}</td>
                  <td className={TABLE.td}>
                    <code className={CODE}>{l.sku}</code>
                  </td>
                  <td className={TABLE.td}>{l.hsn}</td>
                  <td className={cn(TABLE.td, TABLE.num)}>
                    {l.quantity} {(UNIT_WORDS as Record<string, string>)[l.unit] ?? l.unit}
                  </td>
                  <td className={cn(TABLE.td, 'text-center text-lg leading-none')}>☐</td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableBox>
      </article>
    </>
  );
}
