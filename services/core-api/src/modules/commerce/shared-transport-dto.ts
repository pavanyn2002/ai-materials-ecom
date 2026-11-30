// Shared transport as routes show it (docs/design/shared-transport.md §4; plan TD-24): the
// trip on offer in a priced cart, the trip as the buyer and Ops see it (every supplier, every
// share), what a supplier sees on its own order (its own stop only, no money), a supplier's
// opt-in, and Ops' order and windows.
import { IsoDate, Paise } from '@platform/http';
import { z } from 'zod';
import { VEHICLE_CLASSES } from '../logistics';
import { Id } from './dto';
import type { SharedTripOffer, SupplierTripView, TripView } from './shared-transport';
import {
  ALLOCATION_RULES,
  STOP_STATUSES,
  TRIP_REASONS,
  TRIP_STATUSES,
} from './shared-transport-rules';

const Vehicle = z.enum(VEHICLE_CLASSES);
const Time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'HH:MM');

/** S10: the trip on offer for the cart, or why not; `applied` when the cart is priced with it. */
export const SharedTripOfferDto = z.object({
  status: z.enum(['offered', 'applied', 'unavailable']),
  reasons: z.array(z.enum(TRIP_REASONS)),
  allocation: z.enum(ALLOCATION_RULES),
  vehicleClass: Vehicle.nullable(),
  /** The trip's freight before GST, and the shares' GST together; null when not offered. */
  tripFreightPaise: Paise.nullable(),
  tripGstPaise: Paise.nullable(),
  /** The consignments' own freights together, before GST, and what sharing saves. */
  ownFreightPaise: Paise.nullable(),
  savingPaise: Paise.nullable(),
  pickupDate: IsoDate.nullable(),
  promisedDate: IsoDate.nullable(),
  /** In the pickup order: each supplier's part, its share against its own freight. */
  stops: z.array(
    z.object({
      sellerOrgId: z.string(),
      sellerName: z.string().nullable(),
      locationId: z.string(),
      seq: z.number().int(),
      windowFrom: Time,
      windowTo: Time,
      weightGrams: z.number().int(),
      volumeLitres: z.number().int(),
      sharePaise: Paise,
      shareGstPaise: Paise,
      ownFreightPaise: Paise,
    }),
  ),
});

export const sharedTripOfferOut = (
  offer: SharedTripOffer,
  names: ReadonlyMap<string, string>,
): z.infer<typeof SharedTripOfferDto> => {
  const shareOf = new Map((offer.price?.shares ?? []).map((s) => [s.key, s]));
  const money = (value: bigint | undefined) => (value === undefined ? null : String(value));
  return {
    status: offer.status,
    reasons: offer.reasons,
    allocation: offer.rules.allocation,
    vehicleClass: offer.shape?.vehicle ?? null,
    tripFreightPaise: money(offer.price?.freightPaise),
    tripGstPaise: money(offer.price?.gstPaise),
    ownFreightPaise: money(offer.price?.ownFreightPaise),
    savingPaise: money(offer.price?.savingPaise),
    pickupDate: offer.pickupDate,
    promisedDate: offer.promisedDate,
    stops:
      offer.price && offer.shape
        ? offer.shape.stops.map((s) => {
            const share = shareOf.get(s.key)!;
            return {
              sellerOrgId: s.sellerOrgId,
              sellerName: names.get(s.sellerOrgId) ?? null,
              locationId: s.locationId,
              seq: s.seq,
              windowFrom: s.windowFrom,
              windowTo: s.windowTo,
              weightGrams: s.load.weightGrams,
              volumeLitres: s.load.volumeLitres,
              sharePaise: String(share.sharePaise),
              shareGstPaise: String(share.shareGstPaise),
              ownFreightPaise: String(share.ownFreightPaise),
            };
          })
        : [],
  };
};

