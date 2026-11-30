// E-invoices as Finance work them (docs/design/adaptability.md §4.4.1; ops-logistics-finance.md,
// FS-04): a document's state with the IRP in words, its kind, the IRP's four cancel reasons,
// whether it may be sent again (refused) or cancelled (registered, within 24 hours of its
// acknowledgement), and the cancel form read into Payments' body. Payments checks all of it again.
// Pure: unit-tested.
import type { Tone } from '@brand/ui';
import type { PaymentsPaths } from '@platform/contracts/clients/payments';

type Json<P extends keyof PaymentsPaths> = PaymentsPaths[P] extends {
  get: { responses: { 200: { content: { 'application/json': infer T } } } };
}
  ? T
  : never;

export type EInvoiceEntry = Json<'/v1/einvoices/{invoiceId}'>;
/** The document's state with the IRP; every entry on the queue has one. */
export type IrpState = NonNullable<EInvoiceEntry['invoice']['einvoice']>;
export type EInvoiceStatus = IrpState['status'];
export type CancelReason = NonNullable<EInvoiceEntry['cancelReason']>;
export type InvoiceKind = EInvoiceEntry['invoice']['kind'];

const NO_IRN: IrpState = {
  status: 'pending',
  irn: null,
  ackNo: null,
  ackAt: null,
  signedQr: null,
  cancelledAt: null,
};

/** An entry's state with the IRP (waiting, should Payments ever leave it out). */
export const irpOf = (entry: Pick<EInvoiceEntry, 'invoice'>): IrpState =>
  entry.invoice.einvoice ?? NO_IRN;

export const EINVOICES = '/finance/einvoices';
export const einvoiceHref = (id: string) => `${EINVOICES}/${id}`;
export const INVOICE_ID = /^inv_[0-9A-HJKMNP-TV-Z]{26}$/;
/** The IRP cancels an IRN only within 24 hours of its acknowledgement. */
export const CANCEL_WINDOW_MS = 24 * 60 * 60 * 1000;

export const EINVOICE_STATUS: Record<EInvoiceStatus, { label: string; tone: Tone }> = {
  pending: { label: 'Waiting for its IRN', tone: 'info' },
  failed: { label: 'Refused: put right, then send again', tone: 'danger' },
  registered: { label: 'Registered with its IRN', tone: 'success' },
  cancelled: { label: 'IRN cancelled', tone: 'neutral' },
};

export const isQueueStatus = (value: string): value is 'pending' | 'failed' =>
  value === 'pending' || value === 'failed';

export const INVOICE_KIND: Record<InvoiceKind, string> = {
  commission: 'Commission',
  platform_fee: 'Platform fee',
  service_9_5: 'Service under s.9(5)',
  supply: 'Supply',
  credit_note: 'Credit note',
  subscription: 'Subscription',
  platform_service: 'Platform service',
  // FG-05: a supplier's debit note for a price increase (gst-documents.md §3).
  debit_note: 'Debit note',
};

export const CANCEL_REASON: Record<CancelReason, string> = {
  duplicate: 'Duplicate',
  data_entry_mistake: 'Data entry mistake',
  order_cancelled: 'Order cancelled',
  other: 'Other',
};

/**
 * FG-06 (seller-invoicing.md §3.4): who a document is issued for, when the platform issued it in a
 * supplier's name; null for the platform's own.
 */
export function supplierLine(entry: Pick<EInvoiceEntry, 'invoice'>): string | null {
  const { issuerName, issuerGstin } = entry.invoice;
  return issuerName ? `For ${issuerName}, GSTIN ${issuerGstin}` : null;
}

/** A refused document is sent again once its cause is put right. */
export const mayRetry = (entry: Pick<EInvoiceEntry, 'invoice'>) => irpOf(entry).status === 'failed';

/** A registered IRN is cancelled within 24 hours of its acknowledgement; later, a credit note. */
export function mayCancel(entry: Pick<EInvoiceEntry, 'invoice'>, now: Date): boolean {
  const e = irpOf(entry);
  if (e.status !== 'registered' || !e.ackAt) return false;
  return now.getTime() - Date.parse(e.ackAt) <= CANCEL_WINDOW_MS;
}

/** When the cancel window closes, or null for a document without an acknowledgement. */
export const cancelUntil = (ackAt: string | null): string | null =>
  ackAt ? new Date(Date.parse(ackAt) + CANCEL_WINDOW_MS).toISOString() : null;

/** The IRP's last word on a document, in a line: its code and message. */
export function lastReason(
  entry: Pick<EInvoiceEntry, 'errorCode' | 'errorMessage'>,
): string | null {
  if (!entry.errorCode && !entry.errorMessage) return null;
  return [entry.errorCode, entry.errorMessage].filter(Boolean).join(': ');
}

type Form = { get(name: string): unknown };

/** The cancel form: one of the IRP's four reasons and a remark of 3 to 100 characters. */
export function readCancel(
  form: Form,
): { ok: true; body: { reason: CancelReason; remark: string } } | { ok: false; error: string } {
  const reason = String(form.get('reason') ?? '');
  const remark = String(form.get('remark') ?? '').trim();
  if (!Object.hasOwn(CANCEL_REASON, reason) || remark.length < 3 || remark.length > 100) {
    return { ok: false, error: 'einvoice_reason' };
  }
  return { ok: true, body: { reason: reason as CancelReason, remark } };
}
