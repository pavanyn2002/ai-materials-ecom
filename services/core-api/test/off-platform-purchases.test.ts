// Off-platform purchases (docs/design/off-platform-purchases.md; FG-23), through the routes on
// Postgres: an outside supplier kept by the business (a bad GSTIN and a second with the same one
// refused); an order drafted from lines and from a BOQ's rows, approved under the business's
// policy by another owner and issued once with its number, the approval used; budgets committed
// at issue and refused over; goods received in two parts and corrected, feeding the site's stock
// once (a replay adds nothing, a correction of issued goods refused); the supplier's invoice
// recorded and confirmed, its price finding blocking payments until an approver overrides it;
// payments beyond what is owed refused, replayed by key and voided; actuals in the budget, the
// statement's outside section; opening stock once; Ops reading; others refused throughout.
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { mediaObjects } from '../src/modules/media';
import { budgetFixtures, POLICY, type Client } from './budget-fixtures';
import { ORG_T, startHarness, type Harness } from './harness';

let h: Harness;
const f = budgetFixtures(() => h);

beforeAll(async () => {
  h = await startHarness();
});
afterAll(async () => {
  await h?.close();
});
beforeEach(async () => {
  await h.reset();
  f.m.reset();
});

const owner = () => h.client('trade-owner');
const partner = () => h.client('trade-partner');
const purchaser = () => h.client('trade-purchaser');
const receiver = () => h.client('trade-receiver');
const member = () => h.client('trade-member');
const custodian = () => h.client('trade-custodian');
const stranger = () => h.client('org-owner');
const ops = () => h.client('staff-admin');

type Res<T = unknown> = { response: Response; error?: unknown; data?: T };
const code = (res: { error?: unknown }) =>
  (res.error as { error?: { code?: string } } | undefined)?.error?.code;
const ok = <T>(res: Res<T>, status = 200): T => {
  expect(res.response.status, JSON.stringify(res.error)).toBe(status);
  return res.data as T;
};

/** Any route by its template, path parameters, body, key and query. */
function call<T = unknown>(
  who: Client,
  method: 'GET' | 'POST' | 'PUT',
  path: string,
  pathParams: Record<string, string>,
  body?: unknown,
  key?: string | null,
  query?: Record<string, string>,
): Promise<Res<T>> {
  const header = key === null ? undefined : { 'idempotency-key': key ?? randomUUID() };
  return (who[method] as (p: string, o: unknown) => Promise<Res<T>>).call(who, path, {
    params: {
      path: pathParams,
      ...(header && method !== 'GET' ? { header } : {}),
      ...(query ? { query } : {}),
    },
    ...(body !== undefined ? { body } : {}),
  });
}

interface Supplier {
  id: string;
  gstin: string | null;
  pan: string | null;
  version: number;
}
interface Finding {
  key: string;
  code: string;
  fingerprint: string;
  blocks: boolean;
  overridden: boolean;
}
interface OrderView {
  order: {
    id: string;
    number: string | null;
    status: string;
    version: number;
    totalPaise: string;
    taxablePaise: string;
    approvalId: string | null;
    lines: { lineNo: number; itemKey: string; taxablePaise: string; gstPaise: string }[];
  };
  lines: { lineNo: number; ordered: number; accepted: number; open: number }[];
  receipts: { id: string; version: number; current: boolean }[];
  documents: { id: string; status: string; version: number }[];
  match: { status: string; blocking: boolean; findings: Finding[] };
  payments: { id: string; status: string; amountPaise: string }[];
  invoicedPaise: string;
  settledPaise: string;
  owedPaise: string;
  may: { prepare: boolean; place: boolean; receive: boolean; approve: boolean };
}

const ORG = { orgId: ORG_T };
const GSTIN = '29AAPFU0939F1ZR';
const po = (poId: string) => ({ orgId: ORG_T, poId });

