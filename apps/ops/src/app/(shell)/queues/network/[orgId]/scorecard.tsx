// A vendor's operational scorecard on its Ops page (docs/design/vendor-scorecards.md): each
// indicator with how it is counted, its figure or "not enough data", the sample, and the records
// it counted with a link to each project; Ops' exclusions with their reasons (V4), and the monthly
// snapshots (V5). Ops and the vendor only: never shown publicly, never used to match (Q8).
// In the admin's look (TF-UI-30): a kit card, the indicators in a scrolling table.
import Link from 'next/link';
import { CODE, Muted, ROW_LINK, STEP_FORM, SUB_TITLE } from '../../../../../components/ds';
import {
  Badge,
  Button,
  Card,
  Input,
  Select,
  TableScroll,
  TextArea,
} from '../../../../../components/kit';
import { NameOrId } from '../../../../../components/person';
import { moment } from '../../../../../lib/orders';
import type { Names } from '../../../../../lib/people';
import {
  EXCLUSION_REASON,
  exclusionsInOrder,
  figureText,
  INDICATOR_TEXT,
  outcomeText,
  periodText,
  recordHref,
  recordsOf,
  sampleText,
  type OpsExclusion,
  type OpsHistoryPeriod,
  type OpsIndicator,
  type OpsScorecard,
} from '../../../../../lib/scorecard';
import { excludeRecord, recomputeSnapshot, revokeExclusion } from './actions';

const REASON_OPTIONS = Object.entries(EXCLUSION_REASON).map(([value, label]) => ({ value, label }));

/** Short lines one under the other. */
// i18n-ignore: class names
const LINES = 'text-ink flex flex-col gap-3 text-sm';

function NoteField({ label }: { label: string }) {
  return (
    <TextArea
      label={label}
      name="note"
      required
      minLength={10}
      maxLength={500}
      rows={2}
      fieldClassName="w-full"
    />
  );
}

function IndicatorRecords({
  orgId,
  indicator,
  canExclude,
}: {
  orgId: string;
  indicator: OpsIndicator;
  canExclude: boolean;
}) {
  const { counted } = recordsOf(indicator);
  const text = INDICATOR_TEXT[indicator.code];
  return (
    <details className="group min-w-56">
      <summary className="cursor-pointer rounded-sm font-medium text-brand-ink outline-none focus-visible:ring-3 focus-visible:ring-focus-ring">
        {indicator.records.length} record{indicator.records.length === 1 ? '' : 's'} counted
      </summary>
      <div className="flex flex-col gap-3 pt-3">
        <ul className="flex flex-col gap-2" aria-label={`${text.label}: records`}>
          {indicator.records.map((r) => {
            const href = recordHref(r);
            return (
              <li key={`${r.kind}:${r.id}`}>
                {r.kind !== 'project' && (
                  <>
                    <code className={CODE}>{r.id}</code> ·{' '}
                  </>
                )}
                {href && (
                  <>
                    <Link href={href} className={ROW_LINK}>
                      Project {r.projectId}
                    </Link>{' '}
                    ·{' '}
                  </>
                )}
                {outcomeText(r)} · {moment(r.at)}
                {r.exclusion && (
                  <>
                    {' '}
                    <Badge tone="warning">Left out: {EXCLUSION_REASON[r.exclusion.reason]}</Badge>
                  </>
                )}
              </li>
            );
          })}
        </ul>
        {canExclude && counted.length > 0 && (
          <form action={excludeRecord} className={STEP_FORM}>
            <input type="hidden" name="orgId" value={orgId} />
            <input type="hidden" name="indicator" value={indicator.code} />
            <Select
              label="Record to leave out of this indicator"
              name="record"
              options={counted.map((r) => ({
                value: `${r.kind}:${r.id}`,
                label: `${r.id} · ${outcomeText(r)}`,
              }))}
              placeholder="Choose a record"
              required
              fieldClassName="w-full"
            />
            <Select
              label="Why"
              name="reason"
              options={REASON_OPTIONS}
              placeholder="Choose a reason"
              required
              fieldClassName="w-full"
            />
            <NoteField label="What happened (seen by Ops only)" />
            <Button type="submit" variant="secondary" size="sm">
              Leave out
            </Button>
          </form>
        )}
      </div>
    </details>
  );
}

