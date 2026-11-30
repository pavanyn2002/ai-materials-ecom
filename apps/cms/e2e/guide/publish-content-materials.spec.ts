// The guide's CMS flow in the Materials edition: the twin of publish-content.spec.ts
// (docs/design/editions.md §7), whose service page, course and gallery are Projects' content and
// are hidden from Materials' editors (§4.4). An editor signs in with their staff account, drafts a
// material guide and publishes it, then publishes a trade event. Both flows write the guide's
// `publish-content` page, each for its own product, so this one captures in Materials alone:
// Combined keeps the steps it always had. Derived from sign-in.spec.ts and publishing.spec.ts (the
// event drafted through the API, as courses.spec.ts drafts a course, and the same checks that the
// site has each result). The CMS does not depend on @brand/site-ui, so the guide's helper is
// imported from its package by path.
import { specEdition } from '@platform/kernel/edition-specs';
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { guideStep } from '../../../../packages/site-ui/e2e/guide';
import { draft, signIn, WEB } from '../stack';

const FLOW = 'publish-content';
const shot = (page: Page, step: number, title: string, caption: string, fullPage = false) =>
  guideStep(page, test.info(), { app: 'cms', flow: FLOW, step, title, caption, fullPage });

/** The public content API's copy of a document, as the website reads it (published only). */
async function published(request: APIRequestContext, collection: string, slug: string) {
  const res = await request.get(
    `/api/${collection}?where[slug][equals]=${slug}&where[_status][equals]=published&depth=0`,
  );
  const body = (await res.json()) as { docs: { title: string }[] };
  return body.docs[0] ?? null;
}

/** The website's h1 at `path`, or null. */
async function headingOnWeb(request: APIRequestContext, path: string) {
  const res = await request.get(`${WEB}${path}`, { maxRedirects: 0 });
  const html = res.status() === 200 ? await res.text() : '';
  return /<h1[^>]*>(.*?)<\/h1>/s.exec(html)?.[1] ?? null;
}

/**
 * A slug the editor shows, plain on a first attempt. Each gate run starts from an empty database;
 * a retry runs again in the same one, so it takes the attempt's number.
 */
const slugOf = (words: string) =>
  test.info().retry > 0 ? `${words}-${test.info().retry + 1}` : words;

const DAY_MS = 86_400_000;
/** Six in the evening in India, three weeks on: an event still to come whenever the guide runs. */
function eveningAhead(): Date {
  const day = new Date(Date.now() + 21 * DAY_MS).toISOString().slice(0, 10);
  return new Date(`${day}T18:00:00+05:30`);
}

test('guide: publish a material guide and a trade event @materials', async ({ page, request }) => {
  test.skip(
    specEdition(process.env) !== 'materials',
    'Combined’s guide keeps the service page, course and gallery (publish-content.spec.ts).',
  );
  test.setTimeout(240_000);
  await signIn(page);
  await shot(
    page,
    1,
    'Sign in to the content editor',
    'Editors sign in with their staff account; there is no separate password. The menu lists everything you can edit: material guides, events and more.',
  );

  // A material guide, drafted and published.
  const slug = slugOf('choosing-floor-tiles');
  await page.goto('/admin/collections/material-guides/create');
  await page.locator('#field-title').fill('Choosing floor tiles');
  await page.locator('#field-slug').fill(slug);
  // The shop category the smoke run makes (scripts/smoke-materials.ts).
  await page.locator('#field-categorySlug').fill('smoke-site-materials');
  await shot(
    page,
    2,
    'Write a material guide',
    'Give the guide its title, its address on the website and the shop category it is about. Add the body and the products it recommends.',
  );
  await page.locator('#action-save-draft').click();
  await expect(page).toHaveURL(/\/admin\/collections\/material-guides\/\d+/);
  expect(await published(request, 'material-guides', slug)).toBeNull();
  await shot(
    page,
    3,
    'Save it as a draft',
    'A draft is saved but stays off the website until you publish it.',
  );

  await page.locator('#action-save').click();
  await expect
    .poll(async () => (await published(request, 'material-guides', slug))?.title)
    .toBe('Choosing floor tiles');
  await expect
    .poll(async () => headingOnWeb(request, `/guides/${slug}`), { timeout: 60_000 })
    .toBe('Choosing floor tiles');
  await shot(
    page,
    4,
    'Publish it',
    'Publish and the guide shows on the website straight away. Later edits show as soon as you publish them again.',
  );

  // A trade event, published to the trade buyers' page.
  const event = slugOf('large-format-tile-evening');
  const startsAt = eveningAhead();
  const id = await draft(page, 'events', {
    title: 'Large-format tile evening',
    slug: event,
    kind: 'event',
    startsAt: startsAt.toISOString(),
    endsAt: new Date(startsAt.getTime() + 2 * 3_600_000).toISOString(),
    venue: 'Kaveri Ceramics showroom, 100 Feet Road',
    city: 'Bengaluru',
    online: false,
    summary: 'See the new 600 × 1200 tiles laid, and meet the people who make them.',
    audience: 'trade',
    capacity: 40,
  });
  await page.goto(`/admin/collections/events/${id}`);
  await expect(page.locator('#field-title')).toHaveValue('Large-format tile evening');
  await shot(
    page,
    5,
    'Add a trade event',
    'An event has its kind, when it starts and ends, where it is held and a short summary. Tick Online and leave the venue empty for one held online.',
    true,
  );
  await page.locator('#action-save').click();
  await expect
    .poll(async () => (await published(request, 'events', event))?.title)
    .toBe('Large-format tile evening');
  await expect
    .poll(async () => headingOnWeb(request, `/trade/events/${event}`), { timeout: 60_000 })
    .toBe('Large-format tile evening');
  await shot(
    page,
    6,
    'Publish the event',
    'Once published, the event shows on the trade buyers’ page and on a page of its own.',
  );
});
