// Store pickup at the seller's counter (docs/design/trade-extras.md E4, §3, §7): a pickup order
// has no freight and no shipment. The seller marks it ready (the order's `dispatched`, with its
// invoice) and the buyer is sent a code; the seller enters it at the counter and only then is
// the order delivered. Wrong entries are counted in a transaction that commits before the
// refusal; five lock the code, and the buyer asks a new one (at most five per order).
import { SellerOrderReadyForPickupV1 } from '@platform/contracts';
import { AppError, type Clock } from '@platform/kernel';
import type { Db, Tx } from '@platform/outbox';
import { PICKUP_CODE_MAX_ATTEMPTS, PICKUP_CODE_MAX_ISSUES } from '../logistics';
import type { CollectorShown } from './handover-rules';
import type { Handovers } from './handovers';
import { checkCode, issueCode, mayReissue } from './pickup-rules';
import type { MaterialsOrder } from './schema';
import { wrongState, type Actor, type OrderStore } from './store';
import type { Work } from './work';

const refusal = (code: string, status: number, message: string, details?: object) =>
  new AppError(code, status, message, details as Record<string, unknown> | undefined);
const notPickup = () =>
  refusal('NOT_A_PICKUP', 409, 'This order is delivered, not collected from the store.');
const locked = () =>
  refusal('PICKUP_CODE_LOCKED', 409, 'Too many wrong codes: the buyer asks for a new one.');

type Outcome = { refuse: AppError } | { order: MaterialsOrder };

