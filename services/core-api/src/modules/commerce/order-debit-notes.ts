// A price increase after a seller order was invoiced (docs/design/gst-documents.md §3; FG-05):
// the seller proposes the further value of invoiced lines; the buyer pays it into the order's hold
// by a top-up (partial-payments.md D4) or declines; once the money is held, Payments issues the
// seller's debit note against its goods invoice (CGST Act s.34(3)), and the order's release adds
// it (D2). Nothing is released while an increase is being paid or is paid without its document
// (D3). Payments is called outside every lock, idempotent by key; the sweep finishes what a lost
// answer, a late event or an ended order left.
import type { KnownEvent } from '@platform/contracts';
import { AppError, newId, type Clock } from '@platform/kernel';
import type { Db, Tx } from '@platform/outbox';
import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import { paymentsKey } from '../payments-client';
import type { SettingsReader } from '../settings';
import { owedBalance } from './balance-gate';
import {
  DEBITABLE_ORDER_STATUSES,
  debitProblems,
  OPEN_DEBIT_STATUSES,
  pricedDebit,
  type DebitLineInput,
  type DebitNoteStatus,
} from './debit-note-rules';
import { BALANCE_PAY_MINUTES } from './deposit-settings';
import type { CheckoutPayments, OrderInvoices } from './ports';
import { materialsOrders, type MaterialsOrder } from './schema';
import { commerceOrderDebitNotes, type OrderDebitNote } from './schema-debit-notes';
import { wrongState, type Actor, type OrderStore } from './store';

const SWEEP_BATCH = 50;
const MINUTE_MS = 60_000;
/** Orders whose money went back or was paid out: an increase not yet issued ends with them. */
const ENDED: readonly string[] = ['refunding', 'refunded', 'cancelled', 'released'];

const notFound = () => new AppError('NOT_FOUND', 404, 'No such price increase.');
const processing = () =>
  new AppError(
    'DEBIT_NOTE_PROCESSING',
    409,
    'A payment into this order is being processed; try again shortly.',
  );
const isCode = (error: unknown, ...codes: string[]) =>
  error instanceof AppError && codes.includes(error.code);

