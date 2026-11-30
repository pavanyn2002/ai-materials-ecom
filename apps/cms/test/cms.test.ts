// The CMS on a real Postgres (docs/design/content.md C1–C4, C6): staff sign-in through the
// Identity-backed strategy, published-only reads, the publish permission, redirects when a page
// moves, cache refresh in `web`, and galleries held back without consent.
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import pg from 'pg';
import { getPayload, type Payload } from 'payload';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { SESSION_COOKIE, type StaffProfile } from '../src/auth/staff';
import { cmsConfig } from '../src/build-config';
import type { CourseSync } from '../src/hooks/courses';
import type { ConsentCheck } from '../src/hooks/publishing';
import { migrations } from '../src/migrations';

const STAFF: Record<string, StaffProfile> = {
  publisher: {
    userId: 'usr_01M4T00000000000000PUBLISH',
    displayName: 'Priya Publisher',
    permissions: ['content:edit', 'content:publish'],
  },
  writer: {
    userId: 'usr_01M4T0000000000000000WRITE',
    displayName: 'Wasim Writer',
    permissions: ['content:edit'],
  },
  finance: {
    userId: 'usr_01M4T000000000000000FINANC',
    displayName: 'Farah Finance',
    permissions: ['ledger:export'],
  },
};

let container: StartedPostgreSqlContainer;
let payload: Payload;
const notified: string[][] = [];
let consentAnswer: Awaited<ReturnType<ConsentCheck>> = 'unavailable';
let publicConsentActive = true;
/** What Growth was sent for courses, and whether it takes them (certification.md §6). */
const courseCalls: { kind: 'publish' | 'withdraw'; code: string; answers?: number[] }[] = [];
let growthTakes = true;
const courses: CourseSync = {
  publish: async (code, course) => {
    courseCalls.push({ kind: 'publish', code, answers: course.questions.map((q) => q.answer) });
    return growthTakes
      ? { ok: true }
      : { ok: false, message: 'Question 1 needs its right option.' };
  },
  withdraw: async (code) => {
    courseCalls.push({ kind: 'withdraw', code });
    return growthTakes ? { ok: true } : { ok: false, message: 'Growth is down.' };
  },
};

const headersFor = (token: string) =>
  new Headers({ cookie: `other=1; ${SESSION_COOKIE}=${token}` });
async function userFor(token: string) {
  const { user } = await payload.auth({ headers: headersFor(token) });
  return user;
}

beforeAll(async () => {
  container = await new PostgreSqlContainer('postgres:17-alpine').start();
  const admin = new pg.Client({ connectionString: container.getConnectionUri() });
  await admin.connect();
  // As provisionService does for every service (ADR-0003).
  await admin.query(`create role cms_rw with login password 'pw'`);
  await admin.query(`grant cms_rw to current_user`);
  await admin.query(`create schema cms authorization cms_rw`);
  await admin.query(`alter role cms_rw set search_path = cms`);
  await admin.query('revoke all on schema public from public');
  await admin.end();
  const url = new URL(container.getConnectionUri());
  url.username = 'cms_rw';
  url.password = 'pw';

  const config = cmsConfig({
    env: {
      DATABASE_URL: url.toString(),
      PAYLOAD_SECRET: 'x'.repeat(40),
      CMS_URL: 'http://cms.test',
      AWS_REGION: 'ap-south-1',
    },
    fetchStaff: async (token) => STAFF[token] ?? null,
    notify: async (request) => {
      notified.push(request.tags);
      return true;
    },
    consent: async () => consentAnswer,
    publicConsent: async () => publicConsentActive,
    courses,
  });
  payload = await getPayload({ config });
  // Payload types migrations loosely; these are the generated ones.
  await payload.db.migrate({ migrations: migrations as never });
}, 180_000);

afterAll(async () => {
  // Idle connections see the container go away; that is expected here.
  (
    payload?.db as unknown as { pool?: { on: (e: string, f: () => void) => void } } | undefined
  )?.pool?.on('error', () => undefined);
  await payload?.destroy();
  await container?.stop();
});

/** Payload's validation error lists each field's own message under `data.errors`. */
const invalid = (pattern: RegExp) => ({
  data: { errors: [expect.objectContaining({ message: expect.stringMatching(pattern) })] },
});

