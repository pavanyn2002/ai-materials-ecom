// Trade applications started on WhatsApp (docs/design/whatsapp-onboarding.md §6.3): the one-time
// link's token, and the draft the signed-in customer claimed, read to fill the trade application.
import 'server-only';
import { coreApi } from './session';

/** The link's token: 32 random bytes, base64url (W3). */
export const DRAFT_TOKEN = /^[A-Za-z0-9_-]{43}$/;
export const DRAFT_ID = /^obd_[0-9A-HJKMNP-TV-Z]{26}$/;

/** The caller's claimed trade draft, or null (none, someone else's, or another kind). */
export async function whatsappDraftOf(token: string, id: string | undefined) {
  if (!id || !DRAFT_ID.test(id)) return null;
  const { data } = await coreApi(token).GET('/v1/me/onboarding-drafts/{id}', {
    params: { path: { id } },
  });
  return data && data.kind === 'trade_buyer' ? data : null;
}

export type WhatsappDraft = NonNullable<Awaited<ReturnType<typeof whatsappDraftOf>>>;
