// Invoice, purchase order and receipt matching over the API (docs/design/invoice-matching.md;
// plan TD-15): a business's order invoiced by the platform and received short; the supplier's
// own invoice of more than was ordered and received, counting only once confirmed, holding the
// supplier's payout after the grace until the documents are put right and Ops override once (a
// stale figure and a second decision refused), released after; Ops unable to close the exception by
// hand; a business's approver overriding only where its policy allows; a copy of the issued invoice
// reconciled; a number used on another order; the AI's reading kept as evidence and used once; a
// finding after the money was released a refund investigation; a dealer's quotation; another
// business, seller and member refused throughout.
import { randomUUID } from 'node:crypto';
import { newId } from '@platform/kernel';
import { and, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  auditLog,
  commerceCartBuyers,
  commerceInvoiceMatches,
  commerceOrderExceptions,
  commerceSupplierDocuments,
  configValues,
  materialsOrders,
  mediaObjects,
  outboxEvents,
} from './schema';
import { invoiceMatchRules as R } from '../src/modules/commerce';
import { SELLER, SITE } from './commerce-fixtures';
import { ORG_A, ORG_T, startHarness, type Harness } from './harness';
import { CONTACT, marketplaceFixtures, SELLER_TWO } from './marketplace-fixtures';
import { DESIGN_FIRM } from './trade-fixtures';

let h: Harness;
const m = marketplaceFixtures(() => h);

beforeAll(async () => {
  h = await startHarness();
});
afterAll(async () => {
  await h?.close();
});
beforeEach(async () => {
  await h.reset();
  await h.service.db.delete(commerceCartBuyers);
  m.reset();
  // The writes' rate limit outlives a reset; every test here writes as a few people.
  await setting('commerce.matching.writes_per_hour', 1_000);
});

type Client = ReturnType<Harness['client']>;
type Res<T> = { response: Response; error?: unknown; data?: T };
interface Finding {
  key: string;
  code: string;
  set: string | null;
  expected: string;
  actual: string;
  fingerprint: string;
  blocks: boolean;
  otherOrderIds: string[];
  overridden: { side: string } | null;
}
interface Doc {
  id: string;
  status: string;
  version: number;
  number: string;
  reconciled: string | null;
  ai: { model: string; promptVersion: string; fieldsKept: string[] } | null;
  evidence: { number: { page: number | null; source: string | null } } | null;
  fileUrl: string | null;
}
interface Match {
  status: string;
  remedy: string;
  holdsPayout: boolean;
  lines: {
    lineNo: number;
    ordered: number;
    accepted: number;
    issued: number | null;
    supplier: number | null;
  }[];
  issued: { number: string; kind: string }[];
  documents: Doc[];
  findings: Finding[];
  overrides: { side: string; reason: string | null }[];
  mayOverride: boolean;
  exceptionId?: string | null;
}

const seller = () => h.client('seller-owner');
const sellerMember = () => h.client('seller-member');
const sellerTwo = () => h.client('seller-two-owner');
const owner = () => h.client('trade-owner');
const receiver = () => h.client('trade-receiver');
const purchaser = () => h.client('trade-purchaser');
const member = () => h.client('trade-member');
const stranger = () => h.client('org-owner');
const ops = () => h.client('staff-claims-second');
const manager = () => h.client('staff-commerce-manager');
const db = () => h.service.db;
const code = (res: { error?: unknown }) =>
  (res.error as { error?: { code?: string } } | undefined)?.error?.code;
const keyed = () => ({ 'idempotency-key': randomUUID() });

/** Any route by its template (new routes before the contracts are regenerated). */
const call = <T = Match>(
  who: Client,
  method: 'GET' | 'POST',
  path: string,
  pathParams: Record<string, string>,
  body?: unknown,
  header?: Record<string, string>,
) =>
  (who[method] as (p: string, o: unknown) => Promise<Res<T>>).call(who, path, {
    params: { path: pathParams, ...(header ? { header } : {}) },
    ...(body !== undefined ? { body } : {}),
  });

const PDF = new TextEncoder().encode('%PDF-1.7\n1 0 obj << /Type /Catalog >> endobj\n');

/** A `supplier_invoice` file of the side's organisation, as Media keeps it once uploaded. */
async function upload(who: Client, orgId: string): Promise<string> {
  const signed = await who.POST('/v1/media/uploads', {
    body: {
      purpose: 'supplier_invoice',
      contentType: 'application/pdf',
      sizeBytes: PDF.byteLength,
      orgId,
    } as never,
  });
  expect(signed.response.status, JSON.stringify(signed.error)).toBe(201);
  const id = signed.data!.id;
  const [row] = await db().select().from(mediaObjects).where(eq(mediaObjects.id, id));
  h.mediaStore.upload(row!.storageKey, PDF, 'application/pdf');
  const done = await who.POST('/v1/media/{mediaId}/complete', {
    params: { path: { mediaId: id } },
  });
  expect(done.response.status, JSON.stringify(done.error)).toBe(200);
  return id;
}

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe1]);
/** A WebP's first bytes: what the medium variant holds in the memory store. */
const WEBP = new Uint8Array([
  0x52, 0x49, 0x46, 0x46, 0x24, 0, 0, 0, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x20,
]);