beforeEach(async () => {
  consentAnswer = 'unavailable';
  publicConsentActive = true;
  growthTakes = true;
  for (const collection of [
    'courses',
    'redirects',
    'events',
    'galleries',
    'localities',
    'cities',
    'service-pages',
  ] as const) {
    await payload.delete({ collection, where: { id: { exists: true } }, overrideAccess: true });
  }
  notified.length = 0;
  courseCalls.length = 0;
});

const servicePage = (slug: string, status: 'draft' | 'published') => ({
  title: `Tiling ${slug}`,
  slug,
  serviceCode: 'tiling',
  summary: 'Floor and wall tiling by background-checked vendors.',
  _status: status,
});

describe('staff sign-in (C6)', () => {
  it('admits staff with content:edit through their Identity session, once each', async () => {
    expect((await payload.auth({ headers: new Headers() })).user).toBeNull();
    expect(await userFor('nobody')).toBeNull();
    expect(await userFor('finance')).toBeNull();

    const [first, again] = await Promise.all([userFor('writer'), userFor('writer')]);
    expect(first).toMatchObject({
      collection: 'editors',
      identityUserId: STAFF['writer']!.userId,
      permissions: ['content:edit'],
    });
    expect(again?.id).toBe(first?.id);
    const editors = await payload.find({ collection: 'editors', overrideAccess: true });
    expect(editors.docs.filter((e) => e.identityUserId === STAFF['writer']!.userId)).toHaveLength(
      1,
    );

    // Only the strategy creates editors, and the public cannot list them.
    await expect(
      payload.create({
        collection: 'editors',
        data: { identityUserId: 'usr_x' },
        overrideAccess: false,
        user: first,
      }),
    ).rejects.toThrow();
    await expect(payload.find({ collection: 'editors', overrideAccess: false })).rejects.toThrow();
  });
});

describe('publishing (C1, C4)', () => {
  it('shows the public published pages only, and needs content:publish to publish', async () => {
    const writer = await userFor('writer');
    const publisher = await userFor('publisher');
    const draft = await payload.create({
      collection: 'service-pages',
      data: servicePage('tiling', 'draft'),
      draft: true,
      overrideAccess: false,
      user: writer,
    });
    expect(notified).toEqual([]);
    const publicView = () => payload.find({ collection: 'service-pages', overrideAccess: false });
    expect((await publicView()).docs).toHaveLength(0);
    expect(
      (await payload.find({ collection: 'service-pages', overrideAccess: false, user: writer }))
        .docs,
    ).toHaveLength(1);

    await expect(
      payload.update({
        collection: 'service-pages',
        id: draft.id,
        data: { _status: 'published' },
        overrideAccess: false,
        user: writer,
      }),
    ).rejects.toThrow(/content:publish/);

    await payload.update({
      collection: 'service-pages',
      id: draft.id,
      data: { _status: 'published' },
      overrideAccess: false,
      user: publisher,
    });
    expect((await publicView()).docs.map((d) => d.slug)).toEqual(['tiling']);
    expect(notified).toEqual([['cms:service-pages']]);

    // A writer may draft the next version of a live page; the live one stays.
    await payload.update({
      collection: 'service-pages',
      id: draft.id,
      data: { summary: 'A new summary, not yet live.', _status: 'draft' },
      draft: true,
      overrideAccess: false,
      user: writer,
    });
    expect((await publicView()).docs[0]?.summary).toBe(
      'Floor and wall tiling by background-checked vendors.',
    );
  });

  it('refreshes the homepage when it is published', async () => {
    const publisher = await userFor('publisher');
    await payload.updateGlobal({
      slug: 'homepage',
      data: { heroTitle: 'Renovate without the worry', _status: 'published' },
      overrideAccess: false,
      user: publisher,
    });
    expect(notified).toEqual([['cms:homepage']]);
    const writer = await userFor('writer');
    await expect(
      payload.updateGlobal({
        slug: 'homepage',
        data: { heroTitle: 'Changed', _status: 'published' },
        overrideAccess: false,
        user: writer,
      }),
    ).rejects.toThrow(/content:publish/);
  });
});

