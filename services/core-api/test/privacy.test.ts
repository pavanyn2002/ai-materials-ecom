// Self-service data rights (docs/design/data-rights.md §3, §7, §8): a request needs a fresh
// step-up and one of a kind is open at a time; an export gathers every part's data for the person
// and nobody else's, is bundled, and is downloaded by its owner only after a fresh code; a failing
// part goes to the queue and an Ops retry finishes it; every step is audited without personal
// data. Erasure is privacy-erasure.test.ts.
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { outboxEvents } from './schema';
import { privacyRules } from '../src/modules/privacy';
import { startHarness, type Harness } from './harness';
import { A, B, DAY, MINUTE, PHONE_A, PHONE_B, privacyKit } from './privacy-kit';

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

const kit = privacyKit(() => h);
const { bundleMade, confirmed, open, path, row, run, seedServices, trail, userOf } = kit;

describe('opening a request', () => {
  it('needs a step-up confirmed within ten minutes, by a signed-in person', async () => {
    expect((await open(A, 'export')).error?.error.code).toBe('STEP_UP_REQUIRED');
    confirmed(A, 11);
    expect((await open(A, 'export')).error?.error.code).toBe('STEP_UP_REQUIRED');
    confirmed(A);
    const made = await open(A, 'export');
    expect(made.response.status).toBe(201);
    expect(made.data).toMatchObject({ kind: 'export', status: 'in_progress', waitingFor: [] });
    expect((await open('staff-privacy', 'export')).response.status).toBe(403);
    expect((await open('svc-workers', 'export')).response.status).toBe(403);
  });

  it('allows one open request of each kind', async () => {
    confirmed(A);
    expect((await open(A, 'export')).response.status).toBe(201);
    expect((await open(A, 'export')).error?.error.code).toBe('DATA_REQUEST_OPEN');
    const erasure = await open(A, 'erasure');
    expect(erasure.data).toMatchObject({ kind: 'erasure', status: 'cooling_off' });
    expect(erasure.data?.eraseAfter).toBe(
      new Date(h.clock.now().getTime() + 7 * DAY).toISOString(),
    );
    // Another person is not held up by A's.
    confirmed(B);
    expect((await open(B, 'export')).response.status).toBe(201);
    const mine = await h.client(A).GET('/v1/me/data-requests');
    expect(mine.data?.requests.map((r) => r.kind).sort()).toEqual(['erasure', 'export']);
  });
});

