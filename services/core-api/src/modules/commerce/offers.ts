// Sellers' offers (docs/design/offers.md §2, §4): one offer per seller, variant and location,
// saved whole by the seller or Ops (O9) or loaded from a file row by row (O8). Stock changes write
// their movement (O3) and the low-stock step (O7) in the same transaction, audited. A count carries
// when its source saw it (§3.1, TD-08a): one older than what the offer knows is recorded, not
// applied, and the rest of the save goes ahead.
import { AppError, type Clock } from '@platform/kernel';
import type { Db, Tx } from '@platform/outbox';
import { and, asc, eq, inArray, isNotNull, sql } from 'drizzle-orm';
import type { Locations } from './locations';
import { readOfferCsv, type FileTerms } from './offer-csv';
import { mrpLevies, offerProblems, type OfferProblem, type OfferTerms } from './offer-rules';
import type { LevyCharge } from '../pricing';
import type { CommercePorts } from './ports';
import { commercePriceItems, type Location, type Offer } from './schema';
import type { Stock } from './stock';
import { countStep, observedWhen, stockBound, type CountStep } from './stock-rules';
import { firstFailure, type StockSyncs } from './stock-syncs';
import {
  clockOfSave,
  columnsOf,
  confirmCount,
  refuseTakenDown,
  sameAs,
  staleProblem,
  writeOffer,
  type CountWrite,
  type SaveResult,
  type StaleTerm,
} from './offer-writes';
import { offerChanges, offersChecked } from './offer-events';
import { priceSince, priceStateOf, recordOfferPrice } from './offer-prices';
import { orderStore, type Actor } from './store';
import type { SettingsReader } from '../settings';
import { LINE_QUANTITY, OFFER_DEFAULT_LEAD_DAYS, OFFER_MAX_LEAD_DAYS } from './settings';

export type { CountWrite, SaveResult, StaleTerm } from './offer-writes';

/**
 * Part of an offer's terms (docs/design/seller-api.md K5): stock on hand as an absolute count
 * (tracking it), the price excluding GST, the MRP (null clears it). Left out, a term keeps the
 * value the locked row has when the patch is applied.
 */
export interface OfferPatch {
  stock?: number | undefined;
  pricePaise?: bigint | undefined;
  mrpPaise?: bigint | null | undefined;
}

/** An offer's whole terms as its row holds them. */
export const termsOfOffer = (offer: Offer): OfferTerms => ({
  pricePaise: offer.pricePaise,
  mrpPaise: offer.mrpPaise,
  unit: offer.unit,
  leadDays: offer.leadDays,
  minQuantity: offer.minQuantity,
  maxQuantity: offer.maxQuantity,
  stock: offer.stockTracked ? offer.stockOnHand : null,
  lowStockThreshold: offer.lowStockThreshold,
  status: offer.status,
});

export interface OfferInput {
  variantId: string;
  locationId: string;
  terms: OfferTerms;
  /**
   * Whether `terms.stock` is a count the save brings (§3.1): true by default. False for a patch
   * without stock and for a form that sends back the count it showed: the offer keeps its own
   * on hand (a sale since is never undone), and nothing is applied or confirmed.
   */
  countGiven?: boolean | undefined;
}

/**
 * What Seller Hub's form showed (§3.1, TD-08a): the on hand it displayed (null: untracked) and
 * when it was drawn. A count equal to it is the form's echo, not a count; a different one is
 * the seller's count as of the drawing, so a sale recorded since makes it stale.
 */
export interface ShownStock {
  stock: number | null;
  at?: Date | undefined;
}

/** The reads a patch needs, made before its transaction (§3.1: none while row locks are held). */
export interface PatchTarget {
  sellerOrgId: string;
  seen: Offer;
  location: Location;
  taxes: MrpTaxes;
}

