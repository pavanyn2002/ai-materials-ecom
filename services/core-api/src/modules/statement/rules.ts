// The customer's statement as lines (TF-UI-11): a payment for each hold money reached, a refund for
// each refund made or on its way, newest first, each labelled with what it paid for. Pure: the
// ledger and the labels come in, the lines go out. Only the customer's own rows become lines.
import type {
  Custody,
  CustomerLedger,
  HoldPurpose,
  LedgerHold,
  LedgerRefund,
  RefundKind,
} from './ledger';

/** A hold's states once money reached it (`requested` and `void` moved none). */
export const PAYMENT_STATUSES = ['held', 'releasing', 'released', 'refunding', 'refunded'] as const;
/** A refund's states once made or on its way (`rejected` and `failed` moved none). */
export const REFUND_STATUSES = [
  'awaiting_approval',
  'requested',
  'instructed',
  'completed',
] as const;
export type LineStatus = (typeof PAYMENT_STATUSES)[number] | (typeof REFUND_STATUSES)[number];

/**
 * What a hold paid for, in parts the web puts into words: ids for its links, codes and names as
 * their owners keep them. `other` when there is nothing of the customer's own to name (a payment
 * link, or a reference that is not theirs).
 */
export type StatementSubject =
  | { kind: 'milestone'; projectId: string; serviceCode: string; milestone: string }
  | { kind: 'inspection'; projectId: string; serviceCode: string }
  | { kind: 'quick_job'; jobId: string; serviceCode: string; packageName: string }
  | {
      kind: 'order';
      orderId: string;
      /** A shop order's checkout (its page); null for a project's materials order. */
      checkoutId: string | null;
      /** A project's materials order: its project and service; null for a shop order. */
      projectId: string | null;
      serviceCode: string | null;
    }
  | { kind: 'enquiry_booking'; enquiryId: string; serviceCode: string }
  /** TP-03: a designer's fee milestone, on its engagement's page. */
  | { kind: 'design_fee'; engagementId: string; fee: string }
  | { kind: 'other'; purpose: HoldPurpose | null };

/** A hold's purpose and reference: what its owning module is asked to name. */
export interface HoldRef {
  purpose: HoldPurpose;
  purposeRef: string;
}

/** The labels found, by `subjectKey`; a key missing names nothing. */
export type Subjects = ReadonlyMap<string, StatementSubject>;

export const subjectKey = (purpose: HoldPurpose, purposeRef: string) => `${purpose}:${purposeRef}`;

export interface StatementLine {
  /** The hold's id for a payment, the refund's for a refund: the transaction's reference. */
  id: string;
  kind: 'payment' | 'refund';
  /** When the money came in (held) or went back (completed, else asked for). */
  at: Date;
  amountPaise: bigint;
  status: LineStatus;
  /** Where the hold's money sits; null for a refund whose hold is not on the statement. */
  custody: Custody | null;
  refundKind: RefundKind | null;
  holdId: string;
  subject: StatementSubject;
}

const isPaid = (status: string): status is (typeof PAYMENT_STATUSES)[number] =>
  (PAYMENT_STATUSES as readonly string[]).includes(status);
const isMade = (status: string): status is (typeof REFUND_STATUSES)[number] =>
  (REFUND_STATUSES as readonly string[]).includes(status);

/** The holds whose subjects are worth looking up: the customer's own, a payment link aside. */
export function refsToName(customerId: string, holds: readonly LedgerHold[]): HoldRef[] {
  const seen = new Map<string, HoldRef>();
  for (const h of holds) {
    if (h.customerRef !== customerId || h.purpose === 'payment_link') continue;
    const ref = { purpose: h.purpose, purposeRef: h.purposeRef };
    seen.set(subjectKey(ref.purpose, ref.purposeRef), ref);
  }
  return [...seen.values()];
}

function subjectOf(hold: LedgerHold | undefined, subjects: Subjects): StatementSubject {
  if (!hold) return { kind: 'other', purpose: null };
  const found = subjects.get(subjectKey(hold.purpose, hold.purposeRef));
  return found ?? { kind: 'other', purpose: hold.purpose };
}

/** Newest first; at the same instant, the later reference first, so the order is stable. */
const newestFirst = (a: StatementLine, b: StatementLine) =>
  b.at.getTime() - a.at.getTime() || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0);

export function statementLines(
  customerId: string,
  ledger: Pick<CustomerLedger, 'holds' | 'refunds'>,
  subjects: Subjects,
): StatementLine[] {
  // Payments scopes by customer; a row of anyone else's is never shown, whatever came back.
  const holds = ledger.holds.filter((h) => h.customerRef === customerId);
  const byId = new Map(holds.map((h) => [h.id, h]));
  const payments = holds.flatMap((h): StatementLine[] => {
    // The customer's own money: {Brand}'s contribution in the hold is not theirs.
    const amountPaise = h.amountPaise - h.contributionPaise;
    if (!isPaid(h.status) || amountPaise <= 0n) return [];
    return [
      {
        id: h.id,
        kind: 'payment',
        at: h.heldAt ?? h.createdAt,
        amountPaise,
        status: h.status,
        custody: h.custody,
        refundKind: null,
        holdId: h.id,
        subject: subjectOf(h, subjects),
      },
    ];
  });
  const refunds = ledger.refunds.flatMap((r: LedgerRefund): StatementLine[] => {
    if (r.customerRef !== customerId || !isMade(r.status) || r.amountPaise <= 0n) return [];
    const hold = byId.get(r.holdId);
    return [
      {
        id: r.id,
        kind: 'refund',
        at: r.completedAt ?? r.createdAt,
        amountPaise: r.amountPaise,
        status: r.status,
        custody: hold?.custody ?? null,
        refundKind: r.kind,
        holdId: r.holdId,
        subject: subjectOf(hold, subjects),
      },
    ];
  });
  return [...payments, ...refunds].sort(newestFirst);
}
