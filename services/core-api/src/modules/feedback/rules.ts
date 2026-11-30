// Two-way feedback rules (docs/design/two-way-feedback.md): what can be rated, the tag pills a
// vendor rates a customer with, and the summaries Ops read. Pure, so tested without a database.

export const SUBJECT_KINDS = ['project', 'quick_job'] as const;
export type SubjectKind = (typeof SUBJECT_KINDS)[number];
/** The id prefix of each kind's subject. */
export const SUBJECT_PREFIX: Record<SubjectKind, 'prj' | 'qjb'> = {
  project: 'prj',
  quick_job: 'qjb',
};

export const SIDES = ['customer', 'vendor'] as const;
export type Side = (typeof SIDES)[number];

/** The pills, in the order the prompt shows them (§4). */
export const CUSTOMER_TAGS = [
  'site_ready',
  'site_access_issues',
  'prompt_approvals',
  'slow_approvals',
  'clear_brief',
  'scope_changes',
  'respectful',
  'hard_to_reach',
] as const;
export type CustomerTag = (typeof CUSTOMER_TAGS)[number];

export const MAX_COMMENT = 500;
/** F6: a vendor that rated a customer this low or lower ranks after the others for them. */
export const LOW_RATING = 2;
/** Ops' lists: a customer's latest ratings, and the feedback page. */
export const CUSTOMER_HISTORY = 50;
export const FEEDBACK_LIMIT = 100;

/** The tags as given, distinct and in the prompt's order. */
export function tidyTags(tags: readonly CustomerTag[]): CustomerTag[] {
  const given = new Set(tags);
  return CUSTOMER_TAGS.filter((t) => given.has(t));
}

/** An empty or blank comment is none. */
export const tidyComment = (comment: string | undefined): string | null =>
  comment?.trim() ? comment.trim() : null;

export interface CustomerSummary {
  count: number;
  /** One decimal, or null without ratings. */
  average: number | null;
  /** How often each tag was given, every tag listed. */
  tags: Record<CustomerTag, number>;
  /** F6: the vendors that rated the customer `lowRating` or lower, which matching orders last. */
  lowRatedVendors: number;
  /** F6's low rating the count used (`feedback.ratings.low_rating` in force), for Ops' copy. */
  lowRating: number;
}

/** A customer's ratings from vendors, summed for Ops (§3 Support). */
export function summarise(
  rows: readonly { rating: number; tags: readonly string[]; vendorOrgId: string }[],
  /** F6's low rating in force (a setting). */
  lowRating = LOW_RATING,
): CustomerSummary {
  const tags = Object.fromEntries(CUSTOMER_TAGS.map((t) => [t, 0])) as Record<CustomerTag, number>;
  for (const row of rows)
    for (const t of row.tags) if (t in tags) tags[t as CustomerTag] = tags[t as CustomerTag] + 1;
  const sum = rows.reduce((a, r) => a + r.rating, 0);
  return {
    count: rows.length,
    average: rows.length ? Math.round((sum / rows.length) * 10) / 10 : null,
    tags,
    lowRatedVendors: new Set(rows.filter((r) => r.rating <= lowRating).map((r) => r.vendorOrgId))
      .size,
    lowRating,
  };
}

/** Average to two decimals, or null without ratings. */
export const averageOf = (ratings: readonly number[]): number | null =>
  ratings.length
    ? Math.round((ratings.reduce((a, b) => a + b, 0) / ratings.length) * 100) / 100
    : null;
