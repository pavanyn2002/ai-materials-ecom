// Buyer-chosen transport as routes show it (docs/design/buyer-transport.md §4; TD-30): a carded
// consignment's ways in a priced cart, the cart's and the checkout's choices, a seller's card, a
// placed order's way and its asks as the buyer sees them (with the options shown) and as the
// seller sees them (its own carriage's money only for the ways it carries, T15).
import { IsoDate, Paise } from '@platform/http';
import { z } from 'zod';
import { MAX_CART_CONSIGNMENTS } from './checkout-rules';
import { Id } from './dto';
import type { OrderTransport, TransportChange } from './schema-transport';
import { TRANSPORT_CHANGE_STATUSES } from './schema-transport';
import type { ConsignmentTransport, OrderTransportView } from './transport';
import { optionOf } from './transport';
import {
  DELIVERED_MODES,
  DISTANCE_BANDS,
  TRANSPORT_MODES,
  TRANSPORT_REASONS,
  TRUCK_CLASSES,
  type BandRates,
  type TransportCard,
  type TransportOption,
  type TruckClass,
} from './transport-rules';
import { VEHICLE_STATUSES } from './vehicle-rules';

const Mode = z.enum(TRANSPORT_MODES);
const Truck = z.enum(TRUCK_CLASSES);
const Band = z.enum(DISTANCE_BANDS);
const Time = z.string().regex(/^([01]\d|2[0-3]):00$/, 'HH:00');
const paiseOrNull = (v: bigint | null) => (v === null ? null : String(v));

/** T3–T9: one way, as the buyer is shown it. */
export const TransportOptionDto = z.object({
  mode: Mode,
  /** A truck's class (tempo, mini truck, LCV, HCV/trailer); null for every other way. */
  vehicleClass: Truck.nullable(),
  available: z.boolean(),
  /** Why it is not on offer, or what a truck's vehicle check asks to be looked at. */
  reasons: z.array(z.enum(TRANSPORT_REASONS)),
  /** Before GST, its GST and both; null when not on offer. */
  freightPaise: Paise.nullable(),
  gstPaise: Paise.nullable(),
  totalPaise: Paise.nullable(),
  /** The earliest day (IST) and window; the courier's window is the carrier's (null). */
  earliestDate: IsoDate.nullable(),
  windowFrom: Time.nullable(),
  windowTo: Time.nullable(),
  /** A truck's vehicle check (handover.md V6); null for every other way. */
  check: z.enum(VEHICLE_STATUSES).nullable(),
});
type OptionLike = Pick<
  TransportOption,
  | 'mode'
  | 'vehicleClass'
  | 'available'
  | 'reasons'
  | 'freightPaise'
  | 'gstPaise'
  | 'totalPaise'
  | 'earliestDate'
  | 'windowFrom'
  | 'windowTo'
  | 'check'
>;
export const optionOut = (o: OptionLike): z.infer<typeof TransportOptionDto> => ({
  mode: o.mode,
  vehicleClass: o.vehicleClass,
  available: o.available,
  reasons: [...o.reasons],
  freightPaise: paiseOrNull(o.freightPaise),
  gstPaise: paiseOrNull(o.gstPaise),
  totalPaise: paiseOrNull(o.totalPaise),
  earliestDate: o.earliestDate,
  windowFrom: o.windowFrom,
  windowTo: o.windowTo,
  check: o.check,
});

const WayDto = z.object({ mode: Mode, vehicleClass: Truck.nullable() });

/** T10: a carded consignment's ways in the cart, the one priced, and a choice not on offer. */
export const ConsignmentTransportDto = z.object({
  band: Band,
  options: z.array(TransportOptionDto),
  /** The way it is priced with; null when nothing can bring it (not serviceable). */
  chosen: WayDto.nullable(),
  /** A way asked for that is not on offer now: the default was priced instead. */
  asked: WayDto.nullable(),
});
export const consignmentTransportOut = (
  t: ConsignmentTransport,
): z.infer<typeof ConsignmentTransportDto> => ({
  band: t.band,
  options: t.options.map(optionOut),
  chosen: t.chosen ? { mode: t.chosen.mode, vehicleClass: t.chosen.vehicleClass } : null,
  asked: t.asked ? { mode: t.asked.mode, vehicleClass: t.asked.vehicleClass } : null,
});