describe('download my data', () => {
  it('gathers every part for the person and nobody else, and only they download it', async () => {
    seedServices();
    confirmed(A);
    const id = (await open(A, 'export')).data!.id;
    await run();
    const askedAt = h.clock.now().getTime();

    // Every part staged, each holding A's rows only.
    const staged = [...h.mediaStore.objects.entries()].filter(([key]) =>
      key.startsWith(`private/data_export/staging/${id}/`),
    );
    const names = staged.map(([key]) => key.split('/').pop()).sort();
    expect(names).toEqual(expect.arrayContaining(['comms.json', 'identity.json', 'payments.json']));
    expect(names.some((n) => n?.startsWith('core-api.'))).toBe(true);
    const text = staged.map(([, o]) => new TextDecoder().decode(o.body)).join('\n');
    expect(text).toContain(PHONE_A);
    expect(text).not.toContain(PHONE_B);
    expect(text).not.toContain(userOf(B).userId);

    // The bundle is asked of workers with every part's key.
    const [event] = await h.service.db
      .select()
      .from(outboxEvents)
      .where(eq(outboxEvents.type, 'media.bundle.requested.v1'));
    const partKeys = (event!.envelope as { data: { partKeys: Record<string, string> } }).data
      .partKeys;
    expect(Object.keys(partKeys).sort()).toEqual(names);

    await bundleMade(id);
    // The job looks for the bundle again a minute later.
    h.clock.advance(MINUTE);
    await run();
    const ready = (await h.client(A).GET('/v1/me/data-requests')).data!.requests[0]!;
    expect(ready).toMatchObject({ id, status: 'ready' });
    expect(ready.expiresAt).toBe(new Date(askedAt + 7 * DAY).toISOString());
    // The staged parts went once the zip was stored.
    expect([...h.mediaStore.objects.keys()].some((k) => k.includes('/staging/'))).toBe(false);

    const link = await h.client(A).POST('/v1/me/data-requests/{id}/download', path(id));
    expect(link.data?.url).toMatch(/^memory:\/\/get\/private\/data_export\/.+\?download$/);
    expect(
      (await h.client(B).POST('/v1/me/data-requests/{id}/download', path(id))).response.status,
    ).toBe(404);
    expect(
      (await h.client('staff-privacy').POST('/v1/me/data-requests/{id}/download', path(id)))
        .response.status,
    ).toBe(403);
    // Not even staff with media:read read someone's export (I3).
    const { bundleMediaId } = await row(id);
    expect(
      (
        await h.client('staff-admin').GET('/v1/media/{mediaId}', {
          params: { path: { mediaId: bundleMediaId! } },
        })
      ).response.status,
    ).toBe(404);

    const actions = (await trail(id)).map((t) => t.action);
    expect(actions[0]).toBe('privacy.request.created');
    expect(actions.filter((a) => a === 'privacy.part.exported').length).toBe(names.length);
    expect(actions.slice(-3)).toEqual([
      'privacy.export.assembling',
      'privacy.export.ready',
      'privacy.export.downloaded',
    ]);
    expect(JSON.stringify(await trail(id))).not.toContain(PHONE_A);
  });

  it('expires the download after its days', async () => {
    confirmed(A);
    const id = (await open(A, 'export')).data!.id;
    await run();
    await bundleMade(id);
    // The job looks for the bundle again a minute later.
    h.clock.advance(MINUTE);
    await run();
    h.clock.advance(7 * DAY + MINUTE);
    await run();
    expect((await row(id)).status).toBe('expired');
    expect(
      (await h.client(A).POST('/v1/me/data-requests/{id}/download', path(id))).error?.error.code,
    ).toBe('INVALID_TRANSITION');
  });

  it('hands the download over only within ten minutes of a code', async () => {
    confirmed(A);
    const id = (await open(A, 'export')).data!.id;
    await run();
    await bundleMade(id);
    h.clock.advance(MINUTE);
    await run();
    expect((await row(id)).status).toBe('ready');
    h.clock.advance(10 * MINUTE);
    const late = await h.client(A).POST('/v1/me/data-requests/{id}/download', path(id));
    expect(late.error?.error.code).toBe('STEP_UP_REQUIRED');
    confirmed(A);
    const link = await h.client(A).POST('/v1/me/data-requests/{id}/download', path(id));
    expect(link.data?.url).toMatch(/^memory:\/\/get\/private\/data_export\//);
    const downloads = (await trail(id)).filter((t) => t.action === 'privacy.export.downloaded');
    expect(downloads.length).toBe(1);
  });

  it('retries a failing part, sends it to the queue, and finishes after an Ops retry', async () => {
    seedServices();
    h.dataRights.services.payments.down = true;
    confirmed(A);
    const id = (await open(A, 'export')).data!.id;
    for (let attempt = 0; attempt < privacyRules.MAX_ATTEMPTS; attempt += 1) {
      await run();
      h.clock.advance(5 * 60 * MINUTE);
    }
    expect(await row(id)).toMatchObject({ status: 'needs_person', attention: 'part_failed' });

    const queue = await h.client('staff-privacy-reader').GET('/admin/data-requests');
    expect(queue.data?.requests.map((r) => r.id)).toEqual([id]);
    const detail = await h
      .client('staff-privacy-reader')
      .GET('/admin/data-requests/{id}', path(id));
    const failed = detail.data?.parts.find((p) => p.part === 'payments');
    expect(failed).toMatchObject({
      status: 'pending',
      attempts: 8,
      lastError: 'UPSTREAM_UNAVAILABLE',
    });
    expect(detail.data?.trail.map((t) => t.action)).toContain('privacy.request.needs_person');
    expect((await h.client('staff-support').GET('/admin/data-requests')).response.status).toBe(403);
    expect(
      (await h.client('staff-privacy-reader').POST('/admin/data-requests/{id}/retry', path(id)))
        .response.status,
    ).toBe(403);

    h.dataRights.services.payments.down = false;
    const retried = await h
      .client('staff-privacy')
      .POST('/admin/data-requests/{id}/retry', path(id));
    expect(retried.data).toMatchObject({ status: 'in_progress', attention: null });
    await run();
    await bundleMade(id);
    // The job looks for the bundle again a minute later.
    h.clock.advance(MINUTE);
    await run();
    expect((await row(id)).status).toBe('ready');
  });
});

describe('the rules', () => {
  it('backs off 1, 5, 15 and 60 minutes, then every 4 hours', () => {
    expect([1, 2, 3, 4, 5, 8].map(privacyRules.retryDelayMs)).toEqual([
      MINUTE,
      5 * MINUTE,
      15 * MINUTE,
      60 * MINUTE,
      240 * MINUTE,
      240 * MINUTE,
    ]);
  });

  it('records codes, never messages', () => {
    expect(privacyRules.errorCode(new Error('phone +919900000101 failed'))).toBe('PART_FAILED');
    expect(privacyRules.errorCode({ code: 'IDENTITY_HTTP_503' })).toBe('IDENTITY_HTTP_503');
    expect(privacyRules.errorCode({ code: 'not a code' })).toBe('PART_FAILED');
  });
});
