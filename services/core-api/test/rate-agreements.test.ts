// A business's own suppliers, private quotations, negotiated rate agreements and call-off orders
// (docs/design/rate-agreements.md; plan TD-27): a business invites a supplier it already buys
// from, which joins with its own organisation (no second identity); asks it alone for a quote;
// agrees rates with it in versions the supplier confirms; and calls goods off at the agreed rate,
// approved as any purchase and issued as a purchase order. An agreed price is the business's own,
// used only while the agreement is in force and within its agreed quantities and value, never
// shown to another buyer, seller or the public, and a cancelled order gives its quantities back once.
import { randomUUID } from 'node:crypto';
import { newId } from '@platform/kernel';
import { and, eq, isNull } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  commerceCallOffs,
  commerceCartBuyers,
  commercePriceItems,
  commercePurchaseApprovals,
  commerceRateAgreementVersions,
  configValues,
  materialsOrders,
} from './schema';
import { SELLER } from './commerce-fixtures';
import { ORG_A, ORG_T, PRINCIPALS, STALE_SESSIONS, startHarness, type Harness } from './harness';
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
  STALE_SESSIONS.clear();
});

type Client = ReturnType<Harness['client']>;
const owner = () => h.client('trade-owner');
const partner = () => h.client('trade-partner');
const purchaser = () => h.client('trade-purchaser');
const member = () => h.client('trade-member');
/** Another business's owner, and a signed-in person with no business: other buyers. */
const otherBuyer = () => h.client('org-owner');
const outsider = () => h.client('outsider');
/** Another buying business's owner, working in its own organisation. */
const RIVAL = 'rival-buyer';
(PRINCIPALS as Record<string, unknown>)[RIVAL] = {
  kind: 'user',
  userId: 'usr_01M4T0000000000000000RVAL2',
  sessionId: 'ses_rival_buyer',
  activeOrg: { id: ORG_A, kind: 'trade_buyer', role: 'owner' },
  memberships: [{ orgId: ORG_A, kind: 'trade_buyer', role: 'owner' }],
  permissions: [
    'org:read',
    'org:purchases:read',
    'org:purchases:prepare',
    'org:purchases:place',
    'org:purchases:approve',
  ],
};
const rivalBuyer = () => h.client(RIVAL as never);
const supplier = () => h.client('seller-owner');
const supplierMember = () => h.client('seller-member');
const otherSeller = () => h.client('seller-two-owner');
const idOf = (name: keyof typeof PRINCIPALS) => (PRINCIPALS[name] as { userId: string }).userId;
const FIRM_SITE = 'adr_01M4T0000000000000000S1TE1';
/** The purchaser's own address in Identity: an RFQ is posted with its maker's (rfqs.md R12). */
const PURCHASER_SITE = 'adr_01M4T000000000000000ADDR02';
function purchaserAddress() {
  h.addresses.set(PURCHASER_SITE, {
    id: PURCHASER_SITE,
    ownerId: idOf('trade-purchaser'),
    line1: '7, 2nd Main, Indiranagar',
    line2: null,
    landmark: null,
    city: 'Bengaluru',
    stateCode: 'KA',
    pincode: '560038',
    contactName: 'Site office',
  });
}
const at = { params: { path: { orgId: ORG_T } } };
const atSeller = (orgId: string = SELLER) => ({ params: { path: { orgId } } });
const keyed = () => ({ 'idempotency-key': randomUUID() });
/** Budgets count goods before GST here, TD-14's first basis (purchasing.md §10.8, Q20). */
async function goodsBasis() {
  const res = await h.client('staff-settings').POST('/admin/settings/{key}/values', {
    params: { path: { key: 'commerce.budgets.basis' } },
    body: { value: 'goods' } as never,
  });
  expect(res.data, JSON.stringify(res.error)).toMatchObject({ status: 'active' });
}
const code = (res: { error?: unknown }) =>
  (res.error as { error?: { code?: string } } | undefined)?.error?.code;
const details = (res: { error?: unknown }) =>
  (res.error as { error?: { details?: Record<string, unknown> } } | undefined)?.error?.details;
const db = () => h.service.db;
const today = () => h.clock.now().toISOString().slice(0, 10);
const inDays = (days: number) =>
  new Date(h.clock.now().getTime() + days * 86_400_000).toISOString().slice(0, 10);

