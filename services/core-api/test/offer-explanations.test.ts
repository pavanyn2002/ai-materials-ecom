// A note on an RFQ's comparison (docs/design/grounded-assistance.md §3.2, A1 to A10; plan
// TD-20): written from the comparison's own dated bids, suppliers named by letter to the model
// and by name in the citations; rejected when it does not hold to its facts; nothing written;
// its own switch; another buyer kept out.
import { randomUUID } from 'node:crypto';
import { newId } from '@platform/kernel';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { commerceRfqBids } from './schema';
import { configValues } from '../src/modules/settings';
import { SELLER, SITE } from './commerce-fixtures';
import { startHarness, type Harness } from './harness';
import { marketplaceFixtures, SELLER_TWO } from './marketplace-fixtures';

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
});

const VALID_UNTIL = '2026-10-20T00:00:00.000Z';
const DELIVERY_BY = '2026-10-25';
const ROWS = [
  { item: 'Grey floor tile TILE-600-GRY', quantity: '20', unit: 'boxes', room: 'Hall' },
  { item: 'Tile adhesive ADH-20', quantity: '10', unit: 'bags', room: 'Hall' },
];
const buyer = () => m.customer();
const path = (id: string) => ({ params: { path: { id } } });
const note = (rfqId: string, who = buyer()) =>
  who.POST('/v1/rfqs/{id}/comparison/note', path(rfqId));

const bid = (
  who: 'one' | 'two',
  rfqId: string,
  lines: { lineNo: number; offerId: string; unitPricePaise: string }[],
) =>
  h
    .client(who === 'one' ? 'seller-owner' : 'seller-two-owner')
    .PUT('/v1/orgs/{orgId}/rfqs/{id}/bid', {
      params: { path: { orgId: who === 'one' ? SELLER : SELLER_TWO, id: rfqId } },
      body: {
        validUntil: VALID_UNTIL,
        lines: lines.map((l) => ({ ...l, deliveryBy: DELIVERY_BY })),
      },
    });

/** The market, the buyer's BOQ and its RFQ; the first seller bids for tiles, the second for both. */
async function asked({ bids = true } = {}) {
  const set = await m.market();
  const tilesTwo = await m.offer(SELLER_TWO, set.tiles, set.blr2, {
    pricePaise: '95000',
    stock: 500,
  });
  const boq = await buyer().POST('/v1/boqs', {
    params: { header: { 'idempotency-key': randomUUID() } },
    body: { name: 'Villa C', rows: ROWS } as never,
  });
  expect(boq.response.status, JSON.stringify(boq.error)).toBe(201);
  const rfq = await buyer().POST('/v1/boqs/{id}/rfq', {
    params: { path: { id: boq.data!.id }, header: { 'idempotency-key': randomUUID() } },
    body: { addressId: SITE, wantedBy: '2026-11-10' },
  });
  expect(rfq.response.status, JSON.stringify(rfq.error)).toBe(201);
  const rfqId = rfq.data!.rfq.id;
  if (bids) {
    const one = await bid('one', rfqId, [
      { lineNo: 1, offerId: set.tileOffer, unitPricePaise: '90000' },
    ]);
    expect(one.response.status, JSON.stringify(one.error)).toBe(200);
    const two = await bid('two', rfqId, [
      { lineNo: 1, offerId: tilesTwo, unitPricePaise: '88000' },
      { lineNo: 2, offerId: set.adhesiveOffer, unitPricePaise: '38000' },
    ]);
    expect(two.response.status, JSON.stringify(two.error)).toBe(200);
  }
  return { rfqId };
}

type Answer = {
  draft: {
    points: {
      text: string;
      cites: {
        key: string;
        text: string;
        source: { kind: string; id: string | null; label: string; at: string | null };
      }[];
    }[];
  };
  meta: { purpose: string; callId: string };
};

describe('a note on a comparison (§3.2)', () => {
  it('cites dated bids, names suppliers by letter to the model, and writes nothing', async () => {
    const { rfqId } = await asked();
    const bidsBefore = await h.service.db.select().from(commerceRfqBids);
    const res = await note(rfqId);
    expect(res.response.status, JSON.stringify(res.error)).toBe(200);
    const answer = res.data as Answer;
    expect(answer.meta.purpose).toBe('offer_explanation');
    const cites = answer.draft.points.flatMap((p) => p.cites);
    const bids = cites.filter((c) => c.source.kind === 'rfq_bid');
    expect(bids.length).toBeGreaterThan(0);
    for (const c of bids) {
      expect(c.source.id).toMatch(/^rfb_/);
      expect(c.source.at).not.toBeNull();
      expect(c.text).toMatch(/Supplier [AB] \(bid version \d+, last changed \d{4}-\d{2}-\d{2}\)/);
    }
    // A1: the model reads letters and figures; no seller's id or bid's id.
    const sent = JSON.stringify(h.ai.requests.at(-1)!.parts);
    expect(sent).toContain('Supplier A');
    expect(sent).toContain('₹900 per');
    expect(sent).toContain('Line 2 was not answered by Supplier A.');
    expect(sent).toContain('Freight is not in these figures');
    expect(sent).not.toContain(SELLER);
    expect(sent).not.toContain(SELLER_TWO);
    expect(sent).not.toContain(bids[0]!.source.id!);
    // A6: the bids are as they were.
    expect(await h.service.db.select().from(commerceRfqBids)).toEqual(bidsBefore);
  });

  it('is rejected when the model picks a bid, and the comparison stands', async () => {
    const { rfqId } = await asked();
    h.ai.answer({ points: [{ text: 'We recommend Supplier B for line 1.', cites: ['f2'] }] });
    expect((await note(rfqId)).data).toEqual({ draft: null, reason: 'ungrounded' });
    h.ai.answer({
      points: [{ text: 'Supplier B is ₹2000 cheaper on line 1.', cites: ['f2', 'f3'] }],
    });
    expect((await note(rfqId)).data).toEqual({ draft: null, reason: 'ungrounded' });
    const plain = await buyer().GET('/v1/rfqs/{id}/comparison', path(rfqId));
    expect(plain.data!.lines[0]!.options).toHaveLength(2);
  });

  it('has nothing to explain without a bid, and no note when switched off or for another buyer', async () => {
    const { rfqId } = await asked({ bids: false });
    expect((await note(rfqId)).data).toEqual({ draft: null, reason: 'nothing_to_explain' });
    expect(h.ai.requests).toHaveLength(0);
    expect((await note(rfqId, h.client('org-owner'))).response.status).toBe(404);
    h.clock.advance(1_000);
    const now = h.clock.now();
    await h.service.db.insert(configValues).values({
      id: newId('cfv'),
      key: 'commerce.assist.offer_explanations',
      scope: 'default',
      value: false,
      validFrom: now,
      status: 'active',
      approval: 'one',
      createdBy: 'system',
      createdAt: now,
      activatedBy: 'system',
      activatedAt: now,
    });
    await h.deps.settings.reload();
    expect((await note(rfqId)).data).toEqual({ draft: null, reason: 'disabled' });
  });
});
