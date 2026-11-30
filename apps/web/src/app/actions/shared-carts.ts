'use server';
// Shared carts (docs/design/shared-carts.md §3): sharing the account's cart as a link, shown this
// once; taking a shared cart into one's own cart, then to the cart (H3); and the sharer revoking a
// link. The token travels in request bodies only, never a URL core-api logs.
import { redirect } from 'next/navigation';
import { getLocale } from '../../i18n/server';
import { errorCode } from '../../lib/account/messages';
import { signInPath } from '../../lib/account/paths';
import { coreApi, requireCustomer, sessionToken } from '../../lib/account/session';
import { absolute } from '../../lib/content';
import { visitorPlace } from '../../lib/site-data';
import { withQuery } from '../../lib/storefront/paths';
import {
  lineSlugs,
  SHARE_ID,
  SHARE_TOKEN,
  shareErrorText,
  shareNote,
  sharedCartPath,
  takenCartPath,
  type ShareState,
} from '../../lib/storefront/shared-carts';

const SHARES = '/account/shared-carts';

/**
 * From the cart: snapshots the account's cart as a link with an optional note. The link is
 * answered once (only its hash is kept, H1), so it comes back as this form's state, never in a URL.
 */
export async function shareCart(_previous: ShareState, form: FormData): Promise<ShareState> {
  const locale = await getLocale();
  const failed = (code: string): ShareState => ({
    status: 'error',
    message: shareErrorText(code, locale),
  });
  const note = shareNote(form.get('note'));
  if (!note.ok) return failed('note');
  const token = await sessionToken();
  if (!token) return failed('sign_in');
  try {
    const { data, error, response } = await coreApi(token).POST('/v1/cart/shares', {
      body: { note: note.note },
    });
    if (response.status === 401) return failed('sign_in');
    if (!data) return failed(errorCode(error));
    return {
      status: 'shared',
      link: absolute(sharedCartPath(data.token)),
      expiresAt: data.share.expiresAt,
    };
  } catch {
    return failed('failed');
  }
}

/**
 * "Approve and pay" on a shared cart: its lines go into the visitor's own cart at their place
 * (H3), then to the cart, which names what was skipped. Signed out, to sign in and back.
 */
export async function takeSharedCart(form: FormData) {
  const token = String(form.get('token') ?? '');
  if (!SHARE_TOKEN.test(token)) redirect('/cart?cart=failed');
  const back = sharedCartPath(token);
  const session = await sessionToken();
  if (!session) redirect(signInPath(back));
  const { place } = await visitorPlace();
  const { data, response } = await coreApi(session).POST('/v1/shared-carts/take', {
    body: { token, city: place.city, ...(place.pincode ? { pincode: place.pincode } : {}) },
  });
  if (response.status === 401) redirect(signInPath(back));
  // Expired or revoked meanwhile: the page says the link is not available.
  if (response.status === 404) redirect(back);
  if (!data) redirect(withQuery(back, 'take', 'failed'));
  redirect(takenCartPath(data.skipped, lineSlugs(form.getAll('line'))));
}

/** The sharer's list: a link stops working at once (H1). */
export async function revokeCartShare(form: FormData) {
  const customer = await requireCustomer(SHARES);
  const id = String(form.get('shareId') ?? '');
  if (!SHARE_ID.test(id)) redirect(`${SHARES}?share=failed`);
  const { response } = await coreApi(customer.token).POST('/v1/cart/shares/{id}/revoke', {
    params: { path: { id } },
  });
  redirect(`${SHARES}?share=${response.ok ? 'revoked' : 'failed'}`);
}
