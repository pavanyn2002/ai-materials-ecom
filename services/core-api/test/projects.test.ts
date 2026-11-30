// Projects, slice A (docs/design/projects.md): requests on both paths, what each party sees (P1),
// consultations and inspections booked through Scheduling with the project as context, and the
// inspection report that moves a quote-path project on.
import { DEFAULT_EDITION, newId, partOn } from '@platform/kernel';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { mediaObjects, outboxEvents, schedulingBookings } from './schema';
import { seedPlatformTemplates } from '../src/modules/templates';
import { PRINCIPALS, startHarness, type Harness } from './harness';

let h: Harness;

/** Projects' own requests, package path and inspections: where the default edition has Projects. */
const describeProjects = describe.runIf(partOn(DEFAULT_EDITION, 'projects'));

beforeAll(async () => {
  h = await startHarness();
});
afterAll(async () => {
  await h?.close();
});
beforeEach(async () => {
  await h.reset();
});

const CUSTOMER = (PRINCIPALS['household-owner'] as { userId: string }).userId;
const OTHER = (PRINCIPALS['org-owner'] as { userId: string }).userId;
const SITE = 'adr_01M4T000000000000000ADDR01';
const PUNE = 'adr_01M4T000000000000000ADDR02';
const admin = () => h.client('staff-admin');
const customer = () => h.client('household-owner');

const site = (id: string, ownerId: string, city = 'Bengaluru', pincode = '560038') =>
  h.addresses.set(id, {
    id,
    ownerId,
    line1: '12, 4th Cross, Indiranagar',
    line2: null,
    landmark: null,
    city,
    stateCode: city === 'Pune' ? 'MH' : 'KA',
    pincode,
    contactName: 'Priya',
  });

async function photo(ownerId: string) {
  const id = newId('med');
  await h.service.db.insert(mediaObjects).values({
    id,
    purpose: 'site_photo',
    ownerKind: 'user',
    ownerId,
    storageKey: `site_photo/${id}`,
    contentType: 'image/jpeg',
    sizeBytes: 1000,
    status: 'ready',
    createdBy: ownerId,
    createdAt: h.clock.now(),
    updatedAt: h.clock.now(),
  });
  return id;
}

async function tiling() {
  await admin().POST('/admin/pricing/tax-rates', {
    body: { code: '995454', rateBps: 1800, effectiveFrom: h.clock.now().toISOString() },
  });
  await admin().POST('/admin/catalogue/services', {
    body: { code: 'tiling', name: 'Tiling', trade: 'tiling', sacCode: '995454' } as never,
  });
}

const REQUEST = {
  scope: 'Retile the bathroom floor and walls, about 80 sq ft.',
  budgetBand: '1l_3l' as const,
  timeline: 'within_1m' as const,
  propertyType: 'apartment' as const,
};

const requestProject = (body: Record<string, unknown>, key?: string) =>
  customer().POST('/v1/projects', {
    body: { addressId: SITE, request: REQUEST, ...body } as never,
    ...(key ? { headers: { 'idempotency-key': key } } : {}),
  });

/** A staff calendar open 09:00–18:00 IST every day, for consultations and site visits. */
async function calendar(ref = 'usr_01M4T000000000000000FDTM01') {
  const created = await admin().POST('/admin/scheduling/resources', {
    body: { kind: 'staff', ref, name: 'Field team', skills: ['consult', 'site_visit'] } as never,
  });
  const hours = [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
    weekday,
    startMinute: 540,
    endMinute: 1080,
  }));
  await admin().PUT('/admin/scheduling/resources/{id}/hours', {
    params: { path: { id: created.data!.id } },
    body: { hours },
  });
  return created.data!.id;
}

