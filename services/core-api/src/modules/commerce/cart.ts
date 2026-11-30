// Carts (docs/design/marketplace-orders.md §2, §4, Q3): a signed-in customer's lines, one per
// variant, each an offer the customer chose (the buy box winner unless they picked another
// seller). Prices are never stored: the cart is priced on every read (checkout-pricing.ts), and a
// guest's browser cart is merged in once they sign in by OTP at checkout.
import { AppError, newId, type Clock } from '@platform/kernel';
import type { Db, Tx } from '@platform/outbox';
import { and, asc, eq, inArray } from 'drizzle-orm';
import { lockCart, trimLineSources } from './boq-lineage';
import type { BuyBoxService } from './buy-box';
import type { SettingsReader } from '../settings';
import { consignmentKey } from './checkout-rules';
import { CART_CONSIGNMENTS, CART_LINES, LINE_QUANTITY } from './settings';
import { commercePriceItems, onSale } from './schema';
import { commerceCartLines, type CartLine } from './schema-marketplace';

export interface CartLineInput {
  variantId: string;
  quantity: number;
  /** Another seller's offer of the variant; the buy box winner by default. */
  offerId?: string | undefined;
}

/** Where the default offer is picked for: the buy box needs a city (offers.md §1). */
export interface CartPlace {
  city: string;
  pincode: string | null;
}

const refused = (code: string, status: number, message: string) =>
  new AppError(code, status, message);

