// The procurement part of FG-30's fixtures (`pnpm load:setup`, docs/design/security-and-load.md
// §18): a verified trade business with a buying team, one of its sites with a BOQ whose rows are
// matched to the smoke sellers' tiles and adhesive and scheduled, an RFQ from that BOQ with a bid
// from each smoke seller, and a paid order for the site, so the business holds an issued purchase
// order that invoice matching reads. A rerun finds each of them again by name and makes only what
// is missing; the team's sessions are cached as the other actors' are.
import { createHmac, randomUUID } from 'node:crypto';
import type { createCoreApiClient } from '../packages/contracts/src/clients/core-api/index';
import type { createIdentityClient } from '../packages/contracts/src/clients/identity/index';
import { check, eventually } from './smoke-kit';

type CoreApi = ReturnType<typeof createCoreApiClient>;
type Identity = ReturnType<typeof createIdentityClient>;

/** The business, its site, its BOQ and its trade tier: a rerun finds them by these names. */
const BUSINESS = 'Load Test Builders (FG-30)';
const SITE = 'Load test site (FG-30)';
const BOQ = 'Load test BOQ (FG-30)';
const TIER = 'load_product';
/** A company's PAN (fourth letter C) and its Karnataka GSTIN, the same on every run. */
const PAN = 'AAFCL3030F';
const GSTIN = `29${PAN}1Z5`;
const ADDRESS = {
  line1: '12, 4th Cross, Indiranagar',
  city: 'Bengaluru',
  stateCode: 'KA',
  pincode: '560038',
  contactName: 'Load Site Desk',
  contactPhone: '9845012345',
};
const CONTACT = { name: 'Load Site Desk', phone: '9845012345' };
/** Purchasers beside the owner: the BOQ ranking's limit (60 an hour) is per person. */
const PURCHASERS = Number(process.env.LOAD_PRODUCT_PURCHASERS ?? 2);
/** What the purchase order buys: two boxes, so the smoke seller's stock is hardly touched. */
const PO_QUANTITY = 2;

/** A day in India's calendar, `days` from today. */
export const dayFromToday = (days: number) =>
  new Date(Date.now() + 330 * 60_000 + days * 86_400_000).toISOString().slice(0, 10);

export interface ProcurementFixtures {
  /** The business (`trade_buyer`), its owner and its purchasers, each with it active. */
  orgId: string;
  ownerToken: string;
  purchaserTokens: string[];
  contextId: string;
  boqId: string;
  /** The BOQ's need-by dates as set; the load test puts the same again (no date moves). */
  schedule: { city: string; rows: { rowNo: number; needBy: string }[] };
  rfqId: string;
  purchaseOrderId: string;
  /** The purchase order's seller order (`mto_`), read by invoice matching on both sides. */
  orderId: string;
  /** The smoke seller: the purchase order's supplier, read from its own side. */
  sellerOrgId: string;
  sellerToken: string;
  /** The rows the load test uploads as a new BOQ for the site, then discards. */
  uploadRows: typeof BOQ_ROWS;
}

interface Offer {
  variantId: string;
  offerId: string;
}

const codeOf = (error: unknown) =>
  (error as { error?: { code?: string } } | undefined)?.error?.code;

/** The business, made and made active for its owner if missing. */
async function business(owner: Identity): Promise<string> {
  const me = await owner.GET('/v1/me');
  check(me.data, `buyer: ${JSON.stringify(me.error)}`);
  let orgId = me.data.organisations.find((o) => o.displayName === BUSINESS)?.id;
  if (!orgId) {
    const made = await owner.POST('/v1/orgs', {
      body: { kind: 'trade_buyer', displayName: BUSINESS, legalName: BUSINESS },
    });
    check(made.data, `the business: ${JSON.stringify(made.error)}`);
    orgId = made.data.id;
  }
  if (me.data.activeOrgId !== orgId) {
    const active = await owner.POST('/v1/me/active-org', { body: { orgId } });
    check(active.data, `the business made active: ${JSON.stringify(active.error)}`);
  }
  return orgId;
}

