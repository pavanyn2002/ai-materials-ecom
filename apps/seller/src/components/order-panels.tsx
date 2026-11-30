// An order's panels in Seller Hub (seller-hub.md §9 Q9), shared by the shop's orders and project
// orders: the step the seller can take now, the pick list, the money (Pricing's estimate until
// paid, then what Payments released, line by line) and the payouts. Forms post to the order's
// server actions; owners see them, members read (Q4). In the app's look (TF-UI-40): the step as
// the page's raised panel with the hub's 40 px controls, the pick list in a `TableBox`, the
// payout's statement as aligned lines (`data-slot="statement"`, each line's `data-kind`).
import {
  acceptOrder,
  cancelOrder,
  declineOrder,
  deliverOrder,
  dispatchOrder,
  invoiceOrder,
  readyForPickup,
  returnReceived,
  returnReplaced,
} from '../app/(hub)/order-actions';
import { day, moment, rupees } from '../lib/format';
import { HUB_SETTING_DEFAULTS } from '../lib/public-settings';
import { payoutText, releaseLines, releaseNotes } from '../lib/money';
import { UNIT_WORDS } from '../lib/offers';
import { acceptWindow, MAX_PROOF_PHOTOS, promiseBounds, type SellerOrder } from '../lib/orders';
import { LINE, LINES } from './desk';
import {
  CELL_SUB,
  CODE,
  Disclosure,
  FIELD,
  HINT,
  HUB_CONTROL,
  Muted,
  Panel,
  STEP_FORM,
  TABLE,
  TableBox,
  cn,
  hubCta,
} from './ds';
import { PhotoPicker } from './photo-picker';
import { ReceiverFields, VehicleFields } from './handover-panel';
import { DeliveryCodeField } from './delivery-code-field';

type Kind = 'shop' | 'project';
/** A line as both order kinds have it; a marketplace sample says so (samples.md §4). */
type Line = Omit<SellerOrder['lines'][number], 'sample' | 'returnable'> & { sample?: boolean };
type Release = SellerOrder['release'];
type Payout = SellerOrder['payouts'][number];

/** A form of one button with a line beside it. */
// i18n-ignore: class names
const INLINE_FORM = 'flex flex-wrap items-center gap-3';

/** A line that warns: the time to accept has run out. */
// i18n-ignore: class names
const LATE = 'text-danger-fg text-sm font-medium';

const unitOf = (unit: string, quantity: number) => {
  const word = (UNIT_WORDS as Record<string, string>)[unit] ?? unit;
  return quantity === 1 || word.endsWith('s') || word.includes(' ')
    ? word
    : word === 'box'
      ? 'boxes'
      : `${word}s`;
};

const Hidden = ({ kind, id }: { kind: Kind; id: string }) => (
  <>
    <input type="hidden" name="kind" value={kind} />
    <input type="hidden" name="orderId" value={id} />
  </>
);

/**
 * Dispatch's papers (gst-services.md G2): the e-way bill's number, or a vehicle to generate one
 * with. `required` is the API's own `ewayBillRequired` (above ₹50,000); at a store pickup
 * (trade-extras.md E4) the vehicle is the buyer's.
 */
function EwayFields({ required, buyers = false }: { required: boolean; buyers?: boolean }) {
  const hintId = buyers ? 'pickup-eway-hint' : 'eway-hint';
  return (
    <>
      <input type="hidden" name="ewayBillRequired" value={String(required)} />
      {required ? (
        <p className={HINT} id={hintId}>
          Above ₹50,000 the goods travel with an e-way bill. Have one from the GST portal? Enter its
          number. Leave it blank and give {buyers ? 'the buyer’s' : 'your'} vehicle number: we
          generate the e-way bill for you.
        </p>
      ) : null}
      <div className="grid w-full grid-cols-1 gap-3 sm:grid-cols-2">
        <label className={FIELD}>
          <span>E-way bill number (optional)</span>
          <input
            name="ewayBillNumber"
            inputMode="numeric"
            maxLength={14}
            aria-describedby={required ? hintId : undefined}
            className={HUB_CONTROL}
          />
        </label>
        <label className={FIELD}>
          <span>
            {buyers ? 'The buyer’s vehicle number' : 'Vehicle number'}
            {required ? ' (needed without an e-way bill number)' : ' (optional)'}
          </span>
          <input
            name="vehicleNumber"
            maxLength={13}
            autoCapitalize="characters"
            placeholder="KA01AB1234"
            className={HUB_CONTROL}
          />
        </label>
      </div>
    </>
  );
}

export interface StepsAllowed {
  accept: boolean;
  decline: boolean;
  cancel: boolean;
  invoice: boolean;
  dispatch: boolean;
  deliver: boolean;
  readyForPickup: boolean;
  returnReceived: boolean;
  returnReplaced: boolean;
}

