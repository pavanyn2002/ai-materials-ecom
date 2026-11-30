// Shared carts (docs/design/shared-carts.md H1–H4): a contractor or designer shares a cart as a
// link; the recipient sees it priced now at their place and copies it into their own cart. No
// money moves through the sharer (D12): the link is a list, never a reservation or a payment.
import { createHash, randomBytes } from 'node:crypto';
import { AppError, newId, type Clock } from '@platform/kernel';
import type { Db, Tx } from '@platform/outbox';
import { and, desc, eq, gt, inArray, isNull, ne, sql } from 'drizzle-orm';
import type { SettingsReader } from '../settings';
import type { BuyBoxService } from './buy-box';
import type { Cart, CartPlace } from './cart';
import type { CommercePorts } from './ports';
import { commerceSharedCarts, commerceSharedCartTakes } from './schema-marketplace';
import { SHARED_CART_DAYS, SHARED_CART_LINES, SHARED_CARTS_LIVE } from './settings';

const DAY_MS = 86_400_000;

export type SharedCart = typeof commerceSharedCarts.$inferSelect;

const hashOf = (token: string) => createHash('sha256').update(token).digest('hex');
const gone = () => new AppError('NOT_FOUND', 404, 'This link is not available.');

export function createSharedCarts(deps: {
  db: Db;
  clock: Clock;
  cart: Pick<Cart, 'lines' | 'set'>;
  buyBox: Pick<BuyBoxService, 'forVariant'>;
  ports: Pick<CommercePorts, 'variants'>;
  settings: SettingsReader;
}) {
  const { db, clock, cart, buyBox, ports, settings } = deps;

  /** H1: a live link by its token, or 404 whatever the reason. */
  async function live(token: string): Promise<SharedCart> {
    const [row] = await db
      .select()
      .from(commerceSharedCarts)
      .where(eq(commerceSharedCarts.tokenHash, hashOf(token)));
    if (!row || row.revokedAt !== null || row.expiresAt <= clock.now()) throw gone();
    return row;
  }

  return {
    /** Snapshots the sharer's cart (variant and quantity) and answers its link's token, once. */
    async share(sharerId: string, note: string | null) {
      const lines = await cart.lines(sharerId);
      if (lines.length === 0) throw new AppError('CART_EMPTY', 422, 'Add something to share.');
      const maxLines = settings.at(SHARED_CART_LINES);
      if (lines.length > maxLines) {
        throw new AppError('CART_TOO_LARGE', 422, `A shared cart holds at most ${maxLines} lines.`);
      }
      const token = randomBytes(32).toString('base64url');
      const row = await db.transaction(async (tx) => {
        // One share at a time per sharer, so two at once cannot both take the last place.
        await tx.execute(
          sql`select pg_advisory_xact_lock(hashtext(${`commerce.shared_carts:${sharerId}`}))`,
        );
        const now = clock.now();
        const [count] = await tx
          .select({ n: sql<number>`count(*)::int` })
          .from(commerceSharedCarts)
          .where(
            and(
              eq(commerceSharedCarts.sharerId, sharerId),
              isNull(commerceSharedCarts.revokedAt),
              gt(commerceSharedCarts.expiresAt, now),
            ),
          );
        const live = settings.at(SHARED_CARTS_LIVE);
        if ((count?.n ?? 0) >= live) {
          throw new AppError(
            'TOO_MANY_SHARES',
            422,
            `At most ${live} links at once; revoke one first.`,
          );
        }
        const [inserted] = await tx
          .insert(commerceSharedCarts)
          .values({
            id: newId('shc'),
            sharerId,
            tokenHash: hashOf(token),
            lines: lines.map((l) => ({ variantId: l.variantId, quantity: l.quantity })),
            note: note?.trim() || null,
            expiresAt: new Date(now.getTime() + settings.at(SHARED_CART_DAYS, now) * DAY_MS),
            createdAt: now,
          })
          .returning();
        return inserted as SharedCart;
      });
      return { share: row, token };
    },

    /** The sharer's links, newest first (H4: opened and bought, never who). */
    mine: (sharerId: string) =>
      db
        .select()
        .from(commerceSharedCarts)
        .where(eq(commerceSharedCarts.sharerId, sharerId))
        .orderBy(desc(commerceSharedCarts.createdAt))
        .limit(100),

    async revoke(sharerId: string, id: string): Promise<SharedCart> {
      const [row] = await db
        .update(commerceSharedCarts)
        .set({ revokedAt: clock.now() })
        .where(
          and(
            eq(commerceSharedCarts.id, id),
            eq(commerceSharedCarts.sharerId, sharerId),
            isNull(commerceSharedCarts.revokedAt),
          ),
        )
        .returning();
      if (row) return row;
      const [current] = await db
        .select()
        .from(commerceSharedCarts)
        .where(and(eq(commerceSharedCarts.id, id), eq(commerceSharedCarts.sharerId, sharerId)));
      if (!current) throw new AppError('NOT_FOUND', 404, 'No such link.');
      return current;
    },

    /** H2: the link priced now at the recipient's place; the opening is recorded. */
    async open(token: string, place: CartPlace) {
      const share = await live(token);
      const now = clock.now();
      // In the row, so openings at the same moment are each counted (H4).
      await db
        .update(commerceSharedCarts)
        .set({
          firstOpenedAt: sql`coalesce(${commerceSharedCarts.firstOpenedAt}, ${now})`,
          lastOpenedAt: now,
          openedCount: sql`${commerceSharedCarts.openedCount} + 1`,
        })
        .where(eq(commerceSharedCarts.id, share.id));
      const facts = new Map(
        (await ports.variants(share.lines.map((l) => l.variantId))).map((v) => [v.id, v]),
      );
      const lines = [];
      for (const line of share.lines) {
        const variant = facts.get(line.variantId);
        const box = variant?.sellable
          ? await buyBox.forVariant({
              ...place,
              variantId: line.variantId,
              quantity: line.quantity,
            })
          : null;
        lines.push({ line, variant: variant ?? null, offer: box?.winner ?? null });
      }
      return { share, lines };
    },

    /**
     * H3: the lines copied into the taker's own cart (a line for the same variant takes the
     * shared quantity), each with its winning offer at their place; a line not sold there is
     * skipped and named. The take is recorded once per taker.
     */
    async take(token: string, customerId: string, place: CartPlace) {
      const share = await live(token);
      const skipped: { variantId: string; code: string }[] = [];
      for (const line of share.lines) {
        try {
          await cart.set(customerId, line, place);
        } catch (error) {
          if (!(error instanceof AppError) || error.status >= 500) throw error;
          skipped.push({ variantId: line.variantId, code: error.code });
        }
      }
      await db.transaction(async (tx) => {
        const [first] = await tx
          .insert(commerceSharedCartTakes)
          .values({ sharedCartId: share.id, customerId, takenAt: clock.now() })
          .onConflictDoNothing()
          .returning({ customerId: commerceSharedCartTakes.customerId });
        if (first) {
          // Counted once per taker; taking again only renews when it was taken.
          await tx
            .update(commerceSharedCarts)
            .set({ takenCount: sql`${commerceSharedCarts.takenCount} + 1` })
            .where(eq(commerceSharedCarts.id, share.id));
        } else {
          await tx
            .update(commerceSharedCartTakes)
            .set({ takenAt: clock.now() })
            .where(
              and(
                eq(commerceSharedCartTakes.sharedCartId, share.id),
                eq(commerceSharedCartTakes.customerId, customerId),
              ),
            );
        }
      });
      return { skipped };
    },
  };
}

/**
 * §3: a paid checkout marks bought the shares its customer took in the last `boughtWithinDays`
 * (a setting), other than their own; in the paying transaction.
 */
export async function markSharesBought(
  tx: Tx,
  customerId: string,
  now: Date,
  boughtWithinDays: number,
): Promise<void> {
  const takes = await tx
    .select({ id: commerceSharedCartTakes.sharedCartId })
    .from(commerceSharedCartTakes)
    .where(
      and(
        eq(commerceSharedCartTakes.customerId, customerId),
        gt(commerceSharedCartTakes.takenAt, new Date(now.getTime() - boughtWithinDays * DAY_MS)),
      ),
    );
  if (takes.length === 0) return;
  await tx
    .update(commerceSharedCarts)
    .set({ boughtAt: now })
    .where(
      and(
        inArray(
          commerceSharedCarts.id,
          takes.map((t) => t.id),
        ),
        isNull(commerceSharedCarts.boughtAt),
        ne(commerceSharedCarts.sharerId, customerId),
      ),
    );
}

export type SharedCarts = ReturnType<typeof createSharedCarts>;
