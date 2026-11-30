// One rule pack (configuration.md §3, §4.1, §10 S5): each row beside the value in force, how it
// meets the register, the decision on it and, once active, what it became; the golden cases with
// the accepted rows laid over the register; and the steps this viewer may take. A v2 pack
// (adaptability.md §4.5) also shows its year, sources and sign-off, each row's family, and its
// rates per HSN or SAC, which go into Pricing's tables rather than the settings register.
// In the admin's look (TF-UI-31): the pack's state beside its title, its facts and steps in a
// panel, its golden cases and rows in list cards.
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import type { ReactNode } from 'react';
import {
  CHECK,
  CHECK_BOX,
  CODE,
  Facts,
  HINT,
  ListCard,
  OpsHead,
  Page,
  Panel,
  ROW_LINK,
  STEP_FORM,
  SUMMARY_CTA,
  TEXT_LINK,
  cn,
} from '../../../../../components/ds';
import { Flash, one, type SearchParams } from '../../../../../components/flash';
import { Badge, EmptyState, TableScroll } from '../../../../../components/kit';
import { moment } from '../../../../../lib/orders';
import type { Names } from '../../../../../lib/people';
import {
  caseText,
  CHANGE_LABELS,
  familyText,
  isTableRow,
  lateRows,
  outcomeText,
  packMoves,
  packName,
  PACK_ID,
  PACK_STATUS_LABELS,
  plannedText,
  rowValueText,
  signOffText,
  tableRowLabel,
  tableValueText,
  type Pack,
} from '../../../../../lib/rule-packs';
import { coreApi } from '../../../../../lib/server';
import { groupSlug, who } from '../../../../../lib/settings';
import { peopleNames } from '../../../../../lib/staff-names';
import { attempt, registry, requireSettingsReader } from '../../data';
import { Unavailable } from '../../parts';
import { PendingButton } from '../../pending-button';
import { decideRow, packStep } from '../actions';

type Params = Promise<{ id: string }>;

export const metadata: Metadata = { title: 'Rule pack' };

const ROWS = 'Rows of this pack';
const CASES = 'Golden cases';

/** A row's cell lines, one under the other. */
// i18n-ignore: class names
const CELL = 'flex min-w-0 flex-col gap-0.5';

/** A pack step's button; one that cannot be undone asks again first. */
function StepForm({
  pack,
  step,
  label,
  variant,
  confirm,
  lateStarts = 0,
}: {
  pack: Pack;
  step: 'review' | 'reopen' | 'reject' | 'activate';
  label: string;
  variant: 'primary' | 'secondary' | 'danger';
  confirm?: string;
  /** Rows that start at activation, their date having passed: the activator confirms it (C4). */
  lateStarts?: number;
}) {
  const form = (
    <form action={packStep} className={confirm ? cn(STEP_FORM, 'mt-3 max-w-md') : undefined}>
      <input type="hidden" name="id" value={pack.id} />
      <input type="hidden" name="step" value={step} />
      {confirm && <p className="text-sm leading-relaxed text-ink">{confirm}</p>}
      {lateStarts > 0 && (
        <label className={CHECK}>
          <input
            type="checkbox"
            name="acceptLateStart"
            value="yes"
            required
            className={CHECK_BOX}
          />
          <span>
            {lateStarts === 1 ? '1 row starts' : `${lateStarts} rows start`} at activation, not on
            {lateStarts === 1 ? ' its date' : ' their dates'}: documents dated in between keep the
            values in force then.
          </span>
        </label>
      )}
      <PendingButton size="sm" variant={variant}>
        {confirm ? `Yes, ${label.toLowerCase()}` : label}
      </PendingButton>
    </form>
  );
  if (!confirm) return form;
  return (
    <details>
      <summary className={SUMMARY_CTA}>{label}…</summary>
      {form}
    </details>
  );
}

/** Accept or exclude one row; the button names the row for screen readers. */
function DecideForm({
  pack,
  rowId,
  decision,
  label,
  children,
}: {
  pack: Pack;
  rowId: string;
  decision: 'accept' | 'exclude';
  label: string;
  children: ReactNode;
}) {
  return (
    <form action={decideRow}>
      <input type="hidden" name="id" value={pack.id} />
      <input type="hidden" name="rowId" value={rowId} />
      <input type="hidden" name="decision" value={decision} />
      <PendingButton size="sm" variant="secondary">
        {children}
        <span className="sr-only"> {label}</span>
      </PendingButton>
    </form>
  );
}

