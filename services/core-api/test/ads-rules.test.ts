// Sponsored placement's rules (docs/design/sponsored-placement.md): keywords in their normal form,
// the click token's format and its refusals, bot agents, the campaign's moves and freeze, and
// property tests of the money: a month's statement is its counted clicks' prices with 18% GST
// (A8), and a day's charges never pass its budget in any order (A7).
import { createHmac } from 'node:crypto';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  AD_CAMPAIGN,
  adGstPaise,
  BID_FLOOR_PAISE,
  chargeOf,
  DEFAULT_CAMPAIGN_LIMITS,
  fitsBudget,
  frozenChanges,
  isBotAgent,
  isStale,
  istDay,
  istMonth,
  lastDueMonth,
  MIN_BID_PAISE,
  networkOf,
  normalKeyword,
  previousMonth,
  rupees,
  servesOn,
  shopperKey,
  signAdToken,
  statementOf,
  termProblems,
  verifyAdToken,
  visitorOf,
  type AdTokenPayload,
  type CampaignTerms,
} from '../src/modules/ads';

const KEY = Buffer.alloc(32, 9).toString('base64');
const AT = new Date('2026-10-25T06:00:00.000Z');
const PAYLOAD: AdTokenPayload = {
  v: 1,
  i: 'imp-0123456789abcdef',
  c: 'adc_01M4T0000000000000000000C1',
  b: 'adb_01M4T0000000000000000000B1',
  s: 'org_01M4T00000000000000000000B',
  p: 'prd_01M4T0000000000000000000P1',
  u: 'bwp-marine-plywood-18mm',
  k: '350',
  t: AT.getTime(),
  pl: 'search',
};

const TERMS: CampaignTerms = {
  name: 'Plywood week',
  offerIds: ['cpi_01M4T0000000000000000000O1'],
  dailyBudgetPaise: 50_000n,
  startsOn: '2026-10-25',
  endsOn: null,
  keywords: [{ keyword: 'Marine Plywood', bidPaise: 500n }],
  categories: [{ categoryId: 'cat_01M4T0000000000000000000K1', bidPaise: 300n }],
};

/** The token as the design writes it (§4), built here without the module's signer. */
function byHand(payload: object, key = KEY): string {
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const mac = createHmac('sha256', Buffer.from(key, 'base64')).update(body).digest('base64url');
  return `${body}.${mac}`;
}

describe('keywords', () => {
  it('are lower-case words joined by one space, 2 to 40 characters', () => {
    expect(normalKeyword('  Marine   PLYWOOD, 18mm! ')).toBe('marine plywood 18mm');
    expect(normalKeyword('BWP-ply')).toBe('bwp ply');
    expect(normalKeyword('ｐｌｙ')).toBe('ply');
    expect(normalKeyword('a')).toBeNull();
    expect(normalKeyword('***')).toBeNull();
    expect(normalKeyword('x'.repeat(41))).toBeNull();
  });
});

