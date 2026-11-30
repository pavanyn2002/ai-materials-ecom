// Vendor & Seller Network routes (docs/design/network.md §4). Owners act on their active
// organisation; Ops works the queue. Findings reach only network:manage staff (I6), and a check's
// outcome only the person checked (I1).
import { requirePrincipal } from '@platform/authz';
import type { FastifyRequest, ZodApp } from '@platform/http';
import { AppError } from '@platform/kernel';
import { z } from 'zod';
import {
  BUSINESS_TYPES,
  CARE_PHONE_PATTERN,
  GSTIN_PATTERN,
  MAX_CARE_EMAIL,
  MAX_CONCURRENT_JOBS,
  PAN_PATTERN,
  PINCODE_PATTERN,
  PINCODES_BOUND,
  PROFESSIONS,
  TRADES_BOUND,
  type PartyKind,
  UDYAM_PATTERN,
  WARNING_REASONS,
} from './rules';
import { ID_TYPES } from './id-types';
import { registerCrewRoutes } from './routes-crew';
import { registerInvoicingAuthorityRoutes } from './routes-invoicing-authority';
import {
  LicenceDto,
  licenceOut,
  LicencesMissingDto,
  missingOut,
  registerLicenceRoutes,
} from './routes-licences';
import { registerOnboardingDraftRoutes } from './routes-onboarding';
import { registerNetworkProRoutes } from './routes-pro';
import { registerSupplyRoutes } from './routes-supply';
import { registerBrandLetterRoutes } from './routes-brand-letters';
import { registerTradeRoutes } from './routes-trades';
import { TRADE_CODE } from './vendor-trades';

/** How many trades one vendor may offer, at most (`network.vendors.max_trades` moves below). */
const MAX_TRADES = TRADES_BOUND;
import type { BackgroundCheck, NetworkService, Party } from './service';

const OWNER_READ = {
  auth: { permission: 'org:network:read', kinds: ['user'], orgScoped: true },
} as const;
const OWNER_MANAGE = {
  auth: { permission: 'org:network:manage', kinds: ['user'], orgScoped: true },
} as const;
/** Owners (pro-team.md §3) see each member's check state; others see only their own. */
const TEAM_MANAGER = 'org:network:manage';
const OPS_READ = { auth: { permission: 'network:read', kinds: ['staff'] } } as const;
const OPS_MANAGE = { auth: { permission: 'network:manage', kinds: ['staff'] } } as const;

const OrgParams = z.object({ orgId: z.string().regex(/^org_[0-9A-HJKMNP-TV-Z]{26}$/) });
const CheckParams = z.object({ checkId: z.string().regex(/^bgc_[0-9A-HJKMNP-TV-Z]{26}$/) });
const Note = z.string().trim().min(3).max(1000);
const When = z.iso.datetime();
const PARTY_STATUSES = ['draft', 'in_review', 'verified', 'rejected', 'suspended'] as const;
/** Vendors, sellers and trade buyers (trade-accounts.md) apply to the network. */
const PARTY_KINDS = ['vendor', 'seller', 'trade_buyer'] as const;
/** A tier as Pricing names it (pricing.md, `trade_tiers`). */
const TierName = z.string().regex(/^[a-z][a-z0-9_]{1,31}$/, 'a tier name');

