// Releases, auto-release schedules, payouts, sub-merchants and tax summaries
// (payments-ledger.md §6). Release and onboarding are idempotent on the hold and the party.
import { Paise, type ZodApp } from '@platform/http';
import { idSchema, MoneyWire } from '@platform/kernel';
import { z } from 'zod';
import { SUB_MERCHANT_STATUSES } from '../db/schema';
import { LEVY_CODE, RETURN_COLUMN } from '../invoices/levies';
import { breakdownFromWire, type BreakdownWire } from '../releases/breakdown';
import { payoutMachine, type Payout, type PayoutService } from '../releases/payouts';
import type { ReleaseService } from '../releases/releases';
import type { SubMerchant, SubMerchantService } from '../releases/submerchants';
import { labourLevyFromWire } from '../releases/labour-levies';
import { HEAD_CODE, withholdingFromWire } from '../releases/withholding';
import { actor, HoldDto, holdOut, Id, IdempotencyHeaders, iso, PaiseInput, wire } from './dto';

export interface ReleaseRouteDeps {
  releases: ReleaseService;
  payouts: PayoutService;
  subMerchants: SubMerchantService;
}

const STAFF_OR_SERVICE = ['staff', 'service'] as const;
const HoldParams = z.object({ holdId: Id });

/** Pricing's numbers; the ledger checks the arithmetic, never the rates (§5). */
const BreakdownInput = z.object({
  payeeRef: idSchema('org'),
  payeeKind: z.enum(['vendor', 'seller']),
  gstClassification: z.enum(['registered', 'unregistered']),
  supplyPaise: PaiseInput,
  /** Excluding GST; required for registered payees (invoices-and-tax.md §2). */
  supplyTaxablePaise: Paise.optional(),
  gst95Paise: Paise.default('0'),
  platformFeePaise: Paise.default('0'),
  platformFeeGstPaise: Paise.default('0'),
  commissionPaise: Paise.default('0'),
  commissionGstPaise: Paise.default('0'),
  tdsPaise: Paise.default('0'),
  tdsExemptReason: z.enum(['below_5_lakh_individual']).optional(),
  tcsCgstPaise: Paise.default('0'),
  tcsSgstPaise: Paise.default('0'),
  tcsIgstPaise: Paise.default('0'),
  customerStateCode: z
    .string()
    .regex(/^\d{2}$/)
    .optional(),
  payeeStateCode: z
    .string()
    .regex(/^\d{2}$/)
    .optional(),
  serviceSacCode: z
    .string()
    .regex(/^\d{4,8}$/)
    .optional(),
  /** A registered vendor's GSTIN and legal name, from Network: its tax invoice is issued too. */
  supplierGstin: z
    .string()
    .regex(/^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/)
    .optional(),
  supplierName: z.string().trim().min(1).max(200).optional(),
  /** Its registered business address from Network, printed on the invoice (Rule 46). */
  supplierAddress: z.string().trim().min(10).max(400).optional(),
  /**
   * An unregistered vendor's legal name, from Network: {Brand}'s s.9(5) invoice names who
   * provided the service (consumer-protection-2026.md CP4). Unregistered payees only.
   */
  serviceProviderName: z.string().trim().min(1).max(200).optional(),
  /**
   * The platform's fee when it is not the platform fee (a marketplace order's freight,
   * marketplace-orders.md Q6): its invoice's SAC and description.
   */
  platformFeeSacCode: z
    .string()
    .regex(/^\d{4,8}$/)
    .optional(),
  platformFeeDescription: z.string().trim().min(3).max(120).optional(),
  /** The settings rows Pricing used (configuration.md C3), kept with the release. */
  settingRefs: z
    .array(
      z.object({
        key: z.string().max(100),
        rowId: z.string().max(40).nullable(),
        value: z.unknown(),
        /** The scope it was read in: a withholding head's rate at `head:<code>`. */
        scope: z.string().max(60).optional(),
      }),
    )
    // Room for each labour levy's rows while it is on (TC-07).
    .max(80)
    .optional(),
  /**
   * Each withholding head's amount (adaptability.md §4.3), beside the old fields, which must
   * equal ECOM_TDS and GST_TCS. Left out (a caller from before heads): the old fields are those
   * two heads. A head Payments cannot post is held for Finance.
   */
  withholdings: z
    .array(
      z.object({
        head: z.string().regex(HEAD_CODE),
        basePaise: Paise,
        rateBps: z
          .string()
          .regex(/^(0|[1-9]\d{0,5})$/)
          .optional(),
        amountPaise: Paise,
        cgstPaise: Paise.optional(),
        sgstPaise: Paise.optional(),
        igstPaise: Paise.optional(),
        exemptReason: z
          .string()
          .regex(/^[a-z][a-z0-9_]{1,59}$/)
          .optional(),
      }),
    )
    .max(20)
    .optional(),
  /**
   * The supply's levies besides GST by code (adaptability.md §4.2, R3-16): a registered
   * supplier's within `supplyPaise`, a s.9(5) supply's {Brand}'s on top of it. Left out without
   * one, as before levies.
   */
  levies: z
    .array(
      z.object({
        code: z.string().regex(LEVY_CODE),
        label: z.string().trim().min(1).max(40),
        returnColumn: z.string().regex(RETURN_COLUMN),
        amountPaise: Paise,
      }),
    )
    .max(20)
    .optional(),
  /**
   * TC-07: each labour levy on the release (adaptability.md §4.3.1), its rate on its base and who
   * bears it. Left out while every levy is off; while one is on, it must be here wherever it
   * falls, or the release is refused.
   */
  labourLevies: z
    .array(
      z.object({
        head: z.string().regex(HEAD_CODE),
        basePaise: Paise,
        rateBps: z.string().regex(/^(0|[1-9]\d{0,4})$/),
        amountPaise: Paise,
        bearer: z.enum(['platform', 'vendor']),
      }),
    )
    .max(20)
    .optional(),
  /** TC-07: the release's service and payee as the levies were priced; only while one is on. */
  labourLevyScope: z
    .object({
      serviceCode: z.string().regex(/^[a-z][a-z0-9_-]{1,39}$/),
      payeeIndividual: z.boolean(),
    })
    .optional(),
});

