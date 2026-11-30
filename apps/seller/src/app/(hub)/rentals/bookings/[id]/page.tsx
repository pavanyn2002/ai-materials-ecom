// One booking of a machine (equipment-rental.md §3; TX-06 screens): what the renter asked for and
// the price frozen, the deposit, the handover and return as recorded, a claim and its dispute; and
// the owner's next step: confirm or decline, cancel before it goes out, record the handover and
// the return with photos, settle a claim the renter did not answer. Only the business's own
// bookings are found; reading one checks the deposit with Payments.
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import {
  Done,
  HubHead,
  Muted,
  NotDone,
  Page,
  Panel,
  StateBadge,
  hubCta,
} from '../../../../../components/ds';
import {
  BookingFacts,
  HandoverForm,
  ReasonForm,
  RecordFacts,
  ReturnForm,
} from '../../../../../components/rental-forms';
import { moment, rupees } from '../../../../../lib/format';
import {
  BOOKING_ID,
  BOOKING_STATE,
  claimOf,
  errorOf,
  noticeOf,
  ownerMoves,
} from '../../../../../lib/rentals';
import { coreApi, requireSeller } from '../../../../../lib/session';
import {
  cancelBooking,
  confirmBooking,
  declineBooking,
  recordHandover,
  recordReturn,
  settleBooking,
} from '../../actions';

export const metadata: Metadata = { title: 'Machine booking' };

type Params = Promise<{ id: string }>;
type Search = Promise<{ notice?: string; error?: string }>;

const OUTCOME = { renter: 'for the renter', owner: 'for you', split: 'split' } as const;

export default async function RentalBookingPage({
  params,
  searchParams,
}: {
  params: Params;
  searchParams: Search;
}) {
  const [{ id }, search] = await Promise.all([params, searchParams]);
  if (!BOOKING_ID.test(id)) notFound();
  const seller = await requireSeller(`/rentals/bookings/${id}`);
  const api = coreApi(seller.token);
  const path = { params: { path: { orgId: seller.org.id } } };
  const [read, machines] = await Promise.all([
    api.GET('/v1/orgs/{orgId}/rentals/bookings/{id}', {
      params: { path: { orgId: seller.org.id, id } },
    }),
    api.GET('/v1/orgs/{orgId}/rentals/equipment', path),
  ]);
  if (read.response.status === 404 || read.response.status === 403) notFound();
  if (!read.data) {
    return (
      <Page>
        <HubHead back={{ href: '/rentals', label: 'Machines for hire' }} title="Booking" />
        <NotDone text="The booking did not load. Try again shortly." />
      </Page>
    );
  }
  const { booking, records, dispute } = read.data;
  const title =
    machines.data?.equipment.find((m) => m.id === booking.equipmentId)?.title ?? 'A machine';
  const claim = claimOf(records);
  const moves = ownerMoves(booking, claim !== null, seller.isOwner);
  const state = BOOKING_STATE[booking.status];
  return (
    <Page>
      <HubHead
        back={{ href: '/rentals', label: 'Machines for hire' }}
        title={title}
        lede={`Asked for ${moment(booking.requestedAt)}.`}
      >
        <StateBadge tone={state.tone} wrap>
          {state.label}
        </StateBadge>
      </HubHead>
      <Done text={noticeOf(search.notice)} />
      <NotDone text={errorOf(search.error)} />
      {!booking.deposit.checked ? (
        <Muted>Payments did not answer just now: the deposit shown may be a little old.</Muted>
      ) : null}
      <Panel id="booking" title="The booking">
        <BookingFacts booking={booking} title={title} />
        {booking.declineReason ? (
          <p className="text-sm text-ink">You declined: {booking.declineReason}</p>
        ) : null}
        {booking.cancelReason ? (
          <p className="text-sm text-ink">
            Cancelled by {booking.cancelledBy === 'owner' ? 'you' : 'the renter'}:{' '}
            {booking.cancelReason}
          </p>
        ) : null}
      </Panel>
      {moves.confirm ? (
        <Panel id="confirm" title="Confirm or decline">
          <p className="text-sm text-ink">
            Confirming checks the units are free; the renter then pays the deposit through us.
          </p>
          <form action={confirmBooking}>
            <input type="hidden" name="bookingId" value={booking.id} />
            <button type="submit" className={hubCta('brand')}>
              Confirm the booking
            </button>
          </form>
          <ReasonForm
            action={declineBooking}
            bookingId={booking.id}
            label="Why you decline"
            submit="Decline"
          />
        </Panel>
      ) : null}
      {moves.handover ? (
        <Panel id="handover" title="Hand it over">
          <HandoverForm action={recordHandover} bookingId={booking.id} />
        </Panel>
      ) : null}
      {moves.takeBack ? (
        <Panel id="return" title="Take it back">
          <ReturnForm
            action={recordReturn}
            bookingId={booking.id}
            depositPaise={booking.deposit.amountPaise}
          />
        </Panel>
      ) : null}
      {records.map((r) => (
        <Panel
          key={r.id}
          id={r.kind}
          title={r.kind === 'handover' ? 'Handed over' : 'Returned'}
          level={2}
        >
          <RecordFacts record={r} />
        </Panel>
      ))}
      {dispute ? (
        <Panel id="dispute" title="Dispute">
          <p className="text-sm text-ink">The renter disputes your claim: {dispute.reason}</p>
          {dispute.outcome ? (
            <p className="text-sm text-ink" data-slot="dispute-decided">
              Ops decided {OUTCOME[dispute.outcome]}
              {dispute.retainedPaise ? `: ${rupees(dispute.retainedPaise)} kept for you` : ''}
              {dispute.decisionNote ? `. ${dispute.decisionNote}` : ''}
            </p>
          ) : (
            <Muted>Ops decide. The deposit stays held until they do.</Muted>
          )}
        </Panel>
      ) : null}
      {moves.settle ? (
        <Panel id="settle" title="Settle your claim">
          <p className="text-sm text-ink">
            When the renter has not accepted or disputed your claim in time, settle it: you keep the
            amount claimed and the rest of the deposit is refunded.
          </p>
          <form action={settleBooking}>
            <input type="hidden" name="bookingId" value={booking.id} />
            <button type="submit" className={hubCta('outline')}>
              Settle the claim
            </button>
          </form>
        </Panel>
      ) : null}
      {moves.cancel ? (
        <Panel id="cancel" title="Cancel">
          <ReasonForm
            action={cancelBooking}
            bookingId={booking.id}
            label="Why you cancel (the renter sees it)"
            submit="Cancel the booking"
          />
        </Panel>
      ) : null}
    </Page>
  );
}
