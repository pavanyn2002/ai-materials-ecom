// A rule's run log (adaptability.md §6.3, R3-29): each run, newest first, with what its actions
// did and the calls they queued (webhooks and messages: delivered, being tried or dead), and a
// replay for a dead or delivered call to those who manage webhooks. Kept 30 days.
// In the admin's look (TF-UI-40): a table for a list card, each run's outcome a badge over
// what its actions did and the calls they queued, a replay a small button under its call.
import { CODE, HINT } from '../../../../components/ds';
import { Badge, EmptyState, TableScroll } from '../../../../components/kit';
import {
  CALL_STATUS,
  codeWords,
  mayReplay,
  outcomeWords,
  RUN_STATUS,
  type AutomationCall,
  type AutomationRun,
} from '../../../../lib/automation-log';
import { moment } from '../../../../lib/orders';
import { PendingButton } from '../pending-button';
import { replayCall } from './actions';

/** A list of what a run did, under its badge. */
// i18n-ignore: class names
const OUTCOMES = 'mt-1.5 flex list-disc flex-col gap-1 ps-5';

function Call({
  call,
  permissions,
  returnTo,
}: {
  call: AutomationCall;
  permissions: readonly string[];
  returnTo: string;
}) {
  const status = CALL_STATUS[call.status];
  const why = call.lastError ? codeWords(call.lastError) : '';
  return (
    <li>
      {call.kind === 'webhook' ? 'Webhook to' : 'Message'}{' '}
      <code className={CODE}>{call.target}</code> <Badge tone={status.tone}>{status.label}</Badge>{' '}
      after {call.attempts} {call.attempts === 1 ? 'try' : 'tries'}
      {why && <> ({why})</>}
      {call.replays > 0 && <>, replayed {call.replays}×</>}
      {mayReplay(call, permissions) && (
        <form action={replayCall} className="mt-1.5">
          <input type="hidden" name="id" value={call.id} />
          <input type="hidden" name="returnTo" value={returnTo} />
          <PendingButton size="sm" variant="secondary">
            Replay<span className="sr-only"> the call {call.id}</span>
          </PendingButton>
        </form>
      )}
    </li>
  );
}

export function RunLog({
  runs,
  label,
  permissions,
  returnTo,
  empty = 'Each time the rule starts and its condition holds, a run is logged here for 30 days.',
}: {
  runs: readonly AutomationRun[];
  label: string;
  permissions: readonly string[];
  returnTo: string;
  /** What an empty log says. */
  empty?: string;
}) {
  if (runs.length === 0) return <EmptyState title="No runs yet" body={empty} />;
  return (
    <TableScroll label={label}>
      <table>
        <caption>{label}</caption>
        <thead>
          <tr>
            <th scope="col">When</th>
            <th scope="col">Started by</th>
            <th scope="col">Outcome</th>
          </tr>
        </thead>
        <tbody>
          {runs.map((r) => (
            <tr key={r.id}>
              <td className="whitespace-nowrap">
                {moment(r.createdAt)}
                <span className={`block ${HINT}`}>revision {r.ruleRevision}</span>
              </td>
              <td>
                {r.trigger === 'schedule' ? (
                  'Its schedule'
                ) : (
                  <code className={CODE}>{r.eventType}</code>
                )}
                {r.recordId && (
                  <span className={`block ${HINT}`}>
                    {r.recordType} <code className={CODE}>{r.recordId}</code>
                  </span>
                )}
              </td>
              <td>
                <Badge tone={RUN_STATUS[r.status].tone}>{RUN_STATUS[r.status].label}</Badge>
                {r.actions.length > 0 && (
                  <ul className={OUTCOMES}>
                    {r.actions.map((a, i) => (
                      <li key={i}>{outcomeWords(a)}</li>
                    ))}
                  </ul>
                )}
                {r.calls.length > 0 && (
                  <ul className={OUTCOMES}>
                    {r.calls.map((c) => (
                      <Call key={c.id} call={c} permissions={permissions} returnTo={returnTo} />
                    ))}
                  </ul>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </TableScroll>
  );
}
