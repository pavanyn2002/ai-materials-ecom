// Shared set-up for the budgets tests (docs/design/purchasing.md §10): the verified design firm
// with its team and one site, its approval policy and budget policy, budgets and their figures,
// a purchaser's request for approval of 12 boxes of tiles for the site, its decision and take,
// a checkout for the site, and overspend requests and decisions.
import { randomUUID } from 'node:crypto';
import { expect } from 'vitest';
import { ORG_T, PRINCIPALS, type Harness } from './harness';
import { CONTACT, marketplaceFixtures } from './marketplace-fixtures';
import { DESIGN_FIRM } from './trade-fixtures';

export type Client = ReturnType<Harness['client']>;
const idOf = (name: keyof typeof PRINCIPALS) => (PRINCIPALS[name] as { userId: string }).userId;
export const OWNER_ID = idOf('trade-owner');
export const PARTNER_ID = idOf('trade-partner');
export const PURCHASER_ID = idOf('trade-purchaser');
export const MEMBER_ID = idOf('trade-member');
export const RECEIVER_ID = idOf('trade-receiver');
/** The firm's own addresses in Identity. Ids as the routes take them (no I, L, O or U). */
export const FIRM_SITE = 'adr_01M4T0000000000000000S1TE1';
/** 12 boxes of tiles: ₹1,000 a box at the list price, ₹900 with the firm's gold tier. */
export const TWELVE_LISTED = '1200000';
export const TWELVE_PLACED = '1080000';
export const at = { params: { path: { orgId: ORG_T } } };
export const ofBudget = (budgetId: string) => ({ params: { path: { orgId: ORG_T, budgetId } } });
export const ofOverspend = (overspendId: string) => ({
  params: { path: { orgId: ORG_T, overspendId } },
});
export const keyed = () => ({ header: { 'idempotency-key': randomUUID() } });
export const code = (res: { error?: unknown }) =>
  (res.error as { error?: { code?: string } } | undefined)?.error?.code;
export const details = (res: { error?: unknown }) =>
  (
    res.error as
      { error?: { details?: { budgets?: Record<string, unknown>[]; reason?: string } } } | undefined
  )?.error?.details;

/** TD-05's approval policy that asks approval of everything, approvers besides the owners. */
export const POLICY = {
  enabled: true,
  approvalFromPaise: '0',
  selfApproval: false,
  priceToleranceBps: 0,
  approvers: [] as { userId: string; limitPaise: string | null; contextIds: string[] | null }[],
};

/** A budget policy's choices (§10.8), as the routes take them. */
export interface BudgetPolicyChoices {
  basis: 'goods' | 'delivered' | 'delivered_with_gst';
  waitingRequests: 'shown' | 'held';
  overspendScope: 'request' | 'version';
  setBy: 'owners' | 'approvers';
  overBudget: 'refuse' | 'warn';
  receiversDecide: boolean;
}

