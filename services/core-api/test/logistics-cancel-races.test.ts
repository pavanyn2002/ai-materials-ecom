// A cancellation and a booking racing on one shipment (docs/design/logistics.md §3: a booked
// shipment is cancelled at the carrier first). Both call the carrier before their transaction, so
// each finds under its lock what the other committed meanwhile; no booking is left live at the
// carrier behind a cancelled shipment. A scripted in-memory database stands in for Postgres.
import { fixedClock } from '@platform/kernel';
import type { Db } from '@platform/outbox';
import { describe, expect, it } from 'vitest';
import {
  createLogistics,
  logisticsShipments,
  mockLogistics,
  type Shipment,
} from '../src/modules/logistics';
import type { SettingsEditor } from '../src/modules/settings';
import { shippedSettings } from './settings-fixtures';

const NOW = new Date('2026-10-16T06:00:00.000Z');
const ID = 'shp_01M4T000000000000000000R01';
const ADDRESS = {
  name: 'Site',
  line1: '22 Indiranagar 2nd Stage',
  line2: null,
  city: 'Bengaluru',
  state: 'KA',
  pincode: '560038',
  contactName: 'Asha',
  contactPhone: '9123456780',
};

const quoted = (): Shipment =>
  ({
    id: ID,
    referenceKind: 'seller_order_return',
    referenceId: 'sor_01M4T000000000000000000R01',
    sellerOrgId: 'org_01M4T000000000000000000R01',
    provider: 'mock',
    providerInstance: null,
    providerRef: null,
    awb: null,
    status: 'quoted',
    pickupPincode: '560038',
    deliveryPincode: '560016',
    pickupAddress: ADDRESS,
    deliveryAddress: { ...ADDRESS, floor: null, note: null },
    parcels: [{ count: 1, weightGrams: 2_000, lengthMm: 300, widthMm: 300, heightMm: 300 }],
    declaredValuePaise: 100_000n,
    transitDays: 2,
    pickupDate: '2026-10-20',
    promisedDate: '2026-10-22',
    vehicleClass: null,
    pickupCodeRequired: false,
    pickupConfirmedAt: null,
    version: 1,
  }) as unknown as Shipment;

/**
 * Just enough of Drizzle for the shipment's reads, locks and writes. `race` runs once, as the
 * first transaction opens: what another request committed while this one talked to the carrier.
 */
function scripted(state: { row: Shipment; race?: (() => void) | undefined }): Db {
  const db = {
    select: () => ({
      from: (table: unknown) => {
        const rows = () => (table === logisticsShipments ? [{ ...state.row }] : []);
        const query = {
          where: () => query,
          for: () => query,
          then: (ok: (v: unknown) => unknown, fail: (e: unknown) => unknown) =>
            Promise.resolve(rows()).then(ok, fail),
        };
        return query;
      },
    }),
    update: () => ({
      set: (values: Partial<Shipment>) => ({
        where: () => ({
          returning: async () => {
            state.row = { ...state.row, ...values };
            return [{ ...state.row }];
          },
        }),
      }),
    }),
    insert: () => ({ values: async () => undefined }),
    transaction: async (work: (tx: unknown) => Promise<unknown>) => {
      const race = state.race;
      state.race = undefined;
      race?.();
      return work(db);
    },
  };
  return db as unknown as Db;
}

function setup(row: Shipment) {
  const clock = fixedClock(NOW);
  const carrier = mockLogistics({ secret: 'logistics-webhook-secret-0000', clock });
  const state: { row: Shipment; race?: (() => void) | undefined } = { row };
  const logistics = createLogistics({
    db: scripted(state),
    clock,
    provider: carrier,
    ports: {} as never,
    register: shippedSettings as unknown as SettingsEditor,
    pickupCodeKey: Buffer.alloc(32, 7).toString('base64'),
  });
  return { carrier, state, shipments: logistics.shipments };
}

const actor = { type: 'staff' as const, id: 'stf_01M4T000000000000000000R01' };

describe('a cancellation racing a booking (§3)', () => {
  it('cancels at the carrier the booking made after it read the shipment as quoted', async () => {
    const { carrier, state, shipments } = setup(quoted());
    state.race = () => {
      state.row = { ...state.row, status: 'booked', providerRef: 'mock_ref_booked' };
    };

    const cancelled = await shipments.cancel(ID, 'Customer cancelled the order', actor);

    expect(cancelled.status).toBe('cancelled');
    expect([...carrier.cancelled]).toEqual(['mock_ref_booked']);
  });

  it('cancels a quoted shipment without calling the carrier', async () => {
    const { carrier, shipments } = setup(quoted());

    const cancelled = await shipments.cancel(ID, 'Customer cancelled the order', actor);

    expect(cancelled.status).toBe('cancelled');
    expect(carrier.cancelled.size).toBe(0);
  });

  it('a booking that loses to a cancellation cancels what it booked at the carrier', async () => {
    const { carrier, state, shipments } = setup(quoted());
    state.race = () => {
      state.row = { ...state.row, status: 'cancelled' };
    };

    await expect(
      shipments.book(ID, { ewayBillNumber: '123456789012' }, actor),
    ).rejects.toMatchObject({ code: 'INVALID_TRANSITION' });

    expect(carrier.bookings.size).toBe(1);
    expect([...carrier.cancelled]).toEqual([...carrier.bookings.keys()]);
    expect(state.row.status).toBe('cancelled');
  });
});
