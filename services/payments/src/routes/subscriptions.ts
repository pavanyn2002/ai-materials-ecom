// The Pro subscription's billing routes (docs/design/pro-subscription.md §4): core-api makes,
// reads and cancels a vendor's subscription; Finance reads each month's charges against the
// ledger and the invoices. The aggregator's webhooks arrive on the shared webhook route.
import { Paise, type ZodApp } from '@platform/http';
import { AppError, idSchema } from '@platform/kernel';
import { z } from 'zod';
import type { BillingCharge, BillingService, BillingSubscription } from '../billing/subscriptions';
import { BILLING_PURPOSES } from '../db/schema';
import { actor, IdempotencyHeaders, iso, PaiseInput } from './dto';

const MANAGE = {
  auth: { permission: 'payments:subscription:manage', kinds: ['service'] },
  rateLimit: { max: 120, timeWindow: '1 minute' },
} as const;
const READ = {
  auth: { permission: 'payments:subscription:read', kinds: ['service'] },
  rateLimit: { max: 600, timeWindow: '1 minute' },
} as const;
const FINANCE = {
  auth: { permission: 'finance:reconciliation:read', kinds: ['staff'] },
  rateLimit: { max: 60, timeWindow: '1 minute' },
} as const;

/** Paise in a request, as digits; responses use the shared Paise. */
const PaiseIn = z.string().regex(/^\d+$/);
const StateCode = z.string().regex(/^\d{2}$/);

const ChargeDto = z.object({
  id: z.string(),
  invoiceId: z.string(),
  entryId: z.string(),
  amountPaise: Paise,
  taxablePaise: Paise,
  gstPaise: Paise,
  periodStart: z.iso.datetime(),
  periodEnd: z.iso.datetime(),
  chargedAt: z.iso.datetime(),
});

const SubscriptionDto = z.object({
  id: z.string(),
  partyRef: z.string(),
  status: z.enum(['created', 'authenticated', 'active', 'halted', 'cancelled', 'completed']),
  /** Pro's plan or a project's workspace fee (project-billing.md §2). */
  purpose: z.enum(BILLING_PURPOSES).describe('pro_plan or project_fee'),
  subjectRef: z.string().nullable(),
  /** The most charges asked for; the subscription completes at that count (B1). */
  maxCharges: z.number().int(),
  taxablePaise: Paise,
  gstRateBps: z.number().int(),
  gstPaise: Paise,
  totalPaise: Paise,
  /** The aggregator's page where the vendor authorises the mandate. */
  authUrl: z.string().nullable(),
  startAt: z.iso.datetime(),
  currentPeriodEnd: z.iso.datetime().nullable(),
  cancelledAt: z.iso.datetime().nullable(),
  charges: z.array(ChargeDto),
});

const chargeOut = (c: BillingCharge): z.infer<typeof ChargeDto> => ({
  id: c.id,
  invoiceId: c.invoiceId,
  entryId: c.entryId,
  amountPaise: c.amountPaise.toString(),
  taxablePaise: c.taxablePaise.toString(),
  gstPaise: c.gstPaise.toString(),
  periodStart: c.periodStart.toISOString(),
  periodEnd: c.periodEnd.toISOString(),
  chargedAt: c.chargedAt.toISOString(),
});

const subscriptionOut = (
  s: BillingSubscription,
  charges: readonly BillingCharge[],
): z.infer<typeof SubscriptionDto> => ({
  id: s.id,
  partyRef: s.partyRef,
  status: s.status,
  purpose: s.purpose,
  subjectRef: s.subjectRef,
  maxCharges: s.maxCharges,
  taxablePaise: s.taxablePaise.toString(),
  gstRateBps: s.gstRateBps,
  gstPaise: s.gstPaise.toString(),
  totalPaise: s.totalPaise.toString(),
  authUrl: s.authUrl,
  startAt: s.startAt.toISOString(),
  currentPeriodEnd: iso(s.currentPeriodEnd),
  cancelledAt: iso(s.cancelledAt),
  charges: charges.map(chargeOut),
});

const Params = z.object({ subscriptionId: idSchema('bsu') });

