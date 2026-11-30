// A seller's campaigns (docs/design/sponsored-placement.md §3, §7): drafts with their bids, Ops'
// review, the seller's pause and resume, Ops' suspension, the freeze of an approved campaign's
// targets (D-R3-05-4), Ops' void of a disputed day (§5), and the live bids Search reads (§4).
// Every change is audited.
import { writeAudit } from '@platform/db-kit';
import { AppError, newId, type Clock } from '@platform/kernel';
import type { Db, Tx } from '@platform/outbox';
import { and, asc, desc, eq, gte, inArray, isNull, lte, ne, or, sql } from 'drizzle-orm';
import {
  AD_CAMPAIGN,
  frozenChanges,
  istDay,
  MAX_OPEN_CAMPAIGNS,
  MOVE_FROM,
  MOVE_TARGET,
  normalKeyword,
  statementLock,
  termProblems,
  type BidKind,
  type CampaignLimits,
  type CampaignStatus,
  type CampaignTerms,
  type OpsMove,
  type SellerMove,
} from './rules';
import { approvalStamp, defineApprovalProcess, type ApprovalGate } from '../customise';
import type { SettingsReader } from '../settings';
import {
  ADS_MAX_DAILY_BUDGET,
  ADS_MAX_OFFERS,
  ADS_MIN_BID,
  ADS_MIN_DAILY_BUDGET,
} from './settings';
import {
  adsBids,
  adsCampaignDays,
  adsCampaigns,
  adsClicks,
  adsStatements,
  type AdBid,
  type AdCampaign,
} from './schema';

/** What the module reads elsewhere, wired in app.ts. */
export interface AdsPorts {
  /** Of these offers, the seller's own, each with its product (Commerce and Catalogue). */
  ownOffers(sellerOrgId: string, offerIds: readonly string[]): Promise<ReadonlyMap<string, string>>;
  /** Of these offers, the ones on sale now: active and not taken down. */
  liveOffers(offerIds: readonly string[]): Promise<ReadonlySet<string>>;
  /** Of these categories, the ones the catalogue has. */
  knownCategories(categoryIds: readonly string[]): Promise<ReadonlySet<string>>;
}

/**
 * Ops approve a seller's sponsored campaign (sponsored-placement.md §3): a policy may add approvers
 * by its daily budget (adaptability.md §6.2).
 */
export const CAMPAIGN_APPROVE = defineApprovalProcess({
  process: 'ads.campaign.approve',
  label: 'Sponsored campaign approval',
  help: 'A seller’s campaign approved to run; its daily budget is the amount.',
  subjectType: 'ads_campaign',
  transition: 'review → active',
  codedApprover: 'ads:manage',
  floors: ['The campaign’s bids and budget stay within the limits in force.'],
  facts: ['amount'],
});

export interface AdsActor {
  type: 'user' | 'staff' | 'service' | 'system';
  id: string;
  requestId?: string | undefined;
}

export interface CampaignDay {
  day: string;
  budgetPaise: bigint;
  spentPaise: bigint;
  clicks: number;
}

export interface CampaignView {
  campaign: AdCampaign;
  bids: AdBid[];
  /** Today's spend (IST), against the day's budget. */
  today: CampaignDay;
}

/** What Ops' void of a campaign's day gave back (§5). */
export interface DayVoid {
  campaignId: string;
  day: string;
  /** The counted clicks now `void`, and what they had been charged. */
  clicks: number;
  amountPaise: bigint;
}

/** A bid Search may serve now (§4). */
export interface LiveBid {
  bidId: string;
  campaignId: string;
  sellerOrgId: string;
  /** The products of the campaign's offers on sale now. */
  productIds: string[];
  kind: BidKind;
  target: string;
  bidPaise: bigint;
}

/** Live campaigns read for Search at once, at most. */
const MAX_LIVE_CAMPAIGNS = 500;

const notFound = () => new AppError('NOT_FOUND', 404, 'No such campaign.');
const stale = () =>
  new AppError('STALE', 409, 'The campaign changed since you opened it; reload and try again.');
