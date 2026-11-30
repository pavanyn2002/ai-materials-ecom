// A customer's own room photos for the visualiser (docs/design/own-photo-visualiser.md §2). The
// photo itself is a private Media object (`room_photo`); a row holds what the segmentation provider
// found on it, the surfaces the customer marked, the products they laid, and the board it is saved
// to. No personal data beyond the owner's id: the photo stays in Media, read by its owner alone.
import { sql } from 'drizzle-orm';
import { check, index, jsonb, pgTable, text, timestamp, uniqueIndex } from 'drizzle-orm/pg-core';
import type { FoundSurface, LayoutEntry, RoomSurface, Segmentation } from './rules';

const ts = (name: string) => timestamp(name, { withTimezone: true });

export const ownRooms = pgTable(
  'own_rooms',
  {
    id: text('id').primaryKey(),
    /** The customer (a user id): the only person who reads the room or its photo (R1). */
    ownerId: text('owner_id').notNull(),
    /** The photo: the owner's `room_photo` in Media. */
    mediaId: text('media_id').notNull(),
    /** R4: surface finding, `waiting` → `requested` → `found` · `none`. */
    segmentation: text('segmentation').$type<Segmentation>().notNull(),
    /** What the provider found: kinds and corners, no sizes (it cannot know them). */
    found: jsonb('found').$type<FoundSurface[]>().notNull().default([]),
    /** The surfaces the customer confirmed or marked, with their real sizes (R3). */
    surfaces: jsonb('surfaces').$type<RoomSurface[]>().notNull().default([]),
    /** What is laid on each surface, as saved (R5). */
    layout: jsonb('layout').$type<LayoutEntry[]>().notNull().default([]),
    /** The owner's board it is saved to (R2): kept while it stays there. */
    boardId: text('board_id'),
    savedAt: ts('saved_at'),
    /** When the photo and the room are deleted unless saved: the upload's retention (R2). */
    retainUntil: ts('retain_until').notNull(),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    uniqueIndex('own_rooms_media_uq').on(t.mediaId),
    index('own_rooms_owner_idx').on(t.ownerId, t.createdAt),
    index('own_rooms_board_idx').on(t.boardId),
    // The retention job's read: unsaved rooms by their end.
    index('own_rooms_retain_idx')
      .on(t.retainUntil)
      .where(sql`${t.boardId} is null`),
    check(
      'own_rooms_ck',
      sql`${t.segmentation} in ('waiting', 'requested', 'found', 'none')
        and (${t.boardId} is null) = (${t.savedAt} is null)`,
    ),
  ],
);

export type OwnRoom = typeof ownRooms.$inferSelect;
