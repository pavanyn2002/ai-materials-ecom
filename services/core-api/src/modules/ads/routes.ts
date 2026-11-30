// Sponsored placement's routes (docs/design/sponsored-placement.md §7): a seller's campaigns in
// Seller Hub (organisation-scoped, people only), its monthly ad invoices, Ops' review, suspension
// and void of a disputed day, Finance's statement run, and the two internal routes Search and the
// storefront's server call. Every route is rate limited; every input is checked here.
import { requirePrincipal } from '@platform/authz';
import { IsoDate, Paise, type FastifyRequest, type ZodApp } from '@platform/http';
import { z } from 'zod';
import type { AdsActor, CampaignView } from './campaigns';
import {
  CAMPAIGN_STATUSES,
  CLICK_OUTCOMES,
  CAMPAIGN_OFFERS_CEILING,
  MAX_CATEGORIES,
  MAX_KEYWORDS,
  MAX_TOKEN_LENGTH,
  OPS_MOVES,
  SELLER_MOVES,
  type CampaignTerms,
} from './rules';
import type { AdStatement } from './schema';
import type { Ads } from './service';

const READ_LIMIT = { max: 240, timeWindow: '1 minute' } as const;
const WRITE_LIMIT = { max: 60, timeWindow: '1 minute' } as const;
// People only, as Seller Hub's other routes: never an API key or a service.
const SELLER_READ = {
  auth: { permission: 'org:orders:read', orgScoped: true, kinds: ['user'] },
  rateLimit: READ_LIMIT,
} as const;
const SELLER_WRITE = {
  auth: { permission: 'org:offers:manage', orgScoped: true, kinds: ['user'] },
  rateLimit: WRITE_LIMIT,
} as const;
const SELLER_MONEY = {
  auth: { permission: 'org:money:read', orgScoped: true, kinds: ['user'] },
  rateLimit: READ_LIMIT,
} as const;
const OPS_READ = {
  auth: { permission: 'ads:read', kinds: ['staff'] },
  rateLimit: READ_LIMIT,
} as const;
const OPS_MANAGE = {
  auth: { permission: 'ads:manage', kinds: ['staff'] },
  rateLimit: WRITE_LIMIT,
} as const;
const FINANCE = {
  auth: { permission: 'ads:invoices:issue', kinds: ['staff'] },
  rateLimit: { max: 10, timeWindow: '1 minute' },
} as const;
/** Search's bids, every 15 seconds from each of its instances. */
const BIDS = {
  auth: { permission: 'catalogue:export', kinds: ['service'] },
  rateLimit: { max: 600, timeWindow: '1 minute' },
} as const;
/**
 * The storefront's server, for each shopper's click. It forwards the shopper's X-Forwarded-For, so
 * the limit counts each shopper (`request.ip`, R1-52), and a flood from one is refused before it
 * writes a row or takes a lock, never starving another's clicks.
 */
const CLICKS = {
  auth: { permission: 'storefront:signals', kinds: ['service'] },
  rateLimit: { max: 30, timeWindow: '1 minute' },
} as const;
const tags = ['ads'];

const ULID = '[0-9A-HJKMNP-TV-Z]{26}';
const idOf = (prefix: string) => z.string().regex(new RegExp(`^${prefix}_${ULID}$`));
const BidPaise = z.string().regex(/^[1-9]\d{0,7}$/, 'whole paise');
/** Up to the database's ceiling (₹10,00,000); the settings' range is checked by the service. */
const BudgetPaise = z.string().regex(/^[1-9]\d{0,8}$/, 'whole paise');
const OrgParams = z.object({ orgId: idOf('org') });
const Params = OrgParams.extend({ id: idOf('adc') });
const IdParams = z.object({ id: idOf('adc') });
const DayParams = IdParams.extend({ day: IsoDate });

const KeywordBid = z.object({ keyword: z.string().trim().min(2).max(40), bidPaise: BidPaise });
const CategoryBid = z.object({ categoryId: idOf('cat'), bidPaise: BidPaise });

