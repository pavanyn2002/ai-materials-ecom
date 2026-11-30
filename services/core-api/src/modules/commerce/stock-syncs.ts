// Connector runs (docs/design/offers.md §3.1, plan TD-08a): each seller connector (its API,
// Tally imports, the file sync, the counter's tablets) records how its last run went, so Seller
// Hub shows when stock last arrived cleanly and what refused it since. A run is clean when every
// item it named was applied, was already so, or was older than the offer's stock (that is the rule
// working, not a failure); a refused item or a refused file fails it, with the first refusal's
// code.
import type { Clock } from '@platform/kernel';
import type { Db, Tx } from '@platform/outbox';
import { eq, sql } from 'drizzle-orm';
import { commerceStockSyncs, type StockSync } from './schema';
import { CONNECTORS, type Connector } from './stock-rules';

/** A run's failure: the first refused item's code, or the whole run's. Null for a clean run. */
export type RunFailure = { code: string } | null;

/** A connector's state as Seller Hub shows it; a connector that never ran has nulls and 0. */
export interface ConnectorSync {
  connector: Connector;
  lastSuccessAt: Date | null;
  lastFailureAt: Date | null;
  lastFailureCode: string | null;
  failures: number;
}

const never = (connector: Connector): ConnectorSync => ({
  connector,
  lastSuccessAt: null,
  lastFailureAt: null,
  lastFailureCode: null,
  failures: 0,
});

const viewOf = (row: StockSync): ConnectorSync => ({
  connector: row.connector,
  lastSuccessAt: row.lastSuccessAt,
  lastFailureAt: row.lastFailureAt,
  lastFailureCode: row.lastFailureCode,
  failures: row.failures,
});

/**
 * A failure's code as the table keeps it (`commerce_stock_syncs_ck`): letters, digits and
 * underscores, starting with a letter, at most 60; anything else becomes `UNKNOWN`. Codes come
 * from Commerce and the POS, but the run must never fail for the way one is spelled.
 */
export function failureCode(code: string): string {
  const kept = code
    .replace(/[^A-Za-z0-9_]/g, '_')
    .replace(/^[^A-Za-z]+/, '')
    .slice(0, 60);
  return kept === '' ? 'UNKNOWN' : kept;
}

/** The first refused item's code among a run's results, or null when none was refused. */
export function firstFailure<T>(
  results: readonly T[],
  codeOf: (result: T) => string | null | undefined,
): RunFailure {
  for (const result of results) {
    const code = codeOf(result);
    if (code) return { code };
  }
  return null;
}

export function createStockSyncs(deps: { db: Db; clock: Clock }) {
  const { db, clock } = deps;

  return {
    /**
     * One run's outcome, in the run's own transaction when it gives one (so a replayed batch,
     * which never runs again, records nothing twice). A clean run resets the failure count.
     */
    async record(
      sellerOrgId: string,
      connector: Connector,
      failure: RunFailure,
      exec: Db | Tx = db,
    ): Promise<void> {
      const now = clock.now();
      const code = failure ? failureCode(failure.code) : null;
      const set = failure
        ? {
            lastFailureAt: now,
            lastFailureCode: code,
            failures: sql`${commerceStockSyncs.failures} + 1`,
            updatedAt: now,
          }
        : { lastSuccessAt: now, failures: 0, updatedAt: now };
      await exec
        .insert(commerceStockSyncs)
        .values({
          sellerOrgId,
          connector,
          lastSuccessAt: failure ? null : now,
          lastFailureAt: failure ? now : null,
          lastFailureCode: code,
          failures: failure ? 1 : 0,
          updatedAt: now,
        })
        .onConflictDoUpdate({
          target: [commerceStockSyncs.sellerOrgId, commerceStockSyncs.connector],
          set,
        });
    },

    /** Every connector of a seller, in a fixed order, those that never ran included. */
    async list(sellerOrgId: string): Promise<ConnectorSync[]> {
      const rows = await db
        .select()
        .from(commerceStockSyncs)
        .where(eq(commerceStockSyncs.sellerOrgId, sellerOrgId));
      const byConnector = new Map(rows.map((row) => [row.connector, viewOf(row)]));
      return CONNECTORS.map((c) => byConnector.get(c) ?? never(c));
    },
  };
}

export type StockSyncs = ReturnType<typeof createStockSyncs>;
