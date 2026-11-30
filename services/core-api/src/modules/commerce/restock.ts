// Restock suggestions and draft purchases (docs/design/restock-suggestions.md; plan TD-22).
// A suggestion is read, never stored: the supplier's tracked offers, their `sold` and `restocked`
// movements by India day over this window and the one before, their first movement, units of
// branch transfers on the way and units on its drafts, put through the pure formula (R3). A
// draft is a record a person edits and marks placed, closed or discarded; nothing here buys,
// sends or moves stock (RS2). Everything is read and written by seller organisation (RS4).
import { AppError, newId, type Clock } from '@platform/kernel';
import type { Db, Tx } from '@platform/outbox';
import { and, asc, desc, eq, gte, inArray, sql } from 'drizzle-orm';
import type { SettingsReader } from '../settings';
import type { CommercePorts } from './ports';
import {
  byUrgency,
  draftProblem,
  DRAFTS_SHOWN,
  editedLines,
  isRefusal,
  OFFERS_WEIGHED,
  RESTOCK_DRAFT,
  suggest,
  wholeDays,
  wordsProblem,
  type DaySales,
  type DraftInput,
  type DraftLine,
  type Refusal,
  type RestockStatus,
  type RestockTerms,
  type Suggestion,
} from './restock-rules';
import {
  RESTOCK_COVER_DAYS,
  RESTOCK_ENABLED,
  RESTOCK_LEAD_TIME_DAYS,
  RESTOCK_MIN_HISTORY_DAYS,
  RESTOCK_MIN_SALE_DAYS,
  RESTOCK_ONE_OFF_SHARE_PCT,
  RESTOCK_OPEN_DRAFTS_MAX,
  RESTOCK_PLACED_COUNTS_DAYS,
  RESTOCK_SAFETY_DAYS,
  RESTOCK_WINDOW_DAYS,
} from './restock-settings';
import {
  commerceLocations,
  commercePriceItems,
  commerceStockMovements,
  type Offer,
} from './schema';
import { commerceRestockDrafts, type RestockDraft } from './schema-restock';
import { commerceStockTransfers } from './schema-transfers';
import { orderStore, type Actor } from './store';

/** A supplier's settings for its suggestions, as Seller Hub shows them. */
export interface RestockSettings extends RestockTerms {
  enabled: boolean;
  placedCountsDays: number;
  openDraftsMax: number;
}

/** One tracked offer's suggestion. */
export interface OfferSuggestion extends Suggestion {
  offerId: string;
  variantId: string;
  locationId: string | null;
  /** The product and its address by name, so the page needs no other list (R12). */
  title: string;
  sku: string;
  locationCode: string | null;
  /** R4: its units on drafts not yet placed; shown, never counted. */
  drafted: number;
}

export interface EditDraft extends DraftInput {
  version: number;
}

type Exec = Db | Tx;

const DAY_MS = 24 * 60 * 60 * 1000;
/** R2: days are India's. A literal, so the select's and the grouping's expressions are one. */
const ZONE = sql.raw(`'Asia/Kolkata'`);

const d = commerceRestockDrafts;
const m = commerceStockMovements;
const notFound = () => new AppError('NOT_FOUND', 404, 'No such draft.');
const thrown = (refusal: Refusal) => new AppError(refusal.code, refusal.status, refusal.message);
const done = (draft: RestockDraft) =>
  new AppError('RESTOCK_DRAFT_DONE', 409, `This draft is already ${draft.status}.`);
const target = (id: string) => ({ type: 'restock_draft', id });
const trimmed = (text: string | null | undefined) => text?.trim() || null;
const add = (map: Map<string, number>, key: string, units: number) =>
  map.set(key, (map.get(key) ?? 0) + units);
const unitsOf = (lines: readonly DraftLine[]) =>
  lines.reduce((total, line) => total + line.quantity, 0);

/**
 * R2: each offer's units sold and back on the shelf, by India day inside the window; the window
 * before it comes as one row an offer (day ''), as only its total is shown (R7).
 */
