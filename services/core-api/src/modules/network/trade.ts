// Trade accounts in Network (docs/design/trade-accounts.md): the tier Ops give a verified business
// (T2), from the tiers Pricing knows, and what Commerce needs to sell to it as a business: that it
// is verified, its tier, and the name, address and GSTIN its invoices carry (T1, T3).
import { AppError, istDate } from '@platform/kernel';
import { and, eq, inArray } from 'drizzle-orm';
import { tierMove, type VolumeRule } from '../pricing';
import { formatAddress } from './rules';
import { SPEND_WINDOW_DAYS } from './settings';
import { networkParties } from './schema';
import { SYSTEM, type Actor, type Party, type Store } from './store';

export interface TradePorts {
  /** Pricing: the tiers it holds discounts for. */
  knownTiers(): Promise<string[]>;
  /** Commerce: what the paid checkouts bought for the business since then came to, in paise. */
  spendSince(orgId: string, since: Date): Promise<bigint>;
  /** Commerce: of that, the goods released and not refunded, which alone move a tier (E5). */
  releasedSpendSince?(orgId: string, since: Date): Promise<bigint>;
  /** Pricing: the volume rules in force and each tier's default discount (trade-extras.md E5). */
  volumeRules?(
    at: Date,
  ): Promise<{ rules: VolumeRule[]; defaultDiscountBps: ReadonlyMap<string, number> }>;
  /** The service log: one business's tier move failed (E5); the others go on. */
  onError?(err: unknown, orgId: string): void;
  /** Growth: a user applied for this trade organisation (supplier-invites.md §3). */
  applied?(userId: string, orgId: string): Promise<void>;
  /** Growth: which of these organisations a seller invited, by its name (V5). */
  invitedBy?(orgIds: readonly string[]): Promise<Map<string, string>>;
}

export const noTradePorts: TradePorts = { knownTiers: async () => [], spendSince: async () => 0n };

/** E5: what the system's daily move writes as the tier's note. */
export const VOLUME_TIER_NOTE = 'Moved up by a volume rule on its 90-day spend.';

/** A business a customer may buy for (T1): verified, with what its invoices carry. */
export interface TradeBuyer {
  orgId: string;
  /** A seller buys as a business only as a brand's authorised dealer (supply-chain.md S4). */
  kind: 'trade_buyer' | 'vendor' | 'seller';
  legalName: string;
  gstin: string | null;
  /** The registered address, on one line; null when none was given. */
  address: string | null;
  tier: string | null;
}

/**
 * SVC-8: another Ops member approves an application, or sets the tier of a business, that one
 * created or submitted (a staff member who is also its customer cannot price it themselves).
 */
export function assertSecondPerson(party: Party, actor: Actor) {
  if (actor.type !== 'staff' || !actor.id) return;
  if (actor.id === party.createdBy || actor.id === party.submittedBy) {
    const message = 'Another Ops member decides on an application you created or submitted.';
    throw new AppError('OWN_APPLICATION', 403, message);
  }
}

/** Who may have a tier and buy as a business (Q1): trade buyers, and vendors buying in Pro. */
const BUYER_KINDS = ['trade_buyer', 'vendor'] as const;
const DAY_MS = 86_400_000;