/** An application as owners and Ops send it; the migration checks its records with it too. */
export const ApplicationBody = z.object({
  legalName: z.string().trim().min(2).max(200),
  businessType: z.enum(BUSINESS_TYPES),
  pan: z.string().regex(PAN_PATTERN, 'a PAN'),
  gstClassification: z.enum(['registered', 'unregistered']),
  gstin: z.string().regex(GSTIN_PATTERN, 'a GSTIN').optional(),
  declaresTurnoverBelowThreshold: z.boolean().optional(),
  suppliesMaterials: z.boolean(),
  trades: z.array(z.string().regex(TRADE_CODE, 'a trade code')).max(MAX_TRADES).default([]),
  servicePincodes: z.array(z.string().regex(PINCODE_PATTERN)).max(PINCODES_BOUND).default([]),
  maxConcurrentJobs: z.number().int().min(1).max(MAX_CONCURRENT_JOBS).optional(),
  /** The GST registration's principal place of business; left out keeps the saved one. */
  registeredAddress: z
    .object({
      line1: z.string().trim().min(3).max(200),
      line2: z.string().trim().max(200).nullable().default(null),
      city: z.string().trim().min(2).max(100),
      state: z.string().regex(/^[A-Za-z]{2}$/, 'a two-letter state code'),
      pincode: z.string().regex(PINCODE_PATTERN),
    })
    .optional(),
  /**
   * The party's own customer care and its Udyam number (consumer-protection-2026.md CP1, CP3):
   * left out keeps the saved one, null clears it.
   */
  carePhone: z.string().trim().regex(CARE_PHONE_PATTERN, 'a phone number').nullable().optional(),
  careEmail: z.email().max(MAX_CARE_EMAIL).nullable().optional(),
  udyamNumber: z
    .string()
    .trim()
    .toUpperCase()
    .regex(UDYAM_PATTERN, 'a Udyam number')
    .nullable()
    .optional(),
  /** Trade buyers only: what the business does (trade-accounts.md §2). */
  profession: z.enum(PROFESSIONS).optional(),
});

const PartyDto = z.object({
  orgId: z.string(),
  kind: z.enum(PARTY_KINDS),
  status: z.enum(PARTY_STATUSES),
  legalName: z.string(),
  businessType: z.enum(BUSINESS_TYPES),
  /** The PAN itself is never returned. */
  panLast4: z.string(),
  panVerified: z.boolean(),
  panNameMatch: z.boolean().nullable(),
  gstClassification: z.enum(['registered', 'unregistered']),
  gstin: z.string().nullable(),
  gstinVerified: z.boolean(),
  gstStateCode: z.string().nullable(),
  turnoverDeclaredFy: z.string().nullable(),
  suppliesMaterials: z.boolean(),
  trades: z.array(z.string()),
  servicePincodes: z.array(z.string()),
  maxConcurrentJobs: z.number().int().nullable(),
  registeredAddress: z
    .object({
      line1: z.string(),
      line2: z.string().nullable(),
      city: z.string(),
      state: z.string(),
      pincode: z.string(),
    })
    .nullable(),
  /** Its own customer care and Udyam number, null when not given (CP1, CP3). */
  carePhone: z.string().nullable(),
  careEmail: z.string().nullable(),
  udyamNumber: z.string().nullable(),
  profession: z.enum(PROFESSIONS).nullable(),
  /** Trade buyers and vendors: the tier Ops gave it (trade-accounts.md T2). */
  tradeTier: z.string().nullable(),
  statusNote: z.string().nullable(),
  /** `outdated`: the business details changed since onboarding; it is onboarded again. */
  payoutStatus: z.enum([
    'none',
    'created',
    'activated',
    'needs_clarification',
    'suspended',
    'outdated',
  ]),
  bankLast4: z.string().nullable(),
  verifiedAt: When.nullable(),
  updatedAt: When,
});

const CHECK_STATUSES = ['requested', 'pending', 'clear', 'adverse', 'failed', 'withdrawn'] as const;

const CheckDto = z.object({
  id: z.string(),
  /**
   * `completed` is what other members see of someone else's finished check: its outcome and
   * validity are the person's own (I1, SVC-16).
   */
  status: z.enum([...CHECK_STATUSES, 'completed']),
  noticeVersion: z.string(),
  consentedAt: When,
  completedAt: When.nullable(),
  validUntil: When.nullable(),
  reviewOutcome: z.enum(['cleared', 'upheld']).nullable(),
});