export function createOrderDebitNotes(deps: {
  db: Db;
  clock: Clock;
  settings: SettingsReader;
  store: OrderStore;
  checkoutPayments: Pick<
    CheckoutPayments,
    'topUp' | 'intentState' | 'cancelIntent' | 'refundWithContribution'
  >;
  invoices: Pick<OrderInvoices, 'debitNote'>;
}) {
  const { db, clock, settings, store, checkoutPayments, invoices } = deps;
  const aggregate = (orderId: string) => ({ type: 'materials_order', id: orderId });

  async function lockNote(tx: Tx, order: MaterialsOrder, noteId: string) {
    const [row] = await tx
      .select()
      .from(commerceOrderDebitNotes)
      .where(
        and(eq(commerceOrderDebitNotes.id, noteId), eq(commerceOrderDebitNotes.orderId, order.id)),
      )
      .for('update');
    if (!row) throw notFound();
    return row;
  }

  async function noteOf(order: MaterialsOrder, noteId: string) {
    const [row] = await db
      .select()
      .from(commerceOrderDebitNotes)
      .where(
        and(eq(commerceOrderDebitNotes.id, noteId), eq(commerceOrderDebitNotes.orderId, order.id)),
      );
    if (!row) throw notFound();
    return row;
  }

  async function patch(tx: Tx, row: OrderDebitNote, set: Partial<OrderDebitNote>) {
    const [next] = await tx
      .update(commerceOrderDebitNotes)
      .set({ ...set, version: row.version + 1, updatedAt: clock.now() })
      .where(eq(commerceOrderDebitNotes.id, row.id))
      .returning();
    return next!;
  }

  /** A note leaves `proposed` (or an unpaid `accepted`) for good: declined, withdrawn, lapsed. */
  async function close(
    order: MaterialsOrder,
    noteId: string,
    to: Extract<DebitNoteStatus, 'declined' | 'withdrawn'>,
    actor: Actor,
  ) {
    return db.transaction(async (tx) => {
      const row = await lockNote(tx, order, noteId);
      if (row.status === to) return row;
      if (row.status !== 'proposed') {
        throw new AppError(
          'DEBIT_NOTE_INVALID_STATE',
          409,
          `A ${row.status} price increase cannot be ${to}.`,
        );
      }
      const next = await patch(tx, row, {
        status: to,
        decidedBy: actor.id,
        decidedAt: clock.now(),
      });
      await store.audit(tx, actor, `commerce.debit_note.${to}`, aggregate(order.id), {
        noteId: row.id,
      });
      return next;
    });
  }

  /**
   * Issues a paid note at Payments (by its key), then records it; an ended order's lapses. FG-12
   * review H2: the note's row stays locked across the call (as a payout's is across its transfer),
   * so Ops voiding it waits for the answer and finds it issued, or the issue finds it voiding and
   * asks nothing; a note's money is never both returned and invoiced.
   */
  async function issue(order: MaterialsOrder, row: OrderDebitNote): Promise<boolean> {
    if (row.clearedAt && row.status === 'paid') return false;
    if (ENDED.includes(order.status)) return lapse(order, row);
    const outcome = await db.transaction(async (tx) => {
      const locked = await lockNote(tx, order, row.id);
      // Ops are voiding it: its money goes back to the buyer, never a document.
      if (locked.status !== 'paid' || locked.clearedAt) return 'skip' as const;
      const ref = await invoices
        .debitNote(
          order.invoiceId!,
          {
            reason: locked.reason,
            lines: locked.lines.map((l) => ({
              lineNo: l.lineNo,
              quantity: l.quantity,
              taxablePaise: BigInt(l.taxablePaise),
              gstPaise: BigInt(l.gstPaise),
            })),
          },
          paymentsKey(order.id, `debit-note-${row.id}`),
        )
        .catch((error: unknown) => {
          // The hold was refunded or released meanwhile (a cancel won): no document; it lapses.
          if (isCode(error, 'HOLD_INVALID_TRANSITION')) return null;
          throw error;
        });
      if (!ref) return 'lapse' as const;
      await patch(tx, locked, {
        status: 'issued',
        invoiceId: ref.id,
        number: ref.number,
        issuedAt: clock.now(),
      });
      await store.audit(tx, null, 'commerce.debit_note.issued', aggregate(order.id), {
        noteId: row.id,
        invoiceId: ref.id,
        number: ref.number,
      });
      return 'issued' as const;
    });
    if (outcome === 'lapse') return lapse(order, { ...row, status: 'paid' });
    return outcome === 'issued';
  }

  /**
   * Closes an open payment at Payments: true once it can no longer fund (closed, or never open);
   * false while a payment of it is being processed or was just paid (its event will follow).
   */
  async function closePayment(intentId: string): Promise<boolean> {
    const state = await checkoutPayments.intentState(intentId);
    if (state !== 'created') return state !== 'captured';
    return checkoutPayments.cancelIntent(intentId).then(
      () => true,
      (error: unknown) => {
        if (isCode(error, 'PAYMENT_PROCESSING', 'INTENT_PAID')) return false;
        throw error;
      },
    );
  }

  /**
   * The order ended first. An unpaid note simply lapses (its open payment is closed; one that
   * lands later is returned by Payments). A paid one's money is in the hold and goes back or out
   * with it: it lapses without a document, and the audit says so for Finance (D5).
   */
  async function lapse(order: MaterialsOrder, row: OrderDebitNote): Promise<boolean> {
    if (row.status === 'accepted' && row.intentId) {
      // One being paid right now waits for the next pass: its money may still land (review 2).
      if (!(await closePayment(row.intentId))) return false;
    }
    return db.transaction(async (tx) => {
      const locked = await lockNote(tx, order, row.id);
      if (!OPEN_DEBIT_STATUSES.includes(locked.status)) return false;
      await patch(tx, locked, { status: 'lapsed', decidedBy: null, decidedAt: clock.now() });
      await store.audit(tx, null, 'commerce.debit_note.lapsed', aggregate(order.id), {
        noteId: row.id,
        orderStatus: order.status,
        paid: locked.status === 'paid',
      });
      return true;
    });
  }

  /** The intent closed unpaid: the note is the buyer's to pay again (or decline). */
  async function reopen(order: MaterialsOrder, row: OrderDebitNote): Promise<boolean> {
    return db.transaction(async (tx) => {
      const locked = await lockNote(tx, order, row.id);
      if (locked.status !== 'accepted' || locked.intentId !== row.intentId) return false;
      await patch(tx, locked, { status: 'proposed', intentId: null, intentExpiresAt: null });
      return true;
    });
  }

  async function markPaid(tx: Tx, row: OrderDebitNote, how: 'paid' | 'recovered') {
    await patch(tx, row, { status: 'paid', paidAt: clock.now() });
    await store.audit(tx, null, `commerce.debit_note.${how}`, aggregate(row.orderId), {
      noteId: row.id,
      intentId: row.intentId,
      amountPaise: String(row.amountPaise),
    });
  }

  return {
    /** The order's increases, newest first. */
    async forOrder(orderId: string): Promise<OrderDebitNote[]> {
      return db
        .select()
        .from(commerceOrderDebitNotes)
        .where(eq(commerceOrderDebitNotes.orderId, orderId))
        .orderBy(desc(commerceOrderDebitNotes.proposedAt), desc(commerceOrderDebitNotes.id));
    },

    /** The seller asks for more on invoiced lines (D1); one open increase per order. */
    async propose(
      order: MaterialsOrder,
      input: { reason: string; lines: DebitLineInput[] },
      actor: Actor,
    ): Promise<OrderDebitNote> {
      const problems = debitProblems(order.lines, input.lines);
      if (problems.length > 0) {
        throw new AppError('DEBIT_NOTE_INVALID', 422, 'These lines cannot be debited.', {
          problems,
        });
      }
      const priced = pricedDebit(order.lines, input.lines);
      const now = clock.now();
      return db.transaction(async (tx) => {
        const current = await store.lock(tx, order.id);
        if (
          current.kind !== 'marketplace' ||
          !(DEBITABLE_ORDER_STATUSES as readonly string[]).includes(current.status) ||
          !current.invoiceId
        ) {
          throw wrongState(current, 'given a price increase');
        }
        if (await owedBalance(tx, current)) {
          throw new AppError(
            'BALANCE_DUE',
            409,
            'The buyer still owes this order’s balance; a price increase waits for it.',
          );
        }
        const [open] = await tx
          .select({ id: commerceOrderDebitNotes.id })
          .from(commerceOrderDebitNotes)
          .where(
            and(
              eq(commerceOrderDebitNotes.orderId, order.id),
              inArray(commerceOrderDebitNotes.status, [...OPEN_DEBIT_STATUSES]),
            ),
          );
        if (open) {
          throw new AppError(
            'DEBIT_NOTE_OPEN',
            409,
            'This order already has a price increase waiting; withdraw it first.',
          );
        }
        const [row] = await tx
          .insert(commerceOrderDebitNotes)
          .values({
            id: newId('odn'),
            orderId: order.id,
            sellerOrgId: current.sellerOrgId,
            originalInvoiceId: current.invoiceId,
            lines: priced.lines,
            reason: input.reason,
            amountPaise: priced.amountPaise,
            status: 'proposed',
            attempt: 0,
            proposedBy: actor.id,
            proposedAt: now,
            version: 1,
            updatedAt: now,
          })
          .returning();
        await store.audit(tx, actor, 'commerce.debit_note.proposed', aggregate(order.id), {
          noteId: row!.id,
          amountPaise: String(priced.amountPaise),
          lines: priced.lines.length,
        });
        return row!;
      });
    },

    withdraw: (order: MaterialsOrder, noteId: string, actor: Actor) =>
      close(order, noteId, 'withdrawn', actor),
    decline: (order: MaterialsOrder, noteId: string, actor: Actor) =>
      close(order, noteId, 'declined', actor),

    /**
     * The buyer pays the increase into the order's hold (D4 of partial-payments.md): opened or
     * replayed by the attempt's own key; one closed unpaid is given up and the next opened.
     */
    async pay(order: MaterialsOrder, noteId: string, actor: Actor) {
      const row = await noteOf(order, noteId);
      if (row.status !== 'proposed' && row.status !== 'accepted') {
        throw new AppError(
          'DEBIT_NOTE_INVALID_STATE',
          409,
          `A ${row.status} price increase is not paid.`,
        );
      }
      if (!(DEBITABLE_ORDER_STATUSES as readonly string[]).includes(order.status)) {
        throw wrongState(order, 'paid an increase');
      }
      const now = clock.now();
      // A proposed one opens its next attempt (one closed unpaid keeps its own key at Payments);
      // an open one is replayed by its own.
      let attempt = row.status === 'proposed' ? row.attempt + 1 : Math.max(row.attempt, 1);
      let expiresAt = new Date(now.getTime() + settings.at(BALANCE_PAY_MINUTES, now) * MINUTE_MS);
      if (row.status === 'accepted' && row.intentId) {
        const state = await checkoutPayments.intentState(row.intentId);
        if (state === 'captured') throw processing();
        if (state === 'created' && row.intentExpiresAt! > now) expiresAt = row.intentExpiresAt!;
        else {
          if (state === 'created') {
            await checkoutPayments.cancelIntent(row.intentId).catch((error: unknown) => {
              if (isCode(error, 'PAYMENT_PROCESSING', 'INTENT_PAID')) throw processing();
              throw error;
            });
          }
          attempt = row.attempt + 1;
        }
      }
      const intent = await checkoutPayments
        .topUp(
          order.holdId,
          { amountPaise: row.amountPaise, expiresAt },
          paymentsKey(order.id, `debit-${row.id}-${attempt}`),
        )
        .catch((error: unknown) => {
          if (isCode(error, 'TOP_UP_OPEN')) throw processing();
          if (isCode(error, 'HOLD_INVALID_TRANSITION')) throw wrongState(order, 'paid an increase');
          if (isCode(error, 'TOP_UP_PURPOSE')) {
            throw new AppError(
              'DEBIT_NOTE_NOT_PAYABLE',
              409,
              'This order was not paid online, so an increase cannot be paid into it here.',
            );
          }
          throw error;
        });
      if (intent.status !== 'created') throw processing();
      const recorded = await db.transaction(async (tx) => {
        const locked = await lockNote(tx, order, row.id);
        // Withdrawn or declined meanwhile: the payment just opened is closed below.
        if (locked.status !== 'proposed' && locked.status !== 'accepted') return false;
        if (locked.intentId === intent.intentId) return true;
        await patch(tx, locked, {
          status: 'accepted',
          intentId: intent.intentId,
          intentExpiresAt: intent.expiresAt,
          attempt,
        });
        await store.audit(tx, actor, 'commerce.debit_note.payment_opened', aggregate(order.id), {
          noteId: row.id,
          intentId: intent.intentId,
          attempt,
        });
        return true;
      });
      if (!recorded) {
        await checkoutPayments.cancelIntent(intent.intentId).catch(() => undefined);
        throw new AppError(
          'DEBIT_NOTE_INVALID_STATE',
          409,
          'This price increase was withdrawn or declined.',
        );
      }
      return {
        intentId: intent.intentId,
        amountPaise: row.amountPaise,
        expiresAt: intent.expiresAt,
        payment: intent.checkout,
      };
    },

    /**
     * Before a cancelled order's hold is read and returned (as balances' D8): an increase's open
     * payment is closed, so none lands after the refund and stays in the hold; one being paid
     * refuses (409 `DEBIT_NOTE_PROCESSING`) and the refund is asked again by its sweep.
     */
    async endPayment(orderId: string): Promise<void> {
      const [row] = await db
        .select()
        .from(commerceOrderDebitNotes)
        .where(
          and(
            eq(commerceOrderDebitNotes.orderId, orderId),
            eq(commerceOrderDebitNotes.status, 'accepted'),
          ),
        );
      if (!row?.intentId) return;
      if (!(await closePayment(row.intentId))) throw processing();
    },

    /**
     * FG-12 (money-edges.md M5): Ops clear a note stuck `paid` (Payments would not issue it), with
     * a reason. `issue` asks Payments again now (its refusal is Ops' to read); `void` returns the
     * note's money to the buyer from the order's hold (by the note's own key) and ends it without
     * a document, so the release matches the order's price again. Audited either way.
     */
    async clear(
      order: MaterialsOrder,
      noteId: string,
      input: { action: 'issue' | 'void'; reason: string },
      actor: Actor,
    ): Promise<OrderDebitNote> {
      const row = await noteOf(order, noteId);
      if (row.status !== 'paid') {
        throw new AppError(
          'DEBIT_NOTE_INVALID_STATE',
          409,
          `Only a note paid and not issued is cleared; this one is ${row.status}.`,
        );
      }
      const reason = input.reason.trim();
      if (input.action === 'issue') {
        if (row.clearedAt) {
          throw new AppError(
            'DEBIT_NOTE_VOIDING',
            409,
            'This note is being voided; void it again to finish.',
          );
        }
        await issue(order, row);
        return db.transaction(async (tx) => {
          const locked = await lockNote(tx, order, noteId);
          if (locked.status !== 'issued') {
            throw new AppError(
              'DEBIT_NOTE_NOT_ISSUED',
              409,
              `Payments did not issue it; the note is ${locked.status}. Void it instead.`,
            );
          }
          const next = await patch(tx, locked, {
            clearedBy: actor.id,
            clearedAt: clock.now(),
            clearReason: reason,
          });
          await store.audit(tx, actor, 'commerce.debit_note.cleared', aggregate(order.id), {
            noteId,
            action: 'issue',
            reason,
          });
          return next;
        });
      }
      // The intent first, under the note's lock: the sweep no longer issues a note being voided,
      // so its money never goes back to the buyer while its document is issued.
      await db.transaction(async (tx) => {
        const locked = await lockNote(tx, order, noteId);
        if (locked.status !== 'paid') {
          throw new AppError(
            'DEBIT_NOTE_INVALID_STATE',
            409,
            `Only a note paid and not issued is voided; this one is ${locked.status}.`,
          );
        }
        if (locked.clearedAt) return;
        await patch(tx, locked, {
          clearedBy: actor.id,
          clearedAt: clock.now(),
          clearReason: reason,
        });
      });
      const refunded = await checkoutPayments.refundWithContribution(
        order.holdId,
        row.amountPaise,
        0n,
        'Price increase voided',
        paymentsKey(order.id, `debit-note-void-${row.id}`),
      );
      const refundId = refunded ? refunded.refundId : null;
      if (!refundId) {
        throw new AppError('PAYMENTS_UNAVAILABLE', 503, 'The refund could not be confirmed.');
      }
      return db.transaction(async (tx) => {
        const locked = await lockNote(tx, order, noteId);
        if (locked.status === 'voided') return locked;
        if (locked.status !== 'paid') {
          throw new AppError(
            'DEBIT_NOTE_INVALID_STATE',
            409,
            `The note became ${locked.status} meanwhile; its refund ${refundId} is Finance's.`,
          );
        }
        const now = clock.now();
        const next = await patch(tx, locked, {
          status: 'voided',
          decidedBy: actor.id,
          decidedAt: now,
          voidRefundId: refundId,
        });
        await store.audit(tx, actor, 'commerce.debit_note.cleared', aggregate(order.id), {
          noteId,
          action: 'void',
          reason,
          refundId,
          amountPaise: String(locked.amountPaise),
        });
        return next;
      });
    },

    /** Payments topped the order's hold up by a note's payment: the note is paid, once. */
    async applyPaymentEvent(tx: Tx, event: KnownEvent): Promise<void> {
      // FG-12 review: a voided note's refund failed: its money is in the hold again, so the note
      // is paid again and waits for Ops (or the sweep) as before.
      if (event.type === 'payments.refund.failed.v1') {
        const refundId = event.data.refundId;
        if (!refundId) return;
        const [voided] = await tx
          .select()
          .from(commerceOrderDebitNotes)
          .where(eq(commerceOrderDebitNotes.voidRefundId, refundId))
          .for('update');
        if (!voided || voided.status !== 'voided') return;
        await patch(tx, voided, {
          status: 'paid',
          decidedBy: null,
          decidedAt: null,
          clearedBy: null,
          clearedAt: null,
          clearReason: null,
          voidRefundId: null,
        });
        await store.audit(tx, null, 'commerce.debit_note.void_failed', aggregate(voided.orderId), {
          noteId: voided.id,
          refundId,
        });
        return;
      }
      if (event.type !== 'payments.hold.topped_up.v1') return;
      const [row] = await tx
        .select()
        .from(commerceOrderDebitNotes)
        .where(eq(commerceOrderDebitNotes.intentId, event.data.intentId))
        .for('update');
      if (!row || row.status !== 'accepted') return;
      const [order] = await tx
        .select({ holdId: materialsOrders.holdId })
        .from(materialsOrders)
        .where(eq(materialsOrders.id, row.orderId));
      if (order?.holdId !== event.data.holdId) return;
      if (BigInt(event.data.amountPaise) !== row.amountPaise) {
        // Not what the note asks for: left for Finance, never issued on it (review 5).
        await store.audit(tx, null, 'commerce.debit_note.amount_mismatch', aggregate(row.orderId), {
          noteId: row.id,
          intentId: row.intentId,
          amountPaise: String(event.data.amountPaise),
        });
        return;
      }
      await markPaid(tx, row, 'paid');
    },

    /**
     * Least recently looked at first: a note whose order ended lapses; one whose payment was
     * captured unheard is recovered, one whose payment closed unpaid goes back to the buyer; a
     * paid one is issued at Payments. One failing leaves the rest their turn and is raised after.
     */
    async sweep(): Promise<number> {
      const due = await db
        .select()
        .from(commerceOrderDebitNotes)
        .where(inArray(commerceOrderDebitNotes.status, [...OPEN_DEBIT_STATUSES]))
        .orderBy(
          sql`${commerceOrderDebitNotes.sweptAt} asc nulls first`,
          asc(commerceOrderDebitNotes.id),
        )
        .limit(SWEEP_BATCH);
      if (due.length === 0) return 0;
      const now = clock.now();
      await db
        .update(commerceOrderDebitNotes)
        .set({ sweptAt: now })
        .where(
          inArray(
            commerceOrderDebitNotes.id,
            due.map((r) => r.id),
          ),
        );
      let moved = 0;
      let failure: unknown;
      for (const row of due) {
        try {
          const order = await store.get(row.orderId);
          if (row.status === 'paid') {
            if (await issue(order, row)) moved += 1;
            continue;
          }
          if (row.status === 'proposed') {
            // Left unpaid while the order moved on: it can no longer be paid.
            if (!(DEBITABLE_ORDER_STATUSES as readonly string[]).includes(order.status)) {
              if (await lapse(order, row)) moved += 1;
            }
            continue;
          }
          const state = await checkoutPayments.intentState(row.intentId!);
          if (state === 'captured') {
            const recovered = await db.transaction(async (tx) => {
              const locked = await lockNote(tx, order, row.id);
              if (locked.status !== 'accepted') return false;
              await markPaid(tx, locked, 'recovered');
              return true;
            });
            if (recovered) moved += 1;
            continue;
          }
          if (ENDED.includes(order.status)) {
            if (await lapse(order, row)) moved += 1;
            continue;
          }
          // Still open and in time: the buyer may be paying. Past its time it is closed at
          // Payments first; one being paid right now is left for the next pass (review 1).
          if (state === 'created') {
            if (row.intentExpiresAt! > now) continue;
            if (!(await closePayment(row.intentId!))) continue;
          }
          if (await reopen(order, row)) moved += 1;
        } catch (error) {
          failure ??= error;
        }
      }
      if (failure) throw failure;
      return moved;
    },
  };
}

export type OrderDebitNotes = ReturnType<typeof createOrderDebitNotes>;