export function createTradeService(
  store: Store,
  ports: TradePorts,
  /** Supply chain (supply-chain.md S4): which of these sellers are a brand's authorised dealers. */
  dealerSellers: (orgIds: readonly string[]) => Promise<Set<string>> = async () => new Set(),
) {
  const { db, clock, settings } = store;
  /** `pricing.trade.volume_window_days` at `at`: the spend that counts for a tier (S3). */
  const spendSinceAt = (at: Date) =>
    new Date(at.getTime() - settings.at(SPEND_WINDOW_DAYS, at) * DAY_MS);
  /** The IST day the volume sweep last ran here; each instance's run is idempotent besides. */
  let sweptOn: string | null = null;

  async function assertKnownTier(tier: string) {
    if (!(await ports.knownTiers()).includes(tier)) {
      const message = `Pricing has no tier ${tier}; add its discount first.`;
      throw new AppError('TIER_UNKNOWN', 422, message);
    }
  }

  return {
    assertKnownTier,

    /** The tiers Ops may give (Pricing's). */
    knownTiers: () => ports.knownTiers(),

    /** T2: Ops give a verified trade buyer or vendor a tier, or take it away; audited. */
    async setTradeTier(
      orgId: string,
      tier: string | null,
      note: string,
      actor: Actor,
    ): Promise<Party> {
      if (tier !== null) await assertKnownTier(tier);
      return db.transaction(async (tx) => {
        const party = await store.lock(tx, orgId);
        if (!(BUYER_KINDS as readonly string[]).includes(party.kind)) {
          throw new AppError('TIER_NOT_ALLOWED', 422, 'Only trade buyers and vendors have a tier.');
        }
        assertSecondPerson(party, actor);
        if (party.status !== 'verified') {
          const message = 'Verify the business before giving it a tier.';
          throw new AppError('INVALID_TRANSITION', 409, message, { from: party.status });
        }
        const [row] = await tx
          .update(networkParties)
          .set({ tradeTier: tier, tradeTierNote: note, updatedAt: clock.now() })
          .where(eq(networkParties.orgId, orgId))
          .returning();
        await store.audit(
          tx,
          actor,
          'network.party.tier_changed',
          { type: 'network_party', id: orgId },
          { from: party.tradeTier, to: tier, noteLength: note.length },
        );
        return store.toParty(row!);
      });
    },

    /** T1, for Commerce: which of these organisations are verified businesses to buy for. */
    async tradeBuyers(orgIds: readonly string[]): Promise<TradeBuyer[]> {
      if (orgIds.length === 0) return [];
      const rows = await db
        .select({
          orgId: networkParties.orgId,
          kind: networkParties.kind,
          legalName: networkParties.legalName,
          gstin: networkParties.gstin,
          registeredAddress: networkParties.registeredAddress,
          tradeTier: networkParties.tradeTier,
        })
        .from(networkParties)
        .where(
          and(
            inArray(networkParties.orgId, [...orgIds]),
            eq(networkParties.status, 'verified'),
            inArray(networkParties.kind, [...BUYER_KINDS, 'seller']),
          ),
        );
      const sellers = rows.filter((r) => r.kind === 'seller').map((r) => r.orgId);
      const dealers = sellers.length > 0 ? await dealerSellers(sellers) : new Set<string>();
      return rows
        .filter((r) => r.kind !== 'seller' || dealers.has(r.orgId))
        .map((r) => ({
          orgId: r.orgId,
          kind: r.kind as TradeBuyer['kind'],
          legalName: r.legalName,
          gstin: r.gstin,
          address: r.registeredAddress ? formatAddress(r.registeredAddress) : null,
          tier: r.tradeTier,
        }));
    },

    /** What the business bought in the spend window (90 days), which Ops weigh for its tier (Q2). */
    tradeSpend: (orgId: string) => ports.spendSince(orgId, spendSinceAt(clock.now())),

    /**
     * E5, Q5: once an IST day, each verified trade buyer or vendor whose 90-day spend (released
     * goods net of refunds, so a bought-and-refunded order never counts) meets a rule for a tier
     * with a larger default discount than its own moves up to it, audited as the system (no
     * second person: no one sets it). Checked again under the party's lock, so an Ops change
     * meanwhile (SVC-8) is never lowered. A business that fails is logged and the rest go on;
     * the day counts as swept only when none failed (the move is idempotent, so the next run tries
     * them all again). Returns how many moved.
     */
    async sweepVolumeTiers(): Promise<number> {
      const now = clock.now();
      const today = istDate(now);
      const { volumeRules, releasedSpendSince } = ports;
      if (sweptOn === today || !volumeRules || !releasedSpendSince) return 0;
      const { rules, defaultDiscountBps } = await volumeRules(now);
      if (rules.length === 0) {
        sweptOn = today;
        return 0;
      }
      const parties = await db
        .select({ orgId: networkParties.orgId, tier: networkParties.tradeTier })
        .from(networkParties)
        .where(
          and(
            eq(networkParties.status, 'verified'),
            inArray(networkParties.kind, [...BUYER_KINDS]),
          ),
        );
      const since = spendSinceAt(now);
      const moveOne = async (candidate: (typeof parties)[number]) => {
        const spendPaise = await releasedSpendSince(candidate.orgId, since);
        const move = (currentTier: string | null) =>
          tierMove({ rules, defaultDiscountBps, spendPaise, currentTier });
        if (!move(candidate.tier)) return false;
        return db.transaction(async (tx) => {
          const party = await store.lock(tx, candidate.orgId);
          const to = party.status === 'verified' ? move(party.tradeTier) : null;
          if (!to) return false;
          await tx
            .update(networkParties)
            .set({ tradeTier: to, tradeTierNote: VOLUME_TIER_NOTE, updatedAt: clock.now() })
            .where(eq(networkParties.orgId, party.orgId));
          await store.audit(
            tx,
            SYSTEM,
            'network.party.tier_changed',
            { type: 'network_party', id: party.orgId },
            { from: party.tradeTier, to, by: 'volume_rule', spendPaise: String(spendPaise) },
          );
          return true;
        });
      };
      let moved = 0;
      let failed = false;
      for (const candidate of parties) {
        try {
          if (await moveOne(candidate)) moved += 1;
        } catch (err) {
          failed = true;
          ports.onError?.(err, candidate.orgId);
        }
      }
      if (!failed) sweptOn = today;
      return moved;
    },
  };
}
