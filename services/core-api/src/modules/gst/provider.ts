// GST services (docs/design/gst-services.md, D36): GSTIN lookups that fill applications, and
// e-way bills for the consignments sellers deliver themselves. One provider behind this interface;
// the deterministic mock is for local, CI and staging, and config.ts refuses it in production.

/** The goods invoice an e-way bill quotes (Commerce's `ewayInvoice`), amounts in paise. */
export interface EwayBillInvoice {
  number: string;
  date: string;
  supplierGstin: string;
  recipientGstin: string | null;
  lines: readonly {
    hsn: string;
    description: string;
    quantity: number;
    unit: string;
    taxablePaise: bigint;
    gstRateBps: number;
  }[];
  cgstPaise: bigint;
  sgstPaise: bigint;
  igstPaise: bigint;
}

export type GstinStatus = 'active' | 'cancelled' | 'suspended' | 'not_found';

export interface GstinRecord {
  status: GstinStatus;
  legalName: string | null;
  tradeName: string | null;
  address: {
    line1: string;
    line2: string | null;
    city: string;
    state: string;
    pincode: string;
  } | null;
  /** The GSTIN's first two digits: the state it is registered in. */
  stateCode: string | null;
}

export interface EwayBillRequest {
  /** The provider's idempotency key: one consignment, one bill (G3). */
  key: string;
  invoice: EwayBillInvoice;
  fromPincode: string;
  toPincode: string;
  /** Part B: the seller's own vehicle. */
  vehicleNumber: string;
}

export interface GstServices {
  readonly name: string;
  lookupGstin(gstin: string): Promise<GstinRecord>;
  generateEwayBill(input: EwayBillRequest): Promise<{ number: string; validUntil: Date }>;
}

/** Where no provider is configured: every call is refused as unavailable. */
export function unavailableGstServices(): GstServices {
  const down = async (): Promise<never> => {
    throw new GstServicesUnavailableError('No GST services provider is configured.');
  };
  return { name: 'unavailable', lookupGstin: down, generateEwayBill: down };
}

/** The provider could not be reached or refused for a transient reason; safe to retry. */
export class GstServicesUnavailableError extends Error {
  constructor(message = 'GST services are unavailable.') {
    super(message);
    this.name = 'GstServicesUnavailableError';
  }
}
