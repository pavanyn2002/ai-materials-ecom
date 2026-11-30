// Service requests and claims (docs/design/warranties.md §3–§7, R2-41): filed in one tap from a
// warranty; a claim while it is in force (W3) goes to the vendor of the work, who revisits on its
// calendar and closes with proof, or to the seller of the goods, who replaces them through a
// warranty return (W6); out of cover it is paid work booked as a quick job. Claims run against
// two deadlines (W4) swept into Support's alerts; one live request per warranty (W5). No money
// moves here. Every step is audited in its transaction.
import {
  RequestDoneV1,
  RequestOpenedV1,
  RequestSlaBreachedV1,
  type EventDefinition,
} from '@platform/contracts';
import type { QuickJobStatus, ReturnStatus } from '@platform/contracts/statuses';
import { idempotent, storedResult, writeAudit } from '@platform/db-kit';
import { AppError, istDate, newId, type Clock } from '@platform/kernel';
import { enqueueEvent, type Db, type Tx } from '@platform/outbox';
import { and, asc, desc, eq, inArray, isNotNull, isNull, lte, or, sql } from 'drizzle-orm';
import type { z } from 'zod';
import type { SettingsReader } from '../settings';
import {
  breachesOf,
  confirmDue,
  REQUEST_ENDED,
  REQUEST_LIVE,
  REQUEST_SWEEP_BATCH,
  requestDeadlines,
  routeOf,
  SERVICE_REQUEST,
  type RequestRoute,
  type RequestStatus,
  type Sla,
} from './request-rules';
import { coveredOn } from './rules';
import {
  aftersalesServiceRequests,
  aftersalesWarranties,
  type ServiceRequest,
  type Warranty,
} from './schema';
import type { Actor } from './service';
import {
  CONFIRM_DAYS,
  REQUEST_MAX_PHOTOS,
  REQUEST_MAX_PROOF_PHOTOS,
  SELLER_RESOLVE_DAYS,
  SELLER_RESPOND_HOURS,
  VENDOR_RESOLVE_DAYS,
  VENDOR_RESPOND_HOURS,
} from './settings';

/** The vendor's calendar for revisits (`site_visit`), as quick jobs book theirs (§6). */
export interface RevisitCalendar {
  /** Free revisit starts at the site; null when the vendor has no calendar. */
  freeStarts(
    orgId: string,
    fromDate: string,
    days: number,
    waiveNotice: boolean,
  ): Promise<Date[] | null>;
  /** Books the time in the caller's transaction; refuses `SLOT_TAKEN`, `SLOT_UNAVAILABLE`. */
  book(
    tx: Tx,
    input: {
      orgId: string;
      startsAt: Date;
      customerId: string;
      requestId: string;
      addressId: string;
      waiveNotice: boolean;
      actor: Actor;
    },
  ): Promise<{ id: string }>;
  cancel(tx: Tx, bookingId: string, reason: string, actor: Actor): Promise<void>;
  /** After the start only (`NOT_STARTED`): the revisit happened. */
  complete(tx: Tx, bookingId: string, actor: Actor): Promise<void>;
}

/** A request under way whose booking or job moved on Scheduling's or Projects' own routes. */
export interface MovedWork {
  requestId: string;
  bookingId: string | null;
  booking: string | null;
  quickJobId: string | null;
  job: string | null;
}

/** A paid request's quick job, prepared outside the transaction and committed in it (§4). */
export interface PreparedJob {
  jobId: string;
  serviceCode: string;
  intentId: string;
  checkout: Record<string, unknown>;
  commit(tx: Tx, actor: Actor): Promise<void>;
}

/** What requests ask of other modules, wired in app.ts (§6). */
export interface RequestPorts {
  calendar: RevisitCalendar;
  /** Of `ids`, the customer's own live `site_photo` uploads. */
  sitePhotos(customerId: string, ids: readonly string[]): Promise<Set<string>>;
  /** Of `ids`, the organisation's own live `proof_photo` uploads. */
  proofPhotos(orgId: string, ids: readonly string[]): Promise<Set<string>>;
  fileLinks(ids: readonly string[]): Promise<Map<string, { status: string; url: string | null }>>;
  /** Commerce: the warranty return of an accepted claim (W6); the same request answers it again. */
  openWarrantyReturn(
    input: {
      orderId: string;
      serviceRequestId: string;
      lineNo: number;
      quantity: number;
      photoIds: string[];
      description: string;
    },
    actor: Actor,
  ): Promise<{ id: string }>;
  /** Commerce: the claim's warranty return withdrawn unless its replacement left (Q4). */
  withdrawWarrantyReturn(requestId: string, actor: Actor): Promise<boolean>;
  /**
   * Requests `in_progress` whose booking's or job's status is now one of these, oldest first:
   * the sweep's page, read in one query so it never sticks behind unchanged work.
   */
  movedWork(
    statuses: { bookings: readonly string[]; jobs: readonly string[] },
    limit: number,
  ): Promise<MovedWork[]>;
  /** Commerce: the warranty returns' states, by id. */
  returnStatuses(ids: readonly string[]): Promise<Map<string, ReturnStatus>>;
  /** Commerce: how many of an order line were delivered. */
  orderedQuantity(orderId: string, lineNo: number): Promise<number | undefined>;
  /** Projects: a quick job for the customer at the site (prepared before the transaction). */
  prepareJob(
    customerId: string,
    input: { packageQuoteId: string; addressId: string; startsAt: Date; notes?: string },
  ): Promise<PreparedJob>;
  jobStatuses(ids: readonly string[]): Promise<Map<string, QuickJobStatus>>;
  /** Identity: the site, for the vendor or seller who answers the claim. */
  site(customerId: string, addressId: string): Promise<SiteLines | undefined>;
  /** Support: the tickets linked to the request (§4). */
  tickets(requestId: string): Promise<{ id: string; subject: string; status: string }[]>;
  partyNames(orgIds: readonly string[]): Promise<Map<string, string>>;
}

