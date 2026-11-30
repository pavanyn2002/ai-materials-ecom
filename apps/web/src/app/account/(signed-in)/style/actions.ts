'use server';
// The account's style profile (docs/design/style-quiz.md §4, ST4, ST7): delete it (and this
// browser's quiz, so the shop stops using it), or move in a quiz sign-in could not.
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { errorCode } from '../../../../lib/account/messages';
import { coreApi, requireCustomer } from '../../../../lib/account/session';
import { forgetMyStyle } from '../../../../lib/site-data';
import { moveGuestStyleInto } from '../../../../lib/storefront/style-move';
import { STYLE_COOKIE, type StyleMove } from '../../../../lib/storefront/style';

const PAGE = '/account/style';

export async function deleteStyle() {
  const customer = await requireCustomer(PAGE);
  const { response, error } = await coreApi(customer.token).DELETE('/v1/me/style');
  if (response.status !== 204) redirect(`${PAGE}?error=${errorCode(error)}`);
  forgetMyStyle(customer.token);
  const jar = await cookies();
  if (jar.has(STYLE_COOKIE)) jar.delete({ name: STYLE_COOKIE, path: '/' });
  redirect(`${PAGE}?notice=style_deleted`);
}

/** What the account's page says after a move: moved, refused (kept on the device), or not now. */
const MOVED: Record<StyleMove, string> = {
  moved: '?notice=style_moved',
  dropped: '?error=style_dropped',
  kept: '?error=style_move',
  none: '',
};

/** ST4 and §7: the quiz taken before signing in, when the move at sign-in failed. */
export async function keepGuestStyle() {
  const customer = await requireCustomer(PAGE);
  redirect(`${PAGE}${MOVED[await moveGuestStyleInto(customer.token)]}`);
}
