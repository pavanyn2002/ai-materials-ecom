// Moodboards (docs/design/storefront.md §2–§4): a customer's own boards of products through the
// API; every route refuses anyone else's board (SF6), the limits hold, and a guest board moves in
// once by its reference (SF7).
import { auditLog } from '@platform/db-kit';
import { newId } from '@platform/kernel';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { mediaObjects } from './schema';
import {
  BOARDS_PER_CUSTOMER,
  MAX_BOARDS,
  MAX_ITEMS,
  moodboardItems,
  skipReason,
} from '../src/modules/boards';
import { startHarness, type Harness } from './harness';

let h: Harness;

beforeAll(async () => {
  h = await startHarness();
});
afterAll(async () => {
  await h?.close();
});
beforeEach(async () => {
  await h.reset();
  await h.service.db.execute(sql`truncate moodboard_items, moodboards cascade`);
});

const admin = () => h.client('staff-admin');
/** Two customers, a staff member and a visitor. */
const customer = () => h.client('household-owner');
const other = () => h.client('outsider');
const CUSTOMER = 'usr_01M4T0000000000000000HOUSE';

/** A ready catalogue image, as Media leaves it after the variants job. */
async function image(): Promise<string> {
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

/** A category, a GST rate, one product on sale with two variants and one still a draft. */
async function catalogue() {
  const rate = await admin().POST('/admin/pricing/tax-rates', {
    body: { code: '69072100', rateBps: 1800, effectiveFrom: h.clock.now().toISOString() },
  });
  expect(rate.response.status).toBe(201);
  const created = await admin().POST('/admin/catalogue/categories', {
    body: {
      slug: 'floor-tiles',
      name: 'Floor tiles',
      attributes: [
        { key: 'size', label: 'Size', type: 'text', level: 'variant', required: true, facet: true },
      ],
    } as never,
  });
  expect(created.response.status, JSON.stringify(created.error)).toBe(201);
  const categoryId = (created.data as { id: string }).id;
  const make = async (slug: string, skus: string[], imageIds: string[] = []) => {
    const res = await admin().POST('/admin/catalogue/products', {
      body: {
        categoryId,
        slug,
        title: `Vitrified tile ${slug}`,
        brand: 'Kajaria',
        description: 'A large-format glazed vitrified tile for floors and walls in any room.',
        hsn: '69072100',
        attributes: {},
        imageIds,
        variants: skus.map((sku) => ({ sku, attributes: { size: sku } })),
      } as never,
    });
    expect(res.response.status, JSON.stringify(res.error)).toBe(201);
    return res.data!.product.id;
  };
  const statuario = await make('statuario', ['STAT-600', 'STAT-800'], [await image()]);
  const published = await admin().POST('/admin/catalogue/products/{id}/status', {
    params: { path: { id: statuario } },
    body: { status: 'active' },
  });
  expect(published.response.status, JSON.stringify(published.error)).toBe(200);
  await make('onyx-draft', ['ONYX-600']);
  return { statuario };
}

const createBoard = (body: object, who = customer()) =>
  who.POST('/v1/me/boards', { body: { name: 'Kitchen', ...body } as never });
const board = (boardId: string) => ({ params: { path: { boardId } } });
const addItem = (boardId: string, body: object, who = customer()) =>
  who.POST('/v1/me/boards/{boardId}/items', { ...board(boardId), body: body as never });

describe('saving rules', () => {
  it('saves what is on sale, with a SKU the product has', () => {
    const product = {
      id: 'prd_1',
      slug: 'a',
      title: 'A',
      brand: 'B',
      categoryName: 'C',
      imageUrl: null,
      skus: ['A-1'],
    };
    expect(skipReason(undefined, null)).toBe('not_on_sale');
    expect(skipReason(product, 'A-2')).toBe('sku_unknown');
    expect(skipReason(product, 'A-1')).toBeNull();
    expect(skipReason(product, null)).toBeNull();
  });
});

describe('a customer’s boards', () => {
  it('creates, lists, reads, renames and deletes a board, auditing ids and counts only', async () => {
    const { statuario } = await catalogue();
    const made = await createBoard({ items: [{ productSlug: 'statuario', sku: 'STAT-600' }] });
    expect(made.response.status, JSON.stringify(made.error)).toBe(201);
    const id = made.data!.board.id;
    expect(made.data).toMatchObject({
      board: {
        name: 'Kitchen',
        items: [
          {
            productId: statuario,
            productSlug: 'statuario',
            sku: 'STAT-600',
            title: 'Vitrified tile statuario',
            brand: 'Kajaria',
            categoryName: 'Floor tiles',
            imageUrl: expect.stringMatching(/thumb\.webp$/),
          },
        ],
      },
      skipped: [],
    });

    const list = await customer().GET('/v1/me/boards');
    expect(list.data?.boards).toEqual([
      expect.objectContaining({
        id,
        name: 'Kitchen',
        itemCount: 1,
        covers: [expect.stringMatching(/thumb\.webp$/)],
      }),
    ]);

    h.clock.advance(60_000);
    const renamed = await customer().PUT('/v1/me/boards/{boardId}', {
      ...board(id),
      body: { name: '  Guest bath  ' },
    });
    expect(renamed.data).toMatchObject({ id, name: 'Guest bath' });
    expect((await customer().GET('/v1/me/boards/{boardId}', board(id))).data?.name).toBe(
      'Guest bath',
    );

    h.clock.advance(60_000);
    const removed = await customer().DELETE('/v1/me/boards/{boardId}', board(id));
    expect(removed.response.status).toBe(204);
    expect((await customer().GET('/v1/me/boards/{boardId}', board(id))).response.status).toBe(404);
    // The board's items went with it.
    expect(await h.service.db.select().from(moodboardItems)).toEqual([]);

    const rows = await h.service.db
      .select()
      .from(auditLog)
      .where(eq(auditLog.aggregateId, id))
      .orderBy(auditLog.createdAt);
    expect(rows.map((r) => [r.action, r.actorId])).toEqual([
      ['board.created', CUSTOMER],
      ['board.updated', CUSTOMER],
      ['board.deleted', CUSTOMER],
    ]);
    expect(rows[0]!.after).toEqual({ items: 1, skipped: 0, fromGuest: false, fromTemplate: false });
    // The name is the customer's own words: never in the audit log.
    expect(JSON.stringify(rows)).not.toMatch(/Kitchen|Guest bath/);
  });

  it('saves a product or a variant once each, newest first, and refuses what is not on sale', async () => {
    await catalogue();
    const id = (await createBoard({})).data!.board.id;
    const first = await addItem(id, { productSlug: 'statuario' });
    expect(first.response.status, JSON.stringify(first.error)).toBe(201);
    expect(first.data?.sku).toBeNull();
    h.clock.advance(1_000);
    const variant = await addItem(id, { productSlug: 'statuario', sku: 'STAT-800' });
    expect(variant.response.status).toBe(201);

    const again = await addItem(id, { productSlug: 'statuario', sku: 'STAT-800' });
    expect(again.response.status).toBe(200);
    expect(again.data?.id).toBe(variant.data?.id);

    expect((await addItem(id, { productSlug: 'onyx-draft' })).error?.error.code).toBe(
      'PRODUCT_NOT_ON_SALE',
    );
    expect((await addItem(id, { productSlug: 'no-such-thing' })).error?.error.code).toBe(
      'PRODUCT_NOT_ON_SALE',
    );
    expect(
      (await addItem(id, { productSlug: 'statuario', sku: 'STAT-999' })).error?.error.code,
    ).toBe('SKU_UNKNOWN');
    expect((await addItem(id, { productSlug: 'Not A Slug' })).response.status).toBe(400);

    const shown = (await customer().GET('/v1/me/boards/{boardId}', board(id))).data!;
    expect(shown.items.map((i) => i.sku)).toEqual(['STAT-800', null]);

    const removed = await customer().DELETE('/v1/me/boards/{boardId}/items/{itemId}', {
      params: { path: { boardId: id, itemId: first.data!.id } },
    });
    expect(removed.response.status).toBe(204);
    const gone = await customer().DELETE('/v1/me/boards/{boardId}/items/{itemId}', {
      params: { path: { boardId: id, itemId: first.data!.id } },
    });
    expect(gone.response.status).toBe(404);
    expect((await customer().GET('/v1/me/boards/{boardId}', board(id))).data!.items).toHaveLength(
      1,
    );
  });
});

describe('owner checks (SF6)', () => {
  it('keeps every route to the board’s owner: others see nothing, staff and visitors are refused', async () => {
    await catalogue();
    const id = (await createBoard({ items: [{ productSlug: 'statuario' }] })).data!.board.id;
    const itemId = (await customer().GET('/v1/me/boards/{boardId}', board(id))).data!.items[0]!.id;
    const outsider = other();

    expect((await outsider.GET('/v1/me/boards')).data?.boards).toEqual([]);
    expect((await outsider.GET('/v1/me/boards/{boardId}', board(id))).response.status).toBe(404);
    expect(
      (await outsider.PUT('/v1/me/boards/{boardId}', { ...board(id), body: { name: 'Mine' } }))
        .response.status,
    ).toBe(404);
    expect(
      (await addItem(id, { productSlug: 'statuario', sku: 'STAT-600' }, outsider)).response.status,
    ).toBe(404);
    expect(
      (
        await outsider.DELETE('/v1/me/boards/{boardId}/items/{itemId}', {
          params: { path: { boardId: id, itemId } },
        })
      ).response.status,
    ).toBe(404);
    expect((await outsider.DELETE('/v1/me/boards/{boardId}', board(id))).response.status).toBe(404);

    expect((await h.client('staff-admin').GET('/v1/me/boards')).response.status).toBe(403);
    expect((await h.client().GET('/v1/me/boards')).response.status).toBe(401);
    expect((await h.client().POST('/v1/me/boards', { body: { name: 'x' } })).response.status).toBe(
      401,
    );

    // The owner's board is untouched.
    const kept = (await customer().GET('/v1/me/boards/{boardId}', board(id))).data!;
    expect(kept).toMatchObject({ name: 'Kitchen', items: [{ id: itemId }] });
  });
});

describe('the guest board (SF7)', () => {
  it('moves in once by its reference, skipping what is not on sale', async () => {
    const { statuario } = await catalogue();
    const clientRef = '8d0f4a52-91a3-4c3e-9b56-2f2d64f1c7aa';
    const guest = {
      name: 'Saved before you signed in',
      clientRef,
      items: [
        { productSlug: 'statuario', sku: 'STAT-600' },
        { productSlug: 'statuario', sku: 'STAT-600' },
        { productSlug: 'statuario' },
        { productSlug: 'onyx-draft' },
        { productSlug: 'statuario', sku: 'STAT-999' },
      ],
    };
    const moved = await createBoard(guest);
    expect(moved.response.status, JSON.stringify(moved.error)).toBe(201);
    expect(moved.data!.board.items.map((i) => [i.productId, i.sku])).toEqual(
      expect.arrayContaining([
        [statuario, 'STAT-600'],
        [statuario, null],
      ]),
    );
    expect(moved.data!.board.items).toHaveLength(2);
    expect(moved.data!.skipped).toEqual([
      { productSlug: 'onyx-draft', sku: null, reason: 'not_on_sale' },
      { productSlug: 'statuario', sku: 'STAT-999', reason: 'sku_unknown' },
    ]);

    // A retry (a lost answer, a second tab) returns the same board and adds nothing.
    const [again, alsoAgain] = await Promise.all([createBoard(guest), createBoard(guest)]);
    expect([again.response.status, alsoAgain.response.status]).toEqual([200, 200]);
    expect(again.data!.board.id).toBe(moved.data!.board.id);
    expect(alsoAgain.data!.board.items).toHaveLength(2);
    expect((await customer().GET('/v1/me/boards')).data!.boards).toHaveLength(1);

    // References are per customer: someone else's board is their own.
    const theirs = await createBoard(guest, other());
    expect(theirs.response.status).toBe(201);
    expect(theirs.data!.board.id).not.toBe(moved.data!.board.id);
    expect((await createBoard({ clientRef: 'short' })).response.status).toBe(400);
  });
});

describe('limits (SF6)', () => {
  it(`keeps at most ${MAX_BOARDS} boards and ${MAX_ITEMS} things on each`, async () => {
    await catalogue();
    const made = await Promise.all(
      Array.from({ length: MAX_BOARDS + 2 }, (_, n) => createBoard({ name: `Room ${n}` })),
    );
    const statuses = made.map((m) => m.response.status).sort();
    expect(statuses.filter((s) => s === 201)).toHaveLength(MAX_BOARDS);
    expect(made.filter((m) => m.error?.error.code === 'BOARD_LIMIT')).toHaveLength(2);

    const id = made.find((m) => m.response.status === 201)!.data!.board.id;
    await h.service.db.insert(moodboardItems).values(
      Array.from({ length: MAX_ITEMS }, (_, n) => ({
        id: newId('bdi'),
        boardId: id,
        productId: newId('prd'),
        productSlug: `filler-${n}`,
        sku: null,
        title: `Filler ${n}`,
        brand: 'Any',
        categoryName: 'Floor tiles',
        imageUrl: null,
        addedAt: h.clock.now(),
      })),
    );
    expect((await addItem(id, { productSlug: 'statuario' })).error?.error.code).toBe('BOARD_FULL');
    expect(
      (
        await createBoard({
          name: 'Too many',
          items: Array.from({ length: MAX_ITEMS + 1 }, () => ({ productSlug: 'statuario' })),
        })
      ).response.status,
    ).toBe(400);
  });

  it('takes the limits in force from the settings (configuration.md S3)', async () => {
    await catalogue();
    const ops = { id: 'usr_boards_ops', permissions: ['catalogue:manage' as const] };
    await h.deps.settings.create(BOARDS_PER_CUSTOMER.key, { value: 1 }, ops);
    expect((await createBoard({ name: 'One' })).response.status).toBe(201);
    const second = await createBoard({ name: 'Two' });
    expect(second.error?.error).toMatchObject({
      code: 'BOARD_LIMIT',
      message: 'Keep at most 1 boards.',
    });
  });
});