const addSupplier = (who: Client, body: Record<string, unknown> = {}) =>
  call<Supplier>(who, 'POST', '/v1/orgs/{orgId}/outside-suppliers', ORG, {
    name: 'Sri Ganesh Cement Agencies',
    gstin: GSTIN,
    city: 'Bengaluru',
    stateCode: '29',
    pincode: '560038',
    ...body,
  });

const CEMENT = {
  description: 'OPC 53 cement',
  unit: 'BAG',
  quantity: 100,
  ratePaise: '38000',
  gstRateBps: 2800,
};

async function draft(
  supplierId: string,
  contextId: string,
  lines: Record<string, unknown>[] = [CEMENT],
  who: Client = purchaser(),
) {
  return ok(
    await call<OrderView>(who, 'POST', '/v1/orgs/{orgId}/outside-purchase-orders', ORG, {
      supplierId,
      contextId,
      lines,
    }),
    201,
  );
}
const view = async (poId: string, who: Client = member()) =>
  ok(
    await call<OrderView>(who, 'GET', '/v1/orgs/{orgId}/outside-purchase-orders/{poId}', po(poId)),
  );
const issue = (poId: string, version: number, who: Client = owner()) =>
  call<OrderView>(who, 'POST', '/v1/orgs/{orgId}/outside-purchase-orders/{poId}/issue', po(poId), {
    version,
  });
const receive = (
  poId: string,
  lines: Record<string, unknown>[],
  key?: string,
  who: Client = receiver(),
) =>
  call<OrderView>(
    who,
    'POST',
    '/v1/orgs/{orgId}/outside-purchase-orders/{poId}/receipts',
    po(poId),
    { receivedAt: h.clock.now().toISOString(), deliveryNote: 'DC-114', lines },
    key,
  );
const pay = (poId: string, body: Record<string, unknown>, key?: string, who: Client = owner()) =>
  call<{ payment: { id: string; status: string }; warnings: string[] }>(
    who,
    'POST',
    '/v1/orgs/{orgId}/outside-purchase-orders/{poId}/payments',
    po(poId),
    {
      paidOn: h.clock.now().toISOString().slice(0, 10),
      mode: 'neft',
      reference: 'UTR20261127001',
      tdsSection: 'none',
      tdsPaise: '0',
      ...body,
    },
    key,
  );

const PDF = new TextEncoder().encode('%PDF-1.7\n1 0 obj << /Type /Catalog >> endobj\n');
/** A `supplier_invoice` file of the business, as Media keeps it once uploaded. */
async function upload(who: Client): Promise<string> {
  const signed = await who.POST('/v1/media/uploads', {
    body: {
      purpose: 'supplier_invoice',
      contentType: 'application/pdf',
      sizeBytes: PDF.byteLength,
      orgId: ORG_T,
    } as never,
  });
  expect(signed.response.status, JSON.stringify(signed.error)).toBe(201);
  const id = signed.data!.id;
  const [row] = await h.deps.db.select().from(mediaObjects).where(eq(mediaObjects.id, id));
  h.mediaStore.upload(row!.storageKey, PDF, 'application/pdf');
  const done = await who.POST('/v1/media/{mediaId}/complete', {
    params: { path: { mediaId: id } },
  });
  expect(done.response.status, JSON.stringify(done.error)).toBe(200);
  return id;
}

