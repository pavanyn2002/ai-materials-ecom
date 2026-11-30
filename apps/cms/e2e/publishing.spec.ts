// Publishing in Payload's admin (docs/design/content.md §3): a page drafted there stays off the
// site; published, `web` renders it; an edit published later shows on `web` without waiting for
// its cache to expire (C4); and a page whose slug changes leaves a permanent redirect from its old
// address to the new one (C2). A service page with Projects; without it (editions.md §7), an
// ideas article, the shared base's page, through the same steps.
import { specEdition } from '@platform/kernel/edition-specs';
import { expect, test, type APIRequestContext } from '@playwright/test';
import { signIn, unique, WEB } from './stack';

/** The page drafted: a service page (Projects'), else an ideas article (shared). */
const PAGE =
  specEdition(process.env) === 'materials'
    ? { collection: 'articles', prefix: '/ideas' }
    : { collection: 'service-pages', prefix: '/services' };

/** The public content API's copy of the page, as `web` reads it (published only). */
async function published(request: APIRequestContext, slug: string) {
  const res = await request.get(
    `/api/${PAGE.collection}?where[slug][equals]=${slug}&where[_status][equals]=published&depth=0`,
  );
  const body = (await res.json()) as { docs: { title: string; slug: string }[] };
  return body.docs[0] ?? null;
}

/** web's page at `path`: its status, and its h1 when it has one. */
async function onWeb(request: APIRequestContext, path: string) {
  const res = await request.get(`${WEB}${path}`, { maxRedirects: 0 });
  const html = res.status() === 200 ? await res.text() : '';
  return {
    status: res.status(),
    location: res.headers()['location'] ?? null,
    h1: /<h1[^>]*>(.*?)<\/h1>/s.exec(html)?.[1] ?? null,
  };
}

test('a page drafted, published and edited in the admin shows on web, and its move redirects', async ({
  page,
  request,
}) => {
  const slug = `cms-e2e-tiling-${unique()}`;
  const moved = `${slug}-moved`;
  await signIn(page);

  // Drafted: saved in the CMS, but neither the public API nor web has it.
  await page.goto(`/admin/collections/${PAGE.collection}/create`);
  await page.locator('#field-title').fill('Bathroom tiling, drafted');
  await page.locator('#field-slug').fill(slug);
  if (PAGE.collection === 'service-pages') {
    await page.locator('#field-serviceCode').fill('tiling');
    await page.locator('#field-summary').fill('Wall and floor tiling by checked vendors.');
  } else {
    await page.locator('#field-excerpt').fill('Wall and floor tiles, laid level.');
  }
  await page.locator('#action-save-draft').click();
  await expect(page).toHaveURL(new RegExp(`/admin/collections/${PAGE.collection}/\\d+`));
  expect(await published(request, slug)).toBeNull();
  expect((await onWeb(request, `${PAGE.prefix}/${slug}`)).status).toBe(404);

  // Published: web renders it.
  await page.locator('#action-save').click();
  await expect
    .poll(async () => (await published(request, slug))?.title)
    .toBe('Bathroom tiling, drafted');
  await expect
    .poll(async () => (await onWeb(request, `${PAGE.prefix}/${slug}`)).h1, { timeout: 60_000 })
    .toBe('Bathroom tiling, drafted');

  // Edited and published again: web refreshes on the CMS's word, well within its hour's cache.
  await page.locator('#field-title').fill('Bathroom tiling, done right');
  await page.locator('#action-save').click();
  await expect
    .poll(async () => (await onWeb(request, `${PAGE.prefix}/${slug}`)).h1, { timeout: 60_000 })
    .toBe('Bathroom tiling, done right');

  // Moved: the old address redirects permanently to the new one, through a redirect the CMS wrote.
  await page.locator('#field-slug').fill(moved);
  await page.locator('#action-save').click();
  await expect.poll(async () => (await published(request, moved))?.slug).toBe(moved);
  const redirects = await request.get(
    `/api/redirects?where[from][equals]=${PAGE.prefix}/${slug}&depth=0`,
  );
  expect(((await redirects.json()) as { docs: { to: string }[] }).docs).toEqual([
    expect.objectContaining({ to: `${PAGE.prefix}/${moved}` }),
  ]);
  await expect
    .poll(
      async () => {
        const old = await onWeb(request, `${PAGE.prefix}/${slug}`);
        return `${old.status} ${old.location ?? ''}`;
      },
      { timeout: 60_000 },
    )
    .toMatch(new RegExp(`^30[18] .*${PAGE.prefix}/${moved}$`));
  expect((await onWeb(request, `${PAGE.prefix}/${moved}`)).h1).toBe('Bathroom tiling, done right');
});