/** The business applies for a trade account and Ops verify it with a tier (trade-accounts.md). */
async function verified(owner: CoreApi, staff: CoreApi, orgId: string): Promise<void> {
  const at = { params: { path: { orgId } } };
  const seen = await owner.GET('/v1/orgs/{orgId}/network', at);
  const status = seen.data?.party.status;
  if (status === 'verified') return;
  if (status === undefined || status === 'draft') {
    const saved = await owner.PUT('/v1/orgs/{orgId}/network', {
      ...at,
      body: {
        legalName: BUSINESS,
        businessType: 'private_limited',
        pan: PAN,
        gstClassification: 'registered',
        gstin: GSTIN,
        suppliesMaterials: false,
        profession: 'contractor',
        registeredAddress: {
          line1: ADDRESS.line1,
          city: ADDRESS.city,
          state: ADDRESS.stateCode,
          pincode: ADDRESS.pincode,
        },
      },
    });
    check(saved.data, `trade account: ${JSON.stringify(saved.error)}`);
    const sent = await owner.POST('/v1/orgs/{orgId}/network/submit', at);
    check(!sent.error, `trade account sent: ${JSON.stringify(sent.error)}`);
  }
  const tier = await staff.POST('/admin/pricing/trade-tiers', {
    body: { tier: TIER, scope: 'default', discountBps: 0, effectiveFrom: new Date().toISOString() },
  });
  check(tier.data, `trade tier: ${JSON.stringify(tier.error)}`);
  // The PAN and GSTIN checks run on submission; Ops approve once they are back.
  await eventually('the business verified', async () => {
    const body = { decision: 'approve' as const, note: 'Load test (FG-30).', tradeTier: TIER };
    let decided = await staff.POST('/admin/network/parties/{orgId}/decision', { ...at, body });
    if (codeOf(decided.error) === 'PAN_NAME_MISMATCH') {
      decided = await staff.POST('/admin/network/parties/{orgId}/decision', {
        ...at,
        body: { ...body, panNameOverride: { reason: 'Load test business (FG-30).' } },
      });
    }
    if (decided.data) return true;
    check(codeOf(decided.error) === 'NOT_ELIGIBLE', `approval: ${JSON.stringify(decided.error)}`);
    return undefined;
  });
}

/** The owner's own address (an RFQ's delivery) and the business's (its site's). */
async function addresses(owner: Identity, orgId: string) {
  const label = 'Load site (FG-30)';
  const mine = await owner.GET('/v1/me/addresses');
  let personal = mine.data?.addresses.find((a) => a.label === label)?.id;
  if (!personal) {
    const made = await owner.POST('/v1/me/addresses', { body: { label, ...ADDRESS } });
    check(made.data, `owner's address: ${JSON.stringify(made.error)}`);
    personal = made.data.id;
  }
  const at = { params: { path: { orgId } } };
  const theirs = await owner.GET('/v1/orgs/{orgId}/addresses', at);
  let site = theirs.data?.addresses.find((a) => a.label === label)?.id;
  if (!site) {
    const made = await owner.POST('/v1/orgs/{orgId}/addresses', {
      ...at,
      body: { label, ...ADDRESS },
    });
    check(made.data, `business address: ${JSON.stringify(made.error)}`);
    site = made.data.id;
  }
  return { personal, site };
}

/** The business's open site with its address (purchasing.md P2, P6). */
async function siteContext(owner: CoreApi, orgId: string, addressId: string): Promise<string> {
  const at = { params: { path: { orgId } } };
  const listed = await owner.GET('/v1/orgs/{orgId}/procurement-contexts', at);
  check(listed.data, `sites: ${JSON.stringify(listed.error)}`);
  const found = listed.data.contexts.find((c) => c.name === SITE && c.status === 'open');
  if (found) return found.id;
  const made = await owner.POST('/v1/orgs/{orgId}/procurement-contexts', {
    ...at,
    body: { name: SITE, siteAddressId: addressId },
  });
  check(made.data, `site: ${JSON.stringify(made.error)}`);
  return made.data.id;
}

