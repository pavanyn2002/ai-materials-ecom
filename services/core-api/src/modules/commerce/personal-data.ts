// Commerce's part in a person's data rights (docs/design/data-rights.md §6; materials-orders.md
// §2, marketplace-orders.md §2, shared-carts.md §2, boq.md §2, trade-extras.md §2, rfqs.md §2,
// samples.md §2, installation.md §2, promotions.md §6, trade-accounts.md §2).
// Export: their carts (lines, samples, installations, coupon, whom they buy for), BOQ imports
// with their rows' corrections, reorders, shared carts and the carts they took, checkouts, orders, claims, returns, RFQs with
// their lines, sample fee refunds, the materials list items they added and the stock-outs they
// met. Never a shared cart's token hash, a pickup code's digest, or Ops' names and notes.
// Erasure, by data class:
// - cart lines, cart samples, cart installations, cart coupons, cart buyers, BOQ imports (their
//   corrections, substitutions and cart sources go with them), reorders, shared cart takes: delete (only the
//   person uses them); voice confirmations (voice-personal-data.ts): delete;
// - shared carts: delete, unless someone else took one into their cart; then detach (revoked, the
//   note "[erased]"), so the other customer's take stays as it is;
// - materials orders: detach (the delivery note cleared, who took delivery and their own cancel
//   reason "[erased]"); hold 8 years once paid (tax), that is unless cancelled before payment;
// - checkouts: detach (the delivery contact's name and phone "[erased]", floor and note cleared);
//   hold 8 years once paid (tax);
// - order claims and returns: detach (their description "[erased]"); hold 8 years (tax: refunds
//   and credit notes); a return's notes by the supplier or Ops (TD-11: supplier_note,
//   decision_note, inspection_note) are kept, as Ops' order notes and a claim's decision note
//   are: the seller's or staff's words, not the buyer's;
// - sample fee refunds: hold 8 years (tax);
// - RFQs and RFQ lines: detach (the note and the lines' descriptions "[erased]"); sellers' bids
//   stay;
// - materials list items they added: detach (the note "[erased]"); the list is the project's;
// - stock-out misses and stock reservations: ids and counts only, kept (sellers' analytics);
//   Ops' order notes: staff's working notes, kept;
// - a checkout's buyer and its client and job labels: the business's, kept (Q9);
// - site facts (supplier-fulfilment.md F1): the person's own sites' facts are deleted, and the
//   facts an order was quoted for lose their instructions (the person's words), on their own
//   orders and on another's order delivered to their site; the note they wrote deciding an extra
//   charge is cleared; a business's sites' facts are the business's, kept;
// - pickup bookings, handovers and disputes (handover.md §7): detach (who collects or took the
//   goods, the document's last four, the vehicle's number, the device's position, the receiver's
//   signature, a dispute's words and the counter's note on a pickup that did not happen); what
//   happened, when, and its photos stay;
// - site stock (site-inventory.md §7, TD-26): the sites the person was named to keep: delete; the
//   business's stock, movements and transfers keep who recorded them by id and the business's
//   words (crew labels, notes), as receipts do;
// - supplier documents, their AI readings, invoice matches and overrides (invoice-matching.md §3,
//   TD-15): the two organisations' records of an order (tax documents), kept: who recorded,
//   confirmed, withdrew or overrode by id, and the organisations' words (a withdrawal's or an
//   override's reason), as receipts do; their files are the organisation's uploads, not a person's;
// - supplier credit (supplier-credit.md D14, TD-17): the free text a person wrote on a credit
//   account: a payment's reference and note (by the supplier's member who recorded it) and the reason it
//   was reversed, a buyer's flag note and an over-limit request's note and decision reason become "[erased]"; the
//   amounts, days and who did what by id stay, as the two businesses' accounting record;
// - price watches and alerts: delete (only the person uses them); an order's transport, its
//   changes and a shared trip: exported, kept with the order (watch-transport-personal-data.ts).
// Amounts never change.
// Blocks erasure: an order not released, refunded or cancelled; a checkout waiting for payment;
// an open or accepted claim; a return not settled or withdrawn; an RFQ open or being ordered; a
// sample fee refund due or asked for.
import {
  ERASED_TEXT,
  HOLD_REASONS,
  holdFor,
  safeRows,
  statutoryUntil,
  type ErasureBlocker,
  type LegalHold,
  type PersonalRecords,
} from '@platform/contracts/data-rights';
import type { Clock } from '@platform/kernel';
import type { Db, Tx } from '@platform/outbox';
import {
  and,
  asc,
  eq,
  getTableColumns,
  inArray,
  isNotNull,
  isNull,
  like,
  ne,
  notExists,
  notInArray,
  or,
  sql,
  type AnyColumn,
  type SQL,
} from 'drizzle-orm';
import type { PersonalDataPart } from '../privacy';
import { RETURN_OPEN } from './checkout-rules';
import { materialsListItems, materialsOrderClaims, materialsOrders } from './schema';
import { ownedBy } from './boq-owners';
import { commerceBoqCorrections, commerceBoqImports } from './schema-boqs';
import { commerceBoqSubstitutions } from './schema-substitutions';
import { deleteVoiceConfirmations, voiceConfirmationsOf } from './voice-personal-data';
import { deletePriceWatches, watchesAndTransportOf } from './watch-transport-personal-data';
import {
  commerceOrderExceptions,
  commerceOrderExtras,
  commerceOrderFulfilment,
  commerceSiteFacts,
} from './schema-fulfilment';
import { PICKUP_NOTE } from './handover-rules';
import { commerceStockoutMisses } from './schema-insights';
import { commerceOrderDispatches } from './schema-receiving';
import {
  commerceHandoverDisputes,
  commerceHandovers,
  commercePickupBookings,
} from './schema-handovers';
import { commerceSiteCustodians } from './schema-site-stock';
import {
  commerceSupplierCreditOverLimits,
  commerceSupplierCreditPayments,
} from './schema-supplier-credit';
import { commerceCartInstallations } from './schema-installations';
import {
  commerceCartBuyers,
  commerceCartCoupons,
  commerceCartLines,
  commerceCheckouts,
  commerceReturns,
  commerceSharedCarts,
  commerceSharedCartTakes,
  type DeliveryContact,
} from './schema-marketplace';
import { commerceReorders } from './schema-reorders';
import { commerceRfqLines, commerceRfqs } from './schema-rfqs';
import { commerceCartSamples, commerceSampleRefunds } from './schema-samples';