/** I1: the signed-in user consents to a check on themselves. */
const CheckBody = z.object({
  consent: z.literal(true),
  noticeVersion: z.string().max(40),
  subject: z.object({
    fullName: z.string().trim().min(2).max(200),
    dateOfBirth: z.iso.date(),
    fatherName: z.string().trim().min(2).max(200).optional(),
    address: z.string().trim().min(10).max(500),
    // TC-04 (I1a): no full Aadhaar; the service checks the number against the type.
    idType: z.enum(ID_TYPES),
    idNumber: z.string().trim().min(6).max(20),
  }),
});

const OpsCheckDto = CheckDto.extend({
  /** Ops always see the check's own status. */
  status: z.enum(CHECK_STATUSES),
  subjectUserId: z.string(),
  /** A member check's binding to its subject (pro-team.md T4); null for the business's own. */
  subjectBoundAt: When.nullable(),
  /** Only for network:manage (I6), as is the review note. */
  findings: z.string().nullable(),
  reviewNote: z.string().nullable(),
  reviewedBy: z.string().nullable(),
  reviewedAt: When.nullable(),
});

const Eligibility = z.object({ eligible: z.boolean(), reasons: z.array(z.string()) });
/** TC-06 (service-licences.md SL8): the business's licences, and what its services still lack. */
const Licences = {
  licences: z.array(LicenceDto),
  licencesMissing: z.array(LicencesMissingDto),
};
const OwnerView = z.object({
  party: PartyDto,
  latestCheck: CheckDto.nullable(),
  eligibility: Eligibility,
  ...Licences,
});
const WarningDto = z.object({
  id: z.string(),
  reason: z.enum(WARNING_REASONS),
  note: z.string(),
  createdBy: z.string(),
  createdAt: z.iso.datetime(),
});

const OpsView = z.object({
  party: PartyDto,
  checks: z.array(OpsCheckDto),
  /** Members' own checks (pro-team.md T4), newest first; an adverse one is reviewed as any other. */
  memberChecks: z.array(OpsCheckDto),
  eligibility: Eligibility,
  /** Ops' warnings, newest first (ops-operations.md §2). */
  warnings: z.array(WarningDto),
  /** Trade buyers and vendors: the last 90 days' paid purchases bought for it (Q2), in paise. */
  tradeSpend90dPaise: z.string().nullable(),
  /** The tiers Pricing holds discounts for, which Ops may give. */
  knownTiers: z.array(z.string()),
  /** Why Ops gave the tier or took it away (Q2); Ops only. */
  tradeTierNote: z.string().nullable(),
  /** Document photos sent on WhatsApp with its application (whatsapp-onboarding.md W6). */
  documents: z.array(z.object({ mediaId: z.string(), contentType: z.string(), at: When })),
  ...Licences,
});

const iso = (d: Date | null) => d?.toISOString() ?? null;

const partyOut = (p: Party): z.infer<typeof PartyDto> => ({
  orgId: p.orgId,
  kind: p.kind,
  status: p.status,
  legalName: p.legalName,
  businessType: p.businessType,
  panLast4: p.pan.slice(-4),
  panVerified: p.panVerifiedAt !== null,
  panNameMatch: p.panNameMatch,
  gstClassification: p.gstClassification,
  gstin: p.gstin,
  gstinVerified: p.gstinVerifiedAt !== null,
  gstStateCode: p.gstStateCode,
  turnoverDeclaredFy: p.turnoverDeclaredFy,
  suppliesMaterials: p.suppliesMaterials,
  trades: p.trades,
  servicePincodes: p.servicePincodes,
  maxConcurrentJobs: p.maxConcurrentJobs,
  registeredAddress: p.registeredAddress,
  carePhone: p.carePhone,
  careEmail: p.careEmail,
  udyamNumber: p.udyamNumber,
  profession: p.profession,
  tradeTier: p.tradeTier,
  statusNote: p.statusNote,
  payoutStatus: p.payoutStatus,
  bankLast4: p.bankLast4,
  verifiedAt: iso(p.verifiedAt),
  updatedAt: p.updatedAt.toISOString(),
});

