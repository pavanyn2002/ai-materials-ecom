// Approval policies end to end (docs/design/adaptability.md §6.2, D-ADAPT-10, A4; R3-26): seeded
// policies decide as the code did for every process; a promotion over its band needs a second
// approver and goes live on that approval; a rejection leaves it where it was; a policy cannot
// remove SVC-8's second person; a step past its SLA escalates; a delegate decides "X for Y"; each
// step opened raises `approvals.step.opened.v1`. R3-27: one's own requests, and the 30-day replay
// of a draft policy over the approvals recorded, read only; the queue says whom a delegate decides
// for.
import { ApprovalStepOpenedV1, parseEvent } from '@platform/contracts';
import { auditLog } from '@platform/db-kit';
import { DEFAULT_EDITION, newId, partOn } from '@platform/kernel';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { APPROVAL_POLICY, APPROVAL_PROCESSES, coreModules } from '../src/app';
import {
  approvalInstances,
  approvalStamp,
  approvalSteps,
  seedApprovalPolicies,
  type ApprovalRequest,
  type ItemKind,
} from '../src/modules/customise';
import { BACKGROUND_NOTICE_VERSION, createNetworkService } from '../src/modules/network';
import { pricingPromotions } from '../src/modules/pricing';
import { ORG_A, PRINCIPALS, startHarness, type Harness } from './harness';
import { previewDrafts } from './preview-helpers';

let h: Harness;

beforeAll(async () => {
  h = await startHarness();
});
afterAll(async () => {
  await h?.close();
});
beforeEach(async () => {
  await h.reset();
});

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;
const userOf = (token: string) => (PRINCIPALS[token] as { userId: string }).userId;
const actorOf = (token: string) => ({
  id: userOf(token),
  permissions: (PRINCIPALS[token] as unknown as { permissions: string[] }).permissions as never,
});
/** A gated request's refusal (409 APPROVAL_OPENED or APPROVAL_PENDING) and its approval's id. */
const openedOf = (error: unknown) =>
  (error as { error: { code: string; details: { approvalId: string } } }).error;
const approvalIdOf = (error: unknown) => openedOf(error).details.approvalId;

/** A policy drafted by one admin and activated by another (two-person, CD-7). */
async function policy(process: string, body: unknown) {
  const draft = await h.deps.customise.create(
    { kind: 'approval_policy', key: process, body },
    actorOf('staff-customise'),
  );
  expect(draft.status).toBe('draft');
  // A6: an approval change is activated after its preview, the 30-day replay (R3-37).
  await previewDrafts(h, { items: [draft.id] });
  await h.deps.customise.activate(draft.id, actorOf('staff-customise-second'));
}

/** Every process's seed, drafted by the system and activated by an admin. */
async function seeded() {
  const created = await seedApprovalPolicies(
    h.deps.customise,
    APPROVAL_POLICY as ItemKind,
    APPROVAL_PROCESSES,
  );
  expect(created).toBe(APPROVAL_PROCESSES.length);
  const drafts = await h.deps.customise.list({ kind: 'approval_policy', status: 'draft' });
  // A6: previewed first, twenty drafts a preview at most.
  for (let i = 0; i < drafts.length; i += 20) {
    await previewDrafts(h, { items: drafts.slice(i, i + 20).map((d) => d.id) });
  }
  for (const d of drafts) {
    await h.deps.customise.activate(d.id, actorOf('staff-customise-second'));
  }
  expect(await h.deps.customise.list({ kind: 'approval_policy', status: 'active' })).toHaveLength(
    APPROVAL_PROCESSES.length,
  );
}

/** Calls a route of its own (the generated client is regenerated with them). */
async function call<T = Record<string, unknown>>(
  token: string,
  method: 'GET' | 'POST',
  url: string,
  payload?: unknown,
): Promise<{ status: number; body: T }> {
  const res = await h.app.inject({
    method,
    url,
    headers: { authorization: `Bearer ${token}` },
    ...(payload === undefined ? {} : { payload: payload as Record<string, unknown> }),
  });
  return { status: res.statusCode, body: res.json() as T };
}

