// Milestone discounting routes (docs/design/milestone-discounting.md §4; TP-09): the contracted
// vendor's money, so its owners act (`org:money:manage`) and whoever sees money reads
// (`org:money:read`), every route scoped to the business in its path. Each write is limited per
// person an hour (invoice discounting's limit). A request or consent of another kind is absent.
import { brand } from '@brand/config';
import type { ZodApp } from '@platform/http';
import { z } from 'zod';
import type { SettingsReader } from '../settings';
import type { InvoiceRequestView } from './invoice-discounting';
import { InvoiceKfs } from './invoice-lender';
import { INVOICE_REQUEST_STATUSES } from './invoice-rules';
import { CONSENT_STATES, writeLimit } from './invoice-routes';
import type { FinancingConsent, InvoiceRequest } from './invoice-schema';
import type { MilestoneDiscounting } from './milestone-discounting';
import {
  MILESTONE_CONSENT_FIELDS,
  MILESTONE_CONSENT_VERSION,
  MILESTONE_PROBLEMS,
  milestoneConsentText,
  type MilestoneProblem,
} from './milestone-rules';
import { actorOf, OrgParams } from './trade-routes';

const READ = {
  auth: { permission: 'org:money:read', kinds: ['user'], orgScoped: true },
} as const;
const MANAGE = {
  auth: { permission: 'org:money:manage', kinds: ['user'], orgScoped: true },
} as const;
const tags = ['milestone-discounting'];

const Id = (prefix: string) => z.string().regex(new RegExp(`^${prefix}_[0-9A-HJKMNP-TV-Z]{26}$`));
const RequestParams = OrgParams.extend({ requestId: Id('fir') });
const ConsentParams = OrgParams.extend({ consentId: Id('fcn') });
const When = z.iso.datetime();
const Paise = z.string();
const PROBLEM_CODES = Object.keys(MILESTONE_PROBLEMS) as [MilestoneProblem, ...MilestoneProblem[]];

const MilestoneConsentDto = z.object({
  id: z.string(),
  lender: z.string(),
  milestoneId: z.string(),
  fields: z.array(z.enum(MILESTONE_CONSENT_FIELDS)),
  version: z.string(),
  givenAt: When,
  expiresAt: When,
  revokedAt: When.nullable(),
  state: z.enum(CONSENT_STATES),
});

const MilestoneRequestDto = z.object({
  id: z.string(),
  milestoneId: z.string(),
  status: z.enum(INVOICE_REQUEST_STATUSES),
  /** The milestone's label as the lender read it. */
  label: z.string(),
  amountPaise: Paise,
  expectedReleaseAt: When,
  lender: z.string(),
  consent: MilestoneConsentDto,
  /** An offer waits to be read and accepted (its terms are in the request's own read, L4). */
  hasOffer: z.boolean(),
  offerExpiresAt: When.nullable(),
  declineReason: z.string().nullable(),
  kfsAcceptedAt: When.nullable(),
  disbursedAt: When.nullable(),
  coolingOffEndsAt: When.nullable(),
  closedAt: When.nullable(),
  createdAt: When,
});

const MilestoneRequestDetailDto = MilestoneRequestDto.extend({
  /** The lender's key fact statement once approved (MD6): reading it here records it shown. */
  kfs: InvoiceKfs.nullable(),
  kfsShownAt: When.nullable(),
  continueUrl: z.string().nullable(),
});

const iso = (d: Date | null) => (d ? d.toISOString() : null);

const consentOut = (c: FinancingConsent, state: (typeof CONSENT_STATES)[number]) => ({
  id: c.id,
  lender: c.provider,
  milestoneId: c.subjectId,
  fields: c.fields as (typeof MILESTONE_CONSENT_FIELDS)[number][],
  version: c.consentVersion,
  givenAt: c.givenAt.toISOString(),
  expiresAt: c.expiresAt.toISOString(),
  revokedAt: iso(c.revokedAt),
  state,
});

const requestOut = (v: InvoiceRequestView): z.infer<typeof MilestoneRequestDto> => {
  const r = v.request;
  return {
    id: r.id,
    milestoneId: r.milestoneId!,
    status: r.status,
    label: r.invoiceNumber,
    amountPaise: r.invoicePaise.toString(),
    expectedReleaseAt: r.expectedReleaseAt.toISOString(),
    lender: r.provider,
    consent: consentOut(v.consent, v.consentState),
    hasOffer: r.status === 'approved',
    offerExpiresAt: iso(r.offerExpiresAt),
    declineReason: r.declineReason,
    kfsAcceptedAt: iso(r.kfsAcceptedAt),
    disbursedAt: iso(r.disbursedAt),
    coolingOffEndsAt: iso(v.coolingOffEndsAt),
    closedAt: iso(r.closedAt),
    createdAt: r.createdAt.toISOString(),
  };
};

/** MD6: the terms only once the lender approved them. */
const showsKfs = (r: InvoiceRequest) => r.kfs !== null && r.status !== 'declined';

const detailOut = (v: InvoiceRequestView): z.infer<typeof MilestoneRequestDetailDto> => ({
  ...requestOut(v),
  kfs: showsKfs(v.request) ? v.request.kfs : null,
  kfsShownAt: iso(v.request.kfsShownAt),
  continueUrl: v.request.continueUrl,
});

