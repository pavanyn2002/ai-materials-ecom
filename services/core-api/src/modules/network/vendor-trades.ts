// Trades as data (docs/design/services-and-pages.md, D38): Ops add the trades vendors offer, so a
// new line of work needs no deploy. Whether a trade is house-keeping (CGST s.9(5), compliance §5.3)
// stays a reviewed decision: a new trade is not, and only `network:trades:classify` changes it (S2).
import { AppError } from '@platform/kernel';
import type { Db } from '@platform/outbox';
import { asc, eq, sql } from 'drizzle-orm';
import { networkTrades, type TradeStatus } from './schema';
import { isUniqueViolation, type Actor, type Store, type Tx } from './store';

export type VendorTrade = typeof networkTrades.$inferSelect;

/** What the application rules need of each trade. */
export interface TradeFlags {
  houseKeeping: boolean;
  status: TradeStatus;
}
/** Every trade by code. */
export type TradeBook = ReadonlyMap<string, TradeFlags>;

export const TRADE_CODE = /^[a-z][a-z0-9_]{1,39}$/;

export interface TradeInput {
  code: string;
  name: string;
  description?: string | null | undefined;
  position?: number | undefined;
}

export interface TradeChange {
  name?: string | undefined;
  description?: string | null | undefined;
  position?: number | undefined;
  status?: TradeStatus | undefined;
}

/** Every trade with its flags, archived ones included: a vendor keeps a trade it already has. */
export async function readTradeBook(db: Db | Tx): Promise<TradeBook> {
  const rows = await db
    .select({
      code: networkTrades.code,
      houseKeeping: networkTrades.houseKeeping,
      status: networkTrades.status,
    })
    .from(networkTrades);
  return new Map(rows.map((r) => [r.code, { houseKeeping: r.houseKeeping, status: r.status }]));
}

/** The trades a party may name: the active ones and archived ones it already has (S1). */
export function tradesFor(book: TradeBook, held: readonly string[]): TradeBook {
  return new Map(
    [...book].filter(([code, flags]) => flags.status === 'active' || held.includes(code)),
  );
}

/** For Catalogue's services (S3): whether the code is an active trade. */
export async function isActiveTrade(db: Db | Tx, code: string): Promise<boolean> {
  const [row] = await db
    .select({ status: networkTrades.status })
    .from(networkTrades)
    .where(eq(networkTrades.code, code));
  return row?.status === 'active';
}

const notFound = () => new AppError('NOT_FOUND', 404, 'No such trade.');

export function createVendorTrades(store: Store) {
  const { db, clock } = store;
  const audit = (tx: Tx, actor: Actor, action: string, code: string, after: unknown) =>
    store.audit(tx, actor, action, { type: 'network_trade', id: code }, after);

  async function lock(tx: Tx, code: string): Promise<VendorTrade> {
    const [row] = await tx
      .select()
      .from(networkTrades)
      .where(eq(networkTrades.code, code))
      .for('update');
    if (!row) throw notFound();
    return row;
  }

  return {
    /** Every trade in Ops' order; `active` only for Pro, the site and new services. */
    trades: (options: { active?: boolean } = {}): Promise<VendorTrade[]> =>
      db
        .select()
        .from(networkTrades)
        .where(options.active ? eq(networkTrades.status, 'active') : undefined)
        .orderBy(asc(networkTrades.position), asc(networkTrades.name)),

    tradeBook: () => readTradeBook(db),

    /** A new trade: never house-keeping until classified (S2). */
    async createTrade(input: TradeInput, actor: Actor): Promise<VendorTrade> {
      if (!TRADE_CODE.test(input.code)) {
        throw new AppError('TRADE_INVALID', 422, 'Use lowercase letters, digits and underscores.');
      }
      const now = clock.now();
      try {
        return await db.transaction(async (tx) => {
          // Without an order a new trade goes last, after the R1 trades' 10…140.
          const [last] = await tx
            .select({ position: sql<number>`coalesce(max(${networkTrades.position}), 0)` })
            .from(networkTrades);
          const [row] = await tx
            .insert(networkTrades)
            .values({
              code: input.code,
              name: input.name.trim(),
              description: input.description?.trim() || null,
              houseKeeping: false,
              position: input.position ?? Number(last?.position ?? 0) + 10,
              createdBy: actor.id ?? 'system',
              createdAt: now,
              updatedAt: now,
            })
            .returning();
          await audit(tx, actor, 'network.trade.created', input.code, row);
          return row as VendorTrade;
        });
      } catch (error) {
        if (isUniqueViolation(error)) {
          throw new AppError('CONFLICT', 409, `The trade "${input.code}" exists already.`);
        }
        throw error;
      }
    },

    /** Name, description, order and status; the code never changes (S1). */
    async updateTrade(code: string, change: TradeChange, actor: Actor): Promise<VendorTrade> {
      return db.transaction(async (tx) => {
        await lock(tx, code);
        const [row] = await tx
          .update(networkTrades)
          .set({
            ...(change.name !== undefined ? { name: change.name.trim() } : {}),
            ...(change.description !== undefined
              ? { description: change.description?.trim() || null }
              : {}),
            ...(change.position !== undefined ? { position: change.position } : {}),
            ...(change.status !== undefined ? { status: change.status } : {}),
            updatedAt: clock.now(),
          })
          .where(eq(networkTrades.code, code))
          .returning();
        await audit(tx, actor, 'network.trade.updated', code, change);
        return row as VendorTrade;
      });
    },

    /**
     * S2: whether unregistered vendors may take the trade, with the reading that says so. Turning
     * it off removes it from no vendor; each one's next save is checked against it.
     */
    async classifyTrade(
      code: string,
      input: { houseKeeping: boolean; note: string },
      actor: Actor,
    ): Promise<VendorTrade> {
      const note = input.note.trim();
      return db.transaction(async (tx) => {
        const before = await lock(tx, code);
        const [row] = await tx
          .update(networkTrades)
          .set({ houseKeeping: input.houseKeeping, classifiedNote: note, updatedAt: clock.now() })
          .where(eq(networkTrades.code, code))
          .returning();
        await audit(tx, actor, 'network.trade.classified', code, {
          from: before.houseKeeping,
          to: input.houseKeeping,
          note,
        });
        return row as VendorTrade;
      });
    },
  };
}

export type VendorTrades = ReturnType<typeof createVendorTrades>;
