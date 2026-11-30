// A buyer's store pickup and proof of handover (docs/design/handover.md P1–P6, H1–H6; plan
// TD-19): the booking form's reader (the slot, who collects, and only the last four characters of
// their document), a dispute's reader, a handover in the buyer's words, and the page's notices.
// core-api decides; these only read a form and choose which catalogue message to show.
import type { CoreApiPaths } from '@platform/contracts/clients/core-api';
import { translator, type Locale } from '../../i18n/catalogue';
import { accountFulfilment } from '../../i18n/messages/account-fulfilment';

type Ok<P extends keyof CoreApiPaths, M extends 'get'> = CoreApiPaths[P][M] extends {
  responses: { 200: { content: { 'application/json': infer T } } };
}
  ? T
  : never;

export type BookingView = NonNullable<
  Ok<'/v1/checkouts/{id}/orders/{orderId}/pickup-booking', 'get'>['booking']
>;
export type HandoverView = Ok<
  '/v1/checkouts/{id}/orders/{orderId}/handovers',
  'get'
>['handovers'][number];

export const HANDOVER_ID = /^hov_[0-9A-HJKMNP-TV-Z]{26}$/;
export const ID_KINDS = [
  'aadhaar',
  'driving_licence',
  'voter_id',
  'pan',
  'passport',
  'employee_id',
  'other',
] as const;
export const VEHICLE_KINDS = [
  'two_wheeler',
  'three_wheeler',
  'mini_truck',
  'pickup_truck',
  'truck',
] as const;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

export interface BookingForm {
  slotDate: string;
  slotFrom: string;
  slotTo: string;
  collector: 'self' | 'other';
  collectorName?: string;
  collectorPhone?: string;
  idKind?: (typeof ID_KINDS)[number];
  idLast4?: string;
  vehicleClass?: (typeof VEHICLE_KINDS)[number];
  vehicleNumber?: string;
  version?: number;
}

const text = (value: unknown) => String(value ?? '').trim();
const oneOf = <T extends string>(values: readonly T[], value: string): T | undefined =>
  values.find((v) => v === value);

/**
 * P1, P2: the booking as core-api takes it, or null when the form cannot be sent. A document is
 * only its kind and last four letters or digits: anything longer is refused here.
 */
export function bookingFrom(form: {
  get(name: string): FormDataEntryValue | null;
}): BookingForm | null {
  const slotDate = text(form.get('slotDate'));
  const slotFrom = text(form.get('slotFrom'));
  const slotTo = text(form.get('slotTo'));
  const collector = oneOf(['self', 'other'] as const, text(form.get('collector')));
  if (!DATE.test(slotDate) || !TIME.test(slotFrom) || !TIME.test(slotTo) || !collector) return null;
  if (slotFrom >= slotTo) return null;
  const name = text(form.get('collectorName'));
  const phone = text(form.get('collectorPhone')).replace(/[\s-]/g, '');
  const idKind = oneOf(ID_KINDS, text(form.get('idKind')));
  const last4 = text(form.get('idLast4')).replace(/[\s-]/g, '').toUpperCase();
  if (last4 !== '' && !/^[A-Z0-9]{4}$/.test(last4)) return null;
  if ((idKind === undefined) !== (last4 === '')) return null;
  if (collector === 'other' && (name.length < 2 || name.length > 120)) return null;
  const vehicleClass = oneOf(VEHICLE_KINDS, text(form.get('vehicleClass')));
  const vehicleNumber = text(form.get('vehicleNumber')).toUpperCase().replace(/[\s-]/g, '');
  const version = Number(text(form.get('version')));
  return {
    slotDate,
    slotFrom,
    slotTo,
    collector,
    ...(collector === 'other' ? { collectorName: name } : {}),
    ...(collector === 'other' && phone ? { collectorPhone: phone } : {}),
    ...(idKind ? { idKind, idLast4: last4 } : {}),
    ...(vehicleClass ? { vehicleClass } : {}),
    ...(vehicleNumber ? { vehicleNumber } : {}),
    ...(Number.isInteger(version) && version > 0 ? { version } : {}),
  };
}

/** H6: the buyer's words on what is wrong, or null. */
export function disputeFrom(value: unknown): string | null {
  const reason = text(value);
  return reason.length >= 10 && reason.length <= 1000 ? reason : null;
}

/** H5: one handover in the buyer's words. */
export function handoverText(
  h: Pick<HandoverView, 'kind' | 'dispatchId' | 'method' | 'receivedBy' | 'collectorId'>,
  when: string,
  locale: Locale,
): string {
  const t = translator(locale, accountFulfilment);
  const what = h.kind === 'pickup' ? 'pickup' : h.dispatchId ? 'part' : 'delivery';
  const line = t('handoverLine', { what, when, who: h.receivedBy, how: h.method });
  return h.collectorId ? `${line} ${t('handoverId', { last4: h.collectorId.last4 })}` : line;
}

/** The page's notices and errors about pickup and handovers, by the code in its address. */
export const HANDOVER_NOTICES = [
  'booked',
  'unbooked',
  'disputed',
  'changed',
  'used',
  'invalid',
  'closed',
  'failed',
] as const;
export type HandoverNotice = (typeof HANDOVER_NOTICES)[number];
export const handoverNotice = (value: string | undefined): HandoverNotice | null =>
  oneOf(HANDOVER_NOTICES, value ?? '') ?? null;
export const isHandoverSuccess = (notice: HandoverNotice) =>
  notice === 'booked' || notice === 'unbooked' || notice === 'disputed';

/** The notice for a code core-api answered with. */
export function handoverErrorNotice(code: string | undefined): HandoverNotice {
  switch (code) {
    case 'BOOKING_CHANGED':
      return 'changed';
    case 'BOOKING_CHANGES_USED':
      return 'used';
    case 'BOOKING_INVALID':
    case 'ID_INVALID':
    case 'VALIDATION_FAILED':
      return 'invalid';
    case 'DISPUTE_WINDOW_CLOSED':
      return 'closed';
    default:
      return 'failed';
  }
}
