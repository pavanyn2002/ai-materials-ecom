'use server';
// A business's own suppliers, rate agreements and call-offs (docs/design/rate-agreements.md §6;
// TD-27): invite or end a supplier, ask it for a private quote, propose or end an agreement or its
// next version (FS-02), and draft, ask approval for, place or cancel a call-off. Each makes the business the session's
// (core-api acts for the active organisation and decides again who may do what), calls core-api
// as the customer and comes back with a code (W5).
import { randomUUID } from 'node:crypto';
import { redirect } from 'next/navigation';
import { checkoutPath } from '../../../../../lib/account/checkout';
import { errorCode } from '../../../../../lib/account/messages';
import {
  agreementHref,
  agreementsHref,
  nextVersionTerms,
  parseCallOff,
  parseLabel,
  parseStep,
  parseTerms,
  suppliersHref,
} from '../../../../../lib/account/rate-agreements';
import { coreApi, requireCustomer } from '../../../../../lib/account/session';
import { boqOrgsOf } from '../../boqs/org';

const BOQS = '/account/boqs';
const back = (path: string, params: Record<string, string>): never =>
  redirect(`${path}&${new URLSearchParams(params).toString()}`);
const text = (form: FormData, name: string) => String(form.get(name) ?? '').trim();
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const ADDRESS_ID = /^adr_[0-9A-HJKMNP-TV-Z]{26}$/;

async function acting(orgId: string, from: string) {
  const customer = await requireCustomer(from);
  const { acting: org } = await boqOrgsOf(customer.token, orgId);
  if (!org) redirect(BOQS);
  return coreApi(customer.token);
}

/** A1: a one-time code for a supplier the business already buys from. */
export async function inviteSupplier(form: FormData) {
  const step = parseStep(form);
  if (!step.ok) redirect(BOQS);
  const { orgId } = step.value;
  const page = suppliersHref(orgId);
  const label = parseLabel(form);
  if (!label) return back(page, { error: 'label' });
  const api = await acting(orgId, page);
  const { data, error } = await api.POST('/v1/orgs/{orgId}/suppliers', {
    params: { path: { orgId } },
    body: { label },
  });
  if (!data) return back(page, { error: errorCode(error) });
  back(page, { notice: 'invited' });
}

/** A1: an invite withdrawn, or a supplier ended with its agreements. */
export async function endSupplier(form: FormData) {
  const step = parseStep(form);
  if (!step.ok || !step.value.linkId) redirect(BOQS);
  const { orgId, linkId } = step.value;
  const page = suppliersHref(orgId);
  const api = await acting(orgId, page);
  const { data, error } = await api.POST('/v1/orgs/{orgId}/suppliers/{linkId}/end', {
    params: { path: { orgId, linkId: linkId! } },
  });
  if (!data) return back(page, { error: errorCode(error) });
  back(page, { notice: 'ended' });
}

/** A2: one product asked of this supplier alone, to the member's own address. */
export async function askSupplierQuote(form: FormData) {
  const step = parseStep(form);
  if (!step.ok || !step.value.linkId) redirect(BOQS);
  const { orgId, linkId } = step.value;
  const page = suppliersHref(orgId);
  const addressId = text(form, 'addressId');
  const sku = text(form, 'sku');
  const quantity = Number(text(form, 'quantity'));
  const wantedBy = text(form, 'wantedBy');
  if (
    !ADDRESS_ID.test(addressId) ||
    sku.length < 1 ||
    sku.length > 64 ||
    !Number.isInteger(quantity) ||
    quantity < 1 ||
    !DATE.test(wantedBy)
  ) {
    return back(page, { error: 'quote' });
  }
  const api = await acting(orgId, page);
  const { data, error } = await api.POST('/v1/orgs/{orgId}/suppliers/{linkId}/quote-requests', {
    params: { path: { orgId, linkId: linkId! }, header: { 'idempotency-key': randomUUID() } },
    body: { addressId, wantedBy, lines: [{ sku, quantity }] },
  });
  if (!data) return back(page, { error: errorCode(error) });
  redirect(`/account/rfqs/${data.id}`);
}

/** A3: an agreement's first version, proposed to a supplier that joined. */
export async function proposeAgreement(form: FormData) {
  const step = parseStep(form);
  if (!step.ok || !step.value.linkId) redirect(BOQS);
  const { orgId, linkId } = step.value;
  const page = agreementsHref(orgId);
  const name = text(form, 'name');
  const terms = parseTerms(form);
  if (!terms.ok) return back(page, { error: terms.error });
  if (name.length < 1 || name.length > 80) return back(page, { error: 'label' });
  const api = await acting(orgId, page);
  const { data, error } = await api.POST('/v1/orgs/{orgId}/rate-agreements', {
    params: { path: { orgId } },
    body: { supplierLinkId: linkId!, name, terms: terms.value },
  });
  if (!data) return back(page, { error: errorCode(error) });
  back(agreementHref(orgId, data.id), { notice: 'proposed' });
}

/**
 * A3 (FS-02): the next version, on the latest version the page showed (`basedOn`): the form's
 * offer lines, days and money, with the latest version's sites, category lines, note and source
 * quote carried as they were. core-api refuses a version read before another was made.
 */