/** Folded away until asked for: why the seller declines or cancels, and the button that does. */
function RefundStep({
  summary,
  action,
  kind,
  id,
  label,
  submit,
}: {
  summary: string;
  action: (form: FormData) => Promise<void>;
  kind: Kind;
  id: string;
  label: string;
  submit: string;
}) {
  return (
    <Disclosure summary={summary}>
      <form action={action} className={STEP_FORM}>
        <Hidden kind={kind} id={id} />
        <label className={cn(FIELD, 'w-full')}>
          <span>{label}</span>
          <input name="reason" minLength={3} maxLength={500} required className={HUB_CONTROL} />
        </label>
        <button type="submit" className={hubCta('danger')}>
          {submit}
        </button>
      </form>
    </Disclosure>
  );
}

/** Accepting: the time left, the day promised or how the goods leave, then the button. */
function AcceptStep({
  kind,
  id,
  ownDelivery,
  storePickup,
  acceptBy,
  now,
}: {
  kind: Kind;
  id: string;
  ownDelivery: boolean;
  storePickup: boolean;
  acceptBy: string | null;
  now: Date;
}) {
  const window = acceptWindow(acceptBy, now);
  const bounds = promiseBounds(now);
  return (
    <form action={acceptOrder} className={STEP_FORM}>
      <Hidden kind={kind} id={id} />
      {window ? <p className={window.state === 'open' ? HINT : LATE}>{window.text}.</p> : null}
      {ownDelivery ? (
        <label className={FIELD}>
          <span>The day you will deliver</span>
          <input
            type="date"
            name="promisedDate"
            min={bounds.min}
            max={bounds.max}
            required
            className={HUB_CONTROL}
          />
        </label>
      ) : storePickup ? (
        <p className={HINT}>
          <input type="hidden" name="storePickup" value="true" />
          The buyer collects it from your store: no carrier, no freight. Mark it ready once packed.
        </p>
      ) : (
        <p className={HINT}>
          Our carrier collects from your pickup address; the pickup is booked when you accept.
        </p>
      )}
      <button type="submit" className={hubCta('brand')}>
        {ownDelivery ? 'Accept and promise this date' : 'Accept the order'}
      </button>
    </form>
  );
}

/**
 * The step the seller can take now, as forms; nothing when there is none.
 */
export function OrderSteps({
  kind,
  id,
  allowed,
  ownDelivery,
  storePickup = false,
  acceptBy,
  ewayBillRequired,
  now,
}: {
  kind: Kind;
  id: string;
  allowed: StepsAllowed;
  ownDelivery: boolean;
  /** The buyer collects it at the seller's counter (trade-extras.md E4). */
  storePickup?: boolean;
  acceptBy: string | null;
  ewayBillRequired: boolean;
  now: Date;
}) {
  const any = Object.values(allowed).some(Boolean);
  if (!any) return null;
  return (
    <Panel id="next" title="Your next step" tone="raised">
      {allowed.accept ? (
        <AcceptStep
          kind={kind}
          id={id}
          ownDelivery={ownDelivery}
          storePickup={storePickup}
          acceptBy={acceptBy}
          now={now}
        />
      ) : null}
      {allowed.invoice ? (
        <form action={invoiceOrder} className={INLINE_FORM}>
          <Hidden kind={kind} id={id} />
          <button type="submit" className={hubCta('brand')}>
            Issue the tax invoice
          </button>
          <span className={HINT}>Issued in your name for the buyer, before dispatch.</span>
        </form>
      ) : null}
      {allowed.dispatch ? (
        <form action={dispatchOrder} className={STEP_FORM}>
          <Hidden kind={kind} id={id} />
          <EwayFields required={ewayBillRequired && ownDelivery} />
          {kind === 'shop' && ownDelivery ? <VehicleFields /> : null}
          <button type="submit" className={hubCta('brand')}>
            Mark as dispatched
          </button>
        </form>
      ) : null}
      {allowed.readyForPickup ? (
        <form action={readyForPickup} className={ewayBillRequired ? STEP_FORM : INLINE_FORM}>
          <Hidden kind={kind} id={id} />
          {ewayBillRequired ? <EwayFields required buyers /> : null}
          <button type="submit" className={hubCta('brand')}>
            Ready for pickup
          </button>
          <span className={HINT}>
            Once packed: we issue the tax invoice and send the buyer a pickup code.
          </span>
        </form>
      ) : null}
      {allowed.deliver || allowed.returnReplaced ? (
        <form action={allowed.deliver ? deliverOrder : returnReplaced} className={STEP_FORM}>
          <Hidden kind={kind} id={id} />
          <PhotoPicker
            label={`Photos of the goods at the site (1 to ${MAX_PROOF_PHOTOS})`}
            max={MAX_PROOF_PHOTOS}
          />
          <label className={cn(FIELD, 'w-full sm:max-w-md')}>
            <span>Who received them</span>
            <input name="receivedBy" maxLength={100} required className={HUB_CONTROL} />
          </label>
          {kind === 'shop' && allowed.deliver ? (
            <>
              <ReceiverFields />
              <DeliveryCodeField />
            </>
          ) : null}
          <button type="submit" className={hubCta('brand')}>
            {allowed.deliver ? 'Mark as delivered' : 'Mark the replacement as delivered'}
          </button>
        </form>
      ) : null}
      {allowed.returnReceived ? (
        <form action={returnReceived} className={INLINE_FORM}>
          <Hidden kind={kind} id={id} />
          <button type="submit" className={hubCta('brand')}>
            The goods are back with us
          </button>
          <span className={HINT}>The buyer’s refund goes ahead once you confirm.</span>
        </form>
      ) : null}
      {allowed.decline ? (
        <RefundStep
          summary="Decline the order"
          action={declineOrder}
          kind={kind}
          id={id}
          label="Why you cannot supply it"
          submit="Decline and refund the buyer"
        />
      ) : null}
      {allowed.cancel ? (
        <RefundStep
          summary="Cancel before it leaves"
          action={cancelOrder}
          kind={kind}
          id={id}
          label="Why you are cancelling"
          submit="Cancel and refund the buyer"
        />
      ) : null}
    </Panel>
  );
}

