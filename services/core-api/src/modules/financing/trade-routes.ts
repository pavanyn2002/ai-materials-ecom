// Trade credit routes (docs/design/trade-credit.md §5): a trade account's owners read the
// business's credit line, apply with the consent shown, accept the lender's key fact statement or
// withdraw, and read the lender's statements. The business's money, so its owners only
// (`org:money:read` and `org:money:manage`, as its trade statement). Paying with the line is the
// checkout's (`POST /v1/checkouts` with `payWith: 'trade_credit'`). Accepting, withdrawing and the
// statements act on the business's line whichever product it is (working-capital-credit.md §4).
import { brand } from '@brand/config';
import { requirePrincipal } from '@platform/authz';
import type { FastifyRequest, ZodApp } from '@platform/http';
import { AppError } from '@platform/kernel';
import { z } from 'zod';
import { KeyFactStatement, type CreditLine } from './lending';
import {
  APPLICATION_STATUSES,
  CREDIT_LINE_MAX_PAISE,
  CREDIT_LINE_MONTHS,
  DISBURSAL_STATUSES,
  HISTORY_MONTHS,
  TRADE_CONSENT_FIELDS,
  TRADE_CONSENT_VERSION,
  tradeConsentText,
} from './rules';
import type { TradeApplicationView, TradeCredit } from './trade-credit';

const READ = {
  auth: { permission: 'org:money:read', kinds: ['user'], orgScoped: true },
} as const;
const MANAGE = {
  auth: { permission: 'org:money:manage', kinds: ['user'], orgScoped: true },
} as const;
const tags = ['trade-credit'];

const Id = (prefix: string) => z.string().regex(new RegExp(`^${prefix}_[0-9A-HJKMNP-TV-Z]{26}$`));
export const OrgParams = z.object({ orgId: Id('org') });
export const ApplicationParams = OrgParams.extend({ applicationId: Id('fin') });
export const AmountPaise = z.string().regex(/^[1-9]\d{0,13}$/, 'positive whole paise');
const When = z.iso.datetime();
const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

const DrawdownDto = z.object({
  id: z.string(),
  checkoutId: z.string(),
  amountPaise: z.string(),
  status: z.enum(DISBURSAL_STATUSES),
  failureReason: z.string().nullable(),
  createdAt: When,
});

export const TradeApplicationDto = z.object({
  id: z.string(),
  /** A trade credit line (R2-20) or a contractor's working-capital line (R3-08). */
  product: z.enum(['credit_line', 'working_capital']),
  status: z.enum(APPLICATION_STATUSES),
  /** The limit asked for. */
  amountPaise: z.string(),
  tenureMonths: z.number().int(),
  consentVersion: z.string(),
  consentedAt: When,
  /** When the lender last received the consented data (working-capital-credit.md WC2). */
  sharedAt: When.nullable(),
  /** The consent withdrawn: nothing is sent after it (WC2). */
  consentWithdrawnAt: When.nullable(),
  /** The lender's own journey (its KYC), when it gave one. */
  continueUrl: z.string().nullable(),
  /** The limit the lender sanctioned. */
  sanctionedPaise: z.string().nullable(),
  /** The lender's key fact statement, shown before acceptance (compliance note §2.9). */
  kfs: KeyFactStatement.nullable(),
  offerExpiresAt: When.nullable(),
  kfsAcceptedAt: When.nullable(),
  declineReason: z.string().nullable(),
  /** The checkouts the lender paid (or is paying) from this line. */
  drawdowns: z.array(DrawdownDto),
  createdAt: When,
});

export const LineDto = z.object({
  /** The lender's figures (TC6): {Brand} keeps none of them. */
  limitPaise: z.string(),
  outstandingPaise: z.string(),
  availablePaise: z.string(),
  /** Drawdowns asked for whose money has not reached the order yet. */
  onTheWayPaise: z.string(),
  /** What a checkout can pay with it now (TC5). */
  leftToUsePaise: z.string(),
  nextDue: z.object({ amountPaise: z.string(), dueOn: Day }).nullable(),
  repayments: z.array(z.object({ ref: z.string(), amountPaise: z.string(), paidOn: Day })),
});