interface ApprovalOut {
  id: string;
  status: string;
  currentStage: number;
  steps: {
    id: string;
    status: string;
    escalatedAt: string | null;
    approvals: { by: string; for: string | null }[];
  }[];
}
const approval = (id: string, token = 'staff-customise') =>
  call<ApprovalOut>(token, 'GET', `/admin/approvals/${id}`);
const decide = (stepId: string, token: string, decision = 'approve', note?: string) =>
  call<ApprovalOut & { error?: { code: string } }>(
    token,
    'POST',
    `/admin/approvals/steps/${stepId}/decide`,
    { decision, ...(note ? { note } : {}) },
  );

const admin = () => h.client('staff-admin');

/**
 * The promotion cases go through coupons and promotions, the store's (editions.md E-D8): where the
 * default edition has them. The quote review's case is Projects'.
 */
const withPromotions = partOn(DEFAULT_EDITION, 'pricing.promotions');
const describePromotions = describe.runIf(withPromotions);

/** {Brand}'s promotion, a draft, with this budget. */
async function draftPromotion(budgetPaise: string, code = 'tiles10') {
  const now = h.clock.now().getTime();
  const created = await admin().POST('/admin/pricing/promotions', {
    body: {
      name: 'Tiles week',
      kind: 'coupon',
      code,
      benefit: { kind: 'percent', bps: 1_000, capPaise: '50000' },
      minGoodsPaise: '0',
      scope: {},
      startsAt: new Date(now - HOUR_MS).toISOString(),
      endsAt: new Date(now + 30 * DAY_MS).toISOString(),
      budgetPaise,
      perCustomer: 1,
      totalUses: null,
      ownerRef: null,
    } as never,
  });
  expect(created.response.status, JSON.stringify(created.error)).toBe(201);
  return created.data!;
}
const activate = (id: string, version: number, token = 'staff-admin') =>
  h.client(token).POST('/admin/pricing/promotions/{id}/status', {
    params: { path: { id } },
    body: { move: 'activate', version },
  });
const statusOf = async (id: string) =>
  (await h.service.db.select().from(pricingPromotions).where(eq(pricingPromotions.id, id)))[0]!
    .status;
const instances = () => h.service.db.select().from(approvalInstances);
const opened = async () =>
  (
    await h.service.db.execute<{ envelope: unknown }>(
      sql`select envelope from outbox_events where type = 'approvals.step.opened.v1' order by created_at`,
    )
  ).rows.map((r) => r.envelope);

/** Over ₹50,000 of budget, a second promotions manager approves after Ops' own activation. */
const BAND = {
  rules: [
    {
      label: 'Large budgets',
      when: { amountAtLeastPaise: 5_000_000 },
      stages: [{ approvers: { permission: 'promotions:manage' }, slaHours: 24 }],
    },
  ],
};

describe('seeded policies decide as the code did', () => {
  it('lets every process through on its coded approver alone, recording nothing', async () => {
    await seeded();
    const approvals = coreModules(h.deps).approvals;
    for (const process of APPROVAL_PROCESSES) {
      const request: ApprovalRequest = {
        process,
        subjectId: `${process.subjectType}_replay`,
        stamp: approvalStamp(process.process, 'replay'),
        facts: { amountPaise: 9_999_999_999n, serviceCode: 'tiling', city: 'Bengaluru' },
        requestedBy: userOf('staff-admin'),
      };
      await h.service.db.transaction((tx) => approvals.gate(tx, request));
    }
    expect(await instances()).toEqual([]);
    expect(await opened()).toEqual([]);
  });

  it.runIf(withPromotions)('activates a promotion at once, as before', async () => {
    await seeded();
    const draft = await draftPromotion('900000000');
    const active = await activate(draft.id, draft.version);
    expect(active.response.status, JSON.stringify(active.error)).toBe(200);
    expect(await statusOf(draft.id)).toBe('active');
    expect(await instances()).toEqual([]);
  });

  it('lists the processes with their coded approvers', async () => {
    const listed = await call<{ processes: { process: string; codedApprover: string }[] }>(
      'staff-customise-reader',
      'GET',
      '/admin/approvals/processes',
    );
    expect(listed.status).toBe(200);
    expect(listed.body.processes.map((p) => p.process).sort()).toEqual(
      APPROVAL_PROCESSES.map((p) => p.process).sort(),
    );
  });
});

