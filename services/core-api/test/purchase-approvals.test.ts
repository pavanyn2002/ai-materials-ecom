// A business's purchase approvals (docs/design/purchasing.md §8, P10 to P13; plan TD-05): a
// firm with no policy buys as before; under its policy a purchase is placed only as approved, by
// a member with the authority, whichever way it comes (the take of a saved purchase, the cart's
// checkout, an RFQ's order, a reorder); an approval is stale once the revision, the price, the
// units, the site or the payment changes, revoked with its approver's authority, and gone after
// its days; nothing is held while it waits; nothing crosses businesses.
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  auditLog,
  commerceCartBuyers,
  commerceCheckouts,
  commerceStockReservations,
  outboxEvents,
} from './schema';
import { SELLER, SITE } from './commerce-fixtures';
import { ORG_T, PRINCIPALS, STALE_SESSIONS, startHarness, type Harness } from './harness';
import { CONTACT, marketplaceFixtures } from './marketplace-fixtures';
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
  // The harness keeps whom a cart is bought for across tests: each starts buying for themselves.
  await h.service.db.delete(commerceCartBuyers);
  m.reset();
  STALE_SESSIONS.clear();
});

type Client = ReturnType<Harness['client']>;
const owner = () => h.client('trade-owner');
const partner = () => h.client('trade-partner');
const purchaser = () => h.client('trade-purchaser');
const member = () => h.client('trade-member');
const stranger = () => h.client('org-owner');
const idOf = (name: keyof typeof PRINCIPALS) => (PRINCIPALS[name] as { userId: string }).userId;
const OWNER_ID = idOf('trade-owner');
const PARTNER_ID = idOf('trade-partner');
const PURCHASER_ID = idOf('trade-purchaser');
const MEMBER_ID = idOf('trade-member');
/** The firm's own address in Identity. Ids as the routes take them (no I, L, O or U). */
const FIRM_SITE = 'adr_01M4T0000000000000000S1TE1';
const PURCHASER_SITE = 'adr_01M4T000000000000000ADDR02';
const DAY_MS = 86_400_000;
/** A user who is no member of the firm. */
const NOBODY = `usr_${'0'.repeat(20)}N0B0DY`;
const at = { params: { path: { orgId: ORG_T } } };
const of = (purchaseId: string) => ({ params: { path: { orgId: ORG_T, purchaseId } } });
const one = (approvalId: string) => ({ params: { path: { orgId: ORG_T, approvalId } } });
const keyed = () => ({ header: { 'idempotency-key': randomUUID() } });
const code = (res: { error?: unknown }) =>
  (res.error as { error?: { code?: string } } | undefined)?.error?.code;
const reason = (res: { error?: unknown }) =>
  (res.error as { error?: { details?: { reason?: string } } } | undefined)?.error?.details?.reason;

/** Identity's members of the firm, as the check asks them: two owners, a purchaser, a member. */
function team(without: readonly string[] = []) {
  const members = [
    { userId: OWNER_ID, role: 'owner' },
    { userId: PARTNER_ID, role: 'owner' },
    { userId: PURCHASER_ID, role: 'purchaser' },
    { userId: MEMBER_ID, role: 'member' },
  ];
  h.team.set(
    ORG_T,
    members.filter((x) => !without.includes(x.userId)),
  );
}

/** The firm verified by Network with a trade tier, so its members may buy for it (T1). */
async function verifiedFirm() {
  for (const [tier, discountBps] of [
    ['silver', 300],
    ['gold', 1000],
    ['platinum', 1500],
  ] as const) {
    const res = await m.admin().POST('/admin/pricing/trade-tiers', {
      body: { tier, scope: 'default', discountBps, effectiveFrom: h.clock.now().toISOString() },
    });
    expect(res.response.status, JSON.stringify(res.error)).toBe(201);
  }
  await owner().PUT('/v1/orgs/{orgId}/network', { ...at, body: DESIGN_FIRM as never });
  await owner().POST('/v1/orgs/{orgId}/network/submit', at);
  const approved = await h.client('staff-ops').POST('/admin/network/parties/{orgId}/decision', {
    ...at,
    body: { decision: 'approve', note: 'GST and PAN checked.', tradeTier: 'gold' },
  });
  expect(approved.response.status, JSON.stringify(approved.error)).toBe(200);
}

