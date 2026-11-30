// Invoice discounting (docs/design/lender-financing.md, TX-05): a supplier's owner offers a
// delivered, invoiced order whose buyer's payment is held in escrow to the lender. The consent
// commits first (L1); only the consented fields go (L2); the lender's KFS is checked and shown
// before an owner may accept it (L4); the advance and its repayment move between the supplier's
// and the lender's own accounts (L6). The lender's events and the sweep are in
// invoice-servicing.ts.
import { writeAudit } from '@platform/db-kit';
import { AppError, newId, type Clock } from '@platform/kernel';
import type { Db, Tx } from '@platform/outbox';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import type { SettingsReader } from '../settings';
import { InvoiceKfs, type InvoiceDecision, type InvoiceFinancePartner } from './invoice-lender';
import {
  acceptanceProblem,
  assertEligible,
  consentEndsAt,
  consentState,
  coolingOffEndsAt,
  INVOICE_CONSENT_FIELDS,
  INVOICE_CONSENT_VERSION,
  INVOICE_PURPOSE,
  INVOICE_REQUEST,
  kfsProblems,
  OPEN_INVOICE_STATUSES,
  receivableProblems,
  RECEIVABLE_PROBLEMS,
  safeContinueUrl,
  UNDISBURSED,
  type InvoiceRequestStatus,
  type OpenBook,
  type Receivable,
  type ReceivableProblem,
} from './invoice-rules';
import {
  financingConsents,
  financingInvoiceRequests,
  type FinancingConsent,
  type InvoiceRequest,
} from './invoice-schema';
import {
  businessScope,
  discountLimits,
  INVOICE_DISCOUNTING_CONSENT_DAYS,
  INVOICE_DISCOUNTING_ENABLED,
  INVOICE_DISCOUNTING_MIN_COOLING_OFF,
} from './invoice-settings';
import { LenderUnavailableError, LENDER_DEADLINE_MS, withDeadline } from './lending';
import type { MilestoneReceivable } from './milestone-rules';

export interface InvoiceActor {
  type: 'user' | 'staff' | 'system';
  id?: string | undefined;
  requestId?: string | undefined;
}
export const SYSTEM_ACTOR: InvoiceActor = { type: 'system' };

/** What a request offers: a seller order's invoice, or (TP-09) a contractor's milestone. */
export type SubjectKind = 'order' | 'milestone';

/** What discounting reads of other modules (§3), wired in app.ts: Financing imports none. */
export interface InvoiceReceivablesPort {
  /** The business's own seller order as discounting reads it; null for any other order. */
  receivable(orgId: string, orderId: string): Promise<Receivable | null>;
  /** Its delivered orders that might be offered, newest first, at most 50. */
  candidates(orgId: string): Promise<Receivable[]>;
  /** Orders' statuses now, by id (for the status updates, §4). */
  statuses(orderIds: readonly string[]): Promise<Map<string, string>>;
  /** Whole months since Network verified the business; 0 when it is not verified. */
  tenureMonths(orgId: string, now: Date): Promise<number>;
}

/** What milestone discounting reads of Projects (milestone-discounting.md §3), wired in app.ts. */
export interface MilestoneReceivablesPort {
  /** The business's own milestone, as the contracted vendor of its project; null otherwise. */
  milestone(orgId: string, milestoneId: string): Promise<MilestoneReceivable | null>;
  /** Its milestones completed and awaiting approval, newest first, at most 50. */
  candidates(orgId: string): Promise<MilestoneReceivable[]>;
  /** Milestones' statuses now, by id (for the status updates). */
  statuses(milestoneIds: readonly string[]): Promise<Map<string, string>>;
}

export interface InvoiceDiscountingDeps {
  db: Db;
  clock: Clock;
  settings: SettingsReader;
  /** The lender; unset means discounting is not offered (503). */
  lender: InvoiceFinancePartner | undefined;
  receivables: InvoiceReceivablesPort;
  /** TP-09: a contractor's project milestones, as milestone discounting reads them. */
  milestones?: MilestoneReceivablesPort | undefined;
  /** The owner's verified phone, read at the call and never stored (§8). */
  phoneOf: (userId: string) => Promise<string | null>;
  lenderDeadlineMs?: number | undefined;
  /** A lender call that failed and waits for the sweep: logged, never with personal data. */
  onError?: ((message: string, fields: Record<string, unknown>) => void) | undefined;
}

