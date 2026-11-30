// Ops' decisions on a damage claim (docs/design/materials-orders.md Q6; R1-52 SVC-8). Accepting
// lines is one person's: it moves no money by itself, and Finance's refund of the disputed hold
// takes two more people at Payments. Rejecting lets the hold go to the seller, so it takes two Ops
// members: one asks (recorded with who, when and why) and another approves or declines. The one who
// asked never approves, and an approval names the request it approves, so a request that was
// declined or replaced meanwhile is refused as stale. Each step is audited in its transaction, and
// a decision commits before Payments hears of it, so of two at once the loser changes nothing.
import { AppError, type Clock } from '@platform/kernel';
import type { Db, Tx } from '@platform/outbox';
import { approvalStamp, defineApprovalProcess, type ApprovalGate } from '../customise';
import { returnRefund } from './checkout-rules';
import { orderEvents } from './order-events';
import type { Orders } from './orders';
import type { ClaimLine } from './rules';
import type { Claim, MaterialsOrder } from './schema';
import { wrongState, type Actor } from './store';

const refused = (code: string, status: number, message: string) =>
  new AppError(code, status, message);
const decided = (message = 'This claim was decided meanwhile.') =>
  refused('CLAIM_DECIDED', 409, message);
const pending = () =>
  refused(
    'CLAIM_REJECT_PENDING',
    409,
    'A rejection of this claim waits for a second Ops member: approve or decline it first.',
  );
const stale = () =>
  refused(
    'CLAIM_REQUEST_STALE',
    409,
    'That rejection request is no longer waiting: it was approved, declined or replaced. Reload.',
  );
const own = () =>
  refused('OWN_REJECT_REQUEST', 403, 'Another Ops member approves a rejection you asked for.');

/**
 * Ops accept a damage claim's lines for a refund (materials-orders.md Q6): the refund in the
 * customer's favour that Ops decide, which a policy may put more approvers after (adaptability.md
 * §6.2). The amount is the accepted lines' refund.
 */
export const GOODWILL_REFUND = defineApprovalProcess({
  process: 'commerce.refund.goodwill',
  label: 'Claim refund',
  help: 'Ops accepting a damage claim’s lines for a refund to the buyer.',
  subjectType: 'materials_order',
  transition: 'claim open → accepted (refund)',
  codedApprover: 'commerce:claims:resolve',
  floors: [
    'Finance’s refund of the disputed hold at Payments takes two more people.',
    'Rejecting a claim takes a second Ops member, whatever any policy says.',
  ],
  facts: ['amount', 'city', 'custom'],
  customRecordType: 'materials_orders',
});

/** Whether the claim's request is the one asked for at that moment. */
const isRequest = (claim: Claim, requestedAt: Date) =>
  claim.rejectRequestedAt?.getTime() === requestedAt.getTime();