describe('the click token (§4)', () => {
  it('signs and checks the design’s format, under the shared key only', () => {
    const token = signAdToken(PAYLOAD, KEY);
    expect(token).toBe(byHand(PAYLOAD));
    expect(verifyAdToken(token, KEY)).toEqual(PAYLOAD);
    expect(verifyAdToken(byHand(PAYLOAD), KEY)).toEqual(PAYLOAD);
    expect(verifyAdToken(token, Buffer.alloc(32, 1).toString('base64'))).toBeNull();
  });

  it('refuses an edited payload, a lower price, malformed fields and junk', () => {
    const token = signAdToken(PAYLOAD, KEY);
    const [, mac] = token.split('.');
    const cheaper = Buffer.from(JSON.stringify({ ...PAYLOAD, k: '200' })).toString('base64url');
    expect(verifyAdToken(`${cheaper}.${mac}`, KEY)).toBeNull();
    expect(verifyAdToken(byHand({ ...PAYLOAD, k: '199' }), KEY)).toBeNull();
    expect(verifyAdToken(byHand({ ...PAYLOAD, k: '0' }), KEY)).toBeNull();
    expect(verifyAdToken(byHand({ ...PAYLOAD, v: 2 }), KEY)).toBeNull();
    expect(verifyAdToken(byHand({ ...PAYLOAD, c: 'prm_x' }), KEY)).toBeNull();
    expect(verifyAdToken(byHand({ ...PAYLOAD, pl: 'home' }), KEY)).toBeNull();
    expect(verifyAdToken(byHand({ ...PAYLOAD, u: '../admin' }), KEY)).toBeNull();
    expect(verifyAdToken('not-a-token', KEY)).toBeNull();
    expect(verifyAdToken('a.b.c', KEY)).toBeNull();
    expect(verifyAdToken(`${'x'.repeat(900)}.y`, KEY)).toBeNull();
    const notJson = Buffer.from('{oops').toString('base64url');
    const mac2 = createHmac('sha256', Buffer.from(KEY, 'base64')).update(notJson).digest();
    expect(verifyAdToken(`${notJson}.${mac2.toString('base64url')}`, KEY)).toBeNull();
  });

  it('takes a price down to the floor it is given, never zero (adaptability.md §7)', () => {
    const cheap = byHand({ ...PAYLOAD, k: '150' });
    expect(verifyAdToken(cheap, KEY)).toBeNull();
    expect(verifyAdToken(cheap, KEY, BID_FLOOR_PAISE)).toMatchObject({ k: '150' });
    expect(verifyAdToken(byHand({ ...PAYLOAD, k: '0' }), KEY, BID_FLOOR_PAISE)).toBeNull();
  });

  it('is stale after 30 minutes or when issued more than a minute ahead (A6)', () => {
    expect(isStale(PAYLOAD, new Date(AT.getTime() + 29 * 60_000))).toBe(false);
    expect(isStale(PAYLOAD, new Date(AT.getTime() + 31 * 60_000))).toBe(true);
    expect(isStale(PAYLOAD, new Date(AT.getTime() - 30_000))).toBe(false);
    expect(isStale(PAYLOAD, new Date(AT.getTime() - 2 * 60_000))).toBe(true);
  });
});

describe('shoppers (A6)', () => {
  it('tells crawlers, scripts and empty agents from browsers', () => {
    const browser =
      'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Mobile';
    expect(isBotAgent(browser)).toBe(false);
    for (const agent of [
      null,
      '',
      'x',
      'Googlebot/2.1 (+http://www.google.com/bot.html)',
      'curl/8.4.0',
      'python-requests/2.32',
      'Mozilla/5.0 (X11; Linux x86_64) HeadlessChrome/130.0',
      'facebookexternalhit/1.1',
      'WhatsApp/2.23.20.0',
    ]) {
      expect(isBotAgent(agent), String(agent)).toBe(true);
    }
  });

  it('are keyed by a hash that never shows the address, the same for the same parts', () => {
    const parts = (day: string) => ['visit', '203.0.113.9|Mozilla', 'adc_1', 'prd_1', day];
    const a = shopperKey(KEY, parts('2026-10-25'));
    expect(a).toBe(shopperKey(KEY, parts('2026-10-25')));
    expect(a).not.toContain('203.0.113.9');
    expect(a).not.toBe(shopperKey(KEY, parts('2026-10-26')));
  });
});

describe('the shopper’s address (A6)', () => {
  it('is the address alone, an IPv6 one by its /64, whatever the agent', () => {
    expect(visitorOf('203.0.113.9')).toBe('203.0.113.9');
    expect(visitorOf('::ffff:203.0.113.9')).toBe('203.0.113.9');
    expect(visitorOf('2001:db8:1:2:aaaa:bbbb:cccc:dddd')).toBe('2001:db8:1:2::/64');
    expect(visitorOf('2001:DB8:1:2::1')).toBe('2001:db8:1:2::/64');
    expect(visitorOf('2001:db8::1')).toBe('2001:db8:0:0::/64');
    expect(visitorOf('::1')).toBe('0:0:0:0::/64');
    expect(visitorOf('64:ff9b::192.0.2.1')).toBe('64:ff9b:0:0::/64');
    expect(visitorOf('not an address')).toBe('not an address');
  });

  it('has a network: an IPv4 one’s /24, an IPv6 one’s /48 (D-R3-05-19)', () => {
    expect(networkOf('203.0.113.9')).toBe('203.0.113.0/24');
    expect(networkOf('203.0.113.250')).toBe('203.0.113.0/24');
    expect(networkOf('::ffff:203.0.113.9')).toBe('203.0.113.0/24');
    expect(networkOf('203.0.114.9')).toBe('203.0.114.0/24');
    expect(networkOf('2001:db8:1:2:aaaa:bbbb:cccc:dddd')).toBe('2001:db8:1::/48');
    expect(networkOf('2001:DB8:1:ffff::1')).toBe('2001:db8:1::/48');
    expect(networkOf('2001:db8::1')).toBe('2001:db8:0::/48');
    expect(networkOf('2001:db8:2::1')).not.toBe(networkOf('2001:db8:1::1'));
    expect(networkOf('not an address')).toBe('not an address');
  });
});

