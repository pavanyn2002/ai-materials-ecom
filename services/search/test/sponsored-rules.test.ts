// The auction (docs/design/sponsored-placement.md §4, A1, A4, A5): bids matched to the page's
// words or the product's category, the relevance floor, one slot per seller, never more than two,
// each at the next bid in rank order within the least bid in force and its own; and the click
// token in the design's format, which core-api checks under the shared key.
import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { coreApiAdBids } from '../src/sponsored';
import {
  candidateProducts,
  clearsFloor,
  keywordMatches,
  MAX_SPONSORED,
  MIN_BID_PAISE,
  queryWords,
  runAuction,
  secondPrice,
  signAdToken,
  type Found,
  type LiveBid,
} from '../src/sponsored-rules';

const KEY = Buffer.alloc(32, 9).toString('base64');
const PLYWOOD = 'cat_01M4T000000000000000000PLY';

let n = 0;
function bid(over: Partial<LiveBid> & Pick<LiveBid, 'sellerOrgId' | 'productIds'>): LiveBid {
  n += 1;
  return {
    bidId: `adb_${String(n).padStart(26, '0')}`,
    campaignId: `adc_${String(n).padStart(26, '0')}`,
    kind: 'keyword',
    target: 'marine plywood',
    bidPaise: 500n,
    ...over,
  };
}
const found = (entries: Record<string, number>, path = [PLYWOOD]): Map<string, Found> =>
  new Map(Object.entries(entries).map(([id, score]) => [id, { score, categoryPath: path }]));

describe('matching', () => {
  it('reads the page’s words as keywords are written', () => {
    const typed = '  BWP-Marine   PLYWOOD, 18mm ';
    expect(queryWords(typed)).toEqual(['bwp', 'marine', 'plywood', '18mm']);
    expect(queryWords(undefined)).toEqual([]);
    const words = new Set(queryWords('bwp marine plywood'));
    expect(keywordMatches('marine plywood', words)).toBe(true);
    expect(keywordMatches('marine', words)).toBe(true);
    expect(keywordMatches('marine tiles', words)).toBe(false);
    expect(keywordMatches('marine', new Set())).toBe(false);
  });

  it('names as candidates the products of matching keyword bids and of every category bid', () => {
    const bids = [
      bid({ sellerOrgId: 's1', productIds: ['p1'] }),
      bid({ sellerOrgId: 's2', productIds: ['p2'], target: 'tiles' }),
      bid({ sellerOrgId: 's3', productIds: ['p3'], kind: 'category', target: PLYWOOD }),
    ];
    expect(candidateProducts(bids, ['marine', 'plywood'])).toEqual(['p1', 'p3']);
    expect(candidateProducts(bids, [])).toEqual(['p3']);
    expect(candidateProducts(bids, ['marine', 'plywood'], new Set(['p1']))).toEqual(['p3']);
  });
});

