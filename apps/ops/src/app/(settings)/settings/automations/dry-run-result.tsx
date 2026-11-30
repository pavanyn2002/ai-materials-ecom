// The 7-day dry run's answer (adaptability.md §6.3, R3-29): a sentence, then each run it would
// have made with what each action would have done. Nothing it lists happened.
// In the admin's look (TF-UI-40): a sunken box in the builder, its runs in a table.
import { CODE, HINT, SUB_TITLE } from '../../../../components/ds';
import { Badge, TableScroll } from '../../../../components/kit';
import {
  dryRunSummary,
  outcomeWords,
  RUN_STATUS,
  type DryRunResult,
} from '../../../../lib/automation-log';
import { moment } from '../../../../lib/orders';

const LABEL = 'What the rule would have done';

/** The dry run's box: set apart from the form's fields, and announced as a region by its title. */
// i18n-ignore: class names
const BOX =
  'rounded-container border-border bg-surface-sunken flex min-w-0 flex-col gap-3 border p-4';

export function DryRunResultView({
  result,
  stale,
  who,
}: {
  result: DryRunResult;
  /** The rule changed since this dry run. */
  stale: boolean;
  /** A staff id in words. */
  who: (id: string) => string;
}) {
  return (
    <section className={BOX} aria-labelledby="dry-run-title">
      <h4 id="dry-run-title" className={SUB_TITLE}>
        Dry run, last 7 days
      </h4>
      <p className="text-sm leading-relaxed text-ink">{dryRunSummary(result)}</p>
      {stale && (
        <p className={HINT}>The rule has changed since: dry-run it again to see the change.</p>
      )}
      {result.runs.length > 0 && (
        <TableScroll label={LABEL} className="rounded-control border border-border bg-surface">
          <table>
            <caption>{LABEL}</caption>
            <thead>
              <tr>
                <th scope="col">When</th>
                <th scope="col">Record</th>
                <th scope="col">Would</th>
              </tr>
            </thead>
            <tbody>
              {result.runs.map((r) => (
                <tr key={r.triggerId}>
                  <td className="whitespace-nowrap">{moment(r.occurredAt)}</td>
                  <td>{r.recordId ? <code className={CODE}>{r.recordId}</code> : '—'}</td>
                  <td>
                    <Badge tone={RUN_STATUS[r.status].tone}>{RUN_STATUS[r.status].label}</Badge>
                    <ul className="mt-1.5 flex list-disc flex-col gap-0.5 ps-5">
                      {r.actions.map((a, i) => (
                        <li key={i}>
                          {outcomeWords(a, true)}
                          {a.detail && (
                            <>
                              : {a.type === 'assign' ? who(a.detail) : a.detail}
                              {a.type === 'notify' && ' recipients'}
                            </>
                          )}
                        </li>
                      ))}
                    </ul>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableScroll>
      )}
      {result.matched > result.runs.length && (
        <p className={HINT}>The first {result.runs.length} are listed.</p>
      )}
    </section>
  );
}