describeProjects('requests', () => {
  it('opens a quote-path project for the customer’s own site and photos, once per key', async () => {
    await tiling();
    site(SITE, CUSTOMER);
    const photoId = await photo(CUSTOMER);
    const key = '00000000-0000-4000-8000-000000000011';
    const created = await requestProject({ serviceCode: 'tiling', photoIds: [photoId] }, key);
    expect(created.response.status, JSON.stringify(created.error)).toBe(201);
    expect(created.data).toMatchObject({
      serviceCode: 'tiling',
      path: 'quote',
      city: 'Bengaluru',
      pincode: '560038',
      status: 'requested',
      photoIds: [photoId],
    });
    // A retry gets the first result even after the site is gone (checks run after the lookup).
    const site0 = h.addresses.get(SITE)!;
    h.addresses.delete(SITE);
    const again = await requestProject({ serviceCode: 'tiling', photoIds: [photoId] }, key);
    expect(again.data?.id).toBe(created.data?.id);
    h.addresses.set(SITE, site0);
    const events = await h.service.db
      .select()
      .from(outboxEvents)
      .where(eq(outboxEvents.type, 'projects.project.requested.v2'));
    expect(events).toHaveLength(1);
    // TP-19: the customer's own request, so Comms acknowledges it to them.
    expect((events[0]!.envelope as { data: unknown }).data).toEqual({
      projectId: created.data!.id,
      serviceCode: 'tiling',
      path: 'quote',
      customerId: CUSTOMER,
      by: 'customer',
    });
  });

  it('refuses someone else’s site or photos, and services not on offer', async () => {
    await tiling();
    site(SITE, CUSTOMER);
    site(PUNE, OTHER, 'Pune', '411001');
    expect(
      (await requestProject({ serviceCode: 'tiling', addressId: PUNE })).error?.error.code,
    ).toBe('ADDRESS_NOT_FOUND');
    const theirs = await photo(OTHER);
    expect(
      (await requestProject({ serviceCode: 'tiling', photoIds: [theirs] })).error?.error.code,
    ).toBe('PHOTO_NOT_YOURS');
    expect((await requestProject({ serviceCode: 'painting' })).error?.error.code).toBe(
      'SERVICE_UNAVAILABLE',
    );
  });

  it('keeps a project to its customer and Ops (P1)', async () => {
    await tiling();
    site(SITE, CUSTOMER);
    const { data } = await requestProject({ serviceCode: 'tiling' });
    const id = data!.id;
    expect((await customer().GET('/v1/projects')).data?.projects.map((p) => p.id)).toEqual([id]);
    const stranger = await h
      .client('org-owner')
      .GET('/v1/projects/{id}', { params: { path: { id } } });
    expect(stranger.response.status).toBe(404);
    const strangerCancel = await h.client('org-owner').POST('/v1/projects/{id}/cancel', {
      params: { path: { id } },
      body: { reason: 'Not mine' },
    });
    expect(strangerCancel.response.status).toBe(404);
    const support = await h
      .client('staff-support')
      .GET('/admin/projects/{id}', { params: { path: { id } } });
    expect(support.data?.project.id).toBe(id);
    expect(
      (
        await h.client('staff-support').POST('/admin/projects/{id}/cancel', {
          params: { path: { id } },
          body: { reason: 'Support cannot' },
        })
      ).response.status,
    ).toBe(403);
  });
});

