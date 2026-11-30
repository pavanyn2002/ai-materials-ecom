// Web's route passes a visitor's photo to Search (docs/design/visual-search.md §4, V1): the bytes
// it read, under their own type, with the visitor's address so Search's limit counts the visitor,
// and the page's filters as Search takes them. Nothing is kept: the route zeroes the bytes afterwards.
// The answer is Search's result checked as the pages read it, or an error code. Server only.
import 'server-only';
import type { Fetch } from './catalogue';
import { photoServiceQuery } from './photo-search';
import { parseSearchResult, type SearchRequest, type SearchResult } from './search';

/** Search embeds the photo and searches; a provider call can take a few seconds. */
const PHOTO_TIMEOUT_MS = 15_000;

export interface Forwarded {
  status: number;
  body: SearchResult | { error: string };
}

const failure = (status: number, error: string): Forwarded => ({ status, body: { error } });

/** Search's refusals as web answers them; anything else is "unavailable". */
const REFUSALS: Record<number, Forwarded> = {
  404: failure(404, 'NOT_FOUND'),
  413: failure(413, 'PHOTO_TOO_LARGE'),
  415: failure(415, 'UNSUPPORTED_MEDIA_TYPE'),
  422: failure(422, 'PHOTO_UNREADABLE'),
  429: failure(429, 'RATE_LIMITED'),
};
const UNAVAILABLE = failure(503, 'PHOTO_SEARCH_UNAVAILABLE');

export async function forwardPhoto(
  searchUrl: string,
  photo: { bytes: Uint8Array<ArrayBuffer>; type: string },
  request: SearchRequest,
  options: { fetch?: Fetch; forwardedFor?: string | undefined } = {},
): Promise<Forwarded> {
  const url = new URL('/v1/search/products/by-photo', searchUrl);
  url.search = photoServiceQuery(request).toString();
  const send = options.fetch ?? fetch;
  let res: Response;
  try {
    res = await send(url.toString(), {
      method: 'POST',
      body: photo.bytes,
      cache: 'no-store',
      signal: AbortSignal.timeout(PHOTO_TIMEOUT_MS),
      headers: {
        'content-type': photo.type,
        ...(options.forwardedFor ? { 'x-forwarded-for': options.forwardedFor } : {}),
      },
    });
  } catch {
    return UNAVAILABLE;
  }
  if (!res.ok) return REFUSALS[res.status] ?? UNAVAILABLE;
  const parsed = parseSearchResult(await res.json().catch(() => null));
  return parsed.success ? { status: 200, body: parsed.data } : UNAVAILABLE;
}
