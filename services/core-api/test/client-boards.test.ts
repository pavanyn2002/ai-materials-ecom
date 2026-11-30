// Client boards (docs/design/client-boards.md §8): a designer's specs and quantities, prices for a
// trade buyer, the link (one live, revoked, expired, 404s), the client's verification (match,
// mismatch, the owner refused, Identity down), decisions and their change, converting (set, not
// added; skipped reported; the buyer chosen), duplicates and templates, and another's board absent.
import { createHash } from 'node:crypto';
import { auditLog } from '@platform/db-kit';
import { and, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { commerceCartLines, moodboardShares } from './schema';
import { MAX_BOARDS } from '../src/modules/boards';
import { ORG_T, startHarness, type Harness } from './harness';
import { marketplaceFixtures } from './marketplace-fixtures';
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
  m.reset();
  await h.service.db.execute(
    sql`truncate moodboard_decisions, moodboard_shares, moodboard_items, moodboards, commerce_cart_buyers cascade`,
  );
});

/** The designer in their firm's session; `household-owner` is the same person outside it. */
const designer = () => h.client('trade-owner');
const DESIGNER_ID = 'usr_01M4T0000000000000000HOUSE';
/** The designer's client, signed in by OTP. */
const client = () => h.client('outsider');
const CLIENT_ID = 'usr_01M4T0000000000000OUTSIDER';
const CLIENT_EMAIL = 'client@example.com';
const CLIENT_PHONE = '+919845012345';

const at = (orgId: string) => ({ params: { path: { orgId } } });
const onBoard = (boardId: string) => ({ params: { path: { boardId } } });

/** The firm verified with the gold tier: 10% off by default, 15% off tiles. */
async function tradeAccount(tilesCategory: string) {
  for (const [scope, discountBps] of [
    ['default', 1000],
    [`category:${tilesCategory}`, 1500],
  ] as const) {
    const res = await m.admin().POST('/admin/pricing/trade-tiers', {
      body: { tier: 'gold', scope, discountBps, effectiveFrom: h.clock.now().toISOString() },
    });
    expect(res.response.status, JSON.stringify(res.error)).toBe(201);
  }
  await designer().PUT('/v1/orgs/{orgId}/network', { ...at(ORG_T), body: DESIGN_FIRM as never });
  await designer().POST('/v1/orgs/{orgId}/network/submit', at(ORG_T));
  const approved = await h.client('staff-ops').POST('/admin/network/parties/{orgId}/decision', {
    ...at(ORG_T),
    body: { decision: 'approve', note: 'GST and PAN checked.', tradeTier: 'gold' },
  });
  expect(approved.response.status, JSON.stringify(approved.error)).toBe(200);
}

/**
 * The market, the firm buying, and the designer's board: 10 boxes of tiles (₹1,000) for the
 * living room, adhesive (₹400) without a quantity, and the tile product without a variant; a 20%
 * margin shown to the client.
 */
async function board() {
  const set = await m.market();
  await tradeAccount(set.tilesId);
  expect((await designer().PUT('/v1/cart/buyer', { body: { orgId: ORG_T } })).response.status).toBe(
    200,
  );
  const made = await designer().POST('/v1/me/boards', {
    body: {
      name: 'Asha’s living room',
      items: [
        { productSlug: 'grey-floor-tile', sku: 'TILE-600-GRY' },
        { productSlug: 'tile-adhesive-20kg', sku: 'ADH-20' },
        { productSlug: 'grey-floor-tile' },
      ],
    },
  });
  expect(made.response.status, JSON.stringify(made.error)).toBe(201);
  const boardId = made.data!.board.id;
  const item = (sku: string | null) => made.data!.board.items.find((i) => i.sku === sku)!.id;
  const ids = { tiles: item('TILE-600-GRY'), adhesive: item('ADH-20'), product: item(null) };
  const updated = await updateItem(boardId, ids.tiles, {
    quantity: 10,
    spec: 'Matt finish, the whole living room floor',
  });
  expect(updated.response.status, JSON.stringify(updated.error)).toBe(200);
  const settings = await designer().PUT('/v1/me/boards/{boardId}', {
    ...onBoard(boardId),
    body: { marginBps: 2000, showPrices: 'client' },
  });
  expect(settings.data).toMatchObject({ marginBps: 2000, showPrices: 'client' });
  h.contacts.known.set(CLIENT_ID, { phone: CLIENT_PHONE, email: CLIENT_EMAIL });
  return { set, boardId, ids };
}

