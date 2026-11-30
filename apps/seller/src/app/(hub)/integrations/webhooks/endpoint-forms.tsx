'use client';
// Adding a webhook endpoint and rotating its secret (docs/design/seller-api.md W2): the signing
// secret appears in place, this once. In the app's look (TF-UI-40): native controls at the hub's
// 40 px.
import { useActionState } from 'react';
import {
  CELL_SUB,
  CHECK,
  CHECK_BOX,
  FIELD,
  FIELDSET,
  FORM,
  HINT,
  HUB_CONTROL,
  LEGEND,
  Surface,
  cn,
  hubCta,
} from '../../../../components/ds';
import { EVENT_LABELS, NOT_ISSUED, WEBHOOK_EVENTS } from '../../../../lib/integrations';
import { Refused } from '../api-keys/key-forms';
import { ShownOnce } from '../shown-once';
import { issueSecret } from './actions';

export function NewEndpoint({ orgId }: { orgId: string }) {
  const [state, action, pending] = useActionState(issueSecret, NOT_ISSUED);
  return (
    <>
      <Surface>
        <form action={action} className={FORM}>
          <input type="hidden" name="orgId" value={orgId} />
          <input type="hidden" name="mode" value="create" />
          <label className={FIELD}>
            <span>Endpoint URL</span>
            <input
              name="url"
              type="url"
              required
              maxLength={500}
              placeholder="https://erp.example.com/hooks/marketplace"
              aria-describedby="url-hint"
              className={HUB_CONTROL}
            />
            <small id="url-hint" className={HINT}>
              A public https address. We sign every request.
            </small>
          </label>
          <label className={FIELD}>
            <span>Description (optional)</span>
            <input name="description" maxLength={100} className={HUB_CONTROL} />
          </label>
          <fieldset className={FIELDSET}>
            <legend className={LEGEND}>Send these events</legend>
            {WEBHOOK_EVENTS.map((event) => (
              <label key={event} className={CHECK}>
                <input
                  type="checkbox"
                  name="events"
                  value={event}
                  defaultChecked
                  className={CHECK_BOX}
                />
                <span className="min-w-0">
                  {EVENT_LABELS[event]}{' '}
                  <span className={cn(CELL_SUB, 'font-mono break-all')}>{event}</span>
                </span>
              </label>
            ))}
          </fieldset>
          <Refused code={state.error} />
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="submit"
              className={hubCta('brand')}
              disabled={pending}
              aria-busy={pending || undefined}
            >
              {pending ? 'Adding…' : 'Add the endpoint'}
            </button>
          </div>
        </form>
      </Surface>
      {state.secret ? (
        <ShownOnce label="Signing secret" value={state.secret} what="secret" />
      ) : null}
    </>
  );
}

export function RotateSecret({ orgId, endpointId }: { orgId: string; endpointId: string }) {
  const [state, action, pending] = useActionState(issueSecret, NOT_ISSUED);
  return (
    <div className="flex min-w-0 flex-col gap-3">
      <form action={action}>
        <input type="hidden" name="orgId" value={orgId} />
        <input type="hidden" name="mode" value="rotate" />
        <input type="hidden" name="endpointId" value={endpointId} />
        <button type="submit" className={hubCta('outline', 'sm')} disabled={pending}>
          {pending ? 'Rotating…' : 'Rotate secret'}
        </button>
      </form>
      <Refused code={state.error} />
      {state.secret ? (
        <ShownOnce label="New signing secret" value={state.secret} what="secret" />
      ) : null}
    </div>
  );
}
