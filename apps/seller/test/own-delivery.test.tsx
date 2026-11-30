// A supplier's own delivery in Seller Hub (docs/design/own-delivery.md §6, FG-14): the buyer's
// delivery code typed at the handover (read as six digits, sent on the deliver steps, refused
// before core-api when it is not), and a part's challan printed as the document's own page with a
// policy that runs nothing. The session and core-api are faked.
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const fake = vi.hoisted(() => ({
  post: vi.fn(),
  org: 'org_0123456789ABCDEFGHJKMNPQRS',
  signedIn: true,
}));

vi.mock('server-only', () => ({}));
vi.mock('next/navigation', () => ({
  redirect: (to: string) => {
    throw new Error(`redirect ${to}`);
  },
}));
vi.mock('../src/lib/session', async () => {
  const { NextResponse } = await import('next/server');
  return {
    requireOwner: async () => ({ token: 't', org: { id: fake.org }, isOwner: true }),
    apiSeller: async () =>
      fake.signedIn
        ? { seller: { token: 't', org: { id: fake.org }, isOwner: true } }
        : { response: NextResponse.json({ error: 'UNAUTHENTICATED' }, { status: 401 }) },
    coreApi: () => ({ POST: fake.post }),
  };
});

const { deliverOrder } = await import('../src/app/(hub)/order-actions');
const { partDelivered } = await import('../src/app/(hub)/parts-actions');
const { OrderSteps } = await import('../src/components/order-panels');
const { PartsPanel } = await import('../src/components/parts-panel');
const { challanHref, deliveryCodeFrom } = await import('../src/lib/delivery-code');
const { errorText } = await import('../src/lib/messages');
const { GET: challan } =
  await import('../src/app/(hub)/seller-orders/[id]/parts/[dispatchId]/challan/route');

const ID = 'mto_0123456789ABCDEFGHJKMNPQRS';
const PART = 'odp_0123456789ABCDEFGHJKMNPQRS';
const PHOTO = 'med_0123456789ABCDEFGHJKMNPQRS';

const form = (fields: Record<string, string>) => {
  const f = new FormData();
  f.set('kind', 'shop');
  f.set('orderId', ID);
  f.set('photoIds', PHOTO);
  f.set('receivedBy', 'Site engineer');
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  return f;
};