const updateItem = (boardId: string, itemId: string, body: object, who = designer()) =>
  who.PUT('/v1/me/boards/{boardId}/items/{itemId}', {
    params: { path: { boardId, itemId } },
    body: body as never,
  });
const share = (boardId: string, contact = CLIENT_EMAIL, city = 'Bengaluru', who = designer()) =>
  who.POST('/v1/me/boards/{boardId}/share', {
    ...onBoard(boardId),
    body: { contact, city, pincode: '560038' },
  });
const shared = async (boardId: string, contact?: string, city?: string) => {
  const res = await share(boardId, contact, city);
  expect(res.response.status, JSON.stringify(res.error)).toBe(201);
  return res.data!;
};
const open = (token: string) => h.client().POST('/v1/client-boards/open', { body: { token } });
const review = (token: string, who = client()) =>
  who.POST('/v1/client-boards/review', { body: { token } });
const decide = (token: string, decisions: object[], who = client()) =>
  who.POST('/v1/client-boards/decide', { body: { token, decisions } as never });
const designerView = (boardId: string, who = designer()) =>
  who.GET('/v1/me/boards/{boardId}/client', {
    params: { path: { boardId }, query: { city: 'Bengaluru', pincode: '560038' } },
  });
const convert = (boardId: string, who = designer()) =>
  who.POST('/v1/me/boards/{boardId}/convert', onBoard(boardId));

describe('specs, quantities and prices (C2)', () => {
  it('keeps an item’s variant, quantity and spec, and refuses what the product lacks', async () => {
    const { boardId, ids } = await board();
    expect((await updateItem(boardId, ids.product, { sku: 'NOPE-600' })).error).toMatchObject({
      error: { code: 'SKU_UNKNOWN' },
    });
    expect((await updateItem(boardId, ids.product, { sku: 'TILE-600-GRY' })).error).toMatchObject({
      error: { code: 'ITEM_EXISTS' },
    });
    expect((await updateItem(boardId, ids.tiles, { quantity: 0 })).response.status).toBe(400);
    const cleared = await updateItem(boardId, ids.adhesive, { quantity: 4, spec: null });
    expect(cleared.data).toMatchObject({ sku: 'ADH-20', quantity: 4, spec: null });
    expect((await updateItem(boardId, ids.adhesive, { quantity: null })).data?.quantity).toBeNull();
    const read = await designer().GET('/v1/me/boards/{boardId}', onBoard(boardId));
    expect(read.data).toMatchObject({ marginBps: 2000, showPrices: 'client' });
    expect(read.data!.items.find((i) => i.id === ids.tiles)).toMatchObject({
      quantity: 10,
      spec: 'Matt finish, the whole living room floor',
    });
    // The spec is the designer's words: never in the audit log.
    const rows = await h.service.db
      .select()
      .from(auditLog)
      .where(eq(auditLog.aggregateId, boardId));
    expect(rows.map((r) => r.action)).toContain('board.item_updated');
    expect(JSON.stringify(rows)).not.toMatch(/Matt finish|living room/);
  });

  it('prices each item at trade for the cart’s buyer, and at list for oneself', async () => {
    const { boardId, ids } = await board();
    const view = await designerView(boardId);
    expect(view.response.status, JSON.stringify(view.error)).toBe(200);
    expect(view.data!.buyerOrgId).toBe(ORG_T);
    const priceOf = (id: string) => {
      const item = view.data!.items.find((i) => i.id === id)!;
      return [item.tradeUnitPaise, item.clientUnitPaise];
    };
    // T4: tiles 15% off ₹1,000, adhesive 10% off ₹400; the 20% margin rounded up to the rupee.
    expect(priceOf(ids.tiles)).toEqual(['85000', '102000']);
    expect(priceOf(ids.adhesive)).toEqual(['36000', '43200']);
    expect(priceOf(ids.product)).toEqual([null, null]);
    expect(view.data!.link).toBeNull();
    const own = await designerView(boardId, h.client('household-owner'));
    expect(own.data!.buyerOrgId).toBeNull();
    expect(own.data!.items.find((i) => i.id === ids.tiles)!.tradeUnitPaise).toBe('100000');
  });
});

