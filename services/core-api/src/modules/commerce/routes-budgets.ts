// A business's budgets over HTTP (docs/design/purchasing.md §10; plan TD-14): its members
// read each site's budgets and what is requested, approved, committed and received against them;
// its owners set, revise and close budgets (and, where its budget policy lets them, the approvers
// its approval policy names, for their sites and within their limit); those who prepare its
// purchases ask to spend over one; a member with the authority under TD-05's policy decides that;
// its owners keep its budget policy (§10.8). Organisation-scoped: the session's active
// organisation only, so another business's budget is never reached. Who may set or decide is
// settled on the server from the session and the policies in force, never from what the page sent.
import { requirePrincipal } from '@platform/authz';
import type { FastifyRequest, ZodApp } from '@platform/http';
import { z } from 'zod';
import type { SettingsReader } from '../settings';
import type { BudgetFigures } from './budget-ledger';
import type { BudgetPolicyInForce } from './budget-policies';
import {
  BUDGET_SETTERS,
  OVER_BUDGET,
  OVERSPEND_SCOPES,
  overspendAuthority,
  RECEIVER_ROLE,
  WAITING_REQUESTS,
  type BudgetPolicyBody,
} from './budget-policy-rules';
import {
  BUDGET_BASES,
  BUDGET_STATUSES,
  MAX_BUDGET_NOTE,
  MIN_OVERSPEND_REASON,
  OVERSPEND_STATUSES,
  type BudgetBasis,
  type BudgetStanding,
} from './budget-rules';
import { BUDGET_CHANGES, BUDGETS_ENFORCE } from './budget-settings';
import type { Budgets, BudgetViewer } from './budgets';
import { actorOf, Id, When } from './dto';
import type { PurchasePolicyBody } from './purchase-approval-rules';
import type { PurchaseApprovals } from './purchase-approvals';
import type { Budget, BudgetOverspend } from './schema-budgets';

const READ = {
  auth: { permission: 'org:purchases:read', kinds: ['user'], orgScoped: true },
} as const;
const PREPARE = {
  auth: { permission: 'org:purchases:prepare', kinds: ['user'], orgScoped: true },
} as const;
const APPROVE = {
  auth: { permission: 'org:purchases:approve', kinds: ['user'], orgScoped: true },
} as const;
const tags = ['budgets'];

const OrgParams = z.object({ orgId: Id('org') });
const BudgetParams = OrgParams.extend({ budgetId: Id('bdg') });
const OverspendParams = OrgParams.extend({ overspendId: Id('bos') });
/** Whole paise as digits. */
const Paise = z.string().regex(/^(0|[1-9][0-9]{0,15})$/);
const Note = z.string().trim().min(1).max(MAX_BUDGET_NOTE);
const Reason = z.string().trim().min(MIN_OVERSPEND_REASON).max(MAX_BUDGET_NOTE);
/** A catalogue category's id, as Catalogue gives it. */
const CategoryId = z.string().regex(/^cat_[0-9A-HJKMNP-TV-Z]{26}$/);

const FiguresDto = z.object({
  /** What the figures count (Q20): the business's basis. */
  basis: z.enum(BUDGET_BASES),
  /** The version in force's amount, and the overspends authorized on it for anything bought. */
  amountPaise: z.string(),
  overspendPaise: z.string(),
  /** Authorized on it for one named request each (Q22): never in anything else's ceiling. */
  namedOverspendPaise: z.string(),
  ceilingPaise: z.string(),
  /** Asked for approval and waiting: shown, or held where the business says so (Q21). */
  requestedPaise: z.string(),
  /** Approved and not yet placed: held against what is left. */
  approvedPaise: z.string(),
  /** Placed: live orders whole, and what ended ones delivered. */
  committedPaise: z.string(),
  /** Of the committed, accepted at the site (TD-10's receipts). */
  receivedPaise: z.string(),
  /** FG-23 (off-platform-purchases.md O-B1): actuals from outside orders' confirmed invoices. */
  invoicedPaise: z.string(),
  /** Committed, not yet received. */
  openPaise: z.string(),
  /** The ceiling less approved and committed (and waiting, where it holds); negative when over. */
  availablePaise: z.string(),
  /** Were every waiting request approved; negative: approvers are warned (Q21). */
  afterWaitingPaise: z.string(),
});

const BudgetDto = z.object({
  id: z.string(),
  contextId: z.string(),
  /** Null: the whole site. */
  categoryId: z.string().nullable(),
  status: z.enum(BUDGET_STATUSES),
  version: z.number().int(),
  amountPaise: z.string(),
  createdAt: When,
  updatedAt: When,
  closedAt: When.nullable(),
  /** Null for a closed budget: it counts nothing any more. */
  figures: FiguresDto.nullable(),
});