describe('redirects when a page moves (C2)', () => {
  it('redirects old URLs to the newest one, without loops', async () => {
    const publisher = await userFor('publisher');
    const page = await payload.create({
      collection: 'service-pages',
      data: servicePage('tiling', 'published'),
      overrideAccess: false,
      user: publisher,
    });
    const move = (slug: string) =>
      payload.update({
        collection: 'service-pages',
        id: page.id,
        data: { slug, _status: 'published' },
        overrideAccess: false,
        user: publisher,
      });
    const redirects = async () =>
      (await payload.find({ collection: 'redirects', sort: 'from' })).docs.map((r) => [
        r.from,
        r.to,
      ]);

    await move('floor-tiling');
    expect(await redirects()).toEqual([['/services/tiling', '/services/floor-tiling']]);
    await move('tiling-and-flooring');
    expect(await redirects()).toEqual([
      ['/services/floor-tiling', '/services/tiling-and-flooring'],
      ['/services/tiling', '/services/tiling-and-flooring'],
    ]);
    await move('tiling');
    expect(await redirects()).toEqual([
      ['/services/floor-tiling', '/services/tiling'],
      ['/services/tiling-and-flooring', '/services/tiling'],
    ]);
  });

  // Payload checks fields when a page is published; drafts may be incomplete.
  it('builds locality URLs under their city, and keeps cities off the site paths', async () => {
    const publisher = await userFor('publisher');
    const city = await payload.create({
      collection: 'cities',
      data: { name: 'Bengaluru', slug: 'bengaluru', state: 'Karnataka', _status: 'published' },
      overrideAccess: false,
      user: publisher,
    });
    const locality = await payload.create({
      collection: 'localities',
      data: {
        city: city.id,
        name: 'Indiranagar',
        slug: 'indiranagar',
        pincodes: ['560038'],
        _status: 'published',
      },
      overrideAccess: false,
      user: publisher,
    });
    await payload.update({
      collection: 'localities',
      id: locality.id,
      data: { slug: 'indira-nagar', _status: 'published' },
      overrideAccess: false,
      user: publisher,
    });
    const [redirect] = (await payload.find({ collection: 'redirects' })).docs;
    expect([redirect?.from, redirect?.to]).toEqual([
      '/bengaluru/indiranagar',
      '/bengaluru/indira-nagar',
    ]);

    await expect(
      payload.create({
        collection: 'cities',
        data: { name: 'Services', slug: 'services', state: 'X', _status: 'published' },
        overrideAccess: false,
        user: publisher,
      }),
    ).rejects.toMatchObject(invalid(/already uses this address/));
    await expect(
      payload.create({
        collection: 'localities',
        data: { city: city.id, name: 'X', slug: 'x', pincodes: ['12345'], _status: 'published' },
        overrideAccess: false,
        user: publisher,
      }),
    ).rejects.toMatchObject(invalid(/six digits/));
  });

  // R1-52: a redirect is live as soon as it is saved, and must not send visitors off the site.
  it('lets only publishers write redirects, to paths on this site', async () => {
    const [publisher, writer] = [await userFor('publisher'), await userFor('writer')];
    const redirect = (to: string, user: typeof writer) =>
      payload.create({
        collection: 'redirects',
        data: { from: `/services/offer-${to.length}`, to },
        overrideAccess: false,
        user,
      });
    await expect(redirect('/services/tiling', writer)).rejects.toThrow(/not allowed/i);
    for (const offSite of ['https://phish.example', '//phish.example', '/services?x=1']) {
      await expect(redirect(offSite, publisher)).rejects.toMatchObject(invalid(/on this site/));
    }
    await expect(redirect('/services/tiling', publisher)).resolves.toMatchObject({
      to: '/services/tiling',
    });
  });

  it('lets only publishers delete a page, which takes it down at once', async () => {
    const [publisher, writer] = [await userFor('publisher'), await userFor('writer')];
    const page = await payload.create({
      collection: 'service-pages',
      data: servicePage('waterproofing', 'published'),
      overrideAccess: false,
      user: publisher,
    });
    const remove = (user: typeof writer) =>
      payload.delete({ collection: 'service-pages', id: page.id, overrideAccess: false, user });
    await expect(remove(writer)).rejects.toThrow(/not allowed/i);
    await expect(remove(publisher)).resolves.toMatchObject({ id: page.id });
  });
});

