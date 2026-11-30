'use server';
// Booking and following a quick job (public-site.md §3; quick-jobs.md §5). Each action checks the
// session, calls core-api as the customer, and comes back with a code the page turns into fixed
// words (W5). Booking and paying carry an Idempotency-Key minted with the form (W3).
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { careJobs } from '../../i18n/messages/care-jobs';
import { getT } from '../../i18n/server';
import { checkoutPath } from '../../lib/account/checkout';
import { chosenAddressId, parseNewAddress } from '../../lib/account/forms';
import {
  bookingPath,
  CANCEL_REASON,
  CITY_NAME,
  PACKAGE_SLUG,
  QUANTITY,
  ISSUE_TEXT,
  JOB_ID,
  NOTES,
} from '../../lib/account/jobs';
import { errorCode, type NoticeCode } from '../../lib/account/messages';
import { coreApi, identity, requireCustomer } from '../../lib/account/session';

const PKQ = z.string().regex(/^pkq_[0-9A-HJKMNP-TV-Z]{26}$/);
const ADR = z.string().regex(/^adr_[0-9A-HJKMNP-TV-Z]{26}$/);
const Attempt = z.uuid();

const text = (form: FormData, name: string) => String(form.get(name) ?? '');
const jobPath = (id: string) => `/account/jobs/${id}`;
const back = (id: string, params: { notice?: NoticeCode; error?: string }): never =>
  redirect(`${jobPath(id)}?${new URLSearchParams(params).toString()}`);

/** Step 1: freeze the package's price for this quantity (packages.md §5). */
export async function holdPrice(form: FormData) {
  const slug = text(form, 'slug');
  const city = text(form, 'city');
  const quantity = text(form, 'quantity');
  if (!PACKAGE_SLUG.test(slug) || !CITY_NAME.test(city)) redirect('/quick-jobs');
  const step = { package: slug, city, ...(QUANTITY.test(quantity) ? { quantity } : {}) };
  const customer = await requireCustomer(bookingPath(step));
  const attempt = Attempt.safeParse(form.get('attempt'));
  if (!attempt.success) redirect(bookingPath({ ...step, error: 'form' }));
  if (!QUANTITY.test(quantity)) redirect(bookingPath({ ...step, error: 'QUANTITY_INVALID' }));
  const { data, error } = await coreApi(customer.token).POST('/v1/packages/{slug}/quotes', {
    params: { path: { slug } },
    headers: { 'idempotency-key': attempt.data },
    body: { city, quantity },
  });
  if (!data) redirect(bookingPath({ ...step, error: errorCode(error) }));
  redirect(bookingPath({ quote: data.id }));
}

/** Step 2: the site, one of the customer's addresses or a new one saved first. */
export async function chooseSite(form: FormData) {
  const quote = PKQ.safeParse(form.get('quote'));
  if (!quote.success) redirect('/account/jobs/new');
  const customer = await requireCustomer(bookingPath({ quote: quote.data }));
  let addressId = chosenAddressId(form);
  if (!addressId) {
    const address = parseNewAddress(form);
    if (!address.ok) redirect(bookingPath({ quote: quote.data, error: address.error }));
    const t = await getT(careJobs);
    const saved = await identity(customer.token).POST('/v1/me/addresses', {
      body: { label: t('siteLabel'), ...address.value },
    });
    if (!saved.data) redirect(bookingPath({ quote: quote.data, error: errorCode(saved.error) }));
    addressId = saved.data.id;
  }
  redirect(bookingPath({ quote: quote.data, address: addressId }));
}

