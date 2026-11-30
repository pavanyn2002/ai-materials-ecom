// The own-photo visualiser through the API (docs/design/own-photo-visualiser.md §8): a customer's
// room photo is theirs alone (Media's access rules and signed links, R1); surface finding is asked
// once the photo is processed and its answer recorded once (R4); the marked floor is the room's
// perspective and scale (R3); a save puts the room and its products on the owner's board and keeps
// the photo (R5); unsaved photos are deleted on schedule by the retention job, on the injected
// clock, as are saved ones whose board is deleted (R2).
import { and, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { coreModules } from '../src/app';
import { ownRoomPorts } from '../src/editions/materials/rooms-wiring';
import { auditLog, mediaObjects, outboxEvents, ownRooms } from './schema';
import { createMediaService } from '../src/modules/media';
import { createOwnRooms, MAX_ROOMS, roomsPersonalData } from '../src/modules/rooms';
import { ORG_C, startHarness, type Harness } from './harness';

let h: Harness;

beforeAll(async () => {
  h = await startHarness();
});
afterAll(async () => {
  await h?.close();
});
beforeEach(async () => {
  await h.reset();
  await h.service.db.execute(sql`truncate own_rooms, moodboard_items, moodboards cascade`);
});

const DAY_MS = 86_400_000;
const OWNER = 'usr_01M4T0000000000000000HOUSE';
const customer = () => h.client('household-owner');
const outsider = () => h.client('outsider');
const admin = () => h.client('staff-admin');
const JPEG = [0xff, 0xd8, 0xff, 0xe0];
const media = () => createMediaService({ db: h.service.db, clock: h.clock, store: h.mediaStore });
const rooms = () => coreModules(h.deps).rooms;

async function rowOf(id: string) {
  const [row] = await h.service.db.select().from(mediaObjects).where(eq(mediaObjects.id, id));
  return row!;
}

/** The customer's room photo, uploaded and completed; with its variants made when `ready`. */
async function roomPhoto(ready = true, who = customer()): Promise<string> {
  const signed = await who.POST('/v1/media/uploads', {
    body: { purpose: 'room_photo', contentType: 'image/jpeg', sizeBytes: 2048 } as never,
  });
  expect(signed.response.status, JSON.stringify(signed.error)).toBe(201);
  const id = signed.data!.id;
  const key = (await rowOf(id)).storageKey;
  const body = new Uint8Array(2048).fill(7);
  body.set(JPEG);
  h.mediaStore.upload(key, body, 'image/jpeg');
  const done = await who.POST('/v1/media/{mediaId}/complete', {
    params: { path: { mediaId: id } },
  });
  expect(done.response.status, JSON.stringify(done.error)).toBe(200);
  if (ready) await variants(id);
  return id;
}

/** Workers writing both variants and recording them. */
async function variants(id: string) {
  const key = (await rowOf(id)).storageKey;
  h.mediaStore.upload(`${key}.thumb.webp`, new Uint8Array(10).fill(1), 'image/webp');
  h.mediaStore.upload(`${key}.medium.webp`, new Uint8Array(20).fill(1), 'image/webp');
  const recorded = await h.client('svc-workers').POST('/internal/media/{mediaId}/variants', {
    params: { path: { mediaId: id } },
  });
  expect(recorded.data?.status).toBe('ready');
}

const room = (roomId: string) => ({ params: { path: { roomId } } });

async function createRoom(mediaId: string, who = customer()) {
  const res = await who.POST('/v1/me/rooms', { body: { mediaId } });
  expect([200, 201], JSON.stringify(res.error)).toContain(res.response.status);
  return res.data!;
}

/** The floor marked by hand: 4 m wide, 3 m deep, far edge first (TL, TR, BR, BL). */
const FLOOR = {
  key: 'floor',
  label: 'Floor',
  kind: 'floor' as const,
  materials: ['tile' as const, 'laminate' as const],
  corners: [
    [0.3, 0.55],
    [0.7, 0.55],
    [0.95, 0.95],
    [0.05, 0.95],
  ],
  widthMm: 4000,
  heightMm: 3000,
};

const segmentationEvents = () =>
  h.service.db
    .select()
    .from(outboxEvents)
    .where(eq(outboxEvents.type, 'media.segmentation.requested.v1'));

/** A tile on sale, for the layout's product. */
async function tileOnSale(): Promise<string> {
  await admin().POST('/admin/pricing/tax-rates', {
    body: { code: '69072100', rateBps: 1800, effectiveFrom: h.clock.now().toISOString() },
  });
  const category = await admin().POST('/admin/catalogue/categories', {
    body: {
      slug: 'room-tiles',
      name: 'Room tiles',
      attributes: [
        { key: 'size', label: 'Size', type: 'text', level: 'variant', required: true, facet: true },
      ],
    } as never,
  });
  expect(category.response.status, JSON.stringify(category.error)).toBe(201);
  const made = await admin().POST('/admin/catalogue/products', {
    body: {
      categoryId: (category.data as { id: string }).id,
      slug: 'oak-tile',
      title: 'Oak effect tile',
      brand: 'Kajaria',
      description: 'A wood-effect porcelain tile for floors in living rooms and bedrooms alike.',
      hsn: '69072100',
      attributes: {},
      imageIds: [],
      variants: [{ sku: 'OAK-600', attributes: { size: '600 x 600 mm' } }],
    } as never,
  });
  expect(made.response.status, JSON.stringify(made.error)).toBe(201);
  const live = await admin().POST('/admin/catalogue/products/{id}/status', {
    params: { path: { id: made.data!.product.id } },
    body: { status: 'active' },
  });
  expect(live.response.status, JSON.stringify(live.error)).toBe(200);
  return 'oak-tile';
}

async function board(name = 'Living room', who = customer()): Promise<string> {
  const made = await who.POST('/v1/me/boards', { body: { name } as never });
  expect(made.response.status, JSON.stringify(made.error)).toBe(201);
  return made.data!.board.id;
}

describe('the room photo is its owner’s alone (R1)', () => {
  it('is uploaded by a person for themselves, never by staff or for an organisation', async () => {
    const staff = await admin().POST('/v1/media/uploads', {
      body: { purpose: 'room_photo', contentType: 'image/jpeg', sizeBytes: 100 } as never,
    });
    expect(staff.error?.error.code).toBe('MEDIA_UPLOADER_NOT_ALLOWED');
    const forOrg = await customer().POST('/v1/media/uploads', {
      body: {
        purpose: 'room_photo',
        contentType: 'image/jpeg',
        sizeBytes: 100,
        orgId: ORG_C,
      } as never,
    });
    expect(forOrg.error?.error.code).toBe('MEDIA_UPLOADER_NOT_ALLOWED');
  });

  it('reads with short-lived signed links for the owner and 404 for anyone else', async () => {
    const id = await roomPhoto();
    const key = (await rowOf(id)).storageKey;
    const own = await customer().GET('/v1/media/{mediaId}', { params: { path: { mediaId: id } } });
    expect(own.response.status).toBe(200);
    expect(own.data?.variants['medium']).toBe(`memory://get/${key}.medium.webp`);
    // Another customer, and staff even with media:read, cannot read it (staff-ops holds it).
    for (const who of ['outsider', 'staff-ops', 'staff-admin']) {
      const other = await h
        .client(who)
        .GET('/v1/media/{mediaId}', { params: { path: { mediaId: id } } });
      expect([who, other.response.status]).toEqual([who, 404]);
    }
    // Nor through the room: someone else's room answers 404 on every route.
    const made = await createRoom(id);
    expect((await outsider().GET('/v1/me/rooms/{roomId}', room(made.id))).response.status).toBe(
      404,
    );
    expect(
      (
        await outsider().PUT('/v1/me/rooms/{roomId}/surfaces', {
          ...room(made.id),
          body: { surfaces: [FLOOR] },
        })
      ).response.status,
    ).toBe(404);
    expect((await outsider().DELETE('/v1/me/rooms/{roomId}', room(made.id))).response.status).toBe(
      404,
    );
    expect((await outsider().GET('/v1/me/rooms')).data?.rooms).toEqual([]);
    // The owner's room carries the variants' signed links, never the original's.
    const mine = await customer().GET('/v1/me/rooms/{roomId}', room(made.id));
    expect(mine.data?.photo).toEqual({
      ready: true,
      thumbUrl: `memory://get/${key}.thumb.webp`,
      mediumUrl: `memory://get/${key}.medium.webp`,
    });
    // Another person cannot make a room of it either.
    const taken = await outsider().POST('/v1/me/rooms', { body: { mediaId: id } });
    expect(taken.error?.error.code).toBe('MEDIA_UNKNOWN');
  });

  it('expires 30 days after upload, from the register', async () => {
    const id = await roomPhoto(false);
    expect((await rowOf(id)).expiresAt?.getTime()).toBe(h.clock.now().getTime() + 30 * DAY_MS);
  });
});

describe('surface finding (R4)', () => {
  it('is asked once the photo is processed, once, and records the provider’s answer once', async () => {
    const id = await roomPhoto(false);
    const made = await createRoom(id);
    expect(made.segmentation).toBe('waiting');
    expect(made.photo.ready).toBe(false);
    expect(await segmentationEvents()).toHaveLength(0);

    await variants(id);
    const key = (await rowOf(id)).storageKey;
    const [event] = await segmentationEvents();
    expect(event?.envelope).toMatchObject({
      data: { roomId: made.id, mediaId: id, imageKey: `${key}.medium.webp` },
    });
    // The same photo again is the same room; nothing more is asked.
    const again = await customer().POST('/v1/me/rooms', { body: { mediaId: id } });
    expect([again.response.status, again.data?.id]).toEqual([200, made.id]);
    expect(await rooms().photoReady(id)).toBe(false);
    expect(await segmentationEvents()).toHaveLength(1);

    const found = [
      { kind: 'floor' as const, corners: FLOOR.corners },
      // Anticlockwise: dropped.
      {
        kind: 'wall' as const,
        corners: [
          [0.3, 0.1],
          [0.3, 0.55],
          [0.7, 0.55],
          [0.7, 0.1],
        ],
      },
    ];
    expect(
      (
        await customer().POST('/internal/rooms/{roomId}/surfaces', {
          ...room(made.id),
          body: { surfaces: found },
        })
      ).response.status,
    ).toBe(403);
    const recorded = await h.client('svc-workers').POST('/internal/rooms/{roomId}/surfaces', {
      ...room(made.id),
      body: { surfaces: found },
    });
    expect(recorded.response.status, JSON.stringify(recorded.error)).toBe(204);
    const view = await customer().GET('/v1/me/rooms/{roomId}', room(made.id));
    expect(view.data?.segmentation).toBe('found');
    expect(view.data?.found).toEqual([{ kind: 'floor', corners: FLOOR.corners }]);
    // A redelivery changes nothing; a room gone answers 404, which workers takes as done.
    await h.client('svc-workers').POST('/internal/rooms/{roomId}/surfaces', {
      ...room(made.id),
      body: { surfaces: [] },
    });
    expect((await customer().GET('/v1/me/rooms/{roomId}', room(made.id))).data?.found).toHaveLength(
      1,
    );
    const gone = await h.client('svc-workers').POST('/internal/rooms/{roomId}/surfaces', {
      params: { path: { roomId: 'orm_01M4T000000000000000000000' } },
      body: { surfaces: [] },
    });
    expect(gone.response.status).toBe(404);
  });

  it('is asked at once for a photo already processed, and nothing found reads as none', async () => {
    const made = await createRoom(await roomPhoto());
    expect(made.segmentation).toBe('requested');
    await h.client('svc-workers').POST('/internal/rooms/{roomId}/surfaces', {
      ...room(made.id),
      body: { surfaces: [] },
    });
    expect((await customer().GET('/v1/me/rooms/{roomId}', room(made.id))).data?.segmentation).toBe(
      'none',
    );
  });

  it('is asked again by the job for a room left waiting', async () => {
    const id = await roomPhoto(false);
    const made = await createRoom(id);
    // Variants recorded behind the hook's back (as if it failed).
    const key = (await rowOf(id)).storageKey;
    await h.service.db
      .update(mediaObjects)
      .set({
        status: 'ready',
        variants: { thumb: `${key}.thumb.webp`, medium: `${key}.medium.webp` },
      })
      .where(eq(mediaObjects.id, id));
    expect(await rooms().sweep()).toBe(0);
    h.clock.advance(6 * 60_000);
    expect(await rooms().sweep()).toBe(1);
    const [row] = await h.service.db.select().from(ownRooms).where(eq(ownRooms.id, made.id));
    expect(row?.segmentation).toBe('requested');
  });
});

describe('marking (R3)', () => {
  it('takes V2 surfaces with exactly one floor, and refuses the rest with its problems', async () => {
    const made = await createRoom(await roomPhoto());
    const mark = (surfaces: object[]) =>
      customer().PUT('/v1/me/rooms/{roomId}/surfaces', {
        ...room(made.id),
        body: { surfaces } as never,
      });
    const wall = {
      ...FLOOR,
      key: 'wall',
      label: 'Wall',
      kind: 'wall',
      materials: ['wallpaper'],
      corners: [
        [0.3, 0.1],
        [0.7, 0.1],
        [0.7, 0.55],
        [0.3, 0.55],
      ],
    };
    const noFloor = await mark([wall]);
    expect(noFloor.error?.error.code).toBe('SURFACES_INVALID');
    expect(JSON.stringify(noFloor.error)).toContain('floor_count');
    const crossed = await mark([{ ...FLOOR, corners: [...FLOOR.corners].reverse() }]);
    expect(JSON.stringify(crossed.error)).toContain('corners_order');
    const twoFloors = await mark([FLOOR, { ...FLOOR, key: 'floor_two' }]);
    expect(JSON.stringify(twoFloors.error)).toContain('floor_count');

    const marked = await mark([FLOOR, wall]);
    expect(marked.response.status, JSON.stringify(marked.error)).toBe(200);
    // The floor keeps its corners and real size: the renderer's perspective and scale.
    expect(marked.data?.surfaces[0]).toEqual(FLOOR);
    const [audit] = await h.service.db
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.action, 'own_room.marked'), eq(auditLog.aggregateId, made.id)));
    expect(audit?.after).toEqual({ surfaces: 2 });
  });

  it('keeps at most MAX_ROOMS rooms a person', async () => {
    const ids: string[] = [];
    for (let i = 0; i < MAX_ROOMS; i += 1) ids.push(await roomPhoto(false));
    await h.service.db.insert(ownRooms).values(
      ids.map((mediaId, i) => ({
        id: `orm_01M4T00000000000000000${String(i).padStart(4, '0')}`,
        ownerId: OWNER,
        mediaId,
        segmentation: 'waiting' as const,
        retainUntil: h.clock.now(),
        createdAt: h.clock.now(),
        updatedAt: h.clock.now(),
      })),
    );
    const full = await customer().POST('/v1/me/rooms', {
      body: { mediaId: await roomPhoto(false) },
    });
    expect(full.error?.error.code).toBe('ROOMS_FULL');
  });
});