export interface SiteLines {
  line1: string;
  line2: string | null;
  landmark: string | null;
  city: string;
  pincode: string;
  contactName: string | null;
}

/** Who the request is read for: what each may see differs (§4). */
export type Audience = 'customer' | 'party' | 'staff';

export interface RequestView {
  request: ServiceRequest;
  warranty: Warranty;
  partyName: string | null;
  photos: { id: string; url: string | null }[];
  proofPhotos: { id: string; url: string | null }[];
  returnStatus: ReturnStatus | null;
  jobStatus: QuickJobStatus | null;
  site: SiteLines | null;
  orderedQuantity: number | null;
  tickets: { id: string; subject: string; status: string }[];
}

const SYSTEM: Actor = { type: 'system' };
/** Bookings and jobs that no longer hold the request's time or work: it opens again (§3). */
const BOOKING_GONE = ['cancelled', 'no_show'];
const JOB_GONE = ['cancelled', 'refunding', 'refunded'];
const VISIT_DAYS = 14;

const notFound = () => new AppError('NOT_FOUND', 404, 'No such service request.');
const refused = (code: string, status: number, message: string) =>
  new AppError(code, status, message);
const isUnique = (error: unknown) =>
  ((error as { cause?: { code?: string } }).cause ?? (error as { code?: string })).code === '23505';
const requestOpen = () =>
  refused('REQUEST_OPEN', 409, 'This warranty already has a request under way.');