describe('the auction (A4, A5)', () => {
  it('ranks by bid, one slot per seller, two at most, each at the next bid', () => {
    const bids = [
      bid({ sellerOrgId: 's1', productIds: ['p1'], bidPaise: 800n }),
      bid({ sellerOrgId: 's1', productIds: ['p5'], bidPaise: 1_000n, target: 'marine' }),
      bid({ sellerOrgId: 's2', productIds: ['p2'], bidPaise: 500n }),
      bid({ sellerOrgId: 's3', productIds: ['p3'], kind: 'category', target: PLYWOOD }),
    ];
    bids[3] = { ...bids[3]!, bidPaise: 300n };
    const winners = runAuction(bids, {
      words: ['marine', 'plywood'],
      found: found({ p1: 10, p2: 9, p3: 8, p5: 7 }),
      topScore: 10,
    });
    expect(winners.map((w) => [w.productId, w.pricePaise])).toEqual([
      ['p5', 500n],
      ['p2', 300n],
    ]);
  });

  it('charges a lone winner ₹2 and never more than its own bid', () => {
    const one = runAuction([bid({ sellerOrgId: 's1', productIds: ['p1'], bidPaise: 900n })], {
      words: ['marine', 'plywood'],
      found: found({ p1: 5 }),
      topScore: 5,
    });
    expect(one.map((w) => w.pricePaise)).toEqual([MIN_BID_PAISE]);
    expect(secondPrice(700n, 700n)).toBe(700n);
    expect(secondPrice(700n, 900n)).toBe(700n);
    expect(secondPrice(700n, undefined)).toBe(MIN_BID_PAISE);
    expect(secondPrice(700n, 100n)).toBe(MIN_BID_PAISE);
  });

  it('takes the least bid core-api says is in force, ₹2 when it says none', () => {
    const one = (minBidPaise?: bigint) =>
      runAuction([bid({ sellerOrgId: 's1', productIds: ['p1'], bidPaise: 900n })], {
        words: ['marine', 'plywood'],
        found: found({ p1: 5 }),
        topScore: 5,
        minBidPaise,
      }).map((w) => w.pricePaise);
    // A lowered floor: a lone winner pays ₹0.50, not ₹2.
    expect(one(50n)).toEqual([50n]);
    // A raised one: ₹5.
    expect(one(500n)).toEqual([500n]);
    expect(one()).toEqual([MIN_BID_PAISE]);
    // Never more than the winner's own bid, whatever the floor.
    expect(secondPrice(120n, undefined, 150n)).toBe(120n);
    expect(secondPrice(120n, 60n, 100n)).toBe(100n);
    expect(secondPrice(80n, 60n)).toBe(80n);
  });

  it('keeps out what the page does not find, what scores under half the best, and what is excluded', () => {
    const bids = [
      bid({ sellerOrgId: 's1', productIds: ['weak'], bidPaise: 5_000n }),
      bid({ sellerOrgId: 's2', productIds: ['gone'], bidPaise: 4_000n }),
      bid({ sellerOrgId: 's3', productIds: ['shown'], bidPaise: 3_000n }),
      bid({ sellerOrgId: 's4', productIds: ['ok'], bidPaise: 300n }),
      bid({ sellerOrgId: 's5', productIds: ['elsewhere'], kind: 'category', target: 'cat_other' }),
    ];
    const page = {
      words: ['marine', 'plywood'],
      found: found({ weak: 4.9, shown: 9, ok: 6, elsewhere: 9 }),
      topScore: 10,
      exclude: new Set(['shown']),
    };
    expect(runAuction(bids, page).map((w) => w.productId)).toEqual(['ok']);
    expect(clearsFloor(5, 10, true)).toBe(true);
    expect(clearsFloor(4.99, 10, true)).toBe(false);
    // A category page has no words: there is no floor.
    expect(clearsFloor(0, 10, false)).toBe(true);
  });

  it('never answers more than two, nor a seller or product twice, nor a price outside its bounds', () => {
    let seed = 11;
    const rand = (k: number) => {
      seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
      return seed % k;
    };
    for (let run = 0; run < 300; run += 1) {
      const bids = Array.from({ length: 1 + rand(12) }, () =>
        bid({
          sellerOrgId: `s${rand(4)}`,
          productIds: [`p${rand(6)}`, `p${rand(6)}`],
          kind: rand(3) === 0 ? 'category' : 'keyword',
          target: rand(3) === 0 ? PLYWOOD : rand(2) === 0 ? 'marine' : 'tiles',
          bidPaise: BigInt(200 + rand(5_000)),
        }),
      );
      const scores = Object.fromEntries(
        Array.from({ length: 6 }, (_, i) => [`p${i}`, rand(10)] as const),
      );
      const winners = runAuction(bids, {
        words: ['marine', 'plywood'],
        found: found(scores),
        topScore: 9,
      });
      expect(winners.length).toBeLessThanOrEqual(MAX_SPONSORED);
      expect(new Set(winners.map((w) => w.bid.sellerOrgId)).size).toBe(winners.length);
      expect(new Set(winners.map((w) => w.productId)).size).toBe(winners.length);
      for (const [k, w] of winners.entries()) {
        expect(w.pricePaise >= MIN_BID_PAISE && w.pricePaise <= w.bid.bidPaise).toBe(true);
        expect(w.bid.target === 'tiles').toBe(false);
        if (k > 0) expect(w.bid.bidPaise <= winners[k - 1]!.bid.bidPaise).toBe(true);
        expect(clearsFloor(w.score, 9, true)).toBe(true);
      }
    }
  });
});

describe('the click token (§4)', () => {
  it('is the payload’s JSON and its HMAC under the shared key, as core-api checks it', () => {
    const payload = {
      v: 1 as const,
      i: 'imp-0123456789abcdef',
      c: 'adc_01M4T0000000000000000000C1',
      b: 'adb_01M4T0000000000000000000B1',
      s: 'org_01M4T00000000000000000000B',
      p: 'prd_01M4T0000000000000000000P1',
      u: 'bwp-marine-plywood-18mm',
      k: '350',
      t: Date.parse('2026-10-25T06:00:00.000Z'),
      pl: 'search' as const,
    };
    const token = signAdToken(payload, KEY);
    const [body, mac] = token.split('.');
    expect(JSON.parse(Buffer.from(body!, 'base64url').toString())).toEqual(payload);
    const expected = createHmac('sha256', Buffer.from(KEY, 'base64')).update(body!).digest();
    expect(Buffer.from(mac!, 'base64url').equals(expected)).toBe(true);
  });
});

describe('core-api’s live bids', () => {
  const ULID = '0'.repeat(26);
  const answer = (data: object) =>
    coreApiAdBids({
      GET: async () => ({ data, response: { status: 200 } }),
    } as never);
  const row = {
    bidId: `adb_${ULID}`,
    campaignId: `adc_${ULID}`,
    sellerOrgId: `org_${ULID}`,
    productIds: ['prd_1'],
    kind: 'keyword',
    target: 'marine plywood',
    bidPaise: '50',
  };

  it('reads the least bid in force and bids under ₹1', async () => {
    expect(await answer({ bids: [row], minBidPaise: '50' })()).toEqual({
      bids: [{ ...row, bidPaise: 50n }],
      minBidPaise: 50n,
    });
  });

  it('reads an answer without the least bid (a core-api before it said one)', async () => {
    expect(await answer({ bids: [] })()).toEqual({ bids: [] });
  });
});
