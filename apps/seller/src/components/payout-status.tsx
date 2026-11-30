// Where an order's money stands for the supplier's owners (docs/design/payment-visibility.md Y2,
// Y3, Y8; plan TD-12): its state, why it waits and the quantities holding it, each payout with
// its bank reference, and what is owed back. Beside the payout's breakdown (OrderMoney). An order
// on the supplier's own credit says what the buyer owes it directly (supplier-credit.md §4, TD-17).
import { LINE, LINES } from './desk';
import { Muted, SUB_TITLE } from './ds';
import {
  balanceText,
  creditSentence,
  disputedLineText,
  partReleaseLine,
  payoutLine,
  payoutSentence,
  recoveryLine,
  waitingText,
  type PayoutView,
} from '../lib/payout';

export function PayoutStatus({
  view,
  lines,
}: {
  view: PayoutView;
  /** The order's lines, for their names. */
  lines: readonly { lineNo: number; description: string }[];
}) {
  const item = (lineNo: number) =>
    lines.find((l) => l.lineNo === lineNo)?.description ?? `Line ${lineNo}`;
  const waiting = waitingText(view);
  // TD-16: what the buyer still owes on a deposit order, and what waits for it.
  const balance = balanceText(view.balance);
  // TD-17: on your own credit, what the buyer owes you directly, never a payout.
  const credit = creditSentence(view.supplierCredit);
  return (
    <div className="flex flex-col gap-2" data-slot="payout-status">
      <p className={SUB_TITLE} data-credit={credit ? view.supplierCredit?.standing : undefined}>
        {credit ?? payoutSentence(view)}
      </p>
      {waiting ? <Muted>{waiting}</Muted> : null}
      {balance ? <Muted>{balance}</Muted> : null}
      {view.disputedLines.length > 0 ? (
        <ul className={LINES} aria-label="Quantities holding the money">
          {view.disputedLines.map((l) => (
            <li key={l.lineNo} className={LINE}>
              {disputedLineText(l, item(l.lineNo))}
            </li>
          ))}
        </ul>
      ) : null}
      {view.partReleases.length > 0 ? (
        <ul className={LINES} aria-label="Accepted goods paid out">
          {view.partReleases.map((p) => (
            <li key={p.seq} className={LINE}>
              {partReleaseLine(p, item)}
            </li>
          ))}
        </ul>
      ) : null}
      {view.payouts.length > 0 ? (
        <ul className={LINES} aria-label="Bank transfers">
          {view.payouts.map((p) => (
            <li key={p.id} className={LINE}>
              {payoutLine(p)}
            </li>
          ))}
        </ul>
      ) : null}
      {view.recoveries.length > 0 ? (
        <ul className={LINES} aria-label="Owed back">
          {view.recoveries.map((r) => (
            <li key={r.id} className={LINE}>
              {recoveryLine(r)}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
