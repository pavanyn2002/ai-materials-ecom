// A vendor's crew (docs/design/crew-attendance.md C1): workers without accounts, kept by the
// business's owners and supervisors. Their name, phone and trade are the vendor's personal data:
// never logged, never in an audit row (ids and the fields changed only), never shown to customers.
// Archiving erases the phone at once; the name stays for the attendance already taken.
import { AppError, newId } from '@platform/kernel';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { networkCrew, type CrewStatus } from './schema';
import { CREW_MAX_ACTIVE } from './settings';
import type { Actor, Store, Tx } from './store';
import { isActiveTrade } from './vendor-trades';

/** An Indian mobile as the roster keeps it. */
export const CREW_PHONE = /^\+91[6-9]\d{9}$/;

export interface CrewMember {
  id: string;
  name: string;
  phone: string | null;
  trade: string;
  status: CrewStatus;
  createdAt: Date;
  archivedAt: Date | null;
}

export interface CrewInput {
  name: string;
  phone?: string | null | undefined;
  trade: string;
}

const notFound = () => new AppError('NOT_FOUND', 404, 'No such crew member.');

const toMember = (row: typeof networkCrew.$inferSelect): CrewMember => ({
  id: row.id,
  name: row.name,
  phone: row.phone,
  trade: row.trade,
  status: row.status,
  createdAt: row.createdAt,
  archivedAt: row.archivedAt,
});

export function createCrewService(store: Store) {
  const { db, clock, settings } = store;

  async function tradeKnown(tx: Tx, trade: string) {
    if (!(await isActiveTrade(tx, trade))) {
      throw new AppError('TRADE_UNKNOWN', 422, 'Choose one of the trades we list.');
    }
  }

  /** The member under the business's lock; another business's is not found (C1). */
  async function lockedMember(tx: Tx, orgId: string, crewId: string) {
    const [row] = await tx
      .select()
      .from(networkCrew)
      .where(and(eq(networkCrew.id, crewId), eq(networkCrew.orgId, orgId)))
      .for('update');
    if (!row) throw notFound();
    return row;
  }

  return {
    /** The roster, by name: active members, or the archived ones. */
    async crew(orgId: string, status: CrewStatus = 'active'): Promise<CrewMember[]> {
      const rows = await db
        .select()
        .from(networkCrew)
        .where(and(eq(networkCrew.orgId, orgId), eq(networkCrew.status, status)))
        .orderBy(asc(networkCrew.name), asc(networkCrew.id));
      return rows.map(toMember);
    },

    /** Of `ids`, the business's own members, any status (Projects' port). */
    async crewOf(orgId: string, ids: readonly string[]): Promise<CrewMember[]> {
      if (ids.length === 0) return [];
      const rows = await db
        .select()
        .from(networkCrew)
        .where(and(eq(networkCrew.orgId, orgId), inArray(networkCrew.id, [...ids])));
      return rows.map(toMember);
    },

    /** Adds a member, within the business's cap of active members (`network.crew.max_active`). */
    async addCrew(orgId: string, input: CrewInput, actor: Actor): Promise<CrewMember> {
      return db.transaction(async (tx) => {
        // The party row orders adds, so two at once cannot both take the last place.
        await store.lock(tx, orgId);
        await tradeKnown(tx, input.trade);
        const [{ active }] = (await tx
          .select({ active: sql<number>`count(*)::int` })
          .from(networkCrew)
          .where(and(eq(networkCrew.orgId, orgId), eq(networkCrew.status, 'active')))) as [
          { active: number },
        ];
        if (active >= settings.at(CREW_MAX_ACTIVE)) {
          throw new AppError('CREW_FULL', 409, 'Your crew list is full; archive someone first.');
        }
        const now = clock.now();
        const [row] = await tx
          .insert(networkCrew)
          .values({
            id: newId('ncr'),
            orgId,
            name: input.name,
            phone: input.phone ?? null,
            trade: input.trade,
            createdBy: actor.id ?? 'system',
            createdAt: now,
            updatedAt: now,
          })
          .returning();
        const member = row as typeof networkCrew.$inferSelect;
        await store.audit(
          tx,
          actor,
          'network.crew.added',
          { type: 'network_crew', id: member.id },
          { orgId, trade: member.trade, hasPhone: member.phone !== null },
        );
        return toMember(member);
      });
    },

    /** Changes an active member's name, phone or trade; the audit names the fields only. */
    async changeCrew(
      orgId: string,
      crewId: string,
      input: Partial<CrewInput>,
      actor: Actor,
    ): Promise<CrewMember> {
      return db.transaction(async (tx) => {
        const current = await lockedMember(tx, orgId, crewId);
        if (current.status !== 'active') {
          throw new AppError('CREW_ARCHIVED', 409, 'An archived crew member cannot be changed.');
        }
        if (input.trade !== undefined && input.trade !== current.trade) {
          await tradeKnown(tx, input.trade);
        }
        const set = {
          ...(input.name !== undefined ? { name: input.name } : {}),
          ...(input.phone !== undefined ? { phone: input.phone } : {}),
          ...(input.trade !== undefined ? { trade: input.trade } : {}),
        };
        const [row] = await tx
          .update(networkCrew)
          .set({ ...set, updatedAt: clock.now() })
          .where(eq(networkCrew.id, crewId))
          .returning();
        await store.audit(
          tx,
          actor,
          'network.crew.changed',
          { type: 'network_crew', id: crewId },
          { fields: Object.keys(set) },
        );
        return toMember(row as typeof networkCrew.$inferSelect);
      });
    },

    /** C1: archived, with the phone erased; archiving again changes nothing. */
    async archiveCrew(orgId: string, crewId: string, actor: Actor): Promise<CrewMember> {
      return db.transaction(async (tx) => {
        const current = await lockedMember(tx, orgId, crewId);
        if (current.status === 'archived') return toMember(current);
        const now = clock.now();
        const [row] = await tx
          .update(networkCrew)
          .set({
            status: 'archived',
            phone: null,
            archivedAt: now,
            archivedBy: actor.id ?? null,
            updatedAt: now,
          })
          .where(eq(networkCrew.id, crewId))
          .returning();
        await store.audit(
          tx,
          actor,
          'network.crew.archived',
          { type: 'network_crew', id: crewId },
          { orgId },
        );
        return toMember(row as typeof networkCrew.$inferSelect);
      });
    },
  };
}
