// Equipment hire in Ops (docs/design/equipment-rental.md §3, §4, I9; TX-06 screens): the decision
// form read safely (a split held under the deposit, a reason), the list's state filter, the
// booking page (the decision form for staff who may decide, read-only for the others) and the
// action (its permission, the deposit read again from core-api, the dispute matched to the
// booking). The session, core-api and the redirect are faked.
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Detail } from '../src/lib/rentals';

const BOOKING = 'rqb_0123456789ABCDEFGHJKMNPQRS';
const DISPUTE = 'rqd_0123456789ABCDEFGHJKMNPQRS';
const OTHER = 'rqd_0123456789ABCDEFGHJKMNPQ02';
const api = { GET: vi.fn(), POST: vi.fn() };
const permissions = { list: ['commerce:read', 'commerce:claims:resolve'] };

vi.mock('server-only', () => ({}));
vi.mock('next/navigation', () => ({
  redirect: (to: string) => {
    throw new Error(`redirect:${to}`);
  },
  notFound: () => {
    throw new Error('not found');
  },
}));
vi.mock('../src/lib/server', () => ({
  coreApi: () => api,
  requireStaff: async () => ({
    token: 'tok',
    userId: 'usr_1',
    displayName: null,
    roles: ['ops'],
    permissions: permissions.list,
  }),
  can: (staff: { permissions: string[] }, p: string) => staff.permissions.includes(p),
}));

const { claimOf, readDecision, statusOf } = await import('../src/lib/rentals');
const { decideRentalDispute } = await import('../src/app/(shell)/marketplace/rentals/actions');
const { default: BookingPage } = await import('../src/app/(shell)/marketplace/rentals/[id]/page');
const { default: ListPage } = await import('../src/app/(shell)/marketplace/rentals/page');
const { errorText, noticeText } = await import('../src/lib/messages');

const detail = (status: Detail['booking']['status'] = 'disputed'): Detail => ({
  booking: {
    id: BOOKING,
    equipmentId: 'rqe_0123456789ABCDEFGHJKMNPQRS',
    ownerOrgId: 'org_0123456789ABCDEFGHJKMNPQRS',
    status,
    quantity: 1,
    startsAt: '2026-12-01T03:30:00.000Z',
    endsAt: '2026-12-04T03:30:00.000Z',
    billingUnit: 'day',
    withOperator: false,
    handoverMode: 'delivery',
    siteAddress: '12, 4th Cross, HSR Layout',
    note: null,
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
      paidAt: '2026-11-30T06:00:00.000Z',
      refundedPaise: '0',
      retainedPaise: '0',
      checked: true,
      checkout: null,
    },
    declineReason: null,
    cancelledBy: null,
    cancelReason: null,
    requestedAt: '2026-11-25T06:00:00.000Z',
    confirmedAt: '2026-11-25T07:00:00.000Z',
    endedAt: null,
    version: 4,
  },
  records: [
    {
      id: 'rqr_0123456789ABCDEFGHJKMNPQRS',
      kind: 'return',
      recordedBy: 'usr_owner',
      recordedAt: '2026-12-04T05:00:00.000Z',
      condition: 'damaged',
      hoursRun: 31,
      vehicleClass: 'truck',
      vehicleLast4: 'AB12',
      note: null,
      photoMediaIds: ['med_0123456789ABCDEFGHJKMNPQRS'],
      claimPaise: '500000',
      claimNote: 'Bent bucket teeth',
    },
  ],
  dispute: {
    id: DISPUTE,
    bookingId: BOOKING,
    reason: 'The teeth were bent before we got it',
    raisedAt: '2026-12-04T09:00:00.000Z',
    outcome: null,
    retainedPaise: null,
    decisionNote: null,
    decidedAt: null,
  },
});

const form = (fields: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  return f;
};
const DECIDE = {
  bookingId: BOOKING,
  disputeId: DISPUTE,
  outcome: 'split',
  split: '2500',
  note: 'Teeth were worn already',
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
  permissions.list = ['commerce:read', 'commerce:claims:resolve'];
});

