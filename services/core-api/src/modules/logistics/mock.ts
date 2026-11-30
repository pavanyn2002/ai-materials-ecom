// The mock carrier (docs/design/logistics.md §6) for local runs, CI and staging; config.ts refuses
// it in production. Deterministic and stateless over its inputs, so its answers survive a restart:
// a booking's ref carries its pickup day and transit days, and `track` replays a fixed day from
// them, so a local stack moves its shipments through the poll on its own.
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { AppError, type Clock } from '@platform/kernel';
import { z } from 'zod';
import {
  LogisticsUnavailableError,
  type Headers,
  type LogisticsProvider,
  type ProofOfDelivery,
  type TrackingEvent,
} from './provider';
import { CARRIER_STATUSES, chargeableGrams, type CarrierStatus } from './rules';

export const MOCK_SIGNATURE_HEADER = 'x-mock-signature';
export const MOCK_TIMESTAMP_HEADER = 'x-mock-timestamp';
const REPLAY_WINDOW_MS = 5 * 60_000;
const IST_MS = 330 * 60_000;
const DAY_MS = 86_400_000;

/** The carrier's proof photo: two parcels at a door (a 200 × 150 PNG drawn for the mock). */
const PROOF_PNG = Buffer.from(
  [
    'iVBORw0KGgoAAAANSUhEUgAAAMgAAACWBAMAAABp8toqAAAAKlBMVEX6+vbo4tbm3MTWtGDWqnSyqqDMoGzElmK4jFqW',
    'joSqgFKgeEyGZkp6XELyW57iAAABdUlEQVR42u3YvW3CQBjG8ceQD4kqbICYIBILpMgANCRVJFep02UFsgKV61QMQJEB',
    'MoOVDdJEFBhFaSjwneGO3PkE4n8N8gf8/D6vdTaX9dX+6AgE5KSRi4Dvfu4//HNHT7i7Qsb3rgPZDT0BAQEBAQEBAQEB',
    'AQEBATnHxYI+PQkfDwmQpXKfxo9qW6WkzmBrx9PLXiTX0qOSbm3rV5K2jasoPbmtbX2Zp+WO3yzUcyOOsJ5dF95T4UTC',
    'w3p3xxUYlldPYne9EYlfiI2Edt0HaSEsG2khLHtasdPqjnj8goCAgICAgICAHMGyx9vm83rnn9xJ7TxJj4PolVw6dxiV',
    'TGW9YrvG+sM0xutFw3nTkEpMQ2NXT4xLGHoU0hBWYyUBPWkIK/6i2sZYSPd+Yf0HGR4SLdMKE6QxXokLBAQE5FiRKgFS',
    'zRMg8wRxVYrxZCzt9e7ywPfx076FiwTILEElqxRxFQmQWYLGr5xnZBOmehAQEJDG8Qe8rTe2FsyHigAAAABJRU5ErkJg',
    'gg==',
  ].join(''),
  'base64',
);

type Operation = Exclude<keyof LogisticsProvider, 'name' | 'verifyWebhook' | 'parseWebhook'>;

/**
 * One zone of a rate card: how many leading digits two PIN codes share, the transit days, and the
 * price: a minimum charge plus a price per 500 g of chargeable weight.
 */
export interface MockZone {
  digits: number;
  transitDays: number;
  basePaise: bigint;
  slabPaise: bigint;
}

/**
 * The stack's rate card, a goods carrier's: a minimum charge and about ₹1.50 a kilo within the
 * city, so a few boxes of tiles cost a few hundred rupees to deliver, as a buyer would expect.
 */
export const MOCK_FREIGHT_ZONES: readonly MockZone[] = [
  { digits: 3, transitDays: 1, basePaise: 9_900n, slabPaise: 75n },
  { digits: 2, transitDays: 2, basePaise: 19_900n, slabPaise: 150n },
  { digits: 1, transitDays: 3, basePaise: 29_900n, slabPaise: 250n },
  { digits: 0, transitDays: 5, basePaise: 49_900n, slabPaise: 400n },
];

