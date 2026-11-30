// Businesses' replies to their reviews waiting for a decision (reviews.md §11; TF-10): each with
// the review it answers; publish it, or reject it for a published reason (R6), on the version
// shown (R4). Replies show under their review only while `reviews.replies.enabled` is on.
import { Muted, Panel } from '../../../../components/ds';
import { Button, Select, TextArea } from '../../../../components/kit';
import { REJECT_REASONS, stars, type OpsReply } from '../../../../lib/reviews';
import { publishReply, rejectReply } from './actions';

const REASON_OPTIONS = Object.entries(REJECT_REASONS).map(([value, label]) => ({ value, label }));

function Hidden({ reply }: { reply: OpsReply }) {
  return (
    <>
      <input type="hidden" name="reviewId" value={reply.reviewId} />
      <input type="hidden" name="version" value={reply.version} />
    </>
  );
}

function ReplyItem({ reply, canModerate }: { reply: OpsReply; canModerate: boolean }) {
  const rating = stars(reply.review.rating);
  return (
    <li className="flex flex-col gap-3 py-4 first:pt-0 last:pb-0">
      <p className="text-sm text-ink">
        <strong>{reply.orgName ?? reply.orgId}</strong> replies to {reply.review.displayName}{' '}
        <span aria-hidden="true" className="tracking-wider text-warning-fg">
          {rating.glyphs}
        </span>
        <span className="sr-only">{rating.label}</span>
      </p>
      <blockquote className="border-l-4 border-border pl-3 text-sm break-words whitespace-pre-wrap text-ink-muted">
        {reply.review.body ?? '(rating only)'}
      </blockquote>
      <p className="text-sm break-words whitespace-pre-wrap text-ink">{reply.body}</p>
      {canModerate ? (
        <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[auto_minmax(0,1fr)]">
          <form action={publishReply}>
            <Hidden reply={reply} />
            <Button type="submit">Publish reply</Button>
          </form>
          <form
            action={rejectReply}
            className="grid grid-cols-1 items-end gap-3 md:grid-cols-[minmax(0,14rem)_minmax(0,1fr)_auto]"
          >
            <Hidden reply={reply} />
            <Select
              label="Reason"
              name="reason"
              required
              defaultValue=""
              placeholder="Choose a reason"
              options={REASON_OPTIONS}
            />
            <TextArea
              label="Note to the business (optional)"
              name="note"
              minLength={3}
              maxLength={500}
              rows={2}
            />
            <Button type="submit" variant="secondary">
              Reject reply
            </Button>
          </form>
        </div>
      ) : null}
    </li>
  );
}

export function ReplyQueue({
  replies,
  canModerate,
}: {
  replies: OpsReply[];
  canModerate: boolean;
}) {
  return (
    <Panel
      id="replies"
      title="Replies from businesses"
      lede="A business may reply once to each published review. Check it on the same published reasons; it shows under the review once published."
    >
      {replies.length === 0 ? (
        <Muted>No replies are waiting.</Muted>
      ) : (
        <ul className="flex flex-col divide-y divide-border">
          {replies.map((reply) => (
            <ReplyItem key={reply.reviewId} reply={reply} canModerate={canModerate} />
          ))}
        </ul>
      )}
    </Panel>
  );
}