const checkOut = (c: BackgroundCheck): z.infer<typeof CheckDto> => ({
  id: c.id,
  status: c.status,
  noticeVersion: c.noticeVersion,
  consentedAt: c.consentedAt.toISOString(),
  completedAt: iso(c.completedAt),
  validUntil: iso(c.validUntil),
  reviewOutcome: c.reviewOutcome,
});

/** That someone else's check exists and whether it is running; not its outcome (SVC-16). */
const othersCheckOut = (c: BackgroundCheck): z.infer<typeof CheckDto> => ({
  ...checkOut(c),
  status: c.status === 'clear' || c.status === 'adverse' ? 'completed' : c.status,
  validUntil: null,
  reviewOutcome: null,
});

/** Reasons that tell a check's outcome; others see one general reason instead. */
const CHECK_REASONS = new Set([
  'background_check_missing',
  'background_check_adverse',
  'background_check_expired',
]);
const othersReasons = (reasons: readonly string[]) => [
  ...new Set(reasons.map((r) => (CHECK_REASONS.has(r) ? 'background_check' : r))),
];

const opsCheckOut = (c: BackgroundCheck, withFindings: boolean) => ({
  ...checkOut(c),
  status: c.status,
  subjectUserId: c.subjectUserId,
  subjectBoundAt: iso(c.subjectBoundAt),
  findings: withFindings ? c.findings : null,
  reviewNote: withFindings ? c.reviewNote : null,
  reviewedBy: c.reviewedBy,
  reviewedAt: iso(c.reviewedAt),
});

const actorOf = (request: FastifyRequest) => {
  const principal = requirePrincipal(request);
  if (principal.kind === 'service') throw new AppError('FORBIDDEN', 403, 'Not for services.');
  return { type: principal.kind, id: principal.userId, requestId: request.id };
};

/** Only vendor, seller and trade buyer organisations join the network. */
const activeKind = (request: FastifyRequest): PartyKind => {
  const principal = requirePrincipal(request);
  const kind = principal.kind === 'user' ? principal.activeOrg?.kind : undefined;
  if (!(PARTY_KINDS as readonly (string | undefined)[]).includes(kind)) {
    const message = 'Only vendor, seller and trade buyer organisations apply.';
    throw new AppError('NETWORK_KIND_INVALID', 422, message);
  }
  return kind as PartyKind;
};

const BUYER_KINDS: readonly PartyKind[] = ['trade_buyer', 'vendor'];

