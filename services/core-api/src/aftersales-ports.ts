// What the warranty wallet reads from other modules (docs/design/warranties.md §6): Catalogue's
// terms per product and service, Projects' handover milestones and quick jobs, Media's files,
// Payments' order invoices and Network's names. Wired in app.ts, so Aftersales imports none of them.
import { AppError } from '@platform/kernel';
import type { Tx } from '@platform/outbox';
import { eq, inArray } from 'drizzle-orm';
import { termsOf, type AftersalesPorts, type RequestPorts } from './modules/aftersales';
import { catalogueProducts, catalogueServices, catalogueVariants } from './modules/catalogue';
import type { createMediaService } from './modules/media';
import type { NetworkService } from './modules/network';
import type { SchedulingService } from './modules/scheduling';
import type { CoreApiDeps } from './app';
import type { MaterialsReaders, ProjectsReaders } from './editions/readers';

export function aftersalesPorts(deps: {
  media: ReturnType<typeof createMediaService>;
  network: Pick<NetworkService, 'names'>;
  goods: MaterialsReaders['aftersales']['wallet'];
  work: ProjectsReaders['aftersales']['wallet'];
}): AftersalesPorts {
  const { media, network, goods, work } = deps;
  return {
    async productTerms(tx: Tx, variantIds) {
      const out = new Map<
        string,
        { productId: string; title: string; terms: ReturnType<typeof termsOf> }
      >();
      if (variantIds.length === 0) return out;
      const rows = await tx
        .select({
          variantId: catalogueVariants.id,
          productId: catalogueProducts.id,
          title: catalogueProducts.title,
          warrantyMonths: catalogueProducts.warrantyMonths,
          warrantyTerms: catalogueProducts.warrantyTerms,
        })
        .from(catalogueVariants)
        .innerJoin(catalogueProducts, eq(catalogueProducts.id, catalogueVariants.productId))
        .where(inArray(catalogueVariants.id, [...variantIds]));
      for (const r of rows) {
        out.set(r.variantId, { productId: r.productId, title: r.title, terms: termsOf(r) });
      }
      return out;
    },

    async serviceTerms(tx: Tx, code) {
      const [row] = await tx
        .select()
        .from(catalogueServices)
        .where(eq(catalogueServices.code, code));
      return row && { name: row.name, terms: termsOf(row) };
    },

    // Projects' handovers and quick jobs, Commerce's deliveries and returns: each product's own
    // (editions.md §4.2); with a product off, none.
    handover: (tx, milestoneId) => work.handover(tx, milestoneId),
    quickJob: (tx, jobId) => work.quickJob(tx, jobId),
    recentDeliveries: (since, after, limit) => goods.recentDeliveries(since, after, limit),
    recentReleases: (kind, since, after, limit) => work.recentReleases(kind, since, after, limit),
    recentReturns: (since, after, limit) => goods.recentReturns(since, after, limit),
    sourceFacts: (source) => goods.sourceFacts(source),

    attachments: (userId, ids) => media.attachmentsOf(userId, ids),
    claimAttachments: (userId, ids) => media.claimAttachments(userId, ids),

    fileLinks: (ids) => media.urlsOf(ids),

    partyNames: (orgIds) => network.names(orgIds),
  };
}

/**
 * What service requests ask of other modules (warranties.md §6): the vendor's calendar for
 * revisits, Media's photos, Commerce's warranty returns, Projects' quick jobs for paid work,
 * Identity's sites and Support's linked tickets. Commerce and Support are built after Aftersales,
 * so they are reached at request time.
 */
export function serviceRequestPorts(deps: {
  media: ReturnType<typeof createMediaService>;
  network: Pick<NetworkService, 'names'>;
  scheduling: SchedulingService;
  addresses: CoreApiDeps['addresses'];
  goods: MaterialsReaders['aftersales']['requests'];
  work: ProjectsReaders['aftersales']['requests'];
  tickets: (requestId: string) => Promise<{ id: string; subject: string; status: string }[]>;
}): RequestPorts {
  const { media, scheduling, goods, work } = deps;
  return {
    calendar: {
      async freeStarts(orgId, fromDate, days, waiveNotice) {
        const calendar = await scheduling.calendars.byRef('vendor', orgId);
        if (!calendar) return null;
        const slots = await scheduling.bookings.freeSlots(
          calendar,
          'site_visit',
          fromDate,
          days,
          undefined,
          undefined,
          waiveNotice,
        );
        return slots.map((s) => s.startsAt);
      },
      async book(tx, input) {
        const within = scheduling.within(tx);
        const calendar = await within.calendars.byRef('vendor', input.orgId);
        if (!calendar) throw new AppError('NO_CALENDAR', 409, 'This vendor has no calendar.');
        const booking = await within.bookings.book(
          {
            type: 'site_visit',
            startsAt: input.startsAt,
            resourceId: calendar.id,
            subject: { kind: 'user', ref: input.customerId },
            contextRef: input.requestId,
            locationRef: input.addressId,
            waiveNotice: input.waiveNotice,
          },
          input.actor,
        );
        return { id: booking.id };
      },
      // A booking no longer confirmed has nothing to let go or close.
      async cancel(tx, bookingId, reason, actor) {
        const within = scheduling.within(tx);
        if ((await within.bookings.get(bookingId)).status !== 'confirmed') return;
        await within.bookings.cancel(bookingId, reason, 'system', actor);
      },
      async complete(tx, bookingId, actor) {
        const within = scheduling.within(tx);
        if ((await within.bookings.get(bookingId)).status !== 'confirmed') return;
        await within.bookings.close(bookingId, 'completed', 'vendor', actor);
      },
    },
    sitePhotos: (customerId, ids) => media.sitePhotosOf(customerId, ids),
    proofPhotos: (orgId, ids) => media.proofPhotosOf(orgId, ids),
    fileLinks: (ids) => media.urlsOf(ids),
    // Commerce's warranty returns and Projects' paid jobs, each product's own (editions.md §4.2).
    openWarrantyReturn: (input, actor) => goods.openWarrantyReturn(input, actor),
    withdrawWarrantyReturn: (requestId, actor) => goods.withdrawWarrantyReturn(requestId, actor),
    movedWork: (statuses, limit) => work.movedWork(statuses, limit),
    returnStatuses: (ids) => goods.returnStatuses(ids),
    orderedQuantity: (orderId, lineNo) => goods.orderedQuantity(orderId, lineNo),
    prepareJob: (customerId, input) => work.prepareJob(customerId, input),
    jobStatuses: (ids) => work.jobStatuses(ids),
    async site(customerId, addressId) {
      const [address] = await deps.addresses(customerId, [addressId]);
      return (
        address && {
          line1: address.line1,
          line2: address.line2,
          landmark: address.landmark,
          city: address.city,
          pincode: address.pincode,
          contactName: address.contactName,
        }
      );
    },
    tickets: (requestId) => deps.tickets(requestId),
    partyNames: (orgIds) => deps.network.names(orgIds),
  };
}
