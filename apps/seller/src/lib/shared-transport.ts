// Shared transport in Seller Hub (docs/design/shared-transport.md S2, S12, S14; plan TD-24):
// the supplier's own opt-in and its reader, and a shared trip's stop on the supplier's own order
// in its words (its place, its window, the day, the vehicle; never another supplier or the buyer's
// freight). core-api decides; these only decide what to show and refuse a form before it is sent.
import type { CoreApiPaths } from '@platform/contracts/clients/core-api';
import { day } from './format';

type Json<P extends keyof CoreApiPaths, M extends 'get'> = CoreApiPaths[P][M] extends {
  responses: { 200: { content: { 'application/json': infer T } } };
}
  ? T
  : never;

export type OptIn = Json<'/v1/orgs/{orgId}/shared-transport', 'get'>;
export type SupplierTrip = NonNullable<
  Json<'/v1/orgs/{orgId}/seller-orders/{id}/shared-trip', 'get'>['trip']
>;

const VEHICLE_WORDS: Record<SupplierTrip['vehicleClass'], string> = {
  two_wheeler: 'a two-wheeler',
  three_wheeler: 'a three-wheeler',
  mini_truck: 'a mini truck',
  pickup_truck: 'a pickup truck',
  truck: 'a truck',
};

const STOP_WORDS: Record<SupplierTrip['stopStatus'], string> = {
  awaiting_acceptance: 'Accept the order to have it booked on the shared vehicle.',
  booked: 'Booked on the shared vehicle: have the goods packed for the window.',
  off_trip: 'Booked on another day: it travels on its own, as its own booking says.',
  collected: 'Collected.',
  delivered: 'Delivered.',
  cancelled: 'Cancelled: it is not collected.',
};

/** S12, S14: the supplier's stop on a shared trip, in one line and a tone. */
export function sharedTripLine(trip: SupplierTrip): {
  tone: 'done' | 'you' | 'problem';
  text: string;
} {
  const text = `Stop ${trip.stop} of ${trip.stops} on one shared vehicle (${VEHICLE_WORDS[trip.vehicleClass]}): collected ${trip.windowFrom}–${trip.windowTo} on ${day(trip.pickupDate)}. ${STOP_WORDS[trip.stopStatus]}`;
  const tone =
    trip.stopStatus === 'cancelled'
      ? 'problem'
      : trip.stopStatus === 'awaiting_acceptance' || trip.stopStatus === 'booked'
        ? 'you'
        : 'done';
  return { tone, text };
}

/** S2: what the opt-in says now. */
export const optInText = (optIn: OptIn): string =>
  optIn.optedIn
    ? 'You share vehicles: a buyer may choose to have your goods collected with other suppliers’ on one vehicle to their site.'
    : 'You do not share vehicles: your goods travel on their own, as before.';

/** S2: the form's choice with the version it was read at; null when the form cannot be sent. */
export function optInFrom(form: {
  get(name: string): FormDataEntryValue | null;
}): { optedIn: boolean; version: number } | null {
  const choice = String(form.get('optedIn') ?? '');
  const version = String(form.get('version') ?? '');
  if (choice !== 'on' && choice !== 'off') return null;
  // Whole digits only: a missing version is not version 0.
  if (!/^\d{1,9}$/.test(version)) return null;
  return { optedIn: choice === 'on', version: Number(version) };
}
