// One booking of a machine for Ops (docs/design/equipment-rental.md §3, I9; TX-06 screens): what
// was booked and the price frozen, the deposit and what became of it, the handover and the return
// as the owner recorded them (condition, hours run, photos, the claim), and the renter's dispute.
// Staff with `commerce:claims:resolve` decide an open dispute once: core-api refunds the rest of
// the deposit and keeps the amount decided for the owner, for Finance to release.
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { CODE, Facts, OpsHead, Page, RECORD_COLUMN } from '../../../../../components/ds';
import { Flash, one, type SearchParams } from '../../../../../components/flash';
import { Badge, Button, Card, Input, Select, TextArea } from '../../../../../components/kit';
import { NameOrId } from '../../../../../components/person';
import { rupees, rupeesInput } from '../../../../../lib/money';
import { moment } from '../../../../../lib/orders';
import {
  BOOKING_ID,
  BOOKING_STATE,
  claimOf,
  OUTCOME,
  type Booking,
  type Dispute,
  type RentalRecord,
} from '../../../../../lib/rentals';
import { partyNames } from '../../../../../lib/party-names';
import { can, coreApi, requireStaff } from '../../../../../lib/server';
import { decideRentalDispute } from '../actions';

export const metadata: Metadata = { title: 'Machine booking' };

const OUTCOMES = (['renter', 'owner', 'split'] as const).map((value) => ({
  value,
  label: OUTCOME[value],
}));

function BookingCard({ booking, ownerName }: { booking: Booking; ownerName: string | undefined }) {
  const d = booking.deposit;
  return (
    <Card title="The booking">
      <Facts
        items={[
          {
            key: 'machine',
            label: 'Machine',
            value: <code className={CODE}>{booking.equipmentId}</code>,
          },
          {
            key: 'owner',
            label: 'Owner',
            value: <NameOrId id={booking.ownerOrgId} name={ownerName} />,
          },
          { key: 'from', label: 'From (IST)', value: moment(booking.startsAt) },
          { key: 'until', label: 'Until (IST)', value: moment(booking.endsAt) },
          { key: 'units', label: 'Units', value: String(booking.quantity) },
          {
            key: 'rent',
            label: 'Rent (settled between them)',
            value: rupees(booking.quote.rentPaise),
          },
          {
            key: 'handover',
            label: 'Handover',
            value:
              booking.handoverMode === 'delivery'
                ? 'Delivered to the site'
                : 'Collected by the renter',
          },
          ...(booking.siteAddress
            ? [{ key: 'site', label: 'Site', value: booking.siteAddress }]
            : []),
          { key: 'deposit', label: 'Deposit', value: rupees(d.amountPaise) },
          { key: 'paid', label: 'Paid', value: d.paidAt ? moment(d.paidAt) : 'Not yet' },
          { key: 'refunded', label: 'Refunded to the renter', value: rupees(d.refundedPaise) },
          { key: 'kept', label: 'Kept for the owner', value: rupees(d.retainedPaise) },
          ...(booking.declineReason
            ? [{ key: 'declined', label: 'Declined because', value: booking.declineReason }]
            : []),
          ...(booking.cancelReason
            ? [
                {
                  key: 'cancelled',
                  label: `Cancelled by the ${booking.cancelledBy ?? 'renter'}`,
                  value: booking.cancelReason,
                },
              ]
            : []),
        ]}
      />
    </Card>
  );
}

function RecordCard({ record }: { record: RentalRecord }) {
  return (
    <Card title={record.kind === 'handover' ? 'Handed over' : 'Returned'}>
      <Facts
        items={[
          { key: 'at', label: 'Recorded (IST)', value: moment(record.recordedAt) },
          { key: 'condition', label: 'Condition', value: record.condition },
          ...(record.hoursRun !== null
            ? [{ key: 'hours', label: 'Hours run', value: String(record.hoursRun) }]
            : []),
          ...(record.vehicleClass
            ? [
                {
                  key: 'vehicle',
                  label: 'Vehicle',
                  value: `${record.vehicleClass.replace(/_/g, ' ')}${record.vehicleLast4 ? `, ending ${record.vehicleLast4}` : ''}`,
                },
              ]
            : []),
          { key: 'photos', label: 'Photos', value: String(record.photoMediaIds.length) },
          ...(record.note ? [{ key: 'note', label: 'Note', value: record.note }] : []),
          ...(record.claimPaise !== null
            ? [
                {
                  key: 'claim',
                  label: 'Claim on the deposit',
                  value: `${rupees(record.claimPaise)}: ${record.claimNote ?? ''}`,
                },
              ]
            : []),
        ]}
      />
    </Card>
  );
}

