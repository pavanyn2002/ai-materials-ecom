// How a seller's goods come, for the buyer (docs/design/buyer-transport.md T3–T15; TD-30): the
// ways a carded consignment offers at checkout in the buyer's words (each with its price with GST,
// earliest day and window, a truck's vehicle and whether it needs a look, or why it is not on
// offer), the cart's choice carried in the link, the choice the order is placed with, a placed
// order's way and the asks to change it. core-api decides; these only choose which catalogue
// message to show and read a form.
import type { CoreApiPaths } from '@platform/contracts/clients/core-api';
import { translator, type Locale } from '../../i18n/catalogue';
import { accountTransport } from '../../i18n/messages/account-transport';

type Ok<P extends keyof CoreApiPaths, M extends 'get'> = CoreApiPaths[P][M] extends {
  responses: { 200: { content: { 'application/json': infer T } } };
}
  ? T
  : never;

type CartConsignment = Ok<'/v1/cart', 'get'>['consignments'][number];
export type ConsignmentTransport = NonNullable<CartConsignment['transport']>;
export type TransportOption = ConsignmentTransport['options'][number];
export type OrderTransport = NonNullable<
  Ok<'/v1/checkouts/{id}/orders/{orderId}/transport', 'get'>['transport']
>;
type Way = Pick<TransportOption, 'mode' | 'vehicleClass'>;
type Truck = NonNullable<TransportOption['vehicleClass']>;

const TRUCKS: readonly Truck[] = ['three_wheeler', 'mini_truck', 'pickup_truck', 'truck'];
const VEHICLE_KEYS: Record<
  Truck,
  'vehicleThree' | 'vehicleMini' | 'vehiclePickup' | 'vehicleTruck'
> = {
  three_wheeler: 'vehicleThree',
  mini_truck: 'vehicleMini',
  pickup_truck: 'vehiclePickup',
  truck: 'vehicleTruck',
};

/** A cart's choice for one consignment: `<seller>~<location or city>~<way>[~<truck class>]`. */
const TOKEN = new RegExp(
  `^org_[0-9A-HJKMNP-TV-Z]{26}~(slo_[0-9A-HJKMNP-TV-Z]{26}|city)~(seller|courier|truck~(${TRUCKS.join('|')}))$`,
);
/** The most consignments a cart has (core-api's limit). */
const MAX_CHOICES = 10;

/** T10: the choices carried in the checkout's link, the well-formed ones only, one per part. */
export function transportChoices(value: string | string[] | undefined | null): string[] {
  const all = (Array.isArray(value) ? value : value ? [value] : [])
    .flatMap((v) => v.split(','))
    .filter((v) => TOKEN.test(v));
  const byPart = new Map(all.map((token) => [token.split('~').slice(0, 2).join('~'), token]));
  return [...byPart.values()].slice(0, MAX_CHOICES);
}

/** T10: the token for one way of a consignment. */
export const choiceToken = (
  consignment: { sellerOrgId: string; locationId: string | null },
  way: Way,
): string =>
  [consignment.sellerOrgId, consignment.locationId ?? 'city', way.mode, way.vehicleClass]
    .filter((part): part is string => Boolean(part))
    .join('~');

/** The token the cart is priced with for a consignment; null when nothing is chosen. */
export const chosenToken = (consignment: {
  sellerOrgId: string;
  locationId: string | null;
  transport?: ConsignmentTransport | undefined;
}): string | null =>
  consignment.transport?.chosen ? choiceToken(consignment, consignment.transport.chosen) : null;

/** A way in the buyer's words: the seller's delivery, the courier, a pickup, a truck's vehicle. */
export function wayText(way: Way, locale: Locale): string {
  const t = translator(locale, accountTransport);
  if (way.mode === 'truck' && way.vehicleClass) {
    return t('wayTruck', { vehicle: t(VEHICLE_KEYS[way.vehicleClass]) });
  }
  return t(
    way.mode === 'seller' ? 'waySeller' : way.mode === 'courier' ? 'wayCourier' : 'wayPickup',
  );
}

/** When a way can come: its earliest day and window. */
export function slotText(
  option: Pick<TransportOption, 'earliestDate' | 'windowFrom' | 'windowTo'>,
  day: (date: string) => string,
  locale: Locale,
): string {
  const t = translator(locale, accountTransport);
  if (!option.earliestDate) return '';
  return option.windowFrom && option.windowTo
    ? t('slot', { date: day(option.earliestDate), from: option.windowFrom, to: option.windowTo })
    : t('slotDay', { date: day(option.earliestDate) });
}

/** One option in the buyer's words: what it is, then its price and day, or why it is not on offer. */
export function optionWords(
  option: TransportOption,
  money: (paise: string) => string,
  day: (date: string) => string,
  locale: Locale,
): { label: string; detail: string } {
  const t = translator(locale, accountTransport);
  const label = wayText(option, locale);
  if (!option.available) {
    const reasons = option.reasons.map((reason) => t('reason', { reason })).join('; ');
    return { label, detail: t('notOffered', { reasons }) };
  }
  const price =
    option.totalPaise === null || option.totalPaise === '0'
      ? t('free')
      : t('price', { total: money(option.totalPaise) });
  const parts = [price, slotText(option, day, locale)].filter(Boolean).join(', ');
  return { label, detail: option.check === 'review' ? `${parts}. ${t('review')}` : `${parts}.` };
}

