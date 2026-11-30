// Network routes for Pro (docs/design/pro-app.md §4): the profile and portfolio, the public
// portfolio page, and the vendor's money (statement, invoices, payment links, V8).
import { requirePrincipal } from '@platform/authz';
import type { FastifyRequest, ZodApp } from '@platform/http';
import { AppError, MoneyWire } from '@platform/kernel';
import { z } from 'zod';
import { SLUG_PATTERN } from './profile';
import { TRADE_CODE } from './vendor-trades';
import type { NetworkService } from './service';

const OWNER_READ = {
  auth: { permission: 'org:network:read', kinds: ['user'], orgScoped: true },
} as const;
const OWNER_MANAGE = {
  auth: { permission: 'org:network:manage', kinds: ['user'], orgScoped: true },
} as const;
const MONEY_READ = {
  auth: { permission: 'org:money:read', kinds: ['user'], orgScoped: true },
} as const;
const MONEY_MANAGE = {
  auth: { permission: 'org:money:manage', kinds: ['user'], orgScoped: true },
} as const;
const tags = ['network'];

const OrgParams = z.object({ orgId: z.string().regex(/^org_[0-9A-HJKMNP-TV-Z]{26}$/) });
const When = z.iso.datetime();

const PhotoDto = z.object({
  id: z.string(),
  mediaId: z.string(),
  caption: z.string(),
  trade: z.string().nullable(),
  url: z.string(),
  thumbUrl: z.string().nullable(),
  mediumUrl: z.string().nullable(),
});

const ProfileBody = z.object({
  slug: z.string().regex(SLUG_PATTERN, 'lower-case letters, digits and single hyphens'),
  displayName: z.string().trim().min(2).max(120),
  about: z.string().max(1000),
  sinceYear: z.number().int().nullable(),
  published: z.boolean(),
});

const LinkDto = z.object({
  id: z.string(),
  amount: MoneyWire,
  reference: z.string(),
  description: z.string(),
  status: z.enum(['created', 'paid']),
  shortUrl: z.string(),
  expiresAt: When,
  holdId: z.string().nullable(),
});

const StatementMoney = {
  gross: MoneyWire,
  commission: MoneyWire,
  commissionGst: MoneyWire,
  tds: MoneyWire,
  tcs: MoneyWire,
  net: MoneyWire,
};

const actorOf = (request: FastifyRequest) => {
  const principal = requirePrincipal(request);
  if (principal.kind === 'service') throw new AppError('FORBIDDEN', 403, 'Not for services.');
  return { type: principal.kind, id: principal.userId, requestId: request.id };
};

/** The month now in India, as `YYYY-MM`. */
const thisMonth = () => new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 7);

