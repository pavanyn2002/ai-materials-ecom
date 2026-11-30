// Sellers' product photos (docs/design/operations-gaps.md §3, O5): a proposal carries the seller's
// own photos; Ops choose which become the product's images, copied from the EXIF-free variant into
// new public catalogue images, while the seller's uploads stay private.
import { newId } from '@platform/kernel';
import { eq, inArray, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { catalogueProducts, mediaObjects } from './schema';
import { commerceFixtures, SELLER } from './commerce-fixtures';
import { startHarness, type Harness } from './harness';

let h: Harness;
const f = commerceFixtures(() => h);

beforeAll(async () => {
  h = await startHarness();
});
afterAll(async () => {
  await h?.close();
});
beforeEach(async () => {
  await h.reset();
});

/** A WebP's first bytes: enough for Media's signature check. */
const WEBP = new Uint8Array([
  0x52, 0x49, 0x46, 0x46, 0x24, 0, 0, 0, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x20,
]);

/** A processed product photo of `orgId`: its original and its EXIF-free medium variant. */
async function productPhoto(orgId: string) {
  const id = newId('med');
  const key = `private/product_photo/2026/10/${id}`;
  await h.mediaStore.put(key, new Uint8Array([0xff, 0xd8, 0xff]), 'image/jpeg');
  await h.mediaStore.put(`${key}.medium.webp`, WEBP, 'image/webp');
  await h.service.db.execute(
    sql`insert into media_objects (id, purpose, owner_kind, owner_id, storage_key, content_type, size_bytes, status, variants, created_by, created_at, updated_at, expires_at)
        values (${id}, 'product_photo', 'org', ${orgId}, ${key}, 'image/jpeg', 3, 'ready',
          ${JSON.stringify({ thumb: `${key}.thumb.webp`, medium: `${key}.medium.webp` })}::jsonb,
          'usr_01M4T00000000000000SELLER', now(), now(), now() + interval '14 days')`,
  );
  return id;
}

describe('a proposal’s photos become the product’s images (O5)', () => {
  it('takes the seller’s own photos and copies the chosen ones into public catalogue images', async () => {
    const set = await f.setUp();
    const [first, second] = [await productPhoto(SELLER), await productPhoto(SELLER)];
    const foreign = await productPhoto('org_01M4T00000000000000000SEC2');
    const propose = (photoIds: string[]) =>
      f.seller().POST('/v1/orgs/{orgId}/proposals', {
        params: { path: { orgId: SELLER } },
        body: { title: 'Matte grey floor tile', brand: 'Kajaria', model: 'K-600-MG', photoIds },
      });
    expect((await propose([first, foreign])).error).toMatchObject({
      error: { code: 'PHOTO_NOT_YOURS' },
    });
    const made = await propose([first, second]);
    expect(made.response.status, JSON.stringify(made.error)).toBe(201);
    expect(made.data?.photoIds).toEqual([first, second]);
    // Attached: the uploads no longer expire.
    const taken = await h.service.db
      .select({ expiresAt: mediaObjects.expiresAt })
      .from(mediaObjects)
      .where(inArray(mediaObjects.id, [first, second]));
    expect(taken.every((r) => r.expiresAt === null)).toBe(true);

    const accept = (imageIds: string[], slug: string) =>
      f.admin().POST('/admin/catalogue/proposals/{id}/accept', {
        params: { path: { id: made.data!.id } },
        body: { categoryId: set.tilesId, slug, hsn: '69072100', imageIds },
      });
    expect((await accept([foreign], 'matte-grey-tile')).error).toMatchObject({
      error: { code: 'PROPOSAL_PHOTOS' },
    });
    const accepted = await accept([second], 'matte-grey-tile');
    expect(accepted.response.status, JSON.stringify(accepted.error)).toBe(200);
    const [product] = await h.service.db
      .select()
      .from(catalogueProducts)
      .where(eq(catalogueProducts.id, accepted.data!.productId!));
    expect(product?.imageIds).toHaveLength(1);
    const [image] = await h.service.db
      .select()
      .from(mediaObjects)
      .where(eq(mediaObjects.id, product!.imageIds[0]!));
    // A new public catalogue image, the platform's, made from the WebP variant (no EXIF).
    expect(image).toMatchObject({
      purpose: 'catalogue_image',
      ownerKind: 'platform',
      contentType: 'image/webp',
    });
    expect(image?.id).not.toBe(second);
    const [original] = await h.service.db
      .select()
      .from(mediaObjects)
      .where(eq(mediaObjects.id, second));
    expect(original).toMatchObject({ purpose: 'product_photo', ownerKind: 'org' });
  });
});