// Columns an export leaves out: digests, sweep bookkeeping, Ops' names, versions.
const { tokenHash: _tokenHash, ...sharedCartColumns } = getTableColumns(commerceSharedCarts);
const {
  pickupCodeHmac: _pickupCodeHmac,
  pickupCodeAttempts: _pickupCodeAttempts,
  releaseTriedAt: _releaseTried,
  refundTriedAt: _refundTried,
  version: _orderVersion,
  // Exported by the custom fields' own part, field by field (adaptability.md §6.1).
  custom: _orderCustom,
  ...orderColumns
} = getTableColumns(materialsOrders);
const {
  rejectRequestedBy: _rejectRequestedBy,
  rejectRequestedAt: _rejectRequestedAt,
  rejectRequestNote: _rejectRequestNote,
  decidedBy: _decidedBy,
  settleTriedAt: _settleTried,
  ...claimColumns
} = getTableColumns(materialsOrderClaims);
const {
  triedAt: _returnTried,
  version: _returnVersion,
  // TD-11: who at the seller or Ops authorised, answered, decided or inspected it.
  authorisedBy: _returnAuthorisedBy,
  supplierRespondedBy: _returnRespondedBy,
  decidedBy: _returnDecidedBy,
  inspectedBy: _returnInspectedBy,
  ...returnColumns
} = getTableColumns(commerceReturns);
const {
  attempts: _attempts,
  triedAt: _refundTriedAt,
  version: _refundVersion,
  ...sampleRefundColumns
} = getTableColumns(commerceSampleRefunds);
const { version: _checkoutVersion, ...checkoutColumns } = getTableColumns(commerceCheckouts);
const { version: _rfqVersion, ...rfqColumns } = getTableColumns(commerceRfqs);

/** An order that is finished; anything else is open business (I5). */
const ORDER_DONE = ['released', 'refunded', 'cancelled'] as const;
/** A delivery contact with nothing of the person left in it. */
const ERASED_DELIVERY: DeliveryContact = {
  contactName: ERASED_TEXT,
  contactPhone: ERASED_TEXT,
  floor: null,
  note: null,
};

/** Free text in a nullable column becomes "[erased]"; a null stays null. */
const erasedOrNull = (column: AnyColumn): SQL =>
  sql`case when ${column} is null then null else ${ERASED_TEXT}::text end`;
