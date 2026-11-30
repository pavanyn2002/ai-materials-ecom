// The payments aggregator's readiness check (docs/design/adaptability.md §8, D41, R3-33). A second
// aggregator instance takes no intents until every active payee (a party with an open, activated
// linked account at any aggregator) has an open, activated linked account there too: money taken
// on an instance is paid out there, so a payee without an account there could not be paid. Once
// an instance is ready it stays ready (`ready_at`, latched): a payee onboarded later gets its
// account there as it onboards (submerchants.ts), and its payouts wait for that account as any new
// payee's do. Until then routing passes the instance over, and new work stays where it was.
import type { Clock } from '@platform/kernel';
import type { Logger } from '@platform/kernel/logger';
import type { InstanceState } from '@platform/kernel/providers';
import type { Db } from '@platform/outbox';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { providerReadiness, subMerchants } from '../db/schema';
import { audit, SYSTEM } from '../holds/shared';

export type Readiness = typeof providerReadiness.$inferSelect;

/** The aggregator kind whose instances the check gates. */
export const AGGREGATOR_KIND = 'payments';

export function createPayeeReadiness(deps: {
  db: Db;
  clock: Clock;
  /** The instances in force here (ready or not); the aggregator's are checked. */
  states: () => readonly InstanceState[];
  logger?: Logger | false | undefined;
}) {
  const { db, clock } = deps;
  /**
   * Instances ready as the last check found them, each with the item it found ready: a key made
   * again under a new item takes nothing on the old item's readiness, even before the next check.
   */
  let ready = new Map<string, string>();

  const distinctParties = sql<number>`count(distinct ${subMerchants.partyRef})::int`;
  const activeAccount = and(isNull(subMerchants.closedAt), eq(subMerchants.status, 'activated'));

  /** Active payees with an activated account at this instance. */
  async function readyCount(instance: string): Promise<number> {
    const [row] = await db
      .select({ n: distinctParties })
      .from(subMerchants)
      .where(and(activeAccount, eq(subMerchants.providerInstance, instance)));
    return row?.n ?? 0;
  }

  async function activePayees(): Promise<number> {
    const [row] = await db.select({ n: distinctParties }).from(subMerchants).where(activeAccount);
    return row?.n ?? 0;
  }

  /** One instance's check, stored; ready once nothing is missing, and from then on. */
  async function checkOne(state: InstanceState, payees: number): Promise<Readiness> {
    const missing = payees - (await readyCount(state.key));
    const now = clock.now();
    return db.transaction(async (tx) => {
      const [before] = await tx
        .select()
        .from(providerReadiness)
        .where(eq(providerReadiness.providerInstance, state.key))
        .for('update');
      // Another item under the same key (made again after retiring) is checked afresh.
      const kept = before?.itemId === state.itemId ? before.readyAt : null;
      const readyAt = kept ?? (missing <= 0 ? now : null);
      const values = {
        providerInstance: state.key,
        itemId: state.itemId,
        payees,
        missing: Math.max(0, missing),
        readyAt,
        checkedAt: now,
      };
      const [row] = await tx
        .insert(providerReadiness)
        .values(values)
        .onConflictDoUpdate({ target: providerReadiness.providerInstance, set: values })
        .returning();
      if (readyAt && !kept) {
        await audit(
          tx,
          SYSTEM,
          'providers.instance.ready',
          { type: 'provider_instance', id: state.key },
          { itemId: state.itemId, payees },
          clock,
        );
        if (deps.logger) deps.logger.info({ key: state.key, payees }, 'aggregator instance ready');
      }
      return row as Readiness;
    });
  }

  return {
    /** Whether an active aggregator instance may take intents now (the routing's filter). */
    eligible: (key: string): boolean => {
      const itemId = ready.get(key);
      return (
        itemId !== undefined && deps.states().some((s) => s.key === key && s.itemId === itemId)
      );
    },

    /**
     * Checks every aggregator instance in force and keeps which are ready; the jobs run it, and
     * it runs at start. Returns each instance's row.
     */
    async check(): Promise<Readiness[]> {
      const states = deps.states().filter((s) => s.kind === AGGREGATOR_KIND);
      const payees = states.length > 0 ? await activePayees() : 0;
      const rows: Readiness[] = [];
      for (const state of states) rows.push(await checkOne(state, payees));
      ready = new Map(
        rows.filter((r) => r.readyAt !== null).map((r) => [r.providerInstance, r.itemId] as const),
      );
      return rows;
    },

    /** Every instance's latest check, for Finance (and the console). */
    list: (): Promise<Readiness[]> =>
      db.select().from(providerReadiness).orderBy(providerReadiness.providerInstance),
  };
}

export type PayeeReadiness = ReturnType<typeof createPayeeReadiness>;
