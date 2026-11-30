// The sites a checkout for a business may be delivered to (docs/design/purchasing.md P6; TD-04):
// the business's open sites with one of its own addresses, for a member whose role places its
// purchases (P5). core-api and Identity answer for the session's organisation, so the sites are
// read as the business. Server only.
import 'server-only';
import { chosenBuyingOrg } from '../../../../lib/account/boq-owners';
import { deliverableSites } from '../../../../lib/account/checkout-site';
import { mayPlace } from '../../../../lib/account/saved-purchases';
import { coreApi, identity } from '../../../../lib/account/session';
import { boqOrgsOf } from '../boqs/org';

/** The business's site an order is delivered to, in place of one of the customer's addresses. */
export interface ChosenSite {
  id: string;
  name: string;
  orgId: string;
}

/**
 * The business's deliverable sites, or null for anyone who does not place its purchases. When the
 * session is not the business's already, it is made so only for a site already chosen (`chosen`),
 * as the business's BOQs page does; otherwise the customer is offered no site and the page changes
 * nothing about their session.
 */
export async function businessSites(token: string, orgId: string, chosen: boolean) {
  const me = await identity(token).GET('/v1/me');
  const org = chosenBuyingOrg(me.data?.organisations ?? [], orgId);
  if (!org || !mayPlace(org)) return null;
  if (me.data?.activeOrgId !== org.id) {
    if (!chosen || !(await boqOrgsOf(token, org.id)).acting) return null;
  }
  const at = { params: { path: { orgId: org.id } } };
  const [contexts, addresses] = await Promise.all([
    coreApi(token).GET('/v1/orgs/{orgId}/procurement-contexts', at),
    identity(token).GET('/v1/orgs/{orgId}/addresses', at),
  ]);
  return {
    orgId: org.id,
    name: org.displayName,
    sites: deliverableSites(contexts.data?.contexts ?? [], addresses.data?.addresses ?? []),
  };
}
