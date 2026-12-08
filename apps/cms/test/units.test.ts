// CMS pieces without a database (docs/design/content.md C4, C6): the web notifier's retries,
// the staff-session cache and cookie parsing, the request proxy, and configuration.
import { NextRequest } from 'next/server';
import { describe, expect, it, vi } from 'vitest';
import { cachedStaff, identityStaff, readCookie, type StaffProfile } from '../src/auth/staff';
import { seoTitle, storage } from '../src/build-config';
import { courseSlug, tradeCode } from '../src/collections/courses';
import { endsAfterStart, eventPath } from '../src/collections/events';
import { serviceCodeField } from '../src/fields';
import { courseFromDoc, courseSyncUnavailable, growthCourseSync } from '../src/hooks/courses';
import {
  consentNotYetAvailable,
  hideWithoutConsent,
  projectsConsent,
  publicGalleryConsent,
  webNotifier,
} from '../src/hooks/publishing';
import { readEnv } from '../src/lib/config';
import { proxy } from '../src/proxy';

const PRJ = 'prj_01M4T000000000000000000001';
const PGC = 'pgc_01M4T000000000000000000001';

const ok = () => new Response(null, { status: 200 });
const failing = () => new Response(null, { status: 503 });

describe('web notifier (C4)', () => {
  it('posts the tags with the shared secret and retries until web answers', async () => {
    const calls: Request[] = [];
    const answers = [failing(), failing(), ok()];
    const send = vi.fn(async (url: URL, init?: RequestInit) => {
      calls.push(new Request(url, init));
      return answers.shift() ?? ok();
    });
    const notify = webNotifier({
      webUrl: 'http://web.test',
      secret: 's'.repeat(24),
      fetch: send as unknown as typeof fetch,
      delayMs: 1,
    });
    expect(await notify({ tags: ['cms:articles'] })).toBe(true);
    expect(send).toHaveBeenCalledTimes(3);
    expect(calls[0]?.url).toBe('http://web.test/api/revalidate');
    expect(calls[0]?.headers.get('x-revalidate-secret')).toBe('s'.repeat(24));
    expect(await calls[0]?.json()).toEqual({ tags: ['cms:articles'] });
  });

  it('gives up quietly after its attempts, reporting the last error', async () => {
    const onFailure = vi.fn();
    const notify = webNotifier({
      webUrl: 'http://web.test',
      secret: 's'.repeat(24),
      fetch: (async () => {
        throw new Error('connection refused');
      }) as unknown as typeof fetch,
      attempts: 2,
      delayMs: 1,
      onFailure,
    });
    expect(await notify({ tags: ['cms:articles'] })).toBe(false);
    expect(onFailure).toHaveBeenCalledWith(new Error('connection refused'));
  });

  it('holds galleries until Projects can confirm consent', async () => {
    expect(await consentNotYetAvailable(PRJ, PGC, 'token')).toBe('unavailable');
  });

  it('asks Projects with the editor’s own session (compliance.md K6)', async () => {
    const seen: { url: string; auth: string | null }[] = [];
    const answering = (status: number, body: unknown) =>
      (async (input: Request) => {
        seen.push({ url: input.url, auth: input.headers.get('authorization') });
        return new Response(JSON.stringify(body), {
          status,
          headers: { 'content-type': 'application/json' },
        });
      }) as unknown as typeof fetch;
    const api = 'http://core-api.test';
    expect(await projectsConsent(api, answering(200, { granted: true }))(PRJ, PGC, 'tok')).toBe(
      'granted',
    );
    expect(seen[0]).toEqual({
      url: `${api}/admin/projects/${PRJ}/gallery-consent?consentId=${PGC}`,
      auth: 'Bearer tok',
    });
    expect(await projectsConsent(api, answering(200, { granted: false }))(PRJ, PGC, 'tok')).toBe(
      'missing',
    );
    expect(await projectsConsent(api, answering(404, {}))(PRJ, PGC, 'tok')).toBe('missing');
    expect(await projectsConsent(api, answering(503, {}))(PRJ, PGC, 'tok')).toBe('unavailable');
    const down = (async () => {
      throw new Error('connection refused');
    }) as unknown as typeof fetch;
    expect(await projectsConsent(api, down)(PRJ, PGC, 'tok')).toBe('unavailable');
    // No session to ask with, or references that are not ids: never published.
    expect(await projectsConsent(api, answering(200, { granted: true }))(PRJ, PGC, undefined)).toBe(
      'unavailable',
    );
    expect(await projectsConsent(api, answering(200, { granted: true }))('x', PGC, 'tok')).toBe(
      'missing',
    );
  });
});

