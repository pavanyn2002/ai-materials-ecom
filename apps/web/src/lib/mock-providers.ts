// Stand-ins for the e-sign provider's and the payment aggregator's own pages (docs/design/
// project-home.md §6), for development and CI only: they post the same signed webhooks the mock
// providers in core-api and Payments verify. config.ts refuses them in production.
import 'server-only';
import { createHmac, randomUUID } from 'node:crypto';
import { domainsFor } from '@brand/config';
import { env } from './config';

export const mockSigningEnabled = () => Boolean(env().MOCK_ESIGN_WEBHOOK_SECRET);
export const mockPaymentsEnabled = () =>
  Boolean(env().MOCK_PAYMENTS_WEBHOOK_SECRET && env().PAYMENTS_URL);

/**
 * The mock video provider's join links are pages on this site (`/consult/{key}`, core-api's
 * scheduling/video.ts). The site cannot see which provider core-api runs (it may be a provider
 * instance), so the stand-in is on wherever the mock may be: core-api refuses it in production.
 */
export const mockVideoEnabled = () => env().APP_ENV !== 'production';
/** A mock meeting's key: the booking it was first made for. */
export const MOCK_MEETING_KEY = /^bkg_[0-9A-HJKMNP-TV-Z]{26}$/;

/** core-api's mock e-sign webhook: `x-mock-signature` is HMAC-SHA256 of the body, in hex. */
export async function postSignature(
  envelopeRef: string,
  role: 'customer' | 'vendor',
  outcome: 'signed' | 'declined',
): Promise<boolean> {
  const secret = env().MOCK_ESIGN_WEBHOOK_SECRET;
  if (!secret) return false;
  const body = JSON.stringify({
    items: [{ envelopeRef, role, outcome, at: new Date().toISOString() }],
  });
  const res = await fetch(new URL('/v1/webhooks/esign/mock', env().CORE_API_URL), {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-mock-signature': createHmac('sha256', secret).update(body).digest('hex'),
    },
    body,
  });
  return res.ok;
}

/** Payments' mock aggregator webhook: the signature covers `<timestamp>.<body>`. */
export async function postCapture(
  orderRef: string,
  amountPaise: string,
  /** An EMI-only order's plan (financing.md F3): paid by it, as the aggregator reports it. */
  emi?: { issuer: string; tenureMonths: number },
): Promise<boolean> {
  const secret = env().MOCK_PAYMENTS_WEBHOOK_SECRET;
  const payments = env().PAYMENTS_URL;
  if (!secret || !payments) return false;
  const event = {
    type: 'payment.captured',
    providerOrderRef: orderRef,
    providerPaymentRef: `pay_web_${randomUUID()}`,
    amountPaise,
    ...(emi
      ? { method: 'emi', emiTenureMonths: emi.tenureMonths, emiIssuer: emi.issuer }
      : { method: 'upi' }),
  };
  const body = JSON.stringify({ id: `evt_web_${randomUUID()}`, type: event.type, data: event });
  const timestamp = String(Date.now());
  const res = await fetch(new URL('/v1/webhooks/mock', payments), {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-mock-timestamp': timestamp,
      'x-mock-signature': createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex'),
    },
    body,
  });
  return res.ok;
}

/**
 * Payments' mock aggregator: a payment link paid (toolkit.md §5), as the real aggregator's
 * `payment_link.paid` webhook would say it.
 */
export async function postLinkPaid(providerLinkRef: string, amountPaise: string): Promise<boolean> {
  const secret = env().MOCK_PAYMENTS_WEBHOOK_SECRET;
  const payments = env().PAYMENTS_URL;
  if (!secret || !payments) return false;
  const event = {
    type: 'payment_link.paid',
    providerLinkRef,
    providerOrderRef: `order_web_${randomUUID()}`,
    providerPaymentRef: `pay_web_${randomUUID()}`,
    amountPaise,
    method: 'upi',
  };
  const body = JSON.stringify({ id: `evt_web_${randomUUID()}`, type: event.type, data: event });
  const timestamp = String(Date.now());
  const res = await fetch(new URL('/v1/webhooks/mock', payments), {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-mock-timestamp': timestamp,
      'x-mock-signature': createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex'),
    },
    body,
  });
  return res.ok;
}

