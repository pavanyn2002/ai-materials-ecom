// Documents & Media (docs/design/media.md): signs uploads, checks them, gates reads, records the
// work `workers` does (variants, rendered PDFs) and sweeps abandoned, untaken and expired objects.
import { createHash } from 'node:crypto';
import {
  MediaBundleRequestedV1,
  MediaDocumentRequestedV1,
  MediaObjectUploadedV1,
  MediaSegmentationRequestedV1,
} from '@platform/contracts';
import type { Principal } from '@platform/authz';
import { writeAudit } from '@platform/db-kit';
import { AppError, newId, type Clock } from '@platform/kernel';
import { enqueueEvent, type Db, type Tx } from '@platform/outbox';
import {
  and,
  count,
  eq,
  gte,
  inArray,
  isNotNull,
  isNull,
  lt,
  lte,
  ne,
  or,
  sum,
  type SQL,
} from 'drizzle-orm';
import {
  hasVariants,
  PURPOSES,
  ruleOf,
  storageKey,
  UNATTACHED_DAYS,
  UPLOAD_ALLOWANCE,
  variantKeys,
  type Purpose,
} from './purposes';
import { mediaObjects, type ImageQuality } from './schema';
import {
  hasSignature,
  isPlainText,
  scannedWhole,
  SIGNATURE_BYTES,
  TEXT_SCAN_BYTES,
} from './signatures';
import type { MediaStore } from './store';
import { shippedSettings, type SettingsReader } from '../settings';
import { KYC_RETENTION, ROOM_PHOTO_RETENTION } from './settings';

export type MediaObject = typeof mediaObjects.$inferSelect;
type Owner = { kind: 'user' | 'org' | 'platform'; id: string };
type Uploader = Exclude<Principal, { kind: 'service' }>;

const UPLOAD_TTL_SECONDS = 600;
const READ_TTL_SECONDS = 300;
const ABANDONED_AFTER_MS = 60 * 60_000;
const DAY_MS = 86_400_000;
/** Variants not recorded a day after the upload: the job keeps failing (R1-52). */
const VARIANTS_DUE_MS = DAY_MS;
const SWEEP_BATCH = 100;
/** Files a module may take: completed, not failed or deleted. */
const LIVE = ['uploaded', 'ready'] as const;

const notFound = () => new AppError('NOT_FOUND', 404, 'No such file.');
/** A part's name as it becomes a file name in the export (data-rights.md Q3). */
const PART_NAME = /^[a-z][a-z0-9.-]{0,63}$/;
const notAllowed = () =>
  new AppError('MEDIA_UPLOADER_NOT_ALLOWED', 403, 'You cannot upload files for this purpose.');

export interface UploadRequest {
  purpose: Purpose;
  contentType: string;
  sizeBytes: number;
  /** Upload on behalf of an organisation the user belongs to. */
  orgId?: string | undefined;
}

/** I2: the purpose takes uploads, of this type and size. */
function checkFits(input: UploadRequest): void {
  const purpose = PURPOSES[input.purpose];
  if (!purpose.uploadable) {
    throw new AppError('MEDIA_PURPOSE_INVALID', 422, 'Files for this purpose are not uploaded.');
  }
  if (!(purpose.types as readonly string[]).includes(input.contentType)) {
    throw new AppError(
      'MEDIA_TYPE_NOT_ALLOWED',
      422,
      `Allowed types: ${purpose.types.join(', ')}.`,
    );
  }
  if (input.sizeBytes < 1 || input.sizeBytes > purpose.maxBytes) {
    throw new AppError(
      'MEDIA_TOO_LARGE',
      422,
      `Files for this purpose are at most ${purpose.maxBytes} bytes.`,
    );
  }
  // A text file is read whole when it completes (boq.md B6), so it stays small.
  if (scannedWhole(input.contentType) && input.sizeBytes > TEXT_SCAN_BYTES) {
    throw new AppError('MEDIA_TOO_LARGE', 422, `Text files are at most ${TEXT_SCAN_BYTES} bytes.`);
  }
}

/** Whose an upload is, if this person may upload for the purpose at all (R1-52). */
function ownerFor(principal: Uploader, purpose: Purpose, orgId: string | undefined): Owner {
  const { uploaders } = ruleOf(purpose);
  if (principal.kind === 'staff') {
    if (!uploaders.staff || !principal.permissions.includes(uploaders.staff)) throw notAllowed();
    return { kind: 'platform', id: '' };
  }
  if (!orgId) {
    if (!uploaders.self) throw notAllowed();
    return { kind: 'user', id: principal.userId };
  }
  if (!principal.memberships.some((m) => m.orgId === orgId)) {
    throw new AppError('FORBIDDEN', 403, 'You are not a member of that organisation.');
  }
  // Org scope: the permissions a user holds are their active organisation's.
  if (principal.activeOrg?.id !== orgId) {
    throw new AppError('FORBIDDEN', 403, 'Switch to that organisation to upload for it.');
  }
  const { org } = uploaders;
  if (!org || (org.length > 0 && !org.some((p) => principal.permissions.includes(p)))) {
    throw notAllowed();
  }
  return { kind: 'org', id: orgId };
}

/**
 * Who may read (design §4): the owner, a member of the owning org (holding the purpose's org
 * permission there, if it names one), staff or services with media:read (and the purpose's staff
 * permission, if it names one).
 */
function canRead(principal: Principal, row: MediaObject): boolean {
  // A person's data export is theirs alone: no staff or service reads it (data-rights.md I3); and
  // so is the photo of their own room (own-photo-visualiser.md R1) and their BOQ file (boq.md B6).
  if (
    row.purpose === 'data_export' ||
    row.purpose === 'room_photo' ||
    row.purpose === 'boq_source'
  ) {
    return (
      principal.kind === 'user' && row.ownerKind === 'user' && row.ownerId === principal.userId
    );
  }
  const rule = ruleOf(row.purpose);
  if (principal.kind !== 'user') {
    return (
      principal.permissions.includes('media:read') &&
      (!rule.staffRead || principal.permissions.includes(rule.staffRead))
    );
  }
  if (row.ownerKind === 'platform') return rule.visibility === 'public';
  if (row.ownerKind === 'user') return row.ownerId === principal.userId;
  if (!principal.memberships.some((m) => m.orgId === row.ownerId)) return false;
  // A user's permissions are those of their active organisation.
  return (
    !rule.orgRead ||
    (principal.activeOrg?.id === row.ownerId && principal.permissions.includes(rule.orgRead))
  );
}

