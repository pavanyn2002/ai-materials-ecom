// A business's purchase approvals over HTTP (docs/design/purchasing.md §8; plan TD-05): its
// members read the policy and the requests; its owners keep the policy; those who prepare its
// purchases ask for approval of a saved purchase's revision and withdraw their request; a member
// with the authority (an owner, or one the policy names, within their limit and sites) approves or
// rejects it. Organisation-scoped: the session's active organisation only, so another business's
// request is never reached, by id or otherwise. Who may decide is settled on the server from the
// session and the policy in force, never from what the page sent.
import { requirePrincipal } from '@platform/authz';
import type { FastifyRequest, ZodApp } from '@platform/http';
import type { Clock } from '@platform/kernel';
import { z } from 'zod';
import type { SettingsReader } from '../settings';
import { actorOf, Id, When } from './dto';
import type { CommercePorts } from './ports';
import {
  APPROVAL_SUBJECTS,
  authorityOf,
  MAX_APPROVAL_NOTE,
  MAX_PRICE_TOLERANCE_BPS,
  PAY_WITH,
  POLICY_APPROVERS_CEILING,
  PURCHASE_APPROVAL_STATUSES,
  standingOfApproval,
  type PurchasePolicyBody,
} from './purchase-approval-rules';
import type { ApprovalViewer, PolicyInForce, PurchaseApprovals } from './purchase-approvals';
import { MAX_RFQ_LINES } from './rfq-rules';
import type { Rfqs } from './rfqs';
import { withAccess } from './routes-boqs';
import type { SavedPurchases } from './saved-purchases';
import type { PurchaseApproval } from './schema-purchase-approvals';
import { APPROVAL_DECISIONS } from './settings';

const READ = {
  auth: { permission: 'org:purchases:read', kinds: ['user'], orgScoped: true },
} as const;
const PREPARE = {
  auth: { permission: 'org:purchases:prepare', kinds: ['user'], orgScoped: true },
} as const;
const APPROVE = {
  auth: { permission: 'org:purchases:approve', kinds: ['user'], orgScoped: true },
} as const;
/** An RFQ's routes are its buyer's, by the session's access to it (boq.md B11). */
const USER = { auth: { authenticated: true, kinds: ['user'] } } as const;
const tags = ['purchase-approvals'];

const OrgParams = z.object({ orgId: Id('org') });
const ApprovalParams = OrgParams.extend({ approvalId: Id('pap') });
const PurchaseParams = OrgParams.extend({ purchaseId: Id('spu') });
const Note = z.string().trim().min(1).max(MAX_APPROVAL_NOTE);
/** Whole paise as digits: an amount before GST. */
const Paise = z.string().regex(/^(0|[1-9][0-9]{0,15})$/);
/** A member's user id as Identity gives it. */
const UserId = z.string().regex(/^usr_[0-9A-Z]{26}$/);

const PolicyFields = {
  /** Off: the business buys as it did before any policy. */
  enabled: z.boolean(),
  /** A purchase whose goods before GST come to less needs no approval; `0`: every purchase. */
  approvalFromPaise: Paise,
  /** Whether the member who asked may approve their own request. */
  selfApproval: z.boolean(),
  /** How far a product's amount may rise above what was approved (basis points); 0: not at all. */
  priceToleranceBps: z.number().int().min(0).max(MAX_PRICE_TOLERANCE_BPS),
  /** Members besides the owners who approve, each up to a limit and for some sites or all. */
  approvers: z
    .array(
      z.strictObject({
        userId: UserId,
        limitPaise: Paise.nullable(),
        contextIds: z.array(Id('pcx')).min(1).max(200).nullable(),
      }),
    )
    .max(POLICY_APPROVERS_CEILING),
};

const PolicyDto = z.object({
  /** 0: the business never saved a policy; nothing is asked. */
  version: z.number().int(),
  ...PolicyFields,
  savedBy: z.string().nullable(),
  savedAt: When.nullable(),
  /** The business's active members, for naming approvers; only for one who keeps the policy. */
  members: z.array(
    z.object({ userId: z.string(), role: z.string(), displayName: z.string().nullable() }),
  ),
});

