// Hiring a machine in the customer area (docs/design/equipment-rental.md §3, §4; TX-06 screens):
// the ask form read safely (India times, whole units, a site for a delivery), what the renter may
// do in each state, the machine's page (its offer, what is taken, the price core-api works out and
// the ask with exactly those values), a hire's page (the deposit to pay through the checkout, the
// owner's claim to answer, cancelling), and the actions (the form's Idempotency-Key, reasons). The
// session, core-api and the redirect are faked.
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Booking, Detail, Machine, Quote } from '../src/lib/account/rentals';

const api = { GET: vi.fn(), POST: vi.fn() };

vi.mock('server-only', () => ({}));
vi.mock('next/navigation', () => ({
  redirect: (to: string) => {
    throw new Error(`redirect ${to}`);
  },
  notFound: () => {
    throw new Error('not found');
  },
}));
vi.mock('../src/lib/account/session', () => ({
  coreApi: () => api,
  requireCustomer: async () => ({ token: 't', userId: 'usr_1', displayName: null }),
}));

const rentals = await import('../src/lib/account/rentals');
const actions = await import('../src/app/account/(signed-in)/rentals/actions');
const { default: MachinePage } =
  await import('../src/app/account/(signed-in)/rentals/machines/[id]/page');
const { default: HirePage } = await import('../src/app/account/(signed-in)/rentals/[id]/page');
const { default: RentalsPage } = await import('../src/app/account/(signed-in)/rentals/page');

const MACHINE = 'rqe_0123456789ABCDEFGHJKMNPQRS';
const BOOKING = 'rqb_0123456789ABCDEFGHJKMNPQRS';
const KEY = '0b5f8a52-3c1e-4f0a-9d2b-7e6c5a4b3c2d';

const machine: Machine = {
  id: MACHINE,
  ownerOrgId: 'org_0123456789ABCDEFGHJKMNPQRS',
  kind: 'excavator',
  title: 'JCB 3DX',
  description: 'With a breaker attachment',
  makeModel: 'JCB 3DX Super',
  city: 'Bengaluru',
  locationNote: 'Whitefield',
  units: 2,
  rateHourPaise: null,
  rateDayPaise: '600000',
  rateMonthPaise: null,
  depositPaise: '2000000',
  operatorAvailable: true,
  operatorRateDayPaise: '150000',
  selfPickup: true,
  delivers: true,
  transportVehicle: 'truck',
  status: 'listed',
  version: 1,
  createdAt: '2026-11-20T06:00:00.000Z',
  updatedAt: '2026-11-20T06:00:00.000Z',
};

const quote: Quote = {
  unit: 'day',
  unitCount: 3,
  unitPricePaise: '600000',
  rentPaise: '1800000',
  operatorDays: 0,
  operatorPaise: '0',
  depositPaise: '2000000',
  totalPaise: '3800000',
};

const booking = (over: Partial<Booking> = {}): Booking => ({
  id: BOOKING,
  equipmentId: MACHINE,
  ownerOrgId: machine.ownerOrgId,
  status: 'awaiting_deposit',
  quantity: 1,
  startsAt: '2026-12-01T03:30:00.000Z',
  endsAt: '2026-12-04T03:30:00.000Z',
  billingUnit: 'day',
  withOperator: false,
  handoverMode: 'pickup',
  siteAddress: null,
  note: null,
  quote,
  deposit: {
    amountPaise: '2000000',
    dueAt: '2026-11-26T06:00:00.000Z',
    paidAt: null,
    refundedPaise: '0',
    retainedPaise: '0',
    checked: true,
    checkout: { provider: 'mock', orderRef: 'order_mock_abc123', amountPaise: '2000000' },
  },
  declineReason: null,
  cancelledBy: null,
  cancelReason: null,
  requestedAt: '2026-11-25T06:00:00.000Z',
  confirmedAt: '2026-11-25T07:00:00.000Z',
  endedAt: null,
  version: 2,
  ...over,
});

