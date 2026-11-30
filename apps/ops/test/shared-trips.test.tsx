// Shared trips in Ops (shared-transport.md S7, S11 to S14; ops-order-operations.md, FS-01): the
// trip's and stops' states in words, whether its order may still change, the re-sequencing form
// (every stop once, windows in order, the version read), the parts as they render, and the action
// calling core-api as the staff member.
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SharedTrip, TripStop } from '../src/lib/shared-trips';

const api = { GET: vi.fn(), POST: vi.fn() };
const viewer = { permissions: ['commerce:read', 'commerce:manage'] };

vi.mock('server-only', () => ({}));
vi.mock('next/navigation', () => ({
  redirect: vi.fn((to: string) => {
    throw new Error(`redirect:${to}`);
  }),
  useRouter: () => ({ replace: vi.fn() }),
}));
vi.mock('../src/lib/server', () => ({
  coreApi: () => api,
  requireStaff: async () => ({
    token: 'tok',
    userId: 'usr_me',
    displayName: null,
    roles: ['ops'],
    permissions: viewer.permissions,
  }),
  can: (staff: { permissions: string[] }, p: string) => staff.permissions.includes(p),
}));

const lib = await import('../src/lib/shared-trips');
const parts = await import('../src/components/shared-trips');
const { sequenceTrip } = await import('../src/app/(shell)/marketplace/trips/[id]/actions');

const TRIP = 'trp_01M4T000000000000000000001';
const A = 'mto_01M4T00000000000000000000A';
const B = 'mto_01M4T00000000000000000000B';

const stop = (over: Partial<TripStop> = {}): TripStop => ({
  orderId: A,
  sellerOrgId: 'org_a',
  sellerName: 'Shree Tiles',
  seq: 1,
  windowFrom: '09:00',
  windowTo: '10:00',
  weightGrams: 120_000,
  volumeLitres: 80,
  sharePaise: '60000',
  shareGstPaise: '10800',
  ownFreightPaise: '90000',
  status: 'booked',
  ...over,
});

const trip = (over: Partial<SharedTrip> = {}): SharedTrip => ({
  id: TRIP,
  checkoutId: 'chk_01M4T000000000000000000001',
  status: 'planned',
  city: 'Bengaluru',
  vehicleClass: 'mini_truck',
  allocation: 'weight',
  freightPaise: '100000',
  gstPaise: '18000',
  ownFreightPaise: '150000',
  stopChargePaise: '15000',
  pickupDate: '2026-11-27',
  promisedDate: '2026-11-28',
  version: 3,
  stops: [
    stop({ orderId: B, sellerName: 'Om Cements', seq: 2, windowFrom: '10:00', windowTo: '11:00' }),
    stop(),
  ],
  ...over,
});

const form = (values: Record<string, string>) => {
  const data = new FormData();
  for (const [k, v] of Object.entries(values)) data.set(k, v);
  return data;
};

/** The form swapping the two stops: B first, 09:00 to 10:00, then A. */
const swapped = {
  tripId: TRIP,
  version: '3',
  [`pos-${A}`]: '2',
  [`from-${A}`]: '10:30',
  [`to-${A}`]: '11:30',
  [`pos-${B}`]: '1',
  [`from-${B}`]: '09:00',
  [`to-${B}`]: '10:00',
};

describe('a trip in words', () => {
  it('names its states, rule and stops, in pickup order', () => {
    expect(lib.TRIP_STATUS.under_way.label).toBe('Under way');
    expect(lib.STOP_STATUS.off_trip.label).toBe('Ships on its own');
    expect(lib.ALLOCATION.value).toBe('By the goods’ value');
    expect(lib.inOrder(trip().stops).map((s) => s.orderId)).toEqual([A, B]);
    expect(lib.stopsWords(trip().stops)).toBe('2 of 2 stops booked');
    expect(lib.kilograms(120_500)).toBe('120.5 kg');
    expect(lib.isTripStatus('planned')).toBe(true);
    expect(lib.isTripStatus('toString')).toBe(false);
  });

  it('changes order only while planned and no stop has left (S12)', () => {
    expect(lib.mayResequence(trip())).toBe(true);
    expect(lib.mayResequence(trip({ status: 'under_way' }))).toBe(false);
    expect(lib.mayResequence(trip({ stops: [stop({ status: 'collected' })] }))).toBe(false);
  });
});

