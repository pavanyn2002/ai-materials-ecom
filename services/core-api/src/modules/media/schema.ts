// Media objects (docs/design/media.md §2). One row per stored file, including generated PDFs.
import { bigint, index, jsonb, pgTable, text, timestamp } from 'drizzle-orm/pg-core';
import type { Purpose } from './purposes';

const ts = (name: string) => timestamp(name, { withTimezone: true });

/**
 * An image's measurements from the workers (listing-extraction.md §6): its upright size and the
 * variance of its Laplacian at 512 px wide (near 0 when blurred).
 */
export interface ImageQuality {
  width: number;
  height: number;
  sharpness: number;
}

/** A stored file's states (media.md §2); responses type `status` from this list (R3-42). */
export const MEDIA_STATUSES = [
  'pending',
  'uploaded',
  'ready',
  'rendering',
  'failed',
  'deleted',
] as const;
export type MediaStatus = (typeof MEDIA_STATUSES)[number];

export const mediaObjects = pgTable(
  'media_objects',
  {
    id: text('id').primaryKey(),
    purpose: text('purpose').$type<Purpose>().notNull(),
    ownerKind: text('owner_kind').$type<'user' | 'org' | 'platform'>().notNull(),
    /** Empty for platform-owned objects. */
    ownerId: text('owner_id').notNull(),
    storageKey: text('storage_key').notNull(),
    contentType: text('content_type').notNull(),
    sizeBytes: bigint('size_bytes', { mode: 'number' }).notNull(),
    status: text('status').$type<MediaStatus>().notNull(),
    sha256: text('sha256'),
    variants: jsonb('variants').$type<Record<string, string>>(),
    /** An image's measurements, recorded with its variants; null before R2-52 or for documents. */
    quality: jsonb('quality').$type<ImageQuality>(),
    expiresAt: ts('expires_at'),
    createdBy: text('created_by').notNull(),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    index('media_objects_owner_idx').on(t.ownerKind, t.ownerId),
    index('media_objects_sweep_idx').on(t.status, t.expiresAt),
  ],
);
