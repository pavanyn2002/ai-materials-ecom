// Branch transfers (docs/design/branch-transfers.md §6; plan TD-21): units of a product sent
// from one of the seller's pickup addresses to another. Units on the way are on neither address's
// stock, so buyers cannot order them; the page shows them first, flags those on the road too long,
// and lets an owner receive them (with any damage or shortfall and why) or cancel; then the
// history, where a received transfer booked in error can be reversed once. Owners send stock;
// members see everything and change nothing. Each form carries its own Idempotency-Key.
import { randomUUID } from 'node:crypto';
import type { Metadata } from 'next';
import {
  Badge,
  CELL_FORM,
  CELL_MAIN,
  CELL_SUB,
  Done,
  EmptyState,
  FIELD_ROW,
  FORM,
  Field,
  Figures,
  HUB_CONTROL,
  HubHead,
  ListCard,
  Muted,
  NotDone,
  Page,
  Panel,
  SUMMARY_CTA,
  Surface,
  TABLE,
  TableBox,
  cn,
  hubCta,
  type BadgeProps,
} from '../../../components/ds';
import { locations, offers, stockTransfers } from '../../../lib/api';
import { count, day, moment } from '../../../lib/format';
import { errorText, noticeText } from '../../../lib/messages';
import { requireSeller } from '../../../lib/session';
import {
  NOTE_MAX,
  REASON_MAX,
  REASON_MIN,
  REFERENCE_MAX,
  STATUS_WORDS,
  receiptLine,
  reversalWords,
  sendable,
  transferRows,
  type TransferRow,
} from '../../../lib/transfers';
import type { LocationView, OfferView } from '../../../lib/types';
import { cancelTransfer, receiveTransfer, reverseTransfer, sendTransfer } from './actions';

export const metadata: Metadata = { title: 'Branch transfers' };

type Search = Promise<Record<string, string | undefined>>;

const TONE: Record<TransferRow['transfer']['status'], NonNullable<BadgeProps['tone']>> = {
  in_transit: 'info',
  received: 'success',
  cancelled: 'neutral',
  reversed: 'neutral',
};

function Key() {
  return <input type="hidden" name="idempotencyKey" value={randomUUID()} />;
}

function ReasonField({ label, required }: { label: string; required: boolean }) {
  return (
    <Field label={label} hint={`${REASON_MIN} to ${REASON_MAX} characters.`}>
      <textarea
        name="reason"
        required={required}
        minLength={REASON_MIN}
        maxLength={REASON_MAX}
        rows={2}
        className={cn(HUB_CONTROL, 'min-h-16')}
      />
    </Field>
  );
}