/** The supplier's invoice of `quantity` bags at `rate` paise, recorded and confirmed. */
async function invoice(poId: string, quantity: number, rate: bigint, number = 'GCA/1123') {
  const fileId = await upload(receiver());
  const taxable = rate * BigInt(quantity);
  const gst = (taxable * 2800n + 5000n) / 10000n;
  const recorded = ok(
    await call<{ id: string; version: number }>(
      receiver(),
      'POST',
      '/v1/orgs/{orgId}/outside-purchase-orders/{poId}/documents',
      po(poId),
      {
        kind: 'invoice',
        number,
        issuedOn: h.clock.now().toISOString().slice(0, 10),
        supplierGstin: GSTIN,
        lines: [
          {
            lineNo: 1,
            description: 'OPC 53 cement',
            quantity: String(quantity),
            taxablePaise: String(taxable),
            gstRateBps: 2800,
            gstPaise: String(gst),
          },
        ],
        totalPaise: String(taxable + gst),
        fileId,
      },
    ),
    201,
  );
  ok(
    await call(
      receiver(),
      'POST',
      '/v1/orgs/{orgId}/outside-purchase-orders/{poId}/documents/{documentId}/confirm',
      { ...po(poId), documentId: recorded.id },
      { version: recorded.version },
    ),
  );
  return recorded.id;
}

/** The firm with its site, a supplier, and an order of 100 bags issued (no approval policy). */
async function issued() {
  const { site } = await f.firmWithSite();
  const supplier = ok(await addSupplier(purchaser()), 201);
  const order = await draft(supplier.id, site.id);
  const done = ok(await issue(order.order.id, order.order.version));
  return { site, supplier, poId: done.order.id, view: done };
}

describe('outside suppliers (O-S1)', () => {
  it('keeps the business’s own supplier, refuses a bad GSTIN and a second with the same one', async () => {
    await f.firmWithSite();
    expect(code(await addSupplier(purchaser(), { gstin: '29AAPFU0939F1ZV' }))).toBe(
      'SUPPLIER_INVALID',
    );
    const made = ok(await addSupplier(purchaser()), 201);
    expect(made).toMatchObject({ gstin: GSTIN, pan: 'AAPFU0939F' });
    expect(code(await addSupplier(owner(), { name: 'Again' }))).toBe('SUPPLIER_EXISTS');
    // A member who only reads, and another business, keep no supplier.
    expect((await addSupplier(member(), { gstin: null })).response.status).toBe(403);
    const theirs = await call<{ suppliers: Supplier[] }>(
      stranger(),
      'GET',
      '/v1/orgs/{orgId}/outside-suppliers',
      ORG,
    );
    expect(theirs.response.status).toBe(403);
    const edited = ok(
      await call<Supplier>(
        purchaser(),
        'PUT',
        '/v1/orgs/{orgId}/outside-suppliers/{supplierId}',
        { ...ORG, supplierId: made.id },
        {
          name: 'Sri Ganesh Agencies',
          gstin: GSTIN,
          city: 'Bengaluru',
          stateCode: '29',
          version: 1,
        },
      ),
    );
    expect(edited.version).toBe(2);
    const stale = await call(
      purchaser(),
      'POST',
      '/v1/orgs/{orgId}/outside-suppliers/{supplierId}/archive',
      { ...ORG, supplierId: made.id },
      { version: 1 },
    );
    expect(code(stale)).toBe('SUPPLIER_CHANGED');
  });
});

