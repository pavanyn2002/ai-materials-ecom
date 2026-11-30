// How the seller API, webhooks and Tally look on the wire (docs/design/seller-api.md §4): paise as
// strings, times ISO 8601 UTC. The API's shapes are a public contract: change them only with a
// new version.
import { Paise } from '@platform/http';
import { z } from 'zod';
import { OFFER_STATUSES, ORDER } from '../commerce';
import type { ApiOffer, ApiOrder } from './ports';
import {
  DELIVERY_STATUSES,
  ENDPOINT_STATUSES,
  type WebhookAttempt,
  type WebhookDelivery,
  type WebhookEndpoint,
} from './schema';
import { PREVIEW_OUTCOMES } from './tally-import-rules';
import { WEBHOOK_TYPES } from './webhook-rules';

const When = z.iso.datetime();
const iso = (at: Date | null) => at?.toISOString() ?? null;

export const Id = (prefix: string) =>
  z.string().regex(new RegExp(`^${prefix}_[0-9A-HJKMNP-TV-Z]{26}$`), `a ${prefix}_ id`);

// ---- The seller API (§4.2) -----------------------------------------------------------------

export const ApiOfferDto = z.object({
  id: z.string(),
  variantId: z.string(),
  sku: z.string(),
  title: z.string(),
  locationId: z.string(),
  locationCode: z.string(),
  pricePaise: Paise,
  mrpPaise: Paise.nullable(),
  unit: z.string(),
  status: z.enum(OFFER_STATUSES),
  stock: z.object({
    tracked: z.boolean(),
    onHand: z.number().int(),
    reserved: z.number().int(),
    /** On hand less reserved; null when not tracked (always available). */
    available: z.number().int().nullable(),
    /**
     * When on hand was last counted (offers.md §3.1, TD-08a); null until a count is recorded.
     * A count your system saw before this is not applied.
     */
    observedAt: When.nullable(),
  }),
  updatedAt: When,
});

export const apiOfferOut = (o: ApiOffer): z.infer<typeof ApiOfferDto> => ({
  id: o.id,
  variantId: o.variantId,
  sku: o.sku,
  title: o.title,
  locationId: o.locationId,
  locationCode: o.locationCode,
  pricePaise: String(o.pricePaise),
  mrpPaise: o.mrpPaise === null ? null : String(o.mrpPaise),
  unit: o.unit,
  status: o.status,
  stock: {
    tracked: o.stockTracked,
    onHand: o.onHand,
    reserved: o.reserved,
    available: o.stockTracked ? o.onHand - o.reserved : null,
    observedAt: iso(o.stockObservedAt),
  },
  updatedAt: o.updatedAt.toISOString(),
});

export const ApiOrderDto = z.object({
  id: z.string(),
  kind: z.string(),
  checkoutId: z.string().nullable(),
  status: z.enum(ORDER.states),
  deliveryMode: z.string().nullable(),
  acceptBy: When.nullable(),
  promisedDate: z.string().nullable(),
  shipTo: z.object({ city: z.string(), pincode: z.string(), stateCode: z.string() }),
  interstate: z.boolean(),
  lines: z.array(
    z.object({
      lineNo: z.number().int(),
      sku: z.string(),
      description: z.string(),
      hsn: z.string(),
      unit: z.string(),
      quantity: z.number().int(),
      unitPricePaise: Paise,
      taxablePaise: Paise,
      gstRateBps: z.number().int(),
      gstPaise: Paise,
      totalPaise: Paise,
    }),
  ),
  taxablePaise: Paise,
  gstPaise: Paise,
  amountPaise: Paise,
  invoiceNumber: z.string().nullable(),
  createdAt: When,
  confirmedAt: When.nullable(),
  dispatchedAt: When.nullable(),
  deliveredAt: When.nullable(),
  updatedAt: When,
});