describe('saving to a board (R5) and retention (R2)', () => {
  it('saves the room with its products to the owner’s board and keeps the photo', async () => {
    const slug = await tileOnSale();
    const id = await roomPhoto();
    const made = await createRoom(id);
    const boardId = await board();
    const layout = [{ surfaceKey: 'floor', productSlug: slug, sku: 'OAK-600' }];

    const unmarked = await customer().POST('/v1/me/rooms/{roomId}/save', {
      ...room(made.id),
      body: { boardId, layout },
    });
    expect(unmarked.error?.error.code).toBe('ROOM_NOT_MARKED');
    await customer().PUT('/v1/me/rooms/{roomId}/surfaces', {
      ...room(made.id),
      body: { surfaces: [FLOOR] },
    });
    const elsewhere = await customer().POST('/v1/me/rooms/{roomId}/save', {
      ...room(made.id),
      body: { boardId, layout: [{ surfaceKey: 'wall', productSlug: slug, sku: null }] },
    });
    expect(elsewhere.error?.error.code).toBe('LAYOUT_INVALID');
    const othersBoard = await customer().POST('/v1/me/rooms/{roomId}/save', {
      ...room(made.id),
      body: { boardId: await board('Theirs', outsider()), layout },
    });
    expect(othersBoard.error?.error.code).toBe('BOARD_UNKNOWN');

    const saved = await customer().POST('/v1/me/rooms/{roomId}/save', {
      ...room(made.id),
      body: {
        boardId,
        layout: [...layout],
      },
    });
    expect(saved.response.status, JSON.stringify(saved.error)).toBe(200);
    expect(saved.data).toMatchObject({ added: 1, skipped: [] });
    expect(saved.data?.room).toMatchObject({ boardId, expiresAt: null, layout });
    expect((await rowOf(id)).expiresAt).toBeNull();
    const items = await customer().GET('/v1/me/boards/{boardId}', {
      params: { path: { boardId } },
    });
    expect(items.data?.items.map((i) => [i.productSlug, i.sku])).toEqual([[slug, 'OAK-600']]);
    const onBoard = await customer().GET('/v1/me/rooms', { params: { query: { boardId } } });
    expect(onBoard.data?.rooms.map((r) => r.id)).toEqual([made.id]);

    // A product no longer on sale is reported, the room still saved.
    const again = await customer().POST('/v1/me/rooms/{roomId}/save', {
      ...room(made.id),
      body: { boardId, layout: [{ surfaceKey: 'floor', productSlug: 'gone-tile', sku: null }] },
    });
    expect(again.data?.skipped).toEqual([
      { productSlug: 'gone-tile', sku: null, code: 'PRODUCT_NOT_ON_SALE' },
    ]);
  });

  it('deletes unsaved photos and rooms on schedule, keeps saved ones until their board goes', async () => {
    await tileOnSale();
    const loose = await roomPhoto();
    const kept = await roomPhoto();
    const looseRoom = await createRoom(loose);
    const keptRoom = await createRoom(kept);
    const boardId = await board();
    await customer().PUT('/v1/me/rooms/{roomId}/surfaces', {
      ...room(keptRoom.id),
      body: { surfaces: [FLOOR] },
    });
    await customer().POST('/v1/me/rooms/{roomId}/save', {
      ...room(keptRoom.id),
      body: { boardId, layout: [{ surfaceKey: 'floor', productSlug: 'oak-tile', sku: null }] },
    });
    const looseKey = (await rowOf(loose)).storageKey;

    // A day short of the 30: nothing goes.
    h.clock.advance(29 * DAY_MS);
    await media().sweep();
    await rooms().sweep();
    expect((await rowOf(loose)).status).toBe('ready');

    h.clock.advance(DAY_MS + 60_000);
    // The rooms' job alone deletes the photo and the room, whichever job runs first.
    expect(await rooms().sweep()).toBe(1);
    expect((await rowOf(loose)).status).toBe('deleted');
    expect(h.mediaStore.objects.has(looseKey)).toBe(false);
    expect(h.mediaStore.objects.has(`${looseKey}.medium.webp`)).toBe(false);
    expect(
      (await customer().GET('/v1/me/rooms/{roomId}', room(looseRoom.id))).response.status,
    ).toBe(404);
    // The saved one stays, photo and all.
    await media().sweep();
    expect((await rowOf(kept)).status).toBe('ready');
    expect((await customer().GET('/v1/me/rooms/{roomId}', room(keptRoom.id))).data?.boardId).toBe(
      boardId,
    );

    // Its board deleted, it is no longer saved: past its upload's end, it goes at the next sweep.
    const removed = await customer().DELETE('/v1/me/boards/{boardId}', {
      params: { path: { boardId } },
    });
    expect(removed.response.status).toBe(204);
    expect((await rowOf(kept)).expiresAt?.getTime()).toBeLessThanOrEqual(h.clock.now().getTime());
    await media().sweep();
    expect((await rowOf(kept)).status).toBe('deleted');
    await rooms().sweep();
    expect((await customer().GET('/v1/me/rooms')).data?.rooms).toEqual([]);
  });

  it('refuses a save to a board deleted meanwhile, so no photo is kept for a board gone', async () => {
    const slug = await tileOnSale();
    const id = await roomPhoto();
    const made = await createRoom(id);
    const boardId = await board();
    await customer().PUT('/v1/me/rooms/{roomId}/surfaces', {
      ...room(made.id),
      body: { surfaces: [FLOOR] },
    });
    // The board is deleted while the save is adding its products (another tab, say).
    const m = coreModules(h.deps);
    const ports = ownRoomPorts(m.media, m.boards);
    const racing = createOwnRooms({
      db: h.service.db,
      clock: h.clock,
      ports: {
        ...ports,
        async addToBoard(ownerId, onBoard, item) {
          const code = await ports.addToBoard(ownerId, onBoard, item);
          await m.boards.remove(ownerId, onBoard, { id: ownerId });
          return code;
        },
      },
    });
    await expect(
      racing.save(
        OWNER,
        made.id,
        { boardId, layout: [{ surfaceKey: 'floor', productSlug: slug, sku: null }] },
        { id: OWNER },
      ),
    ).rejects.toMatchObject({ code: 'BOARD_UNKNOWN' });
    const [row] = await h.service.db.select().from(ownRooms).where(eq(ownRooms.id, made.id));
    expect(row?.boardId).toBeNull();
    // The photo keeps its upload's end, so the retention job still deletes it (R2).
    expect((await rowOf(id)).expiresAt).not.toBeNull();
  });

  it('does not save a room past its end, whose photo Media may have deleted already', async () => {
    const slug = await tileOnSale();
    const id = await roomPhoto();
    const made = await createRoom(id);
    const boardId = await board();
    await customer().PUT('/v1/me/rooms/{roomId}/surfaces', {
      ...room(made.id),
      body: { surfaces: [FLOOR] },
    });
    h.clock.advance(30 * DAY_MS + 60_000);
    await media().sweep();
    expect((await rowOf(id)).status).toBe('deleted');
    const late = await customer().POST('/v1/me/rooms/{roomId}/save', {
      ...room(made.id),
      body: { boardId, layout: [{ surfaceKey: 'floor', productSlug: slug, sku: null }] },
    });
    expect(late.response.status).toBe(404);
    expect(await rooms().sweep()).toBe(1);
    expect((await customer().GET('/v1/me/rooms')).data?.rooms).toEqual([]);
  });

  it('makes one room of a photo asked for twice at once', async () => {
    const id = await roomPhoto();
    const answers = await Promise.all(
      [1, 2, 3, 4].map(() => customer().POST('/v1/me/rooms', { body: { mediaId: id } })),
    );
    expect(answers.map((a) => a.response.status).sort()).toEqual([200, 200, 200, 201]);
    expect(new Set(answers.map((a) => a.data?.id)).size).toBe(1);
  });

  it('deletes a room and its photo when the owner asks', async () => {
    const id = await roomPhoto();
    const made = await createRoom(id);
    const res = await customer().DELETE('/v1/me/rooms/{roomId}', room(made.id));
    expect(res.response.status).toBe(204);
    expect((await rowOf(id)).status).toBe('deleted');
    expect((await customer().GET('/v1/me/rooms/{roomId}', room(made.id))).response.status).toBe(
      404,
    );
  });
});

describe('data rights', () => {
  it('exports the person’s rooms and erases them', async () => {
    const made = await createRoom(await roomPhoto());
    const part = roomsPersonalData({ db: h.service.db });
    const out = await part.export(OWNER);
    expect((out['rooms'] as { id: string }[]).map((r) => r.id)).toEqual([made.id]);
    expect(await part.export('usr_01M4T0000000000000OUTSIDER')).toEqual({ rooms: [] });
    expect((await part.erase(OWNER, {} as never)).deleted).toEqual({ rooms: 1 });
    expect((await customer().GET('/v1/me/rooms')).data?.rooms).toEqual([]);
  });
});