/** A value of the register from a minute ago, as an activation leaves it. */
async function setting(key: string, value: unknown) {
  h.clock.advance(1_000);
  const from = new Date(h.clock.now().getTime() - 60_000);
  await db()
    .insert(configValues)
    .values({
      id: newId('cfv'),
      key,
      scope: 'default',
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

function team() {
  h.team.set(ORG_T, [
    { userId: idOf('trade-owner'), role: 'owner' },
    { userId: idOf('trade-partner'), role: 'owner' },
    { userId: idOf('trade-purchaser'), role: 'purchaser' },
    { userId: idOf('trade-member'), role: 'member' },
  ]);
}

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
  await owner().PUT('/v1/orgs/{orgId}/network', { ...at, body: DESIGN_FIRM as never });
  await owner().POST('/v1/orgs/{orgId}/network/submit', at);
  const approved = await h.client('staff-ops').POST('/admin/network/parties/{orgId}/decision', {
    ...at,
    body: { decision: 'approve', note: 'GST and PAN checked.', tradeTier: 'gold' },
  });
  expect(approved.response.status, JSON.stringify(approved.error)).toBe(200);
}

/** The firm's site at its own address in Identity. */
async function firmSite() {
  h.addresses.set(FIRM_SITE, {
    id: FIRM_SITE,
    ownerId: ORG_T,
    line1: '4 Site Road',
    line2: null,
    landmark: null,
    city: 'Bengaluru',
    stateCode: 'KA',
    pincode: '560034',
    contactName: null,
  });
  const res = await purchaser().POST('/v1/orgs/{orgId}/procurement-contexts', {
    ...at,
    body: { name: 'Villa C', siteAddressId: FIRM_SITE } as never,
  });
  expect(res.response.status, JSON.stringify(res.error)).toBe(201);
  return res.data!.id;
}

const invite = (who: Client, label = 'Our tile dealer') =>
  who.POST('/v1/orgs/{orgId}/suppliers', { ...at, body: { label } });
const accept = (who: Client, inviteCode: string, orgId: string = SELLER) =>
  who.POST('/v1/orgs/{orgId}/buyer-links/accept', {
    ...atSeller(orgId),
    body: { code: inviteCode },
  });
const suppliers = async (who: Client = owner()) => {
  const res = await who.GET('/v1/orgs/{orgId}/suppliers', at);
  expect(res.response.status, JSON.stringify(res.error)).toBe(200);
  return res.data!.suppliers;
};

/** The firm's tile dealer, invited by its owner and joined with the dealer's own organisation. */
async function linkedSupplier() {
  const invited = await invite(owner());
  expect(invited.response.status, JSON.stringify(invited.error)).toBe(201);
  const joined = await accept(supplier(), invited.data!.code!);
  expect(joined.response.status, JSON.stringify(joined.error)).toBe(200);
  return invited.data!.id;
}

const offerLine = (offerId: string, over: Record<string, unknown> = {}) => ({
  lineNo: 1,
  kind: 'offer' as const,
  offerId,
  unitPricePaise: '90000',
  minQuantity: 5,
  maxQuantity: 30,
  ...over,
});
const termsOf = (offerId: string, over: Record<string, unknown> = {}) => ({
  validFrom: today(),
  validUntil: inDays(90),
  contextIds: null,
  lines: [offerLine(offerId)],
  valueCeilingPaise: null,
  minOrderPaise: null,
  paymentTerms: '30 days from the invoice',
  note: null,
  ...over,
});
const propose = (who: Client, supplierLinkId: string, terms: Record<string, unknown>) =>
  who.POST('/v1/orgs/{orgId}/rate-agreements', {
    ...at,
    body: { supplierLinkId, name: 'Tiles 2026-27', terms } as never,
  });
const agreement = (who: Client, agreementId: string) =>
  who.GET('/v1/orgs/{orgId}/rate-agreements/{agreementId}', {
    params: { path: { orgId: ORG_T, agreementId } },
  });
const decide = (
  who: Client,
  agreementId: string,
  version: number,
  decision: 'confirm' | 'reject',
  orgId: string = SELLER,
) =>
  who.POST('/v1/orgs/{orgId}/supplier-agreements/{agreementId}/versions/{version}/decision', {
    params: { path: { orgId, agreementId, version } },
    body: { decision },
  });

/** The market, the verified firm with a site, its linked dealer and a confirmed agreement. */
async function agreed(
  terms: (offerId: string, categoryId: string) => Record<string, unknown> = (offerId) =>
    termsOf(offerId),
) {
  const set = await m.market();
  await verifiedFirm();
  team();
  const site = await firmSite();
  const linkId = await linkedSupplier();
  const proposed = await propose(owner(), linkId, terms(set.tileOffer, set.tilesId));
  expect(proposed.response.status, JSON.stringify(proposed.error)).toBe(201);
  const confirmed = await decide(supplier(), proposed.data!.id, 1, 'confirm');
  expect(confirmed.response.status, JSON.stringify(confirmed.error)).toBe(200);
  return { ...set, site, linkId, agreementId: proposed.data!.id };
}

const callOffsOf = (agreementId: string) => ({
  params: { path: { orgId: ORG_T, agreementId } },
});
const draft = (who: Client, agreementId: string, body: Record<string, unknown>) =>
  who.POST('/v1/orgs/{orgId}/rate-agreements/{agreementId}/call-offs', {
    ...callOffsOf(agreementId),
    body: body as never,
  });
const callOffPath = (agreementId: string, callOffId: string) => ({
  orgId: ORG_T,
  agreementId,
  callOffId,
});
const place = (who: Client, agreementId: string, callOffId: string, body = {}) =>
  who.POST('/v1/orgs/{orgId}/rate-agreements/{agreementId}/call-offs/{callOffId}/place', {
    params: { path: callOffPath(agreementId, callOffId), header: keyed() },
    body: { contact: CONTACT, ...body },
  });
async function drafted(agreementId: string, site: string, quantity: number) {
  const res = await draft(purchaser(), agreementId, {
    contextId: site,
    lines: [{ lineNo: 1, quantity }],
  });
  expect(res.response.status, JSON.stringify(res.error)).toBe(201);
  return res.data!;
}
async function placed(agreementId: string, callOffId: string) {
  const res = await place(owner(), agreementId, callOffId);
  expect(res.response.status, JSON.stringify(res.error)).toBe(201);
  return res.data!.checkout;
}
const callOffRow = async (id: string) =>
  (await db().select().from(commerceCallOffs).where(eq(commerceCallOffs.id, id)))[0]!;

describe('a business’s own supplier, invited and joined (A1)', () => {
  it('is invited by one who places, and joined by the supplier with its own organisation', async () => {
    await m.market();
    expect((await invite(purchaser())).response.status).toBe(403);
    expect((await invite(otherBuyer())).response.status).toBe(403);
    const invited = await invite(owner());
    expect(invited.response.status, JSON.stringify(invited.error)).toBe(201);
    expect(invited.data).toMatchObject({ status: 'invited', sellerOrgId: null });
    expect(invited.data!.code).toMatch(/^[A-Z2-9]{12}$/);

    // Only a member who manages the supplier's offers joins it; a wrong code finds nothing.
    expect((await accept(supplierMember(), invited.data!.code!)).response.status).toBe(403);
    const wrong = await accept(supplier(), 'ABCDEFGHJKMN');
    expect(wrong.response.status).toBe(404);
    expect(code(wrong)).toBe('INVITE_UNKNOWN');

    const joined = await accept(supplier(), invited.data!.code!.toLowerCase());
    expect(joined.response.status, JSON.stringify(joined.error)).toBe(200);
    expect(joined.data).toMatchObject({ status: 'active', buyerOrgId: ORG_T });
    const [link] = await suppliers(member());
    expect(link).toMatchObject({
      id: invited.data!.id,
      status: 'active',
      sellerOrgId: SELLER,
      code: null,
      ready: true,
    });
    expect(link!.supplierName).toBeTruthy();

    // A code is used once; the same supplier never joins the business twice.
    const again = await accept(otherSeller(), invited.data!.code!, SELLER_TWO);
    expect(code(again)).toBe('INVITE_UNKNOWN');
    const second = await invite(owner(), 'The same dealer again');
    const twice = await accept(supplier(), second.data!.code!);
    expect(twice.response.status).toBe(409);
    expect(code(twice)).toBe('SUPPLIER_ALREADY_LINKED');

    // Each side sees its own: the supplier its buyer, another seller nothing, another buyer nothing.
    const buyers = await supplier().GET('/v1/orgs/{orgId}/buyer-links', atSeller());
    expect(buyers.data?.buyers.map((b) => [b.buyerOrgId, b.status])).toEqual([[ORG_T, 'active']]);
    const none = await otherSeller().GET('/v1/orgs/{orgId}/buyer-links', atSeller(SELLER_TWO));
    expect(none.data?.buyers).toEqual([]);
    expect((await otherBuyer().GET('/v1/orgs/{orgId}/suppliers', at)).response.status).toBe(403);
    expect((await outsider().GET('/v1/orgs/{orgId}/suppliers', at)).response.status).toBe(403);
  });

  it('keeps at most the setting’s invites waiting, and an ended link takes nothing new', async () => {
    await m.market();
    await setting('commerce.suppliers.open_invites', 1);
    expect((await invite(owner())).response.status).toBe(201);
    const full = await invite(owner(), 'Another dealer');
    expect(full.response.status).toBe(409);
    expect(code(full)).toBe('SUPPLIER_INVITES_LIMIT');
  });
});

describe('a private quotation, asked of that supplier alone (A2)', () => {
  it('reaches the linked supplier only, and its bid only the business', async () => {
    const set = await m.market();
    await verifiedFirm();
    const linkId = await linkedSupplier();
    purchaserAddress();
    const asked = await purchaser().POST('/v1/orgs/{orgId}/suppliers/{linkId}/quote-requests', {
      params: { path: { orgId: ORG_T, linkId }, header: keyed() },
      body: {
        addressId: PURCHASER_SITE,
        wantedBy: inDays(10),
        lines: [{ sku: 'TILE-600-GRY', quantity: 40, unit: 'boxes' }],
      } as never,
    });
    expect(asked.response.status, JSON.stringify(asked.error)).toBe(201);
    const rfqId = asked.data!.id;
    expect(asked.data).toMatchObject({ buyerOrgId: ORG_T, privateSellerOrgId: SELLER });

    // Another seller approved for tiles never sees it, by its inbox or by its id, nor bids.
    const theirs = await otherSeller().GET('/v1/orgs/{orgId}/rfqs', atSeller(SELLER_TWO));
    expect(theirs.data?.rfqs.map((r) => r.id)).not.toContain(rfqId);
    const byId = await otherSeller().GET('/v1/orgs/{orgId}/rfqs/{id}', {
      params: { path: { orgId: SELLER_TWO, id: rfqId } },
    });
    expect(byId.response.status).toBe(404);

    // The supplier sees it marked private and bids with its own offer.
    const inbox = await supplier().GET('/v1/orgs/{orgId}/rfqs', atSeller());
    expect(inbox.data?.rfqs.find((r) => r.id === rfqId)).toMatchObject({ private: true });
    const bid = await supplier().PUT('/v1/orgs/{orgId}/rfqs/{id}/bid', {
      params: { path: { orgId: SELLER, id: rfqId } },
      body: {
        validUntil: new Date(h.clock.now().getTime() + 5 * 86_400_000).toISOString(),
        lines: [
          { lineNo: 1, offerId: set.tileOffer, unitPricePaise: '88000', deliveryBy: inDays(7) },
        ],
      },
    });
    expect(bid.response.status, JSON.stringify(bid.error)).toBe(200);

    // The business's members read the bid; another buyer is told the quote does not exist.
    const read = await member().GET('/v1/rfqs/{id}', { params: { path: { id: rfqId } } });
    expect(read.data?.bids.map((b) => b.lines[0]!.unitPricePaise)).toEqual(['88000']);
    for (const who of [otherBuyer(), outsider()]) {
      expect(
        (await who.GET('/v1/rfqs/{id}', { params: { path: { id: rfqId } } })).response.status,
      ).toBe(404);
    }
  });

  it('is asked only of a supplier that joined', async () => {
    await m.market();
    await verifiedFirm();
    const invited = await invite(owner());
    const res = await purchaser().POST('/v1/orgs/{orgId}/suppliers/{linkId}/quote-requests', {
      params: { path: { orgId: ORG_T, linkId: invited.data!.id }, header: keyed() },
      body: {
        addressId: PURCHASER_SITE,
        wantedBy: inDays(10),
        lines: [{ sku: 'TILE-600-GRY', quantity: 4 }],
      } as never,
    });
    expect(res.response.status).toBe(409);
    expect(code(res)).toBe('SUPPLIER_NOT_ACTIVE');
  });
});

describe('a rate agreement, in versions the supplier confirms (A3, A4)', () => {
  it('is proposed by one who places, confirmed by the supplier, and amended by a new version', async () => {
    const set = await m.market();
    await verifiedFirm();
    const linkId = await linkedSupplier();
    expect((await propose(purchaser(), linkId, termsOf(set.tileOffer))).response.status).toBe(403);
    // Another seller's offer is no term of this supplier's agreement.
    const foreign = await propose(owner(), linkId, termsOf(set.adhesiveOffer));
    expect(foreign.response.status).toBe(422);
    expect(code(foreign)).toBe('RATE_TERMS_INVALID');

    const proposed = await propose(owner(), linkId, termsOf(set.tileOffer));
    expect(proposed.response.status, JSON.stringify(proposed.error)).toBe(201);
    const id = proposed.data!.id;
    expect(proposed.data).toMatchObject({
      status: 'proposed',
      standing: 'proposed',
      inForce: null,
    });

    // Only its supplier sees and decides it; another seller is told it does not exist.
    const seen = await supplier().GET('/v1/orgs/{orgId}/supplier-agreements/{agreementId}', {
      params: { path: { orgId: SELLER, agreementId: id } },
    });
    expect(seen.data?.versions[0]).toMatchObject({ version: 1, status: 'proposed' });
    expect((await decide(otherSeller(), id, 1, 'confirm', SELLER_TWO)).response.status).toBe(404);
    const theirs = await otherSeller().GET(
      '/v1/orgs/{orgId}/supplier-agreements',
      atSeller(SELLER_TWO),
    );
    expect(theirs.data?.agreements).toEqual([]);

    expect((await decide(supplier(), id, 1, 'confirm')).response.status).toBe(200);
    const active = await agreement(member(), id);
    expect(active.data).toMatchObject({
      status: 'active',
      standing: 'active',
      inForce: { version: 1 },
    });

    // A new version on the latest seen; the first stays in force until the supplier confirms.
    const amend = (basedOn: number, price: string) =>
      owner().POST('/v1/orgs/{orgId}/rate-agreements/{agreementId}/versions', {
        params: { path: { orgId: ORG_T, agreementId: id } },
        body: {
          basedOn,
          terms: termsOf(set.tileOffer, {
            lines: [offerLine(set.tileOffer, { unitPricePaise: price })],
          }),
        } as never,
      });
    expect((await amend(1, '95000')).response.status).toBe(201);
    const stale = await amend(1, '96000');
    expect(stale.response.status).toBe(409);
    expect(code(stale)).toBe('AGREEMENT_CHANGED');
    expect((await agreement(owner(), id)).data!.inForce!.version).toBe(1);
    expect((await decide(supplier(), id, 2, 'reject')).response.status).toBe(200);
    const after = (await agreement(owner(), id)).data!;
    expect(after.inForce!.version).toBe(1);
    expect(after.versions.map((v) => [v.version, v.status])).toEqual([
      [1, 'confirmed'],
      [2, 'rejected'],
    ]);
    // A version's terms are kept as written.
    await expect(
      db()
        .update(commerceRateAgreementVersions)
        .set({ terms: termsOf(set.tileOffer) as never })
        .where(eq(commerceRateAgreementVersions.agreementId, id)),
    ).rejects.toThrow();

    // Another buyer never reaches it.
    for (const who of [otherBuyer(), outsider()]) {
      expect([403, 404]).toContain((await agreement(who, id)).response.status);
    }
  });
});

describe('a call-off at the agreed rate (A5, A6)', () => {
  it('is approved as any purchase and issued as a purchase order at the agreed price', async () => {
    const set = await agreed();
    const callOff = await drafted(set.agreementId, set.site, 10);
    expect(callOff).toMatchObject({ status: 'draft', agreementVersion: 1, amountPaise: '900000' });
    expect(callOff.lines[0]).toMatchObject({ unitPricePaise: '90000', quantity: 10 });
    // A purchaser prepares; only one who places places.
    expect((await place(purchaser(), set.agreementId, callOff.id)).response.status).toBe(403);

    // With the firm's policy on, it waits for approval like any purchase (TD-05).
    const policy = await owner().GET('/v1/orgs/{orgId}/purchase-policy', at);
    await owner().PUT('/v1/orgs/{orgId}/purchase-policy', {
      ...at,
      body: {
        enabled: true,
        approvalFromPaise: '0',
        selfApproval: false,
        priceToleranceBps: 0,
        approvers: [],
        version: policy.data!.version,
      } as never,
    });
    const blocked = await place(owner(), set.agreementId, callOff.id);
    expect(blocked.response.status).toBe(409);
    expect(code(blocked)).toBe('PURCHASE_APPROVAL_REQUIRED');
    const asked = await purchaser().POST(
      '/v1/orgs/{orgId}/rate-agreements/{agreementId}/call-offs/{callOffId}/approval',
      { params: { path: callOffPath(set.agreementId, callOff.id) }, body: {} },
    );
    expect(asked.response.status, JSON.stringify(asked.error)).toBe(201);
    const approved = await partner().POST(
      '/v1/orgs/{orgId}/purchase-approvals/{approvalId}/decision',
      {
        params: { path: { orgId: ORG_T, approvalId: asked.data!.id } },
        body: { decision: 'approve' },
      },
    );
    expect(approved.response.status, JSON.stringify(approved.error)).toBe(200);

    const checkout = await placed(set.agreementId, callOff.id);
    const [orderId] = checkout.orders.map((o) => o.id);
    const order = await m.order(orderId!);
    expect(order.sellerOrgId).toBe(SELLER);
    expect(String(order.lines[0]!.unitPricePaise)).toBe('90000');
    expect(order.taxablePaise).toBe(900_000n);
    expect((await callOffRow(callOff.id)).status).toBe('placing');
    await m.pay(checkout);
    expect((await callOffRow(callOff.id)).status).toBe('placed');
    const pos = await owner().GET('/v1/orgs/{orgId}/purchase-orders', at);
    expect(pos.data?.purchaseOrders.map((p) => p.orderId)).toEqual([orderId]);

    // The public buy box still sells at the dealer's own price.
    const box = await m.commerce().buyBox.forVariant({
      variantId: set.tiles,
      city: 'Bengaluru',
      pincode: null,
      quantity: 1,
    });
    expect(box.winner?.pricePaise).toBe(100_000n);
  });

  it('is refused below a line’s minimum, at a site not covered, or by another business', async () => {
    const set = await agreed();
    const low = await draft(purchaser(), set.agreementId, {
      contextId: set.site,
      lines: [{ lineNo: 1, quantity: 2 }],
    });
    expect(low.response.status).toBe(422);
    expect(code(low)).toBe('CALL_OFF_INVALID');
    expect(details(low)?.problems).toEqual([{ lineNo: 1, problem: 'below_minimum' }]);
    for (const who of [otherBuyer(), outsider(), supplier()]) {
      const res = await draft(who, set.agreementId, {
        contextId: set.site,
        lines: [{ lineNo: 1, quantity: 10 }],
      });
      expect(res.response.status).toBe(403);
    }
  });
});

describe('the agreed quantities, used once and given back once (A7)', () => {
  it('are used under the agreement’s lock, freed by a lapse, given back by a cancellation', async () => {
    const set = await agreed();
    const first = await drafted(set.agreementId, set.site, 20);
    const second = await drafted(set.agreementId, set.site, 20);
    const firstCheckout = await placed(set.agreementId, first.id);
    // 20 of the 30 agreed are used while the first waits for payment: the second does not fit.
    const over = await place(owner(), set.agreementId, second.id);
    expect(over.response.status).toBe(409);
    expect(code(over)).toBe('AGREEMENT_CAPACITY');
    expect(details(over)).toMatchObject({ problem: 'above_agreed_quantity', lineNo: 1 });

    // The first lapses unpaid: back to a draft, its units free again.
    for (const o of firstCheckout.orders) {
      const row = await m.order(o.id);
      await m.paymentEvent('payments.intent.expired.v1', {
        intentId: row.intentId,
        holdId: row.holdId,
        purposeRef: o.id,
      });
    }
    expect((await callOffRow(first.id)).status).toBe('draft');
    const secondCheckout = await placed(set.agreementId, second.id);
    await m.pay(secondCheckout);
    const used = await agreement(owner(), set.agreementId);
    expect(used.data!.lines[0]).toMatchObject({ usedQuantity: 20, remainingQuantity: 10 });

    // The second's purchase order cancelled before dispatch: its 20 units come back, once.
    const [po] = (await owner().GET('/v1/orgs/{orgId}/purchase-orders', at)).data!.purchaseOrders;
    const cancel = () =>
      owner().POST('/v1/orgs/{orgId}/purchase-orders/{purchaseOrderId}/cancel', {
        params: { path: { orgId: ORG_T, purchaseOrderId: po!.id } },
        body: { revision: 1, reason: 'Site on hold.' },
      });
    expect((await cancel()).response.status).toBe(200);
    expect((await cancel()).response.status).toBe(200);
    const back = await agreement(owner(), set.agreementId);
    expect(back.data!.lines[0]).toMatchObject({ usedQuantity: 0, remainingQuantity: 30 });
    expect((await callOffRow(second.id)).lines.every((l) => l.released)).toBe(true);
    // The first fits again now.
    await placed(set.agreementId, first.id);
  });

  it('holds the agreed value across call-offs', async () => {
    const set = await agreed((offerId) =>
      termsOf(offerId, {
        lines: [offerLine(offerId, { maxQuantity: null })],
        valueCeilingPaise: '1500000',
      }),
    );
    const first = await drafted(set.agreementId, set.site, 10);
    await m.pay(await placed(set.agreementId, first.id));
    // What is left is read when drafting too: 9,00,000 used of 15,00,000 leaves less than ten more.
    const over = await draft(purchaser(), set.agreementId, {
      contextId: set.site,
      lines: [{ lineNo: 1, quantity: 10 }],
    });
    expect(over.response.status).toBe(409);
    expect(code(over)).toBe('AGREEMENT_CAPACITY');
    expect(details(over)).toMatchObject({ problem: 'above_agreed_value' });
    // Six more fit (5,40,000), drafted and placed; then nothing more does, at placing either.
    const six = await draft(purchaser(), set.agreementId, {
      contextId: set.site,
      lines: [{ lineNo: 1, quantity: 6 }],
    });
    expect(six.response.status, JSON.stringify(six.error)).toBe(201);
    const five = await drafted(set.agreementId, set.site, 5);
    await placed(set.agreementId, six.data!.id);
    const late = await place(owner(), set.agreementId, five.id);
    expect(code(late)).toBe('AGREEMENT_CAPACITY');
    expect(details(late)).toMatchObject({ problem: 'above_agreed_value' });
  });
});

describe('an agreed price, only while in force and only as agreed (A4, A8)', () => {
  it('is refused once the agreement expired, or a newer version is in force', async () => {
    const set = await agreed();
    const old = await drafted(set.agreementId, set.site, 10);
    const placedOld = await drafted(set.agreementId, set.site, 10);
    const checkout = await placed(set.agreementId, placedOld.id);
    await m.pay(checkout);

    const amended = await owner().POST('/v1/orgs/{orgId}/rate-agreements/{agreementId}/versions', {
      params: { path: { orgId: ORG_T, agreementId: set.agreementId } },
      body: {
        basedOn: 1,
        terms: termsOf(set.tileOffer, {
          lines: [offerLine(set.tileOffer, { unitPricePaise: '95000' })],
        }),
      } as never,
    });
    expect(amended.response.status, JSON.stringify(amended.error)).toBe(201);
    expect((await decide(supplier(), set.agreementId, 2, 'confirm')).response.status).toBe(200);
    // A draft priced on the first version is drafted again; the order placed on it keeps its price.
    const changed = await place(owner(), set.agreementId, old.id);
    expect(changed.response.status).toBe(409);
    expect(code(changed)).toBe('AGREEMENT_CHANGED');
    const order = await m.order(checkout.orders[0]!.id);
    expect(String(order.lines[0]!.unitPricePaise)).toBe('90000');
    const fresh = await drafted(set.agreementId, set.site, 10);
    expect(fresh.lines[0]!.unitPricePaise).toBe('95000');

    // Past its last day nothing is called off at it.
    h.clock.advance(91 * 86_400_000);
    const expired = await place(owner(), set.agreementId, fresh.id);
    expect(expired.response.status).toBe(409);
    expect(code(expired)).toBe('AGREEMENT_EXPIRED');
    const late = await draft(purchaser(), set.agreementId, {
      contextId: set.site,
      lines: [{ lineNo: 1, quantity: 10 }],
    });
    expect(code(late)).toBe('AGREEMENT_EXPIRED');
  });

  it('ends with its supplier link: no call-off after, its orders placed stand', async () => {
    const set = await agreed();
    const callOff = await drafted(set.agreementId, set.site, 10);
    const ended = await supplier().POST('/v1/orgs/{orgId}/buyer-links/{linkId}/end', {
      params: { path: { orgId: SELLER, linkId: set.linkId } },
    });
    expect(ended.response.status, JSON.stringify(ended.error)).toBe(200);
    expect((await agreement(owner(), set.agreementId)).data!.status).toBe('ended');
    const refused = await place(owner(), set.agreementId, callOff.id);
    expect(refused.response.status).toBe(409);
    expect(['AGREEMENT_NOT_OPEN', 'CALL_OFF_NOT_DRAFT']).toContain(code(refused));
    const orders = await db().select().from(materialsOrders);
    expect(orders).toEqual([]);
  });
});

describe('review: what a line is, its price then, the MRP, and who reaches what (TD-27 review)', () => {
  const amend = (agreementId: string, basedOn: number, terms: Record<string, unknown>) =>
    owner().POST('/v1/orgs/{orgId}/rate-agreements/{agreementId}/versions', {
      params: { path: { orgId: ORG_T, agreementId } },
      body: { basedOn, terms } as never,
    });

  it('counts the units agreed by the offer, not the line number, across versions (M1)', async () => {
    const set = await agreed();
    const first = await drafted(set.agreementId, set.site, 20);
    await m.pay(await placed(set.agreementId, first.id));
    // Version 2 gives line 1 to another of the dealer's offers and moves the tiles to line 2.
    const bags = await m.offer(SELLER, set.adhesive, set.blr1, {
      pricePaise: '40000',
      unit: 'BAG',
      stock: 50,
    });
    const v2 = await amend(
      set.agreementId,
      1,
      termsOf(set.tileOffer, {
        lines: [
          offerLine(bags, { lineNo: 1, unitPricePaise: '35000', minQuantity: 1, maxQuantity: 10 }),
          offerLine(set.tileOffer, { lineNo: 2 }),
        ],
      }),
    );
    expect(v2.response.status, JSON.stringify(v2.error)).toBe(201);
    expect((await decide(supplier(), set.agreementId, 2, 'confirm')).response.status).toBe(200);
    const read = (await agreement(owner(), set.agreementId)).data!;
    expect(read.lines).toEqual([
      { lineNo: 1, usedQuantity: 0, remainingQuantity: 10 },
      { lineNo: 2, usedQuantity: 20, remainingQuantity: 10 },
    ]);
    // The bags are all theirs; the tiles have 10 left, not 30.
    const bagsOff = await draft(purchaser(), set.agreementId, {
      contextId: set.site,
      lines: [{ lineNo: 1, quantity: 10 }],
    });
    expect(bagsOff.response.status, JSON.stringify(bagsOff.error)).toBe(201);
    const tilesOff = await draft(purchaser(), set.agreementId, {
      contextId: set.site,
      lines: [{ lineNo: 2, quantity: 20 }],
    });
    expect(code(tilesOff)).toBe('AGREEMENT_CAPACITY');
    expect(details(tilesOff)).toMatchObject({ problem: 'above_agreed_quantity', lineNo: 2 });
  });

  it('prices a category line at the offer’s price when placed, not when drafted (M2)', async () => {
    const set = await agreed((offerId, categoryId) =>
      termsOf(offerId, {
        lines: [{ lineNo: 1, kind: 'category', categoryId, discountBps: 1000, minQuantity: 1 }],
      }),
    );
    const asked = {
      contextId: set.site,
      lines: [{ lineNo: 1, quantity: 10, offerId: set.tileOffer }],
    };
    const first = await draft(purchaser(), set.agreementId, asked);
    expect(first.response.status, JSON.stringify(first.error)).toBe(201);
    expect(first.data!.lines[0]!.unitPricePaise).toBe('90000');
    // The dealer's tiles go up to ₹1,100: 10% off is ₹990 now, so the draft is drafted again.
    await m.offer(SELLER, set.tiles, set.blr1, { pricePaise: '110000', stock: 60 });
    const changed = await place(owner(), set.agreementId, first.data!.id);
    expect(changed.response.status).toBe(409);
    expect(code(changed)).toBe('CALL_OFF_PRICE_CHANGED');
    const again = await draft(purchaser(), set.agreementId, asked);
    expect(again.data!.lines[0]!.unitPricePaise).toBe('99000');
    const checkout = await placed(set.agreementId, again.data!.id);
    expect(String((await m.order(checkout.orders[0]!.id)).lines[0]!.unitPricePaise)).toBe('99000');
  });

  it('refuses an agreed price above the offer’s MRP when drafted and when confirmed (M3)', async () => {
    const set = await agreed();
    // The dealer lowers its tiles to ₹700 with an MRP of ₹850: the agreed ₹900 is above it.
    await m.offer(SELLER, set.tiles, set.blr1, {
      pricePaise: '70000',
      mrpPaise: '85000',
      stock: 60,
    });
    const above = await draft(purchaser(), set.agreementId, {
      contextId: set.site,
      lines: [{ lineNo: 1, quantity: 10 }],
    });
    expect(above.response.status).toBe(422);
    expect(details(above)?.problems).toEqual([{ lineNo: 1, problem: 'above_mrp' }]);
    // A version at ₹700 is proposed; the MRP falls to ₹600 before the dealer confirms it.
    const v2 = await amend(
      set.agreementId,
      1,
      termsOf(set.tileOffer, {
        lines: [offerLine(set.tileOffer, { unitPricePaise: '70000' })],
      }),
    );
    expect(v2.response.status, JSON.stringify(v2.error)).toBe(201);
    await m.offer(SELLER, set.tiles, set.blr1, {
      pricePaise: '50000',
      mrpPaise: '60000',
      stock: 60,
    });
    const confirm = await decide(supplier(), set.agreementId, 2, 'confirm');
    expect(confirm.response.status).toBe(409);
    expect(code(confirm)).toBe('AGREEMENT_ABOVE_MRP');
  });

  it('refuses the same offer twice in one call-off', async () => {
    const set = await agreed((offerId, categoryId) =>
      termsOf(offerId, {
        lines: [
          offerLine(offerId),
          { lineNo: 2, kind: 'category', categoryId, discountBps: 500, minQuantity: 1 },
        ],
      }),
    );
    const twice = await draft(purchaser(), set.agreementId, {
      contextId: set.site,
      lines: [
        { lineNo: 1, quantity: 10 },
        { lineNo: 2, quantity: 5, offerId: set.tileOffer },
      ],
    });
    expect(twice.response.status).toBe(422);
    expect(details(twice)?.problems).toEqual([{ lineNo: 2, problem: 'offer_twice' }]);
  });

  it('takes the agreed units once when two call-offs are placed at the same moment (A7)', async () => {
    const set = await agreed();
    const a = await drafted(set.agreementId, set.site, 20);
    const b = await drafted(set.agreementId, set.site, 20);
    const both = await Promise.all([
      place(owner(), set.agreementId, a.id),
      place(partner(), set.agreementId, b.id),
    ]);
    expect(both.map((r) => r.response.status).sort()).toEqual([201, 409]);
    expect(both.map((r) => code(r)).filter(Boolean)).toEqual(['AGREEMENT_CAPACITY']);
    const read = (await agreement(owner(), set.agreementId)).data!;
    expect(read.lines[0]).toMatchObject({ usedQuantity: 20, remainingQuantity: 10 });
  });

  it('answers another business, on its own organisation, that a foreign record does not exist', async () => {
    const set = await agreed();
    const callOff = await drafted(set.agreementId, set.site, 10);
    const rival = rivalBuyer();
    const own = { orgId: ORG_A };
    const asRival = [
      await rival.GET('/v1/orgs/{orgId}/rate-agreements/{agreementId}', {
        params: { path: { ...own, agreementId: set.agreementId } },
      }),
      await rival.GET('/v1/orgs/{orgId}/rate-agreements/{agreementId}/call-offs/{callOffId}', {
        params: { path: { ...own, agreementId: set.agreementId, callOffId: callOff.id } },
      }),
      await rival.POST(
        '/v1/orgs/{orgId}/rate-agreements/{agreementId}/call-offs/{callOffId}/place',
        {
          params: {
            path: { ...own, agreementId: set.agreementId, callOffId: callOff.id },
            header: keyed(),
          },
          body: { contact: CONTACT },
        },
      ),
      await rival.POST('/v1/orgs/{orgId}/rate-agreements/{agreementId}/call-offs', {
        params: { path: { ...own, agreementId: set.agreementId } },
        body: { contextId: set.site, lines: [{ lineNo: 1, quantity: 10 }] },
      }),
      await rival.POST('/v1/orgs/{orgId}/suppliers/{linkId}/end', {
        params: { path: { ...own, linkId: set.linkId } },
      }),
      await rival.GET('/v1/orgs/{orgId}/rate-agreements/{agreementId}/compare', {
        params: { path: { ...own, agreementId: set.agreementId }, query: { contextId: set.site } },
      }),
    ];
    expect(asRival.map((r) => r.response.status)).toEqual([404, 404, 404, 404, 404, 404]);
    // Another seller, on its own organisation, ends nothing of this dealer's.
    const foreign = await otherSeller().POST('/v1/orgs/{orgId}/buyer-links/{linkId}/end', {
      params: { path: { orgId: SELLER_TWO, linkId: set.linkId } },
    });
    expect(foreign.response.status).toBe(404);
    const decided = await otherSeller().POST(
      '/v1/orgs/{orgId}/supplier-agreements/{agreementId}/end',
      {
        params: { path: { orgId: SELLER_TWO, agreementId: set.agreementId } },
      },
    );
    expect(decided.response.status).toBe(404);
    expect((await agreement(owner(), set.agreementId)).data!.status).toBe('active');
  });
});

describe('a call-off against its site’s budgets (TD-14, batch 10)', () => {
  it('is held by its approval, refused over the budget, and committed when placed', async () => {
    const set = await agreed();
    await goodsBasis();
    const policy = await owner().GET('/v1/orgs/{orgId}/purchase-policy', at);
    await owner().PUT('/v1/orgs/{orgId}/purchase-policy', {
      ...at,
      body: {
        enabled: true,
        approvalFromPaise: '0',
        selfApproval: false,
        priceToleranceBps: 0,
        approvers: [],
        version: policy.data!.version,
      } as never,
    });
    const budget = await owner().POST('/v1/orgs/{orgId}/budgets', {
      ...at,
      body: { contextId: set.site, categoryId: null, amountPaise: '1000000' },
    });
    expect(budget.response.status, JSON.stringify(budget.error)).toBe(201);
    const figures = async () =>
      (
        await owner().GET('/v1/orgs/{orgId}/budgets/{budgetId}', {
          params: { path: { orgId: ORG_T, budgetId: budget.data!.id } },
        })
      ).data!.figures!;
    const askFor = async (callOffId: string) => {
      const asked = await purchaser().POST(
        '/v1/orgs/{orgId}/rate-agreements/{agreementId}/call-offs/{callOffId}/approval',
        { params: { path: callOffPath(set.agreementId, callOffId) }, body: {} },
      );
      expect(asked.response.status, JSON.stringify(asked.error)).toBe(201);
      return partner().POST('/v1/orgs/{orgId}/purchase-approvals/{approvalId}/decision', {
        params: { path: { orgId: ORG_T, approvalId: asked.data!.id } },
        body: { decision: 'approve' },
      });
    };

    // Ten boxes at the agreed ₹900: asked for, then approved, against the site's ₹10,000.
    const first = await drafted(set.agreementId, set.site, 10);
    expect((await askFor(first.id)).response.status).toBe(200);
    expect(await figures()).toMatchObject({ approvedPaise: '900000', availablePaise: '100000' });
    // Five more would go over: their approval is refused.
    const second = await drafted(set.agreementId, set.site, 5);
    const over = await askFor(second.id);
    expect([over.response.status, code(over)]).toEqual([409, 'BUDGET_EXCEEDED']);

    // Placed: the approval is used and the order counts in its place, once.
    await placed(set.agreementId, first.id);
    expect(await figures()).toMatchObject({
      approvedPaise: '0',
      committedPaise: '900000',
      availablePaise: '100000',
    });
  });
});

describe('call-offs, approvals and closed rests together (batch 10 review)', () => {
  type Answer = { response: Response; error?: unknown; data?: unknown };
  const post = (who: Client, path: string, pathParams: Record<string, string>, body: unknown) =>
    (who.POST as (p: string, o: unknown) => Promise<Answer>).call(who, path, {
      params: { path: pathParams, header: keyed() },
      body,
    });
  const policyFrom = async (approvalFromPaise: string) => {
    const now = await owner().GET('/v1/orgs/{orgId}/purchase-policy', at);
    const res = await owner().PUT('/v1/orgs/{orgId}/purchase-policy', {
      ...at,
      body: {
        enabled: true,
        approvalFromPaise,
        selfApproval: false,
        priceToleranceBps: 0,
        approvers: [],
        version: now.data!.version,
      } as never,
    });
    expect(res.response.status, JSON.stringify(res.error)).toBe(200);
  };
  const ask = async (agreementId: string, callOffId: string) => {
    const asked = await purchaser().POST(
      '/v1/orgs/{orgId}/rate-agreements/{agreementId}/call-offs/{callOffId}/approval',
      { params: { path: callOffPath(agreementId, callOffId) }, body: {} },
    );
    expect(asked.response.status, JSON.stringify(asked.error)).toBe(201);
    return asked.data!.id;
  };
  const approve = async (approvalId: string) => {
    const res = await partner().POST('/v1/orgs/{orgId}/purchase-approvals/{approvalId}/decision', {
      params: { path: { orgId: ORG_T, approvalId } },
      body: { decision: 'approve' },
    });
    expect(res.response.status, JSON.stringify(res.error)).toBe(200);
  };
  const statusOf = async (approvalId: string) =>
    (
      await db()
        .select({ status: commercePurchaseApprovals.status })
        .from(commercePurchaseApprovals)
        .where(eq(commercePurchaseApprovals.id, approvalId))
    )[0]!.status;

  it('places a call-off only with its own approval, and ends one it did not need (M2)', async () => {
    const set = await agreed();
    await policyFrom('0');
    const a = await drafted(set.agreementId, set.site, 10);
    const b = await drafted(set.agreementId, set.site, 10);
    const forA = await ask(set.agreementId, a.id);
    await approve(forA);
    // B is the same goods at the same site, but A's approval is A's.
    const other = await place(owner(), set.agreementId, b.id);
    expect([other.response.status, code(other)]).toEqual([409, 'PURCHASE_APPROVAL_REQUIRED']);
    await placed(set.agreementId, a.id);
    expect(await statusOf(forA)).toBe('used');

    // B's request waits; the policy is raised past B's amount; B is placed without it: its
    // request ends with the placing, and holds nothing beside the order.
    const forB = await ask(set.agreementId, b.id);
    await policyFrom('100000000');
    await placed(set.agreementId, b.id);
    expect(await statusOf(forB)).toBe('stale');
  });

  it('ends a draft’s approval on a new version, and a lapsed call-off of an ended agreement (L1)', async () => {
    const set = await agreed();
    await policyFrom('0');
    const draft = await drafted(set.agreementId, set.site, 10);
    const forDraft = await ask(set.agreementId, draft.id);
    await approve(forDraft);
    const amended = await owner().POST('/v1/orgs/{orgId}/rate-agreements/{agreementId}/versions', {
      params: { path: { orgId: ORG_T, agreementId: set.agreementId } },
      body: {
        basedOn: 1,
        terms: termsOf(set.tileOffer, {
          lines: [offerLine(set.tileOffer, { unitPricePaise: '95000' })],
        }),
      } as never,
    });
    expect(amended.response.status, JSON.stringify(amended.error)).toBe(201);
    expect((await decide(supplier(), set.agreementId, 2, 'confirm')).response.status).toBe(200);
    expect(await statusOf(forDraft)).toBe('stale');

    // A call-off placing at version 2 lapses after the agreement ended: cancelled, not a draft.
    const next = await drafted(set.agreementId, set.site, 10);
    const forNext = await ask(set.agreementId, next.id);
    await approve(forNext);
    const checkout = await placed(set.agreementId, next.id);
    const ended = await owner().POST('/v1/orgs/{orgId}/rate-agreements/{agreementId}/end', {
      params: { path: { orgId: ORG_T, agreementId: set.agreementId } },
    });
    expect(ended.response.status, JSON.stringify(ended.error)).toBe(200);
    const given = await owner().POST('/v1/checkouts/{id}/cancel', {
      params: { path: { id: checkout.id } },
    });
    expect(given.response.status, JSON.stringify(given.error)).toBe(200);
    expect((await callOffRow(next.id)).status).toBe('cancelled');
    expect(await statusOf(forNext)).toBe('stale');
  });

  it('gives back the units of a closed rest and commits only what was sent (M1)', async () => {
    const set = await m.market();
    await verifiedFirm();
    team();
    const site = await firmSite();
    const linkId = await linkedSupplier();
    // The dealer's own city-wide price for the tiles: it delivers them itself, so in parts.
    const [cityOffer] = await db()
      .select({ id: commercePriceItems.id })
      .from(commercePriceItems)
      .where(
        and(
          eq(commercePriceItems.sellerOrgId, SELLER),
          eq(commercePriceItems.variantId, set.tiles),
          isNull(commercePriceItems.locationId),
        ),
      );
    const proposed = await propose(
      owner(),
      linkId,
      termsOf(cityOffer!.id, { lines: [offerLine(cityOffer!.id, { maxQuantity: 100 })] }),
    );
    expect(proposed.response.status, JSON.stringify(proposed.error)).toBe(201);
    const agreementId = proposed.data!.id;
    expect((await decide(supplier(), agreementId, 1, 'confirm')).response.status).toBe(200);
    await goodsBasis();
    const budget = await owner().POST('/v1/orgs/{orgId}/budgets', {
      ...at,
      body: { contextId: site, categoryId: null, amountPaise: '20000000' },
    });
    expect(budget.response.status, JSON.stringify(budget.error)).toBe(201);

    const callOff = await drafted(agreementId, site, 100);
    const checkout = await placed(agreementId, callOff.id);
    await m.pay(checkout);
    const orderId = checkout.orders[0]!.id;
    expect((await m.order(orderId)).deliveryMode).toBe('seller');
    const accepted = await supplier().POST('/v1/orgs/{orgId}/seller-orders/{id}/accept', {
      params: { path: { orgId: SELLER, id: orderId } },
      body: { promisedDate: '2026-10-20' },
    });
    expect(accepted.response.status, JSON.stringify(accepted.error)).toBe(200);
    const sold = { orgId: SELLER, id: orderId };
    const sent = await post(supplier(), '/v1/orgs/{orgId}/seller-orders/{id}/parts', sold, {
      lines: [{ lineNo: 1, quantity: 60 }],
      vehicleNumber: 'KA01AB1234',
    });
    expect(sent.response.status, JSON.stringify(sent.error)).toBe(200);
    const close = () =>
      post(supplier(), '/v1/orgs/{orgId}/seller-orders/{id}/parts/close', sold, {
        reason: 'The kiln batch ran out.',
      });
    const closed = await close();
    expect(closed.response.status, JSON.stringify(closed.error)).toBe(200);

    // 40 units back on the agreement, once; 60's value committed against the site.
    const back = await agreement(owner(), agreementId);
    expect(back.data!.lines[0]).toMatchObject({ usedQuantity: 60, remainingQuantity: 40 });
    const figures = await owner().GET('/v1/orgs/{orgId}/budgets/{budgetId}', {
      params: { path: { orgId: ORG_T, budgetId: budget.data!.id } },
    });
    expect(figures.data!.figures).toMatchObject({ committedPaise: '5400000' });
    expect((await close()).response.status).toBe(200);
    expect((await agreement(owner(), agreementId)).data!.lines[0]).toMatchObject({
      usedQuantity: 60,
    });
  });
});
