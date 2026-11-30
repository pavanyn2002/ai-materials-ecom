// E-invoicing (docs/design/adaptability.md §4.4, D-ADAPT-6): {Brand}'s own B2B invoices are
// registered at the GST Invoice Registration Portal (IRP), through a GST Suvidha Provider (GSP),
// before they reach their recipient. The IRP answers an Invoice Reference Number (IRN), an
// acknowledgement and a signed QR code; it cancels an IRN only within 24 hours. Adapters translate
// one GSP's API into these provider-neutral shapes; the mock is `mock.ts`, one GSP `gsp.ts`.
import type { IrpPayload } from './payload';

/** What the IRP answers for a registered document. */
export interface IrnRegistration {
  /** 64 hex characters: SHA-256 of the supplier's GSTIN, document type, number and year. */
  irn: string;
  ackNo: string;
  ackAt: Date;
  /** The QR code's content, signed by the IRP (a JWT); printed as a QR image on the invoice. */
  signedQr: string;
  /** The whole invoice as the IRP signed it (a JWT). */
  signedInvoice: string;
  /** When the IRP cancelled the IRN, on a document found cancelled (`fetch`); else absent. */
  cancelledAt?: Date | undefined;
}

/** What a duplicate (2150) says of the registration the IRP has: no signed QR code, nor invoice. */
export interface DuplicateOf {
  irn: string;
  ackNo: string;
  ackAt: Date;
}

/** The IRP's cancellation reasons (its `CnlRsn`). */
export const CANCEL_REASONS = {
  duplicate: '1',
  data_entry_mistake: '2',
  order_cancelled: '3',
  other: '4',
} as const;
export type CancelReason = keyof typeof CANCEL_REASONS;
export const CANCEL_REASON_NAMES = Object.keys(CANCEL_REASONS) as [CancelReason, ...CancelReason[]];

/** The IRP's window for cancelling an IRN after its acknowledgement. */
export const CANCEL_WINDOW_MS = 24 * 3_600_000;

/** A document as the IRP finds it by its details (`DocDtls`). */
export interface DocumentRef {
  /** The supplier's GSTIN: the registration whose credentials ask. */
  gstin: string;
  docType: 'INV' | 'CRN' | 'DBN';
  docNo: string;
  /** `dd/mm/yyyy`, as on the payload. */
  docDate: string;
  /**
   * Its IRN where known (a duplicate's, or one being cancelled): asked by IRN when the IRP no
   * longer finds the document by its details (2283: more than two days ago).
   */
  irn?: string | undefined;
}

/** One error the IRP gave (`ErrorCode`, `ErrorMessage`). */
export interface IrpError {
  code: string;
  message: string;
}

/** The IRP's code for a document already registered ("Duplicate IRN"). */
export const DUPLICATE_IRN = '2150';
/** The IRP's code for an IRN that is no longer active: cancelling one already cancelled. */
export const IRN_NOT_ACTIVE = '9999';

/**
 * The IRP refused the request: the data is wrong (or the IRN is already there). Never retried as
 * an outage; a duplicate may carry the registration the IRP already has.
 */
export class EInvoiceRefusal extends Error {
  constructor(
    readonly errors: readonly IrpError[],
    /** On a duplicate: what the IRP has for the document, when it said so. */
    readonly existing?: IrnRegistration | undefined,
    /** On a duplicate: the IRN and acknowledgement the IRP named (2150's `InfoDtls`). */
    readonly duplicateOf?: DuplicateOf | undefined,
  ) {
    super(`IRP refused: ${errors.map((e) => `${e.code} ${e.message}`).join('; ')}`);
    this.name = 'EInvoiceRefusal';
  }

  get duplicate(): boolean {
    return this.errors.some((e) => e.code === DUPLICATE_IRN);
  }
}

/**
 * The GSP or IRP could not be reached or answered with an outage, or this registration has no
 * credentials: the document waits and is tried again later.
 */
export class EInvoiceUnavailable extends Error {
  constructor(
    readonly code: string,
    message: string,
    options?: { cause?: unknown },
  ) {
    super(message, options);
    this.name = 'EInvoiceUnavailable';
  }
}

export interface EInvoiceProvider {
  /** The adapter's name, kept on each request (adaptability.md §8: work keeps its instance). */
  readonly name: string;
  /** Registers a document; a duplicate is an `EInvoiceRefusal` with code 2150. */
  register(payload: IrpPayload, ctx: { gstin: string }): Promise<IrnRegistration>;
  /** Cancels an IRN within the IRP's 24 hours (refused after). */
  cancel(input: {
    gstin: string;
    irn: string;
    reason: CancelReason;
    remark: string;
  }): Promise<{ irn: string; cancelledAt: Date }>;
  /**
   * The registration of a document by its type, number and date (or its IRN, when given and the
   * details find nothing), with `cancelledAt` when cancelled; null when there is none.
   */
  fetch(ref: DocumentRef): Promise<IrnRegistration | null>;
}
