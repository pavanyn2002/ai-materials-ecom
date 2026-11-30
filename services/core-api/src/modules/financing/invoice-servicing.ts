// Invoice discounting after the request (docs/design/lender-financing.md §3, §4, §6, TX-05): the
// lender's events, each applied once by state (L7), and the sweep that ends offers and consents,
// tells the lender what it missed, and sends a standing consent's status updates (L3).
import { AppError } from '@platform/kernel';
import { and, asc, desc, eq, inArray, isNotNull, isNull, lt, lte, or, sql } from 'drizzle-orm';
import {
  invoiceAggregate,
  SYSTEM_ACTOR,
  tellAccepted,
  tellConsentEnded,
  withdrawUndisbursed,
  type InvoiceContext,
} from './invoice-discounting';
import type { InvoiceLenderEvent } from './invoice-lender';
import { consentState, OPEN_INVOICE_STATUSES, receivableState, updateOwed } from './invoice-rules';
import { financingConsents, financingInvoiceRequests, type InvoiceRequest } from './invoice-schema';
import { withDeadline } from './lending';
import { milestoneState } from './milestone-rules';

const BATCH = 50;
/** A status update that failed waits this long before the sweep tries it again. */
export const UPDATE_RETRY_MS = 6 * 3_600_000;
const LENDER = { type: 'system' as const, id: 'lender' };

