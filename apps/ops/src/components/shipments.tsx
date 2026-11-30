// Shipments' parts (docs/design/logistics.md §3, §4; ops-logistics-finance.md, FS-04): the
// queue's table, and the dialogs that create a shipment for a reference, book one (with the
// seller's own e-way bill above ₹50,000) and cancel one before pickup. Each form posts to the action
// the page passes in. Server components.
import Link from 'next/link';
import { calendarDay } from '../lib/orders';
import { rupees } from '../lib/money';
import { SHIPMENT_STATUS } from '../lib/marketplace';
import {
  kilograms,
  needsEwayBill,
  REFERENCE_KIND,
  shipmentHref,
  type ShipmentRow,
} from '../lib/logistics';
import { CODE, HINT, ROW_LINK, cn } from './ds';
import { Badge, Button, EmptyState, Input, Select, TableScroll, TextArea } from './kit';
import { DIALOG_FORM, DialogActions, RouteDialog } from './route-dialog';

type Action = (form: FormData) => void | Promise<void>;

export const CREATE_DIALOG = 'create';
export const BOOK_DIALOG = 'book';
export const CANCEL_DIALOG = 'cancel';

const KIND_OPTIONS = Object.entries(REFERENCE_KIND).map(([value, label]) => ({ value, label }));

