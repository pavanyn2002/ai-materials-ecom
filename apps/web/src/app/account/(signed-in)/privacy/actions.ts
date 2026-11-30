'use server';
// Marketing messages on or off (docs/design/compliance.md K5): recorded by Identity with the
// privacy notice's version; Comms follows it on every channel. Download my data and erase my
// account (data-rights.md §3): confirmed with a code first.
import { redirect } from 'next/navigation';
import { confirmPath, isConfirmKind, isRequestKind } from '../../../../lib/account/data-rights';
import { errorCode } from '../../../../lib/account/messages';
import { coreApi, identity, requireCustomer } from '../../../../lib/account/session';
import { forgetMyStyle } from '../../../../lib/site-data';

const PAGE = '/account/privacy';

export async function setMarketing(form: FormData) {
  const granted = form.get('granted') === 'yes';
  const customer = await requireCustomer(PAGE);
  const { response, error } = await identity(customer.token).POST('/v1/me/consents', {
    body: { purpose: 'marketing', granted },
  });
  if (response.status !== 204) redirect(`${PAGE}?error=${errorCode(error)}`);
  redirect(`${PAGE}?notice=${granted ? 'marketing_on' : 'marketing_off'}`);
}

/** Counting what the customer searches and views in the shop (storefront.md SF9, §9 Q8). */
export async function setAnalytics(form: FormData) {
  const granted = form.get('granted') === 'yes';
  const customer = await requireCustomer(PAGE);
  const { response, error } = await identity(customer.token).POST('/v1/me/consents', {
    body: { purpose: 'analytics', granted },
  });
  if (response.status !== 204) redirect(`${PAGE}?error=${errorCode(error)}`);
  redirect(`${PAGE}?notice=${granted ? 'analytics_on' : 'analytics_off'}`);
}

/** Boards and delivered orders shaping the style profile (style-quiz.md ST3, §9 Q1). */
export async function setPersonalisation(form: FormData) {
  const granted = form.get('granted') === 'yes';
  const customer = await requireCustomer(PAGE);
  const { response, error } = await identity(customer.token).POST('/v1/me/consents', {
    body: { purpose: 'personalisation', granted },
  });
  if (response.status !== 204) redirect(`${PAGE}?error=${errorCode(error)}`);
  // Boards and orders now count, or stop counting, in the profile the shop orders by.
  forgetMyStyle(customer.token);
  redirect(`${PAGE}?notice=${granted ? 'personalisation_on' : 'personalisation_off'}`);
}

const REQUEST_ID = /^dsr_[0-9A-HJKMNP-TV-Z]{26}$/;
const CHALLENGE_ID = /^[a-z]+_[0-9A-HJKMNP-TV-Z]{26}$/;

/** Download or erase (data-rights.md I1): Identity sends a code to the primary contact first. */
export async function startDataRequest(form: FormData) {
  const kind = form.get('kind');
  if (!isRequestKind(kind)) redirect(`${PAGE}?error=form`);
  const customer = await requireCustomer(PAGE);
  const { data, error } = await identity(customer.token).POST('/v1/me/step-up');
  if (!data) redirect(`${PAGE}?error=${errorCode(error)}`);
  redirect(confirmPath(kind, data.challengeId, data.sentTo));
}

/**
 * The code confirmed, then the request opened (an erasure needs its box ticked too), or a ready
 * download handed over: only after a fresh code (I3).
 */
export async function confirmDataRequest(form: FormData) {
  const kind = form.get('kind');
  const challengeId = String(form.get('challenge') ?? '');
  const code = String(form.get('code') ?? '').trim();
  const sentTo = String(form.get('to') ?? '');
  const requestId = String(form.get('request') ?? '');
  if (!isConfirmKind(kind) || !CHALLENGE_ID.test(challengeId)) redirect(`${PAGE}?error=form`);
  if (kind === 'download' && !REQUEST_ID.test(requestId)) redirect(`${PAGE}?error=form`);
  const back = (error: string) =>
    `${confirmPath(kind, challengeId, sentTo, requestId || undefined)}&error=${error}`;
  if (!/^\d{6}$/.test(code)) redirect(back('code'));
  if (kind === 'erasure' && form.get('understood') !== 'yes') redirect(back('erase_confirm'));
  const customer = await requireCustomer(PAGE);
  const verified = await identity(customer.token).POST('/v1/me/step-up/verify', {
    body: { challengeId, code },
  });
  if (!verified.data) redirect(back(errorCode(verified.error)));
  if (kind === 'download') redirect(await downloadLink(customer.token, requestId));
  const opened = await coreApi(customer.token).POST('/v1/me/data-requests', { body: { kind } });
  if (!opened.data) redirect(`${PAGE}?error=${errorCode(opened.error)}`);
  redirect(`${PAGE}?notice=${kind === 'export' ? 'export_requested' : 'erasure_scheduled'}`);
}

/** A ready download's link (it lasts minutes), or the privacy page with why it was refused. */
async function downloadLink(token: string, id: string): Promise<string> {
  const { data, error } = await coreApi(token).POST('/v1/me/data-requests/{id}/download', {
    params: { path: { id } },
  });
  return data ? data.url : `${PAGE}?error=${errorCode(error)}`;
}

/**
 * A ready download, asked for when the button is pressed: straight away within ten minutes of a
 * code, otherwise after a new one (I3).
 */
export async function downloadExport(form: FormData) {
  const id = String(form.get('id') ?? '');
  if (!REQUEST_ID.test(id)) redirect(`${PAGE}?error=form`);
  const customer = await requireCustomer(PAGE);
  const { data, error } = await coreApi(customer.token).POST('/v1/me/data-requests/{id}/download', {
    params: { path: { id } },
  });
  if (data) redirect(data.url);
  if (errorCode(error) !== 'STEP_UP_REQUIRED') redirect(`${PAGE}?error=${errorCode(error)}`);
  const sent = await identity(customer.token).POST('/v1/me/step-up');
  if (!sent.data) redirect(`${PAGE}?error=${errorCode(sent.error)}`);
  redirect(confirmPath('download', sent.data.challengeId, sent.data.sentTo, id));
}

/** Changing one's mind during the cooling-off (data-rights.md Q1). */
export async function cancelErasure(form: FormData) {
  const id = String(form.get('id') ?? '');
  if (!REQUEST_ID.test(id)) redirect(`${PAGE}?error=form`);
  const customer = await requireCustomer(PAGE);
  const { data, error } = await coreApi(customer.token).POST('/v1/me/data-requests/{id}/cancel', {
    params: { path: { id } },
  });
  if (!data) redirect(`${PAGE}?error=${errorCode(error)}`);
  redirect(`${PAGE}?notice=erasure_cancelled`);
}
