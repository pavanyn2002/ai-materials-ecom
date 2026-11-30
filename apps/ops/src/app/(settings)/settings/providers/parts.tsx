// A provider instance's test connection and its outcome (adaptability.md §8.1;
// config-console-screens.md): a button for staff holding providers:manage, and what the last test
// sent from this page said, in words. No secret is ever shown: core-api's answer has none.
import { Alert } from '../../../../components/ds';
import { testText } from '../../../../lib/config-console';
import { PendingButton } from '../pending-button';
import { testProvider } from './actions';

export function TestButton({
  itemId,
  label,
  returnTo,
}: {
  itemId: string;
  label: string;
  returnTo: string;
}) {
  return (
    <form action={testProvider}>
      <input type="hidden" name="itemId" value={itemId} />
      <input type="hidden" name="returnTo" value={returnTo} />
      <PendingButton size="sm" variant="secondary">
        Test connection
        <span className="sr-only"> of {label}</span>
      </PendingButton>
    </form>
  );
}

/** The outcome of the test just run, when the link names this instance. */
export function TestOutcome({
  itemId,
  tested,
  result,
  label,
}: {
  itemId: string;
  tested: string | undefined;
  result: string | undefined;
  label: string;
}) {
  if (tested !== itemId || !result) return null;
  return (
    <div id="tested" className="scroll-mt-6">
      <Alert tone={result === 'ok' ? 'success' : 'danger'}>
        <strong>{label}:</strong> {testText(result)}
      </Alert>
    </div>
  );
}