/**
 * What the MRP check (O10) holds a price to: the variant's GST rate (undefined when Pricing has
 * none) and the levies besides GST on its HSN in the offer's unit (R3-16; null when one cannot be
 * priced in it).
 */
interface MrpTaxes {
  gstRateBps: number | undefined;
  levies: readonly LevyCharge[] | null;
}

export type SyncOutcome = 'create' | 'update' | 'unchanged' | 'created' | 'updated' | 'failed';

export interface SyncResult {
  line: number;
  sku: string;
  locationCode: string;
  outcome: SyncOutcome;
  offerId: string | null;
  problems: OfferProblem[];
}

/** The most offers one answer lists; a seller's own list goes on from `offset` (routes-offers.ts). */
export const OFFERS_SHOWN = 500;
const LOW_STOCK_SHOWN = 200;

const invalid = (problems: OfferProblem[]) =>
  new AppError('OFFER_INVALID', 422, problems.map((p) => p.message).join(' '), { problems });

/** seller-hub.md S2: the seller is not approved for the variant's category. */
export const categoryNotApproved = (what = 'this item') =>
  new AppError(
    'CATEGORY_NOT_APPROVED',
    422,
    `The seller is not approved to sell ${what}'s category; ask for the category first.`,
  );

/** Whether a row is low now: tracked, with a threshold, and on hand at or below it. */
export const isLow = (offer: Offer) =>
  offer.stockTracked &&
  offer.lowStockThreshold !== null &&
  offer.stockOnHand <= offer.lowStockThreshold;