const OverviewDto = z.object({
  /** A lender is configured and the business is a verified trade account. */
  offered: z.boolean(),
  lender: z.string().nullable(),
  business: z.object({ orgId: z.string(), legalName: z.string() }).nullable(),
  /** The most limit one may ask for, and the line's term. */
  maxPaise: z.string(),
  tenureMonths: z.number().int(),
  /** TC1: what the owner agrees to before applying. */
  consent: z.object({
    version: z.string(),
    text: z.string(),
    fields: z.array(z.enum(TRADE_CONSENT_FIELDS)),
    historyMonths: z.number().int(),
  }),
  applications: z.array(TradeApplicationDto),
  /** The accepted line as the lender reports it; null without one or while it cannot be read. */
  line: LineDto.nullable(),
  lineUnavailable: z.boolean(),
});

const StatementDto = z.object({
  ref: z.string(),
  from: Day,
  to: Day,
  openingPaise: z.string(),
  drawnPaise: z.string(),
  repaidPaise: z.string(),
  closingPaise: z.string(),
  dueOn: Day.nullable(),
  /** The lender's own copy, an https link only. */
  documentUrl: z.string().nullable(),
});

const iso = (d: Date | null) => d?.toISOString() ?? null;
const httpsOnly = (value: string | null): string | null => {
  if (!value) return null;
  try {
    return new URL(value).protocol === 'https:' ? value : null;
  } catch {
    return null;
  }
};

export const applicationOut = (v: TradeApplicationView): z.infer<typeof TradeApplicationDto> => ({
  id: v.application.id,
  // Only business lines are listed here: a project loan is never a trade account's.
  product: v.application.product === 'working_capital' ? 'working_capital' : 'credit_line',
  status: v.application.status,
  amountPaise: v.application.amountPaise.toString(),
  tenureMonths: v.application.tenureMonths,
  consentVersion: v.application.consentVersion,
  consentedAt: v.application.consentedAt.toISOString(),
  sharedAt: iso(v.application.sharedAt),
  consentWithdrawnAt: iso(v.application.consentWithdrawnAt),
  continueUrl: httpsOnly(v.application.continueUrl),
  sanctionedPaise: v.application.sanctionedPaise?.toString() ?? null,
  kfs: v.application.kfs,
  offerExpiresAt: iso(v.application.offerExpiresAt),
  kfsAcceptedAt: iso(v.application.kfsAcceptedAt),
  declineReason: v.application.declineReason,
  drawdowns: v.drawdowns.map((d) => ({
    id: d.id,
    // A trade line's drawdowns each pay a checkout (milestones are project loans').
    checkoutId: d.checkoutId!,
    amountPaise: d.amountPaise.toString(),
    status: d.status,
    failureReason: d.failureReason,
    createdAt: d.createdAt.toISOString(),
  })),
  createdAt: v.application.createdAt.toISOString(),
});

/** The accepted line as the lender reports it, with what is on its way and left to use (TC5). */
export const lineOut = (view: {
  line: CreditLine | null;
  onTheWayPaise: bigint;
  leftToUsePaise: bigint;
}): z.infer<typeof LineDto> | null =>
  view.line
    ? {
        limitPaise: view.line.limitPaise.toString(),
        outstandingPaise: view.line.outstandingPaise.toString(),
        availablePaise: view.line.availablePaise.toString(),
        onTheWayPaise: view.onTheWayPaise.toString(),
        leftToUsePaise: view.leftToUsePaise.toString(),
        nextDue: view.line.nextDue
          ? {
              amountPaise: view.line.nextDue.amountPaise.toString(),
              dueOn: view.line.nextDue.dueOn,
            }
          : null,
        repayments: view.line.repayments.map((r) => ({
          ref: r.ref,
          amountPaise: r.amountPaise.toString(),
          paidOn: r.paidOn,
        })),
      }
    : null;

export const actorOf = (request: FastifyRequest) => {
  const principal = requirePrincipal(request);
  if (principal.kind !== 'user') throw new AppError('FORBIDDEN', 403, 'For a business’s owners.');
  return { type: 'user' as const, id: principal.userId, requestId: request.id };
};

/** PAY-4: the applications and consent withdrawals a person may send the lender a minute. */
export const LENDER_CALLS_PER_MINUTE = 10;

/**
 * PAY-4: the routes that call the lender, per person, not per address. A retry of the same ask is
 * sent again without counting against the business's daily allowance (F4), so this limit is what
 * bounds the lender calls one person can cause. `max` is raised only by tests.
 */
