// One configuration import (adaptability.md §10.1, §10.2; FG-11): the file's facts; each item
// against what is here (new, changed, a conflict with a change made here, or the same), with its
// field differences, its problems, what it names that is not here, whether a second person
// activates it, and its decision; the steps this viewer may take: accept or exclude each item (a
// conflict only after ticking that the change made here is replaced), preview the accepted drafts,
// activate the import in one step (never by its importer when it holds a two-person item), or
// discard it. In the console's look: the import's facts and steps in a panel, its items in a list.
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import type { ReactNode } from 'react';
import {
  CHECK,
  CHECK_BOX,
  CODE,
  Disclosure,
  Facts,
  HINT,
  ListCard,
  OpsHead,
  Page,
  Panel,
  STEP_FORM,
  SUMMARY_CTA,
  cn,
} from '../../../../../components/ds';
import { Flash, one, type SearchParams } from '../../../../../components/flash';
import { Badge, TableScroll } from '../../../../../components/kit';
import {
  CHANGE,
  decisionText,
  IMPORT_ID,
  IMPORT_STATE,
  importMoves,
  MAX_PREVIEW_DRAFTS,
  PACKAGES,
  previewDrafts,
  twoPersonItems,
  valueText,
  type ConfigImport,
  type ImportEntry,
} from '../../../../../lib/config-packages';
import { moment } from '../../../../../lib/orders';
import { coreApi } from '../../../../../lib/server';
import { who } from '../../../../../lib/settings';
import { attempt, requireCustomiseReader } from '../../data';
import { Unavailable } from '../../parts';
import { PendingButton } from '../../pending-button';
import { decideEntry, packageStep, previewImport } from '../actions';

export const metadata: Metadata = { title: 'Configuration import' };

const ITEMS = 'Items in this package';
// i18n-ignore: class names
const CELL = 'flex min-w-0 flex-col gap-0.5';

/** An import step's button; one that cannot be undone asks again first. */
function StepForm({
  id,
  step,
  label,
  variant,
  confirm,
}: {
  id: string;
  step: 'activate' | 'discard';
  label: string;
  variant: 'primary' | 'danger';
  confirm: string;
}) {
  return (
    <details>
      <summary className={SUMMARY_CTA}>{label}…</summary>
      <form action={packageStep} className={cn(STEP_FORM, 'mt-3 max-w-md')}>
        <input type="hidden" name="id" value={id} />
        <input type="hidden" name="step" value={step} />
        <p className="text-sm leading-relaxed text-ink">{confirm}</p>
        <PendingButton size="sm" variant={variant}>
          Yes, {label.toLowerCase()}
        </PendingButton>
      </form>
    </details>
  );
}

/** Accept or exclude one item; a conflict is accepted only with the box ticked. */
function DecideForms({ id, entry }: { id: string; entry: ImportEntry }) {
  const named = `${entry.kind} ${entry.key}`;
  const form = (decision: 'accept' | 'exclude', children: ReactNode) => (
    <form action={decideEntry} className="flex flex-col items-start gap-1">
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="entryId" value={entry.id} />
      <input type="hidden" name="decision" value={decision} />
      {decision === 'accept' && entry.change === 'conflict' ? (
        <label className={CHECK}>
          <input
            type="checkbox"
            name="confirmConflict"
            value="yes"
            required
            className={CHECK_BOX}
          />
          <span>Replace the change made here</span>
        </label>
      ) : null}
      <PendingButton size="sm" variant="secondary">
        {children}
        <span className="sr-only"> {named}</span>
      </PendingButton>
    </form>
  );
  const acceptable =
    entry.decision !== 'accepted' && entry.change !== 'unchanged' && entry.problems.length === 0;
  return (
    <div className="mt-1 flex flex-wrap items-start gap-2">
      {acceptable ? form('accept', 'Accept') : null}
      {entry.decision !== 'excluded' ? form('exclude', 'Exclude') : null}
    </div>
  );
}

function Difference({ entry }: { entry: ImportEntry }) {
  const changes = entry.diff.changes;
  if (changes.length === 0) return null;
  return (
    <Disclosure summary={`${changes.length} field ${changes.length === 1 ? 'change' : 'changes'}`}>
      <ul className="flex flex-col gap-1 text-xs">
        {changes.map((c) => (
          <li key={c.path}>
            <code className={CODE}>{c.path}</code>: {valueText(c.before)} → {valueText(c.after)}
          </li>
        ))}
        {entry.diff.truncated ? <li className={HINT}>More changes than shown.</li> : null}
      </ul>
    </Disclosure>
  );
}

function EntryRow({
  imp,
  entry,
  decide,
  me,
}: {
  imp: ConfigImport;
  entry: ImportEntry;
  decide: boolean;
  me: string;
}) {
  const change = CHANGE[entry.change];
  return (
    <tr id={`entry-${entry.id}`} data-slot="config-entry">
      <td>
        <div className={cn(CELL, 'min-w-56')}>
          <code className={CODE}>{entry.kind}</code>
          <span className="font-medium break-all">{entry.key}</span>
          <span className={HINT}>
            Revision {entry.revision}
            {entry.local ? `; here ${entry.local.revision ?? 'a value'}` : '; not here'}
          </span>
        </div>
      </td>
      <td>
        <div className={CELL}>
          <Badge tone={change.tone}>{change.text}</Badge>
          {entry.reason ? <span className={HINT}>{entry.reason}</span> : null}
          <Difference entry={entry} />
        </div>
      </td>
      <td>
        <div className={CELL}>
          {entry.twoPerson ? <Badge tone="warning">Second person</Badge> : null}
          {entry.environmentSpecific ? (
            <span className={HINT}>This environment’s own: stays a draft to check here.</span>
          ) : null}
          {entry.problems.map((p) => (
            <span key={p} className="text-sm text-danger-fg">
              {p}
            </span>
          ))}
          {entry.unmet.map((u) => (
            <span key={`${u.kind}:${u.key}`} className={HINT}>
              Names {u.kind} {u.key}, not here
            </span>
          ))}
        </div>
      </td>
      <td>
        <div className={cn(CELL, 'min-w-48 items-start gap-1')}>
          <Badge tone={entry.decision === 'accepted' ? 'success' : 'neutral'}>
            {decisionText(entry)}
          </Badge>
          {entry.decidedBy && entry.decidedAt ? (
            <span className={HINT}>
              {who(entry.decidedBy, me)}, {moment(entry.decidedAt)}
            </span>
          ) : null}
          {decide ? <DecideForms id={imp.id} entry={entry} /> : null}
        </div>
      </td>
    </tr>
  );
}

