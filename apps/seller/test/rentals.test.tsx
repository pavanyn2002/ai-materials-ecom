// Machines for hire in Seller Hub (docs/design/equipment-rental.md §3, §4; TX-06 screens): the
// forms read into core-api's bodies (rupees to paise, India times to instants, the photos), what
// the owner may do on a booking in each state, the pages (the owner's turn first, a request to
// confirm or decline, the handover and return forms, a member's read-only view) and the actions
// sending each form to its route. The session, core-api and the redirect are faked.
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  blockFrom,
  claimOf,
  errorOf,
  handoverFrom,
  istInstant,
  istLocal,
  machineFrom,
  noticeOf,
  ownerMoves,
  photosFrom,
  ratesText,
  reasonFrom,
  returnFrom,
  type Booking,
  type Detail,
  type Machine,
} from '../src/lib/rentals';

const fake = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  put: vi.fn(),
  del: vi.fn(),
  isOwner: true,
  org: 'org_0123456789ABCDEFGHJKMNPQRS',
}));

vi.mock('server-only', () => ({}));
vi.mock('next/navigation', () => ({
  redirect: (to: string) => {
    throw new Error(`redirect ${to}`);
  },
  notFound: () => {
    throw new Error('not found');
  },
}));
vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock('../src/lib/session', () => ({
  requireSeller: async () => ({ token: 't', org: { id: fake.org }, isOwner: fake.isOwner }),
  requireOwner: async (next: string) => {
    if (!fake.isOwner) throw new Error(`redirect ${next}?error=owners_only`);
    return { token: 't', org: { id: fake.org }, isOwner: true };
  },
  coreApi: () => ({ GET: fake.get, POST: fake.post, PUT: fake.put, DELETE: fake.del }),
}));

const actions = await import('../src/app/(hub)/rentals/actions');
const { default: RentalsPage } = await import('../src/app/(hub)/rentals/page');
const { default: BookingPage } = await import('../src/app/(hub)/rentals/bookings/[id]/page');

const MACHINE = 'rqe_0123456789ABCDEFGHJKMNPQRS';
const BOOKING = 'rqb_0123456789ABCDEFGHJKMNPQRS';
const LATER = 'rqb_0123456789ABCDEFGHJKMNPQ02';
const PHOTO = 'med_0123456789ABCDEFGHJKMNPQRS';

const machine = (over: Partial<Machine> = {}): Machine => ({
  id: MACHINE,
  ownerOrgId: fake.org,
  kind: 'excavator',
  title: 'JCB 3DX',
  description: null,
  makeModel: null,
  city: 'Bengaluru',
  locationNote: null,
  units: 2,
  rateHourPaise: '90000',
  rateDayPaise: '600000',
  rateMonthPaise: null,
  depositPaise: '2000000',
  operatorAvailable: false,
  operatorRateDayPaise: null,
  selfPickup: true,
  delivers: false,
  transportVehicle: null,
  status: 'listed',
  version: 1,
  createdAt: '2026-11-20T06:00:00.000Z',
  updatedAt: '2026-11-20T06:00:00.000Z',
  ...over,
});

const booking = (over: Partial<Booking> = {}): Booking => ({
  id: BOOKING,
  equipmentId: MACHINE,
  ownerOrgId: fake.org,
  status: 'requested',
  quantity: 1,
  startsAt: '2026-12-01T03:30:00.000Z',
  endsAt: '2026-12-04T03:30:00.000Z',
  billingUnit: 'day',
  withOperator: false,
  handoverMode: 'pickup',
  siteAddress: null,
  note: 'Foundation digging',
  quote: {
    unit: 'day',
    unitCount: 3,
    unitPricePaise: '600000',
    rentPaise: '1800000',
    operatorDays: 0,
    operatorPaise: '0',
    depositPaise: '2000000',
    totalPaise: '3800000',
  },
  deposit: {
    amountPaise: '2000000',
    dueAt: null,
    paidAt: null,
    refundedPaise: '0',
    retainedPaise: '0',
    checked: true,
    checkout: null,
  },
  declineReason: null,
  cancelledBy: null,
  cancelReason: null,
  requestedAt: '2026-11-25T06:00:00.000Z',
  confirmedAt: null,
  endedAt: null,
  version: 1,
  ...over,
});

const detail = (over: Partial<Booking> = {}, extra: Partial<Detail> = {}): Detail => ({
  booking: booking(over),
  records: [],
  dispute: null,
  ...extra,
});

const reader = (fields: Record<string, string>) => (name: string) => fields[name] ?? '';
const form = (fields: Record<string, string | string[]>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) {
    for (const value of Array.isArray(v) ? v : [v]) f.append(k, value);
  }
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

