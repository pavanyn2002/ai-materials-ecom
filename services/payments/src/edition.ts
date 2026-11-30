// The edition in Payments (docs/design/editions.md §4.3, editions-map.md backend §4.2): one
// service in every product, refusing the hold purposes, custody and features of the product the
// edition leaves out with FEATURE_OFF (403), each naming the core-api part that owns it. The
// ledger, holds, releases, refunds, payouts and invoices stay; rows made under another edition
// stay too and are read as before (E2). Combined refuses nothing (E4).
import type { ZodApp } from '@platform/http';
import { assertPartOn, partOn, type Edition, type EditionPart } from '@platform/kernel';
import type { HoldPurpose } from './db/schema';

/** Who owns each hold purpose: a materials order, or a Projects module's money. */
export const PURPOSE_PARTS: Record<HoldPurpose, EditionPart> = {
  order: 'commerce',
  milestone: 'projects',
  quick_job: 'projects',
  inspection: 'projects',
  design_fee: 'design',
  enquiry_booking: 'enquiries',
  payment_link: 'toolkit',
};

/** The intent methods of one product: a project's escrow account, a supplier's own credit. */
const METHOD_PARTS: Partial<Record<string, EditionPart>> = {
  bank_escrow: 'projects',
  supplier_credit: 'commerce',
};

/**
 * Refuses an intent the edition leaves out, before anything is opened: its purpose, any share's
 * own purpose (an installation's `quick_job` on a store checkout) and its method.
 */
export function assertIntentOn(
  edition: Edition,
  input: {
    purpose: HoldPurpose;
    shares?: readonly { purpose?: HoldPurpose | undefined }[] | undefined;
    method?: string | undefined;
  },
): void {
  const purposes = new Set([input.purpose, ...(input.shares ?? []).map((s) => s.purpose)]);
  for (const purpose of purposes) {
    if (purpose) assertPartOn(edition, PURPOSE_PARTS[purpose]);
  }
  const methodPart = input.method ? METHOD_PARTS[input.method] : undefined;
  if (methodPart) assertPartOn(edition, methodPart);
}

/**
 * Routes of one product's features, by method (`*` any) and the route's path: a path ending in
 * `/` covers everything under it, any other names one route.
 */
export const ROUTE_PARTS: readonly (readonly [string, string, EditionPart])[] = [
  // Materials: deposits topped up, a transfer's credits, supplier credit, goods invoices and
  // their notes, ad invoices. The checkout options stay open: the EMI calculator's lenders' plans
  // are shared (editions.md E-D7); only the store's bank offers in them are Materials'
  // (`checkoutOffersOn`).
  ['POST', '/v1/holds/:holdId/top-ups', 'commerce'],
  ['GET', '/v1/payment-intents/:intentId/credits', 'commerce'],
  ['POST', '/v1/payment-intents/:intentId/supplier-credit/settle', 'commerce'],
  ['POST', '/v1/holds/:holdId/supply-invoice', 'commerce'],
  ['POST', '/v1/invoices/:invoiceId/credit-notes', 'commerce'],
  ['POST', '/v1/invoices/:invoiceId/debit-notes', 'commerce'],
  ['*', '/v1/ad-invoices', 'ads'],
  // Projects: the escrow bank, Pro's subscriptions and project fees, wage payouts, a vendor's
  // payment links.
  ['*', '/v1/escrow/', 'projects'],
  ['*', '/v1/subscriptions', 'network.pro'],
  ['*', '/v1/subscriptions/', 'network.pro'],
  ['*', '/v1/wage-beneficiaries', 'labour'],
  ['*', '/v1/wage-payouts', 'labour'],
  ['POST', '/v1/payment-links', 'toolkit'],
];

/** Whether the checkout options carry the store's bank offers: only with Materials (E-D7). */
export const checkoutOffersOn = (edition: Edition): boolean => partOn(edition, 'commerce');

/** The part a route belongs to, or null for the shared base. */
export function routePart(method: string, url: string): EditionPart | null {
  for (const [m, path, part] of ROUTE_PARTS) {
    if (m !== '*' && m !== method) continue;
    if (path.endsWith('/') ? url.startsWith(path) : url === path) return part;
  }
  return null;
}

/** Refuses a route whose part the edition leaves out: after sign-in, before its body is read. */
export function registerEditionGate(app: ZodApp, edition: Edition): void {
  if (edition === 'combined') return;
  app.addHook('onRequest', async (request) => {
    const part = routePart(request.method, request.routeOptions.url ?? '');
    if (part) assertPartOn(edition, part);
  });
}