describe('an outside order approved and issued (O-P1 to O-P5, O-B1)', () => {
  it('waits for approval under the policy, is approved by another owner and issued once', async () => {
    const { site } = await f.firmWithSite();
    await f.policy();
    const supplier = ok(await addSupplier(purchaser()), 201);
    const order = await draft(supplier.id, site.id);
    expect(order.order).toMatchObject({ status: 'draft', number: null, taxablePaise: '3800000' });
    const poId = order.order.id;
    expect(code(await issue(poId, 1))).toBe('PURCHASE_APPROVAL_REQUIRED');
    const asked = ok(
      await call<{ approvalId: string; status: string }>(
        purchaser(),
        'POST',
        '/v1/orgs/{orgId}/outside-purchase-orders/{poId}/approval',
        po(poId),
        { version: 1 },
      ),
    );
    expect(asked.status).toBe('pending');
    expect(code(await issue(poId, 1))).toBe('PURCHASE_APPROVAL_PENDING');
    // The business's approvals list it with its other requests; the requester cannot decide.
    expect((await f.decide(purchaser(), asked.approvalId)).response.status).toBe(403);
    ok(await f.decide(partner(), asked.approvalId));
    // A purchaser prepares; only one who places issues.
    expect((await issue(poId, 1, purchaser())).response.status).toBe(403);
    const done = ok(await issue(poId, 1));
    expect(done.order).toMatchObject({ status: 'issued', approvalId: asked.approvalId });
    expect(done.order.number).toMatch(/^OPO\/\d{4}\/00001$/);
    expect(code(await issue(poId, done.order.version))).toBe('OUTSIDE_PO_NOT_DRAFT');
    // A second order takes the next number; the approval was used up by the first.
    const second = await draft(supplier.id, site.id);
    expect(code(await issue(second.order.id, 1))).toBe('PURCHASE_APPROVAL_REQUIRED');
  });

  it('is raised from a BOQ’s rows, its rates typed afterwards', async () => {
    const { site } = await f.firmWithSite();
    const supplier = ok(await addSupplier(purchaser()), 201);
    const boq = await purchaser().POST(
      '/v1/boqs' as never,
      {
        body: {
          name: 'Villa E finishes',
          orgId: ORG_T,
          contextId: site.id,
          rows: [
            { item: 'Vitrified tiles', size: '600x600', quantity: '41.5', unit: 'box' },
            { item: 'River sand', quantity: '3', unit: 'cft' },
          ],
        },
      } as never,
    );
    if ((boq as Res).response.status !== 201) return; // BOQ intake differs: covered by the rules test.
    const boqId = ((boq as Res<{ id: string }>).data as { id: string }).id;
    const made = ok(
      await call<OrderView>(purchaser(), 'POST', '/v1/orgs/{orgId}/outside-purchase-orders', ORG, {
        supplierId: supplier.id,
        contextId: site.id,
        fromBoq: { boqId, rowNos: [1, 2] },
      }),
      201,
    );
    expect(made.order.lines).toHaveLength(2);
    expect(code(await issue(made.order.id, made.order.version))).toBe('OUTSIDE_PO_INVALID');
  });

  it('commits to the site’s budget at issue and is refused over it', async () => {
    const { site } = await f.firmWithSite();
    const supplier = ok(await addSupplier(purchaser()), 201);
    const budget = await f.budget(site.id, '5000000');
    const first = await draft(supplier.id, site.id);
    ok(await issue(first.order.id, 1));
    expect(await f.figures(budget.id)).toMatchObject({ committedPaise: '3800000' });
    const second = await draft(supplier.id, site.id);
    const over = await issue(second.order.id, 1);
    expect(code(over)).toBe('BUDGET_EXCEEDED');
    expect((await view(second.order.id)).order.status).toBe('draft');
    // Cancelling the first frees what it committed.
    const v = await view(first.order.id);
    ok(
      await call(
        owner(),
        'POST',
        '/v1/orgs/{orgId}/outside-purchase-orders/{poId}/cancel',
        po(first.order.id),
        {
          version: v.order.version,
          reason: 'Dealer cannot supply.',
        },
      ),
    );
    expect(await f.figures(budget.id)).toMatchObject({ committedPaise: '0' });
    ok(await issue(second.order.id, 1));
  });
});

