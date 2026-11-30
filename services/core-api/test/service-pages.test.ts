// Service groups and pages Ops write (docs/design/services-and-pages.md S4, S5): one slug space,
// publishing rules, and what the public site may read.
import { auditLog } from '@platform/db-kit';
import { DEFAULT_EDITION, newId, partOn } from '@platform/kernel';
import { like } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { mediaObjects } from './schema';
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
});

const admin = () => h.client('staff-admin');
const anon = () => h.client();
const SAC = '995461';

/** A ready catalogue image, as Media leaves it after the variants job. */
async function image(
  purpose: 'catalogue_image' | 'proof_photo' = 'catalogue_image',
): Promise<string> {
  const id = newId('med');
  const key = `public/${purpose}/2026/10/${id}`;
  await h.service.db.insert(mediaObjects).values({
    id,
    purpose,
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

/** A Solar trade and a rooftop service with one work item. */
async function solarService(code = 'solar_rooftop') {
  await admin().POST('/admin/network/trades', { body: { code: 'solar', name: 'Solar' } });
  await admin().POST('/admin/pricing/tax-rates', {
    body: { code: SAC, rateBps: 1800, effectiveFrom: h.clock.now().toISOString() },
  });
  const made = await admin().POST('/admin/catalogue/services', {
    body: { code, name: 'Rooftop solar', trade: 'solar', sacCode: SAC } as never,
  });
  expect(made.response.status, JSON.stringify(made.error)).toBe(201);
  await admin().POST('/admin/catalogue/services/{code}/work-items', {
    params: { path: { code } },
    body: { name: 'Panel mounting', unit: 'nos', includesMaterials: true } as never,
  });
}

const group = (code: string, slug: string) =>
  admin().POST('/admin/catalogue/service-groups', {
    body: { code, name: 'Energy', slug, summary: 'Power your home from the sun.' },
  });

const page = (slug: string, extra: Record<string, unknown> = {}, code = 'solar_rooftop') =>
  admin().PUT('/admin/catalogue/services/{code}/page', {
    params: { path: { code } },
    body: {
      slug,
      groupCode: 'energy',
      headline: 'Rooftop solar for your home',
      summary: 'Panels sized to your roof and bills, installed by verified vendors.',
      body: 'We survey the roof.\n\nThen we install.',
      highlights: ['Net metering paperwork handled'],
      steps: [{ title: 'Survey', text: 'A visit to measure the roof.' }],
      faqs: [{ question: 'How long does it take?', answer: 'About a week.' }],
      ...extra,
    } as never,
  });

const publish = (code = 'solar_rooftop') =>
  admin().POST('/admin/catalogue/services/{code}/page/publish', { params: { path: { code } } });

/** Service pages show the services catalogue, Projects' (editions.md §2.2): where the default edition has it. */
const describeServices = describe.runIf(partOn(DEFAULT_EDITION, 'catalogue.services'));

describeServices('service pages (S5)', () => {
  it('reach the site only when published, with the group, work items and ready images', async () => {
    await solarService();
    expect((await group('energy', 'energy')).response.status).toBe(201);
    const photo = await image();
    const saved = await page('rooftop-solar', { imageIds: [photo] });
    expect(saved.data).toMatchObject({ status: 'draft', slug: 'rooftop-solar' });

    const hidden = await anon().GET('/v1/catalogue/service-pages/{slug}', {
      params: { path: { slug: 'rooftop-solar' } },
    });
    expect(hidden.response.status).toBe(404);

    expect((await publish()).data?.status).toBe('published');
    const shown = await anon().GET('/v1/catalogue/service-pages/{slug}', {
      params: { path: { slug: 'rooftop-solar' } },
    });
    expect(shown.data).toMatchObject({
      headline: 'Rooftop solar for your home',
      service: { code: 'solar_rooftop', name: 'Rooftop solar' },
      group: { slug: 'energy', name: 'Energy' },
      workItems: [{ name: 'Panel mounting', unit: 'nos' }],
      images: [{ id: photo }],
    });

    const index = await anon().GET('/v1/catalogue/service-groups');
    expect(index.data?.groups).toEqual([
      expect.objectContaining({
        slug: 'energy',
        pages: [expect.objectContaining({ slug: 'rooftop-solar' })],
      }),
    ]);

    // Editing a live page keeps it live.
    const edited = await page('rooftop-solar', { headline: 'Rooftop solar, done right' });
    expect(edited.data?.status).toBe('published');

    const audited = await h.service.db
      .select()
      .from(auditLog)
      .where(like(auditLog.action, 'catalogue.service_page.%'));
    expect(audited.map((a) => a.action)).toContain('catalogue.service_page.published');
  });

  it('leave the site with an archived service, and move out of an archived group', async () => {
    await solarService();
    await group('energy', 'energy');
    await page('rooftop-solar');
    await publish();

    await admin().PATCH('/admin/catalogue/service-groups/{code}', {
      params: { path: { code: 'energy' } },
      body: { status: 'archived' },
    });
    const index = await anon().GET('/v1/catalogue/service-groups');
    expect(index.data?.groups).toEqual([]);
    expect(index.data?.ungrouped.map((c) => c.slug)).toEqual(['rooftop-solar']);
    const groupPage = await anon().GET('/v1/catalogue/service-groups/{slug}', {
      params: { path: { slug: 'energy' } },
    });
    expect(groupPage.response.status).toBe(404);

    // Archiving a service needs its work items archived first (R1).
    const [item] = (await admin().GET('/admin/catalogue/services')).data!.services.find(
      (s) => s.code === 'solar_rooftop',
    )!.workItems;
    await admin().PUT('/admin/catalogue/work-items/{id}', {
      params: { path: { id: item!.id } },
      body: {
        name: item!.name,
        unit: item!.unit,
        includesMaterials: true,
        status: 'archived',
      } as never,
    });
    const archived = await admin().POST('/admin/catalogue/services/{code}/status', {
      params: { path: { code: 'solar_rooftop' } },
      body: { status: 'archived' },
    });
    expect(archived.response.status, JSON.stringify(archived.error)).toBe(200);
    const gone = await anon().GET('/v1/catalogue/service-pages/{slug}', {
      params: { path: { slug: 'rooftop-solar' } },
    });
    expect(gone.response.status).toBe(404);
    // Unpublished and republished, it still needs an active service.
    await admin().POST('/admin/catalogue/services/{code}/page/unpublish', {
      params: { path: { code: 'solar_rooftop' } },
    });
    expect((await publish()).error?.error.code).toBe('SERVICE_ARCHIVED');
  });
});

describeServices('one slug space (S4) and the checks', () => {
  it('refuses a slug a group or another page holds', async () => {
    await solarService();
    await solarService('solar_water');
    await group('energy', 'energy');
    expect((await page('energy')).error?.error.code).toBe('SLUG_TAKEN');
    expect((await page('rooftop-solar')).response.status).toBe(200);
    expect((await page('rooftop-solar', {}, 'solar_water')).error?.error.code).toBe('SLUG_TAKEN');
    expect((await group('heat', 'rooftop-solar')).error?.error.code).toBe('SLUG_TAKEN');
    expect((await group('energy', 'energy-2')).error?.error.code).toBe('CONFLICT');
    // A page keeps its own slug through a save.
    expect((await page('rooftop-solar', { headline: 'Again' })).response.status).toBe(200);
  });

  it('takes only public catalogue images and active groups', async () => {
    await solarService();
    await group('energy', 'energy');
    const proof = await image('proof_photo');
    expect((await page('rooftop-solar', { imageIds: [proof] })).error?.error.code).toBe(
      'IMAGE_NOT_PUBLIC',
    );
    await admin().PATCH('/admin/catalogue/service-groups/{code}', {
      params: { path: { code: 'energy' } },
      body: { status: 'archived' },
    });
    expect((await page('rooftop-solar')).error?.error.code).toBe('GROUP_ARCHIVED');
    expect((await page('rooftop-solar', { groupCode: null })).response.status).toBe(200);
  });

  it('keeps writes to catalogue managers', async () => {
    await solarService();
    const ops = h.client('staff-ops');
    const refused = await ops.POST('/admin/catalogue/service-groups', {
      body: { code: 'energy', name: 'Energy', slug: 'energy' },
    });
    expect(refused.response.status).toBe(403);
    const missing = await admin().GET('/admin/catalogue/services/{code}/page', {
      params: { path: { code: 'solar_rooftop' } },
    });
    expect(missing.response.status).toBe(404);
  });
});