/**
 * A photo of an invoice as Media holds it: the original as the phone took it and, once processed
 * (`ready`), its EXIF-free medium variant.
 */
async function photo(orgId: string, status: 'ready' | 'uploaded' = 'ready'): Promise<string> {
  const id = newId('med');
  const key = `private/supplier_invoice/2026/10/${id}`;
  await h.mediaStore.put(key, JPEG, 'image/jpeg');
  await h.mediaStore.put(`${key}.medium.webp`, WEBP, 'image/webp');
  const variants =
    status === 'ready'
      ? JSON.stringify({ thumb: `${key}.thumb.webp`, medium: `${key}.medium.webp` })
      : null;
  await db().execute(
    sql`insert into media_objects (id, purpose, owner_kind, owner_id, storage_key, content_type, size_bytes, status, variants, created_by, created_at, updated_at, expires_at)
        values (${id}, 'supplier_invoice', 'org', ${orgId}, ${key}, 'image/jpeg', ${JPEG.byteLength}, ${status},
          ${variants}::jsonb, 'usr_01M4T00000000000000SELLER', now(), now(), now() + interval '7 days')`,
  );
  return id;
}

/** A value of the register from a minute ago, as an activation leaves it; `scope` as given. */
async function setting(key: string, value: unknown, scope = 'default') {
  h.clock.advance(1_000);
  const from = new Date(h.clock.now().getTime() - 60_000);
  await db()
    .insert(configValues)
    .values({
      id: newId('cfv'),
      key,
      scope,
      value,
      validFrom: from,
      status: 'active',
      approval: 'one',
      createdBy: 'system',
      createdAt: from,
      activatedBy: 'system',
      activatedAt: from,
    });
  await h.deps.settings.reload();
}

/** The firm verified for trade buying (trade-accounts.md T1). */
async function verifiedFirm() {
  const tier = await m.admin().POST('/admin/pricing/trade-tiers', {
    body: {
      tier: 'gold',
      scope: 'default',
      discountBps: 1000,
      effectiveFrom: h.clock.now().toISOString(),
    },
  });
  expect(tier.response.status, JSON.stringify(tier.error)).toBe(201);
  const at = { params: { path: { orgId: ORG_T } } };
  await owner().PUT('/v1/orgs/{orgId}/network', { ...at, body: DESIGN_FIRM as never });
  await owner().POST('/v1/orgs/{orgId}/network/submit', at);
  const approved = await h.client('staff-ops').POST('/admin/network/parties/{orgId}/decision', {
    ...at,
    body: { decision: 'approve', note: 'GST and PAN checked.', tradeTier: 'gold' },
  });
  expect(approved.response.status, JSON.stringify(approved.error)).toBe(200);
}

type Market = Awaited<ReturnType<typeof m.market>>;

/**
 * The firm's own-delivery order of `quantity` boxes of tiles, paid and accepted: it has a purchase
 * order. The market and the firm are set up once; a second order passes the first one's `set`.
 */
async function firmOrder(quantity: number, given?: Market) {
  const set = given ?? (await m.market());
  if (!given) await verifiedFirm();
  const chosen = await owner().PUT('/v1/cart/buyer', { body: { orgId: ORG_T } });
  expect(chosen.response.status, JSON.stringify(chosen.error)).toBe(200);
  const line = await owner().PUT('/v1/cart/lines/{variantId}', {
    params: { path: { variantId: set.tiles } },
    body: { quantity, city: 'Bengaluru' },
  });
  expect(line.response.status, JSON.stringify(line.error)).toBe(200);
  const placed = await owner().POST('/v1/checkouts', {
    params: { header: keyed() },
    body: { addressId: SITE, contact: CONTACT } as never,
  });
  expect(placed.response.status, JSON.stringify(placed.error)).toBe(201);
  const checkout = placed.data!.checkout;
  await m.pay(checkout);
  const id = checkout.orders[0]!.id;
  const accepted = await seller().POST('/v1/orgs/{orgId}/seller-orders/{id}/accept', {
    params: { path: { orgId: SELLER, id } },
    body: { promisedDate: '2026-10-20' },
  });
  expect(accepted.response.status, JSON.stringify(accepted.error)).toBe(200);
  return { id, set, line: (await m.order(id)).lines[0]! };
}