describePromotions('a promotion over its band', () => {
  it('needs a second approver, then goes live', async () => {
    await policy('pricing.promotion.activate', BAND);
    const draft = await draftPromotion('10000000');
    const asked = await activate(draft.id, draft.version);
    expect(asked.response.status).toBe(409);
    const details = openedOf(asked.error);
    expect(details.code).toBe('APPROVAL_OPENED');
    expect(await statusOf(draft.id)).toBe('draft');

    // Asking again waits on the same approval.
    const again = await activate(draft.id, draft.version);
    expect((again.error as { error: { code: string } }).error.code).toBe('APPROVAL_PENDING');

    const { body } = await approval(details.details.approvalId);
    expect(body.status).toBe('open');
    const stepId = body.steps[0]!.id;
    // Never the one who asked; never someone who may not.
    expect((await decide(stepId, 'staff-admin')).status).toBe(403);
    expect((await decide(stepId, 'staff-finance-approver')).status).toBe(404);
    // The second manager's queue holds it.
    const queue = await call<{ approvals: { id: string; decidesFor: string | null }[] }>(
      'staff-promotions-second',
      'GET',
      '/admin/approvals/steps/mine',
    );
    expect(queue.body.approvals.map((a) => a.id)).toEqual([details.details.approvalId]);
    // Theirs to decide, not as anyone's delegate.
    expect(queue.body.approvals[0]!.decidesFor).toBeNull();

    const decided = await decide(stepId, 'staff-promotions-second');
    expect(decided.status, JSON.stringify(decided.body)).toBe(200);
    expect(decided.body.status).toBe('done');
    expect(await statusOf(draft.id)).toBe('active');
    const audits = (
      await h.service.db.select().from(auditLog).where(eq(auditLog.aggregateId, draft.id))
    ).map((a) => a.action);
    expect(audits).toEqual(
      expect.arrayContaining([
        'approvals.opened',
        'approvals.step_approved',
        'approvals.approved',
        'approvals.carried_out',
        'pricing.promotion.activate',
      ]),
    );

    // The event, as the contracts parse it.
    const [event] = await opened();
    expect(parseEvent(event).ok).toBe(true);
    const parsed = ApprovalStepOpenedV1.schema.parse(event);
    expect(parsed.data).toMatchObject({
      process: 'pricing.promotion.activate',
      subjectId: draft.id,
      stage: 1,
      stages: 1,
      permissions: ['promotions:manage'],
      amountPaise: '10000000',
      cause: 'opened',
    });
  });

  it('goes live at once below the band', async () => {
    await policy('pricing.promotion.activate', BAND);
    const draft = await draftPromotion('4999999');
    expect((await activate(draft.id, draft.version)).response.status).toBe(200);
    expect(await statusOf(draft.id)).toBe('active');
    expect(await instances()).toEqual([]);
  });

  it('stays a draft when the approver rejects, with the reason', async () => {
    await policy('pricing.promotion.activate', BAND);
    const draft = await draftPromotion('10000000');
    const asked = await activate(draft.id, draft.version);
    const id = approvalIdOf(asked.error);
    const stepId = (await approval(id)).body.steps[0]!.id;
    expect((await decide(stepId, 'staff-promotions-second', 'reject')).status).toBe(422);
    const rejected = await decide(stepId, 'staff-promotions-second', 'reject', 'Too generous.');
    expect(rejected.body.status).toBe('rejected');
    expect(await statusOf(draft.id)).toBe('draft');
    // Asking again opens a new approval.
    const again = await activate(draft.id, draft.version);
    expect((again.error as { error: { code: string } }).error.code).toBe('APPROVAL_OPENED');
  });

  it('needs a second approver for a running budget raised over the band', async () => {
    await policy('pricing.promotion.activate', BAND);
    // Below the band it goes live at once ...
    const draft = await draftPromotion('4999999');
    expect((await activate(draft.id, draft.version)).response.status).toBe(200);
    const live = (
      await h.service.db.select().from(pricingPromotions).where(eq(pricingPromotions.id, draft.id))
    )[0]!;
    // ... and a raise over it waits for the policy's approvers, as going live there would have.
    const raise = (budgetPaise: string) =>
      admin().PUT('/admin/pricing/promotions/{id}', {
        params: { path: { id: draft.id } },
        body: {
          name: 'Tiles week',
          kind: 'coupon',
          code: 'tiles10',
          benefit: { kind: 'percent', bps: 1_000, capPaise: '50000' },
          minGoodsPaise: '0',
          scope: {},
          startsAt: draft.startsAt,
          endsAt: draft.endsAt,
          budgetPaise,
          perCustomer: 1,
          totalUses: null,
          ownerRef: null,
          version: live.version,
        } as never,
      });
    const asked = await raise('10000000');
    expect(asked.response.status).toBe(409);
    const error = openedOf(asked.error);
    expect(error.code).toBe('APPROVAL_OPENED');
    const budgetOf = async () =>
      (
        await h.service.db
          .select()
          .from(pricingPromotions)
          .where(eq(pricingPromotions.id, draft.id))
      )[0]!.budgetPaise;
    expect(await budgetOf()).toBe(4_999_999n);
    const stepId = (await approval(error.details.approvalId)).body.steps[0]!.id;
    expect((await decide(stepId, 'staff-admin')).status).toBe(403);
    const decided = await decide(stepId, 'staff-promotions-second');
    expect(decided.status, JSON.stringify(decided.body)).toBe(200);
    expect(decided.body.status).toBe('done');
    expect(await budgetOf()).toBe(10_000_000n);
    expect(await statusOf(draft.id)).toBe('active');
  });

  it('is stale once the promotion changes, and asks again', async () => {
    await policy('pricing.promotion.activate', BAND);
    const draft = await draftPromotion('10000000');
    const asked = await activate(draft.id, draft.version);
    const first = approvalIdOf(asked.error);
    const changed = await admin().PUT('/admin/pricing/promotions/{id}', {
      params: { path: { id: draft.id } },
      body: {
        name: 'Tiles fortnight',
        kind: 'coupon',
        code: 'tiles10',
        benefit: { kind: 'percent', bps: 1_000, capPaise: '50000' },
        minGoodsPaise: '0',
        scope: {},
        startsAt: draft.startsAt,
        endsAt: draft.endsAt,
        budgetPaise: '10000000',
        perCustomer: 1,
        totalUses: null,
        ownerRef: null,
        version: draft.version,
      } as never,
    });
    expect(changed.response.status, JSON.stringify(changed.error)).toBe(200);
    const again = await activate(draft.id, changed.data!.version);
    expect((again.error as { error: { code: string } }).error.code).toBe('APPROVAL_OPENED');
    expect((await approval(first)).body.status).toBe('stale');
  });
});

