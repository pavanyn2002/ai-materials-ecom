// RFQs' pure rules (docs/design/rfqs.md): the RFQ's and the bid's states, the limits on lines,
// when bids close, and which bids a buyer may accept. Pure, so tested without a database.
import { AppError, stateMachine } from '@platform/kernel';
import { MAX_LINE_QUANTITY } from './rules';

export const RFQ_STATUSES = ['open', 'ordering', 'ordered', 'cancelled', 'expired'] as const;
export type RfqStatus = (typeof RFQ_STATUSES)[number];
export const RFQ_BID_STATUSES = ['submitted', 'withdrawn', 'accepted', 'lost', 'expired'] as const;
export type RfqBidStatus = (typeof RFQ_BID_STATUSES)[number];

/** §3. */
export const RFQ = stateMachine<RfqStatus>('rfq', {
  open: ['ordering', 'cancelled', 'expired'],
  ordering: ['ordered', 'open'],
  ordered: [],
  cancelled: [],
  expired: [],
});
export const RFQ_BID = stateMachine<RfqBidStatus>('rfq_bid', {
  submitted: ['submitted', 'withdrawn', 'accepted', 'lost', 'expired'],
  withdrawn: ['submitted', 'expired'],
  accepted: [],
  lost: [],
  expired: [],
});

/** R1. */
export const MAX_RFQ_LINES = 50;
export const MAX_RFQ_QUANTITY = MAX_LINE_QUANTITY;
/** Q2: bids are taken for this long, or until the wanted-by date if sooner. */
export const BIDS_OPEN_DAYS = 14;
/** A bid stands for at most this long. */
export const MAX_BID_DAYS = 60;
const DAY_MS = 86_400_000;

/** One line as the buyer asks for it: a catalogue SKU, or words within a category. */
export interface RfqLineInput {
  sku?: string | undefined;
  description?: string | undefined;
  categoryId?: string | undefined;
  quantity: number;
  unit?: string | undefined;
}

const invalid = (message: string, details?: Record<string, unknown>) =>
  new AppError('RFQ_INVALID', 422, message, details);

/** R1: 1–50 lines, each a SKU or a description with its category, quantities in range. */
export function checkRfqLines(
  lines: readonly RfqLineInput[],
  limits = { maxLines: MAX_RFQ_LINES, maxQuantity: MAX_RFQ_QUANTITY },
): void {
  if (lines.length === 0 || lines.length > limits.maxLines) {
    throw invalid(`Ask for 1 to ${limits.maxLines} items.`);
  }
  lines.forEach((line, i) => {
    const named = Boolean(line.sku);
    const described = Boolean(line.description?.trim()) && Boolean(line.categoryId);
    if (named === described) {
      throw invalid(`Item ${i + 1}: give its SKU, or describe it and choose its category.`);
    }
    const { maxQuantity } = limits;
    if (!Number.isInteger(line.quantity) || line.quantity < 1 || line.quantity > maxQuantity) {
      throw invalid(`Item ${i + 1}: ask for 1 to ${maxQuantity} units.`);
    }
  });
}

/** Q2: when bids close. `wantedBy` is an IST date; bids close at its start, at the latest. */
export function closesAt(postedAt: Date, wantedBy: string, openDays = BIDS_OPEN_DAYS): Date {
  const byDays = new Date(postedAt.getTime() + openDays * DAY_MS);
  const wanted = new Date(`${wantedBy}T00:00:00+05:30`);
  return wanted < byDays ? wanted : byDays;
}

/** A bid as acceptance reads it. */
export interface BidFacts {
  id: string;
  status: RfqBidStatus;
  validUntil: Date;
  lines: readonly { lineNo: number }[];
}

/**
 * R4: the buyer's choices, one bid per line at most, each a submitted bid not past its validity
 * that answers the line.
 */
export function checkChoices(
  choices: readonly { lineNo: number; bidId: string }[],
  bids: ReadonlyMap<string, BidFacts>,
  lineNos: ReadonlySet<number>,
  now: Date,
): void {
  if (choices.length === 0) {
    throw new AppError('CHOICE_INVALID', 422, 'Choose a bid for at least one item.');
  }
  const seen = new Set<number>();
  for (const { lineNo, bidId } of choices) {
    const bid = bids.get(bidId);
    if (!lineNos.has(lineNo) || seen.has(lineNo) || !bid?.lines.some((l) => l.lineNo === lineNo)) {
      throw new AppError('CHOICE_INVALID', 422, `Item ${lineNo}: choose one bid that answers it.`);
    }
    seen.add(lineNo);
    if (bid.status === 'withdrawn') {
      throw new AppError('BID_WITHDRAWN', 409, 'A seller withdrew the bid you chose.');
    }
    if (bid.status !== 'submitted') {
      throw new AppError('BID_NOT_OPEN', 409, 'A bid you chose can no longer be accepted.');
    }
    if (bid.validUntil <= now) {
      throw new AppError('BID_EXPIRED', 409, 'A bid you chose has expired.');
    }
  }
}