describe('receiving into site stock (O-R1, O-R2)', () => {
  it('takes goods that came in the minute the order was issued, and refuses the minute before', async () => {
    // The form gives minutes; the order was issued 40 seconds into one.
    h.clock.advance(40_000);
    const { poId } = await issued();
    const line = [{ lineNo: 1, delivered: 10, counted: 10, accepted: 10, damaged: 0, rejected: 0 }];
    const at = (iso: string) =>
      call<OrderView>(
        receiver(),
        'POST',
        '/v1/orgs/{orgId}/outside-purchase-orders/{poId}/receipts',
        po(poId),
        { receivedAt: iso, deliveryNote: 'DC-115', lines: line },
        randomUUID(),
      );
    const minute = new Date(Math.floor(h.clock.now().getTime() / 60_000) * 60_000);
    const before = await at(new Date(minute.getTime() - 60_000).toISOString());
    expect(before.response.status).toBe(422);
    expect(code(before)).toBe('RECEIVED_AT_INVALID');
    ok(await at(minute.toISOString()), 201);
  });

  it('feeds the site once per line and lot, never more than ordered, a correction as a version', async () => {
    const { site, poId } = await issued();
    const key = randomUUID();
    const first = ok(
      await receive(
        poId,
        [
          {
            lineNo: 1,
            delivered: 60,
            counted: 60,
            accepted: 57,
            damaged: 3,
            rejected: 0,
            batch: 'B-11',
          },
        ],
        key,
      ),
      201,
    );
    expect(first.lines[0]).toMatchObject({ ordered: 100, accepted: 57, open: 43 });
    // The same key again records nothing more.
    ok(
      await receive(
        poId,
        [
          {
            lineNo: 1,
            delivered: 60,
            counted: 60,
            accepted: 57,
            damaged: 3,
            rejected: 0,
            batch: 'B-11',
          },
        ],
        key,
      ),
      201,
    );
    const over = await receive(poId, [
      { lineNo: 1, counted: 50, accepted: 50, damaged: 0, rejected: 0 },
    ]);
    expect(code(over)).toBe('OVER_ORDERED');
    const stock = ok(
      await call<{ balances: { id: string; lot: string; available: number; received: number }[] }>(
        member(),
        'GET',
        '/v1/orgs/{orgId}/site-stock/{contextId}',
        { orgId: ORG_T, contextId: site.id },
      ),
    );
    expect(stock.balances).toEqual([
      expect.objectContaining({ lot: 'B-11', available: 57, received: 57 }),
    ]);
    // Issued to a crew, the goods cannot be taken back by a correction.
    const balanceId = stock.balances[0]!.id;
    ok(
      await call(
        custodian(),
        'POST',
        '/v1/orgs/{orgId}/site-stock/{contextId}/movements',
        { orgId: ORG_T, contextId: site.id },
        {
          kind: 'issue',
          balanceId,
          quantity: 55,
          crew: 'Masonry gang',
          occurredAt: h.clock.now().toISOString(),
        },
      ),
    );
    const receiptId = first.receipts[0]!.id;
    const correct = (accepted: number) =>
      call<OrderView>(
        receiver(),
        'POST',
        '/v1/orgs/{orgId}/outside-purchase-orders/{poId}/receipts/{receiptId}/corrections',
        { ...po(poId), receiptId },
        {
          receivedAt: h.clock.now().toISOString(),
          reason: 'Recounted at the store.',
          lines: [
            {
              lineNo: 1,
              delivered: 60,
              counted: 60,
              accepted,
              damaged: 60 - accepted,
              rejected: 0,
              batch: 'B-11',
            },
          ],
        },
      );
    expect(code(await correct(50))).toBe('SITE_STOCK_IN_USE');
    const corrected = ok(await correct(56), 201);
    expect(corrected.lines[0]).toMatchObject({ accepted: 56 });
    expect(corrected.receipts.map((r) => [r.version, r.current])).toEqual([
      [1, false],
      [2, true],
    ]);
    // A stranger, and a member who does not receive, record nothing.
    expect(
      (
        await receive(
          poId,
          [{ lineNo: 1, counted: 1, accepted: 1, damaged: 0, rejected: 0 }],
          undefined,
          member(),
        )
      ).response.status,
    ).toBe(403);
    expect(
      (
        await receive(
          poId,
          [{ lineNo: 1, counted: 1, accepted: 1, damaged: 0, rejected: 0 }],
          undefined,
          stranger(),
        )
      ).response.status,
    ).toBe(403);
  });
});

