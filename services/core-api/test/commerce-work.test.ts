// Materials orders after confirmation, slice C (docs/design/materials-orders.md §3, §4): the plan's
// verify (order → pay → deliver with proof → release after the window → invoices), the e-way bill
// rule (C4), claims that freeze the money and their settlement (C5–C7), and the sweeps.
import { auditLog } from '@platform/db-kit';
import { DEFAULT_EDITION, partOn } from '@platform/kernel';
import { eq, like, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { coreModules } from '../src/app';
import { materialsOrderClaims, materialsOrders } from './schema';
import { approveAsSecond, openedApproval, requireSecondApprover } from './approval-gates';
import { commerceFixtures, CUSTOMER, SELLER, SELLER_GSTIN } from './commerce-fixtures';
import { ORG_A, PRINCIPALS, startHarness, type Harness } from './harness';

let h: Harness;
const f = commerceFixtures(() => h);

/**
 * Every order here is a project's materials order, placed from its materials list: the link between
 * the products (editions.md §5 L11), so these run where the default edition has it, Combined.
 */
const describeLinked = describe.runIf(partOn(DEFAULT_EDITION, 'link.projectMaterials'));

beforeAll(async () => {
  h = await startHarness();
});
afterAll(async () => {
  await h?.close();
});
beforeEach(async () => {
  await h.reset();
});

const DAY_MS = 86_400_000;
const sweep = () => coreModules(h.deps).commerce.sweep();
const orderPath = (id: string) => ({ params: { path: { id } } });

async function dispatched(quantities: { tiles?: number; adhesive?: number } = {}, ewb?: string) {
  const order = await f.confirmed(quantities);
  const res = await f.seller().POST('/v1/orgs/{orgId}/materials-orders/{id}/dispatch', {
    ...f.sellerPath(order.id),
    body: { ...(ewb ? { ewayBillNumber: ewb } : {}), vehicleNumber: 'ka01ab1234' },
  });
  expect(res.response.status, JSON.stringify(res.error)).toBe(200);
  return f.row(order.id);
}

async function delivered(quantities: { tiles?: number; adhesive?: number } = {}) {
  const order = await dispatched(quantities);
  const res = await f.seller().POST('/v1/orgs/{orgId}/materials-orders/{id}/deliver', {
    ...f.sellerPath(order.id),
    body: { proofPhotoIds: [await f.proof()], receivedBy: 'Asha (site supervisor)' },
  });
  expect(res.response.status, JSON.stringify(res.error)).toBe(200);
  return f.row(order.id);
}

/** Finance refunded the disputed hold at Payments (two-person approval) and the PA paid it. */
async function financeRefunds(order: { id: string; holdId: string }, paise: bigint, whole = false) {
  h.milestonePayments.refunds.set(`finance:${order.id}:${paise}`, {
    holdId: order.holdId,
    amountPaise: paise,
    reason: 'Claim accepted',
  });
  await f.paymentEvent('payments.hold.refunded.v1', {
    holdId: order.holdId,
    purposeRef: order.id,
    amountPaise: String(paise),
    holdStatus: whole ? 'refunded' : 'held',
  });
}

describeLinked('the plan’s verify', () => {
  it('pay → invoice at dispatch → deliver with proof → release after the window → invoices', async () => {
    const order = await f.confirmed();
    // Q4: the invoice comes first (the e-way bill quotes it), with the seller's address (C8).
    const invoiced = await f.seller().POST('/v1/orgs/{orgId}/materials-orders/{id}/invoice', {
      ...f.sellerPath(order.id),
    });
    expect(invoiced.data).toMatchObject({ status: 'confirmed', invoiceNumber: 'SP/2627/000001' });
    const issued = h.orderInvoices.issued[0];
    expect(issued?.input).toMatchObject({
      payeeRef: SELLER,
      supplier: {
        gstin: SELLER_GSTIN,
        name: 'Kaveri Building Supplies Pvt Ltd',
        address: '14 Old Madras Road, Bengaluru, KA 560016',
      },
      placeOfSupply: '29',
      lines: [
        expect.objectContaining({
          hsnCode: '69072100',
          quantity: '10',
          unit: 'BOX',
          gstRateBps: 1800,
        }),
        expect.objectContaining({ hsnCode: '3214', quantity: '5', unit: 'BAG' }),
      ],
    });

    const sent = await f.seller().POST('/v1/orgs/{orgId}/materials-orders/{id}/dispatch', {
      ...f.sellerPath(order.id),
      body: { vehicleNumber: 'ka01ab1234' },
    });
    expect(sent.data).toMatchObject({ status: 'dispatched', vehicleNumber: 'KA01AB1234' });
    expect(h.orderInvoices.issued).toHaveLength(1);

    const photo = await f.proof();
    const done = await f.seller().POST('/v1/orgs/{orgId}/materials-orders/{id}/deliver', {
      ...f.sellerPath(order.id),
      body: { proofPhotoIds: [photo], receivedBy: 'Asha (site supervisor)' },
    });
    expect(done.data?.status).toBe('delivered');
    const releaseAt = new Date(h.clock.now().getTime() + 7 * DAY_MS);
    expect(done.data?.releaseAt).toBe(releaseAt.toISOString());
    // D14: scheduled at Payments seven days on; commission per line (5% tiles, 3% adhesive).
    const schedule = h.milestonePayments.schedules.get(order.holdId);
    expect(schedule?.at).toEqual(releaseAt);
    expect(schedule?.breakdown).toMatchObject({
      payeeRef: SELLER,
      payeeKind: 'seller',
      gstClassification: 'registered',
      supplyPaise: 1_416_000n,
      supplyTaxablePaise: 1_200_000n,
      commissionPaise: 56_000n,
      commissionGstPaise: 10_080n,
      tdsPaise: 1_200n,
      tcsCgstPaise: 3_000n,
      tcsSgstPaise: 3_000n,
      tcsIgstPaise: 0n,
      customerStateCode: '29',
      payeeStateCode: '29',
    });
    expect(done.data?.release).toMatchObject({
      netPaise: String(1_416_000 - 1_200 - 6_000 - 66_080),
    });
    // SVC-5: the seller's word that it delivered starts no clock; claims stay open until the
    // release unless the customer confirms the goods arrived.
    expect(await f.events('commerce.materials_order.delivered.v1')).toEqual([
      expect.objectContaining({
        orderId: order.id,
        releaseAt: releaseAt.toISOString(),
        claimBy: releaseAt.toISOString(),
      }),
    ]);

    // The window passes; Payments' auto-release pays the seller and its event closes the order.
    h.clock.advance(7 * DAY_MS);
    await f.paymentEvent('payments.hold.released.v1', {
      holdId: order.holdId,
      purposeRef: order.id,
      payeeRef: SELLER,
      payoutIds: ['pay_1'],
    });
    expect(await f.row(order.id)).toMatchObject({ status: 'released' });
    expect(await f.events('commerce.materials_order.released.v1')).toEqual([
      { orderId: order.id, customerId: CUSTOMER, sellerOrgId: SELLER, payoutIds: ['pay_1'] },
    ]);
    const mine = await f.customer().GET('/v1/materials-orders/{id}', orderPath(order.id));
    expect(mine.data).toMatchObject({
      status: 'released',
      invoiceNumber: 'SP/2627/000001',
      receivedBy: 'Asha (site supervisor)',
      proofPhotos: [{ id: photo }],
      invoices: [{ number: 'SP/2627/000001', kind: 'supply', totalPaise: '1416000' }],
      sellerCard: {
        orgId: SELLER,
        legalName: 'Kaveri Building Supplies Pvt Ltd',
        address: '14 Old Madras Road, Bengaluru, KA 560016',
      },
    });
  });

  it('cannot dispatch above ₹50,000 without an e-way bill number or a vehicle to make one (C4, G2)', async () => {
    const order = await f.confirmed({ tiles: 50 });
    expect(order.amountPaise).toBe(5_900_000n + 236_000n);
    const refused = await f.seller().POST('/v1/orgs/{orgId}/materials-orders/{id}/dispatch', {
      ...f.sellerPath(order.id),
      body: {},
    });
    expect(refused.error?.error.code).toBe('VEHICLE_REQUIRED');
    expect((await f.row(order.id)).status).toBe('confirmed');
    const bad = await f.seller().POST('/v1/orgs/{orgId}/materials-orders/{id}/dispatch', {
      ...f.sellerPath(order.id),
      body: { ewayBillNumber: '1234' },
    });
    expect(bad.response.status).toBe(400);
    const sent = await f.seller().POST('/v1/orgs/{orgId}/materials-orders/{id}/dispatch', {
      ...f.sellerPath(order.id),
      body: { ewayBillNumber: '341001234567' },
    });
    expect(sent.data).toMatchObject({
      status: 'dispatched',
      ewayBillRequired: true,
      ewayBillNumber: '341001234567',
    });
    // The database holds the rule too.
    await expect(
      h.service.db.execute(
        sql`update materials_orders set eway_bill_number = null where id = ${order.id}`,
      ),
    ).rejects.toThrow();
  });

  it('generates the e-way bill once when the seller gives its vehicle instead (gst-services.md G2, G3)', async () => {
    const order = await f.confirmed({ tiles: 50 });
    // GST services down: nothing is dispatched and no bill is made.
    h.gst.down = true;
    const down = await f.seller().POST('/v1/orgs/{orgId}/materials-orders/{id}/dispatch', {
      ...f.sellerPath(order.id),
      body: { vehicleNumber: 'ka 01 ab 1234' },
    });
    expect(down.response.status).toBe(503);
    expect(down.error?.error.code).toBe('GST_SERVICES_UNAVAILABLE');
    expect((await f.row(order.id)).status).toBe('confirmed');
    h.gst.down = false;

    const sent = await f.seller().POST('/v1/orgs/{orgId}/materials-orders/{id}/dispatch', {
      ...f.sellerPath(order.id),
      body: { vehicleNumber: 'ka 01 ab 1234' },
    });
    expect(sent.data, JSON.stringify(sent.error)).toMatchObject({
      status: 'dispatched',
      ewayBillGenerated: true,
      ewayBillNumber: expect.stringMatching(/^[1-9]\d{11}$/),
      vehicleNumber: 'KA 01 AB 1234',
    });
    expect(sent.data?.ewayBillValidUntil).not.toBeNull();
    // One bill: the provider was asked once, and a repeat dispatch asks nothing.
    expect(h.gst.calls).toBe(1);
    const again = await f.seller().POST('/v1/orgs/{orgId}/materials-orders/{id}/dispatch', {
      ...f.sellerPath(order.id),
      body: { vehicleNumber: 'KA 01 AB 1234' },
    });
    expect(again.data?.ewayBillNumber).toBe(sent.data?.ewayBillNumber);
    expect(h.gst.calls).toBe(1);
  });

  it('reuses a kept bill only while it is valid and names the vehicle (G3)', async () => {
    const order = await f.confirmed({ tiles: 50 });
    // The dispatch's commit fails after the bill was made: the bill is kept on the order.
    h.gst.down = false;
    const first = await f.seller().POST('/v1/orgs/{orgId}/materials-orders/{id}/dispatch', {
      ...f.sellerPath(order.id),
      body: { vehicleNumber: 'KA01AB1234' },
    });
    expect(first.data?.ewayBillGenerated).toBe(true);
    // Rewind the order to before its dispatch, as a failed commit would leave it.
    await h.service.db.execute(
      sql`update materials_orders set status = 'confirmed', dispatched_at = null where id = ${order.id}`,
    );
    const otherTruck = await f.seller().POST('/v1/orgs/{orgId}/materials-orders/{id}/dispatch', {
      ...f.sellerPath(order.id),
      body: { vehicleNumber: 'KA02CD5678' },
    });
    expect(otherTruck.data?.ewayBillNumber).not.toBe(first.data?.ewayBillNumber);
    expect(h.gst.calls).toBe(2);
    await h.service.db.execute(
      sql`update materials_orders set status = 'confirmed', dispatched_at = null where id = ${order.id}`,
    );
    // Two days on, the bill has lapsed: a new one is made for the same truck.
    h.clock.advance(2 * 86_400_000);
    await f.seller().POST('/v1/orgs/{orgId}/materials-orders/{id}/dispatch', {
      ...f.sellerPath(order.id),
      body: { vehicleNumber: 'KA02CD5678' },
    });
    expect(h.gst.calls).toBe(3);
  });

  it('makes no bill below ₹50,000 or when the seller gives its own', async () => {
    const small = await f.confirmed();
    const sent = await f.seller().POST('/v1/orgs/{orgId}/materials-orders/{id}/dispatch', {
      ...f.sellerPath(small.id),
      body: { vehicleNumber: 'KA01AB1234' },
    });
    expect(sent.data).toMatchObject({
      status: 'dispatched',
      ewayBillNumber: null,
      ewayBillGenerated: false,
    });
    expect(h.gst.bills.size).toBe(0);
  });

  it('refuses steps out of order, other parties’ photos, and photos used elsewhere', async () => {
    const order = await f.paid();
    const early = await f.seller().POST('/v1/orgs/{orgId}/materials-orders/{id}/dispatch', {
      ...f.sellerPath(order.id),
      body: {},
    });
    expect(early.error?.error.code).toBe('ORDER_INVALID_STATE');
    const notYet = await f.seller().POST('/v1/orgs/{orgId}/materials-orders/{id}/deliver', {
      ...f.sellerPath(order.id),
      body: { proofPhotoIds: [await f.proof()], receivedBy: 'Asha' },
    });
    expect(notYet.error?.error.code).toBe('ORDER_INVALID_STATE');
    await f.seller().POST('/v1/orgs/{orgId}/materials-orders/{id}/confirm', {
      ...f.sellerPath(order.id),
      body: { promisedDate: '2026-10-16' },
    });
    await f.seller().POST('/v1/orgs/{orgId}/materials-orders/{id}/dispatch', {
      ...f.sellerPath(order.id),
      body: {},
    });
    const theirs = await f.seller().POST('/v1/orgs/{orgId}/materials-orders/{id}/deliver', {
      ...f.sellerPath(order.id),
      body: { proofPhotoIds: [await f.proof({ kind: 'org', id: ORG_A })], receivedBy: 'Asha' },
    });
    expect(theirs.error?.error.code).toBe('PROOF_PHOTOS_INVALID');
    // Ops record it for the seller with their own upload (Q3).
    const byOps = await f.admin().POST('/admin/materials-orders/{id}/deliver', {
      ...orderPath(order.id),
      body: { proofPhotoIds: [await f.proof({ kind: 'platform' })], receivedBy: 'Asha' },
    });
    expect(byOps.data).toMatchObject({ status: 'delivered', release: { payeeRef: SELLER } });
    expect(h.milestonePayments.schedules.has(order.holdId)).toBe(true);
  });

  it('refuses an invoice without the seller’s registered address (C8)', async () => {
    const order = await f.confirmed();
    await h.service.db.execute(
      sql`update network_parties set registered_address = null where org_id = ${SELLER}`,
    );
    const res = await f.seller().POST('/v1/orgs/{orgId}/materials-orders/{id}/dispatch', {
      ...f.sellerPath(order.id),
      body: {},
    });
    expect(res.error?.error.code).toBe('SUPPLIER_ADDRESS_MISSING');
    expect(h.orderInvoices.issued).toEqual([]);
  });
});

describeLinked('cancelling an invoiced order (Q7, C7)', () => {
  it('is Ops’ only, refunds everything and credits the whole invoice', async () => {
    const order = await f.confirmed();
    await f.seller().POST('/v1/orgs/{orgId}/materials-orders/{id}/invoice', f.sellerPath(order.id));
    const mine = await f.customer().POST('/v1/materials-orders/{id}/cancel', {
      ...orderPath(order.id),
      body: { reason: 'Changed my mind' },
    });
    expect(mine.error?.error.code).toBe('ORDER_INVOICED');
    const ops = await f.admin().POST('/admin/materials-orders/{id}/cancel', {
      ...orderPath(order.id),
      body: { reason: 'The customer asked us to cancel' },
    });
    expect(ops.data).toMatchObject({ status: 'refunding', creditNoteId: expect.any(String) });
    const note = h.orderInvoices.issued.find((i) => i.kind === 'credit_note');
    expect(note?.totalPaise).toBe(1_416_000n);
    expect([...h.milestonePayments.refunds.values()][0]?.amountPaise).toBe(1_416_000n);
  });
});

const userIdOf = (token: string) => (PRINCIPALS[token] as { userId: string }).userId;
const ADMIN = userIdOf('staff-admin');
const SECOND = userIdOf('staff-claims-second');
const NOTE = 'The photos show the boxes intact.';
type Client = ReturnType<Harness['client']>;

describeLinked('claims at delivery (Q6, C5–C7)', () => {
  const claim = async (orderId: string, lines = [{ lineNo: 1, quantity: 2 }]) =>
    f.customer().POST('/v1/materials-orders/{id}/claim', {
      ...orderPath(orderId),
      body: {
        description: 'Two boxes arrived with cracked tiles.',
        photoIds: [await f.sitePhoto()],
        lines,
      },
    });
  const second = () => h.client('staff-claims-second');
  /** The first Ops member's half of a rejection (SVC-8): recorded, waiting for another. */
  const askToReject = (orderId: string, who: Client = f.admin()) =>
    who.POST('/admin/materials-orders/{id}/claim/resolve', {
      ...orderPath(orderId),
      body: { outcome: 'reject', note: NOTE },
    });
  const approveReject = (orderId: string, requestedAt: string, who: Client = second()) =>
    who.POST('/admin/materials-orders/{id}/claim/reject/approve', {
      ...orderPath(orderId),
      body: { requestedAt },
    });
  const declineReject = (orderId: string, requestedAt: string, who: Client = second()) =>
    who.POST('/admin/materials-orders/{id}/claim/reject/decline', {
      ...orderPath(orderId),
      body: { requestedAt, note: 'The cracks are in the photos.' },
    });
  const claimAudit = async (orderId: string) => {
    const id = (await f.claimRow(orderId))!.id;
    return (
      await h.service.db
        .select()
        .from(auditLog)
        .where(eq(auditLog.aggregateId, id))
        .orderBy(auditLog.id)
    ).map((a) => ({ action: a.action, actor: a.actorId, after: a.after }));
  };

  it('disputes the hold first, so nothing pays out, and a rejection takes two Ops members', async () => {
    const order = await delivered();
    const raised = await claim(order.id);
    expect(raised.data).toMatchObject({
      status: 'claimed',
      claim: { status: 'open', lines: [{ lineNo: 1, quantity: 2 }] },
    });
    expect(h.milestonePayments.disputed.get(order.holdId)).toBe(order.id);
    expect(await f.events('commerce.materials_order.claim_raised.v1')).toHaveLength(1);
    const seen = await f
      .seller()
      .GET('/v1/orgs/{orgId}/materials-orders/{id}', f.sellerPath(order.id));
    expect(seen.data?.claim?.description).toBe('Two boxes arrived with cracked tiles.');
    const again = await claim(order.id);
    expect(again.data?.status).toBe('claimed');

    // SVC-8: one person's rejection is only a request; the money stays held.
    const asked = await askToReject(order.id);
    const requestedAt = h.clock.now().toISOString();
    expect(asked.data).toMatchObject({
      status: 'claimed',
      claim: { status: 'open' },
      claimRejectRequest: { requestedBy: ADMIN, requestedAt, note: NOTE },
    });
    expect(h.milestonePayments.disputed.get(order.holdId)).toBe(order.id);
    expect(await f.events('commerce.materials_order.claim_resolved.v1')).toEqual([]);
    // Neither the customer nor the seller sees Ops' internal request.
    const mine = await f.customer().GET('/v1/materials-orders/{id}', orderPath(order.id));
    expect(mine.data?.claim?.status).toBe('open');
    expect(mine.data).not.toHaveProperty('claimRejectRequest');

    // A second Ops member approves it: the claim is rejected and the release goes ahead.
    h.clock.advance(60_000);
    const rejected = await approveReject(order.id, requestedAt);
    expect(rejected.data).toMatchObject({
      status: 'delivered',
      claim: { status: 'rejected', decisionNote: NOTE },
      claimRejectRequest: { requestedBy: ADMIN, requestedAt },
      claimDecidedBy: SECOND,
    });
    expect(h.milestonePayments.disputed.has(order.holdId)).toBe(false);
    expect(await f.events('commerce.materials_order.claim_resolved.v1')).toEqual([
      expect.objectContaining({ orderId: order.id, outcome: 'reject', refundPaise: null }),
    ]);
    // Each step is audited with who took it.
    expect(await claimAudit(order.id)).toEqual([
      expect.objectContaining({ action: 'commerce.claim.reject_requested', actor: ADMIN }),
      expect.objectContaining({
        action: 'commerce.claim.rejected',
        actor: SECOND,
        after: expect.objectContaining({ requestedBy: ADMIN, requestedAt }),
      }),
    ]);
    const twice = await claim(order.id);
    expect(twice.error?.error.code).toBe('ORDER_CLAIMED');
  });

  it('never lets the one who asked to reject approve it', async () => {
    const order = await delivered();
    await claim(order.id);
    const asked = await askToReject(order.id);
    const requestedAt = asked.data!.claimRejectRequest!.requestedAt;
    const own = await approveReject(order.id, requestedAt, f.admin());
    expect(own.response.status).toBe(403);
    expect(own.error?.error.code).toBe('OWN_REJECT_REQUEST');
    expect((await f.claimRow(order.id))?.status).toBe('open');
    expect((await f.row(order.id)).status).toBe('claimed');
    expect(h.milestonePayments.disputed.get(order.holdId)).toBe(order.id);
    // Asking again is the same request, not a second vote.
    h.clock.advance(60_000);
    const repeated = await askToReject(order.id);
    expect(repeated.data?.claimRejectRequest?.requestedAt).toBe(requestedAt);
    // While it waits, another member neither asks again nor accepts over it.
    const other = await askToReject(order.id, second());
    expect(other.error?.error.code).toBe('CLAIM_REJECT_PENDING');
    const accept = await second().POST('/admin/materials-orders/{id}/claim/resolve', {
      ...orderPath(order.id),
      body: { outcome: 'refund', note: 'Two boxes broken' },
    });
    expect(accept.error?.error.code).toBe('CLAIM_REJECT_PENDING');
    expect((await f.claimRow(order.id))?.status).toBe('open');
  });

  it('refuses a stale request: a declined one cannot be approved, and a new one starts over', async () => {
    const order = await delivered();
    await claim(order.id);
    const first = (await askToReject(order.id)).data!.claimRejectRequest!.requestedAt;
    const declined = await declineReject(order.id, first);
    expect(declined.data).toMatchObject({
      status: 'claimed',
      claim: { status: 'open' },
      claimRejectRequest: null,
    });
    expect((await approveReject(order.id, first)).error?.error.code).toBe('CLAIM_REQUEST_STALE');
    expect((await declineReject(order.id, first)).error?.error.code).toBe('CLAIM_REQUEST_STALE');
    h.clock.advance(60_000);
    const fresh = (await askToReject(order.id)).data!.claimRejectRequest!.requestedAt;
    expect(fresh).not.toBe(first);
    expect((await approveReject(order.id, first)).error?.error.code).toBe('CLAIM_REQUEST_STALE');
    expect((await f.claimRow(order.id))?.status).toBe('open');
    const rejected = await approveReject(order.id, fresh);
    expect(rejected.data?.claim?.status).toBe('rejected');
    expect((await claimAudit(order.id)).map((a) => a.action)).toEqual([
      'commerce.claim.reject_requested',
      'commerce.claim.reject_declined',
      'commerce.claim.reject_requested',
      'commerce.claim.rejected',
    ]);
  });

  it('decides claims with commerce:claims:resolve, not commerce:manage', async () => {
    const order = await delivered();
    await claim(order.id);
    const manager = h.client('staff-commerce-manager');
    expect((await askToReject(order.id, manager)).response.status).toBe(403);
    const asked = await askToReject(order.id);
    const requestedAt = asked.data!.claimRejectRequest!.requestedAt;
    expect((await approveReject(order.id, requestedAt, manager)).response.status).toBe(403);
    expect((await declineReject(order.id, requestedAt, manager)).response.status).toBe(403);
    expect((await f.claimRow(order.id))?.status).toBe('open');
  });

  it('refunds accepted lines through Finance, credits them and releases the rest', async () => {
    const order = await delivered();
    await claim(order.id, [
      { lineNo: 1, quantity: 3 },
      { lineNo: 2, quantity: 1 },
    ]);
    const tooMuch = await f.admin().POST('/admin/materials-orders/{id}/claim/resolve', {
      ...orderPath(order.id),
      body: { outcome: 'refund', lines: [{ lineNo: 1, quantity: 4 }], note: 'All of it' },
    });
    expect(tooMuch.error?.error.code).toBe('CLAIM_LINES_INVALID');
    const accepted = await f.admin().POST('/admin/materials-orders/{id}/claim/resolve', {
      ...orderPath(order.id),
      body: { outcome: 'refund', lines: [{ lineNo: 1, quantity: 2 }], note: 'Two boxes broken' },
    });
    expect(accepted.data).toMatchObject({
      status: 'claimed',
      claim: { status: 'accepted', refundPaise: '236000' },
    });
    expect(await f.events('commerce.materials_order.claim_resolved.v1')).toEqual([
      expect.objectContaining({ outcome: 'refund', refundPaise: '236000' }),
    ]);
    // Finance refunds a different amount: left for Ops and Finance to reconcile.
    await f.paymentEvent('payments.hold.refunded.v1', {
      holdId: order.holdId,
      purposeRef: order.id,
      amountPaise: '1000',
      holdStatus: 'held',
    });
    expect((await f.claimRow(order.id))?.status).toBe('accepted');
    expect(
      await h.service.db
        .select()
        .from(auditLog)
        .where(eq(auditLog.action, 'commerce.materials_order.claim_refund_mismatch')),
    ).toHaveLength(1);

    await financeRefunds(order, 236_000n);
    expect((await f.claimRow(order.id))?.status).toBe('refunded');
    expect(await sweep()).toBeGreaterThanOrEqual(1);
    const claimRow = await f.claimRow(order.id);
    expect(claimRow).toMatchObject({ status: 'settled', creditNoteId: expect.any(String) });
    const note = h.orderInvoices.issued.find((i) => i.kind === 'credit_note');
    expect(note?.input).toMatchObject({
      lines: [{ lineNo: 1, quantity: '2', taxablePaise: 200_000n, gstPaise: 36_000n }],
    });
    expect(h.milestonePayments.disputed.has(order.holdId)).toBe(false);
    // The net release keeps its original time, with TCS, TDS and commission on what was kept.
    const schedule = h.milestonePayments.schedules.get(order.holdId);
    expect(schedule?.at).toEqual(order.releaseAt);
    expect(schedule?.breakdown).toMatchObject({
      supplyPaise: 1_180_000n,
      supplyTaxablePaise: 1_000_000n,
      commissionPaise: 40_000n + 6_000n,
      tdsPaise: 1_000n,
      tcsCgstPaise: 2_500n,
    });
    expect((await f.row(order.id)).status).toBe('delivered');
  });

  it('waits for an approval policy’s second approver before accepting lines (§6.2)', async () => {
    await requireSecondApprover(h, 'commerce.refund.goodwill');
    const order = await delivered();
    await claim(order.id);
    const asked = await f.admin().POST('/admin/materials-orders/{id}/claim/resolve', {
      ...orderPath(order.id),
      body: { outcome: 'refund', lines: [{ lineNo: 1, quantity: 2 }], note: 'Two boxes broken' },
    });
    expect(asked.response.status).toBe(409);
    const approvalId = openedApproval(asked.error);
    expect((await f.claimRow(order.id))!.status).toBe('open');
    expect(await f.events('commerce.materials_order.claim_resolved.v1')).toEqual([]);
    expect((await approveAsSecond(h, approvalId)).status).toBe('done');
    expect((await f.claimRow(order.id))!.status).toBe('accepted');
    expect(await f.events('commerce.materials_order.claim_resolved.v1')).toEqual([
      expect.objectContaining({ outcome: 'refund', refundPaise: '236000' }),
    ]);
  });

  it('ends the order refunded when Finance refunds everything, with a full credit note', async () => {
    const order = await delivered();
    await claim(order.id, [
      { lineNo: 1, quantity: 10 },
      { lineNo: 2, quantity: 5 },
    ]);
    await f.admin().POST('/admin/materials-orders/{id}/claim/resolve', {
      ...orderPath(order.id),
      body: { outcome: 'refund', note: 'Wrong tiles delivered' },
    });
    await financeRefunds(order, 1_416_000n, true);
    expect((await f.row(order.id)).status).toBe('refunded');
    await sweep();
    expect((await f.claimRow(order.id))?.status).toBe('settled');
    expect(h.orderInvoices.issued.find((i) => i.kind === 'credit_note')?.totalPaise).toBe(
      1_416_000n,
    );
  });

  it('settles a newer claim when a whole batch of older ones cannot be settled', async () => {
    const order = await delivered();
    await claim(order.id);
    await f.admin().POST('/admin/materials-orders/{id}/claim/resolve', {
      ...orderPath(order.id),
      body: { outcome: 'refund', lines: [{ lineNo: 1, quantity: 2 }], note: 'Two boxes broken' },
    });
    await financeRefunds(order, 236_000n);
    const claimed = await f.row(order.id);
    const refunded = (await f.claimRow(order.id))!;
    // 50 older refunded claims whose credit notes Payments refuses (invoices it does not know): a
    // whole sweep's batch ahead of this one, which oldest-first alone would never reach.
    const stuck = Array.from({ length: 50 }, (_, i) => `stuck_${i}`);
    await h.service.db.insert(materialsOrders).values(
      stuck.map((s) => ({
        ...claimed,
        id: `mto_${s}`,
        holdId: `hold_${s}`,
        invoiceId: `inv_${s}`,
      })),
    );
    await h.service.db.insert(materialsOrderClaims).values(
      stuck.map((s) => ({
        ...refunded,
        id: `moc_${s}`,
        orderId: `mto_${s}`,
        updatedAt: new Date(refunded.updatedAt.getTime() - 60 * 60_000),
      })),
    );
    const notes = vi.spyOn(h.orderInvoices, 'creditNote');
    await sweep();
    expect(notes).toHaveBeenCalledTimes(50);
    expect((await f.claimRow(order.id))?.status).toBe('refunded');
    // Each that failed goes after those not tried yet, and waits 15 minutes.
    await sweep();
    expect((await f.claimRow(order.id))?.status).toBe('settled');
    expect(notes).toHaveBeenCalledTimes(51);
    await sweep();
    expect(notes).toHaveBeenCalledTimes(51);
    h.clock.advance(15 * 60_000);
    await sweep();
    expect(notes).toHaveBeenCalledTimes(101);
    notes.mockRestore();
  });

  it('decides once: of a rejection asked for and a refund at the same time, one wins', async () => {
    const order = await delivered();
    await claim(order.id);
    const decide = (outcome: 'reject' | 'refund', who: Client) =>
      who.POST('/admin/materials-orders/{id}/claim/resolve', {
        ...orderPath(order.id),
        body: { outcome, note: `Decided: ${outcome}` },
      });
    const [asked, refunded] = await Promise.all([
      decide('reject', f.admin()),
      decide('refund', second()),
    ]);
    const won = [asked, refunded].filter((r) => r.response.status === 200);
    expect(won).toHaveLength(1);
    const lost = asked.response.status === 200 ? refunded : asked;
    expect(['CLAIM_DECIDED', 'CLAIM_REJECT_PENDING']).toContain(lost.error?.error.code);
    // Either way the hold stays disputed: a request moves no money, an acceptance waits for Finance.
    expect((await f.row(order.id)).status).toBe('claimed');
    expect(h.milestonePayments.disputed.get(order.holdId)).toBe(order.id);
  });

  it('decides once: of an approval and a withdrawal at the same time, the loser changes nothing', async () => {
    const order = await delivered();
    await claim(order.id);
    const requestedAt = (await askToReject(order.id)).data!.claimRejectRequest!.requestedAt;
    // The one who asked may withdraw their own request (declining keeps the money held).
    const [approved, withdrawn] = await Promise.all([
      approveReject(order.id, requestedAt),
      declineReject(order.id, requestedAt, f.admin()),
    ]);
    const won = [approved, withdrawn].filter((r) => r.response.status === 200);
    expect(won).toHaveLength(1);
    const lost = approved.response.status === 200 ? withdrawn : approved;
    expect(lost.error?.error.code).toBe('CLAIM_REQUEST_STALE');
    const rejected = approved.response.status === 200;
    expect((await f.claimRow(order.id))?.status).toBe(rejected ? 'rejected' : 'open');
    expect(h.milestonePayments.disputed.has(order.holdId)).toBe(!rejected);
  });

  it('keeps a rejection when Payments is down after it, and clears the dispute later', async () => {
    const order = await delivered();
    await claim(order.id);
    const requestedAt = (await askToReject(order.id)).data!.claimRejectRequest!.requestedAt;
    h.milestonePayments.down = true;
    const rejected = await approveReject(order.id, requestedAt);
    h.milestonePayments.down = false;
    expect(rejected.data).toMatchObject({ status: 'delivered', claim: { status: 'rejected' } });
    expect(h.milestonePayments.disputed.has(order.holdId)).toBe(true);
    expect(
      await h.service.db
        .select()
        .from(auditLog)
        .where(eq(auditLog.action, 'commerce.materials_order.payments_deferred')),
    ).toHaveLength(1);
    // Repeating the approval clears it, as does Ops repeating the rejection; failing both, the
    // overdue sweep does before releasing. The one who asked still cannot approve it.
    expect((await approveReject(order.id, requestedAt, f.admin())).response.status).toBe(403);
    expect(h.milestonePayments.disputed.has(order.holdId)).toBe(true);
    const again = await approveReject(order.id, requestedAt);
    expect(again.data?.status).toBe('delivered');
    expect(h.milestonePayments.disputed.has(order.holdId)).toBe(false);
    expect((await askToReject(order.id)).data?.claim?.status).toBe('rejected');
  });

  it('refuses a claim once the money was released, and photos that are not the customer’s', async () => {
    const order = await delivered();
    h.milestonePayments.released.set(
      order.holdId,
      h.milestonePayments.schedules.get(order.holdId)!.breakdown,
    );
    expect((await claim(order.id)).error?.error.code).toBe('ORDER_RELEASED');
    h.milestonePayments.released.delete(order.holdId);
    const strangersPhoto = await f.customer().POST('/v1/materials-orders/{id}/claim', {
      ...orderPath(order.id),
      body: {
        description: 'Two boxes arrived with cracked tiles.',
        photoIds: [await f.sitePhoto('usr_01M4T0000000000000OUTSIDER')],
        lines: [{ lineNo: 1, quantity: 1 }],
      },
    });
    expect(strangersPhoto.error?.error.code).toBe('CLAIM_PHOTOS_INVALID');
  });
});

describeLinked('the claim window (Q6, R1-52 SVC-5)', () => {
  const claim = async (orderId: string) =>
    f.customer().POST('/v1/materials-orders/{id}/claim', {
      ...orderPath(orderId),
      body: {
        description: 'Two boxes arrived with cracked tiles.',
        photoIds: [await f.sitePhoto()],
        lines: [{ lineNo: 1, quantity: 2 }],
      },
    });
  const received = (orderId: string, who = f.customer()) =>
    who.POST('/v1/materials-orders/{id}/received', orderPath(orderId));

  it('is not started by the seller’s delivery note: claims stay open after 48 hours', async () => {
    const order = await delivered();
    const releaseAt = order.releaseAt!.toISOString();
    const mine = await f.customer().GET('/v1/materials-orders/{id}', orderPath(order.id));
    expect(mine.data).toMatchObject({ claimBy: releaseAt, acknowledgedAt: null });
    h.clock.advance(2 * DAY_MS + 60_000);
    const raised = await claim(order.id);
    expect(raised.response.status, JSON.stringify(raised.error)).toBe(200);
    expect(raised.data?.status).toBe('claimed');
  });

  it('closes at the release when the customer never confirms the delivery', async () => {
    const order = await delivered();
    h.clock.advance(7 * DAY_MS + 60_000);
    expect((await claim(order.id)).error?.error.code).toBe('CLAIM_WINDOW_CLOSED');
  });

  it('runs 48 hours from the customer’s own confirmation that the goods arrived', async () => {
    const early = await dispatched();
    expect((await received(early.id)).error?.error.code).toBe('ORDER_INVALID_STATE');
    await f.seller().POST('/v1/orgs/{orgId}/materials-orders/{id}/deliver', {
      ...f.sellerPath(early.id),
      body: { proofPhotoIds: [await f.proof()], receivedBy: 'Asha (site supervisor)' },
    });
    const order = await f.row(early.id);
    // Only the order's own customer confirms it.
    expect((await received(order.id, h.client('outsider'))).response.status).toBe(404);
    h.clock.advance(DAY_MS);
    const confirmedAt = h.clock.now();
    const confirmed = await received(order.id);
    expect(confirmed.data).toMatchObject({
      status: 'delivered',
      acknowledgedAt: confirmedAt.toISOString(),
      claimBy: new Date(confirmedAt.getTime() + 2 * DAY_MS).toISOString(),
    });
    // Confirming again changes nothing; Ops see when it was confirmed.
    h.clock.advance(60_000);
    expect((await received(order.id)).data?.acknowledgedAt).toBe(confirmedAt.toISOString());
    const ops = await f.admin().GET('/admin/materials-orders/{id}', orderPath(order.id));
    expect(ops.data).toMatchObject({ acknowledgedAt: confirmedAt.toISOString() });
    expect(
      await h.service.db
        .select()
        .from(auditLog)
        .where(eq(auditLog.action, 'commerce.materials_order.acknowledged')),
    ).toEqual([expect.objectContaining({ actorId: CUSTOMER, aggregateId: order.id })]);
    h.clock.advance(2 * DAY_MS);
    expect((await claim(order.id)).error?.error.code).toBe('CLAIM_WINDOW_CLOSED');
  });
});

describeLinked('the sweeps', () => {
  it('release a delivered order Payments parked past its time, priced afresh', async () => {
    const order = await delivered();
    expect(await sweep()).toBe(0);
    h.clock.advance(7 * DAY_MS + 16 * 60_000);
    expect(await sweep()).toBe(1);
    expect(h.milestonePayments.released.get(order.holdId)).toMatchObject({
      supplyPaise: 1_416_000n,
    });
    // Until its event lands the order still looks overdue: asked again 15 minutes on, not on
    // every pass.
    const releases = vi.spyOn(h.milestonePayments, 'release');
    expect(await sweep()).toBe(0);
    expect(releases).not.toHaveBeenCalled();
    h.clock.advance(15 * 60_000);
    expect(await sweep()).toBe(1);
    expect(releases).toHaveBeenCalledTimes(1);
    releases.mockRestore();
    // A release event for an order not delivered is recorded, not applied.
    const other = await f.row(order.id);
    await f.paymentEvent('payments.hold.released.v1', {
      holdId: other.holdId,
      purposeRef: other.id,
      payeeRef: SELLER,
      payoutIds: [],
    });
    expect((await f.row(order.id)).status).toBe('released');
    await f.paymentEvent('payments.hold.released.v1', {
      holdId: other.holdId,
      purposeRef: other.id,
      payeeRef: SELLER,
      payoutIds: [],
    });
    expect(
      await h.service.db
        .select()
        .from(auditLog)
        .where(eq(auditLog.action, 'commerce.materials_order.release_unmatched')),
    ).toHaveLength(1);
  });

  it('record a delivery Payments cannot schedule yet, and release it at its time', async () => {
    const order = await dispatched();
    h.milestonePayments.down = true;
    const res = await f.seller().POST('/v1/orgs/{orgId}/materials-orders/{id}/deliver', {
      ...f.sellerPath(order.id),
      body: { proofPhotoIds: [await f.proof()], receivedBy: 'Asha (site supervisor)' },
    });
    h.milestonePayments.down = false;
    expect(res.data?.status).toBe('delivered');
    expect(h.milestonePayments.schedules.has(order.holdId)).toBe(false);
    h.clock.advance(7 * DAY_MS + 16 * 60_000);
    expect(await sweep()).toBe(1);
    expect(h.milestonePayments.released.has(order.holdId)).toBe(true);
  });

  it('clear a dispute a delivered order kept, before releasing it', async () => {
    const order = await delivered();
    // A claim whose own transaction never committed left the hold disputed.
    await h.milestonePayments.dispute(order.holdId, order.id);
    h.clock.advance(7 * DAY_MS + 16 * 60_000);
    expect(await sweep()).toBe(1);
    expect(h.milestonePayments.disputed.has(order.holdId)).toBe(false);
    expect(h.milestonePayments.released.has(order.holdId)).toBe(true);
  });

  it('leave a freeze someone else put on the hold: only its own claim dispute is cleared', async () => {
    const order = await delivered();
    await h.milestonePayments.dispute(order.holdId, order.id);
    // Ops froze the order's hold at Payments by hand (R1-52): the sweep must not undo that.
    h.milestonePayments.othersDisputes.set(order.holdId, 'tkt_ops');
    const clears = vi.spyOn(h.milestonePayments, 'clearDispute');
    h.clock.advance(7 * DAY_MS + 16 * 60_000);
    expect(await sweep()).toBe(0);
    expect(clears.mock.calls).toEqual([[order.holdId, order.id]]);
    clears.mockRestore();
    expect(h.milestonePayments.othersDisputes.get(order.holdId)).toBe('tkt_ops');
    expect(h.milestonePayments.released.has(order.holdId)).toBe(false);
    expect((await f.row(order.id)).status).toBe('delivered');
  });

  it('reach a newer order when a whole batch of older ones cannot be released', async () => {
    const order = await delivered();
    // 50 older orders Payments will not release (say Finance froze their holds): a whole
    // sweep's batch ahead of this one, which oldest-first alone would never reach.
    const stuck = Array.from({ length: 50 }, (_, i) => ({
      ...order,
      id: `mto_stuck_${i}`,
      holdId: `hold_stuck_${i}`,
      releaseAt: new Date(order.releaseAt!.getTime() - 60 * 60_000),
    }));
    await h.service.db.insert(materialsOrders).values(stuck);
    // Their holds hold the money, so each gets as far as the release and is refused there.
    const intent = [...h.milestonePayments.intents.values()].find(
      (i) => i.holdId === order.holdId,
    )!;
    for (const s of stuck) {
      h.milestonePayments.intents.set(s.id, { ...intent, holdId: s.holdId, purposeRef: s.id });
      h.milestonePayments.othersDisputes.set(s.holdId, 'tkt_finance');
    }
    const releases = vi.spyOn(h.milestonePayments, 'release');
    h.clock.advance(7 * DAY_MS + 16 * 60_000);
    expect(await sweep()).toBe(0);
    expect(releases.mock.calls.map(([hold]) => hold).sort()).toEqual(
      stuck.map((s) => s.holdId).sort(),
    );
    releases.mockRestore();
    expect(h.milestonePayments.released.has(order.holdId)).toBe(false);
    // Each tried and failed goes after those not tried yet.
    expect(await sweep()).toBe(1);
    expect(h.milestonePayments.released.has(order.holdId)).toBe(true);
    const tried = await h.service.db
      .select({ at: materialsOrders.releaseTriedAt })
      .from(materialsOrders)
      .where(like(materialsOrders.id, 'mto_stuck_%'));
    expect(tried.map((r) => r.at)).toEqual(stuck.map(() => h.clock.now()));
  });
});