describe('IST days and months', () => {
  it('turn at midnight India time', () => {
    expect(istDay(new Date('2026-10-31T18:29:59.000Z'))).toBe('2026-10-31');
    expect(istDay(new Date('2026-10-31T18:30:00.000Z'))).toBe('2026-11-01');
    expect(istMonth(new Date('2026-10-31T18:30:00.000Z'))).toBe('2026-11');
    expect(previousMonth('2026-01')).toBe('2025-12');
    expect(previousMonth('2026-11')).toBe('2026-10');
  });

  it('make a month’s statement due from the 4th IST day of the next', () => {
    expect(lastDueMonth(new Date('2026-11-03T18:29:59.000Z'))).toBe('2026-09');
    expect(lastDueMonth(new Date('2026-11-03T18:30:00.000Z'))).toBe('2026-10');
    expect(lastDueMonth(new Date('2026-11-30T12:00:00.000Z'))).toBe('2026-10');
    expect(lastDueMonth(new Date('2027-01-02T00:00:00.000Z'))).toBe('2026-11');
    expect(lastDueMonth(new Date('2027-01-04T00:00:00.000Z'))).toBe('2026-12');
  });
});

describe('the campaign (§3, A3)', () => {
  it('moves only as the machine allows', () => {
    expect(AD_CAMPAIGN.can('draft', 'review')).toBe(true);
    expect(AD_CAMPAIGN.can('draft', 'active')).toBe(false);
    expect(AD_CAMPAIGN.can('review', 'active')).toBe(true);
    expect(AD_CAMPAIGN.can('suspended', 'active')).toBe(false);
    expect(AD_CAMPAIGN.can('suspended', 'paused')).toBe(true);
    expect(AD_CAMPAIGN.can('ended', 'draft')).toBe(false);
  });

  it('takes bids of ₹2 to ₹1,000 and a budget of at least the highest bid', () => {
    expect(termProblems(TERMS)).toEqual([]);
    const low = { ...TERMS, keywords: [{ keyword: 'ply', bidPaise: MIN_BID_PAISE - 1n }] };
    expect(termProblems(low).join()).toContain('₹2');
    const thin = { ...TERMS, dailyBudgetPaise: 400n };
    expect(termProblems(thin).join()).toContain('at least the highest bid');
    expect(termProblems({ ...TERMS, keywords: [], categories: [] }).join()).toContain('bid on');
    expect(termProblems({ ...TERMS, offerIds: [] }).join()).toContain('offerIds');
    const again = { keyword: 'marine  plywood', bidPaise: 300n };
    const twice = { ...TERMS, keywords: [...TERMS.keywords, again] };
    expect(termProblems(twice).join()).toContain('twice');
    expect(termProblems({ ...TERMS, endsOn: '2026-10-24' }).join()).toContain('endsOn');
    expect(termProblems({ ...TERMS, startsOn: '2026-02-30' }).join()).toContain('startsOn');
  });

  it('checks bids, budgets and offers under the limits in force (adaptability.md §7)', () => {
    expect(rupees(200n)).toBe('₹2');
    expect(rupees(10_000_000n)).toBe('₹1,00,000');
    expect(rupees(150n)).toBe('₹1.5');
    const wider = {
      minBidPaise: 100n,
      minDailyBudgetPaise: 100n,
      maxDailyBudgetPaise: 50_000_000n,
      maxOffers: 50,
    };
    const cheap = { ...TERMS, keywords: [{ keyword: 'ply', bidPaise: 150n }] };
    expect(termProblems(cheap).join()).toContain('₹2 to ₹1,000');
    expect(termProblems(cheap, wider)).toEqual([]);
    const big = { ...TERMS, dailyBudgetPaise: 20_000_000n };
    expect(termProblems(big).join()).toContain('at most ₹1,00,000 a day');
    expect(termProblems(big, wider)).toEqual([]);
    const many = { ...TERMS, offerIds: Array.from({ length: 30 }, (_, i) => `cpi_${i}`) };
    expect(termProblems(many).join()).toContain('1 to 20 of your offers');
    expect(termProblems(many, wider)).toEqual([]);
    const floor = { ...DEFAULT_CAMPAIGN_LIMITS, minDailyBudgetPaise: 100_000n };
    expect(termProblems(TERMS, floor).join()).toContain('at least ₹1,000 a day');
  });

  it('keeps an approved campaign’s targets and lets its money and end change (D-R3-05-4)', () => {
    const richer = { ...TERMS, dailyBudgetPaise: 90_000n, endsOn: '2026-11-30' };
    expect(frozenChanges('active', TERMS, richer)).toEqual([]);
    const morePly = { ...TERMS, keywords: [{ keyword: 'marine plywood', bidPaise: 900n }] };
    expect(frozenChanges('active', TERMS, morePly)).toEqual([]);
    const retarget = { ...TERMS, keywords: [{ keyword: 'tiles', bidPaise: 500n }] };
    expect(frozenChanges('active', TERMS, retarget)).toEqual(['keywords']);
    const other = { ...TERMS, offerIds: ['cpi_01M4T0000000000000000000O2'] };
    expect(frozenChanges('paused', TERMS, other)).toEqual(['offerIds']);
    expect(frozenChanges('draft', TERMS, other)).toEqual([]);
  });

  it('serves only while active, between its first and last day', () => {
    const live = { status: 'active' as const, startsOn: '2026-10-25', endsOn: '2026-10-31' };
    expect(servesOn(live, '2026-10-25')).toBe(true);
    expect(servesOn(live, '2026-10-31')).toBe(true);
    expect(servesOn(live, '2026-11-01')).toBe(false);
    expect(servesOn(live, '2026-10-24')).toBe(false);
    expect(servesOn({ ...live, status: 'paused' }, '2026-10-26')).toBe(false);
    expect(servesOn({ ...live, endsOn: null }, '2027-01-01')).toBe(true);
  });
});