describe('the link (C3)', () => {
  it('keeps only hashes, shows the client price only, and records the first opening', async () => {
    const { boardId, ids } = await board();
    const { link, token } = await shared(boardId);
    expect(link).toMatchObject({
      contactKind: 'email',
      contactHint: 'c…@example.com',
      city: 'Bengaluru',
      buyerOrgId: ORG_T,
      state: 'live',
      firstOpenedAt: null,
    });
    const [row] = await h.service.db
      .select()
      .from(moodboardShares)
      .where(eq(moodboardShares.id, link.id));
    expect(row?.tokenHash).toBe(createHash('sha256').update(token).digest('hex'));
    expect(JSON.stringify(row)).not.toContain(CLIENT_EMAIL);

    const seen = await open(token);
    expect(seen.response.status, JSON.stringify(seen.error)).toBe(200);
    const tiles = seen.data!.board.items.find((i) => i.id === ids.tiles)!;
    expect(tiles).toMatchObject({
      quantity: 10,
      spec: 'Matt finish, the whole living room floor',
      unitPricePaise: '102000',
      priceKind: 'client',
    });
    // C2: the client never sees the trade price its mode hides.
    expect(JSON.stringify(seen.data)).not.toMatch(/85000|36000|trade/);
    expect(seen.data!.board.items.find((i) => i.id === ids.product)!.unitPricePaise).toBeNull();
    expect((await designerView(boardId)).data!.link?.firstOpenedAt).not.toBeNull();

    for (const [mode, tilePrice, kind] of [
      ['trade', '85000', 'trade'],
      ['none', null, null],
    ] as const) {
      await designer().PUT('/v1/me/boards/{boardId}', {
        ...onBoard(boardId),
        body: { showPrices: mode },
      });
      const again = (await open(token)).data!.board.items.find((i) => i.id === ids.tiles)!;
      expect([again.unitPricePaise, again.priceKind]).toEqual([tilePrice, kind]);
    }
  });

  it('has one live link, ends when revoked or after 30 days, and 404s otherwise', async () => {
    const { boardId } = await board();
    expect((await share(boardId, 'not a number')).error).toMatchObject({
      error: { code: 'CONTACT_INVALID' },
    });
    const first = await shared(boardId);
    const second = await shared(boardId, '98450 12345');
    expect(second.link).toMatchObject({ contactKind: 'phone', contactHint: '2345' });
    // Sharing again revoked the last.
    expect((await open(first.token)).response.status).toBe(404);
    expect((await open(second.token)).response.status).toBe(200);
    const revoked = await designer().POST('/v1/me/boards/{boardId}/share/revoke', onBoard(boardId));
    expect(revoked.data?.link.state).toBe('revoked');
    expect((await open(second.token)).response.status).toBe(404);
    expect((await review(second.token)).response.status).toBe(404);
    expect(
      (await designer().POST('/v1/me/boards/{boardId}/share/revoke', onBoard(boardId))).response
        .status,
    ).toBe(404);

    const third = await shared(boardId);
    h.clock.advance(30 * 86_400_000);
    expect((await open(third.token)).response.status).toBe(404);
    expect((await designerView(boardId)).data!.link?.state).toBe('expired');
    expect((await open('A'.repeat(43))).response.status).toBe(404);
    const audits = await h.service.db
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.aggregateId, boardId), eq(auditLog.action, 'board.shared')));
    expect(audits).toHaveLength(3);
    expect(JSON.stringify(audits)).not.toMatch(/client@|98450|2345/);
  });
});