export function registerSubscriptionRoutes(app: ZodApp, billing: BillingService): void {
  const tags = ['subscriptions'];
  const answer = async (row: BillingSubscription) =>
    subscriptionOut(row, await billing.chargesOf(row.id));

  app.post(
    '/v1/subscriptions',
    {
      config: MANAGE,
      schema: {
        operationId: 'createSubscription',
        tags,
        headers: IdempotencyHeaders,
        body: z.object({
          partyRef: idSchema('org'),
          taxablePaise: PaiseInput,
          gstRateBps: z.number().int().min(0).max(4_000),
          /** Checked: the taxable value at the rate, half-up to the paisa (P3). */
          gstPaise: PaiseIn,
          recipient: z.object({
            name: z.string().trim().min(1).max(200),
            gstin: z
              .string()
              .regex(/^\d{2}[A-Z0-9]{13}$/)
              .nullable(),
            stateCode: StateCode.nullable(),
            address: z.string().trim().min(1).max(400).nullable(),
          }),
          /** The first charge; the trial's end or what was paid, else now (§3). */
          startAt: z.iso.datetime(),
          /** Unset: the Pro plan. `project_fee`: a project's monthly fee (project-billing.md). */
          purpose: z.enum(BILLING_PURPOSES).optional(),
          /** A project fee's project. */
          subjectRef: idSchema('prj').optional(),
          /** The most charges (B1: a project fee's cap in months); unset, 120. */
          maxCharges: z.number().int().min(1).max(120).optional(),
        }),
        response: { 201: SubscriptionDto },
      },
    },
    async (request, reply) => {
      const body = request.body;
      if (body.recipient.gstin && body.recipient.stateCode !== body.recipient.gstin.slice(0, 2)) {
        throw new AppError('RECIPIENT_INVALID', 422, 'The state is not the GSTIN’s.');
      }
      if ((body.purpose === 'project_fee') !== (body.subjectRef !== undefined)) {
        throw new AppError('SUBJECT_INVALID', 422, 'A project fee names its project, and only it.');
      }
      const row = await billing.create(
        {
          partyRef: body.partyRef,
          taxablePaise: BigInt(body.taxablePaise),
          gstRateBps: body.gstRateBps,
          gstPaise: BigInt(body.gstPaise),
          recipient: body.recipient,
          startAt: new Date(body.startAt),
          ...(body.purpose ? { purpose: body.purpose } : {}),
          ...(body.subjectRef ? { subjectRef: body.subjectRef } : {}),
          ...(body.maxCharges ? { maxCharges: body.maxCharges } : {}),
        },
        request.headers['idempotency-key'],
        actor(request),
      );
      return reply.code(201).send(await answer(row));
    },
  );

  app.get(
    '/v1/subscriptions/:subscriptionId',
    {
      config: READ,
      schema: {
        operationId: 'getSubscription',
        tags,
        params: Params,
        response: { 200: SubscriptionDto },
      },
    },
    async (request) => answer(await billing.get(request.params.subscriptionId)),
  );

  app.post(
    '/v1/subscriptions/:subscriptionId/cancel',
    {
      config: MANAGE,
      schema: {
        operationId: 'cancelSubscription',
        tags,
        params: Params,
        response: { 200: SubscriptionDto },
      },
    },
    async (request) => answer(await billing.cancel(request.params.subscriptionId, actor(request))),
  );

  app.get(
    '/v1/subscriptions/reconciliation',
    {
      config: FINANCE,
      schema: {
        operationId: 'subscriptionReconciliation',
        tags,
        querystring: z.object({ month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/) }),
        response: {
          200: z.object({
            month: z.string(),
            charges: z.array(
              ChargeDto.extend({
                partyRef: z.string(),
                invoiceNumber: z.string().nullable(),
                invoicedPaise: Paise,
                postedPaise: Paise,
                matched: z.boolean(),
              }),
            ),
            totals: z.object({ charged: Paise, invoiced: Paise, posted: Paise }),
            reconciled: z.boolean(),
          }),
        },
      },
    },
    async (request) => {
      const report = await billing.reconciliation(request.query.month);
      return {
        ...report,
        charges: report.charges.map((r) => ({
          ...chargeOut(r.charge),
          partyRef: r.charge.partyRef,
          invoiceNumber: r.invoice?.number ?? null,
          invoicedPaise: (r.invoice?.totalPaise ?? 0n).toString(),
          postedPaise: r.postedPaise.toString(),
          matched: r.matched,
        })),
      };
    },
  );
}
