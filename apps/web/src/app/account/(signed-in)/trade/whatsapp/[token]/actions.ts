'use server';
// The hand-over from WhatsApp (docs/design/whatsapp-onboarding.md §6.3): the signed-in customer
// claims the draft the link names (W3), then the trade application opens filled from it.
import { redirect } from 'next/navigation';
import { errorCode } from '../../../../../../lib/account/messages';
import { coreApi, requireCustomer } from '../../../../../../lib/account/session';
import { DRAFT_TOKEN } from '../../../../../../lib/account/whatsapp';

export async function claimTradeDraft(form: FormData) {
  const token = String(form.get('token') ?? '');
  if (!DRAFT_TOKEN.test(token)) redirect('/account/trade');
  const page = `/account/trade/whatsapp/${token}`;
  const customer = await requireCustomer(page);
  const claimed = await coreApi(customer.token).POST('/v1/me/onboarding-drafts/claim', {
    body: { token },
  });
  if (!claimed.data) redirect(`${page}?error=${encodeURIComponent(errorCode(claimed.error))}`);
  if (claimed.data.kind !== 'trade_buyer') redirect(`${page}?error=draft_kind`);
  redirect(`/account/trade?draft=${claimed.data.id}#application`);
}