/** What every part shares: the dependencies, the audit, the row locks and the decision. */
export function invoiceContext(deps: InvoiceDiscountingDeps) {
  const { db, clock } = deps;
  const deadlineMs = deps.lenderDeadlineMs ?? LENDER_DEADLINE_MS;

  const audit = (
    tx: Tx,
    actor: InvoiceActor,
    action: string,
    aggregate: { type: string; id: string },
    after: Record<string, unknown>,
  ) =>
    writeAudit(
      tx,
      {
        actor: { type: actor.type, ...(actor.id ? { id: actor.id } : {}) },
        action,
        aggregate,
        after,
        ...(actor.requestId ? { requestId: actor.requestId } : {}),
      },
      clock,
    );

  async function lockRequest(tx: Tx, id: string): Promise<InvoiceRequest> {
    const [row] = await tx
      .select()
      .from(financingInvoiceRequests)
      .where(eq(financingInvoiceRequests.id, id))
      .for('update');
    if (!row) throw new AppError('NOT_FOUND', 404, 'No such request.');
    return row;
  }

  async function move(
    tx: Tx,
    actor: InvoiceActor,
    row: InvoiceRequest,
    to: InvoiceRequestStatus,
    set: Partial<typeof financingInvoiceRequests.$inferInsert>,
    after: Record<string, unknown> = {},
  ): Promise<InvoiceRequest> {
    INVOICE_REQUEST.assert(row.status, to);
    const [updated] = await tx
      .update(financingInvoiceRequests)
      .set({ ...set, status: to, version: row.version + 1, updatedAt: clock.now() })
      .where(eq(financingInvoiceRequests.id, row.id))
      .returning();
    await audit(tx, actor, `financing.invoice.${to}`, invoiceAggregate(row.id), {
      from: row.status,
      ...after,
    });
    return updated!;
  }

  /**
   * The lender's decision on a submitted request (L4): an approval whose KFS is not complete and
   * within the checks is never shown, it ends declined with the platform's reason.
   */
  async function decide(
    tx: Tx,
    actor: InvoiceActor,
    row: InvoiceRequest,
    decision: InvoiceDecision,
  ): Promise<InvoiceRequest> {
    if (decision.status === 'pending') return row;
    if (decision.status === 'declined') {
      return move(tx, actor, row, 'declined', { declineReason: decision.reason });
    }
    const parsed = InvoiceKfs.safeParse(decision.kfs);
    const now = clock.now();
    const problems = parsed.success
      ? kfsProblems(
          parsed.data,
          row.invoicePaise,
          now,
          deps.settings.at(INVOICE_DISCOUNTING_MIN_COOLING_OFF, now),
        )
      : ['the terms are incomplete'];
    const offerEnds = new Date(decision.offerExpiresAt);
    if (offerEnds.getTime() <= now.getTime()) problems.push('the offer has already ended');
    if (problems.length > 0) {
      return move(
        tx,
        actor,
        row,
        'declined',
        { declineReason: `The lender's terms could not be shown: ${problems.join('; ')}.` },
        { problems },
      );
    }
    return move(tx, actor, row, 'approved', { kfs: parsed.data!, offerExpiresAt: offerEnds });
  }

  const failed = (message: string, requestId: string, error: unknown) =>
    deps.onError?.(message, {
      requestId,
      error: error instanceof Error ? error.message : String(error),
    });

  return { deps, db, clock, deadlineMs, audit, lockRequest, move, decide, failed };
}
export type InvoiceContext = ReturnType<typeof invoiceContext>;

export const invoiceAggregate = (id: string) => ({ type: 'financing_invoice_request', id });
const consentAggregate = (id: string) => ({ type: 'financing_consent', id });

const unavailable = () =>
  new AppError(
    'FINANCING_UNAVAILABLE',
    503,
    'The lender cannot be reached; your consent is kept, try again shortly.',
  );

