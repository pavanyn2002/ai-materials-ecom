// Project financing routes (docs/design/financing.md §5): customers apply on their own projects,
// accept the lender's key fact statement, withdraw, and have the lender pay a milestone; Ops read
// a project's financing; the lender reports through a webhook signed over the exact bytes.
import { brand } from '@brand/config';
import { requirePrincipal } from '@platform/authz';
import type { FastifyRequest, ZodApp } from '@platform/http';
import { AppError } from '@platform/kernel';
import type { ProviderSet } from '@platform/kernel/providers';
import { z } from 'zod';
import { MILESTONE_STATUSES } from '@platform/contracts/statuses';
import { KeyFactStatement, type LendingPartner } from './lending';
import {
  APPLICATION_STATUSES,
  CONSENT_FIELDS,
  CONSENT_VERSION,
  consentText,
  DISBURSAL_STATUSES,
  TENURE_CEILING,
  TENURE_FLOOR,
} from './rules';
import type { ApplicationView, Financing, FinancingActor } from './service';

const USER = { auth: { authenticated: true, kinds: ['user'] } } as const;
const STAFF_READ = { auth: { permission: 'projects:read', kinds: ['staff'] } } as const;
const tags = ['financing'];
/** The lender's reports are small; the body is kept as the exact bytes the signature covers. */
const MAX_WEBHOOK_BYTES = 64 * 1024;

const Id = (prefix: string) => z.string().regex(new RegExp(`^${prefix}_[0-9A-HJKMNP-TV-Z]{26}$`));
const Params = z.object({ id: Id('prj') });
const ApplicationParams = Params.extend({ applicationId: Id('fin') });
const MilestoneParams = Params.extend({ milestoneId: Id('pms') });
const AmountPaise = z.string().regex(/^[1-9]\d{0,13}$/, 'positive whole paise');
const When = z.iso.datetime();

const DisbursalDto = z.object({
  id: z.string(),
  milestoneId: z.string(),
  amountPaise: z.string(),
  status: z.enum(DISBURSAL_STATUSES),
  failureReason: z.string().nullable(),
  createdAt: When,
});

const ApplicationDto = z.object({
  id: z.string(),
  status: z.enum(APPLICATION_STATUSES),
  amountPaise: z.string(),
  tenureMonths: z.number().int(),
  consentVersion: z.string(),
  consentedAt: When,
  /** The lender's own journey (its KYC), when it gave one. */
  continueUrl: z.string().nullable(),
  sanctionedPaise: z.string().nullable(),
  /** The lender's key fact statement, shown before acceptance (compliance note §2.9). */
  kfs: KeyFactStatement.nullable(),
  offerExpiresAt: When.nullable(),
  kfsAcceptedAt: When.nullable(),
  declineReason: z.string().nullable(),
  /** An accepted loan's sanction less the disbursals in use (F5). */
  leftToUsePaise: z.string(),
  disbursals: z.array(DisbursalDto),
  createdAt: When,
});

const iso = (d: Date | null) => d?.toISOString() ?? null;
const applicationOut = (v: ApplicationView): z.infer<typeof ApplicationDto> => ({
  id: v.application.id,
  status: v.application.status,
  amountPaise: v.application.amountPaise.toString(),
  tenureMonths: v.application.tenureMonths,
  consentVersion: v.application.consentVersion,
  consentedAt: v.application.consentedAt.toISOString(),
  continueUrl: v.application.continueUrl,
  sanctionedPaise: v.application.sanctionedPaise?.toString() ?? null,
  kfs: v.application.kfs,
  offerExpiresAt: iso(v.application.offerExpiresAt),
  kfsAcceptedAt: iso(v.application.kfsAcceptedAt),
  declineReason: v.application.declineReason,
  leftToUsePaise: v.leftToUsePaise.toString(),
  disbursals: v.disbursals.map((d) => ({
    id: d.id,
    // A project application's disbursals each pay a milestone (only trade drawdowns have none).
    milestoneId: d.milestoneId!,
    amountPaise: d.amountPaise.toString(),
    status: d.status,
    failureReason: d.failureReason,
    createdAt: d.createdAt.toISOString(),
  })),
  createdAt: v.application.createdAt.toISOString(),
});

const OverviewDto = z.object({
  /** A lender is configured and the project is under contract. */
  offered: z.boolean(),
  lender: z.string().nullable(),
  /** What is left to pay on the project: the most an application may ask for. */
  unpaidPaise: z.string(),
  tenure: z.object({ min: z.number().int(), max: z.number().int() }),
  /** F4: what the customer agrees to before applying. */
  consent: z.object({
    version: z.string(),
    text: z.string(),
    fields: z.array(z.enum(CONSENT_FIELDS)),
  }),
  applications: z.array(ApplicationDto),
});

const actorOf = (request: FastifyRequest): FinancingActor => {
  const principal = requirePrincipal(request);
  if (principal.kind === 'service') throw new AppError('FORBIDDEN', 403, 'Not for services.');
  return {
    type: principal.kind === 'staff' ? 'staff' : 'user',
    id: principal.userId,
    requestId: request.id,
  };
};

