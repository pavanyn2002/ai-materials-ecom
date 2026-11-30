'use server';
// The own-photo visualiser's actions (docs/design/own-photo-visualiser.md §6): the signed-in
// customer's room from their uploaded photo, read while its photo is processed and its surfaces
// found, marked by hand, saved to a board with what is laid (and the products on it), or deleted.
// Each acts as the customer through core-api, which answers only their own rooms (R1). Inputs are
// checked here as well, and anything else reads as a failure the visualiser words.
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { discoverBoards } from '../../i18n/messages/discover-boards';
import { getT } from '../../i18n/server';
import { errorCode } from '../../lib/account/messages';
import { coreApi, sessionToken } from '../../lib/account/session';
import { BOARD_ID, boardName } from '../../lib/storefront/boards';
import { shopReturnPath, withQuery } from '../../lib/storefront/paths';
import { ownRoomOf, type OwnRoom } from '../../lib/visualiser/own-room';

const ROOM_ID = /^orm_[0-9A-HJKMNP-TV-Z]{26}$/;
const MEDIA_ID = /^med_[0-9A-HJKMNP-TV-Z]{26}$/;

/** core-api's error code, or `failed` for anything it did not name. */
function codeOf(error: unknown): string {
  const code = errorCode(error);
  return code === 'GENERIC' ? 'failed' : code;
}

export type RoomAnswer = { ok: true; room: OwnRoom } | { ok: false; code: string };

const Surfaces = z
  .array(
    z.object({
      key: z.string().regex(/^[a-z][a-z0-9_]{0,29}$/),
      label: z.string().min(1).max(40),
      kind: z.enum(['floor', 'wall']),
      materials: z.array(z.enum(['tile', 'laminate', 'wallpaper', 'paint'])).min(1),
      corners: z.array(z.array(z.number().min(0).max(1)).length(2)).length(4),
      widthMm: z.number().int(),
      heightMm: z.number().int(),
    }),
  )
  .min(1)
  .max(6);

const Layout = z
  .array(
    z.object({
      surfaceKey: z.string().regex(/^[a-z][a-z0-9_]{0,29}$/),
      productSlug: z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/),
      sku: z
        .string()
        .regex(/^[A-Z0-9][A-Z0-9-]{2,39}$/)
        .nullable(),
    }),
  )
  .min(1)
  .max(6);

async function asCustomer(
  call: (
    api: ReturnType<typeof coreApi>,
  ) => Promise<{ data?: unknown; error?: unknown; response: Response }>,
): Promise<RoomAnswer> {
  const token = await sessionToken();
  if (!token) return { ok: false, code: 'signed_out' };
  try {
    const { data, error, response } = await call(coreApi(token));
    if (response.status === 401) return { ok: false, code: 'signed_out' };
    const room = ownRoomOf(data);
    return room ? { ok: true, room } : { ok: false, code: codeOf(error) };
  } catch {
    return { ok: false, code: 'failed' };
  }
}

/** A room for the photo just uploaded (the same photo again returns its room). */
export async function createOwnRoom(mediaId: string): Promise<RoomAnswer> {
  if (!MEDIA_ID.test(mediaId)) return { ok: false, code: 'failed' };
  return asCustomer((api) => api.POST('/v1/me/rooms', { body: { mediaId } }));
}

/** The room as it is now: its photo processed yet, its surfaces found yet. */
export async function readOwnRoom(roomId: string): Promise<RoomAnswer> {
  if (!ROOM_ID.test(roomId)) return { ok: false, code: 'failed' };
  return asCustomer((api) => api.GET('/v1/me/rooms/{roomId}', { params: { path: { roomId } } }));
}

/** The surfaces the customer marked: the floor, and the wall behind it when found (R3). */
export async function markOwnRoom(roomId: string, surfaces: unknown): Promise<RoomAnswer> {
  const parsed = Surfaces.safeParse(surfaces);
  if (!ROOM_ID.test(roomId) || !parsed.success) return { ok: false, code: 'SURFACES_INVALID' };
  return asCustomer((api) =>
    api.PUT('/v1/me/rooms/{roomId}/surfaces', {
      params: { path: { roomId } },
      body: { surfaces: parsed.data },
    }),
  );
}

/** Deletes the room and its photo now; true when it is gone. */
export async function deleteOwnRoom(roomId: string): Promise<boolean> {
  const token = await sessionToken();
  if (!token || !ROOM_ID.test(roomId)) return false;
  try {
    const { response } = await coreApi(token).DELETE('/v1/me/rooms/{roomId}', {
      params: { path: { roomId } },
    });
    return response.status === 204 || response.status === 404;
  } catch {
    return false;
  }
}

/** A new board of this name for the customer; its id, or the code why not. */
async function newBoard(token: string, name: string): Promise<{ id: string } | { code: string }> {
  const made = await coreApi(token).POST('/v1/me/boards', { body: { name } as never });
  const id = (made.data as { board?: { id?: string } } | undefined)?.board?.id;
  return id && BOARD_ID.test(id) ? { id } : { code: codeOf(made.error) };
}

/**
 * Saves the room as laid to a board (R5): the chosen one, or a new one by name. Returns to the
 * page with a code (W5), as the shop's save does.
 */
export async function saveOwnRoom(form: FormData) {
  const back = shopReturnPath(form.get('returnTo'));
  const done = (code: string): never => redirect(withQuery(back, 'board', code, 'save'));
  const token = await sessionToken();
  const roomId = String(form.get('roomId') ?? '');
  let layout: z.infer<typeof Layout>;
  try {
    layout = Layout.parse(JSON.parse(String(form.get('layout') ?? '')));
  } catch {
    return done('LAYOUT_INVALID');
  }
  if (!token) return done('signed_out');
  if (!ROOM_ID.test(roomId)) return done('failed');
  let boardId = String(form.get('boardId') ?? '');
  if (!BOARD_ID.test(boardId)) {
    const t = await getT(discoverBoards);
    const name = form.get('name') ? boardName(form.get('name')) : t('defaultRoomBoardName');
    if (!name) return done('board_name');
    const made = await newBoard(token, name);
    if ('code' in made) return done(made.code);
    boardId = made.id;
  }
  const saved = await coreApi(token)
    .POST('/v1/me/rooms/{roomId}/save', {
      params: { path: { roomId } },
      body: { boardId, layout },
    })
    .catch(() => null);
  if (!saved?.data) return done(codeOf(saved?.error));
  return done(saved.data.skipped.length > 0 ? 'room_saved_partly' : 'room_saved');
}