/** A parcel courier's card (₹20 a 500 g within the city), whose round sums the API tests check. */
export const MOCK_PARCEL_ZONES: readonly MockZone[] = [
  { digits: 3, transitDays: 1, basePaise: 4_000n, slabPaise: 2_000n },
  { digits: 2, transitDays: 2, basePaise: 6_000n, slabPaise: 3_000n },
  { digits: 1, transitDays: 3, basePaise: 8_000n, slabPaise: 4_000n },
  { digits: 0, transitDays: 5, basePaise: 10_000n, slabPaise: 5_000n },
];

/** The zone of two PIN codes on a card (ordered from most digits shared to none). */
const zoneOf = (zones: readonly MockZone[], from: string, to: string) =>
  zones.find((zone) => from.slice(0, zone.digits) === to.slice(0, zone.digits)) ?? zones.at(-1)!;
const served = (pincode: string) => !pincode.endsWith('99');

const WebhookBody = z.object({
  events: z
    .array(
      z.object({
        eventId: z.string().min(1).max(200),
        providerRef: z.string().min(1).max(200),
        status: z.enum(CARRIER_STATUSES),
        at: z.iso.datetime(),
        location: z.string().max(200).nullable().default(null),
        note: z.string().max(500).nullable().default(null),
      }),
    )
    .max(100),
});

/** The IST wall-clock time `hh:mm` on a date, as an instant. */
const istAt = (date: string, hours: number, minutes = 0) =>
  new Date(new Date(`${date}T00:00:00.000Z`).getTime() + (hours * 60 + minutes) * 60_000 - IST_MS);
const addDays = (date: string, days: number) =>
  new Date(new Date(`${date}T00:00:00.000Z`).getTime() + days * DAY_MS).toISOString().slice(0, 10);
const istDay = (at: Date) => new Date(at.getTime() + IST_MS).toISOString().slice(0, 10);
const digest = (text: string) => createHash('sha256').update(text).digest('hex');
const digits = (text: string, length: number) =>
  (BigInt(`0x${digest(text).slice(0, 15)}`) % 10n ** BigInt(length))
    .toString()
    .padStart(length, '0');

/**
 * pickup-otp.md §6: the mock carrier's pickup code for a booking and issue, six digits of an HMAC
 * under its webhook secret, so tests and the local stack's helpers can work it out as the driver
 * would read it.
 */
export function mockPickupCode(secret: string, providerRef: string, issue: number): string {
  const mac = createHmac('sha256', secret).update(`pickup:${providerRef}:${issue}`).digest('hex');
  return (BigInt(`0x${mac.slice(0, 15)}`) % 1_000_000n).toString().padStart(6, '0');
}

export interface MockBooking {
  shipmentId: string;
  pickupDate: string;
  transitDays: number;
  ewayBillNumber: string | null;
  invoiceNumber: string | null;
  vehicleClass: string | null;
}

export type MockLogistics = ReturnType<typeof mockLogistics>;