const Input = z.object({
  name: z.string().trim().min(3).max(80),
  /** The seller's own offers it advertises. */
  offerIds: z.array(idOf('cpi')).min(1).max(CAMPAIGN_OFFERS_CEILING),
  /** At least the highest bid (A3), within `ads.campaigns.*_daily_budget_paise`. */
  dailyBudgetPaise: BudgetPaise,
  startsOn: IsoDate,
  endsOn: IsoDate.nullable(),
  keywords: z.array(KeywordBid).max(MAX_KEYWORDS),
  categories: z.array(CategoryBid).max(MAX_CATEGORIES),
});

const CampaignDto = z.object({
  id: z.string(),
  sellerOrgId: z.string(),
  name: z.string(),
  status: z.enum(CAMPAIGN_STATUSES),
  offerIds: z.array(z.string()),
  productIds: z.array(z.string()),
  dailyBudgetPaise: Paise,
  startsOn: z.string(),
  endsOn: z.string().nullable(),
  keywords: z.array(z.object({ id: z.string(), keyword: z.string(), bidPaise: Paise })),
  categories: z.array(z.object({ id: z.string(), categoryId: z.string(), bidPaise: Paise })),
  /** Ops' note on its last review. */
  reviewNote: z.string().nullable(),
  suspendedReason: z.string().nullable(),
  /** Today's spend (IST) against the day's budget. */
  today: z.object({
    day: z.string(),
    budgetPaise: Paise,
    spentPaise: Paise,
    clicks: z.number().int(),
  }),
  version: z.number().int(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});

const StatementLine = z.object({
  campaignId: z.string(),
  name: z.string(),
  clicks: z.number(),
  taxablePaise: Paise,
});

const StatementDto = z.object({
  id: z.string(),
  month: z.string(),
  clicks: z.number().int(),
  taxablePaise: Paise,
  gstPaise: Paise,
  totalPaise: Paise,
  lines: z.array(StatementLine),
  status: z.enum(['pending', 'issued']),
  invoiceNumber: z.string().nullable(),
  issuedAt: z.iso.datetime().nullable(),
  /** What Payments has taken from the seller's payouts for it; null when it cannot say now. */
  recoveredPaise: Paise.nullable(),
});

const out = ({ campaign: c, bids, today }: CampaignView): z.infer<typeof CampaignDto> => ({
  id: c.id,
  sellerOrgId: c.sellerOrgId,
  name: c.name,
  status: c.status,
  offerIds: c.offerIds,
  productIds: [...new Set(c.productIds)],
  dailyBudgetPaise: c.dailyBudgetPaise.toString(),
  startsOn: c.startsOn,
  endsOn: c.endsOn,
  keywords: bids
    .filter((b) => b.kind === 'keyword')
    .map((b) => ({ id: b.id, keyword: b.target, bidPaise: b.bidPaise.toString() })),
  categories: bids
    .filter((b) => b.kind === 'category')
    .map((b) => ({ id: b.id, categoryId: b.target, bidPaise: b.bidPaise.toString() })),
  reviewNote: c.reviewNote,
  suspendedReason: c.suspendedReason,
  today: {
    day: today.day,
    budgetPaise: today.budgetPaise.toString(),
    spentPaise: today.spentPaise.toString(),
    clicks: today.clicks,
  },
  version: c.version,
  createdAt: c.createdAt.toISOString(),
  updatedAt: c.updatedAt.toISOString(),
});

const termsOf = (body: z.infer<typeof Input>): CampaignTerms => ({
  name: body.name,
  offerIds: body.offerIds,
  dailyBudgetPaise: BigInt(body.dailyBudgetPaise),
  startsOn: body.startsOn,
  endsOn: body.endsOn,
  keywords: body.keywords.map((k) => ({ keyword: k.keyword, bidPaise: BigInt(k.bidPaise) })),
  categories: body.categories.map((c) => ({
    categoryId: c.categoryId,
    bidPaise: BigInt(c.bidPaise),
  })),
});

function actorOf(request: FastifyRequest): AdsActor {
  const principal = requirePrincipal(request);
  const requestId = request.id;
  if (principal.kind === 'service') return { type: 'service', id: principal.clientId, requestId };
  if (principal.kind === 'staff') return { type: 'staff', id: principal.userId, requestId };
  const id = 'userId' in principal ? principal.userId : 'unknown';
  return { type: 'user', id, requestId };
}

export function registerAdsRoutes(app: ZodApp, ads: Ads): void {
  const { campaigns, clicks, statements } = ads;

  const statementOut = (
    s: AdStatement,
    standing: Awaited<ReturnType<typeof statements.standing>>,
  ): z.infer<typeof StatementDto> => {
    const recovered = s.status === 'pending' ? 0n : standing?.get(s.id)?.recoveredPaise;
    return {
      id: s.id,
      month: s.month,
      clicks: s.clicks,
      taxablePaise: s.taxablePaise.toString(),
      gstPaise: s.gstPaise.toString(),
      totalPaise: s.totalPaise.toString(),
      lines: s.lines,
      status: s.status,
      invoiceNumber: s.invoiceNumber,
      issuedAt: s.issuedAt?.toISOString() ?? null,
      recoveredPaise: recovered === undefined ? null : recovered.toString(),
    };
  };

  // ── The seller's own (Seller Hub) ──

  app.get(
    '/v1/orgs/:orgId/ads/campaigns',
    {
      config: SELLER_READ,
      schema: {
        operationId: 'sellerAdCampaigns',
        tags,
        params: OrgParams,
        response: { 200: z.object({ campaigns: z.array(CampaignDto) }) },
      },
    },
    async (request) => ({
      campaigns: (await campaigns.listOfSeller(request.params.orgId)).map(out),
    }),
  );

  app.get(
    '/v1/orgs/:orgId/ads/campaigns/:id',
    {
      config: SELLER_READ,
      schema: {
        operationId: 'sellerAdCampaign',
        tags,
        params: Params,
        response: { 200: CampaignDto },
      },
    },
    async (request) => {
      const { orgId, id } = request.params;
      return out(await campaigns.getOfSeller(orgId, id));
    },
  );

  app.post(
    '/v1/orgs/:orgId/ads/campaigns',
    {
      config: SELLER_WRITE,
      schema: {
        operationId: 'createAdCampaign',
        tags,
        params: OrgParams,
        body: Input,
        response: { 201: CampaignDto },
      },
    },
    async (request, reply) => {
      const actor = actorOf(request);
      const view = await campaigns.create(request.params.orgId, termsOf(request.body), actor);
      return reply.code(201).send(out(view));
    },
  );

  app.put(
    '/v1/orgs/:orgId/ads/campaigns/:id',
    {
      config: SELLER_WRITE,
      schema: {
        operationId: 'updateAdCampaign',
        tags,
        params: Params,
        body: Input.extend({ version: z.number().int().min(1) }),
        response: { 200: CampaignDto },
      },
    },
    async (request) => {
      const { orgId, id } = request.params;
      const { version, ...body } = request.body;
      const actor = actorOf(request);
      return out(await campaigns.update(orgId, id, termsOf(body), version, actor));
    },
  );

  app.post(
    '/v1/orgs/:orgId/ads/campaigns/:id/status',
    {
      config: SELLER_WRITE,
      schema: {
        operationId: 'moveAdCampaign',
        tags,
        params: Params,
        body: z.object({ move: z.enum(SELLER_MOVES), version: z.number().int().min(1) }),
        response: { 200: CampaignDto },
      },
    },
    async (request) => {
      const { orgId, id } = request.params;
      const { move, version } = request.body;
      const actor = actorOf(request);
      return out(await campaigns.move(id, move, version, actor, { sellerOrgId: orgId }));
    },
  );

  app.get(
    '/v1/orgs/:orgId/ads/statements',
    {
      config: SELLER_MONEY,
      schema: {
        operationId: 'sellerAdStatements',
        tags,
        params: OrgParams,
        response: { 200: z.object({ statements: z.array(StatementDto) }) },
      },
    },
    async (request) => {
      const rows = await statements.ofSeller(request.params.orgId);
      const standing = await statements.standing(rows);
      return { statements: rows.map((s) => statementOut(s, standing)) };
    },
  );

  // ── Ops and Finance ──

  app.get(
    '/admin/ads/campaigns',
    {
      config: OPS_READ,
      schema: {
        operationId: 'adminAdCampaigns',
        tags,
        querystring: z.object({ status: z.enum(CAMPAIGN_STATUSES).optional() }),
        response: { 200: z.object({ campaigns: z.array(CampaignDto) }) },
      },
    },
    async (request) => ({
      campaigns: (await campaigns.list({ status: request.query.status })).map(out),
    }),
  );

  app.post(
    '/admin/ads/campaigns/:id/review',
    {
      config: OPS_MANAGE,
      schema: {
        operationId: 'reviewAdCampaign',
        tags,
        params: IdParams,
        body: z.object({
          decision: z.enum(['approve', 'reject']),
          note: z.string().trim().max(500).nullable(),
          version: z.number().int().min(1),
        }),
        response: { 200: CampaignDto },
      },
    },
    async (request) => {
      const { decision, note, version } = request.body;
      const actor = actorOf(request);
      return out(await campaigns.move(request.params.id, decision, version, actor, { note }));
    },
  );

  app.post(
    '/admin/ads/campaigns/:id/status',
    {
      config: OPS_MANAGE,
      schema: {
        operationId: 'opsMoveAdCampaign',
        tags,
        params: IdParams,
        body: z.object({
          move: z.enum(OPS_MOVES),
          reason: z.string().trim().max(500).nullable(),
          version: z.number().int().min(1),
        }),
        response: { 200: CampaignDto },
      },
    },
    async (request) => {
      const { move, reason, version } = request.body;
      const actor = actorOf(request);
      const view = await campaigns.move(request.params.id, move, version, actor, { note: reason });
      return out(view);
    },
  );

  app.post(
    '/admin/ads/campaigns/:id/days/:day/void',
    {
      config: OPS_MANAGE,
      schema: {
        operationId: 'voidAdCampaignDay',
        tags,
        params: DayParams,
        body: z.object({ reason: z.string().trim().min(3).max(500) }),
        response: {
          200: z.object({
            campaignId: z.string(),
            day: z.string(),
            /** The counted clicks voided, and what they had been charged. */
            clicks: z.number().int(),
            amountPaise: Paise,
          }),
        },
      },
    },
    async (request) => {
      const { id, day } = request.params;
      const voided = await campaigns.voidDay(id, day, request.body.reason, actorOf(request));
      return { ...voided, amountPaise: voided.amountPaise.toString() };
    },
  );

  app.post(
    '/admin/ads/statements/issue',
    {
      config: FINANCE,
      schema: {
        operationId: 'issueAdStatements',
        tags,
        response: {
          200: z.object({
            written: z.number().int(),
            issued: z.number().int(),
            pending: z.number().int(),
          }),
        },
      },
    },
    async (request) => statements.issueDue(actorOf(request)),
  );

  // ── Internal: Search and the storefront's server ──

  app.get(
    '/internal/ads/live-bids',
    {
      config: BIDS,
      schema: {
        operationId: 'adLiveBids',
        tags: ['internal'],
        response: {
          200: z.object({
            bids: z.array(
              z.object({
                bidId: z.string(),
                campaignId: z.string(),
                sellerOrgId: z.string(),
                productIds: z.array(z.string()),
                kind: z.enum(['keyword', 'category']),
                target: z.string(),
                bidPaise: Paise,
              }),
            ),
            /** The least bid in force (`ads.bids.min_paise`): the auction's floor (A4). */
            minBidPaise: Paise,
          }),
        },
      },
    },
    async () => ({
      bids: (await campaigns.liveBids()).map((b) => ({ ...b, bidPaise: b.bidPaise.toString() })),
      minBidPaise: campaigns.minBidPaise().toString(),
    }),
  );

  app.post(
    '/internal/ads/clicks',
    {
      config: CLICKS,
      schema: {
        operationId: 'recordAdClick',
        tags: ['internal'],
        body: z.object({
          token: z.string().min(10).max(MAX_TOKEN_LENGTH),
          userAgent: z.string().max(512).nullable(),
          /**
           * Whether the shopper's browser navigated to the click from the storefront's own pages
           * (its Sec-Fetch headers); a click loaded any other way is logged and never charged.
           */
          navigated: z.boolean(),
        }),
        response: {
          200: z.object({ outcome: z.enum(CLICK_OUTCOMES), chargedPaise: Paise }),
        },
      },
    },
    async (request) => {
      // The shopper's address is the one the services believe (R1-52), never one the body names.
      const click = await clicks.record({ ...request.body, address: request.ip });
      return { outcome: click.outcome, chargedPaise: click.chargedPaise.toString() };
    },
  );
}
