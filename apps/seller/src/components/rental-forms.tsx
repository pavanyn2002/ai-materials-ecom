// An owner's machine for hire in Seller Hub (equipment-rental.md §2, §4; TX-06 screens): the
// machine's form (new or edited: its kind, name, units, rates by the hour, day or month, deposit,
// operator, pickup or delivery and the vehicle it needs), a booking's facts, and the handover and
// return forms with their proof photos. Server components but the photo picker; core-api decides.
import {
  CHECK,
  CHECK_BOX,
  Facts,
  Field,
  FIELD_ROW,
  FIELDSET,
  FORM,
  HUB_CONTROL,
  LEGEND,
  hubCta,
} from './ds';
import { PhotoPicker } from './photo-picker';
import { moment, rupees, rupeesField } from '../lib/format';
import {
  billedText,
  CONDITIONS,
  KINDS,
  kindLabel,
  LIMITS,
  VEHICLES,
  type Booking,
  type Machine,
  type RentalRecord,
} from '../lib/rentals';

type Action = (form: FormData) => Promise<void>;

/** A rate field in rupees, empty for none. */
function RupeeField({
  name,
  label,
  value,
  hint,
}: {
  name: string;
  label: string;
  value?: string | null | undefined;
  hint?: string;
}) {
  return (
    <Field label={label} hint={hint}>
      <input
        name={name}
        inputMode="decimal"
        defaultValue={rupeesField(value)}
        className={HUB_CONTROL}
      />
    </Field>
  );
}

function Tick({ name, label, on }: { name: string; label: string; on: boolean }) {
  return (
    <label className={CHECK}>
      <input type="checkbox" name={name} defaultChecked={on} className={CHECK_BOX} />
      <span>{label}</span>
    </label>
  );
}