export async function amendAgreement(form: FormData) {
  const step = parseStep(form);
  if (!step.ok || !step.value.agreementId) redirect(BOQS);
  const { orgId, agreementId } = step.value;
  const page = agreementHref(orgId, agreementId!);
  const basedOn = Number(text(form, 'basedOn'));
  const terms = parseTerms(form, Number(text(form, 'rows')) || undefined);
  if (!terms.ok) return back(page, { error: terms.error });
  if (!Number.isInteger(basedOn) || basedOn < 1) return back(page, { error: 'GENERIC' });
  const api = await acting(orgId, page);
  const path = { orgId, agreementId: agreementId! };
  const read = await api.GET('/v1/orgs/{orgId}/rate-agreements/{agreementId}', {
    params: { path },
  });
  const latest = read.data?.versions.find((v) => v.version === basedOn);
  if (!latest)
    return back(page, { error: read.data ? 'AGREEMENT_CHANGED' : errorCode(read.error) });
  const { data, error } = await api.POST(
    '/v1/orgs/{orgId}/rate-agreements/{agreementId}/versions',
    {
      params: { path },
      body: { basedOn, terms: nextVersionTerms(terms.value, latest.terms) },
    },
  );
  if (!data) return back(page, { error: errorCode(error) });
  back(page, { notice: 'versioned' });
}

/** A8: the business ends an agreement; orders placed stand. */
export async function endAgreement(form: FormData) {
  const step = parseStep(form);
  if (!step.ok || !step.value.agreementId) redirect(BOQS);
  const { orgId, agreementId } = step.value;
  const page = agreementHref(orgId, agreementId!);
  const api = await acting(orgId, page);
  const { data, error } = await api.POST('/v1/orgs/{orgId}/rate-agreements/{agreementId}/end', {
    params: { path: { orgId, agreementId: agreementId! } },
  });
  if (!data) return back(page, { error: errorCode(error) });
  back(page, { notice: 'agreementEnded' });
}

/** A6: a call-off drafted at the agreement's rates for one of the business's sites. */
export async function draftCallOff(form: FormData) {
  const step = parseStep(form);
  if (!step.ok || !step.value.agreementId) redirect(BOQS);
  const { orgId, agreementId } = step.value;
  const page = agreementHref(orgId, agreementId!);
  const lineNos = text(form, 'lineNos')
    .split(',')
    .map(Number)
    .filter((n) => Number.isInteger(n) && n >= 1);
  const parsed = parseCallOff(form, lineNos);
  if (!parsed.ok) return back(page, { error: parsed.error });
  const api = await acting(orgId, page);
  const { data, error } = await api.POST(
    '/v1/orgs/{orgId}/rate-agreements/{agreementId}/call-offs',
    { params: { path: { orgId, agreementId: agreementId! } }, body: parsed.value },
  );
  if (!data) return back(page, { error: errorCode(error) });
  back(page, { notice: 'drafted' });
}

/** A6, P11: approval asked for a draft as it would be placed. */
export async function askCallOffApproval(form: FormData) {
  const step = parseStep(form);
  if (!step.ok || !step.value.agreementId || !step.value.callOffId) redirect(BOQS);
  const { orgId, agreementId, callOffId } = step.value;
  const page = agreementHref(orgId, agreementId!);
  const api = await acting(orgId, page);
  const { data, error } = await api.POST(
    '/v1/orgs/{orgId}/rate-agreements/{agreementId}/call-offs/{callOffId}/approval',
    { params: { path: { orgId, agreementId: agreementId!, callOffId: callOffId! } }, body: {} },
  );
  if (!data) return back(page, { error: errorCode(error) });
  back(page, { notice: 'asked' });
}

/** A6: a draft placed as a checkout at the agreed rates; the payment page follows. */
export async function placeCallOff(form: FormData) {
  const step = parseStep(form);
  if (!step.ok || !step.value.agreementId || !step.value.callOffId) redirect(BOQS);
  const { orgId, agreementId, callOffId } = step.value;
  const page = agreementHref(orgId, agreementId!);
  const name = text(form, 'contactName');
  const phone = text(form, 'contactPhone');
  if (name.length < 2 || name.length > 100 || !/^[6-9]\d{9}$/.test(phone)) {
    return back(page, { error: 'GENERIC' });
  }
  const api = await acting(orgId, page);
  const { data, error } = await api.POST(
    '/v1/orgs/{orgId}/rate-agreements/{agreementId}/call-offs/{callOffId}/place',
    {
      params: {
        path: { orgId, agreementId: agreementId!, callOffId: callOffId! },
        header: { 'idempotency-key': text(form, 'attempt') || randomUUID() },
      },
      body: { contact: { name, phone } },
    },
  );
  if (!data) return back(page, { error: errorCode(error) });
  const orderPath = `/account/orders/${data.checkout.id}`;
  redirect(checkoutPath(data.payment, orderPath) ?? `${orderPath}?error=payment_unavailable`);
}

/** A6: a draft cancelled. */
export async function cancelCallOff(form: FormData) {
  const step = parseStep(form);
  if (!step.ok || !step.value.agreementId || !step.value.callOffId) redirect(BOQS);
  const { orgId, agreementId, callOffId } = step.value;
  const page = agreementHref(orgId, agreementId!);
  const api = await acting(orgId, page);
  const { data, error } = await api.POST(
    '/v1/orgs/{orgId}/rate-agreements/{agreementId}/call-offs/{callOffId}/cancel',
    { params: { path: { orgId, agreementId: agreementId!, callOffId: callOffId! } } },
  );
  if (!data) return back(page, { error: errorCode(error) });
  back(page, { notice: 'cancelled' });
}
