// Ops' steps on a request (warranties.md §3, §4, §7), each shown only where it applies: take it,
// book the vendor's revisit from its free times, override a seller's decline, close with a
// resolution. Server-rendered forms posting to the actions beside this file.
// In the admin's look (TF-UI-40): each step a record step under a hairline, fields and
// buttons of the kit.
import { Alert, HINT, RecordStep, STEP_FORM } from '../../../../components/ds';
import { Button, Input, Select, TextArea } from '../../../../components/kit';
import { MAX_QUANTITY, MAX_RESOLUTION, type RequestActions } from '../../../../lib/aftersales';
import { errorText } from '../../../../lib/messages';
import { moment } from '../../../../lib/orders';
import { assignRequest, bookRevisit, closeRequest, overrideDecline } from './actions';

/** The vendor's free revisit times, or why they did not load (a refusal's code). */
export type Slots = { calendar: boolean; starts: readonly string[] } | { error: string };

/** Steps one under the other, a hairline between them. */
// i18n-ignore: class names
const STEPS = 'flex flex-col gap-5 [&>*+*]:border-t [&>*+*]:border-border [&>*+*]:pt-5';

const Hidden = ({ requestId }: { requestId: string }) => (
  <input type="hidden" name="requestId" value={requestId} />
);

function Revisit({ requestId, slots }: { requestId: string; slots: Slots | null }) {
  const hint = 'The vendor’s free times at the site over the next two weeks; notice is waived.';
  if (!slots || 'error' in slots) {
    return (
      <RecordStep id="visit" title="Book the revisit" hint={hint}>
        <Alert tone="danger">
          <strong>Not loaded.</strong>{' '}
          {slots ? errorText(slots.error) : 'The free times did not load; open the request again.'}
        </Alert>
      </RecordStep>
    );
  }
  if (!slots.calendar || slots.starts.length === 0) {
    return (
      <RecordStep id="visit" title="Book the revisit" hint={hint}>
        <p className={HINT}>
          {slots.calendar
            ? 'The vendor has no free time in the next two weeks. Call the vendor, or close the request.'
            : errorText('NO_CALENDAR')}
        </p>
      </RecordStep>
    );
  }
  return (
    <RecordStep id="visit" title="Book the revisit" hint={hint}>
      <form action={bookRevisit} className={STEP_FORM}>
        <Hidden requestId={requestId} />
        <Select
          label="Time"
          name="startsAt"
          fieldClassName="w-full"
          required
          defaultValue=""
          placeholder="Choose a free time"
          options={slots.starts.map((s) => ({ value: s, label: moment(s) }))}
        />
        <Button type="submit">Book revisit</Button>
      </form>
    </RecordStep>
  );
}

export function RequestSteps({
  requestId,
  actions,
  slots,
  orderedQuantity,
}: {
  requestId: string;
  actions: RequestActions;
  slots: Slots | null;
  orderedQuantity: number | null;
}) {
  return (
    <div className={STEPS}>
      {actions.assign && (
        <RecordStep id="assign" title="Take it" hint="You become the request’s owner in Ops.">
          <form action={assignRequest} className={STEP_FORM}>
            <Hidden requestId={requestId} />
            <Button type="submit" variant="secondary">
              Take it
            </Button>
          </form>
        </RecordStep>
      )}
      {actions.visit && <Revisit requestId={requestId} slots={slots} />}
      {actions.override && (
        <RecordStep
          id="override"
          title="Override the decline"
          hint="Opens the warranty return: the seller collects the goods and ships a replacement."
        >
          <form action={overrideDecline} className={STEP_FORM}>
            <Hidden requestId={requestId} />
            <Input
              label={`How many to replace (optional${orderedQuantity ? `, ${orderedQuantity} delivered` : ''})`}
              name="quantity"
              type="number"
              min={1}
              max={orderedQuantity ?? MAX_QUANTITY}
              step={1}
            />
            <Button type="submit">Override and open the return</Button>
          </form>
        </RecordStep>
      )}
      {actions.close && (
        <RecordStep
          id="close"
          title="Close"
          hint="Ends the request. A booked revisit is let go; a return under way goes on."
        >
          <form action={closeRequest} className={STEP_FORM}>
            <Hidden requestId={requestId} />
            <TextArea
              label="Resolution the customer reads"
              name="resolution"
              required
              minLength={3}
              maxLength={MAX_RESOLUTION}
              rows={3}
              fieldClassName="w-full"
            />
            <Button type="submit" variant="secondary">
              Close request
            </Button>
          </form>
        </RecordStep>
      )}
    </div>
  );
}
