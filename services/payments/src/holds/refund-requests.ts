// One refund as its caller knows it (docs/design/partial-payments.md D9; plan TD-16). A refund
// of a topped-up hold that no single payment could take is kept as several rows, one per payment,
// each with its own ledger entries and aggregator refund; whoever asked for it is answered, and
// reads it back, as one refund: the first row's id and the rows' amounts together. Pure.
import type { refunds, RefundStatus } from '../db/schema';

type Refund = typeof refunds.$inferSelect;

/** The request's state: settled or failed only when every part is; never either on a mix. */
function statusOf(rows: readonly Refund[]): RefundStatus {
  const every = (...states: RefundStatus[]) => rows.every((r) => states.includes(r.status));
  if (every('completed')) return 'completed';
  if (every('failed')) return 'failed';
  if (every('rejected')) return 'rejected';
  if (every('awaiting_approval')) return 'awaiting_approval';
  if (every('awaiting_approval', 'requested')) return 'requested';
  // Some part is with the aggregator, back with the customer, or failed alone: still on its way.
  return 'instructed';
}

/** The rows of one request as one refund. `rows` holds every row of it, the first among them. */
export function presentRequest(rows: readonly Refund[]): Refund {
  const first = rows.find((r) => r.id === r.requestId) ?? rows[0]!;
  if (rows.length === 1 && !first.requestId) return first;
  const status = statusOf(rows);
  const sum = (pick: (r: Refund) => bigint) => rows.reduce((acc, r) => acc + pick(r), 0n);
  const latest = rows.reduce<Date | null>(
    (acc, r) => (r.completedAt && (!acc || r.completedAt > acc) ? r.completedAt : acc),
    null,
  );
  return {
    ...first,
    amountPaise: sum((r) => r.amountPaise),
    contributionPaise: sum((r) => r.contributionPaise),
    status,
    failureCode: status === 'failed' ? first.failureCode : null,
    completedAt: status === 'completed' ? latest : null,
  };
}

/**
 * A list of rows with each split request as one refund, in the place of its first row listed.
 * `siblings` are the requests' rows the list itself may not hold (a filter left them out).
 */
export function collapseRequests(
  rows: readonly Refund[],
  siblings: readonly Refund[] = [],
): Refund[] {
  const byRequest = new Map<string, Refund[]>();
  for (const row of [...rows, ...siblings]) {
    if (!row.requestId) continue;
    const group = byRequest.get(row.requestId) ?? [];
    if (!group.some((r) => r.id === row.id)) group.push(row);
    byRequest.set(row.requestId, group);
  }
  const seen = new Set<string>();
  const out: Refund[] = [];
  for (const row of rows) {
    if (!row.requestId) {
      out.push(row);
      continue;
    }
    if (seen.has(row.requestId)) continue;
    seen.add(row.requestId);
    out.push(presentRequest(byRequest.get(row.requestId)!));
  }
  return out;
}
