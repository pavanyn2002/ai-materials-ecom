// A marketplace order's returns, credits and handovers in Ops (returns.md R2, R3, R6, R7;
// handover.md H1 to H6; ops-order-operations.md, FS-01): which decision a return waits for, when
// its refund may be asked again, its state in words, the decision and shortfall forms, the cards
// as they render, and the actions calling core-api with the claims permission.
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Handover } from '../src/lib/handovers';
import type { OrderReturns, ReturnDetail } from '../src/lib/order-returns';

const api = { GET: vi.fn(), POST: vi.fn() };
const viewer = { permissions: ['commerce:read', 'commerce:claims:resolve'] };

vi.mock('server-only', () => ({}));
vi.mock('next/navigation', () => ({
  redirect: vi.fn((to: string) => {
    throw new Error(`redirect:${to}`);
  }),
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

const lib = await import('../src/lib/order-returns');
const handovers = await import('../src/lib/handovers');
const { ReturnsCard } = await import('../src/components/order-returns');
const { HandoversCard } = await import('../src/components/handovers-card');
const actions = await import('../src/app/(shell)/marketplace/orders/[id]/returns-actions');

const ORDER = 'mto_01M4T000000000000000000001';
const RET = 'ret_01M4T000000000000000000001';

const ret = (over: Partial<ReturnDetail> = {}): ReturnDetail => ({
  id: RET,
  kind: 'shortfall',
  status: 'requested',
  reason: 'not_delivered',
  outcome: 'refund',
  description: 'Two boxes never came',
  lines: [{ lineNo: 1, quantity: 2 }],
  refundLines: [],
  refundPaise: '180000',
  contributionPaise: '0',
  authorisedAs: null,
  authorisedAt: null,
  respondBy: '2026-11-26T04:00:00.000Z',
  supplierResponse: null,
  supplierRespondedAt: null,
  supplierNote: null,
  opsDecision: null,
  decidedAt: null,
  decisionNote: null,
  inspectBy: null,
  inspection: null,
  inspectedAt: null,
  inspectionNote: null,
  objection: false,
  objectionDecidedAt: null,
  restocked: false,
  refundAttempt: 0,
  refundFailedAt: null,
  refundFailureCode: null,
  hasPickup: false,
  hasReplacement: false,
  hasCreditNote: false,
  receivedAt: null,
  refundRequestedAt: null,
  refundedAt: null,
  replacedAt: null,
  settledAt: null,
  withdrawnAt: null,
  createdAt: '2026-11-25T04:00:00.000Z',
  ...over,
});

const line = (over: Partial<OrderReturns['returnable'][number]> = {}) => ({
  lineNo: 1,
  ordered: 3,
  atSite: 1,
  missing: 2,
  returned: 0,
  credited: 0,
  claimed: 0,
  refunded: 0,
  returnable: 1,
  creditable: 2,
  ...over,
});

const form = (values: Record<string, string>) => {
  const data = new FormData();
  for (const [k, v] of Object.entries(values)) data.set(k, v);
  return data;
};

describe('what a return waits for (R3, R6, R7)', () => {
  it('waits for Ops while unauthorised, and on an objection not yet decided', () => {
    expect(lib.decisionDue(ret())).toBe('pickup');
    expect(lib.decisionDue(ret({ opsDecision: 'authorise' }))).toBeNull();
    expect(lib.decisionDue(ret({ authorisedAt: '2026-11-25T05:00:00.000Z' }))).toBeNull();
    const objected = ret({
      kind: 'return',
      status: 'received',
      authorisedAt: '2026-11-25T05:00:00.000Z',
      objection: true,
    });
    expect(lib.decisionDue(objected)).toBe('objection');
    expect(
      lib.decisionDue({ ...objected, objectionDecidedAt: '2026-11-25T06:00:00.000Z' }),
    ).toBeNull();
  });

  it('asks a failed refund again unless the supplier was already paid', () => {
    const failed = ret({ status: 'received', refundFailedAt: '2026-11-25T06:00:00.000Z' });
    expect(lib.refundRetryable(failed)).toBe(true);
    expect(lib.refundRetryable({ ...failed, refundFailureCode: 'PAID_OUT' })).toBe(false);
    expect(lib.paidOut({ ...failed, refundFailureCode: 'PAID_OUT' })).toBe(true);
    expect(lib.refundRetryable({ ...failed, outcome: 'replace' })).toBe(false);
    expect(lib.refundRetryable(ret())).toBe(false);
  });

  it('says in words what it waits for', () => {
    expect(lib.returnState(ret()).label).toBe('Waiting for the supplier’s answer');
    expect(lib.returnState(ret({ supplierResponse: 'refuse' })).label).toBe(
      'Refused by the supplier: Ops decide',
    );
    expect(
      lib.returnState(ret({ status: 'received', objection: true, authorisedAt: 'x' })).label,
    ).toBe('The supplier objected: Ops decide');
    expect(
      lib.returnState(ret({ status: 'received', refundFailedAt: 'x', authorisedAt: 'x' })),
    ).toMatchObject({ label: 'Refund failed' });
    expect(lib.returnState(ret({ respondBy: null })).label).toBe('Asked for');
    expect(lib.returnState(ret({ kind: 'return', status: 'refunded' })).label).toBe('Refunded');
    expect(lib.authorisedWords(ret({ authorisedAs: 'silence' }))).toContain('did not answer');
    expect(lib.authorisedWords(ret())).toBeNull();
  });

  it('lets Ops credit a shortfall only on a delivered order with units never arrived', () => {
    expect(lib.mayCreditShortfall('delivered', [line()])).toBe(true);
    expect(lib.mayCreditShortfall('returning', [line()])).toBe(false);
    expect(lib.mayCreditShortfall('delivered', [line({ creditable: 0 })])).toBe(false);
  });
});

describe('the forms', () => {
  it('reads a decision with its reason', () => {
    expect(lib.readReturnDecision(form({ decision: 'authorise', note: 'Photos agree' }))).toEqual({
      ok: true,
      body: { decision: 'authorise', note: 'Photos agree' },
    });
    expect(lib.readReturnDecision(form({ decision: 'maybe', note: 'Photos' }))).toEqual({
      ok: false,
      error: 'form',
    });
    expect(lib.readReturnDecision(form({ decision: 'reject', note: '' }))).toEqual({
      ok: false,
      error: 'reason',
    });
  });

  it('reads a shortfall: units within what may be credited, at least one, and why', () => {
    const lines = [line(), line({ lineNo: 2, creditable: 0 })];
    expect(lib.readShortfall(form({ 'qty-1': '2', note: 'Receipt shows 1 of 3' }), lines)).toEqual({
      ok: true,
      body: { lines: [{ lineNo: 1, quantity: 2 }], note: 'Receipt shows 1 of 3' },
    });
    expect(lib.readShortfall(form({ 'qty-1': '3', note: 'Too many' }), lines)).toEqual({
      ok: false,
      error: 'QUANTITY_INVALID',
    });
    expect(lib.readShortfall(form({ 'qty-1': '-1', note: 'Odd' }), lines)).toEqual({
      ok: false,
      error: 'QUANTITY_INVALID',
    });
    expect(lib.readShortfall(form({ 'qty-1': '0', note: 'Nothing' }), lines)).toEqual({
      ok: false,
      error: 'shortfall_lines',
    });
    expect(lib.readShortfall(form({ 'qty-1': '1' }), lines)).toEqual({
      ok: false,
      error: 'reason',
    });
  });
});

describe('the returns card', () => {
  const order = {
    id: ORDER,
    status: 'delivered',
    lines: [{ lineNo: 1, description: 'Grey floor tile 600 x 600' }],
  };
  const noop = async () => {};
  const acts = { decide: noop, retry: noop, shortfall: noop };

  it('lists each return with its decision, retry and the shortfall form for the claims role', () => {
    const view = {
      orderId: ORDER,
      returnable: [line()],
      returns: [
        ret({ supplierResponse: 'refuse', supplierNote: 'They signed for three' }),
        ret({
          id: 'ret_2',
          status: 'received',
          authorisedAt: 'x',
          refundFailedAt: '2026-11-25T06:00:00.000Z',
          refundAttempt: 3,
          refundFailureCode: 'ACCOUNT_CLOSED',
        }),
      ],
    };
    const html = renderToStaticMarkup(
      <ReturnsCard order={order} view={view} canDecide={true} actions={acts} />,
    );
    expect(html).toContain('Refused by the supplier: Ops decide');
    expect(html).toContain('They signed for three');
    expect(html).toContain('Authorise the return');
    expect(html).toContain('Reject the return');
    expect(html).toContain('Retry the refund');
    expect(html).toContain('ACCOUNT_CLOSED');
    expect(html).toContain('name="qty-1"');
    expect(html).toContain('2 × Grey floor tile 600 x 600');
    const viewOnly = renderToStaticMarkup(
      <ReturnsCard order={order} view={view} canDecide={false} actions={acts} />,
    );
    expect(viewOnly).not.toContain('Authorise the return');
    expect(viewOnly).toContain('can see these but not decide them');
  });

  it('is absent with nothing to show, and says when it did not load', () => {
    const none = { orderId: ORDER, returnable: [line({ creditable: 0 })], returns: [] };
    expect(
      renderToStaticMarkup(
        <ReturnsCard order={order} view={none} canDecide={true} actions={acts} />,
      ),
    ).toBe('');
    expect(
      renderToStaticMarkup(
        <ReturnsCard order={order} view={null} canDecide={true} actions={acts} />,
      ),
    ).toContain('cannot be read just now');
  });
});

describe('the handovers card (H1 to H6)', () => {
  const handover = (over: Partial<Handover> = {}): Handover => ({
    id: 'hov_01M4T000000000000000000001',
    orderId: ORDER,
    dispatchId: null,
    kind: 'pickup',
    method: 'code',
    handedByType: 'seller',
    handedBy: 'usr_seller',
    receivedBy: 'Ravi',
    receiverRole: 'collector',
    collectorId: { kind: 'driving_licence', last4: '4321' },
    place: 'counter',
    placeRef: null,
    where: { lat: 12.9716, lng: 77.5946 },
    photoIds: ['med_1'],
    signatureMediaId: null,
    codeVerified: true,
    at: '2026-11-25T05:00:00.000Z',
    dispute: null,
    ...over,
  });

  it('says who handed what to whom, with its proof and any dispute', () => {
    const v = handovers.handoverView(handover());
    expect(v.who).toBe('The seller handed it to Ravi (the named collector)');
    expect(v.document).toBe('Driving licence ending 4321');
    expect(handovers.whereWords(v.where!)).toBe('12.97160, 77.59460');
    const html = renderToStaticMarkup(
      <HandoversCard
        handovers={[
          handover(),
          handover({
            id: 'hov_2',
            kind: 'delivery',
            method: 'photo',
            collectorId: null,
            where: null,
            dispute: {
              reason: 'Nobody here signed for it',
              disputedAt: '2026-11-25T06:00:00.000Z',
              exceptionId: 'oex_01M4T000000000000000000009',
            },
          }),
        ]}
      />,
    );
    expect(html).toContain('Collected at the counter');
    expect(html).toContain('Code checked');
    expect(html).toContain('Photos only');
    expect(html).toContain('Disputed');
    expect(html).toContain('/marketplace/exceptions/oex_01M4T000000000000000000009');
    expect(renderToStaticMarkup(<HandoversCard handovers={[]} />)).toContain(
      'No handover recorded yet',
    );
    expect(renderToStaticMarkup(<HandoversCard handovers={null} />)).toContain(
      'cannot be read just now',
    );
  });
});

describe('the actions', () => {
  beforeEach(() => {
    api.GET.mockReset();
    api.POST.mockReset();
    viewer.permissions = ['commerce:read', 'commerce:claims:resolve'];
  });

  const run = async (action: (f: FormData) => Promise<void>, values: Record<string, string>) => {
    try {
      await action(form(values));
    } catch (error) {
      return (error as Error).message;
    }
    return 'no redirect';
  };

  it('decides, retries and credits as the staff member', async () => {
    api.POST.mockResolvedValue({ data: {}, error: undefined });
    expect(
      await run(actions.decideReturn, {
        orderId: ORDER,
        returnId: RET,
        decision: 'reject',
        note: 'The carrier’s proof shows all three delivered',
      }),
    ).toBe(`redirect:/marketplace/orders/${ORDER}?notice=return_rejected#returns`);
    expect(api.POST).toHaveBeenLastCalledWith(
      '/admin/seller-orders/{id}/returns/{returnId}/decision',
      {
        params: { path: { id: ORDER, returnId: RET } },
        body: { decision: 'reject', note: 'The carrier’s proof shows all three delivered' },
      },
    );
    expect(await run(actions.retryReturnRefund, { orderId: ORDER, returnId: RET })).toContain(
      'notice=refund_retried',
    );
    api.GET.mockResolvedValue({ data: { orderId: ORDER, returnable: [line()], returns: [] } });
    expect(
      await run(actions.creditShortfall, { orderId: ORDER, 'qty-1': '1', note: 'Short at site' }),
    ).toContain('notice=shortfall_credited');
    expect(api.POST).toHaveBeenLastCalledWith('/admin/seller-orders/{id}/shortfall', {
      params: { path: { id: ORDER } },
      body: { lines: [{ lineNo: 1, quantity: 1 }], note: 'Short at site' },
    });
  });

  it('refuses without the claims permission, a bad form, and passes core-api’s refusal on', async () => {
    api.POST.mockResolvedValue({ data: undefined, error: { error: { code: 'RETURN_DECIDED' } } });
    expect(
      await run(actions.decideReturn, {
        orderId: ORDER,
        returnId: RET,
        decision: 'authorise',
        note: 'Agreed',
      }),
    ).toContain('error=RETURN_DECIDED');
    expect(await run(actions.decideReturn, { orderId: ORDER, returnId: 'x' })).toContain(
      'error=form',
    );
    api.GET.mockResolvedValue({ data: { orderId: ORDER, returnable: [line()], returns: [] } });
    expect(await run(actions.creditShortfall, { orderId: ORDER, note: 'Short' })).toContain(
      'error=shortfall_lines',
    );
    viewer.permissions = ['commerce:read'];
    expect(await run(actions.retryReturnRefund, { orderId: ORDER, returnId: RET })).toContain(
      'error=forbidden',
    );
    expect(await run(actions.retryReturnRefund, { orderId: 'nope' })).toBe('redirect:/marketplace');
  });
});