describe('galleries (C3)', () => {
  const gallery = (status: 'draft' | 'published') => ({
    title: 'A Whitefield kitchen',
    slug: 'whitefield-kitchen',
    projectRef: 'prj_01M4T000000000000000000001',
    consentRef: 'pgc_01M4T000000000000000000001',
    images: [],
    _status: status,
  });

  it('publish only with the customer’s consent; the public sees its id, never the project', async () => {
    const publisher = await userFor('publisher');
    const draft = await payload.create({
      collection: 'galleries',
      data: gallery('draft'),
      draft: true,
      overrideAccess: false,
      user: publisher,
    });
    const publish = () =>
      payload.update({
        collection: 'galleries',
        id: draft.id,
        data: { _status: 'published' },
        overrideAccess: false,
        user: publisher,
      });
    await expect(publish()).rejects.toThrow(/could not confirm consent/);
    consentAnswer = 'missing';
    await expect(publish()).rejects.toThrow(/has not agreed/);
    consentAnswer = 'granted';
    const published = await publish();
    expect(published.consentCheckedAt).toBeTruthy();

    const [shown] = (await payload.find({ collection: 'galleries', overrideAccess: false })).docs;
    expect(shown?.slug).toBe('whitefield-kitchen');
    expect(shown).not.toHaveProperty('projectRef');
    // The opaque consent id is public: web asks Projects whether it is still active (K6).
    expect(shown?.consentRef).toBe('pgc_01M4T000000000000000000001');
  });

  // R1-52: the CMS's own API follows a withdrawal too, not only the pages `web` renders.
  it('shows the public no photos or story once the consent is withdrawn; editors see all', async () => {
    const publisher = await userFor('publisher');
    consentAnswer = 'granted';
    const story = {
      root: {
        type: 'root',
        format: '',
        indent: 0,
        version: 1,
        direction: null,
        children: [
          {
            type: 'paragraph',
            format: '',
            indent: 0,
            version: 1,
            direction: null,
            children: [{ type: 'text', text: 'A new kitchen wall.', version: 1 }],
          },
        ],
      },
    };
    await payload.create({
      collection: 'galleries',
      data: { ...gallery('published'), story } as never,
      overrideAccess: false,
      user: publisher,
    });
    const asPublic = async () =>
      (await payload.find({ collection: 'galleries', overrideAccess: false })).docs[0];
    expect((await asPublic())?.story).toBeTruthy();

    publicConsentActive = false;
    expect(await asPublic()).toMatchObject({ slug: 'whitefield-kitchen', images: [], story: null });
    const [asEditor] = (
      await payload.find({ collection: 'galleries', overrideAccess: false, user: publisher })
    ).docs;
    expect(asEditor?.story).toBeTruthy();
  });
});

describe('trade events (R2-63, trade-events.md §2, E1)', () => {
  const event = (slug: string, status: 'draft' | 'published') => ({
    title: 'Tile launch evening',
    slug,
    kind: 'launch' as const,
    startsAt: '2026-11-20T12:30:00.000Z',
    endsAt: '2026-11-20T15:30:00.000Z',
    venue: 'Experience centre, Indiranagar',
    city: 'Bengaluru',
    summary: 'The new large-format tiles, laid and lit.',
    audience: 'trade' as const,
    capacity: 40,
    _status: status,
  });

  it('shows the public published events only, refreshes web, and redirects a moved event', async () => {
    const [publisher, writer] = [await userFor('publisher'), await userFor('writer')];
    const draft = await payload.create({
      collection: 'events',
      data: event('tile-launch', 'draft'),
      draft: true,
      overrideAccess: false,
      user: writer,
    });
    const publicView = () => payload.find({ collection: 'events', overrideAccess: false });
    expect((await publicView()).docs).toHaveLength(0);
    expect(notified).toEqual([]);

    const publish = (data: Record<string, unknown>, user: typeof writer) =>
      payload.update({
        collection: 'events',
        id: draft.id,
        data: { ...data, _status: 'published' },
        overrideAccess: false,
        user,
      });
    await expect(publish({}, writer)).rejects.toThrow(/content:publish/);
    await publish({}, publisher);
    expect((await publicView()).docs).toMatchObject([
      { slug: 'tile-launch', kind: 'launch', audience: 'trade', capacity: 40 },
    ]);
    expect(notified).toEqual([['cms:events']]);

    await publish({ slug: 'tile-launch-evening' }, publisher);
    const [redirect] = (await payload.find({ collection: 'redirects' })).docs;
    expect([redirect?.from, redirect?.to]).toEqual([
      '/trade/events/tile-launch',
      '/trade/events/tile-launch-evening',
    ]);
  });

  it('refuses to publish an event that ends before it starts', async () => {
    const publisher = await userFor('publisher');
    await expect(
      payload.create({
        collection: 'events',
        data: { ...event('backwards', 'published'), endsAt: '2026-11-20T11:00:00.000Z' },
        overrideAccess: false,
        user: publisher,
      }),
    ).rejects.toMatchObject(invalid(/ends after it starts/));
  });
});

