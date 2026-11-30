// TD-04's pure rules (docs/design/purchasing.md §7, P5 to P9): a saved purchase's states, its lines
// from a cart or an earlier order, what changed between two revisions, how a line stands at the
// site now, which BOQ rows still go with a line, and who may check out a business's purchase.
import { describe, expect, it } from 'vitest';
import {
  changesBetween,
  linesOfCart,
  linesOfOrders,
  priceChangeOf,
  purchaseRefusal,
  rowProblemOf,
  SAVED_PURCHASE,
  sourceKey,
  standingOf,
  takeOf,
  type BoqRow,
  type BuyBox,
  type BuyBoxCandidate,
  type Ranked,
  type SavedLine,
} from '../src/modules/commerce';

const BOQ = 'boq_01M4T000000000000000000X01';
const OTHER_BOQ = 'boq_01M4T000000000000000000X02';
const ORG = 'org_01M4T00000000000000000000T';
const TILES = 'var_01M4T0000000000000000TILES';
const GROUT = 'var_01M4T0000000000000000GROUT';

const line = (variantId: string, quantity: number, extra: Partial<SavedLine> = {}): SavedLine => ({
  variantId,
  quantity,
  offerId: 'cpi_one',
  unitPaise: '100000',
  sources: [],
  ...extra,
});

function row(rowNo: number, variantId: string | null, cartQuantity: number | null): BoqRow {
  return {
    rowNo,
    item: `Item ${rowNo}`,
    size: null,
    quantity: cartQuantity === null ? null : String(cartQuantity),
    unit: 'boxes',
    room: null,
    match: {
      status: variantId ? 'matched' : 'unmatched',
      variantId,
      source: variantId ? 'sku' : null,
      confirmed: variantId !== null,
      candidates: [],
      ai: null,
    },
    cartQuantity,
    conversion: variantId ? 'as_given' : null,
  } as BoqRow;
}

const offer = (offerId: string, pricePaise: bigint): Ranked<BuyBoxCandidate> => ({
  offerId,
  sellerOrgId: `org_${offerId}`,
  pricePaise,
  minQuantity: 1,
  maxQuantity: null,
  stockTracked: false,
  available: 0,
  leadDays: 1,
  transitDays: 1,
  offerActive: true,
  locationActive: true,
  sellerEligible: true,
  variantSellable: true,
  rating: { average: null, count: 0 },
  deliveryDays: 2,
  ratingTenths: 40,
  landedPaise: pricePaise,
});

const box = (
  able: Ranked<BuyBoxCandidate>[],
  excluded: BuyBox['excluded'] = [],
): BuyBox<BuyBoxCandidate> => ({ winner: able[0] ?? null, others: able.slice(1), excluded });

describe('a saved purchase’s states (P7)', () => {
  it('goes from saved to handed, then taken or returned, and back to saved on a new revision', () => {
    expect(SAVED_PURCHASE.can('saved', 'handed')).toBe(true);
    expect(SAVED_PURCHASE.can('handed', 'taken')).toBe(true);
    expect(SAVED_PURCHASE.can('handed', 'returned')).toBe(true);
    expect(SAVED_PURCHASE.can('handed', 'saved')).toBe(true);
    expect(SAVED_PURCHASE.can('returned', 'saved')).toBe(true);
  });

  it('never takes what was not handed on, and ends at taken or withdrawn', () => {
    expect(SAVED_PURCHASE.can('saved', 'taken')).toBe(false);
    expect(SAVED_PURCHASE.can('returned', 'taken')).toBe(false);
    expect(SAVED_PURCHASE.can('saved', 'returned')).toBe(false);
    for (const to of ['saved', 'handed', 'returned', 'taken', 'withdrawn'] as const) {
      expect(SAVED_PURCHASE.can('taken', to)).toBe(false);
      expect(SAVED_PURCHASE.can('withdrawn', to)).toBe(false);
    }
  });
});