const invalid = (message: string, details: Record<string, unknown>) =>
  new AppError('AD_CAMPAIGN_INVALID', 422, message, details);

export function createCampaigns(deps: {
  db: Db;
  clock: Clock;
  ports: AdsPorts;
  settings: SettingsReader;
  /** Approval policies (adaptability.md §6.2): more approvers before a campaign runs. */
  approvals?: ApprovalGate | undefined;
}) {
  const { db, clock, ports, settings } = deps;
  const today = () => istDay(clock.now());
  /** The least bid in force now (D32, `ads.bids.min_paise`). */
  const minBid = () => BigInt(settings.at(ADS_MIN_BID, clock.now()));
  /** The limits in force now (adaptability.md §7). */
  const limits = (): CampaignLimits => ({
    minBidPaise: minBid(),
    minDailyBudgetPaise: BigInt(settings.at(ADS_MIN_DAILY_BUDGET)),
    maxDailyBudgetPaise: BigInt(settings.at(ADS_MAX_DAILY_BUDGET)),
    maxOffers: settings.at(ADS_MAX_OFFERS),
  });

  async function lock(tx: Tx, id: string, sellerOrgId?: string): Promise<AdCampaign> {
    const query = tx.select().from(adsCampaigns).where(eq(adsCampaigns.id, id));
    const [row] = await query.for('update');
    // Another seller's campaign looks absent (S6's rule for promotions, here too).
    if (!row || (sellerOrgId !== undefined && row.sellerOrgId !== sellerOrgId)) throw notFound();
    return row;
  }

  async function bidsOf(exec: Db | Tx, ids: readonly string[]): Promise<Map<string, AdBid[]>> {
    const out = new Map<string, AdBid[]>(ids.map((id) => [id, []]));
    if (ids.length === 0) return out;
    const rows = await exec
      .select()
      .from(adsBids)
      .where(inArray(adsBids.campaignId, [...ids]))
      .orderBy(asc(adsBids.kind), asc(adsBids.target));
    for (const row of rows) out.get(row.campaignId)?.push(row);
    return out;
  }

  async function daysOf(exec: Db | Tx, ids: readonly string[], day: string) {
    if (ids.length === 0) return new Map<string, typeof adsCampaignDays.$inferSelect>();
    const rows = await exec
      .select()
      .from(adsCampaignDays)
      .where(and(inArray(adsCampaignDays.campaignId, [...ids]), eq(adsCampaignDays.day, day)));
    return new Map(rows.map((row) => [row.campaignId, row]));
  }

  async function views(exec: Db | Tx, rows: readonly AdCampaign[]): Promise<CampaignView[]> {
    const ids = rows.map((r) => r.id);
    const day = today();
    const [bids, days] = await Promise.all([bidsOf(exec, ids), daysOf(exec, ids, day)]);
    return rows.map((campaign) => {
      const spent = days.get(campaign.id);
      return {
        campaign,
        bids: bids.get(campaign.id) ?? [],
        today: {
          day,
          budgetPaise: spent?.budgetPaise ?? campaign.dailyBudgetPaise,
          spentPaise: spent?.spentPaise ?? 0n,
          clicks: spent?.clicks ?? 0,
        },
      };
    });
  }

  const one = async (exec: Db | Tx, row: AdCampaign) => (await views(exec, [row]))[0]!;

  const termsOf = (campaign: AdCampaign, bids: readonly AdBid[]): CampaignTerms => ({
    name: campaign.name,
    offerIds: campaign.offerIds,
    dailyBudgetPaise: campaign.dailyBudgetPaise,
    startsOn: campaign.startsOn,
    endsOn: campaign.endsOn,
    keywords: bids
      .filter((b) => b.kind === 'keyword')
      .map((b) => ({ keyword: b.target, bidPaise: b.bidPaise })),
    categories: bids
      .filter((b) => b.kind === 'category')
      .map((b) => ({ categoryId: b.target, bidPaise: b.bidPaise })),
  });

  /** A3 and A2: the terms, the seller's own offers and known categories; their products. */
  async function checked(sellerOrgId: string, input: CampaignTerms): Promise<string[]> {
    const problems = termProblems(input, limits());
    if (problems.length > 0) throw invalid(problems.join('; '), { problems });
    const own = await ports.ownOffers(sellerOrgId, input.offerIds);
    const others = input.offerIds.filter((id) => !own.has(id));
    if (others.length > 0) {
      throw invalid('A campaign advertises only your own offers.', { offerIds: others });
    }
    const categoryIds = input.categories.map((c) => c.categoryId);
    const known = await ports.knownCategories(categoryIds);
    const unknown = categoryIds.filter((id) => !known.has(id));
    if (unknown.length > 0) throw invalid('Some categories do not exist.', { unknown });
    // Aligned with the offers: the product of each, in the same place.
    return input.offerIds.map((id) => own.get(id)!);
  }

  /**
   * The campaign's bids as the terms name them. A target it keeps keeps its bid's id, its amount
   * changed in place, so a token Search issued before the change still names a live bid and its
   * click is charged (at most the bid now); only targets the terms drop are deleted.
   */
  async function writeBids(tx: Tx, campaignId: string, input: CampaignTerms) {
    const now = clock.now();
    const rows = [
      ...input.keywords.map((k) => ({
        kind: 'keyword' as const,
        target: normalKeyword(k.keyword)!,
        bidPaise: k.bidPaise,
      })),
      ...input.categories.map((c) => ({
        kind: 'category' as const,
        target: c.categoryId,
        bidPaise: c.bidPaise,
      })),
    ];
    const wanted = new Set(rows.map((row) => `${row.kind}:${row.target}`));
    const held = await tx
      .select({ id: adsBids.id, kind: adsBids.kind, target: adsBids.target })
      .from(adsBids)
      .where(eq(adsBids.campaignId, campaignId));
    const dropped = held.filter((b) => !wanted.has(`${b.kind}:${b.target}`)).map((b) => b.id);
    if (dropped.length > 0) await tx.delete(adsBids).where(inArray(adsBids.id, dropped));
    if (rows.length === 0) return;
    await tx
      .insert(adsBids)
      .values(rows.map((row) => ({ ...row, id: newId('adb'), campaignId, createdAt: now })))
      .onConflictDoUpdate({
        target: [adsBids.campaignId, adsBids.kind, adsBids.target],
        set: { bidPaise: sql`excluded.bid_paise` },
      });
  }

  async function record(
    tx: Tx,
    actor: AdsActor,
    action: string,
    row: AdCampaign,
    extra: Record<string, unknown> = {},
  ) {
    await writeAudit(
      tx,
      {
        actor: { type: actor.type, id: actor.id },
        action: `ads.campaign.${action}`,
        aggregate: { type: 'ad_campaign', id: row.id },
        after: {
          sellerOrgId: row.sellerOrgId,
          name: row.name,
          status: row.status,
          offerIds: row.offerIds,
          dailyBudgetPaise: row.dailyBudgetPaise.toString(),
          startsOn: row.startsOn,
          endsOn: row.endsOn,
          ...extra,
        },
        ...(actor.requestId ? { requestId: actor.requestId } : {}),
      },
      clock,
    );
  }

  const bidsAudit = (input: CampaignTerms) => ({
    keywords: input.keywords.map((k) => [normalKeyword(k.keyword), k.bidPaise.toString()]),
    categories: input.categories.map((c) => [c.categoryId, c.bidPaise.toString()]),
  });

  const ofStatus = (status: CampaignStatus | undefined) =>
    status ? eq(adsCampaigns.status, status) : ne(adsCampaigns.status, 'ended');

  return {
    async listOfSeller(sellerOrgId: string): Promise<CampaignView[]> {
      const rows = await db
        .select()
        .from(adsCampaigns)
        .where(eq(adsCampaigns.sellerOrgId, sellerOrgId))
        .orderBy(desc(adsCampaigns.createdAt))
        .limit(200);
      return views(db, rows);
    },

    async getOfSeller(sellerOrgId: string, id: string): Promise<CampaignView> {
      const [row] = await db.select().from(adsCampaigns).where(eq(adsCampaigns.id, id));
      if (!row || row.sellerOrgId !== sellerOrgId) throw notFound();
      return one(db, row);
    },

    /** Ops' list (§7): by status, those waiting for review first; ended ones only when asked. */
    async list(filter: { status?: CampaignStatus | undefined }): Promise<CampaignView[]> {
      const rows = await db
        .select()
        .from(adsCampaigns)
        .where(ofStatus(filter.status))
        .orderBy(
          sql`case when ${adsCampaigns.status} = 'review' then 0 else 1 end`,
          desc(adsCampaigns.updatedAt),
        )
        .limit(200);
      return views(db, rows);
    },

    async get(id: string): Promise<CampaignView> {
      const [row] = await db.select().from(adsCampaigns).where(eq(adsCampaigns.id, id));
      if (!row) throw notFound();
      return one(db, row);
    },

    async create(sellerOrgId: string, input: CampaignTerms, actor: AdsActor) {
      const productIds = await checked(sellerOrgId, input);
      return db.transaction(async (tx) => {
        // One at a time per seller, so two drafts never pass the limit together.
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`ads:${sellerOrgId}`}))`);
        const [open] = await tx
          .select({ n: sql<number>`count(*)::int` })
          .from(adsCampaigns)
          .where(and(eq(adsCampaigns.sellerOrgId, sellerOrgId), ne(adsCampaigns.status, 'ended')));
        if ((open?.n ?? 0) >= MAX_OPEN_CAMPAIGNS) {
          const message = `At most ${MAX_OPEN_CAMPAIGNS} campaigns that have not ended.`;
          throw new AppError('AD_CAMPAIGN_LIMIT', 422, message);
        }
        const now = clock.now();
        const [row] = await tx
          .insert(adsCampaigns)
          .values({
            id: newId('adc'),
            sellerOrgId,
            name: input.name,
            status: 'draft',
            offerIds: [...input.offerIds],
            productIds,
            dailyBudgetPaise: input.dailyBudgetPaise,
            startsOn: input.startsOn,
            endsOn: input.endsOn,
            version: 1,
            createdBy: actor.id,
            createdAt: now,
            updatedAt: now,
          })
          .returning();
        await writeBids(tx, row!.id, input);
        await record(tx, actor, 'created', row!, bidsAudit(input));
        return one(tx, row!);
      });
    },

    async update(
      sellerOrgId: string,
      id: string,
      input: CampaignTerms,
      version: number,
      actor: AdsActor,
    ) {
      const productIds = await checked(sellerOrgId, input);
      return db.transaction(async (tx) => {
        const current = await lock(tx, id, sellerOrgId);
        if (current.version !== version) throw stale();
        if (current.status === 'ended') {
          throw new AppError('AD_CAMPAIGN_ENDED', 409, 'An ended campaign does not change.');
        }
        const before = termsOf(current, (await bidsOf(tx, [id])).get(id) ?? []);
        const frozen = frozenChanges(current.status, before, input);
        if (frozen.length > 0) {
          const message = 'An approved campaign keeps its offers and targets.';
          throw new AppError('AD_CAMPAIGN_FROZEN', 409, message, { fields: frozen });
        }
        const [row] = await tx
          .update(adsCampaigns)
          .set({
            name: input.name,
            offerIds: [...input.offerIds],
            productIds,
            dailyBudgetPaise: input.dailyBudgetPaise,
            startsOn: input.startsOn,
            endsOn: input.endsOn,
            version: current.version + 1,
            updatedAt: clock.now(),
          })
          .where(eq(adsCampaigns.id, id))
          .returning();
        await writeBids(tx, id, input);
        // §5: today's budget follows the campaign's, never below what is spent (A7). Written even
        // before the day's first click: a click that read the campaign before this change then
        // finds the row and never creates it with the old budget (ADS-5).
        await tx
          .insert(adsCampaignDays)
          .values({
            campaignId: id,
            day: today(),
            budgetPaise: input.dailyBudgetPaise,
            spentPaise: 0n,
            clicks: 0,
          })
          .onConflictDoUpdate({
            target: [adsCampaignDays.campaignId, adsCampaignDays.day],
            set: {
              budgetPaise: sql`greatest(${adsCampaignDays.spentPaise}, ${input.dailyBudgetPaise})`,
            },
          });
        await record(tx, actor, 'updated', row!, bidsAudit(input));
        return one(tx, row!);
      });
    },

    /**
     * §3's moves: the seller's (`submit`, `pause`, `resume`, `end`, own campaigns only) and Ops'
     * (`approve`, `reject`, `suspend`, `reinstate`, `end`). Rejecting and suspending need a note.
     */
    async move(
      id: string,
      move: SellerMove | OpsMove | 'approve' | 'reject',
      version: number,
      actor: AdsActor,
      options: { sellerOrgId?: string | undefined; note?: string | null | undefined } = {},
    ) {
      return db.transaction(async (tx) => {
        const current = await lock(tx, id, options.sellerOrgId);
        if (current.version !== version) throw stale();
        const to = MOVE_TARGET[move];
        const from = MOVE_FROM[move];
        if (from && !from.includes(current.status)) {
          const message = `Cannot ${move} a campaign that is ${current.status}.`;
          throw new AppError('INVALID_TRANSITION', 409, message, { from: current.status, move });
        }
        AD_CAMPAIGN.assert(current.status, to);
        const note = options.note?.trim() || null;
        if ((move === 'reject' || move === 'suspend') && !note) {
          throw new AppError('NOTE_REQUIRED', 422, 'Say why, for the seller.');
        }
        if (move === 'approve') {
          // §6.2: a policy may want more approvers after Ops' own decision.
          await deps.approvals?.gate(tx, {
            process: CAMPAIGN_APPROVE,
            subjectId: current.id,
            stamp: approvalStamp(CAMPAIGN_APPROVE.process, current.id, current.version, note),
            payload: { campaignId: current.id, version: current.version, note },
            facts: { amountPaise: current.dailyBudgetPaise },
            requestedBy: actor.id,
            requestId: actor.requestId,
          });
        }
        const now = clock.now();
        const review =
          move === 'approve' || move === 'reject'
            ? { reviewNote: note, reviewedBy: actor.id, reviewedAt: now }
            : {};
        const suspension =
          move === 'suspend'
            ? { suspendedReason: note }
            : move === 'reinstate'
              ? { suspendedReason: null }
              : {};
        const [row] = await tx
          .update(adsCampaigns)
          .set({
            status: to,
            version: current.version + 1,
            updatedAt: now,
            ...review,
            ...suspension,
          })
          .where(eq(adsCampaigns.id, id))
          .returning();
        await record(tx, actor, move, row!, { from: current.status, ...(note ? { note } : {}) });
        return one(tx, row!);
      });
    },

    /**
     * Ops' void of a disputed day (§5, D-R3-05-21): the campaign's counted clicks that day become
     * `void` and its day row's spend and clicks go back to zero, under the day row's lock (A7).
     * Refused once the day's month has a statement: the invoice stands as issued.
     */
    async voidDay(id: string, day: string, reason: string, actor: AdsActor): Promise<DayVoid> {
      return db.transaction(async (tx) => {
        const [campaign] = await tx.select().from(adsCampaigns).where(eq(adsCampaigns.id, id));
        if (!campaign) throw notFound();
        const month = day.slice(0, 7);
        // The statement run takes the same lock before it reads the month's counted clicks.
        const monthLock = statementLock(campaign.sellerOrgId, month);
        await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${monthLock}, 0))`);
        const [statement] = await tx
          .select({ id: adsStatements.id })
          .from(adsStatements)
          .where(
            and(
              eq(adsStatements.sellerOrgId, campaign.sellerOrgId),
              eq(adsStatements.month, month),
            ),
          );
        if (statement) {
          const message = 'That month is already invoiced; its days are no longer voided.';
          throw new AppError('AD_DAY_INVOICED', 409, message, { month, statementId: statement.id });
        }
        const dayOf = and(eq(adsCampaignDays.campaignId, id), eq(adsCampaignDays.day, day));
        const [row] = await tx.select().from(adsCampaignDays).where(dayOf).for('update');
        if (!row) throw new AppError('NOT_FOUND', 404, 'This campaign had no clicks that day.');
        const voided = await tx
          .update(adsClicks)
          .set({ outcome: 'void' })
          .where(
            and(
              eq(adsClicks.campaignId, id),
              eq(adsClicks.day, day),
              eq(adsClicks.outcome, 'counted'),
            ),
          )
          .returning({ pricePaise: adsClicks.pricePaise });
        const amountPaise = voided.reduce((sum, click) => sum + click.pricePaise, 0n);
        await tx.update(adsCampaignDays).set({ spentPaise: 0n, clicks: 0 }).where(dayOf);
        await writeAudit(
          tx,
          {
            actor: { type: actor.type, id: actor.id },
            action: 'ads.day.voided',
            aggregate: { type: 'ad_campaign', id },
            before: { spentPaise: row.spentPaise.toString(), clicks: row.clicks },
            after: {
              sellerOrgId: campaign.sellerOrgId,
              day,
              clicks: voided.length,
              amountPaise: amountPaise.toString(),
              reason,
            },
            ...(actor.requestId ? { requestId: actor.requestId } : {}),
          },
          clock,
        );
        return { campaignId: id, day, clicks: voided.length, amountPaise };
      });
    },

    /** The least bid in force now (`ads.bids.min_paise`): Search's floor for the second price. */
    minBidPaise: minBid,

    /**
     * §4: the bids Search may serve: campaigns active today with at least the least bid
     * (`ads.bids.min_paise`, ₹2 shipped) of the day's budget left, each with the products of its offers on sale now.
     */
    async liveBids(): Promise<LiveBid[]> {
      const day = today();
      const live = await db
        .select()
        .from(adsCampaigns)
        .where(
          and(
            eq(adsCampaigns.status, 'active'),
            lte(adsCampaigns.startsOn, day),
            or(isNull(adsCampaigns.endsOn), gte(adsCampaigns.endsOn, day)),
          ),
        )
        .orderBy(asc(adsCampaigns.id))
        .limit(MAX_LIVE_CAMPAIGNS);
      const days = await daysOf(
        db,
        live.map((c) => c.id),
        day,
      );
      const least = minBid();
      const serving = live.filter((c) => {
        const spent = days.get(c.id);
        const budget = spent?.budgetPaise ?? c.dailyBudgetPaise;
        return budget - (spent?.spentPaise ?? 0n) >= least;
      });
      const onSale = await ports.liveOffers(serving.flatMap((c) => c.offerIds));
      const bids = await bidsOf(
        db,
        serving.map((c) => c.id),
      );
      return serving.flatMap((campaign) => {
        const products = campaign.offerIds.flatMap((offerId, i) =>
          onSale.has(offerId) ? [campaign.productIds[i]!] : [],
        );
        const productIds = [...new Set(products)];
        if (productIds.length === 0) return [];
        return (bids.get(campaign.id) ?? []).map((bid) => ({
          bidId: bid.id,
          campaignId: campaign.id,
          sellerOrgId: campaign.sellerOrgId,
          productIds,
          kind: bid.kind,
          target: bid.target,
          bidPaise: bid.bidPaise,
        }));
      });
    },
  };
}

export type Campaigns = ReturnType<typeof createCampaigns>;
