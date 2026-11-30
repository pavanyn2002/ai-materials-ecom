// A business's saved purchases (docs/design/purchasing.md §7, P5 to P9; plan TD-04): a member
// who prepares the business's purchases saves their cart (or an earlier order, for another site)
// as a revision and hands it to those who place them; a placer takes it into their own cart, with
// the BOQ rows it carries, or returns it with a note. Nothing is held or charged here: lines are
// priced again at the site whenever a purchase is read and when it is taken, and the order is the
// checkout's (P5, P6). Network reads (Identity's addresses, the buy box) come before any
// transaction (ADR-0023); each change runs under the purchase's row lock with its audit row.
import type { IdempotencyTx } from '@platform/db-kit';
import { AppError, newId, type Clock } from '@platform/kernel';
import type { Db, Tx } from '@platform/outbox';
import { and, asc, count, desc, eq, inArray, sql } from 'drizzle-orm';
import type { SettingsReader } from '../settings';
import {
  lockCart,
  placeRows,
  progressOf,
  releaseRows,
  rowsBeingPaid,
  sourcesOfLines,
  sumOnLine,
} from './boq-lineage';
import type { BoqLineSource, RowProgress } from './boq-source-rules';
import type { BuyBoxOffer, BuyBoxService } from './buy-box';
import type { Cart, CartPlace } from './cart';
import type { CartBuyers } from './cart-buyer';
import type { CommercePorts, VariantFacts } from './ports';
import type { ProcurementContexts } from './procurement-contexts';
import type { ApprovalSubject, PayWith, Placement } from './purchase-approval-rules';
import type { PurchaseApprovalGate } from './purchase-approvals';
import {
  changesBetween,
  linesOfCart,
  linesOfOrders,
  LIVE_SAVED_PURCHASES,
  rowProblemOf,
  SAVED_PURCHASE,
  sourceKey,
  standingOf,
  takeOf,
  type LineChange,
  type LineStanding,
  type LineTake,
  type RowProblem,
  type SavedLine,
  type SavedLineDraft,
  type SavedPurchaseOrigin,
} from './saved-purchase-rules';
import { materialsOrders } from './schema';
import { commerceBoqImports, commerceCartSources, type BoqImport } from './schema-boqs';
import { commerceCartLines, commerceCheckouts } from './schema-marketplace';
import {
  commerceSavedPurchaseRevisions,
  commerceSavedPurchases,
  type SavedPurchase,
  type SavedPurchaseRevision,
} from './schema-saved-purchases';
import { SAVED_PURCHASE_LINES, SAVED_PURCHASES_LIVE } from './settings';
import { orderStore, type Actor } from './store';

type Exec = Db | Tx;

/** The member who acts, as the route's permission let them in. */
export interface PurchaseMember {
  id: string;
  /** Their role places the business's purchases (`org:purchases:place`). */
  place: boolean;
}

export interface SaveInput {
  name: string;
  /** One of the business's open sites; a reorder needs one with an address. */
  contextId?: string | undefined;
  note?: string | undefined;
  /** Where it is delivered, when no site with an address says. */
  city?: string | undefined;
  pincode?: string | undefined;
  /** P8: a paid checkout of the business to buy again; the preparer's cart when absent. */
  fromCheckoutId?: string | undefined;
}

/** A purchase read and priced before its transaction. */
export interface PreparedSave {
  orgId: string;
  name: string;
  contextId: string | null;
  origin: SavedPurchaseOrigin;
  originCheckoutId: string | null;
  place: CartPlace;
  lines: SavedLine[];
  note: string | null;
}

export interface PreparedRevision {
  orgId: string;
  id: string;
  /** The revision it replaces: the purchase must still be at it when written. */
  from: number;
  lines: SavedLine[];
  note: string | null;
}

/** How one line stands at the site now, with its product. */
export type LineNow = LineStanding<BuyBoxOffer> & { variant: VariantFacts | null };

export interface PreparedTake {
  orgId: string;
  id: string;
  revision: number;
  lines: SavedLine[];
  /** By line: the offer it takes, or why none. */
  standings: { offerId: string | null; sellerChanged: boolean; problem: string | null }[];
  /** P12: the approval that lets this take through; null when the policy asks for none. */
  approvalId: string | null;
}

/** A purchase's revision as a request for approval reads it (P11). */
export interface PurchaseQuote {
  subject: ApprovalSubject;
  placement: Placement;
}