/** A purchaser of the business: invited by the owner, the invitation accepted, the business active. */
async function purchaser(
  ownerIdentity: Identity,
  identity: Identity,
  email: string,
  orgId: string,
): Promise<void> {
  let me = await identity.GET('/v1/me');
  check(me.data, `${email}: ${JSON.stringify(me.error)}`);
  if (!me.data.organisations.some((o) => o.id === orgId)) {
    const invited = await ownerIdentity.POST('/v1/orgs/{orgId}/members/invite', {
      params: { path: { orgId } },
      body: { kind: 'email', value: email, role: 'purchaser' },
    });
    check(
      invited.data || codeOf(invited.error) === 'ALREADY_MEMBER',
      `inviting ${email}: ${JSON.stringify(invited.error)}`,
    );
    const pending = await identity.GET('/v1/me/invitations');
    const invitation = pending.data?.invitations.find((i) => i.orgId === orgId);
    check(invitation, `no invitation for ${email}: ${JSON.stringify(pending.error)}`);
    const accepted = await identity.POST('/v1/me/invitations/{membershipId}/accept', {
      params: { path: { membershipId: invitation.id } },
    });
    check(!accepted.error, `${email} accepting: ${JSON.stringify(accepted.error)}`);
    me = await identity.GET('/v1/me');
    check(me.data, `${email}: ${JSON.stringify(me.error)}`);
  }
  if (me.data.activeOrgId !== orgId) {
    const active = await identity.POST('/v1/me/active-org', { body: { orgId } });
    check(active.data, `${email} switching: ${JSON.stringify(active.error)}`);
  }
}

/** The site's BOQ, its rows matched to the two sellers' products, and their need-by dates. */
async function boq(
  owner: CoreApi,
  orgId: string,
  contextId: string,
  products: { tiles: Offer; adhesive: Offer },
) {
  const listed = await owner.GET('/v1/boqs', { params: { query: { orgId } } });
  check(listed.data, `BOQs: ${JSON.stringify(listed.error)}`);
  let id = listed.data.boqs.find((b) => b.name === BOQ && b.status === 'review')?.id;
  if (!id) {
    const made = await owner.POST('/v1/boqs', {
      params: { header: { 'idempotency-key': randomUUID() } },
      body: { name: BOQ, orgId, contextId, rows: BOQ_ROWS },
    });
    check(made.data, `BOQ: ${JSON.stringify(made.error)}`);
    id = made.data.id;
    const fixes = [
      { rowNo: 1, variantId: products.tiles.variantId, quantity: 40 },
      { rowNo: 2, variantId: products.adhesive.variantId, quantity: 20 },
    ];
    for (const { rowNo, ...fix } of fixes) {
      const fixed = await owner.PUT('/v1/boqs/{id}/rows/{rowNo}', {
        params: { path: { id, rowNo } },
        body: fix,
      });
      check(fixed.data, `BOQ row ${rowNo}: ${JSON.stringify(fixed.error)}`);
    }
  }
  const schedule = {
    city: ADDRESS.city,
    rows: [
      { rowNo: 1, needBy: dayFromToday(21) },
      { rowNo: 2, needBy: dayFromToday(21) },
    ],
  };
  const current = await owner.GET('/v1/boqs/{id}/schedule', { params: { path: { id } } });
  check(current.data, `BOQ schedule: ${JSON.stringify(current.error)}`);
  const set = new Map(current.data.rows.map((r) => [r.rowNo, r.needBy]));
  // A date already set stays (moving one needs a reason); the test puts those dates again.
  const rows = schedule.rows.map((r) => ({ rowNo: r.rowNo, needBy: set.get(r.rowNo) ?? r.needBy }));
  const saved = await owner.PUT('/v1/boqs/{id}/schedule', {
    params: { path: { id } },
    body: { city: schedule.city, rows },
  });
  check(saved.data, `BOQ need-by dates: ${JSON.stringify(saved.error)}`);
  return { id, schedule: { city: schedule.city, rows } };
}