const MACHINE_FORM = {
  kind: 'excavator',
  title: 'JCB 3DX',
  units: '2',
  rateHour: '900',
  rateDay: '6000',
  rateMonth: '',
  deposit: '20000',
  selfPickup: 'on',
};

beforeEach(() => {
  fake.get.mockReset();
  fake.post.mockReset();
  fake.put.mockReset();
  fake.del.mockReset();
  fake.isOwner = true;
});

describe('the forms', () => {
  it('reads a machine into paise, an operator rate only with an operator', () => {
    const body = machineFrom(reader({ ...MACHINE_FORM, operatorRateDay: '1500' }));
    expect(body).toMatchObject({
      kind: 'excavator',
      units: 2,
      rateHourPaise: '90000',
      rateDayPaise: '600000',
      rateMonthPaise: null,
      depositPaise: '2000000',
      operatorAvailable: false,
      operatorRateDayPaise: null,
      selfPickup: true,
      delivers: false,
      transportVehicle: null,
    });
    expect(machineFrom(reader({ ...MACHINE_FORM, deposit: '0' }))).toMatchObject({
      depositPaise: '0',
    });
  });

  it('refuses a machine without a kind, name, units, a handover or with a bad amount', () => {
    expect(machineFrom(reader({ ...MACHINE_FORM, kind: 'Bad Kind' }))).toEqual({
      problem: 'rental_kind',
    });
    expect(machineFrom(reader({ ...MACHINE_FORM, title: '' }))).toEqual({
      problem: 'rental_title',
    });
    expect(machineFrom(reader({ ...MACHINE_FORM, units: '0' }))).toEqual({
      problem: 'rental_units',
    });
    expect(machineFrom(reader({ ...MACHINE_FORM, rateDay: 'six thousand' }))).toEqual({
      problem: 'rental_amount',
    });
    expect(machineFrom(reader({ ...MACHINE_FORM, selfPickup: '' }))).toEqual({
      problem: 'rental_handover',
    });
  });

  it('reads India time as an instant and back, refusing a date the calendar lacks', () => {
    expect(istInstant('2026-12-01T09:00')).toBe('2026-12-01T03:30:00.000Z');
    expect(istLocal('2026-12-01T03:30:00.000Z')).toBe('2026-12-01T09:00');
    expect(istInstant('2026-02-31T09:00')).toBeNull();
    expect(istInstant('tomorrow')).toBeNull();
  });

  it('reads a block, refusing an end before its start', () => {
    expect(
      blockFrom(
        reader({
          startsAt: '2026-12-01T09:00',
          endsAt: '2026-12-02T09:00',
          units: '1',
          reason: 'Servicing',
        }),
      ),
    ).toEqual({
      startsAt: '2026-12-01T03:30:00.000Z',
      endsAt: '2026-12-02T03:30:00.000Z',
      units: 1,
      reason: 'Servicing',
    });
    expect(
      blockFrom(
        reader({
          startsAt: '2026-12-02T09:00',
          endsAt: '2026-12-01T09:00',
          units: '1',
          reason: 'x',
        }),
      ),
    ).toEqual({ problem: 'rental_period' });
  });

  it('needs a reason of 3 characters or more', () => {
    expect(reasonFrom(reader({ reason: 'ok' }))).toEqual({ problem: 'rental_reason' });
    expect(reasonFrom(reader({ reason: 'Machine broke down' }))).toEqual({
      reason: 'Machine broke down',
    });
  });

  it('takes media ids only, once each, and none while one is uploading', () => {
    expect(photosFrom([PHOTO, PHOTO], false)).toEqual([PHOTO]);
    expect(photosFrom([], false)).toEqual({ problem: 'rental_photos' });
    expect(photosFrom(['../x'], false)).toEqual({ problem: 'form' });
    expect(photosFrom([PHOTO], true)).toEqual({ problem: 'photos_uploading' });
  });

  it('reads a handover with only the last four of the vehicle', () => {
    expect(
      handoverFrom(reader({ condition: 'good', vehicleClass: 'truck', vehicleLast4: 'ab12' }), [
        PHOTO,
      ]),
    ).toEqual({
      condition: 'good',
      hoursRun: null,
      vehicleClass: 'truck',
      vehicleLast4: 'AB12',
      note: null,
      photoMediaIds: [PHOTO],
    });
    expect(handoverFrom(reader({ condition: 'good', vehicleLast4: 'KA01AB' }), [PHOTO])).toEqual({
      problem: 'rental_vehicle',
    });
    expect(handoverFrom(reader({ condition: 'good', hoursRun: '1.5' }), [PHOTO])).toEqual({
      problem: 'rental_hours',
    });
  });

  it('holds a claim to the deposit and asks what it is for', () => {
    const base = { condition: 'damaged', hoursRun: '30' };
    expect(
      returnFrom(reader({ ...base, claim: '5000', claimNote: 'Bent bucket' }), [PHOTO], '2000000'),
    ).toMatchObject({
      hoursRun: 30,
      claimPaise: '500000',
      claimNote: 'Bent bucket',
    });
    expect(
      returnFrom(reader({ ...base, claim: '20001', claimNote: 'x' }), [PHOTO], '2000000'),
    ).toEqual({
      problem: 'rental_claim',
    });
    expect(returnFrom(reader({ ...base, claim: '100' }), [PHOTO], '2000000')).toEqual({
      problem: 'rental_claim_note',
    });
    expect(returnFrom(reader({ ...base, claimNote: 'ignored' }), [PHOTO], '2000000')).toMatchObject(
      {
        claimPaise: null,
        claimNote: null,
      },
    );
  });
});