export function createMediaService({
  db,
  clock,
  store,
  settings = shippedSettings,
  onVariantsRecorded,
}: {
  db: Db;
  clock: Clock;
  store: MediaStore;
  /** The register (S3): the KYC documents' and room photos' retentions. */
  settings?: SettingsReader | undefined;
  /**
   * Told when an image's variants and measurements are recorded (listing-extraction.md §6), after
   * the write; it reports its own failures, and none of them undoes the recording (L4).
   */
  onVariantsRecorded?: ((mediaId: string) => Promise<void>) | undefined;
}) {
  const recorded = async (id: string) => {
    await onVariantsRecorded?.(id).catch(() => undefined);
  };
  /** A purpose's retention in days, the register's where it has one; null when it has none. */
  const retentionOf = (purpose: Purpose): number | null =>
    purpose === 'kyc_document'
      ? settings.at(KYC_RETENTION)
      : purpose === 'room_photo'
        ? settings.at(ROOM_PHOTO_RETENTION)
        : PURPOSES[purpose].retentionDays;

  async function load(id: string): Promise<MediaObject> {
    const [row] = await db.select().from(mediaObjects).where(eq(mediaObjects.id, id));
    if (!row || row.status === 'deleted') throw notFound();
    return row;
  }

  /** Public objects at stable URLs; private ones signed, typed, documents saved not shown (R1-52). */
  async function urlFor(row: MediaObject, key: string): Promise<string> {
    if (PURPOSES[row.purpose].visibility === 'public') return store.publicUrl(key);
    const original = key === row.storageKey;
    return store.presignGet(key, READ_TTL_SECONDS, {
      contentType: original ? row.contentType : 'image/webp',
      download: original && !row.contentType.startsWith('image/'),
    });
  }

  /** Refuses an upload past the owner's daily allowance (R1-52); staff count one by one. */
  async function checkAllowance(owner: Owner, createdBy: string, sizeBytes: number) {
    const since = new Date(clock.now().getTime() - DAY_MS);
    const [used] = await db
      .select({ files: count(), bytes: sum(mediaObjects.sizeBytes) })
      .from(mediaObjects)
      .where(
        and(
          eq(mediaObjects.ownerKind, owner.kind),
          owner.kind === 'platform'
            ? eq(mediaObjects.createdBy, createdBy)
            : eq(mediaObjects.ownerId, owner.id),
          ne(mediaObjects.purpose, 'generated_pdf'),
          gte(mediaObjects.createdAt, since),
        ),
      );
    const files = used?.files ?? 0;
    const bytes = Number(used?.bytes ?? 0);
    if (files >= UPLOAD_ALLOWANCE.files || bytes + sizeBytes > UPLOAD_ALLOWANCE.bytes) {
      throw new AppError(
        'MEDIA_QUOTA_EXCEEDED',
        429,
        'That is more uploads than a day allows; try again tomorrow.',
      );
    }
  }

  /**
   * The rows `where` selects, taken (R1-52): an upload expires UNATTACHED_DAYS after it is signed
   * unless a module takes it, which every module does through these lookups. The claim comes
   * before the final read, and the sweep re-checks under a row lock, so no file is both.
   */
  async function claimed(where: SQL | undefined): Promise<MediaObject[]> {
    const read = () => db.select().from(mediaObjects).where(where);
    const rows = await read();
    const untaken = rows.filter(
      (row) =>
        row.expiresAt !== null &&
        ruleOf(row.purpose).retentionDays === null &&
        // crew-attendance.md C5: its module set the end; an untaken one still expires.
        !ruleOf(row.purpose).expirySetByModule,
    );
    if (untaken.length === 0) return rows;
    await db
      .update(mediaObjects)
      .set({ expiresAt: null, updatedAt: clock.now() })
      .where(
        and(
          inArray(
            mediaObjects.id,
            untaken.map((row) => row.id),
          ),
          ne(mediaObjects.status, 'deleted'),
          isNotNull(mediaObjects.expiresAt),
        ),
      );
    return read();
  }

  /** Which of `ids` are completed files matching `where`, taken. */
  const ownAttachment = (userId: string) =>
    and(
      eq(mediaObjects.purpose, 'attachment'),
      eq(mediaObjects.ownerKind, 'user'),
      eq(mediaObjects.ownerId, userId),
      inArray(mediaObjects.status, [...LIVE]),
    );

  async function liveIds(ids: readonly string[], where: SQL | undefined): Promise<Set<string>> {
    if (ids.length === 0) return new Set();
    const rows = await claimed(
      and(inArray(mediaObjects.id, [...ids]), inArray(mediaObjects.status, [...LIVE]), where),
    );
    return new Set(rows.map((row) => row.id));
  }

  /**
   * An organisation's own live uploads of a purpose among `ids`, taken, each with its type, size
   * and SHA-256: the hash is worked out from the stored bytes the first time and kept.
   */
  async function hashedFilesOf(purpose: Purpose, orgId: string, ids: readonly string[]) {
    const out = new Map<string, { contentType: string; sizeBytes: number; sha256: string }>();
    if (ids.length === 0) return out;
    const rows = await claimed(
      and(
        inArray(mediaObjects.id, [...ids]),
        eq(mediaObjects.purpose, purpose),
        eq(mediaObjects.ownerKind, 'org'),
        eq(mediaObjects.ownerId, orgId),
        inArray(mediaObjects.status, [...LIVE]),
      ),
    );
    for (const row of rows) {
      let sha256 = row.sha256;
      if (!sha256) {
        sha256 = createHash('sha256')
          .update(await store.get(row.storageKey))
          .digest('hex');
        await db
          .update(mediaObjects)
          .set({ sha256, updatedAt: clock.now() })
          .where(and(eq(mediaObjects.id, row.id), isNull(mediaObjects.sha256)));
      }
      out.set(row.id, { contentType: row.contentType, sizeBytes: row.sizeBytes, sha256 });
    }
    return out;
  }

  /** Owned photos of a purpose, with links to their EXIF-free variants once processed. */
  async function variantLinks(
    purpose: Purpose,
    ownerKind: 'user' | 'org',
    ownerId: string,
    ids: readonly string[],
  ) {
    if (ids.length === 0) return [];
    const rows = await claimed(
      and(
        inArray(mediaObjects.id, [...ids]),
        eq(mediaObjects.purpose, purpose),
        eq(mediaObjects.ownerKind, ownerKind),
        eq(mediaObjects.ownerId, ownerId),
        inArray(mediaObjects.status, [...LIVE]),
      ),
    );
    return Promise.all(
      rows.map(async (row) => {
        const ready = row.status === 'ready';
        const thumb = row.variants?.['thumb'];
        const medium = row.variants?.['medium'];
        return {
          id: row.id,
          ready: ready && Boolean(thumb && medium),
          thumbUrl: ready && thumb ? await urlFor(row, thumb) : null,
          mediumUrl: ready && medium ? await urlFor(row, medium) : null,
        };
      }),
    );
  }

  async function deleteObjects(row: MediaObject) {
    for (const key of [row.storageKey, ...Object.values(row.variants ?? {})])
      await store.delete(key);
    if (row.purpose === 'generated_pdf') await store.delete(`${row.storageKey}.html`);
  }

  async function remove(row: MediaObject) {
    await deleteObjects(row);
    await db
      .update(mediaObjects)
      .set({ status: 'deleted', updatedAt: clock.now() })
      .where(eq(mediaObjects.id, row.id));
  }

  /**
   * Deletes a row's objects and marks it deleted, if `still` holds under a row lock; within the
   * caller's transaction when given (as a savepoint), so its own locks stay held meanwhile.
   */
  async function sweepRow(id: string, still: SQL | undefined, within?: Tx): Promise<boolean> {
    return (within ?? db).transaction(async (tx) => {
      const [row] = await tx
        .select()
        .from(mediaObjects)
        .where(and(eq(mediaObjects.id, id), still))
        .for('update');
      if (!row) return false;
      // Objects first: a failed delete rolls back and the next sweep tries again.
      await deleteObjects(row);
      await tx
        .update(mediaObjects)
        .set({ status: 'deleted', updatedAt: clock.now() })
        .where(eq(mediaObjects.id, id));
      return true;
    });
  }

  /** Platform-owned public files of a purpose by id, with public URLs once ready (taken). */
  async function platformPublic(
    purpose: 'catalogue_image' | 'product_texture',
    ids: readonly string[],
  ) {
    if (ids.length === 0) return [];
    const rows = await claimed(
      and(
        inArray(mediaObjects.id, [...ids]),
        eq(mediaObjects.purpose, purpose),
        eq(mediaObjects.ownerKind, 'platform'),
        ne(mediaObjects.status, 'deleted'),
      ),
    );
    return Promise.all(
      rows.map(async (row) => {
        const ready = row.status === 'ready';
        const variants: Record<string, string> = {};
        if (ready) {
          for (const [name, key] of Object.entries(row.variants ?? {}))
            variants[name] = await urlFor(row, key);
        }
        return {
          id: row.id,
          ready,
          url: ready ? await urlFor(row, row.storageKey) : null,
          variants,
        };
      }),
    );
  }

  return {
    async requestUpload(principal: Principal, input: UploadRequest) {
      checkFits(input);
      if (principal.kind === 'service') {
        throw new AppError('FORBIDDEN', 403, 'Services do not upload files.');
      }
      const owner = ownerFor(principal, input.purpose, input.orgId);
      await checkAllowance(owner, principal.userId, input.sizeBytes);

      const now = clock.now();
      const id = newId('med');
      const key = storageKey(input.purpose, id, now);
      const signed = await store.presignPut(
        key,
        input.contentType,
        input.sizeBytes,
        UPLOAD_TTL_SECONDS,
      );
      // Kept for the purpose's retention, read now and kept as the expiry (configuration.md C3);
      // otherwise until a module takes it (R1-52).
      const days = retentionOf(input.purpose) ?? UNATTACHED_DAYS;
      await db.insert(mediaObjects).values({
        id,
        purpose: input.purpose,
        ownerKind: owner.kind,
        ownerId: owner.id,
        storageKey: key,
        contentType: input.contentType,
        sizeBytes: input.sizeBytes,
        status: 'pending',
        expiresAt: new Date(now.getTime() + days * DAY_MS),
        createdBy: principal.userId,
        createdAt: now,
        updatedAt: now,
      });
      return { id, upload: signed };
    },

    /**
     * I3: the object exists and matches what was signed, its first bytes included (R1-52), or it
     * is deleted and refused.
     */
    async complete(principal: Principal, id: string, requestId?: string) {
      const row = await load(id);
      if (principal.kind === 'service' || row.createdBy !== principal.userId) throw notFound();
      if (row.status !== 'pending') return row;
      const stored = await store.head(row.storageKey);
      if (!stored)
        throw new AppError('MEDIA_NOT_UPLOADED', 409, 'The file has not been uploaded yet.');
      const matches =
        stored.sizeBytes === row.sizeBytes &&
        stored.contentType === row.contentType &&
        hasSignature(row.contentType, await store.peek(row.storageKey, SIGNATURE_BYTES)) &&
        (!scannedWhole(row.contentType) ||
          isPlainText(await store.peek(row.storageKey, row.sizeBytes)));
      if (!matches) {
        await remove(row);
        throw new AppError(
          'MEDIA_MISMATCH',
          422,
          'The uploaded file differs from what was signed.',
        );
      }
      const variants = hasVariants(row.purpose, row.contentType);
      return db.transaction(async (tx) => {
        const [updated] = await tx
          .update(mediaObjects)
          .set({ status: variants ? 'uploaded' : 'ready', updatedAt: clock.now() })
          .where(and(eq(mediaObjects.id, id), eq(mediaObjects.status, 'pending')))
          .returning();
        if (updated && variants) {
          await enqueueEvent(
            tx,
            MediaObjectUploadedV1,
            {
              data: {
                mediaId: id,
                purpose: row.purpose,
                contentType: row.contentType,
                storageKey: row.storageKey,
                variantKeys: variantKeys(row.storageKey),
              },
              producer: 'core-api',
              ...(requestId ? { requestId } : {}),
            },
            clock,
          );
        }
        return updated ?? (await load(id));
      });
    },

    /**
     * Metadata and, once ready, short-lived URLs for the original and its variants (I4). Staff
     * reading a private file leave an audit row (R1-52).
     */
    async read(principal: Principal, id: string, requestId?: string) {
      const row = await load(id);
      if (!canRead(principal, row)) throw notFound();
      if (principal.kind === 'staff' && PURPOSES[row.purpose].visibility === 'private') {
        await writeAudit(
          db,
          {
            actor: { type: 'staff', id: principal.userId },
            action: 'media.object.read',
            aggregate: { type: 'media_object', id: row.id },
            after: { purpose: row.purpose, ownerKind: row.ownerKind },
            ...(requestId ? { requestId } : {}),
          },
          clock,
        );
      }
      const ready = row.status === 'ready';
      const variants: Record<string, string> = {};
      if (ready) {
        for (const [name, key] of Object.entries(row.variants ?? {}))
          variants[name] = await urlFor(row, key);
      }
      return { media: row, url: ready ? await urlFor(row, row.storageKey) : null, variants };
    },

    /**
     * For Projects: which of `ids` are this user's uploaded site photos (projects.md §6). Ids that
     * are not are left out, so a request cannot attach someone else's file.
     */
    sitePhotosOf: (userId: string, ids: readonly string[]) =>
      liveIds(
        ids,
        and(
          eq(mediaObjects.purpose, 'site_photo'),
          eq(mediaObjects.ownerKind, 'user'),
          eq(mediaObjects.ownerId, userId),
        ),
      ),

    /**
     * For Aftersales (warranties.md §4): which of `ids` are this user's own live uploaded
     * documents (`attachment`), so a warranty cannot carry someone else's file. Claims nothing:
     * a refused save leaves the upload to expire as any unclaimed one does.
     */
    async attachmentsOf(userId: string, ids: readonly string[]): Promise<Set<string>> {
      if (ids.length === 0) return new Set();
      const rows = await db
        .select({ id: mediaObjects.id })
        .from(mediaObjects)
        .where(and(inArray(mediaObjects.id, [...ids]), ownAttachment(userId)));
      return new Set(rows.map((row) => row.id));
    },

    /** The same files, kept past the unclaimed-upload expiry once the caller saved them. */
    async claimAttachments(userId: string, ids: readonly string[]): Promise<void> {
      if (ids.length > 0) await liveIds(ids, ownAttachment(userId));
    },

    /**
     * For Projects' requests (projects.md §15, TP-11 G13-F2): which of `ids` are this person's own
     * live documents (`attachment` PDFs) or site photos, taken. Projects shows them to the vendors
     * it invites, a photo through its EXIF-free variant (I5); an `attachment` image has none and
     * would show as uploaded, so it is left out.
     */
    customerFilesOf: (userId: string, ids: readonly string[]) =>
      liveIds(
        ids,
        and(
          eq(mediaObjects.ownerKind, 'user'),
          eq(mediaObjects.ownerId, userId),
          or(
            eq(mediaObjects.purpose, 'site_photo'),
            and(
              eq(mediaObjects.purpose, 'attachment'),
              eq(mediaObjects.contentType, 'application/pdf'),
            ),
          ),
        ),
      ),

    /**
     * For Projects' quote versions (projects.md §15, TP-11): which of `ids` are the organisation's
     * own live quote attachments, taken, each with its type, size and SHA-256. The hash is worked
     * out from the stored bytes the first time and kept, so the contract's Annexure C names the
     * exact file. Others are left out.
     */
    quoteAttachmentsOf: (orgId: string, ids: readonly string[]) =>
      hashedFilesOf('quote_attachment', orgId, ids),

    /**
     * For Design (design-architecture.md DA5, TX-01): which of `ids` are the organisation's own
     * live `design_file` uploads, taken, each with its type, size and SHA-256 (worked out from the
     * stored bytes the first time and kept), so a submitted version names the exact files.
     */
    designFilesOf: (orgId: string, ids: readonly string[]) =>
      hashedFilesOf('design_file', orgId, ids),

    /**
     * For Commerce (materials-orders.md Q3): proof photos Ops staff uploaded for a seller they
     * act for; staff uploads belong to the platform.
     */
    platformProofPhotosOf: (ids: readonly string[]) =>
      liveIds(
        ids,
        and(eq(mediaObjects.purpose, 'proof_photo'), eq(mediaObjects.ownerKind, 'platform')),
      ),

    /**
     * For Projects' inspection reports (field-mode.md F4): site photos (and drawn signatures)
     * Ops staff uploaded, or the project's own customer did. Others are left out, so a report
     * cannot carry someone else's file to the vendors who read it.
     */
    inspectionPhotosOf: (customerId: string, ids: readonly string[]) =>
      liveIds(
        ids,
        and(
          eq(mediaObjects.purpose, 'site_photo'),
          or(
            eq(mediaObjects.ownerKind, 'platform'),
            and(eq(mediaObjects.ownerKind, 'user'), eq(mediaObjects.ownerId, customerId)),
          ),
        ),
      ),

    /**
     * For Projects' inspection report PDF (inspection-reports.md §6): a site photo's EXIF-free
     * `thumb` variant, or undefined when it is not ready or cannot be read (the PDF says so).
     */
    async sitePhotoThumb(id: string): Promise<Uint8Array | undefined> {
      const row = await load(id).catch(() => undefined);
      const key = row?.variants?.['thumb'];
      if (!row || row.purpose !== 'site_photo' || row.status !== 'ready' || !key) return undefined;
      return store.get(key).catch(() => undefined);
    },

    /** Catalogue images adopted for an accept that then failed: deleted, never shown (O5). */
    async discardAdopted(ids: readonly string[]): Promise<void> {
      for (const id of ids) {
        const row = await load(id).catch(() => undefined);
        if (row?.purpose === 'catalogue_image' && row.ownerKind === 'platform') await remove(row);
      }
    },

    /**
     * For an AI suggestion of a product's details (listing-extraction.md §6): the organisation's
     * own product brochure, ready, as its bytes; undefined for anything else. Kept for its
     * purpose's week either way.
     */
    async brochureOf(orgId: string, id: string): Promise<Uint8Array | undefined> {
      const [row] = await db
        .select()
        .from(mediaObjects)
        .where(
          and(
            eq(mediaObjects.id, id),
            eq(mediaObjects.purpose, 'product_brochure'),
            eq(mediaObjects.ownerKind, 'org'),
            eq(mediaObjects.ownerId, orgId),
            eq(mediaObjects.status, 'ready'),
          ),
        );
      return row ? store.get(row.storageKey) : undefined;
    },

    /**
     * For Commerce's invoice matching (invoice-matching.md M6): which of `ids` are the
     * organisation's own live supplier documents, taken (kept with the record that names them).
     */
    supplierInvoicesOf: (orgId: string, ids: readonly string[]) =>
      liveIds(
        ids,
        and(
          eq(mediaObjects.purpose, 'supplier_invoice'),
          eq(mediaObjects.ownerKind, 'org'),
          eq(mediaObjects.ownerId, orgId),
        ),
      ),

    /**
     * For Commerce's material certificates (material-proof.md P1): which of `ids` are the
     * organisation's own live certificate files, taken (kept with the certificate that names them).
     */
    materialCertificatesOf: (orgId: string, ids: readonly string[]) =>
      liveIds(
        ids,
        and(
          eq(mediaObjects.purpose, 'material_certificate'),
          eq(mediaObjects.ownerKind, 'org'),
          eq(mediaObjects.ownerId, orgId),
        ),
      ),

    /**
     * For Network's brand letters (buyer-extras.md DL8): which of `ids` are the organisation's
     * own live letter files, taken (kept with the letter that names them).
     */
    brandLettersOf: (orgId: string, ids: readonly string[]) =>
      liveIds(
        ids,
        and(
          eq(mediaObjects.purpose, 'brand_letter'),
          eq(mediaObjects.ownerKind, 'org'),
          eq(mediaObjects.ownerId, orgId),
        ),
      ),

    /**
     * For an AI reading of a supplier document (invoice-matching.md M9): the organisation's own
     * upload; undefined for anything else. A PDF is read as uploaded; a photo through its
     * EXIF-free `medium` variant, never the original (I5: it may carry the place it was taken),
     * and `processing` until that variant is made. Not taken here: a file only read expires as
     * untaken unless a document names it.
     */
    async supplierInvoiceOf(
      orgId: string,
      id: string,
    ): Promise<{ bytes: Uint8Array; contentType: string } | 'processing' | undefined> {
      const [row] = await db
        .select()
        .from(mediaObjects)
        .where(
          and(
            eq(mediaObjects.id, id),
            eq(mediaObjects.purpose, 'supplier_invoice'),
            eq(mediaObjects.ownerKind, 'org'),
            eq(mediaObjects.ownerId, orgId),
            inArray(mediaObjects.status, [...LIVE]),
          ),
        );
      if (!row) return undefined;
      if (!hasVariants(row.purpose, row.contentType)) {
        return { bytes: await store.get(row.storageKey), contentType: row.contentType };
      }
      const medium = row.status === 'ready' ? row.variants?.['medium'] : undefined;
      if (!medium) return 'processing';
      // Every variant is a WebP (purposes.ts `variantKeys`).
      return { bytes: await store.get(medium), contentType: 'image/webp' };
    },

    /**
     * For an AI suggestion (listing-extraction.md §6): which of `ids` are the organisation's own
     * product photos (`known`), and for each processed one its EXIF-free `medium` variant (I5) and
     * measurements, in the order asked. Not taken here: a photo used only for a suggestion expires
     * as untaken unless a proposal takes it.
     */
    async extractionPhotos(orgId: string, ids: readonly string[]) {
      const images: { id: string; bytes: Uint8Array; quality: ImageQuality | null }[] = [];
      if (ids.length === 0) return { known: new Set<string>(), images };
      const rows = await db
        .select()
        .from(mediaObjects)
        .where(
          and(
            inArray(mediaObjects.id, [...ids]),
            eq(mediaObjects.purpose, 'product_photo'),
            eq(mediaObjects.ownerKind, 'org'),
            eq(mediaObjects.ownerId, orgId),
            inArray(mediaObjects.status, [...LIVE]),
          ),
        );
      const byId = new Map(rows.map((row) => [row.id, row]));
      for (const id of ids) {
        const row = byId.get(id);
        const key = row?.status === 'ready' ? row.variants?.['medium'] : undefined;
        if (!row || !key) continue;
        images.push({ id, bytes: await store.get(key), quality: row.quality });
      }
      return { known: new Set(byId.keys()), images };
    },

    /** The measurements of these product photos (listing-extraction.md §6); null when unmeasured. */
    async photoQualities(ids: readonly string[]): Promise<Map<string, ImageQuality | null>> {
      if (ids.length === 0) return new Map();
      const rows = await db
        .select({ id: mediaObjects.id, quality: mediaObjects.quality })
        .from(mediaObjects)
        .where(
          and(
            inArray(mediaObjects.id, [...ids]),
            eq(mediaObjects.purpose, 'product_photo'),
            ne(mediaObjects.status, 'deleted'),
          ),
        );
      return new Map(rows.map((row) => [row.id, row.quality]));
    },

    /** A seller's own product photos among `ids` (operations-gaps.md §3), taken. */
    productPhotosOf: (orgId: string, ids: readonly string[]) =>
      liveIds(
        ids,
        and(
          eq(mediaObjects.purpose, 'product_photo'),
          eq(mediaObjects.ownerKind, 'org'),
          eq(mediaObjects.ownerId, orgId),
        ),
      ),

    /**
     * O5: each product photo made into a new public catalogue image, in order, from its EXIF-free
     * medium variant (never the original, which may carry the place it was taken). A photo whose
     * variants are not made yet refuses the lot.
     */
    async adoptProductPhotos(ids: readonly string[], createdBy: string): Promise<string[]> {
      const made: string[] = [];
      try {
        for (const id of ids) {
          const row = await load(id);
          const medium = row.variants?.medium;
          if (row.purpose !== 'product_photo' || row.status !== 'ready' || !medium) {
            throw new AppError(
              'PHOTO_NOT_READY',
              409,
              'A photo is still being processed; try again.',
            );
          }
          const image = await this.ingest({
            purpose: 'catalogue_image',
            bytes: await store.get(medium),
            contentType: 'image/webp',
            createdBy,
          });
          made.push(image.id);
        }
      } catch (error) {
        // None of the lot is kept: the copies made so far go with the refusal.
        await this.discardAdopted(made);
        throw error;
      }
      return made;
    },

    /** A BOQ's file (boq.md B6): whether the id is the person's own live `boq_source` upload. */
    async boqSourceOwned(userId: string, id: string): Promise<boolean> {
      const owned = and(
        eq(mediaObjects.purpose, 'boq_source'),
        eq(mediaObjects.ownerKind, 'user'),
        eq(mediaObjects.ownerId, userId),
      );
      return (await liveIds([id], owned)).has(id);
    },

    /**
     * A BOQ's PDF (boq.md B9): the bytes of the person's own ready `boq_source` PDF, for the AI to
     * read into draft rows when they ask; undefined for anything else. The only read of a BOQ's
     * file on a server: a workbook or CSV is read in the buyer's browser (Q1).
     */
    async boqSourcePdfOf(userId: string, id: string): Promise<Uint8Array | undefined> {
      const [row] = await db
        .select()
        .from(mediaObjects)
        .where(
          and(
            eq(mediaObjects.id, id),
            eq(mediaObjects.purpose, 'boq_source'),
            eq(mediaObjects.ownerKind, 'user'),
            eq(mediaObjects.ownerId, userId),
            eq(mediaObjects.contentType, 'application/pdf'),
            eq(mediaObjects.status, 'ready'),
          ),
        );
      return row ? store.get(row.storageKey) : undefined;
    },

    /**
     * A BOQ's file (boq.md B6): the person's own `boq_source` upload, set to be deleted at `until`
     * by the sweep; false when it is not theirs, not that purpose, or gone. Its purpose is
     * `expirySetByModule`, so no later lookup clears the end set here.
     */
    async keepBoqSource(userId: string, id: string, until: Date): Promise<boolean> {
      const owned = and(
        eq(mediaObjects.purpose, 'boq_source'),
        eq(mediaObjects.ownerKind, 'user'),
        eq(mediaObjects.ownerId, userId),
      );
      const live = await liveIds([id], owned);
      if (!live.has(id)) return false;
      await db
        .update(mediaObjects)
        .set({ expiresAt: until, updatedAt: clock.now() })
        .where(and(eq(mediaObjects.id, id), owned));
      return true;
    },

    /**
     * A check-in's photos (crew-attendance.md C5): the business's own attendance photos among
     * `ids`, set to be deleted at `until` by the sweep. Their purpose is `expirySetByModule`, so
     * no later lookup clears the end set here.
     */
    async attendancePhotosOf(orgId: string, ids: readonly string[], until: Date) {
      const owned = and(
        eq(mediaObjects.purpose, 'attendance_photo'),
        eq(mediaObjects.ownerKind, 'org'),
        eq(mediaObjects.ownerId, orgId),
      );
      const live = await liveIds(ids, owned);
      if (live.size === 0) return live;
      await db
        .update(mediaObjects)
        .set({ expiresAt: until, updatedAt: clock.now() })
        .where(and(inArray(mediaObjects.id, [...live]), owned));
      return live;
    },

    /**
     * For an AI quote draft (ai-quote-drafts.md §2, Q1): which of these ids may go to the model
     * (`known`), and the bytes of each processed one's EXIF-free `medium` variant (I5), in the
     * order asked. Allowed are the project's own site photos (`projectPhotoIds`, which Projects
     * lists: the customer's and the inspection's) and the organisation's own proof photos taken for
     * the draft and attached to nothing (still untaken: R1-52's expiry is set), never a photo of
     * another job. Not taken here either: a photo used only for a draft expires as untaken. One
     * still processing, or unreadable, is known but has no image.
     */
    async draftPhotosForAi(
      orgId: string,
      ids: readonly string[],
      projectPhotoIds: readonly string[],
    ) {
      if (ids.length === 0) return { known: new Set<string>(), images: [] };
      const ofProject = ids.filter((id) => projectPhotoIds.includes(id));
      const rows = await db
        .select()
        .from(mediaObjects)
        .where(
          and(
            inArray(mediaObjects.id, [...ids]),
            inArray(mediaObjects.status, [...LIVE]),
            or(
              and(
                eq(mediaObjects.purpose, 'proof_photo'),
                eq(mediaObjects.ownerKind, 'org'),
                eq(mediaObjects.ownerId, orgId),
                isNotNull(mediaObjects.expiresAt),
              ),
              ofProject.length > 0
                ? and(eq(mediaObjects.purpose, 'site_photo'), inArray(mediaObjects.id, ofProject))
                : undefined,
            ),
          ),
        );
      const byId = new Map(rows.map((row) => [row.id, row]));
      const images: { id: string; bytes: Uint8Array; contentType: 'image/webp' }[] = [];
      for (const id of ids) {
        const key = byId.get(id)?.status === 'ready' ? byId.get(id)?.variants?.['medium'] : null;
        if (!key) continue;
        const bytes = await store.get(key).catch(() => undefined);
        if (bytes && bytes.length > 0) images.push({ id, bytes, contentType: 'image/webp' });
      }
      return { known: new Set(byId.keys()), images };
    },

    /**
     * For an AI quote draft (ai-quote-drafts.md §2, Q2): the organisation's own voice note, ready,
     * as its bytes and type; undefined for anything else. Kept for its purpose's week either way.
     */
    async voiceNoteOf(
      orgId: string,
      id: string,
    ): Promise<{ contentType: string; bytes: Uint8Array } | undefined> {
      const [row] = await db
        .select()
        .from(mediaObjects)
        .where(
          and(
            eq(mediaObjects.id, id),
            eq(mediaObjects.purpose, 'voice_note'),
            eq(mediaObjects.ownerKind, 'org'),
            eq(mediaObjects.ownerId, orgId),
            eq(mediaObjects.status, 'ready'),
          ),
        );
      if (!row) return undefined;
      return { contentType: row.contentType, bytes: await store.get(row.storageKey) };
    },

    /**
     * For Network's licences (service-licences.md SL6, TC-06): which of these ids are the
     * organisation's own live KYC documents.
     */
    kycDocumentsOf: (orgId: string, ids: readonly string[]) =>
      liveIds(
        ids,
        and(
          eq(mediaObjects.purpose, 'kyc_document'),
          eq(mediaObjects.ownerKind, 'org'),
          eq(mediaObjects.ownerId, orgId),
        ),
      ),

    /**
     * For Permits (permits.md PM5, TX-02): which of these ids are the business's own live
     * `permit_document` uploads, taken.
     */
    permitDocumentsOf: (orgId: string, ids: readonly string[]) =>
      liveIds(
        ids,
        and(
          eq(mediaObjects.purpose, 'permit_document'),
          eq(mediaObjects.ownerKind, 'org'),
          eq(mediaObjects.ownerId, orgId),
        ),
      ),

    /**
     * For Projects' drawing register (drawings-rfis.md D4): which of `ids` are the organisation's
     * own live `project_drawing` uploads, taken. Others are left out.
     */
    projectDrawingsOf: (orgId: string, ids: readonly string[]) =>
      liveIds(
        ids,
        and(
          eq(mediaObjects.purpose, 'project_drawing'),
          eq(mediaObjects.ownerKind, 'org'),
          eq(mediaObjects.ownerId, orgId),
        ),
      ),

    /**
     * For Projects' site safety (site-safety.md S4): which of `ids` are the organisation's own
     * live `safety_photo` uploads, taken. Others are left out.
     */
    safetyPhotosOf: (orgId: string, ids: readonly string[]) =>
      liveIds(
        ids,
        and(
          eq(mediaObjects.purpose, 'safety_photo'),
          eq(mediaObjects.ownerKind, 'org'),
          eq(mediaObjects.ownerId, orgId),
        ),
      ),

    /** For Projects: which of these ids are the vendor organisation's own proof photos. */
    proofPhotosOf: (orgId: string, ids: readonly string[]) =>
      liveIds(
        ids,
        and(
          eq(mediaObjects.purpose, 'proof_photo'),
          eq(mediaObjects.ownerKind, 'org'),
          eq(mediaObjects.ownerId, orgId),
        ),
      ),

    /**
     * For Projects and Commerce: links to files they show on their own routes, after their own
     * access check (projects.md §6). Those routes show one party's files to another, so a photo
     * links to its EXIF-free `medium` variant, never the original (I5, R1-52); documents have no
     * variants. Deleted files are left out; a file not yet ready has no link.
     */
    async urlsOf(ids: readonly string[]) {
      const out = new Map<string, { status: string; url: string | null }>();
      if (ids.length === 0) return out;
      const rows = await claimed(
        and(inArray(mediaObjects.id, [...ids]), ne(mediaObjects.status, 'deleted')),
      );
      for (const row of rows) {
        const key = hasVariants(row.purpose, row.contentType)
          ? row.variants?.['medium']
          : row.storageKey;
        const url = row.status === 'ready' && key ? await urlFor(row, key) : null;
        out.set(row.id, { status: row.status, url });
      }
      return out;
    },

    /**
     * For Network's portfolio (pro-app.md V7): which of these ids are the organisation's own
     * portfolio photos, and once processed, short-lived links to their EXIF-free variants (never
     * the original). Others are left out.
     */
    portfolioPhotosOf: (orgId: string, ids: readonly string[]) =>
      variantLinks('portfolio_photo', 'org', orgId, ids),

    /** For Reviews (reviews.md R7): the same for a user's own site photos on their review. */
    sitePhotoVariantsOf: (userId: string, ids: readonly string[]) =>
      variantLinks('site_photo', 'user', userId, ids),

    /**
     * For Catalogue: platform-owned catalogue images by id, with public URLs once ready. Ids that
     * are not such images are left out, so the caller can tell which ones it may not use.
     */
    publicImages: (ids: readonly string[]) => platformPublic('catalogue_image', ids),

    /** For Catalogue's visualiser (room-visualiser.md V3): platform-owned product textures, alike. */
    publicTextures: (ids: readonly string[]) => platformPublic('product_texture', ids),

    /**
     * For the own-photo visualiser (own-photo-visualiser.md §6): which of `ids` are this person's
     * own live room photos, with whether each is processed and when it is to be deleted.
     */
    async roomPhotos(userId: string, ids: readonly string[]) {
      const out = new Map<string, { ready: boolean; expiresAt: Date | null }>();
      if (ids.length === 0) return out;
      const rows = await db
        .select()
        .from(mediaObjects)
        .where(
          and(
            inArray(mediaObjects.id, [...ids]),
            eq(mediaObjects.purpose, 'room_photo'),
            eq(mediaObjects.ownerKind, 'user'),
            eq(mediaObjects.ownerId, userId),
            inArray(mediaObjects.status, [...LIVE]),
          ),
        );
      for (const row of rows) {
        out.set(row.id, { ready: row.status === 'ready', expiresAt: row.expiresAt });
      }
      return out;
    },

    /**
     * Short-lived links to the EXIF-free variants of this person's own room photos (R1, I4), for
     * them alone: the room's routes answer only its owner.
     */
    roomPhotoLinks: (userId: string, ids: readonly string[]) =>
      variantLinks('room_photo', 'user', userId, ids),

    /**
     * Queues surface finding on a processed room photo (§5), in the caller's transaction: workers
     * reads its medium variant, never the original. False when the photo is not ready yet.
     */
    async requestSegmentation(
      tx: Tx,
      input: { roomId: string; mediaId: string },
      requestId?: string,
    ): Promise<boolean> {
      const [row] = await tx
        .select()
        .from(mediaObjects)
        .where(
          and(
            eq(mediaObjects.id, input.mediaId),
            eq(mediaObjects.purpose, 'room_photo'),
            eq(mediaObjects.status, 'ready'),
          ),
        );
      const imageKey = row?.variants?.['medium'];
      if (!imageKey) return false;
      await enqueueEvent(
        tx,
        MediaSegmentationRequestedV1,
        {
          data: { roomId: input.roomId, mediaId: input.mediaId, imageKey },
          producer: 'core-api',
          ...(requestId ? { requestId } : {}),
        },
        clock,
      );
      return true;
    },

    /**
     * When these room photos are deleted (R2): never while saved to a board (null), else the end
     * their upload set. Within the caller's transaction when given.
     */
    async keepRoomPhotos(ids: readonly string[], until: Date | null, within?: Tx): Promise<void> {
      if (ids.length === 0) return;
      await (within ?? db)
        .update(mediaObjects)
        .set({ expiresAt: until, updatedAt: clock.now() })
        .where(
          and(
            inArray(mediaObjects.id, [...ids]),
            eq(mediaObjects.purpose, 'room_photo'),
            ne(mediaObjects.status, 'deleted'),
          ),
        );
    },

    /**
     * Deletes room photos now (the owner's delete, or their room's end): objects, then the row.
     * Within the caller's transaction when given, so the rooms' job deletes under the room's lock.
     */
    async deleteRoomPhotos(ids: readonly string[], within?: Tx): Promise<number> {
      let deleted = 0;
      for (const id of ids) {
        const still = and(
          eq(mediaObjects.purpose, 'room_photo'),
          ne(mediaObjects.status, 'deleted'),
        );
        if (await sweepRow(id, still, within)) deleted += 1;
      }
      return deleted;
    },

    /**
     * Workers made the variants at the keys core-api chose; each must exist before it is recorded.
     * A file marked failed still takes them when the job's retry lands late.
     */
    async recordVariants(id: string, quality?: ImageQuality) {
      const row = await load(id);
      if (row.status === 'ready') {
        // A late delivery may bring the measurements a ready image lacks; never replaces them.
        if (!quality || row.quality) return row;
        const [measured] = await db
          .update(mediaObjects)
          .set({ quality, updatedAt: clock.now() })
          .where(and(eq(mediaObjects.id, id), isNull(mediaObjects.quality)))
          .returning();
        if (measured) await recorded(id);
        return measured ?? row;
      }
      if (row.status !== 'uploaded' && row.status !== 'failed') {
        throw new AppError('INVALID_TRANSITION', 409, `A ${row.status} file takes no variants.`);
      }
      const variants = variantKeys(row.storageKey);
      for (const key of Object.values(variants)) {
        if (!(await store.head(key))) {
          throw new AppError('MEDIA_VARIANT_MISSING', 409, 'A variant has not been written yet.');
        }
      }
      const [updated] = await db
        .update(mediaObjects)
        .set({ status: 'ready', variants, ...(quality ? { quality } : {}), updatedAt: clock.now() })
        .where(eq(mediaObjects.id, id))
        .returning();
      await recorded(id);
      return updated ?? row;
    },

    /**
     * A file a provider sent core-api rather than a person uploading it (logistics.md Q7: a
     * carrier's proof-of-delivery photo). Checked as an upload is (I2, I3: purpose, type, size
     * and first bytes), stored as the platform's, and taken at once by the module that asked.
     */
    async ingest(
      input: { purpose: Purpose; bytes: Uint8Array; contentType: string; createdBy: string },
      requestId?: string,
    ): Promise<MediaObject> {
      checkFits({
        purpose: input.purpose,
        contentType: input.contentType,
        sizeBytes: input.bytes.length,
      });
      if (!hasSignature(input.contentType, input.bytes.subarray(0, SIGNATURE_BYTES))) {
        throw new AppError('MEDIA_MISMATCH', 422, 'The file is not what its type says.');
      }
      const now = clock.now();
      const id = newId('med');
      const key = storageKey(input.purpose, id, now);
      await store.put(key, input.bytes, input.contentType);
      const variants = hasVariants(input.purpose, input.contentType);
      // A purpose with a retention keeps it as for an upload (a KYC document sent on WhatsApp,
      // whatsapp-onboarding.md W6); the others are taken at once and kept.
      const days = retentionOf(input.purpose);
      return db.transaction(async (tx) => {
        const [row] = await tx
          .insert(mediaObjects)
          .values({
            id,
            purpose: input.purpose,
            ownerKind: 'platform',
            ownerId: '',
            storageKey: key,
            contentType: input.contentType,
            sizeBytes: input.bytes.length,
            status: variants ? 'uploaded' : 'ready',
            expiresAt: days === null ? null : new Date(now.getTime() + days * DAY_MS),
            createdBy: input.createdBy,
            createdAt: now,
            updatedAt: now,
          })
          .returning();
        if (variants) {
          await enqueueEvent(
            tx,
            MediaObjectUploadedV1,
            {
              data: {
                mediaId: id,
                purpose: input.purpose,
                contentType: input.contentType,
                storageKey: key,
                variantKeys: variantKeys(key),
              },
              producer: 'core-api',
              ...(requestId ? { requestId } : {}),
            },
            clock,
          );
        }
        if (!row) throw new Error('insert returned no row');
        return row;
      });
    },

    /**
     * Platform-owned KYC documents a provider sent (a WhatsApp draft's photos) become the
     * organisation's that applied with them (whatsapp-onboarding.md W6): its owners and Ops'
     * `network:manage` read them; their expiry stays. Other objects are left alone.
     */
    async assignOwner(ids: readonly string[], orgId: string): Promise<number> {
      if (ids.length === 0) return 0;
      const moved = await db
        .update(mediaObjects)
        .set({ ownerKind: 'org', ownerId: orgId, updatedAt: clock.now() })
        .where(
          and(
            inArray(mediaObjects.id, [...ids]),
            eq(mediaObjects.purpose, 'kyc_document'),
            eq(mediaObjects.ownerKind, 'platform'),
            ne(mediaObjects.status, 'deleted'),
          ),
        )
        .returning({ id: mediaObjects.id });
      return moved.length;
    },

    /**
     * A PDF from self-contained HTML (T6): the HTML is stored next to the PDF's key. Within the
     * caller's transaction when given, so its own record of the request commits with it.
     */
    async requestDocument(
      input: {
        ownerKind: 'user' | 'org' | 'platform';
        ownerId: string;
        html: string;
        requestedBy: string;
      },
      requestId?: string,
      within?: Tx,
    ): Promise<MediaObject> {
      const now = clock.now();
      const id = newId('med');
      const key = storageKey('generated_pdf', id, now);
      await store.put(
        `${key}.html`,
        new TextEncoder().encode(input.html),
        'text/html; charset=utf-8',
      );
      const run = <T>(work: (tx: Tx) => Promise<T>) =>
        within ? work(within) : db.transaction(work);
      return run(async (tx) => {
        const [row] = await tx
          .insert(mediaObjects)
          .values({
            id,
            purpose: 'generated_pdf',
            ownerKind: input.ownerKind,
            ownerId: input.ownerKind === 'platform' ? '' : input.ownerId,
            storageKey: key,
            contentType: 'application/pdf',
            sizeBytes: 0,
            status: 'rendering',
            createdBy: input.requestedBy,
            createdAt: now,
            updatedAt: now,
          })
          .returning();
        await enqueueEvent(
          tx,
          MediaDocumentRequestedV1,
          {
            data: { mediaId: id, storageKey: key, htmlKey: `${key}.html` },
            producer: 'core-api',
            ...(requestId ? { requestId } : {}),
          },
          clock,
        );
        if (!row) throw new Error('insert returned no row');
        return row;
      });
    },

    /**
     * I6: the render job records the PDF's size and SHA-256; a repeat with the same hash is a
     * no-op. The HTML (names, the site's address) is deleted then: the PDF is the record (R1-52).
     */
    async recordRendered(id: string, input: { sha256: string }) {
      const row = await load(id);
      // A PDF's HTML, or an export's staged parts (data-rights.md §5): the stored file is the record.
      const dropHtml = async () => {
        if (row.purpose !== 'data_export') return store.delete(`${row.storageKey}.html`);
        for (const key of Object.values(row.variants ?? {})) await store.delete(key);
      };
      if (row.status === 'ready') {
        if (row.sha256 !== input.sha256) {
          throw new AppError('CONFLICT', 409, 'This document was already rendered differently.');
        }
        await dropHtml();
        return row;
      }
      if (row.status !== 'rendering') {
        throw new AppError(
          'INVALID_TRANSITION',
          409,
          `A ${row.status} file is not being rendered.`,
        );
      }
      // The size comes from the stored PDF itself, not from the caller.
      const stored = await store.head(row.storageKey);
      if (!stored || stored.contentType !== row.contentType) {
        throw new AppError('MEDIA_NOT_UPLOADED', 409, 'The rendered file is not stored yet.');
      }
      const [updated] = await db
        .update(mediaObjects)
        .set({
          status: 'ready',
          sizeBytes: stored.sizeBytes,
          sha256: input.sha256,
          ...(row.purpose === 'data_export' ? { variants: null } : {}),
          updatedAt: clock.now(),
        })
        .where(eq(mediaObjects.id, id))
        .returning();
      await dropHtml();
      return updated ?? row;
    },

    /**
     * One part of a person's export, kept until the bundle is made (data-rights.md §2). The key
     * names the request and the part, never the person.
     */
    async stageExportPart(requestRef: string, part: string, body: Uint8Array): Promise<string> {
      if (!PART_NAME.test(part) || !/^[a-z]+_[0-9A-Z]{26}$/.test(requestRef)) {
        throw new Error('invalid export part name');
      }
      const key = `private/data_export/staging/${requestRef}/${part}.json`;
      await store.put(key, body, 'application/json');
      return key;
    },

    /** Staged parts a closed request no longer needs. */
    async discardStaged(keys: readonly string[]): Promise<void> {
      for (const key of keys) {
        if (key.startsWith('private/data_export/staging/')) await store.delete(key);
      }
    },

    /**
     * The person's export as one zip, made by workers from the staged parts (data-rights.md §5).
     * The parts' keys wait in `variants` until the zip is recorded; the sweep deletes the zip at
     * `expiresAt`, and any parts with it.
     */
    async requestBundle(
      input: {
        ownerId: string;
        partKeys: Record<string, string>;
        requestedBy: string;
        expiresAt: Date;
      },
      requestId: string | undefined,
      tx: Tx,
    ): Promise<MediaObject> {
      const now = clock.now();
      const id = newId('med');
      const key = storageKey('data_export', id, now);
      const [row] = await tx
        .insert(mediaObjects)
        .values({
          id,
          purpose: 'data_export',
          ownerKind: 'user',
          ownerId: input.ownerId,
          storageKey: key,
          contentType: 'application/zip',
          sizeBytes: 0,
          status: 'rendering',
          variants: input.partKeys,
          expiresAt: input.expiresAt,
          createdBy: input.requestedBy,
          createdAt: now,
          updatedAt: now,
        })
        .returning();
      await enqueueEvent(
        tx,
        MediaBundleRequestedV1,
        {
          data: { mediaId: id, storageKey: key, partKeys: input.partKeys },
          producer: 'core-api',
          ...(requestId ? { requestId } : {}),
        },
        clock,
      );
      if (!row) throw new Error('insert returned no row');
      return row;
    },

    /** Where a bundle is: still being made, stored, or failed (a missing one counts as failed). */
    async bundleState(id: string): Promise<'rendering' | 'ready' | 'failed'> {
      const [row] = await db
        .select({ status: mediaObjects.status })
        .from(mediaObjects)
        .where(and(eq(mediaObjects.id, id), eq(mediaObjects.purpose, 'data_export')));
      if (row?.status === 'ready') return 'ready';
      return row?.status === 'rendering' ? 'rendering' : 'failed';
    },

    /**
     * Deletes uploads never completed within an hour, uploads no module took (UNATTACHED_DAYS)
     * and objects past their retention; marks images whose variants never came as failed.
     */
    async sweep(): Promise<number> {
      const now = clock.now();
      const failed = await db
        .update(mediaObjects)
        .set({ status: 'failed', updatedAt: now })
        .where(
          and(
            eq(mediaObjects.status, 'uploaded'),
            lt(mediaObjects.createdAt, new Date(now.getTime() - VARIANTS_DUE_MS)),
          ),
        )
        .returning({ id: mediaObjects.id });
      const due = or(
        and(
          ne(mediaObjects.status, 'deleted'),
          isNotNull(mediaObjects.expiresAt),
          lte(mediaObjects.expiresAt, now),
        ),
        and(
          eq(mediaObjects.status, 'pending'),
          lt(mediaObjects.createdAt, new Date(now.getTime() - ABANDONED_AFTER_MS)),
        ),
      );
      const rows = await db
        .select({ id: mediaObjects.id })
        .from(mediaObjects)
        .where(due)
        .limit(SWEEP_BATCH);
      let swept = 0;
      for (const { id } of rows) if (await sweepRow(id, due)) swept += 1;
      return failed.length + swept;
    },
  };
}

export type MediaService = ReturnType<typeof createMediaService>;
