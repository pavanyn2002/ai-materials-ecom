// Two-way feedback as Ops read it (docs/design/two-way-feedback.md §3, §4): vendors' ratings of
// customers (for Ops and matching only, never shown to the customer or publicly) and both sides'
// ratings of the platform. Pure: unit-tested.
import type { Tone } from '@brand/ui';
import type { CoreApiPaths } from '@platform/contracts/clients/core-api';

type Json<P extends keyof CoreApiPaths> = CoreApiPaths[P] extends {
  get: { responses: { 200: { content: { 'application/json': infer T } } } };
}
  ? T
  : never;

export type CustomerFeedback = Json<'/admin/customers/{userId}/feedback'>;
export type CustomerSummary = CustomerFeedback['summary'];
export type OpsCustomerRating = CustomerFeedback['ratings'][number];
export type JobFeedback = Json<'/admin/feedback/{subjectKind}/{subjectId}'>;
export type FeedbackList = Json<'/admin/feedback'>;
export type OpsPlatformRating = FeedbackList['platform'][number];
export type CustomerTag = OpsCustomerRating['tags'][number];

export const FEEDBACK_VIEWS = ['customers', 'platform'] as const;
export type FeedbackView = (typeof FEEDBACK_VIEWS)[number];
export const feedbackView = (value: unknown): FeedbackView =>
  value === 'platform' ? 'platform' : 'customers';

/** Each pill, what it says and whether it speaks well or badly of the customer. */
export const TAGS: Record<CustomerTag, { label: string; tone: Tone }> = {
  site_ready: { label: 'Site ready on time', tone: 'success' },
  site_access_issues: { label: 'Site access problems', tone: 'danger' },
  prompt_approvals: { label: 'Prompt approvals', tone: 'success' },
  slow_approvals: { label: 'Slow approvals', tone: 'danger' },
  clear_brief: { label: 'Clear requirements', tone: 'success' },
  scope_changes: { label: 'Frequent changes', tone: 'warning' },
  respectful: { label: 'Respectful', tone: 'success' },
  hard_to_reach: { label: 'Hard to reach', tone: 'danger' },
};

/** "4 of 5". */
export const ratingText = (rating: number) => `${rating} of 5`;

/**
 * A rating's tone: F6's low rating or lower (`feedback.ratings.low_rating` in force, which core-api
 * answers with the ratings, R2-74) is a problem, up to three a caution.
 */
export const ratingTone = (rating: number, lowRating: number): Tone =>
  rating <= lowRating ? 'danger' : rating <= 3 ? 'warning' : 'success';

/** The tags given at least once, most often first, as "Site access problems ×2". */
export function tagCounts(summary: CustomerSummary): { label: string; tone: Tone; n: number }[] {
  return (Object.entries(summary.tags) as [CustomerTag, number][])
    .filter(([, n]) => n > 0)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([tag, n]) => ({ ...TAGS[tag], n }));
}

/**
 * One line for Ops about a customer: how vendors rated them, and whether matching now orders any
 * vendor after the rest for them (F6).
 */
export function summaryLine(summary: CustomerSummary) {
  if (summary.count === 0) return 'No vendor has rated this customer yet.';
  // Counted by core-api over every rating, as matching does, not only the latest shown.
  const low = summary.lowRatedVendors;
  const rated = `${summary.count} ${summary.count === 1 ? 'rating' : 'ratings'} from vendors, average ${summary.average} of 5.`;
  if (low === 0) return rated;
  // The low rating the count used, as core-api answers it with the summary.
  return `${rated} ${low} ${low === 1 ? 'vendor' : 'vendors'} rated them ${summary.lowRating} or lower: matching puts ${low === 1 ? 'it' : 'them'} after the others for this customer.`;
}

export const SIDE_LABEL: Record<OpsPlatformRating['side'], string> = {
  customer: 'Customer',
  vendor: 'Vendor',
};

export const KIND_LABEL: Record<OpsCustomerRating['subjectKind'], string> = {
  project: 'Project',
  quick_job: 'Quick job',
};

/** The Ops page of a rated job, where there is one (projects only; quick jobs have none yet). */
export const jobHref = (kind: OpsCustomerRating['subjectKind'], id: string): string | null =>
  kind === 'project' ? `/projects/${id}` : null;