const POLICY = {
  enabled: true,
  approvalFromPaise: '0',
  selfApproval: false,
  priceToleranceBps: 0,
  approvers: [] as { userId: string; limitPaise: string | null; contextIds: string[] | null }[],
};
const readPolicy = (who: Client) => who.GET('/v1/orgs/{orgId}/purchase-policy', at);
const putPolicy = (who: Client, body: Record<string, unknown>) =>
  who.PUT('/v1/orgs/{orgId}/purchase-policy', { ...at, body: body as never });
/** The firm's policy saved again by an owner, on the version in force. */
async function policy(change: Partial<typeof POLICY> = {}) {
  const now = await readPolicy(owner());
  const res = await putPolicy(owner(), { ...POLICY, ...change, version: now.data!.version });
  expect(res.response.status, JSON.stringify(res.error)).toBe(200);
  return res.data!;
}
const delegate = (limitPaise: string | null, contextIds: string[] | null = null) => ({
  approvers: [{ userId: MEMBER_ID, limitPaise, contextIds }],
});

async function addLine(who: Client, variantId: string, quantity: number) {
  const res = await who.PUT('/v1/cart/lines/{variantId}', {
    params: { path: { variantId } },
    body: { quantity, city: 'Bengaluru' },
  });
  expect(res.response.status, JSON.stringify(res.error)).toBe(200);
}
async function buyForFirm(who: Client) {
  const chosen = await who.PUT('/v1/cart/buyer', { body: { orgId: ORG_T } });
  expect(chosen.response.status, JSON.stringify(chosen.error)).toBe(200);
}
/** The purchaser's cart saved for the firm and handed to those who place. */
async function handed(body: Record<string, unknown> = {}) {
  const res = await purchaser().POST('/v1/orgs/{orgId}/saved-purchases', {
    params: { ...at.params, ...keyed() },
    body: { name: 'Villa C tiles', city: 'Bengaluru', ...body } as never,
  });
  expect(res.response.status, JSON.stringify(res.error)).toBe(201);
  const on = await purchaser().POST('/v1/orgs/{orgId}/saved-purchases/{purchaseId}/handoff', {
    ...of(res.data!.id),
    body: { revision: 1 },
  });
  expect(on.data?.status).toBe('handed');
  return res.data!;
}
const take = (who: Client, purchaseId: string, revision = 1) =>
  who.POST('/v1/orgs/{orgId}/saved-purchases/{purchaseId}/take', {
    params: { ...of(purchaseId).params, ...keyed() },
    body: { revision },
  });
const checkOut = (who: Client, body: Record<string, unknown>) =>
  who.POST('/v1/checkouts', { params: keyed(), body: { contact: CONTACT, ...body } as never });
const ask = (who: Client, purchaseId: string, body: Record<string, unknown> = {}) =>
  who.POST('/v1/orgs/{orgId}/saved-purchases/{purchaseId}/approval', {
    ...of(purchaseId),
    body: { revision: 1, ...body } as never,
  });
const decide = (who: Client, approvalId: string, decision: 'approve' | 'reject' = 'approve') =>
  who.POST('/v1/orgs/{orgId}/purchase-approvals/{approvalId}/decision', {
    ...one(approvalId),
    body: { decision },
  });
const listed = async (who: Client = owner()) =>
  (await who.GET('/v1/orgs/{orgId}/purchase-approvals', at)).data!.approvals;
/** A request asked by the purchaser and approved by `who`. */
async function approved(purchaseId: string, who: Client = partner()) {
  const asked = await ask(purchaser(), purchaseId);
  expect(asked.response.status, JSON.stringify(asked.error)).toBe(201);
  const res = await decide(who, asked.data!.id);
  expect(res.response.status, JSON.stringify(res.error)).toBe(200);
  return res.data!;
}