/** A machine's form: blank for a new one, filled for an edit (sent with the version read). */
export function MachineForm({
  action,
  machine,
  submit,
}: {
  action: Action;
  machine?: Machine;
  submit: string;
}) {
  const kinds =
    machine && !KINDS.some((k) => k.code === machine.kind)
      ? [...KINDS, { code: machine.kind, label: kindLabel(machine.kind) }]
      : KINDS;
  return (
    <form action={action} className={FORM} data-slot="machine-form">
      {machine ? (
        <>
          <input type="hidden" name="machineId" value={machine.id} />
          <input type="hidden" name="version" value={machine.version} />
        </>
      ) : null}
      <div className={FIELD_ROW}>
        <Field label="Kind of machine">
          <select
            name="kind"
            required
            defaultValue={machine?.kind ?? 'excavator'}
            className={HUB_CONTROL}
          >
            {kinds.map((k) => (
              <option key={k.code} value={k.code}>
                {k.label}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Name renters see">
          <input
            name="title"
            required
            maxLength={LIMITS.title}
            defaultValue={machine?.title ?? ''}
            placeholder="JCB 3DX backhoe loader"
            className={HUB_CONTROL}
          />
        </Field>
        <Field label="Units you have" hint="How many of this machine you hire out.">
          <input
            name="units"
            type="number"
            required
            min={1}
            max={LIMITS.units}
            defaultValue={machine?.units ?? 1}
            className={HUB_CONTROL}
          />
        </Field>
      </div>
      <div className={FIELD_ROW}>
        <Field label="Make and model (optional)">
          <input
            name="makeModel"
            maxLength={LIMITS.title}
            defaultValue={machine?.makeModel ?? ''}
            className={HUB_CONTROL}
          />
        </Field>
        <Field label="City (optional)">
          <input
            name="city"
            maxLength={80}
            defaultValue={machine?.city ?? ''}
            className={HUB_CONTROL}
          />
        </Field>
        <Field
          label="Where it is kept (optional)"
          hint="Shown to renters: an area, not an address."
        >
          <input
            name="locationNote"
            maxLength={LIMITS.address}
            defaultValue={machine?.locationNote ?? ''}
            className={HUB_CONTROL}
          />
        </Field>
      </div>
      <Field label="About it (optional)">
        <textarea
          name="description"
          rows={3}
          maxLength={LIMITS.words}
          defaultValue={machine?.description ?? ''}
          className={HUB_CONTROL}
        />
      </Field>
      <fieldset className={FIELDSET}>
        <legend className={LEGEND}>Rates, in rupees (at least one before you list it)</legend>
        <div className={FIELD_ROW}>
          <RupeeField name="rateHour" label="An hour" value={machine?.rateHourPaise} />
          <RupeeField name="rateDay" label="A day" value={machine?.rateDayPaise} />
          <RupeeField name="rateMonth" label="A month" value={machine?.rateMonthPaise} />
          <RupeeField
            name="deposit"
            label="Deposit a unit"
            value={machine?.depositPaise}
            hint="Empty: a share of the rent, as your settings say."
          />
        </div>
      </fieldset>
      <fieldset className={FIELDSET}>
        <legend className={LEGEND}>Operator and handover</legend>
        <Tick
          name="operatorAvailable"
          label="An operator can come with it"
          on={machine?.operatorAvailable ?? false}
        />
        <div className={FIELD_ROW}>
          <RupeeField
            name="operatorRateDay"
            label="The operator a day, ₹"
            value={machine?.operatorRateDayPaise}
          />
          <Field label="The vehicle it needs (optional)">
            <select
              name="transportVehicle"
              defaultValue={machine?.transportVehicle ?? ''}
              className={HUB_CONTROL}
            >
              <option value="">Not saying</option>
              {VEHICLES.map((v) => (
                <option key={v.value} value={v.value}>
                  {v.label}
                </option>
              ))}
            </select>
          </Field>
        </div>
        <Tick
          name="selfPickup"
          label="The renter may collect it"
          on={machine?.selfPickup ?? true}
        />
        <Tick name="delivers" label="You deliver it to the site" on={machine?.delivers ?? false} />
      </fieldset>
      <button type="submit" className={hubCta('brand')}>
        {submit}
      </button>
    </form>
  );
}

/** A booking's facts: the period, units, how it is handed over, the price frozen and the deposit. */
export function BookingFacts({ booking, title }: { booking: Booking; title: string }) {
  const d = booking.deposit;
  const items = [
    { label: 'Machine', value: title },
    { label: 'From', value: moment(booking.startsAt) },
    { label: 'Until', value: moment(booking.endsAt) },
    { label: 'Units', value: String(booking.quantity) },
    {
      label: 'Rent',
      value: `${rupees(booking.quote.rentPaise)} (${billedText(booking.quote, rupees)})`,
    },
    ...(booking.withOperator
      ? [{ label: 'Operator', value: rupees(booking.quote.operatorPaise) }]
      : []),
    {
      label: 'Handover',
      value: booking.handoverMode === 'delivery' ? 'You deliver it' : 'The renter collects it',
    },
    ...(booking.siteAddress ? [{ label: 'Site', value: booking.siteAddress }] : []),
    ...(booking.note ? [{ label: 'Renter’s note', value: booking.note }] : []),
    {
      label: 'Deposit',
      value:
        d.amountPaise === '0'
          ? 'None due'
          : `${rupees(d.amountPaise)}${d.paidAt ? `, paid ${moment(d.paidAt)}` : d.dueAt ? `, due by ${moment(d.dueAt)}` : ''}`,
    },
    ...(d.refundedPaise !== '0' ? [{ label: 'Refunded', value: rupees(d.refundedPaise) }] : []),
    ...(d.retainedPaise !== '0'
      ? [{ label: 'Kept for you', value: `${rupees(d.retainedPaise)} (released by Finance)` }]
      : []),
  ];
  return <Facts items={items} />;
}

/** A handover or a return as recorded. */
export function RecordFacts({ record }: { record: RentalRecord }) {
  const items = [
    { label: 'Recorded', value: moment(record.recordedAt) },
    {
      label: 'Condition',
      value: CONDITIONS.find((c) => c.value === record.condition)?.label ?? '',
    },
    ...(record.hoursRun !== null ? [{ label: 'Hours run', value: String(record.hoursRun) }] : []),
    ...(record.vehicleClass
      ? [
          {
            label: 'Vehicle',
            value: `${VEHICLES.find((v) => v.value === record.vehicleClass)?.label ?? record.vehicleClass}${record.vehicleLast4 ? `, ending ${record.vehicleLast4}` : ''}`,
          },
        ]
      : []),
    { label: 'Photos', value: String(record.photoMediaIds.length) },
    ...(record.note ? [{ label: 'Note', value: record.note }] : []),
    ...(record.claimPaise !== null
      ? [
          {
            label: 'Claim on the deposit',
            value: `${rupees(record.claimPaise)}: ${record.claimNote ?? ''}`,
          },
        ]
      : []),
  ];
  return <Facts items={items} />;
}

/** The fields a handover and a return share: condition, vehicle, note and photos. */
function RecordFields({ kind }: { kind: 'handover' | 'return' }) {
  return (
    <>
      <div className={FIELD_ROW}>
        <Field label="Its condition">
          <select name="condition" defaultValue="good" className={HUB_CONTROL}>
            {CONDITIONS.map((c) => (
              <option key={c.value} value={c.value}>
                {c.label}
              </option>
            ))}
          </select>
        </Field>
        <Field
          label="Hour meter (optional)"
          hint={kind === 'return' ? 'Hours it ran on hire.' : undefined}
        >
          <input
            name="hoursRun"
            type="number"
            min={0}
            max={LIMITS.hoursRun}
            className={HUB_CONTROL}
          />
        </Field>
        <Field label="Vehicle (optional)">
          <select name="vehicleClass" defaultValue="" className={HUB_CONTROL}>
            <option value="">None</option>
            {VEHICLES.map((v) => (
              <option key={v.value} value={v.value}>
                {v.label}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Its number’s last four (optional)" hint="Never the whole number.">
          <input
            name="vehicleLast4"
            maxLength={4}
            pattern="[A-Za-z0-9]{1,4}"
            autoComplete="off"
            className={HUB_CONTROL}
          />
        </Field>
      </div>
      <Field label="Note (optional)">
        <textarea name="note" rows={2} maxLength={LIMITS.note} className={HUB_CONTROL} />
      </Field>
      <PhotoPicker
        label={kind === 'handover' ? 'Photos as it goes out' : 'Photos as it came back'}
        hint="JPEG or PNG. They prove its condition if the renter disputes a claim."
        max={LIMITS.photos}
        kind="rental"
      />
    </>
  );
}

export function HandoverForm({ action, bookingId }: { action: Action; bookingId: string }) {
  return (
    <form action={action} className={FORM} data-slot="handover-form">
      <input type="hidden" name="bookingId" value={bookingId} />
      <RecordFields kind="handover" />
      <button type="submit" className={hubCta('brand')}>
        Record the handover
      </button>
    </form>
  );
}

export function ReturnForm({
  action,
  bookingId,
  depositPaise,
}: {
  action: Action;
  bookingId: string;
  depositPaise: string;
}) {
  return (
    <form action={action} className={FORM} data-slot="return-form">
      <input type="hidden" name="bookingId" value={bookingId} />
      <RecordFields kind="return" />
      {depositPaise !== '0' ? (
        <div className={FIELD_ROW}>
          <Field
            label="Claim on the deposit, ₹ (optional)"
            hint={`For damage, up to ${rupees(depositPaise)}. Empty: the deposit is refunded now.`}
          >
            <input name="claim" inputMode="decimal" className={HUB_CONTROL} />
          </Field>
          <Field label="What the claim is for">
            <input name="claimNote" maxLength={LIMITS.note} className={HUB_CONTROL} />
          </Field>
        </div>
      ) : null}
      <button type="submit" className={hubCta('brand')}>
        Record the return
      </button>
    </form>
  );
}

/** A reason and a button: decline or cancel. */
export function ReasonForm({
  action,
  bookingId,
  label,
  submit,
}: {
  action: Action;
  bookingId: string;
  label: string;
  submit: string;
}) {
  return (
    <form action={action} className={FORM}>
      <input type="hidden" name="bookingId" value={bookingId} />
      <Field label={label}>
        <input
          name="reason"
          required
          minLength={LIMITS.reason[0]}
          maxLength={LIMITS.reason[1]}
          className={HUB_CONTROL}
        />
      </Field>
      <button type="submit" className={hubCta('outline')}>
        {submit}
      </button>
    </form>
  );
}
