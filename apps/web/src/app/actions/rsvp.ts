'use server';
// An event's RSVP (docs/design/trade-events.md §3, E1, E2): the event is read again from the CMS,
// so a closed or unknown event takes nothing; the RSVP goes to the CRM's public lead route as the
// site's lead form does, with the event as its latest campaign. Nothing is kept in `web` (§5).
import { ATTRIBUTION_COOKIE } from '@platform/attribution';
import { createCoreApiClient } from '@platform/contracts/clients/core-api';
import { CONTENT_SLUG } from '@platform/contracts/content';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { env } from '../../lib/config';
import { cms } from '../../lib/content';
import { forwardedFor } from '../../lib/forwarded';
import { leadOutcome } from '../../lib/leads';
import {
  EVENTS_COLLECTION,
  parseRsvp,
  rsvpReturn,
  TRADE_SECTION,
  type RsvpStatus,
  type TradeEvent,
} from '../../lib/trade-events';

/** The outcome, or null when no such event is published (the visitor goes back to `/trade`). */
async function send(form: FormData, slug: string): Promise<RsvpStatus | null> {
  let event: TradeEvent | null;
  try {
    event = await cms().bySlug<TradeEvent>(EVENTS_COLLECTION, slug);
  } catch {
    return 'failed';
  }
  if (!event) return null;
  const parsed = parseRsvp(
    form,
    event,
    (await cookies()).get(ATTRIBUTION_COOKIE)?.value,
    new Date(),
  );
  if (parsed.kind === 'bot') return 'sent';
  if (parsed.kind !== 'lead') return parsed.kind;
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

export async function sendRsvp(form: FormData) {
  const slug = String(form.get('event') ?? '');
  const status = CONTENT_SLUG.test(slug) && slug.length <= 120 ? await send(form, slug) : null;
  redirect(status ? rsvpReturn(slug, status) : TRADE_SECTION);
}
