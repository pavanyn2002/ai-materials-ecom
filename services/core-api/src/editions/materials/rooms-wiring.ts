// The own-photo visualiser's rooms (docs/design/own-photo-visualiser.md). Wired by the composition
// root (app.ts, R3-41); moved here from app.ts unchanged.
import type { ZodApp } from '@platform/http';
import { AppError } from '@platform/kernel';
import { createBoards } from '../../modules/boards';
import { createMediaService } from '../../modules/media';
import { createOwnRooms, type OwnRoomPorts, registerOwnRoomRoutes } from '../../modules/rooms';
import type { Wiring } from '../../module-bag';

/** What the own-photo visualiser's rooms ask of Media and Boards (own-photo-visualiser.md §6). */
export function ownRoomPorts(
  media: ReturnType<typeof createMediaService>,
  boards: ReturnType<typeof createBoards>,
): OwnRoomPorts {
  return {
    photos: (userId, ids) => media.roomPhotos(userId, ids),
    links: (userId, ids) => media.roomPhotoLinks(userId, ids),
    requestSegmentation: (tx, input, requestId) => media.requestSegmentation(tx, input, requestId),
    keep: (ids, until, tx) => media.keepRoomPhotos(ids, until, tx),
    deletePhotos: (ids, tx) => media.deleteRoomPhotos(ids, tx),
    holdBoard: (tx, ownerId, boardId) => boards.hold(tx, ownerId, boardId),
    async ownsBoard(ownerId, boardId) {
      const board = await boards.get(ownerId, boardId).catch((error: unknown) => {
        if (error instanceof AppError && error.code === 'NOT_FOUND') return undefined;
        throw error;
      });
      return board !== undefined;
    },
    async addToBoard(ownerId, boardId, item) {
      try {
        await boards.addItem(ownerId, boardId, item, { id: ownerId });
        return null;
      } catch (error) {
        if (error instanceof AppError && error.status < 500) return error.code;
        throw error;
      }
    },
  };
}

/** What roomsCore adds to the module bag. */
export interface RoomsCoreModules {
  rooms: ReturnType<typeof createOwnRooms>;
}

export function roomsCore({ deps, m }: Wiring): RoomsCoreModules {
  // The own-photo visualiser's rooms (docs/design/own-photo-visualiser.md): Media keeps the photos,
  // Boards the products and the board a room is saved to.
  const rooms = createOwnRooms({
    db: deps.db,
    clock: deps.clock,
    ports: ownRoomPorts(m.media, m.boards),
  });
  return {
    rooms,
  };
}

export function roomsRoutes(app: ZodApp, { m }: Wiring): void {
  // The own-photo visualiser's rooms (docs/design/own-photo-visualiser.md §4).
  registerOwnRoomRoutes(app, m.rooms);
}