export interface TakenPurchase {
  purchase: SavedPurchase;
  added: { variantId: string; quantity: number; sellerChanged: boolean }[];
  /** Lines not taken, each with its reason. */
  skipped: { variantId: string; code: string }[];
  /** BOQ rows that did not come with their lines, each with its reason. */
  rows: { boqId: string; rowNo: number; code: RowProblem }[];
}

export interface PurchaseDetail {
  purchase: SavedPurchase;
  revision: SavedPurchaseRevision;
  /** What the preparer changed since the revision before, each with its product's name. */
  changes: (LineChange & { title: string | null })[];
  lines: {
    line: SavedLine;
    now: LineNow;
    rows: (BoqLineSource & { problem: RowProblem | null })[];
  }[];
}

const t = commerceSavedPurchases;
const r = commerceSavedPurchaseRevisions;
const target = (id: string) => ({ type: 'saved_purchase', id });
const notFound = () => new AppError('NOT_FOUND', 404, 'No such saved purchase.');
const changed = (revision: number) =>
  new AppError('PURCHASE_CHANGED', 409, 'This purchase was saved again; look at it as it is now.', {
    revision,
  });
const notPreparer = () =>
  new AppError('NOT_PREPARER', 403, 'Only the member who prepared this purchase may do that.');
const trimmed = (text: string | undefined) => text?.trim() || null;

/** Rows by their BOQ, in the order given. */
function byBoq<T extends { boqId: string }>(rows: readonly T[]): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const row of rows) out.set(row.boqId, [...(out.get(row.boqId) ?? []), row]);
  return out;
}