const toBreakdown = ({
  settingRefs,
  withholdings,
  levies,
  labourLevies,
  labourLevyScope,
  ...input
}: z.infer<typeof BreakdownInput>) => ({
  ...breakdownFromWire(input as BreakdownWire),
  ...(settingRefs?.length ? { settingRefs } : {}),
  ...(withholdings ? { withholdings: withholdings.map(withholdingFromWire) } : {}),
  ...(levies?.length
    ? { levies: levies.map((l) => ({ ...l, amountPaise: BigInt(l.amountPaise) })) }
    : {}),
  ...(labourLevies?.length ? { labourLevies: labourLevies.map(labourLevyFromWire) } : {}),
  ...(labourLevyScope ? { labourLevyScope } : {}),
});

const PayoutDto = z.object({
  id: z.string(),
  holdId: z.string(),
  payeeRef: z.string(),
  payeeKind: z.enum(['vendor', 'seller']),
  amount: MoneyWire,
  status: z.enum(payoutMachine.states),
  /** The aggregator's transfer, for cross-checking on its dashboard. */
  providerTransferRef: z.string().nullable(),
  /** The bank's reference (UTR) of the credit to the payee, once settled, where reported (M3). */
  utr: z.string().nullable(),
  attempts: z.number().int(),
  retries: z.number().int(),
  failureCode: z.string().nullable(),
  /** Why the last instruction did not go through, or why the payout waits for its payee. */
  lastError: z.string().nullable(),
  /** A Finance person asked to retry this failed payout; another approves (SVC-8). */
  retryRequestedBy: z.string().nullable(),
  retryRequestedAt: z.iso.datetime().nullable(),
  instructedAt: z.iso.datetime().nullable(),
  settledAt: z.iso.datetime().nullable(),
  createdAt: z.iso.datetime(),
});

