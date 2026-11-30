// What the photo route takes (docs/design/visual-search.md §4, Q5): kept apart from the provider so
// the HTTP app loads no image library to know them.

/** The photo's own media type is the request's body type. */
export const PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;

/** The browser sends at most 1,024 px as JPEG, a few hundred kilobytes; 5 MB leaves room. */
export const MAX_PHOTO_BYTES = 5 * 1024 * 1024;

/** Photo searches per client a minute, as other public writes. */
export const PHOTO_SEARCHES_PER_MINUTE = 30;

/**
 * The longest side a query photo may have, read from its header before anything is decoded. The
 * browser sends at most 1,024 px; this keeps a decode to about 4 megapixels (V1, §7).
 */
export const MAX_PHOTO_SIDE = 2_048;

/** Photos embedded at once in one process; more answer 503 PHOTO_SEARCH_BUSY at once. */
export const MAX_PHOTO_EMBEDS = 3;
