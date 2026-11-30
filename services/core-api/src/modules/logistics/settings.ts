// What Ops keep for Logistics (docs/design/logistics.md §2, Q3, Q8): the holiday list the promise
// skips, parcel defaults for categories whose variants have no shipping facts, and the weight bands
// that pick the vehicle (pickup-otp.md P7), which now live on the settings register (S3,
// `register.ts`) behind the same routes. Every change is audited.
import { writeAudit } from '@platform/db-kit';
import { AppError, type Clock } from '@platform/kernel';
import type { Db } from '@platform/outbox';
import { and, asc, eq, gte, inArray, lte } from 'drizzle-orm';
import type { SettingsActor, SettingsEditor } from '../settings';
import { DEFAULT_VEHICLE_BANDS, vehicleBandsProblems, type VehicleBands } from './pickup-rules';
import type { LogisticsPorts } from './ports';
import { THREE_WHEELER_MAX_GRAMS, TWO_WHEELER_MAX_GRAMS, WORKING_DAYS } from './register';
import type { ParcelSize, WorkingCalendar } from './rules';
import {
  logisticsHolidays,
  logisticsParcelDefaults,
  type Holiday,
  type ParcelDefault,
} from './schema';
import type { Actor } from './store';

/** How far ahead a promise can reach: lead days, a pickup and transit, with room for holidays. */
const HORIZON_DAYS = 200;
const DAY_MS = 86_400_000;

export interface VehicleBandsInForce extends VehicleBands {
  /** No one has changed them: the defaults (Q5). */
  isDefault: boolean;
  updatedAt: Date | null;
}

export function createSettings(deps: {
  db: Db;
  clock: Clock;
  ports: LogisticsPorts;
  register: SettingsEditor;
}) {
  const { db, clock, ports, register } = deps;
  const audit = (actor: Actor, action: string, type: string, id: string, after: unknown) =>
    writeAudit(
      db,
      {
        actor: { type: actor.type, id: actor.id },
        action,
        aggregate: { type, id },
        after,
        ...(actor.requestId ? { requestId: actor.requestId } : {}),
      },
      clock,
    );

  /** pickup-otp.md P7: the bands in force on the register (the defaults until Ops change them). */
  function vehicleBands(): VehicleBandsInForce {
    const since = [register.since(TWO_WHEELER_MAX_GRAMS), register.since(THREE_WHEELER_MAX_GRAMS)]
      .filter((d): d is Date => d !== null)
      .sort((a, b) => b.getTime() - a.getTime());
    const bands = {
      twoWheelerMaxGrams: register.at(TWO_WHEELER_MAX_GRAMS),
      threeWheelerMaxGrams: register.at(THREE_WHEELER_MAX_GRAMS),
    };
    // Never crossed (the group check holds it); were they ever, the defaults rather than a guess.
    const fit = vehicleBandsProblems(bands).length === 0;
    return {
      ...(fit ? bands : DEFAULT_VEHICLE_BANDS),
      isDefault: since.length === 0,
      updatedAt: since[0] ?? null,
    };
  }

  return {
    vehicleBands: async () => vehicleBands(),

    /**
     * P7: Ops change the bands, now values on the register (one person, audited there): the
     * changed ones in one transaction, checked together.
     */
    async setVehicleBands(bands: VehicleBands, actor: SettingsActor): Promise<VehicleBandsInForce> {
      const problems = vehicleBandsProblems(bands);
      if (problems.length > 0) {
        throw new AppError('VEHICLE_BANDS_INVALID', 422, problems[0]!, { problems });
      }
      // One equal to the register's row in force is not written again (createAll).
      await register.createAll(
        [
          { key: TWO_WHEELER_MAX_GRAMS.key, value: bands.twoWheelerMaxGrams },
          { key: THREE_WHEELER_MAX_GRAMS.key, value: bands.threeWheelerMaxGrams },
        ],
        actor,
      );
      return vehicleBands();
    },

    /** The listed holidays from `from` for the promise's horizon, with the register's week. */
    async holidaysFrom(from: string): Promise<Set<string> & WorkingCalendar> {
      const to = new Date(new Date(`${from}T00:00:00.000Z`).getTime() + HORIZON_DAYS * DAY_MS)
        .toISOString()
        .slice(0, 10);
      const rows = await db
        .select({ date: logisticsHolidays.date })
        .from(logisticsHolidays)
        .where(and(gte(logisticsHolidays.date, from), lte(logisticsHolidays.date, to)));
      return Object.assign(new Set(rows.map((row) => row.date)), {
        workingWeek: register.at(WORKING_DAYS),
      });
    },

    async holidays(year: number): Promise<Holiday[]> {
      return db
        .select()
        .from(logisticsHolidays)
        .where(
          and(
            gte(logisticsHolidays.date, `${year}-01-01`),
            lte(logisticsHolidays.date, `${year}-12-31`),
          ),
        )
        .orderBy(asc(logisticsHolidays.date));
    },

    /** Adds a holiday or renames it. */
    async setHoliday(date: string, name: string, actor: Actor): Promise<Holiday> {
      const now = clock.now();
      const [row] = await db
        .insert(logisticsHolidays)
        .values({ date, name, updatedBy: actor.id, createdAt: now, updatedAt: now })
        .onConflictDoUpdate({
          target: logisticsHolidays.date,
          set: { name, updatedBy: actor.id, updatedAt: now },
        })
        .returning();
      await audit(actor, 'logistics.holiday.set', 'logistics_holiday', date, { name });
      return row!;
    },

    async removeHoliday(date: string, actor: Actor): Promise<void> {
      const gone = await db
        .delete(logisticsHolidays)
        .where(eq(logisticsHolidays.date, date))
        .returning();
      if (gone.length === 0) throw new AppError('NOT_FOUND', 404, 'No such holiday.');
      await audit(actor, 'logistics.holiday.removed', 'logistics_holiday', date, {});
    },

    async parcelDefaults(categoryIds?: readonly string[]): Promise<ParcelDefault[]> {
      if (categoryIds && categoryIds.length === 0) return [];
      return db
        .select()
        .from(logisticsParcelDefaults)
        .where(
          categoryIds ? inArray(logisticsParcelDefaults.categoryId, [...categoryIds]) : undefined,
        )
        .orderBy(asc(logisticsParcelDefaults.categoryId));
    },

    async setParcelDefault(
      categoryId: string,
      size: ParcelSize,
      actor: Actor,
    ): Promise<ParcelDefault> {
      if (!(await ports.categoryExists(categoryId))) {
        throw new AppError('NOT_FOUND', 404, 'No such category.');
      }
      const now = clock.now();
      const [row] = await db
        .insert(logisticsParcelDefaults)
        .values({ categoryId, ...size, updatedBy: actor.id, createdAt: now, updatedAt: now })
        .onConflictDoUpdate({
          target: logisticsParcelDefaults.categoryId,
          set: { ...size, updatedBy: actor.id, updatedAt: now },
        })
        .returning();
      await audit(
        actor,
        'logistics.parcel_default.set',
        'logistics_parcel_default',
        categoryId,
        size,
      );
      return row!;
    },
  };
}

export type Settings = ReturnType<typeof createSettings>;