export const lenderCallLimit = (max = LENDER_CALLS_PER_MINUTE) => ({
  max,
  timeWindow: '1 minute',
  keyGenerator: (request: FastifyRequest) => {
    const principal = request.principal as { userId?: string } | null;
    return principal?.userId ? `lender:${principal.userId}` : request.ip;
  },
});

export function registerTradeCreditRoutes(
  app: ZodApp,
  trade: TradeCredit,
  lenderCallsPerMinute?: number,
): void {
  const APPLY = { ...MANAGE, rateLimit: lenderCallLimit(lenderCallsPerMinute) };
  app.get(
    '/v1/orgs/:orgId/trade-credit',
    {
      config: READ,
      schema: {
        operationId: 'myTradeCredit',
        tags,
        params: OrgParams,
        response: { 200: OverviewDto },
      },
    },
    async (request) => {
      const view = await trade.overview(request.params.orgId);
      const lender = view.lender ?? 'the lender';
      return {
        offered: view.offered,
        lender: view.lender,
        business: view.account,
        maxPaise: CREDIT_LINE_MAX_PAISE.toString(),
        tenureMonths: CREDIT_LINE_MONTHS,
        consent: {
          version: TRADE_CONSENT_VERSION,
          text: tradeConsentText(brand.names.product, lender),
          fields: [...TRADE_CONSENT_FIELDS],
          historyMonths: HISTORY_MONTHS,
        },
        applications: view.applications.map(applicationOut),
        line: lineOut(view),
        lineUnavailable: view.lineUnavailable,
      };
    },
  );

  app.post(
    '/v1/orgs/:orgId/trade-credit/applications',
    {
      config: APPLY,
      schema: {
        operationId: 'applyForTradeCredit',
        tags,
        params: OrgParams,
        body: z.object({
          /** The limit asked for, at most ₹1 crore. */
          amountPaise: AmountPaise,
          /** TC1: the owner's consent to the version shown. */
          consent: z.object({ accepted: z.literal(true), version: z.string().min(1).max(40) }),
        }),
        response: { 201: TradeApplicationDto },
      },
    },
    async (request, reply) => {
      const view = await trade.apply(actorOf(request), request.params.orgId, {
        amountPaise: BigInt(request.body.amountPaise),
        consent: request.body.consent,
      });
      return reply.code(201).send(applicationOut(view));
    },
  );

  app.post(
    '/v1/orgs/:orgId/trade-credit/applications/:applicationId/accept',
    {
      config: MANAGE,
      schema: {
        operationId: 'acceptTradeCredit',
        tags,
        params: ApplicationParams,
        body: z.object({ kfsVersion: z.string().min(1).max(40) }),
        response: { 200: TradeApplicationDto },
      },
    },
    async (request) =>
      applicationOut(
        await trade.accept(
          actorOf(request),
          request.params.orgId,
          request.params.applicationId,
          request.body.kfsVersion,
        ),
      ),
  );

  app.post(
    '/v1/orgs/:orgId/trade-credit/applications/:applicationId/withdraw',
    {
      config: MANAGE,
      schema: {
        operationId: 'withdrawTradeCredit',
        tags,
        params: ApplicationParams,
        response: { 200: TradeApplicationDto },
      },
    },
    async (request) =>
      applicationOut(
        await trade.withdraw(actorOf(request), request.params.orgId, request.params.applicationId),
      ),
  );

  app.get(
    '/v1/orgs/:orgId/trade-credit/statements',
    {
      config: READ,
      schema: {
        operationId: 'myTradeCreditStatements',
        tags,
        params: OrgParams,
        response: { 200: z.object({ statements: z.array(StatementDto) }) },
      },
    },
    async (request) => ({
      statements: (await trade.statements(request.params.orgId)).map((s) => ({
        ref: s.ref,
        from: s.from,
        to: s.to,
        openingPaise: s.openingPaise.toString(),
        drawnPaise: s.drawnPaise.toString(),
        repaidPaise: s.repaidPaise.toString(),
        closingPaise: s.closingPaise.toString(),
        dueOn: s.dueOn,
        documentUrl: httpsOnly(s.documentUrl),
      })),
    }),
  );
}