describe('the decision form', () => {
  it('reads a split as paise under the deposit, with a reason', () => {
    expect(readDecision(form(DECIDE), '2000000')).toEqual({
      id: DISPUTE,
      bookingId: BOOKING,
      body: { outcome: 'split', splitPaise: '250000', note: 'Teeth were worn already' },
    });
    expect(readDecision(form({ ...DECIDE, outcome: 'renter', split: 'x' }), '2000000')).toEqual({
      id: DISPUTE,
      bookingId: BOOKING,
      body: { outcome: 'renter', splitPaise: null, note: 'Teeth were worn already' },
    });
  });

  it('refuses a split of nothing or of the whole deposit, no reason, or a bad id', () => {
    expect(readDecision(form({ ...DECIDE, split: '20000' }), '2000000')).toBe('rental_split');
    expect(readDecision(form({ ...DECIDE, split: '0' }), '2000000')).toBe('rental_split');
    expect(readDecision(form({ ...DECIDE, note: 'no' }), '2000000')).toBe('rental_note');
    expect(readDecision(form({ ...DECIDE, disputeId: 'rqd_x' }), '2000000')).toBe('form');
    expect(readDecision(form({ ...DECIDE, outcome: 'both' }), '2000000')).toBe('form');
  });

  it('knows the states and the claim; its words exist', () => {
    expect(statusOf('disputed')).toBe('disputed');
    expect(statusOf('toString')).toBeUndefined();
    expect(claimOf(detail().records)?.claimPaise).toBe('500000');
    expect(noticeText('rental_dispute_decided')).toMatch(/refunded/);
    expect(errorText('rental_split')).toMatch(/split/);
  });
});

describe('the pages', () => {
  it('offers the decision on an open dispute to staff who may decide', async () => {
    api.GET.mockResolvedValue({ data: detail(), response: { status: 200 } });
    const page = () =>
      BookingPage({ params: Promise.resolve({ id: BOOKING }), searchParams: Promise.resolve({}) });
    const html = renderToStaticMarkup(await page());
    expect(html).toContain('data-slot="decide-dispute"');
    expect(html).toContain('The teeth were bent before we got it');
    expect(html).toContain('value="5000"');
    permissions.list = ['commerce:read'];
    expect(renderToStaticMarkup(await page())).not.toContain('data-slot="decide-dispute"');
  });

  it('is not found without the read permission', async () => {
    permissions.list = [];
    await expect(
      BookingPage({ params: Promise.resolve({ id: BOOKING }), searchParams: Promise.resolve({}) }),
    ).rejects.toThrow('not found');
    await expect(ListPage({ searchParams: Promise.resolve({}) })).rejects.toThrow('not found');
  });

  it('lists the disputes and the bookings in the state asked for', async () => {
    api.GET.mockImplementation(async (path: string) =>
      path === '/admin/rentals/disputes'
        ? { data: { disputes: [detail().dispute] } }
        : { data: { bookings: [detail().booking] } },
    );
    const html = renderToStaticMarkup(
      await ListPage({ searchParams: Promise.resolve({ status: 'disputed' }) }),
    );
    expect(api.GET).toHaveBeenCalledWith('/admin/rentals/bookings', {
      params: { query: { status: 'disputed' } },
    });
    expect(html).toContain('data-slot="rental-dispute"');
    expect(html).toContain(`href="/marketplace/rentals/${BOOKING}"`);
  });
});

describe('the action', () => {
  it('decides with the split and comes back to the booking', async () => {
    api.GET.mockResolvedValue({ data: detail() });
    api.POST.mockResolvedValue({ data: detail('settled').booking });
    expect(await landed(decideRentalDispute(form(DECIDE)))).toBe(
      `redirect:/marketplace/rentals/${BOOKING}?notice=rental_dispute_decided`,
    );
    expect(api.POST).toHaveBeenCalledWith('/admin/rentals/disputes/{id}/decide', {
      params: { path: { id: DISPUTE } },
      body: { outcome: 'split', splitPaise: '250000', note: 'Teeth were worn already' },
    });
  });

  it('refuses staff who may not decide, and a dispute of another booking', async () => {
    permissions.list = ['commerce:read'];
    expect(await landed(decideRentalDispute(form(DECIDE)))).toBe(
      `redirect:/marketplace/rentals/${BOOKING}?error=forbidden`,
    );
    permissions.list = ['commerce:read', 'commerce:claims:resolve'];
    api.GET.mockResolvedValue({ data: detail() });
    expect(await landed(decideRentalDispute(form({ ...DECIDE, disputeId: OTHER })))).toBe(
      `redirect:/marketplace/rentals/${BOOKING}?error=form`,
    );
    expect(api.POST).not.toHaveBeenCalled();
  });

  it('says core-api’s refusal by its code', async () => {
    api.GET.mockResolvedValue({ data: detail() });
    api.POST.mockResolvedValue({ error: { error: { code: 'RENTAL_AMOUNT_INVALID' } } });
    expect(await landed(decideRentalDispute(form(DECIDE)))).toBe(
      `redirect:/marketplace/rentals/${BOOKING}?error=RENTAL_AMOUNT_INVALID`,
    );
  });
});