const OverspendDto = z.object({
  id: z.string(),
  budgetId: z.string(),
  contextId: z.string(),
  categoryId: z.string().nullable(),
  budgetVersion: z.number().int(),
  /** The one request for approval it covers (Q22 `request`); null: the budget's version. */
  approvalId: z.string().nullable(),
  amountPaise: z.string(),
  reason: z.string(),
  status: z.enum(OVERSPEND_STATUSES),
  requestedBy: z.string(),
  requestedAt: When,
  decidedBy: z.string().nullable(),
  decidedAt: When.nullable(),
  decidedAs: z.enum(['owner', 'delegate']).nullable(),
  decisionNote: z.string().nullable(),
  /** Whether the member reading it may decide it now, under the policies in force. */
  mayDecide: z.boolean(),
});

const DetailDto = BudgetDto.extend({
  versions: z.array(
    z.object({
      version: z.number().int(),
      amountPaise: z.string(),
      note: z.string().nullable(),
      savedBy: z.string(),
      savedAt: When,
    }),
  ),
  overspends: z.array(OverspendDto),
});

/** A business's budget policy's choices (§10.8, Q20 to Q25). */
const PolicyFields = {
  basis: z.enum(BUDGET_BASES),
  waitingRequests: z.enum(WAITING_REQUESTS),
  overspendScope: z.enum(OVERSPEND_SCOPES),
  setBy: z.enum(BUDGET_SETTERS),
  overBudget: z.enum(OVER_BUDGET),
  receiversDecide: z.boolean(),
};

const BudgetPolicyDto = z.object({
  /** 0: the business saved none; the platform's defaults are in force. */
  version: z.number().int(),
  ...PolicyFields,
  savedBy: z.string().nullable(),
  savedAt: When.nullable(),
  /** `commerce.budgets.enforce`: off, no business's purchase is refused (each only warns). */
  enforced: z.boolean(),
  /** Whether the reader keeps it (an owner). */
  mayChange: z.boolean(),
  /** Whether the reader may set budgets under it (an owner, or a named approver: Q23). */
  maySetBudgets: z.boolean(),
});

const iso = (d: Date | null) => (d ? d.toISOString() : null);

const figuresOut = (s: BudgetStanding, basis: BudgetBasis): z.infer<typeof FiguresDto> => ({
  basis,
  amountPaise: String(s.amountPaise),
  overspendPaise: String(s.overspendPaise),
  namedOverspendPaise: String(s.namedOverspendPaise),
  ceilingPaise: String(s.ceilingPaise),
  requestedPaise: String(s.requestedPaise),
  approvedPaise: String(s.approvedPaise),
  committedPaise: String(s.committedPaise),
  receivedPaise: String(s.receivedPaise),
  invoicedPaise: String(s.invoicedPaise),
  openPaise: String(s.openPaise),
  availablePaise: String(s.availablePaise),
  afterWaitingPaise: String(s.afterWaitingPaise),
});

const budgetOut = (
  budget: Budget,
  standing: BudgetStanding | null,
  basis: BudgetBasis | null,
): z.infer<typeof BudgetDto> => ({
  id: budget.id,
  contextId: budget.procurementContextId,
  categoryId: budget.categoryId,
  status: budget.status,
  version: budget.version,
  amountPaise: String(budget.amountPaise),
  createdAt: budget.createdAt.toISOString(),
  updatedAt: budget.updatedAt.toISOString(),
  closedAt: iso(budget.closedAt),
  figures: standing && basis ? figuresOut(standing, basis) : null,
});

/**
 * Who acts: themselves, whether their role in the active organisation approves by itself, and
 * that role (a receiver decides only where the business allows it, Q25).
 */
function viewerOf(request: FastifyRequest): BudgetViewer {
  const principal = requirePrincipal(request);
  return {
    id: actorOf(request).id,
    owner: principal.permissions.includes('org:purchases:approve'),
    role: principal.kind === 'user' ? (principal.activeOrg?.role ?? null) : null,
  };
}

/** The policies who decides is read against: TD-05's approvals, and the budget policy. */
interface Policies {
  approvals: PurchasePolicyBody;
  budgets: BudgetPolicyBody;
}