/** "Send stock": a product at one address, to another of the seller's open addresses. */
function SendForm({
  from,
  places,
}: {
  from: readonly Pick<OfferView, 'id' | 'title' | 'sku' | 'locationCode' | 'stock'>[];
  places: readonly LocationView[];
}) {
  const open = places.filter((p) => p.status === 'active');
  return (
    <Panel id="send" title="Send stock to another address">
      <form action={sendTransfer} className={FORM}>
        <Key />
        <div className={FIELD_ROW}>
          <Field
            label="Product and where it leaves from"
            hint="Units free to send: on hand less those held for orders."
          >
            <select name="fromOfferId" required className={HUB_CONTROL} defaultValue="">
              <option value="" disabled>
                Choose
              </option>
              {from.map((o) => (
                <option key={o.id} value={o.id}>
                  {`${o.title || o.sku} at ${o.locationCode ?? '—'} (${count(o.stock.available ?? 0)} free)`}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Goes to" hint="The product must be listed there with its stock tracked.">
            <select name="toLocationId" required className={HUB_CONTROL} defaultValue="">
              <option value="" disabled>
                Choose
              </option>
              {open.map((p) => (
                <option key={p.id} value={p.id}>
                  {`${p.code} · ${p.name}`}
                </option>
              ))}
            </select>
          </Field>
        </div>
        <div className={FIELD_ROW}>
          <Field label="Units">
            <input
              name="quantity"
              inputMode="numeric"
              required
              autoComplete="off"
              className={HUB_CONTROL}
            />
          </Field>
          <Field label="Reference (optional)" hint="Your delivery challan or the vehicle number.">
            <input
              name="reference"
              maxLength={REFERENCE_MAX}
              autoComplete="off"
              className={HUB_CONTROL}
            />
          </Field>
        </div>
        <Field label="Note (optional)">
          <textarea
            name="note"
            maxLength={NOTE_MAX}
            rows={2}
            className={cn(HUB_CONTROL, 'min-h-16')}
          />
        </Field>
        <Muted>
          The units leave this address’s stock now and reach the other’s only when you record that
          they arrived. Within one state only: between states GST needs a tax invoice.
        </Muted>
        <div>
          <button type="submit" className={hubCta('brand')}>
            Send the units
          </button>
        </div>
      </form>
    </Panel>
  );
}

/** What an owner can do with a transfer on the way: receive it, or cancel it. */
function OnTheWayActions({ row }: { row: TransferRow }) {
  const t = row.transfer;
  return (
    <td className={TABLE.td}>
      <details>
        <summary className={cn(SUMMARY_CTA, 'whitespace-nowrap')}>Receive</summary>
        <form action={receiveTransfer} className={CELL_FORM}>
          <Key />
          <input type="hidden" name="transferId" value={t.id} />
          <input type="hidden" name="sent" value={String(t.quantity)} />
          <Field
            label="Arrived whole"
            hint={`Of the ${count(t.quantity)} sent; these go on stock.`}
          >
            <input
              name="received"
              inputMode="numeric"
              required
              defaultValue={String(t.quantity)}
              className={HUB_CONTROL}
            />
          </Field>
          <Field label="Arrived damaged" hint="Never on stock. The rest is counted as missing.">
            <input name="damaged" inputMode="numeric" defaultValue="0" className={HUB_CONTROL} />
          </Field>
          <ReasonField
            label="What happened (needed if any are damaged or missing)"
            required={false}
          />
          <Muted>
            Record this before counting the stock here, so the units are not counted twice.
          </Muted>
          <button type="submit" className={cn(hubCta('brand', 'sm'), 'self-start')}>
            Record what arrived
          </button>
        </form>
      </details>
      <details className="mt-2">
        <summary className={cn(SUMMARY_CTA, 'whitespace-nowrap')}>Cancel</summary>
        <form action={cancelTransfer} className={CELL_FORM}>
          <Key />
          <input type="hidden" name="transferId" value={t.id} />
          <ReasonField label="Why" required />
          <Muted>The units go back on the stock of the address they left.</Muted>
          <button type="submit" className={cn(hubCta('outline', 'sm'), 'self-start')}>
            Cancel the transfer
          </button>
        </form>
      </details>
    </td>
  );
}

/** A received transfer booked in error, undone once within its days. */
function ReverseAction({ row, restores }: { row: TransferRow; restores: boolean }) {
  const t = row.transfer;
  if (!t.reversibleUntil) return <td className={TABLE.td} />;
  return (
    <td className={TABLE.td}>
      <details>
        <summary className={cn(SUMMARY_CTA, 'whitespace-nowrap')}>Reverse</summary>
        <form action={reverseTransfer} className={CELL_FORM}>
          <Key />
          <input type="hidden" name="transferId" value={t.id} />
          <ReasonField label="Why it was booked in error" required />
          <Muted>
            {`${reversalWords(t, row, restores)} Possible until ${day(t.reversibleUntil)}.`}
          </Muted>
          <button type="submit" className={cn(hubCta('outline', 'sm'), 'self-start')}>
            Reverse the transfer
          </button>
        </form>
      </details>
    </td>
  );
}

function What({ row }: { row: TransferRow }) {
  const t = row.transfer;
  return (
    <td className={cn(TABLE.td, 'min-w-56')}>
      <span className={CELL_MAIN}>{row.product}</span>
      <span className={CELL_SUB}>{`${row.from} → ${row.to}`}</span>
      {t.reference ? <span className={CELL_SUB}>{`Reference: ${t.reference}`}</span> : null}
      {t.note ? <span className={CELL_SUB}>{t.note}</span> : null}
    </td>
  );
}

function StateCell({ row }: { row: TransferRow }) {
  const t = row.transfer;
  const detail = t.receipt
    ? receiptLine(t.receipt)
    : t.cancelled
      ? `Cancelled ${moment(t.cancelled.at)}`
      : `Sent ${moment(t.dispatchedAt)}`;
  const why = t.reversed?.reason ?? t.cancelled?.reason ?? t.receipt?.reason ?? null;
  return (
    <td className={TABLE.td}>
      <Badge tone={t.overdue ? 'warning' : TONE[t.status]}>
        {t.overdue ? 'Overdue' : STATUS_WORDS[t.status]}
      </Badge>
      <span className={CELL_SUB}>{detail}</span>
      {t.reversed ? <span className={CELL_SUB}>{`Reversed ${moment(t.reversed.at)}`}</span> : null}
      {why ? <span className={CELL_SUB}>{why}</span> : null}
    </td>
  );
}

function Transfers({
  label,
  rows,
  owner,
  open,
  restores = false,
}: {
  label: string;
  rows: readonly TransferRow[];
  owner: boolean;
  open: boolean;
  /** B7: a reversal puts damaged and missing units back too. */
  restores?: boolean;
}) {
  return (
    <ListCard>
      <TableBox label={label}>
        <table className={TABLE.table}>
          <caption className={TABLE.caption}>{label}</caption>
          <thead>
            <tr>
              <th scope="col" className={TABLE.th}>
                Product, from and to
              </th>
              <th scope="col" className={cn(TABLE.th, 'text-right')}>
                Units sent
              </th>
              <th scope="col" className={TABLE.th}>
                State
              </th>
              {owner ? (
                <th scope="col" className={TABLE.th}>
                  Act
                </th>
              ) : null}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.transfer.id} id={row.transfer.id}>
                <What row={row} />
                <td className={cn(TABLE.td, TABLE.num)}>{count(row.transfer.quantity)}</td>
                <StateCell row={row} />
                {owner ? (
                  open ? (
                    <OnTheWayActions row={row} />
                  ) : (
                    <ReverseAction row={row} restores={restores} />
                  )
                ) : null}
              </tr>
            ))}
          </tbody>
        </table>
      </TableBox>
    </ListCard>
  );
}