const detail = (over: Partial<Booking> = {}, extra: Partial<Detail> = {}): Detail => ({
  booking: booking(over),
  records: [],
  dispute: null,
  ...extra,
});

const ASK = {
  unit: 'day',
  startsAt: '2026-12-01T09:00',
  endsAt: '2026-12-04T09:00',
  quantity: '1',
  handoverMode: 'pickup',
};
const reader = (fields: Record<string, string>) => (name: string) => fields[name] ?? '';
const form = (fields: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  return f;
};

async function landed(run: Promise<unknown>): Promise<string> {
  try {
    await run;
  } catch (error) {
    return (error as Error).message;
  }
  return 'no redirect';
}

beforeEach(() => {
  api.GET.mockReset();
  api.POST.mockReset();
});

describe('the ask form', () => {
  it('reads India times as instants, a site only for a delivery', () => {
    expect(rentals.askFrom(reader({ ...ASK, siteAddress: 'ignored', withOperator: 'on' }))).toEqual(
      {
        unit: 'day',
        startsAt: '2026-12-01T03:30:00.000Z',
        endsAt: '2026-12-04T03:30:00.000Z',
        quantity: 1,
        withOperator: true,
        handoverMode: 'pickup',
        siteAddress: null,
        note: null,
      },
    );
    expect(
      rentals.askFrom(reader({ ...ASK, handoverMode: 'delivery', siteAddress: '12, 4th Cross' })),
    ).toMatchObject({ siteAddress: '12, 4th Cross' });
  });

  it('is nothing before it is filled, and names each problem', () => {
    expect(rentals.askFrom(reader({}))).toBeNull();
    expect(rentals.askFrom(reader({ ...ASK, unit: 'week' }))).toBe('rental_form');
    expect(rentals.askFrom(reader({ ...ASK, endsAt: '2026-11-30T09:00' }))).toBe('rental_period');
    expect(rentals.askFrom(reader({ ...ASK, startsAt: '2026-02-30T09:00' }))).toBe('rental_period');
    expect(rentals.askFrom(reader({ ...ASK, quantity: '0' }))).toBe('rental_units');
    expect(rentals.askFrom(reader({ ...ASK, handoverMode: 'delivery' }))).toBe('rental_site');
  });

  it('takes a uuid key and a reason of 3 characters or more', () => {
    expect(rentals.formKey(KEY)).toBe(KEY);
    expect(rentals.formKey('again')).toBeNull();
    expect(rentals.reasonFrom('  no ')).toBeNull();
    expect(rentals.reasonFrom(' Plans changed ')).toBe('Plans changed');
  });

  it('offers what the renter may do in each state', () => {
    expect(rentals.renterMoves(booking(), false)).toEqual({
      pay: true,
      cancel: true,
      answerClaim: false,
    });
    expect(rentals.renterMoves(booking({ status: 'on_hire' }), false)).toEqual({
      pay: false,
      cancel: false,
      answerClaim: false,
    });
    expect(rentals.renterMoves(booking({ status: 'returned' }), true).answerClaim).toBe(true);
    expect(rentals.unitsOffered(machine)).toEqual(['day']);
    expect(rentals.bookingTone('disputed')).toBe('problem');
    expect(
      rentals.busyPeriods(
        [
          { from: 'a', to: 'b', free: 2 },
          { from: 'b', to: 'c', free: 1 },
        ],
        2,
      ),
    ).toEqual([{ from: 'b', to: 'c', free: 1 }]);
  });
});