/** A column still holding words not yet erased. */
const unerased = (column: AnyColumn): SQL =>
  sql`(${column} is not null and ${column} <> ${ERASED_TEXT})`;

const blocker = (kind: string, ref: string, reason: string): ErasureBlocker => ({
  kind,
  ref,
  reason,
});

/** What a shipment carries, in Logistics' words (its `ReferenceKind`). */
interface ShipmentRef {
  kind: 'materials_order' | 'seller_order' | 'seller_order_return' | 'seller_order_replacement';
  id: string;
}

/**
 * The person's orders and returns as Logistics names what its shipments carry (logistics.md §2):
 * an order's goods and a replacement go to their site, a return is collected from it.
 */
export async function customerShipmentReferences(
  userId: string,
  db: Db | Tx,
): Promise<ShipmentRef[]> {
  const [orders, returns] = await Promise.all([
    db
      .select({ id: materialsOrders.id })
      .from(materialsOrders)
      .where(eq(materialsOrders.customerId, userId)),
    db
      .select({ id: commerceReturns.id })
      .from(commerceReturns)
      .where(eq(commerceReturns.customerId, userId)),
  ]);
  return [
    ...orders.flatMap((o) => [
      { kind: 'materials_order' as const, id: o.id },
      { kind: 'seller_order' as const, id: o.id },
    ]),
    ...returns.flatMap((r) => [
      { kind: 'seller_order_return' as const, id: r.id },
      { kind: 'seller_order_replacement' as const, id: r.id },
    ]),
  ];
}

