// Vehicles, store pickup and proof of handover in Seller Hub (docs/design/handover.md; plan
// TD-19): a vehicle check in the seller's words, the buyer's pickup booking, each recorded
// handover, and the forms' readers (the vehicle sent, the collector at the counter and the last
// four characters of their document, the receiver and a signature, a pickup that did not happen).
// core-api decides; these only decide what to show and refuse a form before it is sent.
import type { CoreApiPaths } from '@platform/contracts/clients/core-api';
import { day, moment } from './format';

type Json<P extends keyof CoreApiPaths, M extends 'get' | 'post'> = CoreApiPaths[P][M] extends {
  responses: { 200: { content: { 'application/json': infer T } } };
}
  ? T
  : never;

export type VehicleCheck = Json<
  '/v1/orgs/{orgId}/seller-orders/{id}/vehicle-check',
  'post'
>['check'];
export type Booking = NonNullable<
  Json<'/v1/orgs/{orgId}/seller-orders/{id}/pickup-booking', 'get'>['booking']
>;
export type Handover = Json<
  '/v1/orgs/{orgId}/seller-orders/{id}/handovers',
  'get'
>['handovers'][number];
export type VehicleClass = NonNullable<VehicleCheck['needed']>;
type Reason = VehicleCheck['reasons'][number];
type Read<T> = { ok: true; value: T } | { ok: false; error: string };

export const VEHICLE_OPTIONS: readonly { value: VehicleClass; label: string }[] = [
  { value: 'two_wheeler', label: 'A two-wheeler' },
  { value: 'three_wheeler', label: 'A three-wheeler' },
  { value: 'mini_truck', label: 'A mini truck' },
  { value: 'pickup_truck', label: 'A pickup truck' },
  { value: 'truck', label: 'A truck' },
];
const vehicleWords = (v: VehicleClass | null) =>
  v ? (VEHICLE_OPTIONS.find((o) => o.value === v)?.label.toLowerCase() ?? v) : 'unknown';

export const REASON_TEXT: Record<Reason, string> = {
  load_unknown: 'some goods have no packed size or weight',
  site_not_stated: 'the site has not said which vehicle reaches it',
  heavy_piece: 'a piece is too heavy to unload by hand',
  long_piece_stairs: 'a long piece goes up stairs without a goods lift',
  no_vehicle_carries: 'no one vehicle carries it all: send it in parts',
  site_too_small: 'it needs a larger vehicle than reaches the site',
  vehicle_too_small: 'the vehicle is too small for the load',
  vehicle_too_large_for_site: 'the vehicle is larger than reaches the site',
};

/** One line on a vehicle check: what it needs, and what to look at. */
export function vehicleCheckLine(check: VehicleCheck): {
  tone: 'done' | 'you' | 'problem';
  text: string;
} {
  const needs = check.needed ? `Needs ${vehicleWords(check.needed)}` : 'No vehicle size worked out';
  const load = check.load
    ? ` (${Math.round(check.load.weightGrams / 1000)} kg, ${check.load.volumeLitres} litres, longest ${check.load.longestMm} mm)`
    : '';
  const site = check.siteLargest ? `; the site takes up to ${vehicleWords(check.siteLargest)}` : '';
  const why = check.reasons.map((r) => REASON_TEXT[r]).join('; ');
  if (check.status === 'fits') return { tone: 'done', text: `${needs}${load}${site}.` };
  return {
    tone: check.status === 'unsuitable' ? 'problem' : 'you',
    text: `${needs}${load}${site}. ${check.status === 'unsuitable' ? 'Will not fit' : 'Check before it leaves'}: ${why}.`,
  };
}

/** The vehicle sent and whether the seller looked at what the check asks (V8). */
export function vehicleFrom(
  vehicleClass: unknown,
  confirmed: unknown,
): { vehicleClass?: VehicleClass; vehicleConfirmed?: true } {
  const value = String(vehicleClass ?? '');
  const known = VEHICLE_OPTIONS.find((o) => o.value === value)?.value;
  return {
    ...(known ? { vehicleClass: known } : {}),
    ...(confirmed === 'on' || confirmed === 'true' ? { vehicleConfirmed: true as const } : {}),
  };
}

export const ID_OPTIONS = [
  { value: 'aadhaar', label: 'Aadhaar' },
  { value: 'driving_licence', label: 'Driving licence' },
  { value: 'voter_id', label: 'Voter ID' },
  { value: 'pan', label: 'PAN card' },
  { value: 'passport', label: 'Passport' },
  { value: 'employee_id', label: 'Employee ID' },
  { value: 'other', label: 'Another photo ID' },
] as const;
type IdKind = (typeof ID_OPTIONS)[number]['value'];

/**
 * P3, P4: who collects at the counter and the document they show: its kind and its last four
 * letters or digits only (a whole number is refused here, so it is never sent).
 */