async function dispatch(id: string) {
  const sent = await seller().POST('/v1/orgs/{orgId}/seller-orders/{id}/dispatch', {
    params: { path: { orgId: SELLER, id } },
    body: { vehicleNumber: 'KA01AB1234' },
  });
  expect(sent.response.status, JSON.stringify(sent.error)).toBe(200);
}
async function deliver(id: string) {
  const done = await seller().POST('/v1/orgs/{orgId}/seller-orders/{id}/deliver', {
    params: { path: { orgId: SELLER, id } },
    body: { proofPhotoIds: [await m.proof()], receivedBy: 'Site store' },
  });
  expect(done.response.status, JSON.stringify(done.error)).toBe(200);
}
/** The receiver counts `accepted` of the line, the rest of what was sent short. */
async function receive(id: string, counted: number) {
  const got = await call(
    receiver(),
    'POST',
    '/v1/orgs/{orgId}/receiving/{orderId}/receipts',
    { orgId: ORG_T, orderId: id },
    {
      receivedAt: h.clock.now().toISOString(),
      lines: [{ lineNo: 1, counted, accepted: counted, damaged: 0, rejected: 0, held: 0 }],
      photoIds: [],
    },
    keyed(),
  );
  expect(got.response.status, JSON.stringify(got.error)).toBe(200);
}

const exceptionsOf = (orderId: string) =>
  db().select().from(commerceOrderExceptions).where(eq(commerceOrderExceptions.orderId, orderId));
const disputed = async (orderId: string) => {
  const order = await m.order(orderId);
  return h.milestonePayments.disputeRefs.get(order.holdId)?.has(`receiving:${orderId}`) ?? false;
};
/** Ops take and close an open exception of the order with evidence. */
async function opsClose(orderId: string, kind: string) {
  const row = (await exceptionsOf(orderId)).find((e) => e.kind === kind && e.status === 'open')!;
  const take = (path: string, body: unknown) =>
    call(manager(), 'POST', `/admin/order-exceptions/{id}/${path}`, { id: row.id }, body);
  expect((await take('take', {})).response.status).toBe(200);
  return take('resolve', {
    resolution: 'other',
    evidence: 'The buyer accepted the shortfall in writing.',
  });
}

// ---- The match as each party reads it ----
const asBuyer = (id: string, who: Client = member(), orgId = ORG_T) =>
  call(who, 'GET', '/v1/orgs/{orgId}/matching/{orderId}', { orgId, orderId: id });
const asSeller = (id: string, who: Client = seller(), orgId = SELLER) =>
  call(who, 'GET', '/v1/orgs/{orgId}/seller-orders/{id}/matching', { orgId, id });
const asOps = (id: string) => call(ops(), 'GET', '/admin/seller-orders/{id}/matching', { id });
const recheck = (id: string) =>
  call(manager(), 'POST', '/admin/seller-orders/{id}/matching/check', { id });

/** An invoice body of `quantity` boxes of the order's line at its rate (or `rateBps` GST). */
function invoiceOf(
  line: { quantity: number; taxablePaise: string; gstRateBps: number },
  quantity: number,
  number: string,
  fileId: string,
  over: Record<string, unknown> = {},
) {
  const taxable = R.divRound(BigInt(line.taxablePaise) * BigInt(quantity), BigInt(line.quantity));
  const gst = R.divRound(taxable * BigInt(line.gstRateBps), 10_000n);
  return {
    kind: 'invoice',
    number,
    // The harness's day is 2026-10-13: a document is dated before it.
    issuedOn: '2026-10-10',
    supplierGstin: '29ABCDE1234F1Z5',
    lines: [
      {
        lineNo: 1,
        description: 'Floor tiles',
        quantity: String(quantity),
        taxablePaise: String(taxable),
        gstRateBps: line.gstRateBps,
        gstPaise: String(gst),
      },
    ],
    totalPaise: String(taxable + gst),
    fileId,
    ...over,
  };
}
const sellerRecord = (id: string, body: unknown, who: Client = seller(), orgId = SELLER) =>
  call<Doc>(
    who,
    'POST',
    '/v1/orgs/{orgId}/seller-orders/{id}/invoices',
    { orgId, id },
    body,
    keyed(),
  );
const sellerConfirm = (id: string, doc: Doc, who: Client = seller()) =>
  call<Doc>(
    who,
    'POST',
    '/v1/orgs/{orgId}/seller-orders/{id}/invoices/{documentId}/confirm',
    { orgId: SELLER, id, documentId: doc.id },
    { version: doc.version },
  );
const sellerWithdraw = (id: string, doc: Doc) =>
  call<Doc>(
    seller(),
    'POST',
    '/v1/orgs/{orgId}/seller-orders/{id}/invoices/{documentId}/withdraw',
    { orgId: SELLER, id, documentId: doc.id },
    { version: doc.version, reason: 'Our accounts typed the wrong quantity.' },
  );
async function confirmed(id: string, body: unknown): Promise<Doc> {
  const made = await sellerRecord(id, body);
  expect(made.response.status, JSON.stringify(made.error)).toBe(201);
  const done = await sellerConfirm(id, made.data!);
  expect(done.response.status, JSON.stringify(done.error)).toBe(200);
  return done.data!;
}
const opsOverride = (
  id: string,
  f: Pick<Finding, 'key' | 'fingerprint'>,
  reason = 'Checked with both sides.',
) =>
  call(
    ops(),
    'POST',
    '/admin/seller-orders/{id}/matching/overrides',
    { id },
    {
      findingKey: f.key,
      fingerprint: f.fingerprint,
      reason,
    },
  );
