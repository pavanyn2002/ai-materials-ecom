// A business's own suppliers, rate agreements and call-offs over HTTP (docs/design/
// rate-agreements.md §4; plan TD-27). The business's routes are its active organisation's:
// members read (`org:purchases:read`), those who prepare draft call-offs and ask approval
// (`:prepare`), those who place invite suppliers, agree rates and place call-offs (`:place`).
// The supplier's are its own organisation's (Seller Hub): it reads with `org:orders:read` and
// joins, confirms and ends with `org:offers:manage`. Neither side reaches another business's or
// another supplier's link, agreement or call-off: each is found by its owner, else 404. Every
// change is limited per person (`commerce.rate_agreements.writes_per_hour`).
import { idempotent, storedResult } from '@platform/db-kit';
import {
  IdempotencyHeaders,
  idempotencyKeyOf,
  type FastifyRequest,
  type ZodApp,
} from '@platform/http';
import type { Clock } from '@platform/kernel';
import type { Db } from '@platform/outbox';
import { z } from 'zod';
import type { SettingsReader } from '../settings';
import type { CallOffs } from './call-offs';
import type { Checkouts } from './checkouts';
import { actorOf, Id } from './dto';
import { PaymentDto, type MarketplaceViews } from './marketplace-dto';
import {
  AgreementDto,
  agreementOut,
  BuyerLinkDto,
  buyerLinkOut,
  CallOffBody,
  CallOffDto,
  callOffOut,
  CompareDto,
  SupplierLinkDto,
  supplierLinkOut,
  TermsBody,
} from './rate-agreement-dto';
import { MAX_SUPPLIER_LABEL } from './rate-agreement-rules';
import { RATE_AGREEMENT_WRITES } from './rate-agreement-settings';
import type { RateAgreements } from './rate-agreements';
import type { RateAgreement } from './schema-rate-agreements';
import type { SupplierLinks } from './supplier-links';

const READ = {
  auth: { permission: 'org:purchases:read', kinds: ['user'], orgScoped: true },
} as const;
const PREPARE = {
  auth: { permission: 'org:purchases:prepare', kinds: ['user'], orgScoped: true },
} as const;
const PLACE = {
  auth: { permission: 'org:purchases:place', kinds: ['user'], orgScoped: true },
} as const;
const SELLER_READ = { auth: { permission: 'org:orders:read', orgScoped: true } } as const;
const SELLER_MANAGE = { auth: { permission: 'org:offers:manage', orgScoped: true } } as const;
const tags = ['rate-agreements'];

const OrgParams = z.object({ orgId: Id('org') });
const LinkParams = OrgParams.extend({ linkId: Id('csl') });
const AgreementParams = OrgParams.extend({ agreementId: Id('rag') });
const CallOffParams = AgreementParams.extend({ callOffId: Id('cof') });
const Contact = z.object({
  name: z.string().trim().min(2).max(100),
  phone: z.string().regex(/^[6-9]\d{9}$/, 'a 10-digit mobile number'),
});