export const apiOrderOut = (o: ApiOrder): z.infer<typeof ApiOrderDto> => ({
  id: o.id,
  kind: o.kind,
  checkoutId: o.checkoutId,
  status: o.status,
  deliveryMode: o.deliveryMode,
  acceptBy: iso(o.acceptBy),
  promisedDate: o.promisedDate,
  shipTo: { city: o.city, pincode: o.pincode, stateCode: o.placeOfSupply },
  interstate: o.interstate,
  lines: o.lines.map((l) => ({
    lineNo: l.lineNo,
    sku: l.sku,
    description: l.description,
    hsn: l.hsn,
    unit: l.unit,
    quantity: l.quantity,
    unitPricePaise: l.unitPricePaise,
    taxablePaise: l.taxablePaise,
    gstRateBps: l.gstRateBps,
    gstPaise: l.gstPaise,
    totalPaise: l.totalPaise,
  })),
  taxablePaise: String(o.taxablePaise),
  gstPaise: String(o.gstPaise),
  amountPaise: String(o.amountPaise),
  invoiceNumber: o.invoiceNumber,
  createdAt: o.createdAt.toISOString(),
  confirmedAt: iso(o.confirmedAt),
  dispatchedAt: iso(o.dispatchedAt),
  deliveredAt: iso(o.deliveredAt),
  updatedAt: o.updatedAt.toISOString(),
});

/** An offer named by its id, or by its SKU at one of the seller's location codes. */
const OfferRefFields = {
  offerId: Id('cpi').optional(),
  sku: z.string().trim().min(1).max(64).optional(),
  locationCode: z.string().trim().min(1).max(20).optional(),
};
const namesOneOffer = (i: { offerId?: string; sku?: string; locationCode?: string }) =>
  i.offerId !== undefined
    ? i.sku === undefined && i.locationCode === undefined
    : i.sku !== undefined && i.locationCode !== undefined;
const ONE_OFFER = 'Name the offer by offerId, or by sku and locationCode.';
/**
 * offers.md §3.1 (TD-08a): when your system saw the item's value (ISO 8601 with an offset); when
 * the request arrives, if left out. A value seen before the offer's own is not applied.
 */
const ObservedAt = z.iso.datetime({ offset: true }).optional();

export const StockItem = z
  .object({
    ...OfferRefFields,
    onHand: z.number().int().min(0).max(1_000_000),
    observedAt: ObservedAt,
  })
  .refine(namesOneOffer, ONE_OFFER);
export const PriceItem = z
  .object({
    ...OfferRefFields,
    observedAt: ObservedAt,
    /** Excluding GST. */
    pricePaise: z.string().regex(/^[1-9]\d{0,10}$/, 'a positive whole number of paise'),
    /** Null clears a declared MRP; left out keeps it. */
    mrpPaise: z
      .string()
      .regex(/^[1-9]\d{0,10}$/, 'a positive whole number of paise')
      .nullable()
      .optional(),
  })
  .refine(namesOneOffer, ONE_OFFER);

/** `stale_ignored` (offers.md §3.1): seen before the offer's own; recorded, not applied. */
export const SET_OUTCOMES = ['updated', 'unchanged', 'stale_ignored', 'failed'] as const;

export const ItemResultDto = z.object({
  /** The item's place in the request, from 0. */
  index: z.number().int(),
  offerId: z.string().nullable(),
  outcome: z.enum(SET_OUTCOMES),
  /** `failed`: why; `stale_ignored`: `STOCK_STALE` or `PRICE_STALE`. */
  code: z.string().nullable(),
  message: z.string().nullable(),
  /** `stale_ignored` only: the offer's newer time the item's observation lost to. */
  newerAt: When.optional(),
});

// ---- Webhooks (§4.3) -----------------------------------------------------------------------

export const WebhookEndpointDto = z.object({
  id: z.string(),
  url: z.string(),
  description: z.string().nullable(),
  events: z.array(z.enum(WEBHOOK_TYPES)),
  status: z.enum(ENDPOINT_STATUSES),
  /** Until when the secret before the last rotation is also signed with. */
  previousSecretUntil: When.nullable(),
  lastDelivery: z
    .object({ id: z.string(), type: z.string(), status: z.enum(DELIVERY_STATUSES), at: When })
    .nullable(),
  createdAt: When,
  updatedAt: When,
});