async function salesOf(exec: Exec, ids: readonly string[], windowDays: number, now: Date) {
  const start = new Date(now.getTime() - windowDays * DAY_MS);
  const before = new Date(now.getTime() - 2 * windowDays * DAY_MS);
  const current = sql<boolean>`${m.createdAt} >= ${start.toISOString()}::timestamptz`;
  const day = sql<string>`case when ${m.createdAt} >= ${start.toISOString()}::timestamptz then to_char((${m.createdAt} at time zone ${ZONE})::date, 'YYYY-MM-DD') else '' end`;
  const rows = await exec
    .select({
      offerId: m.offerId,
      current,
      day,
      // Sums of integers are bigint: read as such, never cast down.
      sold: sql<string>`coalesce(sum(-${m.onHandDelta}) filter (where ${m.kind} = 'sold'), 0)`,
      returned: sql<string>`coalesce(sum(${m.onHandDelta}) filter (where ${m.kind} = 'restocked'), 0)`,
    })
    .from(m)
    .where(
      and(
        inArray(m.offerId, [...ids]),
        inArray(m.kind, ['sold', 'restocked']),
        gte(m.createdAt, before),
      ),
    )
    // By position: the same expression with its own parameters would not match the select's.
    .groupBy(sql`1`, sql`2`, sql`3`);
  const days = new Map<string, DaySales[]>();
  const previous = new Map<string, number>();
  for (const row of rows) {
    const sold = Number(row.sold);
    const returned = Number(row.returned);
    if (!row.current) {
      add(previous, row.offerId, sold - returned);
      continue;
    }
    const list = days.get(row.offerId) ?? [];
    list.push({ day: row.day, sold, returned });
    days.set(row.offerId, list);
  }
  return { days, previous };
}

/** Each offer's first stock movement: one index probe an offer, never its whole history. */
async function firstMovements(exec: Exec, ids: readonly string[]) {
  const rows = await exec
    .select({
      offerId: commercePriceItems.id,
      first: sql<
        Date | string | null
      >`(select min(sm."created_at") from "commerce_stock_movements" sm where sm."offer_id" = "commerce_price_items"."id")`,
    })
    .from(commercePriceItems)
    .where(inArray(commercePriceItems.id, [...ids]));
  return new Map(rows.flatMap((row) => (row.first ? [[row.offerId, new Date(row.first)]] : [])));
}

/** R4: units of the seller's branch transfers on the way, by the offer they go to. */
async function inTransitTo(exec: Exec, sellerOrgId: string) {
  const t = commerceStockTransfers;
  const rows = await exec
    .select({ offerId: t.toOfferId, units: sql<string>`sum(${t.quantity})` })
    .from(t)
    .where(and(eq(t.sellerOrgId, sellerOrgId), eq(t.status, 'in_transit')))
    .groupBy(t.toOfferId);
  return new Map(rows.map((row) => [row.offerId, Number(row.units)]));
}

/**
 * R4: by offer, units on the seller's placed drafts still counted as coming, and units on its
 * drafts not yet placed; summed in the database, a placed draft past its days never read.
 */
async function onDrafts(exec: Exec, sellerOrgId: string, countsDays: number, now: Date) {
  const cutoff = new Date(now.getTime() - countsDays * DAY_MS).toISOString();
  const result = await exec.execute(
    sql`select r."status" as "status", l."offerId" as "offer_id", sum(l."quantity") as "units"
      from "commerce_restock_drafts" r
      cross join lateral jsonb_to_recordset(r."lines") as l("offerId" text, "quantity" int)
      where r."seller_org_id" = ${sellerOrgId}
        and (r."status" = 'draft' or (r."status" = 'placed' and r."placed_at" >= ${cutoff}::timestamptz))
      group by 1, 2`,
  );
  const placed = new Map<string, number>();
  const drafted = new Map<string, number>();
  for (const row of result.rows as { status: string; offer_id: string; units: string }[]) {
    (row.status === 'placed' ? placed : drafted).set(row.offer_id, Number(row.units));
  }
  return { placed, drafted };
}