function importFacts(imp: ConfigImport, me: string) {
  const facts: { key: string; label: ReactNode; value: ReactNode }[] = [
    { key: 'package', label: 'Package', value: `${imp.packageId}, version ${imp.packageVersion}` },
    {
      key: 'from',
      label: 'Exported',
      value: `${imp.environment}, release ${imp.release}, ${moment(imp.producedAt)}`,
    },
    { key: 'kinds', label: 'Kinds', value: imp.kinds.join(', ') },
    {
      key: 'imported',
      label: 'Imported',
      value: `${who(imp.importedBy, me)}, ${moment(imp.importedAt)}`,
    },
    { key: 'file', label: 'File', value: <code className={CODE}>SHA-256 {imp.sha256}</code> },
  ];
  if (imp.activatedBy && imp.activatedAt) {
    facts.push({
      key: 'activated',
      label: 'Activated',
      value: `${who(imp.activatedBy, me)}, ${moment(imp.activatedAt)}`,
    });
  }
  if (imp.closedBy && imp.closedAt && imp.status === 'discarded') {
    facts.push({
      key: 'closed',
      label: 'Discarded',
      value: `${who(imp.closedBy, me)}, ${moment(imp.closedAt)}`,
    });
  }
  return facts;
}

export default async function ConfigImportPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: SearchParams;
}) {
  const staff = await requireCustomiseReader();
  const [{ id }, query] = await Promise.all([params, searchParams]);
  if (!IMPORT_ID.test(id)) notFound();
  const read = await attempt(() =>
    coreApi(staff.token).GET('/admin/customise/packages/{id}', { params: { path: { id } } }),
  );
  if (read.error === 'NOT_FOUND') notFound();
  const imp = read.data;
  if (!imp) return <Unavailable title="Configuration import" />;
  const moves = importMoves(imp, staff);
  const state = IMPORT_STATE[imp.status];
  const second = twoPersonItems(imp).length;
  const drafts = previewDrafts(imp).length;

  return (
    <Page>
      <OpsHead
        back={{ href: PACKAGES, label: 'Configuration packages' }}
        title={`${imp.packageId} v${imp.packageVersion}`}
        eyebrow={<Badge tone={state.tone}>{state.text}</Badge>}
      />
      <Flash notice={one(query.notice)} error={one(query.error)} />
      <Panel id="import" title="This import">
        <Facts items={importFacts(imp, staff.userId)} />
        {imp.status === 'open' ? (
          <p className={HINT}>
            {second > 0
              ? `${second} accepted ${second === 1 ? 'item needs' : 'items need'} a second person: another admin who may activate configuration activates the import, never its importer.`
              : 'No accepted item needs a second person: whoever may manage Customise activates it.'}{' '}
            Money, tax and policy changes also need a preview from the last 24 hours.
          </p>
        ) : null}
        {moves.activate || moves.discard || moves.preview ? (
          <div className="flex flex-wrap items-start gap-2 border-t border-border pt-4">
            {moves.preview ? (
              <form action={previewImport}>
                <input type="hidden" name="id" value={imp.id} />
                <PendingButton size="sm" variant="secondary">
                  Preview the {drafts} accepted {drafts === 1 ? 'draft' : 'drafts'}
                </PendingButton>
              </form>
            ) : null}
            {moves.activate ? (
              <StepForm
                id={imp.id}
                step="activate"
                label="Activate"
                variant="primary"
                confirm="Every accepted item that is not this environment’s own comes into force now, in one step; if any is refused, nothing changes. It cannot be undone here: roll back a version on the Versions page."
              />
            ) : null}
            {moves.discard ? (
              <StepForm
                id={imp.id}
                step="discard"
                label="Discard the import"
                variant="danger"
                confirm="Its drafts are withdrawn and nothing changes. Import the file again to start over."
              />
            ) : null}
          </div>
        ) : null}
        {moves.activateBlocked ? <p className={HINT}>{moves.activateBlocked}</p> : null}
        {imp.status === 'open' && drafts > MAX_PREVIEW_DRAFTS ? (
          <p className={HINT}>
            More than {MAX_PREVIEW_DRAFTS} drafts: preview them one by one on Approvals.
          </p>
        ) : null}
      </Panel>
      <ListCard id="items" title={ITEMS}>
        <TableScroll label={ITEMS}>
          <table>
            <caption>{ITEMS}</caption>
            <thead>
              <tr>
                <th scope="col">Item</th>
                <th scope="col">Against what is here</th>
                <th scope="col">Needs</th>
                <th scope="col">Decision</th>
              </tr>
            </thead>
            <tbody>
              {imp.entries.map((entry) => (
                <EntryRow
                  key={entry.id}
                  imp={imp}
                  entry={entry}
                  decide={moves.decide}
                  me={staff.userId}
                />
              ))}
            </tbody>
          </table>
        </TableScroll>
      </ListCard>
    </Page>
  );
}