/** The request as its owners see it; the KFS only in `detail` (L4). */
export interface InvoiceRequestView {
  request: InvoiceRequest;
  consent: FinancingConsent;
  consentState: 'standing' | 'revoked' | 'ended';
  coolingOffEndsAt: Date | null;
}

export function createInvoiceDiscounting(deps: InvoiceDiscountingDeps) {
  const ctx = invoiceContext(deps);
  const { db, clock, audit, lockRequest, move, decide } = ctx;
  const lenderName = () => deps.lender?.displayName ?? null;

  const enabled = (orgId: string, at = clock.now()) =>
    deps.settings.at(INVOICE_DISCOUNTING_ENABLED, at, businessScope(orgId));

  async function viewOf(request: InvoiceRequest): Promise<InvoiceRequestView> {
    return (await viewsOf([request]))[0]!;
  }

  /** Requests with their consents, read in one query. */
  async function viewsOf(requests: readonly InvoiceRequest[]): Promise<InvoiceRequestView[]> {
    if (requests.length === 0) return [];
    const consents = await db
      .select()
      .from(financingConsents)
      .where(inArray(financingConsents.id, [...new Set(requests.map((r) => r.consentId))]));
    const byId = new Map(consents.map((c) => [c.id, c]));
    const now = clock.now();
    return requests.map((request) => {
      const consent = byId.get(request.consentId)!;
      return {
        request,
        consent,
        consentState: consentState(consent, now),
        coolingOffEndsAt:
          request.disbursedAt && request.kfs
            ? coolingOffEndsAt(request.disbursedAt, request.kfs.coolingOffDays)
            : null,
      };
    });
  }

  /**
   * The business's own request of this kind, else 404 (L8; TP-09 U7: each product's routes see
   * only their own kind).
   */
  async function ownRequest(
    orgId: string,
    id: string,
    kind: SubjectKind = 'order',
  ): Promise<InvoiceRequest> {
    const [row] = await db
      .select()
      .from(financingInvoiceRequests)
      .where(
        and(
          eq(financingInvoiceRequests.id, id),
          eq(financingInvoiceRequests.orgId, orgId),
          eq(financingInvoiceRequests.subjectKind, kind),
        ),
      );
    if (!row) throw new AppError('NOT_FOUND', 404, 'No such request.');
    return row;
  }

  /**
   * The business's open requests (E8, E9), read under its lock in a request's transaction; every
   * kind counts (TP-09 MD7: one book with the lender), and `orderOpen` names this subject's own.
   */
  async function openBook(
    tx: Tx | Db,
    orgId: string,
    subjectId: string,
    kind: SubjectKind = 'order',
  ): Promise<OpenBook> {
    const open = await tx
      .select({
        orderId: financingInvoiceRequests.orderId,
        milestoneId: financingInvoiceRequests.milestoneId,
        invoicePaise: financingInvoiceRequests.invoicePaise,
      })
      .from(financingInvoiceRequests)
      .where(
        and(
          eq(financingInvoiceRequests.orgId, orgId),
          inArray(financingInvoiceRequests.status, [...OPEN_INVOICE_STATUSES]),
        ),
      );
    return {
      count: open.length,
      totalPaise: open.reduce((sum, r) => sum + r.invoicePaise, 0n),
      orderOpen: open.some((r) =>
        kind === 'order' ? r.orderId === subjectId : r.milestoneId === subjectId,
      ),
    };
  }

  /** An approval past its offer ends `expired` (§3), here and by the sweep. */
  async function expireIfDue(id: string): Promise<void> {
    await db.transaction(async (tx) => {
      const row = await lockRequest(tx, id);
      if (row.status === 'approved' && row.offerExpiresAt! <= clock.now()) {
        await move(tx, SYSTEM_ACTOR, row, 'expired', {});
      }
    });
  }

  /**
   * L1, L2: the lender receives the consented fields only, after the consent committed. The phone
   * is that of the owner who consented (who made the request), whoever sends it again (review).
   */
  async function send(row: InvoiceRequest, ownerId: string): Promise<InvoiceRequest> {
    const lender = deps.lender;
    if (!lender) throw unavailable();
    const now = clock.now();
    const [phone, tenureMonths] = await Promise.all([
      deps.phoneOf(row.requestedBy),
      deps.receivables.tenureMonths(row.orgId, now),
    ]);
    let answer: Awaited<ReturnType<InvoiceFinancePartner['offer']>>;
    try {
      answer = await withDeadline(ctx.deadlineMs, 'invoice offer', () =>
        lender.offer({
          requestId: row.id,
          business: { ref: row.orgId, phone, tenureMonths },
          // TP-09: a milestone says so; an invoice's offer is as TX-05 sent it.
          ...(row.subjectKind === 'milestone' ? { subject: 'milestone' as const } : {}),
          invoice: {
            ref: (row.orderId ?? row.milestoneId)!,
            number: row.invoiceNumber,
            invoicedOn: row.invoicedAt.toISOString().slice(0, 10),
            amountPaise: row.invoicePaise,
            releaseOn: row.expectedReleaseAt.toISOString().slice(0, 10),
          },
        }),
      );
    } catch (error) {
      if (error instanceof LenderUnavailableError) throw unavailable();
      throw error;
    }
    const settled = await db.transaction(async (tx) => {
      const locked = await lockRequest(tx, row.id);
      let current = locked;
      if (!locked.partnerRef) {
        const [updated] = await tx
          .update(financingInvoiceRequests)
          .set({
            partnerRef: answer.partnerRef,
            continueUrl: safeContinueUrl(answer.continueUrl),
            sharedState: 'held',
            sharedAt: clock.now(),
            updatedAt: clock.now(),
          })
          .where(eq(financingInvoiceRequests.id, row.id))
          .returning();
        current = updated!;
        await audit(
          tx,
          { type: 'user', id: ownerId },
          'financing.invoice.sent',
          invoiceAggregate(row.id),
          {
            provider: row.provider,
            fields: [...INVOICE_CONSENT_FIELDS],
          },
        );
        if (locked.status !== 'submitted') {
          // Withdrawn or revoked while the lender was being asked (review): it has the request
          // now, so a consent already marked told is told again.
          await tx
            .update(financingConsents)
            .set({ lenderNotifiedAt: null })
            .where(eq(financingConsents.id, locked.consentId));
          return { row: current, endedMeanwhile: true };
        }
      }
      if (current.status !== 'submitted') return { row: current, endedMeanwhile: false };
      return {
        row: await decide(tx, SYSTEM_ACTOR, current, answer.decision),
        endedMeanwhile: false,
      };
    });
    if (settled.endedMeanwhile) {
      await tellWithdrawn(ctx, settled.row);
      await tellConsentEnded(ctx, settled.row.consentId);
    }
    return settled.row;
  }

  return {
    ctx,
    enabled,
    // Shared with milestone discounting (TP-09): the lender's ask, the views and the book.
    send,
    viewOf,
    viewsOf,
    openBook,
    ownRequest,

    /** Seller Hub's page: whether it is offered, the consent, the invoices and the requests. */
    async overview(orgId: string) {
      const now = clock.now();
      const limits = discountLimits(deps.settings, orgId, now);
      const [candidates, requests, consentDays] = await Promise.all([
        deps.receivables.candidates(orgId),
        db
          .select()
          .from(financingInvoiceRequests)
          .where(
            and(
              eq(financingInvoiceRequests.orgId, orgId),
              eq(financingInvoiceRequests.subjectKind, 'order'),
            ),
          )
          .orderBy(desc(financingInvoiceRequests.createdAt))
          .limit(100),
        deps.settings.at(INVOICE_DISCOUNTING_CONSENT_DAYS, now, businessScope(orgId)),
      ]);
      const book = await openBook(db, orgId, '');
      return {
        offered: enabled(orgId, now) && deps.lender !== undefined,
        lender: lenderName(),
        limits,
        consentDays,
        invoices: candidates.map((r) => ({
          receivable: r,
          problems: receivableProblems(
            r,
            limits,
            {
              ...book,
              orderOpen: requests.some(
                (q) => q.orderId === r.orderId && OPEN_INVOICE_STATUSES.includes(q.status),
              ),
            },
            now,
          ) as ReceivableProblem[],
        })),
        requests: await viewsOf(requests),
      };
    },

    /** L1, E1 to E9: consent and request commit, then the lender is asked. */
    async request(
      actor: InvoiceActor & { id: string },
      orgId: string,
      input: { orderId: string; consent: { accepted: true; version: string } },
    ): Promise<InvoiceRequestView> {
      const now = clock.now();
      if (!enabled(orgId, now)) {
        throw new AppError(
          'FINANCING_OFF',
          409,
          'Invoice discounting is not switched on for this business.',
        );
      }
      const lender = deps.lender;
      if (!lender) throw unavailable();
      if (input.consent.version !== INVOICE_CONSENT_VERSION) {
        throw new AppError('CONSENT_REQUIRED', 422, 'Consent to the current text is needed.', {
          version: INVOICE_CONSENT_VERSION,
        });
      }
      const receivable = await deps.receivables.receivable(orgId, input.orderId);
      if (!receivable) throw new AppError('NOT_FOUND', 404, 'No such order.');

      // The same ask the lender never received is sent again (idempotent on the request id).
      const [open] = await db
        .select()
        .from(financingInvoiceRequests)
        .where(
          and(
            eq(financingInvoiceRequests.orgId, orgId),
            eq(financingInvoiceRequests.orderId, input.orderId),
            inArray(financingInvoiceRequests.status, [...OPEN_INVOICE_STATUSES]),
          ),
        );
      if (open) {
        const consent = (await viewOf(open)).consentState;
        if (open.status === 'submitted' && !open.partnerRef && consent === 'standing') {
          // Still eligible now (review): only this request's own place in the book is excused.
          const [stale] = receivableProblems(
            receivable,
            discountLimits(deps.settings, orgId, now),
            { count: 0, totalPaise: 0n, orderOpen: false },
            now,
          );
          if (stale) {
            const [status, message] = RECEIVABLE_PROBLEMS[stale];
            throw new AppError(stale, status, message);
          }
          return viewOf(await send(open, actor.id));
        }
        throw new AppError('FINANCING_OPEN', 409, 'This invoice already has a request open.');
      }

      const created = await db.transaction(async (tx) => {
        // E9: the business's requests are counted one at a time.
        await tx.execute(
          sql`select pg_advisory_xact_lock(hashtext(${`financing.invoice:${orgId}`}))`,
        );
        assertEligible(
          receivable,
          discountLimits(deps.settings, orgId, now),
          await openBook(tx, orgId, input.orderId),
          now,
        );
        const consentId = newId('fcn');
        const days = deps.settings.at(INVOICE_DISCOUNTING_CONSENT_DAYS, now, businessScope(orgId));
        await tx.insert(financingConsents).values({
          id: consentId,
          orgId,
          givenBy: actor.id,
          purpose: INVOICE_PURPOSE,
          provider: lender.name,
          subjectKind: 'order',
          subjectId: input.orderId,
          fields: [...INVOICE_CONSENT_FIELDS],
          consentVersion: INVOICE_CONSENT_VERSION,
          givenAt: now,
          expiresAt: consentEndsAt(now, days),
          version: 1,
          createdAt: now,
          updatedAt: now,
        });
        await audit(tx, actor, 'financing.consent.given', consentAggregate(consentId), {
          orgId,
          purpose: INVOICE_PURPOSE,
          provider: lender.name,
          subject: { kind: 'order', id: input.orderId },
          fields: [...INVOICE_CONSENT_FIELDS],
          version: INVOICE_CONSENT_VERSION,
          days,
        });
        const id = newId('fir');
        const [row] = await tx
          .insert(financingInvoiceRequests)
          .values({
            id,
            orgId,
            orderId: input.orderId,
            consentId,
            provider: lender.name,
            status: 'submitted',
            invoiceNumber: receivable.invoiceNumber!,
            invoicePaise: receivable.amountPaise,
            invoicedAt: receivable.invoicedAt ?? now,
            expectedReleaseAt: receivable.releaseAt!,
            requestedBy: actor.id,
            version: 1,
            createdAt: now,
            updatedAt: now,
          })
          .returning();
        await audit(tx, actor, 'financing.invoice.submitted', invoiceAggregate(id), {
          orgId,
          orderId: input.orderId,
          consentId,
          invoicePaise: receivable.amountPaise.toString(),
        });
        return row!;
      });
      return viewOf(await send(created, actor.id));
    },

    /** One request; reading an approved one shows its KFS, recorded once (L4). */
    async detail(
      actor: InvoiceActor,
      orgId: string,
      id: string,
      kind: SubjectKind = 'order',
    ): Promise<InvoiceRequestView> {
      await expireIfDue((await ownRequest(orgId, id, kind)).id);
      const row = await db.transaction(async (tx) => {
        const locked = await lockRequest(tx, id);
        if (locked.status !== 'approved' || locked.kfsShownAt) return locked;
        const [shown] = await tx
          .update(financingInvoiceRequests)
          .set({ kfsShownAt: clock.now() })
          .where(eq(financingInvoiceRequests.id, id))
          .returning();
        await audit(tx, actor, 'financing.invoice.kfs_shown', invoiceAggregate(id), {
          kfsVersion: locked.kfs!.version,
        });
        return shown!;
      });
      return viewOf(row);
    },

    /** L4: the KFS shown, its version named, before the offer ends; the lender is told after. */
    async accept(
      actor: InvoiceActor & { id: string },
      orgId: string,
      id: string,
      kfsVersion: string,
      kind: SubjectKind = 'order',
    ): Promise<InvoiceRequestView> {
      await expireIfDue((await ownRequest(orgId, id, kind)).id);
      const accepted = await db.transaction(async (tx) => {
        const row = await lockRequest(tx, id);
        const problem = acceptanceProblem(row, kfsVersion, clock.now());
        if (problem) throw problem;
        const [consent] = await tx
          .select()
          .from(financingConsents)
          .where(eq(financingConsents.id, row.consentId));
        if (consentState(consent!, clock.now()) !== 'standing') {
          throw new AppError(
            'CONSENT_ENDED',
            409,
            'The consent to share has ended or was revoked.',
          );
        }
        return move(
          tx,
          actor,
          row,
          'accepted',
          {
            kfsAcceptedAt: clock.now(),
            kfsVersion,
            acceptedBy: actor.id,
          },
          { kfsVersion },
        );
      });
      return viewOf(await tellAccepted(ctx, accepted));
    },

    /** Before the lender paid only (§3); the lender is told. */
    async withdraw(
      actor: InvoiceActor,
      orgId: string,
      id: string,
      kind: SubjectKind = 'order',
    ): Promise<InvoiceRequestView> {
      await ownRequest(orgId, id, kind);
      const withdrawn = await db.transaction(async (tx) =>
        move(tx, actor, await lockRequest(tx, id), 'withdrawn', {}),
      );
      await tellWithdrawn(ctx, withdrawn);
      return viewOf(withdrawn);
    },

    /** L3: one way and idempotent; ends what is not yet paid and stops every update. */
    async revokeConsent(actor: InvoiceActor & { id: string }, orgId: string, consentId: string) {
      const ended = await db.transaction(async (tx) => {
        const [consent] = await tx
          .select()
          .from(financingConsents)
          .where(and(eq(financingConsents.id, consentId), eq(financingConsents.orgId, orgId)))
          .for('update');
        if (!consent) throw new AppError('NOT_FOUND', 404, 'No such consent.');
        if (consent.revokedAt) return { consent, withdrawn: [] as InvoiceRequest[] };
        const now = clock.now();
        const [revoked] = await tx
          .update(financingConsents)
          .set({
            revokedAt: now,
            revokedBy: actor.id,
            version: consent.version + 1,
            updatedAt: now,
          })
          .where(eq(financingConsents.id, consentId))
          .returning();
        await audit(tx, actor, 'financing.consent.revoked', consentAggregate(consentId), {});
        const withdrawn = await withdrawUndisbursed(ctx, tx, actor, consentId);
        return { consent: revoked!, withdrawn };
      });
      for (const row of ended.withdrawn) await tellWithdrawn(ctx, row);
      const consent = await tellConsentEnded(ctx, ended.consent.id);
      return { consent, state: consentState(consent, clock.now()) };
    },
  };
}