describe('a revision’s lines (P7, P8)', () => {
  it('keeps only the business’s own BOQ rows as a cart line’s sources', () => {
    const lines = linesOfCart(
      [
        {
          variantId: TILES,
          offerId: 'cpi_one',
          quantity: 25,
          sources: [
            { boqId: BOQ, rowNo: 1, quantity: 12 },
            { boqId: OTHER_BOQ, rowNo: 4, quantity: 8 },
          ],
        },
      ],
      new Set([BOQ]),
    );
    expect(lines).toEqual([
      {
        variantId: TILES,
        offerId: 'cpi_one',
        quantity: 25,
        sources: [{ boqId: BOQ, rowNo: 1, quantity: 12 }],
      },
    ]);
  });

  it('reads an order as one line per product, without samples, rows or prices', () => {
    const lines = linesOfOrders([
      { variantId: TILES, priceItemId: 'cpi_one', quantity: 10 },
      { variantId: GROUT, priceItemId: 'cpi_two', quantity: 5 },
      { variantId: TILES, priceItemId: 'cpi_three', quantity: 4 },
      { variantId: GROUT, priceItemId: 'cpi_two', quantity: 1, sample: true },
    ]);
    expect(lines).toEqual([
      { variantId: TILES, offerId: 'cpi_one', quantity: 14, sources: [] },
      { variantId: GROUT, offerId: 'cpi_two', quantity: 5, sources: [] },
    ]);
    expect(lines.every((l) => !('unitPaise' in l))).toBe(true);
  });

  it('says what changed between two revisions, and nothing for the first', () => {
    const before = [line(TILES, 12), line(GROUT, 5)];
    expect(changesBetween(null, before)).toEqual([]);
    expect(changesBetween(before, before)).toEqual([]);
    const after = [line(TILES, 20, { offerId: 'cpi_two' }), line('var_new', 3)];
    expect(changesBetween(before, after)).toEqual([
      { variantId: TILES, change: 'quantity', from: 12, to: 20 },
      { variantId: TILES, change: 'seller', from: 12, to: 20 },
      { variantId: 'var_new', change: 'added', from: null, to: 3 },
      { variantId: GROUT, change: 'removed', from: 5, to: null },
    ]);
  });
});

describe('a line at the site now (P8)', () => {
  it('says whether the price moved since it was saved', () => {
    expect(priceChangeOf('100000', 100_000n)).toBe('same');
    expect(priceChangeOf('100000', 110_000n)).toBe('up');
    expect(priceChangeOf('100000', 90_000n)).toBe('down');
    expect(priceChangeOf(null, 90_000n)).toBeNull();
    expect(priceChangeOf('100000', null)).toBeNull();
  });

  it('keeps the seller chosen while its offer can serve, at its price now', () => {
    const standing = standingOf(
      line(TILES, 12, { offerId: 'cpi_two' }),
      box([offer('cpi_one', 90_000n), offer('cpi_two', 110_000n)]),
    );
    expect(standing).toMatchObject({ sellerChanged: false, problem: null, priceChange: 'up' });
    expect(standing.offer?.offerId).toBe('cpi_two');
  });

  it('takes the winner, and says so, when the seller chosen cannot serve the site', () => {
    const gone = { ...offer('cpi_two', 110_000n), transitDays: null };
    const standing = standingOf(
      line(TILES, 12, { offerId: 'cpi_two' }),
      box([offer('cpi_one', 100_000n)], [{ offer: gone, reasons: ['not_serviceable'] }]),
    );
    expect(standing).toMatchObject({ sellerChanged: true, problem: null, priceChange: 'same' });
    expect(standing.offer?.offerId).toBe('cpi_one');
  });

  it('explains a line no offer can serve: the chosen seller’s reason, else that none sells it', () => {
    const far = { ...offer('cpi_one', 100_000n), transitDays: null };
    const out = { ...offer('cpi_two', 100_000n), stockTracked: true };
    const refused = standingOf(
      line(TILES, 12, { offerId: 'cpi_one' }),
      box(
        [],
        [
          { offer: out, reasons: ['out_of_stock'] },
          { offer: far, reasons: ['not_serviceable'] },
        ],
      ),
    );
    expect(refused).toEqual({
      offer: null,
      sellerChanged: false,
      problem: 'not_serviceable',
      priceChange: null,
    });
    expect(standingOf(line(TILES, 12), box([])).problem).toBe('not_offered');
  });
});