/** The pack's facts: its people and dates, its rows, its file, and a v2 pack's envelope. */
function packFacts(pack: Pack, me: string, names: Names) {
  const facts: { key: string; label: ReactNode; value: ReactNode }[] = [
    {
      key: 'imported',
      label: 'Imported',
      value: `${who(pack.importedBy, me, names)}, ${moment(pack.importedAt)}`,
    },
  ];
  if (pack.reviewedBy && pack.reviewedAt) {
    facts.push({
      key: 'reviewed',
      label: 'Reviewed',
      value: `${who(pack.reviewedBy, me, names)}, ${moment(pack.reviewedAt)}`,
    });
  }
  if (pack.activatedBy && pack.activatedAt) {
    facts.push({
      key: 'activated',
      label: 'Activated',
      value: `${who(pack.activatedBy, me, names)}, ${moment(pack.activatedAt)}`,
    });
  }
  facts.push(
    {
      key: 'rows',
      label: 'Rows',
      value: `${pack.counts.accepted} accepted, ${pack.counts.excluded} excluded, ${pack.counts.undecided} to decide`,
    },
    {
      key: 'file',
      label: 'File',
      value: (
        <>
          <code className={CODE}>SHA-256 {pack.sha256}</code>
          {pack.envelope && <> (format {pack.envelope.format})</>}
        </>
      ),
    },
  );
  const envelope = pack.envelope;
  if (envelope) {
    facts.push(
      {
        key: 'year',
        label: 'Year',
        value: (
          <>
            {envelope.fiscalYear.from} to {envelope.fiscalYear.to} (not included)
            {envelope.basedOn && <>, based on {envelope.basedOn}</>}
          </>
        ),
      },
      {
        key: 'sign-off',
        label: 'Sign-off',
        value: (
          <Badge tone={envelope.signOff.status === 'SIGNED_OFF' ? 'success' : 'warning'}>
            {signOffText(envelope.signOff)}
          </Badge>
        ),
      },
      {
        key: 'sources',
        label: 'Sources',
        value: (
          <ul className="flex flex-col gap-1 font-normal">
            {envelope.sources.map((source) => (
              <li key={source.id}>
                {source.id}:{' '}
                {source.url ? (
                  <a href={source.url} rel="noopener noreferrer" className={TEXT_LINK}>
                    {source.title}
                  </a>
                ) : (
                  source.title
                )}
                {source.kind === 'SECONDARY' && <span className={HINT}> (secondary)</span>}
              </li>
            ))}
          </ul>
        ),
      },
    );
  }
  if (pack.note) facts.push({ key: 'note', label: 'Note', value: pack.note });
  return facts;
}

