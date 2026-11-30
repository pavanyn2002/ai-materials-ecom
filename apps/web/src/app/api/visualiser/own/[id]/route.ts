// The customer's own room photo for the visualiser's canvas (docs/design/own-photo-visualiser.md
// R1, §6): web's server asks core-api for the room as the signed-in customer, which answers only
// its owner with a five-minute signed link to the photo's EXIF-free medium variant, and passes the
// bytes on from the site's own origin, never cached beyond the owner's browser. Anyone else, or no
// session, gets 404, as for a room that does not exist.
import { coreApi, sessionToken } from '../../../../../lib/account/session';
import { PRIVATE_RELAY, relayImage } from '../../../../../lib/storefront/visualiser';

const ROOM_ID = /^orm_[0-9A-HJKMNP-TV-Z]{26}$/;
const notFound = () =>
  new Response(null, { status: 404, headers: { 'cache-control': PRIVATE_RELAY } });

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!ROOM_ID.test(id)) return notFound();
  const token = await sessionToken();
  if (!token) return notFound();
  const room = await coreApi(token)
    .GET('/v1/me/rooms/{roomId}', { params: { path: { roomId: id } } })
    .catch(() => null);
  const source = room?.data?.photo.mediumUrl ?? null;
  if (!source) return notFound();
  return relayImage(source, fetch, PRIVATE_RELAY);
}
