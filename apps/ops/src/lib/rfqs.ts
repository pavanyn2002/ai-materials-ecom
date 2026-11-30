// Buyers' RFQs for bulk quantities as Ops see them (docs/design/rfqs.md §3, §4): the states in
// words, the list's rows, and each bid's prices line by line with its total. Pure: unit-tested.
import type { Tone } from '@brand/ui';
import type { CoreApiPaths } from '@platform/contracts/clients/core-api';
import { rupees } from './money';
import { calendarDay, moment } from './orders';

type Json<P extends keyof CoreApiPaths> = CoreApiPaths[P] extends {
  get: { responses: { 200: { content: { 'application/json': infer T } } } };
}
  ? T
  : never;

export type OpsRfq = Json<'/admin/rfqs/{id}'>;
export type RfqStatus = OpsRfq['status'];
export type RfqBid = OpsRfq['bids'][number];
export type RfqBidStatus = RfqBid['status'];

export const RFQ_ID = /^rfq_[0-9A-HJKMNP-TV-Z]{26}$/;

export const RFQ_STATUS: Record<RfqStatus, { label: string; tone: Tone }> = {
  open: { label: 'Open: taking bids', tone: 'warning' },
  ordering: { label: 'Ordering: checkout open', tone: 'info' },
  ordered: { label: 'Ordered', tone: 'success' },
  cancelled: { label: 'Cancelled', tone: 'neutral' },
  expired: { label: 'Expired', tone: 'neutral' },
};

export const BID_STATUS: Record<RfqBidStatus, { label: string; tone: Tone }> = {
  submitted: { label: 'Submitted', tone: 'info' },
  withdrawn: { label: 'Withdrawn by the seller', tone: 'neutral' },
  accepted: { label: 'Accepted', tone: 'success' },
  lost: { label: 'Lost', tone: 'neutral' },
  expired: { label: 'Expired', tone: 'neutral' },
};

/** The list's tabs, one per state, as core-api filters them. */
export const RFQ_VIEWS: readonly { key: RfqStatus; label: string }[] = [
  { key: 'open', label: 'Open' },
  { key: 'ordering', label: 'Ordering' },
  { key: 'ordered', label: 'Ordered' },
  { key: 'cancelled', label: 'Cancelled' },
  { key: 'expired', label: 'Expired' },
];

export const isRfqStatus = (value: string): value is RfqStatus => Object.hasOwn(RFQ_STATUS, value);

export interface RfqRow {
  id: string;
  statusLabel: string;
  tone: Tone;
  place: string;
  lines: number;
  bids: number;
  wantedBy: string;
  closesAt: string;
  customerId: string;
}

export function rfqRow(rfq: OpsRfq): RfqRow {
  const status = RFQ_STATUS[rfq.status];
  return {
    id: rfq.id,
    statusLabel: status.label,
    tone: status.tone,
    place: `${rfq.city} ${rfq.pincode}`,
    lines: rfq.lines.length,
    bids: rfq.bids.length,
    wantedBy: calendarDay(rfq.wantedBy),
    closesAt: moment(rfq.closesAt),
    customerId: rfq.customerId,
  };
}

/** The bid's total before GST: its lines' prices times the RFQ's quantities. */
export const bidTotalPaise = (bid: RfqBid): string =>
  String(bid.lines.reduce((sum, line) => sum + BigInt(line.linePaise), 0n));

export interface BidLineView {
  lineNo: number;
  /** "₹120.00 × 300 = ₹36,000.00", or that the seller did not bid on the line. */
  price: string;
  deliveryBy: string | null;
}

/** A bid against every line of the RFQ, in the RFQ's order. */
export function bidLines(rfq: OpsRfq, bid: RfqBid): BidLineView[] {
  const byLine = new Map(bid.lines.map((line) => [line.lineNo, line]));
  return rfq.lines.map((line) => {
    const priced = byLine.get(line.lineNo);
    return priced
      ? {
          lineNo: line.lineNo,
          price: `${rupees(priced.unitPricePaise)} × ${line.quantity} = ${rupees(priced.linePaise)}`,
          deliveryBy: calendarDay(priced.deliveryBy),
        }
      : { lineNo: line.lineNo, price: 'Not bid', deliveryBy: null };
  });
}

/** "Until 12 Oct 2026, 11:30 am", or that it lapsed and cannot be accepted (R4). */
export const bidValidity = (bid: RfqBid): string =>
  `${bid.expired ? 'Lapsed' : 'Until'} ${moment(bid.validUntil)}`;

/** Ops cancel only an open RFQ (§3), and only with commerce:manage. */
export const canCancelRfq = (rfq: Pick<OpsRfq, 'status'>, canManage: boolean): boolean =>
  canManage && rfq.status === 'open';