describe('the client (C4)', () => {
  it('is never shown a kept price the board’s mode now hides', async () => {
    const { boardId, ids } = await board();
    await designer().PUT('/v1/me/boards/{boardId}', {
      ...onBoard(boardId),
      body: { showPrices: 'trade' },
    });
    const { token } = await shared(boardId);
    const decided = await decide(token, [{ itemId: ids.tiles, decision: 'approved' }]);
    expect(decided.data!.decisions[0]).toMatchObject({
      unitPricePaise: '85000',
      priceKind: 'trade',
    });
    for (const mode of ['client', 'none'] as const) {
      await designer().PUT('/v1/me/boards/{boardId}', {
        ...onBoard(boardId),
        body: { showPrices: mode },
      });
      const seen = await review(token);
      expect(seen.data!.decisions[0]).toMatchObject({ unitPricePaise: null, priceKind: null });
      expect(JSON.stringify(seen.data)).not.toMatch(/85000|trade/);
    }
    // The designer's view keeps what the client was shown.
    expect((await designerView(boardId)).data!.decisions[0]).toMatchObject({
      unitPricePaise: '85000',
      priceKind: 'trade',
    });
  });

  it('is verified by the contact the board was shared with, and never the owner', async () => {
    const { boardId } = await board();
    const { token } = await shared(boardId);
    const mine = await review(token);
    expect(mine.data).toMatchObject({ verified: true, decisions: [] });
    // Another person signed in: not verified, and not told whom it was shared with.
    h.contacts.known.set(CLIENT_ID, { phone: null, email: 'someone@example.com' });
    expect((await review(token)).data?.verified).toBe(false);
    const refused = await decide(token, [
      { itemId: (await itemIds(boardId))[0], decision: 'approved' },
    ]);
    expect(refused.response.status).toBe(403);
    expect(refused.error).toMatchObject({ error: { code: 'NOT_VERIFIED' } });
    // The owner sees it as the client would, and may not decide.
    expect((await review(token, designer())).data?.verified).toBe(false);
    const own = await decide(
      token,
      [{ itemId: (await itemIds(boardId))[0], decision: 'approved' }],
      designer(),
    );
    expect(own.error).toMatchObject({ error: { code: 'OWN_BOARD' } });
    // Shared to a phone: the client's verified phone matches.
    h.contacts.known.set(CLIENT_ID, { phone: CLIENT_PHONE, email: null });
    const byPhone = await shared(boardId, '098450 12345');
    expect((await review(byPhone.token)).data?.verified).toBe(true);
    // Identity down: 503, nothing changes.
    h.contacts.down = true;
    expect((await review(byPhone.token)).response.status).toBe(503);
    const down = await decide(byPhone.token, [
      { itemId: (await itemIds(boardId))[0], decision: 'approved' },
    ]);
    expect(down.response.status).toBe(503);
    h.contacts.down = false;
    expect((await review(byPhone.token)).data?.decisions).toEqual([]);
  });

  it('records the first opening when the client reviews signed in, never the owner', async () => {
    const { boardId } = await board();
    const { token } = await shared(boardId);
    expect((await review(token, designer())).response.status).toBe(200);
    expect((await designerView(boardId)).data!.link?.firstOpenedAt).toBeNull();
    expect((await review(token)).data?.verified).toBe(true);
    const first = (await designerView(boardId)).data!.link?.firstOpenedAt;
    expect(first).not.toBeNull();
    // Kept once: a later opening does not move it.
    h.clock.advance(60_000);
    await review(token);
    expect((await designerView(boardId)).data!.link?.firstOpenedAt).toBe(first);
  });

  it('decides per item with the price shown, and may change it while the link lives', async () => {
    const { boardId, ids } = await board();
    const { token } = await shared(boardId);
    const first = await decide(token, [
      { itemId: ids.tiles, decision: 'approved', comment: 'Love the matt grey.' },
      { itemId: ids.adhesive, decision: 'rejected' },
    ]);
    expect(first.response.status, JSON.stringify(first.error)).toBe(200);
    expect(first.data!.decisions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          itemId: ids.tiles,
          decision: 'approved',
          comment: 'Love the matt grey.',
          unitPricePaise: '102000',
          priceKind: 'client',
        }),
        expect.objectContaining({ itemId: ids.adhesive, decision: 'rejected', comment: null }),
      ]),
    );
    const changed = await decide(token, [{ itemId: ids.adhesive, decision: 'approved' }]);
    expect(changed.data!.decisions.find((d) => d.itemId === ids.adhesive)?.decision).toBe(
      'approved',
    );
    expect((await review(token)).data?.decisions).toHaveLength(2);
    const view = (await designerView(boardId)).data!;
    expect(view.decisions).toHaveLength(2);

    // Only this board's items, once each.
    const other = await designer().POST('/v1/me/boards', {
      body: { name: 'Elsewhere', items: [{ productSlug: 'grey-floor-tile' }] },
    });
    const elsewhere = other.data!.board.items[0]!.id;
    expect(
      (await decide(token, [{ itemId: elsewhere, decision: 'approved' }])).error,
    ).toMatchObject({ error: { code: 'ITEM_NOT_ON_BOARD' } });
    expect(
      (
        await decide(token, [
          { itemId: ids.tiles, decision: 'approved' },
          { itemId: ids.tiles, decision: 'rejected' },
        ])
      ).response.status,
    ).toBe(400);

    // An item changed asks the client again; one left as it is keeps its decision (C4).
    expect((await updateItem(boardId, ids.adhesive, {})).data?.id).toBe(ids.adhesive);
    expect((await updateItem(boardId, ids.tiles, { quantity: 10 })).response.status).toBe(200);
    expect((await review(token)).data?.decisions).toHaveLength(2);
    await updateItem(boardId, ids.tiles, { quantity: 12 });
    expect((await review(token)).data?.decisions.map((d) => d.itemId)).toEqual([ids.adhesive]);
    await decide(token, [{ itemId: ids.tiles, decision: 'approved' }]);

    // An item removed takes its decision with it.
    await designer().DELETE('/v1/me/boards/{boardId}/items/{itemId}', {
      params: { path: { boardId, itemId: ids.adhesive } },
    });
    expect((await review(token)).data?.decisions.map((d) => d.itemId)).toEqual([ids.tiles]);
    // The comment is the client's words: never in the audit log.
    const rows = await h.service.db
      .select()
      .from(auditLog)
      .where(eq(auditLog.aggregateId, boardId));
    const decided = rows.filter((r) => r.action === 'board.client_decided');
    expect(decided.map((r) => [r.actorId, r.after])).toContainEqual([
      CLIENT_ID,
      expect.objectContaining({ approved: 1, rejected: 1 }),
    ]);
    expect(JSON.stringify(rows)).not.toMatch(/matt grey/);
  });
});