export function registerNetworkRoutes(
  app: ZodApp,
  network: NetworkService,
  /** The supply-chain routes' writes a person may make a minute (NET-3); 30 unset. */
  supplyWritesPerMinute?: number,
): void {
  /**
   * The organisation's view for `viewer`. A check's outcome is the checked person's: other
   * members see that it exists and whether it runs, and one general reason (SVC-16).
   */
  const ownerView = async (orgId: string, viewer: string) => {
    const { party, checks, reasons } = await network.detail(orgId);
    const licences = await network.partyLicences(orgId, party.trades);
    const isOwn = (c: BackgroundCheck | undefined) => !c || c.subjectUserId === viewer;
    const latest = checks[0];
    // The newest completed check decides the background reasons (rules.ts).
    const deciding = checks.find((c) => c.status === 'clear' || c.status === 'adverse');
    return {
      party: partyOut(party),
      latestCheck: latest ? (isOwn(latest) ? checkOut(latest) : othersCheckOut(latest)) : null,
      eligibility: {
        eligible: reasons.length === 0,
        reasons: isOwn(deciding) ? reasons : othersReasons(reasons),
      },
      licences: licences.licences.map(licenceOut),
      licencesMissing: licences.missing.map(missingOut),
    };
  };

  const opsView = async (orgId: string, withFindings: boolean) => {
    const [{ party, checks, memberChecks, reasons }, warnings, knownTiers, documents] =
      await Promise.all([
        network.detail(orgId),
        network.warnings(orgId),
        network.knownTiers(),
        network.drafts.documentsOf(orgId),
      ]);
    const spend = BUYER_KINDS.includes(party.kind) ? await network.tradeSpend(orgId) : null;
    const licences = await network.partyLicences(orgId, party.trades);
    return {
      party: partyOut(party),
      checks: checks.map((c) => opsCheckOut(c, withFindings)),
      memberChecks: memberChecks.map((c) => opsCheckOut(c, withFindings)),
      eligibility: { eligible: reasons.length === 0, reasons },
      warnings: warnings.map((w) => ({
        id: w.id,
        reason: w.reason,
        note: w.note,
        createdBy: w.createdBy,
        createdAt: w.createdAt.toISOString(),
      })),
      tradeSpend90dPaise: spend === null ? null : spend.toString(),
      knownTiers,
      tradeTierNote: party.tradeTierNote,
      documents: documents.map((d) => ({
        mediaId: d.mediaId,
        contentType: d.contentType,
        at: d.at,
      })),
      licences: licences.licences.map(licenceOut),
      licencesMissing: licences.missing.map(missingOut),
    };
  };

  app.get(
    '/v1/orgs/:orgId/network',
    {
      config: OWNER_READ,
      schema: {
        operationId: 'getNetworkApplication',
        tags: ['network'],
        params: OrgParams,
        response: { 200: OwnerView },
      },
    },
    async (request) => ownerView(request.params.orgId, actorOf(request).id),
  );

  app.put(
    '/v1/orgs/:orgId/network',
    {
      config: OWNER_MANAGE,
      schema: {
        operationId: 'saveNetworkApplication',
        tags: ['network'],
        params: OrgParams,
        body: ApplicationBody.extend({
          /**
           * The WhatsApp draft this form was filled from (whatsapp-onboarding.md §6.3): the
           * caller's own, of this organisation's kind; applied once the save succeeds.
           */
          whatsappDraftId: z
            .string()
            .regex(/^obd_[0-9A-HJKMNP-TV-Z]{26}$/)
            .optional(),
        }),
        response: { 200: OwnerView },
      },
    },
    async (request) => {
      const { whatsappDraftId, ...input } = request.body;
      const actor = actorOf(request);
      const kind = activeKind(request);
      const { orgId } = request.params;
      // Refused before the checks at the source when it cannot be used; checked again, and marked
      // applied, inside the save's own transaction (W2).
      if (whatsappDraftId) await network.drafts.assertUsable(whatsappDraftId, actor.id, kind);
      await network.save(orgId, kind, input, actor, {
        within: whatsappDraftId
          ? (tx) => network.drafts.applyIn(tx, whatsappDraftId, orgId, actor.id, kind, actor)
          : undefined,
      });
      // Its documents become the business's after the commit; the job retries a failure (W6).
      if (whatsappDraftId)
        await network.drafts.assignDocuments(whatsappDraftId).catch(() => undefined);
      return ownerView(orgId, actor.id);
    },
  );

  app.post(
    '/v1/orgs/:orgId/network/submit',
    {
      config: OWNER_MANAGE,
      schema: {
        operationId: 'submitNetworkApplication',
        tags: ['network'],
        params: OrgParams,
        response: { 200: OwnerView },
      },
    },
    async (request) => {
      await network.submit(request.params.orgId, actorOf(request));
      return ownerView(request.params.orgId, actorOf(request).id);
    },
  );

  app.post(
    '/v1/orgs/:orgId/network/background-check',
    {
      config: OWNER_MANAGE,
      schema: {
        operationId: 'startBackgroundCheck',
        tags: ['network'],
        params: OrgParams,
        body: CheckBody,
        response: { 201: CheckDto },
      },
    },
    async (request, reply) => {
      const actor = actorOf(request);
      const check = await network.startCheck(
        request.params.orgId,
        {
          subjectUserId: actor.id,
          subject: request.body.subject,
          noticeVersion: request.body.noticeVersion,
        },
        actor,
      );
      return reply.code(201).send(checkOut(check));
    },
  );

  app.delete(
    '/v1/orgs/:orgId/network/background-check',
    {
      config: OWNER_MANAGE,
      schema: {
        operationId: 'withdrawBackgroundCheckConsent',
        tags: ['network'],
        params: OrgParams,
        response: { 200: OwnerView },
      },
    },
    async (request) => {
      await network.withdrawConsent(request.params.orgId, actorOf(request));
      return ownerView(request.params.orgId, actorOf(request).id);
    },
  );

  app.post(
    '/v1/orgs/:orgId/network/payout-account',
    {
      config: OWNER_MANAGE,
      schema: {
        operationId: 'openPayoutAccount',
        tags: ['network'],
        params: OrgParams,
        /** I7: passed on to Payments and the aggregator, never stored here. */
        body: z.object({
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
        }),
        response: { 200: OwnerView },
      },
    },
    async (request) => {
      await network.openPayoutAccount(request.params.orgId, request.body, actorOf(request));
      return ownerView(request.params.orgId, actorOf(request).id);
    },
  );

  app.get(
    '/admin/network/parties',
    {
      config: OPS_READ,
      schema: {
        operationId: 'listNetworkParties',
        tags: ['network'],
        querystring: z.object({
          status: z.enum(PARTY_STATUSES).optional(),
          kind: z.enum(PARTY_KINDS).optional(),
          /** Part of the legal name, or the exact GSTIN or PAN. */
          q: z.string().trim().min(2).max(100).optional(),
        }),
        response: {
          200: z.object({
            parties: z.array(
              PartyDto.extend({
                /** The seller that invited this trade buyer: fast-tracked (supplier-invites V5). */
                invitedBy: z.string().nullable(),
              }),
            ),
          }),
        },
      },
    },
    async (request) => ({
      parties: (await network.list(request.query)).map((p) => ({
        ...partyOut(p),
        invitedBy: p.invitedBy,
      })),
    }),
  );

  app.get(
    '/admin/network/parties/:orgId',
    {
      config: OPS_READ,
      schema: {
        operationId: 'getNetworkParty',
        tags: ['network'],
        params: OrgParams,
        response: { 200: OpsView },
      },
    },
    async (request) => {
      const principal = requirePrincipal(request);
      return opsView(request.params.orgId, principal.permissions.includes('network:manage'));
    },
  );

  app.put(
    '/admin/network/parties/:orgId',
    {
      config: OPS_MANAGE,
      schema: {
        operationId: 'saveNetworkPartyForOrg',
        tags: ['network'],
        params: OrgParams,
        body: ApplicationBody.extend({ kind: z.enum(PARTY_KINDS) }),
        response: { 200: OpsView },
      },
    },
    async (request) => {
      const { kind, ...input } = request.body;
      await network.save(request.params.orgId, kind, input, actorOf(request));
      return opsView(request.params.orgId, true);
    },
  );

  app.post(
    '/admin/network/parties/:orgId/submit',
    {
      config: OPS_MANAGE,
      schema: {
        operationId: 'submitNetworkPartyForOrg',
        tags: ['network'],
        params: OrgParams,
        response: { 200: OpsView },
      },
    },
    async (request) => {
      await network.submit(request.params.orgId, actorOf(request));
      return opsView(request.params.orgId, true);
    },
  );

  app.post(
    '/admin/network/parties/:orgId/warnings',
    {
      config: OPS_MANAGE,
      schema: {
        operationId: 'warnNetworkParty',
        tags: ['network'],
        params: OrgParams,
        body: z.object({
          reason: z.enum(WARNING_REASONS),
          note: z.string().trim().min(3).max(500),
        }),
        response: { 201: OpsView },
      },
    },
    async (request, reply) => {
      await network.warn(request.params.orgId, request.body, actorOf(request));
      return reply.code(201).send(await opsView(request.params.orgId, true));
    },
  );

  app.post(
    '/admin/network/parties/:orgId/decision',
    {
      config: OPS_MANAGE,
      schema: {
        operationId: 'decideNetworkParty',
        tags: ['network'],
        params: OrgParams,
        body: z.object({
          decision: z.enum(['approve', 'return', 'reject', 'suspend', 'reinstate']),
          note: Note,
          /** Approves although the PAN's name does not match the legal name; audited (SVC-8). */
          panNameOverride: z.object({ reason: z.string().trim().min(10).max(500) }).optional(),
          /** Approving a trade buyer: its tier, one Pricing knows, or null for none (T2). */
          tradeTier: TierName.nullable().optional(),
        }),
        response: { 200: OpsView },
      },
    },
    async (request) => {
      const { decision, note, panNameOverride, tradeTier } = request.body;
      await network.decide(request.params.orgId, decision, note, actorOf(request), {
        panNameOverride,
        tradeTier,
      });
      return opsView(request.params.orgId, true);
    },
  );

  app.post(
    '/admin/network/parties/:orgId/trade-tier',
    {
      config: OPS_MANAGE,
      schema: {
        operationId: 'setNetworkPartyTradeTier',
        tags: ['network'],
        params: OrgParams,
        /** A verified trade buyer's or vendor's tier; null takes it away (T2). */
        body: z.object({ tier: TierName.nullable(), note: Note }),
        response: { 200: OpsView },
      },
    },
    async (request) => {
      const { tier, note } = request.body;
      await network.setTradeTier(request.params.orgId, tier, note, actorOf(request));
      return opsView(request.params.orgId, true);
    },
  );

  app.post(
    '/admin/network/checks/:checkId/review',
    {
      config: OPS_MANAGE,
      schema: {
        operationId: 'reviewBackgroundCheck',
        tags: ['network'],
        params: CheckParams,
        body: z.object({ outcome: z.enum(['cleared', 'upheld']), note: Note }),
        response: { 200: OpsCheckDto },
      },
    },
    async (request) =>
      opsCheckOut(
        await network.reviewCheck(
          request.params.checkId,
          request.body.outcome,
          request.body.note,
          actorOf(request),
        ),
        true,
      ),
  );
  // {Brand}'s e-invoice to a registered party names it as registered (adaptability.md §4.4.1):
  // Payments reads its legal name, GSTIN and address here when it registers one at the IRP.
  app.get(
    '/internal/network/orgs/:orgId/registration',
    {
      config: {
        auth: { permission: 'network:registration:read', kinds: ['service'] },
        rateLimit: { max: 600, timeWindow: '1 minute' },
      },
      schema: {
        operationId: 'networkRegistration',
        tags: ['internal'],
        params: OrgParams,
        response: {
          200: z.object({
            /** Null for an unknown organisation, or one without a GSTIN or an address. */
            registration: z
              .object({ legalName: z.string(), gstin: z.string(), address: z.string() })
              .nullable(),
          }),
        },
      },
    },
    async (request) => ({ registration: await network.registration(request.params.orgId) }),
  );
  registerNetworkProRoutes(app, network);
  registerOnboardingDraftRoutes(app, network);
  registerTradeRoutes(app, network);
  // TC-08: the authority to issue a vendor's tax invoices on its behalf.
  registerInvoicingAuthorityRoutes(app, network);
  // TC-06: the licences each service line requires of its vendors.
  registerLicenceRoutes(app, network);
  registerTeamRoutes(app, network);
  registerCrewRoutes(app, network);
  // Brands, their authorisations and restricted lines (docs/design/supply-chain.md §4).
  registerSupplyRoutes(app, network, supplyWritesPerMinute);
  // Brand-authorisation letters (docs/design/buyer-extras.md §4, FG-13).
  registerBrandLetterRoutes(app, network);
}