export function ShipmentsTable({
  shipments,
  filtered,
}: {
  shipments: readonly ShipmentRow[];
  filtered: boolean;
}) {
  if (shipments.length === 0) {
    return (
      <EmptyState
        title={filtered ? 'None match' : 'No shipments yet'}
        body={
          filtered
            ? 'No shipment matches the filter. Clear it to see them all.'
            : 'A shipment appears when a seller accepts an order the platform delivers, or when Ops create one.'
        }
      />
    );
  }
  return (
    <TableScroll label={`Shipments: ${shipments.length}`}>
      <table>
        <caption>Shipments: {shipments.length}</caption>
        <thead>
          <tr>
            <th scope="col">Shipment</th>
            <th scope="col">For</th>
            <th scope="col">PIN codes</th>
            <th scope="col">Pickup and promise</th>
            <th scope="col" data-align="end">
              Freight
            </th>
          </tr>
        </thead>
        <tbody>
          {shipments.map((s) => {
            const status = SHIPMENT_STATUS[s.status];
            return (
              <tr key={s.id} data-slot="shipment">
                <td>
                  <Link href={shipmentHref(s.id)} className={ROW_LINK}>
                    <code className={CODE}>{s.id}</code>
                  </Link>
                  <p className="mt-1">
                    <Badge tone={status.tone}>{status.label}</Badge>
                  </p>
                  {s.awb ? <p className={cn(HINT, 'mt-1')}>AWB {s.awb}</p> : null}
                </td>
                <td>
                  {REFERENCE_KIND[s.referenceKind]}
                  <p className={cn(HINT, 'mt-1')}>
                    <code className={CODE}>{s.referenceId}</code>
                  </p>
                </td>
                <td>
                  {s.pickupPincode} to {s.deliveryPincode}
                  <p className={cn(HINT, 'mt-1')}>{kilograms(s.chargeableWeightGrams)} billed</p>
                </td>
                <td>
                  Pickup {calendarDay(s.pickupDate)}
                  <p className={cn(HINT, 'mt-1')}>Promised {calendarDay(s.promisedDate)}</p>
                </td>
                <td data-align="end">{rupees(s.freight.totalPaise)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </TableScroll>
  );
}

function AddressFields({ prefix, legend }: { prefix: 'pickup' | 'delivery'; legend: string }) {
  const n = (name: string) => `${prefix}.${name}`;
  return (
    <fieldset className="grid grid-cols-1 gap-3 border-t border-border pt-3 sm:grid-cols-2">
      <legend className="text-sm font-semibold text-ink">{legend}</legend>
      <Input label={`${legend}: name`} name={n('name')} required maxLength={120} />
      <Input label={`${legend}: line 1`} name={n('line1')} required minLength={3} maxLength={200} />
      <Input label={`${legend}: line 2`} name={n('line2')} maxLength={200} />
      <Input label={`${legend}: city`} name={n('city')} required minLength={2} maxLength={100} />
      <Input
        label={`${legend}: state code`}
        name={n('state')}
        required
        pattern="[A-Za-z]{2}"
        maxLength={2}
        hint="Two letters, as KA."
      />
      <Input
        label={`${legend}: PIN code`}
        name={n('pincode')}
        required
        inputMode="numeric"
        pattern="[1-9][0-9]{5}"
        maxLength={6}
      />
      <Input label={`${legend}: contact`} name={n('contactName')} required maxLength={120} />
      <Input
        label={`${legend}: contact’s mobile`}
        name={n('contactPhone')}
        required
        inputMode="tel"
        hint="Ten digits."
      />
      {prefix === 'delivery' ? (
        <>
          <Input label="Delivery: floor" name="delivery.floor" maxLength={100} />
          <Input label="Delivery: note for the carrier" name="delivery.note" maxLength={500} />
        </>
      ) : null}
    </fieldset>
  );
}

/**
 * §4 create: a quoted shipment for a reference, its freight and promise fixed by the carrier's
 * quote now. Nothing is booked with the carrier until it is booked.
 */
export function CreateDialog({ action, closeHref }: { action: Action; closeHref: string }) {
  return (
    <RouteDialog
      dialog={CREATE_DIALOG}
      size="lg"
      title="New shipment"
      description="The carrier quotes the freight and the promised day now, and they stay as quoted. Nothing is booked until you book it. A second shipment for the same live reference returns the first."
      closeHref={closeHref}
    >
      <form action={action} className={DIALOG_FORM}>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Select label="For" name="referenceKind" options={KIND_OPTIONS} required />
          <Input
            label="Its ID"
            name="referenceId"
            required
            maxLength={40}
            hint="The order’s ID, as mto_…"
          />
          <Input label="Seller’s business ID" name="sellerOrgId" required maxLength={40} />
          <Input
            label="Seller’s lead days"
            name="leadDays"
            inputMode="numeric"
            pattern="[0-9]{1,2}"
            hint="Working days to have the goods ready; leave empty for the default."
          />
        </div>
        <AddressFields prefix="pickup" legend="Pickup" />
        <AddressFields prefix="delivery" legend="Delivery" />
        <TextArea
          label="Items"
          name="items"
          required
          rows={3}
          hint="One per line: the variant’s ID and the quantity, as var_… 4."
        />
        <Input
          label="Consignment value (₹)"
          name="declaredValue"
          required
          inputMode="decimal"
          hint="The goods’ taxable value plus GST. Above ₹50,000 booking needs an e-way bill."
        />
        <DialogActions closeHref={closeHref}>
          <Button type="submit">Quote the shipment</Button>
        </DialogActions>
      </form>
    </RouteDialog>
  );
}

/** §3 book: the pickup is booked with the carrier; above ₹50,000 with the seller's e-way bill. */
export function BookDialog({
  shipment,
  action,
  closeHref,
}: {
  shipment: Pick<ShipmentRow, 'id' | 'declaredValuePaise' | 'pickupDate'>;
  action: Action;
  closeHref: string;
}) {
  const required = needsEwayBill(shipment.declaredValuePaise);
  return (
    <RouteDialog
      dialog={BOOK_DIALOG}
      title="Book the pickup"
      description={`The carrier is asked to collect on ${calendarDay(shipment.pickupDate)}, or the next working day if that has passed. The seller and Commerce are told.`}
      closeHref={closeHref}
    >
      <form action={action} className={DIALOG_FORM}>
        <input type="hidden" name="shipmentId" value={shipment.id} />
        <Input
          label="Seller’s e-way bill number"
          name="ewayBillNumber"
          inputMode="numeric"
          pattern="[0-9]{12}"
          maxLength={12}
          required={required}
          hint={
            required
              ? `The consignment is ${rupees(shipment.declaredValuePaise)}, above ₹50,000: give the seller’s twelve-digit e-way bill.`
              : 'Not needed at or below ₹50,000.'
          }
        />
        <DialogActions closeHref={closeHref}>
          <Button type="submit">Book the pickup</Button>
        </DialogActions>
      </form>
    </RouteDialog>
  );
}

/** §3 cancel: before pickup only; a booked one's carrier booking (and e-way bill) goes first. */
export function CancelDialog({
  shipment,
  action,
  closeHref,
}: {
  shipment: Pick<ShipmentRow, 'id' | 'status'>;
  action: Action;
  closeHref: string;
}) {
  return (
    <RouteDialog
      dialog={CANCEL_DIALOG}
      title="Cancel this shipment"
      description={
        shipment.status === 'booked'
          ? 'The carrier’s booking and any e-way bill it generated are cancelled first, then the shipment. This cannot be undone: a new shipment is quoted afresh.'
          : 'The quote is dropped. This cannot be undone: a new shipment is quoted afresh.'
      }
      closeHref={closeHref}
    >
      <form action={action} className={DIALOG_FORM}>
        <input type="hidden" name="shipmentId" value={shipment.id} />
        <TextArea label="Reason" name="reason" required minLength={3} maxLength={500} />
        <DialogActions closeHref={closeHref} cancelLabel="Keep the shipment">
          <Button type="submit" variant="danger">
            Cancel the shipment
          </Button>
        </DialogActions>
      </form>
    </RouteDialog>
  );
}
