// Working-capital routes (docs/design/working-capital-credit.md §4): a contractor's owners read the
// business's line with the consent shown, apply, and withdraw the consent to share. The business's
// money, so its owners only (`org:money:read`, `org:money:manage`, as procurement). Accepting the
// lender's terms, withdrawing and the statements are the business line's routes (trade-routes.ts);
// paying for materials with the line is procurement's (`payWith: 'trade_credit'`).
import { brand } from '@brand/config';
import type { ZodApp } from '@platform/http';
import { z } from 'zod';
import {
  CREDIT_LINE_MAX_PAISE,
  CREDIT_LINE_MONTHS,
  HISTORY_MONTHS,
  WC_CONSENT_FIELDS,
  WC_CONSENT_VERSION,
  WC_SHARE_EVERY_DAYS,
  wcConsentText,
} from './rules';
import {
  actorOf,
  ApplicationParams,
  applicationOut,
  lenderCallLimit,
  LineDto,
  lineOut,
  OrgParams,
  AmountPaise,
  TradeApplicationDto,
} from './trade-routes';
import type { WorkingCapital } from './working-capital';

const READ = {
  auth: { permission: 'org:money:read', kinds: ['user'], orgScoped: true },
} as const;
const MANAGE = {
  auth: { permission: 'org:money:manage', kinds: ['user'], orgScoped: true },
} as const;
const tags = ['working-capital'];

const OverviewDto = z.object({
  /** A lender is configured and the business is a verified contractor. */
  offered: z.boolean(),
  lender: z.string().nullable(),
  business: z.object({ orgId: z.string(), legalName: z.string() }).nullable(),
  /** The most limit one may ask for, and the line's term. */
  maxPaise: z.string(),
  tenureMonths: z.number().int(),
  /** WC1, WC2: what an owner agrees to before applying, and how often it is sent again. */
  consent: z.object({
    version: z.string(),
    text: z.string(),
    fields: z.array(z.enum(WC_CONSENT_FIELDS)),
    historyMonths: z.number().int(),
    shareEveryDays: z.number().int(),
  }),
  /** The business's applications of either product (one line per business). */
  applications: z.array(TradeApplicationDto),
  /** The accepted line as the lender reports it; null without one or while it cannot be read. */
  line: LineDto.nullable(),
  lineUnavailable: z.boolean(),
});

export function registerWorkingCapitalRoutes(
  app: ZodApp,
  wc: WorkingCapital,
  lenderCallsPerMinute?: number,
): void {
  // PAY-4: applying and withdrawing the consent both call the lender.
  const LENDER_CALL = { ...MANAGE, rateLimit: lenderCallLimit(lenderCallsPerMinute) };
  app.get(
    '/v1/orgs/:orgId/working-capital',
    {
      config: READ,
      schema: {
        operationId: 'myWorkingCapital',
        tags,
        params: OrgParams,
        response: { 200: OverviewDto },
      },
    },
    async (request) => {
      const view = await wc.overview(request.params.orgId);
      return {
        offered: view.offered,
        lender: view.lender,
        business: view.account,
        maxPaise: CREDIT_LINE_MAX_PAISE.toString(),
        tenureMonths: CREDIT_LINE_MONTHS,
        consent: {
          version: WC_CONSENT_VERSION,
          text: wcConsentText(brand.names.product, view.lender ?? 'the lender'),
          fields: [...WC_CONSENT_FIELDS],
          historyMonths: HISTORY_MONTHS,
          shareEveryDays: WC_SHARE_EVERY_DAYS,
        },
        applications: view.applications.map(applicationOut),
        line: lineOut(view),
        lineUnavailable: view.lineUnavailable,
      };
    },
  );

  app.post(
    '/v1/orgs/:orgId/working-capital/applications',
    {
      config: LENDER_CALL,
      schema: {
        operationId: 'applyForWorkingCapital',
        tags,
        params: OrgParams,
        body: z.object({
          /** The limit asked for, at most ₹1 crore. */
          amountPaise: AmountPaise,
          /** WC1: the owner's consent to the version shown. */
          consent: z.object({ accepted: z.literal(true), version: z.string().min(1).max(40) }),
        }),
        response: { 201: TradeApplicationDto },
      },
    },
    async (request, reply) => {
      const view = await wc.apply(actorOf(request), request.params.orgId, {
        amountPaise: BigInt(request.body.amountPaise),
        consent: request.body.consent,
      });
      return reply.code(201).send(applicationOut(view));
    },
  );

  app.post(
    '/v1/orgs/:orgId/working-capital/applications/:applicationId/consent/withdraw',
    {
      config: LENDER_CALL,
      schema: {
        operationId: 'withdrawWorkingCapitalConsent',
        tags,
        params: ApplicationParams,
        response: { 200: TradeApplicationDto },
      },
    },
    async (request) =>
      applicationOut(
        await wc.withdrawConsent(
          actorOf(request),
          request.params.orgId,
          request.params.applicationId,
        ),
      ),
  );
}