export function registerFinancingRoutes(
  app: ZodApp,
  financing: Financing,
  /** The lender instances whose webhooks arrive here (adaptability.md §8); unset: its own. */
  lenders?: ProviderSet<LendingPartner> | undefined,
): void {
  app.get(
    '/v1/projects/:id/financing',
    {
      config: USER,
      schema: {
        operationId: 'myProjectFinancing',
        tags,
        params: Params,
        response: { 200: OverviewDto },
      },
    },
    async (request) => {
      const view = await financing.overview(actorOf(request).id, request.params.id);
      const lenderName = financing.lenderName(request.params.id);
      return {
        offered: view.offered,
        lender: lenderName,
        unpaidPaise: view.unpaidPaise.toString(),
        tenure: financing.tenure(request.params.id),
        consent: {
          version: CONSENT_VERSION,
          text: consentText(brand.names.product, lenderName ?? 'the lender'),
          fields: [...CONSENT_FIELDS],
        },
        applications: view.applications.map(applicationOut),
      };
    },
  );

  app.post(
    '/v1/projects/:id/financing/applications',
    {
      config: USER,
      schema: {
        operationId: 'applyForProjectFinancing',
        tags,
        params: Params,
        body: z.object({
          amountPaise: AmountPaise,
          // The lender's range in force is checked by the service (`financing.tenure.*`).
          tenureMonths: z.number().int().min(TENURE_FLOOR).max(TENURE_CEILING),
          /** F4: the customer's consent to the version shown. */
          consent: z.object({ accepted: z.literal(true), version: z.string().min(1).max(40) }),
        }),
        response: { 201: ApplicationDto },
      },
    },
    async (request, reply) => {
      const view = await financing.apply(actorOf(request), request.params.id, {
        amountPaise: BigInt(request.body.amountPaise),
        tenureMonths: request.body.tenureMonths,
        consent: request.body.consent,
      });
      return reply.code(201).send(applicationOut(view));
    },
  );

  app.post(
    '/v1/projects/:id/financing/applications/:applicationId/accept',
    {
      config: USER,
      schema: {
        operationId: 'acceptProjectFinancing',
        tags,
        params: ApplicationParams,
        body: z.object({ kfsVersion: z.string().min(1).max(40) }),
        response: { 200: ApplicationDto },
      },
    },
    async (request) =>
      applicationOut(
        await financing.accept(
          actorOf(request),
          request.params.id,
          request.params.applicationId,
          request.body.kfsVersion,
        ),
      ),
  );

  app.post(
    '/v1/projects/:id/financing/applications/:applicationId/withdraw',
    {
      config: USER,
      schema: {
        operationId: 'withdrawProjectFinancing',
        tags,
        params: ApplicationParams,
        response: { 200: ApplicationDto },
      },
    },
    async (request) =>
      applicationOut(
        await financing.withdraw(actorOf(request), request.params.id, request.params.applicationId),
      ),
  );

  app.post(
    '/v1/projects/:id/financing/milestones/:milestoneId/fund',
    {
      config: USER,
      schema: {
        operationId: 'fundMilestoneByLender',
        tags,
        params: MilestoneParams,
        response: {
          201: z.object({
            milestoneId: z.string(),
            milestoneStatus: z.enum(MILESTONE_STATUSES),
            disbursal: DisbursalDto,
          }),
        },
      },
    },
    async (request, reply) => {
      const { milestone, disbursal } = await financing.fundMilestone(
        actorOf(request),
        request.params.id,
        request.params.milestoneId,
      );
      return reply.code(201).send({
        milestoneId: milestone.id,
        milestoneStatus: milestone.status,
        disbursal: {
          id: disbursal.id,
          milestoneId: disbursal.milestoneId!,
          amountPaise: disbursal.amountPaise.toString(),
          status: disbursal.status,
          failureReason: disbursal.failureReason,
          createdAt: disbursal.createdAt.toISOString(),
        },
      });
    },
  );

  app.get(
    '/admin/projects/:id/financing',
    {
      config: STAFF_READ,
      schema: {
        operationId: 'projectFinancing',
        tags,
        params: Params,
        response: { 200: z.object({ applications: z.array(ApplicationDto) }) },
      },
    },
    async (request) => ({
      applications: (await financing.forStaff(request.params.id)).map(applicationOut),
    }),
  );

  registerLendingWebhook(app, financing, lenders ?? financing.lenders);
}

/** §5: the lender's decisions and failed disbursals, signed over the exact bytes. */
function registerLendingWebhook(
  app: ZodApp,
  financing: Financing,
  lenders: ProviderSet<LendingPartner>,
) {
  void app.register(async (scope) => {
    scope.removeContentTypeParser(['application/json', 'text/plain']);
    scope.addContentTypeParser(
      ['application/json', 'text/plain'],
      { parseAs: 'string', bodyLimit: MAX_WEBHOOK_BYTES },
      (_request, body, done) => done(null, body),
    );
    (scope as ZodApp).post(
      '/v1/webhooks/lending/:provider',
      {
        config: { auth: { public: true } },
        schema: {
          operationId: 'receiveLendingWebhook',
          tags: ['webhooks'],
          params: z.object({ provider: z.string().regex(/^[a-z0-9-]{2,30}$/) }),
          response: { 200: z.object({ received: z.literal(true), applied: z.number().int() }) },
        },
      },
      async (request) => {
        // §8: the instance the path names (or the default by its name), with its own secret.
        const found = lenders.webhook(request.params.provider);
        if (!found) throw new AppError('NOT_FOUND', 404, 'No such provider.');
        const lender = found.provider;
        const raw = String(request.body ?? '');
        if (!lender.verify(raw, request.headers)) {
          throw new AppError('WEBHOOK_SIGNATURE_INVALID', 401, 'The signature check failed.');
        }
        let events: ReturnType<LendingPartner['parse']>;
        try {
          events = lender.parse(raw);
        } catch {
          throw new AppError('WEBHOOK_INVALID', 400, 'The webhook body is not valid.');
        }
        return {
          received: true as const,
          applied: await financing.onLenderEvents(events, found),
        };
      },
    );
  });
}
