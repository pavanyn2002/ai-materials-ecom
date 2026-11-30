// What vendors said about a customer, and what both sides said about us on one job
// (docs/design/two-way-feedback.md §3): for Ops and Support only. Never shown to the customer or
// publicly (F4), so nothing here may move to a customer-facing app. In the admin's look
// (TF-UI-30): kit Cards, so each is a `data-ds` root on a legacy page too.
import { moment } from '../lib/orders';
import {
  ratingText,
  ratingTone,
  summaryLine,
  tagCounts,
  TAGS,
  type CustomerFeedback,
  type JobFeedback,
} from '../lib/feedback';
import { Facts, Muted } from './ds';
import { Badge, Card } from './kit';

/** A rater's own words under their rating. */
// i18n-ignore: class names
const COMMENT = 'text-ink mt-1 block text-sm font-normal break-words whitespace-pre-wrap';

/** The customer's ratings from vendors: the summary, then the latest few with their words. */
export function CustomerFeedbackCard({
  feedback,
  latest = 3,
}: {
  feedback: CustomerFeedback | null;
  latest?: number;
}) {
  const description = 'From vendors at each release. Ops only: never shown to the customer.';
  if (!feedback) {
    return (
      <Card title="Customer feedback" description={description}>
        <Muted>Feedback did not load. Refresh the page in a moment.</Muted>
      </Card>
    );
  }
  const { summary, ratings } = feedback;
  const tags = tagCounts(summary);
  return (
    <Card title="Customer feedback" description={description}>
      <p className="text-sm text-ink">{summaryLine(summary)}</p>
      {tags.length ? (
        <p className="flex flex-wrap gap-2">
          {tags.map((t) => (
            <Badge key={t.label} tone={t.tone}>
              {t.label} ×{t.n}
            </Badge>
          ))}
        </p>
      ) : null}
      {ratings.slice(0, latest).map((r) => (
        <div key={r.id} className="text-sm text-ink-muted">
          <Badge tone={ratingTone(r.rating, summary.lowRating)}>{ratingText(r.rating)}</Badge>{' '}
          {r.orgName ?? r.vendorOrgId}, {moment(r.createdAt)}
          {r.comment ? <p className={COMMENT}>“{r.comment}”</p> : null}
        </div>
      ))}
    </Card>
  );
}

/** Both sides of one job: the vendor's rating of the customer and each side's rating of us. */
export function JobFeedbackCard({ feedback }: { feedback: JobFeedback | null }) {
  if (!feedback) {
    return (
      <Card title="Feedback on this job" description="Given at the final release, once per side.">
        <Muted>Feedback did not load. Refresh the page in a moment.</Muted>
      </Card>
    );
  }
  const { customer, platform } = feedback;
  const { lowRating } = feedback.history.summary;
  const rows = [
    { label: 'Vendor about us', rating: platform.vendor },
    { label: 'Customer about us', rating: platform.customer },
  ];
  return (
    <Card title="Feedback on this job" description="Given at the final release, once per side.">
      <Facts
        className="sm:grid-cols-1"
        items={[
          {
            key: 'customer',
            label: 'Vendor about the customer',
            value: customer ? (
              <>
                <Badge tone={ratingTone(customer.rating, lowRating)}>
                  {ratingText(customer.rating)}
                </Badge>
                {customer.tags.length
                  ? ` ${customer.tags.map((t) => TAGS[t].label).join(', ')}`
                  : ''}
                {customer.comment ? <span className={COMMENT}>“{customer.comment}”</span> : null}
              </>
            ) : (
              'Not yet'
            ),
          },
          ...rows.map(({ label, rating }) => ({
            key: label,
            label,
            value: rating ? (
              <>
                <Badge tone={ratingTone(rating.rating, lowRating)}>
                  {ratingText(rating.rating)}
                </Badge>
                {rating.comment ? <span className={COMMENT}>“{rating.comment}”</span> : null}
              </>
            ) : (
              'Not yet'
            ),
          })),
        ]}
      />
    </Card>
  );
}
