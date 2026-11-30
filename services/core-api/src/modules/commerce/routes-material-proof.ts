// Proof of material authenticity over HTTP (docs/design/material-proof.md §4; TP-06). The seller
// attaches and withdraws test certificates through its order permissions, organisation-scoped. A
// person checks their own order's; a business checks its orders through `org:purchases:receive`
// and its members read. Ops read any order's. The project's customer reads the materials used;
// anyone reads the authorised-seller badges for a page of search results. Another seller's,
// buyer's or business's order looks absent.
import {
  IdempotencyHeaders,
  idempotencyKeyOf,
  type FastifyRequest,
  type ZodApp,
} from '@platform/http';
import { AppError } from '@platform/kernel';
import { z } from 'zod';
import type { SettingsReader } from '../settings';
import { actorOf, Id, Reason } from './dto';
import {
  BADGE_PRODUCTS,
  type CertificateView,
  type MaterialProof,
  type OrderCertificatesView,
  type UsedLine,
} from './material-proof';
import {
  CERTIFICATE_KINDS,
  CHECK_OUTCOMES,
  CHECKER_KINDS,
  STANDINGS,
} from './material-proof-rules';
import { MATERIAL_PROOF_WRITES } from './material-proof-settings';

const USER = { auth: { authenticated: true, kinds: ['user'] } } as const;
const SELLER_READ = { auth: { permission: 'org:orders:read', orgScoped: true } } as const;
const SELLER_MANAGE = { auth: { permission: 'org:orders:manage', orgScoped: true } } as const;
const ORG_READ = {
  auth: { permission: 'org:purchases:read', kinds: ['user'], orgScoped: true },
} as const;
const ORG_RECEIVE = {
  auth: { permission: 'org:purchases:receive', kinds: ['user'], orgScoped: true },
} as const;
const OPS_READ = { auth: { permission: 'commerce:read', kinds: ['staff'] } } as const;
const PUBLIC = { auth: { public: true }, rateLimit: { max: 120, timeWindow: '1 minute' } } as const;
const tags = ['material-proof'];

const SellerOrderParams = z.object({ orgId: Id('org'), id: Id('mto') });
const SellerCertificateParams = SellerOrderParams.extend({ certificateId: Id('mtc') });
const MyOrderParams = z.object({ id: Id('mto') });
const MyCertificateParams = MyOrderParams.extend({ certificateId: Id('mtc') });
const OrgOrderParams = z.object({ orgId: Id('org'), orderId: Id('mto') });
const OrgCertificateParams = OrgOrderParams.extend({ certificateId: Id('mtc') });

/** A batch, heat or lot as printed: letters, digits and the usual separators. */
const Batch = z
  .string()
  .trim()
  .min(1)
  .max(60)
  .regex(/^[A-Za-z0-9][A-Za-z0-9 ./-]*$/, 'letters, digits, spaces, dots, slashes or dashes');

const CertificateBody = z.object({
  lineNos: z.array(z.number().int().min(1).max(9999)).min(1).max(100),
  kind: z.enum(CERTIFICATE_KINDS).describe('What the document is: mill test, cement test, …'),
  issuer: z.string().trim().min(2).max(120),
  number: z.string().trim().min(1).max(60),
  batch: Batch,
  issuedOn: z.iso.date().nullish(),
  fileId: Id('med'),
});

const CheckBody = z.object({
  outcome: z.enum(CHECK_OUTCOMES).describe('What the checker found'),
  batchSeen: Batch.nullish(),
  documentSeen: z.boolean(),
  markingSeen: z.boolean(),
  note: z.string().trim().min(3).max(500).nullish(),
});

const CheckDto = z.object({
  id: z.string(),
  outcome: z.enum(CHECK_OUTCOMES).describe('What the checker found'),
  batchSeen: z.string().nullable(),
  documentSeen: z.boolean(),
  markingSeen: z.boolean(),
  note: z.string().nullable(),
  checkerKind: z.enum(CHECKER_KINDS).describe('A person on their own order, or a business'),
  byYou: z.boolean(),
  checkedAt: z.iso.datetime(),
});