/** A vendor's team (pro-team.md §4): members' own checks and a site's supervisor. */
function registerTeamRoutes(app: ZodApp, network: NetworkService): void {
  const OWN_CHECK = {
    auth: { permission: 'org:network:own_check', kinds: ['user'], orgScoped: true },
  } as const;
  const SITES = {
    auth: { permission: 'org:projects:manage', kinds: ['user'], orgScoped: true },
  } as const;
  const SiteParams = OrgParams.extend({
    projectId: z.string().regex(/^prj_[0-9A-HJKMNP-TV-Z]{26}$/),
  });
  // Only matched against Identity's members (T5), so its shape is checked loosely.
  const UserId = z.string().startsWith('usr_').max(64);
  const Site = z.object({ projectId: z.string(), userId: z.string(), assignedAt: When });

  app.get(
    '/v1/orgs/:orgId/network/team',
    {
      config: OWNER_READ,
      schema: {
        operationId: 'getVendorTeam',
        tags: ['network'],
        params: OrgParams,
        response: {
          200: z.object({
            /** T4, I1: whether each person's check runs or is valid, never its outcome. */
            members: z.array(
              z.object({
                userId: z.string(),
                check: z.enum(['none', 'running', 'valid', 'invalid']),
                validUntil: When.nullable(),
              }),
            ),
            sites: z.array(Site),
          }),
        },
      },
    },
    async (request) => {
      const team = await network.team(request.params.orgId);
      // I1: others' check states are for whoever manages the team; everyone else sees their own.
      const principal = requirePrincipal(request);
      const manages = principal.permissions.includes(TEAM_MANAGER);
      const viewer = principal.kind === 'service' ? null : principal.userId;
      return {
        members: team.members
          .filter((m) => manages || m.userId === viewer)
          .map((m) => ({ ...m, validUntil: iso(m.validUntil) })),
        sites: team.sites.map((s) => ({ ...s, assignedAt: s.assignedAt.toISOString() })),
      };
    },
  );

  app.post(
    '/v1/orgs/:orgId/network/team/background-check',
    {
      config: OWN_CHECK,
      schema: {
        operationId: 'startMemberBackgroundCheck',
        tags: ['network'],
        params: OrgParams,
        body: CheckBody,
        response: { 201: CheckDto },
      },
    },
    async (request, reply) => {
      const actor = actorOf(request);
      const check = await network.startCheck(
        request.params.orgId,
        {
          subjectUserId: actor.id,
          subject: request.body.subject,
          noticeVersion: request.body.noticeVersion,
          scope: 'member',
        },
        actor,
      );
      return reply.code(201).send(checkOut(check));
    },
  );

  app.delete(
    '/v1/orgs/:orgId/network/team/background-check',
    {
      config: OWN_CHECK,
      schema: {
        operationId: 'withdrawMemberBackgroundCheckConsent',
        tags: ['network'],
        params: OrgParams,
        response: { 204: z.null() },
      },
    },
    async (request, reply) => {
      const actor = actorOf(request);
      await network.withdrawMemberConsent(request.params.orgId, actor.id, actor);
      return reply.code(204).send(null);
    },
  );

  app.put(
    '/v1/orgs/:orgId/network/team/sites/:projectId',
    {
      config: SITES,
      schema: {
        operationId: 'assignSiteSupervisor',
        tags: ['network'],
        params: SiteParams,
        body: z.object({ userId: UserId }),
        response: { 200: Site },
      },
    },
    async (request) => {
      const { orgId, projectId } = request.params;
      const site = await network.assignSupervisor(
        orgId,
        projectId,
        request.body.userId,
        actorOf(request),
      );
      return { ...site, assignedAt: site.assignedAt.toISOString() };
    },
  );

  app.delete(
    '/v1/orgs/:orgId/network/team/sites/:projectId',
    {
      config: SITES,
      schema: {
        operationId: 'endSiteSupervisor',
        tags: ['network'],
        params: SiteParams,
        response: { 204: z.null() },
      },
    },
    async (request, reply) => {
      const { orgId, projectId } = request.params;
      await network.endSupervisor(orgId, projectId, actorOf(request));
      return reply.code(204).send(null);
    },
  );
}
