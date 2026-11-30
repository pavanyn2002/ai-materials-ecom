// Machines for hire (docs/design/equipment-rental.md; TX-06): an owner lists a machine with its
// rates, pauses or retires it, takes units out of hire for a period, and anyone signed in reads the
// listed ones and their calendar. Everything is read and written by owner organisation; another
// owner's machine is absent (404). Nothing here takes money.
import { AppError, newId } from '@platform/kernel';
import type { Db, Tx } from '@platform/outbox';
import { and, asc, desc, eq, gt, inArray, sql } from 'drizzle-orm';
import { takingsOf } from './calendar';
import { audit, isEnabled, type Actor, type RentalsContext } from './context';
import {
  freeSegments,
  HOLDING,
  listingProblem,
  peakTaken,
  type EquipmentStatus,
  type FreeSegment,
} from './rules';
import {
  rentalBlocks,
  rentalBookings,
  rentalEquipment,
  type Block,
  type Equipment,
} from './schema';
import { RENTALS_HORIZON_DAYS, RENTALS_KINDS } from './settings';

type Exec = Db | Tx;

/** What an owner may set on a machine: the same for a new one and an edit. */
export interface EquipmentInput {
  kind: string;
  title: string;
  description: string | null;
  makeModel: string | null;
  city: string | null;
  locationNote: string | null;
  units: number;
  rateHourPaise: bigint | null;
  rateDayPaise: bigint | null;
  rateMonthPaise: bigint | null;
  depositPaise: bigint | null;
  operatorAvailable: boolean;
  operatorRateDayPaise: bigint | null;
  selfPickup: boolean;
  delivers: boolean;
  transportVehicle: string | null;
}

export interface BlockInput {
  startsAt: Date;
  endsAt: Date;
  units: number;
  reason: string;
}

export interface BrowseFilter {
  kind?: string | undefined;
  city?: string | undefined;
}

const DAY_MS = 24 * 3_600_000;
/** A page of listed machines: the filter narrows them in the database, settings after. */
const BROWSE_LIMIT = 200;

const notFound = () => new AppError('NOT_FOUND', 404, 'No such machine.');
const changed = () =>
  new AppError('RENTAL_CHANGED', 409, 'This machine was changed by someone else; reload it.');
const trimmed = (text: string | null) => text?.trim() || null;

/** The state of a machine after an edit's input; the input's words trimmed. */
const fieldsOf = (input: EquipmentInput) => ({
  ...input,
  title: input.title.trim(),
  description: trimmed(input.description),
  makeModel: trimmed(input.makeModel),
  city: trimmed(input.city),
  locationNote: trimmed(input.locationNote),
  // An operator rate means nothing when no operator is offered.
  operatorRateDayPaise: input.operatorAvailable ? input.operatorRateDayPaise : null,
});

