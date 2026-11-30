// The rate library (docs/design/templates.md §4, T5): rate cards per owner and city, and
// effective-dated rates per work item. Rates are append-only, so a quote that recorded a rate can
// always say where it came from, and a later rate changes only later quotes.
import { writeAudit } from '@platform/db-kit';
import { AppError, newId, type Clock } from '@platform/kernel';
import type { Db } from '@platform/outbox';
import { and, asc, desc, eq, inArray, lte, or } from 'drizzle-orm';
import { pricingRateCards, pricingRates } from './schema';

export type RateCard = typeof pricingRateCards.$inferSelect;
export type Rate = typeof pricingRates.$inferSelect;
export type RateOwner = { kind: 'platform' | 'org' | 'member'; id: string };

/** A member's own card, within one organisation (templates.md §4). */
export const memberOwner = (orgId: string, userId: string): RateOwner => ({
  kind: 'member',
  id: `${orgId}:${userId}`,
});

export interface RateActor {
  userId: string;
  requestId?: string | undefined;
}

/** The rate a work item gets, and from which card. */
export interface ResolvedRate {
  rateId: string;
  cardId: string;
  owner: RateOwner['kind'];
  ratePaise: bigint;
}

/** Catalogue, as the library needs it: is this a work item that can be priced? */
export interface WorkItemCheck {
  activeWorkItems(ids: readonly string[]): Promise<Set<string>>;
}

const sameCity = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