export const endpointOut = (
  e: WebhookEndpoint,
  last: WebhookDelivery | undefined,
  now: Date,
): z.infer<typeof WebhookEndpointDto> => ({
  id: e.id,
  url: e.url,
  description: e.description,
  events: e.events.filter((t): t is (typeof WEBHOOK_TYPES)[number] =>
    (WEBHOOK_TYPES as readonly string[]).includes(t),
  ),
  status: e.status,
  previousSecretUntil:
    e.previousSecretUntil && e.previousSecretUntil > now
      ? e.previousSecretUntil.toISOString()
      : null,
  lastDelivery: last
    ? {
        id: last.id,
        type: last.type,
        status: last.status,
        at: (last.lastAttemptAt ?? last.createdAt).toISOString(),
      }
    : null,
  createdAt: e.createdAt.toISOString(),
  updatedAt: e.updatedAt.toISOString(),
});

export const DeliveryDto = z.object({
  id: z.string(),
  endpointId: z.string(),
  eventId: z.string(),
  type: z.string(),
  status: z.enum(DELIVERY_STATUSES),
  attempts: z.number().int(),
  nextAttemptAt: When.nullable(),
  lastAttemptAt: When.nullable(),
  lastStatusCode: z.number().int().nullable(),
  lastError: z.string().nullable(),
  deliveredAt: When.nullable(),
  deadAt: When.nullable(),
  replays: z.number().int(),
  createdAt: When,
});

export const deliveryOut = (d: WebhookDelivery): z.infer<typeof DeliveryDto> => ({
  id: d.id,
  endpointId: d.endpointId,
  eventId: d.eventId,
  type: d.type,
  status: d.status,
  attempts: d.attempts,
  nextAttemptAt: d.status === 'pending' ? d.nextAttemptAt.toISOString() : null,
  lastAttemptAt: iso(d.lastAttemptAt),
  lastStatusCode: d.lastStatusCode,
  lastError: d.lastError,
  deliveredAt: iso(d.deliveredAt),
  deadAt: iso(d.deadAt),
  replays: d.replays,
  createdAt: d.createdAt.toISOString(),
});

export const AttemptDto = z.object({
  attempt: z.number().int(),
  at: When,
  statusCode: z.number().int().nullable(),
  durationMs: z.number().int(),
  error: z.string().nullable(),
  responseSnippet: z.string().nullable(),
});

export const attemptOut = (a: WebhookAttempt): z.infer<typeof AttemptDto> => ({
  attempt: a.attempt,
  at: a.at.toISOString(),
  statusCode: a.statusCode,
  durationMs: a.durationMs,
  error: a.error,
  responseSnippet: a.responseSnippet,
});

// ---- Tally (§4.3) --------------------------------------------------------------------------

export const PreviewRowDto = z.object({
  line: z.number().int(),
  name: z.string(),
  offerId: z.string().nullable(),
  sku: z.string().nullable(),
  quantity: z.number().int().nullable(),
  currentOnHand: z.number().int().nullable(),
  currentPricePaise: Paise.nullable(),
  newOnHand: z.number().int().nullable(),
  newPricePaise: Paise.nullable(),
  outcome: z.enum(PREVIEW_OUTCOMES),
  problem: z.string().nullable(),
});

export const TallyImportDto = z.object({
  id: z.string(),
  locationId: z.string(),
  format: z.enum(['xml', 'csv']),
  applyPrices: z.boolean(),
  status: z.enum(['previewed', 'applied']),
  /** offers.md §3.1: when the stock summary was taken; a row older than its offer's is kept out. */
  observedAt: When,
  rows: z.array(PreviewRowDto),
  results: z
    .array(
      z.object({
        line: z.number().int(),
        offerId: z.string(),
        outcome: z.enum(SET_OUTCOMES),
        code: z.string().nullable(),
        message: z.string().nullable(),
      }),
    )
    .nullable(),
  createdAt: When,
  expiresAt: When,
  appliedAt: When.nullable(),
});