const ApprovalDto = z.object({
  id: z.string(),
  /** As it reads now: one still in play past `expiresAt` is `expired`. */
  status: z.enum(PURCHASE_APPROVAL_STATUSES),
  subjectKind: z.enum(APPROVAL_SUBJECTS),
  subjectId: z.string(),
  /** A saved purchase's revision; null for an RFQ. */
  subjectRevision: z.number().int().nullable(),
  /** Its goods before GST (paise). */
  amountPaise: z.string(),
  procurementContextId: z.string().nullable(),
  city: z.string(),
  pincode: z.string().nullable(),
  payWith: z.enum(PAY_WITH),
  policyVersion: z.number().int(),
  requestedBy: z.string(),
  requestedAt: When,
  note: z.string().nullable(),
  expiresAt: When,
  decidedBy: z.string().nullable(),
  decidedAt: When.nullable(),
  decidedAs: z.enum(['owner', 'delegate']).nullable(),
  decisionNote: z.string().nullable(),
  /** The checkout it let through. */
  usedCheckoutId: z.string().nullable(),
  /** Whether the member reading it may decide it now, under the policy in force. */
  mayDecide: z.boolean(),
});

const DetailDto = ApprovalDto.extend({
  lines: z.array(
    z.object({
      variantId: z.string(),
      /** The product's name; null for one the catalogue no longer has. */
      title: z.string().nullable(),
      sellerOrgId: z.string(),
      sellerName: z.string().nullable(),
      quantity: z.number().int(),
      /** All its units before GST (paise). */
      amountPaise: z.string(),
      sample: z.boolean(),
    }),
  ),
});

const iso = (d: Date | null) => (d ? d.toISOString() : null);

/** Who acts: themselves, and whether their role in the active organisation approves by itself. */
function viewerOf(request: FastifyRequest): ApprovalViewer {
  return {
    id: actorOf(request).id,
    owner: requirePrincipal(request).permissions.includes('org:purchases:approve'),
  };
}

