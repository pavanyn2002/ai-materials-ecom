// Vehicles, store pickup and proof of handover on Seller Hub's order (docs/design/handover.md;
// plan TD-19): the fields a dispatch or a part takes for the vehicle sent, the receiver and a
// signature on a delivery, the collector at the counter, and a panel with the vehicle check of
// what is left to send, the buyer's pickup booking, every recorded handover and a pickup that did
// not happen. core-api decides; this only shows and sends.
import { reportPickupFailed } from '../app/(hub)/pickup-actions';
import {
  bookingFacts,
  FAILURE_OPTIONS,
  handoverLine,
  ID_OPTIONS,
  RECEIVER_OPTIONS,
  VEHICLE_OPTIONS,
  vehicleCheckLine,
  type Booking,
  type Handover,
  type VehicleCheck,
} from '../lib/handover';
import { LINE, LINES } from './desk';
import { Facts, FIELD, HINT, HUB_CONTROL, Panel, STEP_FORM, SUB_TITLE, cn, hubCta } from './ds';
import { PhotoPicker } from './photo-picker';

/** V8: the vehicle sent, and that the seller looked at what the check asks. */
export function VehicleFields() {
  return (
    <div className="flex w-full flex-wrap items-end gap-3">
      <label className={cn(FIELD, 'w-full sm:w-56')}>
        <span>The vehicle you send</span>
        <select name="vehicleClass" defaultValue="" className={HUB_CONTROL}>
          <option value="">Not saying</option>
          {VEHICLE_OPTIONS.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      </label>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" name="vehicleConfirmed" />
        <span>I checked this vehicle carries the load and reaches the site</span>
      </label>
    </div>
  );
}

/** H3: who received the goods at the site, and their signature as a photo. */
export function ReceiverFields() {
  return (
    <>
      <label className={cn(FIELD, 'w-full sm:max-w-xs')}>
        <span>They are</span>
        <select name="receiverRole" defaultValue="site_staff" className={HUB_CONTROL}>
          {RECEIVER_OPTIONS.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      </label>
      <PhotoPicker
        label="Their signature (a photo of it; needed when the buyer asks)"
        max={1}
        name="signatureId"
      />
    </>
  );
}

/** P3, P4: who collects at the counter, and only the last four of the document they show. */
export function CollectorFields() {
  return (
    <div className="flex w-full flex-wrap items-end gap-3">
      <label className={cn(FIELD, 'w-full sm:w-56')}>
        <span>Who collects</span>
        <input name="collectorName" maxLength={120} className={HUB_CONTROL} />
      </label>
      <label className={cn(FIELD, 'w-full sm:w-48')}>
        <span>The document they show</span>
        <select name="idKind" defaultValue="" className={HUB_CONTROL}>
          <option value="">None asked</option>
          {ID_OPTIONS.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      </label>
      <label className={cn(FIELD, 'w-full sm:w-40')}>
        <span>Its last four letters or digits</span>
        <input
          name="idLast4"
          maxLength={4}
          pattern="[A-Za-z0-9]{4}"
          autoComplete="off"
          className={HUB_CONTROL}
        />
      </label>
      <span className={HINT}>Never the whole number: we keep only these four.</span>
    </div>
  );
}

export function HandoverPanel({
  orderId,
  check,
  booking,
  handovers,
  canReportPickup,
  canCheckVehicle = false,
}: {
  orderId: string;
  /** What is left to send, against the site; null when not checked. */
  check: VehicleCheck | null;
  booking: Booking | null;
  handovers: readonly Handover[];
  /** A store pickup ready at the counter: a pickup that did not happen may be reported. */
  canReportPickup: boolean;
  /** The order has yet to leave: its load may be checked against a vehicle, when asked. */
  canCheckVehicle?: boolean;
}) {
  if (!check && !booking && handovers.length === 0 && !canReportPickup && !canCheckVehicle) {
    return null;
  }
  const line = check ? vehicleCheckLine(check) : null;
  return (
    <Panel id="handover" title="Vehicle and handover">
      {line ? (
        <div>
          <h3 className={SUB_TITLE}>Vehicle</h3>
          <p className={cn('text-sm', line.tone === 'problem' ? 'text-danger' : 'text-ink')}>
            {line.text}
          </p>
        </div>
      ) : null}
      {canCheckVehicle ? (
        <form method="get" action="#handover" className="flex flex-wrap items-end gap-3">
          <input type="hidden" name="vehicleCheck" value="1" />
          <label className={cn(FIELD, 'w-full sm:w-56')}>
            <span>Check the load against</span>
            <select name="vehicleClass" defaultValue="" className={HUB_CONTROL}>
              <option value="">Any vehicle</option>
              {VEHICLE_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </label>
          <button type="submit" className={hubCta('outline')}>
            Check the vehicle
          </button>
        </form>
      ) : null}
      {booking ? (
        <div>
          <h3 className={SUB_TITLE}>The buyer’s pickup booking</h3>
          <Facts items={bookingFacts(booking)} className="xl:grid-cols-1" />
        </div>
      ) : null}
      {handovers.length > 0 ? (
        <div>
          <h3 className={SUB_TITLE}>Handovers</h3>
          <ul className={LINES}>
            {handovers.map((h) => (
              <li key={h.id} className={LINE}>
                {handoverLine(h)}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {canReportPickup ? (
        <form action={reportPickupFailed} className={STEP_FORM}>
          <input type="hidden" name="orderId" value={orderId} />
          <label className={cn(FIELD, 'w-full sm:max-w-md')}>
            <span>The pickup did not happen</span>
            <select name="outcome" defaultValue="collector_absent" className={HUB_CONTROL}>
              {FAILURE_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </label>
          <label className={cn(FIELD, 'w-full sm:max-w-md')}>
            <span>What happened</span>
            <input name="note" minLength={3} maxLength={500} required className={HUB_CONTROL} />
          </label>
          <button type="submit" className={hubCta('outline')}>
            Tell our team
          </button>
        </form>
      ) : null}
    </Panel>
  );
}
