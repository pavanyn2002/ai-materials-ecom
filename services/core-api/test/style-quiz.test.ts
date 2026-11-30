// The style quiz end to end (docs/design/style-quiz.md §8): Ops' tagged photos (permission-checked,
// audited, tags from the lists), the deck's cap and retired images, a signed-out preview that
// stores nothing, the quiz moved in at sign-in once by its reference (ST4), boards and delivered
// orders counting only while personalisation is consented (ST3), collections' tags, and deletion.
import type { KnownEvent } from '@platform/contracts';
import { auditLog } from '@platform/db-kit';
import { newId } from '@platform/kernel';
import { eq, like, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { coreModules } from '../src/app';
import {
  catalogueVariants,
  growthStyleImages,
  growthStyleProfiles,
  mediaObjects,
  moodboardItems,
  moodboards,
} from './schema';
import { DEFAULT_STYLES, DECK_PER_STYLE, DECK_SIZE } from '../src/modules/growth';
import { PRINCIPALS, startHarness, type Harness } from './harness';
import { marketplaceFixtures } from './marketplace-fixtures';

let h: Harness;
const m = marketplaceFixtures(() => h);

beforeAll(async () => {
  h = await startHarness();
});
afterAll(async () => {
  await h?.close();
});
beforeEach(async () => {
  await h.reset();
  m.reset();
  await h.service.db.execute(sql`truncate moodboard_items, moodboards cascade`);
});

const CUSTOMER = 'household-owner';
const USER_ID = (PRINCIPALS[CUSTOMER] as { userId: string }).userId;
const admin = () => h.client('staff-admin');
const customer = () => h.client(CUSTOMER);
const visitor = () => h.client();
const style = () => coreModules(h.deps).style;
const ROOMS = ['living', 'bedroom', 'kitchen'] as const;

/** A ready public catalogue image, as Media leaves it. */
async function mediaImage(): Promise<string> {
  const id = newId('med');
  const key = `public/catalogue_image/2026/10/${id}`;
  await h.service.db.insert(mediaObjects).values({
    id,
    purpose: 'catalogue_image',
    ownerKind: 'platform',
    ownerId: '',
    storageKey: key,
    contentType: 'image/jpeg',
    sizeBytes: 1000,
    status: 'ready',
    variants: { thumb: `${key}.thumb.webp`, medium: `${key}.medium.webp` },
    createdBy: 'usr_test',
    createdAt: h.clock.now(),
    updatedAt: h.clock.now(),
  });
  return id;
}

async function addImage(styleCode: string, room: string) {
  const res = await admin().POST('/admin/growth/style-images', {
    body: { mediaId: await mediaImage(), style: styleCode, room, alt: `A ${styleCode} ${room}` },
  });
  expect(res.response.status, JSON.stringify(res.error)).toBe(201);
  return res.data!;
}

/** Three photos of each style, one per room: 24 in all. */
async function pool() {
  const images: { id: string; style: string; room: string; alt: string }[] = [];
  for (const { code } of DEFAULT_STYLES) {
    for (const room of ROOMS) images.push(await addImage(code, room));
  }
  return images;
}

/** Liking only the given style's photos, passing the rest. */
const answersFor = (images: { id: string; style: string }[], liked: string) =>
  images.map((i) => ({ imageId: i.id, liked: i.style === liked }));

const consent = (userId: string, granted: boolean, occurredAt = h.clock.now()) =>
  style().handleEvent({
    id: newId('evt' as never),
    type: 'identity.consent.recorded.v1',
    occurredAt: occurredAt.toISOString(),
    data: { userId, purpose: 'personalisation', granted },
  } as unknown as KnownEvent);

const minutes = (n: number) => new Date(h.clock.now().getTime() + n * 60_000);

const myStyle = async () => {
  const res = await customer().GET('/v1/me/style');
  expect(res.response.status, JSON.stringify(res.error)).toBe(200);
  return res.data!;
};

const codes = (list: { code: string }[]) => list.map((t) => t.code);

const audits = (action: string) =>
  h.service.db.select().from(auditLog).where(like(auditLog.action, action));

async function collection(slug: string, productIds: string[], styles: string[]) {
  const made = await admin().POST('/admin/catalogue/collections', {
    body: { slug, title: `Collection ${slug}`, productIds, styles, rooms: ['living'] },
  });
  expect(made.response.status, JSON.stringify(made.error)).toBe(201);
  const published = await admin().POST('/admin/catalogue/collections/{id}/status', {
    params: { path: { id: made.data!.id } },
    body: { status: 'published' },
  });
  expect(published.response.status, JSON.stringify(published.error)).toBe(200);
  return made.data!;
}

const productOf = async (variantId: string) =>
  (
    await h.service.db
      .select({ productId: catalogueVariants.productId })
      .from(catalogueVariants)
      .where(eq(catalogueVariants.id, variantId))
  )[0]!.productId;

describe('Ops’ style photos (§4, ST1)', () => {
  it('are permission-checked, audited and tagged only from the lists', async () => {
    const mediaId = await mediaImage();
    const body = { mediaId, style: 'scandinavian', room: 'living', alt: 'A bright living room' };
    expect(
      (await h.client('staff-support').POST('/admin/growth/style-images', { body })).response
        .status,
    ).toBe(403);
    expect((await customer().POST('/admin/growth/style-images', { body })).response.status).toBe(
      403,
    );
    const unknown = await admin().POST('/admin/growth/style-images', {
      body: { ...body, style: 'baroque' },
    });
    expect(unknown.error?.error.code).toBe('STYLE_TAG_UNKNOWN');

    const added = await admin().POST('/admin/growth/style-images', { body });
    expect(added.response.status).toBe(201);
    expect(added.data).toMatchObject({ status: 'active', url: expect.any(String) });
    const again = await admin().POST('/admin/growth/style-images', { body });
    expect(again.error?.error.code).toBe('STYLE_IMAGE_TAKEN');
    expect(await audits('growth.style_image.added')).toHaveLength(1);

    const retired = await admin().PUT('/admin/growth/style-images/{id}', {
      params: { path: { id: added.data!.id } },
      body: {
        style: 'scandinavian',
        room: 'living',
        alt: 'A bright living room',
        status: 'retired',
      },
    });
    expect(retired.data?.status).toBe('retired');
    expect(await audits('growth.style_image.updated')).toHaveLength(1);
  });

  it('lets Ops add a style, which then tags photos; an archived one tags nothing new', async () => {
    const put = await admin().PUT('/admin/growth/style-terms/{kind}/{code}', {
      params: { path: { kind: 'style', code: 'coastal' } },
      body: { label: 'Coastal', position: 90 },
    });
    expect(put.response.status, JSON.stringify(put.error)).toBe(200);
    await addImage('coastal', 'living');
    await admin().PUT('/admin/growth/style-terms/{kind}/{code}', {
      params: { path: { kind: 'style', code: 'coastal' } },
      body: { label: 'Coastal', status: 'archived', position: 90 },
    });
    const refused = await admin().POST('/admin/growth/style-images', {
      body: { mediaId: await mediaImage(), style: 'coastal', room: 'living', alt: 'Sea view' },
    });
    expect(refused.error?.error.code).toBe('STYLE_TAG_UNKNOWN');
    const list = await h.client('staff-support').GET('/admin/growth/style-terms');
    expect(list.data?.terms.find((t) => t.code === 'coastal')?.status).toBe('archived');
    expect(await audits('growth.style_term.saved')).toHaveLength(2);
  });
});

describe('the deck (§4)', () => {
  it('is unavailable with too few photos', async () => {
    await addImage('modern', 'living');
    const res = await visitor().GET('/v1/style/deck');
    expect(res.response.status).toBe(404);
    expect(res.error?.error.code).toBe('QUIZ_UNAVAILABLE');
  });

  it('has at most three per style and no retired photo', async () => {
    const images = await pool();
    const extra = await addImage('modern', 'bathroom');
    await admin().PUT('/admin/growth/style-images/{id}', {
      params: { path: { id: extra.id } },
      body: { style: 'modern', room: 'bathroom', alt: extra.alt, status: 'retired' },
    });
    const res = await visitor().GET('/v1/style/deck');
    expect(res.response.status, JSON.stringify(res.error)).toBe(200);
    const deck = res.data!.images;
    expect(deck.length).toBeLessThanOrEqual(DECK_SIZE);
    expect(deck.map((i) => i.id)).not.toContain(extra.id);
    for (const { code } of DEFAULT_STYLES) {
      const mine = deck.filter((d) => images.find((i) => i.id === d.id)?.style === code);
      expect(mine.length).toBeLessThanOrEqual(DECK_PER_STYLE);
    }
    expect(deck[0]).toEqual({
      id: expect.any(String),
      url: expect.stringMatching(/\.medium\.webp$/),
      alt: expect.any(String),
    });
  });

  it('leaves out a photo Media has no medium variant for', async () => {
    const images = await pool();
    const bare = images[0]!;
    const [row] = await h.service.db
      .select({ mediaId: growthStyleImages.mediaId })
      .from(growthStyleImages)
      .where(eq(growthStyleImages.id, bare.id));
    await h.service.db
      .update(mediaObjects)
      .set({ variants: {} })
      .where(eq(mediaObjects.id, row!.mediaId));
    // An Ops write drops the cached pool, as a new photo would.
    await addImage('modern', 'bathroom');
    const deck = (await visitor().GET('/v1/style/deck')).data!.images;
    expect(deck.map((i) => i.id)).not.toContain(bare.id);
  });
});

describe('a signed-out quiz (ST4)', () => {
  it('previews without storing anything', async () => {
    const images = await pool();
    const res = await visitor().POST('/v1/style/preview', {
      body: { answers: answersFor(images, 'scandinavian') },
    });
    expect(res.response.status, JSON.stringify(res.error)).toBe(200);
    expect(res.data).toEqual({
      styles: [{ code: 'scandinavian', label: 'Scandinavian' }],
      rooms: [
        { code: 'living', label: 'Living' },
        { code: 'bedroom', label: 'Bedroom' },
        { code: 'kitchen', label: 'Kitchen' },
      ],
    });
    expect(await h.service.db.select().from(growthStyleProfiles)).toHaveLength(0);
    const short = await visitor().POST('/v1/style/preview', {
      body: { answers: answersFor(images.slice(0, 5), 'modern') },
    });
    expect(short.response.status).toBe(400);
  });

  it('moves in once by its reference; an older quiz is dropped, a newer one replaces', async () => {
    const images = await pool();
    const takenAt = new Date(h.clock.now().getTime() - 3_600_000).toISOString();
    const move = (liked: string, at: string, clientRef: string) =>
      customer().PUT('/v1/me/style/quiz', {
        body: { answers: answersFor(images, liked), takenAt: at, clientRef },
      });
    const first = await move('scandinavian', takenAt, 'ref-tab-one');
    expect(first.response.status, JSON.stringify(first.error)).toBe(200);
    expect(codes(first.data!.styles)).toEqual(['scandinavian']);
    expect(first.data!.prefill).toEqual({
      style: 'Scandinavian',
      rooms: 'Living, Bedroom, Kitchen',
    });
    // The second tab sends the same reference: the same profile, nothing written again.
    const second = await move('scandinavian', takenAt, 'ref-tab-one');
    expect(second.data).toEqual(first.data);
    expect(await h.service.db.select().from(growthStyleProfiles)).toHaveLength(1);

    const older = await move(
      'industrial',
      new Date(Date.parse(takenAt) - 60_000).toISOString(),
      'ref-old',
    );
    expect(codes(older.data!.styles)).toEqual(['scandinavian']);
    const newer = await move('industrial', h.clock.now().toISOString(), 'ref-new');
    expect(codes(newer.data!.styles)).toEqual(['industrial']);
    expect(await audits('growth.style.quiz_saved')).toHaveLength(2);
    const [row] = await audits('growth.style.quiz_saved');
    expect(row!.after).toEqual({ answers: images.length, moved: true });
  });

  it('replaces under the same reference when the quiz is newer (M3)', async () => {
    const images = await pool();
    const put = (liked: string, at: Date) =>
      customer().PUT('/v1/me/style/quiz', {
        body: { answers: answersFor(images, liked), takenAt: at.toISOString(), clientRef: 'ref' },
      });
    await put('boho', minutes(-60));
    const newer = await put('classic', minutes(-30));
    expect(codes(newer.data!.styles)).toEqual(['classic']);
    const older = await put('modern', minutes(-45));
    expect(codes(older.data!.styles)).toEqual(['classic']);
  });

  it('takes a little clock skew as now; a signed-in retake always replaces (M2)', async () => {
    const images = await pool();
    const skewed = await customer().PUT('/v1/me/style/quiz', {
      body: {
        answers: answersFor(images, 'boho'),
        takenAt: minutes(4).toISOString(),
        clientRef: 'r1',
      },
    });
    expect(skewed.response.status, JSON.stringify(skewed.error)).toBe(200);
    expect(skewed.data!.quizTakenAt).toBe(h.clock.now().toISOString());
    // The browser's clock is behind: the retake still replaces, stamped by the server.
    const retake = await customer().PUT('/v1/me/style/quiz', {
      body: { answers: answersFor(images, 'classic'), takenAt: minutes(-120).toISOString() },
    });
    expect(codes(retake.data!.styles)).toEqual(['classic']);
    expect(retake.data!.quizTakenAt).toBe(h.clock.now().toISOString());
  });

  it('refuses a quiz from the future or on unknown photos', async () => {
    const images = await pool();
    const future = await customer().PUT('/v1/me/style/quiz', {
      body: {
        answers: answersFor(images, 'boho'),
        takenAt: new Date(h.clock.now().getTime() + 3_600_000).toISOString(),
      },
    });
    expect(future.error?.error.code).toBe('QUIZ_INVALID');
    const unknown = await customer().PUT('/v1/me/style/quiz', {
      body: {
        answers: answersFor(images, 'boho').map((a, i) =>
          i === 0 ? { ...a, imageId: newId('sti') } : a,
        ),
        takenAt: h.clock.now().toISOString(),
      },
    });
    expect(unknown.response.status).toBe(400);
  });

  it('stops counting a photo once it is retired (ST2)', async () => {
    const images = await pool();
    await customer().PUT('/v1/me/style/quiz', {
      body: { answers: answersFor(images, 'boho'), takenAt: h.clock.now().toISOString() },
    });
    expect(codes((await myStyle()).styles)).toEqual(['boho']);
    for (const image of images.filter((i) => i.style === 'boho')) {
      await admin().PUT('/admin/growth/style-images/{id}', {
        params: { path: { id: image.id } },
        body: { style: image.style, room: image.room, alt: image.alt, status: 'retired' },
      });
    }
    expect((await myStyle()).styles).toEqual([]);
  });
});

describe('the consent event in any order (ST3, M1)', () => {
  const learningOf = async () =>
    (
      await h.service.db
        .select()
        .from(growthStyleProfiles)
        .where(eq(growthStyleProfiles.userId, USER_ID))
    )[0];

  it('remembers a withdrawal that arrives first, so an older grant is ignored', async () => {
    await consent(USER_ID, false, minutes(-1));
    expect(await learningOf()).toMatchObject({ learningSince: null, answers: null });
    await consent(USER_ID, true, minutes(-2));
    expect((await myStyle()).learning).toBe(false);
    expect(await audits('growth.style.learning_%')).toHaveLength(0);
  });

  it('ignores an older event after a newer one and audits only changes', async () => {
    await consent(USER_ID, true, minutes(-3));
    await consent(USER_ID, true, minutes(-2));
    await consent(USER_ID, false, minutes(-1));
    await consent(USER_ID, true, minutes(-2));
    expect((await myStyle()).learning).toBe(false);
    const rows = await audits('growth.style.learning_%');
    expect(rows.map((r) => r.action).sort()).toEqual([
      'growth.style.learning_started',
      'growth.style.learning_stopped',
    ]);
  });
});

describe('learning from boards and orders (ST3)', () => {
  /** A product on a board of the customer's. */
  async function saveToBoard(productId: string) {
    const boardId = newId('brd');
    await h.service.db.insert(moodboards).values({
      id: boardId,
      ownerId: USER_ID,
      name: 'Home',
      createdAt: h.clock.now(),
      updatedAt: h.clock.now(),
    });
    await h.service.db.insert(moodboardItems).values({
      id: newId('bdi'),
      boardId,
      productId,
      productSlug: 'a-product',
      title: 'A product',
      brand: 'Kajaria',
      categoryName: 'Tiles',
      addedAt: h.clock.now(),
    });
  }

  it('counts boards only after the consent event and stops at once on withdrawal', async () => {
    const set = await m.f.setUp();
    const productId = await productOf(set.tiles);
    await collection('nordic-floors', [productId], ['scandinavian']);
    await saveToBoard(productId);
    // Two of three Modern and two of three Scandinavian photos liked: ⅓ each, Modern first.
    const images = await pool();
    const liked = new Set(
      ['modern', 'scandinavian'].flatMap((code) =>
        images
          .filter((i) => i.style === code)
          .slice(0, 2)
          .map((i) => i.id),
      ),
    );
    await customer().PUT('/v1/me/style/quiz', {
      body: {
        answers: images.map((i) => ({ imageId: i.id, liked: liked.has(i.id) })),
        takenAt: h.clock.now().toISOString(),
      },
    });
    expect(await myStyle()).toMatchObject({ learning: false });
    expect(codes((await myStyle()).styles)).toEqual(['modern', 'scandinavian']);

    // Consented: the board's Scandinavian product adds ½ to Scandinavian.
    await consent(USER_ID, true);
    const learning = await myStyle();
    expect(learning.learning).toBe(true);
    expect(codes(learning.styles)).toEqual(['scandinavian', 'modern']);

    await consent(USER_ID, false);
    const stopped = await myStyle();
    expect(stopped.learning).toBe(false);
    expect(codes(stopped.styles)).toEqual(['modern', 'scandinavian']);
    expect(await audits('growth.style.learning_%')).toHaveLength(2);
  });

  it('learns from delivered marketplace orders and boards together, without a quiz', async () => {
    const set = await m.paidCheckout();
    await m.accept(set.tileOrder);
    await m.accept(set.adhesiveOrder);
    await m.carry('2026-10-16T10:30:00.000Z');
    expect((await m.order(set.tileOrder)).status).toBe('delivered');
    const made = await admin().POST('/admin/catalogue/products', {
      body: {
        categoryId: set.tilesId,
        slug: 'white-wall-tile',
        title: 'White wall tile',
        brand: 'Kajaria',
        description: 'For the kitchen wall.',
        hsn: '69072100',
        attributes: {},
        variants: [{ sku: 'TILE-300-WHT', attributes: {} }],
      } as never,
    });
    expect(made.response.status, JSON.stringify(made.error)).toBe(201);
    const third = made.data!.product.id;
    await admin().POST('/admin/catalogue/products/{id}/status', {
      params: { path: { id: third } },
      body: { status: 'active' },
    });
    const tiles = await productOf(set.tiles);
    const adhesive = await productOf(set.adhesive);
    await collection('industrial-basics', [tiles, adhesive, third], ['industrial']);

    // Not consented: nothing is learnt.
    expect((await myStyle()).styles).toEqual([]);
    // Two delivered products only: below the threshold with no quiz.
    await consent(USER_ID, true);
    expect((await myStyle()).styles).toEqual([]);
    // A third product on a board: the profile is learnt.
    await saveToBoard(third);
    expect(codes((await myStyle()).styles)).toEqual(['industrial']);

    await consent(USER_ID, false);
    expect((await myStyle()).styles).toEqual([]);
  });
});

describe('collections’ tags (ST1, ST5)', () => {
  it('are validated and answered by the public routes', async () => {
    const set = await m.f.setUp();
    const productId = await productOf(set.tiles);
    const bad = await admin().POST('/admin/catalogue/collections', {
      body: { slug: 'bad-tags', title: 'Bad tags', productIds: [productId], styles: ['baroque'] },
    });
    expect(bad.error?.error.code).toBe('STYLE_TAG_UNKNOWN');
    const tooMany = await admin().POST('/admin/catalogue/collections', {
      body: {
        slug: 'too-many',
        title: 'Too many',
        productIds: [productId],
        styles: ['modern', 'minimal', 'boho', 'classic'],
      },
    });
    expect(tooMany.response.status).toBe(400);

    await collection('nordic-floors', [productId], ['scandinavian', 'minimal']);
    const page = await visitor().GET('/v1/catalogue/collections/{slug}', {
      params: { path: { slug: 'nordic-floors' } },
    });
    expect(page.data).toMatchObject({ styles: ['scandinavian', 'minimal'], rooms: ['living'] });
  });
});

describe('deleting the profile (ST7)', () => {
  it('removes it; a later consent starts a new one with no answers', async () => {
    const images = await pool();
    await customer().PUT('/v1/me/style/quiz', {
      body: { answers: answersFor(images, 'classic'), takenAt: h.clock.now().toISOString() },
    });
    const res = await customer().DELETE('/v1/me/style');
    expect(res.response.status).toBe(204);
    expect(await myStyle()).toMatchObject({ styles: [], quizTakenAt: null, learning: false });
    expect(await audits('growth.style.deleted')).toHaveLength(1);
    await consent(USER_ID, true);
    const [row] = await h.service.db
      .select()
      .from(growthStyleProfiles)
      .where(eq(growthStyleProfiles.userId, USER_ID));
    expect(row).toMatchObject({ answers: null, learningSince: expect.any(Date) });
  });

  it('keeps the newest consent time, so an older event after the delete changes nothing', async () => {
    const granted = h.clock.now();
    await consent(USER_ID, true, granted);
    await consent(USER_ID, false, new Date(granted.getTime() + 60_000));
    await customer().DELETE('/v1/me/style');
    await consent(USER_ID, true, new Date(granted.getTime() + 30_000));
    expect(await myStyle()).toMatchObject({ learning: false });
  });

  it('is signed-in only', async () => {
    expect((await visitor().GET('/v1/me/style')).response.status).toBe(401);
  });
});
