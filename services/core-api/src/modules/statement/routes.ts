// The customer's statement (TF-UI-11): `GET /v1/me/statement`, signed-in people only, each their
// own. Labels are parts, not sentences: the web puts them into the reader's language.
import { requirePrincipal } from '@platform/authz';
import type { FastifyRequest, ZodApp } from '@platform/http';
import { AppError, Money, MoneyWire } from '@platform/kernel';
import { z } from 'zod';
import { PAYMENT_STATUSES, REFUND_STATUSES, type StatementSubject } from './rules';
import type { CustomerStatements } from './service';

/**
 * People only, each their own. A read of Payments each time: 30 a minute a person is far beyond a
 * person's use (per person, not per address: customers on mobile networks share addresses).
 */
const USER = {
  auth: { authenticated: true, kinds: ['user'] },
  rateLimit: {
    max: 30,
    timeWindow: '1 minute',
    keyGenerator: (request: FastifyRequest) =>
      request.principal && 'userId' in request.principal ? request.principal.userId : request.ip,
  },
} as const;
const tags = ['statement'];
const PURPOSES = [
  'order',
  'milestone',
  'quick_job',
  'payment_link',
  'enquiry_booking',
  'inspection',
  'design_fee',
] as const;

const Subject = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('milestone'),
    projectId: z.string(),
    serviceCode: z.string(),
    milestone: z.string(),
  }),
  z.object({ kind: z.literal('inspection'), projectId: z.string(), serviceCode: z.string() }),
  z.object({
    kind: z.literal('quick_job'),
    jobId: z.string(),
    serviceCode: z.string(),
    packageName: z.string(),
  }),
  z.object({
    kind: z.literal('order'),
    orderId: z.string(),
    checkoutId: z.string().nullable(),
    projectId: z.string().nullable(),
    serviceCode: z.string().nullable(),
  }),
  z.object({ kind: z.literal('enquiry_booking'), enquiryId: z.string(), serviceCode: z.string() }),
  z.object({ kind: z.literal('design_fee'), engagementId: z.string(), fee: z.string() }),
  z.object({ kind: z.literal('other'), purpose: z.enum(PURPOSES).nullable() }),
]);

const StatementLineDto = z.object({
  /** The hold's id for a payment, the refund's for a refund. */
  id: z.string(),
  kind: z.enum(['payment', 'refund']),
  at: z.iso.datetime(),
  amount: MoneyWire,
  status: z.enum([...PAYMENT_STATUSES, ...REFUND_STATUSES]),
  custody: z.enum(['pa', 'escrow_bank', 'supplier_credit']).nullable(),
  refundKind: z.enum(['hold', 'excess_payment', 'platform']).nullable(),
  holdId: z.string(),
  subject: Subject,
});

const StatementDto = z.object({
  /** What is held of the customer's money now, as Payments counts it. */
  held: MoneyWire,
  /** Refunds asked for and not yet completed. */
  refunding: MoneyWire,
  /** Newest first. */
  lines: z.array(StatementLineDto),
  /** Payments listed only its newest holds or refunds: older lines are not here. */
  truncated: z.boolean(),
});

const wire = (paise: bigint) => Money.toWire(Money.ofPaise(paise));
const subjectOut = (subject: StatementSubject): z.infer<typeof Subject> => ({ ...subject });

export function registerStatementRoutes(app: ZodApp, statements: CustomerStatements): void {
  app.get(
    '/v1/me/statement',
    {
      config: USER,
      schema: {
        operationId: 'myPaymentStatement',
        tags,
        response: { 200: StatementDto },
      },
    },
    async (request) => {
      const principal = requirePrincipal(request);
      // The route serves people only (USER); staff and services never reach a customer's money.
      if (principal.kind !== 'user') throw new AppError('FORBIDDEN', 403, 'Only for customers.');
      const statement = await statements.of(principal.userId, request.id);
      return {
        held: wire(statement.heldPaise),
        refunding: wire(statement.refundingPaise),
        lines: statement.lines.map((line) => ({
          id: line.id,
          kind: line.kind,
          at: line.at.toISOString(),
          amount: wire(line.amountPaise),
          status: line.status,
          custody: line.custody,
          refundKind: line.refundKind,
          holdId: line.holdId,
          subject: subjectOut(line.subject),
        })),
        truncated: statement.truncated,
      };
    },
  );
}