describe('windows in order (S7)', () => {
  it('holds for windows one after another, and for no others', () => {
    expect(
      lib.windowsInOrder([
        { from: '09:00', to: '10:00' },
        { from: '10:00', to: '11:00' },
      ]),
    ).toBe(true);
    expect(
      lib.windowsInOrder([
        { from: '09:00', to: '10:30' },
        { from: '10:00', to: '11:00' },
      ]),
    ).toBe(false);
    expect(lib.windowsInOrder([{ from: '10:00', to: '10:00' }])).toBe(false);
    expect(lib.windowsInOrder([{ from: '24:00', to: '25:00' }])).toBe(false);
  });

  it('holds for any back-to-back windows and fails once any two overlap (property)', () => {
    for (let n = 1; n <= 6; n += 1) {
      for (let seed = 0; seed < 20; seed += 1) {
        const lengths = Array.from({ length: n }, (_, i) => 15 + ((seed * 7 + i * 13) % 60));
        let at = 8 * 60;
        const windows = lengths.map((len) => {
          const w = { from: at, to: at + len };
          at += len;
          return w;
        });
        const hhmm = (m: number) =>
          `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
        const asText = windows.map((w) => ({ from: hhmm(w.from), to: hhmm(w.to) }));
        expect(lib.windowsInOrder(asText)).toBe(true);
        if (n > 1) {
          const i = 1 + (seed % (n - 1));
          const overlap = asText.map((w, j) =>
            j === i ? { from: hhmm(windows[i - 1]!.to - 5), to: w.to } : w,
          );
          expect(lib.windowsInOrder(overlap)).toBe(false);
        }
      }
    }
  });
});

describe('the re-sequencing form (S12)', () => {
  it('reads every stop’s new place and window with the version read', () => {
    expect(lib.readSequence(form(swapped), trip().stops)).toEqual({
      ok: true,
      body: {
        version: 3,
        stops: [
          { orderId: B, windowFrom: '09:00', windowTo: '10:00' },
          { orderId: A, windowFrom: '10:30', windowTo: '11:30' },
        ],
      },
    });
  });

  it('refuses a repeated or missing place, a bad time, windows out of order, no version', () => {
    const stops = trip().stops;
    expect(lib.readSequence(form({ ...swapped, [`pos-${A}`]: '1' }), stops)).toEqual({
      ok: false,
      error: 'SEQUENCE_INVALID',
    });
    expect(lib.readSequence(form({ ...swapped, [`pos-${A}`]: '3' }), stops).ok).toBe(false);
    expect(lib.readSequence(form({ ...swapped, [`from-${A}`]: '9am' }), stops).ok).toBe(false);
    expect(lib.readSequence(form({ ...swapped, [`from-${A}`]: '09:30' }), stops).ok).toBe(false);
    expect(lib.readSequence(form({ ...swapped, version: '' }), stops)).toEqual({
      ok: false,
      error: 'form',
    });
  });
});

describe('the parts', () => {
  it('lists trips, shows stops in order, and the dialog’s fields per stop', () => {
    const list = renderToStaticMarkup(<parts.TripsTable trips={[trip()]} filtered={false} />);
    expect(list).toContain(`/marketplace/trips/${TRIP}`);
    expect(list).toContain('Planned');
    expect(list).toContain('Mini truck');
    expect(renderToStaticMarkup(<parts.TripsTable trips={[]} filtered={true} />)).toContain(
      'None in this state',
    );
    const stops = renderToStaticMarkup(<parts.TripStops trip={trip()} />);
    expect(stops.indexOf('Shree Tiles')).toBeLessThan(stops.indexOf('Om Cements'));
    expect(stops).toContain('120 kg');
    const dialog = renderToStaticMarkup(
      <parts.SequenceDialog trip={trip()} action={async () => {}} closeHref="/x" />,
    );
    expect(dialog).toContain(`name="pos-${A}"`);
    expect(dialog).toContain(`name="to-${B}"`);
    expect(dialog).toContain('name="version" value="3"');
  });
});

describe('the action', () => {
  beforeEach(() => {
    api.GET.mockReset();
    api.POST.mockReset();
    viewer.permissions = ['commerce:read', 'commerce:manage'];
  });

  const run = async (values: Record<string, string>) => {
    try {
      await sequenceTrip(form(values));
    } catch (error) {
      return (error as Error).message;
    }
    return 'no redirect';
  };

  it('saves the new order with the version read, or passes the refusal on', async () => {
    api.GET.mockResolvedValue({ data: trip() });
    api.POST.mockResolvedValue({ data: trip(), error: undefined });
    expect(await run(swapped)).toBe(`redirect:/marketplace/trips/${TRIP}?notice=trip_sequenced`);
    expect(api.POST).toHaveBeenCalledWith('/admin/shared-trips/{id}/sequence', {
      params: { path: { id: TRIP } },
      body: {
        version: 3,
        stops: [
          { orderId: B, windowFrom: '09:00', windowTo: '10:00' },
          { orderId: A, windowFrom: '10:30', windowTo: '11:30' },
        ],
      },
    });
    api.POST.mockResolvedValue({ data: undefined, error: { error: { code: 'TRIP_CHANGED' } } });
    expect(await run(swapped)).toContain('error=TRIP_CHANGED');
    expect(await run({ ...swapped, [`pos-${A}`]: '1' })).toContain('error=SEQUENCE_INVALID');
  });

  it('refuses staff who do not manage orders, and a malformed trip', async () => {
    viewer.permissions = ['commerce:read'];
    expect(await run(swapped)).toContain('error=forbidden');
    expect(await run({ tripId: 'x' })).toBe('redirect:/marketplace/trips');
    expect(api.POST).not.toHaveBeenCalled();
  });
});