/** The seller's tiles at another price, wherever it sells them (its city price and BLR-1). */
async function tilePrice(set: { tiles: string; blr1: string }, pricePaise: string) {
  const priced = await m.admin().PUT('/admin/commerce/price-list', {
    body: {
      sellerOrgId: SELLER,
      city: 'Bengaluru',
      items: [{ variantId: set.tiles, pricePaise, unit: 'BOX' }],
    },
  });
  expect(priced.response.status, JSON.stringify(priced.error)).toBe(200);
  const res = await m.admin().PUT('/admin/commerce/offers', {
    body: {
      sellerOrgId: SELLER,
      variantId: set.tiles,
      locationId: set.blr1,
      unit: 'BOX',
      pricePaise,
      stock: 60,
    } as never,
  });
  expect(res.response.status, JSON.stringify(res.error)).toBe(200);
}

function firmAddress(id: string, city: string, pincode: string) {
  h.addresses.set(id, {
    id,
    ownerId: ORG_T,
    line1: '4 Site Road',
    line2: null,
    landmark: null,
    city,
    stateCode: 'KA',
    pincode,
    contactName: null,
  });
}
async function site(name: string, siteAddressId: string) {
  const res = await purchaser().POST('/v1/orgs/{orgId}/procurement-contexts', {
    ...at,
    body: { name, siteAddressId } as never,
  });
  expect(res.response.status, JSON.stringify(res.error)).toBe(201);
  return res.data!;
}

describe('a business’s approval policy (P10)', () => {
  it('asks nothing of a firm that never saved one', async () => {
    const set = await m.market();
    await verifiedFirm();
    expect((await readPolicy(member())).data).toMatchObject({
      version: 0,
      enabled: false,
      approvers: [],
      members: [],
    });
    await addLine(purchaser(), set.tiles, 12);
    const purchase = await handed();
    // No approval can be asked for, and none is needed: it is taken and placed as in TD-04.
    const needless = await ask(purchaser(), purchase.id);
    expect(needless.response.status).toBe(409);
    expect(code(needless)).toBe('PURCHASE_APPROVAL_NOT_NEEDED');
    expect((await take(owner(), purchase.id)).response.status).toBe(200);
    const placed = await checkOut(owner(), { addressId: SITE });
    expect(placed.response.status, JSON.stringify(placed.error)).toBe(201);
    expect(await listed()).toEqual([]);
  });

  it('is kept by owners alone, a version at a time, naming only the firm’s members', async () => {
    await m.market();
    team();
    const body = { ...POLICY, version: 0 };
    expect((await putPolicy(purchaser(), body)).response.status).toBe(403);
    expect((await putPolicy(member(), body)).response.status).toBe(403);
    expect((await putPolicy(stranger(), body)).response.status).toBe(403);
    expect((await readPolicy(stranger())).response.status).toBe(403);

    const first = await putPolicy(owner(), { ...body, ...delegate('1500000') });
    expect(first.response.status, JSON.stringify(first.error)).toBe(200);
    expect(first.data).toMatchObject({
      version: 1,
      enabled: true,
      savedBy: OWNER_ID,
      approvers: [{ userId: MEMBER_ID, limitPaise: '1500000', contextIds: null }],
    });
    // The one who keeps it sees the members to name; a member sees the policy, not the team.
    expect(first.data?.members.map((x) => x.userId).sort()).toEqual(
      [OWNER_ID, PARTNER_ID, PURCHASER_ID, MEMBER_ID].sort(),
    );
    expect((await readPolicy(member())).data).toMatchObject({ version: 1, members: [] });

    // Saved on an old version: refused. Someone outside the firm, or twice: refused.
    const old = await putPolicy(partner(), body);
    expect(old.response.status).toBe(409);
    expect(code(old)).toBe('PURCHASE_POLICY_CHANGED');
    const outsider = await putPolicy(owner(), {
      ...body,
      version: 1,
      approvers: [{ userId: NOBODY, limitPaise: null, contextIds: null }],
    });
    expect(outsider.response.status).toBe(422);
    expect(code(outsider)).toBe('PURCHASE_POLICY_INVALID');
    const twice = await putPolicy(owner(), {
      ...body,
      version: 1,
      approvers: [...delegate(null).approvers, ...delegate('100').approvers],
    });
    expect(code(twice)).toBe('PURCHASE_POLICY_INVALID');
    expect((await policy({ enabled: false })).version).toBe(2);
    const audited = await h.service.db
      .select()
      .from(auditLog)
      .where(eq(auditLog.action, 'commerce.purchase_policy.saved'));
    expect(audited.map((row) => (row.after as { version: number }).version).sort()).toEqual([1, 2]);
  });
});