const pastGrace = () => h.clock.advance(31 * 60_000);
const codesOf = (match: Match) => match.findings.map((f) => `${f.code}:${f.set ?? '-'}`).sort();

describe('the roadmap’s example: invoice 100, purchase order 90, accepted 85 (M2 to M5, M10 to M12)', () => {
  it('finds each difference, holds the payout once confirmed, and frees it only when put right', async () => {
    const { id, line } = await firmOrder(90);
    await dispatch(id);
    await receive(id, 85);
    await deliver(id);
    // TD-10's own shortage holds the money first; the buyer accepts it and Ops close it.
    expect((await opsClose(id, 'shortage')).response.status).toBe(200);
    await m.commerce().receiving.sweep();
    expect(await disputed(id)).toBe(false);

    // The platform invoiced 90 at dispatch; 85 were accepted.
    const first = (await asBuyer(id)).data!;
    expect(first.lines[0]).toMatchObject({ ordered: 90, accepted: 85, issued: 90, supplier: null });
    expect(first.issued.map((i) => i.kind)).toEqual(['supply']);
    expect(codesOf(first)).toEqual(['qty_over_received:issued']);

    // The supplier's own invoice of 100: a draft counts for nothing.
    const file = await upload(seller(), SELLER);
    const draft = await sellerRecord(id, invoiceOf(line, 100, 'TALLY/42', file));
    expect(draft.response.status, JSON.stringify(draft.error)).toBe(201);
    expect(draft.data).toMatchObject({ status: 'draft', number: 'TALLY/42' });
    expect(codesOf((await asBuyer(id)).data!)).toEqual(['qty_over_received:issued']);
    // A member who only reads, and another seller, cannot confirm it.
    expect((await sellerConfirm(id, draft.data!, sellerMember())).response.status).toBe(403);
    const done = await sellerConfirm(id, draft.data!);
    expect(done.response.status, JSON.stringify(done.error)).toBe(200);
    // The same number again on the order is refused.
    expect(code(await sellerRecord(id, invoiceOf(line, 100, 'tally-42', file)))).toBe(
      'DOCUMENT_EXISTS',
    );

    const seen = (await asBuyer(id)).data!;
    expect(codesOf(seen)).toEqual([
      'issued_conflict:supplier',
      'qty_over_ordered:supplier',
      'qty_over_received:issued',
      'qty_over_received:supplier',
    ]);
    const overOrdered = seen.findings.find((f) => f.code === 'qty_over_ordered')!;
    expect(overOrdered).toMatchObject({ expected: '90', actual: '100', blocks: true });
    expect(seen.lines[0]).toMatchObject({ issued: 90, supplier: 100 });
    // Within the grace nothing is held and nobody is asked.
    expect(seen.holdsPayout).toBe(false);
    expect(await disputed(id)).toBe(false);

    // After the grace the sweep holds the payout and opens Ops' exception, once.
    pastGrace();
    await m.commerce().matching.sweep();
    expect(await disputed(id)).toBe(true);
    const held = (await asOps(id)).data!;
    expect(held).toMatchObject({ holdsPayout: true, remedy: 'hold_payout', status: 'exceptions' });
    expect(held.exceptionId).toBeTruthy();
    await recheck(id);
    const open = (await exceptionsOf(id)).filter((e) => e.kind === 'invoice_mismatch');
    expect(open).toHaveLength(1);
    expect(open[0]!.note).toContain('qty_over_ordered');
    expect(open[0]!.note).not.toContain('100');

    // The release falls due; the money waits.
    const order = await m.order(id);
    h.clock.set(new Date(order.releaseAt!.getTime() + 3_600_000));
    await m.commerce().work.releaseOverdue();
    expect(h.milestonePayments.released.has(order.holdId)).toBe(false);

    // Ops cannot close it by hand while a blocking finding stands.
    expect(code(await opsClose(id, 'invoice_mismatch'))).toBe('MATCH_FINDINGS_OPEN');
    // The business's approver may not override: its policy leaves it to Ops.
    const issuedFinding = held.findings.find((f) => f.key === 'qty_over_received:issued:1')!;
    const asOwner = await call(
      owner(),
      'POST',
      '/v1/orgs/{orgId}/matching/{orderId}/overrides',
      { orgId: ORG_T, orderId: id },
      {
        findingKey: issuedFinding.key,
        fingerprint: issuedFinding.fingerprint,
        reason: 'We accepted the shortfall.',
      },
    );
    expect(code(asOwner)).toBe('OVERRIDE_NOT_ALLOWED');
    expect((await asBuyer(id, owner())).data!.mayOverride).toBe(false);

    // The supplier withdraws its own invoice; the buyer accepted the shortfall, so Ops override
    // the issued set's one: a stale figure is refused, a second decision too.
    const withdrawn = await sellerWithdraw(id, done.data!);
    expect(withdrawn.data).toMatchObject({ status: 'withdrawn' });
    expect(code(await opsOverride(id, { key: issuedFinding.key, fingerprint: 'stale' }))).toBe(
      'FINDING_CHANGED',
    );
    const decided = await opsOverride(id, issuedFinding);
    expect(decided.response.status, JSON.stringify(decided.error)).toBe(200);
    expect(decided.data).toMatchObject({ holdsPayout: false, remedy: 'none', status: 'matched' });
    expect(code(await opsOverride(id, issuedFinding))).toBe('OVERRIDE_DECIDED');
    expect(await disputed(id)).toBe(false);
    expect((await exceptionsOf(id)).find((e) => e.kind === 'invoice_mismatch')).toMatchObject({
      status: 'resolved',
      resolution: 'cleared',
    });
    // FG-10 H5: the supplier heard when its payout began to wait and when it no longer did, once
    // each however often the check ran in between.
    const holds = (
      await db()
        .select()
        .from(outboxEvents)
        .where(eq(outboxEvents.type, 'commerce.invoice_match.hold_changed.v1'))
    ).map((e) => (e.envelope as { data: Record<string, unknown> }).data);
    expect(holds.map((x) => [x['orderId'], x['held']])).toEqual([
      [id, true],
      [id, false],
    ]);
    // The supplier sees the override, never its reason; the business sees why.
    expect((await asSeller(id)).data!.overrides).toEqual([
      expect.objectContaining({ side: 'ops', reason: null }),
    ]);
    expect((await asBuyer(id)).data!.overrides[0]!.reason).toBe('Checked with both sides.');

    h.clock.advance(20 * 60_000);
    await m.commerce().work.releaseOverdue();
    expect(h.milestonePayments.released.has(order.holdId)).toBe(true);
    const audits = await db()
      .select()
      .from(auditLog)
      .where(eq(auditLog.action, 'commerce.invoice_match.overridden'));
    expect(audits).toHaveLength(1);
    expect(JSON.stringify(audits[0]!.after)).not.toContain('Checked with both');
  });
});

