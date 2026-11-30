// A store pickup marked ready (trade-extras.md E4): above ₹50,000 (the API's `ewayBillRequired`)
// the form asks for the e-way bill's number or the buyer's vehicle, as dispatch does (G2), and the
// action sends them; without either it never reaches core-api. The session and core-api are faked.
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const fake = vi.hoisted(() => ({ post: vi.fn(), org: 'org_0123456789ABCDEFGHJKMNPQRS' }));

vi.mock('server-only', () => ({}));
vi.mock('next/navigation', () => ({
  redirect: (to: string) => {
    throw new Error(`redirect ${to}`);
  },
}));
vi.mock('../src/lib/session', () => ({
  requireOwner: async () => ({ token: 't', org: { id: fake.org } }),
  coreApi: () => ({ POST: fake.post }),
}));

const { readyForPickup } = await import('../src/app/(hub)/order-actions');
const { OrderSteps } = await import('../src/components/order-panels');
const { errorText } = await import('../src/lib/messages');
const ID = 'mto_0123456789ABCDEFGHJKMNPQRS';

const form = (fields: Record<string, string>) => {
  const f = new FormData();
  f.set('kind', 'shop');
  f.set('orderId', ID);
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  return f;
};

const NONE = {
  accept: false,
  decline: false,
  cancel: false,
  invoice: false,
  dispatch: false,
  deliver: false,
  readyForPickup: true,
  returnReceived: false,
  returnReplaced: false,
};

const steps = (ewayBillRequired: boolean) =>
  renderToStaticMarkup(
    <OrderSteps
      kind="shop"
      id={ID}
      allowed={NONE}
      ownDelivery={false}
      storePickup
      acceptBy={null}
      ewayBillRequired={ewayBillRequired}
      now={new Date()}
    />,
  );

describe('ready for pickup', () => {
  beforeEach(() => fake.post.mockReset());

  it('asks for the e-way bill or the buyer’s vehicle only above the threshold', () => {
    expect(steps(false)).not.toContain('vehicleNumber');
    const above = steps(true);
    expect(above).toContain('name="ewayBillNumber"');
    expect(above).toContain('The buyer’s vehicle number (needed without an e-way bill number)');
    expect(above).toContain('name="ewayBillRequired" value="true"');
  });

  it('sends the buyer’s vehicle so the bill is generated', async () => {
    fake.post.mockResolvedValue({ data: { id: ID } });
    await expect(
      readyForPickup(form({ ewayBillRequired: 'true', vehicleNumber: 'ka 01 ab 1234' })),
    ).rejects.toThrow('notice=order_ready_for_pickup');
    expect(fake.post).toHaveBeenCalledWith('/v1/orgs/{orgId}/seller-orders/{id}/ready-for-pickup', {
      params: { path: { orgId: fake.org, id: ID } },
      body: { vehicleNumber: 'KA01AB1234' },
    });
  });

  it('sends an empty body below the threshold', async () => {
    fake.post.mockResolvedValue({ data: { id: ID } });
    await expect(readyForPickup(form({ ewayBillRequired: 'false' }))).rejects.toThrow(
      'order_ready_for_pickup',
    );
    expect(fake.post.mock.calls[0]![1]).toMatchObject({ body: {} });
  });

  it('refuses above the threshold without either, before core-api', async () => {
    await expect(readyForPickup(form({ ewayBillRequired: 'true' }))).rejects.toThrow(
      'error=VEHICLE_REQUIRED',
    );
    expect(fake.post).not.toHaveBeenCalled();
    expect(errorText('VEHICLE_REQUIRED')).toMatch(/the buyer’s at a store pickup/);
  });
});