describe('a purchase is placed only as approved (P11, P12)', () => {
  it('waits for a member with the authority, at the take and at the checkout', async () => {
    const set = await m.market();
    await verifiedFirm();
    team();
    await policy(delegate('1000000'));
    await addLine(purchaser(), set.tiles, 12);
    const purchase = await handed();

    // Not asked for yet: no take, and no checkout of the same goods either; nothing is held.
    const early = await take(owner(), purchase.id);
    expect(early.response.status).toBe(409);
    expect(code(early)).toBe('PURCHASE_APPROVAL_REQUIRED');
    await buyForFirm(owner());
    await addLine(owner(), set.tiles, 12);
    const direct = await checkOut(owner(), { addressId: SITE });
    expect(direct.response.status).toBe(409);
    expect(code(direct)).toBe('PURCHASE_APPROVAL_REQUIRED');
    expect(await h.service.db.select().from(commerceCheckouts)).toEqual([]);
    expect(await h.service.db.select().from(commerceStockReservations)).toEqual([]);

    // The purchaser asks; a member who only reads cannot; asking again is the same request.
    expect((await ask(member(), purchase.id)).response.status).toBe(403);
    const asked = await ask(purchaser(), purchase.id, { note: 'For the ground floor.' });
    expect(asked.response.status, JSON.stringify(asked.error)).toBe(201);
    expect(asked.data).toMatchObject({
      status: 'pending',
      subjectKind: 'saved_purchase',
      subjectId: purchase.id,
      subjectRevision: 1,
      amountPaise: '1200000',
      payWith: 'checkout',
      requestedBy: PURCHASER_ID,
      note: 'For the ground floor.',
      mayDecide: false,
    });
    const approvalId = asked.data!.id;
    expect((await ask(purchaser(), purchase.id)).data?.id).toBe(approvalId);
    expect(await h.service.db.select().from(commerceStockReservations)).toEqual([]);
    const waiting = await take(owner(), purchase.id);
    expect(waiting.response.status).toBe(409);
    expect(code(waiting)).toBe('PURCHASE_APPROVAL_PENDING');

    // Who decides: not the one who asked, not a member above their limit, not another business.
    expect(code(await decide(purchaser(), approvalId))).toBe('PURCHASE_APPROVAL_OWN_REQUEST');
    const over = await decide(member(), approvalId);
    expect(over.response.status).toBe(403);
    expect(code(over)).toBe('PURCHASE_APPROVAL_OVER_LIMIT');
    expect((await decide(stranger(), approvalId)).response.status).toBe(403);
    expect(
      (await stranger().GET('/v1/orgs/{orgId}/purchase-approvals/{approvalId}', one(approvalId)))
        .response.status,
    ).toBe(403);
    expect((await stranger().GET('/v1/orgs/{orgId}/purchase-approvals', at)).response.status).toBe(
      403,
    );
    expect((await listed(member())).map((x) => [x.id, x.mayDecide])).toEqual([[approvalId, false]]);
    expect((await listed(owner())).map((x) => [x.id, x.mayDecide])).toEqual([[approvalId, true]]);

    // Their limit raised, the member approves; the same decision again changes nothing.
    await policy(delegate('1500000'));
    const given = await decide(member(), approvalId);
    expect(given.response.status, JSON.stringify(given.error)).toBe(200);
    expect(given.data).toMatchObject({
      status: 'approved',
      decidedBy: MEMBER_ID,
      decidedAs: 'delegate',
    });
    expect((await decide(member(), approvalId)).data?.status).toBe('approved');
    expect(code(await decide(partner(), approvalId, 'reject'))).toBe('PURCHASE_APPROVAL_DECIDED');
    const seen = await member().GET(
      '/v1/orgs/{orgId}/purchase-approvals/{approvalId}',
      one(approvalId),
    );
    expect(seen.data?.lines).toMatchObject([
      { variantId: set.tiles, sellerOrgId: SELLER, quantity: 12, amountPaise: '1200000' },
    ]);
    expect(typeof seen.data?.lines[0]?.title).toBe('string');

    // Approved: taken, and placed once. The approval is used up by that checkout.
    const taken = await take(owner(), purchase.id);
    expect(taken.response.status, JSON.stringify(taken.error)).toBe(200);
    const placed = await checkOut(owner(), { addressId: SITE });
    expect(placed.response.status, JSON.stringify(placed.error)).toBe(201);
    expect(await listed()).toMatchObject([
      { id: approvalId, status: 'used', usedCheckoutId: placed.data!.checkout.id },
    ]);
    // The cart is still there until it is paid: the same approval places nothing twice.
    expect((await checkOut(owner(), { addressId: SITE })).response.status).not.toBe(201);
    const audited = await h.service.db
      .select()
      .from(auditLog)
      .where(eq(auditLog.action, 'commerce.purchase_approval.approved'));
    expect(audited[0]?.after).toMatchObject({ from: 'pending', as: 'delegate' });
    // FG-10 H4: the business heard once that it waits, the member who asked once that it was
    // approved (the repeat decision and the repeat ask published nothing); never the note.
    const told = async (type: string) =>
      (await h.service.db.select().from(outboxEvents).where(eq(outboxEvents.type, type))).map(
        (e) => (e.envelope as { data: Record<string, unknown> }).data,
      );
    const requestedEvents = await told('commerce.purchase_approval.requested.v1');
    expect(requestedEvents).toEqual([
      expect.objectContaining({
        approvalId,
        requestedBy: PURCHASER_ID,
        amountPaise: '1200000',
      }),
    ]);
    expect(await told('commerce.purchase_approval.decided.v1')).toEqual([
      expect.objectContaining({ approvalId, requestedBy: PURCHASER_ID, outcome: 'approved' }),
    ]);
    expect(JSON.stringify(requestedEvents)).not.toContain('ground floor');
  });

  it('asks nothing under the policy’s amount, and lets an owner approve their own when allowed', async () => {
    const set = await m.market();
    await verifiedFirm();
    team();
    // From Rs 15,000: 12 boxes at Rs 1,000 are under it.
    await policy({ approvalFromPaise: '1500000' });
    await addLine(purchaser(), set.tiles, 12);
    const small = await handed();
    expect(code(await ask(purchaser(), small.id))).toBe('PURCHASE_APPROVAL_NOT_NEEDED');
    expect((await take(owner(), small.id)).response.status).toBe(200);
    const placed = await checkOut(owner(), { addressId: SITE });
    expect(placed.response.status, JSON.stringify(placed.error)).toBe(201);

    // An owner prepares and asks: their own request is someone else's to approve, unless allowed.
    await policy({ approvalFromPaise: '0' });
    await addLine(partner(), set.adhesive, 5);
    const res = await partner().POST('/v1/orgs/{orgId}/saved-purchases', {
      params: { ...at.params, ...keyed() },
      body: { name: 'Adhesive', city: 'Bengaluru' } as never,
    });
    expect(res.response.status, JSON.stringify(res.error)).toBe(201);
    const asked = await ask(partner(), res.data!.id);
    expect(asked.response.status, JSON.stringify(asked.error)).toBe(201);
    expect(code(await decide(partner(), asked.data!.id))).toBe('PURCHASE_APPROVAL_OWN_REQUEST');
    await policy({ approvalFromPaise: '0', selfApproval: true });
    expect((await decide(partner(), asked.data!.id)).data).toMatchObject({
      status: 'approved',
      decidedAs: 'owner',
    });
  });
});