function DisputeCard({
  booking,
  dispute,
  claimPaise,
  mayDecide,
}: {
  booking: Booking;
  dispute: Dispute;
  claimPaise: string | null;
  mayDecide: boolean;
}) {
  const open = dispute.outcome === null && booking.status === 'disputed';
  return (
    <Card title="The renter’s dispute">
      <Facts
        items={[
          { key: 'raised', label: 'Raised (IST)', value: moment(dispute.raisedAt) },
          { key: 'reason', label: 'The renter says', value: dispute.reason },
          ...(dispute.outcome
            ? [
                { key: 'outcome', label: 'Decided', value: OUTCOME[dispute.outcome] },
                {
                  key: 'kept',
                  label: 'Kept for the owner',
                  value: rupees(dispute.retainedPaise ?? '0'),
                },
                ...(dispute.decisionNote
                  ? [{ key: 'note', label: 'Why', value: dispute.decisionNote }]
                  : []),
              ]
            : []),
        ]}
      />
      {open && mayDecide ? (
        <form
          action={decideRentalDispute}
          className="mt-4 flex flex-col items-start gap-3"
          data-slot="decide-dispute"
        >
          <input type="hidden" name="bookingId" value={booking.id} />
          <input type="hidden" name="disputeId" value={dispute.id} />
          <Select label="Decision" name="outcome" options={OUTCOMES} defaultValue="split" />
          <Input
            label="For a split: rupees kept for the owner"
            hint={`More than nothing, less than the deposit of ${rupees(booking.deposit.amountPaise)}.`}
            name="split"
            inputMode="decimal"
            defaultValue={claimPaise ? rupeesInput(claimPaise) : ''}
          />
          <TextArea
            label="Why (the owner and the renter read it)"
            name="note"
            required
            minLength={3}
            maxLength={1000}
            rows={2}
            fieldClassName="w-full"
          />
          <Button type="submit" variant="secondary">
            Decide
          </Button>
        </form>
      ) : null}
    </Card>
  );
}

export default async function RentalBookingPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: SearchParams;
}) {
  const staff = await requireStaff();
  if (!can(staff, 'commerce:read')) notFound();
  const [{ id }, query] = await Promise.all([params, searchParams]);
  if (!BOOKING_ID.test(id)) notFound();
  // Businesses by legal name where the viewer may read the network (FI-15); the read never
  // rejects, and the ids show instead.
  const [read, parties] = await Promise.all([
    coreApi(staff.token)
      .GET('/admin/rentals/bookings/{id}', { params: { path: { id } } })
      .catch(() => null),
    partyNames(staff),
  ]);
  if (read?.response.status === 404) notFound();
  const detail = read?.data;
  const state = detail ? BOOKING_STATE[detail.booking.status] : null;
  return (
    <Page>
      <OpsHead
        back={{ href: '/marketplace/rentals', label: 'Equipment hire' }}
        eyebrow={state ? <Badge tone={state.tone}>{state.label}</Badge> : undefined}
        title="Machine booking"
        lede={detail ? `Asked for ${moment(detail.booking.requestedAt)} (IST).` : undefined}
      />
      <Flash notice={one(query.notice)} error={one(query.error)} />
      {!detail ? (
        <p role="alert">The booking did not load. Refresh the page in a moment.</p>
      ) : (
        <div className={RECORD_COLUMN}>
          <BookingCard
            booking={detail.booking}
            ownerName={parties.get(detail.booking.ownerOrgId)}
          />
          {detail.dispute ? (
            <DisputeCard
              booking={detail.booking}
              dispute={detail.dispute}
              claimPaise={claimOf(detail.records)?.claimPaise ?? null}
              mayDecide={can(staff, 'commerce:claims:resolve')}
            />
          ) : null}
          {detail.records.map((r) => (
            <RecordCard key={r.id} record={r} />
          ))}
        </div>
      )}
    </Page>
  );
}