export function collectorFrom(
  name: unknown,
  idKind: unknown,
  idLast4: unknown,
): Read<{ name: string; idKind?: IdKind; idLast4?: string } | undefined> {
  const who = String(name ?? '').trim();
  const kind = String(idKind ?? '');
  const last4 = String(idLast4 ?? '')
    .replace(/[\s-]/g, '')
    .toUpperCase();
  if (who === '' && kind === '' && last4 === '') return { ok: true, value: undefined };
  if (who.length < 2 || who.length > 120) return { ok: false, error: 'collector' };
  if ((kind === '') !== (last4 === '')) return { ok: false, error: 'collector_id' };
  if (kind === '') return { ok: true, value: { name: who } };
  const known = ID_OPTIONS.find((o) => o.value === kind)?.value;
  if (!known || !/^[A-Z0-9]{4}$/.test(last4)) return { ok: false, error: 'collector_id' };
  return { ok: true, value: { name: who, idKind: known, idLast4: last4 } };
}

const RECEIVER_ROLES = ['buyer', 'site_staff', 'collector', 'other'] as const;
export const RECEIVER_OPTIONS: readonly {
  value: (typeof RECEIVER_ROLES)[number];
  label: string;
}[] = [
  { value: 'site_staff', label: 'Site staff' },
  { value: 'buyer', label: 'The buyer' },
  { value: 'other', label: 'Someone else' },
];
const MEDIA_ID = /^med_[0-9A-HJKMNP-TV-Z]{26}$/;

/** H3: who received at the site, and the receiver's signature when one was uploaded. */
export function deliveryExtrasFrom(
  role: unknown,
  signatureIds: readonly unknown[],
): { receiverRole?: (typeof RECEIVER_ROLES)[number]; signatureMediaId?: string } {
  const r = RECEIVER_ROLES.find((v) => v === String(role ?? ''));
  const signature = signatureIds.find(
    (v): v is string => typeof v === 'string' && MEDIA_ID.test(v),
  );
  return {
    ...(r ? { receiverRole: r } : {}),
    ...(signature ? { signatureMediaId: signature } : {}),
  };
}

const FAILURES = ['collector_absent', 'not_authorized', 'code_failed'] as const;
export const FAILURE_OPTIONS: readonly { value: (typeof FAILURES)[number]; label: string }[] = [
  { value: 'collector_absent', label: 'Nobody came to collect' },
  { value: 'not_authorized', label: 'The person was not the one the buyer named' },
  { value: 'code_failed', label: 'The code could not be checked' },
];

/** P5: a pickup that did not happen, and what happened. */
export function pickupFailedFrom(
  outcome: unknown,
  note: unknown,
): Read<{ outcome: (typeof FAILURES)[number]; note: string }> {
  const o = FAILURES.find((v) => v === String(outcome ?? ''));
  const what = String(note ?? '').trim();
  if (!o || what.length < 3 || what.length > 500) return { ok: false, error: 'pickup_failed' };
  return { ok: true, value: { outcome: o, note: what } };
}

/** P1: the buyer's booking as facts for the counter. */
export function bookingFacts(b: Booking): { key: string; label: string; value: string }[] {
  const id = b.collectorId
    ? `${ID_OPTIONS.find((o) => o.value === b.collectorId!.kind)?.label ?? b.collectorId.kind} ending ${b.collectorId.last4}`
    : null;
  return [
    { key: 'slot', label: 'Slot', value: `${day(b.slotDate)}, ${b.slotFrom} to ${b.slotTo}` },
    {
      key: 'who',
      label: 'Collects',
      value:
        b.collector === 'self'
          ? 'The buyer'
          : `${b.collectorName ?? ''}${b.collectorPhone ? ` (${b.collectorPhone})` : ''}`,
    },
    ...(id ? [{ key: 'id', label: 'Shows', value: id }] : []),
    ...(b.vehicleNumber || b.vehicleClass
      ? [
          {
            key: 'vehicle',
            label: 'Vehicle',
            value: [b.vehicleClass ? vehicleWords(b.vehicleClass) : null, b.vehicleNumber]
              .filter(Boolean)
              .join(', '),
          },
        ]
      : []),
    ...(b.cancelledAt
      ? [{ key: 'cancelled', label: 'Cancelled', value: moment(b.cancelledAt) }]
      : []),
  ];
}

const METHOD_TEXT: Record<Handover['method'], string> = {
  code: 'by code',
  signature: 'signed',
  photo: 'with photos',
};

/** H5: one handover in a line: what, when, to whom, how proved, and a dispute. */
export function handoverLine(h: Handover): string {
  const what =
    h.kind === 'pickup'
      ? 'Collected at the counter'
      : h.dispatchId
        ? 'A part delivered'
        : 'Delivered';
  const by = h.handedByType === 'carrier' ? ' by the carrier' : '';
  const id = h.collectorId ? `, who showed a document ending ${h.collectorId.last4}` : '';
  const photos =
    h.photoIds.length > 0
      ? `, ${h.photoIds.length} photo${h.photoIds.length === 1 ? '' : 's'}`
      : '';
  const disputed = h.dispute
    ? ` The buyer disputes it (${moment(h.dispute.disputedAt)}); our team is looking into it.`
    : '';
  return `${what}${by} ${moment(h.at)} to ${h.receivedBy}${id}, ${METHOD_TEXT[h.method]}${photos}.${disputed}`;
}