export function registerRateAgreementRoutes(
  app: ZodApp,
  deps: {
    db: Db;
    clock: Clock;
    settings: SettingsReader;
    links: SupplierLinks;
    agreements: RateAgreements;
    callOffs: CallOffs;
    checkouts: Pick<Checkouts, 'abandon'>;
    views: MarketplaceViews;
    names: (orgIds: readonly string[]) => Promise<Map<string, string>>;
  },
): void {
  const { db, clock, settings, links, agreements, callOffs, names } = deps;
  const rateLimit = {
    max: () => settings.at(RATE_AGREEMENT_WRITES),
    timeWindow: '1 hour',
    keyGenerator: (request: FastifyRequest) => {
      const principal = request.principal as { userId?: string } | null;
      return principal?.userId ? `rate-agreements:${principal.userId}` : request.ip;
    },
  };
  const write = <C extends object>(config: C) => ({ ...config, rateLimit });

  /** An agreement as one side reads it, the other party named. */
  async function out(row: RateAgreement, as: 'buyer' | 'supplier') {
    const party = as === 'buyer' ? row.sellerOrgId : row.buyerOrgId;
    const nameOf = await names([party]);
    return agreementOut(await agreements.detailOf(row), nameOf.get(party) ?? null);
  }
  async function listOut(rows: readonly RateAgreement[], as: 'buyer' | 'supplier') {
    const nameOf = await names([
      ...new Set(rows.map((r) => (as === 'buyer' ? r.sellerOrgId : r.buyerOrgId))),
    ]);
    // Every agreement's versions and use read together, not one agreement at a time.
    return (await agreements.detailsOf(rows)).map((detail) => {
      const row = detail.agreement;
      const party = as === 'buyer' ? row.sellerOrgId : row.buyerOrgId;
      return agreementOut(detail, nameOf.get(party) ?? null);
    });
  }
  const linkOut = async (orgId: string, linkId: string) =>
    supplierLinkOut((await links.views([await links.get(orgId, linkId)]))[0]!);

  // ---- The business's suppliers (A1) -----------------------------------------------------------

  app.get(
    '/v1/orgs/:orgId/suppliers',
    {
      config: READ,
      schema: {
        operationId: 'businessSuppliers',
        tags,
        params: OrgParams,
        response: { 200: z.object({ suppliers: z.array(SupplierLinkDto) }) },
      },
    },
    async (request) => ({
      suppliers: (await links.views(await links.list(request.params.orgId))).map(supplierLinkOut),
    }),
  );

  app.post(
    '/v1/orgs/:orgId/suppliers',
    {
      config: write(PLACE),
      schema: {
        operationId: 'inviteSupplier',
        tags,
        params: OrgParams,
        /** A1: a one-time code for the supplier; 409 `SUPPLIER_INVITES_LIMIT`. */
        body: z.strictObject({ label: z.string().trim().min(1).max(MAX_SUPPLIER_LABEL) }),
        response: { 201: SupplierLinkDto },
      },
    },
    async (request, reply) => {
      const { orgId } = request.params;
      const row = await links.invite(orgId, request.body.label, actorOf(request));
      return reply.code(201).send(await linkOut(orgId, row.id));
    },
  );

  app.post(
    '/v1/orgs/:orgId/suppliers/:linkId/end',
    {
      config: write(PLACE),
      schema: {
        operationId: 'endSupplier',
        tags,
        params: LinkParams,
        /** A1: an invite withdrawn, or a link ended with its agreements and open quotes. */
        response: { 200: SupplierLinkDto },
      },
    },
    async (request) => {
      const { orgId, linkId } = request.params;
      await links.endByBuyer(orgId, linkId, actorOf(request));
      return linkOut(orgId, linkId);
    },
  );

  // ---- The supplier's buyers (Seller Hub, A1) ---------------------------------------------------

  app.get(
    '/v1/orgs/:orgId/buyer-links',
    {
      config: SELLER_READ,
      schema: {
        operationId: 'supplierBuyers',
        tags,
        params: OrgParams,
        response: { 200: z.object({ buyers: z.array(BuyerLinkDto) }) },
      },
    },
    async (request) => {
      const rows = await links.listForSeller(request.params.orgId);
      const nameOf = await names([...new Set(rows.map((r) => r.buyerOrgId))]);
      return { buyers: rows.map((r) => buyerLinkOut(r, nameOf)) };
    },
  );

  app.post(
    '/v1/orgs/:orgId/buyer-links/accept',
    {
      config: write(SELLER_MANAGE),
      schema: {
        operationId: 'joinBuyer',
        tags,
        params: OrgParams,
        /**
         * A1: the supplier joins the business that gave it the code, with its own organisation.
         * 404 `INVITE_UNKNOWN`; 409 `SUPPLIER_ALREADY_LINKED`; 422 `SUPPLIER_OWN_BUSINESS`.
         */
        body: z.strictObject({ code: z.string().trim().min(12).max(20) }),
        response: { 200: BuyerLinkDto },
      },
    },
    async (request) => {
      const row = await links.accept(request.params.orgId, request.body.code, actorOf(request));
      return buyerLinkOut(row, await names([row.buyerOrgId]));
    },
  );

  app.post(
    '/v1/orgs/:orgId/buyer-links/:linkId/end',
    {
      config: write(SELLER_MANAGE),
      schema: {
        operationId: 'endBuyer',
        tags,
        params: LinkParams,
        response: { 200: BuyerLinkDto },
      },
    },
    async (request) => {
      const row = await links.endBySeller(
        request.params.orgId,
        request.params.linkId,
        actorOf(request),
      );
      return buyerLinkOut(row, await names([row.buyerOrgId]));
    },
  );

  // ---- The business's agreements (A3, A4) -------------------------------------------------------

  app.get(
    '/v1/orgs/:orgId/rate-agreements',
    {
      config: READ,
      schema: {
        operationId: 'rateAgreements',
        tags,
        params: OrgParams,
        response: { 200: z.object({ agreements: z.array(AgreementDto) }) },
      },
    },
    async (request) => ({
      agreements: await listOut(await agreements.listForBuyer(request.params.orgId), 'buyer'),
    }),
  );

  app.post(
    '/v1/orgs/:orgId/rate-agreements',
    {
      config: write(PLACE),
      schema: {
        operationId: 'proposeRateAgreement',
        tags,
        params: OrgParams,
        /**
         * A3: its first version proposed to a supplier that joined. 409 `SUPPLIER_NOT_ACTIVE`,
         * `AGREEMENT_LIMIT`, `RATE_AGREEMENTS_OFF`; 422 `RATE_TERMS_INVALID` with `problems`.
         */
        body: z.strictObject({
          supplierLinkId: Id('csl'),
          name: z.string().trim().min(1).max(80),
          terms: TermsBody,
        }),
        response: { 201: AgreementDto },
      },
    },
    async (request, reply) => {
      const row = await agreements.propose(request.params.orgId, request.body, actorOf(request));
      return reply.code(201).send(await out(row, 'buyer'));
    },
  );

  app.get(
    '/v1/orgs/:orgId/rate-agreements/:agreementId',
    {
      config: READ,
      schema: {
        operationId: 'rateAgreement',
        tags,
        params: AgreementParams,
        response: { 200: AgreementDto },
      },
    },
    async (request) =>
      out(await agreements.forBuyer(request.params.orgId, request.params.agreementId), 'buyer'),
  );

  app.post(
    '/v1/orgs/:orgId/rate-agreements/:agreementId/versions',
    {
      config: write(PLACE),
      schema: {
        operationId: 'amendRateAgreement',
        tags,
        params: AgreementParams,
        /**
         * A3: the next version, on the latest read (`basedOn`). 409 `AGREEMENT_CHANGED`,
         * `AGREEMENT_NOT_OPEN`, `AGREEMENT_VERSIONS_FULL`; 422 `RATE_TERMS_INVALID`.
         */
        body: z.strictObject({ basedOn: z.number().int().min(1), terms: TermsBody }),
        response: { 201: AgreementDto },
      },
    },
    async (request, reply) => {
      const { orgId, agreementId } = request.params;
      const row = await agreements.amend(orgId, agreementId, request.body, actorOf(request));
      return reply.code(201).send(await out(row, 'buyer'));
    },
  );

  app.post(
    '/v1/orgs/:orgId/rate-agreements/:agreementId/end',
    {
      config: write(PLACE),
      schema: {
        operationId: 'endRateAgreement',
        tags,
        params: AgreementParams,
        /** A4: ended by the business; its drafts cancelled; orders placed stand. */
        response: { 200: AgreementDto },
      },
    },
    async (request) => {
      const { orgId, agreementId } = request.params;
      return out(await agreements.endByBuyer(orgId, agreementId, actorOf(request)), 'buyer');
    },
  );

  app.get(
    '/v1/orgs/:orgId/rate-agreements/:agreementId/compare',
    {
      config: READ,
      schema: {
        operationId: 'compareRateAgreement',
        tags,
        params: AgreementParams,
        /** A5: each agreed price beside the supplier's own and the market's best at a site. */
        querystring: z.object({ contextId: Id('pcx') }),
        response: { 200: CompareDto },
      },
    },
    async (request) => ({
      lines: await callOffs.compare(
        request.params.orgId,
        request.params.agreementId,
        request.query.contextId,
      ),
    }),
  );

  // ---- Call-offs (A5 to A8) ---------------------------------------------------------------------

  app.get(
    '/v1/orgs/:orgId/rate-agreements/:agreementId/call-offs',
    {
      config: READ,
      schema: {
        operationId: 'callOffs',
        tags,
        params: AgreementParams,
        response: { 200: z.object({ callOffs: z.array(CallOffDto) }) },
      },
    },
    async (request) => {
      const { orgId, agreementId } = request.params;
      await agreements.forBuyer(orgId, agreementId);
      return { callOffs: (await callOffs.list(orgId, agreementId)).map(callOffOut) };
    },
  );

  app.post(
    '/v1/orgs/:orgId/rate-agreements/:agreementId/call-offs',
    {
      config: write(PREPARE),
      schema: {
        operationId: 'draftCallOff',
        tags,
        params: AgreementParams,
        /**
         * A6: a draft at the version in force, at its rates. 409 `AGREEMENT_NOT_OPEN`,
         * `AGREEMENT_EXPIRED`, `AGREEMENT_CAPACITY`, `CALL_OFF_LIMIT`; 422 `CALL_OFF_INVALID`
         * with each line's `problem`, `CONTEXT_INVALID`, `SITE_ADDRESS_REQUIRED`.
         */
        body: CallOffBody,
        response: { 201: CallOffDto },
      },
    },
    async (request, reply) => {
      const { orgId, agreementId } = request.params;
      const row = await callOffs.draft(orgId, agreementId, request.body, actorOf(request));
      return reply.code(201).send(callOffOut(row));
    },
  );

  app.get(
    '/v1/orgs/:orgId/rate-agreements/:agreementId/call-offs/:callOffId',
    {
      config: READ,
      schema: {
        operationId: 'callOff',
        tags,
        params: CallOffParams,
        response: { 200: CallOffDto },
      },
    },
    async (request) => {
      const { orgId, agreementId, callOffId } = request.params;
      return callOffOut(await callOffs.get(orgId, agreementId, callOffId));
    },
  );

  app.post(
    '/v1/orgs/:orgId/rate-agreements/:agreementId/call-offs/:callOffId/approval',
    {
      config: write(PREPARE),
      schema: {
        operationId: 'askCallOffApproval',
        tags,
        params: CallOffParams,
        /**
         * purchasing.md P11: approval asked for the draft as it would be placed. 409
         * `PURCHASE_APPROVAL_NOT_NEEDED`, `PURCHASE_APPROVAL_LIMIT`, `CALL_OFF_NOT_DRAFT`.
         */
        body: z.strictObject({ note: z.string().trim().min(1).max(300).optional() }),
        response: {
          201: z.object({
            id: z.string(),
            status: z
              .string()
              .describe("The purchase approval's state, one of purchase-approval-rules' statuses"),
            amountPaise: z.string(),
          }),
        },
      },
    },
    async (request, reply) => {
      const { orgId, agreementId, callOffId } = request.params;
      const row = await callOffs.askApproval(
        orgId,
        agreementId,
        callOffId,
        request.body.note,
        actorOf(request),
      );
      return reply
        .code(201)
        .send({ id: row.id, status: row.status, amountPaise: String(row.amountPaise) });
    },
  );

  app.post(
    '/v1/orgs/:orgId/rate-agreements/:agreementId/call-offs/:callOffId/place',
    {
      config: write(PLACE),
      schema: {
        operationId: 'placeCallOff',
        tags,
        params: CallOffParams,
        headers: IdempotencyHeaders,
        /**
         * A6, A7: a checkout at the agreed rates for the call-off's site, answered as
         * `POST /v1/checkouts`. 409 `AGREEMENT_CHANGED`, `AGREEMENT_EXPIRED`,
         * `AGREEMENT_NOT_OPEN`, `AGREEMENT_CAPACITY`, `CALL_OFF_NOT_DRAFT`, `SELLER_INELIGIBLE`,
         * `PRICE_CHANGED`, `OUT_OF_STOCK` and the approval codes (P12); 422 `BUYER_NOT_VERIFIED`.
         */
        body: z.strictObject({
          contact: Contact,
          floor: z.string().trim().max(100).optional(),
          note: z.string().trim().max(500).optional(),
          expectedPayPaise: z
            .string()
            .regex(/^[1-9]\d{0,14}$/)
            .optional(),
        }),
        response: { 201: PaymentDto },
      },
    },
    async (request, reply) => {
      const { orgId, agreementId, callOffId } = request.params;
      const actor = actorOf(request);
      const scope = `placeCallOff:${actor.id}:${callOffId}`;
      const key = idempotencyKeyOf(request);
      const replayed = await storedResult<z.infer<typeof PaymentDto>>(db, {
        scope,
        key,
        request: request.body,
      });
      if (replayed) return reply.code(201).send(replayed.body);
      const prepared = await callOffs.preparePlace(
        orgId,
        agreementId,
        callOffId,
        request.body,
        actor,
      );
      try {
        const result = await idempotent(
          db,
          { scope, key, request: request.body, clock },
          async (tx) => {
            const { checkout, orders } = await callOffs.commitPlace(tx, prepared, actor);
            return {
              status: 201,
              body: {
                checkout: await deps.views.checkoutOut(checkout, orders),
                intentId: prepared.checkout.intent.intentId,
                expiresAt: prepared.checkout.intent.expiresAt.toISOString(),
                payment: prepared.checkout.intent.checkout,
              },
            };
          },
        );
        if (result.replayed) await deps.checkouts.abandon(prepared.checkout);
        return reply.code(201).send(result.body);
      } catch (error) {
        await deps.checkouts.abandon(prepared.checkout);
        throw error;
      }
    },
  );

  app.post(
    '/v1/orgs/:orgId/rate-agreements/:agreementId/call-offs/:callOffId/cancel',
    {
      config: write(PREPARE),
      schema: {
        operationId: 'cancelCallOff',
        tags,
        params: CallOffParams,
        /** A6: a draft cancelled; 409 `CALL_OFF_NOT_DRAFT` once placed (cancel its order). */
        response: { 200: CallOffDto },
      },
    },
    async (request) => {
      const { orgId, agreementId, callOffId } = request.params;
      return callOffOut(await callOffs.cancel(orgId, agreementId, callOffId, actorOf(request)));
    },
  );

  // ---- The supplier's agreements (Seller Hub, A3) -----------------------------------------------

  app.get(
    '/v1/orgs/:orgId/supplier-agreements',
    {
      config: SELLER_READ,
      schema: {
        operationId: 'supplierAgreements',
        tags,
        params: OrgParams,
        response: { 200: z.object({ agreements: z.array(AgreementDto) }) },
      },
    },
    async (request) => ({
      agreements: await listOut(await agreements.listForSeller(request.params.orgId), 'supplier'),
    }),
  );

  app.get(
    '/v1/orgs/:orgId/supplier-agreements/:agreementId',
    {
      config: SELLER_READ,
      schema: {
        operationId: 'supplierAgreement',
        tags,
        params: AgreementParams,
        response: { 200: AgreementDto },
      },
    },
    async (request) =>
      out(await agreements.forSeller(request.params.orgId, request.params.agreementId), 'supplier'),
  );

  app.post(
    '/v1/orgs/:orgId/supplier-agreements/:agreementId/versions/:version/decision',
    {
      config: write(SELLER_MANAGE),
      schema: {
        operationId: 'decideRateAgreement',
        tags,
        params: AgreementParams.extend({ version: z.coerce.number().int().min(1) }),
        /**
         * A3: the supplier confirms or rejects the version waiting. 409 `AGREEMENT_CHANGED`
         * (not waiting), `AGREEMENT_NOT_OPEN`, `AGREEMENT_EXPIRED`, `RATE_AGREEMENTS_OFF`.
         */
        body: z.strictObject({
          decision: z.enum(['confirm', 'reject']),
          note: z.string().trim().min(1).max(500).optional(),
        }),
        response: { 200: AgreementDto },
      },
    },
    async (request) => {
      const { orgId, agreementId, version } = request.params;
      const row = await agreements.decide(
        orgId,
        agreementId,
        version,
        request.body,
        actorOf(request),
      );
      return out(row, 'supplier');
    },
  );

  app.post(
    '/v1/orgs/:orgId/supplier-agreements/:agreementId/end',
    {
      config: write(SELLER_MANAGE),
      schema: {
        operationId: 'endSupplierAgreement',
        tags,
        params: AgreementParams,
        response: { 200: AgreementDto },
      },
    },
    async (request) => {
      const { orgId, agreementId } = request.params;
      return out(await agreements.endBySeller(orgId, agreementId, actorOf(request)), 'supplier');
    },
  );
}