export function registerBudgetRoutes(
  app: ZodApp,
  deps: {
    budgets: Budgets;
    approvals: Pick<PurchaseApprovals, 'policyOf' | 'get'>;
    settings: SettingsReader;
  },
): void {
  const { budgets, approvals, settings } = deps;
  /** A person's budget writes an hour, in force at the request. */
  const rateLimit = {
    max: () => settings.at(BUDGET_CHANGES),
    timeWindow: '1 hour',
    keyGenerator: (request: FastifyRequest) => {
      const principal = request.principal as { userId?: string } | null;
      return principal?.userId ? `budgets:${principal.userId}` : request.ip;
    },
  };

  const policiesOf = async (orgId: string): Promise<Policies> => {
    const [approvalPolicy, budgetPolicy] = await Promise.all([
      approvals.policyOf(orgId),
      budgets.policyOf(orgId),
    ]);
    return { approvals: approvalPolicy.body, budgets: budgetPolicy.body };
  };

  const overspendOut = (
    row: BudgetOverspend,
    budget: Pick<Budget, 'procurementContextId' | 'categoryId'>,
    viewer: BudgetViewer,
    policies: Policies,
  ): z.infer<typeof OverspendDto> => {
    const authority = overspendAuthority(
      policies.budgets,
      policies.approvals,
      { userId: viewer.id, owner: viewer.owner, role: viewer.role },
      {
        requestedBy: row.requestedBy,
        amountPaise: row.amountPaise,
        contextId: budget.procurementContextId,
      },
    );
    return {
      id: row.id,
      budgetId: row.budgetId,
      contextId: budget.procurementContextId,
      categoryId: budget.categoryId,
      budgetVersion: row.budgetVersion,
      approvalId: row.approvalId,
      amountPaise: String(row.amountPaise),
      reason: row.reason,
      status: row.status,
      requestedBy: row.requestedBy,
      requestedAt: row.requestedAt.toISOString(),
      decidedBy: row.decidedBy,
      decidedAt: iso(row.decidedAt),
      decidedAs: row.decidedAs,
      decisionNote: row.decisionNote,
      mayDecide: row.status === 'pending' && 'as' in authority,
    };
  };

  /** One budget as its reader sees it now, with its versions and overspend requests. */
  async function detail(orgId: string, budgetId: string, request: FastifyRequest) {
    const [found, policies] = await Promise.all([budgets.get(orgId, budgetId), policiesOf(orgId)]);
    const viewer = viewerOf(request);
    return {
      ...budgetOut(found.budget, found.standing, found.basis),
      versions: found.versions.map((x) => ({
        version: x.version,
        amountPaise: String(x.amountPaise),
        note: x.note,
        savedBy: x.savedBy,
        savedAt: x.savedAt.toISOString(),
      })),
      overspends: found.overspends.map((x) => overspendOut(x, found.budget, viewer, policies)),
    };
  }

  /** One overspend request as its reader sees it. */
  async function overspendView(orgId: string, row: BudgetOverspend, request: FastifyRequest) {
    const [found, policies] = await Promise.all([
      budgets.get(orgId, row.budgetId),
      policiesOf(orgId),
    ]);
    return overspendOut(row, found.budget, viewerOf(request), policies);
  }

  const listOut = (figures: readonly BudgetFigures[]) =>
    figures.map((f) => budgetOut(f.budget, f.standing, f.basis));

  /** The budget policy as its reader sees it, with what they may do under it (Q23). */
  async function policyView(orgId: string, saved: BudgetPolicyInForce, request: FastifyRequest) {
    const viewer = viewerOf(request);
    const approvalPolicy = await approvals.policyOf(orgId);
    const { body } = saved;
    const named = approvalPolicy.body.approvers.some((x) => x.userId === viewer.id);
    const receiverOut = viewer.role === RECEIVER_ROLE && !body.receiversDecide;
    return {
      version: saved.version,
      ...body,
      savedBy: saved.savedBy,
      savedAt: iso(saved.savedAt),
      enforced: settings.at(BUDGETS_ENFORCE),
      mayChange: viewer.owner,
      maySetBudgets: viewer.owner || (body.setBy === 'approvers' && named && !receiverOut),
    };
  }

  app.get(
    '/v1/orgs/:orgId/budget-policy',
    {
      config: READ,
      schema: {
        operationId: 'budgetPolicy',
        tags,
        params: OrgParams,
        /** §10.8: the business's budget policy in force (version 0: the platform's defaults). */
        response: { 200: BudgetPolicyDto },
      },
    },
    async (request) => {
      const { orgId } = request.params;
      return policyView(orgId, await budgets.policyOf(orgId), request);
    },
  );

  app.put(
    '/v1/orgs/:orgId/budget-policy',
    {
      config: { ...APPROVE, rateLimit },
      schema: {
        operationId: 'saveBudgetPolicy',
        tags,
        params: OrgParams,
        /**
         * §10.8: the budget policy's next version, on the version the owner saw. Changing what an
         * overspend covers ends the overspend requests waiting. 409 `BUDGET_POLICY_CHANGED`; 422
         * `BUDGET_POLICY_INVALID`.
         */
        body: z.strictObject({ version: z.number().int().min(0), ...PolicyFields }),
        response: { 200: BudgetPolicyDto },
      },
    },
    async (request) => {
      const { orgId } = request.params;
      const { version, ...body } = request.body;
      const saved = await budgets.setPolicy(orgId, { version, body }, actorOf(request));
      return policyView(orgId, saved, request);
    },
  );

  app.get(
    '/v1/orgs/:orgId/budgets',
    {
      config: READ,
      schema: {
        operationId: 'budgets',
        tags,
        params: OrgParams,
        /** The business's open budgets with their figures, or one site's (`contextId`). */
        querystring: z.object({ contextId: Id('pcx').optional() }),
        response: { 200: z.object({ budgets: z.array(BudgetDto) }) },
      },
    },
    async (request) => ({
      budgets: listOut(await budgets.list(request.params.orgId, request.query.contextId)),
    }),
  );

  app.post(
    '/v1/orgs/:orgId/budgets',
    {
      // Any member who reads the business's purchases may be let set budgets by its policy
      // (Q23): whether this one may is asked of the policies in force, in the change.
      config: { ...READ, rateLimit },
      schema: {
        operationId: 'setBudget',
        tags,
        params: OrgParams,
        /**
         * B1: a budget for an open site of the business: the whole site (`categoryId` null) or one
         * catalogue category with those below it. 403 `BUDGET_NOT_YOURS`, `BUDGET_OTHER_SITE`,
         * `BUDGET_OVER_LIMIT`; 422 `BUDGET_INVALID`; 409 `BUDGET_EXISTS`, `BUDGET_LIMIT`.
         */
        body: z.strictObject({
          contextId: Id('pcx'),
          categoryId: CategoryId.nullable(),
          amountPaise: Paise,
          note: Note.optional(),
        }),
        response: { 201: DetailDto },
      },
    },
    async (request, reply) => {
      const { orgId } = request.params;
      const row = await budgets.create(orgId, request.body, viewerOf(request), actorOf(request));
      return reply.code(201).send(await detail(orgId, row.id, request));
    },
  );

  app.get(
    '/v1/orgs/:orgId/budgets/:budgetId',
    {
      config: READ,
      schema: {
        operationId: 'budget',
        tags,
        params: BudgetParams,
        response: { 200: DetailDto },
      },
    },
    async (request) => detail(request.params.orgId, request.params.budgetId, request),
  );

  app.post(
    '/v1/orgs/:orgId/budgets/:budgetId/revisions',
    {
      config: { ...READ, rateLimit },
      schema: {
        operationId: 'reviseBudget',
        tags,
        params: BudgetParams,
        /**
         * B1, B6: the budget's next version, on the version seen, by one who may set it (Q23).
         * Overspend requests waiting on it end. 403 as setting one; 409 `BUDGET_CHANGED`; 422
         * `BUDGET_INVALID`.
         */
        body: z.strictObject({
          version: z.number().int().min(1),
          amountPaise: Paise,
          note: Note.optional(),
        }),
        response: { 200: DetailDto },
      },
    },
    async (request) => {
      const { orgId, budgetId } = request.params;
      await budgets.revise(orgId, budgetId, request.body, viewerOf(request), actorOf(request));
      return detail(orgId, budgetId, request);
    },
  );

  app.post(
    '/v1/orgs/:orgId/budgets/:budgetId/close',
    {
      config: { ...READ, rateLimit },
      schema: {
        operationId: 'closeBudget',
        tags,
        params: BudgetParams,
        /**
         * B1: closed on the version seen, by one who may set it (Q23); it counts nothing more.
         * 403 as setting one; 409 `BUDGET_CHANGED`.
         */
        body: z.strictObject({ version: z.number().int().min(1) }),
        response: { 200: DetailDto },
      },
    },
    async (request) => {
      const { orgId, budgetId } = request.params;
      await budgets.close(orgId, budgetId, request.body, viewerOf(request), actorOf(request));
      return detail(orgId, budgetId, request);
    },
  );

  app.post(
    '/v1/orgs/:orgId/budgets/:budgetId/overspends',
    {
      config: { ...PREPARE, rateLimit },
      schema: {
        operationId: 'askBudgetOverspend',
        tags,
        params: BudgetParams,
        /**
         * B6: asks to spend this much over the budget's version in force, with a reason, for the
         * request for approval it names (`approvalId`, where the business's overspends cover one
         * request, Q22) or for the version; decided under the business's approval policy. 409
         * `BUDGET_CHANGED`, `OVERSPEND_LIMIT`, `OVERSPEND_REQUEST_ENDED`; 422 `BUDGET_INVALID`.
         */
        body: z.strictObject({
          amountPaise: Paise,
          reason: Reason,
          approvalId: Id('pap').optional(),
        }),
        response: { 201: OverspendDto },
      },
    },
    async (request, reply) => {
      const { orgId, budgetId } = request.params;
      const row = await budgets.askOverspend(orgId, budgetId, request.body, actorOf(request));
      return reply.code(201).send(await overspendView(orgId, row, request));
    },
  );

  app.get(
    '/v1/orgs/:orgId/budget-overspends',
    {
      config: READ,
      schema: {
        operationId: 'budgetOverspends',
        tags,
        params: OrgParams,
        response: { 200: z.object({ overspends: z.array(OverspendDto) }) },
      },
    },
    async (request) => {
      const { orgId } = request.params;
      const [rows, policies] = await Promise.all([budgets.overspends(orgId), policiesOf(orgId)]);
      const viewer = viewerOf(request);
      return {
        overspends: rows.map((r) => overspendOut(r.overspend, r.budget, viewer, policies)),
      };
    },
  );

  app.post(
    '/v1/orgs/:orgId/budget-overspends/:overspendId/decision',
    {
      // Any member who reads the business's purchases may be named by its policy: whether this
      // one may decide this request is asked of the policies in force, in the decision.
      config: { ...READ, rateLimit },
      schema: {
        operationId: 'decideBudgetOverspend',
        tags,
        params: OverspendParams,
        /**
         * B6: approved or rejected by an owner, or a member the policy names within their limit
         * and sites; never by the one who asked unless the policy allows it, nor by a receiver
         * unless the business allows it (Q25). 403 `OVERSPEND_OWN_REQUEST`, `OVERSPEND_NOT_YOURS`,
         * `OVERSPEND_OTHER_SITE`, `OVERSPEND_OVER_LIMIT`; 409 `OVERSPEND_DECIDED`,
         * `OVERSPEND_REQUEST_ENDED`.
         */
        body: z.strictObject({ decision: z.enum(['approve', 'reject']), note: Note.optional() }),
        response: { 200: OverspendDto },
      },
    },
    async (request) => {
      const { orgId, overspendId } = request.params;
      const row = await budgets.decideOverspend(
        orgId,
        overspendId,
        request.body,
        viewerOf(request),
        actorOf(request),
      );
      return overspendView(orgId, row, request);
    },
  );

  app.post(
    '/v1/orgs/:orgId/budget-overspends/:overspendId/withdraw',
    {
      config: { ...PREPARE, rateLimit },
      schema: {
        operationId: 'withdrawBudgetOverspend',
        tags,
        params: OverspendParams,
        /** B6: ended by the member who asked, or by an owner. 403 `OVERSPEND_NOT_YOURS`. */
        response: { 200: OverspendDto },
      },
    },
    async (request) => {
      const { orgId, overspendId } = request.params;
      const row = await budgets.withdrawOverspend(
        orgId,
        overspendId,
        viewerOf(request),
        actorOf(request),
      );
      return overspendView(orgId, row, request);
    },
  );

  app.get(
    '/v1/orgs/:orgId/purchase-approvals/:approvalId/budgets',
    {
      config: READ,
      schema: {
        operationId: 'purchaseApprovalBudgets',
        tags,
        params: OrgParams.extend({ approvalId: Id('pap') }),
        /**
         * B5: each budget a request touches, with what it adds (`chargePaise`) and the figures as
         * they would stand were it approved; none once it is placed, decided otherwise or ended.
         * A figure `afterWaitingPaise` below nothing warns that all waiting together pass it.
         */
        response: {
          200: z.object({
            budgets: z.array(BudgetDto.extend({ chargePaise: z.string() })),
          }),
        },
      },
    },
    async (request) => {
      const { orgId, approvalId } = request.params;
      const approval = await approvals.get(orgId, approvalId);
      const impact = await budgets.ledger.impact(approval);
      return {
        budgets: impact.map((x) => ({
          ...budgetOut(x.budget, x.standing, x.basis),
          chargePaise: String(x.chargePaise),
        })),
      };
    },
  );
}
