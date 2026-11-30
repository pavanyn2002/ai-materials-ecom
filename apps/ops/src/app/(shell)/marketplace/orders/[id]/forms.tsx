// The seller's steps Ops may take on a marketplace order now (lib/marketplace
// `marketplaceActions`), each with labelled fields and its own anchor, and Ops' working notes
// (marketplace-operations.md §2, M5): never shown to the customer or the seller.
// In the admin's look (TF-UI-40): each step a record step under a hairline, fields and
// buttons of the kit.
import type { ReactNode } from 'react';
import { HINT, RecordStep, STEP_FORM, cn } from '../../../../../components/ds';
import { Button, Card, Input, TextArea } from '../../../../../components/kit';
import { Person } from '../../../../../components/person';
import {
  marketplaceActions,
  type MarketplaceAction,
  type OrderNote,
  type SellerOrder,
} from '../../../../../lib/marketplace';
import { moment, promiseWindow } from '../../../../../lib/orders';
import type { Names } from '../../../../../lib/people';
import {
  acceptOrder,
  addNote,
  cancelOrder,
  confirmPickupForSeller,
  declineOrder,
  renewPickupCode,
} from './actions';

/** Steps one under the other, a hairline between them. */
// i18n-ignore: class names
const STEPS = 'flex flex-col gap-5 [&>*+*]:border-t [&>*+*]:border-border [&>*+*]:pt-5';

function Reason({ label }: { label: string }) {
  return (
    <TextArea
      label={label}
      name="reason"
      required
      minLength={3}
      maxLength={500}
      rows={2}
      fieldClassName="w-full"
    />
  );
}

const Hidden = ({ order }: { order: SellerOrder }) => (
  <input type="hidden" name="orderId" value={order.id} />
);

/**
 * The driver's pickup code (pickup-otp.md Q2): a code the seller reads out on the phone, or a new
 * one for the driver. Only for staff who manage logistics; core-api checks it as well.
 */
export function PickupCodeForms({
  orderId,
  shipmentId,
  canEnter,
  canRenew,
}: {
  orderId: string;
  shipmentId: string;
  canEnter: boolean;
  canRenew: boolean;
}) {
  if (!canEnter && !canRenew) return null;
  const hidden = (
    <>
      <input type="hidden" name="orderId" value={orderId} />
      <input type="hidden" name="shipmentId" value={shipmentId} />
    </>
  );
  return (
    <div className="border-t border-border pt-4">
      <RecordStep
        id="pickup-code"
        title="Pickup code"
        hint="The seller hands the goods over against the driver’s code. Enter it here when the seller reads it out on the phone."
      >
        {canEnter && (
          <form action={confirmPickupForSeller} className={STEP_FORM}>
            {hidden}
            <Input
              label="The driver’s pickup code"
              name="code"
              inputMode="numeric"
              autoComplete="off"
              maxLength={7}
              required
            />
            <Button type="submit">Confirm the pickup</Button>
          </form>
        )}
        {canRenew && (
          <form action={renewPickupCode} className={STEP_FORM}>
            {hidden}
            <Button type="submit" variant="secondary">
              Send the driver a new code
            </Button>
          </form>
        )}
      </RecordStep>
    </div>
  );
}