/** L3: the consent's undisbursed requests end with it (in the caller's transaction). */
export async function withdrawUndisbursed(
  ctx: InvoiceContext,
  tx: Tx,
  actor: InvoiceActor,
  consentId: string,
): Promise<InvoiceRequest[]> {
  const rows = await tx
    .select()
    .from(financingInvoiceRequests)
    .where(
      and(
        eq(financingInvoiceRequests.consentId, consentId),
        inArray(financingInvoiceRequests.status, [...UNDISBURSED]),
      ),
    )
    .for('update');
  const out: InvoiceRequest[] = [];
  for (const row of rows) {
    out.push(await ctx.move(tx, actor, row, 'withdrawn', {}, { reason: 'consent_ended' }));
  }
  return out;
}

/** The lender hears of an acceptance; a failure is told again by the sweep. */
export async function tellAccepted(
  ctx: InvoiceContext,
  row: InvoiceRequest,
): Promise<InvoiceRequest> {
  const lender = ctx.deps.lender;
  if (!lender || !row.partnerRef || row.acceptanceSentAt || row.status !== 'accepted') return row;
  const partnerRef = row.partnerRef;
  try {
    await withDeadline(ctx.deadlineMs, 'invoice acceptance', () =>
      lender.accepted({ partnerRef, kfsVersion: row.kfsVersion! }),
    );
  } catch (error) {
    ctx.failed('lender not told of an acceptance', row.id, error);
    return row;
  }
  const [sent] = await ctx.db
    .update(financingInvoiceRequests)
    .set({ acceptanceSentAt: ctx.clock.now() })
    .where(eq(financingInvoiceRequests.id, row.id))
    .returning();
  return sent!;
}

