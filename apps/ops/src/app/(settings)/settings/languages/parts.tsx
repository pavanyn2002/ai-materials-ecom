// Pieces the Languages pages share: a language's status in words, its status steps for this viewer,
// and a change of the list waiting for its second person, with what it changes and the steps
// the settings console offers on it.
// In the admin's look (TF-UI-40): the kit's badges, the steps as small buttons in a row, and a
// change waiting in a warning alert.
import type { LanguageEntry, LanguageStatus } from '@platform/contracts/locales';
import { Alert, HINT, STEP_FORM, cn } from '../../../../components/ds';
import { Badge } from '../../../../components/kit';
import type { Staff } from '../../../../lib/server';
import {
  LANGUAGE_STATUS,
  languageName,
  listChanges,
  type LanguageMoves,
} from '../../../../lib/languages';
import { moment } from '../../../../lib/orders';
import { who, type SettingDefinition, type SettingRow } from '../../../../lib/settings';
import { RowActions } from '../parts';
import { PendingButton } from '../pending-button';
import { setLanguageStatus } from './actions';

export function StatusBadge({ status }: { status: LanguageStatus }) {
  const { label, tone } = LANGUAGE_STATUS[status];
  return <Badge tone={tone}>{label}</Badge>;
}

const STEPS = [
  { move: 'live', status: 'live', label: 'Make live', variant: 'primary' },
  { move: 'draft', status: 'draft', label: 'Back to draft', variant: 'secondary' },
  { move: 'hide', status: 'hidden', label: 'Hide', variant: 'secondary' },
] as const;

/** The status steps a language offers; each drafts a new list for a second person. */
export function StatusSteps({
  entry,
  moves,
  returnTo,
}: {
  entry: Pick<LanguageEntry, 'code' | 'endonym'>;
  moves: LanguageMoves;
  returnTo: string;
}) {
  const name = languageName(entry.code, entry.endonym);
  const shown = STEPS.filter((s) => moves[s.move]);
  if (shown.length === 0 && !moves.liveBlocked) return null;
  return (
    <div className="flex flex-wrap items-center gap-2">
      {shown.map((s) => (
        <form key={s.move} action={setLanguageStatus}>
          <input type="hidden" name="code" value={entry.code} />
          <input type="hidden" name="status" value={s.status} />
          <input type="hidden" name="returnTo" value={returnTo} />
          <PendingButton size="sm" variant={s.variant}>
            {s.label}
            <span className="sr-only"> {name}</span>
          </PendingButton>
        </form>
      ))}
      {moves.liveBlocked && <p className={HINT}>{moves.liveBlocked}</p>}
    </div>
  );
}

/** Changes of the list waiting for a second person: what each changes, who drafted it, its steps. */
export function WaitingChanges({
  drafts,
  value,
  definition,
  staff,
  returnTo,
  now,
}: {
  drafts: readonly SettingRow[];
  /** The list in force, to say what each draft changes. */
  value: unknown;
  definition: SettingDefinition;
  staff: Staff;
  returnTo: string;
  now: Date;
}) {
  if (drafts.length === 0) return null;
  return (
    <Alert
      tone="warning"
      title={
        drafts.length === 1
          ? 'A change of the list waits for a second person.'
          : `${drafts.length} changes of the list wait for a second person.`
      }
    >
      <p>The list in force stays until one is activated.</p>
      {drafts.map((row) => {
        const changes = listChanges(value, row.value);
        return (
          <div key={row.id} className={cn(STEP_FORM, 'mt-3 border-t border-warning-border pt-3')}>
            <ul className="flex list-disc flex-col gap-1 ps-5">
              {(changes.length > 0 ? changes : ['No language changes']).map((c) => (
                <li key={c}>{c}</li>
              ))}
            </ul>
            <p>
              Drafted by {who(row.createdBy, staff.userId)}, {moment(row.createdAt)}
            </p>
            <RowActions
              row={row}
              definition={definition}
              staff={staff}
              returnTo={returnTo}
              now={now}
            />
          </div>
        );
      })}
    </Alert>
  );
}
