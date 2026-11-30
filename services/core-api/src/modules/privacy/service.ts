// Data requests as the person and Ops see them (docs/design/data-rights.md §3, §4.1): open one
// after a fresh step-up, follow it, cancel an erasure in its cooling-off, take the download; Ops
// read the queue, retry or close what needs a person. The job that runs them is ./runner.ts.
import type { Principal } from '@platform/authz';
import { AppError, newId, type Clock } from '@platform/kernel';
import type { Logger } from '@platform/kernel/logger';
import type { Db } from '@platform/outbox';
import { and, desc, eq, inArray, isNotNull } from 'drizzle-orm';
import { policyVersionSettings, type SettingsReader } from '../settings';
import type { BundlePort, ConsentLookup, PersonalDataPart, StepUpLookup } from './ports';
import { auditStep, partsOf, requestById, trailOf, type DataRequest } from './record';
import {
  firstStatus,
  MAY,
  MY_REQUESTS_LIMIT,
  OPEN_STATUSES,
  QUEUE_LIMIT,
  STEP_UP_WINDOW_MS,
} from './rules';
import {
  privacyRequestParts,
  privacyRequests,
  type DataRequestKind,
  type DataRequestStatus,
} from './schema';
import { ERASURE_COOLING_OFF } from './settings';

const DAY_MS = 86_400_000;

export interface DataRightsDeps {
  db: Db;
  clock: Clock;
  settings: SettingsReader;
  /** Every part, in erasure order: core-api's modules, Payments, Comms, Identity last (I6). */
  parts: readonly PersonalDataPart[];
  bundles: BundlePort;
  stepUp: StepUpLookup;
  /** A3: the account consent a request acts under; unset reads as none. */
  consentOf?: ConsentLookup | undefined;
  logger?: Logger | false | undefined;
}

/** The privacy notice's version on the register (configuration.md §5). */
const PRIVACY_NOTICE = policyVersionSettings.find((d) => d.key === 'policy.privacy.version')!;

/** What a request acts under (A3): the consent by id, and the notice's version. */
interface ActedUnder {
  consentId: string | null;
  noticeVersion: string;
}

type Person = { userId: string; sessionId: string };
type Staff = { userId: string };

const notFound = () => new AppError('NOT_FOUND', 404, 'No such request.');
const invalid = (status: DataRequestStatus) =>
  new AppError('INVALID_TRANSITION', 409, `A request that is ${status} cannot do that.`);
const isUniqueViolation = (error: unknown): boolean =>
  (error as { code?: string; cause?: { code?: string } }).cause?.code === '23505' ||
  (error as { code?: string }).code === '23505';

/** What the person sees of a request: dates, status, and a blocked erasure's reasons. */
export function personView(row: DataRequest) {
  return {
    id: row.id,
    kind: row.kind,
    status: row.status,
    createdAt: row.createdAt,
    eraseAfter: row.eraseAfter,
    readyAt: row.readyAt,
    expiresAt: row.expiresAt,
    completedAt: row.completedAt,
    cancelledAt: row.cancelledAt,
    waitingFor: (row.attention === 'blocked' ? (row.blockers ?? []) : []).map((b) => b.reason),
    closeReason: row.status === 'rejected' ? row.closeReason : null,
  };
}