export function createClaimDecisions(deps: {
  db: Db;
  clock: Clock;
  orders: Orders;
  /** After a rejection commits: the claim's dispute is cleared, so the release goes ahead. */
  undispute: (order: MaterialsOrder) => Promise<void>;
  /** Approval policies (adaptability.md §6.2): more approvers before a claim's refund. */
  approvals?: ApprovalGate | undefined;
}) {
  const { db, clock, orders, undispute } = deps;
  const { lock, move, publish, claimOf, lockClaim, patchClaim } = orders.store;
  const events = orderEvents(publish);

  /** The open claim and its order, locked for a decision. */
  async function lockOpen(tx: Tx, id: string) {
    const claim = await lockClaim(tx, id);
    const order = await lock(tx, id);
    if (!claim || claim.status !== 'open' || order.status !== 'claimed') throw decided();
    return { claim, order };
  }

  /** The claim and its order, locked, while the rejection asked for at `requestedAt` waits. */
  async function lockRequest(tx: Tx, id: string, requestedAt: Date) {
    const claim = await lockClaim(tx, id);
    const order = await lock(tx, id);
    const waiting =
      claim?.status === 'open' && order.status === 'claimed' && isRequest(claim, requestedAt);
    if (!claim || !waiting) throw stale();
    return { claim, order };
  }

  /** `refund`: the accepted lines priced as the order priced them (C6); Finance refunds them. */
  async function accept(
    order: MaterialsOrder,
    claim: Claim,
    input: { lines?: ClaimLine[] | undefined; note: string },
    actor: Actor,
  ) {
    if (claim.rejectRequestedBy) throw pending();
    const accepted = input.lines ?? claim.lines;
    for (const line of accepted) {
      const claimed = claim.lines.find((c) => c.lineNo === line.lineNo);
      if (!claimed || line.quantity > claimed.quantity) {
        throw refused('CLAIM_LINES_INVALID', 422, `Line ${line.lineNo} was not claimed so.`);
      }
    }
    // C6; marketplace-orders.md Q6: a seller order's freight comes back too when nothing is kept
    // (a project order has none).
    const { lines: refund, refundPaise } = returnRefund(order, accepted);
    return db.transaction(async (tx) => {
      const { claim: current, order: locked } = await lockOpen(tx, order.id);
      if (current.rejectRequestedBy) throw pending();
      // §6.2: a policy may want more approvers after Ops' own decision.
      await deps.approvals?.gate(tx, {
        process: GOODWILL_REFUND,
        subjectId: locked.id,
        stamp: approvalStamp(
          GOODWILL_REFUND.process,
          locked.id,
          current.lines,
          accepted,
          input.note,
        ),
        payload: { orderId: locked.id, lines: input.lines ?? null, note: input.note },
        facts: {
          amountPaise: refundPaise,
          city: locked.city,
          pincode: locked.pincode,
          custom: locked.custom,
        },
        requestedBy: actor.id,
        requestId: actor.requestId,
      });
      await patchClaim(
        tx,
        current,
        actor,
        {
          status: 'accepted',
          refundLines: refund,
          refundPaise,
          decidedBy: actor.id,
          decidedAt: clock.now(),
          decisionNote: input.note,
        },
        { note: input.note },
      );
      await events.claimResolved(tx, locked, {
        outcome: 'refund',
        refundPaise: String(refundPaise),
      });
      return locked;
    });
  }

  /** `reject`, first half: the request is recorded; nothing moves until another approves it. */
  function askToReject(id: string, note: string, actor: Actor) {
    return db.transaction(async (tx) => {
      const { claim, order } = await lockOpen(tx, id);
      if (claim.rejectRequestedBy) {
        // The same person asking again is the same request, not a second vote.
        if (claim.rejectRequestedBy === actor.id) return order;
        throw pending();
      }
      await patchClaim(
        tx,
        claim,
        actor,
        { rejectRequestedBy: actor.id, rejectRequestedAt: clock.now(), rejectRequestNote: note },
        { note },
        'reject_requested',
      );
      return order;
    });
  }

  return {
    /**
     * Q6: Ops decide an open claim, once. `refund` accepts lines at once; the hold, disputed since
     * the claim, waits for Finance's refund. `reject` asks for a rejection that a second Ops
     * member approves (`approveReject`). A repeat of a decision made returns the order.
     */
    async resolve(
      id: string,
      input: { outcome: 'reject' | 'refund'; lines?: ClaimLine[] | undefined; note: string },
      actor: Actor,
    ) {
      const order = await orders.get(id);
      const claim = await claimOf(id);
      if (!claim) throw wrongState(order, 'resolved');
      if (claim.status === (input.outcome === 'reject' ? 'rejected' : 'accepted')) {
        // Repeated: a rejection's clearing may have failed after its commit; try it again.
        if (claim.status === 'rejected' && order.status === 'delivered') await undispute(order);
        return order;
      }
      if (order.status !== 'claimed') throw wrongState(order, 'resolved');
      if (claim.status !== 'open') throw decided(`This claim is already ${claim.status}.`);
      return input.outcome === 'reject'
        ? askToReject(id, input.note, actor)
        : accept(order, claim, input, actor);
    },

    /**
     * SVC-8: a second Ops member approves the rejection asked for at `requestedAt`: the claim is
     * rejected with the asker's note, the order is delivered again and, after the commit, the
     * dispute is cleared so the release goes ahead (at once if its time passed).
     */
    async approveReject(id: string, requestedAt: Date, actor: Actor) {
      const order = await orders.get(id);
      const claim = await claimOf(id);
      if (!claim) throw wrongState(order, 'resolved');
      if (claim.rejectRequestedBy === actor.id) throw own();
      if (claim.status === 'rejected' && isRequest(claim, requestedAt)) {
        // Repeated: the clearing after its commit may have failed; try it again.
        if (order.status === 'delivered') await undispute(order);
        return order;
      }
      const rejected = await db.transaction(async (tx) => {
        const { claim: current, order: locked } = await lockRequest(tx, id, requestedAt);
        if (current.rejectRequestedBy === actor.id) throw own();
        const note = current.rejectRequestNote ?? '';
        await patchClaim(
          tx,
          current,
          actor,
          { status: 'rejected', decidedBy: actor.id, decidedAt: clock.now(), decisionNote: note },
          { note, requestedBy: current.rejectRequestedBy, requestedAt: requestedAt.toISOString() },
        );
        const row = await move(tx, locked, 'delivered', actor);
        await events.claimResolved(tx, row, { outcome: 'reject', refundPaise: null });
        return row;
      });
      await undispute(rejected);
      return rejected;
    },

    /**
     * SVC-8: the rejection asked for at `requestedAt` is declined, by another Ops member or
     * withdrawn by the one who asked (either way the money stays held); the claim stays open.
     */
    declineReject(id: string, requestedAt: Date, note: string, actor: Actor) {
      return db.transaction(async (tx) => {
        const { claim, order } = await lockRequest(tx, id, requestedAt);
        await patchClaim(
          tx,
          claim,
          actor,
          { rejectRequestedBy: null, rejectRequestedAt: null, rejectRequestNote: null },
          {
            note,
            requestedBy: claim.rejectRequestedBy,
            requestedAt: requestedAt.toISOString(),
            requestNote: claim.rejectRequestNote,
          },
          'reject_declined',
        );
        return order;
      });
    },
  };
}

export type ClaimDecisions = ReturnType<typeof createClaimDecisions>;
