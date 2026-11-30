// The buying side of goods receiving (docs/design/goods-receiving.md R3 to R9; plan TD-10):
// the receipt form's reader (each line's counted, accepted, damaged, rejected and held, its batch,
// and a weighbridge ticket when there is one), the inspection form's reader, which parts are still
// to be received, and who in a business receives and inspects. core-api decides everything: these
// only read a form and choose what the page offers.
import type { CoreApiPaths } from '@platform/contracts/clients/core-api';

type Ok<P extends keyof CoreApiPaths, M extends 'get'> = CoreApiPaths[P][M] extends {
  responses: { 200: { content: { 'application/json': infer T } } };
}
  ? T
  : never;

export type ReceivingView = Ok<'/v1/checkouts/{id}/orders/{orderId}/receiving', 'get'>;
export type ReceivingLineView = ReceivingView['lines'][number];
export type ReceiptView = ReceivingView['receipts'][number];
export type SpecApprovalView = Ok<'/v1/orgs/{orgId}/spec-approvals/{approvalId}', 'get'>;

export const ORDER_ID = /^mto_[0-9A-HJKMNP-TV-Z]{26}$/;
export const DISPATCH_ID = /^odp_[0-9A-HJKMNP-TV-Z]{26}$/;
export const RECEIPT_ID = /^grn_[0-9A-HJKMNP-TV-Z]{26}$/;
export const SPEC_ID = /^spe_[0-9A-HJKMNP-TV-Z]{26}$/;
export const ORG_ID = /^org_[0-9A-HJKMNP-TV-Z]{26}$/;

/** What the buyer just did on the page, as its address says. */
export const RECEIVING_NOTICES = [
  'received',
  'inspected',
  'corrected',
  'superseded',
  'versions',
  'heldDecided',
  'reason',
  'exists',
  'invalid',
  'mismatch',
  'payments',
  'failed',
] as const;
export type ReceivingNotice = (typeof RECEIVING_NOTICES)[number];
export const receivingNotice = (value: string | undefined): ReceivingNotice | null =>
  (RECEIVING_NOTICES as readonly string[]).includes(value ?? '')
    ? (value as ReceivingNotice)
    : null;

/** core-api's refusal as the page's notice. */
export function noticeOfCode(code: string | undefined): ReceivingNotice {
  if (code === 'RECEIPT_EXISTS') return 'exists';
  if (code === 'RECEIPT_SUPERSEDED') return 'superseded';
  if (code === 'RECEIPT_VERSIONS') return 'versions';
  if (code === 'HELD_DECIDED') return 'heldDecided';
  if (code === 'REASON_INVALID') return 'reason';
  if (code === 'SPEC_MISMATCH' || code === 'TICKET_REUSED') return 'mismatch';
  if (code === 'PAYMENTS_UNAVAILABLE') return 'payments';
  if (code?.startsWith('RECEIPT_') || code?.startsWith('MEASURE_') || code?.startsWith('TICKET_'))
    return 'invalid';
  if (code === 'OVER_ORDERED' || code === 'NOT_HELD' || code === 'RECEIVED_AT_INVALID')
    return 'invalid';
  return 'failed';
}

/** Business roles that record what arrives, and those that decide held goods (identity's). */
const RECEIVING_ROLES = new Set(['owner', 'receiver']);
const INSPECTING_ROLES = new Set(['owner']);
export const mayReceive = (role: string) => RECEIVING_ROLES.has(role);
export const mayInspect = (role: string) => INSPECTING_ROLES.has(role);

/** One delivery still to be received: a part, or the whole order when it left whole. */
export interface Arrival {
  dispatchId: string | null;
  seq: number | null;
  lines: { lineNo: number; quantity: number }[];
}

/** The deliveries with no receipt yet; nothing before the goods left. */
export function toReceive(view: ReceivingView): Arrival[] {
  const received = new Set(view.receipts.map((r) => r.dispatchId ?? 'whole'));
  if (view.inParts) {
    return view.parts
      .filter((p) => p.kind === 'shipment' && !received.has(p.id))
      .map((p) => ({ dispatchId: p.id, seq: p.seq, lines: p.lines }));
  }
  const left = view.lines.some((l) => l.dispatched > 0);
  if (!left || received.has('whole')) return [];
  return [
    {
      dispatchId: null,
      seq: null,
      lines: view.lines.map((l) => ({ lineNo: l.lineNo, quantity: l.dispatched })),
    },
  ];
}

const text = (value: unknown) => String(value ?? '').trim();
const count = (value: unknown): number | null => {
  const t = text(value);
  if (t === '') return 0;
  return /^\d{1,8}$/.test(t) ? Number(t) : null;
};
const DECIMAL = /^\d{1,9}(\.\d{1,3})?$/;

export interface ReceiptLineForm {
  lineNo: number;
  counted: number;
  accepted: number;
  damaged: number;
  rejected: number;
  held: number;
  batch?: string;
  measurement?: {
    method: 'weighbridge';
    unit: 'kg';
    gross: string;
    tare: string;
    net: string;
    ticketRef: string;
    ticketAt: string;
  };
}