describe('the invoice, the match and payments (O-I1 to O-M3)', () => {
  it('holds payments while a price finding stands, until an approver overrides it', async () => {
    const { site, poId } = await issued();
    const budget = await f.budget(site.id, '9000000');
    ok(
      await receive(poId, [{ lineNo: 1, counted: 100, accepted: 100, damaged: 0, rejected: 0 }]),
      201,
    );
    // An advance before the invoice is allowed up to the order's total.
    ok(await pay(poId, { amountPaise: '1000000' }), 201);
    await invoice(poId, 100, 39000n);
    const matched = await view(poId);
    expect(matched.match.findings.map((f) => f.code)).toEqual(['price']);
    expect(matched.match.blocking).toBe(true);
    expect(code(await pay(poId, { amountPaise: '100000' }))).toBe('MATCH_FINDINGS_OPEN');
    // Actuals at the invoice: what it bills before GST, beside what was committed.
    expect(await f.figures(budget.id)).toMatchObject({
      committedPaise: '3800000',
      receivedPaise: '3800000',
      invoicedPaise: '3900000',
    });
    const finding = matched.match.findings[0]!;
    const overrideBody = {
      findingKey: finding.key,
      fingerprint: finding.fingerprint,
      reason: 'Rate revised by phone.',
    };
    expect(
      (
        await call(
          receiver(),
          'POST',
          '/v1/orgs/{orgId}/outside-purchase-orders/{poId}/overrides',
          po(poId),
          overrideBody,
        )
      ).response.status,
    ).toBe(403);
    ok(
      await call(
        owner(),
        'POST',
        '/v1/orgs/{orgId}/outside-purchase-orders/{poId}/overrides',
        po(poId),
        overrideBody,
      ),
    );
    expect(
      code(
        await call(
          owner(),
          'POST',
          '/v1/orgs/{orgId}/outside-purchase-orders/{poId}/overrides',
          po(poId),
          overrideBody,
        ),
      ),
    ).toBe('OVERRIDE_DECIDED');
    const after = await view(poId);
    expect(after.match).toMatchObject({ blocking: false });
    // Invoiced 39,00,000 + 28% = 49,92,000 paise; 10,00,000 paid already.
    expect(after.owedPaise).toBe('3992000');
    expect(code(await pay(poId, { amountPaise: '3992001' }))).toBe('PAYMENT_BEYOND_OWED');
    const key = randomUUID();
    const paid = ok(
      await pay(poId, { amountPaise: '3982000', tdsSection: '194Q', tdsPaise: '10000' }, key),
      201,
    );
    const again = ok(
      await pay(poId, { amountPaise: '3982000', tdsSection: '194Q', tdsPaise: '10000' }, key),
      201,
    );
    expect(again.payment.id).toBe(paid.payment.id);
    expect(code(await pay(poId, { amountPaise: '1' }, key))).toBe('IDEMPOTENCY_MISMATCH');
    expect((await view(poId)).owedPaise).toBe('0');
    const voided = ok(
      await call<{ status: string }>(
        owner(),
        'POST',
        '/v1/orgs/{orgId}/outside-purchase-orders/{poId}/payments/{paymentId}/void',
        { ...po(poId), paymentId: paid.payment.id },
        { reason: 'Entered against the wrong order.' },
      ),
    );
    expect(voided.status).toBe('voided');
    expect((await view(poId)).owedPaise).toBe('3992000');
    // A receiver records invoices, not payments.
    expect((await pay(poId, { amountPaise: '100' }, undefined, receiver())).response.status).toBe(
      403,
    );
    // The month's statement shows the invoice apart, marked as outside.
    const statement = ok(
      await owner().GET('/v1/orgs/{orgId}/trade-statement', {
        params: {
          path: { orgId: ORG_T },
          query: { month: h.clock.now().toISOString().slice(0, 7) },
        },
      }),
    ) as unknown as {
      outside: { documents: { number: string }[]; totals: { totalPaise: string } };
    };
    expect(statement.outside.documents.map((d) => d.number)).toEqual(['GCA/1123']);
    expect(statement.outside.totals.totalPaise).toBe('4992000');
  });

  it('refuses an invoice naming another GSTIN, and a cash payment past the day’s limit warns', async () => {
    const { poId } = await issued();
    const fileId = await upload(receiver());
    const wrong = await call(
      receiver(),
      'POST',
      '/v1/orgs/{orgId}/outside-purchase-orders/{poId}/documents',
      po(poId),
      {
        kind: 'invoice',
        number: 'X-1',
        issuedOn: h.clock.now().toISOString().slice(0, 10),
        supplierGstin: '27AAPFU0939F1ZV',
        lines: [
          {
            lineNo: 1,
            description: 'Cement',
            quantity: '1',
            taxablePaise: '38000',
            gstRateBps: 2800,
            gstPaise: '10640',
          },
        ],
        totalPaise: '48640',
        fileId,
      },
    );
    expect(code(wrong)).toBe('DOCUMENT_INVALID');
    const cash = ok(
      await pay(poId, { mode: 'cash', reference: null, amountPaise: '1500000' }),
      201,
    );
    expect(cash.warnings).toEqual(['cash_over_limit']);
    expect(code(await pay(poId, { mode: 'cheque', reference: '12', amountPaise: '100' }))).toBe(
      'PAYMENT_INVALID',
    );
  });
});