export function registerNetworkProRoutes(app: ZodApp, network: NetworkService): void {
  app.get(
    '/v1/orgs/:orgId/network/profile',
    {
      config: OWNER_READ,
      schema: {
        operationId: 'getNetworkProfile',
        tags,
        params: OrgParams,
        response: {
          200: ProfileBody.extend({
            /** False until the owner saves it: the fields are suggestions. */
            saved: z.boolean(),
            /** Published and verified: the public page shows. */
            visible: z.boolean(),
            portfolio: z.array(PhotoDto),
          }),
        },
      },
    },
    async (request) => network.profile(request.params.orgId),
  );

  app.put(
    '/v1/orgs/:orgId/network/profile',
    {
      config: OWNER_MANAGE,
      schema: {
        operationId: 'saveNetworkProfile',
        tags,
        params: OrgParams,
        body: ProfileBody,
        response: { 204: z.null() },
      },
    },
    async (request, reply) => {
      await network.saveProfile(request.params.orgId, request.body, actorOf(request));
      return reply.code(204).send(null);
    },
  );

  app.post(
    '/v1/orgs/:orgId/network/portfolio',
    {
      config: OWNER_MANAGE,
      schema: {
        operationId: 'addPortfolioPhoto',
        tags,
        params: OrgParams,
        body: z.object({
          mediaId: z.string().regex(/^med_[0-9A-HJKMNP-TV-Z]{26}$/),
          caption: z.string().trim().min(2).max(140),
          trade: z.string().regex(TRADE_CODE, 'a trade code').nullable().default(null),
        }),
        response: { 201: z.object({ id: z.string() }) },
      },
    },
    async (request, reply) => {
      const row = await network.addPhoto(request.params.orgId, request.body, actorOf(request));
      return reply.code(201).send({ id: row.id });
    },
  );

  app.delete(
    '/v1/orgs/:orgId/network/portfolio/:itemId',
    {
      config: OWNER_MANAGE,
      schema: {
        operationId: 'removePortfolioPhoto',
        tags,
        params: OrgParams.extend({ itemId: z.string().regex(/^pfi_[0-9A-HJKMNP-TV-Z]{26}$/) }),
        response: { 204: z.null() },
      },
    },
    async (request, reply) => {
      await network.removePhoto(request.params.orgId, request.params.itemId, actorOf(request));
      return reply.code(204).send(null);
    },
  );

  app.get(
    '/v1/public/pros/:slug',
    {
      config: { auth: { public: true } },
      schema: {
        operationId: 'getPublicProfile',
        tags,
        params: z.object({ slug: z.string().max(64) }),
        response: {
          200: z.object({
            slug: z.string(),
            displayName: z.string(),
            about: z.string(),
            sinceYear: z.number().int().nullable(),
            trades: z.array(z.string()),
            /** How many pincodes the vendor serves (the pincodes themselves stay private). */
            servicePincodes: z.number().int(),
            verifiedSince: When.nullable(),
            completedProjects: z.number().int(),
            /** Styles of completed projects shown with their customers' consent (R2-34 S2). */
            styles: z.array(
              z.object({ code: z.string(), label: z.string(), count: z.number().int() }),
            ),
            /** {Brand} Certified badges counting now (R3-09, certification.md B7). */
            badges: z.array(
              z.object({
                courseCode: z.string(),
                title: z.string(),
                trade: z.string().nullable(),
                issuedAt: When,
                expiresAt: When,
              }),
            ),
            portfolio: z.array(PhotoDto.omit({ mediaId: true })),
            /** Verified, moderated reviews only (reviews.md R3); the stats count them all. */
            reviews: z.object({
              count: z.number().int(),
              average: z.number().nullable(),
              /** How many gave one star, two, … five. */
              stars: z.array(z.number().int()),
              latest: z.array(
                z.object({
                  rating: z.number().int(),
                  body: z.string().nullable(),
                  displayName: z.string(),
                  kind: z.enum(['quick_job', 'project']),
                  publishedAt: When,
                  photos: z.array(
                    z.object({ thumbUrl: z.string().nullable(), mediumUrl: z.string().nullable() }),
                  ),
                  /** The business's moderated reply, while replies are on (reviews.md §11). */
                  reply: z.object({ body: z.string(), publishedAt: When }).nullable(),
                }),
              ),
            }),
            /**
             * The profile's form sends the enquiry to this vendor (public-directory.md D5); false:
             * to the enquiry inbox, as the site's other forms.
             */
            directEnquiries: z.boolean(),
            /**
             * Who supplies the work (compliance.md K3): its legal name, GSTIN when registered,
             * else its Udyam number when given (consumer-protection-2026.md CP3), its address
             * (an unregistered vendor's per network.disclosure.unregistered_address, CP2) and its
             * own customer care when given (CP1).
             */
            business: z.object({
              legalName: z.string(),
              gstin: z.string().nullable(),
              udyamNumber: z.string().nullable(),
              address: z.string().nullable(),
              carePhone: z.string().nullable(),
              careEmail: z.string().nullable(),
            }),
          }),
        },
      },
    },
    async (request, reply) => {
      const p = await network.publicProfile(request.params.slug);
      // The photo links are signed for 5 minutes: never cached longer than one.
      reply.header('cache-control', 'public, max-age=60');
      return {
        ...p,
        verifiedSince: p.verifiedSince?.toISOString() ?? null,
        badges: p.badges.map((b) => ({
          ...b,
          issuedAt: b.issuedAt.toISOString(),
          expiresAt: b.expiresAt.toISOString(),
        })),
        portfolio: p.portfolio.map(({ mediaId: _media, ...photo }) => photo),
        reviews: {
          ...p.reviews,
          latest: p.reviews.latest.map((r) => ({
            ...r,
            publishedAt: r.publishedAt.toISOString(),
            reply: r.reply
              ? { body: r.reply.body, publishedAt: r.reply.publishedAt.toISOString() }
              : null,
          })),
        },
      };
    },
  );

  app.get(
    '/v1/orgs/:orgId/network/statement',
    {
      config: MONEY_READ,
      schema: {
        operationId: 'getVendorStatement',
        tags,
        params: OrgParams,
        querystring: z.object({
          month: z
            .string()
            .regex(/^\d{4}-(0[1-9]|1[0-2])$/)
            .optional(),
        }),
        response: {
          200: z.object({
            month: z.string(),
            releases: z.array(
              z.object({
                holdId: z.string(),
                purpose: z.string(),
                purposeRef: z.string(),
                releasedAt: When,
                /** FG-12 (money-edges.md M1): a part release's number; null for the rest. */
                part: z.number().int().nullable(),
                ...StatementMoney,
                // A seller's release (seller-hub.md §4): TCS as collected, its base, the TDS
                // exemption, and the platform's fee released beside it (an order's freight).
                supplyTaxable: MoneyWire,
                tcsCgst: MoneyWire,
                tcsSgst: MoneyWire,
                tcsIgst: MoneyWire,
                tdsExemptReason: z.string().nullable(),
                platformFee: MoneyWire,
                platformFeeGst: MoneyWire,
                platformFeeDescription: z.string().nullable(),
              }),
            ),
            payouts: z.array(
              z.object({
                id: z.string(),
                holdId: z.string(),
                amount: MoneyWire,
                status: z.enum(['pending', 'instructed', 'settled', 'failed']),
                transferRef: z.string().nullable(),
                /** FG-12 (M3): the bank's UTR of the credit, where reported. */
                utr: z.string().nullable(),
                createdAt: When,
                settledAt: When.nullable(),
              }),
            ),
            /** FG-12 (M2): refunds owed back after a payout, taken from the month's payouts. */
            setOffs: z.array(
              z.object({
                setOffId: z.string(),
                holdId: z.string(),
                recoveredFromHoldId: z.string(),
                reason: z.string(),
                amount: MoneyWire,
                recoveredAt: When,
              }),
            ),
            totals: z.object({
              ...StatementMoney,
              platformFee: MoneyWire,
              paidOut: MoneyWire,
              inTransit: MoneyWire,
              failed: MoneyWire,
              setOff: MoneyWire,
            }),
          }),
        },
      },
    },
    async (request) => {
      const s = await network.statement(request.params.orgId, request.query.month ?? thisMonth());
      return {
        month: s.month,
        releases: s.releases,
        payouts: s.payouts,
        setOffs: s.setOffs,
        totals: s.totals,
      };
    },
  );

  // A seller's GST month (seller-hub.md §9 Q9): its supplies and credit notes with their lines,
  // the HSN summary, the TCS collected from it and the commission invoices issued to it.
  const GstMoney = { taxable: MoneyWire, cgst: MoneyWire, sgst: MoneyWire, igst: MoneyWire };
  app.get(
    '/v1/orgs/:orgId/network/gst-report',
    {
      config: MONEY_READ,
      schema: {
        operationId: 'getSellerGstReport',
        tags,
        params: OrgParams,
        querystring: z.object({
          month: z
            .string()
            .regex(/^\d{4}-(0[1-9]|1[0-2])$/)
            .optional(),
        }),
        response: {
          200: z.object({
            month: z.string(),
            gstins: z.array(z.string()),
            documents: z.array(
              z.object({
                id: z.string(),
                number: z.string(),
                kind: z.enum(['supply', 'credit_note', 'debit_note']),
                issuedAt: When,
                issuerGstin: z.string(),
                recipientGstin: z.string().nullable(),
                placeOfSupply: z.string(),
                creditsNumber: z.string().nullable(),
                ...GstMoney,
                total: MoneyWire,
                lines: z.array(
                  z.object({
                    lineNo: z.number().int(),
                    description: z.string(),
                    hsnCode: z.string(),
                    quantity: z.string(),
                    unit: z.string(),
                    gstRateBps: z.number().int(),
                    ...GstMoney,
                    total: MoneyWire,
                  }),
                ),
              }),
            ),
            hsnSummary: z.array(
              z.object({
                hsnCode: z.string(),
                unit: z.string(),
                gstRateBps: z.number().int(),
                quantity: z.string(),
                ...GstMoney,
              }),
            ),
            tcs: z.array(
              z.object({
                holdId: z.string(),
                gstin: z.string(),
                releasedAt: When,
                taxable: MoneyWire,
                tcsCgst: MoneyWire,
                tcsSgst: MoneyWire,
                tcsIgst: MoneyWire,
              }),
            ),
            commissionInvoices: z.array(
              z.object({
                id: z.string(),
                number: z.string(),
                issuedAt: When,
                ...GstMoney,
                total: MoneyWire,
              }),
            ),
            totals: z.object({
              taxable: MoneyWire,
              tax: MoneyWire,
              tcs: MoneyWire,
              commissionGst: MoneyWire,
            }),
          }),
        },
      },
    },
    async (request) => network.gstReport(request.params.orgId, request.query.month ?? thisMonth()),
  );

  app.get(
    '/v1/orgs/:orgId/network/invoices',
    {
      config: MONEY_READ,
      schema: {
        operationId: 'getVendorInvoices',
        tags,
        params: OrgParams,
        response: {
          200: z.object({
            invoices: z.array(
              z.object({
                id: z.string(),
                number: z.string(),
                kind: z.enum([
                  'commission',
                  'platform_fee',
                  'service_9_5',
                  'supply',
                  'credit_note',
                  // {Brand}'s invoice for the Pro plan (pro-subscription.md §2).
                  'subscription',
                  // FG-05: a supplier's debit note (gst-documents.md §3).
                  'debit_note',
                ]),
                description: z.string(),
                taxable: MoneyWire,
                cgst: MoneyWire,
                sgst: MoneyWire,
                igst: MoneyWire,
                total: MoneyWire,
                holdId: z.string(),
                issuedAt: When,
                /** The PDF, once rendered; the vendor reads it when it is the recipient. */
                documentMediaId: z.string().nullable(),
                toVendor: z.boolean(),
              }),
            ),
          }),
        },
      },
    },
    async (request) => ({
      // A payee's invoices are its commission, supplies and credit notes (Payments' `payeeRef`
      // filter): never {Brand}'s own service to a customer (`platform_service`, TF-13).
      invoices: (await network.invoices(request.params.orgId)).flatMap((i) =>
        i.kind === 'platform_service'
          ? []
          : [
              {
                id: i.id,
                number: i.number,
                kind: i.kind,
                description: i.description,
                taxable: i.taxable,
                cgst: i.cgst,
                sgst: i.sgst,
                igst: i.igst,
                total: i.total,
                holdId: i.holdId,
                issuedAt: i.issuedAt,
                documentMediaId: i.recipientRef === request.params.orgId ? i.documentMediaId : null,
                toVendor: i.recipientRef === request.params.orgId,
              },
            ],
      ),
    }),
  );

  const linkOut = (l: Awaited<ReturnType<NetworkService['paymentLinks']>>[number]) => ({
    id: l.id,
    amount: l.amount,
    reference: l.purposeRef,
    description: l.description,
    status: l.status,
    shortUrl: l.shortUrl,
    expiresAt: l.expiresAt,
    holdId: l.holdId,
  });

  app.get(
    '/v1/orgs/:orgId/network/payment-links',
    {
      config: MONEY_READ,
      schema: {
        operationId: 'getVendorPaymentLinks',
        tags,
        params: OrgParams,
        response: { 200: z.object({ links: z.array(LinkDto) }) },
      },
    },
    async (request) => ({
      links: (await network.paymentLinks(request.params.orgId)).map(linkOut),
    }),
  );

  app.post(
    '/v1/orgs/:orgId/network/payment-links',
    {
      config: MONEY_MANAGE,
      schema: {
        operationId: 'createVendorPaymentLink',
        tags,
        params: OrgParams,
        body: z.object({
          amountPaise: z.string().regex(/^[1-9]\d{2,10}$/, 'at least ₹1, in paise'),
          description: z.string().trim().min(3).max(200),
          reference: z.string().trim().min(1).max(64),
          /** 1 to 30; the register's `payments.links.default_days` when left out. */
          expiresInDays: z.number().int().min(1).max(30).optional(),
        }),
        response: { 201: LinkDto },
      },
    },
    async (request, reply) =>
      reply
        .code(201)
        .send(
          linkOut(
            await network.createPaymentLink(request.params.orgId, request.body, actorOf(request)),
          ),
        ),
  );
}
