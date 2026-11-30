// A BOQ into the cart (docs/design/boq.md B5, B8; TD-02): the matched rows, rows of one variant
// together on one line that remembers each row (`commerce_cart_sources`), in batches the cart can
// hold. Rows past the cart's limit are the visible remainder, not a refusal per row; rows already
// bought in a paid order are skipped, so the next batch picks up where the last checkout left off.
// Under the BOQ's lock and the customer's cart lock, a line's units are always its sources' sum
// after an add: a row placed adds its units, a row leaving (held back, refused, matched again, no
// longer matched) takes its units with it from the line it leaves (boq-lineage.ts). A business's
// BOQ goes into the acting member's own cart; rows another member carted stay on their line (B11).
import { AppError } from '@platform/kernel';
import type { Tx } from '@platform/outbox';
import type { BoqRow } from './boq-rules';
import { heldBack } from './boq-source-rules';
import {
  lockCart,
  placeRows,
  progressOf,
  releaseRows,
  rowsInOtherCarts,
  rowsOnLiveRfqs,
  sumOnLine,
} from './boq-lineage';
import { byId, type BoqCore, type BoqDeps } from './boq-core';
import { ownerOf, type BoqAccess } from './boq-owners';
import type { CartPlace } from './cart';
import type { BoqImport } from './schema-boqs';
import { CART_LINES } from './settings';
import type { Actor } from './store';

export interface CartedBoq {
  boq: BoqImport;
  added: { rowNo: number; variantId: string; quantity: number }[];
  /** Rows held back (`unconfirmed`, `unit_unclear`, `needs_review`, …) or refused by the cart. */
  skipped: { rowNo: number; code: string }[];
  /** B5: rows that wait for room in the cart: the next batch, after a checkout. */
  remaining: number[];
  /** The cart's limit in force (`commerce.cart.max_lines`), for the buyer to see. */
  cartLimit: number;
}

const byRow = (a: { rowNo: number }, b: { rowNo: number }) => a.rowNo - b.rowNo;
const notMatched = (row: BoqRow) => row.match.status !== 'matched' || !row.match.variantId;

/** One variant's rows: carted, or the cart's refusal code. */
type GroupResult = { ok: true } | { ok: false; code: string };