describe('the BOQ rows a line carries (P9)', () => {
  const source = { boqId: BOQ, rowNo: 1, quantity: 12 };
  const mayHold = new Set(['usr_preparer', 'usr_taker']);
  const now = (extra: Partial<Parameters<typeof rowProblemOf>[2]> = {}) => ({
    row: row(1, TILES, 12),
    progress: undefined,
    heldBy: null,
    ...extra,
  });

  it('lets a row come that is as it was saved, free or on the preparer’s or taker’s cart', () => {
    expect(rowProblemOf(source, TILES, now(), mayHold)).toBeNull();
    expect(
      rowProblemOf(source, TILES, now({ heldBy: 'usr_preparer', progress: 'in_cart' }), mayHold),
    ).toBeNull();
  });

  it('names why a row cannot come', () => {
    expect(rowProblemOf(source, TILES, now({ row: undefined }), mayHold)).toBe('boq_gone');
    expect(rowProblemOf(source, TILES, now({ row: row(1, GROUT, 12) }), mayHold)).toBe(
      'row_changed',
    );
    expect(rowProblemOf(source, TILES, now({ row: row(1, TILES, 14) }), mayHold)).toBe(
      'row_changed',
    );
    expect(rowProblemOf(source, TILES, now({ row: row(1, null, null) }), mayHold)).toBe(
      'row_changed',
    );
    expect(rowProblemOf(source, TILES, now({ progress: 'ordered' }), mayHold)).toBe('ordered');
    expect(rowProblemOf(source, TILES, now({ progress: 'in_rfq' }), mayHold)).toBe('in_rfq');
    expect(
      rowProblemOf(source, TILES, now({ heldBy: 'usr_third', progress: 'in_cart' }), mayHold),
    ).toBe('in_other_cart');
  });

  it('leaves a row on the cart whose checkout waits for payment, the preparer’s too', () => {
    const paying = now({ heldBy: 'usr_preparer', progress: 'in_cart', paying: true });
    expect(rowProblemOf(source, TILES, paying, mayHold)).toBe('in_other_cart');
  });

  it('takes a line’s units less the rows that cannot come, keeping the preparer’s own units', () => {
    const saved = line(TILES, 25, {
      sources: [source, { boqId: BOQ, rowNo: 2, quantity: 8 }],
    });
    expect(takeOf(saved, new Map())).toEqual({ quantity: 25, rows: saved.sources, left: [] });
    const problems = new Map([[sourceKey({ boqId: BOQ, rowNo: 2 }), 'ordered' as const]]);
    expect(takeOf(saved, problems)).toEqual({
      quantity: 17,
      rows: [source],
      left: [{ boqId: BOQ, rowNo: 2, code: 'ordered' }],
    });
    const onlyRows = line(TILES, 12, { sources: [source] });
    expect(takeOf(onlyRows, new Map([[sourceKey(source), 'in_rfq' as const]])).quantity).toBe(0);
  });
});

describe('who checks out a business’s purchase (P5, P6)', () => {
  const none = { boqOrgIds: [], buyerOrgId: null, forSite: false, placeOrgIds: [] };

  it('leaves a person’s own cart alone, for themselves or a business they belong to', () => {
    expect(purchaseRefusal(none)).toBeNull();
    expect(purchaseRefusal({ ...none, buyerOrgId: ORG })).toBeNull();
  });

  it('wants the business as the buyer of what carries its BOQ rows or its site', () => {
    expect(purchaseRefusal({ ...none, boqOrgIds: [ORG] })).toBe('buyer_org_required');
    expect(purchaseRefusal({ ...none, forSite: true })).toBe('buyer_org_required');
    expect(
      purchaseRefusal({
        ...none,
        boqOrgIds: [ORG, 'org_other'],
        buyerOrgId: ORG,
        placeOrgIds: [ORG],
      }),
    ).toBe('buyer_org_required');
  });

  it('wants a member who places the business’s purchases', () => {
    const forFirm = { ...none, boqOrgIds: [ORG], buyerOrgId: ORG };
    expect(purchaseRefusal(forFirm)).toBe('place_not_allowed');
    expect(purchaseRefusal({ ...forFirm, placeOrgIds: ['org_other'] })).toBe('place_not_allowed');
    expect(purchaseRefusal({ ...forFirm, placeOrgIds: [ORG] })).toBeNull();
    expect(
      purchaseRefusal({ ...none, forSite: true, buyerOrgId: ORG, placeOrgIds: [ORG] }),
    ).toBeNull();
  });
});