const CertificateDto = z.object({
  id: z.string(),
  lineNos: z.array(z.number().int()),
  kind: z.enum(CERTIFICATE_KINDS).describe('What the document is'),
  issuer: z.string(),
  number: z.string(),
  batch: z.string(),
  issuedOn: z.string().nullable(),
  file: z
    .object({
      status: z.string().describe('Media’s state of the file'),
      url: z.string().nullable(),
    })
    .nullable(),
  attachedAt: z.iso.datetime(),
  standing: z
    .enum(STANDINGS)
    .describe('Withdrawn, else the latest check’s outcome, else unchecked; never "verified"'),
  withdrawn: z.object({ at: z.iso.datetime(), reason: z.string() }).nullable(),
  checks: z.array(CheckDto),
});

const OrderCertificatesDto = z.object({
  orderId: z.string(),
  status: z.string().describe('The order’s state (materials-orders.md §3)'),
  enabled: z.boolean(),
  lines: z.array(
    z.object({
      lineNo: z.number().int(),
      description: z.string(),
      quantity: z.number().int(),
      unit: z.string(),
      required: z.boolean(),
      covered: z.boolean(),
    }),
  ),
  certificates: z.array(CertificateDto),
  mayAttach: z.boolean(),
  mayCheck: z.boolean(),
});

/** FG-11: Ops' queue of certificates, a page at a time. */
export const QUEUE_PAGE = 50;

const CertificateQueueDto = z.object({
  certificates: z.array(
    z.object({
      id: z.string(),
      orderId: z.string(),
      sellerOrgId: z.string(),
      lineNos: z.array(z.number().int()),
      kind: z.enum(CERTIFICATE_KINDS).describe('What the document is'),
      issuer: z.string(),
      number: z.string(),
      batch: z.string(),
      attachedAt: z.iso.datetime(),
      standing: z
        .enum(STANDINGS)
        .describe('Withdrawn, else the latest check’s outcome, else unchecked; never "verified"'),
      withdrawn: z.object({ at: z.iso.datetime(), reason: z.string() }).nullable(),
      latestCheck: CheckDto.omit({ id: true, byYou: true }).nullable(),
    }),
  ),
  next: z.string().nullable(),
});

const UsedDto = z.object({
  lines: z.array(
    z.object({
      orderId: z.string(),
      source: z
        .enum(['own', 'contractor'])
        .describe('The customer’s own order, or the contractor’s purchase for the project'),
      deliveredAt: z.iso.datetime().nullable(),
      sellerName: z.string(),
      authorised: z.enum(['distributor', 'dealer']).nullable(),
      lineNo: z.number().int(),
      description: z.string(),
      brand: z.string(),
      quantity: z.number().int(),
      unit: z.string(),
      batches: z.array(z.string()),
      certificates: z.array(CertificateDto),
    }),
  ),
});

const BadgesDto = z.object({
  badges: z.array(
    z.object({
      productId: z.string(),
      role: z.enum(['distributor', 'dealer']),
      brand: z.string(),
    }),
  ),
});

const certificateOut = (x: CertificateView): z.infer<typeof CertificateDto> => ({
  ...x,
  attachedAt: x.attachedAt.toISOString(),
  withdrawn: x.withdrawn ? { at: x.withdrawn.at.toISOString(), reason: x.withdrawn.reason } : null,
  checks: x.checks.map((ch) => ({ ...ch, checkedAt: ch.checkedAt.toISOString() })),
});
const viewOut = (v: OrderCertificatesView): z.infer<typeof OrderCertificatesDto> => ({
  ...v,
  certificates: v.certificates.map(certificateOut),
});
const usedOut = (l: UsedLine) => ({
  ...l,
  deliveredAt: l.deliveredAt?.toISOString() ?? null,
  certificates: l.certificates.map(certificateOut),
});

const keyOf = (request: FastifyRequest) => {
  const key = idempotencyKeyOf(request);
  if (!key) {
    throw new AppError(
      'IDEMPOTENCY_KEY_REQUIRED',
      422,
      'Send an Idempotency-Key header: a retry must not record it twice.',
    );
  }
  return key;
};