/** The board's item ids. */
async function itemIds(boardId: string): Promise<string[]> {
  return (await designer().GET('/v1/me/boards/{boardId}', onBoard(boardId))).data!.items.map(
    (i) => i.id,
  );
}

describe('converting (C5)', () => {
  it('sets the approved items in the owner’s cart at trade, once, and reports the rest', async () => {
    const { set, boardId, ids } = await board();
    expect((await convert(boardId)).error).toMatchObject({ error: { code: 'NO_LIVE_LINK' } });
    const { token } = await shared(boardId);
    await decide(token, [
      { itemId: ids.tiles, decision: 'approved' },
      { itemId: ids.adhesive, decision: 'approved' },
      { itemId: ids.product, decision: 'approved' },
    ]);
    // The designer bought for themselves since sharing: converting buys for the firm again.
    await designer().PUT('/v1/cart/buyer', { body: { orgId: null } });
    const converted = await convert(boardId);
    expect(converted.response.status, JSON.stringify(converted.error)).toBe(200);
    expect(converted.data).toEqual({
      added: [{ itemId: ids.tiles, variantId: set.tiles, quantity: 10 }],
      skipped: expect.arrayContaining([
        { itemId: ids.adhesive, code: 'needs_quantity' },
        { itemId: ids.product, code: 'needs_variant' },
      ]),
      buyerNotice: null,
    });
    const cart = (await designer().GET('/v1/cart', {})).data!;
    expect(cart.buyer).toMatchObject({ orgId: ORG_T });
    expect(cart.lines.find((l) => l.variantId === set.tiles)).toMatchObject({
      quantity: 10,
      tierDiscountBps: 1500,
    });
    // Converting again sets the line; it never adds twice.
    await convert(boardId);
    const lines = await h.service.db
      .select()
      .from(commerceCartLines)
      .where(eq(commerceCartLines.customerId, DESIGNER_ID));
    expect(lines.map((l) => [l.variantId, l.quantity])).toEqual([[set.tiles, 10]]);
    expect((await designerView(boardId)).data!.link?.convertedAt).not.toBeNull();

    // Out of the firm: the cart still fills, at list for the designer themselves, and says why.
    const outside = await convert(boardId, h.client('household-owner'));
    expect(outside.data).toMatchObject({
      buyerNotice: 'not_a_member',
      added: [{ itemId: ids.tiles }],
    });
    const atList = (await h.client('household-owner').GET('/v1/cart', {})).data!;
    expect(atList).toMatchObject({ buyer: null, buyerNotice: null });
    expect(atList.lines.every((l) => l.tierDiscountBps === 0)).toBe(true);
  });

  it('converts from a link that has expired: its decisions stand', async () => {
    const { set, boardId, ids } = await board();
    const { token } = await shared(boardId);
    await decide(token, [{ itemId: ids.tiles, decision: 'approved' }]);
    h.clock.advance(31 * 86_400_000);
    expect((await open(token)).response.status).toBe(404);
    const converted = await convert(boardId);
    expect(converted.data, JSON.stringify(converted.error)).toMatchObject({
      added: [{ itemId: ids.tiles, variantId: set.tiles, quantity: 10 }],
    });
    await designer().POST('/v1/me/boards/{boardId}/share/revoke', onBoard(boardId));
    expect((await convert(boardId)).error).toMatchObject({ error: { code: 'NO_LIVE_LINK' } });
  });

  it('skips with the cart’s code a variant gone off sale, and puts the others in', async () => {
    const { set, boardId, ids } = await board();
    await updateItem(boardId, ids.adhesive, { quantity: 5 });
    const { token } = await shared(boardId);
    await decide(token, [
      { itemId: ids.tiles, decision: 'approved' },
      { itemId: ids.adhesive, decision: 'approved' },
    ]);
    const tiles = (
      await designer().GET('/v1/me/boards/{boardId}', onBoard(boardId))
    ).data!.items.find((i) => i.id === ids.tiles)!;
    const archived = await m.admin().POST('/admin/catalogue/products/{id}/status', {
      params: { path: { id: tiles.productId } },
      body: { status: 'archived' },
    });
    expect(archived.response.status, JSON.stringify(archived.error)).toBe(200);
    // §5: off sale, it has no price; the client may still have decided on it.
    const seen = (await open(token)).data!.board.items.find((i) => i.id === ids.tiles)!;
    expect(seen.unitPricePaise).toBeNull();
    expect((await convert(boardId)).data).toMatchObject({
      added: [{ itemId: ids.adhesive, variantId: set.adhesive, quantity: 5 }],
      skipped: [{ itemId: ids.tiles, code: 'NOT_OFFERED' }],
    });
  });
});