const payoutOut = (p: Payout): z.infer<typeof PayoutDto> => ({
  id: p.id,
  holdId: p.holdId,
  payeeRef: p.payeeRef,
  payeeKind: p.payeeKind,
  amount: wire(p.amountPaise),
  status: p.status,
  providerTransferRef: p.providerTransferRef,
  utr: p.utr,
  attempts: p.attempts,
  retries: p.retries,
  failureCode: p.failureCode,
  lastError: p.lastError,
  retryRequestedBy: p.retryRequestedBy,
  retryRequestedAt: iso(p.retryRequestedAt),
  instructedAt: iso(p.instructedAt),
  settledAt: iso(p.settledAt),
  createdAt: p.createdAt.toISOString(),
});

const SubMerchantDto = z.object({
  id: z.string(),
  partyRef: z.string(),
  partyKind: z.enum(['vendor', 'seller']),
  /** The aggregator's view of the account. */
  status: z.enum(SUB_MERCHANT_STATUSES),
  /** The aggregator's linked account, for cross-checking on its dashboard. */
  providerAccountRef: z.string(),
  bankLast4: z.string(),
  /** The PAN's last four characters; the PAN itself is sealed (SVC-13). */
  panLast4: z.string(),
  gstClassification: z.enum(['registered', 'unregistered']),
  gstin: z.string().nullable(),
  /** Set when Vendor Network said the party's details changed: nothing new is paid to it. */
  outdatedAt: z.iso.datetime().nullable(),
  activatedAt: z.iso.datetime().nullable(),
  createdAt: z.iso.datetime(),
});

const subMerchantOut = (s: SubMerchant): z.infer<typeof SubMerchantDto> => ({
  id: s.id,
  partyRef: s.partyRef,
  partyKind: s.partyKind,
  status: s.status,
  providerAccountRef: s.providerAccountRef,
  bankLast4: s.bankLast4,
  panLast4: s.panLast4,
  gstClassification: s.gstClassification,
  gstin: s.gstin,
  outdatedAt: iso(s.outdatedAt),
  activatedAt: iso(s.activatedAt),
  createdAt: s.createdAt.toISOString(),
});

/** What the aggregator is told; the party is the path's on a replacement. */
const KycFields = z.object({
  partyKind: z.enum(['vendor', 'seller']),
  businessType: z.enum([
    'individual',
    'proprietorship',
    'partnership',
    'private_limited',
    'public_limited',
    'llp',
    'trust',
    'society',
  ]),
  legalName: z.string().trim().min(2).max(200),
  pan: z.string().regex(/^[A-Z]{5}\d{4}[A-Z]$/, 'a PAN'),
  gstin: z
    .string()
    .regex(/^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/, 'a GSTIN')
    .optional(),
  gstClassification: z.enum(['registered', 'unregistered']),
  email: z.email(),
  phone: z
    .string()
    .regex(/^\+?\d{8,15}$/, 'a phone number')
    .optional(),
  bank: z.object({
    accountNumber: z.string().regex(/^\d{9,18}$/, 'a bank account number'),
    ifsc: z.string().regex(/^[A-Z]{4}0[A-Z0-9]{6}$/, 'an IFSC'),
    holderName: z.string().trim().min(2).max(200),
  }),
});

/** A GSTIN for registered payees, and only for them. */
const hasGstinIfRegistered = (v: { gstClassification: string; gstin?: string | undefined }) =>
  (v.gstClassification === 'registered') === (v.gstin !== undefined);
const GSTIN_RULE = {
  path: ['gstin'],
  message: 'a GSTIN is required for registered payees and only for them',
};

