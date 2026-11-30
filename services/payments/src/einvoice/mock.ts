// The mock IRP (docs/design/adaptability.md §4.4), for local runs and tests; refused in production
// (config.ts). Deterministic as the IRP is: the IRN is the SHA-256 of the supplier's GSTIN, the
// document type, its number and its financial year, so the same document always has the same IRN
// and a second registration is a duplicate (2150) carrying the first. The signed QR code and
// invoice are JWT-shaped, signed with a local test key (HS256; the IRP signs RS256 with its own).
// Cancelling is refused after 24 hours (2270). Tests make it refuse or fail on purpose.
import { createHash, createHmac } from 'node:crypto';
import type { Clock } from '@platform/kernel';
import { financialYearOfIrpDate, type IrpPayload } from './payload';
import {
  CANCEL_WINDOW_MS,
  DUPLICATE_IRN,
  IRN_NOT_ACTIVE,
  EInvoiceRefusal,
  EInvoiceUnavailable,
  type CancelReason,
  type DocumentRef,
  type EInvoiceProvider,
  type IrnRegistration,
  type IrpError,
} from './types';

/** The IRP's code when the cancellation window has passed. */
export const CANCEL_WINDOW_CLOSED = '2270';
/** The IRP's code for an IRN it does not have, or has cancelled already. */
export const IRN_UNKNOWN = '2140';
export const IRN_CANCELLED = IRN_NOT_ACTIVE;
/** The IRP finds a document by its details for two days only (2283 after); by its IRN later. */
const DETAILS_WINDOW_MS = 2 * 24 * 3_600_000;

const b64url = (value: string | Buffer) => Buffer.from(value).toString('base64url');

/** The IRP's IRN for a document: SHA-256 of GSTIN, type, number and financial year, in hex. */
export function irnOf(gstin: string, docType: string, docNo: string, docDate: string): string {
  return createHash('sha256')
    .update(`${gstin}${docType}${docNo}${financialYearOfIrpDate(docDate)}`)
    .digest('hex');
}

export interface Registered extends Omit<IrnRegistration, 'cancelledAt'> {
  gstin: string;
  docType: string;
  docNo: string;
  docDate: string;
  cancelledAt: Date | null;
}

export class MockEInvoiceProvider implements EInvoiceProvider {
  readonly name = 'mock';
  private readonly registered = new Map<string, Registered>();
  private ackSeq = 0;
  private refusals: IrpError[][] = [];
  private outages = 0;
  /** Every payload registered, in order: what a test checks was sent. */
  readonly payloads: IrpPayload[] = [];
  /**
   * Whether a duplicate (2150) carries the whole registration; false: only its IRN and
   * acknowledgement, as NIC's `InfoDtls` do.
   */
  fullDuplicates = true;
  /** The next cancellation is done at the IRP, but its answer is lost (an outage). */
  private loseNextCancel = false;

  constructor(
    private readonly signingKey: string,
    private readonly clock: Pick<Clock, 'now'> = { now: () => new Date() },
  ) {}

  /** The next registration is refused with these errors (the IRP's validation). */
  refuseNext(code: string, message: string): void {
    this.refusals.push([{ code, message }]);
  }

  /** The next `count` calls fail as an outage would. */
  failNext(count = 1): void {
    this.outages += count;
  }

  /** The next cancellation is made at the IRP, and its answer never comes back. */
  loseCancelAnswer(): void {
    this.loseNextCancel = true;
  }

  clear(): void {
    this.fullDuplicates = true;
    this.loseNextCancel = false;
    this.registered.clear();
    this.refusals = [];
    this.outages = 0;
    this.ackSeq = 0;
    this.payloads.length = 0;
  }

  /** What the mock IRP holds for an IRN. */
  lookup(irn: string): Registered | undefined {
    return this.registered.get(irn);
  }

  private outage(operation: string): void {
    if (this.outages > 0) {
      this.outages -= 1;
      throw new EInvoiceUnavailable('IRP_UNAVAILABLE', `The mock IRP is down (${operation}).`);
    }
  }

  private sign(claims: Record<string, unknown>): string {
    const header = b64url(JSON.stringify({ alg: 'HS256', typ: 'JWT', kid: 'mock-irp' }));
    const body = b64url(JSON.stringify({ ...claims, iss: 'Mock IRP' }));
    const signature = createHmac('sha256', this.signingKey)
      .update(`${header}.${body}`)
      .digest('base64url');
    return `${header}.${body}.${signature}`;
  }