/** The lender hears of a withdrawal; best effort (a later event on it is ignored by state). */
export async function tellWithdrawn(ctx: InvoiceContext, row: InvoiceRequest): Promise<void> {
  const lender = ctx.deps.lender;
  if (!lender || !row.partnerRef) return;
  const partnerRef = row.partnerRef;
  try {
    await withDeadline(ctx.deadlineMs, 'invoice withdrawal', () => lender.withdraw(partnerRef));
  } catch (error) {
    ctx.failed('lender not told of a withdrawal', row.id, error);
  }
}

/**
 * L3: the lender hears that a consent ended or was revoked, for each request it has under it; the
 * consent is marked told only when every call went (the sweep tries again otherwise).
 */
export async function tellConsentEnded(
  ctx: InvoiceContext,
  consentId: string,
): Promise<FinancingConsent> {
  const [consent] = await ctx.db
    .select()
    .from(financingConsents)
    .where(eq(financingConsents.id, consentId));
  if (!consent || consent.lenderNotifiedAt) return consent!;
  if (consentState(consent, ctx.clock.now()) === 'standing') return consent;
  const refs = await ctx.db
    .select({ id: financingInvoiceRequests.id, partnerRef: financingInvoiceRequests.partnerRef })
    .from(financingInvoiceRequests)
    .where(eq(financingInvoiceRequests.consentId, consentId));
  const lender = ctx.deps.lender;
  for (const { id, partnerRef } of refs) {
    if (!partnerRef) continue;
    if (!lender) return consent;
    try {
      await withDeadline(ctx.deadlineMs, 'consent notice', () => lender.consentEnded(partnerRef));
    } catch (error) {
      ctx.failed('lender not told a consent ended', id, error);
      return consent;
    }
  }
  return ctx.db.transaction(async (tx) => {
    const [told] = await tx
      .update(financingConsents)
      .set({ lenderNotifiedAt: ctx.clock.now() })
      .where(eq(financingConsents.id, consentId))
      .returning();
    await ctx.audit(
      tx,
      SYSTEM_ACTOR,
      'financing.consent.lender_notified',
      consentAggregate(consentId),
      {
        requests: refs.filter((r) => r.partnerRef).length,
      },
    );
    return told!;
  });
}

export type InvoiceDiscounting = ReturnType<typeof createInvoiceDiscounting>;
