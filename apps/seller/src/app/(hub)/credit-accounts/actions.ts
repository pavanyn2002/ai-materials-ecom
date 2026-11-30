'use server';
// A supplier's own credit for its business buyers (docs/design/supplier-credit.md §6, D2, D3, D7,
// D10; TD-17): switch the offer on or off, open or change a buyer's account (limit, days, pause,
// close), record a payment received (its key replays it) or reverse one with a reason, and decide
// a request above the limit. Money changes are for owners (`org:money:manage`, as the routes
// require); deciding is for whom the supplier's setting names, which core-api decides. Each comes
// back with a code.
import { redirect } from 'next/navigation';
import { errorCode } from '../../../lib/messages';
import { withQuery } from '../../../lib/paths';
import { coreApi, requireOwner, requireSeller } from '../../../lib/session';
import {
  ACCOUNT_ID,
  creditAccountHref,
  istToday,
  OVER_LIMIT_ID,
  parseBuyer,
  parsePayment,
  parseReason,
  parseTerms,
  parseWritten,
  PAYMENT_ID,
} from '../../../lib/supplier-credit';

const LIST = '/credit-accounts';
const text = (form: FormData, name: string) => String(form.get(name) ?? '').trim();
const back = (page: string, params: { notice?: string; error?: string }): never =>
  redirect(withQuery(page, params));
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The account a form names, and its page; the list for anything malformed. */
function accountOf(form: FormData): { accountId: string; page: string } {
  const accountId = text(form, 'accountId');
  if (!ACCOUNT_ID.test(accountId)) back(LIST, { error: 'form' });
  return { accountId, page: creditAccountHref(accountId) };
}

/** D3: the supplier's own switch; off stops new orders, what is owed stays owed. */
export async function setCreditOffer(form: FormData) {
  const offered = text(form, 'offered') === 'yes';
  const seller = await requireOwner(LIST);
  const { error } = await coreApi(seller.token).PUT('/v1/orgs/{orgId}/credit-offer', {
    params: { path: { orgId: seller.org.id } },
    body: { offered },
  });
  if (error) back(LIST, { error: errorCode(error) });
  back(LIST, { notice: offered ? 'offered' : 'withdrawn_offer' });
}

/** D2: an account opened for a verified business, with its limit and days. */
export async function openCreditAccount(form: FormData) {
  const buyer = parseBuyer(form);
  if (!buyer.ok) return back(LIST, { error: buyer.error });
  const terms = parseTerms(form, true);
  if (!terms.ok) return back(LIST, { error: terms.error });
  const seller = await requireOwner(LIST);
  const { data, error } = await coreApi(seller.token).PUT(
    '/v1/orgs/{orgId}/credit-accounts/{buyerOrgId}',
    {
      params: { path: { orgId: seller.org.id, buyerOrgId: buyer.value } },
      body: { ...terms.value, status: 'active', writtenAgreement: parseWritten(form, true) },
    },
  );
  if (!data) return back(LIST, { error: errorCode(error) });
  back(creditAccountHref(data.id), { notice: 'opened' });
}

/** A new limit or days (the buyer accepts again), or the account paused with a reason or closed. */
export async function changeCreditAccount(form: FormData) {
  const { page } = accountOf(form);
  const buyer = parseBuyer(form);
  if (!buyer.ok) return back(page, { error: 'form' });
  const status = text(form, 'status');
  const terms = parseTerms(form, false);
  const changesTerms = terms.ok;
  if (!changesTerms && terms.error !== 'nothing') return back(page, { error: terms.error });
  if (status !== '' && status !== 'active' && status !== 'paused' && status !== 'closed') {
    return back(page, { error: 'form' });
  }
  const writtenAgreement = parseWritten(form, false);
  if (!changesTerms && status === '' && writtenAgreement === undefined) {
    return back(page, { error: 'nothing' });
  }
  let pausedReason: string | undefined;
  // A pause asks why; an account already paused keeps its reason unless a new one is given.
  const typed = text(form, 'reason');
  if (status === 'paused' && (text(form, 'currentStatus') !== 'paused' || typed)) {
    const reason = parseReason(form);
    if (!reason.ok) return back(page, { error: reason.error });
    pausedReason = reason.value;
  }
  const seller = await requireOwner(page);
  const { error } = await coreApi(seller.token).PUT(
    '/v1/orgs/{orgId}/credit-accounts/{buyerOrgId}',
    {
      params: { path: { orgId: seller.org.id, buyerOrgId: buyer.value } },
      body: {
        ...(changesTerms ? terms.value : {}),
        ...(status ? { status: status as 'active' | 'paused' | 'closed' } : {}),
        ...(pausedReason ? { pausedReason } : {}),
        ...(writtenAgreement === undefined ? {} : { writtenAgreement }),
      },
    },
  );
  if (error) return back(page, { error: errorCode(error) });
  back(page, { notice: 'changed' });
}

/** D10: what the supplier received, applied oldest due first; the form's key replays it. */
export async function recordCreditPayment(form: FormData) {
  const { accountId, page } = accountOf(form);
  const key = text(form, 'attempt');
  if (!UUID.test(key)) return back(page, { error: 'form' });
  const parsed = parsePayment(form, istToday());
  if (!parsed.ok) return back(page, { error: parsed.error });
  const seller = await requireOwner(page);
  const { error } = await coreApi(seller.token).POST(
    '/v1/orgs/{orgId}/credit-accounts/{accountId}/payments',
    {
      params: { path: { orgId: seller.org.id, accountId }, header: { 'idempotency-key': key } },
      body: parsed.value,
    },
  );
  if (error) return back(page, { error: errorCode(error) });
  back(page, { notice: 'recorded' });
}

/** D10: a payment recorded wrongly, reversed with a reason, never edited. */
export async function reverseCreditPayment(form: FormData) {
  const { accountId, page } = accountOf(form);
  const paymentId = text(form, 'paymentId');
  if (!PAYMENT_ID.test(paymentId)) return back(page, { error: 'form' });
  const reason = parseReason(form);
  if (!reason.ok) return back(page, { error: reason.error });
  const seller = await requireOwner(page);
  const { error } = await coreApi(seller.token).POST(
    '/v1/orgs/{orgId}/credit-accounts/{accountId}/payments/{paymentId}/reverse',
    {
      params: { path: { orgId: seller.org.id, accountId, paymentId } },
      body: { reason: reason.value },
    },
  );
  if (error) return back(page, { error: errorCode(error) });
  back(page, { notice: 'reversed' });
}

/** D7: a request above the limit approved or refused; core-api decides who may. */
export async function decideCreditOverLimit(form: FormData) {
  const { accountId, page } = accountOf(form);
  const id = text(form, 'overLimitId');
  const decision = text(form, 'decision');
  if (!OVER_LIMIT_ID.test(id) || (decision !== 'approve' && decision !== 'refuse')) {
    return back(page, { error: 'form' });
  }
  const reasonText = text(form, 'reason');
  const reason = reasonText ? parseReason(form) : null;
  if (reason && !reason.ok) return back(page, { error: reason.error });
  const seller = await requireSeller(page);
  const { error } = await coreApi(seller.token).POST(
    '/v1/orgs/{orgId}/credit-accounts/{accountId}/over-limit/{id}/decide',
    {
      params: { path: { orgId: seller.org.id, accountId, id } },
      body: {
        approve: decision === 'approve',
        ...(reason?.ok ? { reason: reason.value } : {}),
      },
    },
  );
  if (error) return back(page, { error: errorCode(error) });
  back(page, { notice: decision === 'approve' ? 'approved' : 'refused' });
}
