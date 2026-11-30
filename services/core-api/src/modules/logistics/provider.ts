// The carrier boundary (docs/design/logistics.md §6, plan T7): serviceability, rates, bookings,
// tracking, proof of delivery and e-way bills, in provider-neutral shapes. Adapters translate one
// carrier's API and webhooks into these; nothing else in the module knows which carrier is in use.
import type { VehicleClass } from './pickup-rules';
import type { CarrierStatus } from './rules';

export type Headers = Record<string, string | string[] | undefined>;

/** A place goods are collected from or delivered to. The contact is personal data. */
export interface ShipAddress {
  name: string;
  line1: string;
  line2: string | null;
  city: string;
  /** Two letters, as Identity's addresses. */
  state: string;
  pincode: string;
  contactName: string;
  /** Ten digits. */
  contactPhone: string;
}

/** PRD §5.2: deliver to the site with the contact person and the floor. */
export interface DeliveryAddress extends ShipAddress {
  floor: string | null;
  note: string | null;
}

/** Units of one size: the carrier works out the chargeable weight. */
export interface ProviderParcel {
  count: number;
  weightGrams: number;
  lengthMm: number;
  widthMm: number;
  heightMm: number;
}

/** One status update from the carrier, at the carrier's time. */
export interface TrackingEvent {
  /** The carrier's own id for the update: a repeat is the same update. */
  eventId: string;
  providerRef: string;
  status: CarrierStatus;
  at: Date;
  location: string | null;
  note: string | null;
}

/** Q7: a photo when the carrier took one, else its OTP check, with who received the goods. */
export interface ProofOfDelivery {
  method: 'photo' | 'otp';
  /** Personal data. */
  receivedBy: string;
  otpVerified: boolean;
  photos: { contentType: string; bytes: Uint8Array }[];
}

/** The seller's goods invoice, as the e-way bill quotes it (L3). Amounts are paise. */
export interface EwayBillInvoice {
  /** At most 16 characters (GST invoice numbering). */
  number: string;
  /** `YYYY-MM-DD`. */
  date: string;
  supplierGstin: string;
  /** Null for a customer without GST registration. */
  recipientGstin: string | null;
  lines: {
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

export interface LogisticsProvider {
  readonly name: string;
  /**
   * pickup-otp.md §6: whether this carrier issues pickup codes. A carrier that does not keeps R1's
   * pickup (its own `picked_up` update moves the shipment).
   */
  readonly issuesPickupCodes: boolean;
  /** Whether the carrier collects at one PIN code and delivers to the other, and how fast. */
  serviceability(
    pickupPincode: string,
    deliveryPincode: string,
  ): Promise<{ serviceable: boolean; transitDays: number | null }>;
  /** The carrier's price for the parcels, excluding GST. */
  rate(input: {
    pickupPincode: string;
    deliveryPincode: string;
    parcels: readonly ProviderParcel[];
    declaredValuePaise: bigint;
  }): Promise<{ ratePaise: bigint; chargeableWeightGrams: number; transitDays: number }>;
  /** Books the pickup; the same `shipmentId` always returns the same booking. */
  book(input: {
    shipmentId: string;
    pickup: ShipAddress;
    delivery: DeliveryAddress;
    parcels: readonly ProviderParcel[];
    declaredValuePaise: bigint;
    /** `YYYY-MM-DD`, IST. */
    pickupDate: string;
    transitDays: number;
    ewayBillNumber: string | null;
    invoiceNumber: string | null;
    /** pickup-otp.md P7: the vehicle to send; null for shipments quoted before R2-55. */
    vehicleClass: VehicleClass | null;
  }): Promise<{ providerRef: string; awb: string }>;
  /**
   * pickup-otp.md §6: the code the carrier gives its driver for this booking, which the seller's
   * staff enter at the pickup. The same booking and issue always return the same code; a later
   * issue replaces the earlier one in the driver's app. Six digits.
   */
  issuePickupCode(input: {
    providerRef: string;
    shipmentId: string;
    issue: number;
    expiresAt: Date;
  }): Promise<{ code: string }>;
  /** Cancels a booking not yet picked up, and any e-way bill made for it; twice is fine. */
  cancel(providerRef: string): Promise<void>;
  /** Every update the carrier has for a booking: the poll fallback when webhooks stop. */
  track(providerRef: string): Promise<TrackingEvent[]>;
  /** L7: the signature over the exact bytes, and the replay window, before anything is parsed. */
  verifyWebhook(rawBody: string, headers: Headers, now: Date): boolean;
  /** Throws when the body is not valid. */
  parseWebhook(rawBody: string): TrackingEvent[];
  proofOfDelivery(providerRef: string): Promise<ProofOfDelivery>;
  /** L3, D9: the same shipment and invoice always return the same number. */
  generateEwayBill(input: {
    shipmentId: string;
    invoice: EwayBillInvoice;
    fromPincode: string;
    toPincode: string;
    declaredValuePaise: bigint;
    transitDays: number;
  }): Promise<{ ewayBillNumber: string; validUntil: Date }>;
}

/**
 * The carrier a shipment's in-flight work stays with (adaptability.md §8): the provider instance
 * that took it, or the environment's carrier for one made before instances (null).
 */
export type CarrierOf = (shipment: { providerInstance: string | null }) => LogisticsProvider;

/** The carrier could not be reached or refused for a transient reason; safe to retry. */
export class LogisticsUnavailableError extends Error {
  constructor(operation: string, cause?: unknown) {
    super(`Logistics provider unavailable during ${operation}`, { cause });
    this.name = 'LogisticsUnavailableError';
  }
}
