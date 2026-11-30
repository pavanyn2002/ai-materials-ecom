// Logistics' part in a person's data rights (docs/design/data-rights.md §6; logistics.md §2).
// A shipment carries the person's site address and contact to the carrier: the delivery address
// of their orders and replacements, the pickup address of their returns, and who took delivery.
// Logistics does not know whose orders they are: Commerce names the person's references (their
// orders' and returns' ids) through `references`.
// Export: those shipments: kind, status, the carrier's tracking number, the person's address and
// contact, the dates and who took delivery; never the pickup code's digest.
// Erasure:
// - the person's side of each shipment: the name, contact name, phone and address lines become
//   "[erased]", the floor and note are cleared; city, state and pincode stay (freight and the
//   e-way bill quote them); who took delivery becomes "[erased]": detach;
// - shipments: hold 8 years (tax: the e-way bill and the freight invoiced).
// The seller's side (their location) is the business's and stays.
// Blocks erasure: nothing of its own; an open order or return is Commerce's blocker.
import {
  ERASED_TEXT,
  HOLD_REASONS,
  holdFor,
  safeRows,
  statutoryUntil,
  type PersonalRecords,
} from '@platform/contracts/data-rights';
import type { Clock } from '@platform/kernel';
import type { Db, Tx } from '@platform/outbox';
import { and, asc, eq, inArray, or, sql, type SQL } from 'drizzle-orm';
import type { PersonalDataPart } from '../privacy';
import type { DeliveryAddress, ShipAddress } from './provider';
import type { ReferenceKind } from './rules';
import { logisticsShipments as shipments } from './schema';

/** What a shipment was booked for, as Commerce names it. */
export interface ShipmentReference {
  kind: ReferenceKind;
  id: string;
}

/** A return's shipment collects from the person's site; every other one delivers to it. */
const PICKUP_FROM_PERSON: readonly ReferenceKind[] = ['seller_order_return'];

/** The person's side of a pickup address with their name, contact and lines erased. */
export function erasedPickup(address: ShipAddress): ShipAddress {
  return {
    ...address,
    name: ERASED_TEXT,
    line1: ERASED_TEXT,
    line2: null,
    contactName: ERASED_TEXT,
    contactPhone: ERASED_TEXT,
  };
}

/** Likewise for a delivery address, its floor and note cleared too. */
export function erasedDelivery(address: DeliveryAddress): DeliveryAddress {
  return { ...address, ...erasedPickup(address), floor: null, note: null };
}

function theirs(references: readonly ShipmentReference[]): SQL | undefined {
  const byKind = new Map<ReferenceKind, string[]>();
  for (const r of references) byKind.set(r.kind, [...(byKind.get(r.kind) ?? []), r.id]);
  const parts = [...byKind].map(([kind, ids]) =>
    and(eq(shipments.referenceKind, kind), inArray(shipments.referenceId, ids)),
  );
  return parts.length > 0 ? or(...parts) : undefined;
}

export function logisticsPersonalData(deps: {
  db: Db;
  clock: Clock;
  /** The person's orders and returns that shipments are booked for (from Commerce). */
  references: (userId: string, db: Db | Tx) => Promise<ShipmentReference[]>;
}): PersonalDataPart {
  const { db } = deps;

  return {
    name: 'core-api.logistics',

    async export(userId): Promise<PersonalRecords> {
      const where = theirs(await deps.references(userId, db));
      if (!where) return { shipments: [] };
      const rows = await db
        .select({
          id: shipments.id,
          referenceKind: shipments.referenceKind,
          referenceId: shipments.referenceId,
          status: shipments.status,
          awb: shipments.awb,
          pickupAddress: shipments.pickupAddress,
          deliveryAddress: shipments.deliveryAddress,
          pickupDate: shipments.pickupDate,
          promisedDate: shipments.promisedDate,
          pickedUpAt: shipments.pickedUpAt,
          deliveredAt: shipments.deliveredAt,
          returnedAt: shipments.returnedAt,
          cancelledAt: shipments.cancelledAt,
          podMethod: shipments.podMethod,
          podReceivedBy: shipments.podReceivedBy,
          createdAt: shipments.createdAt,
        })
        .from(shipments)
        .where(where)
        .orderBy(asc(shipments.createdAt));
      // Only the person's side: the seller's location is the business's.
      const own = rows.map(({ pickupAddress, deliveryAddress, ...row }) => ({
        ...row,
        address: PICKUP_FROM_PERSON.includes(row.referenceKind) ? pickupAddress : deliveryAddress,
      }));
      return { shipments: safeRows(own) };
    },

    async blockers() {
      return [];
    },

    erase(userId, { at }) {
      return db.transaction(async (tx) => {
        const where = theirs(await deps.references(userId, tx));
        const rows = where
          ? await tx
              .select({
                id: shipments.id,
                referenceKind: shipments.referenceKind,
                pickupAddress: shipments.pickupAddress,
                deliveryAddress: shipments.deliveryAddress,
                podReceivedBy: shipments.podReceivedBy,
                createdAt: shipments.createdAt,
              })
              .from(shipments)
              .where(where)
          : [];
        let detached = 0;
        for (const row of rows) {
          const fromPerson = PICKUP_FROM_PERSON.includes(row.referenceKind);
          const pickupAddress = fromPerson ? erasedPickup(row.pickupAddress) : row.pickupAddress;
          const deliveryAddress = fromPerson
            ? row.deliveryAddress
            : erasedDelivery(row.deliveryAddress);
          const podReceivedBy = row.podReceivedBy === null ? null : ERASED_TEXT;
          const unchanged =
            JSON.stringify([pickupAddress, deliveryAddress, podReceivedBy]) ===
            JSON.stringify([row.pickupAddress, row.deliveryAddress, row.podReceivedBy]);
          if (unchanged) continue;
          await tx
            .update(shipments)
            .set({
              pickupAddress,
              deliveryAddress,
              podReceivedBy,
              version: sql`${shipments.version} + 1`,
              updatedAt: at,
            })
            .where(eq(shipments.id, row.id));
          detached += 1;
        }
        return {
          deleted: {},
          detached: { shipments: detached },
          held: holdFor(
            'shipments',
            HOLD_REASONS.tax,
            rows.map((r) => r.createdAt),
            statutoryUntil,
          ),
        };
      });
    },
  };
}