export function createCart(deps: {
  db: Db;
  clock: Clock;
  buyBox: BuyBoxService;
  settings: SettingsReader;
}) {
  const { db, clock, buyBox, settings } = deps;

  /** Reads and writes go through `exec`: a transaction when the merge is idempotent. */
  const lines = (customerId: string, exec: Db | Tx = db): Promise<CartLine[]> =>
    exec
      .select()
      .from(commerceCartLines)
      .where(eq(commerceCartLines.customerId, customerId))
      .orderBy(asc(commerceCartLines.createdAt), asc(commerceCartLines.id));

  /** The offer a line takes: the one named, if it sells this variant, else the buy box's. */
  async function offerFor(input: CartLineInput, place: CartPlace | null, exec: Db | Tx = db) {
    if (input.offerId) {
      const [offer] = await exec
        .select()
        .from(commercePriceItems)
        .where(eq(commercePriceItems.id, input.offerId));
      if (!offer || offer.variantId !== input.variantId || !onSale(offer)) {
        throw refused('NOT_OFFERED', 422, 'That seller does not offer this item now.');
      }
      return { id: offer.id, sellerOrgId: offer.sellerOrgId, locationId: offer.locationId };
    }
    if (!place) {
      throw refused('CITY_REQUIRED', 422, 'Say where to deliver, so the best offer can be picked.');
    }
    const box = await buyBox.forVariant({
      variantId: input.variantId,
      city: place.city,
      pincode: place.pincode,
      quantity: input.quantity,
    });
    if (!box.winner) throw refused('NOT_OFFERED', 422, 'No seller offers this item there now.');
    return {
      id: box.winner.offerId,
      sellerOrgId: box.winner.sellerOrgId,
      locationId: box.winner.locationId,
    };
  }

  /** Each line's consignment, from its offer (Q2). */
  async function keysOf(rows: readonly CartLine[], exec: Db | Tx = db) {
    if (rows.length === 0) return [];
    const offers = new Map(
      (
        await exec
          .select({
            id: commercePriceItems.id,
            sellerOrgId: commercePriceItems.sellerOrgId,
            locationId: commercePriceItems.locationId,
          })
          .from(commercePriceItems)
          .where(inArray(commercePriceItems.id, [...new Set(rows.map((r) => r.offerId))]))
      ).map((o) => [o.id, o]),
    );
    return rows.map((r) => {
      const o = offers.get(r.offerId);
      return {
        variantId: r.variantId,
        key: o ? consignmentKey(o.sellerOrgId, o.locationId) : r.offerId,
      };
    });
  }

  /**
   * One line set (added or changed): its quantity and the offer it takes, within the limits. Its
   * id answers, the same for the life of the line, so BOQ rows can name it (boq.md B8). Under the
   * customer's cart lock, in the caller's transaction or its own; a quantity below the line's BOQ
   * rows' units trims the newest of them (B10), so the line never holds less than its sources.
   */
  async function set(
    customerId: string,
    input: CartLineInput,
    place: CartPlace | null,
    exec: Db | Tx = db,
  ): Promise<{ lineId: string }> {
    const lineMax = settings.at(LINE_QUANTITY);
    if (!Number.isInteger(input.quantity) || input.quantity < 1 || input.quantity > lineMax) {
      throw refused('QUANTITY_INVALID', 422, `Order 1 to ${lineMax}.`);
    }
    if (exec === db) return db.transaction((tx) => setLocked(customerId, input, place, tx));
    return setLocked(customerId, input, place, exec as Tx);
  }

  async function setLocked(
    customerId: string,
    input: CartLineInput,
    place: CartPlace | null,
    exec: Tx,
  ): Promise<{ lineId: string }> {
    await lockCart(exec, customerId);
    const offer = await offerFor(input, place, exec);
    const others = await keysOf(
      (await lines(customerId, exec)).filter((l) => l.variantId !== input.variantId),
      exec,
    );
    const rows = [
      ...others,
      { variantId: input.variantId, key: consignmentKey(offer.sellerOrgId, offer.locationId) },
    ];
    // §2: lines from a few sellers' locations, at most one Logistics quote's worth (settings).
    const maxLines = settings.at(CART_LINES);
    if (rows.length > maxLines) {
      throw refused('CART_FULL', 422, `A cart holds at most ${maxLines} items.`);
    }
    const maxConsignments = settings.at(CART_CONSIGNMENTS);
    if (new Set(rows.map((r) => r.key)).size > maxConsignments) {
      throw refused(
        'CART_FULL',
        422,
        `A cart ships from at most ${maxConsignments} sellers' locations; check out first.`,
      );
    }
    const now = clock.now();
    const [line] = await exec
      .insert(commerceCartLines)
      .values({
        id: newId('ctl'),
        customerId,
        variantId: input.variantId,
        offerId: offer.id,
        quantity: input.quantity,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: [commerceCartLines.customerId, commerceCartLines.variantId],
        set: { offerId: offer.id, quantity: input.quantity, updatedAt: now },
      })
      .returning({ id: commerceCartLines.id });
    await trimLineSources(exec, line!.id, input.quantity);
    return { lineId: line!.id };
  }

  return {
    lines,
    set,

    remove: (customerId: string, variantId: string) =>
      db
        .delete(commerceCartLines)
        .where(
          and(
            eq(commerceCartLines.customerId, customerId),
            eq(commerceCartLines.variantId, variantId),
          ),
        ),

    /**
     * Q3: a guest's lines after they sign in. Quantities add to what the cart has; a line keeps
     * its offer unless the guest's names another. A line that cannot be offered is skipped and
     * reported, so the rest still merge. In `exec`'s transaction, so a retry under the same
     * Idempotency-Key replays rather than adding the quantities twice.
     */
    async merge(
      customerId: string,
      incoming: readonly CartLineInput[],
      place: CartPlace | null,
      exec: Db | Tx = db,
    ) {
      const skipped: { variantId: string; code: string }[] = [];
      for (const input of incoming) {
        const existing = (await lines(customerId, exec)).find(
          (l) => l.variantId === input.variantId,
        );
        const quantity = Math.min(
          input.quantity + (existing?.quantity ?? 0),
          settings.at(LINE_QUANTITY),
        );
        try {
          await set(
            customerId,
            { ...input, quantity, offerId: input.offerId ?? existing?.offerId },
            place,
            exec,
          );
        } catch (error) {
          if (!(error instanceof AppError) || error.status >= 500) throw error;
          skipped.push({ variantId: input.variantId, code: error.code });
        }
      }
      return { skipped };
    },
  };
}

export type Cart = ReturnType<typeof createCart>;