/** The rows of the site's BOQ, as the buyer typed them; also the load test's upload. */
export const BOQ_ROWS = [
  { item: 'Vitrified floor tile 600 x 600', quantity: '40', unit: 'box', room: 'Lobby' },
  { item: 'Tile adhesive, grey', quantity: '20', unit: 'bag', room: 'Lobby' },
];

/** An RFQ from the BOQ still taking bids, with a bid from each seller on its own product's line. */
async function rfq(
  owner: CoreApi,
  orgId: string,
  boqId: string,
  addressId: string,
  sellers: { client: CoreApi; orgId: string; offer: Offer; pricePaise: string }[],
): Promise<string> {
  const listed = await owner.GET('/v1/rfqs', { params: { query: { orgId } } });
  check(listed.data, `RFQs: ${JSON.stringify(listed.error)}`);
  const soon = Date.now() + 3_600_000;
  let id = listed.data.rfqs.find(
    (r) => r.boqId === boqId && r.status === 'open' && Date.parse(r.closesAt) > soon,
  )?.id;
  const wantedBy = dayFromToday(14);
  if (!id) {
    const made = await owner.POST('/v1/boqs/{id}/rfq', {
      params: { path: { id: boqId }, header: { 'idempotency-key': randomUUID() } },
      body: { addressId, wantedBy, note: 'Load test (FG-30): unloading by hand at the gate.' },
    });
    check(made.data, `RFQ from the BOQ: ${JSON.stringify(made.error)}`);
    id = made.data.rfq.id;
  }
  const asked = await owner.GET('/v1/rfqs/{id}', { params: { path: { id } } });
  check(asked.data, `RFQ: ${JSON.stringify(asked.error)}`);
  const validUntil = new Date(Date.now() + 7 * 86_400_000).toISOString();
  for (const seller of sellers) {
    const line = asked.data.lines.find((l) => l.variantId === seller.offer.variantId);
    check(line, `the RFQ has no line for ${seller.offer.variantId}`);
    const bid = await seller.client.PUT('/v1/orgs/{orgId}/rfqs/{id}/bid', {
      params: { path: { orgId: seller.orgId, id } },
      body: {
        validUntil,
        note: 'Load test (FG-30): from stock.',
        lines: [
          {
            lineNo: line.lineNo,
            offerId: seller.offer.offerId,
            unitPricePaise: seller.pricePaise,
            deliveryBy: asked.data.wantedBy,
          },
        ],
      },
    });
    check(bid.data, `bid from ${seller.orgId}: ${JSON.stringify(bid.error)}`);
  }
  return id;
}

/** Signs a webhook the way the mock aggregator does (scripts/smoke.ts). */
async function aggregator(payments: string, secret: string, event: Record<string, unknown>) {
  const body = JSON.stringify({ id: `evt_load_${randomUUID()}`, type: event.type, data: event });
  const timestamp = String(Date.now());
  const signature = createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex');
  const res = await fetch(`${payments}/v1/webhooks/mock`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-mock-timestamp': timestamp,
      'x-mock-signature': signature,
    },
    body,
  });
  const json = (await res.json()) as { outcome?: string };
  check(json.outcome === 'processed', `payment webhook: ${JSON.stringify(json)}`);
}