describe('{Brand} Certified courses (certification.md §1, B1)', () => {
  const draftCourse = {
    title: 'Large-format tiling',
    slug: 'large-format-tiling',
    summary: 'Flat and true.',
    trade: 'tiling',
    lessons: [{ title: 'Levelling', body: 'Use a two-metre straight edge.' }],
    questions: [
      {
        prompt: 'How long a straight edge?',
        options: [
          { text: 'One metre', correct: false },
          { text: 'Two metres', correct: true },
        ],
      },
    ],
    _status: 'draft' as const,
  };

  it('keeps courses from the public and sends a published one to Growth', async () => {
    const writer = await userFor('writer');
    const publisher = await userFor('publisher');
    const made = await payload.create({
      collection: 'courses',
      data: draftCourse,
      draft: true,
      overrideAccess: false,
      user: writer,
    });
    expect(courseCalls).toEqual([]);
    await expect(payload.find({ collection: 'courses', overrideAccess: false })).rejects.toThrow();

    // Growth refusing refuses the publish, with its reason.
    growthTakes = false;
    await expect(
      payload.update({
        collection: 'courses',
        id: made.id,
        data: { _status: 'published' },
        overrideAccess: false,
        user: publisher,
      }),
    ).rejects.toThrow(/right option/);
    growthTakes = true;
    await payload.update({
      collection: 'courses',
      id: made.id,
      data: { _status: 'published' },
      overrideAccess: false,
      user: publisher,
    });
    expect(courseCalls.at(-1)).toEqual({
      kind: 'publish',
      code: 'large-format-tiling',
      answers: [1],
    });

    // A draft over the live course withdraws nothing; unpublishing withdraws it.
    courseCalls.length = 0;
    await payload.update({
      collection: 'courses',
      id: made.id,
      data: { summary: 'Not yet live.', _status: 'draft' },
      draft: true,
      overrideAccess: false,
      user: writer,
    });
    expect(courseCalls).toEqual([]);
    await payload.update({
      collection: 'courses',
      id: made.id,
      data: { _status: 'draft' },
      overrideAccess: false,
      user: publisher,
    });
    expect(courseCalls).toEqual([{ kind: 'withdraw', code: 'large-format-tiling' }]);
  });

  it('keeps a published course’s slug and never publishes another course under it', async () => {
    const publisher = await userFor('publisher');
    const live = await payload.create({
      collection: 'courses',
      data: { ...draftCourse, _status: 'published' },
      overrideAccess: false,
      user: publisher,
    });
    courseCalls.length = 0;
    // Renamed, published or as a draft: refused, so Growth's code stays the course's.
    for (const draft of [false, true]) {
      await expect(
        payload.update({
          collection: 'courses',
          id: live.id,
          data: { slug: 'renamed-tiling', _status: draft ? 'draft' : 'published' },
          draft,
          overrideAccess: false,
          user: publisher,
        }),
      ).rejects.toThrow(/keeps its slug/);
    }
    // Another document with the same slug is refused before Growth is asked.
    await expect(
      payload.create({
        collection: 'courses',
        data: { ...draftCourse, title: 'A copy', _status: 'published' },
        overrideAccess: false,
        user: publisher,
      }),
    ).rejects.toThrow(/Another course already uses this slug/);
    expect(courseCalls).toEqual([]);
  });

  it('refuses to publish a question without one right option, before asking Growth', async () => {
    const publisher = await userFor('publisher');
    await expect(
      payload.create({
        collection: 'courses',
        data: {
          ...draftCourse,
          _status: 'published',
          questions: [
            {
              prompt: 'Which?',
              options: [
                { text: 'A', correct: false },
                { text: 'B', correct: false },
              ],
            },
          ],
        },
        overrideAccess: false,
        user: publisher,
      }),
    ).rejects.toThrow(/exactly one option/);
    expect(courseCalls).toEqual([]);
  });
});