describe('a held payout while the figures change, and credit notes together (I6, M6)', () => {
  it('keeps the payout held when a credit note changes the figures, and never credits an invoice beyond itself', async () => {
    const { id, line } = await firmOrder(10);
    await dispatch(id);
    await receive(id, 10);
    await deliver(id);
    // The supplier's copy of the issued invoice, for 12 boxes where 10 were ordered and received.
    const issued = (await asSeller(id)).data!.issued[0]!.number;
    const file = await upload(seller(), SELLER);
    const invoice = await confirmed(id, invoiceOf(line, 12, issued, file));
    pastGrace();
    await m.commerce().matching.sweep();
    expect(await disputed(id)).toBe(true);

    // Its credit note for one box: 11 against 10 is the same trouble with other figures. The
    // grace does not start again, so the payout stays held (and the money where it is).
    const note = (quantity: number, number: string) =>
      invoiceOf(line, quantity, number, file, { kind: 'credit_note', againstId: invoice.id });
    await confirmed(id, note(1, 'CN/1'));
    const after = (await asOps(id)).data!;
    expect(after.lines[0]).toMatchObject({ supplier: 11 });
    expect(codesOf(after)).toEqual(['qty_over_ordered:supplier', 'qty_over_received:supplier']);
    expect(after).toMatchObject({ holdsPayout: true, remedy: 'hold_payout' });
    expect(await disputed(id)).toBe(true);
    await m.commerce().matching.sweep();
    await m.commerce().receiving.sweep();
    expect(await disputed(id)).toBe(true);

    // Credit notes against one invoice add up: 1 and 12 of its 12 boxes is beyond it, and a draft
    // counts as much as a confirmed one.
    expect(code(await sellerRecord(id, note(12, 'CN/2')))).toBe('DOCUMENT_INVALID');
    const rest = await sellerRecord(id, note(11, 'CN/3'));
    expect(rest.response.status, JSON.stringify(rest.error)).toBe(201);
    expect(code(await sellerRecord(id, note(1, 'CN/4')))).toBe('DOCUMENT_INVALID');
  });

  it('never writes a check’s stale facts over a newer check’s finding, so the hold still comes', async () => {
    const { id, line } = await firmOrder(10);
    await dispatch(id);
    await receive(id, 10);
    await deliver(id);
    const draft = await sellerRecord(
      id,
      invoiceOf(line, 12, 'RACE/1', await upload(seller(), SELLER)),
    );
    expect(draft.response.status, JSON.stringify(draft.error)).toBe(201);
    // A check reads the order's documents (none confirmed yet); before it writes, the supplier
    // confirms its invoice of 12 for the 10 ordered, and that confirmation's own check writes first.
    const payments = h.milestonePayments;
    const original = payments.releasedWith.bind(payments);
    let raced = false;
    payments.releasedWith = async (holdId: string) => {
      if (!raced) {
        raced = true;
        const done = await sellerConfirm(id, draft.data!);
        expect(done.response.status, JSON.stringify(done.error)).toBe(200);
      }
      return original(holdId);
    };
    try {
      await m.commerce().matching.check(await m.order(id), null);
    } finally {
      payments.releasedWith = original;
    }
    expect(raced).toBe(true);
    // The slower check read the facts again under the lock: the stored finding stands (a view
    // computes its own), so its grace is not started again.
    const [stored] = await db()
      .select()
      .from(commerceInvoiceMatches)
      .where(eq(commerceInvoiceMatches.orderId, id));
    expect(stored!.findings.map((x) => `${x.code}:${x.set ?? '-'}`)).toContain(
      'qty_over_ordered:supplier',
    );
    pastGrace();
    await m.commerce().matching.sweep();
    expect((await asOps(id)).data).toMatchObject({ holdsPayout: true, remedy: 'hold_payout' });
    expect(await disputed(id)).toBe(true);
  });

  it('lets go of a held payout once its order is cancelled, so the refund is not left disputed', async () => {
    const { id, line } = await firmOrder(4);
    // Before anything is dispatched the supplier's own invoice bills 6 of the 4 ordered.
    await confirmed(id, invoiceOf(line, 6, 'PRE/1', await upload(seller(), SELLER)));
    pastGrace();
    await m.commerce().matching.sweep();
    expect(await disputed(id)).toBe(true);
    // The order is cancelled: nothing is matched any more, and Payments refunds a disputed hold
    // only by Finance's hand. The sweep still looks at a match that holds a payout.
    await db()
      .update(materialsOrders)
      .set({ status: 'cancelled' })
      .where(eq(materialsOrders.id, id));
    h.clock.advance(16 * 60_000);
    await m.commerce().matching.sweep();
    expect(await disputed(id)).toBe(false);
    expect((await asOps(id)).data).toMatchObject({ status: 'not_applicable', holdsPayout: false });
  });
});