const SubMerchantInput = KycFields.extend({ partyRef: idSchema('org') }).refine(
  hasGstinIfRegistered,
  GSTIN_RULE,
);
const ReplacementInput = KycFields.refine(hasGstinIfRegistered, GSTIN_RULE);
const PartyParams = z.object({ partyRef: Id });

export function registerReleaseRoutes(app: ZodApp, deps: ReleaseRouteDeps): void {
  const { releases, payouts, subMerchants } = deps;

  app.post(
    '/v1/holds/:holdId/release',
    {
      // Only the service that owns the hold's purpose releases it, with Pricing's breakdown; no
      // staff route pays a hold out (R1-52). The payee is checked against the hold.
      config: { auth: { permission: 'payments:hold:release', kinds: ['service'] } },
      schema: {
        operationId: 'releaseHold',
        tags: ['releases'],
        params: HoldParams,
        body: BreakdownInput,
        response: { 200: z.object({ hold: HoldDto, payouts: z.array(PayoutDto) }) },
      },
    },
    async (request) => {
      const result = await releases.release(
        request.params.holdId,
        toBreakdown(request.body),
        actor(request),
      );
      return { hold: holdOut(result.hold), payouts: result.payouts.map(payoutOut) };
    },
  );

  // FG-12 (money-edges.md M1): the accepted part of an order released while the rest stays held
  // under the caller's own dispute. Only the hold's owning service; by Idempotency-Key.
  app.post(
    '/v1/holds/:holdId/release-part',
    {
      config: { auth: { permission: 'payments:hold:release', kinds: ['service'] } },
      schema: {
        operationId: 'releaseHoldPart',
        tags: ['releases'],
        params: HoldParams,
        headers: IdempotencyHeaders,
        body: z.object({
          /** The caller's own dispute that keeps the rest held; any other open dispute refuses. */
          disputeRef: z.string().min(1).max(64),
          breakdown: BreakdownInput,
        }),
        response: {
          200: z.object({
            hold: HoldDto,
            /** The part's number on the hold, from 1. */
            part: z.number().int(),
            released: MoneyWire,
            payouts: z.array(PayoutDto),
          }),
        },
      },
    },
    async (request) => {
      const result = await releases.releasePart(
        request.params.holdId,
        toBreakdown(request.body.breakdown),
        request.body.disputeRef,
        actor(request),
        request.headers['idempotency-key'],
      );
      return {
        hold: holdOut(result.hold),
        part: result.part,
        released: wire(result.releasedPaise),
        payouts: result.payouts.map(payoutOut),
      };
    },
  );

  app.get(
    '/v1/holds/:holdId/parts',
    {
      config: { auth: { permission: 'payments:hold:read', kinds: STAFF_OR_SERVICE } },
      schema: {
        operationId: 'listHoldParts',
        tags: ['releases'],
        params: HoldParams,
        response: {
          200: z.object({
            parts: z.array(
              z.object({
                part: z.number().int(),
                payeeRef: z.string(),
                released: MoneyWire,
                supply: MoneyWire,
                releasedAt: z.iso.datetime(),
              }),
            ),
          }),
        },
      },
    },
    async (request) => ({
      parts: (await releases.partsOf(request.params.holdId)).map((p) => ({
        part: p.part,
        payeeRef: p.payeeRef,
        released: wire(p.releasedPaise),
        supply: wire(p.supplyPaise),
        releasedAt: p.releasedAt.toISOString(),
      })),
    }),
  );

  app.patch(
    '/v1/holds/:holdId/auto-release',
    {
      config: { auth: { permission: 'payments:hold:schedule', kinds: ['service'] } },
      schema: {
        operationId: 'scheduleAutoRelease',
        tags: ['releases'],
        params: HoldParams,
        body: z.object({ autoReleaseAt: z.iso.datetime(), breakdown: BreakdownInput }),
        response: { 200: HoldDto },
      },
    },
    async (request) =>
      holdOut(
        await releases.schedule(
          request.params.holdId,
          new Date(request.body.autoReleaseAt),
          toBreakdown(request.body.breakdown),
          actor(request),
        ),
      ),
  );

  // A retry sends money again, so it takes two Finance people (SVC-8): one asks, another approves.
  const RETRY = { auth: { permission: 'finance:payout:retry', kinds: ['staff'] } } as const;
  const PayoutParams = z.object({ payoutId: Id });

  app.post(
    '/v1/payouts/:payoutId/retry',
    {
      config: RETRY,
      schema: {
        operationId: 'retryPayout',
        summary: 'Ask to retry a failed payout; a second Finance person approves it',
        tags: ['releases'],
        params: PayoutParams,
        response: { 200: PayoutDto },
      },
    },
    async (request) =>
      payoutOut(await payouts.requestRetry(request.params.payoutId, actor(request))),
  );

  app.post(
    '/v1/payouts/:payoutId/retry/approve',
    {
      config: RETRY,
      schema: {
        operationId: 'approvePayoutRetry',
        tags: ['releases'],
        params: PayoutParams,
        response: { 200: PayoutDto },
      },
    },
    async (request) =>
      payoutOut(await payouts.approveRetry(request.params.payoutId, actor(request))),
  );

  app.post(
    '/v1/payouts/:payoutId/retry/reject',
    {
      config: RETRY,
      schema: {
        operationId: 'rejectPayoutRetry',
        tags: ['releases'],
        params: PayoutParams,
        body: z.object({ note: z.string().trim().min(3).max(500) }),
        response: { 200: PayoutDto },
      },
    },
    async (request) =>
      payoutOut(
        await payouts.rejectRetry(request.params.payoutId, request.body.note, actor(request)),
      ),
  );

  app.get(
    '/v1/payouts',
    {
      config: { auth: { permission: 'payments:hold:read', kinds: ['staff'] } },
      schema: {
        operationId: 'listPayouts',
        tags: ['releases'],
        querystring: z.object({
          status: z.enum(['pending', 'instructed', 'settled', 'failed']).optional(),
          payeeRef: Id.optional(),
        }),
        response: { 200: z.object({ payouts: z.array(PayoutDto) }) },
      },
    },
    async (request) => ({ payouts: (await payouts.list(request.query)).map(payoutOut) }),
  );

  app.get(
    '/v1/holds/:holdId/payouts',
    {
      config: { auth: { permission: 'payments:hold:read', kinds: STAFF_OR_SERVICE } },
      schema: {
        operationId: 'listHoldPayouts',
        tags: ['releases'],
        params: HoldParams,
        response: { 200: z.object({ payouts: z.array(PayoutDto) }) },
      },
    },
    async (request) => ({
      payouts: (await payouts.listForHold(request.params.holdId)).map(payoutOut),
    }),
  );

  // A seller's statement after release (seller-hub.md §4): what the hold was released with, as
  // Pricing sent it, and the payouts it made. The hold itself is empty by then.
  app.get(
    '/v1/holds/:holdId/release',
    {
      config: { auth: { permission: 'payments:hold:read', kinds: STAFF_OR_SERVICE } },
      schema: {
        operationId: 'getHoldRelease',
        tags: ['releases'],
        params: HoldParams,
        response: {
          200: z.object({
            breakdown: z.record(z.string(), z.string()),
            releasedAt: z.string(),
            payouts: z.array(PayoutDto),
          }),
        },
      },
    },
    async (request) => {
      const { holdId } = request.params;
      const [{ lines, releasedAt }, paid] = await Promise.all([
        releases.breakdownOf(holdId),
        payouts.listForHold(holdId),
      ]);
      return {
        breakdown: lines,
        releasedAt: releasedAt.toISOString(),
        payouts: paid.map(payoutOut),
      };
    },
  );

  app.get(
    '/v1/parties/:partyRef/tax-summary',
    {
      // Totals only (Pricing's 194-O threshold); the returns with PANs are Finance's (SVC-13).
      config: { auth: { permission: 'payments:tax:summary', kinds: STAFF_OR_SERVICE } },
      schema: {
        operationId: 'getPartyTaxSummary',
        tags: ['releases'],
        params: z.object({ partyRef: Id }),
        querystring: z.object({
          fy: z
            .string()
            .regex(/^\d{4}-\d{2}$/)
            .optional(),
        }),
        response: {
          200: z.object({
            partyRef: z.string(),
            financialYear: z.string(),
            gross: MoneyWire,
            tds: MoneyWire,
            tcs: MoneyWire,
            /**
             * The year by withholding head (adaptability.md §4.3): ECOM_TDS and GST_TCS equal
             * `tds` and `tcs`; a head added since is here only.
             */
            withholdings: z.array(
              z.object({
                head: z.string(),
                gross: MoneyWire,
                base: MoneyWire,
                withheld: MoneyWire,
              }),
            ),
          }),
        },
      },
    },
    async (request) => {
      const fy = request.query.fy ?? releases.currentFinancialYear();
      const [totals, heads] = await Promise.all([
        releases.taxSummary(request.params.partyRef, fy),
        releases.withholdingTotals(request.params.partyRef, fy),
      ]);
      return {
        partyRef: totals.partyRef,
        financialYear: totals.financialYear,
        gross: wire(totals.grossPaise),
        tds: wire(totals.tdsPaise),
        tcs: wire(totals.tcsPaise),
        withholdings: heads.map((h) => ({
          head: h.head,
          gross: wire(h.grossPaise),
          base: wire(h.basePaise),
          withheld: wire(h.withheldPaise),
        })),
      };
    },
  );

  app.post(
    '/v1/sub-merchants',
    {
      config: { auth: { permission: 'payments:submerchant:create', kinds: ['service'] } },
      schema: {
        operationId: 'onboardSubMerchant',
        tags: ['releases'],
        body: SubMerchantInput,
        response: { 201: SubMerchantDto },
      },
    },
    async (request, reply) => {
      const created = await subMerchants.onboard(request.body, actor(request));
      return reply.code(201).send(subMerchantOut(created));
    },
  );

  app.get(
    '/v1/sub-merchants/:partyRef',
    {
      config: { auth: { permission: 'payments:submerchant:read', kinds: STAFF_OR_SERVICE } },
      schema: {
        operationId: 'getSubMerchant',
        summary: "The party's open sub-merchant",
        tags: ['releases'],
        params: PartyParams,
        response: { 200: SubMerchantDto },
      },
    },
    async (request) => subMerchantOut(await subMerchants.get(request.params.partyRef)),
  );

  // Vendor Network keeps the party's details; it onboards, outdates and replaces (SVC-17).
  const ONBOARDING = {
    auth: { permission: 'payments:submerchant:create', kinds: ['service'] },
  } as const;
  const OrgParams = z.object({ partyRef: idSchema('org') });

  app.post(
    '/v1/sub-merchants/:partyRef/outdated',
    {
      config: ONBOARDING,
      schema: {
        operationId: 'markSubMerchantOutdated',
        summary: "The party's details changed: nothing new is paid to it until it is replaced",
        tags: ['releases'],
        params: OrgParams,
        response: { 200: SubMerchantDto },
      },
    },
    async (request) =>
      subMerchantOut(await subMerchants.markOutdated(request.params.partyRef, actor(request))),
  );

  app.post(
    '/v1/sub-merchants/:partyRef/replace',
    {
      config: ONBOARDING,
      schema: {
        operationId: 'replaceSubMerchant',
        summary: 'Closes the open sub-merchant at the aggregator and onboards the new details',
        tags: ['releases'],
        params: OrgParams,
        body: ReplacementInput,
        response: { 200: SubMerchantDto },
      },
    },
    async (request) =>
      subMerchantOut(
        await subMerchants.replace(
          { ...request.body, partyRef: request.params.partyRef },
          actor(request),
        ),
      ),
  );
}