const OverviewDto = z.object({
  /** Switched on for the business and a lender configured. */
  offered: z.boolean(),
  lender: z.string().nullable(),
  consent: z.object({
    version: z.string(),
    text: z.string(),
    fields: z.array(z.enum(MILESTONE_CONSENT_FIELDS)),
    days: z.number().int(),
  }),
  limits: z.object({
    minMilestonePaise: Paise,
    maxMilestonePaise: Paise,
    maxOpenRequests: z.number().int(),
    maxOpenPaise: Paise,
    minDaysToRelease: z.number().int(),
  }),
  milestones: z.array(
    z.object({
      milestoneId: z.string(),
      projectId: z.string(),
      label: z.string(),
      amountPaise: Paise,
      completedAt: When.nullable(),
      releaseAt: When.nullable(),
      eligible: z.boolean(),
      problems: z.array(z.enum(PROBLEM_CODES)),
    }),
  ),
  requests: z.array(MilestoneRequestDto),
});

export function registerMilestoneDiscountingRoutes(
  app: ZodApp,
  discounting: MilestoneDiscounting,
  deps: { settings: SettingsReader },
): void {
  const WRITE = { ...MANAGE, rateLimit: writeLimit(deps.settings) };

  app.get(
    '/v1/orgs/:orgId/milestone-discounting',
    {
      config: READ,
      schema: {
        operationId: 'myMilestoneDiscounting',
        tags,
        params: OrgParams,
        response: { 200: OverviewDto },
      },
    },
    async (request) => {
      const view = await discounting.overview(request.params.orgId);
      return {
        offered: view.offered,
        lender: view.lender,
        consent: {
          version: MILESTONE_CONSENT_VERSION,
          text: milestoneConsentText(brand.names.product, view.lender ?? 'the lender'),
          fields: [...MILESTONE_CONSENT_FIELDS],
          days: view.consentDays,
        },
        limits: {
          minMilestonePaise: view.limits.minMilestonePaise.toString(),
          maxMilestonePaise: view.limits.maxMilestonePaise.toString(),
          maxOpenRequests: view.limits.maxOpenRequests,
          maxOpenPaise: view.limits.maxOpenPaise.toString(),
          minDaysToRelease: view.limits.minDaysToRelease,
        },
        milestones: view.milestones.map(({ milestone: m, problems }) => ({
          milestoneId: m.milestoneId,
          projectId: m.projectId,
          label: `Milestone ${m.position}: ${m.title}`,
          amountPaise: m.amountPaise.toString(),
          completedAt: iso(m.completedAt),
          releaseAt: iso(m.releaseAt),
          eligible: problems.length === 0,
          problems,
        })),
        requests: view.requests.map(requestOut),
      };
    },
  );

  app.post(
    '/v1/orgs/:orgId/milestone-discounting/requests',
    {
      config: WRITE,
      schema: {
        operationId: 'requestMilestoneDiscounting',
        tags,
        params: OrgParams,
        /**
         * MD1 to MD4: 409 `FINANCING_OFF`, `MILESTONE_NOT_AWAITING`, `MILESTONE_RELEASING`,
         * `FINANCING_OPEN`, `FINANCING_LIMIT`; 422 `CONSENT_REQUIRED`, `MILESTONE_AMOUNT`; 404 a
         * milestone not the business's; 503 `FINANCING_UNAVAILABLE`.
         */
        body: z.object({
          milestoneId: Id('pms'),
          /** MD4: the owner's consent to the version shown. */
          consent: z.object({ accepted: z.literal(true), version: z.string().min(1).max(40) }),
        }),
        response: { 201: MilestoneRequestDto },
      },
    },
    async (request, reply) => {
      const view = await discounting.request(actorOf(request), request.params.orgId, request.body);
      return reply.code(201).send(requestOut(view));
    },
  );

  app.get(
    '/v1/orgs/:orgId/milestone-discounting/requests/:requestId',
    {
      config: MANAGE,
      schema: {
        operationId: 'milestoneDiscountingRequest',
        tags,
        params: RequestParams,
        response: { 200: MilestoneRequestDetailDto },
      },
    },
    async (request) =>
      detailOut(
        await discounting.detail(actorOf(request), request.params.orgId, request.params.requestId),
      ),
  );

  app.post(
    '/v1/orgs/:orgId/milestone-discounting/requests/:requestId/accept',
    {
      config: WRITE,
      schema: {
        operationId: 'acceptMilestoneDiscounting',
        tags,
        params: RequestParams,
        /** MD6: 409 `KFS_NOT_SHOWN`, `KFS_CHANGED`, `FINANCING_EXPIRED`, `CONSENT_ENDED`. */
        body: z.object({ kfsVersion: z.string().min(1).max(40) }),
        response: { 200: MilestoneRequestDetailDto },
      },
    },
    async (request) =>
      detailOut(
        await discounting.accept(
          actorOf(request),
          request.params.orgId,
          request.params.requestId,
          request.body.kfsVersion,
        ),
      ),
  );

  app.post(
    '/v1/orgs/:orgId/milestone-discounting/requests/:requestId/withdraw',
    {
      config: WRITE,
      schema: {
        operationId: 'withdrawMilestoneDiscounting',
        tags,
        params: RequestParams,
        response: { 200: MilestoneRequestDto },
      },
    },
    async (request) =>
      requestOut(
        await discounting.withdraw(
          actorOf(request),
          request.params.orgId,
          request.params.requestId,
        ),
      ),
  );

  app.post(
    '/v1/orgs/:orgId/milestone-discounting/consents/:consentId/revoke',
    {
      config: WRITE,
      schema: {
        operationId: 'revokeMilestoneDiscountingConsent',
        tags,
        params: ConsentParams,
        response: { 200: MilestoneConsentDto },
      },
    },
    async (request) => {
      const { consent, state } = await discounting.revokeConsent(
        actorOf(request),
        request.params.orgId,
        request.params.consentId,
      );
      return consentOut(consent, state);
    },
  );
}
