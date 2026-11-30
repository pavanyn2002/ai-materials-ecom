// Milestone discounting (docs/design/milestone-discounting.md; TP-09): a contractor's owner offers
// a completed, funded milestone awaiting the customer's approval to the same lender as invoice
// discounting. The consent commits first (MD4); only the consented fields go (MD5); the lender's
// KFS is checked and shown before an owner may accept it (MD6); one book with the lender (MD7).
// The machine, the lender's events and the sweep are invoice discounting's, by request.
import { AppError, newId } from '@platform/kernel';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import type {
  InvoiceActor,
  InvoiceDiscounting,
  InvoiceDiscountingDeps,
  InvoiceRequestView,
} from './invoice-discounting';
import { consentEndsAt, OPEN_INVOICE_STATUSES } from './invoice-rules';
import { financingConsents, financingInvoiceRequests } from './invoice-schema';
import {
  businessScope,
  INVOICE_DISCOUNTING_CONSENT_DAYS,
  MILESTONE_DISCOUNTING_ENABLED,
  milestoneLimits,
} from './invoice-settings';
import {
  assertMilestoneEligible,
  MILESTONE_CONSENT_FIELDS,
  MILESTONE_CONSENT_VERSION,
  MILESTONE_PROBLEMS,
  MILESTONE_PURPOSE,
  milestoneLabel,
  milestoneProblems,
  type MilestoneProblem,
} from './milestone-rules';

const unavailable = () =>
  new AppError(
    'FINANCING_UNAVAILABLE',
    503,
    'The lender cannot be reached; your consent is kept, try again shortly.',
  );