  async register(payload: IrpPayload, ctx: { gstin: string }): Promise<IrnRegistration> {
    this.outage('register');
    const refusal = this.refusals.shift();
    if (refusal) throw new EInvoiceRefusal(refusal);
    if (payload.SellerDtls.Gstin !== ctx.gstin) {
      throw new EInvoiceRefusal([{ code: '2163', message: 'The seller GSTIN is not the user’s.' }]);
    }
    const { Typ, No, Dt } = payload.DocDtls;
    const irn = irnOf(ctx.gstin, Typ, No, Dt);
    const known = this.registered.get(irn);
    if (known) {
      throw new EInvoiceRefusal(
        [{ code: DUPLICATE_IRN, message: 'Duplicate IRN' }],
        known.cancelledAt || !this.fullDuplicates ? undefined : strip(known),
        { irn: known.irn, ackNo: known.ackNo, ackAt: known.ackAt },
      );
    }
    this.payloads.push(payload);
    this.ackSeq += 1;
    const ackAt = this.clock.now();
    const ackNo = String(112_610_000_000_000 + this.ackSeq);
    const qr = {
      SellerGstin: payload.SellerDtls.Gstin,
      BuyerGstin: payload.BuyerDtls.Gstin,
      DocNo: No,
      DocTyp: Typ,
      DocDt: Dt,
      TotInvVal: payload.ValDtls.TotInvVal,
      ItemCnt: payload.ItemList.length,
      MainHsnCode: payload.ItemList[0]?.HsnCd ?? '',
      Irn: irn,
      IrnDt: ackAt.toISOString(),
    };
    const registration: Registered = {
      irn,
      ackNo,
      ackAt,
      signedQr: this.sign({ data: JSON.stringify(qr) }),
      signedInvoice: this.sign({ data: JSON.stringify({ ...payload, Irn: irn, AckNo: ackNo }) }),
      gstin: ctx.gstin,
      docType: Typ,
      docNo: No,
      docDate: Dt,
      cancelledAt: null,
    };
    this.registered.set(irn, registration);
    return strip(registration);
  }

  async cancel(input: {
    gstin: string;
    irn: string;
    reason: CancelReason;
    remark: string;
  }): Promise<{ irn: string; cancelledAt: Date }> {
    this.outage('cancel');
    const refusal = this.refusals.shift();
    if (refusal) throw new EInvoiceRefusal(refusal);
    const known = this.registered.get(input.irn);
    if (!known || known.gstin !== input.gstin) {
      throw new EInvoiceRefusal([{ code: IRN_UNKNOWN, message: 'Invalid IRN' }]);
    }
    if (known.cancelledAt) {
      throw new EInvoiceRefusal([{ code: IRN_CANCELLED, message: 'IRN is already cancelled' }]);
    }
    const now = this.clock.now();
    if (now.getTime() - known.ackAt.getTime() > CANCEL_WINDOW_MS) {
      throw new EInvoiceRefusal([
        { code: CANCEL_WINDOW_CLOSED, message: 'The allowed cancellation time limit is crossed' },
      ]);
    }
    known.cancelledAt = now;
    if (this.loseNextCancel) {
      this.loseNextCancel = false;
      throw new EInvoiceUnavailable('IRP_UNAVAILABLE', 'The mock IRP’s answer was lost (cancel).');
    }
    return { irn: known.irn, cancelledAt: now };
  }

  async fetch(ref: DocumentRef): Promise<IrnRegistration | null> {
    this.outage('fetch');
    const byDetails = this.registered.get(irnOf(ref.gstin, ref.docType, ref.docNo, ref.docDate));
    const recent =
      byDetails && this.clock.now().getTime() - byDetails.ackAt.getTime() <= DETAILS_WINDOW_MS
        ? byDetails
        : undefined;
    const known = recent ?? (ref.irn ? this.registered.get(ref.irn) : undefined);
    if (!known || known.gstin !== ref.gstin) return null;
    return { ...strip(known), ...(known.cancelledAt ? { cancelledAt: known.cancelledAt } : {}) };
  }
}

const strip = (r: Registered): IrnRegistration => ({
  irn: r.irn,
  ackNo: r.ackNo,
  ackAt: r.ackAt,
  signedQr: r.signedQr,
  signedInvoice: r.signedInvoice,
});