export function createDataRights(deps: DataRightsDeps) {
  const { db, clock } = deps;

  /** I1: this session confirmed a code with Identity within the window. */
  async function verified(person: Person): Promise<Date> {
    let at: Date | null;
    try {
      at = await deps.stepUp(person.userId, person.sessionId);
    } catch {
      throw new AppError('STEP_UP_UNAVAILABLE', 503, 'We cannot confirm your code now; try again.');
    }
    if (!at || clock.now().getTime() - at.getTime() > STEP_UP_WINDOW_MS) {
      throw new AppError('STEP_UP_REQUIRED', 403, 'Confirm with a code sent to you first.');
    }
    return at;
  }

  async function own(userId: string, id: string): Promise<DataRequest> {
    const row = await requestById(db, id);
    if (!row || row.userId !== userId) throw notFound();
    return row;
  }

  /**
   * A3: the account consent the person acts under, from Identity; without one, the notice in force
   * now. Identity unreachable is a 503, as for the step-up: the request is not opened unrecorded.
   */
  async function actedUnder(userId: string): Promise<ActedUnder> {
    let consent: Awaited<ReturnType<ConsentLookup>>;
    try {
      consent = deps.consentOf ? await deps.consentOf(userId) : null;
    } catch {
      throw new AppError('CONSENT_UNAVAILABLE', 503, 'We cannot read your consent now; try again.');
    }
    if (consent) return { consentId: consent.id, noticeVersion: consent.noticeVersion };
    return {
      consentId: null,
      noticeVersion: String(deps.settings.at(PRIVACY_NOTICE, clock.now())),
    };
  }

  async function insert(
    person: Person,
    kind: DataRequestKind,
    at: Date,
    under: ActedUnder,
    requestId?: string,
  ) {
    const now = clock.now();
    const id = newId('dsr');
    const eraseAfter =
      kind === 'erasure'
        ? new Date(now.getTime() + deps.settings.at(ERASURE_COOLING_OFF) * DAY_MS)
        : null;
    return db.transaction(async (tx) => {
      const [row] = await tx
        .insert(privacyRequests)
        .values({
          id,
          userId: person.userId,
          kind,
          status: firstStatus(kind),
          verifiedAt: at,
          consentId: under.consentId,
          noticeVersion: under.noticeVersion,
          eraseAfter,
          nextRunAt: eraseAfter ?? now,
          createdAt: now,
          updatedAt: now,
        })
        .returning();
      if (kind === 'export' && deps.parts.length > 0) {
        await tx.insert(privacyRequestParts).values(
          deps.parts.map((part, position) => ({
            requestId: id,
            part: part.name,
            position,
            status: 'pending' as const,
            nextAttemptAt: now,
          })),
        );
      }
      await auditStep(tx, clock, {
        id,
        action: 'privacy.request.created',
        actor: { type: 'user', id: person.userId },
        after: {
          kind,
          verifiedAt: at.toISOString(),
          eraseAfter: eraseAfter?.toISOString() ?? null,
          // A3: ids and a version only, never the consent's contents.
          consentId: under.consentId,
          noticeVersion: under.noticeVersion,
        },
        requestId,
      });
      if (!row) throw new Error('insert returned no row');
      return row;
    });
  }

  return {
    /** Opens a request after a fresh step-up (I1); one open of each kind (I8). */
    async create(person: Person, kind: DataRequestKind, requestId?: string) {
      const at = await verified(person);
      const [open] = await db
        .select({ id: privacyRequests.id })
        .from(privacyRequests)
        .where(
          and(
            eq(privacyRequests.userId, person.userId),
            eq(privacyRequests.kind, kind),
            inArray(privacyRequests.status, [...OPEN_STATUSES]),
          ),
        );
      const opened = new AppError('DATA_REQUEST_OPEN', 409, 'You already have one under way.');
      if (open) throw opened;
      const under = await actedUnder(person.userId);
      try {
        return await insert(person, kind, at, under, requestId);
      } catch (error) {
        if (isUniqueViolation(error)) throw opened;
        throw error;
      }
    },

    async mine(userId: string) {
      return db
        .select()
        .from(privacyRequests)
        .where(eq(privacyRequests.userId, userId))
        .orderBy(desc(privacyRequests.createdAt))
        .limit(MY_REQUESTS_LIMIT);
    },

    /** §3: an erasure in its cooling-off, by its owner. */
    async cancel(userId: string, id: string, requestId?: string) {
      const row = await own(userId, id);
      if (!MAY.cancel(row.kind, row.status)) throw invalid(row.status);
      const now = clock.now();
      return db.transaction(async (tx) => {
        const [updated] = await tx
          .update(privacyRequests)
          .set({ status: 'cancelled', cancelledAt: now, nextRunAt: null, updatedAt: now })
          .where(and(eq(privacyRequests.id, id), eq(privacyRequests.status, 'cooling_off')))
          .returning();
        if (!updated) throw invalid('in_progress');
        await auditStep(tx, clock, {
          id,
          action: 'privacy.request.cancelled',
          actor: { type: 'user', id: userId },
          requestId,
        });
        return updated;
      });
    },

    /**
     * I3: a short-lived link to a ready export, for its owner only, after a fresh step-up (the
     * bundle holds everything we hold about them); every link audited.
     */
    async download(principal: Principal, id: string, requestId?: string) {
      if (principal.kind !== 'user') throw notFound();
      const row = await own(principal.userId, id);
      const expired = !row.expiresAt || row.expiresAt.getTime() <= clock.now().getTime();
      if (!MAY.download(row.kind, row.status) || !row.bundleMediaId || expired) {
        throw invalid(row.status);
      }
      const bundleMediaId = row.bundleMediaId;
      await verified({ userId: principal.userId, sessionId: principal.sessionId });
      const link = await deps.bundles.link(principal, bundleMediaId);
      await auditStep(db, clock, {
        id,
        action: 'privacy.export.downloaded',
        actor: { type: 'user', id: principal.userId },
        requestId,
      });
      return link;
    },

    /** The queue: `needs_person` by default, newest first. */
    async queue(status: DataRequestStatus) {
      return db
        .select()
        .from(privacyRequests)
        .where(eq(privacyRequests.status, status))
        .orderBy(desc(privacyRequests.createdAt))
        .limit(QUEUE_LIMIT);
    },

    async detail(id: string) {
      const row = await requestById(db, id);
      if (!row) throw notFound();
      return { request: row, parts: await partsOf(db, id), trail: await trailOf(db, id) };
    },

    /** §3: Ops send a request that needs a person back to the job. */
    async retry(staff: Staff, id: string, requestId?: string) {
      const row = await requestById(db, id);
      if (!row) throw notFound();
      if (!MAY.retry(row.kind, row.status)) throw invalid(row.status);
      const now = clock.now();
      await db.transaction(async (tx) => {
        if (row.attention === 'blocked') {
          // The job checks the open business again now.
          await tx
            .update(privacyRequests)
            .set({ nextRunAt: now, updatedAt: now })
            .where(eq(privacyRequests.id, id));
        } else {
          const restage = row.attention === 'bundle_failed';
          await tx
            .update(privacyRequestParts)
            .set({
              attempts: 0,
              lastError: null,
              nextAttemptAt: now,
              ...(restage ? { status: 'pending' as const, stagedKey: null, doneAt: null } : {}),
            })
            .where(
              restage
                ? eq(privacyRequestParts.requestId, id)
                : and(
                    eq(privacyRequestParts.requestId, id),
                    eq(privacyRequestParts.status, 'pending'),
                  ),
            );
          await tx
            .update(privacyRequests)
            .set({
              status: 'in_progress',
              attention: null,
              ...(restage ? { bundleMediaId: null, expiresAt: null } : {}),
              nextRunAt: now,
              updatedAt: now,
            })
            .where(eq(privacyRequests.id, id));
        }
        await auditStep(tx, clock, {
          id,
          action: 'privacy.request.retried',
          actor: { type: 'staff', id: staff.userId },
          after: { attention: row.attention },
          requestId,
        });
      });
      return (await requestById(db, id)) ?? row;
    },

    /** §3: Ops close a request that needs a person, with the reason the person reads. */
    async reject(staff: Staff, id: string, reason: string, requestId?: string) {
      const row = await requestById(db, id);
      if (!row) throw notFound();
      if (!MAY.reject(row.kind, row.status)) throw invalid(row.status);
      // An erasure that has begun is finished, never closed half-done: a live account with its
      // data gone (it waits for its blockers, then Identity's part runs).
      const erased = (await partsOf(db, id)).some((p) => p.status === 'done');
      if (row.kind === 'erasure' && erased) {
        throw new AppError(
          'ERASURE_STARTED',
          409,
          'Part of this erasure has run: retry it instead.',
        );
      }
      const now = clock.now();
      const staged = await db
        .select({ key: privacyRequestParts.stagedKey })
        .from(privacyRequestParts)
        .where(
          and(eq(privacyRequestParts.requestId, id), isNotNull(privacyRequestParts.stagedKey)),
        );
      const updated = await db.transaction(async (tx) => {
        const [closed] = await tx
          .update(privacyRequests)
          .set({
            status: 'rejected',
            closedBy: staff.userId,
            closeReason: reason,
            completedAt: now,
            nextRunAt: null,
            updatedAt: now,
          })
          .where(and(eq(privacyRequests.id, id), eq(privacyRequests.status, 'needs_person')))
          .returning();
        if (!closed) throw invalid(row.status);
        await auditStep(tx, clock, {
          id,
          action: 'privacy.request.rejected',
          actor: { type: 'staff', id: staff.userId },
          after: { reason },
          requestId,
        });
        return closed;
      });
      await deps.bundles.discard(staged.flatMap((s) => (s.key ? [s.key] : [])));
      return updated;
    },
  };
}

export type DataRights = ReturnType<typeof createDataRights>;