/** S11, S14: the trip as the buyer of its checkout and Ops see it. */
export const SharedTripDto = z.object({
  id: z.string(),
  checkoutId: z.string(),
  status: z.enum(TRIP_STATUSES),
  city: z.string(),
  vehicleClass: Vehicle,
  allocation: z.enum(ALLOCATION_RULES),
  freightPaise: Paise,
  gstPaise: Paise,
  ownFreightPaise: Paise,
  stopChargePaise: Paise,
  pickupDate: IsoDate,
  promisedDate: IsoDate,
  version: z.number().int(),
  stops: z.array(
    z.object({
      orderId: z.string(),
      sellerOrgId: z.string(),
      sellerName: z.string().nullable(),
      seq: z.number().int(),
      windowFrom: Time,
      windowTo: Time,
      weightGrams: z.number().int(),
      volumeLitres: z.number().int(),
      sharePaise: Paise,
      shareGstPaise: Paise,
      ownFreightPaise: Paise,
      status: z.enum(STOP_STATUSES),
    }),
  ),
});

export const sharedTripOut = (view: TripView): z.infer<typeof SharedTripDto> => ({
  id: view.trip.id,
  checkoutId: view.trip.checkoutId,
  status: view.status,
  city: view.trip.city,
  vehicleClass: view.trip.vehicleClass,
  allocation: view.trip.allocation,
  freightPaise: String(view.trip.freightPaise),
  gstPaise: String(view.trip.gstPaise),
  ownFreightPaise: String(view.trip.ownFreightPaise),
  stopChargePaise: String(view.trip.stopChargePaise),
  pickupDate: view.trip.pickupDate,
  promisedDate: view.trip.promisedDate,
  version: view.trip.version,
  stops: view.stops.map(({ stop, status, sellerName }) => ({
    orderId: stop.orderId,
    sellerOrgId: stop.sellerOrgId,
    sellerName,
    seq: stop.seq,
    windowFrom: stop.windowFrom,
    windowTo: stop.windowTo,
    weightGrams: stop.weightGrams,
    volumeLitres: stop.volumeLitres,
    sharePaise: String(stop.sharePaise),
    shareGstPaise: String(stop.shareGstPaise),
    ownFreightPaise: String(stop.ownFreightPaise),
    status,
  })),
});

/** S14: a supplier's own stop: the day, its place, its window, the vehicle; no money, no others. */
export const SupplierTripDto = z.object({
  trip: z
    .object({
      pickupDate: IsoDate,
      stop: z.number().int(),
      stops: z.number().int(),
      windowFrom: Time,
      windowTo: Time,
      vehicleClass: Vehicle,
      status: z.enum(TRIP_STATUSES),
      stopStatus: z.enum(STOP_STATUSES),
    })
    .nullable(),
});

export const supplierTripOut = (
  view: SupplierTripView | null,
): z.infer<typeof SupplierTripDto> => ({
  trip: view && {
    pickupDate: view.pickupDate,
    stop: view.stop,
    stops: view.stops,
    windowFrom: view.windowFrom,
    windowTo: view.windowTo,
    vehicleClass: view.vehicleClass,
    status: view.status,
    stopStatus: view.stopStatus,
  },
});

/** S2: a supplier's choice, and the version a change names. */
export const OptInDto = z.object({ optedIn: z.boolean(), version: z.number().int() });
export const OptInBody = z.object({
  optedIn: z.boolean(),
  version: z.number().int().min(0),
});

/** S12: Ops' order and windows, every stop once, with the version read. */
export const SequenceBody = z.object({
  version: z.number().int().min(1),
  stops: z
    .array(z.object({ orderId: Id('mto'), windowFrom: Time, windowTo: Time }))
    .min(1)
    .max(10),
});

/** The opt-in to a cart's trip at checkout: the trip's freight the buyer was shown (S3). */
export const SharedTripChoice = z.object({
  tripFreightPaise: z.string().regex(/^(0|[1-9]\d{0,14})$/),
});