export function createInvoiceServicing(ctx: InvoiceContext) {
  const { db, clock } = ctx;

  /** The request an event names, by the lender's reference or, for a decision, our id. */
  async function find(
    provider: string,
    partnerRef: string,
    requestId?: string,
  ): Promise<InvoiceRequest> {
    const [byRef] = await db
      .select()
      .from(financingInvoiceRequests)
      .where(
        and(
          eq(financingInvoiceRequests.provider, provider),
          eq(financingInvoiceRequests.partnerRef, partnerRef),
        ),
      );
    if (byRef) return byRef;
    if (requestId) {
      const [byId] = await db
        .select()
        .from(financingInvoiceRequests)
        .where(
          and(
            eq(financingInvoiceRequests.id, requestId),
            eq(financingInvoiceRequests.provider, provider),
            isNull(financingInvoiceRequests.partnerRef),
          ),
        );
      if (byId) return byId;
    }
    // The lender sends it again: our side may not have stored its reference yet.
    throw new AppError('UNKNOWN_REFERENCE', 409, 'No request has that reference.');
  }

  /** L7: one event, under the request's row lock; true when it changed anything. */
  async function apply(provider: string, event: InvoiceLenderEvent): Promise<boolean> {
    const target = await find(
      provider,
      event.partnerRef,
      event.kind === 'decision' ? event.requestId : undefined,
    );
    return db.transaction(async (tx) => {
      const row = await ctx.lockRequest(tx, target.id);
      const ignored = async () => {
        await ctx.audit(tx, LENDER, 'financing.invoice.event_ignored', invoiceAggregate(row.id), {
          kind: event.kind,
          status: row.status,
        });
        return false;
      };
      switch (event.kind) {
        case 'decision': {
          if (row.status !== 'submitted') return ignored();
          let current = row;
          if (!row.partnerRef) {
            const [stored] = await tx
              .update(financingInvoiceRequests)
              .set({ partnerRef: event.partnerRef, sharedState: 'held', sharedAt: clock.now() })
              .where(eq(financingInvoiceRequests.id, row.id))
              .returning();
            current = stored!;
          }
          if (event.decision.status === 'pending') return false;
          await ctx.decide(tx, LENDER, current, event.decision);
          return true;
        }
        case 'disbursed':
          if (row.status !== 'accepted') return ignored();
          await ctx.move(tx, LENDER, row, 'disbursed', {
            disbursedAt: clock.now(),
            partnerDisbursalRef: event.disbursalRef,
          });
          return true;
        case 'closed':
          if (row.status !== 'disbursed') return ignored();
          await ctx.move(tx, LENDER, row, 'closed', { closedAt: clock.now() });
          return true;
        case 'cancelled':
          if (!['submitted', 'approved', 'accepted'].includes(row.status)) return ignored();
          await ctx.move(tx, LENDER, row, 'declined', { declineReason: event.reason });
          return true;
      }
    });
  }

  /** §4: the invoice's payment as it now stands, sent while the consent stands. */
  async function sendUpdates(now: Date): Promise<number> {
    const lender = ctx.deps.lender;
    if (!lender) return 0;
    const due = await db
      .select({ request: financingInvoiceRequests, consent: financingConsents })
      .from(financingInvoiceRequests)
      .innerJoin(financingConsents, eq(financingConsents.id, financingInvoiceRequests.consentId))
      .where(
        and(
          inArray(financingInvoiceRequests.status, [...OPEN_INVOICE_STATUSES]),
          isNotNull(financingInvoiceRequests.partnerRef),
          isNull(financingConsents.revokedAt),
          sql`${financingConsents.expiresAt} > ${now}`,
          or(
            isNull(financingInvoiceRequests.shareAttemptedAt),
            lte(
              financingInvoiceRequests.shareAttemptedAt,
              new Date(now.getTime() - UPDATE_RETRY_MS),
            ),
          ),
        ),
      )
      .orderBy(asc(financingInvoiceRequests.shareAttemptedAt), asc(financingInvoiceRequests.id))
      .limit(BATCH);
    if (due.length === 0) return 0;
    // TP-09: an order's state from Commerce, a milestone's from Projects (milestone-rules.ts).
    const orderIds = due.flatMap((d) => (d.request.orderId ? [d.request.orderId] : []));
    const milestoneIds = due.flatMap((d) => (d.request.milestoneId ? [d.request.milestoneId] : []));
    const [statuses, milestoneStatuses] = await Promise.all([
      orderIds.length > 0 ? ctx.deps.receivables.statuses(orderIds) : new Map<string, string>(),
      milestoneIds.length > 0 && ctx.deps.milestones
        ? ctx.deps.milestones.statuses(milestoneIds)
        : new Map<string, string>(),
    ]);
    let sent = 0;
    for (const { request, consent } of due) {
      const status = request.milestoneId
        ? milestoneStatuses.get(request.milestoneId)
        : statuses.get(request.orderId!);
      if (!status) continue;
      const state = request.milestoneId ? milestoneState(status) : receivableState(status);
      if (!updateOwed(request, consent, state, now)) continue;
      await db
        .update(financingInvoiceRequests)
        .set({ shareAttemptedAt: now })
        .where(eq(financingInvoiceRequests.id, request.id));
      const partnerRef = request.partnerRef!;
      try {
        // L3: the consent's row is held while the update goes, so a revocation waits for a send
        // in flight (at most the lender's deadline) and none starts after it. The record and the
        // audit are written first and the call is the last step: a failure rolls them back.
        await db.transaction(async (tx) => {
          const [held] = await tx
            .select()
            .from(financingConsents)
            .where(eq(financingConsents.id, consent.id))
            .for('share');
          const row = await ctx.lockRequest(tx, request.id);
          if (!held || !updateOwed(row, held, state, clock.now())) return;
          await tx
            .update(financingInvoiceRequests)
            .set({ sharedState: state, sharedAt: now })
            .where(eq(financingInvoiceRequests.id, row.id));
          await ctx.audit(tx, SYSTEM_ACTOR, 'financing.invoice.shared', invoiceAggregate(row.id), {
            field: 'status_updates',
            state,
          });
          await withDeadline(ctx.deadlineMs, 'invoice update', () =>
            lender.update({ partnerRef, state, at: now.toISOString() }),
          );
          sent += 1;
        });
      } catch (error) {
        ctx.failed('lender not sent a status update', request.id, error);
      }
    }
    return sent;
  }

  return {
    /** The lender's signed events (L7); the count of those that changed something. */
    async onLenderEvents(provider: string, events: readonly InvoiceLenderEvent[]): Promise<number> {
      let applied = 0;
      for (const event of events) if (await apply(provider, event)) applied += 1;
      return applied;
    },

    /** §6: run with Financing's sweep. */
    async sweep(): Promise<{ expired: number; ended: number; told: number; updates: number }> {
      const now = clock.now();
      // Offers past their time.
      const lapsed = await db
        .select({ id: financingInvoiceRequests.id })
        .from(financingInvoiceRequests)
        .where(
          and(
            eq(financingInvoiceRequests.status, 'approved'),
            lte(financingInvoiceRequests.offerExpiresAt, now),
          ),
        )
        .limit(BATCH);
      for (const { id } of lapsed) {
        await db.transaction(async (tx) => {
          const row = await ctx.lockRequest(tx, id);
          if (row.status === 'approved' && row.offerExpiresAt! <= now) {
            await ctx.move(tx, SYSTEM_ACTOR, row, 'expired', {});
          }
        });
      }
      // Consents ended or revoked whose lender has not been told: their undisbursed requests end.
      const ending = await db
        .select()
        .from(financingConsents)
        .where(
          and(
            isNull(financingConsents.lenderNotifiedAt),
            or(isNotNull(financingConsents.revokedAt), lte(financingConsents.expiresAt, now)),
          ),
        )
        .orderBy(asc(financingConsents.expiresAt))
        .limit(BATCH);
      let ended = 0;
      let told = 0;
      for (const consent of ending) {
        if (consentState(consent, now) === 'standing') continue;
        const withdrawn = await db.transaction((tx) =>
          withdrawUndisbursed(ctx, tx, SYSTEM_ACTOR, consent.id),
        );
        ended += withdrawn.length;
        if ((await tellConsentEnded(ctx, consent.id)).lenderNotifiedAt) told += 1;
      }
      // Acceptances the lender has not heard of.
      const unsent = await db
        .select()
        .from(financingInvoiceRequests)
        .where(
          and(
            eq(financingInvoiceRequests.status, 'accepted'),
            isNull(financingInvoiceRequests.acceptanceSentAt),
            isNotNull(financingInvoiceRequests.partnerRef),
          ),
        )
        .limit(BATCH);
      for (const row of unsent) {
        if ((await tellAccepted(ctx, row)).acceptanceSentAt) told += 1;
      }
      return { expired: lapsed.length, ended, told, updates: await sendUpdates(now) };
    },

    /** Finance's read of a business (§6). */
    async forStaff(orgId: string) {
      const [requests, consents] = await Promise.all([
        db
          .select()
          .from(financingInvoiceRequests)
          .where(eq(financingInvoiceRequests.orgId, orgId))
          .orderBy(asc(financingInvoiceRequests.createdAt))
          .limit(500),
        db
          .select()
          .from(financingConsents)
          .where(eq(financingConsents.orgId, orgId))
          .orderBy(asc(financingConsents.givenAt))
          .limit(500),
      ]);
      return { requests, consents, now: clock.now() };
    },

    /**
     * FG-11: Finance's read across businesses, newest first, a page at a time (`before` an id:
     * ids are time-ordered), optionally of one state or subject kind; each with its consent.
     */
    async acrossForStaff(filter: StaffFilter) {
      const requests = await db
        .select()
        .from(financingInvoiceRequests)
        .where(
          and(
            filter.status ? eq(financingInvoiceRequests.status, filter.status) : undefined,
            filter.kind ? eq(financingInvoiceRequests.subjectKind, filter.kind) : undefined,
            filter.before ? lt(financingInvoiceRequests.id, filter.before) : undefined,
          ),
        )
        .orderBy(desc(financingInvoiceRequests.id))
        .limit(filter.limit + 1);
      const page = requests.slice(0, filter.limit);
      const consents = page.length
        ? await db
            .select()
            .from(financingConsents)
            .where(
              inArray(
                financingConsents.id,
                page.map((r) => r.consentId),
              ),
            )
        : [];
      return {
        requests: page,
        consents,
        next: requests.length > filter.limit ? page.at(-1)!.id : null,
        now: clock.now(),
      };
    },

    /** FG-11: one request with its consent, for Finance; absent when there is none. */
    async oneForStaff(requestId: string) {
      const [request] = await db
        .select()
        .from(financingInvoiceRequests)
        .where(eq(financingInvoiceRequests.id, requestId));
      if (!request) throw new AppError('NOT_FOUND', 404, 'No such request.');
      const [consent] = await db
        .select()
        .from(financingConsents)
        .where(eq(financingConsents.id, request.consentId));
      return { request, consent: consent!, now: clock.now() };
    },
  };
}

/** FG-11: what Finance's list across businesses filters on. */
export interface StaffFilter {
  status?: InvoiceRequest['status'] | undefined;
  kind?: InvoiceRequest['subjectKind'] | undefined;
  /** The page after this request id. */
  before?: string | undefined;
  limit: number;
}

export type InvoiceServicing = ReturnType<typeof createInvoiceServicing>;