describe('a stale, revoked or expired approval places nothing (P12, P13)', () => {
  it('is stale after a higher price, other units, another site or another payment', async () => {
    const set = await m.market();
    await verifiedFirm();
    team();
    await policy();
    firmAddress(FIRM_SITE, 'Bengaluru', '560038');
    const villa = await site('Villa E', FIRM_SITE);
    await addLine(purchaser(), set.tiles, 12);
    const purchase = await handed({ contextId: villa.id });
    await approved(purchase.id);

    // The price rose 10% since it was approved: stale, until the policy lets a price rise so far.
    await tilePrice(set, '110000');
    const dearer = await take(owner(), purchase.id);
    expect(dearer.response.status).toBe(409);
    expect([code(dearer), reason(dearer)]).toEqual(['PURCHASE_APPROVAL_STALE', 'price']);
    await policy({ priceToleranceBps: 1000 });
    const taken = await take(owner(), purchase.id);
    expect(taken.response.status, JSON.stringify(taken.error)).toBe(200);

    // The cart is the owner's now; what they place is checked again, against the same approval.
    await addLine(owner(), set.tiles, 13);
    const more = await checkOut(owner(), { procurementContextId: villa.id });
    expect([code(more), reason(more)]).toEqual(['PURCHASE_APPROVAL_STALE', 'quantity']);
    await addLine(owner(), set.tiles, 12);
    const elsewhere = await checkOut(owner(), { addressId: SITE });
    expect([code(elsewhere), reason(elsewhere)]).toEqual(['PURCHASE_APPROVAL_STALE', 'site']);
    const onCredit = await checkOut(owner(), {
      procurementContextId: villa.id,
      payWith: 'trade_credit',
    });
    expect([code(onCredit), reason(onCredit)]).toEqual(['PURCHASE_APPROVAL_STALE', 'terms']);
    expect(await h.service.db.select().from(commerceCheckouts)).toEqual([]);
    expect(await h.service.db.select().from(commerceStockReservations)).toEqual([]);

    const placed = await checkOut(owner(), { procurementContextId: villa.id });
    expect(placed.response.status, JSON.stringify(placed.error)).toBe(201);
    expect((await listed())[0]).toMatchObject({ status: 'used' });
  });

  it('is stale once the purchase is saved again, and ends with a purchase withdrawn', async () => {
    const set = await m.market();
    await verifiedFirm();
    team();
    await policy();
    await addLine(purchaser(), set.tiles, 12);
    const purchase = await handed();
    const first = await approved(purchase.id);

    await addLine(purchaser(), set.tiles, 20);
    const revised = await purchaser().POST(
      '/v1/orgs/{orgId}/saved-purchases/{purchaseId}/revisions',
      { params: { ...of(purchase.id).params, ...keyed() }, body: { revision: 1 } },
    );
    expect(revised.response.status, JSON.stringify(revised.error)).toBe(201);
    expect(await listed()).toMatchObject([{ id: first.id, status: 'stale' }]);
    // The approval of revision 1 places neither revision 2 nor a cart like revision 1.
    await purchaser().POST('/v1/orgs/{orgId}/saved-purchases/{purchaseId}/handoff', {
      ...of(purchase.id),
      body: { revision: 2 },
    });
    expect(code(await take(owner(), purchase.id, 2))).toBe('PURCHASE_APPROVAL_REQUIRED');
    // An old revision cannot be asked for; the new one can, and waits.
    expect(code(await ask(purchaser(), purchase.id))).toBe('PURCHASE_CHANGED');
    const second = await ask(purchaser(), purchase.id, { revision: 2 });
    expect(second.data).toMatchObject({ status: 'pending', amountPaise: '2000000' });

    // Withdrawn by a member who did not ask and is no owner: refused. The purchase withdrawn:
    // its request ends with it.
    const withdraw = (who: Client) =>
      who.POST('/v1/orgs/{orgId}/purchase-approvals/{approvalId}/withdraw', one(second.data!.id));
    expect((await withdraw(member())).response.status).toBe(403);
    await purchaser().POST(
      '/v1/orgs/{orgId}/saved-purchases/{purchaseId}/withdraw',
      of(purchase.id),
    );
    expect((await listed()).map((x) => x.status)).toEqual(['stale', 'stale']);
    expect(code(await decide(partner(), second.data!.id))).toBe('PURCHASE_APPROVAL_DECIDED');
  });

  it('is revoked when its approver leaves the firm, or the policy no longer names them', async () => {
    const set = await m.market();
    await verifiedFirm();
    team();
    await policy(delegate(null));
    await addLine(purchaser(), set.tiles, 12);
    const purchase = await handed();
    const given = await approved(purchase.id, member());
    expect(given.decidedAs).toBe('delegate');

    team([MEMBER_ID]);
    const left = await take(owner(), purchase.id);
    expect(left.response.status).toBe(409);
    expect([code(left), reason(left)]).toEqual(['PURCHASE_APPROVAL_REVOKED', 'not_approver']);
    team();
    await policy();
    expect(code(await take(owner(), purchase.id))).toBe('PURCHASE_APPROVAL_REVOKED');
    await policy(delegate('100'));
    const lowered = await take(owner(), purchase.id);
    expect([code(lowered), reason(lowered)]).toEqual(['PURCHASE_APPROVAL_REVOKED', 'over_limit']);

    // Named again with the authority, the approval stands; it is checked once more at checkout.
    await policy(delegate(null));
    expect((await take(owner(), purchase.id)).response.status).toBe(200);
    team([MEMBER_ID]);
    expect(code(await checkOut(owner(), { addressId: SITE }))).toBe('PURCHASE_APPROVAL_REVOKED');
    expect(await h.service.db.select().from(commerceCheckouts)).toEqual([]);
    team();
    const placed = await checkOut(owner(), { addressId: SITE });
    expect(placed.response.status, JSON.stringify(placed.error)).toBe(201);
  });

  it('runs out after the setting’s days, approved or not, and is asked for again', async () => {
    const set = await m.market();
    await verifiedFirm();
    team();
    await policy();
    await addLine(purchaser(), set.tiles, 12);
    const purchase = await handed();
    const given = await approved(purchase.id);
    expect(Date.parse(given.expiresAt) - Date.parse(given.requestedAt)).toBe(7 * DAY_MS);

    h.clock.advance(7 * DAY_MS);
    expect(await listed()).toMatchObject([{ id: given.id, status: 'expired' }]);
    expect(code(await take(owner(), purchase.id))).toBe('PURCHASE_APPROVAL_REQUIRED');
    const again = await ask(purchaser(), purchase.id);
    expect(again.response.status, JSON.stringify(again.error)).toBe(201);
    expect(again.data?.id).not.toBe(given.id);
    h.clock.advance(7 * DAY_MS);
    expect(code(await decide(partner(), again.data!.id))).toBe('PURCHASE_APPROVAL_EXPIRED');
  });
});