/** What to pick and pack: the lines without prices, with the platform's SKU. */
export function PickList({ lines }: { lines: readonly Line[] }) {
  return (
    <TableBox label="Pick list">
      <table className={TABLE.table}>
        <caption className={TABLE.caption}>Pick list</caption>
        <thead>
          <tr>
            <th scope="col" className={TABLE.th}>
              Item
            </th>
            <th scope="col" className={TABLE.th}>
              SKU
            </th>
            <th scope="col" className={cn(TABLE.th, 'text-right')}>
              Quantity
            </th>
            <th scope="col" className={cn(TABLE.th, 'text-right')}>
              With GST
            </th>
          </tr>
        </thead>
        <tbody>
          {lines.map((l) => (
            <tr key={l.lineNo}>
              <td className={TABLE.td}>
                <span className="block font-medium">{l.description}</span>
                <span className={CELL_SUB}>
                  {l.sample ? 'Sample, one piece · ' : ''}HSN {l.hsn}
                </span>
              </td>
              <td className={TABLE.td}>
                <code className={CODE}>{l.sku}</code>
              </td>
              <td className={cn(TABLE.td, TABLE.num)}>
                {l.quantity} {unitOf(l.unit, l.quantity)}
              </td>
              <td className={cn(TABLE.td, TABLE.num)}>{rupees(l.totalPaise)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </TableBox>
  );
}

/** The release line by line: what the goods brought, each deduction, and what reaches the bank. */
function Statement({ lines }: { lines: ReturnType<typeof releaseLines> }) {
  return (
    <dl data-slot="statement" className="flex flex-col text-sm">
      {lines.map((line) => (
        <div
          key={line.label}
          data-kind={line.kind}
          className={cn(
            'flex items-baseline justify-between gap-4 py-2',
            line.kind === 'net' ? 'border-t-2 border-ink font-semibold' : 'border-b border-border',
          )}
        >
          <dt className="min-w-0 text-ink">{line.label}</dt>
          <dd className="text-right whitespace-nowrap text-ink tabular-nums">
            {rupees(line.amountPaise)}
          </dd>
        </div>
      ))}
    </dl>
  );
}

/** The money: the release line by line, its state, the date it is due, and the payouts. */
export function OrderMoney({
  release,
  releaseState,
  goodsPaise,
  releaseAt,
  payouts,
  releaseDays = HUB_SETTING_DEFAULTS.releaseDays,
  tdsSection = null,
}: {
  release: Release;
  releaseState: SellerOrder['releaseState'];
  goodsPaise: string;
  releaseAt: string | null;
  payouts: readonly Payout[];
  /** `commerce.release.after_delivery_days` in force (configuration.md C7). */
  releaseDays?: number;
  /** `tax.tds.ecommerce.section_label` in force (TC-02), or null when unreadable. */
  tdsSection?: string | null;
}) {
  if (!release) {
    return (
      <Muted>
        Your payout breakdown shows once the goods are delivered: you are paid {releaseDays} days
        later, when the buyer’s return window ends.
      </Muted>
    );
  }
  return (
    <>
      <Muted>
        {releaseState === 'released'
          ? 'Paid. These are the figures we released.'
          : `Expected${releaseAt ? ` on ${day(releaseAt)}` : ''}; a return before then changes it.`}
      </Muted>
      <Statement lines={releaseLines(release, goodsPaise, tdsSection)} />
      {releaseNotes(release, tdsSection).map((note) => (
        <Muted key={note}>{note}</Muted>
      ))}
      {payouts.length > 0 ? (
        <ul className={LINES} aria-label="Payouts">
          {payouts.map((p) => (
            <li key={p.id} className={LINE}>
              {rupees(p.amountPaise)}: {payoutText(p.status)}
              {p.settledAt ? ` on ${moment(p.settledAt)}` : ''}
            </li>
          ))}
        </ul>
      ) : null}
    </>
  );
}
