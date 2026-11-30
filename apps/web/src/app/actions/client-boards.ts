'use server';
// Client boards' links (docs/design/client-boards.md §4): the designer shares a board to their
// client's phone or email, the link shown this once (C3); the client answers each thing (C4). The
// token travels in request bodies only, never a URL core-api logs.
import { redirect } from 'next/navigation';
import { errorCode } from '../../lib/account/messages';
import { signInPath } from '../../lib/account/paths';
import { coreApi, sessionToken } from '../../lib/account/session';
import { absolute } from '../../lib/content';
import { BOARD_ID, ITEM_ID } from '../../lib/storefront/boards';
import {
  CLIENT_BOARD_TOKEN,
  clientBoardPath,
  MAX_COMMENT,
  shareBoardError,
  wordsOf,
  type ShareBoardState,
} from '../../lib/storefront/client-boards';
import { visitorPlace } from '../../lib/site-data';
import { withQuery } from '../../lib/storefront/paths';
import { getLocale } from '../../i18n/server';

/**
 * From the designer's board: a link to the client's phone or email, priced for the visitor's
 * place (§9 Q5). The link is answered once, so it comes back as this form's state, never in a URL.
 */
export async function shareBoard(
  _previous: ShareBoardState,
  form: FormData,
): Promise<ShareBoardState> {
  const boardId = String(form.get('boardId') ?? '');
  const contact = String(form.get('contact') ?? '').trim();
  const locale = await getLocale();
  const refused = (code: string): ShareBoardState => ({
    status: 'error',
    message: shareBoardError(code, locale),
  });
  if (!BOARD_ID.test(boardId)) return refused('failed');
  if (contact.length < 3 || contact.length > 254) return refused('contact');
  const token = await sessionToken();
  if (!token) return refused('sign_in');
  try {
    const { place } = await visitorPlace();
    const { data, error, response } = await coreApi(token).POST('/v1/me/boards/{boardId}/share', {
      params: { path: { boardId } },
      body: { contact, city: place.city, ...(place.pincode ? { pincode: place.pincode } : {}) },
    });
    if (response.status === 401) return refused('sign_in');
    if (!data) return refused(errorCode(error));
    return {
      status: 'shared',
      link: absolute(clientBoardPath(data.token)),
      expiresAt: data.link.expiresAt,
      hint: data.link.contactHint,
    };
  } catch {
    return refused('failed');
  }
}

/** The client's answer on one thing (C4), then back to it on the page; signed out, to sign in. */
export async function decideClientBoard(form: FormData) {
  const token = String(form.get('token') ?? '');
  if (!CLIENT_BOARD_TOKEN.test(token)) redirect('/');
  const back = clientBoardPath(token);
  const itemId = String(form.get('itemId') ?? '');
  const decision = form.get('decision');
  if (!ITEM_ID.test(itemId) || (decision !== 'approved' && decision !== 'rejected')) {
    redirect(withQuery(back, 'decided', 'failed'));
  }
  const at = `item-${itemId}`;
  // The item in the query too: a redirect differing from the last one only in its fragment is a
  // scroll, not a navigation, and the page would keep showing the answer before this one.
  const here = withQuery(back, 'item', itemId);
  const comment = wordsOf(form.get('comment'), MAX_COMMENT);
  if (!comment.ok) redirect(withQuery(here, 'decided', 'comment', at));
  const session = await sessionToken();
  if (!session) redirect(signInPath(back));
  const { error, response } = await coreApi(session).POST('/v1/client-boards/decide', {
    body: { token, decisions: [{ itemId, decision, comment: comment.value }] },
  });
  if (response.status === 401) redirect(signInPath(back));
  // Expired or stopped meanwhile: the page says the link is not available.
  if (response.status === 404) redirect(back);
  const code = response.ok ? 'saved' : errorCode(error);
  redirect(withQuery(here, 'decided', code === 'GENERIC' ? 'failed' : code, at));
}
