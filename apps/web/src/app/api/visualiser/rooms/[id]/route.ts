// A room scene's photo for the visualiser's canvas (docs/design/room-visualiser.md §6), passed on
// from Media at the URL Catalogue gives for the active scene: from the site's own origin, so the
// page's CSP and the canvas take it whatever origin Media serves from. Any other id is 404.
import { env } from '../../../../../lib/config';
import {
  photoSource,
  relayImage,
  SCENE_ID,
  visualiserScenes,
} from '../../../../../lib/storefront/visualiser';

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!SCENE_ID.test(id)) return new Response(null, { status: 404 });
  return relayImage(photoSource(await visualiserScenes(env().CORE_API_URL), id));
}
