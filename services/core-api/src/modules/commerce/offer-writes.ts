// How a save writes an offer's row (docs/design/offers.md §4, O9), and what it says of a count
// it kept out (§3.1, plan TD-08a): the columns a save sets, the row written or confirmed, and
// the shapes `offers.ts` answers with. Each function works in the caller's transaction.
import { AppError, newId } from '@platform/kernel';
import type { Tx } from '@platform/outbox';
import { and, eq, isNotNull } from 'drizzle-orm';
import type { OfferProblem, OfferTerms } from './offer-rules';
import { commercePriceItems, type Location, type Offer } from './schema';
import { countClock, NO_CLOCK, type CountSource, type CountStep } from './stock-rules';
import type { Actor } from './store';

/**
 * How a save's count arrived (§3.1): its movement source, and when its source saw it (when the
 * request reached us, if it does not say). The file, the API and Tally confirm a count they
 * repeat; Seller Hub's and Ops' form (`edit`) sends every term, so its repeat confirms nothing.
 */
export interface CountWrite {
  source: CountSource;
  observedAt?: Date | undefined;
}

/** A term a save kept out for being older than the offer's own (§3.1). */
export interface StaleTerm {
  term: 'stock' | 'price';
  observedAt: Date;
  /** The offer's newer time it lost to. */
  newerAt: Date;
}

export interface SaveResult {
  offer: Offer;
  outcome: 'created' | 'updated' | 'unchanged';
  stale: StaleTerm[];
}

/** A stale term as a file row's note (§3.1): the row's other terms were still saved. */
export const staleProblem = (stale: StaleTerm): OfferProblem => ({
  field: stale.term,
  code: `${stale.term}_stale`,
  message: `This ${stale.term} was seen at ${stale.observedAt.toISOString()}, before the offer's own of ${stale.newerAt.toISOString()}; it was not applied.`,
});

/** §3.1: the stock clock a save sets: a count's, none for an untracked offer, else as it is. */
export const clockOfSave = (
  step: CountStep,
  terms: OfferTerms,
  write: CountWrite,
  observedAt: Date,
  now: Date,
) =>
  step === 'apply' || step === 'confirm'
    ? countClock(write.source, observedAt, now)
    : terms.stock === null
      ? NO_CLOCK
      : {};

/** The columns a save sets, from its terms; reserved stays as checkouts left it. */
export const columnsOf = (terms: OfferTerms) => ({
  pricePaise: terms.pricePaise,
  mrpPaise: terms.mrpPaise,
  unit: terms.unit,
  leadDays: terms.leadDays,
  minQuantity: terms.minQuantity,
  maxQuantity: terms.maxQuantity,
  stockTracked: terms.stock !== null,
  stockOnHand: terms.stock ?? 0,
  lowStockThreshold: terms.lowStockThreshold,
  status: terms.status,
});
type Columns = ReturnType<typeof columnsOf>;

/** Whether the offer already has these terms (its clock is not a term). */
export const sameAs = (offer: Offer, next: Columns) =>
  (Object.keys(next) as (keyof Columns)[]).every((key) => offer[key] === next[key]);

const isUniqueViolation = (error: unknown) =>
  ((error as { cause?: { code?: string } }).cause ?? (error as { code?: string })).code === '23505';

/** M2: an item Ops took down is not listed again from another location around it. */
export async function refuseTakenDown(
  tx: Tx,
  sellerOrgId: string,
  variantId: string,
): Promise<void> {
  const [blocked] = await tx
    .select({ id: commercePriceItems.id })
    .from(commercePriceItems)
    .where(
      and(
        eq(commercePriceItems.sellerOrgId, sellerOrgId),
        eq(commercePriceItems.variantId, variantId),
        isNotNull(commercePriceItems.blockedAt),
      ),
    )
    .limit(1);
  if (blocked) {
    const message = 'Our team took this item down from your shop; write to us to list it again.';
    throw new AppError('OFFER_TAKEN_DOWN', 409, message, { offerId: blocked.id });
  }
}

/** The offer's row written: the existing one changed, or a new one at the location. */
export async function writeOffer(
  tx: Tx,
  target: { sellerOrgId: string; location: Location; variantId: string },
  existing: Offer | undefined,
  columns: Columns & Partial<Offer>,
  actor: Actor,
  now: Date,
): Promise<Offer> {
  if (existing) {
    const [row] = await tx
      .update(commercePriceItems)
      .set({ ...columns, updatedBy: actor.id, updatedAt: now })
      .where(eq(commercePriceItems.id, existing.id))
      .returning();
    return row!;
  }
  const [row] = await tx
    .insert(commercePriceItems)
    .values({
      ...columns,
      id: newId('cpi'),
      sellerOrgId: target.sellerOrgId,
      variantId: target.variantId,
      city: target.location.city,
      locationId: target.location.id,
      updatedBy: actor.id,
      createdAt: now,
      updatedAt: now,
    })
    .returning()
    .catch((error: unknown) => {
      // The same new offer saved at the same moment by another request.
      if (isUniqueViolation(error)) {
        throw new AppError('OFFER_CONFLICT', 409, 'This offer was just saved; try again.');
      }
      throw error;
    });
  return row!;
}

/**
 * §3.1: a connector repeating the offer's count: only the clock moves (the count is known right
 * as of its observation); the offer's terms, its edit time and its log are untouched.
 */
export async function confirmCount(
  tx: Tx,
  offer: Offer,
  stockClock: Partial<Offer>,
): Promise<Offer> {
  const [row] = await tx
    .update(commercePriceItems)
    .set(stockClock)
    .where(eq(commercePriceItems.id, offer.id))
    .returning();
  return row!;
}