export function createCounterPickups(deps: {
  db: Db;
  clock: Clock;
  store: OrderStore;
  work: Work;
  /** core-api's hash key (base64): the codes' digests, as Logistics' pickup codes (P2). */
  key: string | undefined;
  /** handover.md P3, P4, H1 (TD-19): who may collect, and the handover's record. */
  handovers?: Pick<Handovers, 'authorize' | 'record'> | undefined;
}) {
  const { db, clock, store, work } = deps;

  function keyOf(): string {
    if (!deps.key) throw refusal('PICKUP_UNAVAILABLE', 503, 'Store pickup is unavailable.');
    return deps.key;
  }

  const assertPickup = (order: MaterialsOrder) => {
    if (order.kind !== 'marketplace' || order.deliveryMode !== 'pickup') throw notPickup();
  };

  /** A new code for the order, its digest kept; the code itself goes back to the caller only. */
  async function issueNext(tx: Tx, order: MaterialsOrder, actor: Actor | null) {
    const issue = order.pickupCodeIssues + 1;
    const { code, hmac } = issueCode(keyOf(), order.id, issue);
    const row = await store.patch(
      tx,
      order,
      actor,
      'commerce.seller_order.pickup_code_issued',
      {
        pickupCodeHmac: hmac,
        pickupCodeIssues: issue,
        pickupCodeIssuedAt: clock.now(),
        pickupCodeAttempts: 0,
      },
      { issue },
    );
    return { row, code, issue };
  }

  return {
    /**
     * §3: the seller marks a confirmed pickup order ready: it is invoiced and `dispatched`, and the
     * buyer is sent the first code (Comms only). Above ₹50,000 the e-way bill comes as for the
     * seller's own delivery (gst-services.md G2): its number, or the buyer's vehicle to make one.
     * A repeat, or one whose code was never sent, issues it then.
     */
    async ready(
      order: MaterialsOrder,
      input: { ewayBillNumber?: string | undefined; vehicleNumber?: string | undefined },
      actor: Actor,
    ): Promise<MaterialsOrder> {
      assertPickup(order);
      keyOf();
      const dispatched =
        order.status === 'confirmed' ? await work.dispatch(order, input, actor) : order;
      if (dispatched.status !== 'dispatched') throw wrongState(dispatched, 'made ready');
      return db.transaction(async (tx) => {
        const current = await store.lock(tx, order.id);
        if (current.pickupCodeIssues > 0 || current.status !== 'dispatched') return current;
        const { row, code, issue } = await issueNext(tx, current, actor);
        await store.publish(tx, SellerOrderReadyForPickupV1, {
          orderId: row.id,
          checkoutId: row.checkoutId!,
          customerId: row.customerId,
          sellerOrgId: row.sellerOrgId,
          locationId: row.locationId!,
          code,
          issue,
        });
        return row;
      });
    },

    /**
     * E4: the seller enters the buyer's code. Right and not locked: the goods are handed over and
     * the order delivered (its code the proof); the same code again is a replay. handover.md P3,
     * P4: the collector is the one the buyer authorised; a named collector's document that does
     * not match counts as a wrong code (`COLLECTOR_NOT_AUTHORIZED`). H1: the handover (who took
     * the goods, by the code and the document shown) is recorded as they are handed over, with
     * the code's acceptance: a delivery that fails and is retried with the code alone keeps it.
     */
    async pickedUp(
      order: MaterialsOrder,
      code: string,
      actor: Actor,
      collector?: CollectorShown | undefined,
    ): Promise<MaterialsOrder> {
      assertPickup(order);
      const key = keyOf();
      const outcome = await db.transaction(async (tx): Promise<Outcome> => {
        const current = await store.lock(tx, order.id);
        if (current.pickedUpAt) {
          return checkCode(key, current, code)
            ? { order: current }
            : {
                refuse: refusal(
                  'PICKUP_ALREADY_CONFIRMED',
                  409,
                  'The goods were already collected.',
                ),
              };
        }
        if (current.status !== 'dispatched') return { refuse: wrongState(current, 'collected') };
        if (current.pickupCodeIssues === 0) {
          return { refuse: refusal('PICKUP_CODE_NOT_ISSUED', 409, 'Mark the order ready first.') };
        }
        if (current.pickupCodeAttempts >= PICKUP_CODE_MAX_ATTEMPTS) return { refuse: locked() };
        if (!checkCode(key, current, code)) {
          const attempts = current.pickupCodeAttempts + 1;
          const isLocked = attempts >= PICKUP_CODE_MAX_ATTEMPTS;
          await store.patch(
            tx,
            current,
            actor,
            'commerce.seller_order.pickup_code_refused',
            { pickupCodeAttempts: attempts },
            { issue: current.pickupCodeIssues, attempt: attempts, locked: isLocked },
          );
          return {
            refuse: isLocked
              ? locked()
              : refusal('PICKUP_CODE_INVALID', 422, 'That is not the buyer’s pickup code.', {
                  attemptsLeft: PICKUP_CODE_MAX_ATTEMPTS - attempts,
                }),
          };
        }
        const who = deps.handovers
          ? await deps.handovers.authorize(tx, current, collector)
          : undefined;
        if (who && !who.authorized) {
          const attempts = current.pickupCodeAttempts + 1;
          const isLocked = attempts >= PICKUP_CODE_MAX_ATTEMPTS;
          await store.patch(
            tx,
            current,
            actor,
            'commerce.seller_order.pickup_collector_refused',
            { pickupCodeAttempts: attempts },
            { issue: current.pickupCodeIssues, attempt: attempts, locked: isLocked },
          );
          return {
            refuse: isLocked
              ? locked()
              : refusal(
                  'COLLECTOR_NOT_AUTHORIZED',
                  422,
                  'This is not the collector the buyer named: check their identity document.',
                  { attemptsLeft: PICKUP_CODE_MAX_ATTEMPTS - attempts },
                ),
          };
        }
        const row = await store.patch(
          tx,
          current,
          actor,
          'commerce.seller_order.picked_up',
          { pickedUpAt: clock.now() },
          { issue: current.pickupCodeIssues },
        );
        const check = who?.authorized ? who.check : undefined;
        await deps.handovers?.record(tx, {
          order: row,
          dispatchId: null,
          kind: 'pickup',
          handedByType: actor.type === 'staff' ? 'staff' : 'seller',
          handedBy: actor.id,
          receivedBy: check?.receivedBy ?? 'The buyer',
          receiverRole: check?.receiverRole ?? 'buyer',
          idKind: check?.idKind ?? null,
          idLast4: check?.idLast4 ?? null,
          photoIds: [],
          codeVerified: true,
          strict: true,
        });
        return { order: row };
      });
      // The refusal after the commit, so a wrong attempt is counted.
      if ('refuse' in outcome) throw outcome.refuse;
      return outcome.order.status === 'delivered'
        ? outcome.order
        : work.deliver(
            outcome.order,
            {
              proofPhotoIds: [],
              receivedBy: 'The buyer, with their pickup code',
              owners: [],
              otpVerified: true,
            },
            actor,
          );
    },

    /** §3, §7: the buyer asks a new code while the order waits at the store; shown once. */
    async newCode(order: MaterialsOrder, actor: Actor): Promise<string> {
      assertPickup(order);
      keyOf();
      return db.transaction(async (tx) => {
        const current = await store.lock(tx, order.id);
        if (current.status !== 'dispatched' || current.pickupCodeIssues === 0) {
          throw wrongState(current, 'given a new pickup code');
        }
        if (!mayReissue(current)) {
          throw refusal(
            'PICKUP_CODE_LIMIT',
            409,
            `This order has had all ${PICKUP_CODE_MAX_ISSUES} of its codes: ask the seller or support.`,
          );
        }
        return (await issueNext(tx, current, actor)).code;
      });
    },
  };
}

export type CounterPickups = ReturnType<typeof createCounterPickups>;