export function registerPurchaseApprovalRoutes(
  app: ZodApp,
  deps: {
    clock: Clock;
    approvals: PurchaseApprovals;
    purchases: Pick<SavedPurchases, 'quote' | 'stillAt'>;
    rfqs: Pick<Rfqs, 'quoteOrder'>;
    ports: Pick<CommercePorts, 'variants' | 'names'>;
    settings: SettingsReader;
    /**
     * FG-23 (off-platform-purchases.md O-P4): an outside order's lines and supplier by name, as
     * its approval's lines name its item keys and supplier ids rather than variants and sellers.
     */
    outside?: {
      namesOf(
        orgId: string,
        poId: string,
      ): Promise<{ items: Map<string, string>; suppliers: Map<string, string> }>;
    };
  },
): void {
  const { clock, approvals, purchases, rfqs, ports, settings } = deps;
  /** A person's requests, decisions and policy saves an hour, in force at the request. */
  const rateLimit = {
    max: () => settings.at(APPROVAL_DECISIONS),
    timeWindow: '1 hour',
    keyGenerator: (request: FastifyRequest) => {
      const principal = request.principal as { userId?: string } | null;
      return principal?.userId ? `approvals:${principal.userId}` : request.ip;
    },
  };

  const approvalOut = (
    row: PurchaseApproval,
    viewer: ApprovalViewer,
    policy: PurchasePolicyBody,
  ): z.infer<typeof ApprovalDto> => {
    const status = standingOfApproval(row, clock.now());
    const authority = authorityOf(
      policy,
      { userId: viewer.id, owner: viewer.owner },
      {
        requestedBy: row.requestedBy,
        amountPaise: row.amountPaise,
        contextId: row.procurementContextId,
      },
    );
    return {
      id: row.id,
      status,
      subjectKind: row.subjectKind,
      subjectId: row.subjectId,
      subjectRevision: row.subjectRevision,
      amountPaise: String(row.amountPaise),
      procurementContextId: row.procurementContextId,
      city: row.snapshot.city,
      pincode: row.snapshot.pincode,
      payWith: row.snapshot.payWith ?? 'checkout',
      policyVersion: row.policyVersion,
      requestedBy: row.requestedBy,
      requestedAt: row.requestedAt.toISOString(),
      note: row.note,
      expiresAt: row.expiresAt.toISOString(),
      decidedBy: row.decidedBy,
      decidedAt: iso(row.decidedAt),
      decidedAs: row.decidedAs,
      decisionNote: row.decisionNote,
      usedCheckoutId: row.usedCheckoutId,
      mayDecide: status === 'pending' && 'as' in authority,
    };
  };
  /** One request as its reader sees it, under the policy in force now. */
  const out = async (orgId: string, row: PurchaseApproval, request: FastifyRequest) =>
    approvalOut(row, viewerOf(request), (await approvals.policyOf(orgId)).body);

  const policyOut = (
    policy: PolicyInForce,
    members: z.infer<typeof PolicyDto>['members'],
  ): z.infer<typeof PolicyDto> => ({
    version: policy.version,
    ...policy.body,
    savedBy: policy.savedBy,
    savedAt: iso(policy.savedAt),
    members,
  });
  /** The business's members by name, for one who keeps the policy; none when Identity is silent. */
  async function membersFor(orgId: string, request: FastifyRequest) {
    if (!viewerOf(request).owner) return [];
    const none: Awaited<ReturnType<PurchaseApprovals['membersOf']>> = [];
    const members = await approvals.membersOf(orgId).catch(() => none);
    return members.map((m) => ({
      userId: m.userId,
      role: m.role,
      displayName: m.displayName ?? null,
    }));
  }

  app.get(
    '/v1/orgs/:orgId/purchase-policy',
    {
      config: READ,
      schema: {
        operationId: 'purchasePolicy',
        tags,
        params: OrgParams,
        response: { 200: PolicyDto },
      },
    },
    async (request) => {
      const { orgId } = request.params;
      return policyOut(await approvals.policyOf(orgId), await membersFor(orgId, request));
    },
  );

  app.put(
    '/v1/orgs/:orgId/purchase-policy',
    {
      config: { ...APPROVE, rateLimit },
      schema: {
        operationId: 'savePurchasePolicy',
        tags,
        params: OrgParams,
        /**
         * P10: the policy's next version, on the version the member saw. 409
         * `PURCHASE_POLICY_CHANGED`; 422 `PURCHASE_POLICY_INVALID` (an approver twice, too many,
         * not an active member, or a site that is not the business's).
         */
        body: z.strictObject({ version: z.number().int().min(0), ...PolicyFields }),
        response: { 200: PolicyDto },
      },
    },
    async (request) => {
      const { orgId } = request.params;
      const { version, ...body } = request.body;
      const saved = await approvals.setPolicy(orgId, { version, body }, actorOf(request));
      return policyOut(saved, await membersFor(orgId, request));
    },
  );

  app.get(
    '/v1/orgs/:orgId/purchase-approvals',
    {
      config: READ,
      schema: {
        operationId: 'purchaseApprovals',
        tags,
        params: OrgParams,
        response: { 200: z.object({ approvals: z.array(ApprovalDto) }) },
      },
    },
    async (request) => {
      const { orgId } = request.params;
      const [rows, policy] = await Promise.all([approvals.list(orgId), approvals.policyOf(orgId)]);
      const viewer = viewerOf(request);
      return { approvals: rows.map((row) => approvalOut(row, viewer, policy.body)) };
    },
  );

  app.get(
    '/v1/orgs/:orgId/purchase-approvals/:approvalId',
    {
      config: READ,
      schema: {
        operationId: 'purchaseApproval',
        tags,
        params: ApprovalParams,
        response: { 200: DetailDto },
      },
    },
    async (request) => {
      const { orgId, approvalId } = request.params;
      const row = await approvals.get(orgId, approvalId);
      const { lines } = row.snapshot;
      const outside =
        row.subjectKind === 'outside_po' && deps.outside
          ? await deps.outside.namesOf(orgId, row.subjectId).catch(() => null)
          : null;
      const [variants, sellers] = await Promise.all([
        ports.variants([...new Set(lines.map((l) => l.variantId))]),
        outside
          ? Promise.resolve(outside.suppliers)
          : ports.names([...new Set(lines.map((l) => l.sellerOrgId))]),
      ]);
      const titles = new Map([
        ...variants.map((v) => [v.id, v.title] as const),
        ...(outside?.items ?? new Map<string, string>()),
      ]);
      return {
        ...(await out(orgId, row, request)),
        lines: lines.map((l) => ({
          variantId: l.variantId,
          title: titles.get(l.variantId) ?? null,
          sellerOrgId: l.sellerOrgId,
          sellerName: sellers.get(l.sellerOrgId) ?? null,
          quantity: l.quantity,
          amountPaise: l.amountPaise,
          sample: l.sample === true,
        })),
      };
    },
  );

  app.post(
    '/v1/orgs/:orgId/saved-purchases/:purchaseId/approval',
    {
      config: { ...PREPARE, rateLimit },
      schema: {
        operationId: 'askPurchaseApproval',
        tags,
        params: PurchaseParams,
        /**
         * P11: asks for approval of the revision the member sees, as it stands at its site's
         * offers now and paid as said (at the checkout unless `trade_credit`). Asking again for
         * the same answers the request in play; nothing is held. 403 `NOT_PREPARER`; 409
         * `PURCHASE_CHANGED`, `PURCHASE_NOT_OPEN`, `PURCHASE_APPROVAL_NOT_NEEDED`,
         * `PURCHASE_APPROVAL_LIMIT`; 422 `PURCHASE_NOT_BUYABLE`, `SITE_ADDRESS_REQUIRED`,
         * `CONTEXT_INVALID`.
         */
        body: z.object({
          revision: z.number().int().min(1),
          payWith: z.enum(PAY_WITH).optional(),
          note: Note.optional(),
        }),
        response: { 201: ApprovalDto },
      },
    },
    async (request, reply) => {
      const { orgId, purchaseId } = request.params;
      const { revision, payWith, note } = request.body;
      const actor = actorOf(request);
      const quote = await purchases.quote(
        orgId,
        purchaseId,
        { revision, payWith },
        {
          id: actor.id,
          place: requirePrincipal(request).permissions.includes('org:purchases:place'),
        },
      );
      const row = await approvals.request(
        orgId,
        {
          ...quote,
          note,
          // A revision saved since the quote was read refuses the request (P13).
          within: (tx) => purchases.stillAt(tx, orgId, purchaseId, revision),
        },
        actor,
      );
      return reply.code(201).send(await out(orgId, row, request));
    },
  );

  app.post(
    '/v1/rfqs/:id/approval',
    {
      config: { ...USER, rateLimit },
      schema: {
        operationId: 'askRfqApproval',
        tags,
        params: z.object({ id: Id('rfq') }),
        /**
         * P11: asks for approval of ordering a business's RFQ at the bids chosen, by a member
         * who prepares its purchases (403 otherwise; 404 for an RFQ not theirs to see). The
         * refusals of ordering apply (409 `RFQ_NOT_OPEN`, `BID_EXPIRED`, `BID_WITHDRAWN`,
         * `BID_CHANGED`), and 409 `PURCHASE_APPROVAL_NOT_NEEDED`, `PURCHASE_APPROVAL_LIMIT`.
         */
        body: z.object({
          choices: z
            .array(
              z.object({
                lineNo: z.number().int().min(1),
                bidId: Id('rfb'),
                bidVersion: z.number().int().min(1).optional(),
              }),
            )
            .min(1)
            .max(MAX_RFQ_LINES),
          note: Note.optional(),
        }),
        response: { 201: ApprovalDto },
      },
    },
    async (request, reply) =>
      withAccess(request, async (access) => {
        const { choices, note } = request.body;
        const { orgId, ...quote } = await rfqs.quoteOrder(access, request.params.id, choices);
        const row = await approvals.request(orgId, { ...quote, note }, actorOf(request));
        return reply.code(201).send(await out(orgId, row, request));
      }),
  );

  app.post(
    '/v1/orgs/:orgId/purchase-approvals/:approvalId/decision',
    {
      // Any member who reads the business's purchases may be named by its policy: whether this
      // one may decide this request is asked of the policy in force, in the decision.
      config: { ...READ, rateLimit },
      schema: {
        operationId: 'decidePurchaseApproval',
        tags,
        params: ApprovalParams,
        /**
         * P10, P12: approved or rejected by an owner, or by a member the policy names within
         * their limit and sites; never by the one who asked unless the policy allows it. 403
         * `PURCHASE_APPROVAL_OWN_REQUEST`, `PURCHASE_APPROVAL_NOT_YOURS`,
         * `PURCHASE_APPROVAL_OTHER_SITE`, `PURCHASE_APPROVAL_OVER_LIMIT`; 409
         * `PURCHASE_APPROVAL_EXPIRED`, `PURCHASE_APPROVAL_DECIDED`.
         */
        body: z.object({ decision: z.enum(['approve', 'reject']), note: Note.optional() }),
        response: { 200: ApprovalDto },
      },
    },
    async (request) => {
      const { orgId, approvalId } = request.params;
      const row = await approvals.decide(
        orgId,
        approvalId,
        request.body,
        viewerOf(request),
        actorOf(request),
      );
      return out(orgId, row, request);
    },
  );

  app.post(
    '/v1/orgs/:orgId/purchase-approvals/:approvalId/withdraw',
    {
      config: { ...PREPARE, rateLimit },
      schema: {
        operationId: 'withdrawPurchaseApproval',
        tags,
        params: ApprovalParams,
        /**
         * P11: ended by the member who asked, or by an owner, while it waits or stands approved.
         * 403 `PURCHASE_APPROVAL_NOT_YOURS`; 409 `INVALID_TRANSITION`.
         */
        response: { 200: ApprovalDto },
      },
    },
    async (request) => {
      const { orgId, approvalId } = request.params;
      const row = await approvals.withdraw(orgId, approvalId, viewerOf(request), actorOf(request));
      return out(orgId, row, request);
    },
  );
}