export default async function RulePack({
  params,
  searchParams,
}: {
  params: Params;
  searchParams: SearchParams;
}) {
  const staff = await requireSettingsReader();
  const [{ id }, query] = await Promise.all([params, searchParams]);
  if (!PACK_ID.test(id)) notFound();
  const [{ definitions, failed }, read] = await Promise.all([
    registry(staff.token),
    attempt(() =>
      coreApi(staff.token).GET('/admin/settings/packs/{id}', { params: { path: { id } } }),
    ),
  ]);
  if (failed) return <Unavailable title="Rule pack" />;
  if (read.error === 'NOT_FOUND') notFound();
  const pack = read.data;
  if (!pack) return <Unavailable title="Rule pack" />;
  const byKey = new Map(definitions.map((d) => [d.key, d]));
  // Who imported, reviewed and activated it, by name rather than by id.
  const names = await peopleNames(staff, [pack.importedBy, pack.reviewedBy, pack.activatedBy]);
  const moves = packMoves(pack, staff);
  const failing = pack.cases.filter((c) => !c.pass).length;
  const stateTone =
    pack.status === 'active' ? 'success' : pack.status === 'rejected' ? 'danger' : 'warning';
  const hasSteps = moves.review || moves.reopen || moves.activate || moves.reject;

  return (
    <Page>
      <OpsHead
        back={{ href: '/settings/packs', label: 'Rule packs' }}
        title={packName(pack)}
        eyebrow={<Badge tone={stateTone}>{PACK_STATUS_LABELS[pack.status]}</Badge>}
        lede={pack.title || undefined}
      />
      <Flash notice={one(query.notice)} error={one(query.error)} />
      <Panel id="pack" title="This pack">
        <Facts items={packFacts(pack, staff.userId, names)} />
        {hasSteps && (
          <div className="flex flex-wrap items-start gap-2 border-t border-border pt-4">
            {moves.review && (
              <StepForm pack={pack} step="review" label="Mark reviewed" variant="primary" />
            )}
            {moves.reopen && (
              <StepForm
                pack={pack}
                step="reopen"
                label="Reopen to change decisions"
                variant="secondary"
              />
            )}
            {moves.activate && (
              <StepForm
                pack={pack}
                step="activate"
                label="Activate"
                variant="primary"
                confirm={`Every accepted row becomes active from its date (a passed date from five minutes after now). The excluded rows never apply. It cannot be undone; a later change is a new value.`}
                lateStarts={lateRows(pack).length}
              />
            )}
            {moves.reject && (
              <StepForm
                pack={pack}
                step="reject"
                label="Reject the pack"
                variant="danger"
                confirm="None of its rows reach the register. A rejected pack cannot be reopened; import the file again if needed."
              />
            )}
          </div>
        )}
        {moves.activateBlocked && <p className={HINT}>{moves.activateBlocked}</p>}
        {pack.status === 'draft' && moves.decide && !moves.review && (
          <p className={HINT}>
            Accept or exclude every row, at least one accepted, to mark the pack reviewed.
          </p>
        )}
      </Panel>

      <ListCard id="cases" title={`${CASES}${failing > 0 ? `: ${failing} failing` : ''}`}>
        {pack.cases.length === 0 ? (
          <EmptyState title="No golden cases" body="This pack brings no cases to check." />
        ) : (
          <TableScroll label={CASES}>
            <table>
              <caption>
                {pack.status === 'active'
                  ? `${CASES}, on the register`
                  : `${CASES}, on the rows activating now would add`}
              </caption>
              <thead>
                <tr>
                  <th scope="col">Case</th>
                  <th scope="col">Result</th>
                </tr>
              </thead>
              <tbody>
                {pack.cases.map((c) => (
                  <tr key={c.name}>
                    <td>
                      {c.name} <span className={HINT}>({c.check})</span>
                    </td>
                    <td>
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge tone={c.pass ? 'success' : 'danger'}>
                          {c.pass ? 'Passes' : 'Fails'}
                        </Badge>
                        {!c.pass && <span>{caseText(c)}</span>}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableScroll>
        )}
      </ListCard>

      <ListCard id="rows" title={ROWS}>
        <TableScroll label={ROWS}>
          <table>
            <caption>{ROWS}</caption>
            <thead>
              <tr>
                <th scope="col">Setting</th>
                <th scope="col">Now → in the pack</th>
                <th scope="col">From</th>
                <th scope="col">Against the register</th>
                <th scope="col">Decision</th>
              </tr>
            </thead>
            <tbody>
              {pack.rows.map((row) => {
                const definition = byKey.get(row.key);
                const table = isTableRow(row);
                const label = table ? tableRowLabel(row) : (definition?.label ?? row.key);
                const valueText = (v: unknown) =>
                  table ? tableValueText(v) : rowValueText(definition, v);
                const family = familyText(row);
                const outcome = outcomeText(row, moment);
                const plan = plannedText(row, moment, valueText);
                const named = `${label}${row.scope !== 'default' ? ` (${row.scope})` : ''}`;
                return (
                  <tr key={row.id} id={row.id}>
                    <td>
                      <div className={cn(CELL, 'min-w-56')}>
                        <span>
                          {definition && !table ? (
                            <Link
                              href={`/settings/${groupSlug(definition.group)}#${row.key}`}
                              className={ROW_LINK}
                            >
                              {label}
                            </Link>
                          ) : (
                            <span className="font-medium">{label}</span>
                          )}
                          {row.scope !== 'default' && !table && (
                            <span className={HINT}> ({row.scope})</span>
                          )}
                        </span>
                        {family && (
                          <span className={HINT}>
                            {family}
                            {row.confidence === 'likely' && ', likely: to be confirmed'}
                          </span>
                        )}
                        <span className={HINT}>Citation: {row.citation}</span>
                      </div>
                    </td>
                    <td>
                      {row.current ? valueText(row.current.value) : 'None'} →{' '}
                      <strong className="font-semibold">{valueText(row.value)}</strong>
                    </td>
                    <td className="whitespace-nowrap">{moment(row.validFrom)}</td>
                    <td>
                      <div className={CELL}>
                        <span>{CHANGE_LABELS[row.change]}</span>
                        {row.conflicts.map((c) => (
                          <span key={c.rowId} className={HINT}>
                            Later value {valueText(c.value)} from {moment(c.validFrom)}
                          </span>
                        ))}
                      </div>
                    </td>
                    <td>
                      <div className={cn(CELL, 'min-w-56 items-start gap-1')}>
                        {row.decision === 'accept' ? (
                          <Badge tone="success">Accepted</Badge>
                        ) : row.decision === 'exclude' ? (
                          <Badge>Excluded</Badge>
                        ) : (
                          <Badge tone="warning">To decide</Badge>
                        )}
                        {outcome && <span className={HINT}>{outcome}</span>}
                        {plan && (
                          <span
                            className={
                              row.planned?.kind === 'late'
                                ? 'text-sm font-medium text-warning-fg'
                                : HINT
                            }
                          >
                            {plan}
                          </span>
                        )}
                        {moves.decide && (
                          <div className="mt-1 flex flex-wrap gap-2">
                            {row.decision !== 'accept' && !row.blocked && (
                              <DecideForm
                                pack={pack}
                                rowId={row.id}
                                decision="accept"
                                label={named}
                              >
                                Accept
                              </DecideForm>
                            )}
                            {row.decision !== 'exclude' && (
                              <DecideForm
                                pack={pack}
                                rowId={row.id}
                                decision="exclude"
                                label={named}
                              >
                                Exclude
                              </DecideForm>
                            )}
                          </div>
                        )}
                        {moves.decide && row.blocked && <p className={HINT}>{row.blocked}</p>}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </TableScroll>
      </ListCard>
    </Page>
  );
}