/** An issued purchase order: the business's cart of the smoke seller's tiles, paid for the site. */
async function purchaseOrder(
  owner: CoreApi,
  orgId: string,
  contextId: string,
  tiles: Offer,
  pay: (event: Record<string, unknown>) => Promise<void>,
) {
  const at = { params: { path: { orgId } } };
  const issued = async () => {
    const listed = await owner.GET('/v1/orgs/{orgId}/purchase-orders', at);
    check(listed.data, `purchase orders: ${JSON.stringify(listed.error)}`);
    return listed.data.purchaseOrders.find((p) => p.status === 'issued');
  };
  const found = await issued();
  if (found) return { purchaseOrderId: found.id, orderId: found.orderId };
  const buyer = await owner.PUT('/v1/cart/buyer', { body: { orgId } });
  check(buyer.data, `buying for the business: ${JSON.stringify(buyer.error)}`);
  const line = await owner.PUT('/v1/cart/lines/{variantId}', {
    params: { path: { variantId: tiles.variantId } },
    body: { quantity: PO_QUANTITY, offerId: tiles.offerId },
  });
  check(line.data, `cart line: ${JSON.stringify(line.error)}`);
  const placed = await owner.POST('/v1/checkouts', {
    params: { header: { 'idempotency-key': randomUUID() } },
    body: { procurementContextId: contextId, contact: CONTACT },
  });
  check(placed.data, `checkout for the site: ${JSON.stringify(placed.error)}`);
  await pay({
    type: 'payment.captured',
    providerOrderRef: String(placed.data.payment['orderRef']),
    providerPaymentRef: `pay_load_product_${Date.now()}`,
    amountPaise: placed.data.checkout.totals.payPaise,
    method: 'upi',
  });
  const po = await eventually('the purchase order issued', issued, 30_000);
  return { purchaseOrderId: po.id, orderId: po.orderId };
}

/** The second smoke seller's located product other than the tiles: the adhesive. */
async function secondSellerOffer(
  identity: Identity,
  client: CoreApi,
  tilesVariantId: string,
): Promise<{ orgId: string; offer: Offer }> {
  const me = await identity.GET('/v1/me');
  const orgId = me.data?.activeOrgId;
  check(orgId, `the second smoke seller's organisation: ${JSON.stringify(me.error)}`);
  const listed = await client.GET('/v1/orgs/{orgId}/offers', { params: { path: { orgId } } });
  const offer = listed.data?.offers.find((o) => o.locationId && o.variantId !== tilesVariantId);
  check(offer, `the second smoke seller's located offer: ${JSON.stringify(listed.error)}`);
  return { orgId, offer: { variantId: offer.variantId, offerId: offer.id } };
}

/** Prepares the procurement fixtures. */
export async function prepareProcurement(input: {
  identity: (token: string) => Identity;
  coreApi: (token: string) => CoreApi;
  session: (email: string) => Promise<string>;
  staff: CoreApi;
  sellerToken: string;
  sellerOrgId: string;
  /** The smoke seller's located tiles (R2's cart item). */
  tiles: Offer;
  payments: string;
  mockSecret: string;
}): Promise<ProcurementFixtures> {
  const { identity, coreApi, session, staff } = input;
  const ownerToken = await session('load-buyer@example.com');
  const owner = coreApi(ownerToken);
  const orgId = await business(identity(ownerToken));
  await verified(owner, staff, orgId);
  const { personal, site } = await addresses(identity(ownerToken), orgId);
  const contextId = await siteContext(owner, orgId, site);

  const purchaserTokens: string[] = [];
  for (let n = 1; n <= PURCHASERS; n += 1) {
    const email = `load-purchaser-${n}@example.com`;
    const token = await session(email);
    await purchaser(identity(ownerToken), identity(token), email, orgId);
    purchaserTokens.push(token);
  }

  const secondToken = await session('seller2@example.com');
  const second = await secondSellerOffer(
    identity(secondToken),
    coreApi(secondToken),
    input.tiles.variantId,
  );
  const products = { tiles: input.tiles, adhesive: second.offer };
  const sheet = await boq(owner, orgId, contextId, products);
  const rfqId = await rfq(owner, orgId, sheet.id, personal, [
    {
      client: coreApi(input.sellerToken),
      orgId: input.sellerOrgId,
      offer: input.tiles,
      pricePaise: '95000',
    },
    { client: coreApi(secondToken), orgId: second.orgId, offer: second.offer, pricePaise: '38000' },
  ]);
  const po = await purchaseOrder(owner, orgId, contextId, input.tiles, (event) =>
    aggregator(input.payments, input.mockSecret, event),
  );
  return {
    orgId,
    ownerToken,
    purchaserTokens,
    contextId,
    boqId: sheet.id,
    schedule: sheet.schedule,
    rfqId,
    ...po,
    sellerOrgId: input.sellerOrgId,
    sellerToken: input.sellerToken,
    uploadRows: BOQ_ROWS,
  };
}
