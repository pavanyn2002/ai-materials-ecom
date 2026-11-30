// Transport options in Seller Hub (docs/design/buyer-transport.md T2, T13–T15; TD-30): the
// supplier's own card (the ways it offers, its own delivery's and each truck's rates per distance,
// the days to arrange a vehicle and its window) read from its form, the way a buyer chose on an
// order in the supplier's words, the asks to change it, and the queue's line. core-api decides;
// these only decide what to show and refuse a form before it is sent.
import type { CoreApiPaths } from '@platform/contracts/clients/core-api';
import { day, rupees } from './format';

type Json<P extends keyof CoreApiPaths, M extends 'get'> = CoreApiPaths[P][M] extends {
  responses: { 200: { content: { 'application/json': infer T } } };
}
  ? T
  : never;

export type TransportCard = Json<'/v1/orgs/{orgId}/transport-card', 'get'>;
export type OrderTransport = NonNullable<
  Json<'/v1/orgs/{orgId}/seller-orders/{id}/transport', 'get'>['transport']
>;
type Rates = NonNullable<TransportCard['ownRates']>;
type Truck = TransportCard['trucks'][number]['vehicleClass'];
type Mode = OrderTransport['mode'];

export const BANDS = ['local', 'city', 'region', 'outstation'] as const;
export const BAND_TEXT: Record<(typeof BANDS)[number], string> = {
  local: 'Same PIN code',
  city: 'Within the city',
  region: 'Within the region',
  outstation: 'Outstation',
};
export const TRUCKS: readonly Truck[] = ['three_wheeler', 'mini_truck', 'pickup_truck', 'truck'];
export const TRUCK_TEXT: Record<Truck, string> = {
  three_wheeler: 'Tempo',
  mini_truck: 'Mini truck',
  pickup_truck: 'LCV (pickup truck)',
  truck: 'HCV or trailer',
};

/** A way in the supplier's words. */
export function wayText(mode: Mode, vehicleClass: Truck | null): string {
  if (mode === 'truck' && vehicleClass) return `${TRUCK_TEXT[vehicleClass]}, for this order alone`;
  return mode === 'seller'
    ? 'Your own delivery'
    : mode === 'courier'
      ? 'Our courier'
      : 'Collected at your store';
}

/** A price in a form, in rupees with up to two decimals, as whole paise; '' is not offered. */
function paiseOf(text: string): string | null | undefined {
  const value = text.trim().replace(/,/g, '');
  if (value === '') return null;
  if (!/^\d{1,7}(\.\d{1,2})?$/.test(value)) return undefined;
  const [rupeesPart, paisePart = ''] = value.split('.');
  return String(Number(rupeesPart) * 100 + Number(paisePart.padEnd(2, '0')));
}
/** Paise as the form shows them in rupees; '' when not offered. */
export const rupeesOf = (paise: string | null): string =>
  paise === null ? '' : (Number(paise) / 100).toFixed(2).replace(/\.00$/, '');

type Form = { get(name: string): FormDataEntryValue | null };
const text = (form: Form, name: string) => String(form.get(name) ?? '');

/** A row of rates per band from fields `<prefix>.<band>`; undefined when one is malformed. */
function ratesFrom(form: Form, prefix: string): Rates | null | undefined {
  const out = {} as Record<(typeof BANDS)[number], string | null>;
  for (const band of BANDS) {
    const value = paiseOf(text(form, `${prefix}.${band}`));
    if (value === undefined) return undefined;
    out[band] = value;
  }
  return BANDS.every((b) => out[b] === null) ? null : out;
}

const hourFrom = (form: Form, name: string) => {
  const value = text(form, name);
  return /^\d{1,2}$/.test(value) ? Number(value) : undefined;
};

/**
 * T2: the card as the form says it, with the version it was read at; null when the form cannot be
 * sent (a malformed price or number, a missing version). A way ticked with no price for any
 * distance is left for core-api to refuse with its reason.
 */