export default async function TransfersPage({ searchParams }: { searchParams: Search }) {
  const params = await searchParams;
  const seller = await requireSeller('/transfers');
  const [view, places, listed] = await Promise.all([
    stockTransfers(seller),
    locations(seller),
    offers(seller),
  ]);
  const rows = transferRows(view.transfers, listed, places);
  const moving = rows.filter((r) => r.transfer.status === 'in_transit');
  const history = rows.filter((r) => r.transfer.status !== 'in_transit');
  const figures = view.totals;
  const owner = seller.isOwner;
  const from = sendable(listed, places);

  return (
    <Page>
      <HubHead
        title="Branch transfers"
        lede="Stock you move between your own pickup addresses. Units on the way are on neither address’s stock, so buyers cannot order them until you record that they arrived."
      />
      <Done text={noticeText(params.notice)} />
      <NotDone text={errorText(params.error)} />
      <Figures
        label="Your branch transfers"
        items={[
          { key: 'moving', label: 'On the way', value: count(figures.onTheWay) },
          { key: 'units', label: 'Units on the way', value: count(figures.units) },
          {
            key: 'overdue',
            label: 'Overdue',
            value: count(figures.overdue),
            note: `On the way over ${view.overdueDays} days`,
          },
          {
            key: 'discrepancies',
            label: 'Arrived short or damaged',
            value: count(figures.discrepancies),
          },
        ]}
      />

      {!view.enabled ? (
        <Surface>
          <p className="text-sm leading-relaxed text-ink">
            Branch transfers are not switched on for your business. They are for a business with two
            or more pickup addresses: ask seller support to switch them on. Transfers already on the
            way can still be received or cancelled.
          </p>
        </Surface>
      ) : null}

      {moving.length > 0 ? (
        <Transfers label="On the way" rows={moving} owner={owner} open />
      ) : (
        <EmptyState title="Nothing on the way">
          Units you send show here until you record that they arrived.
        </EmptyState>
      )}

      {owner && view.enabled ? (
        from.length > 0 ? (
          <SendForm from={from} places={places} />
        ) : (
          <Surface>
            <p className="text-sm leading-relaxed text-ink">
              To send stock, list the same product at two of your open addresses with its stock
              tracked, and have units free at the one it leaves from.
            </p>
          </Surface>
        )
      ) : null}

      {history.length > 0 ? (
        <Transfers
          label="History"
          rows={history}
          owner={owner}
          open={false}
          restores={view.reverseRestoresDiscrepancy}
        />
      ) : null}
    </Page>
  );
}