export function createEquipment(ctx: RentalsContext) {
  const { db, clock, settings } = ctx;
  const e = rentalEquipment;

  const assertEnabled = (ownerOrgId: string) => {
    if (!isEnabled(ctx, ownerOrgId)) {
      throw new AppError('RENTALS_OFF', 409, 'Equipment hire is not switched on for this owner.');
    }
  };

  const assertKind = (kind: string) => {
    const kinds = settings.at(RENTALS_KINDS, clock.now());
    if (!kinds.some((k) => k.code === kind)) {
      throw new AppError('RENTAL_KIND_UNKNOWN', 422, 'That kind of machine is not offered.');
    }
  };

  const assertListable = (row: EquipmentInput) => {
    const problem = listingProblem({
      rates: {
        hourPaise: row.rateHourPaise,
        dayPaise: row.rateDayPaise,
        monthPaise: row.rateMonthPaise,
      },
      selfPickup: row.selfPickup,
      delivers: row.delivers,
    });
    if (problem) throw new AppError('RENTAL_NOT_LISTABLE', 422, problem);
  };

  /** The owner's own machine under a row lock; another owner's is absent. */
  async function lockOwned(tx: Tx, ownerOrgId: string, id: string): Promise<Equipment> {
    const [row] = await tx
      .select()
      .from(e)
      .where(and(eq(e.id, id), eq(e.ownerOrgId, ownerOrgId)))
      .for('update');
    if (!row) throw notFound();
    return row;
  }

  /** Units a machine's holding bookings and blocks take, over the days a booking may reach. */
  async function peakAhead(exec: Exec, id: string, now: Date): Promise<number> {
    const horizon = new Date(now.getTime() + settings.at(RENTALS_HORIZON_DAYS, now) * DAY_MS * 2);
    return peakTaken(await takingsOf(exec, id, now, horizon, now), now, horizon);
  }

  const toInput = (row: Equipment): EquipmentInput => ({
    kind: row.kind,
    title: row.title,
    description: row.description,
    makeModel: row.makeModel,
    city: row.city,
    locationNote: row.locationNote,
    units: row.units,
    rateHourPaise: row.rateHourPaise,
    rateDayPaise: row.rateDayPaise,
    rateMonthPaise: row.rateMonthPaise,
    depositPaise: row.depositPaise,
    operatorAvailable: row.operatorAvailable,
    operatorRateDayPaise: row.operatorRateDayPaise,
    selfPickup: row.selfPickup,
    delivers: row.delivers,
    transportVehicle: row.transportVehicle,
  });

  /** The owner's own machine; another owner's is absent. */
  async function owned(ownerOrgId: string, id: string): Promise<Equipment> {
    const [row] = await db
      .select()
      .from(e)
      .where(and(eq(e.id, id), eq(e.ownerOrgId, ownerOrgId)));
    if (!row) throw notFound();
    return row;
  }

  /** One listed machine of an owner with hire switched on; else absent. */
  async function listed(id: string): Promise<Equipment> {
    const [row] = await db
      .select()
      .from(e)
      .where(and(eq(e.id, id), eq(e.status, 'listed')));
    if (!row || !isEnabled(ctx, row.ownerOrgId)) throw notFound();
    return row;
  }

  return {
    /** A new machine, as a draft. */
    async create(ownerOrgId: string, input: EquipmentInput, actor: Actor): Promise<Equipment> {
      assertEnabled(ownerOrgId);
      assertKind(input.kind);
      const now = clock.now();
      const row: Equipment = {
        id: newId('rqe'),
        ownerOrgId,
        ...fieldsOf(input),
        status: 'draft',
        version: 1,
        createdBy: actor.id ?? 'system',
        createdAt: now,
        updatedAt: now,
      };
      return db.transaction(async (tx) => {
        await tx.insert(e).values(row);
        await audit(ctx, tx, actor, 'equipment.created', { type: 'rental_equipment', id: row.id });
        return row;
      });
    },

    /** An edit under the version the person saw. A listed machine must stay listable. */
    async edit(
      ownerOrgId: string,
      id: string,
      version: number,
      input: EquipmentInput,
      actor: Actor,
    ): Promise<Equipment> {
      return db.transaction(async (tx) => {
        const row = await lockOwned(tx, ownerOrgId, id);
        if (row.version !== version) throw changed();
        if (row.status === 'retired') {
          throw new AppError('RENTAL_RETIRED', 409, 'A retired machine cannot be changed.');
        }
        if (input.kind !== row.kind) assertKind(input.kind);
        if (row.status === 'listed') assertListable(input);
        const now = clock.now();
        if (input.units < row.units && (await peakAhead(tx, id, now)) > input.units) {
          throw new AppError(
            'RENTAL_UNITS_IN_USE',
            409,
            'Bookings and blocks already take more units than that.',
          );
        }
        const [updated] = await tx
          .update(e)
          .set({ ...fieldsOf(input), version: row.version + 1, updatedAt: now })
          .where(eq(e.id, id))
          .returning();
        await audit(ctx, tx, actor, 'equipment.edited', { type: 'rental_equipment', id });
        return updated as Equipment;
      });
    },

    /** List, pause or retire. Listing needs the switch on and a machine that can be listed. */
    async setStatus(
      ownerOrgId: string,
      id: string,
      status: Exclude<EquipmentStatus, 'draft'>,
      actor: Actor,
    ): Promise<Equipment> {
      return db.transaction(async (tx) => {
        const row = await lockOwned(tx, ownerOrgId, id);
        if (row.status === 'retired') {
          throw new AppError('RENTAL_RETIRED', 409, 'A retired machine cannot be changed.');
        }
        if (status === 'listed') {
          assertEnabled(ownerOrgId);
          assertListable(toInput(row));
        }
        if (status === 'retired') {
          const [open] = await tx
            .select({ n: sql<string>`count(*)` })
            .from(rentalBookings)
            .where(
              and(
                eq(rentalBookings.equipmentId, id),
                inArray(rentalBookings.status, [...HOLDING, 'requested']),
              ),
            );
          if (Number(open?.n ?? 0) > 0) {
            throw new AppError(
              'RENTAL_IN_USE',
              409,
              'Bookings are still open on this machine; finish or cancel them first.',
            );
          }
        }
        const [updated] = await tx
          .update(e)
          .set({ status, version: row.version + 1, updatedAt: clock.now() })
          .where(eq(e.id, id))
          .returning();
        await audit(ctx, tx, actor, `equipment.${status}`, { type: 'rental_equipment', id });
        return updated as Equipment;
      });
    },

    async ofOwner(ownerOrgId: string): Promise<Equipment[]> {
      return db
        .select()
        .from(e)
        .where(eq(e.ownerOrgId, ownerOrgId))
        .orderBy(desc(e.createdAt))
        .limit(BROWSE_LIMIT);
    },

    owned,

    /** Listed machines of owners who have hire switched on (I1), newest first. */
    async browse(filter: BrowseFilter): Promise<Equipment[]> {
      const rows = await db
        .select()
        .from(e)
        .where(
          and(
            eq(e.status, 'listed'),
            ...(filter.kind ? [eq(e.kind, filter.kind)] : []),
            ...(filter.city ? [sql`lower(${e.city}) = lower(${filter.city})`] : []),
          ),
        )
        .orderBy(desc(e.createdAt))
        .limit(BROWSE_LIMIT);
      const now = clock.now();
      return rows.filter((row) => isEnabled(ctx, row.ownerOrgId, now));
    },

    listed,

    /** Units free by period across [from, to): numbers only, no names (I8). */
    async availability(id: string, from: Date, to: Date): Promise<FreeSegment[]> {
      const row = await listed(id);
      const now = clock.now();
      return freeSegments(row.units, await takingsOf(db, id, from, to, now), from, to);
    },

    async blocksOf(ownerOrgId: string, id: string): Promise<Block[]> {
      await owned(ownerOrgId, id);
      return db
        .select()
        .from(rentalBlocks)
        .where(and(eq(rentalBlocks.equipmentId, id), gt(rentalBlocks.endsAt, clock.now())))
        .orderBy(asc(rentalBlocks.startsAt));
    },

    /** Takes units out of hire; refused when bookings already hold them (I2). */
    async addBlock(
      ownerOrgId: string,
      id: string,
      input: BlockInput,
      actor: Actor,
    ): Promise<Block> {
      if (!(input.endsAt > input.startsAt)) {
        throw new AppError('RENTAL_PERIOD_INVALID', 422, 'The block must end after it starts.');
      }
      return db.transaction(async (tx) => {
        const machine = await lockOwned(tx, ownerOrgId, id);
        if (input.units > machine.units) {
          throw new AppError('RENTAL_UNITS_INVALID', 422, 'The machine has fewer units than that.');
        }
        const now = clock.now();
        const taken = await takingsOf(tx, id, input.startsAt, input.endsAt, now);
        if (peakTaken(taken, input.startsAt, input.endsAt) + input.units > machine.units) {
          throw new AppError('RENTAL_UNITS_TAKEN', 409, 'Those units are already booked then.');
        }
        const block: Block = {
          id: newId('rqk'),
          equipmentId: id,
          startsAt: input.startsAt,
          endsAt: input.endsAt,
          units: input.units,
          reason: input.reason.trim(),
          createdBy: actor.id ?? 'system',
          createdAt: now,
        };
        await tx.insert(rentalBlocks).values(block);
        await audit(ctx, tx, actor, 'block.added', { type: 'rental_equipment', id });
        return block;
      });
    },

    async removeBlock(
      ownerOrgId: string,
      id: string,
      blockId: string,
      actor: Actor,
    ): Promise<void> {
      await db.transaction(async (tx) => {
        await lockOwned(tx, ownerOrgId, id);
        const removed = await tx
          .delete(rentalBlocks)
          .where(and(eq(rentalBlocks.id, blockId), eq(rentalBlocks.equipmentId, id)))
          .returning({ id: rentalBlocks.id });
        if (removed.length === 0) throw new AppError('NOT_FOUND', 404, 'No such block.');
        await audit(ctx, tx, actor, 'block.removed', { type: 'rental_equipment', id });
      });
    },
  };
}

export type RentalEquipment = ReturnType<typeof createEquipment>;
