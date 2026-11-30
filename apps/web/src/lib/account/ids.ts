// The ids and photo lists the customer area's forms send, whichever product they belong to: an
// order, a quick job, an uploaded photo (editions.md §4.4). The products' own rules re-export them.
export const ORDER_ID = /^mto_[0-9A-HJKMNP-TV-Z]{26}$/;
export const JOB_ID = /^qjb_[0-9A-HJKMNP-TV-Z]{26}$/;
export const MEDIA_ID = /^med_[0-9A-HJKMNP-TV-Z]{26}$/;

/** Most photos a form takes (materials-orders.md §5). */
export const MAX_PHOTOS = 10;

/**
 * The media ids a form's photo picker submitted (`photoIds`; R1-52 APP-16: the photos themselves
 * went up through /api/uploads), each once; anything that is not a media id is dropped.
 */
export const formPhotoIds = (form: FormData): string[] => [
  ...new Set(
    form.getAll('photoIds').filter((v): v is string => typeof v === 'string' && MEDIA_ID.test(v)),
  ),
];
