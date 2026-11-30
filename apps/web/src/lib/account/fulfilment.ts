// A buyer's side of fulfilment (docs/design/supplier-fulfilment.md F1, F2, F6, F7; plan
// TD-09): the site details form's reader, the words for a consignment's freight once explained,
// and an order's troubles and extra charges. core-api decides; these only read a form and choose
// which catalogue message to show.
import type { CoreApiPaths } from '@platform/contracts/clients/core-api';
import { translator, type Locale } from '../../i18n/catalogue';
import { accountFulfilment } from '../../i18n/messages/account-fulfilment';

type Ok<P extends keyof CoreApiPaths, M extends 'get'> = CoreApiPaths[P][M] extends {
  responses: { 200: { content: { 'application/json': infer T } } };
}
  ? T
  : never;

export type SiteFactsView = NonNullable<Ok<'/v1/addresses/{addressId}/site-facts', 'get'>['facts']>;
export type OrderFulfilmentView = Ok<'/v1/checkouts/{id}/orders/{orderId}/fulfilment', 'get'>;
export type FreightView = OrderFulfilmentView['freight'];
export type ExtraView = OrderFulfilmentView['extras'][number];

export const ADDRESS_ID = /^adr_[0-9A-HJKMNP-TV-Z]{26}$/;

/** A business's site's details page, for the business in the link (FS-01). */
export const orgSiteFactsHref = (orgId: string, addressId: string) =>
  `/account/purchases/sites/${addressId}?${new URLSearchParams({ for: orgId }).toString()}`;

/** A refused save as the page's `error` code. */
export const siteFactsError = (code: string): 'changed' | 'invalid' | 'failed' =>
  code === 'SITE_FACTS_CHANGED' ? 'changed' : code === 'SITE_FACTS_INVALID' ? 'invalid' : 'failed';
export const EXTRA_ID = /^oxc_[0-9A-HJKMNP-TV-Z]{26}$/;

const UNLOADING_BY = ['buyer', 'supplier'] as const;
const LIFTS = ['none', 'passenger', 'goods'] as const;
const VEHICLES = ['two_wheeler', 'three_wheeler', 'mini_truck', 'pickup_truck', 'truck'] as const;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

export interface SiteFactsForm {
  unloadingBy: (typeof UNLOADING_BY)[number];
  floor: number;
  lift: (typeof LIFTS)[number];
  largestVehicle: (typeof VEHICLES)[number];
  hoursFrom: string | null;
  hoursTo: string | null;
  instructions: string | null;
  version: number;
}

const text = (value: unknown) => String(value ?? '').trim();
const oneOf = <T extends string>(values: readonly T[], value: string): T | null =>
  (values as readonly string[]).includes(value) ? (value as T) : null;

/** The site details form as core-api takes it; null when something on it cannot be. */
export function siteFactsFrom(form: { get(name: string): unknown }): SiteFactsForm | null {
  const unloadingBy = oneOf(UNLOADING_BY, text(form.get('unloadingBy')));
  const lift = oneOf(LIFTS, text(form.get('lift')));
  const largestVehicle = oneOf(VEHICLES, text(form.get('largestVehicle')));
  const floor = text(form.get('floor'));
  const version = text(form.get('version'));
  const hoursFrom = text(form.get('hoursFrom')) || null;
  const hoursTo = text(form.get('hoursTo')) || null;
  const instructions = text(form.get('instructions')) || null;
  if (!unloadingBy || !lift || !largestVehicle) return null;
  if (!/^-?\d{1,3}$/.test(floor) || !/^\d{1,9}$/.test(version)) return null;
  if ((hoursFrom === null) !== (hoursTo === null)) return null;
  if (hoursFrom !== null && hoursTo !== null) {
    if (!TIME.test(hoursFrom) || !TIME.test(hoursTo) || hoursFrom >= hoursTo) return null;
  }
  if (instructions !== null && instructions.length > 500) return null;
  return {
    unloadingBy,
    floor: Number(floor),
    lift,
    largestVehicle,
    hoursFrom,
    hoursTo,
    instructions,
    version: Number(version),
  };
}

/**
 * What a consignment's freight says of unloading, and of a vehicle too large for the site; null
 * when there is nothing to add (a pickup, or no explanation).
 */
export function freightNote(
  freight:
    | (Pick<FreightView, 'unloading' | 'unloadingPaise' | 'vehicleFits'> & {
        vehicle?: FreightView['vehicle'] | undefined;
      })
    | null
    | undefined,
  money: (paise: string) => string,
  locale: Locale,
): string | null {
  if (!freight) return null;
  const t = translator(locale, accountFulfilment);
  // handover.md V7 (TD-19): what the vehicle check asks, in the buyer's words.
  const check = freight.vehicle ?? null;
  const reasons = check?.reasons.map((reason) => t('vehicleReason', { reason })).join('; ') ?? '';
  const vehicle =
    check?.status === 'unsuitable'
      ? t('vehicleUnsuitable', { reasons })
      : check?.status === 'review'
        ? t('vehicleReview', { reasons })
        : null;
  if (freight.unloading === 'collected') return vehicle;
  const unloading = {
    included: t('unloadingIncluded', { amount: money(freight.unloadingPaise) }),
    buyer: t('unloadingByBuyer'),
    not_stated: t('unloadingNotStated'),
    not_offered: t('unloadingNotOffered'),
    with_seller: t('unloadingWithSeller'),
  }[freight.unloading];
  if (vehicle) return `${unloading} ${vehicle}`;
  return freight.vehicleFits === false ? `${unloading} ${t('vehicleTooLarge')}` : unloading;
}

/** An extra charge's kind in the buyer's language. */
export function extraKindText(kind: ExtraView['kind'], locale: Locale): string {
  const t = translator(locale, accountFulfilment);
  return {
    unloading: t('kindUnloading'),
    waiting: t('kindWaiting'),
    redelivery: t('kindRedelivery'),
    access: t('kindAccess'),
    other: t('kindOther'),
  }[kind];
}

/** Where an extra charge stands; a withdrawn one is never shown to the buyer. */
export function extraStatusText(status: ExtraView['status'], locale: Locale): string {
  const t = translator(locale, accountFulfilment);
  return status === 'approved'
    ? t('statusApproved')
    : status === 'declined'
      ? t('statusDeclined')
      : t('statusProposed');
}

/** A trouble the buyer was told of, in a line. */
export function troubleText(
  kind: OrderFulfilmentView['troubles'][number]['kind'],
  locale: Locale,
): string | null {
  const t = translator(locale, accountFulfilment);
  return kind === 'supplier_delay'
    ? t('troubleDelay')
    : kind === 'delivery_failed'
      ? t('troubleFailed')
      : kind === 'recipient_unavailable'
        ? t('troubleUnavailable')
        : null;
}

/** Whether an order has anything to show under delivery updates. */
export const hasFulfilmentNews = (f: OrderFulfilmentView) =>
  f.expectedDate !== null || f.troubles.length > 0 || f.extras.length > 0;

/** The page's own notices and errors, by the code in its address. */
export const FULFILMENT_NOTICES = ['approved', 'declined', 'decided', 'failed'] as const;
export type FulfilmentNotice = (typeof FULFILMENT_NOTICES)[number];
export const fulfilmentNotice = (value: string | undefined): FulfilmentNotice | null =>
  oneOf(FULFILMENT_NOTICES, value ?? '');
