// The own-photo visualiser's rooms (docs/design/own-photo-visualiser.md): a customer's own room
// photo (a private Media object) with the surfaces a segmentation provider found on it (asked of
// workers once the photo is processed), the surfaces the customer marked by hand, and the products
// laid there, saved to one of their boards. Only the owner reads or changes a room; anyone else's
// answers 404. Unsaved rooms and their photos are deleted at the end the upload set (R2).
import { writeAudit } from '@platform/db-kit';
import { AppError, newId, type Clock } from '@platform/kernel';
import type { Db, Tx } from '@platform/outbox';
import { and, asc, count, eq, isNull, lt, lte, sql } from 'drizzle-orm';
import {
  layoutOn,
  layoutProblems,
  MAX_ROOMS,
  roomSurfaceProblems,
  segmentationMachine,
  SWEEP_BATCH,
  usableFound,
  WAITING_RECHECK_MS,
  type FoundSurface,
  type LayoutEntry,
  type RoomSurface,
} from './rules';
import { ownRooms, type OwnRoom } from './schema';

/** What the rooms read and ask of Media and Boards; wired in app.ts. */
export interface OwnRoomPorts {
  /** Which of `ids` are this person's own live room photos, ready or not, and their ends. */
  photos(
    userId: string,
    ids: readonly string[],
  ): Promise<Map<string, { ready: boolean; expiresAt: Date | null }>>;
  /** Short-lived links to the photos' EXIF-free variants, for their owner. */
  links(
    userId: string,
    ids: readonly string[],
  ): Promise<{ id: string; ready: boolean; thumbUrl: string | null; mediumUrl: string | null }[]>;
  /** Queues surface finding on a processed photo in `tx`; false while it is not processed. */
  requestSegmentation(
    tx: Tx,
    input: { roomId: string; mediaId: string },
    requestId?: string,
  ): Promise<boolean>;
  /** Sets when the photos are deleted: never (null) while saved, else their upload's end. */
  keep(ids: readonly string[], until: Date | null, tx?: Tx): Promise<void>;
  /** Deletes the photos now; within `tx` when given. */
  deletePhotos(ids: readonly string[], tx?: Tx): Promise<number>;
  /** Whether the board is this person's own. */
  ownsBoard(ownerId: string, boardId: string): Promise<boolean>;
  /**
   * Holds the person's own board in `tx`, so its deletion waits for the save (and then unsaves
   * the room) or has happened already; false when it is not theirs or is gone (R2).
   */
  holdBoard(tx: Tx, ownerId: string, boardId: string): Promise<boolean>;
  /** Saves a laid product on the board; null when saved (or already there), else why not. */
  addToBoard(
    ownerId: string,
    boardId: string,
    item: { productSlug: string; sku: string | null },
  ): Promise<string | null>;
}

export interface Actor {
  id: string;
  requestId?: string | undefined;
}

export interface RoomPhoto {
  ready: boolean;
  thumbUrl: string | null;
  mediumUrl: string | null;
}

/** A laid product the board refused, with the board's code. */
export interface Skipped {
  productSlug: string;
  sku: string | null;
  code: string;
}

export interface RoomView {
  room: OwnRoom;
  photo: RoomPhoto;
}

const notFound = () => new AppError('NOT_FOUND', 404, 'No such room.');
const boardUnknown = () => new AppError('BOARD_UNKNOWN', 422, 'That is not one of your boards.');
const NO_PHOTO: RoomPhoto = { ready: false, thumbUrl: null, mediumUrl: null };