/** Step 3: book the time and pay on the aggregator's page (D19: paid in full at booking). */
export async function bookJob(form: FormData) {
  const quote = PKQ.safeParse(form.get('quote'));
  const address = ADR.safeParse(form.get('address'));
  if (!quote.success || !address.success) redirect('/account/jobs/new');
  const here = { quote: quote.data, address: address.data };
  const customer = await requireCustomer(bookingPath(here));
  const startsAt = z.iso.datetime({ offset: true }).safeParse(form.get('startsAt'));
  if (!startsAt.success) redirect(bookingPath({ ...here, error: 'slot' }));
  const attempt = Attempt.safeParse(form.get('attempt'));
  const notes = NOTES.safeParse(text(form, 'notes'));
  if (!attempt.success || !notes.success) redirect(bookingPath({ ...here, error: 'form' }));
  const { data, error } = await coreApi(customer.token).POST('/v1/quick-jobs', {
    headers: { 'idempotency-key': attempt.data },
    body: {
      packageQuoteId: quote.data,
      addressId: address.data,
      startsAt: new Date(startsAt.data).toISOString(),
      ...(notes.data ? { notes: notes.data } : {}),
    },
  });
  if (!data) redirect(bookingPath({ ...here, error: errorCode(error) }));
  const target = checkoutPath(data.checkout, jobPath(data.job.id));
  if (target) redirect(target);
  // shortcut: the aggregator's own checkout opens after procurement (public-site.md Q7).
  back(data.job.id, { error: 'payment_unavailable' });
}

/** The job from the form, and the signed-in customer acting on it. */
async function job(form: FormData) {
  const id = String(form.get('jobId') ?? '');
  if (!JOB_ID.test(id)) redirect('/account/jobs');
  const customer = await requireCustomer(jobPath(id));
  return { id, api: coreApi(customer.token) };
}

export async function payJob(form: FormData) {
  const { id, api } = await job(form);
  const { data, error } = await api.POST('/v1/quick-jobs/{id}/pay', { params: { path: { id } } });
  if (!data) back(id, { error: errorCode(error) });
  const target = checkoutPath(data!.checkout, jobPath(id));
  if (target) redirect(target);
  back(id, { error: 'payment_unavailable' });
}

export async function cancelJob(form: FormData) {
  const { id, api } = await job(form);
  const reason = CANCEL_REASON.safeParse(form.get('reason'));
  if (!reason.success) back(id, { error: 'reason' });
  const { data, error } = await api.POST('/v1/quick-jobs/{id}/cancel', {
    params: { path: { id } },
    body: { reason: reason.data! },
  });
  if (!data) back(id, { error: errorCode(error) });
  back(id, { notice: 'job_cancelled' });
}

export async function approveJob(form: FormData) {
  const { id, api } = await job(form);
  const { data, error } = await api.POST('/v1/quick-jobs/{id}/approve', {
    params: { path: { id } },
  });
  if (!data) back(id, { error: errorCode(error) });
  back(id, { notice: 'job_approved' });
}

export async function raiseJobIssue(form: FormData) {
  const { id, api } = await job(form);
  const issue = ISSUE_TEXT.safeParse(form.get('issue'));
  if (!issue.success) back(id, { error: 'issue_short' });
  const { data, error } = await api.POST('/v1/quick-jobs/{id}/issue', {
    params: { path: { id } },
    body: { issue: issue.data! },
  });
  if (!data) back(id, { error: errorCode(error) });
  back(id, { notice: 'job_issue' });
}

/** An installation's time, once its goods are delivered (installation.md §3). */
export async function scheduleInstallation(form: FormData) {
  const { id, api } = await job(form);
  const startsAt = z.iso.datetime({ offset: true }).safeParse(form.get('startsAt'));
  if (!startsAt.success) back(id, { error: 'slot' });
  const notes = NOTES.safeParse(text(form, 'notes'));
  if (!notes.success) back(id, { error: 'form' });
  const { data, error } = await api.POST('/v1/quick-jobs/{id}/schedule', {
    params: { path: { id } },
    body: {
      startsAt: new Date(startsAt.data!).toISOString(),
      ...(notes.data ? { notes: notes.data } : {}),
    },
  });
  if (!data) back(id, { error: errorCode(error) });
  back(id, { notice: 'job_scheduled' });
}
