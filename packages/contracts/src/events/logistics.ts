// Shipment events (core-api logistics module, docs/design/logistics.md §5). Ids and dates only:
// the addresses, contacts and the receiver stay on the shipment.
import { z } from 'zod';
import { defineEvent } from './define-event';

const Base = {
  shipmentId: z.string().startsWith('shp_'),
  /**
   * What the shipment carries: an R1-11 materials order, an R1-13 seller order, or that order's
   * return pickup or replacement (docs/design/marketplace-orders.md §6).
   */
  referenceKind: z.enum([
    'materials_order',
    'seller_order',
    'seller_order_return',
    'seller_order_replacement',
  ]),
  referenceId: z.string().min(1).max(64),
  sellerOrgId: z.string().startsWith('org_'),
};
const At = { at: z.iso.datetime() };

/** The pickup is booked with the carrier (and, above ₹50,000, the e-way bill generated). */
export const ShipmentBookedV1 = defineEvent(
  'logistics.shipment.booked.v1',
  z.object({
    ...Base,
    pickupDate: z.iso.date(),
    promisedDate: z.iso.date(),
    ewayBillGenerated: z.boolean(),
  }),
);

/** The goods left the seller: published once, when the shipment first leaves `booked`. */
export const ShipmentPickedUpV1 = defineEvent(
  'logistics.shipment.picked_up.v1',
  z.object({ ...Base, ...At }),
);

export const ShipmentOutForDeliveryV1 = defineEvent(
  'logistics.shipment.out_for_delivery.v1',
  z.object({ ...Base, ...At }),
);

/** Delivered with proof (L6): a photo in Media, or the carrier's OTP check. */
export const ShipmentDeliveredV1 = defineEvent(
  'logistics.shipment.delivered.v1',
  z.object({ ...Base, ...At, proof: z.enum(['photo', 'otp']) }),
);

/** A delivery attempt failed; the carrier tries again or returns the goods. */
export const ShipmentFailedV1 = defineEvent(
  'logistics.shipment.failed.v1',
  z.object({ ...Base, ...At }),
);

/** The goods are back with the seller. */
export const ShipmentReturnedV1 = defineEvent(
  'logistics.shipment.returned.v1',
  z.object({ ...Base, ...At }),
);

/** Cancelled before pickup. */
export const ShipmentCancelledV1 = defineEvent('logistics.shipment.cancelled.v1', z.object(Base));