export function createRestock(deps: {
  db: Db;
  clock: Clock;
  settings: SettingsReader;
  ports: Pick<CommercePorts, 'variants'>;
}) {
  const { db, clock, settings, ports } = deps;
  const { audit } = orderStore(db, clock);

  /** The supplier's settings now (R10 and §5). */
  function terms(sellerOrgId: string, at = clock.now()): RestockSettings {
    const party = `party:${sellerOrgId}`;
    return {
      enabled: settings.at(RESTOCK_ENABLED, at, party),
      windowDays: settings.at(RESTOCK_WINDOW_DAYS, at, party),
      leadTimeDays: settings.at(RESTOCK_LEAD_TIME_DAYS, at, party),
      safetyDays: settings.at(RESTOCK_SAFETY_DAYS, at, party),
      coverDays: settings.at(RESTOCK_COVER_DAYS, at, party),
      minHistoryDays: settings.at(RESTOCK_MIN_HISTORY_DAYS, at, party),
      minSaleDays: settings.at(RESTOCK_MIN_SALE_DAYS, at, party),
      oneOffSharePct: settings.at(RESTOCK_ONE_OFF_SHARE_PCT, at, party),
      placedCountsDays: settings.at(RESTOCK_PLACED_COUNTS_DAYS, at, party),
      openDraftsMax: settings.at(RESTOCK_OPEN_DRAFTS_MAX, at, party),
    };
  }

  /** The offers' products and addresses by name. */
  async function named(exec: Exec, offers: readonly Offer[]) {
    const variants = new Map(
      (await ports.variants([...new Set(offers.map((o) => o.variantId))])).map((v) => [v.id, v]),
    );
    const placeIds = [...new Set(offers.flatMap((o) => (o.locationId ? [o.locationId] : [])))];
    const places =
      placeIds.length === 0
        ? []
        : await exec
            .select({ id: commerceLocations.id, code: commerceLocations.code })
            .from(commerceLocations)
            .where(inArray(commerceLocations.id, placeIds));
    const codes = new Map(places.map((p) => [p.id, p.code]));
    return (offer: Offer) => {
      const variant = variants.get(offer.variantId);
      return {
        title: variant?.title ?? '',
        sku: variant?.sku ?? '',
        locationCode: offer.locationId ? (codes.get(offer.locationId) ?? null) : null,
      };
    };
  }

  /**
   * R1 to R7: the suggestion for each of these tracked offers of the seller, with its figures.
   * The caller has already narrowed `offers` to the seller's own. One query after another:
   * `exec` may be a transaction, whose one connection runs one query at a time.
   */
  async function weigh(
    exec: Exec,
    sellerOrgId: string,
    offers: readonly Offer[],
    supplier: RestockSettings,
    now: Date,
  ): Promise<OfferSuggestion[]> {
    if (offers.length === 0) return [];
    const ids = offers.map((o) => o.id);
    const sales = await salesOf(exec, ids, supplier.windowDays, now);
    const first = await firstMovements(exec, ids);
    const inTransit = await inTransitTo(exec, sellerOrgId);
    const drafts = await onDrafts(exec, sellerOrgId, supplier.placedCountsDays, now);
    const nameOf = await named(exec, offers);

    return offers.map((offer) => {
      const began = first.get(offer.id);
      const suggestion = suggest(
        {
          onHand: offer.stockOnHand,
          held: offer.stockReserved,
          inTransit: inTransit.get(offer.id) ?? 0,
          placed: drafts.placed.get(offer.id) ?? 0,
          historyDays: began ? wholeDays(began, now) : null,
          days: sales.days.get(offer.id) ?? [],
          previousNetSold: Math.max(0, sales.previous.get(offer.id) ?? 0),
        },
        supplier,
      );
      return {
        offerId: offer.id,
        variantId: offer.variantId,
        locationId: offer.locationId,
        ...nameOf(offer),
        drafted: drafts.drafted.get(offer.id) ?? 0,
        ...suggestion,
      };
    });
  }

  /** The seller's own draft under a row lock; another seller's is absent (RS4). */
  async function lockDraft(tx: Tx, sellerOrgId: string, draftId: string): Promise<RestockDraft> {
    const [row] = await tx
      .select()
      .from(d)
      .where(and(eq(d.id, draftId), eq(d.sellerOrgId, sellerOrgId)))
      .for('update');
    if (!row) throw notFound();
    return row;
  }

  /** R12: no more open drafts than the supplier's limit, counted under a lock on the seller. */
  async function assertRoom(tx: Tx, sellerOrgId: string, max: number) {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtext(${`commerce.restock:${sellerOrgId}`}))`,
    );
    const [row] = await tx
      .select({ open: sql<string>`count(*)` })
      .from(d)
      .where(and(eq(d.sellerOrgId, sellerOrgId), inArray(d.status, ['draft', 'placed'])));
    if (Number(row?.open ?? 0) >= max) {
      throw new AppError(
        'RESTOCK_DRAFTS_FULL',
        409,
        `You have ${max} drafts open; close or discard one before starting another.`,
      );
    }
  }

  /** The seller's own tracked offers a draft names; another seller's is absent. */
  async function draftOffers(tx: Tx, sellerOrgId: string, input: DraftInput) {
    const offers = await tx
      .select()
      .from(commercePriceItems)
      .where(
        and(
          eq(commercePriceItems.sellerOrgId, sellerOrgId),
          inArray(
            commercePriceItems.id,
            input.lines.map((l) => l.offerId),
          ),
        ),
      );
    if (offers.length !== input.lines.length) {
      throw new AppError('NOT_FOUND', 404, 'No such offer.');
    }
    if (!offers.every((o) => o.stockTracked)) {
      throw new AppError(
        'STOCK_UNTRACKED',
        409,
        'Track a product’s stock before drafting a purchase of it.',
      );
    }
    return offers;
  }

  /** R9: one step along the draft's states, audited; a draft moved on answers `RESTOCK_DRAFT_DONE`. */
  async function step(
    sellerOrgId: string,
    draftId: string,
    to: Exclude<RestockStatus, 'draft'>,
    actor: Actor,
    words: { reference?: string | null | undefined } = {},
  ): Promise<RestockDraft> {
    const wrong = wordsProblem(words);
    if (wrong) throw thrown(wrong);
    return db.transaction(async (tx) => {
      const draft = await lockDraft(tx, sellerOrgId, draftId);
      if (!RESTOCK_DRAFT.can(draft.status, to)) throw done(draft);
      const now = clock.now();
      const reference = trimmed(words.reference);
      const [row] = await tx
        .update(d)
        .set({
          status: to,
          ...(to === 'placed' ? { placedBy: actor.id, placedAt: now } : {}),
          ...(to === 'placed' && reference ? { reference } : {}),
          ...(to === 'closed' ? { closedBy: actor.id, closedAt: now } : {}),
          ...(to === 'discarded' ? { discardedBy: actor.id, discardedAt: now } : {}),
          version: draft.version + 1,
          updatedAt: now,
        })
        .where(eq(d.id, draft.id))
        .returning();
      await audit(tx, actor, `commerce.restock_draft.${to}`, target(draft.id), {
        lines: draft.lines.length,
      });
      return row!;
    });
  }

  return {
    terms,

    /**
     * R1, R12: each of the seller's tracked offers with its suggestion, those to order first,
     * and whether it has more than were weighed; none while the switch is off (R10).
     * Optionally at one address.
     */
    async suggestions(
      sellerOrgId: string,
      filter: { locationId?: string | undefined } = {},
      at = clock.now(),
    ): Promise<{ suggestions: OfferSuggestion[]; truncated: boolean }> {
      const supplier = terms(sellerOrgId, at);
      if (!supplier.enabled) return { suggestions: [], truncated: false };
      const offers = await db
        .select()
        .from(commercePriceItems)
        .where(
          and(
            eq(commercePriceItems.sellerOrgId, sellerOrgId),
            eq(commercePriceItems.stockTracked, true),
            filter.locationId ? eq(commercePriceItems.locationId, filter.locationId) : undefined,
          ),
        )
        .orderBy(asc(commercePriceItems.id))
        .limit(OFFERS_WEIGHED + 1);
      const weighed = await weigh(db, sellerOrgId, offers.slice(0, OFFERS_WEIGHED), supplier, at);
      return { suggestions: byUrgency(weighed), truncated: offers.length > OFFERS_WEIGHED };
    },

    /** R12: the seller's latest drafts, those still open first. */
    async drafts(sellerOrgId: string): Promise<RestockDraft[]> {
      return db
        .select()
        .from(d)
        .where(eq(d.sellerOrgId, sellerOrgId))
        .orderBy(
          sql`case ${d.status} when 'draft' then 0 when 'placed' then 1 else 2 end`,
          desc(d.createdAt),
          desc(d.id),
        )
        .limit(DRAFTS_SHOWN);
    },

    /**
     * R8: a draft from the person's chosen offers and units, in the caller's transaction (the
     * route's, which keeps an Idempotency-Key's answer with it). Each line keeps the suggestion
     * worked out now, its figures and the product's name (RS5). Another seller's offer is absent.
     */
    async startIn(
      tx: Tx,
      sellerOrgId: string,
      input: DraftInput,
      actor: Actor,
    ): Promise<RestockDraft> {
      const now = clock.now();
      const supplier = terms(sellerOrgId, now);
      if (!supplier.enabled) {
        throw new AppError(
          'RESTOCK_OFF',
          409,
          'Restock suggestions are not switched on for your business; ask us to switch them on.',
        );
      }
      const wrong = draftProblem(input);
      if (wrong) throw thrown(wrong);
      const offers = await draftOffers(tx, sellerOrgId, input);
      await assertRoom(tx, sellerOrgId, supplier.openDraftsMax);
      const weighed = new Map(
        (await weigh(tx, sellerOrgId, offers, supplier, now)).map((s) => [s.offerId, s]),
      );
      const lines: DraftLine[] = input.lines.map((line) => {
        const s = weighed.get(line.offerId)!;
        return {
          offerId: s.offerId,
          variantId: s.variantId,
          title: s.title,
          sku: s.sku,
          locationCode: s.locationCode,
          quantity: line.quantity,
          verdict: s.verdict,
          suggested: s.suggested,
          basis: s.basis,
        };
      });
      const [row] = await tx
        .insert(d)
        .values({
          id: newId('rsd'),
          sellerOrgId,
          status: 'draft',
          supplierName: trimmed(input.supplierName),
          reference: trimmed(input.reference),
          note: trimmed(input.note),
          lines,
          createdBy: actor.id,
          createdAt: now,
          version: 1,
          updatedAt: now,
        })
        .returning();
      await audit(tx, actor, 'commerce.restock_draft.started', target(row!.id), {
        lines: lines.length,
        units: unitsOf(lines),
      });
      return row!;
    },

    /**
     * R8: a draft's units, lines (removal only) and words, while it is a draft and under the
     * version the person saw. Allowed with the switch off (R10).
     */
    async edit(
      sellerOrgId: string,
      draftId: string,
      input: EditDraft,
      actor: Actor,
    ): Promise<RestockDraft> {
      const wrong = draftProblem(input);
      if (wrong) throw thrown(wrong);
      return db.transaction(async (tx) => {
        const draft = await lockDraft(tx, sellerOrgId, draftId);
        if (draft.status !== 'draft') throw done(draft);
        if (draft.version !== input.version) {
          throw new AppError(
            'RESTOCK_DRAFT_CHANGED',
            409,
            'This draft changed since you opened it; look at it again.',
          );
        }
        const lines = editedLines(draft.lines, input.lines);
        if (isRefusal(lines)) throw thrown(lines);
        const [row] = await tx
          .update(d)
          .set({
            lines,
            supplierName: trimmed(input.supplierName),
            reference: trimmed(input.reference),
            note: trimmed(input.note),
            version: draft.version + 1,
            updatedAt: clock.now(),
          })
          .where(eq(d.id, draft.id))
          .returning();
        await audit(tx, actor, 'commerce.restock_draft.edited', target(draft.id), {
          lines: lines.length,
          units: unitsOf(lines),
        });
        return row!;
      });
    },

    /** R9: the person ordered it themselves; it now counts as coming (R4). */
    place: (
      sellerOrgId: string,
      draftId: string,
      actor: Actor,
      reference?: string | null | undefined,
    ) => step(sellerOrgId, draftId, 'placed', actor, { reference }),
    /** R9: the goods came or the order is done. */
    close: (sellerOrgId: string, draftId: string, actor: Actor) =>
      step(sellerOrgId, draftId, 'closed', actor),
    /** R9: a mistake, or an order cancelled. */
    discard: (sellerOrgId: string, draftId: string, actor: Actor) =>
      step(sellerOrgId, draftId, 'discarded', actor),
  };
}

export type Restock = ReturnType<typeof createRestock>;