/**
 * Stand-in for a lending partner's disbursal (financing.md §6): the lender's bank transfer into
 * the milestone's virtual account, as the mock aggregator's `virtual_account.credited` says it.
 */
export async function postLenderCredit(vaRef: string, amountPaise: string): Promise<boolean> {
  const secret = env().MOCK_PAYMENTS_WEBHOOK_SECRET;
  const payments = env().PAYMENTS_URL;
  if (!secret || !payments) return false;
  const event = {
    type: 'virtual_account.credited',
    providerVaRef: vaRef,
    providerPaymentRef: `pay_lender_${randomUUID()}`,
    amountPaise,
  };
  const body = JSON.stringify({ id: `evt_web_${randomUUID()}`, type: event.type, data: event });
  const timestamp = String(Date.now());
  const res = await fetch(new URL('/v1/webhooks/mock', payments), {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-mock-timestamp': timestamp,
      'x-mock-signature': createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex'),
    },
    body,
  });
  return res.ok;
}

/**
 * Payments' mock aggregator: a subscription's mandate authorised (pro-subscription.md §6, project
 * billing), as the real aggregator's `subscription.authenticated` webhook would say it. No money
 * moves: the aggregator charges later.
 */
export async function postMandateAuthorised(providerSubscriptionRef: string): Promise<boolean> {
  const secret = env().MOCK_PAYMENTS_WEBHOOK_SECRET;
  const payments = env().PAYMENTS_URL;
  if (!secret || !payments) return false;
  const event = { type: 'subscription.authenticated', providerSubscriptionRef };
  const body = JSON.stringify({ id: `evt_web_${randomUUID()}`, type: event.type, data: event });
  const timestamp = String(Date.now());
  const res = await fetch(new URL('/v1/webhooks/mock', payments), {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-mock-timestamp': timestamp,
      'x-mock-signature': createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex'),
    },
    body,
  });
  return res.ok;
}

/** Only paths inside the customer area are returned to. */
export { returnPath } from './account/paths';

const ULID = '[0-9A-HJKMNP-TV-Z]{26}';
const PRO_PROJECT = new RegExp(`^/projects/prj_${ULID}$`);
/** Where a vendor pays from in Pro: a project's purchases, or a machine hire. */
/** Where a vendor authorises a mandate from in Pro: its plan, or its workspaces' billing. */
const PRO_MANDATE_FROM = /^\/(plan|workspaces)$/;
const PRO_PAID_FROM = new RegExp(`^/(projects/prj_${ULID}/purchases|machines/rqb_${ULID})$`);

/** `value` when it is a page on Pro's own address whose path matches, without query or hash. */
function proPage(value: string | null | undefined, path: RegExp): string | null {
  if (!value) return null;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  // Pro's address as this install names it; the brand's domain only where none is named.
  const pro = new URL(env().PRO_URL ?? domainsFor(env().APP_ENV).pro);
  const known = path.test(url.pathname);
  return url.origin === pro.origin && known && !url.search && !url.hash ? url.toString() : null;
}

/**
 * A vendor signing from Pro goes back to its project there (docs/design/pro-app.md §3): only a
 * project page on Pro's own domain for this environment, never anywhere else.
 */
export const vendorReturn = (value: string | null | undefined): string | null =>
  proPage(value, PRO_PROJECT);

/**
 * A vendor paying from Pro (materials for a project, a machine hire's deposit) goes back to the
 * page in Pro it paid from: only those pages on Pro's own address, never anywhere else.
 */
export const vendorPaidReturn = (value: string | null | undefined): string | null =>
  proPage(value, PRO_PAID_FROM);

/**
 * A vendor authorising a mandate from Pro (its plan, a project's billing) goes back to the page in
 * Pro it came from: only those pages on Pro's own address, never anywhere else.
 */
export const vendorMandateReturn = (value: string | null | undefined): string | null =>
  proPage(value, PRO_MANDATE_FROM);