describe('duplicates and templates (C6)', () => {
  it('copies items and price settings, never the link, within the limit', async () => {
    const { boardId } = await board();
    await shared(boardId);
    const copy = await designer().POST('/v1/me/boards/{boardId}/duplicate', {
      ...onBoard(boardId),
      body: {},
    });
    expect(copy.response.status, JSON.stringify(copy.error)).toBe(201);
    expect(copy.data).toMatchObject({
      name: 'Asha’s living room (copy)',
      marginBps: 2000,
      showPrices: 'client',
    });
    expect(copy.data!.items).toHaveLength(3);
    expect(copy.data!.items.find((i) => i.sku === 'TILE-600-GRY')).toMatchObject({
      quantity: 10,
      spec: 'Matt finish, the whole living room floor',
    });
    expect((await designerView(copy.data!.id)).data!.link).toBeNull();
    for (let n = 2; n < MAX_BOARDS; n += 1) {
      await designer().POST('/v1/me/boards', { body: { name: `Board ${n}` } });
    }
    const over = await designer().POST('/v1/me/boards/{boardId}/duplicate', {
      ...onBoard(boardId),
      body: { name: 'One too many' },
    });
    expect(over.error).toMatchObject({ error: { code: 'BOARD_LIMIT' } });
  });

  it('starts a board from a published platform template, saying what is not on sale', async () => {
    await m.market();
    const admin = h.client('staff-admin');
    const invalid = await admin.POST('/v1/platform/templates', {
      body: {
        type: 'board',
        key: 'board.empty',
        name: 'Empty',
        content: { room: 'Kitchen', items: [] },
        variablesSchema: { type: 'object' },
      } as never,
    });
    expect(invalid.response.status).toBe(400);
    const created = await admin.POST('/v1/platform/templates', {
      body: {
        type: 'board',
        key: 'board.kitchen',
        name: 'Kitchen',
        content: {
          room: 'Kitchen',
          items: [
            { productSlug: 'grey-floor-tile', sku: 'TILE-600-GRY', quantity: 12, spec: 'Floor' },
            { productSlug: 'no-such-tile' },
          ],
        },
        variablesSchema: { type: 'object' },
      } as never,
    });
    expect(created.response.status, JSON.stringify(created.error)).toBe(201);
    await admin.POST('/v1/platform/templates/{templateId}/publish', {
      params: { path: { templateId: (created.data as { id: string }).id } },
    });
    const listed = await designer().GET('/v1/board-templates');
    expect(listed.data?.boardTemplates).toEqual([
      {
        key: 'board.kitchen',
        name: 'Kitchen',
        room: 'Kitchen',
        items: [
          { productSlug: 'grey-floor-tile', sku: 'TILE-600-GRY', quantity: 12, spec: 'Floor' },
          { productSlug: 'no-such-tile', sku: null, quantity: null, spec: null },
        ],
      },
    ]);
    const made = await designer().POST('/v1/me/boards', {
      body: { name: 'Kitchen for Asha', templateKey: 'board.kitchen' },
    });
    expect(made.response.status, JSON.stringify(made.error)).toBe(201);
    expect(made.data!.board.items).toEqual([
      expect.objectContaining({ sku: 'TILE-600-GRY', quantity: 12, spec: 'Floor' }),
    ]);
    expect(made.data!.skipped).toEqual([
      { productSlug: 'no-such-tile', sku: null, reason: 'not_on_sale' },
    ]);
    const unknown = await designer().POST('/v1/me/boards', {
      body: { name: 'Garage', templateKey: 'board.garage' },
    });
    expect(unknown.error).toMatchObject({ error: { code: 'TEMPLATE_UNKNOWN' } });
  });
});

describe('another customer’s board (C1)', () => {
  it('is absent from every owner route', async () => {
    const { boardId, ids } = await board();
    await shared(boardId);
    const other = h.client('org-owner');
    expect((await designerView(boardId, other)).response.status).toBe(404);
    expect((await share(boardId, CLIENT_EMAIL, 'Bengaluru', other)).response.status).toBe(404);
    expect((await convert(boardId, other)).response.status).toBe(404);
    expect(
      (await other.POST('/v1/me/boards/{boardId}/share/revoke', onBoard(boardId))).response.status,
    ).toBe(404);
    expect((await updateItem(boardId, ids.tiles, { quantity: 2 }, other)).response.status).toBe(
      404,
    );
    expect(
      (await other.POST('/v1/me/boards/{boardId}/duplicate', { ...onBoard(boardId), body: {} }))
        .response.status,
    ).toBe(404);
  });
});