export function registerMaterialProofRoutes(
  app: ZodApp,
  deps: { proof: MaterialProof; settings: SettingsReader },
): void {
  const { proof, settings } = deps;
  /** A person's certificate and check changes an hour, in force at the request. */
  const rateLimit = {
    max: () => settings.at(MATERIAL_PROOF_WRITES),
    timeWindow: '1 hour',
    keyGenerator: (request: FastifyRequest) => {
      const principal = request.principal as { userId?: string } | null;
      return principal?.userId ? `material-proof:${principal.userId}` : request.ip;
    },
  };

  // ---- The seller ----
  app.get(
    '/v1/orgs/:orgId/seller-orders/:id/certificates',
    {
      config: SELLER_READ,
      schema: {
        operationId: 'sellerOrderCertificates',
        tags,
        params: SellerOrderParams,
        response: { 200: OrderCertificatesDto },
      },
    },
    async (request) => viewOut(await proof.sellerView(request.params.orgId, request.params.id)),
  );
  app.post(
    '/v1/orgs/:orgId/seller-orders/:id/certificates',
    {
      config: { ...SELLER_MANAGE, rateLimit },
      schema: {
        operationId: 'attachSellerOrderCertificate',
        tags,
        params: SellerOrderParams,
        headers: IdempotencyHeaders,
        /**
         * 409 `MATERIAL_PROOF_OFF`, `ORDER_INVALID_STATE`, `CERTIFICATE_LIMIT`,
         * `IDEMPOTENCY_MISMATCH`; 422 `CERTIFICATE_INVALID`, `CERTIFICATE_FILE_INVALID`,
         * `IDEMPOTENCY_KEY_REQUIRED`.
         */
        body: CertificateBody,
        response: { 200: OrderCertificatesDto },
      },
    },
    async (request) => {
      const { orgId, id } = request.params;
      await proof.attach(orgId, id, request.body, keyOf(request), actorOf(request));
      return viewOut(await proof.sellerView(orgId, id));
    },
  );
  app.post(
    '/v1/orgs/:orgId/seller-orders/:id/certificates/:certificateId/withdraw',
    {
      config: { ...SELLER_MANAGE, rateLimit },
      schema: {
        operationId: 'withdrawSellerOrderCertificate',
        tags,
        params: SellerCertificateParams,
        /** 409 `CERTIFICATE_CHECKED`, `CERTIFICATE_WITHDRAWN`, `MATERIAL_PROOF_OFF`. */
        body: z.object({ reason: Reason }),
        response: { 200: OrderCertificatesDto },
      },
    },
    async (request) => {
      const { orgId, id, certificateId } = request.params;
      await proof.withdraw(orgId, id, certificateId, request.body.reason, actorOf(request));
      return viewOut(await proof.sellerView(orgId, id));
    },
  );

  // ---- A person's own order (a project order, or a personal shop order) ----
  app.get(
    '/v1/materials-orders/:id/certificates',
    {
      config: USER,
      schema: {
        operationId: 'myOrderCertificates',
        tags,
        params: MyOrderParams,
        response: { 200: OrderCertificatesDto },
      },
    },
    async (request) => viewOut(await proof.personView(actorOf(request).id, request.params.id)),
  );
  app.post(
    '/v1/materials-orders/:id/certificates/:certificateId/checks',
    {
      config: { ...USER, rateLimit },
      schema: {
        operationId: 'checkMyOrderCertificate',
        tags,
        params: MyCertificateParams,
        headers: IdempotencyHeaders,
        /**
         * 409 `MATERIAL_PROOF_OFF`, `ORDER_INVALID_STATE`, `CERTIFICATE_WITHDRAWN`,
         * `BUSINESS_ORDER`, `IDEMPOTENCY_MISMATCH`; 422 `CHECK_NO_EVIDENCE`,
         * `CHECK_NOTE_REQUIRED`.
         */
        body: CheckBody,
        response: { 200: OrderCertificatesDto },
      },
    },
    async (request) => {
      const actor = actorOf(request);
      const { id, certificateId } = request.params;
      await proof.personCheck(id, certificateId, request.body, keyOf(request), actor);
      return viewOut(await proof.personView(actor.id, id));
    },
  );

  // ---- A business's order ----
  app.get(
    '/v1/orgs/:orgId/receiving/:orderId/certificates',
    {
      config: ORG_READ,
      schema: {
        operationId: 'orgOrderCertificates',
        tags,
        params: OrgOrderParams,
        response: { 200: OrderCertificatesDto },
      },
    },
    async (request) =>
      viewOut(
        await proof.businessView(request.params.orgId, request.params.orderId, actorOf(request).id),
      ),
  );
  app.post(
    '/v1/orgs/:orgId/receiving/:orderId/certificates/:certificateId/checks',
    {
      config: { ...ORG_RECEIVE, rateLimit },
      schema: {
        operationId: 'checkOrgOrderCertificate',
        tags,
        params: OrgCertificateParams,
        headers: IdempotencyHeaders,
        /** As the person's check. */
        body: CheckBody,
        response: { 200: OrderCertificatesDto },
      },
    },
    async (request) => {
      const actor = actorOf(request);
      const { orgId, orderId, certificateId } = request.params;
      await proof.businessCheck(orgId, orderId, certificateId, request.body, keyOf(request), actor);
      return viewOut(await proof.businessView(orgId, orderId, actor.id));
    },
  );

  // ---- Ops ----
  app.get(
    '/admin/commerce/orders/:id/certificates',
    {
      config: OPS_READ,
      schema: {
        operationId: 'adminOrderCertificates',
        tags,
        params: MyOrderParams,
        response: { 200: OrderCertificatesDto },
      },
    },
    async (request) => viewOut(await proof.opsView(request.params.id)),
  );

  // FG-11: Ops' queue across orders (§10 Q5: a mismatch is shown to Ops; nothing automatic).
  app.get(
    '/admin/commerce/certificates',
    {
      config: OPS_READ,
      schema: {
        operationId: 'adminCertificateQueue',
        tags,
        querystring: z.object({
          standing: z
            .enum(STANDINGS)
            .optional()
            .describe('Withdrawn, else the latest check’s outcome, else unchecked'),
          /** The page after this certificate. */
          before: Id('mtc').optional(),
        }),
        response: { 200: CertificateQueueDto },
      },
    },
    async (request) => {
      const { rows, next } = await proof.staffQueue({ ...request.query, limit: QUEUE_PAGE });
      return {
        certificates: rows.map(({ certificate: x, latest, standing }) => ({
          id: x.id,
          orderId: x.orderId,
          sellerOrgId: x.sellerOrgId,
          lineNos: x.lineNos,
          kind: x.kind,
          issuer: x.issuer,
          number: x.number,
          batch: x.batch,
          attachedAt: x.createdAt.toISOString(),
          standing,
          withdrawn:
            x.withdrawnAt && x.withdrawReason
              ? { at: x.withdrawnAt.toISOString(), reason: x.withdrawReason }
              : null,
          latestCheck: latest && { ...latest, checkedAt: latest.checkedAt.toISOString() },
        })),
        next,
      };
    },
  );

  // ---- The project's materials used (P9) ----
  app.get(
    '/v1/projects/:projectId/materials-used',
    {
      config: USER,
      schema: {
        operationId: 'myProjectMaterialsUsed',
        tags,
        params: z.object({ projectId: Id('prj') }),
        response: { 200: UsedDto },
      },
    },
    async (request) => ({
      lines: (await proof.materialsUsed(actorOf(request).id, request.params.projectId)).map(
        usedOut,
      ),
    }),
  );

  // ---- Badges for a page of search results (P7) ----
  app.get(
    '/v1/commerce/authorised-badges',
    {
      config: PUBLIC,
      schema: {
        operationId: 'authorisedBadges',
        tags,
        querystring: z.object({
          productIds: z
            .string()
            .transform((s) => [...new Set(s.split(',').filter(Boolean))])
            .pipe(z.array(Id('prd')).min(1).max(BADGE_PRODUCTS)),
        }),
        response: { 200: BadgesDto },
      },
    },
    async (request) => ({ badges: await proof.badgesFor(request.query.productIds) }),
  );
}