describe('public gallery consent (R1-52)', () => {
  const answering = (responses: (number | Error)[]) => {
    const seen: string[] = [];
    const fetchImpl = (async (input: string) => {
      seen.push(input);
      const next = responses.shift() ?? 500;
      if (next instanceof Error) throw next;
      return new Response(JSON.stringify({ active: next === 200 }), { status: next });
    }) as unknown as typeof fetch;
    return { fetchImpl, seen };
  };

  it('asks Projects at most once a minute, and counts anything unclear as no consent', async () => {
    let now = 0;
    const { fetchImpl, seen } = answering([200, 503, new Error('down')]);
    const active = publicGalleryConsent('http://core-api.test', fetchImpl, () => now);
    expect(await active(PGC)).toBe(true);
    expect(await active(PGC)).toBe(true);
    expect(seen).toEqual([`http://core-api.test/v1/public/gallery-consents/${PGC}`]);
    now = 60_000;
    expect(await active(PGC)).toBe(false);
    now = 120_000;
    expect(await active(PGC)).toBe(false);
    expect(await active('not-an-id')).toBe(false);
    expect(seen).toHaveLength(3);
  });

  it('blanks photos and story for the public without consent, never for editors', async () => {
    const doc = { slug: 'k', consentRef: PGC, images: [{ image: 1 }], story: { root: {} } };
    const run = (active: boolean, permissions: string[] = []) =>
      hideWithoutConsent(async () => active)({
        doc,
        req: { user: { permissions } },
      } as never);
    expect(await run(true)).toBe(doc);
    expect(await run(false)).toEqual({ ...doc, images: [], story: null });
    expect(await run(false, ['content:edit'])).toBe(doc);
  });
});

describe('staff sessions (C6)', () => {
  const profile: StaffProfile = {
    userId: 'usr_1',
    displayName: 'A',
    permissions: ['content:edit'],
  };

  it('reuses a profile for its time to live, then asks Identity again', async () => {
    let now = 0;
    const fetchStaff = vi.fn(async (token: string) => (token === 'good' ? profile : null));
    const cached = cachedStaff(fetchStaff, 1000, () => now);
    expect(await cached('good')).toEqual(profile);
    expect(await cached('good')).toEqual(profile);
    expect(await cached('bad')).toBeNull();
    expect(fetchStaff).toHaveBeenCalledTimes(2);
    now = 1001;
    await cached('good');
    expect(fetchStaff).toHaveBeenCalledTimes(3);
  });

  it('asks Identity who a session belongs to', async () => {
    const original = globalThis.fetch;
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const request = input as Request;
      expect(request.url).toBe('http://identity.test/admin/me');
      return request.headers.get('authorization') === 'Bearer good'
        ? Response.json({ ...profile, roles: ['ops'] })
        : Response.json({ error: { code: 'UNAUTHENTICATED', message: 'no' } }, { status: 401 });
    }) as typeof fetch;
    try {
      const fetchStaff = identityStaff('http://identity.test');
      expect(await fetchStaff('good')).toMatchObject({ userId: 'usr_1' });
      expect(await fetchStaff('bad')).toBeNull();
    } finally {
      globalThis.fetch = original;
    }
  });

  it('reads one cookie out of a cookie header', () => {
    const headers = new Headers({ cookie: 'a=1; cms_session=tok%3Den; b=2' });
    expect(readCookie(headers, 'cms_session')).toBe('tok=en');
    expect(readCookie(headers, 'missing')).toBeUndefined();
    expect(readCookie(new Headers(), 'cms_session')).toBeUndefined();
  });
});