export function createRateLibrary(deps: { db: Db; clock: Clock; workItems: WorkItemCheck }) {
  const { db, clock } = deps;

  /** The card if this owner has it. */
  async function find(owner: RateOwner, id: string): Promise<RateCard | undefined> {
    const [row] = await db.select().from(pricingRateCards).where(eq(pricingRateCards.id, id));
    return row && row.ownerKind === owner.kind && row.ownerId === owner.id ? row : undefined;
  }

  async function card(owner: RateOwner, id: string): Promise<RateCard> {
    const row = await find(owner, id);
    if (!row) throw new AppError('NOT_FOUND', 404, 'No such rate card.');
    return row;
  }

  const audit = (
    tx: Parameters<Parameters<Db['transaction']>[0]>[0],
    actor: RateActor,
    action: string,
    id: string,
    after: unknown,
  ) =>
    writeAudit(
      tx,
      {
        actor: { type: 'user', id: actor.userId },
        action,
        aggregate: { type: 'rate_card', id },
        after,
        ...(actor.requestId ? { requestId: actor.requestId } : {}),
      },
      clock,
    );

  return {
    find,
    card,
    /** The service clock, for defaults such as "effective now". */
    now: () => clock.now(),

    /** Cards of these owners, each with its rates in force now. */
    async cards(owners: readonly RateOwner[]) {
      if (owners.length === 0) return [];
      const rows = await db
        .select()
        .from(pricingRateCards)
        .where(
          or(
            ...owners.map((o) =>
              and(eq(pricingRateCards.ownerKind, o.kind), eq(pricingRateCards.ownerId, o.id)),
            ),
          ),
        )
        .orderBy(asc(pricingRateCards.name));
      const rates = rows.length
        ? await db
            .select()
            .from(pricingRates)
            .where(
              and(
                inArray(
                  pricingRates.cardId,
                  rows.map((r) => r.id),
                ),
                lte(pricingRates.effectiveFrom, clock.now()),
              ),
            )
            .orderBy(desc(pricingRates.effectiveFrom))
        : [];
      return rows.map((row) => {
        const current = new Map<string, Rate>();
        for (const rate of rates.filter((r) => r.cardId === row.id)) {
          if (!current.has(rate.workItemId)) current.set(rate.workItemId, rate);
        }
        return { card: row, rates: [...current.values()] };
      });
    },

    async createCard(
      owner: RateOwner,
      input: { name: string; city: string | null },
      actor: RateActor,
    ): Promise<RateCard> {
      return db.transaction(async (tx) => {
        const now = clock.now();
        const [row] = await tx
          .insert(pricingRateCards)
          .values({
            id: newId('rcd'),
            ownerKind: owner.kind,
            ownerId: owner.id,
            name: input.name,
            city: input.city,
            status: 'active',
            createdBy: actor.userId,
            createdAt: now,
            updatedAt: now,
          })
          .returning();
        await audit(tx, actor, 'pricing.rate_card.created', row!.id, input);
        return row as RateCard;
      });
    },

    async setCardStatus(
      owner: RateOwner,
      id: string,
      status: 'active' | 'archived',
      actor: RateActor,
    ): Promise<RateCard> {
      await card(owner, id);
      return db.transaction(async (tx) => {
        const [row] = await tx
          .update(pricingRateCards)
          .set({ status, updatedAt: clock.now() })
          .where(eq(pricingRateCards.id, id))
          .returning();
        await audit(tx, actor, 'pricing.rate_card.status_changed', id, { status });
        return row as RateCard;
      });
    },

    /** T5: a new rate from now or later; past rates stay as they were. */
    async addRate(
      owner: RateOwner,
      cardId: string,
      input: { workItemId: string; ratePaise: bigint; effectiveFrom: Date },
      actor: RateActor,
    ): Promise<Rate> {
      await card(owner, cardId);
      if (input.effectiveFrom.getTime() < clock.now().getTime() - 60_000) {
        throw new AppError(
          'EFFECTIVE_IN_PAST',
          422,
          'A rate takes effect now or later, not before.',
        );
      }
      if (!(await deps.workItems.activeWorkItems([input.workItemId])).has(input.workItemId)) {
        throw new AppError('WORK_ITEM_INACTIVE', 422, 'Rates are for active work items only.');
      }
      try {
        return await db.transaction(async (tx) => {
          // Locked, so a card archived at the same moment takes no new rate.
          const [locked] = await tx
            .select({ status: pricingRateCards.status })
            .from(pricingRateCards)
            .where(eq(pricingRateCards.id, cardId))
            .for('update');
          if (locked?.status !== 'active') {
            throw new AppError('RATE_CARD_ARCHIVED', 409, 'This card is archived.');
          }
          const [rate] = await tx
            .insert(pricingRates)
            .values({
              id: newId('rte'),
              cardId,
              ...input,
              createdBy: actor.userId,
              createdAt: clock.now(),
            })
            .returning();
          await audit(tx, actor, 'pricing.rate.added', cardId, {
            workItemId: input.workItemId,
            ratePaise: String(input.ratePaise),
            effectiveFrom: input.effectiveFrom.toISOString(),
          });
          return rate as Rate;
        });
      } catch (error) {
        const code = (
          (error as { cause?: { code?: string } }).cause ?? (error as { code?: string })
        ).code;
        if (code === '23505')
          throw new AppError('CONFLICT', 409, 'A rate for that item and time already exists.');
        throw error;
      }
    },

    /**
     * The rate each work item gets in a city at a time (§4): the owners in the order given
     * (the person, the organisation, the platform); within an owner, a card for the city before
     * one for every city; only active cards.
     */
    async resolve(
      owners: readonly RateOwner[],
      workItemIds: readonly string[],
      city: string,
      at: Date,
    ): Promise<Map<string, ResolvedRate>> {
      if (owners.length === 0 || workItemIds.length === 0) return new Map();
      const cards = (
        await db
          .select()
          .from(pricingRateCards)
          .where(
            and(
              eq(pricingRateCards.status, 'active'),
              or(
                ...owners.map((o) =>
                  and(eq(pricingRateCards.ownerKind, o.kind), eq(pricingRateCards.ownerId, o.id)),
                ),
              ),
            ),
          )
      ).filter((c) => c.city === null || sameCity(c.city, city));
      if (cards.length === 0) return new Map();
      const rank = (c: RateCard) =>
        owners.findIndex((o) => o.kind === c.ownerKind && o.id === c.ownerId) * 2 +
        (c.city === null ? 1 : 0);
      const ordered = [...cards].sort((a, b) => rank(a) - rank(b));
      const rates = await db
        .select()
        .from(pricingRates)
        .where(
          and(
            inArray(
              pricingRates.cardId,
              ordered.map((c) => c.id),
            ),
            inArray(pricingRates.workItemId, [...workItemIds]),
            lte(pricingRates.effectiveFrom, at),
          ),
        )
        .orderBy(desc(pricingRates.effectiveFrom));
      const resolved = new Map<string, ResolvedRate>();
      const ranks = [...new Set(ordered.map(rank))];
      for (const workItemId of workItemIds) {
        for (const r of ranks) {
          // Within one rank (two cards of one owner for the same city), the newest rate wins;
          // `rates` is newest first.
          const cardsOfRank = new Map(ordered.filter((c) => rank(c) === r).map((c) => [c.id, c]));
          const rate = rates.find((x) => cardsOfRank.has(x.cardId) && x.workItemId === workItemId);
          if (rate) {
            resolved.set(workItemId, {
              rateId: rate.id,
              cardId: rate.cardId,
              owner: cardsOfRank.get(rate.cardId)!.ownerKind,
              ratePaise: rate.ratePaise,
            });
            break;
          }
        }
      }
      return resolved;
    },
  };
}

export type RateLibrary = ReturnType<typeof createRateLibrary>;
