// Invoice discounting routes (docs/design/lender-financing.md §6, TX-05). The business's money, so
// its owners only (`org:money:read`, `org:money:manage`, as working capital, Q5); Finance reads a
// business with `finance:reconciliation:read`; the lender's events arrive signed over the exact
// bytes. Every write is limited per person an hour (§7).
import { brand } from '@brand/config';
import type { FastifyRequest, ZodApp } from '@platform/http';
import { AppError } from '@platform/kernel';
import { z } from 'zod';
import type { SettingsReader } from '../settings';
import type { InvoiceDiscounting, InvoiceRequestView } from './invoice-discounting';
import { InvoiceKfs, type InvoiceFinancePartner } from './invoice-lender';
import {
  INVOICE_CONSENT_FIELDS,
  INVOICE_CONSENT_VERSION,
  INVOICE_REQUEST_STATUSES,
  invoiceConsentText,
  RECEIVABLE_PROBLEMS,
  type ReceivableProblem,
} from './invoice-rules';
import type { FinancingConsent, InvoiceRequest } from './invoice-schema';
import type { InvoiceServicing } from './invoice-servicing';
import { INVOICE_DISCOUNTING_WRITES_PER_HOUR } from './invoice-settings';
import { actorOf, OrgParams } from './trade-routes';

const READ = {
  auth: { permission: 'org:money:read', kinds: ['user'], orgScoped: true },
} as const;
const MANAGE = {
  auth: { permission: 'org:money:manage', kinds: ['user'], orgScoped: true },
} as const;
const STAFF_READ = {
  auth: { permission: 'finance:reconciliation:read', kinds: ['staff'] },
} as const;
const tags = ['invoice-discounting'];
const MAX_WEBHOOK_BYTES = 64 * 1024;

const Id = (prefix: string) => z.string().regex(new RegExp(`^${prefix}_[0-9A-HJKMNP-TV-Z]{26}$`));
const RequestParams = OrgParams.extend({ requestId: Id('fir') });
const ConsentParams = OrgParams.extend({ consentId: Id('fcn') });
const When = z.iso.datetime();
const Paise = z.string();
const PROBLEM_CODES = Object.keys(RECEIVABLE_PROBLEMS) as [
  ReceivableProblem,
  ...ReceivableProblem[],
];
export const CONSENT_STATES = ['standing', 'revoked', 'ended'] as const;

const ConsentDto = z.object({
  id: z.string(),
  lender: z.string(),
  orderId: z.string(),
  fields: z.array(z.enum(INVOICE_CONSENT_FIELDS)),
  version: z.string(),
  givenAt: When,
  expiresAt: When,
  revokedAt: When.nullable(),
  lenderNotifiedAt: When.nullable(),
  state: z.enum(CONSENT_STATES),
});

const RequestDto = z.object({
  id: z.string(),
  orderId: z.string(),
  status: z.enum(INVOICE_REQUEST_STATUSES),
  invoiceNumber: z.string(),
  invoicePaise: Paise,
  expectedReleaseAt: When,
  lender: z.string(),
  consent: ConsentDto,
  /** An offer waits to be read and accepted (its terms are in the request's own read, L4). */
  hasOffer: z.boolean(),
  offerExpiresAt: When.nullable(),
  declineReason: z.string().nullable(),
  kfsAcceptedAt: When.nullable(),
  disbursedAt: When.nullable(),
  coolingOffEndsAt: When.nullable(),
  closedAt: When.nullable(),
  createdAt: When,
  updatedAt: When,
});

const RequestDetailDto = RequestDto.extend({
  /** The lender's key fact statement, once approved (L4): reading it here records it shown. */
  kfs: InvoiceKfs.nullable(),
  kfsShownAt: When.nullable(),
  /** The lender's own journey: its KYC, the bank account it pays, its agreement. */
  continueUrl: z.string().nullable(),
});

const iso = (d: Date | null) => (d ? d.toISOString() : null);