const FORMS: Record<MarketplaceAction, (order: SellerOrder) => ReactNode> = {
  accept: (order) => {
    const own = order.deliveryMode === 'seller';
    const pickup = order.deliveryMode === 'pickup';
    const bounds = promiseWindow();
    return (
      <RecordStep
        id="accept"
        title="Accept for the seller"
        hint={
          own
            ? 'The seller delivers this itself and promises a date.'
            : pickup
              ? 'The buyer collects this at the seller’s location: no carrier is booked. Leave the date empty for the one worked out from the offer’s lead days, or enter the day the seller promises.'
              : 'Books the pickup with the carrier; the promise comes from the booking. Above the e-way bill threshold the tax invoice is issued first.'
        }
      >
        <form action={acceptOrder} className={STEP_FORM}>
          <Hidden order={order} />
          <input type="hidden" name="deliveryMode" value={order.deliveryMode} />
          {(own || pickup) && (
            <Input
              label={pickup ? 'Ready for pickup by' : 'Promised delivery date'}
              name="promisedDate"
              type="date"
              required={own}
              min={bounds.min}
              max={bounds.max}
            />
          )}
          <Button type="submit">Accept order</Button>
        </form>
      </RecordStep>
    );
  },
  decline: (order) => (
    <RecordStep
      id="decline"
      title="Decline for the seller"
      hint="Out of stock or cannot deliver: the customer is refunded in full."
    >
      <form action={declineOrder} className={STEP_FORM}>
        <Hidden order={order} />
        <Reason label="Why the seller declines" />
        <Button type="submit" variant="secondary">
          Decline order
        </Button>
      </form>
    </RecordStep>
  ),
  cancel: (order) => (
    <RecordStep
      id="cancel"
      title="Cancel the order"
      hint={
        order.status === 'confirmed' && order.shipmentId
          ? 'The carrier’s pickup is cancelled first; once it has left the seller this is refused. The customer is refunded.'
          : order.status === 'dispatched' && order.deliveryMode === 'pickup'
            ? 'The buyer never collected it: the stock goes back to the seller and the customer is refunded.'
            : 'The customer is refunded what the hold holds.'
      }
    >
      <form action={cancelOrder} className={STEP_FORM}>
        <Hidden order={order} />
        <Reason label="Why Ops cancel" />
        <Button type="submit" variant="danger">
          Cancel order
        </Button>
      </form>
    </RecordStep>
  ),
};

export function ActionsCard({ order, canManage }: { order: SellerOrder; canManage: boolean }) {
  const actions = marketplaceActions(order);
  if (actions.length === 0) return null;
  return (
    <Card
      title="Seller’s steps"
      description="Taken by Ops on the seller’s behalf; each is recorded with your name."
    >
      {canManage ? (
        <div className={STEPS}>
          {actions.map((a) => (
            <div key={a}>{FORMS[a](order)}</div>
          ))}
        </div>
      ) : (
        <p className={HINT}>Your role can see this order but not act on it.</p>
      )}
    </Card>
  );
}

export function NotesCard({
  orderId,
  notes,
  canManage,
  names,
}: {
  orderId: string;
  /** Newest first, as core-api sends them; null when they did not load. */
  notes: OrderNote[] | null;
  canManage: boolean;
  /** Each note's author by name. */
  names: Names;
}) {
  return (
    <Card
      id="notes"
      className="scroll-mt-6"
      title="Ops’ notes"
      description="Working notes, newest first. Never shown to the customer or the seller."
    >
      {notes === null ? (
        <p className={HINT}>The notes did not load; refresh in a moment.</p>
      ) : notes.length === 0 ? (
        <p className={HINT}>No notes yet.</p>
      ) : (
        <ul className="flex flex-col gap-3 text-sm">
          {notes.map((n) => (
            <li key={n.id} className="flex flex-col gap-1">
              <span className={cn(HINT, 'break-words')}>
                {moment(n.createdAt)} · <Person id={n.createdBy} names={names} />
              </span>
              <span className="text-ink">{n.note}</span>
            </li>
          ))}
        </ul>
      )}
      {canManage && (
        <form action={addNote} className={cn(STEP_FORM, 'border-t border-border pt-4')}>
          <input type="hidden" name="orderId" value={orderId} />
          <TextArea
            label="Add a note (who you called, what was agreed)"
            name="note"
            required
            minLength={3}
            maxLength={1000}
            rows={3}
            fieldClassName="w-full"
          />
          <Button type="submit" variant="secondary">
            Add note
          </Button>
        </form>
      )}
    </Card>
  );
}
