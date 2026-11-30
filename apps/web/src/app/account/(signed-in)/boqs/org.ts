// The business whose BOQs the customer works on (docs/design/boq.md B11): one of theirs that buys,
// made the session's working organisation so core-api acts for it (its permissions are the
// session's), as the trade account does (trade/org.ts). Server only.
import 'server-only';
import { buyingOrgs, chosenBuyingOrg, type BuyingOrg } from '../../../../lib/account/boq-owners';
import { identity } from '../../../../lib/account/session';

export interface BoqOrgs {
  /** The customer's businesses whose BOQs they may see. */
  orgs: BuyingOrg[];
  /** The one asked for, now the session's; null for their own BOQs or one not open to them. */
  acting: BuyingOrg | null;
}

export async function boqOrgsOf(token: string, wanted: string | undefined): Promise<BoqOrgs> {
  const people = identity(token);
  const me = await people.GET('/v1/me');
  // i18n-ignore: a developer error for the logs, never shown
  if (!me.data) throw new Error(`me failed with HTTP ${me.response.status}`);
  const orgs = buyingOrgs(me.data.organisations);
  const chosen = chosenBuyingOrg(me.data.organisations, wanted);
  if (!chosen) return { orgs, acting: null };
  if (me.data.activeOrgId !== chosen.id) {
    const switched = await people.POST('/v1/me/active-org', { body: { orgId: chosen.id } });
    if (switched.error) return { orgs, acting: null };
  }
  return { orgs, acting: chosen };
}
