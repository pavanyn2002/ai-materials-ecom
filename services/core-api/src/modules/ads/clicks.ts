// A shopper's click on a sponsored result (docs/design/sponsored-placement.md §5, A6, A7): the
// token Search signed is checked, the click is filtered and de-duplicated under the campaign's day
// row lock, and charged only by a conditional update that keeps the day within its budget. Every
// impression's first click is logged with its outcome (a replay writes nothing); only `counted`
// ones are charged. One shopper's clicks run one at a time, so the day's cap holds across ads; a
// campaign's clicks from one network are capped a day under its day row's lock (D-R3-05-19). A
// click Ops voided (D-R3-05-21) still holds its visit and its place under both caps, so a void
// gives the day's budget back without letting the same visits, shopper or network be charged again.
import { AppError, newId, type Clock } from '@platform/kernel';
import type { Db, Tx } from '@platform/outbox';
import { and, eq, or, sql } from 'drizzle-orm';
import {
  BID_FLOOR_PAISE,
  chargeOf,
  isBotAgent,
  isStale,
  istDay,
  MAX_NETWORK_CLICKS_A_DAY,
  MAX_SHOPPER_CLICKS_A_DAY,
  networkOf,
  servesOn,
  shopperKey,
  verifyAdToken,
  visitorOf,
  type ClickOutcome,
} from './rules';
import { adsBids, adsCampaignDays, adsCampaigns, adsClicks } from './schema';

export interface ClickInput {
  /** The token of the sponsored result, as Search issued it. */
  token: string;
  /**
   * The shopper's address as the services believe it (`request.ip`: the rightmost hop of the
   * storefront's X-Forwarded-For that is not ours, R1-52), never one the client names; hashed,
   * never kept.
   */
  address: string;
  /** The shopper's agent: a crawler's is never charged. */
  userAgent: string | null;
  /** Whether the shopper's browser navigated to the click from our pages (§5); else unpaid. */
  navigated: boolean;
}

export interface ClickResult {
  /** The click's row; null for a replay of an impression already logged, which writes none. */
  clickId: string | null;
  outcome: ClickOutcome;
  /** What the click cost the seller: its price when counted, else 0. */
  chargedPaise: bigint;
}

const isUniqueViolation = (error: unknown): boolean =>
  ((error as { cause?: { code?: string } }).cause ?? (error as { code?: string })).code === '23505';

/** A replay of an impression already logged: not charged, and no second row (A6). */
const REPLAY: ClickResult = { clickId: null, outcome: 'duplicate', chargedPaise: 0n };

/**
 * A click that was charged: `counted`, or `void` (charged, then voided with its day). Literal
 * values, so the planner proves `ads_clicks_network_idx`'s predicate from it.
 */
const wasCharged = sql`${adsClicks.outcome} in ('counted', 'void')`;

export const adsUnavailable = () =>
  new AppError('ADS_UNAVAILABLE', 503, 'Sponsored placement is not switched on.');