/**
 * The receipt form as core-api takes it: each line's figures (blank is 0) adding up to what was
 * counted, its batch, and a weighbridge ticket when its gross is given (the net worked out here
 * only for the form: core-api checks it again). Null when something on it cannot be.
 */
export function receiptFrom(
  form: { get(name: string): unknown },
  lineNos: readonly number[],
  now: Date,
): { receivedAt: string; lines: ReceiptLineForm[] } | null {
  const at = text(form.get('receivedAt'));
  const receivedAt = at ? new Date(`${at}:00+05:30`) : now;
  if (Number.isNaN(receivedAt.getTime())) return null;
  const lines: ReceiptLineForm[] = [];
  for (const lineNo of lineNos) {
    const field = (name: string) => form.get(`line-${lineNo}-${name}`);
    const counted = count(field('counted'));
    const damaged = count(field('damaged'));
    const rejected = count(field('rejected'));
    const held = count(field('held'));
    if (counted === null || damaged === null || rejected === null || held === null) return null;
    const accepted = counted - damaged - rejected - held;
    if (accepted < 0) return null;
    const line: ReceiptLineForm = { lineNo, counted, accepted, damaged, rejected, held };
    const batch = text(field('batch'));
    if (batch) {
      if (batch.length > 60) return null;
      line.batch = batch;
    }
    const gross = text(field('gross'));
    const tare = text(field('tare'));
    const ticketRef = text(field('ticket'));
    if (gross || tare || ticketRef) {
      if (!DECIMAL.test(gross) || !DECIMAL.test(tare) || !ticketRef || ticketRef.length > 60) {
        return null;
      }
      const net = (Math.round(Number(gross) * 1000) - Math.round(Number(tare) * 1000)) / 1000;
      if (!(net > 0)) return null;
      line.measurement = {
        method: 'weighbridge',
        unit: 'kg',
        gross,
        tare,
        net: String(net),
        ticketRef,
        ticketAt: receivedAt.toISOString(),
      };
    }
    lines.push(line);
  }
  return lines.length > 0 ? { receivedAt: receivedAt.toISOString(), lines } : null;
}

/** The inspection form: a held line's quantity accepted or rejected, with what was checked. */
export function inspectionFrom(form: { get(name: string): unknown }): {
  lineNo: number;
  decision: 'accept' | 'reject';
  quantity: number;
  note: string;
  certificateChecked: boolean;
} | null {
  const lineNo = count(form.get('lineNo'));
  const quantity = count(form.get('quantity'));
  const decision = text(form.get('decision'));
  const note = text(form.get('note'));
  if (!lineNo || !quantity) return null;
  if (decision !== 'accept' && decision !== 'reject') return null;
  if (note.length < 3 || note.length > 500) return null;
  return {
    lineNo,
    decision,
    quantity,
    note,
    certificateChecked: text(form.get('certificateChecked')) === 'on',
  };
}

/** Held goods still to decide on a current receipt, by line. */
export const heldLines = (receipt: ReceiptView) =>
  receipt.current
    ? receipt.lines
        .map((l) => ({
          lineNo: l.lineNo,
          held:
            l.held -
            receipt.inspections
              .filter((d) => d.lineNo === l.lineNo)
              .reduce((sum, d) => sum + d.quantity, 0),
        }))
        .filter((l) => l.held > 0)
    : [];

/**
 * R4: a receipt's correction as the form shows it first: the time the goods arrived as the form's
 * local time in India (`2026-11-13T14:30`), and each line's figures, batch and weighbridge ticket
 * as recorded.
 */
export function correctionDefaults(receipt: Pick<ReceiptView, 'receivedAt' | 'lines'>) {
  const ist = new Date(new Date(receipt.receivedAt).getTime() + 330 * 60_000);
  return {
    receivedAt: Number.isNaN(ist.getTime()) ? '' : ist.toISOString().slice(0, 16),
    lines: receipt.lines.map((l) => {
      const weighed = l.measurement?.method === 'weighbridge' ? l.measurement : null;
      return {
        lineNo: l.lineNo,
        counted: l.counted,
        damaged: l.damaged,
        rejected: l.rejected,
        held: l.held,
        batch: l.batch ?? '',
        gross: weighed?.gross ?? '',
        tare: weighed?.tare ?? '',
        ticket: weighed?.ticketRef ?? '',
      };
    }),
  };
}

/** R4: a correction's reason as core-api takes it; null when it is not one. */
export function correctionReason(form: { get(name: string): unknown }): string | null {
  const reason = text(form.get('reason'));
  return reason.length >= 3 && reason.length <= 500 ? reason : null;
}

/** A business's receiving page and its specification approvals. */
export const businessReceivingHref = (orgId: string, orderId: string) =>
  `/account/purchases/receiving/${orderId}?${new URLSearchParams({ for: orgId }).toString()}`;
export const specApprovalsHref = (orgId: string) =>
  `/account/purchases/specs?${new URLSearchParams({ for: orgId }).toString()}`;
