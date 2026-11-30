// Shared transport for the buyer (docs/design/shared-transport.md S3, S10, S13, S14; plan
// TD-24): the trip on offer at checkout in the buyer's words (each supplier's window and its share
// against its own freight, the rule, the saving, or why it is not on offer), the shared trip of
// an order, and the readers of the tick and the trip's freight the order is placed with. core-api
// decides; these only choose which catalogue message to show and read a form.
import type { CoreApiPaths } from '@platform/contracts/clients/core-api';
import { translator, type Locale } from '../../i18n/catalogue';
import { accountFulfilment } from '../../i18n/messages/account-fulfilment';

type Ok<P extends keyof CoreApiPaths, M extends 'get'> = CoreApiPaths[P][M] extends {
  responses: { 200: { content: { 'application/json': infer T } } };
}
  ? T
  : never;

export type TripOffer = NonNullable<Ok<'/v1/cart', 'get'>['sharedTrip']>;
export type SharedTripView = NonNullable<Ok<'/v1/checkouts/{id}/shared-trip', 'get'>['trip']>;
type Vehicle = NonNullable<TripOffer['vehicleClass']>;

const VEHICLE_KEYS: Record<
  Vehicle,
  'vehicleTwo' | 'vehicleThree' | 'vehicleMini' | 'vehiclePickup' | 'vehicleTruck'
> = {
  two_wheeler: 'vehicleTwo',
  three_wheeler: 'vehicleThree',
  mini_truck: 'vehicleMini',
  pickup_truck: 'vehiclePickup',
  truck: 'vehicleTruck',
};

/** S3: the checkout page's tick, carried in its link as `shared=1`. */
export const sharedChosen = (value: string | string[] | undefined): boolean =>
  (Array.isArray(value) ? value[0] : value) === '1';

/** S3: the trip's freight the order is placed with: whole paise, or none. */
export function sharedTripFrom(value: FormDataEntryValue | null): string | undefined {
  const text = typeof value === 'string' ? value.trim() : '';
  return /^(0|[1-9]\d{0,14})$/.test(text) ? text : undefined;
}

/** The trip on offer, or applied, when there is one to choose. */
export const tripOnOffer = (offer: TripOffer | null | undefined): TripOffer | null =>
  offer && (offer.status === 'offered' || offer.status === 'applied') ? offer : null;

export interface OfferWords {
  /** The panel's lines, in order; empty when nothing is shown. */
  lines: string[];
  /** Whether the buyer can choose it (it is on offer or applied). */
  choosable: boolean;
}

/** S10: the trip on offer in the buyer's words, or why it is not. */
export function offerWords(
  offer: TripOffer | null | undefined,
  money: (paise: string) => string,
  day: (date: string) => string,
  locale: Locale,
): OfferWords {
  if (!offer) return { lines: [], choosable: false };
  const t = translator(locale, accountFulfilment);
  if (offer.status === 'unavailable') {
    const reasons = offer.reasons.map((reason) => t('shareReason', { reason })).join('; ');
    return { lines: [t('shareUnavailable', { reasons })], choosable: false };
  }
  const lines = [
    t('shareLede', { date: offer.pickupDate ? day(offer.pickupDate) : '' }),
    offer.vehicleClass ? t('shareVehicle', { vehicle: t(VEHICLE_KEYS[offer.vehicleClass]) }) : null,
    ...offer.stops.map((s) =>
      t('shareStop', {
        seq: s.seq,
        seller: s.sellerName ?? '',
        from: s.windowFrom,
        to: s.windowTo,
        share: money(s.sharePaise),
        own: money(s.ownFreightPaise),
      }),
    ),
    t('shareRule', { rule: offer.allocation }),
    offer.tripFreightPaise && offer.ownFreightPaise && offer.savingPaise
      ? t('shareTotal', {
          trip: money(offer.tripFreightPaise),
          own: money(offer.ownFreightPaise),
          saving: money(offer.savingPaise),
        })
      : null,
  ].filter((line): line is string => line !== null);
  return { lines, choosable: true };
}

/** S14: an order's shared trip in the buyer's words: the trip, then each stop and where it is. */
export function tripWords(
  trip: SharedTripView | null | undefined,
  money: (paise: string) => string,
  day: (date: string) => string,
  locale: Locale,
): string[] {
  if (!trip) return [];
  const t = translator(locale, accountFulfilment);
  return [
    t('tripLede', {
      count: trip.stops.length,
      date: day(trip.pickupDate),
      trip: money(trip.freightPaise),
      status: t('tripStatus', { status: trip.status }),
    }),
    t('shareVehicle', { vehicle: t(VEHICLE_KEYS[trip.vehicleClass]) }),
    ...trip.stops.map((s) =>
      t('tripStop', {
        seq: s.seq,
        seller: s.sellerName ?? '',
        from: s.windowFrom,
        to: s.windowTo,
        share: money(s.sharePaise),
        status: t('stopStatus', { status: s.status }),
      }),
    ),
    t('shareRule', { rule: trip.allocation }),
  ];
}