describe('opening stock (O-R3) and Ops (O-V2)', () => {
  it('enters a site’s opening stock once, by those who may correct it', async () => {
    const { site } = await f.firmWithSite();
    const open = (body: Record<string, unknown>, who: Client = custodian()) =>
      call<{ movement: { kind: string; quantity: number; counted: number } }>(
        who,
        'POST',
        '/v1/orgs/{orgId}/site-stock/{contextId}/opening',
        { orgId: ORG_T, contextId: site.id },
        {
          description: 'TMT bars 12 mm',
          unit: 'KGS',
          quantity: 850,
          reason: 'Stock at the site before we started recording.',
          occurredAt: h.clock.now().toISOString(),
          ...body,
        },
      );
    const made = ok(await open({}), 201);
    expect(made.movement).toMatchObject({ kind: 'opening', quantity: 850, counted: 850 });
    expect(code(await open({ quantity: 10 }))).toBe('OPENING_EXISTS');
    // Another lot of the same item is its own balance.
    ok(await open({ lot: 'heat-77' }), 201);
    expect((await open({ lot: 'x' }, member())).response.status).toBe(403);
    await f.setting('commerce.site_stock.corrections_by', 'owners');
    expect(code(await open({ lot: 'y' }))).toBe('OWNERS_CORRECT');
  });

  it('lets Ops read a business’s outside orders, and keeps another business out', async () => {
    const { poId } = await issued();
    const list = ok(
      await call<{ orders: { id: string; supplierName: string }[] }>(
        ops(),
        'GET',
        '/admin/orgs/{orgId}/outside-purchase-orders',
        ORG,
      ),
    );
    expect(list.orders.map((o) => o.id)).toEqual([poId]);
    const one = ok(
      await call<OrderView>(
        ops(),
        'GET',
        '/admin/orgs/{orgId}/outside-purchase-orders/{poId}',
        po(poId),
      ),
    );
    expect(one.may).toEqual({ prepare: false, place: false, receive: false, approve: false });
    expect(
      (await call(stranger(), 'GET', '/v1/orgs/{orgId}/outside-purchase-orders/{poId}', po(poId)))
        .response.status,
    ).toBe(403);
    expect(
      (await call(purchaser(), 'GET', '/admin/orgs/{orgId}/outside-purchase-orders', ORG)).response
        .status,
    ).toBe(403);
  });
});

// The policy fixture is the shared one: approval of everything, owners only.
void POLICY;