describe('a business’s own override, a copy of the issued invoice and duplicates (M7, M8, M11)', () => {
  it('lets an approver override where its business allows it, never a member', async () => {
    const { id } = await firmOrder(10);
    await dispatch(id);
    await receive(id, 9);
    await deliver(id);
    await setting('commerce.matching.override_by', 'ops_or_buyer', `party:${ORG_T}`);
    await setting('commerce.matching.grace_minutes', 0);
    const finding = (await asBuyer(id, owner())).data!.findings[0]!;
    expect((await asBuyer(id, owner())).data!.mayOverride).toBe(true);
    expect((await asBuyer(id, member())).data!.mayOverride).toBe(false);
    const body = {
      findingKey: finding.key,
      fingerprint: finding.fingerprint,
      reason: 'Short by one, agreed.',
    };
    const path = '/v1/orgs/{orgId}/matching/{orderId}/overrides';
    expect(
      (await call(member(), 'POST', path, { orgId: ORG_T, orderId: id }, body)).response.status,
    ).toBe(403);
    const done = await call(owner(), 'POST', path, { orgId: ORG_T, orderId: id }, body);
    expect(done.response.status, JSON.stringify(done.error)).toBe(200);
    expect(done.data!.findings[0]!.overridden).toMatchObject({ side: 'buyer' });
  });

  it('reconciles the supplier’s copy of the issued invoice and never adds it again', async () => {
    const { id, line } = await firmOrder(4);
    await dispatch(id);
    const issued = (await asSeller(id)).data!.issued[0]!.number;
    const copy = await confirmed(id, invoiceOf(line, 4, issued, await upload(seller(), SELLER)));
    const view = (await asBuyer(id)).data!;
    expect(view.documents.find((d) => d.id === copy.id)).toMatchObject({
      reconciled: 'reconciled',
    });
    expect(view.findings).toEqual([]);
    expect(view.status).toBe('awaiting_receipt');
  });

  it('finds a number the supplier used on another order, naming it to the supplier and Ops only', async () => {
    const one = await firmOrder(2);
    const two = await firmOrder(3, one.set);
    await confirmed(one.id, invoiceOf(one.line, 2, 'DUP/1', await upload(seller(), SELLER)));
    await confirmed(two.id, invoiceOf(two.line, 3, 'dup-1', await upload(seller(), SELLER)));
    const dup = (match: Match) => match.findings.find((f) => f.code === 'duplicate_invoice')!;
    expect(dup((await asSeller(two.id)).data!).otherOrderIds).toEqual([one.id]);
    expect(dup((await asOps(two.id)).data!).otherOrderIds).toEqual([one.id]);
    expect(dup((await asBuyer(two.id)).data!).otherOrderIds).toEqual([]);
    expect(JSON.stringify((await asBuyer(two.id)).data)).not.toContain(one.id);
  });

  it('refuses a document that does not add up, and one of another order’s lines', async () => {
    const { id, line } = await firmOrder(2);
    const file = await upload(seller(), SELLER);
    const body = invoiceOf(line, 2, 'BAD/1', file);
    expect(code(await sellerRecord(id, { ...body, totalPaise: '1' }))).toBe('DOCUMENT_TOTAL');
    expect(
      code(await sellerRecord(id, { ...body, lines: [{ ...body.lines[0]!, lineNo: 7 }] })),
    ).toBe('DOCUMENT_INVALID');
    // Another organisation's file is not the supplier's document.
    const theirs = await upload(receiver(), ORG_T);
    expect(code(await sellerRecord(id, invoiceOf(line, 2, 'BAD/2', theirs)))).toBe('FILE_INVALID');
  });
});

