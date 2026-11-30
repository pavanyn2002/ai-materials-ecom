'use client';
// An endpoint's signing secret and test call (adaptability.md §6.3, W2; R3-29). The secret is
// answered once, when it is set or rotated: it is shown here then and never again (the previous
// one still signs for 24 hours). A test call is signed and sent now, outside the queue.
// In the admin's look (TF-UI-40): each a step's form, its outcome in an announced alert.
import { useActionState } from 'react';
import { Alert, CODE, STEP_FORM } from '../../../../../components/ds';
import { Button } from '../../../../../components/kit';
import { testSendWords } from '../../../../../lib/automation-log';
import { sendTest, setSecret, type SecretState, type TestState } from './actions';

/** A line of what a step does. */
// i18n-ignore: class names
const LINE = 'text-ink max-w-3xl text-sm leading-relaxed';

export function SecretPanel({ endpointKey, isSet }: { endpointKey: string; isSet: boolean }) {
  const [state, action, pending] = useActionState<SecretState | null, FormData>(setSecret, null);
  return (
    <form action={action} className={STEP_FORM} aria-label="Signing secret">
      <input type="hidden" name="key" value={endpointKey} />
      <p className={LINE}>
        {isSet || state?.secret
          ? 'Calls are signed (webhook-signature). Rotating gives a new secret; the old one still signs for 24 hours, so the receiver can switch.'
          : 'No signing secret yet: calls to this endpoint are dead-lettered until one is set.'}
      </p>
      {state?.secret && (
        <Alert tone="success" className="w-full">
          <strong>Copy it now: it is not shown again.</strong>{' '}
          <code className={CODE} aria-label="The new signing secret">
            {state.secret}
          </code>
        </Alert>
      )}
      {state?.message && (
        <Alert tone="danger" className="w-full">
          <strong>Not done.</strong> {state.message}
        </Alert>
      )}
      <Button type="submit" variant="secondary" loading={pending}>
        {isSet || state?.secret ? 'Rotate the signing secret' : 'Set the signing secret'}
      </Button>
    </form>
  );
}

export function TestPanel({ endpointKey }: { endpointKey: string }) {
  const [state, action, pending] = useActionState<TestState | null, FormData>(sendTest, null);
  return (
    <form action={action} className={STEP_FORM} aria-label="Test call">
      <input type="hidden" name="key" value={endpointKey} />
      <p className={LINE}>
        Sends a signed <code className={CODE}>automation.test</code> call now. It is not retried or
        logged as a rule’s call.
      </p>
      {state?.outcome && (
        // Polite whether or not it was delivered: the answer to a test, not a failure of the page.
        <Alert
          tone={state.outcome.delivered ? 'success' : 'danger'}
          role="status"
          className="w-full"
        >
          {testSendWords(state.outcome)}
        </Alert>
      )}
      {state?.message && (
        <Alert tone="danger" className="w-full">
          <strong>Not sent.</strong> {state.message}
        </Alert>
      )}
      <Button type="submit" variant="secondary" loading={pending}>
        Send a test call
      </Button>
    </form>
  );
}