describePromotions('SLA escalation', () => {
  it('lets the escalation target decide once the step is past its SLA', async () => {
    await policy('pricing.promotion.activate', {
      rules: [
        {
          when: { amountAtLeastPaise: 5_000_000 },
          stages: [
            {
              approvers: { permission: 'promotions:manage' },
              slaHours: 2,
              onBreach: 'escalate_to',
              escalateTo: { permission: 'finance:reconciliation:read' },
            },
          ],
        },
      ],
    });
    const draft = await draftPromotion('10000000');
    const asked = await activate(draft.id, draft.version);
    const id = approvalIdOf(asked.error);
    const stepId = (await approval(id)).body.steps[0]!.id;
    expect((await decide(stepId, 'staff-finance-approver')).status).toBe(404);

    const approvals = coreModules(h.deps).approvals;
    expect(await approvals.sweep()).toBe(0);
    h.clock.advance(2 * HOUR_MS + 1);
    expect(await approvals.sweep()).toBe(1);
    expect(await approvals.sweep()).toBe(0);
    const events = (await opened()).map((e) => ApprovalStepOpenedV1.schema.parse(e).data);
    expect(events.map((e) => e.cause)).toEqual(['opened', 'escalated']);
    expect(events[1]!.permissions).toEqual(['promotions:manage', 'finance:reconciliation:read']);

    const decided = await decide(stepId, 'staff-finance-approver');
    expect(decided.status, JSON.stringify(decided.body)).toBe(200);
    expect(decided.body.steps[0]!.escalatedAt).not.toBeNull();
    expect(await statusOf(draft.id)).toBe('active');
  });
});

