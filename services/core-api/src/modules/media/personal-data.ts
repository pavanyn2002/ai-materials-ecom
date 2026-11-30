// Media's part in a person's data rights (docs/design/data-rights.md §6, Q3).
// Export: the files the person owns, by id, purpose, type, size and date; never storage keys, and
// not the bytes (they download their files from their account).
// Erasure: delete their uploads (site photos, room photos, attachments, BOQ files) and their own data exports; hold
// generated documents they own (contracts, invoices), which are statutory records. Blocks nothing.
import {
  HOLD_REASONS,
  holdFor,
  safeRows,
  statutoryUntil,
  type PersonalRecords,
} from '@platform/contracts/data-rights';
import type { Clock } from '@platform/kernel';
import type { Db } from '@platform/outbox';
import { and, eq, inArray, ne } from 'drizzle-orm';
import type { PersonalDataPart } from '../privacy';
import type { Purpose } from './purposes';
import { mediaObjects } from './schema';
import type { MediaStore } from './store';

/** What erasure deletes outright: what only the person uploaded or asked for. */
const DELETED: readonly Purpose[] = [
  'site_photo',
  'room_photo',
  'attachment',
  'boq_source',
  'data_export',
];

export function mediaPersonalData(deps: {
  db: Db;
  clock: Clock;
  store: MediaStore;
}): PersonalDataPart {
  const { db, clock, store } = deps;
  const owned = (userId: string) =>
    and(
      eq(mediaObjects.ownerKind, 'user'),
      eq(mediaObjects.ownerId, userId),
      ne(mediaObjects.status, 'deleted'),
    );

  return {
    name: 'core-api.media',

    async export(userId): Promise<PersonalRecords> {
      const files = await db
        .select({
          id: mediaObjects.id,
          purpose: mediaObjects.purpose,
          contentType: mediaObjects.contentType,
          sizeBytes: mediaObjects.sizeBytes,
          status: mediaObjects.status,
          createdAt: mediaObjects.createdAt,
        })
        .from(mediaObjects)
        .where(owned(userId));
      return { files: safeRows(files) };
    },

    blockers: async () => [],

    async erase(userId) {
      const rows = await db
        .select()
        .from(mediaObjects)
        .where(and(owned(userId), inArray(mediaObjects.purpose, [...DELETED])));
      for (const row of rows) {
        // Objects first: a failed delete leaves the row for the next attempt.
        for (const key of [row.storageKey, ...Object.values(row.variants ?? {})]) {
          await store.delete(key);
        }
        await db
          .update(mediaObjects)
          .set({ status: 'deleted', updatedAt: clock.now() })
          .where(eq(mediaObjects.id, row.id));
      }
      const documents = await db
        .select({ createdAt: mediaObjects.createdAt })
        .from(mediaObjects)
        .where(and(owned(userId), eq(mediaObjects.purpose, 'generated_pdf')));
      return {
        deleted: { files: rows.length },
        detached: {},
        held: holdFor(
          'generated documents',
          HOLD_REASONS.tax,
          documents.map((d) => d.createdAt),
          statutoryUntil,
        ),
      };
    },
  };
}