export function budgetFixtures(harness: () => Harness) {
  const h = harness;
  const m = marketplaceFixtures(h);
  const owner = () => h().client('trade-owner');
  const partner = () => h().client('trade-partner');
  const purchaser = () => h().client('trade-purchaser');
  const member = () => h().client('trade-member');
  const receiver = () => h().client('trade-receiver');
  const stranger = () => h().client('org-owner');

  function team() {
    h().team.set(ORG_T, [
      { userId: OWNER_ID, role: 'owner' },
      { userId: PARTNER_ID, role: 'owner' },
      { userId: PURCHASER_ID, role: 'purchaser' },
      { userId: MEMBER_ID, role: 'member' },
      { userId: RECEIVER_ID, role: 'receiver' },
    ]);
  }

  /** The firm verified by Network with the gold tier, so its members may buy for it (T1). */
  async function verifiedFirm() {
    const tier = await m.admin().POST('/admin/pricing/trade-tiers', {
      body: {
        tier: 'gold',
        scope: 'default',
        discountBps: 1000,
        effectiveFrom: h().clock.now().toISOString(),
      },
    });
    expect(tier.response.status, JSON.stringify(tier.error)).toBe(201);
    await owner().PUT('/v1/orgs/{orgId}/network', { ...at, body: DESIGN_FIRM as never });
    await owner().POST('/v1/orgs/{orgId}/network/submit', at);
    const approved = await h()
      .client('staff-ops')
      .POST('/admin/network/parties/{orgId}/decision', {
        ...at,
        body: { decision: 'approve', note: 'GST and PAN checked.', tradeTier: 'gold' },
      });
    expect(approved.response.status, JSON.stringify(approved.error)).toBe(200);
  }

  /** The market, the verified firm, its team and one site with an address. */
  async function firmWithSite() {
    const set = await m.market();
    await verifiedFirm();
    team();
    h().addresses.set(FIRM_SITE, {
      id: FIRM_SITE,
      ownerId: ORG_T,
      line1: '4 Site Road',
      line2: null,
      landmark: null,
      city: 'Bengaluru',
      stateCode: 'KA',
      pincode: '560038',
      contactName: null,
    });
    const site = await purchaser().POST('/v1/orgs/{orgId}/procurement-contexts', {
      ...at,
      body: { name: 'Villa E', siteAddressId: FIRM_SITE } as never,
    });
    expect(site.response.status, JSON.stringify(site.error)).toBe(201);
    return { ...set, site: site.data! };
  }

  /** A platform setting, as Ops save it (in force at once). */
  async function setting(key: string, value: unknown) {
    const res = await h()
      .client('staff-settings')
      .POST('/admin/settings/{key}/values', {
        params: { path: { key } },
        body: { value } as never,
      });
    expect(res.data, JSON.stringify(res.error)).toMatchObject({ status: 'active' });
  }

  const setBudget = (who: Client, body: Record<string, unknown>) =>
    who.POST('/v1/orgs/{orgId}/budgets', { ...at, body: body as never });
  async function budget(contextId: string, amountPaise: string, categoryId: string | null = null) {
    const res = await setBudget(owner(), { contextId, categoryId, amountPaise });
    expect(res.response.status, JSON.stringify(res.error)).toBe(201);
    return res.data!;
  }
  const readBudget = async (budgetId: string, who: Client = owner()) =>
    (await who.GET('/v1/orgs/{orgId}/budgets/{budgetId}', ofBudget(budgetId))).data!;
  const figures = async (budgetId: string) => (await readBudget(budgetId)).figures!;

  async function addLine(who: Client, variantId: string, quantity: number) {
    const res = await who.PUT('/v1/cart/lines/{variantId}', {
      params: { path: { variantId } },
      body: { quantity, city: 'Bengaluru' },
    });
    expect(res.response.status, JSON.stringify(res.error)).toBe(200);
  }
  async function buyForFirm(who: Client) {
    const chosen = await who.PUT('/v1/cart/buyer', { body: { orgId: ORG_T } });
    expect(chosen.response.status, JSON.stringify(chosen.error)).toBe(200);
  }
  const checkOut = (who: Client, procurementContextId: string) =>
    who.POST('/v1/checkouts', {
      params: keyed(),
      body: { contact: CONTACT, procurementContextId } as never,
    });

  async function policy(change: Partial<typeof POLICY> = {}) {
    const now = await owner().GET('/v1/orgs/{orgId}/purchase-policy', at);
    const res = await owner().PUT('/v1/orgs/{orgId}/purchase-policy', {
      ...at,
      body: { ...POLICY, ...change, version: now.data!.version } as never,
    });
    expect(res.response.status, JSON.stringify(res.error)).toBe(200);
  }

  const readBudgetPolicy = (who: Client = owner()) =>
    who.GET('/v1/orgs/{orgId}/budget-policy' as never, at as never) as Promise<{
      response: Response;
      error?: unknown;
      data?: BudgetPolicyChoices & {
        version: number;
        enforced: boolean;
        mayChange: boolean;
        maySetBudgets: boolean;
      };
    }>;
  const saveBudgetPolicy = (who: Client, body: BudgetPolicyChoices & { version: number }) =>
    who.PUT('/v1/orgs/{orgId}/budget-policy' as never, { ...at, body } as never) as Promise<{
      response: Response;
      error?: unknown;
      data?: { version: number };
    }>;
  /** The firm's budget policy with these choices over the ones in force, saved by an owner. */
  async function budgetPolicy(change: Partial<BudgetPolicyChoices>) {
    const now = (await readBudgetPolicy()).data!;
    const choices: BudgetPolicyChoices = {
      basis: now.basis,
      waitingRequests: now.waitingRequests,
      overspendScope: now.overspendScope,
      setBy: now.setBy,
      overBudget: now.overBudget,
      receiversDecide: now.receiversDecide,
    };
    const res = await saveBudgetPolicy(owner(), { ...choices, ...change, version: now.version });
    expect(res.response.status, JSON.stringify(res.error)).toBe(200);
    return res.data!;
  }

  /** The purchaser's cart (12 boxes of tiles) saved for the site, handed on and asked for approval. */
  async function asked(contextId: string, tiles: string) {
    await addLine(purchaser(), tiles, 12);
    const saved = await purchaser().POST('/v1/orgs/{orgId}/saved-purchases', {
      params: { ...at.params, ...keyed() },
      body: { name: 'Villa E tiles', contextId } as never,
    });
    expect(saved.response.status, JSON.stringify(saved.error)).toBe(201);
    const purchaseId = saved.data!.id;
    await purchaser().POST('/v1/orgs/{orgId}/saved-purchases/{purchaseId}/handoff', {
      params: { path: { orgId: ORG_T, purchaseId } },
      body: { revision: 1 },
    });
    const ask = await purchaser().POST('/v1/orgs/{orgId}/saved-purchases/{purchaseId}/approval', {
      params: { path: { orgId: ORG_T, purchaseId } },
      body: { revision: 1 } as never,
    });
    expect(ask.response.status, JSON.stringify(ask.error)).toBe(201);
    return { purchaseId, approvalId: ask.data!.id };
  }
  const decide = (who: Client, approvalId: string, decision: 'approve' | 'reject' = 'approve') =>
    who.POST('/v1/orgs/{orgId}/purchase-approvals/{approvalId}/decision', {
      params: { path: { orgId: ORG_T, approvalId } },
      body: { decision },
    });
  const take = (who: Client, purchaseId: string) =>
    who.POST('/v1/orgs/{orgId}/saved-purchases/{purchaseId}/take', {
      params: { path: { orgId: ORG_T, purchaseId }, ...keyed() },
      body: { revision: 1 },
    });
  const impact = (who: Client, approvalId: string) =>
    who.GET('/v1/orgs/{orgId}/purchase-approvals/{approvalId}/budgets', {
      params: { path: { orgId: ORG_T, approvalId } },
    });
  const askOverspend = (who: Client, budgetId: string, amountPaise: string, approvalId?: string) =>
    who.POST('/v1/orgs/{orgId}/budgets/{budgetId}/overspends', {
      ...ofBudget(budgetId),
      body: {
        amountPaise,
        reason: 'Extra tiles for the terrace.',
        ...(approvalId ? { approvalId } : {}),
      } as never,
    });
  const decideOverspend = (who: Client, id: string, decision: 'approve' | 'reject' = 'approve') =>
    who.POST('/v1/orgs/{orgId}/budget-overspends/{overspendId}/decision', {
      ...ofOverspend(id),
      body: { decision },
    });

  return {
    m,
    owner,
    partner,
    purchaser,
    member,
    receiver,
    stranger,
    team,
    firmWithSite,
    setting,
    setBudget,
    budget,
    readBudget,
    figures,
    addLine,
    buyForFirm,
    checkOut,
    policy,
    readBudgetPolicy,
    saveBudgetPolicy,
    budgetPolicy,
    asked,
    decide,
    take,
    impact,
    askOverspend,
    decideOverspend,
  };
}