describeProjects('the package path', () => {
  async function packageQuote() {
    await tiling();
    const floor = (
      await admin().POST('/admin/catalogue/services/{code}/work-items', {
        params: { path: { code: 'tiling' } },
        body: {
          name: 'Floor tiling, labour only',
          unit: 'sqft',
          includesMaterials: false,
        } as never,
      })
    ).data!.id;
    const card = (
      await admin().POST('/admin/pricing/rate-cards', {
        body: { name: 'Bengaluru', city: 'Bengaluru' },
      })
    ).data!.id;
    await admin().POST('/admin/pricing/rate-cards/{cardId}/rates', {
      params: { path: { cardId: card } },
      body: { workItemId: floor, ratePaise: '4000' },
    });
    const pkg = await admin().POST('/admin/catalogue/packages', {
      body: {
        slug: 'floor-tiling',
        serviceCode: 'tiling',
        name: 'Floor tiling',
        summary: 'Labour per sq ft.',
        kind: 'measured',
        unit: 'sqft',
        minQuantity: '50',
        maxQuantity: '2000',
        lines: [{ workItemId: floor, perUnit: '1' }],
      },
    });
    await admin().POST('/admin/catalogue/packages/{id}/status', {
      params: { path: { id: pkg.data!.id } },
      body: { status: 'active' },
    });
    const quote = await customer().POST('/v1/packages/{slug}/quotes', {
      params: { path: { slug: 'floor-tiling' } },
      body: { city: 'Bengaluru', quantity: '100' },
    });
    return quote.data!.id;
  }

  it('takes the customer’s package quote for the site’s city, once, while it is valid', async () => {
    const quoteId = await packageQuote();
    site(SITE, CUSTOMER);
    site('adr_01M4T000000000000000ADDR03', CUSTOMER, 'Pune', '411001');
    const elsewhere = await requestProject({
      packageQuoteId: quoteId,
      addressId: 'adr_01M4T000000000000000ADDR03',
    });
    expect(elsewhere.error?.error.code).toBe('PACKAGE_QUOTE_ELSEWHERE');
    const created = await requestProject({ packageQuoteId: quoteId });
    expect(created.data).toMatchObject({
      path: 'package',
      serviceCode: 'tiling',
      packageQuoteId: quoteId,
    });
    expect((await requestProject({ packageQuoteId: quoteId })).error?.error.code).toBe(
      'PACKAGE_QUOTE_IN_USE',
    );
    const theirs = await h.client('org-owner').POST('/v1/projects', {
      body: { addressId: SITE, request: REQUEST, packageQuoteId: quoteId } as never,
    });
    expect(theirs.error?.error.code).toBe('ADDRESS_NOT_FOUND');
    h.clock.advance(16 * 86_400_000);
    await customer().POST('/v1/projects/{id}/cancel', {
      params: { path: { id: created.data!.id } },
      body: { reason: 'Changed my mind' },
    });
    expect((await requestProject({ packageQuoteId: quoteId })).error?.error.code).toBe(
      'PACKAGE_QUOTE_EXPIRED',
    );
  });
});