describe('money (A7, A8)', () => {
  const price = fc.bigInt({ min: MIN_BID_PAISE, max: 100_000n });

  it('charges the auction’s price, never more than the bid stands at now', () => {
    fc.assert(
      fc.property(price, price, (auction, bid) => {
        const charged = chargeOf(auction, bid);
        expect(charged <= auction && charged <= bid).toBe(true);
        expect(charged === auction || charged === bid).toBe(true);
      }),
    );
  });

  it('never passes the day’s budget, whatever the clicks and their order', () => {
    fc.assert(
      fc.property(
        fc.bigInt({ min: MIN_BID_PAISE, max: 1_000_000n }),
        fc.array(price, { maxLength: 200 }),
        (budgetPaise, clicks) => {
          let spentPaise = 0n;
          const counted: bigint[] = [];
          for (const click of clicks) {
            if (!fitsBudget({ spentPaise, budgetPaise }, click)) continue;
            spentPaise += click;
            counted.push(click);
          }
          expect(spentPaise <= budgetPaise).toBe(true);
          expect(counted.reduce((a, b) => a + b, 0n)).toBe(spentPaise);
        },
      ),
    );
  });

  it('makes a statement of the counted clicks’ prices with 18% GST, per campaign', () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            campaignId: fc.constantFrom('adc_a', 'adc_b', 'adc_c'),
            pricePaise: price,
          }),
          { minLength: 1, maxLength: 300 },
        ),
        (clicks) => {
          const named = clicks.map((c) => ({ ...c, campaignName: `Campaign ${c.campaignId}` }));
          const statement = statementOf(named);
          const taxable = clicks.reduce((sum, c) => sum + c.pricePaise, 0n);
          expect(statement.clicks).toBe(clicks.length);
          expect(statement.taxablePaise).toBe(taxable);
          expect(statement.gstPaise).toBe((taxable * 18n + 50n) / 100n);
          expect(statement.totalPaise).toBe(taxable + statement.gstPaise);
          expect(statement.lines.reduce((sum, l) => sum + l.taxablePaise, 0n)).toBe(taxable);
          expect(statement.lines.reduce((sum, l) => sum + l.clicks, 0)).toBe(clicks.length);
          for (const line of statement.lines) {
            const own = clicks.filter((c) => c.campaignId === line.campaignId);
            expect(line.clicks).toBe(own.length);
            expect(line.taxablePaise).toBe(own.reduce((sum, c) => sum + c.pricePaise, 0n));
          }
        },
      ),
    );
  });

  it('rounds GST half up to the paisa', () => {
    expect(adGstPaise(250n)).toBe(45n);
    expect(adGstPaise(3n)).toBe(1n);
    expect(adGstPaise(2n)).toBe(0n);
    expect(adGstPaise(100_000n)).toBe(18_000n);
  });
});