describe('what the owner may do', () => {
  it('follows the booking’s state, and a member only reads', () => {
    expect(ownerMoves({ status: 'requested' }, false, true)).toMatchObject({
      confirm: true,
      decline: true,
      cancel: true,
      handover: false,
    });
    expect(ownerMoves({ status: 'confirmed' }, false, true)).toMatchObject({
      handover: true,
      cancel: true,
    });
    expect(ownerMoves({ status: 'on_hire' }, false, true)).toMatchObject({
      takeBack: true,
      cancel: false,
    });
    expect(ownerMoves({ status: 'returned' }, true, true).settle).toBe(true);
    expect(ownerMoves({ status: 'returned' }, false, true).settle).toBe(false);
    expect(Object.values(ownerMoves({ status: 'requested' }, false, false))).not.toContain(true);
  });

  it('finds the return’s claim, says rates and words by code only', () => {
    expect(claimOf([])).toBeNull();
    expect(ratesText(machine())).toBe('₹900 an hour · ₹6,000 a day');
    expect(ratesText(machine({ rateHourPaise: null, rateDayPaise: null }))).toBe('No rate yet');
    expect(noticeOf('settled')).toMatch(/Settled/);
    expect(noticeOf('toString')).toBeUndefined();
    expect(errorOf('RENTAL_UNITS_TAKEN')).toMatch(/booked/);
    expect(errorOf('SOMETHING_NEW')).toBe('That did not work. Try again.');
    expect(errorOf(undefined)).toBeUndefined();
  });
});

describe('the pages', () => {
  it('lists the machines and the bookings, those waiting for the owner first', async () => {
    fake.get.mockImplementation(async (path: string) =>
      path.endsWith('/equipment')
        ? { data: { equipment: [machine()] } }
        : {
            data: {
              bookings: [
                booking({ id: LATER, status: 'settled', startsAt: '2026-11-01T03:30:00.000Z' }),
                booking(),
              ],
            },
          },
    );
    const html = renderToStaticMarkup(
      await RentalsPage({ searchParams: Promise.resolve({ notice: 'machine_listed' }) }),
    );
    expect(html).toContain('Listed: renters can find it');
    expect(html).toContain(`href="/rentals/machines/${MACHINE}"`);
    expect(html).toContain('Add a machine');
    const order = [...html.matchAll(/href="\/rentals\/bookings\/(rqb_\w+)"/g)].map((m) => m[1]);
    expect(order).toEqual([BOOKING, LATER]);
  });

  it('offers an owner confirm and decline on a request; a member sees no form', async () => {
    fake.get.mockImplementation(async (path: string) =>
      path.endsWith('/equipment')
        ? { data: { equipment: [machine()] }, response: { status: 200 } }
        : { data: detail(), response: { status: 200 } },
    );
    const page = () =>
      BookingPage({ params: Promise.resolve({ id: BOOKING }), searchParams: Promise.resolve({}) });
    const owner = renderToStaticMarkup(await page());
    expect(owner).toContain('Confirm the booking');
    expect(owner).toContain('Why you decline');
    expect(owner).toContain('Foundation digging');
    fake.isOwner = false;
    const member = renderToStaticMarkup(await page());
    expect(member).not.toContain('<form');
  });

  it('shows the return form with the deposit on hire, and a recorded claim', async () => {
    fake.get.mockImplementation(async (path: string) =>
      path.endsWith('/equipment')
        ? { data: { equipment: [machine()] }, response: { status: 200 } }
        : { data: detail({ status: 'on_hire' }), response: { status: 200 } },
    );
    const html = renderToStaticMarkup(
      await BookingPage({
        params: Promise.resolve({ id: BOOKING }),
        searchParams: Promise.resolve({}),
      }),
    );
    expect(html).toContain('data-slot="return-form"');
    expect(html).toContain('up to ₹20,000');
  });

  it('is not found for another business’s booking or a bad id', async () => {
    fake.get.mockResolvedValue({ data: undefined, response: { status: 404 } });
    await expect(
      BookingPage({ params: Promise.resolve({ id: BOOKING }), searchParams: Promise.resolve({}) }),
    ).rejects.toThrow('not found');
    await expect(
      BookingPage({ params: Promise.resolve({ id: 'x' }), searchParams: Promise.resolve({}) }),
    ).rejects.toThrow('not found');
  });
});

