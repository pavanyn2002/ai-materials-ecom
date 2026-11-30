// The decisions on the selected review (reviews.md §3): publish a pending one, reject a pending
// one or take a published one down, each naming the version shown (R4).
import { DecisionStep, STEP_FORM } from '../../../../components/ds';
import { Button, Select, TextArea } from '../../../../components/kit';
import { REJECT_REASONS, type ReviewRow } from '../../../../lib/reviews';
import { publishReview, rejectReview } from './actions';

const REASON_OPTIONS = Object.entries(REJECT_REASONS).map(([value, label]) => ({ value, label }));

function Hidden({ row }: { row: ReviewRow }) {
  return (
    <>
      <input type="hidden" name="reviewId" value={row.id} />
      <input type="hidden" name="version" value={row.version} />
    </>
  );
}

export function Moderation({ row }: { row: ReviewRow }) {
  if (row.status === 'rejected') return null;
  const takedown = row.status === 'published';
  const action = takedown ? 'Take down' : 'Reject';
  return (
    <div data-ds className="flex flex-col gap-4">
      {!takedown && (
        <DecisionStep
          id="publish-title"
          title="Publish"
          hint="It shows and counts once published, whatever the rating."
        >
          <form action={publishReview}>
            <Hidden row={row} />
            <Button type="submit">Publish review</Button>
          </form>
        </DecisionStep>
      )}
      <DecisionStep
        id="reject-title"
        title={action}
        hint="Only for a published reason. The customer sees the reason and the note, and may edit and resubmit."
      >
        <form action={rejectReview} className={STEP_FORM}>
          <Hidden row={row} />
          <input type="hidden" name="takedown" value={String(takedown)} />
          <Select
            label="Reason"
            name="reason"
            required
            defaultValue=""
            placeholder="Choose a reason"
            options={REASON_OPTIONS}
            fieldClassName="w-full"
          />
          <TextArea
            label="Note to the customer (optional)"
            name="note"
            minLength={3}
            maxLength={500}
            rows={2}
            fieldClassName="w-full"
          />
          <Button type="submit" variant="secondary">
            {takedown ? 'Take down review' : 'Reject review'}
          </Button>
        </form>
      </DecisionStep>
    </div>
  );
}