export function createMilestoneDiscounting(
  deps: InvoiceDiscountingDeps,
  invoice: InvoiceDiscounting,
) {
  const { db, clock } = invoice.ctx;
  const { audit } = invoice.ctx;

  const enabled = (orgId: string, at = clock.now()) =>
    deps.settings.at(MILESTONE_DISCOUNTING_ENABLED, at, businessScope(orgId));

  const port = () => {
    if (!deps.milestones) throw unavailable();
    return deps.milestones;
  };

  /** The business's milestone requests, newest first. */
  const requestsOf = (orgId: string) =>
    db
      .select()
      .from(financingInvoiceRequests)
      .where(
        and(
          eq(financingInvoiceRequests.orgId, orgId),
          eq(financingInvoiceRequests.subjectKind, 'milestone'),
        ),
      )
      .orderBy(desc(financingInvoiceRequests.createdAt))
      .limit(100);

  return {
    enabled,

    /** Pro's page: whether it is offered, the consent's life, the milestones and the requests. */
    async overview(orgId: string) {
      const now = clock.now();
      const limits = milestoneLimits(deps.settings, orgId, now);
      const [candidates, requests, book] = await Promise.all([
        deps.milestones ? deps.milestones.candidates(orgId) : Promise.resolve([]),
        requestsOf(orgId),
        invoice.openBook(db, orgId, '', 'milestone'),
      ]);
      const open = new Set(
        requests.filter((q) => OPEN_INVOICE_STATUSES.includes(q.status)).map((q) => q.milestoneId),
      );
      return {
        offered: enabled(orgId, now) && deps.lender !== undefined && deps.milestones !== undefined,
        lender: deps.lender?.displayName ?? null,
        limits,
        consentDays: deps.settings.at(INVOICE_DISCOUNTING_CONSENT_DAYS, now, businessScope(orgId)),
        milestones: candidates.map((m) => ({
          milestone: m,
          problems: milestoneProblems(
            m,
            limits,
            { ...book, orderOpen: open.has(m.milestoneId) },
            now,
          ) as MilestoneProblem[],
        })),
        requests: await invoice.viewsOf(requests),
      };
    },

    /** MD3, MD4: consent and request commit, then the lender is asked. */
    async request(
      actor: InvoiceActor & { id: string },
      orgId: string,
      input: { milestoneId: string; consent: { accepted: true; version: string } },
    ): Promise<InvoiceRequestView> {
      const now = clock.now();
      if (!enabled(orgId, now)) {
        throw new AppError(
          'FINANCING_OFF',
          409,
          'Milestone discounting is not switched on for this business.',
        );
      }
      const lender = deps.lender;
      if (!lender) throw unavailable();
      if (input.consent.version !== MILESTONE_CONSENT_VERSION) {
        throw new AppError('CONSENT_REQUIRED', 422, 'Consent to the current text is needed.', {
          version: MILESTONE_CONSENT_VERSION,
        });
      }
      const milestone = await port().milestone(orgId, input.milestoneId);
      if (!milestone) throw new AppError('NOT_FOUND', 404, 'No such milestone.');

      // The same ask the lender never received is sent again (idempotent on the request id).
      const [open] = await db
        .select()
        .from(financingInvoiceRequests)
        .where(
          and(
            eq(financingInvoiceRequests.orgId, orgId),
            eq(financingInvoiceRequests.milestoneId, input.milestoneId),
            inArray(financingInvoiceRequests.status, [...OPEN_INVOICE_STATUSES]),
          ),
        );
      if (open) {
        const view = await invoice.viewOf(open);
        if (open.status === 'submitted' && !open.partnerRef && view.consentState === 'standing') {
          // Still eligible now: only this request's own place in the book is excused.
          const [stale] = milestoneProblems(
            milestone,
            milestoneLimits(deps.settings, orgId, now),
            { count: 0, totalPaise: 0n, orderOpen: false },
            now,
          );
          if (stale) {
            const [status, message] = MILESTONE_PROBLEMS[stale];
            throw new AppError(stale, status, message);
          }
          return invoice.viewOf(await invoice.send(open, actor.id));
        }
        throw new AppError('FINANCING_OPEN', 409, 'This milestone already has a request open.');
      }

      const created = await db.transaction(async (tx) => {
        // MD7: the business's requests of every kind are counted one at a time.
        await tx.execute(
          sql`select pg_advisory_xact_lock(hashtext(${`financing.invoice:${orgId}`}))`,
        );
        assertMilestoneEligible(
          milestone,
          milestoneLimits(deps.settings, orgId, now),
          await invoice.openBook(tx, orgId, input.milestoneId, 'milestone'),
          now,
        );
        const consentId = newId('fcn');
        const days = deps.settings.at(INVOICE_DISCOUNTING_CONSENT_DAYS, now, businessScope(orgId));
        await tx.insert(financingConsents).values({
          id: consentId,
          orgId,
          givenBy: actor.id,
          purpose: MILESTONE_PURPOSE,
          provider: lender.name,
          subjectKind: 'milestone',
          subjectId: input.milestoneId,
          fields: [...MILESTONE_CONSENT_FIELDS],
          consentVersion: MILESTONE_CONSENT_VERSION,
          givenAt: now,
          expiresAt: consentEndsAt(now, days),
          version: 1,
          createdAt: now,
          updatedAt: now,
        });
        await audit(
          tx,
          actor,
          'financing.consent.given',
          { type: 'financing_consent', id: consentId },
          {
            orgId,
            purpose: MILESTONE_PURPOSE,
            provider: lender.name,
            subject: { kind: 'milestone', id: input.milestoneId },
            fields: [...MILESTONE_CONSENT_FIELDS],
            version: MILESTONE_CONSENT_VERSION,
            days,
          },
        );
        const id = newId('fir');
        const [row] = await tx
          .insert(financingInvoiceRequests)
          .values({
            id,
            orgId,
            subjectKind: 'milestone',
            milestoneId: input.milestoneId,
            consentId,
            provider: lender.name,
            status: 'submitted',
            // MD5: the milestone's label, amount, completion and release, frozen at the request.
            invoiceNumber: milestoneLabel(milestone),
            invoicePaise: milestone.amountPaise,
            invoicedAt: milestone.completedAt ?? now,
            expectedReleaseAt: milestone.releaseAt!,
            requestedBy: actor.id,
            version: 1,
            createdAt: now,
            updatedAt: now,
          })
          .returning();
        await audit(
          tx,
          actor,
          'financing.invoice.submitted',
          { type: 'financing_invoice_request', id },
          {
            orgId,
            milestoneId: input.milestoneId,
            consentId,
            invoicePaise: milestone.amountPaise.toString(),
          },
        );
        return row!;
      });
      return invoice.viewOf(await invoice.send(created, actor.id));
    },

    detail: (actor: InvoiceActor, orgId: string, id: string) =>
      invoice.detail(actor, orgId, id, 'milestone'),
    accept: (actor: InvoiceActor & { id: string }, orgId: string, id: string, kfsVersion: string) =>
      invoice.accept(actor, orgId, id, kfsVersion, 'milestone'),
    withdraw: (actor: InvoiceActor, orgId: string, id: string) =>
      invoice.withdraw(actor, orgId, id, 'milestone'),

    /** MD4: a milestone consent of the business, revoked (TX-05's revocation, L3). */
    async revokeConsent(actor: InvoiceActor & { id: string }, orgId: string, consentId: string) {
      const [consent] = await db
        .select({ purpose: financingConsents.purpose })
        .from(financingConsents)
        .where(and(eq(financingConsents.id, consentId), eq(financingConsents.orgId, orgId)));
      if (consent?.purpose !== MILESTONE_PURPOSE) {
        throw new AppError('NOT_FOUND', 404, 'No such consent.');
      }
      return invoice.revokeConsent(actor, orgId, consentId);
    },
  };
}

export type MilestoneDiscounting = ReturnType<typeof createMilestoneDiscounting>;