describe('the buyer’s delivery code (D2)', () => {
  beforeEach(() => fake.post.mockReset());

  it('reads six digits, spaces allowed, and nothing for an empty field', () => {
    expect(deliveryCodeFrom('123 456')).toEqual({ ok: true, value: '123456' });
    expect(deliveryCodeFrom('')).toEqual({ ok: true, value: undefined });
    expect(deliveryCodeFrom(null)).toEqual({ ok: true, value: undefined });
    expect(deliveryCodeFrom('12345')).toEqual({ ok: false, error: 'delivery_code' });
    expect(deliveryCodeFrom('12a456')).toEqual({ ok: false, error: 'delivery_code' });
    expect(errorText('delivery_code')).toMatch(/6 digits/);
    for (const code of [
      'DELIVERY_CODE_REQUIRED',
      'DELIVERY_CODE_INVALID',
      'DELIVERY_CODE_LOCKED',
    ]) {
      expect(errorText(code)).toMatch(/code/);
    }
  });

  it('is asked on the order’s delivery and on each part’s', () => {
    const steps = renderToStaticMarkup(
      <OrderSteps
        kind="shop"
        id={ID}
        allowed={{
          accept: false,
          decline: false,
          cancel: false,
          invoice: false,
          dispatch: false,
          deliver: true,
          readyForPickup: false,
          returnReceived: false,
          returnReplaced: false,
        }}
        ownDelivery
        storePickup={false}
        acceptBy={null}
        ewayBillRequired={false}
        now={new Date()}
      />,
    );
    expect(steps).toContain('name="deliveryCode"');
    expect(steps).toContain('The buyer’s delivery code');
    const parts = renderToStaticMarkup(
      <PartsPanel
        view={
          {
            orderId: ID,
            lines: [],
            parts: [
              {
                id: PART,
                seq: 1,
                kind: 'shipment',
                lines: [{ lineNo: 1, quantity: 4, batch: null }],
                createdAt: '2026-11-27T05:00:00.000Z',
                deliveredAt: null,
              },
            ],
            moneyHeld: false,
          } as never
        }
        status="dispatched"
        isOwner
      />,
    );
    expect(parts).toContain('name="deliveryCode"');
    expect(parts).toContain(`href="${challanHref(ID, PART)}"`);
    expect(parts).toContain('Print the delivery challan for part 1');
  });

  it('sends the code with the delivery, and refuses a malformed one before core-api', async () => {
    fake.post.mockResolvedValue({ data: { id: ID } });
    await expect(deliverOrder(form({ deliveryCode: '482 913' }))).rejects.toThrow('redirect');
    expect(fake.post.mock.calls[0]![1]).toMatchObject({
      body: { proofPhotoIds: [PHOTO], receivedBy: 'Site engineer', deliveryCode: '482913' },
    });
    fake.post.mockReset();
    await expect(deliverOrder(form({ deliveryCode: '48291' }))).rejects.toThrow(
      'error=delivery_code',
    );
    expect(fake.post).not.toHaveBeenCalled();
  });

  it('sends a part’s code, and no code when the field is empty', async () => {
    fake.post.mockResolvedValue({ data: { id: ID } });
    await expect(partDelivered(form({ dispatchId: PART, deliveryCode: '000111' }))).rejects.toThrow(
      'redirect',
    );
    expect(fake.post.mock.calls[0]![0]).toBe(
      '/v1/orgs/{orgId}/seller-orders/{id}/parts/{dispatchId}/delivered',
    );
    expect(fake.post.mock.calls[0]![1]).toMatchObject({ body: { deliveryCode: '000111' } });
    fake.post.mockReset();
    fake.post.mockResolvedValue({ data: { id: ID } });
    await expect(partDelivered(form({ dispatchId: PART }))).rejects.toThrow('redirect');
    expect(fake.post.mock.calls[0]![1].body).not.toHaveProperty('deliveryCode');
  });
});

describe('a part’s delivery challan (C4)', () => {
  beforeEach(() => {
    fake.post.mockReset();
    fake.signedIn = true;
  });
  const get = (id = ID, dispatchId = PART) =>
    challan(new Request('https://seller.example/x'), {
      params: Promise.resolve({ id, dispatchId }),
    });

  it('serves the document’s page, running no script', async () => {
    fake.post.mockResolvedValue({
      data: { number: 'DC/2627/000001', issuedAt: '2026-11-27T05:00:00.000Z', html: '<p>DC</p>' },
      response: { status: 200 },
    });
    const res = await get();
    expect(res.status).toBe(200);
    expect(await res.text()).toBe('<p>DC</p>');
    expect(res.headers.get('content-security-policy')).toContain("default-src 'none'");
    expect(res.headers.get('content-type')).toContain('text/html');
    expect(fake.post).toHaveBeenCalledWith(
      '/v1/orgs/{orgId}/seller-orders/{id}/parts/{dispatchId}/challan',
      { params: { path: { orgId: fake.org, id: ID, dispatchId: PART } } },
    );
  });

  it('answers 404 for a malformed id, and core-api’s refusal as it is', async () => {
    expect((await get('mto_x')).status).toBe(404);
    expect(fake.post).not.toHaveBeenCalled();
    fake.post.mockResolvedValue({ data: undefined, response: { status: 404 } });
    expect((await get()).status).toBe(404);
    fake.post.mockResolvedValue({ data: undefined, response: { status: 500 } });
    expect((await get()).status).toBe(503);
    fake.signedIn = false;
    expect((await get()).status).toBe(401);
  });
});