describePromotions('delegations', () => {
  it('record a delegate’s decision as "X for Y", until revoked', async () => {
    await policy('pricing.promotion.activate', BAND);
    const given = await call<{ id: string }>(
      'staff-promotions-second',
      'POST',
      '/admin/approvals/delegations',
      {
        delegateId: userOf('staff-finance-approver'),
        process: 'pricing.promotion.activate',
        endsAt: new Date(h.clock.now().getTime() + 7 * DAY_MS).toISOString(),
      },
    );
    expect(given.status, JSON.stringify(given.body)).toBe(201);
    // Never for longer than 90 days, never to oneself.
    const tooLong = await call('staff-promotions-second', 'POST', '/admin/approvals/delegations', {
      delegateId: userOf('staff-finance-approver'),
      process: null,
      endsAt: new Date(h.clock.now().getTime() + 91 * DAY_MS).toISOString(),
    });
    expect(tooLong.status).toBe(422);
    const self = await call('staff-promotions-second', 'POST', '/admin/approvals/delegations', {
      delegateId: userOf('staff-promotions-second'),
      process: null,
      endsAt: new Date(h.clock.now().getTime() + DAY_MS).toISOString(),
    });
    expect(self.status).toBe(422);

    const draft = await draftPromotion('10000000');
    const asked = await activate(draft.id, draft.version);
    const id = approvalIdOf(asked.error);
    const stepId = (await approval(id)).body.steps[0]!.id;
    // The delegate's queue says whom it would be recorded for, as the decision then records it.
    const queue = await call<{ approvals: { id: string; decidesFor: string | null }[] }>(
      'staff-finance-approver',
      'GET',
      '/admin/approvals/steps/mine',
    );
    expect(queue.body.approvals).toMatchObject([
      { id, decidesFor: userOf('staff-promotions-second') },
    ]);
    const decided = await decide(stepId, 'staff-finance-approver');
    expect(decided.status, JSON.stringify(decided.body)).toBe(200);
    expect(decided.body.steps[0]!.approvals).toMatchObject([
      { by: userOf('staff-finance-approver'), for: userOf('staff-promotions-second') },
    ]);
    expect(await statusOf(draft.id)).toBe('active');

    // Revoked, it no longer counts.
    const revoked = await call(
      'staff-promotions-second',
      'POST',
      `/admin/approvals/delegations/${given.body.id}/revoke`,
    );
    expect(revoked.status).toBe(200);
    const next = await draftPromotion('10000000', 'tiles20');
    const nextAsked = await activate(next.id, next.version);
    const nextId = approvalIdOf(nextAsked.error);
    const nextStep = (await approval(nextId)).body.steps[0]!.id;
    expect((await decide(nextStep, 'staff-finance-approver')).status).toBe(404);
  });

  it('end within 7 days of being made, and decide nothing once older', async () => {
    await policy('pricing.promotion.activate', BAND);
    const delegate = (body: Record<string, unknown>) =>
      call('staff-promotions-second', 'POST', '/admin/approvals/delegations', {
        delegateId: userOf('staff-finance-approver'),
        process: null,
        ...body,
      });
    const now = h.clock.now().getTime();
    // What the delegator could decide is kept as of now, so no longer than 7 days.
    const late = await delegate({
      startsAt: new Date(now + 8 * DAY_MS).toISOString(),
      endsAt: new Date(now + 9 * DAY_MS).toISOString(),
    });
    expect(late.status).toBe(422);
    expect((await delegate({ endsAt: new Date(now + 8 * DAY_MS).toISOString() })).status).toBe(422);
    const given = await delegate({ endsAt: new Date(now + 7 * DAY_MS).toISOString() });
    expect(given.status, JSON.stringify(given.body)).toBe(201);

    // Within them the delegate decides; one made more than 7 days ago does not, even if a row
    // still runs (made before this bound, or written by hand).
    const draft = await draftPromotion('10000000');
    const asked = await activate(draft.id, draft.version);
    const id = approvalIdOf(asked.error);
    const stepId = (await approval(id)).body.steps[0]!.id;
    await h.service.db.execute(
      sql`update approval_delegations set created_at = created_at - interval '8 days', starts_at = starts_at - interval '8 days'`,
    );
    expect((await decide(stepId, 'staff-finance-approver')).status).toBe(404);
    expect((await decide(stepId, 'staff-promotions-second')).status).toBe(200);
  });
});