describe('the actions', () => {
  it('adds a machine as a draft and opens it', async () => {
    fake.post.mockResolvedValue({ data: { id: MACHINE } });
    expect(await landed(actions.addMachine(form(MACHINE_FORM)))).toBe(
      `redirect /rentals/machines/${MACHINE}?notice=machine_added`,
    );
    expect(fake.post).toHaveBeenCalledWith('/v1/orgs/{orgId}/rentals/equipment', {
      params: { path: { orgId: fake.org } },
      body: expect.objectContaining({ rateDayPaise: '600000' }),
    });
  });

  it('refuses a bad form before core-api, and a member', async () => {
    expect(await landed(actions.addMachine(form({ ...MACHINE_FORM, units: 'x' })))).toBe(
      'redirect /rentals/new?error=rental_units',
    );
    fake.isOwner = false;
    expect(await landed(actions.confirmBooking(form({ bookingId: BOOKING })))).toContain(
      'error=owners_only',
    );
    expect(await landed(actions.confirmBooking(form({ bookingId: '../x' })))).toBe(
      'redirect /rentals?error=form',
    );
    expect(fake.post).not.toHaveBeenCalled();
  });

  it('confirms a booking and says core-api’s refusal in the page', async () => {
    fake.post.mockResolvedValueOnce({ data: booking({ status: 'awaiting_deposit' }) });
    expect(await landed(actions.confirmBooking(form({ bookingId: BOOKING })))).toBe(
      `redirect /rentals/bookings/${BOOKING}?notice=booking_confirmed`,
    );
    fake.post.mockResolvedValueOnce({ error: { error: { code: 'RENTAL_UNITS_TAKEN' } } });
    expect(await landed(actions.confirmBooking(form({ bookingId: BOOKING })))).toBe(
      `redirect /rentals/bookings/${BOOKING}?error=RENTAL_UNITS_TAKEN`,
    );
  });

  it('records a handover with its photos', async () => {
    fake.post.mockResolvedValue({ data: booking({ status: 'on_hire' }) });
    expect(
      await landed(
        actions.recordHandover(form({ bookingId: BOOKING, condition: 'good', photoIds: [PHOTO] })),
      ),
    ).toBe(`redirect /rentals/bookings/${BOOKING}?notice=handed_over`);
    expect(fake.post).toHaveBeenCalledWith('/v1/orgs/{orgId}/rentals/bookings/{id}/handover', {
      params: { path: { orgId: fake.org, id: BOOKING } },
      body: expect.objectContaining({ condition: 'good', photoMediaIds: [PHOTO] }),
    });
  });

  it('holds a return’s claim to the deposit read from core-api, never the form', async () => {
    fake.get.mockResolvedValue({ data: detail({ status: 'on_hire' }) });
    const run = actions.recordReturn(
      form({
        bookingId: BOOKING,
        condition: 'damaged',
        photoIds: [PHOTO],
        claim: '25000',
        claimNote: 'Cracked boom',
        depositPaise: '99999999',
      }),
    );
    expect(await landed(run)).toBe(`redirect /rentals/bookings/${BOOKING}?error=rental_claim`);
    expect(fake.post).not.toHaveBeenCalled();
  });

  it('changes a machine’s state and edits it under its version', async () => {
    fake.post.mockResolvedValue({ data: machine() });
    expect(
      await landed(actions.setMachineStatus(form({ machineId: MACHINE, status: 'paused' }))),
    ).toBe(`redirect /rentals/machines/${MACHINE}?notice=machine_paused`);
    expect(
      await landed(actions.setMachineStatus(form({ machineId: MACHINE, status: 'draft' }))),
    ).toBe(`redirect /rentals/machines/${MACHINE}?error=form`);
    fake.put.mockResolvedValue({ data: machine({ version: 2 }) });
    expect(
      await landed(
        actions.editMachine(form({ ...MACHINE_FORM, machineId: MACHINE, version: '1' })),
      ),
    ).toBe(`redirect /rentals/machines/${MACHINE}?notice=machine_saved`);
    expect(fake.put.mock.calls[0]![1].body.version).toBe(1);
  });
});