function ExclusionList({
  orgId,
  exclusions,
  canManage,
  names,
}: {
  orgId: string;
  exclusions: readonly OpsExclusion[];
  canManage: boolean;
  names: Names | undefined;
}) {
  if (exclusions.length === 0) return <Muted>No record is left out.</Muted>;
  return (
    <ul className={LINES} aria-label="Records left out">
      {exclusionsInOrder(exclusions).map((x) => (
        <li key={x.id} className="flex flex-col gap-1">
          <p>
            <strong>{INDICATOR_TEXT[x.indicator].label}</strong>:{' '}
            <code className={CODE}>{x.recordId}</code> · {EXCLUSION_REASON[x.reason]} ·{' '}
            {moment(x.createdAt)} · <NameOrId id={x.createdBy} name={names?.get(x.createdBy)} />
            {x.revokedAt ? (
              <>
                {' '}
                <Badge>Revoked {moment(x.revokedAt)}</Badge>
              </>
            ) : null}
          </p>
          {x.revokedAt ? <Muted>{x.revokeNote}</Muted> : null}
          <p className="break-words whitespace-pre-wrap">{x.note}</p>
          {canManage && x.revokedAt === null && (
            <form action={revokeExclusion} className={`${STEP_FORM} pt-2`}>
              <input type="hidden" name="orgId" value={orgId} />
              <input type="hidden" name="exclusionId" value={x.id} />
              <NoteField label="Why it counts again" />
              <Button type="submit" variant="secondary">
                Count it again
              </Button>
            </form>
          )}
        </li>
      ))}
    </ul>
  );
}

export function ScorecardCard({
  orgId,
  scorecard,
  exclusions,
  history,
  canManage,
  names,
}: {
  orgId: string;
  /** Staff by user id, where the viewer may read names; else the ids show. */
  names?: Names;
  scorecard: OpsScorecard;
  exclusions: readonly OpsExclusion[];
  history: readonly OpsHistoryPeriod[];
  canManage: boolean;
}) {
  const live = scorecard.source === 'live';
  const taken = moment(scorecard.computedAt);
  const title = live
    ? `Last ${scorecard.window.days} days, to ${moment(scorecard.window.until)}`
    : `${periodText(scorecard.period!)} snapshot, revision ${scorecard.revision}, taken ${taken}`;
  return (
    <Card
      id="scorecard"
      className="scroll-mt-6"
      title="Operational scorecard"
      description="Counted only from the platform’s own records: no score is typed or invented. Seen by Ops and the vendor only; it does not change matching or the public page."
    >
      <div className="flex flex-col gap-1">
        <p className="text-sm text-ink">
          <strong>{title}</strong>
          {' · '}
          {live ? (
            'Live'
          ) : (
            <Link href={`/queues/network/${orgId}#scorecard`} className={ROW_LINK}>
              Back to live
            </Link>
          )}
        </p>
        <Muted>
          A figure needs at least {scorecard.minSample} records; below that it reads “Not enough
          data”. Rules version {scorecard.rulesVersion}.
        </Muted>
      </div>
      <TableScroll label="Scorecard indicators" className="rounded-container border border-border">
        <table>
          <caption>Scorecard indicators</caption>
          <thead>
            <tr>
              <th scope="col">Indicator</th>
              <th scope="col">Figure</th>
              <th scope="col">Sample</th>
              <th scope="col">Records</th>
            </tr>
          </thead>
          <tbody>
            {scorecard.indicators.map((i) => (
              <tr key={i.code} data-indicator={i.code}>
                <td>
                  <strong>{INDICATOR_TEXT[i.code].label}</strong>
                  <span className="block text-ink-muted">{INDICATOR_TEXT[i.code].counted}</span>
                </td>
                <td>
                  {i.status === 'ok' ? (
                    figureText(i)
                  ) : (
                    <Badge tone="neutral">{figureText(i)}</Badge>
                  )}
                </td>
                <td>{sampleText(i)}</td>
                <td>
                  <IndicatorRecords orgId={orgId} indicator={i} canExclude={canManage && live} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </TableScroll>
      <div className="flex flex-col gap-3">
        <h3 className={SUB_TITLE}>Records left out</h3>
        <ExclusionList orgId={orgId} exclusions={exclusions} canManage={canManage} names={names} />
      </div>
      <div className="flex flex-col gap-3">
        <h3 className={SUB_TITLE}>Monthly snapshots</h3>
        {history.length === 0 ? (
          <Muted>No month has been snapshotted yet; the first comes when a month ends.</Muted>
        ) : (
          <ul className="flex flex-col gap-2 text-sm text-ink" aria-label="Monthly snapshots">
            {history.map((p) => (
              <li key={p.period}>
                <Link
                  href={`/queues/network/${orgId}?period=${p.period}#scorecard`}
                  className={ROW_LINK}
                >
                  {periodText(p.period)}
                </Link>{' '}
                <span className="text-ink-muted">
                  revision {p.revision} · taken {moment(p.computedAt)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
      {canManage && (
        <form action={recomputeSnapshot} className={`${STEP_FORM} border-t border-border pt-4`}>
          <input type="hidden" name="orgId" value={orgId} />
          <Input
            label="Recompute a month that is over"
            hint="After leaving a record out, recompute the months it was in. Unchanged figures keep the snapshot."
            name="period"
            type="month"
            required
            fieldClassName="w-full sm:w-80"
          />
          <Button type="submit" variant="secondary">
            Recompute
          </Button>
        </form>
      )}
    </Card>
  );
}