describe('a policy cannot remove SVC-8’s second person', () => {
  const at = (orgId: string) => ({ params: { path: { orgId } } });
  const VENDOR = {
    legalName: 'Ravi Kumar',
    businessType: 'proprietorship',
    pan: 'ABCPE1234F',
    gstClassification: 'registered',
    gstin: '29ABCPE1234F1Z5',
    suppliesMaterials: true,
    trades: ['tiling', 'civil'],
    servicePincodes: ['560038'],
    maxConcurrentJobs: 3,
    registeredAddress: {
      line1: '42 Indiranagar 100 Feet Road',
      city: 'Bengaluru',
      state: 'KA',
      pincode: '560038',
    },
  } as const;
  const network = () =>
    createNetworkService({
      db: h.service.db,
      clock: h.clock,
      provider: h.verification,
      payouts: h.payouts,
      keys: h.crm,
    });
  const decideParty = (token: string) =>
    h.client(token).POST('/admin/network/parties/{orgId}/decision', {
      ...at(ORG_A),
      body: { decision: 'approve', note: 'References and site photos checked.' } as never,
    });

  /** A vendor's application, submitted for them by `staff-admin`. */
  async function submittedByStaff() {
    const owner = h.client('org-owner');
    expect(
      (await owner.PUT('/v1/orgs/{orgId}/network', { ...at(ORG_A), body: VENDOR as never }))
        .response.status,
    ).toBe(200);
    const check = await owner.POST('/v1/orgs/{orgId}/network/background-check', {
      ...at(ORG_A),
      body: {
        consent: true,
        noticeVersion: BACKGROUND_NOTICE_VERSION,
        subject: {
          fullName: 'Ravi Kumar',
          dateOfBirth: '1988-04-12',
          address: '12 MG Road, Bengaluru 560001',
          idType: 'pan',
          idNumber: VENDOR.pan,
        } as never,
      },
    });
    expect(check.response.status).toBe(201);
    await network().poll();
    const submitted = await admin().POST('/admin/network/parties/{orgId}/submit', at(ORG_A));
    expect(submitted.response.status, JSON.stringify(submitted.error)).toBe(200);
  }

  it('keeps the submitter out of every step, whatever the policy says', async () => {
    // A second Network approver, with no constraints at all.
    await policy('network.vendor.activate', {
      rules: [
        {
          stages: [{ approvers: { permission: 'network:manage' }, constraints: [], slaHours: 48 }],
        },
      ],
    });
    await submittedByStaff();
    // The coded check first: the submitter never approves.
    expect((await decideParty('staff-admin')).error).toMatchObject({
      error: { code: 'OWN_APPLICATION' },
    });
    const asked = await decideParty('staff-ops');
    expect((asked.error as { error: { code: string } }).error.code).toBe('APPROVAL_OPENED');
    const id = approvalIdOf(asked.error);
    const stepId = (await approval(id)).body.steps[0]!.id;
    // The policy has no constraints; SVC-8's floor still keeps the submitter out.
    const floor = await decide(stepId, 'staff-admin');
    expect(floor.status).toBe(403);
    expect((floor.body as unknown as { error: { code: string } }).error.code).toBe(
      'APPROVAL_FLOOR',
    );
    const decided = await decide(stepId, 'staff-network-second');
    expect(decided.status, JSON.stringify(decided.body)).toBe(200);
    expect(decided.body.status).toBe('done');
    const view = await h.client('staff-ops').GET('/admin/network/parties/{orgId}', at(ORG_A));
    expect(view.data?.party.status).toBe('verified');
  });
});