/** A cart's choice: `<seller org>~<location or city>~<way>[~<truck class>]`. */
const CHOICE = new RegExp(
  `^(org_[0-9A-HJKMNP-TV-Z]{26})~(slo_[0-9A-HJKMNP-TV-Z]{26}|city)~(${DELIVERED_MODES.join('|')})(?:~(${TRUCK_CLASSES.join('|')}))?$`,
);
/** T10: one parsed cart choice. */
export interface CartChoice {
  sellerOrgId: string;
  locationId: string | null;
  mode: (typeof DELIVERED_MODES)[number];
  vehicleClass: TruckClass | null;
}
/** T10: the cart's `transport` query: each consignment's way, comma-separated, once each. */
export const TransportQuery = z
  .string()
  .max(MAX_CART_CONSIGNMENTS * 90)
  .transform((value, ctx): CartChoice[] => {
    const out: CartChoice[] = [];
    for (const part of value.split(',').filter(Boolean)) {
      const m = CHOICE.exec(part);
      // A truck names its class; nothing else does.
      if (!m || (m[3] === 'truck') !== (m[4] !== undefined)) {
        ctx.addIssue({ code: 'custom', message: `Bad transport choice ${part}.` });
        return z.NEVER;
      }
      out.push({
        sellerOrgId: m[1]!,
        locationId: m[2] === 'city' ? null : m[2]!,
        mode: m[3] as CartChoice['mode'],
        vehicleClass: (m[4] as TruckClass | undefined) ?? null,
      });
    }
    return out;
  });

/** T11: a checkout's choice for one consignment, with the total (with GST) it was shown. */
export const TransportPickBody = z
  .object({
    sellerOrgId: Id('org'),
    /** The consignment's location; null for a city-wide offer's. */
    locationId: Id('slo').nullable(),
    mode: z.enum(DELIVERED_MODES),
    /** A truck's class; required for a truck, left out otherwise. */
    vehicleClass: Truck.nullable().optional(),
    totalPaise: Paise,
  })
  .refine((p) => (p.mode === 'truck') === (p.vehicleClass != null), {
    message: 'A truck names its class; no other way does.',
    path: ['vehicleClass'],
  });
export const TransportPicks = z.array(TransportPickBody).max(MAX_CART_CONSIGNMENTS);

// ---- The seller's card ----
const Rate = Paise.nullable();
const RatesDto = z.object({ local: Rate, city: Rate, region: Rate, outstation: Rate });
const ratesOut = (r: BandRates) => ({
  local: paiseOrNull(r.local),
  city: paiseOrNull(r.city),
  region: paiseOrNull(r.region),
  outstation: paiseOrNull(r.outstation),
});
const ratesIn = (r: z.infer<typeof RatesDto>): BandRates => ({
  local: r.local === null ? null : BigInt(r.local),
  city: r.city === null ? null : BigInt(r.city),
  region: r.region === null ? null : BigInt(r.region),
  outstation: r.outstation === null ? null : BigInt(r.outstation),
});
const CardFields = {
  /** In force: buyers choose among its ways. */
  active: z.boolean(),
  courier: z.boolean(),
  pickup: z.boolean(),
  /** Its own delivery's prices per band before GST (null where not offered); null when it does not deliver itself. */
  ownRates: RatesDto.nullable(),
  trucks: z.array(z.object({ vehicleClass: Truck, rates: RatesDto })).max(TRUCK_CLASSES.length),
  /** Working days to arrange its own vehicle once the goods are ready. */
  prepDays: z.number().int().min(0).max(7),
  /** Its delivery window, whole hours IST. */
  windowFrom: z.number().int().min(0).max(22),
  windowTo: z.number().int().min(1).max(23),
};
export const TransportCardDto = z.object({ ...CardFields, version: z.number().int() });
/** T2: the card, naming the version read. 409 `CARD_CHANGED`; 422 `CARD_INVALID`. */
export const TransportCardBody = z.object({
  ...CardFields,
  version: z.number().int().min(0).max(999_999_999),
});
export const cardOut = (card: TransportCard, version: number) => ({
  active: card.active,
  courier: card.courier,
  pickup: card.pickup,
  ownRates: card.ownRates ? ratesOut(card.ownRates) : null,
  trucks: card.trucks.map((t) => ({ vehicleClass: t.vehicleClass, rates: ratesOut(t.rates) })),
  prepDays: card.prepDays,
  windowFrom: card.windowFrom,
  windowTo: card.windowTo,
  version,
});
export const cardIn = (
  body: z.infer<typeof TransportCardBody>,
): TransportCard & { version: number } => ({
  active: body.active,
  courier: body.courier,
  pickup: body.pickup,
  ownRates: body.ownRates ? ratesIn(body.ownRates) : null,
  trucks: body.trucks.map((t) => ({ vehicleClass: t.vehicleClass, rates: ratesIn(t.rates) })),
  prepDays: body.prepDays,
  windowFrom: body.windowFrom,
  windowTo: body.windowTo,
  version: body.version,
});

