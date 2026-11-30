// The 30-day replay of an approval policy revision (adaptability.md §6.2, §10.2; R3-27): the
// process's approvals recorded in the last 30 days, re-decided by this revision, read only. Shown
// on the revision's history card when asked for (`?replay=<item id>`): how many would go through
// on the coded approver alone, be asked, or cannot be told; each rule's share; and samples, the
// changed ones first. In the admin's look (TF-UI-31): a part of the revision's panel under a
// hairline, its samples in the kit's table.
import 'server-only';
import { Alert, HINT, SUB_TITLE } from '../../../../../components/ds';
import { Badge, TableScroll } from '../../../../../components/kit';
import { draftFromBody } from '../../../../../lib/approval-policy';
import { rupees } from '../../../../../lib/money';
import { errorText } from '../../../../../lib/messages';
import { moment } from '../../../../../lib/orders';
import { coreApi } from '../../../../../lib/server';
import { attempt } from '../../data';

const OUTCOME = {
  auto: 'Goes through on the coded approver alone',
  asked: 'Asked',
  unknown: 'Cannot be told: the rule reads a fact not kept',
} as const;

export interface ReplayOut {
  since: string;
  until: string;
  total: number;
  truncated: boolean;
  autoApproved: number;
  asked: number;
  undetermined: number;
  changed: number;
  rules: { index: number; label: string | null; stages: number; requests: number }[];
  samples: {
    approvalId: string;
    requestedAt: string;
    amountPaise: string | null;
    city: string | null;
    then: { ruleLabel: string | null; stages: number };
    now: { outcome: keyof typeof OUTCOME; rule: number | null; stages: number };
    changed: boolean;
  }[];
  problems: string[];
}

export async function PolicyReplay({
  token,
  process,
  body,
}: {
  token: string;
  process: string;
  body: unknown;
}) {
  const replayed = await attempt(() =>
    coreApi(token).POST('/admin/approvals/replay', { body: { process, body } }),
  );
  const r = replayed.data as ReplayOut | undefined;
  if (!r) {
    return (
      <Alert tone="danger">
        <strong>Not replayed.</strong> {errorText(replayed.error)}
      </Alert>
    );
  }
  const rules = draftFromBody(body).rules;
  const label = 'Recorded requests, the changed ones first';
  return (
    <section
      aria-labelledby="replay-title"
      id="replay"
      className="flex min-w-0 scroll-mt-6 flex-col gap-3 border-t border-border pt-4"
    >
      <h3 id="replay-title" className={SUB_TITLE}>
        Replay: the last 30 days
      </h3>
      <p className="text-sm leading-relaxed text-ink">
        {r.total} {r.total === 1 ? 'request' : 'requests'} recorded from {moment(r.since)} to{' '}
        {moment(r.until)}
        {r.truncated && ' (the newest 2,000 only)'}: {r.autoApproved} would go through on the coded
        approver alone, {r.asked} would be asked, {r.undetermined} cannot be told.{' '}
        <strong>{r.changed} would change.</strong>
      </p>
      <p className={HINT}>
        Only requests a policy sent for approval are recorded, so those that went straight through
        are not counted. An approval keeps its amount and city, not its service, trades or custom
        fields.
      </p>
      {r.problems.length > 0 && (
        <ul className="flex list-disc flex-col gap-0.5 rounded-control border border-danger-border bg-danger-bg py-2 ps-8 pe-3 text-sm text-danger-fg">
          {r.problems.map((p) => (
            <li key={p}>{p}</li>
          ))}
        </ul>
      )}
      {r.rules.length > 0 && (
        <ul className="flex list-disc flex-col gap-1 ps-5 text-sm text-ink">
          {r.rules.map((rule) => (
            <li key={rule.index}>
              Rule {rule.index + 1}
              {rule.label && <>, {rule.label}</>}
              {rules[rule.index]?.autoApprove ? ' (approved automatically)' : ''}: {rule.requests}{' '}
              {rule.requests === 1 ? 'request' : 'requests'}
            </li>
          ))}
        </ul>
      )}
      {r.samples.length > 0 && (
        <TableScroll label={label} className="rounded-control border border-border">
          <table>
            <caption>{label}</caption>
            <thead>
              <tr>
                <th scope="col">Asked</th>
                <th scope="col">Amount</th>
                <th scope="col">City</th>
                <th scope="col">Then</th>
                <th scope="col">With this revision</th>
              </tr>
            </thead>
            <tbody>
              {r.samples.map((s) => (
                <tr key={s.approvalId}>
                  <td>{moment(s.requestedAt)}</td>
                  <td>{s.amountPaise === null ? '—' : rupees(s.amountPaise)}</td>
                  <td>{s.city ?? '—'}</td>
                  <td>
                    {s.then.ruleLabel ?? 'A rule'}, {s.then.stages}{' '}
                    {s.then.stages === 1 ? 'stage' : 'stages'}
                  </td>
                  <td>
                    {OUTCOME[s.now.outcome]}
                    {s.now.rule !== null && <> (rule {s.now.rule + 1})</>}
                    {s.now.outcome === 'asked' && (
                      <>
                        , {s.now.stages} {s.now.stages === 1 ? 'stage' : 'stages'}
                      </>
                    )}
                    {s.changed && (
                      <>
                        {' '}
                        <Badge tone="warning">Changes</Badge>
                      </>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableScroll>
      )}
    </section>
  );
}
