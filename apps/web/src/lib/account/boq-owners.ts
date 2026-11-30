// A business's BOQs and sites (docs/design/boq.md B11, purchasing.md P1, P2; TD-02 item 1): which
// of the customer's businesses buy materials and how far their role goes, the business and site a
// new BOQ is for (checked again by core-api), and the links that carry them. Pure: unit-tested.

/** A business the customer belongs to, as Identity's `/v1/me` lists it. */
export interface BuyingOrg {
  id: string;
  kind: string;
  role: string;
  displayName: string;
}

/** For whom a BOQ is made: a business, and perhaps one of its open sites. */
export interface BoqOwnerChoice {
  orgId: string;
  contextId: string | null;
}

export const ORG_ID = /^org_[0-9A-HJKMNP-TV-Z]{26}$/;
export const CONTEXT_ID = /^pcx_[0-9A-HJKMNP-TV-Z]{26}$/;

/** P1: businesses that buy for work (contractors, trade buyers). */
const BUYING_KINDS = new Set(['vendor', 'trade_buyer']);
/** Roles that read a business's purchases (`org:purchases:read`), and those that prepare them. */
// A receiver (goods-receiving.md R3) reads them to record what arrives at their sites; a custodian
// (site-inventory.md S11) to keep the sites' stock.
const READING_ROLES = new Set(['owner', 'member', 'purchaser', 'receiver', 'custodian']);
const PREPARING_ROLES = new Set(['owner', 'purchaser']);

/** The customer's businesses whose BOQs they may see. */
export const buyingOrgs = <O extends BuyingOrg>(organisations: readonly O[]): O[] =>
  organisations.filter((o) => BUYING_KINDS.has(o.kind) && READING_ROLES.has(o.role));

/** Whether their role prepares the business's purchases (make, change, cart; open sites). */
export const mayPrepare = (org: Pick<BuyingOrg, 'role'>) => PREPARING_ROLES.has(org.role);

/** The business asked for, when it is one of theirs that buys; null for their own BOQs. */
export function chosenBuyingOrg<O extends BuyingOrg>(
  organisations: readonly O[],
  wanted: string | null | undefined,
): O | null {
  if (!wanted || !ORG_ID.test(wanted)) return null;
  return buyingOrgs(organisations).find((o) => o.id === wanted) ?? null;
}

/** The list of BOQs: the customer's own, or the business's. */
export const boqsHref = (orgId?: string | null) =>
  orgId ? `/account/boqs?${new URLSearchParams({ for: orgId }).toString()}` : '/account/boqs';

/** Making a BOQ: for the customer, or for the business and perhaps its site. */
export function newBoqHref(owner?: BoqOwnerChoice | null): string {
  if (!owner) return '/account/boqs/new';
  const query = new URLSearchParams({ for: owner.orgId });
  if (owner.contextId) query.set('site', owner.contextId);
  return `/account/boqs/new?${query.toString()}`;
}

/**
 * The business and site a form names (hidden fields), for core-api's `orgId` and `contextId`;
 * none for the customer's own. A site without a business, or a malformed id, is refused.
 */
export function ownershipOf(
  form: FormData,
): { ok: true; value: { orgId?: string; contextId?: string } } | { ok: false } {
  const orgId = String(form.get('orgId') ?? '').trim();
  const contextId = String(form.get('contextId') ?? '').trim();
  if (!orgId) return contextId ? { ok: false } : { ok: true, value: {} };
  if (!ORG_ID.test(orgId) || (contextId && !CONTEXT_ID.test(contextId))) return { ok: false };
  return { ok: true, value: { orgId, ...(contextId ? { contextId } : {}) } };
}
