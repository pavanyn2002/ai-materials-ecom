// Search by photo in the shop (docs/design/visual-search.md §4): the browser scales the visitor's
// photo to at most 1,024 px and sends it as a JPEG to web's own route, with the page's filters in
// the shop's own form (`price=500-2000`, `f.finish=matt`, `brand=…`), the same parsing as the
// search page's links. The photo is held only in the page's memory and in the one request; the
// answer is Search's result, or an error the page says in words. Browser-safe.
import { translator, type Locale } from '../../i18n/catalogue';
import { libShopPhotoSearch } from '../../i18n/messages/lib-shop-photo-search';
import { param, type Search } from '../site';
import {
  parseSearchResult,
  queryParams,
  searchRequest,
  type SearchRequest,
  type SearchResult,
} from './search';
import { isSlug } from './values';

/** What Search reads (visual-search.md §4); HEIC is turned into JPEG by the browser first. */
export const PHOTO_SEARCH_TYPES: readonly string[] = ['image/jpeg', 'image/png', 'image/webp'];
/** As Search takes it; the browser's JPEG of 1,024 px is a few hundred kilobytes. */
export const MAX_PHOTO_SEARCH_BYTES = 5 * 1024 * 1024;
/** The longer side the browser scales a photo to before sending it. */
export const PHOTO_MAX_SIDE = 1_024;
export const PHOTO_JPEG_QUALITY = 0.9;
/** The most alike shown at once: Search's largest page. */
export const PHOTO_RESULTS = 48;

/** Why a photo search has no results to show. */
export type PhotoError = 'unreadable' | 'too_large' | 'busy' | 'unavailable' | 'failed';

export type PhotoAnswer = { ok: true; result: SearchResult } | { ok: false; error: PhotoError };

/** A photo's size scaled to fit `max` on its longer side, never enlarged, at least 1 px. */
export function fitWithin(width: number, height: number, max: number = PHOTO_MAX_SIDE) {
  const scale = Math.min(1, max / Math.max(width, height, 1));
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

/** A query string or a form's entries as the shop's pages read them: repeats become lists. */
export function searchOf(entries: Iterable<readonly [string, unknown]>): Search {
  const search: Search = {};
  for (const [name, value] of entries) {
    if (typeof value !== 'string') continue;
    const held = search[name];
    search[name] = held === undefined ? value : [...(Array.isArray(held) ? held : [held]), value];
  }
  return search;
}

/** The request a photo search makes: the shop's filters and a category, never words. */
export function photoRequest(search: Search): SearchRequest {
  const category = param(search, 'category');
  return { ...searchRequest(search, isSlug(category) ? category : null), q: '', page: 1 };
}

/** The filters as web's route takes them, in the shop's form, with the category. */
export function photoQuery(request: SearchRequest): URLSearchParams {
  const query = queryParams({ ...request, q: '', page: 1 });
  if (request.category) query.set('category', request.category);
  return query;
}

/** The filters as Search takes them: paise, the category, the page size. */
export const photoServiceQuery = (request: SearchRequest): URLSearchParams =>
  queryParams({ ...request, q: '', page: 1 }, { forService: true, size: PHOTO_RESULTS });

/** The page's words for what web's route answered. */
export function photoErrorOf(status: number): PhotoError {
  if (status === 413) return 'too_large';
  if (status === 415 || status === 422) return 'unreadable';
  if (status === 429) return 'busy';
  return 'unavailable';
}

/** Sends the photo to web's route; never throws. */
export async function sendPhoto(
  photo: Blob,
  request: SearchRequest,
  send: typeof fetch = fetch,
): Promise<PhotoAnswer> {
  if (!PHOTO_SEARCH_TYPES.includes(photo.type)) return { ok: false, error: 'unreadable' };
  if (photo.size < 1 || photo.size > MAX_PHOTO_SEARCH_BYTES) {
    return { ok: false, error: 'too_large' };
  }
  const res = await send(`/api/search/photo?${photoQuery(request).toString()}`, {
    method: 'POST',
    headers: { 'content-type': photo.type },
    body: photo,
  }).catch(() => undefined);
  if (!res) return { ok: false, error: 'failed' };
  if (!res.ok) return { ok: false, error: photoErrorOf(res.status) };
  const parsed = parseSearchResult(await res.json().catch(() => null));
  return parsed.success ? { ok: true, result: parsed.data } : { ok: false, error: 'unavailable' };
}

export const photoNotice = (error: PhotoError, locale: Locale) =>
  translator(locale, libShopPhotoSearch)(error);

/** "12 products like your photo", for the status line. */
export function photoResultText(
  result: Pick<SearchResult, 'total' | 'hits'>,
  locale: Locale,
): string {
  const t = translator(locale, libShopPhotoSearch);
  if (result.total === 0) return t('nothing');
  const shown = result.hits.length;
  return shown < result.total
    ? t('mostLike', { n: shown, total: result.total })
    : t('allLike', { n: shown });
}