export function createSavedPurchases(deps: {
  db: Db;
  clock: Clock;
  ports: Pick<CommercePorts, 'variants'>;
  settings: SettingsReader;
  cart: Pick<Cart, 'lines' | 'set'>;
  buyers: Pick<CartBuyers, 'choose'>;
  buyBox: Pick<BuyBoxService, 'forVariant'>;
  contexts: Pick<ProcurementContexts, 'openOf' | 'placeOf'>;
  /** The business's approval policy (purchasing.md §8); unset, nothing waits for approval. */
  purchaseApprovals?: Pick<PurchaseApprovalGate, 'check' | 'holds' | 'closeFor'> | undefined;
}) {
  const { db, clock, ports, settings, cart, buyers, buyBox, contexts } = deps;
  const approvals = deps.purchaseApprovals;
  const { audit } = orderStore(db, clock);

  async function head(orgId: string, id: string, exec: Exec = db): Promise<SavedPurchase> {
    const [row] = await exec
      .select()
      .from(t)
      .where(and(eq(t.id, id), eq(t.buyerOrgId, orgId)));
    if (!row) throw notFound();
    return row;
  }

  /** The business's purchase locked for a change; another business's looks absent. */
  async function lock(tx: Tx, orgId: string, id: string): Promise<SavedPurchase> {
    const [row] = await tx
      .select()
      .from(t)
      .where(and(eq(t.id, id), eq(t.buyerOrgId, orgId)))
      .for('update');
    if (!row) throw notFound();
    return row;
  }

  async function revisionOf(exec: Exec, id: string, revision: number) {
    const [row] = await exec
      .select()
      .from(r)
      .where(and(eq(r.purchaseId, id), eq(r.revision, revision)));
    return row;
  }

  /** P8: where its lines are priced: the site's address now when it has one, else as saved. */
  async function placeOf(
    purchase: Pick<SavedPurchase, 'buyerOrgId' | 'procurementContextId' | 'city' | 'pincode'>,
  ): Promise<CartPlace> {
    const site =
      purchase.procurementContextId === null
        ? null
        : await contexts.placeOf(purchase.buyerOrgId, purchase.procurementContextId);
    return site ?? { city: purchase.city, pincode: purchase.pincode };
  }

  /** P8: each line against the site's offers now; a product no longer sold has none. */
  async function standingsOf(
    lines: readonly Pick<SavedLine, 'variantId' | 'quantity' | 'offerId' | 'unitPaise'>[],
    place: CartPlace,
  ): Promise<LineNow[]> {
    const facts = new Map(
      (await ports.variants([...new Set(lines.map((l) => l.variantId))])).map((v) => [v.id, v]),
    );
    const out: LineNow[] = [];
    for (const line of lines) {
      const variant = facts.get(line.variantId) ?? null;
      if (!variant?.sellable) {
        out.push({
          variant,
          offer: null,
          sellerChanged: false,
          problem: 'variant_unavailable',
          priceChange: null,
        });
        continue;
      }
      const box = await buyBox.forVariant({
        ...place,
        variantId: line.variantId,
        quantity: line.quantity,
      });
      out.push({ variant, ...standingOf(line, box) });
    }
    return out;
  }

  /** P8: the lines with each one's price at the site now, read from its offer, never copied. */
  async function priced(drafts: readonly SavedLineDraft[], place: CartPlace): Promise<SavedLine[]> {
    const maxLines = settings.at(SAVED_PURCHASE_LINES);
    if (drafts.length > maxLines) {
      throw new AppError(
        'PURCHASE_TOO_LARGE',
        422,
        `A saved purchase holds at most ${maxLines} lines.`,
      );
    }
    const standings = await standingsOf(
      drafts.map((d) => ({ ...d, unitPaise: null })),
      place,
    );
    return drafts.map((draft, i) => {
      const offer = standings[i]?.offer ?? null;
      return { ...draft, unitPaise: offer ? String(offer.pricePaise) : null };
    });
  }

  /** P7: the preparer's cart as lines; only the business's own BOQ rows stay as sources. */
  async function cartLines(orgId: string, customerId: string): Promise<SavedLineDraft[]> {
    const lines = await cart.lines(customerId);
    if (lines.length === 0) throw new AppError('CART_EMPTY', 422, 'Add something to save.');
    const sources = await sourcesOfLines(
      db,
      lines.map((l) => l.id),
    );
    const boqIds = [...new Set([...sources.values()].flatMap((rows) => rows.map((s) => s.boqId)))];
    const own =
      boqIds.length === 0
        ? []
        : await db
            .select({ id: commerceBoqImports.id })
            .from(commerceBoqImports)
            .where(
              and(inArray(commerceBoqImports.id, boqIds), eq(commerceBoqImports.buyerOrgId, orgId)),
            );
    return linesOfCart(
      lines.map((l) => ({
        variantId: l.variantId,
        offerId: l.offerId,
        quantity: l.quantity,
        sources: sources.get(l.id) ?? [],
      })),
      new Set(own.map((b) => b.id)),
    );
  }

  /** P8: a paid checkout bought for the business, as lines; another's looks absent. */
  async function orderedLines(orgId: string, checkoutId: string): Promise<SavedLineDraft[]> {
    const [checkout] = await db
      .select({ status: commerceCheckouts.status })
      .from(commerceCheckouts)
      .where(and(eq(commerceCheckouts.id, checkoutId), eq(commerceCheckouts.buyerOrgId, orgId)));
    if (!checkout || checkout.status !== 'paid') {
      throw new AppError('NOT_FOUND', 404, 'No such order of the business.');
    }
    const orders = await db
      .select({ lines: materialsOrders.lines })
      .from(materialsOrders)
      .where(eq(materialsOrders.checkoutId, checkoutId))
      .orderBy(asc(materialsOrders.id));
    const lines = linesOfOrders(orders.flatMap((o) => o.lines));
    if (lines.length === 0) {
      throw new AppError('NOTHING_TO_REORDER', 422, 'That order has no goods to buy again.');
    }
    return lines;
  }

  /** The business's BOQs among these that it still keeps, by id; locked when a take needs them. */
  async function keptBoqs(exec: Exec, orgId: string, ids: readonly string[], locked: boolean) {
    if (ids.length === 0) return new Map<string, BoqImport>();
    const query = exec
      .select()
      .from(commerceBoqImports)
      .where(
        and(inArray(commerceBoqImports.id, [...ids]), eq(commerceBoqImports.buyerOrgId, orgId)),
      )
      .orderBy(asc(commerceBoqImports.id));
    const rows = locked ? await query.for('update') : await query;
    return new Map(rows.filter((b) => b.status !== 'discarded').map((b) => [b.id, b]));
  }

  /**
   * P9: the rows these lines carry that cannot go with them now, by `boqId:rowNo`. `mayHold`
   * are the members whose cart may carry a row (the preparer, whose cart it leaves, and the
   * reader or taker). A take (`locked`) holds the BOQs' locks, then those members' carts' (in id
   * order, as a BOQ's own add takes its BOQ first), before it reads where a row is: a checkout
   * freezes a cart's rows under the cart's lock, so a row in a checkout that waits for payment is
   * seen here and stays out (`in_other_cart`).
   */
  async function rowProblems(
    exec: Exec,
    orgId: string,
    lines: readonly SavedLine[],
    mayHold: ReadonlySet<string>,
    locked = false,
  ): Promise<Map<string, RowProblem>> {
    const out = new Map<string, RowProblem>();
    const boqIds = [...new Set(lines.flatMap((l) => l.sources.map((s) => s.boqId)))].sort();
    if (boqIds.length === 0) return out;
    const boqs = await keptBoqs(exec, orgId, boqIds, locked);
    if (locked) {
      for (const customerId of [...mayHold].sort()) await lockCart(exec as Tx, customerId);
    }
    const paying = await rowsBeingPaid(exec, orgId, boqIds);
    const held = await exec
      .select({
        boqId: commerceCartSources.boqId,
        rowNo: commerceCartSources.rowNo,
        customerId: commerceCartLines.customerId,
      })
      .from(commerceCartSources)
      .innerJoin(commerceCartLines, eq(commerceCartLines.id, commerceCartSources.cartLineId))
      .where(inArray(commerceCartSources.boqId, boqIds));
    const holders = new Map(held.map((h) => [sourceKey(h), h.customerId]));
    const progress = new Map<string, Map<number, RowProgress>>();
    for (const id of boqs.keys()) {
      progress.set(id, await progressOf(exec, { kind: 'org', orgId }, id));
    }
    for (const line of lines) {
      for (const source of line.sources) {
        const problem = rowProblemOf(
          source,
          line.variantId,
          {
            row: boqs.get(source.boqId)?.rows.find((row) => row.rowNo === source.rowNo),
            progress: progress.get(source.boqId)?.get(source.rowNo),
            heldBy: holders.get(sourceKey(source)) ?? null,
            paying: paying.has(sourceKey(source)),
          },
          mayHold,
        );
        if (problem) out.set(sourceKey(source), problem);
      }
    }
    return out;
  }

  /**
   * P11: a revision's lines as a placement: where it is delivered and each line that can be
   * bought there now, from the seller its offer names, at that offer's price before GST.
   */
  function placementOf(
    purchase: Pick<SavedPurchase, 'procurementContextId'>,
    place: CartPlace,
    lines: readonly SavedLine[],
    standings: readonly LineNow[],
    payWith?: PayWith,
  ): Placement {
    return {
      contextId: purchase.procurementContextId,
      city: place.city,
      pincode: place.pincode,
      ...(payWith ? { payWith } : {}),
      lines: lines.flatMap((line, i) => {
        const offer = standings[i]?.offer;
        if (!offer) return [];
        return [
          {
            variantId: line.variantId,
            sellerOrgId: offer.sellerOrgId,
            quantity: line.quantity,
            amountPaise: String(offer.pricePaise * BigInt(line.quantity)),
          },
        ];
      }),
    };
  }

  /** P7: a take acts on the revision the placer saw, while the purchase is handed to them. */
  function assertTakeable(purchase: SavedPurchase, revision: number): void {
    if (purchase.revision !== revision) throw changed(purchase.revision);
    if (purchase.status !== 'handed') {
      throw new AppError(
        'PURCHASE_NOT_HANDED',
        409,
        'This purchase is not waiting to be taken; look at it as it is now.',
        { status: purchase.status },
      );
    }
  }

  /** One move along P7 with its audit row; the columns a move leaves behind are cleared. */
  async function move(
    tx: Tx,
    current: SavedPurchase,
    to: SavedPurchase['status'],
    actor: Actor,
    set: Partial<SavedPurchase>,
    after: Record<string, unknown> = {},
  ): Promise<SavedPurchase> {
    SAVED_PURCHASE.assert(current.status, to);
    const [row] = await tx
      .update(t)
      .set({ ...set, status: to, version: current.version + 1, updatedAt: clock.now() })
      .where(eq(t.id, current.id))
      .returning();
    await audit(tx, actor, `commerce.saved_purchase.${to}`, target(current.id), {
      from: current.status,
      revision: row!.revision,
      ...after,
    });
    return row!;
  }

  /**
   * P9: one line into the taker's cart, in a savepoint: its rows leave the lines that carried
   * them (the preparer's line losing their units), the taker's line is set to the line's units
   * with any other BOQ rows already on it, at the offer chosen, and the rows are placed on it. A
   * refusal by the cart rolls the savepoint back, so the rows stay where they were.
   */
  async function takeLine(
    tx: Tx,
    customerId: string,
    line: { variantId: string; offerId: string },
    take: LineTake,
    now: Date,
  ): Promise<{ ok: true } | { ok: false; code: string }> {
    const rows = byBoq(take.rows);
    try {
      await tx.transaction(async (sp) => {
        const mine = (await cart.lines(customerId, sp)).find((l) => l.variantId === line.variantId);
        for (const [boqId, sources] of rows) {
          await releaseRows(
            sp,
            boqId,
            sources.map((s) => s.rowNo),
            now,
            mine?.id,
          );
        }
        const others = mine ? await sumOnLine(sp, mine.id) : 0;
        // The cart's refusals are thrown before it writes; the savepoint undoes the release.
        const set = await cart.set(
          customerId,
          { variantId: line.variantId, quantity: take.quantity + others, offerId: line.offerId },
          null,
          sp,
        );
        for (const [boqId, sources] of rows) {
          await placeRows(
            sp,
            boqId,
            set.lineId,
            sources.map((s) => ({ rowNo: s.rowNo, quantity: s.quantity })),
            now,
          );
        }
      });
      return { ok: true };
    } catch (error) {
      if (!(error instanceof AppError) || error.status >= 500) throw error;
      return { ok: false, code: error.code };
    }
  }

  return {
    /** The business's purchases, the latest changed first. */
    list: (orgId: string) =>
      db
        .select()
        .from(t)
        .where(eq(t.buyerOrgId, orgId))
        .orderBy(desc(t.updatedAt), asc(t.id))
        .limit(200),

    /**
     * P7, P8: the purchase as it stands: its latest revision, what changed since the one before,
     * each line against the site's offers now, and each BOQ row with why it could not come.
     */
    async detail(orgId: string, id: string, who: PurchaseMember): Promise<PurchaseDetail> {
      const purchase = await head(orgId, id);
      const revision = await revisionOf(db, id, purchase.revision);
      if (!revision) throw notFound();
      const before =
        purchase.revision > 1 ? await revisionOf(db, id, purchase.revision - 1) : undefined;
      const standings = await standingsOf(revision.lines, await placeOf(purchase));
      const problems = await rowProblems(
        db,
        orgId,
        revision.lines,
        new Set([who.id, purchase.preparedBy]),
      );
      const changes = changesBetween(before?.lines ?? null, revision.lines);
      // A removed line is in no line below: its product is named here.
      const names = new Map(
        (await ports.variants([...new Set(changes.map((c) => c.variantId))])).map((v) => [
          v.id,
          v.title,
        ]),
      );
      return {
        purchase,
        revision,
        changes: changes.map((c) => ({ ...c, title: names.get(c.variantId) ?? null })),
        lines: revision.lines.map((line, i) => ({
          line,
          now: standings[i]!,
          rows: line.sources.map((s) => ({ ...s, problem: problems.get(sourceKey(s)) ?? null })),
        })),
      };
    },

    /**
     * P11: the revision the member sees, as what an approval of it would be for: its site and
     * each line at the site's offer now. Its preparer, or one who places, asks; while it is still
     * worked on (409 `PURCHASE_CHANGED`, `PURCHASE_NOT_OPEN`); for a site that is open and has an
     * address, since only such a site is delivered to (422 `CONTEXT_INVALID`,
     * `SITE_ADDRESS_REQUIRED`); with every line buyable there now (422 `PURCHASE_NOT_BUYABLE`):
     * an approval is for the whole purchase, and a line left out would make it stale at once.
     */
    async quote(
      orgId: string,
      id: string,
      input: { revision: number; payWith?: PayWith | undefined },
      who: PurchaseMember,
    ): Promise<PurchaseQuote> {
      const purchase = await head(orgId, id);
      if (purchase.preparedBy !== who.id && !who.place) throw notPreparer();
      if (purchase.revision !== input.revision) throw changed(purchase.revision);
      if (!(LIVE_SAVED_PURCHASES as readonly string[]).includes(purchase.status)) {
        throw new AppError('PURCHASE_NOT_OPEN', 409, 'This purchase is no longer worked on.', {
          status: purchase.status,
        });
      }
      if (purchase.procurementContextId !== null) {
        await contexts.openOf(orgId, purchase.procurementContextId);
        if (!(await contexts.placeOf(orgId, purchase.procurementContextId))) {
          throw new AppError(
            'SITE_ADDRESS_REQUIRED',
            422,
            'Give the site its address before asking for approval: the order is delivered there.',
          );
        }
      }
      const saved = await revisionOf(db, id, input.revision);
      if (!saved) throw notFound();
      const place = await placeOf(purchase);
      const standings = await standingsOf(saved.lines, place);
      const unbuyable = saved.lines.flatMap((line, i) =>
        standings[i]?.offer ? [] : [{ variantId: line.variantId, problem: standings[i]?.problem }],
      );
      if (unbuyable.length > 0) {
        throw new AppError(
          'PURCHASE_NOT_BUYABLE',
          422,
          'Some of its lines cannot be bought at the site now; save it again without them.',
          { lines: unbuyable },
        );
      }
      const payWith = input.payWith ?? 'checkout';
      return {
        subject: { kind: 'saved_purchase', id, revision: input.revision },
        placement: placementOf(purchase, place, saved.lines, standings, payWith),
      };
    },

    /**
     * P13: the purchase is still worked on at the revision a request for approval was read from,
     * asked under its lock in the request's transaction: a revision saved meanwhile refuses the
     * request (409 `PURCHASE_CHANGED`, `PURCHASE_NOT_OPEN`), so none is ever written for a
     * revision already replaced.
     */
    async stillAt(tx: Tx, orgId: string, id: string, revision: number): Promise<void> {
      const current = await lock(tx, orgId, id);
      if (current.revision !== revision) throw changed(current.revision);
      if (!(LIVE_SAVED_PURCHASES as readonly string[]).includes(current.status)) {
        throw new AppError('PURCHASE_NOT_OPEN', 409, 'This purchase is no longer worked on.', {
          status: current.status,
        });
      }
    },

    /**
     * P7, P8: what a save would write, read before its transaction: the preparer's cart, or a
     * paid checkout of the business for another site, for an open site of the business when one
     * is named, each line priced at the place it is for. 422 `CART_EMPTY`, `CONTEXT_INVALID`,
     * `PLACE_REQUIRED`, `SITE_ADDRESS_REQUIRED` (a reorder's site needs an address),
     * `PURCHASE_TOO_LARGE`, `NOTHING_TO_REORDER`; 404 for a checkout that is not the business's.
     */
    async prepareSave(orgId: string, input: SaveInput, who: PurchaseMember): Promise<PreparedSave> {
      const context =
        input.contextId === undefined ? null : await contexts.openOf(orgId, input.contextId);
      const site = context ? await contexts.placeOf(orgId, context.id) : null;
      const reorder = input.fromCheckoutId !== undefined;
      if (reorder && !site) {
        throw new AppError(
          'SITE_ADDRESS_REQUIRED',
          422,
          'Choose the site to buy it for, one with an address of the business.',
        );
      }
      const named = input.city ? { city: input.city, pincode: input.pincode ?? null } : null;
      const place = site ?? named;
      if (!place) {
        throw new AppError(
          'PLACE_REQUIRED',
          422,
          'Say where it is delivered: a site with an address, or the city.',
        );
      }
      const drafts = reorder
        ? await orderedLines(orgId, input.fromCheckoutId!)
        : await cartLines(orgId, who.id);
      return {
        orgId,
        name: input.name.trim(),
        contextId: context?.id ?? null,
        origin: reorder ? 'reorder' : 'cart',
        originCheckoutId: input.fromCheckoutId ?? null,
        place,
        lines: await priced(drafts, place),
        note: trimmed(input.note),
      };
    },

    /** The purchase written at revision 1, within the business's limit (409 `PURCHASE_LIMIT`). */
    async commitSave(tx: IdempotencyTx, prepared: PreparedSave, actor: Actor) {
      const x = tx as Tx;
      const { orgId } = prepared;
      // One business's purchases saved in turn, so the limit holds.
      await x.execute(sql`select pg_advisory_xact_lock(hashtext(${`commerce.spu:${orgId}`}))`);
      const [held] = await x
        .select({ n: count() })
        .from(t)
        .where(and(eq(t.buyerOrgId, orgId), inArray(t.status, [...LIVE_SAVED_PURCHASES])));
      const most = settings.at(SAVED_PURCHASES_LIVE);
      if ((held?.n ?? 0) >= most) {
        throw new AppError(
          'PURCHASE_LIMIT',
          409,
          `Keep at most ${most} saved purchases open; withdraw one that is no longer needed.`,
        );
      }
      const now = clock.now();
      const [purchase] = await x
        .insert(t)
        .values({
          id: newId('spu'),
          buyerOrgId: orgId,
          procurementContextId: prepared.contextId,
          name: prepared.name,
          origin: prepared.origin,
          originCheckoutId: prepared.originCheckoutId,
          city: prepared.place.city,
          pincode: prepared.place.pincode,
          status: 'saved',
          revision: 1,
          preparedBy: actor.id,
          version: 1,
          createdAt: now,
          updatedAt: now,
        })
        .returning();
      await x.insert(r).values({
        purchaseId: purchase!.id,
        revision: 1,
        lines: prepared.lines,
        note: prepared.note,
        savedBy: actor.id,
        savedAt: now,
      });
      await audit(x, actor, 'commerce.saved_purchase.saved', target(purchase!.id), {
        revision: 1,
        origin: prepared.origin,
        lines: prepared.lines.length,
        procurementContextId: prepared.contextId,
      });
      return purchase!;
    },

    /**
     * P7: the preparer's cart again, as the next revision of their purchase, read before its
     * transaction. 403 `NOT_PREPARER`; 409 `PURCHASE_CHANGED` (it is past `from`), and
     * `INVALID_TRANSITION` once it is taken or withdrawn.
     */
    async prepareRevision(
      orgId: string,
      id: string,
      input: { revision: number; note?: string | undefined },
      who: PurchaseMember,
    ): Promise<PreparedRevision> {
      const purchase = await head(orgId, id);
      if (purchase.preparedBy !== who.id) throw notPreparer();
      if (purchase.revision !== input.revision) throw changed(purchase.revision);
      SAVED_PURCHASE.assert(purchase.status, 'saved');
      const lines = await priced(await cartLines(orgId, who.id), await placeOf(purchase));
      return { orgId, id, from: input.revision, lines, note: trimmed(input.note) };
    },

    /** The revision written; the purchase is back with its preparer, any handoff undone. */
    async commitRevision(tx: IdempotencyTx, prepared: PreparedRevision, actor: Actor) {
      const x = tx as Tx;
      const current = await lock(x, prepared.orgId, prepared.id);
      if (current.preparedBy !== actor.id) throw notPreparer();
      if (current.revision !== prepared.from) throw changed(current.revision);
      const revision = current.revision + 1;
      // P13: an approval is for one revision; those of the one before are stale now.
      await approvals?.closeFor(x, { kind: 'saved_purchase', id: current.id }, actor);
      await x.insert(r).values({
        purchaseId: current.id,
        revision,
        lines: prepared.lines,
        note: prepared.note,
        savedBy: actor.id,
        savedAt: clock.now(),
      });
      return move(
        x,
        current,
        'saved',
        actor,
        { revision, handedAt: null, decidedBy: null, decidedAt: null, returnNote: null },
        { lines: prepared.lines.length },
      );
    },

    /**
     * P7: the preparer hands the revision they see to those who place the business's purchases.
     * Handing on what is already handed at that revision changes nothing.
     */
    handOn: (orgId: string, id: string, revision: number, who: PurchaseMember, actor: Actor) =>
      db.transaction(async (tx) => {
        const current = await lock(tx, orgId, id);
        if (current.preparedBy !== who.id) throw notPreparer();
        if (current.revision !== revision) throw changed(current.revision);
        if (current.status === 'handed') return current;
        return move(tx, current, 'handed', actor, { handedAt: clock.now() });
      }),

    /**
     * P7: a placer sends the revision they see back with why; the preparer saves it again.
     * Returning what is already returned at that revision changes nothing.
     */
    giveBack: (
      orgId: string,
      id: string,
      input: { revision: number; note: string },
      actor: Actor,
    ) =>
      db.transaction(async (tx) => {
        const current = await lock(tx, orgId, id);
        if (current.revision !== input.revision) throw changed(current.revision);
        if (current.status === 'returned') return current;
        return move(tx, current, 'returned', actor, {
          decidedBy: actor.id,
          decidedAt: clock.now(),
          returnNote: input.note.trim(),
        });
      }),

    /** P7: its preparer, or one who places the business's purchases, ends it; no cart changes. */
    withdraw: (orgId: string, id: string, who: PurchaseMember, actor: Actor) =>
      db.transaction(async (tx) => {
        const current = await lock(tx, orgId, id);
        if (current.preparedBy !== who.id && !who.place) throw notPreparer();
        if (current.status === 'withdrawn') return current;
        await approvals?.closeFor(tx, { kind: 'saved_purchase', id: current.id }, actor);
        return move(tx, current, 'withdrawn', actor, {});
      }),

    /**
     * P8, P9: what a take would do, read before its transaction: the revision the placer saw,
     * still handed (409 `PURCHASE_CHANGED`, `PURCHASE_NOT_HANDED`), for a site still open (422
     * `CONTEXT_INVALID`), each line against the site's offers now, approved as it stands when the
     * business's policy asks (409 `PURCHASE_APPROVAL_*`, P12). The taker's cart is then bought
     * for the business (403 `NOT_A_MEMBER`, 422 `BUYER_NOT_VERIFIED`), as its checkout must be
     * (P5).
     */
    async prepareTake(
      orgId: string,
      id: string,
      revision: number,
      who: PurchaseMember,
      memberOrgIds: readonly string[],
    ): Promise<PreparedTake> {
      const purchase = await head(orgId, id);
      assertTakeable(purchase, revision);
      if (purchase.procurementContextId !== null) {
        await contexts.openOf(orgId, purchase.procurementContextId);
      }
      const saved = await revisionOf(db, id, revision);
      if (!saved) throw notFound();
      const place = await placeOf(purchase);
      const standings = await standingsOf(saved.lines, place);
      // P12: under the business's policy, only a revision approved as it stands now is taken;
      // how it is paid is the checkout's to say, and is checked there.
      const approvalId = approvals
        ? await approvals.check(orgId, placementOf(purchase, place, saved.lines, standings), {
            kind: 'saved_purchase',
            id,
            revision,
          })
        : null;
      await buyers.choose(who.id, orgId, memberOrgIds);
      return {
        orgId,
        id,
        revision,
        approvalId,
        lines: saved.lines,
        standings: standings.map((s) => ({
          offerId: s.offer?.offerId ?? null,
          sellerChanged: s.sellerChanged,
          problem: s.problem,
        })),
      };
    },

    /**
     * P9: the lines into the taker's own cart with the BOQ rows they carry, under the purchase's
     * lock, then the BOQs' (in id order, as a BOQ's own add takes its BOQ first) and the taker's
     * and the preparer's carts' (in id order). A row bought, asked for or carted elsewhere since
     * stays out with its units; a line with no offer at the site, or refused by the cart, is
     * skipped and named. Nothing taken at all refuses (409 `NOTHING_TO_TAKE`) and changes nothing.
     */
    async commitTake(
      tx: IdempotencyTx,
      prepared: PreparedTake,
      who: PurchaseMember,
      actor: Actor,
    ): Promise<TakenPurchase> {
      const x = tx as Tx;
      const current = await lock(x, prepared.orgId, prepared.id);
      assertTakeable(current, prepared.revision);
      const now = clock.now();
      const holders = new Set([who.id, current.preparedBy]);
      const problems = await rowProblems(x, prepared.orgId, prepared.lines, holders, true);
      // Held already when a line carries a BOQ row; a purchase with none locks them here.
      for (const customerId of [...holders].sort()) await lockCart(x, customerId);
      // P12: the approval read before the transaction is still approved and in time. Locked
      // after the carts, as a checkout locks its cart and then the approval it uses up.
      if (prepared.approvalId !== null) await approvals?.holds(x, prepared.approvalId);
      const added: TakenPurchase['added'] = [];
      const skipped: TakenPurchase['skipped'] = [];
      const rows: TakenPurchase['rows'] = [];
      for (const [i, line] of prepared.lines.entries()) {
        const { variantId } = line;
        const standing = prepared.standings[i];
        if (!standing || standing.offerId === null) {
          skipped.push({ variantId, code: standing?.problem ?? 'not_offered' });
          continue;
        }
        const take = takeOf(line, problems);
        rows.push(...take.left);
        if (take.quantity < 1) {
          skipped.push({ variantId, code: 'rows_unavailable' });
          continue;
        }
        const chosen = { variantId, offerId: standing.offerId };
        const result = await takeLine(x, who.id, chosen, take, now);
        if (result.ok) {
          added.push({ variantId, quantity: take.quantity, sellerChanged: standing.sellerChanged });
        } else skipped.push({ variantId, code: result.code });
      }
      if (added.length === 0) {
        throw new AppError('NOTHING_TO_TAKE', 409, 'None of its lines can be bought now.', {
          skipped,
          rows,
        });
      }
      const purchase = await move(
        x,
        current,
        'taken',
        actor,
        { decidedBy: actor.id, decidedAt: now },
        { added: added.length, skipped: skipped.length, rowsLeft: rows.length },
      );
      return { purchase, added, skipped, rows };
    },
  };
}

export type SavedPurchases = ReturnType<typeof createSavedPurchases>;