export function commercePersonalData(deps: { db: Db; clock: Clock }): PersonalDataPart {
  const { db } = deps;
  // TD-03: their own RFQs; those they made for a business are the business's records (as B11's BOQs).
  const ownRfq = (userId: string) =>
    and(eq(commerceRfqs.customerId, userId), isNull(commerceRfqs.buyerOrgId));
  const theirRfqs = (userId: string) =>
    db.select({ id: commerceRfqs.id }).from(commerceRfqs).where(ownRfq(userId));

  async function exportSaved(userId: string): Promise<PersonalRecords> {
    const [lines, samples, installations, coupons, buyers, boqs, reorders, shared, takes] =
      await Promise.all([
        db.select().from(commerceCartLines).where(eq(commerceCartLines.customerId, userId)),
        db.select().from(commerceCartSamples).where(eq(commerceCartSamples.customerId, userId)),
        db
          .select()
          .from(commerceCartInstallations)
          .where(eq(commerceCartInstallations.customerId, userId)),
        db.select().from(commerceCartCoupons).where(eq(commerceCartCoupons.customerId, userId)),
        db.select().from(commerceCartBuyers).where(eq(commerceCartBuyers.customerId, userId)),
        // B11: their own BOQs; those they made for a business are the business's records.
        db
          .select()
          .from(commerceBoqImports)
          .where(ownedBy({ kind: 'person', customerId: userId })),
        db.select().from(commerceReorders).where(eq(commerceReorders.customerId, userId)),
        db
          .select(sharedCartColumns)
          .from(commerceSharedCarts)
          .where(eq(commerceSharedCarts.sharerId, userId)),
        db
          .select()
          .from(commerceSharedCartTakes)
          .where(eq(commerceSharedCartTakes.customerId, userId)),
      ]);
    return {
      cart_lines: safeRows(lines),
      cart_samples: safeRows(samples),
      cart_installations: safeRows(installations),
      cart_coupons: safeRows(coupons),
      cart_buyers: safeRows(buyers),
      boq_imports: safeRows(boqs),
      // TD-02 (boq.md B7): the buyer's corrections of their BOQs' rows, with their BOQs.
      boq_corrections: safeRows(
        boqs.length === 0
          ? []
          : await db
              .select()
              .from(commerceBoqCorrections)
              .where(
                inArray(
                  commerceBoqCorrections.boqId,
                  boqs.map((b) => b.id),
                ),
              ),
      ),
      // TD-20 (grounded-assistance.md §4): the substitutions approved on their BOQs' rows.
      boq_substitutions: safeRows(
        boqs.length === 0
          ? []
          : await db
              .select()
              .from(commerceBoqSubstitutions)
              .where(
                inArray(
                  commerceBoqSubstitutions.boqId,
                  boqs.map((b) => b.id),
                ),
              ),
      ),
      reorders: safeRows(reorders),
      shared_carts: safeRows(shared),
      shared_cart_takes: safeRows(takes),
    };
  }

  async function exportOrders(userId: string): Promise<PersonalRecords> {
    const [checkouts, orders, claims, returns, refunds] = await Promise.all([
      db
        .select(checkoutColumns)
        .from(commerceCheckouts)
        .where(eq(commerceCheckouts.customerId, userId))
        .orderBy(asc(commerceCheckouts.createdAt)),
      db
        .select(orderColumns)
        .from(materialsOrders)
        .where(eq(materialsOrders.customerId, userId))
        .orderBy(asc(materialsOrders.createdAt)),
      db
        .select(claimColumns)
        .from(materialsOrderClaims)
        .where(eq(materialsOrderClaims.customerId, userId)),
      db.select(returnColumns).from(commerceReturns).where(eq(commerceReturns.customerId, userId)),
      db
        .select(sampleRefundColumns)
        .from(commerceSampleRefunds)
        .where(eq(commerceSampleRefunds.customerId, userId)),
    ]);
    return {
      checkouts: safeRows(checkouts),
      orders: safeRows(orders),
      order_claims: safeRows(claims),
      returns: safeRows(returns),
      sample_fee_refunds: safeRows(refunds),
    };
  }

  async function exportRest(userId: string): Promise<PersonalRecords> {
    const [rfqs, rfqLines, listItems, misses, voice] = await Promise.all([
      db
        .select(rfqColumns)
        .from(commerceRfqs)
        .where(ownRfq(userId))
        .orderBy(asc(commerceRfqs.createdAt)),
      db
        .select()
        .from(commerceRfqLines)
        .where(inArray(commerceRfqLines.rfqId, theirRfqs(userId)))
        .orderBy(asc(commerceRfqLines.rfqId), asc(commerceRfqLines.lineNo)),
      db
        .select()
        .from(materialsListItems)
        .where(
          and(
            eq(materialsListItems.addedByKind, 'customer'),
            eq(materialsListItems.addedBy, userId),
          ),
        ),
      db.select().from(commerceStockoutMisses).where(eq(commerceStockoutMisses.customerId, userId)),
      // TD-25 (voice-support.md §4): the lines they confirmed from voice drafts; no words said.
      voiceConfirmationsOf(db, userId),
    ]);
    return {
      rfqs: safeRows(rfqs),
      rfq_lines: safeRows(rfqLines),
      list_items: safeRows(listItems),
      stockout_misses: safeRows(misses),
      voice_confirmations: safeRows(voice),
    };
  }

  async function blockersOf(userId: string): Promise<ErasureBlocker[]> {
    const [orders, checkouts, claims, returns, rfqs, refunds] = await Promise.all([
      db
        .select({ id: materialsOrders.id, kind: materialsOrders.kind })
        .from(materialsOrders)
        .where(
          and(
            eq(materialsOrders.customerId, userId),
            notInArray(materialsOrders.status, [...ORDER_DONE]),
          ),
        ),
      db
        .select({ id: commerceCheckouts.id })
        .from(commerceCheckouts)
        .where(
          and(
            eq(commerceCheckouts.customerId, userId),
            eq(commerceCheckouts.status, 'pending_payment'),
          ),
        ),
      db
        .select({ id: materialsOrderClaims.id })
        .from(materialsOrderClaims)
        .where(
          and(
            eq(materialsOrderClaims.customerId, userId),
            inArray(materialsOrderClaims.status, ['open', 'accepted']),
          ),
        ),
      db
        .select({ id: commerceReturns.id })
        .from(commerceReturns)
        .where(
          and(
            eq(commerceReturns.customerId, userId),
            inArray(commerceReturns.status, [...RETURN_OPEN]),
          ),
        ),
      db
        .select({ id: commerceRfqs.id })
        .from(commerceRfqs)
        .where(and(ownRfq(userId), inArray(commerceRfqs.status, ['open', 'ordering']))),
      db
        .select({ id: commerceSampleRefunds.id })
        .from(commerceSampleRefunds)
        .where(
          and(
            eq(commerceSampleRefunds.customerId, userId),
            inArray(commerceSampleRefunds.status, ['due', 'requested']),
          ),
        ),
    ]);
    return [
      ...orders.map((o) =>
        blocker(
          o.kind === 'project' ? 'materials_order' : 'seller_order',
          o.id,
          'An order not yet finished: it is released, refunded or cancelled first.',
        ),
      ),
      ...checkouts.map((c) =>
        blocker('checkout', c.id, 'A checkout waiting for payment: it is paid or lapses first.'),
      ),
      ...claims.map((c) =>
        blocker('order_claim', c.id, 'An open claim on an order: it is decided first.'),
      ),
      ...returns.map((r) =>
        blocker('return', r.id, 'A return under way: it is settled or withdrawn first.'),
      ),
      ...rfqs.map((r) =>
        blocker('rfq', r.id, 'An open request for quotes: it is ordered or cancelled first.'),
      ),
      ...refunds.map((r) =>
        blocker('sample_fee_refund', r.id, 'A sample fee refund in flight: it is refunded first.'),
      ),
    ];
  }

  /** The carts: only the person uses them. */
  async function deleteCarts(tx: Tx, userId: string): Promise<Record<string, number>> {
    const lines = await tx
      .delete(commerceCartLines)
      .where(eq(commerceCartLines.customerId, userId))
      .returning({ id: commerceCartLines.id });
    const samples = await tx
      .delete(commerceCartSamples)
      .where(eq(commerceCartSamples.customerId, userId))
      .returning({ id: commerceCartSamples.id });
    const installations = await tx
      .delete(commerceCartInstallations)
      .where(eq(commerceCartInstallations.customerId, userId))
      .returning({ variantId: commerceCartInstallations.variantId });
    const coupons = await tx
      .delete(commerceCartCoupons)
      .where(eq(commerceCartCoupons.customerId, userId))
      .returning({ code: commerceCartCoupons.code });
    const buyers = await tx
      .delete(commerceCartBuyers)
      .where(eq(commerceCartBuyers.customerId, userId))
      .returning({ orgId: commerceCartBuyers.orgId });
    return {
      'cart lines': lines.length,
      'cart samples': samples.length,
      'cart installations': installations.length,
      'cart coupons': coupons.length,
      'cart buyers': buyers.length,
    };
  }

  /** Saved lists, and the shared carts no one else took. */
  async function deleteSaved(tx: Tx, userId: string): Promise<Record<string, number>> {
    // B11: a business's BOQs they made stay the business's (their id stays as its maker's, as in
    // the audit); only their own go.
    const boqs = await tx
      .delete(commerceBoqImports)
      .where(ownedBy({ kind: 'person', customerId: userId }))
      .returning({ id: commerceBoqImports.id });
    const reorders = await tx
      .delete(commerceReorders)
      .where(eq(commerceReorders.customerId, userId))
      .returning({ id: commerceReorders.id });
    const takes = await tx
      .delete(commerceSharedCartTakes)
      .where(eq(commerceSharedCartTakes.customerId, userId))
      .returning({ id: commerceSharedCartTakes.sharedCartId });
    const taken = tx
      .select({ id: commerceSharedCartTakes.sharedCartId })
      .from(commerceSharedCartTakes)
      .where(eq(commerceSharedCartTakes.sharedCartId, commerceSharedCarts.id));
    const shared = await tx
      .delete(commerceSharedCarts)
      .where(and(eq(commerceSharedCarts.sharerId, userId), notExists(taken)))
      .returning({ id: commerceSharedCarts.id });
    // site-inventory.md §7 item 7 (TD-26): the sites they were named to keep. A site's stock and
    // its movements are the business's records: who recorded them stays by id, as in receipts.
    const custodian = await tx
      .delete(commerceSiteCustodians)
      .where(eq(commerceSiteCustodians.userId, userId))
      .returning({ id: commerceSiteCustodians.contextId });
    return {
      'site custodian assignments': custodian.length,
      'BOQ imports': boqs.length,
      reorders: reorders.length,
      'shared cart takes': takes.length,
      'shared carts': shared.length,
      // TD-25 (voice-support.md §4): only the person uses them.
      'voice confirmations': await deleteVoiceConfirmations(tx, userId),
    };
  }

  /** A shared cart someone else took: revoked, and the sharer's note erased. */
  async function detachSharedCarts(tx: Tx, userId: string, at: Date): Promise<number> {
    const now = at.toISOString();
    const rows = await tx
      .update(commerceSharedCarts)
      .set({
        note: erasedOrNull(commerceSharedCarts.note),
        revokedAt: sql`coalesce(${commerceSharedCarts.revokedAt}, ${now}::timestamptz)`,
      })
      .where(
        and(
          eq(commerceSharedCarts.sharerId, userId),
          or(isNull(commerceSharedCarts.revokedAt), unerased(commerceSharedCarts.note)),
        ),
      )
      .returning({ id: commerceSharedCarts.id });
    return rows.length;
  }

  /** Orders' delivery words and checkouts' delivery contact; the terms stay frozen. */
  async function detachOrders(tx: Tx, userId: string): Promise<Record<string, number>> {
    const reason = materialsOrders.cancelReason;
    const byCustomer = eq(materialsOrders.cancelledBy, 'customer');
    const theirCancel = sql`(${byCustomer} and ${unerased(reason)})`;
    const orders = await tx
      .update(materialsOrders)
      .set({
        siteNote: null,
        receivedBy: erasedOrNull(materialsOrders.receivedBy),
        cancelReason: sql`case when ${theirCancel} then ${ERASED_TEXT}::text else ${reason} end`,
      })
      .where(
        and(
          eq(materialsOrders.customerId, userId),
          or(
            isNotNull(materialsOrders.siteNote),
            unerased(materialsOrders.receivedBy),
            theirCancel,
          ),
        ),
      )
      .returning({ id: materialsOrders.id });
    // goods-receiving.md R2: who took each part of the person's orders, as the seller wrote it.
    await tx
      .update(commerceOrderDispatches)
      .set({ receivedBy: erasedOrNull(commerceOrderDispatches.receivedBy) })
      .where(
        and(
          unerased(commerceOrderDispatches.receivedBy),
          inArray(
            commerceOrderDispatches.orderId,
            tx
              .select({ id: materialsOrders.id })
              .from(materialsOrders)
              .where(eq(materialsOrders.customerId, userId)),
          ),
        ),
      );
    const checkouts = await tx
      .update(commerceCheckouts)
      .set({ delivery: ERASED_DELIVERY })
      .where(
        and(
          eq(commerceCheckouts.customerId, userId),
          sql`${commerceCheckouts.delivery}->>'contactName' is distinct from ${ERASED_TEXT}`,
        ),
      )
      .returning({ id: commerceCheckouts.id });
    // supplier-fulfilment.md F1: the facts of the person's own sites go with them, and an order
    // keeps the facts it was quoted for without their words. Counted with the orders above.
    // The frozen instructions are the words of whoever described the site: scrubbed on the
    // person's own orders and on anyone's order delivered to an address whose facts are theirs
    // (a vendor buying a job's materials for the person's site). Before the facts go.
    await tx
      .update(commerceOrderFulfilment)
      .set({
        site: sql`jsonb_set(${commerceOrderFulfilment.site}, '{instructions}', 'null'::jsonb)`,
      })
      .where(
        and(
          sql`${commerceOrderFulfilment.site}->>'instructions' is not null`,
          inArray(
            commerceOrderFulfilment.orderId,
            tx
              .select({ id: materialsOrders.id })
              .from(materialsOrders)
              .where(
                or(
                  eq(materialsOrders.customerId, userId),
                  inArray(
                    materialsOrders.addressId,
                    tx
                      .select({ id: commerceSiteFacts.addressId })
                      .from(commerceSiteFacts)
                      .where(
                        and(
                          eq(commerceSiteFacts.ownerKind, 'user'),
                          eq(commerceSiteFacts.ownerId, userId),
                        ),
                      ),
                  ),
                ),
              ),
          ),
        ),
      );
    await tx
      .delete(commerceSiteFacts)
      .where(and(eq(commerceSiteFacts.ownerKind, 'user'), eq(commerceSiteFacts.ownerId, userId)));
    // What the person wrote when they approved or declined an extra charge.
    await tx
      .update(commerceOrderExtras)
      .set({ decisionNote: null })
      .where(
        and(eq(commerceOrderExtras.decidedBy, userId), isNotNull(commerceOrderExtras.decisionNote)),
      );
    await detachHandovers(tx, userId);
    await detachSupplierCredit(tx, userId);
    return { 'materials orders': orders.length, checkouts: checkouts.length };
  }

  /**
   * supplier-credit.md D14 (TD-17): the words a person wrote on a supplier's credit account: the
   * reference and note of a payment they recorded, the note they flagged one with, and the note and
   * reason on an over-limit request they asked or decided. The rows, amounts and ids stay.
   */
  async function detachSupplierCredit(tx: Tx, userId: string): Promise<void> {
    const p = commerceSupplierCreditPayments;
    await tx
      .update(p)
      .set({ reference: erasedOrNull(p.reference), note: erasedOrNull(p.note) })
      .where(and(eq(p.recordedBy, userId), or(unerased(p.reference), unerased(p.note))));
    await tx
      .update(p)
      .set({ reverseReason: erasedOrNull(p.reverseReason) })
      .where(and(eq(p.reversedBy, userId), unerased(p.reverseReason)));
    await tx
      .update(p)
      .set({ flagNote: erasedOrNull(p.flagNote) })
      .where(and(eq(p.flaggedBy, userId), unerased(p.flagNote)));
    const o = commerceSupplierCreditOverLimits;
    await tx
      .update(o)
      .set({ note: erasedOrNull(o.note) })
      .where(and(eq(o.askedBy, userId), unerased(o.note)));
    await tx
      .update(o)
      .set({ decisionReason: erasedOrNull(o.decisionReason) })
      .where(and(eq(o.decidedBy, userId), unerased(o.decisionReason)));
  }

  /**
   * handover.md §7 (TD-19): who the person named to collect (name, number, document's last four,
   * vehicle), who took their goods, the document shown, the device's position and the receiver's
   * signature, their words disputing a handover, and what the counter wrote of a pickup that did
   * not happen. A handover's other facts stay as written (its trigger allows only these to
   * change, and only to "[erased]" or nothing); the photos stay with it as the seller's proof.
   */
  async function detachHandovers(tx: Tx, userId: string): Promise<void> {
    const ownOrders = tx
      .select({ id: materialsOrders.id })
      .from(materialsOrders)
      .where(eq(materialsOrders.customerId, userId));
    const b = commercePickupBookings;
    await tx
      .update(b)
      .set({
        collectorName: erasedOrNull(b.collectorName),
        collectorPhone: null,
        collectorIdLast4: erasedOrNull(b.collectorIdLast4),
        vehicleNumber: null,
      })
      .where(
        and(
          eq(b.customerId, userId),
          or(
            unerased(b.collectorName),
            isNotNull(b.collectorPhone),
            unerased(b.collectorIdLast4),
            isNotNull(b.vehicleNumber),
          ),
        ),
      );
    const h = commerceHandovers;
    await tx
      .update(h)
      .set({
        receivedBy: ERASED_TEXT,
        collectorIdLast4: erasedOrNull(h.collectorIdLast4),
        lat: null,
        lng: null,
        signatureMediaId: null,
      })
      .where(
        and(
          eq(h.customerId, userId),
          or(
            ne(h.receivedBy, ERASED_TEXT),
            unerased(h.collectorIdLast4),
            isNotNull(h.lat),
            isNotNull(h.signatureMediaId),
          ),
        ),
      );
    await tx
      .update(commerceHandoverDisputes)
      .set({ reason: ERASED_TEXT })
      .where(
        and(
          eq(commerceHandoverDisputes.customerId, userId),
          ne(commerceHandoverDisputes.reason, ERASED_TEXT),
        ),
      );
    // P5: the counter's words on a pickup of theirs that did not happen may name the collector.
    const x = commerceOrderExceptions;
    await tx
      .update(x)
      .set({ note: `${PICKUP_NOTE}${ERASED_TEXT}` })
      .where(
        and(
          inArray(x.kind, ['recipient_unavailable', 'delivery_failed']),
          like(x.note, `${PICKUP_NOTE}%`),
          ne(x.note, `${PICKUP_NOTE}${ERASED_TEXT}`),
          inArray(x.orderId, ownOrders),
        ),
      );
  }

  /** Words the person wrote on claims, returns, RFQs and materials lists. */
  async function detachWords(tx: Tx, userId: string): Promise<Record<string, number>> {
    const claims = await tx
      .update(materialsOrderClaims)
      .set({ description: ERASED_TEXT })
      .where(
        and(
          eq(materialsOrderClaims.customerId, userId),
          ne(materialsOrderClaims.description, ERASED_TEXT),
        ),
      )
      .returning({ id: materialsOrderClaims.id });
    const returns = await tx
      .update(commerceReturns)
      .set({ description: ERASED_TEXT })
      .where(
        and(eq(commerceReturns.customerId, userId), ne(commerceReturns.description, ERASED_TEXT)),
      )
      .returning({ id: commerceReturns.id });
    const rfqs = await tx
      .update(commerceRfqs)
      .set({ note: erasedOrNull(commerceRfqs.note) })
      .where(and(ownRfq(userId), unerased(commerceRfqs.note)))
      .returning({ id: commerceRfqs.id });
    const rfqLines = await tx
      .update(commerceRfqLines)
      .set({ description: ERASED_TEXT })
      .where(
        and(
          inArray(commerceRfqLines.rfqId, theirRfqs(userId)),
          ne(commerceRfqLines.description, ERASED_TEXT),
        ),
      )
      .returning({ rfqId: commerceRfqLines.rfqId });
    const listItems = await tx
      .update(materialsListItems)
      .set({ note: ERASED_TEXT })
      .where(
        and(
          eq(materialsListItems.addedByKind, 'customer'),
          eq(materialsListItems.addedBy, userId),
          unerased(materialsListItems.note),
        ),
      )
      .returning({ id: materialsListItems.id });
    return {
      'order claims': claims.length,
      returns: returns.length,
      RFQs: rfqs.length,
      'RFQ lines': rfqLines.length,
      'materials list items': listItems.length,
    };
  }

  /** What a law keeps, by the records' own dates, so a second erase reports the same. */
  async function holds(tx: Tx, userId: string): Promise<LegalHold[]> {
    const orders = await tx
      .select({ createdAt: materialsOrders.createdAt, releasedAt: materialsOrders.releasedAt })
      .from(materialsOrders)
      .where(and(eq(materialsOrders.customerId, userId), ne(materialsOrders.status, 'cancelled')));
    const checkouts = await tx
      .select({ createdAt: commerceCheckouts.createdAt, paidAt: commerceCheckouts.paidAt })
      .from(commerceCheckouts)
      .where(and(eq(commerceCheckouts.customerId, userId), eq(commerceCheckouts.status, 'paid')));
    const claims = await tx
      .select({ createdAt: materialsOrderClaims.createdAt, at: materialsOrderClaims.settledAt })
      .from(materialsOrderClaims)
      .where(eq(materialsOrderClaims.customerId, userId));
    const returns = await tx
      .select({ createdAt: commerceReturns.createdAt, at: commerceReturns.settledAt })
      .from(commerceReturns)
      .where(eq(commerceReturns.customerId, userId));
    const refunds = await tx
      .select({ createdAt: commerceSampleRefunds.createdAt, at: commerceSampleRefunds.refundedAt })
      .from(commerceSampleRefunds)
      .where(eq(commerceSampleRefunds.customerId, userId));
    const tax = (dataClass: string, dates: Date[]) =>
      holdFor(dataClass, HOLD_REASONS.tax, dates, statutoryUntil);
    return [
      ...tax(
        'materials orders',
        orders.map((o) => o.releasedAt ?? o.createdAt),
      ),
      ...tax(
        'checkouts',
        checkouts.map((c) => c.paidAt ?? c.createdAt),
      ),
      ...tax(
        'order claims',
        claims.map((c) => c.at ?? c.createdAt),
      ),
      ...tax(
        'returns',
        returns.map((r) => r.at ?? r.createdAt),
      ),
      ...tax(
        'sample fee refunds',
        refunds.map((r) => r.at ?? r.createdAt),
      ),
    ];
  }

  return {
    name: 'core-api.commerce',

    async export(userId): Promise<PersonalRecords> {
      const [saved, orders, rest, watched] = await Promise.all([
        exportSaved(userId),
        exportOrders(userId),
        exportRest(userId),
        watchesAndTransportOf(db, userId),
      ]);
      return { ...saved, ...orders, ...rest, ...watched };
    },

    blockers: (userId) => blockersOf(userId),

    erase: (userId, context) =>
      db.transaction(async (tx) => {
        const carts = await deleteCarts(tx, userId);
        const saved = await deleteSaved(tx, userId);
        const watches = await deletePriceWatches(tx, userId);
        const shared = await detachSharedCarts(tx, userId, context.at);
        const orders = await detachOrders(tx, userId);
        const words = await detachWords(tx, userId);
        return {
          deleted: { ...carts, ...saved, ...watches },
          detached: { 'shared carts': shared, ...orders, ...words },
          held: await holds(tx, userId),
        };
      }),
  };
}