describePromotions('Ops’ reads (R3-27)', () => {
  /** The promotion's approval opened under BAND, by `staff-admin`. */
  async function asked() {
    await policy('pricing.promotion.activate', BAND);
    const draft = await draftPromotion('10000000');
    const res = await activate(draft.id, draft.version);
    return (res.error as unknown as { error: { details: { approvalId: string } } }).error.details
      .approvalId;
  }

  /** Open steps due within the hour, before any under BAND: `count` of them, each its own. */
  async function others(count: number, approvers: unknown[], requestedBy: string) {
    const now = h.clock.now();
    const rows = Array.from({ length: count }, (_, i) => ({
      id: newId('apr'),
      process: 'pricing.promotion.activate',
      subjectType: 'pricing_promotion',
      subjectId: `prm_other_${requestedBy}_${i}`,
      stamp: 'a'.repeat(64),
      payload: {},
      ruleIndex: 0,
      stages: 1,
      currentStage: 1,
      status: 'open' as const,
      requestedBy,
      requestedAt: now,
    }));
    await h.service.db.insert(approvalInstances).values(rows);
    await h.service.db.insert(approvalSteps).values(
      rows.map((r, i) => ({
        id: newId('aps'),
        instanceId: r.id,
        stage: 1,
        status: 'open' as const,
        need: 1,
        approvers: approvers as never,
        constraints: [],
        slaHours: 1,
        onBreach: 'notify' as const,
        fallback: false,
        approvals: [],
        openedAt: now,
        dueAt: new Date(now.getTime() + HOUR_MS - (count - i) * 1_000),
      })),
    );
  }

  it('keeps one’s own step in the queue behind more than 500 others due sooner', async () => {
    const id = await asked();
    const viewer = userOf('staff-promotions-second');
    // Steps for someone else alone, which SQL leaves out ...
    await others(30, [{ staff: [userOf('staff-finance-approver')] }], userOf('staff-admin'));
    // ... and steps naming the viewer's permission that they asked for themselves: read, refused
    // one by one (the one who asked never decides), past the first page.
    await others(520, [{ permission: 'promotions:manage', inRecordCity: true }], viewer);
    const queue = await call<{ approvals: { id: string }[] }>(
      'staff-promotions-second',
      'GET',
      '/admin/approvals/steps/mine',
    );
    expect(queue.status).toBe(200);
    expect(queue.body.approvals.map((a) => a.id)).toEqual([id]);
  });

  it('lists one’s own requests with their steps, and nobody else’s', async () => {
    const id = await asked();
    const mine = await call<{ approvals: ApprovalOut[] }>(
      'staff-admin',
      'GET',
      '/admin/approvals/requests/mine',
    );
    expect(mine.status).toBe(200);
    expect(mine.body.approvals.map((a) => a.id)).toEqual([id]);
    expect(mine.body.approvals[0]!.steps).toHaveLength(1);
    const theirs = await call<{ approvals: ApprovalOut[] }>(
      'staff-promotions-second',
      'GET',
      '/admin/approvals/requests/mine',
    );
    expect(theirs.body.approvals).toEqual([]);
  });

  it('replays a draft over the last 30 days without changing anything', async () => {
    const id = await asked();
    const replay = (body: unknown, process = 'pricing.promotion.activate') =>
      call<{
        total: number;
        autoApproved: number;
        asked: number;
        changed: number;
        samples: { approvalId: string; amountPaise: string; changed: boolean }[];
        rules: { requests: number }[];
        problems: string[];
        error?: { code: string };
      }>('staff-customise-reader', 'POST', '/admin/approvals/replay', { process, body });

    // The shipped policy would have let it through on Ops' activation alone.
    const shipped = await replay({ rules: [] });
    expect(shipped.status, JSON.stringify(shipped.body)).toBe(200);
    expect(shipped.body).toMatchObject({ total: 1, autoApproved: 1, asked: 0, changed: 1 });
    expect(shipped.body.samples[0]).toMatchObject({
      approvalId: id,
      amountPaise: '10000000',
      changed: true,
    });

    // The policy in force asks as it did; a band above it lets it through.
    expect((await replay(BAND)).body).toMatchObject({
      asked: 1,
      changed: 0,
      rules: [{ requests: 1 }],
    });
    const higher = await replay({
      rules: [{ when: { amountAtLeastPaise: 50_000_000 }, stages: BAND.rules[0]!.stages }],
    });
    expect(higher.body).toMatchObject({ autoApproved: 1, rules: [{ requests: 0 }] });
    // A condition the process does not give is named.
    const city = await replay({ rules: [{ when: { cities: ['Pune'] }, stages: [] }] });
    expect(city.body.problems).toEqual([
      'rules.0.when.cities: pricing.promotion.activate has no city to read',
    ]);

    // Read only: the approval is as it was.
    expect((await approval(id)).body.status).toBe('open');
    // A body that does not fit the kind, a process the release lacks, a reader without access.
    const bad = await replay({ rules: [{ stages: [{ slaHours: 0 }] }] });
    expect(bad.status).toBe(422);
    expect(bad.body.error?.code).toBe('ITEM_INVALID');
    expect((await replay({ rules: [] }, 'pricing.coupon.invent')).status).toBe(404);
    const refused = await call('staff-finance-approver', 'POST', '/admin/approvals/replay', {
      process: 'pricing.promotion.activate',
      body: { rules: [] },
    });
    expect(refused.status).toBe(403);
  });
});