describe('request proxy', () => {
  const request = (
    path: string,
    init: { method?: string; cookie?: boolean; origin?: string } = {},
  ) =>
    new NextRequest(`http://cms.test${path}`, {
      method: init.method ?? 'GET',
      headers: {
        ...(init.cookie ? { cookie: 'cms_session=t' } : {}),
        ...(init.origin ? { origin: init.origin } : {}),
      },
    });

  it('sends visitors without a session to staff sign-in, and log-out to sign-out', () => {
    expect(proxy(request('/admin')).headers.get('location')).toBe('http://cms.test/auth/start');
    expect(
      proxy(request('/admin/collections', { cookie: true })).headers.get('location'),
    ).toBeNull();
    expect(proxy(request('/admin/logout', { cookie: true })).headers.get('location')).toBe(
      'http://cms.test/auth/signout',
    );
  });

  it('lets only staff list the images (R1-52)', () => {
    expect(proxy(request('/api/media')).status).toBe(404);
    expect(proxy(request('/api/media/')).status).toBe(404);
    expect(proxy(request('/api/media', { cookie: true })).status).toBe(200);
    expect(proxy(request('/api/media/file/kitchen.webp')).status).toBe(200);
  });

  it('refuses a cookie-carrying write from another site', () => {
    const write = (origin?: string) =>
      proxy(
        request('/api/articles', { method: 'POST', cookie: true, ...(origin ? { origin } : {}) }),
      );
    expect(write('https://evil.example').status).toBe(403);
    expect(write('http://cms.test').status).toBe(200);
    expect(write().status).toBe(200);
    expect(
      proxy(request('/api/articles', { method: 'POST', origin: 'https://evil.example' })).status,
    ).toBe(200);
  });

  it('takes its own address from CMS_URL behind a reverse proxy', () => {
    // The proxy ends TLS and passes the request on over plain HTTP.
    vi.stubEnv('CMS_URL', 'https://cms.example.org');
    const write = (origin: string) =>
      proxy(request('/api/articles', { method: 'POST', cookie: true, origin }));
    try {
      expect(write('https://cms.example.org').status).toBe(200);
      expect(write('http://cms.test').status).toBe(403);
      expect(write('https://evil.example').status).toBe(403);
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

describe('configuration', () => {
  const base = {
    DATABASE_URL: 'postgres://cms_rw:pw@localhost:5432/brand',
    PAYLOAD_SECRET: 'x'.repeat(40),
    CMS_URL: 'http://localhost:3004',
    IDENTITY_URL: 'http://localhost:4001',
    WEB_URL: 'http://localhost:3000',
    WEB_REVALIDATE_SECRET: 'y'.repeat(30),
  };

  it('reads a complete environment and names what is missing', () => {
    expect(readEnv(base)).toMatchObject({
      AWS_REGION: 'ap-south-1',
      CMS_URL: base.CMS_URL,
    });
    expect(() => readEnv({ ...base, PAYLOAD_SECRET: 'short', WEB_URL: undefined })).toThrow(
      /PAYLOAD_SECRET, WEB_URL/,
    );
  });
});

describe('config pieces', () => {
  it('stores CMS images in S3 only where a bucket is configured', () => {
    const env = {
      DATABASE_URL: 'postgres://x@y/z',
      PAYLOAD_SECRET: 'x'.repeat(40),
      CMS_URL: 'http://cms.test',
      AWS_REGION: 'ap-south-1',
    };
    expect(storage(env)).toEqual([]);
    expect(storage({ ...env, MEDIA_BUCKET: 'brand-media' })).toEqual([]);
    const withS3 = {
      ...env,
      MEDIA_BUCKET: 'brand-media',
      MEDIA_PUBLIC_BASE_URL: 'http://s3.test/b/',
    };
    expect(storage(withS3)).toHaveLength(1);
    expect(storage({ ...withS3, AWS_ENDPOINT_URL_S3: 'http://localhost:4566' })).toHaveLength(1);
  });

  it('titles search results after the page, then the product', () => {
    expect(seoTitle({ title: 'Tiling' })).toMatch(/^Tiling \| /);
    expect(seoTitle({ name: 'Bengaluru' })).toMatch(/^Bengaluru \| /);
    expect(seoTitle({ heroTitle: 'Home' })).toMatch(/^Home \| /);
    expect(seoTitle({})).not.toContain('|');
  });

  it('checks Catalogue service codes, optional where the field is', () => {
    const check = (required: boolean, value: unknown) =>
      (serviceCodeField(required) as { validate: (v: unknown) => true | string }).validate(value);
    expect(check(true, 'tiling')).toBe(true);
    expect(check(true, undefined)).toMatch(/service code/);
    expect(check(false, null)).toBe(true);
    expect(check(false, 'Bad Code')).toMatch(/service code/);
  });
});

describe('trade events (R2-63)', () => {
  it('lives under /trade/events and ends after it starts', () => {
    expect(eventPath('tile-launch')).toBe('/trade/events/tile-launch');
    const start = '2026-11-20T12:30:00.000Z';
    expect(endsAfterStart('2026-11-20T15:30:00.000Z', start)).toBe(true);
    expect(endsAfterStart(new Date('2026-11-20T15:30:00.000Z'), new Date(start))).toBe(true);
    expect(endsAfterStart(start, start)).toMatch(/ends after it starts/);
    expect(endsAfterStart(undefined, start)).toMatch(/When does it end/);
    // Without a start yet, the start field's own check speaks.
    expect(endsAfterStart(start, null)).toBe(true);
  });
});

describe('{Brand} Certified courses (certification.md §1, §6)', () => {
  const doc = {
    title: ' Large-format tiling ',
    slug: 'large-format-tiling',
    summary: 'Flat and true.',
    trade: 'tiling',
    lessons: [{ title: 'Levelling', body: 'Use a straight edge.' }],
    questions: [
      {
        prompt: 'How long a straight edge?',
        options: [
          { text: 'One metre', correct: false },
          { text: 'Two metres', correct: true },
        ],
      },
    ],
  };

  it('shapes a course for Growth with the right option as its index', () => {
    expect(courseFromDoc(doc)).toEqual({
      code: 'large-format-tiling',
      course: {
        title: 'Large-format tiling',
        summary: 'Flat and true.',
        trade: 'tiling',
        lessons: [{ title: 'Levelling', body: 'Use a straight edge.' }],
        questions: [
          { prompt: 'How long a straight edge?', options: ['One metre', 'Two metres'], answer: 1 },
        ],
      },
    });
    expect(courseFromDoc({ ...doc, trade: '' })).toMatchObject({ course: { trade: null } });
  });

  it('refuses a question without exactly one right option, and a course without a test', () => {
    const none = { ...doc, questions: [{ prompt: 'Q', options: [{ text: 'A' }, { text: 'B' }] }] };
    expect(courseFromDoc(none)).toBe('Question 1 needs exactly one option marked right.');
    const two = {
      ...doc,
      questions: [
        {
          prompt: 'Q',
          options: [
            { text: 'A', correct: true },
            { text: 'B', correct: true },
          ],
        },
      ],
    };
    expect(courseFromDoc(two)).toBe('Question 1 needs exactly one option marked right.');
    expect(courseFromDoc({ ...doc, questions: [] })).toBe(
      'A course needs a test of at least one question.',
    );
    expect(courseFromDoc({ ...doc, lessons: [] })).toBe('A course needs at least one lesson.');
  });

  it('checks the slug and trade codes', () => {
    expect(courseSlug('large-format-tiling')).toBe(true);
    expect(courseSlug('Large tiling')).toMatch(/lowercase/);
    expect(tradeCode('')).toBe(true);
    expect(tradeCode('tiling')).toBe(true);
    expect(tradeCode('Tiling!')).toMatch(/trade code/);
  });

  it('publishes and withdraws through Growth as the editor, and says why Growth refused', async () => {
    const seen: { url: string; method: string; auth: string | null; body: unknown }[] = [];
    const answers: Response[] = [];
    const fetchImpl = (async (input: Request) => {
      seen.push({
        url: input.url,
        method: input.method,
        auth: input.headers.get('authorization'),
        body: input.method === 'PUT' ? await input.json() : null,
      });
      return answers.shift() ?? new Response(null, { status: 503 });
    }) as unknown as typeof fetch;
    const sync = growthCourseSync('http://core-api.test', fetchImpl);
    const shaped = courseFromDoc(doc) as Exclude<ReturnType<typeof courseFromDoc>, string>;
    const json = (status: number, body: unknown) =>
      new Response(JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json' },
      });

    answers.push(
      json(200, {
        code: 'large-format-tiling',
        title: 'x',
        summary: '',
        trade: null,
        version: 1,
        status: 'active',
      }),
    );
    expect(await sync.publish(shaped.code, shaped.course, 'tok')).toEqual({ ok: true });
    expect(seen[0]).toMatchObject({
      url: 'http://core-api.test/admin/growth/certification/courses/large-format-tiling',
      method: 'PUT',
      auth: 'Bearer tok',
      body: shaped.course,
    });
    answers.push(json(422, { error: { code: 'COURSE_INVALID', message: 'Question 1 is wrong.' } }));
    expect(await sync.publish(shaped.code, shaped.course, 'tok')).toEqual({
      ok: false,
      message: 'Question 1 is wrong.',
    });
    expect(await sync.publish(shaped.code, shaped.course, undefined)).toMatchObject({ ok: false });

    answers.push(json(404, { error: { code: 'NOT_FOUND', message: 'No such course.' } }));
    expect(await sync.withdraw('large-format-tiling', 'tok')).toEqual({ ok: true });
    expect(seen.at(-1)).toMatchObject({
      url: 'http://core-api.test/admin/growth/certification/courses/large-format-tiling/withdraw',
      method: 'POST',
    });
    expect(await sync.withdraw('large-format-tiling', 'tok')).toMatchObject({ ok: false });
    expect(await courseSyncUnavailable.publish('x', shaped.course, 'tok')).toMatchObject({
      ok: false,
    });
  });
});