export function createServiceRequests(deps: {
  db: Db;
  clock: Clock;
  settings: SettingsReader;
  ports: RequestPorts;
}) {
  const { db, clock, settings, ports } = deps;

  const audit = (tx: Tx, actor: Actor, action: string, id: string, after: unknown = {}) =>
    writeAudit(
      tx,
      {
        actor: actor.id ? { type: actor.type, id: actor.id } : { type: actor.type },
        action,
        aggregate: { type: 'service_request', id },
        after,
        ...(actor.requestId ? { requestId: actor.requestId } : {}),
      },
      clock,
    );

  const publish = <T extends string, S extends z.ZodObject>(
    tx: Tx,
    event: EventDefinition<T, S>,
    data: z.input<S>,
  ) => enqueueEvent(tx, event, { data, producer: 'core-api' }, clock);

  const slaOf = (route: RequestRoute, at: Date): Sla =>
    route === 'seller'
      ? {
          respondHours: settings.at(SELLER_RESPOND_HOURS, at),
          resolveDays: settings.at(SELLER_RESOLVE_DAYS, at),
        }
      : {
          respondHours: settings.at(VENDOR_RESPOND_HOURS, at),
          resolveDays: settings.at(VENDOR_RESOLVE_DAYS, at),
        };

  async function lock(tx: Tx, id: string): Promise<ServiceRequest> {
    const [row] = await tx
      .select()
      .from(aftersalesServiceRequests)
      .where(eq(aftersalesServiceRequests.id, id))
      .for('update');
    if (!row) throw notFound();
    return row;
  }

  async function read(id: string): Promise<ServiceRequest> {
    const [row] = await db
      .select()
      .from(aftersalesServiceRequests)
      .where(eq(aftersalesServiceRequests.id, id));
    if (!row) throw notFound();
    return row;
  }

  async function warrantyOf(id: string, exec: Db | Tx = db): Promise<Warranty> {
    const [row] = await exec
      .select()
      .from(aftersalesWarranties)
      .where(eq(aftersalesWarranties.id, id));
    if (!row) throw new AppError('NOT_FOUND', 404, 'No such warranty.');
    return row;
  }

  /** §3: one step of the machine with its audit row, in the caller's transaction. */
  async function move(
    tx: Tx,
    row: ServiceRequest,
    to: RequestStatus,
    actor: Actor,
    patch: Partial<typeof aftersalesServiceRequests.$inferInsert> = {},
    note: Record<string, unknown> = {},
  ): Promise<ServiceRequest> {
    SERVICE_REQUEST.assert(row.status, to);
    const [moved] = await tx
      .update(aftersalesServiceRequests)
      .set({ ...patch, status: to, version: row.version + 1, updatedAt: clock.now() })
      .where(eq(aftersalesServiceRequests.id, row.id))
      .returning();
    await audit(tx, actor, `aftersales.request.${to}`, row.id, { from: row.status, ...note });
    return moved!;
  }

  /** The first answer stops the response clock (W4). */
  const answered = (row: ServiceRequest) => (row.respondedAt ? {} : { respondedAt: clock.now() });

  /** A step that needs the request in one of these states, else a 409 naming it. */
  const expect = (row: ServiceRequest, ...states: RequestStatus[]) => {
    if (!states.includes(row.status)) {
      throw refused('REQUEST_STATE', 409, `This request is ${row.status.replace('_', ' ')}.`);
    }
  };

  /** Books the revisit on the vendor's calendar at the warranty's site, in the transaction. */
  async function bookRevisit(
    tx: Tx,
    row: ServiceRequest,
    warranty: Warranty,
    startsAt: Date,
    waiveNotice: boolean,
    actor: Actor,
  ): Promise<ServiceRequest> {
    const booking = await ports.calendar.book(tx, {
      orgId: row.partyOrgId!,
      startsAt,
      customerId: row.customerId,
      requestId: row.id,
      addressId: warranty.addressId,
      waiveNotice,
      actor,
    });
    return move(
      tx,
      row,
      'in_progress',
      actor,
      { bookingId: booking.id, visitStartsAt: startsAt, ...answered(row) },
      { bookingId: booking.id, startsAt: startsAt.toISOString() },
    );
  }

  /** Resolves a request in the caller's transaction; one already ended stays as it is. */
  async function resolveIn(tx: Tx, row: ServiceRequest, actor: Actor, note = {}) {
    if (REQUEST_ENDED.includes(row.status)) return row;
    return move(tx, row, 'resolved', actor, { resolvedAt: clock.now() }, note);
  }

  async function view(row: ServiceRequest, audience: Audience): Promise<RequestView> {
    const warranty = await warrantyOf(row.warrantyId);
    const party = audience !== 'customer';
    const [names, links, returns, jobs, site, ordered, tickets] = await Promise.all([
      ports.partyNames(row.partyOrgId ? [row.partyOrgId] : []),
      ports.fileLinks([...row.photoIds, ...row.proofPhotoIds]),
      row.returnId ? ports.returnStatuses([row.returnId]) : new Map<string, ReturnStatus>(),
      row.quickJobId ? ports.jobStatuses([row.quickJobId]) : new Map<string, QuickJobStatus>(),
      party ? ports.site(row.customerId, warranty.addressId) : undefined,
      party && warranty.lineNo !== null && row.route === 'seller'
        ? ports.orderedQuantity(warranty.sourceId, warranty.lineNo)
        : undefined,
      audience === 'staff' ? ports.tickets(row.id) : [],
    ]);
    const file = (id: string) => ({ id, url: links.get(id)?.url ?? null });
    return {
      request: row,
      warranty,
      partyName: row.partyOrgId ? (names.get(row.partyOrgId) ?? null) : null,
      photos: row.photoIds.map(file),
      proofPhotos: row.proofPhotoIds.map(file),
      returnStatus: row.returnId ? (returns.get(row.returnId) ?? null) : null,
      jobStatus: row.quickJobId ? (jobs.get(row.quickJobId) ?? null) : null,
      site: site ?? null,
      orderedQuantity: ordered ?? null,
      tickets,
    };
  }

  /** The customer's own request; anyone else's is as good as missing. */
  async function own(customerId: string, id: string): Promise<ServiceRequest> {
    const row = await read(id);
    if (row.customerId !== customerId) throw notFound();
    return row;
  }

  /** The organisation's claim on this route; anyone else's is as good as missing. */
  async function ofParty(orgId: string, route: 'vendor' | 'seller', id: string) {
    const row = await read(id);
    if (row.partyOrgId !== orgId || row.route !== route) throw notFound();
    return row;
  }

  /** A customer's step on their own request, under its lock. */
  const customerStep = async (
    customerId: string,
    id: string,
    step: (tx: Tx, row: ServiceRequest) => Promise<ServiceRequest>,
  ) => {
    await own(customerId, id);
    const row = await db.transaction(async (tx) => step(tx, await lock(tx, id)));
    return view(row, 'customer');
  };

  /**
   * Q6: the vendor's free revisit times at the warranty's site. Before filing the warranty must
   * be in force; a claim already filed keeps its revisits after the cover ends (W3 fixed it).
   */
  async function visitSlots(
    warranty: Warranty,
    fromDate: string,
    days: number,
    waive: boolean,
    filed = false,
  ) {
    if (warranty.kind !== 'service' || (!filed && !coveredOn(warranty, istDate(clock.now())))) {
      throw refused('NOT_A_REVISIT', 409, 'Only a service warranty in force has revisits.');
    }
    const starts = await ports.calendar.freeStarts(warranty.partyOrgId, fromDate, days, waive);
    return { calendar: starts !== null, starts: starts ?? [] };
  }

  /**
   * A seller's acceptance or Ops' override opens the warranty return (W6). The step is claimed
   * first under the request's lock (`in_progress`, no return yet), so nobody withdraws, declines
   * or accepts it meanwhile; Commerce's refusal puts it back as it was, and a request Ops closed
   * while the return was opening withdraws that return.
   */
  async function openReturn(
    id: string,
    from: 'open' | 'declined',
    quantity: number | undefined,
    actor: Actor,
  ): Promise<ServiceRequest> {
    const { claimed, before } = await db.transaction(async (tx) => {
      const current = await lock(tx, id);
      expect(current, from);
      const moved = await move(
        tx,
        current,
        'in_progress',
        actor,
        from === 'open' ? answered(current) : {},
        { accepting: true, ...(from === 'declined' ? { override: true } : {}) },
      );
      return { claimed: moved, before: current };
    });
    let returnId: string;
    try {
      const warranty = await warrantyOf(claimed.warrantyId);
      const ordered = await ports.orderedQuantity(warranty.sourceId, warranty.lineNo!);
      returnId = (
        await ports.openWarrantyReturn(
          {
            orderId: warranty.sourceId,
            serviceRequestId: id,
            lineNo: warranty.lineNo!,
            quantity: quantity ?? ordered ?? 1,
            photoIds: claimed.photoIds,
            description: claimed.description,
          },
          actor,
        )
      ).id;
    } catch (error) {
      await db.transaction(async (tx) => {
        const current = await lock(tx, id);
        if (current.status !== 'in_progress' || current.returnId) return;
        await tx
          .update(aftersalesServiceRequests)
          .set({
            status: from,
            respondedAt: before.respondedAt,
            version: current.version + 1,
            updatedAt: clock.now(),
          })
          .where(eq(aftersalesServiceRequests.id, id));
        await audit(tx, actor, 'aftersales.request.return_refused', id, {
          to: from,
          code: error instanceof AppError ? error.code : 'ERROR',
        });
      });
      throw error;
    }
    const { row, orphan } = await db.transaction(async (tx) => {
      const current = await lock(tx, id);
      if (current.status !== 'in_progress') return { row: current, orphan: true };
      const [saved] = await tx
        .update(aftersalesServiceRequests)
        .set({ returnId, version: current.version + 1, updatedAt: clock.now() })
        .where(eq(aftersalesServiceRequests.id, id))
        .returning();
      await audit(tx, actor, 'aftersales.request.return_opened', id, { returnId });
      return { row: saved!, orphan: false };
    });
    if (orphan) await ports.withdrawWarrantyReturn(id, actor);
    return row;
  }

  /** W4: each missed deadline recorded once, the level raised and Support alerted. */
  async function breachDue(now: Date): Promise<number> {
    return db.transaction(async (tx) => {
      const rows = await tx
        .select()
        .from(aftersalesServiceRequests)
        .where(
          and(
            inArray(aftersalesServiceRequests.status, [...REQUEST_LIVE]),
            or(
              and(
                lte(aftersalesServiceRequests.respondBy, now),
                isNull(aftersalesServiceRequests.respondedAt),
                isNull(aftersalesServiceRequests.respondBreachedAt),
              ),
              and(
                lte(aftersalesServiceRequests.resolveBy, now),
                sql`${aftersalesServiceRequests.status} <> 'done'`,
                isNull(aftersalesServiceRequests.resolveBreachedAt),
              ),
            ),
          ),
        )
        .orderBy(asc(aftersalesServiceRequests.resolveBy))
        .limit(REQUEST_SWEEP_BATCH)
        .for('update', { skipLocked: true });
      let changed = 0;
      for (const row of rows) {
        const missed = breachesOf(row, now);
        if (missed.length === 0) continue;
        const level = row.level + missed.length;
        await tx
          .update(aftersalesServiceRequests)
          .set({
            level,
            ...(missed.includes('respond') ? { respondBreachedAt: now } : {}),
            ...(missed.includes('resolve') ? { resolveBreachedAt: now } : {}),
            updatedAt: now,
          })
          .where(eq(aftersalesServiceRequests.id, row.id));
        for (const deadline of missed) {
          await audit(tx, SYSTEM, 'aftersales.request.sla_breached', row.id, { deadline });
          await publish(tx, RequestSlaBreachedV1, {
            requestId: row.id,
            route: row.route as 'vendor' | 'seller',
            deadline,
            dueAt: (deadline === 'respond' ? row.respondBy! : row.resolveBy!).toISOString(),
            level,
          });
        }
        changed += 1;
      }
      return changed;
    });
  }

  /** Q7: a revisit the customer never confirmed is resolved after the setting's days. */
  async function confirmDueRequests(now: Date): Promise<number> {
    const days = settings.at(CONFIRM_DAYS, now);
    return db.transaction(async (tx) => {
      const rows = await tx
        .select()
        .from(aftersalesServiceRequests)
        .where(
          and(
            eq(aftersalesServiceRequests.status, 'done'),
            lte(aftersalesServiceRequests.visitedAt, new Date(now.getTime() - days * 86_400_000)),
          ),
        )
        .limit(REQUEST_SWEEP_BATCH)
        .for('update', { skipLocked: true });
      for (const row of rows) {
        if (!row.visitedAt || !confirmDue(row.visitedAt, days, now)) continue;
        await resolveIn(tx, row, SYSTEM, { confirmed: 'auto' });
      }
      return rows.length;
    });
  }

  /**
   * §3: a revisit's booking cancelled or missed, or a paid job cancelled or lapsed, opens the
   * request again; a paid job released resolves it (its hook does too). Read from Scheduling and
   * Projects, so a change made on their own routes is followed.
   */
  async function followWork(): Promise<number> {
    // Only the requests whose work moved: a page of those, never one stuck behind others.
    const moved = await ports.movedWork(
      { bookings: BOOKING_GONE, jobs: [...JOB_GONE, 'released'] },
      REQUEST_SWEEP_BATCH,
    );
    let changed = 0;
    for (const work of moved) {
      const { booking, job } = work;
      changed += await db.transaction(async (tx) => {
        const current = await lock(tx, work.requestId);
        // Moved on meanwhile, or another booking or job is the request's now.
        if (
          current.status !== 'in_progress' ||
          current.bookingId !== work.bookingId ||
          current.quickJobId !== work.quickJobId
        ) {
          return 0;
        }
        if (job === 'released') {
          await resolveIn(tx, current, SYSTEM, { quickJobId: current.quickJobId });
          return 1;
        }
        await move(
          tx,
          current,
          'open',
          SYSTEM,
          { bookingId: null, visitStartsAt: null, quickJobId: null },
          booking ? { booking } : { job },
        );
        return 1;
      });
    }
    return changed;
  }

  const listOf = (where: ReturnType<typeof and>, limit = 200) =>
    db
      .select()
      .from(aftersalesServiceRequests)
      .where(where)
      .orderBy(desc(aftersalesServiceRequests.createdAt), asc(aftersalesServiceRequests.id))
      .limit(limit);

  /** A list's rows with their warranties' titles: one read for the page, not one per row. */
  async function summaries(rows: readonly ServiceRequest[]) {
    const ids = [...new Set(rows.map((r) => r.warrantyId))];
    const warranties =
      ids.length === 0
        ? []
        : await db.select().from(aftersalesWarranties).where(inArray(aftersalesWarranties.id, ids));
    const byId = new Map(warranties.map((w) => [w.id, w]));
    return rows.map((request) => ({ request, warranty: byId.get(request.warrantyId)! }));
  }

  return {
    view,
    summaries,
    /** Today's IST date on the module's clock: where slot lists start by default. */
    today: () => istDate(clock.now()),

    /** §4: the vendor's free revisit times for the owner's service warranty in force. */
    async slotsFor(customerId: string, warrantyId: string, fromDate: string, days: number) {
      const warranty = await warrantyOf(warrantyId);
      if (warranty.customerId !== customerId) throw notFound();
      return visitSlots(warranty, fromDate, Math.min(days, VISIT_DAYS), false);
    },

    /**
     * W3: filed from the owner's warranty; a claim to its vendor or seller while in force, else
     * paid. A vendor claim may name a free revisit time, booked in the same transaction. One
     * live request per warranty (W5).
     */
    async file(
      customerId: string,
      warrantyId: string,
      input: { description: string; photoIds: string[]; startsAt?: Date | undefined },
      actor: Actor,
    ): Promise<RequestView> {
      const warranty = await warrantyOf(warrantyId);
      if (warranty.customerId !== customerId) throw notFound();
      if (warranty.status === 'void') {
        throw refused('WARRANTY_VOID', 409, 'This warranty no longer applies.');
      }
      const now = clock.now();
      const route = routeOf(warranty, istDate(now));
      if (input.startsAt && route !== 'vendor') {
        throw refused('NOT_A_REVISIT', 422, 'Only a claim on a vendor’s work books a revisit.');
      }
      const photos = [...new Set(input.photoIds)];
      const mostPhotos = settings.at(REQUEST_MAX_PHOTOS);
      if (photos.length > mostPhotos) {
        throw refused('PHOTOS_INVALID', 422, `Add at most ${mostPhotos} photos.`);
      }
      const owned = await ports.sitePhotos(customerId, photos);
      if (owned.size !== photos.length) {
        throw refused('PHOTOS_INVALID', 422, 'Add your own photos.');
      }
      // The seller's warranty return travels with the claim's photos (W6).
      if (route === 'seller' && photos.length === 0) {
        throw refused('PHOTOS_INVALID', 422, 'Add a photo of what is wrong with it.');
      }
      const due = requestDeadlines(route, now, slaOf(route, now));
      const id = newId('srq');
      try {
        const row = await db.transaction(async (tx) => {
          const [live] = await tx
            .select({ id: aftersalesServiceRequests.id })
            .from(aftersalesServiceRequests)
            .where(
              and(
                eq(aftersalesServiceRequests.warrantyId, warrantyId),
                inArray(aftersalesServiceRequests.status, [...REQUEST_LIVE]),
              ),
            );
          if (live) throw requestOpen();
          const [created] = await tx
            .insert(aftersalesServiceRequests)
            .values({
              id,
              warrantyId,
              customerId,
              route,
              partyOrgId: route === 'paid' ? null : warranty.partyOrgId,
              description: input.description,
              photoIds: photos,
              status: 'open',
              respondBy: due?.respondBy ?? null,
              resolveBy: due?.resolveBy ?? null,
              level: 0,
              version: 1,
              createdAt: now,
              updatedAt: now,
            })
            .returning();
          await audit(tx, actor, 'aftersales.request.open', id, { warrantyId, route });
          if (route !== 'paid') {
            await publish(tx, RequestOpenedV1, {
              requestId: id,
              warrantyId,
              route,
              partyOrgId: warranty.partyOrgId,
              title: warranty.title,
              respondBy: due!.respondBy.toISOString(),
            });
          }
          return input.startsAt
            ? bookRevisit(tx, created!, warranty, input.startsAt, false, actor)
            : created!;
        });
        return view(row, 'customer');
      } catch (error) {
        if (isUnique(error)) throw requestOpen();
        throw error;
      }
    },

    /** The customer's requests, newest first; one warranty's when named (its page lists them). */
    list: (customerId: string, warrantyId?: string) =>
      listOf(
        and(
          eq(aftersalesServiceRequests.customerId, customerId),
          warrantyId ? eq(aftersalesServiceRequests.warrantyId, warrantyId) : undefined,
        ),
      ),

    async get(customerId: string, id: string) {
      return view(await own(customerId, id), 'customer');
    },

    /** §4: the vendor's free revisit times for the owner's open claim, whatever its cover now. */
    async slotsForRequest(customerId: string, id: string, fromDate: string, days: number) {
      const row = await own(customerId, id);
      if (row.route !== 'vendor') throw refused('NOT_A_REVISIT', 409, 'This is not a revisit.');
      const warranty = await warrantyOf(row.warrantyId);
      return visitSlots(warranty, fromDate, Math.min(days, VISIT_DAYS), false, true);
    },

    /** §3: the customer books the revisit of an open vendor claim (a time given up, or none yet). */
    visit: (customerId: string, id: string, startsAt: Date, actor: Actor) =>
      customerStep(customerId, id, async (tx, row) => {
        expect(row, 'open');
        if (row.route !== 'vendor') throw refused('NOT_A_REVISIT', 409, 'This is not a revisit.');
        return bookRevisit(tx, row, await warrantyOf(row.warrantyId, tx), startsAt, false, actor);
      }),

    /** Q7: the customer confirms the vendor's fix. */
    confirm: (customerId: string, id: string, actor: Actor) =>
      customerStep(customerId, id, async (tx, row) => {
        expect(row, 'done');
        return resolveIn(tx, row, actor, { confirmed: 'customer' });
      }),

    /** §3: "not fixed" opens the claim again with fresh deadlines. */
    notFixed: (customerId: string, id: string, note: string, actor: Actor) =>
      customerStep(customerId, id, async (tx, row) => {
        expect(row, 'done');
        const now = clock.now();
        const due = requestDeadlines(row.route, now, slaOf(row.route, now))!;
        return move(
          tx,
          row,
          'open',
          actor,
          {
            ...due,
            bookingId: null,
            visitStartsAt: null,
            visitedAt: null,
            proofPhotoIds: [],
            respondedAt: null,
            respondBreachedAt: null,
            resolveBreachedAt: null,
          },
          { notFixed: note, proofPhotoIds: row.proofPhotoIds },
        );
      }),

    /** §3: the customer withdraws a request nobody has started on. */
    withdraw: (customerId: string, id: string, actor: Actor) =>
      customerStep(customerId, id, async (tx, row) => {
        expect(row, 'open', 'declined');
        return move(tx, row, 'withdrawn', actor);
      }),

    /**
     * §4: a paid request books an ordinary quick job at the warranty's site (the package of the
     * warranty's service for work), paid like any other; the job's release resolves it.
     */
    async book(
      customerId: string,
      id: string,
      input: { packageQuoteId: string; startsAt: Date; notes?: string | undefined },
      key: string | undefined,
      actor: Actor,
    ) {
      const row = await own(customerId, id);
      const scope = `bookServiceRequest:${customerId}:${id}`;
      const request = { ...input, startsAt: input.startsAt.toISOString() };
      type Booked = { jobId: string; intentId: string; checkout: Record<string, unknown> };
      const replayed = await storedResult<Booked>(db, { scope, key, request });
      if (replayed) return { ...replayed.body, view: await view(await read(id), 'customer') };
      expect(row, 'open');
      if (row.route !== 'paid') {
        throw refused('NOT_PAID_WORK', 409, 'A claim is answered by its vendor or seller.');
      }
      const warranty = await warrantyOf(row.warrantyId);
      const prepared = await ports.prepareJob(customerId, {
        packageQuoteId: input.packageQuoteId,
        addressId: warranty.addressId,
        startsAt: input.startsAt,
        ...(input.notes ? { notes: input.notes } : {}),
      });
      if (warranty.serviceCode && prepared.serviceCode !== warranty.serviceCode) {
        throw refused('PACKAGE_INVALID', 422, `Choose a package for ${warranty.title}.`);
      }
      const result = await idempotent<Booked>(db, { scope, key, request, clock }, async (itx) => {
        const tx = itx as unknown as Tx;
        const current = await lock(tx, id);
        expect(current, 'open');
        await prepared.commit(tx, actor);
        await move(
          tx,
          current,
          'in_progress',
          actor,
          { quickJobId: prepared.jobId },
          { quickJobId: prepared.jobId },
        );
        return {
          status: 201,
          body: {
            jobId: prepared.jobId,
            intentId: prepared.intentId,
            checkout: prepared.checkout,
          },
        };
      });
      return { ...result.body, view: await view(await read(id), 'customer') };
    },

    // The vendor's revisits (§4).
    listForVendor: (orgId: string, status?: RequestStatus) =>
      listOf(
        and(
          eq(aftersalesServiceRequests.partyOrgId, orgId),
          eq(aftersalesServiceRequests.route, 'vendor'),
          status ? eq(aftersalesServiceRequests.status, status) : undefined,
        ),
      ),

    async getForVendor(orgId: string, id: string) {
      return view(await ofParty(orgId, 'vendor', id), 'party');
    },

    /** §3: the vendor completes the revisit with its own proof photos (after its start). */
    async complete(orgId: string, id: string, proofPhotoIds: string[], actor: Actor) {
      await ofParty(orgId, 'vendor', id);
      const proof = [...new Set(proofPhotoIds)];
      const mostProof = settings.at(REQUEST_MAX_PROOF_PHOTOS);
      if (proof.length > mostProof) {
        throw refused('PROOF_PHOTOS_INVALID', 422, `Add at most ${mostProof} photos.`);
      }
      const owned = await ports.proofPhotos(orgId, proof);
      if (proof.length === 0 || owned.size !== proof.length) {
        throw refused('PROOF_PHOTOS_INVALID', 422, 'Add your own photos of the revisit.');
      }
      const row = await db.transaction(async (tx) => {
        const current = await lock(tx, id);
        expect(current, 'in_progress');
        if (!current.bookingId) throw refused('VISIT_NOT_BOOKED', 409, 'Book the revisit first.');
        await ports.calendar.complete(tx, current.bookingId, actor);
        const done = await move(
          tx,
          current,
          'done',
          actor,
          { proofPhotoIds: proof, visitedAt: clock.now() },
          { proofPhotoIds: proof },
        );
        const warranty = await warrantyOf(done.warrantyId, tx);
        await publish(tx, RequestDoneV1, {
          requestId: done.id,
          customerId: done.customerId,
          title: warranty.title,
        });
        return done;
      });
      return view(row, 'party');
    },

    // The seller's claims (§4).
    listForSeller: (orgId: string, status?: RequestStatus) =>
      listOf(
        and(
          eq(aftersalesServiceRequests.partyOrgId, orgId),
          eq(aftersalesServiceRequests.route, 'seller'),
          status ? eq(aftersalesServiceRequests.status, status) : undefined,
        ),
      ),

    async getForSeller(orgId: string, id: string) {
      return view(await ofParty(orgId, 'seller', id), 'party');
    },

    /** §3: the seller accepts: its warranty return opens (W6), the request is under way. */
    async accept(orgId: string, id: string, quantity: number | undefined, actor: Actor) {
      await ofParty(orgId, 'seller', id);
      const moved = await openReturn(id, 'open', quantity, actor);
      return view(moved, 'party');
    },

    /** §3: the seller declines with a reason; Ops may override or uphold it. */
    async decline(orgId: string, id: string, reason: string, actor: Actor) {
      await ofParty(orgId, 'seller', id);
      const row = await db.transaction(async (tx) => {
        const current = await lock(tx, id);
        expect(current, 'open');
        return move(
          tx,
          current,
          'declined',
          actor,
          { declineReason: reason, ...answered(current) },
          { reason },
        );
      });
      return view(row, 'party');
    },

    /** Projects' release hook: a paid request's job paid out resolves it (§3). */
    async jobReleased(tx: Tx, jobId: string) {
      const [row] = await tx
        .select()
        .from(aftersalesServiceRequests)
        .where(
          and(
            eq(aftersalesServiceRequests.quickJobId, jobId),
            eq(aftersalesServiceRequests.status, 'in_progress'),
          ),
        )
        .for('update');
      if (row) await resolveIn(tx, row, SYSTEM, { quickJobId: jobId });
    },

    /** Commerce's hook: the warranty return's replacement arrived (W6). */
    async replaced(tx: Tx, requestId: string) {
      const row = await lock(tx, requestId);
      if (row.status === 'in_progress') await resolveIn(tx, row, SYSTEM, { replaced: true });
    },

    /** Support's link check: the request's customer. */
    async customerOf(id: string): Promise<string | undefined> {
      const [row] = await db
        .select({ customerId: aftersalesServiceRequests.customerId })
        .from(aftersalesServiceRequests)
        .where(eq(aftersalesServiceRequests.id, id));
      return row?.customerId;
    },

    // Ops' aftersales queue (§4).
    adminList(filter: {
      status?: RequestStatus | undefined;
      route?: RequestRoute | undefined;
      breached?: boolean | undefined;
      customerId?: string | undefined;
    }) {
      return (
        db
          .select()
          .from(aftersalesServiceRequests)
          .where(
            and(
              filter.status
                ? eq(aftersalesServiceRequests.status, filter.status)
                : inArray(aftersalesServiceRequests.status, [...REQUEST_LIVE]),
              filter.route ? eq(aftersalesServiceRequests.route, filter.route) : undefined,
              filter.customerId
                ? eq(aftersalesServiceRequests.customerId, filter.customerId)
                : undefined,
              filter.breached
                ? or(
                    isNotNull(aftersalesServiceRequests.respondBreachedAt),
                    isNotNull(aftersalesServiceRequests.resolveBreachedAt),
                  )
                : undefined,
            ),
          )
          // Deadlines first; paid requests (none) after.
          .orderBy(
            sql`${aftersalesServiceRequests.resolveBy} asc nulls last`,
            asc(aftersalesServiceRequests.createdAt),
          )
          .limit(200)
      );
    },

    async adminGet(id: string) {
      return view(await read(id), 'staff');
    },

    /** §4: the revisit's free times for Ops, the notice waived. */
    async adminSlots(id: string, fromDate: string, days: number) {
      const row = await read(id);
      if (row.route !== 'vendor') throw refused('NOT_A_REVISIT', 409, 'This is not a revisit.');
      return visitSlots(
        await warrantyOf(row.warrantyId),
        fromDate,
        Math.min(days, VISIT_DAYS),
        true,
        true,
      );
    },

    /** §7: Ops book the revisit (the notice waived) when the vendor has not. */
    async adminVisit(id: string, startsAt: Date, actor: Actor) {
      const row = await db.transaction(async (tx) => {
        const current = await lock(tx, id);
        expect(current, 'open');
        if (current.route !== 'vendor') {
          throw refused('NOT_A_REVISIT', 409, 'This is not a revisit.');
        }
        const warranty = await warrantyOf(current.warrantyId, tx);
        return bookRevisit(tx, current, warranty, startsAt, true, actor);
      });
      return view(row, 'staff');
    },

    /** §3: Ops override a seller's decline: the warranty return opens. */
    async override(id: string, quantity: number | undefined, actor: Actor) {
      const moved = await openReturn(id, 'declined', quantity, actor);
      return view(moved, 'staff');
    },

    /**
     * §3, Q4, Q5: Ops close any live request with a resolution (a decline upheld, a vendor gone,
     * goods that cannot be replaced). A booked revisit is let go; a warranty return already under
     * way goes on in Commerce.
     */
    async close(id: string, resolution: string, actor: Actor) {
      const row = await db.transaction(async (tx) => {
        const current = await lock(tx, id);
        if (REQUEST_ENDED.includes(current.status)) {
          throw refused('REQUEST_STATE', 409, `This request is ${current.status}.`);
        }
        if (current.bookingId && current.status === 'in_progress') {
          await ports.calendar.cancel(tx, current.bookingId, 'Request closed', actor);
        }
        return move(
          tx,
          current,
          'closed',
          actor,
          { resolution, bookingId: current.status === 'in_progress' ? null : current.bookingId },
          { resolution },
        );
      });
      // Q4: a seller claim's return whose replacement has not left ends with it (no money moves).
      if (row.route === 'seller' && row.returnId) await ports.withdrawWarrantyReturn(id, actor);
      return view(row, 'staff');
    },

    /** §4: an Ops colleague takes the request. */
    async assign(id: string, actor: Actor) {
      const row = await db.transaction(async (tx) => {
        const current = await lock(tx, id);
        const [taken] = await tx
          .update(aftersalesServiceRequests)
          .set({
            assigneeId: actor.id ?? null,
            version: current.version + 1,
            updatedAt: clock.now(),
          })
          .where(eq(aftersalesServiceRequests.id, id))
          .returning();
        await audit(tx, actor, 'aftersales.request.assigned', id, { assigneeId: actor.id });
        return taken!;
      });
      return view(row, 'staff');
    },

    /** Every interval: missed deadlines, revisits never confirmed, and work that moved elsewhere. */
    async sweep(): Promise<number> {
      const now = clock.now();
      return (await breachDue(now)) + (await confirmDueRequests(now)) + (await followWork());
    },
  };
}

export type ServiceRequests = ReturnType<typeof createServiceRequests>;