/** One owner's new rooms in turn: the same photo twice at once is one room, and R6 holds. */
const holdOwner = (tx: Tx, ownerId: string) =>
  tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`rooms.owner:${ownerId}`}))`);

/**
 * Whether the room can be saved with this layout: marked, the layout on its own surfaces (R5),
 * and not past its end unsaved, when it is the retention job's and its photo may be gone (R2).
 */
function checkSavable(room: OwnRoom, layout: readonly LayoutEntry[], now: Date): void {
  if (room.boardId === null && room.retainUntil.getTime() <= now.getTime()) throw notFound();
  if (room.surfaces.length === 0) {
    throw new AppError('ROOM_NOT_MARKED', 409, 'Mark the floor before saving the room.');
  }
  const problems = layoutProblems(layout, room.surfaces);
  if (problems.length > 0) {
    throw new AppError('LAYOUT_INVALID', 422, `The layout is not valid: ${problems[0]!.message}`, {
      problems,
    });
  }
}

export function createOwnRooms({
  db,
  clock,
  ports,
}: {
  db: Db;
  clock: Clock;
  ports: OwnRoomPorts;
}) {
  const audit = (
    exec: Pick<Db, 'insert'>,
    actor: Actor,
    action: string,
    id: string,
    after: unknown,
  ) =>
    writeAudit(
      exec,
      {
        actor: { type: 'user', id: actor.id },
        action,
        aggregate: { type: 'own_room', id },
        after,
        ...(actor.requestId ? { requestId: actor.requestId } : {}),
      },
      clock,
    );

  async function own(ownerId: string, roomId: string): Promise<OwnRoom> {
    const [room] = await db
      .select()
      .from(ownRooms)
      .where(and(eq(ownRooms.id, roomId), eq(ownRooms.ownerId, ownerId)));
    if (!room) throw notFound();
    return room;
  }

  /** The rooms with their photos' links, in the order given. */
  async function viewsOf(ownerId: string, rooms: readonly OwnRoom[]): Promise<RoomView[]> {
    const links = await ports.links(
      ownerId,
      rooms.map((r) => r.mediaId),
    );
    const byId = new Map(links.map((l) => [l.id, l]));
    return rooms.map((room) => {
      const link = byId.get(room.mediaId);
      return {
        room,
        photo: link
          ? { ready: link.ready, thumbUrl: link.thumbUrl, mediumUrl: link.mediumUrl }
          : NO_PHOTO,
      };
    });
  }

  const view = async (ownerId: string, room: OwnRoom) => (await viewsOf(ownerId, [room]))[0]!;

  /**
   * R4: asks for surface finding once the photo is processed, exactly once: the room moves from
   * `waiting` under its row lock in the transaction that queues the job.
   */
  async function photoReady(mediaId: string, requestId?: string): Promise<boolean> {
    return db.transaction(async (tx) => {
      const [room] = await tx
        .select()
        .from(ownRooms)
        .where(and(eq(ownRooms.mediaId, mediaId), eq(ownRooms.segmentation, 'waiting')))
        .for('update');
      if (!room) return false;
      const asked = await ports.requestSegmentation(tx, { roomId: room.id, mediaId }, requestId);
      if (!asked) return false;
      segmentationMachine.assert(room.segmentation, 'requested');
      await tx
        .update(ownRooms)
        .set({ segmentation: 'requested', updatedAt: clock.now() })
        .where(eq(ownRooms.id, room.id));
      return true;
    });
  }

  /** The laid products saved on the board; those it refuses are reported with its code (R5). */
  async function addProducts(
    ownerId: string,
    boardId: string,
    entries: readonly LayoutEntry[],
  ): Promise<{ added: number; skipped: Skipped[] }> {
    const skipped: Skipped[] = [];
    let added = 0;
    for (const entry of entries) {
      const code = await ports.addToBoard(ownerId, boardId, {
        productSlug: entry.productSlug,
        sku: entry.sku,
      });
      if (code) skipped.push({ productSlug: entry.productSlug, sku: entry.sku, code });
      else added += 1;
    }
    return { added, skipped };
  }

  /**
   * R2: an unsaved room past its end, deleted with its photo under the room's lock, so a save
   * waits and then finds it gone. The photo first: a failed delete rolls back and the next sweep
   * tries again.
   */
  async function expire(roomId: string, now: Date): Promise<boolean> {
    return db.transaction(async (tx) => {
      const [room] = await tx
        .select()
        .from(ownRooms)
        .where(
          and(eq(ownRooms.id, roomId), isNull(ownRooms.boardId), lte(ownRooms.retainUntil, now)),
        )
        .for('update');
      if (!room) return false;
      await ports.deletePhotos([room.mediaId], tx);
      await tx.delete(ownRooms).where(eq(ownRooms.id, roomId));
      return true;
    });
  }

  return {
    photoReady,

    /** A room for one of the person's own room photos; the same photo again returns its room. */
    async create(ownerId: string, mediaId: string, actor: Actor) {
      const photo = (await ports.photos(ownerId, [mediaId])).get(mediaId);
      if (!photo) {
        throw new AppError('MEDIA_UNKNOWN', 422, 'That is not a photo of your room.');
      }
      const created = await db.transaction(async (tx) => {
        await holdOwner(tx, ownerId);
        const [held] = await tx
          .select()
          .from(ownRooms)
          .where(and(eq(ownRooms.ownerId, ownerId), eq(ownRooms.mediaId, mediaId)));
        if (held) return { created: false, room: held };
        const [total] = await tx
          .select({ n: count() })
          .from(ownRooms)
          .where(eq(ownRooms.ownerId, ownerId));
        if ((total?.n ?? 0) >= MAX_ROOMS) {
          throw new AppError(
            'ROOMS_FULL',
            409,
            `You keep at most ${MAX_ROOMS} room photos; delete one first.`,
          );
        }
        const now = clock.now();
        const [room] = await tx
          .insert(ownRooms)
          .values({
            id: newId('orm'),
            ownerId,
            mediaId,
            segmentation: 'waiting',
            // The photo's own end, set from the register when it was uploaded (R2).
            retainUntil: photo.expiresAt ?? now,
            createdAt: now,
            updatedAt: now,
          })
          .returning();
        await audit(tx, actor, 'own_room.created', room!.id, { mediaId });
        return { created: true, room: room! };
      });
      // After the commit: if Media recorded the variants before this row existed, its hook found
      // no room, so the request is made here (R4); one of the two always sees the other.
      if (created.created && photo.ready) await photoReady(mediaId, actor.requestId);
      return {
        created: created.created,
        view: await view(ownerId, await own(ownerId, created.room.id)),
      };
    },

    /** The person's rooms, newest first; those saved to one board when it is given. */
    async list(ownerId: string, boardId?: string) {
      const rooms = await db
        .select()
        .from(ownRooms)
        .where(
          and(eq(ownRooms.ownerId, ownerId), boardId ? eq(ownRooms.boardId, boardId) : undefined),
        )
        .orderBy(asc(ownRooms.createdAt));
      return viewsOf(ownerId, rooms.reverse());
    },

    async get(ownerId: string, roomId: string) {
      return view(ownerId, await own(ownerId, roomId));
    },

    /** R3: the surfaces the customer marked (or confirmed), the floor among them; replaces any. */
    async mark(ownerId: string, roomId: string, surfaces: readonly RoomSurface[], actor: Actor) {
      const problems = roomSurfaceProblems(surfaces);
      if (problems.length > 0) {
        throw new AppError(
          'SURFACES_INVALID',
          422,
          `The marks are not valid: ${problems[0]!.message}`,
          { problems },
        );
      }
      const room = await db.transaction(async (tx) => {
        const [held] = await tx
          .select()
          .from(ownRooms)
          .where(and(eq(ownRooms.id, roomId), eq(ownRooms.ownerId, ownerId)))
          .for('update');
        if (!held) throw notFound();
        const [updated] = await tx
          .update(ownRooms)
          .set({
            surfaces: [...surfaces],
            layout: layoutOn(held.layout, surfaces),
            updatedAt: clock.now(),
          })
          .where(eq(ownRooms.id, roomId))
          .returning();
        await audit(tx, actor, 'own_room.marked', roomId, { surfaces: surfaces.length });
        return updated!;
      });
      return view(ownerId, room);
    },

    /**
     * R5: saves the room as laid to one of the person's boards: the laid products go on the board
     * too (those it refuses are reported), and the photo is kept while the room stays saved.
     */
    async save(
      ownerId: string,
      roomId: string,
      input: { boardId: string; layout: readonly LayoutEntry[] },
      actor: Actor,
    ) {
      checkSavable(await own(ownerId, roomId), input.layout, clock.now());
      if (!(await ports.ownsBoard(ownerId, input.boardId))) throw boardUnknown();
      const products = new Map(input.layout.map((e) => [`${e.productSlug}~${e.sku ?? ''}`, e]));
      const { added, skipped } = await addProducts(ownerId, input.boardId, [...products.values()]);
      const saved = await db.transaction(async (tx) => {
        // The board, then the room: the order a board's deletion takes them in. Held, the board
        // cannot go before this commits, and the room cannot meanwhile reach its end (R2).
        if (!(await ports.holdBoard(tx, ownerId, input.boardId))) throw boardUnknown();
        const [held] = await tx
          .select()
          .from(ownRooms)
          .where(and(eq(ownRooms.id, roomId), eq(ownRooms.ownerId, ownerId)))
          .for('update');
        if (!held) throw notFound();
        const now = clock.now();
        checkSavable(held, input.layout, now);
        const [updated] = await tx
          .update(ownRooms)
          .set({ boardId: input.boardId, savedAt: now, layout: [...input.layout], updatedAt: now })
          .where(eq(ownRooms.id, roomId))
          .returning();
        await ports.keep([held.mediaId], null, tx);
        await audit(tx, actor, 'own_room.saved', roomId, {
          boardId: input.boardId,
          products: products.size,
        });
        return updated!;
      });
      return { view: await view(ownerId, saved), added, skipped };
    },

    /** The owner deletes the room and its photo now, saved or not. */
    async remove(ownerId: string, roomId: string, actor: Actor): Promise<void> {
      const room = await own(ownerId, roomId);
      // The photo first: a failed delete leaves the room to try again.
      await ports.deletePhotos([room.mediaId]);
      await db.transaction(async (tx) => {
        await tx.delete(ownRooms).where(eq(ownRooms.id, roomId));
        await audit(tx, actor, 'own_room.deleted', roomId, { saved: room.boardId !== null });
      });
    },

    /**
     * A board deleted (in its transaction): its rooms are no longer saved, so they and their
     * photos fall back to the end their upload set, which may already have passed (R2).
     */
    async boardRemoved(tx: Tx, boardId: string): Promise<void> {
      const rooms = await tx
        .update(ownRooms)
        .set({ boardId: null, savedAt: null, updatedAt: clock.now() })
        .where(eq(ownRooms.boardId, boardId))
        .returning();
      for (const room of rooms) await ports.keep([room.mediaId], room.retainUntil, tx);
    },

    /**
     * R4: what the provider found (workers). Usable surfaces are kept, the rest dropped; an answer
     * after the first, or for a room no longer asked, changes nothing. A deleted room is 404.
     */
    async recordFound(roomId: string, found: readonly FoundSurface[]): Promise<void> {
      await db.transaction(async (tx) => {
        const [room] = await tx
          .select()
          .from(ownRooms)
          .where(eq(ownRooms.id, roomId))
          .for('update');
        if (!room) throw notFound();
        if (room.segmentation !== 'requested') return;
        const kept = usableFound(found);
        const next = kept.length > 0 ? 'found' : 'none';
        segmentationMachine.assert(room.segmentation, next);
        await tx
          .update(ownRooms)
          .set({ segmentation: next, found: kept, updatedAt: clock.now() })
          .where(eq(ownRooms.id, roomId));
      });
    },

    /**
     * The retention job (R2), on the injected clock: unsaved rooms past their end are deleted
     * with their photos; rooms still waiting a while for their photo are asked about again.
     */
    async sweep(): Promise<number> {
      const now = clock.now();
      const due = await db
        .select({ id: ownRooms.id })
        .from(ownRooms)
        .where(and(isNull(ownRooms.boardId), lte(ownRooms.retainUntil, now)))
        .limit(SWEEP_BATCH);
      let done = 0;
      for (const { id } of due) if (await expire(id, now)) done += 1;
      const waiting = await db
        .select({ mediaId: ownRooms.mediaId })
        .from(ownRooms)
        .where(
          and(
            eq(ownRooms.segmentation, 'waiting'),
            lt(ownRooms.createdAt, new Date(now.getTime() - WAITING_RECHECK_MS)),
          ),
        )
        .limit(SWEEP_BATCH);
      for (const { mediaId } of waiting) if (await photoReady(mediaId)) done += 1;
      return done;
    },
  };
}

export type OwnRooms = ReturnType<typeof createOwnRooms>;
