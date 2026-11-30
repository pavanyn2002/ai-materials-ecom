// Financing's part in a person's data rights (docs/design/data-rights.md §6;
// working-capital-credit.md D-R3-08-10). Export: the applications they made to a lending partner
// (a project loan, a business's credit line or working capital): what they asked for, the consent
// they gave (its version and the fields it covered, never the values sent), when the lender last
// received the data, the consent's withdrawal, and the lender's decision and terms as accepted.
// Erasure: hold. An application is the proof of the consent given and withdrawn (DPDP Act
// s.6(10)) and holds no name, phone or address of theirs; it is kept a year after the consent
// ends (withdrawn, or the application closed). A consent still in force (an open application or
// line) has no end yet: it is held as its own class while it stands, and its until-date is a year
// after the latest it can stand as known now, the end of the line's term (D-R3-08-12). Blocks
// nothing: a line is the lender's to end.
//
// Invoice discounting (lender-financing.md §8, TX-05): the consents an owner gave a lender for a
// business's invoice and the requests they made or accepted are exported; they are held as the
// applications' consents are, a year after a consent was revoked or ended, and one still in force
// until a year after its day. Neither holds a name, phone or address.
import {
  HOLD_REASONS,
  holdFor,
  logsUntil,
  safeRows,
  type PersonalRecords,
} from '@platform/contracts/data-rights';
import type { Clock } from '@platform/kernel';
import type { Db } from '@platform/outbox';
import { asc, eq, or } from 'drizzle-orm';
import type { PersonalDataPart } from '../privacy';
import { OPEN } from './rules';
import { financingConsents, financingInvoiceRequests } from './invoice-schema';
import { financingApplications, type Application } from './schema';

/**
 * The latest a consent still in force can stand, as known at `now`: the end of its line's or
 * loan's term, counted from its acceptance, or from the offer's end (or now) while the lender's
 * terms wait to be accepted; never before now (a lender may run a line past its term).
 */
function termEnd(
  app: Pick<Application, 'kfsAcceptedAt' | 'offerExpiresAt' | 'tenureMonths'>,
  now: Date,
): Date {
  const start =
    app.kfsAcceptedAt ?? new Date(Math.max(app.offerExpiresAt?.getTime() ?? 0, now.getTime()));
  const end = new Date(start.getTime());
  end.setUTCMonth(end.getUTCMonth() + app.tenureMonths);
  return end.getTime() > now.getTime() ? end : now;
}

export function financingPersonalData(deps: { db: Db; clock: Clock }): PersonalDataPart {
  const { db } = deps;
  const theirs = (userId: string) => eq(financingApplications.customerId, userId);

  return {
    name: 'core-api.financing',

    async export(userId): Promise<PersonalRecords> {
      const applications = await db
        .select({
          id: financingApplications.id,
          product: financingApplications.product,
          subjectKind: financingApplications.subjectKind,
          subjectId: financingApplications.subjectId,
          amountPaise: financingApplications.amountPaise,
          tenureMonths: financingApplications.tenureMonths,
          provider: financingApplications.provider,
          status: financingApplications.status,
          consentVersion: financingApplications.consentVersion,
          consentedAt: financingApplications.consentedAt,
          consentFields: financingApplications.consentFields,
          sharedAt: financingApplications.sharedAt,
          consentWithdrawnAt: financingApplications.consentWithdrawnAt,
          sanctionedPaise: financingApplications.sanctionedPaise,
          kfs: financingApplications.kfs,
          kfsAcceptedAt: financingApplications.kfsAcceptedAt,
          declineReason: financingApplications.declineReason,
          createdAt: financingApplications.createdAt,
          updatedAt: financingApplications.updatedAt,
        })
        .from(financingApplications)
        .where(theirs(userId))
        .orderBy(asc(financingApplications.createdAt));
      const consents = await db
        .select({
          id: financingConsents.id,
          orgId: financingConsents.orgId,
          purpose: financingConsents.purpose,
          provider: financingConsents.provider,
          subjectKind: financingConsents.subjectKind,
          subjectId: financingConsents.subjectId,
          fields: financingConsents.fields,
          consentVersion: financingConsents.consentVersion,
          givenAt: financingConsents.givenAt,
          expiresAt: financingConsents.expiresAt,
          revokedAt: financingConsents.revokedAt,
        })
        .from(financingConsents)
        .where(or(eq(financingConsents.givenBy, userId), eq(financingConsents.revokedBy, userId)))
        .orderBy(asc(financingConsents.givenAt));
      const requests = await db
        .select({
          id: financingInvoiceRequests.id,
          orgId: financingInvoiceRequests.orgId,
          orderId: financingInvoiceRequests.orderId,
          // TP-09: a contractor's milestone request names its milestone instead.
          subjectKind: financingInvoiceRequests.subjectKind,
          milestoneId: financingInvoiceRequests.milestoneId,
          consentId: financingInvoiceRequests.consentId,
          provider: financingInvoiceRequests.provider,
          status: financingInvoiceRequests.status,
          invoiceNumber: financingInvoiceRequests.invoiceNumber,
          invoicePaise: financingInvoiceRequests.invoicePaise,
          kfs: financingInvoiceRequests.kfs,
          kfsAcceptedAt: financingInvoiceRequests.kfsAcceptedAt,
          declineReason: financingInvoiceRequests.declineReason,
          disbursedAt: financingInvoiceRequests.disbursedAt,
          closedAt: financingInvoiceRequests.closedAt,
          createdAt: financingInvoiceRequests.createdAt,
        })
        .from(financingInvoiceRequests)
        .where(
          or(
            eq(financingInvoiceRequests.requestedBy, userId),
            eq(financingInvoiceRequests.acceptedBy, userId),
          ),
        )
        .orderBy(asc(financingInvoiceRequests.createdAt));
      return {
        financingApplications: safeRows(applications),
        financingConsents: safeRows(consents),
        financingInvoiceRequests: safeRows(requests),
      };
    },

    blockers: async () => [],

    async erase(userId, context) {
      const rows = await db
        .select({
          status: financingApplications.status,
          consentWithdrawnAt: financingApplications.consentWithdrawnAt,
          updatedAt: financingApplications.updatedAt,
          kfsAcceptedAt: financingApplications.kfsAcceptedAt,
          offerExpiresAt: financingApplications.offerExpiresAt,
          tenureMonths: financingApplications.tenureMonths,
        })
        .from(financingApplications)
        .where(theirs(userId));
      // A consent ends when it is withdrawn or its application closes; one in force runs on.
      const standing = (r: (typeof rows)[number]) =>
        r.consentWithdrawnAt === null && OPEN.includes(r.status);
      const ended = rows
        .filter((r) => !standing(r))
        .map((r) => r.consentWithdrawnAt ?? r.updatedAt);
      const inForce = rows.filter(standing).map((r) => termEnd(r, context.at));
      // TX-05: a consent ends when revoked or at its day; one in force is held until its day.
      const consents = await db
        .select({ expiresAt: financingConsents.expiresAt, revokedAt: financingConsents.revokedAt })
        .from(financingConsents)
        .where(or(eq(financingConsents.givenBy, userId), eq(financingConsents.revokedBy, userId)));
      const consentEnds = consents.map((c) => c.revokedAt ?? c.expiresAt);
      return {
        deleted: {},
        detached: {},
        held: [
          ...holdFor('financing consents', HOLD_REASONS.consent, ended, logsUntil),
          ...holdFor('financing consents in force', HOLD_REASONS.consent, inForce, logsUntil),
          ...holdFor('lender consents', HOLD_REASONS.consent, consentEnds, logsUntil),
        ],
      };
    },
  };
}
