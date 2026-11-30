// Shipments, holidays and parcel sizes in Ops (logistics.md §3, §4; ops-logistics-finance.md,
// FS-04): the forms read into core-api's bodies, the steps each state allows, the pages as they
// render for staff who read and who manage, and the actions calling core-api as the staff member
// (and refusing staff who only read). The session, core-api and the redirect are faked.
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Shipment } from '../src/lib/marketplace';

const api = { GET: vi.fn(), POST: vi.fn(), PUT: vi.fn(), DELETE: vi.fn() };
const viewer = { permissions: ['logistics:read', 'logistics:manage', 'catalogue:read'] };

vi.mock('server-only', () => ({}));
vi.mock('next/navigation', () => ({
  redirect: vi.fn((to: string) => {
    throw new Error(`redirect:${to}`);
  }),
  notFound: () => {
    throw new Error('not found');
  },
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

const lib = await import('../src/lib/logistics');
const actions = await import('../src/app/(shell)/marketplace/shipments/actions');
const settingsActions = await import('../src/app/(shell)/marketplace/logistics/actions');
const { default: ShipmentsPage } = await import('../src/app/(shell)/marketplace/shipments/page');
const { default: ShipmentPage } =
  await import('../src/app/(shell)/marketplace/shipments/[id]/page');
const { default: SettingsPage } = await import('../src/app/(shell)/marketplace/logistics/page');
const { MODULES } = await import('../src/modules');

const SHP = 'shp_01M4T000000000000000000001';
const VAR_A = 'var_01M4T00000000000000000000A';
const VAR_B = 'var_01M4T00000000000000000000B';
const ORG = 'org_01M4T000000000000000000001';
const ORDER = 'mto_01M4T000000000000000000001';
const CAT = 'cat_01M4T000000000000000000001';

const form = (values: Record<string, string>) => {
  const data = new FormData();
  for (const [k, v] of Object.entries(values)) data.set(k, v);
  return data;
};

const address = (prefix: string) => ({
  [`${prefix}.name`]: 'Shree Tiles',
  [`${prefix}.line1`]: '12 Mysore Road',
  [`${prefix}.city`]: 'Bengaluru',
  [`${prefix}.state`]: 'ka',
  [`${prefix}.pincode`]: '560026',
  [`${prefix}.contactName`]: 'Ravi',
  [`${prefix}.contactPhone`]: '+91 98450 12345',
});

const createForm = {
  referenceKind: 'seller_order',
  referenceId: ORDER,
  sellerOrgId: ORG,
  ...address('pickup'),
  ...address('delivery'),
  'delivery.floor': '3rd',
  items: `${VAR_A} 4\n${VAR_B}, 2\n`,
  declaredValue: '₹60,000',
  leadDays: '2',
};

const shipment = (over: Partial<Shipment> = {}): Shipment => ({
  id: SHP,
  referenceKind: 'seller_order',
  referenceId: ORDER,
  sellerOrgId: ORG,
  status: 'quoted',
  provider: 'mock',
  awb: null,
  pickupPincode: '560026',
  deliveryPincode: '560034',
  items: [{ variantId: VAR_A, quantity: 4 }],
  weightGrams: 120_000,
  chargeableWeightGrams: 125_000,
  declaredValuePaise: '6000000',
  freight: {
    carrierRatePaise: '90000',
    marginBps: 0,
    freightPaise: '90000',
    gstRateBps: 1800,
    gstPaise: '16200',
    totalPaise: '106200',
  },
  leadDays: 1,
  transitDays: 2,
  readyDate: '2026-11-27',
  pickupDate: '2026-11-28',
  promisedDate: '2026-12-01',
  ewayBillNumber: null,
  ewayBillValidUntil: null,
  invoiceNumber: null,
  bookedAt: null,
  pickedUpAt: null,
  deliveredAt: null,
  returnedAt: null,
  cancelledAt: null,
  cancelReason: null,
  failureNote: null,
  vehicleClass: 'mini_truck',
  pickupCode: {
    required: false,
    state: 'none',
    expiresAt: null,
    attemptsLeft: 0,
    issuesLeft: 0,
    confirmedAt: null,
  } as unknown as Shipment['pickupCode'],
  createdAt: '2026-11-26T06:00:00.000Z',
  updatedAt: '2026-11-26T06:00:00.000Z',
  pickup: {
    name: 'Shree Tiles',
    line1: '12 Mysore Road',
    line2: null,
    city: 'Bengaluru',
    state: 'KA',
    pincode: '560026',
    contactName: 'Ravi',
    contactPhone: '9845012345',
  },
  delivery: {
    name: 'Site',
    line1: '4 HSR Layout',
    line2: null,
    city: 'Bengaluru',
    state: 'KA',
    pincode: '560034',
    contactName: 'Asha',
    contactPhone: '9845012346',
    floor: '3rd',
    note: null,
  },
  parcels: [
    {
      variantId: VAR_A,
      count: 4,
      weightGrams: 30_000,
      lengthMm: 600,
      widthMm: 600,
      heightMm: 100,
      source: 'category',
    },
  ],
  proof: null,
  timeline: [],
  ...over,
});

const ok = <T,>(data: T) => ({ data, error: undefined, response: { status: 200 } });
const refused = (code: string, status = 422) => ({
  data: undefined,
  error: { error: { code, message: code } },
  response: { status },
});
const caught = async (run: Promise<unknown>) => {
  try {
    await run;
  } catch (error) {
    return (error as Error).message;
  }
  return 'no redirect';
};

beforeEach(() => {
  for (const fn of Object.values(api)) fn.mockReset();
  viewer.permissions = ['logistics:read', 'logistics:manage', 'catalogue:read'];
});

describe('the forms', () => {
  it('reads a shipment for a reference into core-api’s body', () => {
    const read = lib.readCreate(form(createForm));
    expect(read).toEqual({
      ok: true,
      body: expect.objectContaining({
        referenceKind: 'seller_order',
        referenceId: ORDER,
        sellerOrgId: ORG,
        items: [
          { variantId: VAR_A, quantity: 4 },
          { variantId: VAR_B, quantity: 2 },
        ],
        declaredValuePaise: '6000000',
        leadDays: 2,
      }),
    });
    if (!read.ok) return;
    expect(read.body.pickup).toMatchObject({
      state: 'KA',
      contactPhone: '9845012345',
      line2: null,
    });
    expect(read.body.delivery).toMatchObject({ floor: '3rd', note: null });
  });

  it('refuses each part that core-api would refuse, with a code saying which', () => {
    const bad = (over: Record<string, string>) => lib.readCreate(form({ ...createForm, ...over }));
    expect(bad({ referenceId: 'x' })).toEqual({ ok: false, error: 'shipment_reference' });
    expect(bad({ referenceKind: 'toString' })).toEqual({ ok: false, error: 'shipment_reference' });
    expect(bad({ sellerOrgId: 'org_x' })).toEqual({ ok: false, error: 'shipment_seller' });
    expect(bad({ 'pickup.pincode': '060026' })).toEqual({ ok: false, error: 'shipment_address' });
    expect(bad({ 'delivery.contactPhone': '12345' })).toEqual({
      ok: false,
      error: 'shipment_address',
    });
    expect(bad({ items: `${VAR_A} 4\n${VAR_A} 1` })).toEqual({
      ok: false,
      error: 'shipment_items',
    });
    expect(bad({ items: `${VAR_A} 0` })).toEqual({ ok: false, error: 'shipment_items' });
    expect(bad({ declaredValue: '0' })).toEqual({ ok: false, error: 'shipment_value' });
    expect(bad({ leadDays: '61' })).toEqual({ ok: false, error: 'shipment_lead_days' });
    expect(lib.readCreate(form({ ...createForm, leadDays: '' }))).toMatchObject({ ok: true });
  });

  it('needs the seller’s e-way bill to book above ₹50,000, and none at or below (L3)', () => {
    expect(lib.needsEwayBill('5000000')).toBe(false);
    expect(lib.needsEwayBill('5000001')).toBe(true);
    expect(lib.readBook(form({}), '5000000')).toEqual({ ok: true, body: {} });
    expect(lib.readBook(form({}), '6000000')).toEqual({
      ok: false,
      error: 'EWAY_BILL_INVOICE_REQUIRED',
    });
    expect(lib.readBook(form({ ewayBillNumber: '1234 5678 9012' }), '6000000')).toEqual({
      ok: true,
      body: { ewayBillNumber: '123456789012' },
    });
    expect(lib.readBook(form({ ewayBillNumber: '12345' }), '100')).toEqual({
      ok: false,
      error: 'EWAY_BILL_INVALID',
    });
  });

  it('reads reasons, PIN codes, holidays and parcel sizes', () => {
    expect(lib.readReason(form({ reason: 'no' }))).toEqual({ ok: false, error: 'shipment_reason' });
    expect(lib.readReason(form({ reason: ' Seller has no stock ' }))).toEqual({
      ok: true,
      body: { reason: 'Seller has no stock' },
    });
    expect(lib.readPincodes('560026', ' 560034 ')).toEqual({
      pickupPincode: '560026',
      deliveryPincode: '560034',
    });
    expect(lib.readPincodes('56002', '560034')).toBeNull();
    expect(lib.readHoliday(form({ date: '2026-01-26', name: 'Republic Day' }))).toEqual({
      ok: true,
      body: { date: '2026-01-26', name: 'Republic Day' },
    });
    expect(lib.readHoliday(form({ date: '2026-02-30', name: 'No such day' }))).toEqual({
      ok: false,
      error: 'holiday_date',
    });
    expect(lib.readHoliday(form({ date: '2026-01-26', name: 'R' }))).toEqual({
      ok: false,
      error: 'holiday_name',
    });
    expect(
      lib.readParcel(
        form({
          categoryId: CAT,
          weightKg: '25.5',
          lengthMm: '600',
          widthMm: '600',
          heightMm: '80',
        }),
      ),
    ).toEqual({
      ok: true,
      body: {
        categoryId: CAT,
        size: { weightGrams: 25_500, lengthMm: 600, widthMm: 600, heightMm: 80 },
      },
    });
    expect(
      lib.readParcel(
        form({ categoryId: CAT, weightKg: '0', lengthMm: '1', widthMm: '1', heightMm: '1' }),
      ),
    ).toEqual({ ok: false, error: 'parcel_size' });
    expect(lib.readParcel(form({ categoryId: 'cat_x' }))).toEqual({
      ok: false,
      error: 'parcel_category',
    });
  });

  it('takes a year from 2020 to 2100, else this IST year', () => {
    const newYearsEveIst = new Date('2026-12-31T19:00:00.000Z');
    expect(lib.holidayYear(undefined, newYearsEveIst)).toBe(2027);
    expect(lib.holidayYear('2030', newYearsEveIst)).toBe(2030);
    expect(lib.holidayYear('1999', newYearsEveIst)).toBe(2027);
  });

  it('allows each state its steps only (§3)', () => {
    expect(lib.shipmentActions('quoted')).toEqual(['book', 'cancel']);
    expect(lib.shipmentActions('booked')).toEqual(['cancel', 'poll']);
    expect(lib.shipmentActions('in_transit')).toEqual(['poll']);
    for (const done of ['delivered', 'cancelled', 'returned'] as const) {
      expect(lib.shipmentActions(done)).toEqual([]);
    }
    expect(lib.isShipmentStatus('failed')).toBe(true);
    expect(lib.isShipmentStatus('constructor')).toBe(false);
    expect(lib.referenceHref('seller_order', ORDER)).toBe(`/marketplace/orders/${ORDER}`);
    expect(lib.referenceHref('seller_order_return', ORDER)).toBeNull();
  });

  it('is in the navigation for staff who read logistics', () => {
    expect(MODULES.find((m) => m.key === 'shipments')).toMatchObject({
      href: '/marketplace/shipments',
      permission: 'logistics:read',
    });
  });
});

describe('the pages', () => {
  it('lists the queue by state, checks serviceability, and opens the new shipment dialog', async () => {
    api.GET.mockImplementation(async (path: string) =>
      path === '/admin/logistics/serviceability'
        ? ok({ serviceable: true, transitDays: 2 })
        : ok({ shipments: [shipment({ status: 'failed' })] }),
    );
    const html = renderToStaticMarkup(
      await ShipmentsPage({
        searchParams: Promise.resolve({
          status: 'failed',
          pickup: '560026',
          delivery: '560034',
          dialog: 'create',
        }),
      }),
    );
    expect(api.GET).toHaveBeenCalledWith('/admin/logistics/shipments', {
      params: { query: { status: 'failed' } },
    });
    expect(html).toContain(SHP);
    expect(html).toContain('Delivery failed');
    expect(html).toContain('in 2 working days in transit');
    expect(html).toContain('New shipment');
    expect(html).toContain('name="items"');
  });

  it('offers no new shipment to staff who only read', async () => {
    viewer.permissions = ['logistics:read'];
    api.GET.mockResolvedValue(ok({ shipments: [] }));
    const html = renderToStaticMarkup(
      await ShipmentsPage({ searchParams: Promise.resolve({ dialog: 'create' }) }),
    );
    expect(html).not.toContain('name="items"');
    expect(html).toContain('No shipments yet');
  });

  it('shows a quoted shipment with book and cancel, and the cancel dialog says what happens', async () => {
    api.GET.mockResolvedValue(ok(shipment()));
    const html = renderToStaticMarkup(
      await ShipmentPage({
        params: Promise.resolve({ id: SHP }),
        searchParams: Promise.resolve({ dialog: 'cancel' }),
      }),
    );
    expect(html).toContain('Book the pickup');
    expect(html).toContain('Cancel the shipment');
    expect(html).toContain('This cannot be undone');
    expect(html).toContain('Its category’s default');
    expect(html).not.toContain('Ask the carrier now');
  });

  it('asks for the e-way bill in the book dialog above ₹50,000', async () => {
    api.GET.mockResolvedValue(ok(shipment()));
    const html = renderToStaticMarkup(
      await ShipmentPage({
        params: Promise.resolve({ id: SHP }),
        searchParams: Promise.resolve({ dialog: 'book' }),
      }),
    );
    expect(html).toContain('name="ewayBillNumber"');
    expect(html).toContain('above ₹50,000');
  });

  it('offers no steps to staff who only read, and none on a delivered shipment', async () => {
    viewer.permissions = ['logistics:read'];
    api.GET.mockResolvedValue(ok(shipment({ status: 'booked' })));
    const read = renderToStaticMarkup(
      await ShipmentPage({
        params: Promise.resolve({ id: SHP }),
        searchParams: Promise.resolve({}),
      }),
    );
    expect(read).not.toContain('Ask the carrier now');
    viewer.permissions = ['logistics:read', 'logistics:manage'];
    api.GET.mockResolvedValue(
      ok(
        shipment({
          status: 'delivered',
          deliveredAt: '2026-12-01T06:00:00.000Z',
          proof: { method: 'otp', receivedBy: 'Asha', otpVerified: true, photos: [] },
          timeline: [
            {
              status: 'delivered',
              at: '2026-12-01T06:00:00.000Z',
              location: 'HSR',
              note: null,
              via: 'webhook',
              outcome: 'applied',
            },
          ],
        }),
      ),
    );
    const done = renderToStaticMarkup(
      await ShipmentPage({
        params: Promise.resolve({ id: SHP }),
        searchParams: Promise.resolve({}),
      }),
    );
    expect(done).toContain('The receiver’s OTP');
    expect(done).toContain('Tracking');
    expect(done).not.toContain('Book the pickup');
  });

  it('is not found for a malformed ID or another city’s shipment', async () => {
    await expect(
      ShipmentPage({ params: Promise.resolve({ id: 'shp_x' }), searchParams: Promise.resolve({}) }),
    ).rejects.toThrow('not found');
    api.GET.mockResolvedValue(refused('NOT_FOUND', 404));
    await expect(
      ShipmentPage({ params: Promise.resolve({ id: SHP }), searchParams: Promise.resolve({}) }),
    ).rejects.toThrow('not found');
  });

  it('lists holidays and parcel sizes, and confirms a removal', async () => {
    api.GET.mockImplementation(async (path: string) => {
      if (path === '/admin/logistics/holidays')
        return ok({
          holidays: [
            { date: '2026-01-26', name: 'Republic Day', updatedAt: '2026-01-01T00:00:00.000Z' },
          ],
        });
      if (path === '/admin/logistics/parcel-defaults')
        return ok({
          defaults: [
            {
              categoryId: CAT,
              weightGrams: 25_000,
              lengthMm: 600,
              widthMm: 600,
              heightMm: 80,
              updatedAt: '2026-01-01T00:00:00.000Z',
            },
          ],
        });
      return ok({
        categories: [{ id: CAT, name: 'Tiles', parentId: null, status: 'active' }],
      });
    });
    const html = renderToStaticMarkup(
      await SettingsPage({
        searchParams: Promise.resolve({ year: '2026', dialog: 'remove-holiday:2026-01-26' }),
      }),
    );
    expect(api.GET).toHaveBeenCalledWith('/admin/logistics/holidays', {
      params: { query: { year: 2026 } },
    });
    expect(html).toContain('Republic Day');
    expect(html).toContain('Tiles');
    expect(html).toContain('25 kg');
    expect(html).toContain('becomes a working day');
    expect(html).toContain('Remove the holiday');
  });
});

describe('the actions', () => {
  it('quotes a shipment and opens it', async () => {
    api.POST.mockResolvedValue(ok(shipment()));
    expect(await caught(actions.createShipment(form(createForm)))).toBe(
      `redirect:/marketplace/shipments/${SHP}?notice=shipment_quoted`,
    );
    expect(api.POST).toHaveBeenCalledWith(
      '/admin/logistics/shipments',
      expect.objectContaining({ body: expect.objectContaining({ referenceId: ORDER }) }),
    );
  });

  it('refuses staff who only read, before calling core-api', async () => {
    viewer.permissions = ['logistics:read'];
    expect(await caught(actions.createShipment(form(createForm)))).toBe(
      'redirect:/marketplace/shipments?error=forbidden',
    );
    expect(
      await caught(actions.cancelShipment(form({ shipmentId: SHP, reason: 'Wrong order' }))),
    ).toContain('error=forbidden');
    expect(await caught(settingsActions.removeHoliday(form({ date: '2026-01-26' })))).toContain(
      'error=forbidden',
    );
    expect(api.POST).not.toHaveBeenCalled();
    expect(api.DELETE).not.toHaveBeenCalled();
  });

  it('books with the e-way bill read against the shipment’s own value', async () => {
    api.GET.mockResolvedValue(ok(shipment()));
    expect(await caught(actions.bookShipment(form({ shipmentId: SHP })))).toContain(
      'error=EWAY_BILL_INVOICE_REQUIRED',
    );
    expect(api.POST).not.toHaveBeenCalled();
    api.POST.mockResolvedValue(ok(shipment({ status: 'booked' })));
    expect(
      await caught(actions.bookShipment(form({ shipmentId: SHP, ewayBillNumber: '123456789012' }))),
    ).toBe(`redirect:/marketplace/shipments/${SHP}?notice=shipment_booked`);
    expect(api.POST).toHaveBeenCalledWith('/admin/logistics/shipments/{id}/book', {
      params: { path: { id: SHP } },
      body: { ewayBillNumber: '123456789012' },
    });
  });

  it('cancels with a reason, says core-api’s refusal, and asks the carrier now', async () => {
    api.POST.mockResolvedValueOnce(refused('SHIPMENT_PICKED_UP', 409));
    expect(
      await caught(
        actions.cancelShipment(form({ shipmentId: SHP, reason: 'Seller out of stock' })),
      ),
    ).toBe(`redirect:/marketplace/shipments/${SHP}?error=SHIPMENT_PICKED_UP`);
    api.POST.mockResolvedValue(ok(shipment({ status: 'cancelled' })));
    expect(
      await caught(
        actions.cancelShipment(form({ shipmentId: SHP, reason: 'Seller out of stock' })),
      ),
    ).toContain('notice=shipment_cancelled');
    expect(await caught(actions.pollShipment(form({ shipmentId: SHP })))).toContain(
      'notice=shipment_polled',
    );
    expect(await caught(actions.pollShipment(form({ shipmentId: 'x' })))).toBe(
      'redirect:/marketplace/shipments',
    );
  });

  it('saves and removes a holiday and sets a category’s parcel', async () => {
    api.PUT.mockResolvedValue(ok({}));
    api.DELETE.mockResolvedValue(ok({ removed: true }));
    expect(
      await caught(settingsActions.setHoliday(form({ date: '2027-01-26', name: 'Republic Day' }))),
    ).toBe('redirect:/marketplace/logistics?notice=holiday_saved&year=2027#holidays');
    expect(api.PUT).toHaveBeenCalledWith('/admin/logistics/holidays/{date}', {
      params: { path: { date: '2027-01-26' } },
      body: { name: 'Republic Day' },
    });
    expect(await caught(settingsActions.removeHoliday(form({ date: '2027-01-26' })))).toContain(
      'notice=holiday_removed',
    );
    expect(
      await caught(
        settingsActions.setParcelDefault(
          form({
            categoryId: CAT,
            weightKg: '2',
            lengthMm: '300',
            widthMm: '200',
            heightMm: '100',
          }),
        ),
      ),
    ).toBe('redirect:/marketplace/logistics?notice=parcel_default_saved#parcels');
    expect(api.PUT).toHaveBeenLastCalledWith('/admin/logistics/parcel-defaults/{categoryId}', {
      params: { path: { categoryId: CAT } },
      body: { weightGrams: 2000, lengthMm: 300, widthMm: 200, heightMm: 100 },
    });
  });
});