describe.runIf(partOn(DEFAULT_EDITION, 'projects'))(
  'what a policy reads (R3-11 ADAPT-1, ADAPT-2)',
  () => {
    const PROCESS = 'projects.quote.review';
    const field = (key: string, audiences = { customer: 'none', vendor: 'none' }) =>
      h.deps.customise.create(
        {
          kind: 'custom_field',
          key,
          body: {
            label: 'Roof',
            type: 'text',
            personalData: 'none',
            staffRead: ['projects:read'],
            staffWrite: ['projects:manage'],
            audiences,
          },
        },
        actorOf('staff-customise'),
      );
    const reading = (name: string) => ({
      rules: [{ when: { custom: [{ field: name, equals: 'rcc' }] }, stages: [] }],
    });
    const codeOf = (work: Promise<unknown>) =>
      work.then(
        () => null,
        (error: { code?: string; details?: unknown }) => ({
          code: error.code,
          details: error.details,
        }),
      );

    it('never reads a field the customer or vendor writes, nor gives it to them to write', async () => {
      expect(
        (await field('projects.site_note', { customer: 'write', vendor: 'none' })).status,
      ).toBe('active');
      expect(
        await codeOf(
          h.deps.customise.create(
            { kind: 'approval_policy', key: PROCESS, body: reading('site_note') },
            actorOf('staff-customise'),
          ),
        ),
      ).toEqual({
        code: 'ITEM_INVALID',
        details: {
          problems: [
            'rules.0.when.custom: projects.site_note is written by the customer or vendor; a rule never reads what a party sets',
          ],
        },
      });

      expect((await field('projects.roof_type')).status).toBe('active');
      await policy(PROCESS, reading('roof_type'));
      const handedOver = await codeOf(
        field('projects.roof_type', { customer: 'read', vendor: 'write' }),
      );
      expect(handedOver).toMatchObject({ code: 'ITEM_INVALID' });
      expect(JSON.stringify(handedOver)).toContain('approval policy for projects.quote.review');
    });

    it('keeps a field a policy reads, and retires the policy with a second person', async () => {
      const roof = await field('projects.roof_type');
      await policy(PROCESS, reading('roof_type'));
      h.clock.advance(1_000);
      // Retiring the field would disable the policy unseen: refused while the policy reads it.
      expect(await codeOf(h.deps.customise.withdraw(roof.id, actorOf('staff-customise')))).toEqual({
        code: 'ITEM_IN_USE',
        details: { usedBy: [{ kind: 'approval_policy', key: PROCESS }] },
      });

      // A policy is always two people's (CD-7), retiring it too: one asks, another confirms.
      const [inForce] = await h.deps.customise.list({ kind: 'approval_policy', status: 'active' });
      const asked = await h.deps.customise.withdraw(inForce!.id, actorOf('staff-customise'));
      expect(asked).toMatchObject({
        status: 'draft',
        twoPerson: true,
        baseRevision: inForce!.revision,
      });
      expect(h.deps.customise.at(APPROVAL_POLICY, PROCESS)?.itemId).toBe(inForce!.id);
      expect(
        await codeOf(h.deps.customise.activate(asked.id, actorOf('staff-customise'))),
      ).toMatchObject({ code: 'SECOND_PERSON_REQUIRED' });
      const confirmed = await h.deps.customise.activate(
        asked.id,
        actorOf('staff-customise-second'),
      );
      expect(confirmed.status).toBe('withdrawn');
      expect(h.deps.customise.at(APPROVAL_POLICY, PROCESS)).toBeNull();

      // Nothing reads the field now: one person retires it.
      expect((await h.deps.customise.withdraw(roof.id, actorOf('staff-customise'))).status).toBe(
        'withdrawn',
      );
    });
  },
);