describeProjects('consultations and inspections', () => {
  it('books both with the project as context, and the complete report moves it to inspected', async () => {
    await tiling();
    await seedPlatformTemplates(h.service.db, h.clock, { userId: 'system' });
    site(SITE, CUSTOMER);
    const fieldCalendar = await calendar();
    const id = (await requestProject({ serviceCode: 'tiling' })).data!.id;
    const at = (hhmm: string) => new Date(`2026-10-14T${hhmm}:00+05:30`).toISOString();

    const consult = await customer().POST('/v1/projects/{id}/bookings', {
      params: { path: { id } },
      body: { type: 'consult', startsAt: at('10:00') },
    });
    expect(consult.response.status, JSON.stringify(consult.error)).toBe(201);
    expect(consult.data?.joinUrl).toContain(consult.data!.id);
    const visit = await admin().POST('/admin/projects/{id}/bookings', {
      params: { path: { id } },
      body: { type: 'site_visit', startsAt: at('14:00'), resourceId: fieldCalendar },
    });
    expect(visit.response.status, JSON.stringify(visit.error)).toBe(201);
    const bookings = await h.service.db.select().from(schedulingBookings);
    expect(bookings.map((b) => [b.type, b.contextRef, b.subjectRef, b.locationRef]).sort()).toEqual(
      [
        ['consult', id, CUSTOMER, null],
        ['site_visit', id, CUSTOMER, SITE],
      ],
    );

    const elsewhere = await admin().POST('/admin/projects/{id}/inspection', {
      params: { path: { id } },
      body: { bookingId: 'bkg_01M4T000000000000000000099', answers: { power_water: true } },
    });
    expect(elsewhere.error?.error.code).toBe('BOOKING_NOT_FOR_PROJECT');
    const partial = await admin().POST('/admin/projects/{id}/inspection', {
      params: { path: { id } },
      body: { bookingId: visit.data!.id, answers: { power_water: true } },
    });
    expect(partial.data?.inspection.complete).toBe(false);
    expect(partial.data?.project.status).toBe('requested');
    const photos = [await photo(CUSTOMER), await photo(CUSTOMER), await photo(CUSTOMER)];
    const report = await admin().POST('/admin/projects/{id}/inspection', {
      params: { path: { id } },
      body: {
        bookingId: visit.data!.id,
        answers: {
          site_photos: photos,
          power_water: true,
          floor_area: 82.5,
          old_tiles: 'Remove',
          level_ok: true,
        },
      },
    });
    expect(report.data?.inspection).toMatchObject({
      complete: true,
      problems: [],
      checklistKey: 'checklist.inspection.tiling',
    });
    expect(report.data?.project.status).toBe('inspected');
    const changed = await h.service.db
      .execute(sql`update project_inspections set complete = false`)
      .catch((e: unknown) => e);
    expect(String((changed as { cause?: unknown }).cause)).toMatch(/kept as filed/);
    const view = await admin().GET('/admin/projects/{id}', { params: { path: { id } } });
    expect(view.data?.inspections).toHaveLength(2);
  });

  it('refuses bookings on a cancelled project, and inspections without a checklist', async () => {
    await tiling();
    site(SITE, CUSTOMER);
    await calendar();
    const id = (await requestProject({ serviceCode: 'tiling' })).data!.id;
    const noChecklist = await admin().POST('/admin/projects/{id}/inspection', {
      params: { path: { id } },
      body: { answers: {} },
    });
    expect(noChecklist.error?.error.code).toBe('TEMPLATE_NOT_FOUND');
    await customer().POST('/v1/projects/{id}/cancel', {
      params: { path: { id } },
      body: { reason: 'No longer needed' },
    });
    const late = await customer().POST('/v1/projects/{id}/bookings', {
      params: { path: { id } },
      body: { type: 'consult', startsAt: new Date('2026-10-14T10:00:00+05:30').toISOString() },
    });
    expect(late.error?.error.code).toBe('PROJECT_CLOSED');
    // The meeting made for the refused booking was cancelled (ADR-0023).
    expect(h.video.open.size).toBe(0);
  });

  it('lists the project’s bookings for Ops, any status, with their calendar and history (G1)', async () => {
    await tiling();
    site(SITE, CUSTOMER);
    const fieldCalendar = await calendar();
    const id = (await requestProject({ serviceCode: 'tiling' })).data!.id;
    const at = (hhmm: string) => new Date(`2026-10-14T${hhmm}:00+05:30`).toISOString();
    const visit = await admin().POST('/admin/projects/{id}/bookings', {
      params: { path: { id } },
      body: { type: 'site_visit', startsAt: at('14:00'), resourceId: fieldCalendar },
    });
    expect(visit.response.status, JSON.stringify(visit.error)).toBe(201);
    // Ops move it, then the customer cancels the new one from their own booking.
    const moved = await admin().POST('/admin/scheduling/bookings/{id}/reschedule', {
      params: { path: { id: visit.data!.id } },
      body: { startsAt: at('16:00') },
    });
    expect(moved.response.status, JSON.stringify(moved.error)).toBe(200);
    const cancelled = await customer().POST('/v1/scheduling/bookings/{id}/cancel', {
      params: { path: { id: moved.data!.id } },
      body: { reason: 'Travelling that week' },
    });
    expect(cancelled.response.status, JSON.stringify(cancelled.error)).toBe(200);

    const listed = await admin().GET('/admin/projects/{id}/bookings', { params: { path: { id } } });
    expect(listed.response.status, JSON.stringify(listed.error)).toBe(200);
    expect(listed.data?.bookings).toMatchObject([
      {
        id: visit.data!.id,
        type: 'site_visit',
        status: 'rescheduled',
        startsAt: at('14:00'),
        resourceId: fieldCalendar,
        resourceName: 'Field team',
        rescheduledFrom: null,
        changedBy: 'staff',
      },
      {
        id: moved.data!.id,
        status: 'cancelled',
        startsAt: at('16:00'),
        rescheduledFrom: visit.data!.id,
        changedBy: 'customer',
        cancelReason: 'Travelling that week',
      },
    ]);
    // Staff only; another project's bookings are not this one's.
    const theirs = await customer().GET('/admin/projects/{id}/bookings', {
      params: { path: { id } },
    });
    expect(theirs.response.status).toBe(403);
    const other = await admin().GET('/admin/projects/{id}/bookings', {
      params: { path: { id: 'prj_01M4T000000000000000000099' } },
    });
    expect(other.response.status).toBe(404);
  });
});
