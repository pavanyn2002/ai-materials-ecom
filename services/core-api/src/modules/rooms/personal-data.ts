// The own-photo visualiser's part in a person's data rights (docs/design/data-rights.md §6;
// own-photo-visualiser.md §2).
// Export: their rooms, with what was found and marked, what they laid and the board it is saved
// to; the photos themselves are Media's part (listed there by id, downloaded from the account).
// Erasure: delete their rooms (data only they use); Media's part deletes the photos. Blocks nothing.
import { safeRows, type PersonalRecords } from '@platform/contracts/data-rights';
import type { Db } from '@platform/outbox';
import { asc, eq } from 'drizzle-orm';
import type { PersonalDataPart } from '../privacy';
import { ownRooms } from './schema';

export function roomsPersonalData(deps: { db: Db }): PersonalDataPart {
  const { db } = deps;
  return {
    name: 'core-api.rooms',

    async export(userId): Promise<PersonalRecords> {
      const rooms = await db
        .select({
          id: ownRooms.id,
          mediaId: ownRooms.mediaId,
          segmentation: ownRooms.segmentation,
          found: ownRooms.found,
          surfaces: ownRooms.surfaces,
          layout: ownRooms.layout,
          boardId: ownRooms.boardId,
          savedAt: ownRooms.savedAt,
          retainUntil: ownRooms.retainUntil,
          createdAt: ownRooms.createdAt,
        })
        .from(ownRooms)
        .where(eq(ownRooms.ownerId, userId))
        .orderBy(asc(ownRooms.createdAt));
      return { rooms: safeRows(rooms) };
    },

    blockers: async () => [],

    async erase(userId) {
      const deleted = await db
        .delete(ownRooms)
        .where(eq(ownRooms.ownerId, userId))
        .returning({ id: ownRooms.id });
      return { deleted: { rooms: deleted.length }, detached: {}, held: [] };
    },
  };
}