export function createClicks(deps: { db: Db; clock: Clock; clickKey: string | undefined }) {
  const { db, clock } = deps;

  return {
    async record(input: ClickInput): Promise<ClickResult> {
      const key = deps.clickKey;
      if (!key) throw adsUnavailable();
      // Search signed the auction's price: any price the database takes (above zero) is honoured,
      // so a click priced under a least bid that changed since its impression is still charged.
      const token = verifyAdToken(input.token, key, BID_FLOOR_PAISE);
      if (!token) {
        throw new AppError('AD_TOKEN_INVALID', 422, 'This is not a click on an ad we showed.');
      }
      const now = clock.now();
      const day = istDay(now);
      const shopper = visitorOf(input.address);
      const visitKey = shopperKey(key, ['visit', shopper, token.c, token.p, day]);
      const base = {
        id: newId('adk'),
        impressionId: token.i,
        campaignId: token.c,
        bidId: token.b,
        sellerOrgId: token.s,
        productId: token.p,
        placement: token.pl,
        day,
        auctionPaise: BigInt(token.k),
        visitKey,
        visitorDayKey: shopperKey(key, ['visitor', shopper, day]),
        networkKey: shopperKey(key, ['network', networkOf(input.address), day]),
        impressionAt: new Date(token.t),
        clickedAt: now,
      };

      const decide = async (tx: Tx): Promise<ClickResult> => {
        const write = async (outcome: ClickOutcome, chargedPaise = 0n): Promise<ClickResult> => {
          await tx.insert(adsClicks).values({ ...base, outcome, pricePaise: chargedPaise });
          return { clickId: base.id, outcome, chargedPaise };
        };
        if (isStale(token, now)) return write('stale');
        // A page elsewhere that loads the click (an image, a frame, a script) is no shopper's.
        if (!input.navigated || isBotAgent(input.userAgent)) return write('bot');
        const [campaign] = await tx.select().from(adsCampaigns).where(eq(adsCampaigns.id, token.c));
        const [bid] = await tx
          .select()
          .from(adsBids)
          .where(and(eq(adsBids.id, token.b), eq(adsBids.campaignId, token.c)));
        if (
          !campaign ||
          !bid ||
          campaign.sellerOrgId !== token.s ||
          !campaign.productIds.includes(token.p) ||
          !servesOn(campaign, day)
        ) {
          return write('inactive');
        }

        // A7: every click of the campaign today waits here for the one before it.
        const dayOf = and(
          eq(adsCampaignDays.campaignId, campaign.id),
          eq(adsCampaignDays.day, day),
        );
        await tx
          .insert(adsCampaignDays)
          .values({
            campaignId: campaign.id,
            day,
            budgetPaise: campaign.dailyBudgetPaise,
            spentPaise: 0n,
            clicks: 0,
          })
          .onConflictDoNothing();
        await tx.select().from(adsCampaignDays).where(dayOf).for('update');

        // A6: once per impression and once per shopper, ad and day, a voided charge included. The
        // visit key is the shopper's with the ad and day, so its rows are among the shopper's day's
        // (`ads_clicks_visitor_idx`); `ads_clicks_visit_uq` (counted only) stays the backstop
        // against two counted rows, as this check under the day row's lock covers `void`.
        const [seen] = await tx
          .select({ id: adsClicks.id })
          .from(adsClicks)
          .where(
            and(
              wasCharged,
              or(
                eq(adsClicks.impressionId, token.i),
                and(
                  eq(adsClicks.visitorDayKey, base.visitorDayKey),
                  eq(adsClicks.visitKey, visitKey),
                ),
              ),
            ),
          )
          .limit(1);
        if (seen) return write('duplicate');
        const [today] = await tx
          .select({ n: sql<number>`count(*)::int` })
          .from(adsClicks)
          .where(and(eq(adsClicks.visitorDayKey, base.visitorDayKey), wasCharged));
        if ((today?.n ?? 0) >= MAX_SHOPPER_CLICKS_A_DAY) return write('limit');
        // D-R3-05-19: addresses rotated within one network count as one, for this campaign today.
        const [fromNetwork] = await tx
          .select({ n: sql<number>`count(*)::int` })
          .from(adsClicks)
          .where(
            and(
              eq(adsClicks.campaignId, campaign.id),
              eq(adsClicks.networkKey, base.networkKey),
              wasCharged,
            ),
          );
        if ((fromNetwork?.n ?? 0) >= MAX_NETWORK_CLICKS_A_DAY) return write('network_limit');

        const price = chargeOf(base.auctionPaise, bid.bidPaise);
        const ok = sql`${adsCampaignDays.spentPaise} + ${price} <= ${adsCampaignDays.budgetPaise}`;
        const [charged] = await tx
          .update(adsCampaignDays)
          .set({
            spentPaise: sql`${adsCampaignDays.spentPaise} + ${price}`,
            clicks: sql`${adsCampaignDays.clicks} + 1`,
          })
          .where(and(dayOf, ok))
          .returning({ spentPaise: adsCampaignDays.spentPaise });
        return charged ? write('counted', price) : write('budget');
      };

      try {
        return await db.transaction(async (tx) => {
          // The shopper's clicks one at a time (A6): the day's cap across campaigns, and a replay
          // after its first click.
          const visitorLock = `ads-visitor:${base.visitorDayKey}`;
          await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${visitorLock}, 0))`);
          const [logged] = await tx
            .select({ id: adsClicks.id })
            .from(adsClicks)
            .where(eq(adsClicks.impressionId, token.i))
            .limit(1);
          if (logged) return REPLAY;
          return await decide(tx);
        });
      } catch (error) {
        // The same impression from elsewhere at the same moment: the first one's row stands.
        if (isUniqueViolation(error)) return REPLAY;
        throw error;
      }
    },
  };
}

export type Clicks = ReturnType<typeof createClicks>;