describe('the AI’s reading, kept as evidence and confirmed by a person (M9)', () => {
  it('drafts with the page and words read, keeps the reading once, and counts nothing unconfirmed', async () => {
    const { id, line } = await firmOrder(10);
    const file = await upload(seller(), SELLER);
    const read = await call<{
      draft: { extractionId: string; draft: { number: { value: string; source: string } } } | null;
      meta?: { purpose: string };
    }>(
      seller(),
      'POST',
      '/v1/orgs/{orgId}/seller-orders/{id}/invoices/extract',
      { orgId: SELLER, id },
      { fileId: file, kind: 'invoice' },
    );
    expect(read.response.status, JSON.stringify(read.error)).toBe(200);
    expect(read.data!.meta).toMatchObject({ purpose: 'supplier_document_extract' });
    const reading = read.data!.draft!;
    expect(reading.draft.number).toMatchObject({ value: 'INV/26-27/0042' });
    expect(reading.draft.number.source).toContain('Invoice No');
    // The model read the PDF itself, as a document.
    expect(h.ai.requests.at(-1)!.parts.map((p) => p.kind)).toEqual(['text', 'document']);

    const body = invoiceOf(line, 10, 'INV/26-27/0042', file, {
      extractionId: reading.extractionId,
    });
    const made = await sellerRecord(id, body);
    expect(made.response.status, JSON.stringify(made.error)).toBe(201);
    expect(made.data!.status).toBe('draft');
    expect(made.data!.ai).toMatchObject({ model: 'mock-claude' });
    // The number was kept as drafted; the date (read as 15 October) was corrected.
    expect(made.data!.ai!.fieldsKept).toEqual(expect.arrayContaining(['number']));
    expect(made.data!.ai!.fieldsKept).not.toContain('issuedOn');
    expect(made.data!.evidence!.number).toMatchObject({ page: 1 });
    // A draft from AI counts for nothing until confirmed.
    expect((await asBuyer(id)).data!.lines[0]!.supplier).toBeNull();
    // The reading is used once; another side cannot use it.
    expect(code(await sellerRecord(id, { ...body, number: 'INV/2' }))).toBe('EXTRACTION_UNKNOWN');
    const buyerFile = await upload(receiver(), ORG_T);
    const asReceiver = await call<Doc>(
      receiver(),
      'POST',
      '/v1/orgs/{orgId}/matching/{orderId}/documents',
      { orgId: ORG_T, orderId: id },
      { ...body, number: 'INV/3', fileId: buyerFile },
      keyed(),
    );
    expect(code(asReceiver)).toBe('EXTRACTION_UNKNOWN');
    // Another seller's file is never read.
    const other = await call(
      seller(),
      'POST',
      '/v1/orgs/{orgId}/seller-orders/{id}/invoices/extract',
      { orgId: SELLER, id },
      { fileId: buyerFile, kind: 'invoice' },
    );
    expect(code(other)).toBe('FILE_INVALID');
    const docs = await db()
      .select()
      .from(commerceSupplierDocuments)
      .where(and(eq(commerceSupplierDocuments.orderId, id)));
    expect(docs).toHaveLength(1);
  });

  it('reads a photo through its EXIF-free variant, never the original, and waits for it', async () => {
    const { id } = await firmOrder(2);
    const read = (fileId: string) =>
      call(
        seller(),
        'POST',
        '/v1/orgs/{orgId}/seller-orders/{id}/invoices/extract',
        { orgId: SELLER, id },
        { fileId, kind: 'invoice' },
      );
    // Not processed yet: nothing is sent, least of all the original with where it was taken.
    const asked = h.ai.requests.length;
    expect(code(await read(await photo(SELLER, 'uploaded')))).toBe('PHOTO_NOT_READY');
    expect(h.ai.requests).toHaveLength(asked);
    const done = await read(await photo(SELLER));
    expect(done.response.status, JSON.stringify(done.error)).toBe(200);
    expect(h.ai.requests.at(-1)!.parts.at(-1)).toEqual({
      kind: 'image',
      label: 'document',
      image: { mediaType: 'image/webp', base64: Buffer.from(WEBP).toString('base64') },
    });
  });

  it('asks a second person to confirm a business’s document where its policy says so', async () => {
    const { id, line } = await firmOrder(5);
    await setting('commerce.matching.confirm_by_other', true, `party:${ORG_T}`);
    const file = await upload(receiver(), ORG_T);
    const path = '/v1/orgs/{orgId}/matching/{orderId}/documents';
    const made = await call<Doc>(
      receiver(),
      'POST',
      path,
      { orgId: ORG_T, orderId: id },
      invoiceOf(line, 5, 'PAPER/9', file),
      keyed(),
    );
    expect(made.response.status, JSON.stringify(made.error)).toBe(201);
    const confirm = (who: Client) =>
      call<Doc>(
        who,
        'POST',
        `${path}/{documentId}/confirm`,
        { orgId: ORG_T, orderId: id, documentId: made.data!.id },
        {
          version: made.data!.version,
        },
      );
    expect(code(await confirm(receiver()))).toBe('SELF_CONFIRM');
    const done = await confirm(owner());
    expect(done.response.status, JSON.stringify(done.error)).toBe(200);
    // The supplier sees the business's document on its own order, and cannot confirm it.
    expect((await asSeller(id)).data!.documents.map((d) => d.number)).toEqual(['PAPER/9']);
  });
});

