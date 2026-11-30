// The signed-out style quiz's move into the account (docs/design/style-quiz.md ST4; shared, E-D6):
// at sign-in, and from the style page when sign-in could not. A server action only, as it changes
// a cookie.
import 'server-only';
import { cookies } from 'next/headers';
import { coreApi } from '../account/session';
import { forgetMyStyle } from '../site-data';
import { decodeGuestStyle, moveGuestStyle, STYLE_COOKIE, type StyleMove } from './style';

/**
 * ST4: the signed-out quiz moved once, by its reference. The cookie goes once it moved (or when it
 * holds no quiz); a quiz core-api refused stays on this device, never lost (`dropped`).
 */
export async function moveGuestStyleInto(token: string): Promise<StyleMove> {
  const jar = await cookies();
  const result = await moveGuestStyle(
    decodeGuestStyle(jar.get(STYLE_COOKIE)?.value),
    async (body) => (await coreApi(token).PUT('/v1/me/style/quiz', { body })).response,
  );
  if (result === 'moved') forgetMyStyle(token);
  if ((result === 'moved' || result === 'none') && jar.has(STYLE_COOKIE)) {
    jar.delete({ name: STYLE_COOKIE, path: '/' });
  }
  return result;
}