/** TP-09: a milestone request as Finance reads it beside the business's invoices. */
const StaffMilestoneRequestDto = z.object({
  id: z.string(),
  milestoneId: z.string(),
  consentId: z.string(),
  status: z.enum(INVOICE_REQUEST_STATUSES),
  /** The milestone's label as the lender read it. */
  label: z.string(),
  amountPaise: Paise,
  expectedReleaseAt: When,
  lender: z.string(),
  declineReason: z.string().nullable(),
  disbursedAt: When.nullable(),
  closedAt: When.nullable(),
  createdAt: When,
  /** Its consent: standing, revoked or ended. */
  consentState: z.enum(CONSENT_STATES),
});

const consentOut = (c: FinancingConsent, state: (typeof CONSENT_STATES)[number]) => ({
  id: c.id,
  lender: c.provider,
  orderId: c.subjectId,
  // The invoice routes read invoice consents only (TP-09 U7).
  fields: c.fields as (typeof INVOICE_CONSENT_FIELDS)[number][],
  version: c.consentVersion,
  givenAt: c.givenAt.toISOString(),
  expiresAt: c.expiresAt.toISOString(),
  revokedAt: iso(c.revokedAt),
  lenderNotifiedAt: iso(c.lenderNotifiedAt),
  state,
});

const requestOut = (v: InvoiceRequestView): z.infer<typeof RequestDto> => {
  const r = v.request;
  return {
    id: r.id,
    // The invoice routes answer order requests only (TP-09 U7).
    orderId: r.orderId!,
    status: r.status,
    invoiceNumber: r.invoiceNumber,
    invoicePaise: r.invoicePaise.toString(),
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
    updatedAt: r.updatedAt.toISOString(),
  };
};

/** L4: the terms only once the lender approved them. */
const showsKfs = (r: InvoiceRequest) => r.kfs !== null && r.status !== 'declined';

const detailOut = (v: InvoiceRequestView): z.infer<typeof RequestDetailDto> => ({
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
    fields: z.array(z.enum(INVOICE_CONSENT_FIELDS)),
    days: z.number().int(),
  }),
  limits: z.object({
    minInvoicePaise: Paise,
    maxInvoicePaise: Paise,
    maxOpenRequests: z.number().int(),
    maxOpenPaise: Paise,
    minDaysToRelease: z.number().int(),
  }),
  invoices: z.array(
    z.object({
      orderId: z.string(),
      invoiceNumber: z.string().nullable(),
      amountPaise: Paise,
      releaseAt: When.nullable(),
      eligible: z.boolean(),
      problems: z.array(z.enum(PROBLEM_CODES)),
    }),
  ),
  requests: z.array(RequestDto),
});

/** §7: a person's discounting writes an hour, in force at the request. */
export const writeLimit = (settings: SettingsReader) => ({
  max: () => settings.at(INVOICE_DISCOUNTING_WRITES_PER_HOUR),
  timeWindow: '1 hour',
  keyGenerator: (request: FastifyRequest) => {
    const principal = request.principal as { userId?: string } | null;
    return principal?.userId ? `invoice-discounting:${principal.userId}` : request.ip;
  },
});