describe('after the money was released (M10)', () => {
  it('asks Ops to investigate a refund rather than hold anything', async () => {
    const { id, line } = await firmOrder(6);
    await dispatch(id);
    await receive(id, 6);
    await deliver(id);
    const order = await m.order(id);
    h.clock.set(new Date(order.releaseAt!.getTime() + 3_600_000));
    await m.commerce().work.releaseOverdue();
    expect(h.milestonePayments.released.has(order.holdId)).toBe(true);
    await confirmed(id, invoiceOf(line, 8, 'LATE/1', await upload(seller(), SELLER)));
    pastGrace();
    await recheck(id);
    const view = (await asOps(id)).data!;
    expect(view).toMatchObject({ remedy: 'refund_investigation', holdsPayout: false });
    expect(await disputed(id)).toBe(false);
    const open = (await exceptionsOf(id)).find((e) => e.kind === 'invoice_mismatch')!;
    expect(open.note).toContain('investigate a refund');
  });
});

describe('a dealer’s quotation (M9)', () => {
  it('is kept by the business as confirmed evidence, apart from any order', async () => {
    const file = await upload(purchaser(), ORG_T);
    const made = await call<Doc>(
      purchaser(),
      'POST',
      '/v1/orgs/{orgId}/quotations',
      { orgId: ORG_T },
      {
        kind: 'quotation',
        number: 'Q-118',
        issuedOn: '2026-10-10',
        validUntil: '2026-11-30',
        supplierName: 'Shree Tiles Traders',
        lines: [
          {
            description: 'Vitrified tile 600x600',
            quantity: '120.5',
            unit: 'sqm',
            unitPricePaise: '65000',
            taxablePaise: '7832500',
            gstRateBps: 1800,
            gstPaise: '1409850',
          },
        ],
        totalPaise: '9242350',
        fileId: file,
      },
      keyed(),
    );
    expect(made.response.status, JSON.stringify(made.error)).toBe(201);
    const done = await call<Doc>(
      purchaser(),
      'POST',
      '/v1/orgs/{orgId}/quotations/{documentId}/confirm',
      { orgId: ORG_T, documentId: made.data!.id },
      { version: made.data!.version },
    );
    expect(done.data).toMatchObject({ status: 'confirmed' });
    const list = await call<{ quotations: Doc[] }>(member(), 'GET', '/v1/orgs/{orgId}/quotations', {
      orgId: ORG_T,
    });
    expect(list.data!.quotations.map((q) => q.number)).toEqual(['Q-118']);
    // A member who only reads cannot record one; another business sees none of them.
    expect(
      (await call(member(), 'POST', '/v1/orgs/{orgId}/quotations', { orgId: ORG_T }, {}, keyed()))
        .response.status,
    ).toBe(403);
    expect(
      (await call(stranger(), 'GET', '/v1/orgs/{orgId}/quotations', { orgId: ORG_A })).response
        .status,
    ).toBe(403);
  });
});

describe('who sees what (I7, M13)', () => {
  it('refuses another business, another seller and another organisation’s member', async () => {
    const { id } = await firmOrder(2);
    expect((await asBuyer(id, stranger(), ORG_A)).response.status).toBe(403);
    expect((await asBuyer(id, member(), ORG_A)).response.status).toBe(403);
    expect((await asSeller(id, sellerTwo(), SELLER_TWO)).response.status).toBe(404);
    expect((await asSeller(id, sellerMember())).response.status).toBe(200);
    expect((await asOps(id)).response.status).toBe(200);
    // Support reads Commerce (`commerce:read`, M13), and neither checks again nor overrides.
    const support = h.client('staff-support');
    const admin = '/admin/seller-orders/{id}/matching';
    expect((await call(support, 'GET', admin, { id })).response.status).toBe(200);
    expect((await call(support, 'POST', `${admin}/check`, { id })).response.status).toBe(403);
    expect(
      (
        await call(
          support,
          'POST',
          `${admin}/overrides`,
          { id },
          { findingKey: 'receipt_missing', fingerprint: 'any', reason: 'Not mine to decide.' },
        )
      ).response.status,
    ).toBe(403);
    // Ops' view is staff's alone: a member of the business is refused it.
    expect((await call(owner(), 'GET', admin, { id })).response.status).toBe(403);
  });

  it('answers 503 while Payments cannot be read for an invoiced order', async () => {
    const { id } = await firmOrder(2);
    await dispatch(id);
    h.orderInvoices.down = true;
    expect((await asBuyer(id)).response.status).toBe(503);
    h.orderInvoices.down = false;
    expect((await asBuyer(id)).response.status).toBe(200);
  });
});