describe('every way a business’s purchase is placed (P12)', () => {
  it('asks the same of a scheduled reorder’s cart and of an order bought again', async () => {
    const set = await m.market();
    await verifiedFirm();
    // Bought before the firm had a policy.
    await buyForFirm(owner());
    await addLine(owner(), set.tiles, 10);
    const first = await checkOut(owner(), { addressId: SITE });
    expect(first.response.status, JSON.stringify(first.error)).toBe(201);
    await m.pay(first.data!.checkout);
    team();
    await policy();

    // A reorder puts its lines in the cart; the cart's checkout is where it is placed.
    await addLine(owner(), set.tiles, 10);
    const reorder = await owner().POST('/v1/reorders', {
      body: {
        name: 'Weekly site stock',
        fromCart: true,
        schedule: { cadence: 'weeks', everyWeeks: 1 },
        city: 'Bengaluru',
        pincode: '560001',
      },
    });
    expect(reorder.response.status, JSON.stringify(reorder.error)).toBe(201);
    const carted = await owner().POST('/v1/reorders/{id}/cart', {
      params: { path: { id: reorder.data!.id } },
    });
    expect(carted.response.status, JSON.stringify(carted.error)).toBe(200);
    expect(code(await checkOut(owner(), { addressId: SITE }))).toBe('PURCHASE_APPROVAL_REQUIRED');

    // The order bought again for another site is a saved purchase: its take waits too.
    firmAddress(FIRM_SITE, 'Bengaluru', '560038');
    const villa = await site('Villa E', FIRM_SITE);
    const again = await handed({ contextId: villa.id, fromCheckoutId: first.data!.checkout.id });
    expect(code(await take(partner(), again.id))).toBe('PURCHASE_APPROVAL_REQUIRED');
    await approved(again.id, owner());
    expect((await take(partner(), again.id)).response.status).toBe(200);
  });

  it('asks it of an RFQ’s order, approved for the bids chosen', async () => {
    const set = await m.market();
    await verifiedFirm();
    team();
    h.addresses.set(PURCHASER_SITE, {
      id: PURCHASER_SITE,
      ownerId: PURCHASER_ID,
      line1: '7, 2nd Main, Indiranagar',
      line2: null,
      landmark: null,
      city: 'Bengaluru',
      stateCode: 'KA',
      pincode: '560038',
      contactName: 'Site office',
    });
    const boq = await purchaser().POST('/v1/boqs', {
      params: keyed(),
      body: {
        name: 'Villa C',
        rows: [{ item: 'Grey floor tile TILE-600-GRY', quantity: '20', unit: 'boxes' }],
        orgId: ORG_T,
      } as never,
    });
    expect(boq.response.status, JSON.stringify(boq.error)).toBe(201);
    const made = await purchaser().POST('/v1/boqs/{id}/rfq', {
      params: { path: { id: boq.data!.id }, ...keyed() },
      body: { addressId: PURCHASER_SITE, wantedBy: '2026-11-10' },
    });
    expect(made.response.status, JSON.stringify(made.error)).toBe(201);
    const rfqId = made.data!.rfq.id;
    const bid = await h.client('seller-owner').PUT('/v1/orgs/{orgId}/rfqs/{id}/bid', {
      params: { path: { orgId: SELLER, id: rfqId } },
      body: {
        validUntil: '2026-10-20T00:00:00.000Z',
        lines: [
          { lineNo: 1, offerId: set.tileOffer, unitPricePaise: '90000', deliveryBy: '2026-10-25' },
        ],
      },
    });
    expect(bid.response.status, JSON.stringify(bid.error)).toBe(200);
    const rfq = await purchaser().GET('/v1/rfqs/{id}', { params: { path: { id: rfqId } } });
    const choices = [{ lineNo: 1, bidId: rfq.data!.bids[0]!.id }];
    const order = (who: Client) =>
      who.POST('/v1/rfqs/{id}/checkout', {
        params: { path: { id: rfqId }, ...keyed() },
        body: { choices, contact: CONTACT },
      });
    const askRfq = (who: Client) =>
      who.POST('/v1/rfqs/{id}/approval', { params: { path: { id: rfqId } }, body: { choices } });

    // No policy yet: no approval to ask for. Under it, the order waits.
    expect(code(await askRfq(purchaser()))).toBe('PURCHASE_APPROVAL_NOT_NEEDED');
    await policy();
    const early = await order(owner());
    expect(early.response.status).toBe(409);
    expect(code(early)).toBe('PURCHASE_APPROVAL_REQUIRED');
    expect(await h.service.db.select().from(commerceCheckouts)).toEqual([]);

    // One who only reads asks for nothing; another business is told there is no such RFQ.
    expect((await askRfq(member())).response.status).toBe(403);
    expect((await askRfq(stranger())).response.status).toBe(404);
    const asked = await askRfq(purchaser());
    expect(asked.response.status, JSON.stringify(asked.error)).toBe(201);
    expect(asked.data).toMatchObject({
      status: 'pending',
      subjectKind: 'rfq',
      subjectId: rfqId,
      subjectRevision: null,
      amountPaise: '1800000',
    });
    expect((await decide(partner(), asked.data!.id)).data?.status).toBe('approved');
    const placed = await order(owner());
    expect(placed.response.status, JSON.stringify(placed.error)).toBe(201);
    expect(await listed()).toMatchObject([
      { id: asked.data!.id, status: 'used', usedCheckoutId: placed.data!.checkout.id },
    ]);
  });
});