export function cardFrom(
  form: Form,
): (Omit<TransportCard, 'version'> & { version: number }) | null {
  const version = text(form, 'version');
  // Whole digits only: a missing version is not version 0.
  if (!/^\d{1,9}$/.test(version)) return null;
  const prepDays = hourFrom(form, 'prepDays');
  const windowFrom = hourFrom(form, 'windowFrom');
  const windowTo = hourFrom(form, 'windowTo');
  if (prepDays === undefined || windowFrom === undefined || windowTo === undefined) return null;
  const own = form.get('own') === 'on' ? ratesFrom(form, 'own') : null;
  if (own === undefined) return null;
  const trucks: TransportCard['trucks'] = [];
  for (const truck of TRUCKS) {
    if (form.get(`truck.${truck}`) !== 'on') continue;
    const rates = ratesFrom(form, `rate.${truck}`);
    if (rates === undefined) return null;
    trucks.push({
      vehicleClass: truck,
      rates: rates ?? { local: null, city: null, region: null, outstation: null },
    });
  }
  return {
    active: form.get('active') === 'on',
    courier: form.get('courier') === 'on',
    pickup: form.get('pickup') === 'on',
    ownRates:
      form.get('own') === 'on'
        ? (own ?? { local: null, city: null, region: null, outstation: null })
        : null,
    trucks,
    prepDays,
    windowFrom,
    windowTo,
    version: Number(version),
  };
}

/** T2: what the card says now, in a line. */
export function cardText(card: TransportCard): string {
  if (!card.active) {
    return 'Not in force: buyers’ orders from you come as before (our courier, or your own delivery for a city-wide offer).';
  }
  const ways = [
    card.courier ? 'our courier for parcels' : null,
    card.ownRates ? 'your own delivery' : null,
    ...card.trucks.map((t) => TRUCK_TEXT[t.vehicleClass]),
    card.pickup ? 'store pickup' : null,
  ].filter((w): w is string => w !== null);
  return `In force: buyers choose between ${ways.join(', ')}.`;
}

/** T13, T15: the order's way, its slot, the carriage at your rate and each ask, in lines. */
export function orderTransportLines(view: OrderTransport): string[] {
  const slot = view.earliestDate
    ? ` from ${day(view.earliestDate)}${view.windowFrom && view.windowTo ? `, ${view.windowFrom}–${view.windowTo}` : ''}`
    : '';
  const lines = [
    `The buyer chose: ${wayText(view.mode, view.vehicleClass)}${slot} (${BAND_TEXT[view.band].toLowerCase()}).`,
  ];
  if (view.carriagePaise !== null) {
    lines.push(`Your carriage at your rate: ${rupees(view.carriagePaise)} before GST.`);
  }
  if (view.mode === 'truck') {
    lines.push(
      'Send this vehicle: it is the one checked at dispatch. Another needs the buyer to ask for it and you to agree.',
    );
  }
  for (const c of view.changes) {
    const what = `${wayText(c.fromMode, c.fromVehicle)} to ${wayText(c.toMode, c.toVehicle)}`;
    const state =
      c.status === 'asked'
        ? 'The buyer asks to change'
        : c.status === 'agreed'
          ? 'You agreed to change'
          : c.status === 'declined'
            ? 'You declined to change'
            : 'The buyer withdrew an ask to change';
    lines.push(`${state} ${what}.${c.note ? ` Your note: “${c.note}”` : ''}`);
  }
  return lines;
}

/** T14: the ask waiting for the supplier, if any. */
export const openAsk = (view: OrderTransport | null) =>
  view?.changes.find((c) => c.status === 'asked') ?? null;

/** T13: the queue's line for an order's way; null when it was placed without a choice. */
export function queueTransportLine(
  transport:
    | {
        mode: Mode;
        vehicleClass: Truck | null;
        earliestDate: string | null;
        changeAsked: boolean;
      }
    | null
    | undefined,
): string | null {
  if (!transport) return null;
  const when = transport.earliestDate ? `, from ${day(transport.earliestDate)}` : '';
  const ask = transport.changeAsked ? '; the buyer asks to change it' : '';
  return `${wayText(transport.mode, transport.vehicleClass)}${when}${ask}`;
}

/** T14: the supplier's note with its decision: trimmed, at most 300 characters; '' is none. */
export function noteFrom(value: FormDataEntryValue | null): string | null | undefined {
  const note = typeof value === 'string' ? value.trim() : '';
  if (note === '') return null;
  return note.length <= 300 ? note : undefined;
}
