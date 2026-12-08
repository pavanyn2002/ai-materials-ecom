// Where Seller Hub may send a seller back to after signing in or acting: its own pages only, so a
// crafted link can never bounce a seller to another site.

// One leading slash, a path of plain segments, and at most a short query of ids, dates and codes
// (a page's own filters, such as a payout month). No colon, backslash, `@` or `#` anywhere, so
// neither part can name another site or carry text into a page.
const INSIDE = /^\/(?!\/)[A-Za-z0-9/_-]*(\?[A-Za-z0-9=&_.%+-]{0,300})?$/;

/** A path inside Seller Hub (with its short query), or the overview. */
export function safeNext(next: string | null | undefined): string {
  if (!next || next.includes('//') || next.startsWith('/sign-in')) return '/';
  return INSIDE.test(next) ? next : '/';
}

/** `path?key=value…`, dropping empty values. */
export function withQuery(path: string, params: Record<string, string | undefined>): string {
  const query = new URLSearchParams(
    Object.entries(params).filter((entry): entry is [string, string] => Boolean(entry[1])),
  ).toString();
  return query ? `${path}?${query}` : path;
}

const ID = '[0-9A-HJKMNP-TV-Z]{26}';
export const ORG_ID = new RegExp(`^org_${ID}$`);
export const OFFER_ID = new RegExp(`^cpi_${ID}$`);
export const LOCATION_ID = new RegExp(`^slo_${ID}$`);
export const CATEGORY_ID = new RegExp(`^cat_${ID}$`);
export const VARIANT_ID = new RegExp(`^var_${ID}$`);
export const PROPOSAL_ID = new RegExp(`^cpr_${ID}$`);
export const MEDIA_ID = new RegExp(`^med_${ID}$`);
export const RFQ_ID = new RegExp(`^rfq_${ID}$`);
export const PROMOTION_ID = new RegExp(`^prm_${ID}$`);
export const CAMPAIGN_ID = new RegExp(`^adc_${ID}$`);