// ---- A placed order's way ----
export const TransportChangeDto = z.object({
  id: z.string(),
  fromMode: Mode,
  fromVehicle: Truck.nullable(),
  toMode: Mode,
  toVehicle: Truck.nullable(),
  status: z.enum(TRANSPORT_CHANGE_STATUSES),
  /** The supplier's words with its decision. */
  note: z.string().nullable(),
  askedAt: z.iso.datetime(),
  decidedAt: z.iso.datetime().nullable(),
});
const changeOut = (c: TransportChange): z.infer<typeof TransportChangeDto> => ({
  id: c.id,
  fromMode: c.fromMode,
  fromVehicle: c.fromVehicle,
  toMode: c.toMode,
  toVehicle: c.toVehicle,
  status: c.status,
  note: c.note,
  askedAt: c.askedAt.toISOString(),
  decidedAt: c.decidedAt?.toISOString() ?? null,
});

const OrderWayFields = {
  mode: Mode,
  vehicleClass: Truck.nullable(),
  band: Band,
  earliestDate: IsoDate.nullable(),
  windowFrom: Time.nullable(),
  windowTo: Time.nullable(),
  check: z.enum(VEHICLE_STATUSES).nullable(),
  /** Named when asking for a change (409 `TRANSPORT_VERSION_CHANGED`). */
  version: z.number().int(),
  changes: z.array(TransportChangeDto),
};

/** T15: the buyer's view: the way, its money as paid, the options shown and the asks. */
export const BuyerOrderTransportDto = z.object({
  transport: z
    .object({
      ...OrderWayFields,
      freightPaise: Paise,
      freightGstPaise: Paise,
      options: z.array(TransportOptionDto),
    })
    .nullable(),
});
const wayOut = (t: OrderTransport, changes: TransportChange[]) => ({
  mode: t.mode,
  vehicleClass: t.vehicleClass,
  band: t.band,
  earliestDate: t.earliestDate,
  windowFrom: t.windowFrom,
  windowTo: t.windowTo,
  check: t.checkStatus,
  version: t.version,
  changes: changes.map(changeOut),
});
export const buyerTransportOut = (
  view: OrderTransportView | null,
): z.infer<typeof BuyerOrderTransportDto> => ({
  transport: view
    ? {
        ...wayOut(view.transport, view.changes),
        freightPaise: String(view.transport.freightPaise),
        freightGstPaise: String(view.transport.freightGstPaise),
        options: view.transport.options.map((o) => optionOut(optionOf(o))),
      }
    : null,
});

/**
 * T15: the supplier's view on its own order: the way, the vehicle, the band, the slot and the asks;
 * its own carriage's money only for the ways it carries (never the courier's freight).
 */
export const SellerOrderTransportDto = z.object({
  transport: z
    .object({
      ...OrderWayFields,
      /** The carriage at its own rate, before GST; null for the courier or a pickup. */
      carriagePaise: Paise.nullable(),
    })
    .nullable(),
});
export const sellerTransportOut = (
  view: OrderTransportView | null,
): z.infer<typeof SellerOrderTransportDto> => ({
  transport: view
    ? {
        ...wayOut(view.transport, view.changes),
        carriagePaise:
          view.transport.mode === 'seller' || view.transport.mode === 'truck'
            ? String(view.transport.freightPaise)
            : null,
      }
    : null,
});

/** T13: an order's way in the supplier's queue. */
export const QueueTransportDto = z.object({
  mode: Mode,
  vehicleClass: Truck.nullable(),
  earliestDate: IsoDate.nullable(),
  windowFrom: Time.nullable(),
  windowTo: Time.nullable(),
  /** A change the buyer asked waits for the supplier. */
  changeAsked: z.boolean(),
});
export const queueTransportOut = (entry: {
  transport: OrderTransport;
  changeAsked: boolean;
}): z.infer<typeof QueueTransportDto> => ({
  mode: entry.transport.mode,
  vehicleClass: entry.transport.vehicleClass,
  earliestDate: entry.transport.earliestDate,
  windowFrom: entry.transport.windowFrom,
  windowTo: entry.transport.windowTo,
  changeAsked: entry.changeAsked,
});

/** T14: the buyer's ask: one of the seller's ways shown at placement, naming the version read. */
export const TransportAskBody = z
  .object({
    mode: z.enum(['seller', 'truck']),
    vehicleClass: Truck.nullable().optional(),
    version: z.number().int().min(1).max(999_999_999),
  })
  .refine((p) => (p.mode === 'truck') === (p.vehicleClass != null), {
    message: 'A truck names its class; the seller’s own delivery does not.',
    path: ['vehicleClass'],
  });
/** T14: the supplier's decision, with its words. */
export const TransportDecideBody = z.object({ note: z.string().trim().max(300).optional() });