describe('the machine’s page', () => {
  it('shows the offer, what is taken and the ask form; the price once asked', async () => {
    api.GET.mockImplementation(async (path: string) =>
      path.endsWith('/availability')
        ? {
            data: {
              segments: [
                { from: '2026-12-01T03:30:00.000Z', to: '2026-12-02T03:30:00.000Z', free: 1 },
              ],
            },
          }
        : { data: machine, response: { status: 200 } },
    );
    api.POST.mockResolvedValue({ data: quote });
    const html = renderToStaticMarkup(
      await MachinePage({
        params: Promise.resolve({ id: MACHINE }),
        searchParams: Promise.resolve({ ...ASK, bogus: 'x' }),
      }),
    );
    expect(html).toContain('An operator can come with it, at ₹1,500 a day');
    expect(html).toContain('1 of 2 free');
    expect(html).toContain('data-slot="ask-form"');
    expect(api.POST).toHaveBeenCalledWith('/v1/rentals/equipment/{id}/quote', {
      params: { path: { id: MACHINE } },
      body: expect.objectContaining({ unit: 'day', quantity: 1 }),
    });
    expect(html).toContain('data-slot="quote"');
    expect(html).toContain('₹38,000');
    expect(html).toContain('name="startsAt" value="2026-12-01T09:00"');
    expect(html).toMatch(/name="idempotencyKey" value="[0-9a-f-]{36}"/);
  });

  it('says core-api’s refusal of the price and offers no ask', async () => {
    api.GET.mockImplementation(async (path: string) =>
      path.endsWith('/availability')
        ? { data: { segments: [] } }
        : { data: machine, response: { status: 200 } },
    );
    api.POST.mockResolvedValue({ error: { error: { code: 'RENTAL_NOTICE_TOO_SHORT' } } });
    const html = renderToStaticMarkup(
      await MachinePage({
        params: Promise.resolve({ id: MACHINE }),
        searchParams: Promise.resolve(ASK),
      }),
    );
    expect(html).toContain('starts too soon');
    expect(html).not.toContain('data-slot="quote"');
    expect(html).toContain('All its units are free');
  });
});

describe('a hire’s page', () => {
  it('offers the deposit’s checkout while it is due, and cancelling', async () => {
    api.GET.mockImplementation(async (path: string) =>
      path.startsWith('/v1/rentals/bookings')
        ? { data: detail(), response: { status: 200 } }
        : { data: machine, response: { status: 200 } },
    );
    const html = renderToStaticMarkup(
      await HirePage({
        params: Promise.resolve({ id: BOOKING }),
        searchParams: Promise.resolve({ notice: 'rental_asked' }),
      }),
    );
    expect(html).toContain('data-slot="pay-deposit"');
    expect(html).toContain('/pay/mock/order_mock_abc123');
    expect(html).toContain(encodeURIComponent(`/account/rentals/${BOOKING}`));
    expect(html).toContain('Cancel this hire');
    expect(html).toContain('The owner confirms or declines');
  });

  it('asks the renter to answer the owner’s claim after the return', async () => {
    const records: Detail['records'] = [
      {
        id: 'rqr_0123456789ABCDEFGHJKMNPQRS',
        kind: 'return',
        recordedBy: 'usr_owner',
        recordedAt: '2026-12-04T05:00:00.000Z',
        condition: 'damaged',
        hoursRun: 30,
        vehicleClass: null,
        vehicleLast4: null,
        note: null,
        photoMediaIds: ['med_0123456789ABCDEFGHJKMNPQRS'],
        claimPaise: '500000',
        claimNote: 'Bent bucket',
      },
    ];
    api.GET.mockImplementation(async (path: string) =>
      path.startsWith('/v1/rentals/bookings')
        ? { data: detail({ status: 'returned' }, { records }), response: { status: 200 } }
        : { data: machine, response: { status: 200 } },
    );
    const html = renderToStaticMarkup(
      await HirePage({
        params: Promise.resolve({ id: BOOKING }),
        searchParams: Promise.resolve({}),
      }),
    );
    expect(html).toContain('data-slot="claim-answer"');
    expect(html).toContain('₹5,000: Bent bucket');
    expect(html).not.toContain('Cancel this hire');
  });

  it('is not found for another person’s hire', async () => {
    api.GET.mockResolvedValue({ data: undefined, response: { status: 404 } });
    await expect(
      HirePage({ params: Promise.resolve({ id: BOOKING }), searchParams: Promise.resolve({}) }),
    ).rejects.toThrow('not found');
  });

  it('lists the hires, the renter’s turn first', async () => {
    api.GET.mockImplementation(async (path: string) =>
      path === '/v1/rentals/bookings'
        ? {
            data: {
              bookings: [
                booking({ id: 'rqb_0123456789ABCDEFGHJKMNPQ02', status: 'settled' }),
                booking(),
              ],
            },
          }
        : { data: machine },
    );
    const html = renderToStaticMarkup(await RentalsPage({ searchParams: Promise.resolve({}) }));
    const order = [...html.matchAll(/href="\/account\/rentals\/(rqb_\w+)"/g)].map((m) => m[1]);
    expect(order).toEqual([BOOKING, 'rqb_0123456789ABCDEFGHJKMNPQ02']);
    expect(html).toContain('Pay the deposit');
  });
});

