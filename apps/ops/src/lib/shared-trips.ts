// Shared trips as Ops work them (docs/design/shared-transport.md S7, S11 to S14, TD-24;
// ops-order-operations.md, FS-01): a trip's and each stop's state in words, the rule its freight
// was shared by, whether its order may still change, and the re-sequencing form read into
// core-api's body (every stop once, each window after the one before, the version read). core-api
// checks it all again under the trip's lock. Pure: unit-tested.
import type { Tone } from '@brand/ui';
import type { CoreApiPaths } from '@platform/contracts/clients/core-api';

type Ok<P extends keyof CoreApiPaths> = CoreApiPaths[P] extends {
  get: { responses: { 200: { content: { 'application/json': infer T } } } };
}
  ? T
  : never;

export type SharedTrip = Ok<'/admin/shared-trips/{id}'>;
export type TripStop = SharedTrip['stops'][number];
export type TripStatus = SharedTrip['status'];

export const TRIP_ID = /^trp_[0-9A-HJKMNP-TV-Z]{26}$/;
export const TRIPS = '/marketplace/trips';
export const tripHref = (id: string) => `${TRIPS}/${id}`;

export const TRIP_STATUS: Record<TripStatus, { label: string; tone: Tone }> = {
  planned: { label: 'Planned', tone: 'info' },
  under_way: { label: 'Under way', tone: 'warning' },
  done: { label: 'Done', tone: 'success' },
  cancelled: { label: 'Cancelled', tone: 'neutral' },
};

export const isTripStatus = (value: string): value is TripStatus =>
  Object.hasOwn(TRIP_STATUS, value);

export const STOP_STATUS: Record<TripStop['status'], { label: string; tone: Tone }> = {
  awaiting_acceptance: { label: 'Waiting for the supplier to accept', tone: 'warning' },
  booked: { label: 'Booked for the trip', tone: 'info' },
  off_trip: { label: 'Ships on its own', tone: 'warning' },
  collected: { label: 'Collected', tone: 'success' },
  delivered: { label: 'Delivered', tone: 'success' },
  cancelled: { label: 'Cancelled', tone: 'neutral' },
};

/** S9: how the trip's freight was shared. */
export const ALLOCATION: Record<SharedTrip['allocation'], string> = {
  weight: 'By weight',
  volume: 'By volume',
  value: 'By the goods’ value',
  equal: 'Equally',
};

/** The stops in their pickup order. */
export const inOrder = (stops: readonly TripStop[]) => [...stops].sort((a, b) => a.seq - b.seq);

/** S12: the order and windows change only while no stop has left. */
export const mayResequence = (trip: Pick<SharedTrip, 'status' | 'stops'>) =>
  trip.status === 'planned' &&
  !trip.stops.some((s) => s.status === 'collected' || s.status === 'delivered');

const TIME = /^([01]\d|2[0-3]):([0-5]\d)$/;
const minutesOf = (value: string): number | null => {
  const match = TIME.exec(value);
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
};

/** S7: each window before its end, and none before the one ahead of it has ended. */
export function windowsInOrder(windows: readonly { from: string; to: string }[]): boolean {
  let last = -1;
  for (const w of windows) {
    const [from, to] = [minutesOf(w.from), minutesOf(w.to)];
    if (from === null || to === null || from >= to || from < last) return false;
    last = to;
  }
  return true;
}

/** The fields a stop's place and window are typed in. */
export const stopFields = (orderId: string) => ({
  position: `pos-${orderId}`,
  from: `from-${orderId}`,
  to: `to-${orderId}`,
});

type Form = { get(name: string): unknown };
const text = (form: Form, name: string) => String(form.get(name) ?? '').trim();

export interface SequenceBody {
  version: number;
  stops: { orderId: string; windowFrom: string; windowTo: string }[];
}

/**
 * S12: the re-sequencing form: each stop's new place (1 to n, each once) and window, and the
 * version read. Refuses positions that repeat or skip, malformed times and windows out of order.
 */
export function readSequence(
  form: Form,
  stops: readonly Pick<TripStop, 'orderId'>[],
): { ok: true; body: SequenceBody } | { ok: false; error: string } {
  const version = text(form, 'version');
  if (!/^[1-9]\d{0,8}$/.test(version)) return { ok: false, error: 'form' };
  const placed: { position: number; orderId: string; windowFrom: string; windowTo: string }[] = [];
  for (const stop of stops) {
    const f = stopFields(stop.orderId);
    const position = Number(text(form, f.position));
    const windowFrom = text(form, f.from);
    const windowTo = text(form, f.to);
    if (!Number.isInteger(position) || position < 1 || position > stops.length) {
      return { ok: false, error: 'SEQUENCE_INVALID' };
    }
    if (!TIME.test(windowFrom) || !TIME.test(windowTo)) {
      return { ok: false, error: 'SEQUENCE_INVALID' };
    }
    placed.push({ position, orderId: stop.orderId, windowFrom, windowTo });
  }
  if (new Set(placed.map((p) => p.position)).size !== placed.length) {
    return { ok: false, error: 'SEQUENCE_INVALID' };
  }
  const ordered = placed.sort((a, b) => a.position - b.position);
  if (!windowsInOrder(ordered.map((p) => ({ from: p.windowFrom, to: p.windowTo })))) {
    return { ok: false, error: 'SEQUENCE_INVALID' };
  }
  return {
    ok: true,
    body: {
      version: Number(version),
      stops: ordered.map(({ orderId, windowFrom, windowTo }) => ({
        orderId,
        windowFrom,
        windowTo,
      })),
    },
  };
}

/** "2 of 3 stops booked". */
export function stopsWords(stops: readonly Pick<TripStop, 'status'>[]): string {
  const booked = stops.filter((s) => s.status === 'booked').length;
  return `${booked} of ${stops.length} stops booked`;
}

/** Weight in kilograms, to one place. */
export const kilograms = (grams: number) =>
  `${(grams / 1000).toLocaleString('en-IN', { maximumFractionDigits: 1 })} kg`;