export function mockLogistics(options: {
  secret: string;
  clock: Clock;
  /** The rate card; the goods carrier's by default. */
  zones?: readonly MockZone[];
}) {
  if (options.secret.length < 16) {
    throw new Error('The mock carrier needs a webhook secret of at least 16 characters.');
  }
  const zones = options.zones ?? MOCK_FREIGHT_ZONES;
  const failures = new Map<Operation, number>();
  const sign = (timestamp: string, body: string) =>
    createHmac('sha256', options.secret).update(`${timestamp}.${body}`).digest('hex');

  const refusals = new Map<Operation, number>();

  function maybeFail(operation: Operation) {
    if (mock.down) throw new LogisticsUnavailableError(operation);
    const left = failures.get(operation) ?? 0;
    if (left > 0) {
      failures.set(operation, left - 1);
      throw new LogisticsUnavailableError(operation);
    }
    const refused = refusals.get(operation) ?? 0;
    if (refused > 0) {
      refusals.set(operation, refused - 1);
      throw new AppError('PROVIDER_REJECTED', 502, `The carrier refused ${operation}.`);
    }
  }

  /** `mock_<shipment>_<yyyymmdd>_<transit days>` back to its parts. */
  function parseRef(ref: string) {
    const parts = ref.split('_');
    const transitDays = Number(parts.at(-1));
    const compact = parts.at(-2) ?? '';
    if (parts[0] !== 'mock' || !Number.isInteger(transitDays) || !/^\d{8}$/.test(compact)) {
      return undefined;
    }
    const pickupDate = `${compact.slice(0, 4)}-${compact.slice(4, 6)}-${compact.slice(6)}`;
    return { pickupDate, transitDays };
  }

  const mock = {
    name: 'mock',
    down: false,
    /** Q7: what the next proof of delivery carries. */
    proofMethod: 'photo' as 'photo' | 'otp',
    /** Every booking made, by ref, so tests can see what reached the carrier. */
    bookings: new Map<string, MockBooking>(),
    cancelled: new Set<string>(),
    /** The latest pickup code issue per booking, as the driver's app holds it. */
    pickupIssues: new Map<string, { issue: number; expiresAt: Date }>(),

    /** The next `times` calls to `operation` fail as if the carrier were down. */
    failNext(operation: Operation, times = 1) {
      failures.set(operation, times);
    },

    /** The next `times` calls to `operation` are refused, as a carrier refuses a bad request. */
    refuseNext(operation: Operation, times = 1) {
      refusals.set(operation, times);
    },

    reset() {
      mock.down = false;
      mock.proofMethod = 'photo';
      mock.bookings.clear();
      mock.cancelled.clear();
      mock.pickupIssues.clear();
      failures.clear();
      refusals.clear();
    },

    async serviceability(pickupPincode: string, deliveryPincode: string) {
      maybeFail('serviceability');
      if (!served(pickupPincode) || !served(deliveryPincode)) {
        return { serviceable: false, transitDays: null };
      }
      return {
        serviceable: true,
        transitDays: zoneOf(zones, pickupPincode, deliveryPincode).transitDays,
      };
    },

    async rate(input: Parameters<LogisticsProvider['rate']>[0]) {
      maybeFail('rate');
      if (!served(input.pickupPincode) || !served(input.deliveryPincode)) {
        throw new AppError('NOT_SERVICEABLE', 422, 'The carrier does not serve these PIN codes.');
      }
      const zone = zoneOf(zones, input.pickupPincode, input.deliveryPincode);
      const grams = chargeableGrams(input.parcels);
      return {
        ratePaise: zone.basePaise + BigInt(grams / 500) * zone.slabPaise,
        chargeableWeightGrams: grams,
        transitDays: zone.transitDays,
      };
    },

    async book(input: Parameters<LogisticsProvider['book']>[0]) {
      maybeFail('book');
      const providerRef = `mock_${input.shipmentId}_${input.pickupDate.replace(/-/g, '')}_${input.transitDays}`;
      mock.bookings.set(providerRef, {
        shipmentId: input.shipmentId,
        pickupDate: input.pickupDate,
        transitDays: input.transitDays,
        ewayBillNumber: input.ewayBillNumber,
        invoiceNumber: input.invoiceNumber,
        vehicleClass: input.vehicleClass,
      });
      return { providerRef, awb: `MK${digits(input.shipmentId, 10)}` };
    },

    issuesPickupCodes: true,

    async issuePickupCode(input: Parameters<LogisticsProvider['issuePickupCode']>[0]) {
      maybeFail('issuePickupCode');
      mock.pickupIssues.set(input.providerRef, { issue: input.issue, expiresAt: input.expiresAt });
      return { code: mockPickupCode(options.secret, input.providerRef, input.issue) };
    },

    /** The code the driver holds now for a booking (its latest issue); for tests. */
    driverCode(providerRef: string, issue = mock.pickupIssues.get(providerRef)?.issue ?? 1) {
      return mockPickupCode(options.secret, providerRef, issue);
    },

    async cancel(providerRef: string) {
      maybeFail('cancel');
      mock.cancelled.add(providerRef);
    },

    /** 11:00 and 18:00 IST on the pickup day; 09:00 and 14:00 IST on the arrival day. */
    async track(providerRef: string): Promise<TrackingEvent[]> {
      maybeFail('track');
      const parsed = parseRef(providerRef);
      if (!parsed || mock.cancelled.has(providerRef)) return [];
      const arrival = addDays(parsed.pickupDate, parsed.transitDays);
      const day: [CarrierStatus, Date, string][] = [
        ['picked_up', istAt(parsed.pickupDate, 11), 'Pickup point'],
        ['in_transit', istAt(parsed.pickupDate, 18), 'Origin hub'],
        ['out_for_delivery', istAt(arrival, 9), 'Delivery hub'],
        ['delivered', istAt(arrival, 14), 'Site'],
      ];
      const now = options.clock.now().getTime();
      return day
        .filter(([, at]) => at.getTime() <= now)
        .map(([status, at, location]) => ({
          eventId: `${providerRef}:${status}`,
          providerRef,
          status,
          at,
          location,
          note: null,
        }));
    },

    async proofOfDelivery(_providerRef: string): Promise<ProofOfDelivery> {
      maybeFail('proofOfDelivery');
      const photo = mock.proofMethod === 'photo';
      return {
        method: mock.proofMethod,
        receivedBy: 'R. Kumar (site supervisor)',
        otpVerified: true,
        photos: photo ? [{ contentType: 'image/png', bytes: new Uint8Array(PROOF_PNG) }] : [],
      };
    },

    /** A day of validity per transit day plus one, to midnight IST (Rule 138(10), roughly). */
    async generateEwayBill(input: Parameters<LogisticsProvider['generateEwayBill']>[0]) {
      maybeFail('generateEwayBill');
      const afterLastDay = addDays(istDay(options.clock.now()), input.transitDays + 2);
      return {
        ewayBillNumber: digits(`${input.shipmentId}:${input.invoice.number}`, 12),
        validUntil: new Date(istAt(afterLastDay, 0).getTime() - 1000),
      };
    },

    verifyWebhook(rawBody: string, headers: Headers, now: Date): boolean {
      const timestamp = headers[MOCK_TIMESTAMP_HEADER];
      const given = headers[MOCK_SIGNATURE_HEADER];
      if (typeof timestamp !== 'string' || typeof given !== 'string') return false;
      const expected = Buffer.from(sign(timestamp, rawBody), 'hex');
      const actual = Buffer.from(given, 'hex');
      if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) return false;
      return Math.abs(now.getTime() - Number(timestamp)) <= REPLAY_WINDOW_MS;
    },

    parseWebhook(rawBody: string): TrackingEvent[] {
      return WebhookBody.parse(JSON.parse(rawBody)).events.map((e) => ({
        ...e,
        at: new Date(e.at),
      }));
    },

    /** A signed webhook body and its headers, as the carrier would post them. */
    webhook(events: readonly TrackingEvent[], at: Date = options.clock.now()) {
      const body = JSON.stringify({
        events: events.map((e) => ({ ...e, at: e.at.toISOString() })),
      });
      const timestamp = String(at.getTime());
      return {
        body,
        headers: {
          'content-type': 'application/json',
          [MOCK_TIMESTAMP_HEADER]: timestamp,
          [MOCK_SIGNATURE_HEADER]: sign(timestamp, body),
        },
      };
    },
  } satisfies LogisticsProvider & Record<string, unknown>;
  return mock;
}

/** No carrier configured: every call is an outage, and no webhook verifies. */
export function unavailableLogistics(): LogisticsProvider {
  const down = (operation: string) => () =>
    Promise.reject(new LogisticsUnavailableError(operation));
  return {
    name: 'none',
    issuesPickupCodes: false,
    serviceability: down('serviceability'),
    rate: down('rate'),
    book: down('book'),
    cancel: down('cancel'),
    track: down('track'),
    proofOfDelivery: down('proofOfDelivery'),
    generateEwayBill: down('generateEwayBill'),
    issuePickupCode: down('issuePickupCode'),
    verifyWebhook: () => false,
    parseWebhook: () => [],
  };
}