/** T10: the ways a buyer may pick at checkout: those delivered that are on offer. */
export const choosable = (transport: ConsignmentTransport): TransportOption[] =>
  transport.options.filter((o) => o.mode !== 'pickup');

/** T11: the order's choices, `<token>~<total>` each, as the place-order form sends them. */
export interface TransportPick {
  sellerOrgId: string;
  locationId: string | null;
  mode: 'seller' | 'courier' | 'truck';
  vehicleClass?: Truck;
  totalPaise: string;
}
export function pickToken(
  consignment: { sellerOrgId: string; locationId: string | null },
  transport: ConsignmentTransport,
): string | null {
  const chosen = transport.chosen;
  if (!chosen || chosen.mode === 'pickup') return null;
  const option = transport.options.find(
    (o) => o.mode === chosen.mode && o.vehicleClass === chosen.vehicleClass,
  );
  if (!option?.totalPaise) return null;
  return `${choiceToken(consignment, chosen)}~${option.totalPaise}`;
}

/** T11: the picks a place-order form carries, the well-formed ones only. */
export function transportPicks(values: readonly FormDataEntryValue[]): TransportPick[] {
  const picks: TransportPick[] = [];
  for (const value of values) {
    if (typeof value !== 'string') continue;
    const total = value.slice(value.lastIndexOf('~') + 1);
    const token = value.slice(0, value.lastIndexOf('~'));
    if (!/^(0|[1-9]\d{0,14})$/.test(total) || !TOKEN.test(token)) continue;
    const [sellerOrgId, location, mode, vehicleClass] = token.split('~') as [
      string,
      string,
      TransportPick['mode'],
      Truck | undefined,
    ];
    picks.push({
      sellerOrgId,
      locationId: location === 'city' ? null : location,
      mode,
      ...(vehicleClass ? { vehicleClass } : {}),
      totalPaise: total,
    });
  }
  return picks.slice(0, MAX_CHOICES);
}

/** T15: a placed order's way, its slot, its freight as paid and each ask, in the buyer's words. */
export function orderTransportWords(
  view: OrderTransport,
  money: (paise: string) => string,
  day: (date: string) => string,
  locale: Locale,
): string[] {
  const t = translator(locale, accountTransport);
  return [
    t('orderWay', { way: wayText(view, locale), slot: slotText(view, day, locale) }),
    t('orderMoney', { freight: money(view.freightPaise), gst: money(view.freightGstPaise) }),
    ...view.changes.flatMap((c) => [
      t('changeLine', {
        status: c.status,
        from: wayText({ mode: c.fromMode, vehicleClass: c.fromVehicle }, locale),
        to: wayText({ mode: c.toMode, vehicleClass: c.toVehicle }, locale),
      }),
      ...(c.note ? [t('changeNote', { note: c.note })] : []),
    ]),
  ];
}

/** T14: the seller's ways shown at placement the buyer may ask for now; none when it cannot change. */
export function askable(view: OrderTransport): TransportOption[] {
  if (view.mode !== 'seller' && view.mode !== 'truck') return [];
  if (view.changes.some((c) => c.status === 'asked')) return [];
  return view.options.filter(
    (o) =>
      o.available &&
      (o.mode === 'seller' || o.mode === 'truck') &&
      !(o.mode === view.mode && o.vehicleClass === view.vehicleClass),
  );
}

/** T14: the ask a form sends: a way and the version read; null when the form cannot be sent. */
export function askFrom(form: {
  get(name: string): FormDataEntryValue | null;
}): { mode: 'seller' | 'truck'; vehicleClass?: Truck; version: number } | null {
  const way = String(form.get('way') ?? '');
  const version = String(form.get('version') ?? '');
  if (!/^[1-9]\d{0,8}$/.test(version)) return null;
  if (way === 'seller') return { mode: 'seller', version: Number(version) };
  const [mode, vehicleClass] = way.split('~');
  if (mode !== 'truck' || !TRUCKS.includes(vehicleClass as Truck)) return null;
  return { mode: 'truck', vehicleClass: vehicleClass as Truck, version: Number(version) };
}

/** T14: the value a way takes in the ask's select. */
export const askValue = (way: Way): string =>
  way.mode === 'truck' && way.vehicleClass ? `truck~${way.vehicleClass}` : way.mode;

export const TRANSPORT_NOTICES = ['asked', 'withdrawn', 'invalid'] as const;
export type TransportNotice = (typeof TRANSPORT_NOTICES)[number];
export const transportNotice = (value: string | undefined): TransportNotice | null =>
  (TRANSPORT_NOTICES as readonly string[]).includes(value ?? '')
    ? (value as TransportNotice)
    : null;