export function createBoqCart(deps: BoqDeps, core: BoqCore) {
  const { db, clock, cart, settings } = deps;

  /** The rows a call carts: those chosen, else every matched row not yet bought (B5, B8). */
  async function rowsToCart(tx: Tx, boq: BoqImport, rowNos?: number[]) {
    const matchedRows = boq.rows.filter((r) => !notMatched(r));
    if (matchedRows.length === 0) {
      throw new AppError('NOTHING_TO_CART', 409, 'Match at least one row first.');
    }
    if (rowNos) {
      const chosen = new Set(rowNos);
      return matchedRows.filter((r) => chosen.has(r.rowNo));
    }
    const progress = await progressOf(tx, ownerOf(boq), boq.id);
    const open = matchedRows.filter((r) => progress.get(r.rowNo) !== 'ordered');
    if (open.length === 0) {
      throw new AppError('NOTHING_TO_CART', 409, 'Every matched row is ordered already.');
    }
    return open;
  }

  /** Rows of one variant together, in the BOQ's order; held-back rows reported apart. */
  function grouped(rows: readonly BoqRow[]) {
    const skipped: { rowNo: number; code: string }[] = [];
    const groups = new Map<string, BoqRow[]>();
    for (const row of rows) {
      const held = heldBack(row);
      if (held) {
        skipped.push({ rowNo: row.rowNo, code: held });
        continue;
      }
      const id = row.match.variantId!;
      groups.set(id, [...(groups.get(id) ?? []), row]);
    }
    return { skipped, groups };
  }

  /**
   * B5, B8: one variant's rows onto its line, in a savepoint: their earlier places released (the
   * line they leave losing their units), the line set to its sources' sum with them, and the rows
   * placed. A refusal rolls the savepoint back; the caller then releases the rows.
   */
  async function cartGroup(
    tx: Tx,
    target: {
      customerId: string;
      boqId: string;
      variantId: string;
      place: CartPlace;
      /** The seller's offer chosen for the line (boq-ranking.md R8); the buy box's otherwise. */
      offerId?: string | undefined;
    },
    rows: readonly BoqRow[],
    now: Date,
  ): Promise<GroupResult> {
    const { customerId, boqId, variantId, place, offerId } = target;
    const rowNos = rows.map((r) => r.rowNo);
    const own = rows.reduce((sum, r) => sum + r.cartQuantity!, 0);
    try {
      await tx.transaction(async (sp) => {
        const line = (await cart.lines(customerId, sp)).find((l) => l.variantId === variantId);
        await releaseRows(sp, boqId, rowNos, now, line?.id);
        const others = line ? await sumOnLine(sp, line.id) : 0;
        // The cart's refusals are thrown before it writes; the savepoint undoes the release.
        const set = await cart.set(
          customerId,
          { variantId, quantity: own + others, ...(offerId ? { offerId } : {}) },
          place,
          sp,
        );
        const placed = rows.map((r) => ({ rowNo: r.rowNo, quantity: r.cartQuantity! }));
        await placeRows(sp, boqId, set.lineId, placed, now);
      });
      return { ok: true };
    } catch (error) {
      if (!(error instanceof AppError) || error.status >= 500) throw error;
      return { ok: false, code: error.code };
    }
  }

  /**
   * B5, B8: each matched row's line set to the units its rows ask (this BOQ's rows, with any other
   * BOQ's rows on that line), never added to twice; each row placed on its line. A full cart
   * leaves the rest as the remainder; other refusals are reported per row. A row not carted here
   * (no longer matched, held back, refused) leaves the cart's lineage with its units.
   */
  async function toCart(
    access: BoqAccess,
    id: string,
    place: CartPlace,
    actor: Actor,
    rowNos?: number[],
    /** boq-ranking.md R8: the offer chosen per variant; the buy box's for any other. */
    offers?: ReadonlyMap<string, string>,
  ): Promise<CartedBoq> {
    // The cart is the acting buyer's own, also for a business's BOQ (B11).
    const { customerId } = access;
    return db.transaction(async (tx) => {
      const current = await core.lock(tx, access, id);
      await lockCart(tx, customerId);
      const now = clock.now();
      // B11: rows on another member's line stay theirs; this add neither moves nor releases them.
      const elsewhere = await rowsInOtherCarts(tx, id, customerId);
      const here = (rowNo: number) => !elsewhere.has(rowNo);
      const unmatched = current.rows.filter(notMatched).map((r) => r.rowNo);
      await releaseRows(tx, id, unmatched.filter(here), now);
      // TD-03: rows a live RFQ asks for are bought through it, never also from the cart.
      const asked = await rowsOnLiveRfqs(tx, id);
      const chosen = await rowsToCart(tx, current, rowNos);
      const wanted = chosen.filter((r) => !asked.has(r.rowNo));
      const { skipped, groups } = grouped(wanted.filter((r) => here(r.rowNo)));
      wanted
        .filter((r) => !here(r.rowNo))
        .forEach((r) => skipped.push({ rowNo: r.rowNo, code: 'in_other_cart' }));
      chosen
        .filter((r) => asked.has(r.rowNo))
        .forEach((r) => skipped.push({ rowNo: r.rowNo, code: 'in_rfq' }));
      await releaseRows(tx, id, skipped.map((s) => s.rowNo).filter(here), now);
      const sellable = byId(await core.boq.variants([...groups.keys()]));
      const added: CartedBoq['added'] = [];
      const remaining: number[] = [];
      for (const [variantId, rows] of groups) {
        const result = sellable.has(variantId)
          ? await cartGroup(
              tx,
              { customerId, boqId: id, variantId, place, offerId: offers?.get(variantId) },
              rows,
              now,
            )
          : ({ ok: false, code: 'variant_unavailable' } as const);
        if (result.ok) {
          rows.forEach((r) => added.push({ rowNo: r.rowNo, variantId, quantity: r.cartQuantity! }));
          continue;
        }
        await releaseRows(
          tx,
          id,
          rows.map((r) => r.rowNo),
          now,
        );
        // A full cart refuses new lines only: their rows wait for the next batch.
        if (result.code === 'CART_FULL') remaining.push(...rows.map((r) => r.rowNo));
        else rows.forEach((r) => skipped.push({ rowNo: r.rowNo, code: result.code }));
      }
      const updated =
        added.length === 0
          ? current
          : await core.save(
              tx,
              current,
              'carted',
              actor,
              'commerce.boq.carted',
              { added: added.length, skipped: skipped.length, remaining: remaining.length },
              { cartedAt: clock.now() },
            );
      return {
        boq: updated,
        added: added.sort(byRow),
        skipped: skipped.sort(byRow),
        remaining: remaining.sort((a, b) => a - b),
        cartLimit: settings.at(CART_LINES),
      };
    });
  }

  return {
    toCart,
    /** B8: each row's progress (in a cart, ordered) for the review; ordered by its owner (B11). */
    progress: (boq: Pick<BoqImport, 'id' | 'customerId' | 'buyerOrgId'>) =>
      progressOf(db, ownerOf(boq), boq.id),
  };
}