export function registerInvoiceDiscountingRoutes(
  app: ZodApp,
  discounting: InvoiceDiscounting,
  servicing: InvoiceServicing,
  deps: { settings: SettingsReader; lender: InvoiceFinancePartner | undefined },
): void {
  const WRITE = { ...MANAGE, rateLimit: writeLimit(deps.settings) };

  app.get(
    '/v1/orgs/:orgId/invoice-discounting',
    {
      config: READ,
      schema: {
        operationId: 'myInvoiceDiscounting',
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
          version: INVOICE_CONSENT_VERSION,
          text: invoiceConsentText(brand.names.product, view.lender ?? 'the lender'),
          fields: [...INVOICE_CONSENT_FIELDS],
          days: view.consentDays,
        },
        limits: {
          minInvoicePaise: view.limits.minInvoicePaise.toString(),
          maxInvoicePaise: view.limits.maxInvoicePaise.toString(),
          maxOpenRequests: view.limits.maxOpenRequests,
          maxOpenPaise: view.limits.maxOpenPaise.toString(),
          minDaysToRelease: view.limits.minDaysToRelease,
        },
        invoices: view.invoices.map(({ receivable: r, problems }) => ({
          orderId: r.orderId,
          invoiceNumber: r.invoiceNumber,
          amountPaise: r.amountPaise.toString(),
          releaseAt: iso(r.releaseAt),
          eligible: problems.length === 0,
          problems,
        })),
        requests: view.requests.map(requestOut),
      };
    },
  );

  app.post(
    '/v1/orgs/:orgId/invoice-discounting/requests',
    {
      config: WRITE,
      schema: {
        operationId: 'requestInvoiceDiscounting',
        tags,
        params: OrgParams,
        body: z.object({
          orderId: Id('mto'),
          /** L1: the owner's consent to the version shown. */
          consent: z.object({ accepted: z.literal(true), version: z.string().min(1).max(40) }),
        }),
        response: { 201: RequestDto },
      },
    },
    async (request, reply) => {
      const view = await discounting.request(actorOf(request), request.params.orgId, request.body);
      return reply.code(201).send(requestOut(view));
    },
  );

  app.get(
    '/v1/orgs/:orgId/invoice-discounting/requests/:requestId',
    {
      config: MANAGE,
      schema: {
        operationId: 'invoiceDiscountingRequest',
        tags,
        params: RequestParams,
        response: { 200: RequestDetailDto },
      },
    },
    async (request) =>
      detailOut(
        await discounting.detail(actorOf(request), request.params.orgId, request.params.requestId),
      ),
  );

  app.post(
    '/v1/orgs/:orgId/invoice-discounting/requests/:requestId/accept',
    {
      config: WRITE,
      schema: {
        operationId: 'acceptInvoiceDiscounting',
        tags,
        params: RequestParams,
        body: z.object({ kfsVersion: z.string().min(1).max(40) }),
        response: { 200: RequestDetailDto },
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
    '/v1/orgs/:orgId/invoice-discounting/requests/:requestId/withdraw',
    {
      config: WRITE,
      schema: {
        operationId: 'withdrawInvoiceDiscounting',
        tags,
        params: RequestParams,
        response: { 200: RequestDto },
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
    '/v1/orgs/:orgId/invoice-discounting/consents/:consentId/revoke',
    {
      config: WRITE,
      schema: {
        operationId: 'revokeInvoiceDiscountingConsent',
        tags,
        params: ConsentParams,
        response: { 200: ConsentDto },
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

  app.get(
    '/admin/orgs/:orgId/invoice-discounting',
    {
      config: STAFF_READ,
      schema: {
        operationId: 'businessInvoiceDiscounting',
        tags,
        params: OrgParams,
        response: {
          200: z.object({
            requests: z.array(RequestDto.omit({ consent: true }).extend({ consentId: z.string() })),
            consents: z.array(ConsentDto),
            /** TP-09: the business's milestone requests (milestone-discounting.md §4). */
            milestoneRequests: z.array(StaffMilestoneRequestDto),
          }),
        },
      },
    },
    async (request) => {
      const { requests, consents, now } = await servicing.forStaff(request.params.orgId);
      const byId = new Map(consents.map((c) => [c.id, c]));
      const stateOf = (c: FinancingConsent): (typeof CONSENT_STATES)[number] =>
        c.revokedAt ? 'revoked' : c.expiresAt <= now ? 'ended' : 'standing';
      return {
        requests: requests
          .filter((r) => r.subjectKind === 'order')
          .map((r) => {
            const consent = byId.get(r.consentId)!;
            const { consent: _omitted, ...rest } = requestOut({
              request: r,
              consent,
              consentState: stateOf(consent),
              coolingOffEndsAt: null,
            });
            return { ...rest, consentId: r.consentId };
          }),
        consents: consents
          .filter((c) => c.purpose === 'invoice_discounting')
          .map((c) => consentOut(c, stateOf(c))),
        milestoneRequests: requests
          .filter((r) => r.subjectKind === 'milestone')
          .map((r) => ({
            id: r.id,
            milestoneId: r.milestoneId!,
            consentId: r.consentId,
            status: r.status,
            label: r.invoiceNumber,
            amountPaise: r.invoicePaise.toString(),
            expectedReleaseAt: r.expectedReleaseAt.toISOString(),
            lender: r.provider,
            declineReason: r.declineReason,
            disbursedAt: iso(r.disbursedAt),
            closedAt: iso(r.closedAt),
            createdAt: r.createdAt.toISOString(),
            consentState: stateOf(byId.get(r.consentId)!),
          })),
      };
    },
  );

  registerStaffAcross(app, servicing);

  // §6: the lender's events, signed over the exact bytes (L7).
  void app.register(async (scope) => {
    scope.removeContentTypeParser(['application/json', 'text/plain']);
    scope.addContentTypeParser(
      ['application/json', 'text/plain'],
      { parseAs: 'string', bodyLimit: MAX_WEBHOOK_BYTES },
      (_request, body, done) => done(null, body),
    );
    (scope as ZodApp).post(
      '/v1/webhooks/invoice-finance/:provider',
      {
        config: { auth: { public: true } },
        schema: {
          operationId: 'receiveInvoiceFinanceWebhook',
          tags: ['webhooks'],
          params: z.object({ provider: z.string().regex(/^[a-z0-9-]{2,30}$/) }),
          response: { 200: z.object({ received: z.literal(true), applied: z.number().int() }) },
        },
      },
      async (request) => {
        const lender = deps.lender;
        if (!lender || lender.name !== request.params.provider) {
          throw new AppError('NOT_FOUND', 404, 'No such provider.');
        }
        const raw = String(request.body ?? '');
        if (!lender.verify(raw, request.headers)) {
          throw new AppError('WEBHOOK_SIGNATURE_INVALID', 401, 'The signature check failed.');
        }
        let events: ReturnType<InvoiceFinancePartner['parse']>;
        try {
          events = lender.parse(raw);
        } catch {
          throw new AppError('WEBHOOK_INVALID', 400, 'The webhook body is not valid.');
        }
        return {
          received: true as const,
          applied: await servicing.onLenderEvents(lender.name, events),
        };
      },
    );
  });
}

/** FG-11: a request as Finance reads it across businesses: whose, of what, and where it stands. */
const StaffAcrossDto = z.object({
  id: z.string(),
  orgId: z.string(),
  subjectKind: z.enum(['order', 'milestone']).describe('A seller order’s invoice or a milestone'),
  orderId: z.string().nullable(),
  milestoneId: z.string().nullable(),
  status: z.enum(INVOICE_REQUEST_STATUSES),
  /** The invoice's number, or the milestone's label, as the lender read it. */
  label: z.string(),
  amountPaise: Paise,
  expectedReleaseAt: When,
  lender: z.string(),
  declineReason: z.string().nullable(),
  consentId: z.string(),
  consentState: z.enum(CONSENT_STATES),
  kfsAcceptedAt: When.nullable(),
  disbursedAt: When.nullable(),
  closedAt: When.nullable(),
  createdAt: When,
  updatedAt: When,
});

const StaffAcrossDetailDto = StaffAcrossDto.extend({
  /** Its consent: to which lender, for which invoice or milestone, sharing what, until when. */
  consent: ConsentDto.omit({ fields: true, orderId: true }).extend({
    subjectId: z.string(),
    fields: z.array(z.string()),
  }),
  /** The lender's key fact statement once it approved (L4); never a declined one. */
  kfs: InvoiceKfs.nullable(),
  kfsShownAt: When.nullable(),
  kfsVersion: z.string().nullable(),
  offerExpiresAt: When.nullable(),
  /** The payment state last sent to the lender under the consent (§4), and when. */
  sharedState: z.string().nullable().describe('The receivable’s state as last sent to the lender'),
  sharedAt: When.nullable(),
});

const stateAt = (c: FinancingConsent, now: Date): (typeof CONSENT_STATES)[number] =>
  c.revokedAt ? 'revoked' : c.expiresAt <= now ? 'ended' : 'standing';

const acrossOut = (
  r: InvoiceRequest,
  consent: FinancingConsent,
  now: Date,
): z.infer<typeof StaffAcrossDto> => ({
  id: r.id,
  orgId: r.orgId,
  subjectKind: r.subjectKind,
  orderId: r.orderId,
  milestoneId: r.milestoneId,
  status: r.status,
  label: r.invoiceNumber,
  amountPaise: r.invoicePaise.toString(),
  expectedReleaseAt: r.expectedReleaseAt.toISOString(),
  lender: r.provider,
  declineReason: r.declineReason,
  consentId: r.consentId,
  consentState: stateAt(consent, now),
  kfsAcceptedAt: iso(r.kfsAcceptedAt),
  disbursedAt: iso(r.disbursedAt),
  closedAt: iso(r.closedAt),
  createdAt: r.createdAt.toISOString(),
  updatedAt: r.updatedAt.toISOString(),
});

/** FG-11: requests a page at a time. */
export const STAFF_PAGE = 50;

/**
 * FG-11 (lender-financing.md §6): Finance's read of every business's requests, invoices and
 * milestones alike, and of one request with its consent and the lender's terms. Read-only, with
 * the per-business read's permission; nothing here acts for the owner or the lender.
 */
function registerStaffAcross(app: ZodApp, servicing: InvoiceServicing): void {
  app.get(
    '/admin/invoice-discounting/requests',
    {
      config: STAFF_READ,
      schema: {
        operationId: 'staffInvoiceDiscountingRequests',
        tags,
        querystring: z.object({
          status: z.enum(INVOICE_REQUEST_STATUSES).optional(),
          kind: z.enum(['order', 'milestone']).optional(),
          /** The page after this request. */
          before: Id('fir').optional(),
        }),
        response: {
          200: z.object({ requests: z.array(StaffAcrossDto), next: z.string().nullable() }),
        },
      },
    },
    async (request) => {
      const { requests, consents, next, now } = await servicing.acrossForStaff({
        ...request.query,
        limit: STAFF_PAGE,
      });
      const byId = new Map(consents.map((c) => [c.id, c]));
      return {
        requests: requests.map((r) => acrossOut(r, byId.get(r.consentId)!, now)),
        next,
      };
    },
  );

  app.get(
    '/admin/invoice-discounting/requests/:requestId',
    {
      config: STAFF_READ,
      schema: {
        operationId: 'staffInvoiceDiscountingRequest',
        tags,
        params: z.object({ requestId: Id('fir') }),
        response: { 200: StaffAcrossDetailDto },
      },
    },
    async (request) => {
      const { request: r, consent, now } = await servicing.oneForStaff(request.params.requestId);
      const state = stateAt(consent, now);
      return {
        ...acrossOut(r, consent, now),
        consent: (({ orderId: subjectId, ...rest }) => ({
          ...rest,
          subjectId,
          fields: [...consent.fields],
        }))(consentOut(consent, state)),
        kfs: showsKfs(r) ? r.kfs : null,
        kfsShownAt: iso(r.kfsShownAt),
        kfsVersion: r.kfsVersion,
        offerExpiresAt: iso(r.offerExpiresAt),
        sharedState: r.sharedState,
        sharedAt: iso(r.sharedAt),
      };
    },
  );
}
