// The customer's trade account organisation (docs/design/trade-accounts.md §2), made the session's
// working organisation so core-api's organisation-scoped Network routes act on it. Only one the
// customer owns: members buy for their firm from the cart (Q3), while its owner applies. Server
// only.
import 'server-only';
import { identity } from '../../../../lib/account/session';
import { statementChoice, type StatementChoice } from '../../../../lib/account/trade-extras';

export type TradeOrg = { orgId: string; usable: true } | { orgId: string; usable: false } | null;

/**
 * The first `trade_buyer` organisation the customer owns, now the session's; `usable: false` when
 * Identity will not make it the session's (it was closed); null when they own none.
 */
export async function tradeOrgOf(token: string): Promise<TradeOrg> {
  const people = identity(token);
  const me = await people.GET('/v1/me');
  // i18n-ignore: a developer error for the logs, never shown
  if (!me.data) throw new Error(`me failed with HTTP ${me.response.status}`);
  const org = me.data.organisations.find((o) => o.kind === 'trade_buyer' && o.role === 'owner');
  if (!org) return null;
  if (me.data.activeOrgId === org.id) return { orgId: org.id, usable: true };
  const switched = await people.POST('/v1/me/active-org', { body: { orgId: org.id } });
  return { orgId: org.id, usable: !switched.error };
}

/**
 * Whose trade statement the customer may read (trade-extras.md E2: owners only, as it is money):
 * the business asked for, else the session's. Nothing is switched here.
 */
export async function statementChoiceOf(
  token: string,
  wanted?: string | null,
): Promise<StatementChoice> {
  const me = await identity(token).GET('/v1/me');
  // i18n-ignore: a developer error for the logs, never shown
  if (!me.data) throw new Error(`me failed with HTTP ${me.response.status}`);
  return statementChoice(me.data.organisations, me.data.activeOrgId, wanted);
}

/**
 * The business chosen made the session's (core-api's statement routes act on the session's); false
 * when Identity will not (it was closed). Called only on the customer's explicit choice.
 */
export async function activateOrg(token: string, orgId: string): Promise<boolean> {
  const switched = await identity(token).POST('/v1/me/active-org', { body: { orgId } });
  return !switched.error;
}
