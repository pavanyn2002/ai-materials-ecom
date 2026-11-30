// A seller's part's store pickup and handovers on the buyer's order page (docs/design/handover.md
// P1–P6, H5, H6; plan TD-19): the booking form while a pickup waits, the live or cancelled
// booking with its changes left, cancelling it, each recorded handover with a way to dispute it
// or the dispute already raised, the notices, and nothing at all when there is nothing to show.
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../src/app/account/(signed-in)/orders/handover-actions', () => {
  const action = async () => undefined;
  return { bookPickup: action, cancelPickup: action, disputeHandover: action };
});

const { OrderHandover } = await import('../src/components/account/order-handover');
type Booking = import('../src/lib/account/handover').BookingView;
type Handover = import('../src/lib/account/handover').HandoverView;
type Notice = import('../src/lib/account/handover').HandoverNotice;

const CHECKOUT = `chk_${'C'.repeat(26)}`;
const ORDER = `mto_${'M'.repeat(26)}`;

const booking = (over: Partial<Booking> = {}): Booking => ({
  orderId: ORDER,
  slotDate: '2026-10-20',
  slotFrom: '10:00',
  slotTo: '12:00',
  collector: 'self',
  collectorName: null,
  collectorPhone: null,
  collectorId: null,
  vehicleClass: null,
  vehicleNumber: null,
  changesLeft: 2,
  cancelledAt: null,
  version: 3,
  vehicle: null,
  ...over,
});

const handover = (over: Partial<Handover> = {}): Handover => ({
  id: `hov_${'H'.repeat(26)}`,
  orderId: ORDER,
  dispatchId: null,
  kind: 'pickup',
  method: 'code',
  handedByType: 'seller',
  handedBy: null,
  receivedBy: 'Ravi',
  receiverRole: 'collector',
  collectorId: null,
  place: 'counter',
  placeRef: null,
  where: null,
  photoIds: [],
  signatureMediaId: null,
  codeVerified: true,
  at: '2026-10-20T05:00:00.000Z',
  dispute: null,
  ...over,
});

const render = (props: {
  pickup?: boolean;
  booking?: Booking | null;
  handovers?: Handover[];
  notice?: Notice | null;
}) =>
  renderToStaticMarkup(
    <OrderHandover
      checkoutId={CHECKOUT}
      orderId={ORDER}
      pickup={props.pickup ?? false}
      booking={props.booking ?? null}
      handovers={props.handovers ?? []}
      notice={props.notice ?? null}
    />,
  );

describe('a part with nothing to show', () => {
  it('shows nothing', () => {
    expect(render({})).toBe('');
  });
});

describe('the store pickup booking', () => {
  it('offers the booking form with defaults while a pickup waits unbooked', () => {
    const html = render({ pickup: true });
    expect(html).toContain('Your pickup from the store');
    expect(html).toContain('name="slotDate"');
    expect(html).toContain('value="10:00"');
    expect(html).toContain('value="12:00"');
    expect(html).not.toContain('name="version"');
    expect(html).not.toContain('Booked for');
  });

  it('shows a live booking with who collects and its changes left, the form filled, and cancelling', () => {
    const live = render({
      pickup: true,
      booking: booking({
        collector: 'other',
        collectorName: 'Suresh',
        collectorPhone: '9876543210',
        collectorId: { kind: 'driving_licence', last4: '1234' },
        vehicleClass: 'mini_truck',
        vehicleNumber: 'KA01AB1234',
      }),
    });
    expect(live).toContain('Suresh collects.');
    expect(live).toContain('You can change it 2 more times.');
    expect(live).toContain('name="version" value="3"');
    expect(live).toContain('value="9876543210"');
    expect(live).toContain('value="KA01AB1234"');
    expect(live).toContain('value="1234"');
    expect(live).toContain('name="collectorName"');
    const self = render({ pickup: true, booking: booking() });
    expect(self).toContain('You collects.');
  });

  it('offers no change once none is left, but still cancelling', () => {
    const html = render({ pickup: true, booking: booking({ changesLeft: 0 }) });
    expect(html).toContain('cannot be changed again');
    expect(html).not.toContain('name="slotDate"');
    expect(html).toContain('name="orderId"');
  });

  it('says a booking was cancelled, offering to book again', () => {
    const html = render({
      pickup: true,
      booking: booking({ cancelledAt: '2026-10-19T05:00:00.000Z' }),
    });
    expect(html).toContain('You cancelled this booking');
    expect(html).toContain('name="slotDate"');
    expect(html).toContain('name="version"');
  });

  it('shows the booking without forms once the pickup is no longer waiting', () => {
    const html = render({ booking: booking() });
    expect(html).toContain('Booked for');
    expect(html).not.toContain('name="slotDate"');
    expect(html).not.toContain('name="checkoutId"');
  });
});

describe('the handovers', () => {
  it('lists each handover with a way to dispute it, or the dispute raised', () => {
    const html = render({
      handovers: [
        handover(),
        handover({
          id: `hov_${'J'.repeat(26)}`,
          kind: 'delivery',
          dispute: {
            reason: 'Two boxes missing',
            disputedAt: '2026-10-21T05:00:00.000Z',
            exceptionId: 'oex_1',
          },
        }),
      ],
    });
    expect(html).toContain('Handover');
    expect(html).toContain('Something wrong with this handover?');
    expect(html).toContain(`value="hov_${'H'.repeat(26)}"`);
    expect(html).toContain('You said something is wrong');
  });

  it('says what was done, as a success or not', () => {
    for (const [notice, words] of [
      ['booked', 'Pickup booked'],
      ['unbooked', 'Booking cancelled'],
      ['disputed', 'Our team will look into it'],
      ['changed', 'The booking changed meanwhile'],
      ['used', ''],
      ['invalid', ''],
      ['closed', 'The time to dispute this handover has passed'],
      ['failed', 'That could not be done'],
    ] as const) {
      const html = render({ handovers: [handover()], notice });
      expect(html).toContain(words);
      expect(html).toContain('role=');
    }
  });
});