describe('the actions', () => {
  it('asks the owner with the form’s key and opens the hire', async () => {
    api.POST.mockResolvedValue({ data: booking({ status: 'requested' }) });
    expect(
      await landed(actions.askForRental(form({ ...ASK, machineId: MACHINE, idempotencyKey: KEY }))),
    ).toBe(`redirect /account/rentals/${BOOKING}?notice=rental_asked`);
    expect(api.POST).toHaveBeenCalledWith('/v1/rentals/equipment/{id}/bookings', {
      params: { path: { id: MACHINE } },
      headers: { 'idempotency-key': KEY },
      body: expect.objectContaining({ startsAt: '2026-12-01T03:30:00.000Z' }),
    });
  });

  it('refuses an ask without a key or with a bad period, and says core-api’s refusal', async () => {
    expect(await landed(actions.askForRental(form({ ...ASK, machineId: MACHINE })))).toBe(
      `redirect /account/rentals/machines/${MACHINE}?error=rental_form`,
    );
    expect(
      await landed(
        actions.askForRental(
          form({ ...ASK, endsAt: 'x', machineId: MACHINE, idempotencyKey: KEY }),
        ),
      ),
    ).toBe(`redirect /account/rentals/machines/${MACHINE}?error=rental_period`);
    expect(api.POST).not.toHaveBeenCalled();
    api.POST.mockResolvedValue({ error: { error: { code: 'RENTAL_OWN_EQUIPMENT' } } });
    expect(
      await landed(actions.askForRental(form({ ...ASK, machineId: MACHINE, idempotencyKey: KEY }))),
    ).toBe(`redirect /account/rentals/machines/${MACHINE}?error=RENTAL_OWN_EQUIPMENT`);
  });

  it('cancels, accepts and disputes with a reason', async () => {
    api.POST.mockResolvedValue({ data: booking() });
    expect(await landed(actions.cancelRental(form({ bookingId: BOOKING, reason: 'no' })))).toBe(
      `redirect /account/rentals/${BOOKING}?error=rental_reason`,
    );
    expect(
      await landed(actions.cancelRental(form({ bookingId: BOOKING, reason: 'Plans changed' }))),
    ).toBe(`redirect /account/rentals/${BOOKING}?notice=rental_cancelled`);
    expect(await landed(actions.acceptRentalClaim(form({ bookingId: BOOKING })))).toBe(
      `redirect /account/rentals/${BOOKING}?notice=rental_claim_accepted`,
    );
    expect(
      await landed(
        actions.disputeRentalClaim(form({ bookingId: BOOKING, reason: 'It was bent already' })),
      ),
    ).toBe(`redirect /account/rentals/${BOOKING}?notice=rental_disputed`);
    expect(await landed(actions.acceptRentalClaim(form({ bookingId: '../x' })))).toBe(
      'redirect /account/rentals',
    );
  });
});
