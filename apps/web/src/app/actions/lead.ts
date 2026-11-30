'use server';
// The lead form's action (public-site.md §3, W1): checked, then sent to the CRM's public route
// with the visitor's campaign touches; the visitor comes back to the same page, at the form, with
// a code the page turns into fixed words, at the page in the language it was read in.
import { ATTRIBUTION_COOKIE } from '@platform/attribution';
import { createCoreApiClient } from '@platform/contracts/clients/core-api';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { localeHref } from '../../i18n/routing';
import { getLocale } from '../../i18n/server';
import { env } from '../../lib/config';
import { forwardedFor } from '../../lib/forwarded';
import { leadOutcome, leadReturn, parseLead, type LeadStatus } from '../../lib/leads';

async function send(form: FormData): Promise<LeadStatus> {
  const parsed = parseLead(form, (await cookies()).get(ATTRIBUTION_COOKIE)?.value);
  if (parsed.kind === 'bot') return 'sent';
  if (parsed.kind === 'invalid') return 'invalid';
  try {
    const { response } = await createCoreApiClient({
      baseUrl: env().CORE_API_URL,
      getForwardedFor: forwardedFor,
    }).POST('/v1/leads', { body: parsed.body });
    return leadOutcome(response.status);
  } catch {
    return 'failed';
  }
}

export async function sendLead(form: FormData) {
  const [status, locale] = await Promise.all([send(form), getLocale()]);
  redirect(localeHref(locale, leadReturn(String(form.get('returnTo') ?? '/'), status)));
}