export function createOffers(deps: {
  db: Db;
  clock: Clock;
  ports: CommercePorts;
  locations: Locations;
  stock: Stock;
  syncs: StockSyncs;
  settings: SettingsReader;
}) {
  const { db, clock, ports, locations, stock, syncs } = deps;
  const { audit } = orderStore(db, clock);
  const changed = offerChanges(deps);
  /** Pricing's levies besides GST on an HSN in a unit (R3-16), for the MRP check (O10). */
  const levyPort = ports.levyCharges?.bind(ports);

  async function find(
    exec: Db | Tx,
    sellerOrgId: string,
    variantId: string,
    locationId: string,
    lock: boolean,
  ): Promise<Offer | undefined> {
    const query = exec
      .select()
      .from(commercePriceItems)
      .where(
        and(
          eq(commercePriceItems.sellerOrgId, sellerOrgId),
          eq(commercePriceItems.variantId, variantId),
          eq(commercePriceItems.locationId, locationId),
        ),
      );
    const [row] = lock ? await query.for('update') : await query;
    return row;
  }

  /**
   * The variant's GST rate and its levies besides GST in `unit` now (the MRP check, O10, R3-16;
   * the rate undefined when Pricing has none) and its category path (seller-hub.md S2); null for
   * an unknown variant.
   */
  async function rateOf(
    variantId: string,
    unit: string,
  ): Promise<{ taxes: MrpTaxes; categoryPath: string[] } | null> {
    const [variant] = await ports.variants([variantId]);
    if (!variant) return null;
    const now = clock.now();
    return {
      taxes: {
        gstRateBps: await ports.gstRateBps(variant.hsn, now),
        levies: await mrpLevies(levyPort, now)(variant.hsn, unit),
      },
      categoryPath: variant.categoryPath,
    };
  }

  /**
   * O9: the save in its transaction; `unchanged` when the terms are what the offer has. Its count
   * (§3.1) applies, confirms the offer's, or, observed before what the offer knows, is recorded
   * as superseded while the save's other terms still apply.
   */
  async function apply(
    tx: Tx,
    sellerOrgId: string,
    location: Location,
    input: OfferInput,
    taxes: MrpTaxes,
    actor: Actor,
    write: CountWrite,
  ): Promise<SaveResult> {
    const existing = await find(tx, sellerOrgId, input.variantId, location.id, true);
    if (!existing) await refuseTakenDown(tx, sellerOrgId, input.variantId);
    const now = clock.now();
    const observedAt = observedWhen(write.observedAt, now);
    const given = input.countGiven !== false || !existing;
    // No count given: the offer keeps the on hand it has under the lock (§3.1).
    const asked: OfferTerms = given
      ? input.terms
      : { ...input.terms, stock: termsOfOffer(existing!).stock };
    const step: CountStep = given
      ? countStep(existing, asked.stock, observedAt, write.source !== 'edit')
      : 'none';
    const terms: OfferTerms = step === 'stale' ? { ...asked, stock: existing!.stockOnHand } : asked;
    const problems = offerProblems(terms, {
      ...taxes,
      reserved: existing?.stockReserved ?? 0,
      maxLeadDays: deps.settings.at(OFFER_MAX_LEAD_DAYS),
      maxQuantity: deps.settings.at(LINE_QUANTITY),
    });
    if (problems.length > 0) throw invalid(problems);
    const stale =
      step === 'stale'
        ? [await supersedeCount(tx, existing!, input.terms.stock!, write, observedAt, actor)]
        : [];
    const next = columnsOf(terms);
    const stockClock = clockOfSave(step, terms, write, observedAt, now);
    if (existing && sameAs(existing, next)) {
      const offer = step === 'confirm' ? await confirmCount(tx, existing, stockClock) : existing;
      return { offer, outcome: 'unchanged', stale };
    }
    const saved = await writeOffer(
      tx,
      { sellerOrgId, location, variantId: input.variantId },
      existing,
      { ...next, ...stockClock },
      actor,
      now,
    );
    const counted = step === 'apply' ? observedAt : undefined;
    const offer = await afterWrite(tx, { saved, existing, location }, write, counted, actor);
    return { offer, outcome: existing ? 'updated' : 'created', stale };
  }

  /** §3.1: a count older than the offer's, recorded as superseded and answered as stale. */
  async function supersedeCount(
    tx: Tx,
    existing: Offer,
    proposed: number,
    write: CountWrite,
    observedAt: Date,
    actor: Actor,
  ): Promise<StaleTerm> {
    await stock.supersede(
      tx,
      existing,
      { kind: 'set', source: write.source, proposed, observedAt },
      actor,
    );
    return { term: 'stock', observedAt, newerAt: stockBound(existing)! };
  }

  /**
   * What follows a written save in its transaction: the price history (CP6), the movement (O3,
   * with the count's observation when one applied), search's change, the low-stock step (O7) and
   * the audit row.
   */
  async function afterWrite(
    tx: Tx,
    rows: { saved: Offer; existing: Offer | undefined; location: Location },
    write: CountWrite,
    countedAt: Date | undefined,
    actor: Actor,
  ): Promise<Offer> {
    const { saved, existing, location } = rows;
    // CP6 (consumer-protection-2026.md): the price history the prior price is read from.
    // A save reaches an open location only, so the offer's own state says whether it is on sale.
    await recordOfferPrice(tx, saved.id, priceStateOf(saved, location), saved.updatedAt);
    const onHandDelta = saved.stockOnHand - (existing?.stockOnHand ?? 0);
    await stock.record(
      tx,
      saved,
      { kind: 'set', source: write.source, onHandDelta, reservedDelta: 0, observedAt: countedAt },
      actor,
    );
    await changed(tx, [saved.variantId]);
    const offer = await stock.lowStock(tx, saved, actor);
    await audit(
      tx,
      actor,
      'commerce.offer.saved',
      { type: 'offer', id: offer.id },
      {
        sellerOrgId: saved.sellerOrgId,
        variantId: saved.variantId,
        locationId: location.id,
        source: write.source,
        pricePaise: String(saved.pricePaise),
        before: existing ? String(existing.pricePaise) : null,
        stock: saved.stockTracked ? saved.stockOnHand : null,
        stockObservedAt: countedAt?.toISOString() ?? null,
        status: saved.status,
      },
    );
    return offer;
  }

  /**
   * §3.1: a price a source observed before the offer took its price and MRP is kept out, and
   * recorded in the audit with both times; undefined when the patch has no price, says nothing of
   * when it was seen, or saw it later.
   */
  async function stalePrice(
    tx: Tx,
    offer: Offer,
    change: OfferPatch,
    write: CountWrite,
    actor: Actor,
  ): Promise<StaleTerm | undefined> {
    if (change.pricePaise === undefined && change.mrpPaise === undefined) return undefined;
    if (write.observedAt === undefined) return undefined;
    // The same price and MRP the offer has: nothing to keep out, whenever it was seen.
    const samePrice = change.pricePaise === undefined || change.pricePaise === offer.pricePaise;
    const sameMrp = change.mrpPaise === undefined || change.mrpPaise === offer.mrpPaise;
    if (samePrice && sameMrp) return undefined;
    const observedAt = observedWhen(write.observedAt, clock.now());
    const since = await priceSince(tx, offer.id);
    if (since === null || observedAt >= since) return undefined;
    await audit(
      tx,
      actor,
      'commerce.offer.price_superseded',
      { type: 'offer', id: offer.id },
      {
        source: write.source,
        pricePaise: change.pricePaise === undefined ? null : String(change.pricePaise),
        mrpPaise: change.mrpPaise == null ? null : String(change.mrpPaise),
        observedAt: observedAt.toISOString(),
        newerAt: since.toISOString(),
      },
    );
    return { term: 'price', observedAt, newerAt: since };
  }

  /** The offer a patch names (located, the seller's), its location open, and its MRP taxes. */
  async function patchTarget(sellerOrgId: string, offerId: string): Promise<PatchTarget> {
    await locations.requireSeller(sellerOrgId);
    const [seen] = await db
      .select()
      .from(commercePriceItems)
      .where(
        and(eq(commercePriceItems.id, offerId), eq(commercePriceItems.sellerOrgId, sellerOrgId)),
      );
    if (!seen || seen.locationId === null) throw new AppError('NOT_FOUND', 404, 'No such offer.');
    const location = await locations.ofSeller(sellerOrgId, seen.locationId);
    if (location.status !== 'active') {
      throw new AppError('LOCATION_CLOSED', 409, 'This location is closed; reopen it first.');
    }
    // A patch keeps the offer's unit: its levies are the ones in that unit (R3-16, O10).
    const facts = await rateOf(seen.variantId, seen.unit);
    if (facts === null) {
      throw new AppError('VARIANT_NOT_FOUND', 422, `Unknown variant: ${seen.variantId}.`);
    }
    if (!(await ports.mayOffer(sellerOrgId, facts.categoryPath))) {
      throw categoryNotApproved();
    }
    return { sellerOrgId, seen, location, taxes: facts.taxes };
  }

  /** K5: the patch merged into the offer's row as of its lock, then saved by `apply`. */
  async function patchIn(
    tx: Tx,
    target: PatchTarget,
    change: OfferPatch,
    actor: Actor,
    write: CountWrite,
  ): Promise<SaveResult> {
    const { sellerOrgId, seen, location, taxes } = target;
    // `apply` locks the row again in this transaction; reading it locked here first means the
    // terms below are the row's as of the lock, not as of the read in `patchTarget`.
    const current = await find(tx, sellerOrgId, seen.variantId, location.id, true);
    if (!current) throw new AppError('NOT_FOUND', 404, 'No such offer.');
    if (current.unit !== seen.unit) {
      // Saved in another unit meanwhile: its levies were read for the old one.
      throw new AppError('OFFER_CONFLICT', 409, 'This offer was just saved; try again.');
    }
    const price = await stalePrice(tx, current, change, write, actor);
    const terms: OfferTerms = {
      ...termsOfOffer(current),
      ...(change.stock !== undefined ? { stock: change.stock } : {}),
      ...(!price && change.pricePaise !== undefined ? { pricePaise: change.pricePaise } : {}),
      ...(!price && change.mrpPaise !== undefined ? { mrpPaise: change.mrpPaise } : {}),
    };
    const saved = await apply(
      tx,
      sellerOrgId,
      location,
      {
        variantId: current.variantId,
        locationId: location.id,
        terms,
        countGiven: change.stock !== undefined,
      },
      taxes,
      actor,
      write,
    );
    return price ? { ...saved, stale: [...saved.stale, price] } : saved;
  }

  /** One file row checked against the catalogue, the seller's locations and the offer (O8). */
  async function syncRow(
    sellerOrgId: string,
    row: { line: number; sku: string; locationCode: string; terms: FileTerms },
    context: {
      variantId?: string | undefined;
      location?: Location | undefined;
      gstRateBps: number | undefined;
      /** The variant's HSN, for its levies in the row's unit (R3-16, O10). */
      hsn?: string | undefined;
      /** The file's levy lookup: once per HSN and unit across its rows (`mrpLevies`). */
      levies: (hsn: string, unit: string) => Promise<readonly LevyCharge[] | null>;
      /** seller-hub.md S2: whether the seller may sell in the variant's category. */
      categoryApproved: boolean;
      /** §3.1: when the file's counts were taken, if the seller says. */
      observedAt?: Date | undefined;
    },
    dryRun: boolean,
    actor: Actor,
  ): Promise<SyncResult> {
    const base = { line: row.line, sku: row.sku, locationCode: row.locationCode };
    const problems: OfferProblem[] = [];
    if (!context.variantId) {
      problems.push({
        field: 'sku',
        code: 'sku_unknown',
        message: `${row.sku} is not in the catalogue.`,
      });
    } else if (!context.categoryApproved) {
      problems.push({
        field: 'sku',
        code: 'category_not_approved',
        message: `${row.sku} is in a category this seller is not approved for.`,
      });
    }
    if (!context.location) {
      problems.push({
        field: 'location_code',
        code: 'location_unknown',
        message: `This seller has no location ${row.locationCode}.`,
      });
    } else if (context.location.status !== 'active') {
      problems.push({
        field: 'location_code',
        code: 'location_closed',
        message: `${row.locationCode} is closed; reopen it first.`,
      });
    }
    if (problems.length > 0) return { ...base, outcome: 'failed', offerId: null, problems };
    const location = context.location!;
    const variantId = context.variantId!;
    const existing = await find(db, sellerOrgId, variantId, location.id, false);
    const fileTerms: OfferTerms = { ...row.terms, unit: row.terms.unit ?? existing?.unit ?? 'NOS' };
    const taxes: MrpTaxes = {
      gstRateBps: context.gstRateBps,
      levies: context.hsn ? await context.levies(context.hsn, fileTerms.unit) : [],
    };
    const write: CountWrite = { source: 'sync', observedAt: context.observedAt };
    try {
      if (dryRun) {
        // §3.1: a dry run says which counts would be kept out, as the run itself would.
        const observedAt = observedWhen(write.observedAt, clock.now());
        const step = countStep(existing, fileTerms.stock, observedAt, true);
        const terms = step === 'stale' ? { ...fileTerms, stock: existing!.stockOnHand } : fileTerms;
        const found = offerProblems(terms, {
          ...taxes,
          reserved: existing?.stockReserved ?? 0,
          maxLeadDays: deps.settings.at(OFFER_MAX_LEAD_DAYS),
          maxQuantity: deps.settings.at(LINE_QUANTITY),
        });
        if (found.length > 0) throw invalid(found);
        const outcome = !existing
          ? 'create'
          : sameAs(existing, columnsOf(terms))
            ? 'unchanged'
            : 'update';
        const notes =
          step === 'stale'
            ? [staleProblem({ term: 'stock', observedAt, newerAt: stockBound(existing!)! })]
            : [];
        return { ...base, outcome, offerId: existing?.id ?? null, problems: notes };
      }
      const saved = await db.transaction((tx) =>
        apply(
          tx,
          sellerOrgId,
          location,
          { variantId, locationId: location.id, terms: fileTerms },
          taxes,
          actor,
          write,
        ),
      );
      return {
        ...base,
        outcome: saved.outcome,
        offerId: saved.offer.id,
        problems: saved.stale.map(staleProblem),
      };
    } catch (error) {
      if (!(error instanceof AppError)) throw error;
      const details = error.details as { problems?: OfferProblem[] } | undefined;
      return {
        ...base,
        outcome: 'failed',
        offerId: existing?.id ?? null,
        problems: details?.problems ?? [{ field: 'row', code: error.code, message: error.message }],
      };
    }
  }

  return {
    isLow,

    /**
     * A seller's offers, city-wide and located; with `lowStock` alone, every seller's low; with
     * `variantIds`, every seller's offers of those variants (Ops' product page, R1-48); with `ids`,
     * those offers (sponsored-placement.md §4).
     */
    async list(filter: {
      sellerOrgId?: string | undefined;
      locationId?: string | undefined;
      lowStock?: boolean | undefined;
      variantIds?: readonly string[] | undefined;
      ids?: readonly string[] | undefined;
      /** A seller's list by pages: rows to skip, and how many to answer (at most OFFERS_SHOWN + 1). */
      offset?: number | undefined;
      limit?: number | undefined;
    }): Promise<Offer[]> {
      if (filter.ids?.length === 0) return [];
      return db
        .select()
        .from(commercePriceItems)
        .where(
          and(
            filter.sellerOrgId ? eq(commercePriceItems.sellerOrgId, filter.sellerOrgId) : undefined,
            filter.locationId ? eq(commercePriceItems.locationId, filter.locationId) : undefined,
            filter.variantIds
              ? inArray(commercePriceItems.variantId, [...filter.variantIds])
              : undefined,
            filter.ids ? inArray(commercePriceItems.id, [...filter.ids]) : undefined,
            filter.lowStock
              ? and(
                  eq(commercePriceItems.stockTracked, true),
                  isNotNull(commercePriceItems.lowStockThreshold),
                  sql`${commercePriceItems.stockOnHand} <= ${commercePriceItems.lowStockThreshold}`,
                )
              : undefined,
          ),
        )
        .orderBy(
          asc(commercePriceItems.sellerOrgId),
          asc(commercePriceItems.city),
          asc(commercePriceItems.variantId),
          asc(commercePriceItems.id),
        )
        .limit(
          filter.limit ??
            (filter.sellerOrgId || filter.variantIds || filter.ids
              ? OFFERS_SHOWN
              : LOW_STOCK_SHOWN),
        )
        .offset(filter.offset ?? 0);
    },

    /**
     * M2: Ops take an offer down with a reason, or restore it (`reason` null); audited. The
     * seller's own status is untouched, so a restored offer is on sale again only if active.
     */
    async block(id: string, reason: string | null, actor: Actor): Promise<Offer> {
      const blocked = await db.transaction(async (tx) => {
        const [current] = await tx
          .select()
          .from(commercePriceItems)
          .where(eq(commercePriceItems.id, id))
          .for('update');
        if (!current) throw new AppError('NOT_FOUND', 404, 'No such offer.');
        if ((current.blockedAt !== null) === (reason !== null)) {
          const message = reason ? 'This offer is already taken down.' : 'This offer is on sale.';
          throw new AppError('INVALID_TRANSITION', 409, message);
        }
        const now = clock.now();
        const [row] = await tx
          .update(commercePriceItems)
          .set(
            reason
              ? { blockedAt: now, blockedBy: actor.id, blockReason: reason }
              : { blockedAt: null, blockedBy: null, blockReason: null },
          )
          .where(eq(commercePriceItems.id, id))
          .returning();
        // CP6: taken down, its price is one nobody can buy at; restored, it may be again.
        const place = row!.locationId
          ? (await locations.byIds([row!.locationId])).get(row!.locationId)
          : null;
        await recordOfferPrice(tx, row!.id, priceStateOf(row!, place), now);
        await changed(tx, [current.variantId]);
        await audit(
          tx,
          actor,
          reason ? 'commerce.offer.blocked' : 'commerce.offer.unblocked',
          { type: 'offer', id },
          { sellerOrgId: current.sellerOrgId, variantId: current.variantId, reason },
        );
        return row!;
      });
      // A taken-down offer's price flags clear; a restored one is checked again.
      await offersChecked(ports, [blocked.id]);
      return blocked;
    },

    /** A seller's own offer; another seller's looks absent (O9). */
    async ofSeller(sellerOrgId: string, id: string): Promise<Offer> {
      const [row] = await db
        .select()
        .from(commercePriceItems)
        .where(and(eq(commercePriceItems.id, id), eq(commercePriceItems.sellerOrgId, sellerOrgId)));
      if (!row) throw new AppError('NOT_FOUND', 404, 'No such offer.');
      return row;
    },

    async get(id: string): Promise<Offer> {
      const [row] = await db.select().from(commercePriceItems).where(eq(commercePriceItems.id, id));
      if (!row) throw new AppError('NOT_FOUND', 404, 'No such offer.');
      return row;
    },

    /**
     * §4: one offer saved whole at one of the seller's open locations. `shown` is what Seller
     * Hub's form displayed (§3.1): its echoed count is not a count, a new one dates from the form.
     */
    async save(sellerOrgId: string, input: OfferInput, actor: Actor, shown?: ShownStock) {
      await locations.requireSeller(sellerOrgId);
      const location = await locations.ofSeller(sellerOrgId, input.locationId);
      if (location.status !== 'active') {
        throw new AppError('LOCATION_CLOSED', 409, 'This location is closed; reopen it first.');
      }
      const facts = await rateOf(input.variantId, input.terms.unit);
      if (facts === null) {
        throw new AppError('VARIANT_NOT_FOUND', 422, `Unknown variant: ${input.variantId}.`);
      }
      if (!(await ports.mayOffer(sellerOrgId, facts.categoryPath))) {
        throw categoryNotApproved();
      }
      const echoed = shown !== undefined && shown.stock === input.terms.stock;
      const write: CountWrite = { source: 'edit', observedAt: shown?.at };
      const asked: OfferInput = { ...input, countGiven: !echoed };
      const saved = await db.transaction((tx) =>
        apply(tx, sellerOrgId, location, asked, facts.taxes, actor, write),
      );
      await offersChecked(ports, [saved.offer.id]);
      return saved;
    },

    /**
     * A part of one of the seller's located offers (seller-api.md K5): the row is locked and the
     * given terms merged into what it holds then, so a sale or another change made meanwhile is
     * never written back over. The same checks, movement and audit as a whole save; a term its
     * source saw before the offer's own is kept out (§3.1). `write` names the connector (the API,
     * Tally; an edit when left out).
     */
    async patch(
      sellerOrgId: string,
      offerId: string,
      change: OfferPatch,
      actor: Actor,
      write: CountWrite = { source: 'edit' },
    ): Promise<SaveResult> {
      const target = await patchTarget(sellerOrgId, offerId);
      return db.transaction((tx) => patchIn(tx, target, change, actor, write));
    },

    /**
     * `patch` in two steps for a caller with its own transaction (the seller API's batch, which
     * keeps an Idempotency-Key's result with it): every read before the transaction opens, so it
     * never waits on the pool while it holds row locks (§3.1); then the save in the transaction.
     */
    preparePatch: patchTarget,
    patchPrepared: patchIn,

    /**
     * O8, §4: a seller's file, one result per row. A dry run only checks; otherwise each valid
     * row is applied in its own transaction, so a bad row never blocks the rest, and a file
     * applied again leaves every row it already applied unchanged. `observedAt` is when the
     * file's counts were taken (§3.1; when it arrived, if not given). A run that is not a dry run
     * is recorded as the seller's file connector's (clean, or failed with its first refusal).
     */
    async sync(sellerOrgId: string, csv: string, dryRun: boolean, actor: Actor, observedAt?: Date) {
      await locations.requireSeller(sellerOrgId);
      const file = readOfferCsv(
        csv,
        Math.min(deps.settings.at(OFFER_DEFAULT_LEAD_DAYS), deps.settings.at(OFFER_MAX_LEAD_DAYS)),
      );
      if (file.problems.length > 0) {
        if (!dryRun) await syncs.record(sellerOrgId, 'file', { code: 'SYNC_FILE_INVALID' });
        throw new AppError('SYNC_FILE_INVALID', 422, file.problems[0]!.message, {
          problems: file.problems,
        });
      }
      const skus = [...new Set(file.rows.map((r) => r.sku))];
      const [variantIds, sellerLocations] = await Promise.all([
        ports.variantIdsBySku(skus),
        locations.list(sellerOrgId),
      ]);
      const byCode = new Map(sellerLocations.map((l) => [l.code, l]));
      // One GST rate per HSN, for the MRP check (O10).
      const facts = await ports.variants([...new Set(variantIds.values())]);
      const now = clock.now();
      const byHsn = new Map<string, number | undefined>();
      for (const hsn of new Set(facts.map((v) => v.hsn))) {
        byHsn.set(hsn, await ports.gstRateBps(hsn, now));
      }
      const rates = new Map(facts.map((v) => [v.id, byHsn.get(v.hsn)]));
      const hsnOf = new Map(facts.map((v) => [v.id, v.hsn]));
      // R3-16: the levies on each HSN in each unit the file names, asked once each (O10).
      const levies = mrpLevies(levyPort, now);
      // seller-hub.md S2: asked once per category in the file.
      const byCategory = new Map<string, boolean>();
      for (const v of facts) {
        if (!byCategory.has(v.categoryId)) {
          byCategory.set(v.categoryId, await ports.mayOffer(sellerOrgId, v.categoryPath));
        }
      }
      const approved = new Map(facts.map((v) => [v.id, byCategory.get(v.categoryId) === true]));
      const results: SyncResult[] = [];
      for (const row of file.rows) {
        if (!row.terms) {
          results.push({
            line: row.line,
            sku: row.sku,
            locationCode: row.locationCode,
            outcome: 'failed',
            offerId: null,
            problems: row.problems,
          });
          continue;
        }
        results.push(
          await syncRow(
            sellerOrgId,
            { ...row, terms: row.terms },
            {
              variantId: variantIds.get(row.sku),
              location: byCode.get(row.locationCode),
              gstRateBps: rates.get(variantIds.get(row.sku) ?? ''),
              hsn: hsnOf.get(variantIds.get(row.sku) ?? ''),
              levies,
              categoryApproved: approved.get(variantIds.get(row.sku) ?? '') === true,
              observedAt,
            },
            dryRun,
            actor,
          ),
        );
      }
      if (!dryRun) {
        await offersChecked(
          ports,
          results.flatMap((r) =>
            r.offerId && (r.outcome === 'created' || r.outcome === 'updated') ? [r.offerId] : [],
          ),
        );
        const failed = (r: SyncResult) =>
          r.outcome === 'failed' ? (r.problems[0]?.code ?? 'failed') : null;
        await syncs.record(sellerOrgId, 'file', firstFailure(results, failed));
      }
      return results;
    },
  };
}

export type Offers = ReturnType<typeof createOffers>;
