'use server';
// A trade account's application (docs/design/trade-accounts.md §4): the customer's business becomes
// an Identity organisation of kind `trade_buyer` (theirs, as owner), this session works in it, and
// its details go to Network and on to Ops in one step. Network checks PAN and GST at the source.
// Its referrals and points (growth.md §4, G1, G4; R2-02): another business's code used once, and
// points made into a coupon its owner then uses in the cart. And its monthly statement as a PDF
// (trade-extras.md E2), made by Media and downloaded once ready.
import { redirect } from 'next/navigation';
import { fillQuery } from '../../../../lib/account/gst-fill';
import { errorCode } from '../../../../lib/account/messages';
import { redeemQuantity } from '../../../../lib/account/points';
import { claimAsTradeAccount } from '../../../../lib/account/referral-claim';
import { referralCode } from '../../../../lib/account/referral-code';
import { coreApi, identity, requireCustomer } from '../../../../lib/account/session';
import { tradeApplication } from '../../../../lib/account/trade';
import {
  STATEMENT_PATH,
  statementMonth,
  statementPath,
} from '../../../../lib/account/trade-extras';
import { activateOrg, statementChoiceOf, tradeOrgOf } from './org';

const PAGE = '/account/trade';

interface Back {
  notice?: string;
  error?: string;
  /** A referral code's outcome (referrals.ts), said by the account's frame. */
  referral?: string;
  /** The trade link's code, kept on the form through a refusal. */
  ref?: string;
  /** The WhatsApp draft the form was filled from (whatsapp-onboarding.md §6.3). */
  draft?: string;
}

const back = (params: Back, fragment = 'application'): never =>
  redirect(`${PAGE}?${new URLSearchParams({ ...params }).toString()}#${fragment}`);

/** Saves the business's details and sends them for review; a returned one is sent again. */
export async function applyForTrade(form: FormData) {
  const customer = await requireCustomer(PAGE);
  // Another business's trade link brought this application (growth.md G1): kept through a refusal
  // of the form, and used once the business's details are saved.
  const ref = referralCode(form.get('ref'));
  const draftId = String(form.get('draft') ?? '');
  const draft = /^obd_[0-9A-HJKMNP-TV-Z]{26}$/.test(draftId) ? draftId : undefined;
  const keep = { ...(ref ? { ref } : {}), ...(draft ? { draft } : {}) };
  const parsed = tradeApplication(form);
  if (!parsed.ok) return back({ error: parsed.error, ...keep });
  const { body } = parsed;
  const people = identity(customer.token);
  const existing = await tradeOrgOf(customer.token);
  if (existing && !existing.usable) return back({ error: 'trade_closed' });
  let orgId = existing?.orgId;
  if (!orgId) {
    const created = await people.POST('/v1/orgs', {
      body: { kind: 'trade_buyer', displayName: body.legalName, legalName: body.legalName },
    });
    if (!created.data) return back({ error: errorCode(created.error), ...keep });
    orgId = created.data.id;
    // core-api acts on the session's organisation (identity.md §3); it looks again on a refusal.
    await people.POST('/v1/me/active-org', { body: { orgId } });
  }
  const api = coreApi(customer.token);
  const at = { params: { path: { orgId } } };
  const saved = await api.PUT('/v1/orgs/{orgId}/network', {
    ...at,
    body: { ...body, ...(draft ? { whatsappDraftId: draft } : {}) },
  });
  if (!saved.data) return back({ error: errorCode(saved.error), ...keep });
  const referral = ref ? { referral: await claimAsTradeAccount(customer.token, orgId, ref) } : {};
  if (saved.data.party.status === 'draft') {
    const sent = await api.POST('/v1/orgs/{orgId}/network/submit', at);
    if (sent.error) back({ error: errorCode(sent.error), ...referral });
  }
  back({ notice: 'trade_sent', ...referral });
}

/** The application's values kept through "Fill from GST records"; never the PAN. */
const KEPT = [
  'ref',
  'draft',
  'legalName',
  'businessType',
  'profession',
  'gstRegistered',
  'gstin',
  'addressLine1',
  'addressLine2',
  'addressCity',
  'addressState',
  'addressPincode',
] as const;

/**
 * "Fill from GST records" (gst-services.md §3, G1): back to the form with what was typed, where the
 * page looks the GSTIN up and fills the legal name and registered address. Nothing is saved.
 */
export async function fillTradeFromGst(form: FormData) {
  await requireCustomer(PAGE);
  const query = new URLSearchParams(
    Object.entries(fillQuery(form, KEPT)).filter((e): e is [string, string] => Boolean(e[1])),
  );
  redirect(`${PAGE}?${query.toString()}#application`);
}

/** Another trade account's code, used by this one (its owner) within a week of applying (G1). */
export async function claimTradeReferral(form: FormData) {
  const customer = await requireCustomer(PAGE);
  const code = referralCode(form.get('code'));
  if (!code) return back({ referral: 'format' }, 'main');
  const org = await tradeOrgOf(customer.token);
  if (!org?.usable) return back({ error: 'trade_closed' });
  const outcome = await claimAsTradeAccount(customer.token, org.orgId, code);
  back({ referral: outcome }, 'main');
}

/**
 * Points made into an owned coupon (G4): it joins the person's coupons (`/v1/me/coupons`), listed
 * on this page and in the cart, one tap from the coupon box.
 */
export async function redeemTradePoints(form: FormData) {
  const customer = await requireCustomer(PAGE);
  const points = redeemQuantity(form.get('points'));
  if (points === null) return back({ error: 'points_whole' }, 'points');
  const org = await tradeOrgOf(customer.token);
  if (!org?.usable) return back({ error: 'trade_closed' });
  const { data, error } = await coreApi(customer.token).POST('/v1/orgs/{orgId}/points/redeem', {
    params: { path: { orgId: org.orgId } },
    body: { points },
  });
  if (!data) return back({ error: errorCode(error) }, 'points');
  back({ notice: 'points_redeemed' }, 'points');
}

/**
 * E2: the month's statement made into a PDF, then downloaded once Media has it ready. Owners only,
 * and only of the business the form names: never another in its place.
 */
export async function downloadStatement(form: FormData) {
  const month = statementMonth(form.get('month'));
  const wanted = String(form.get('org') ?? '');
  const page = statementPath(month, wanted);
  const fail = (error: string): never => redirect(`${page}&error=${encodeURIComponent(error)}`);
  const customer = await requireCustomer(page);
  const choice = await statementChoiceOf(customer.token, wanted);
  if (choice.kind !== 'chosen') return fail('statement_owners_only');
  if (!choice.active && !(await activateOrg(customer.token, choice.orgId))) {
    return fail('trade_closed');
  }
  const { data, error } = await coreApi(customer.token).POST(
    '/v1/orgs/{orgId}/trade-statement/document',
    { params: { path: { orgId: choice.orgId } }, body: { month } },
  );
  if (!data) return fail(errorCode(error));
  redirect(
    `${STATEMENT_PATH}/pdf?${new URLSearchParams({ month, org: choice.orgId, media: data.mediaId }).toString()}`,
  );
}
