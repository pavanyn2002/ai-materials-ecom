// Pieces the Settings console's pages share: a row's buttons for this viewer, a key's value in
// force per scope with where it came from and what is scheduled next, and the page shown when
// core-api cannot be reached. In the admin's look (TF-UI-31): small buttons in a row, a step
// that cannot be taken back asking again in place, the head and the flash of a rebuilt page.
import { Fragment, type ReactNode } from 'react';
import { HINT, OpsHead, Page, STEP_FORM, SUMMARY_CTA, cn } from '../../../components/ds';
import { Flash } from '../../../components/flash';
import type { Staff } from '../../../lib/server';
import {
  rowMoves,
  sourceText,
  valueText,
  type SettingDefinition,
  type SettingListing,
  type SettingRow,
} from '../../../lib/settings';
import { moment } from '../../../lib/orders';
import { settingNeedsPreview } from '../../../lib/previews';
import { activateSetting, rejectSetting, withdrawSetting } from './actions';
import { PendingButton } from './pending-button';
import { PreviewStep } from './previews/preview-step';

type Variant = 'primary' | 'secondary' | 'danger';

/**
 * Words for screen readers only. Kept on @brand/ui's class: the console's unit tests read the
 * buttons' markup with it (test/settings-console.test.tsx).
 */
// i18n-ignore: class names
const READER_ONLY = 'ui-visually-hidden';

/** One fact of a value in force: its label over its value. */
// i18n-ignore: class names
const FACT = 'flex min-w-0 flex-col gap-0.5';

/**
 * One step on a row, its button naming the setting for screen readers. A step that cannot be
 * taken back (`confirm`) opens a panel that says so first and asks again.
 */
function Step({
  action,
  id,
  returnTo,
  label,
  subject,
  variant,
  confirm,
}: {
  action: (form: FormData) => Promise<void>;
  id: string;
  returnTo: string;
  label: string;
  /** The setting and value it acts on, for screen readers beside the repeated label. */
  subject: string;
  variant: Variant;
  confirm?: ReactNode;
}) {
  const hidden = <span className={READER_ONLY}> {subject}</span>;
  const form = (
    <form action={action} className={confirm ? cn(STEP_FORM, 'mt-3 max-w-sm') : undefined}>
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="returnTo" value={returnTo} />
      {confirm && <p className="text-sm leading-relaxed text-ink">{confirm}</p>}
      <PendingButton size="sm" variant={variant}>
        {confirm ? `Yes, ${label.toLowerCase()}` : label}
        {hidden}
      </PendingButton>
    </form>
  );
  if (!confirm) return form;
  return (
    <details>
      <summary className={SUMMARY_CTA}>
        {label}…{hidden}
      </summary>
      {form}
    </details>
  );
}

/** Activate, reject or withdraw, as §3 and C5 allow this viewer; why not, for their own draft. */
export function RowActions({
  row,
  definition,
  staff,
  returnTo,
  now,
}: {
  row: SettingRow;
  definition: SettingDefinition;
  staff: Staff;
  returnTo: string;
  now: Date;
}) {
  const moves = rowMoves(row, definition, staff, now);
  const common = {
    id: row.id,
    returnTo,
    subject: `${definition.label}: ${valueText(definition.type, row.value)}`,
  };
  // §10.2: any draft may be previewed by a Customise reader; A6 asks it of money, tax and policy.
  const previews = row.status === 'draft' && staff.permissions.includes('customise:read');
  return (
    <div className="flex flex-wrap items-start gap-2">
      {previews && (
        <PreviewStep {...common} needed={moves.activate && settingNeedsPreview(definition)} />
      )}
      {moves.activate && (
        <Step
          {...common}
          action={activateSetting}
          label="Activate"
          variant="primary"
          confirm={
            row.validFrom
              ? `It applies from ${moment(row.validFrom)}. It cannot be undone; a later change is a new value.`
              : 'It applies at once. It cannot be undone; a later change is a new value.'
          }
        />
      )}
      {moves.reject && (
        <Step
          {...common}
          action={rejectSetting}
          label="Reject"
          variant="danger"
          confirm="The draft closes and the value in force stays. A rejected draft cannot be reopened."
        />
      )}
      {moves.withdraw && (
        <Step {...common} action={withdrawSetting} label="Withdraw" variant="secondary" />
      )}
      {moves.ownDraft && <p className={HINT}>You drafted this, so someone else activates it.</p>}
    </div>
  );
}

/** The value in force for each scope, its source, and the next scheduled change. */
export function InForce({
  definition,
  listing,
  me,
}: {
  definition: SettingDefinition;
  listing: SettingListing | undefined;
  me: string;
}) {
  const scopes = listing?.scopes ?? [];
  if (scopes.length === 0) {
    return (
      <p
        role="alert"
        className="rounded-control border border-warning-border bg-warning-bg px-3 py-2 text-sm text-warning-fg"
      >
        {definition.kind === 'statutory'
          ? 'No value is in force: a statutory value needs one.'
          : 'No value is in force.'}
      </p>
    );
  }
  return (
    <dl className="flex min-w-0 flex-col gap-3 text-sm">
      {scopes.map((s) => (
        <Fragment key={s.scope}>
          <div className={FACT}>
            <dt className="text-ink-muted">
              {s.scope === 'default' ? 'In force' : `In force for ${s.scope}`}
            </dt>
            <dd className="flex flex-col gap-0.5">
              <strong className="font-semibold text-ink">
                {valueText(definition.type, s.value)}
              </strong>
              <span className={HINT}>{sourceText(s, me)}</span>
            </dd>
          </div>
          {s.next && (
            <div className={FACT}>
              <dt className="text-ink-muted">Next change</dt>
              <dd className="text-ink">
                {valueText(definition.type, s.next.value)} from {moment(s.next.validFrom)}
              </dd>
            </div>
          )}
        </Fragment>
      ))}
    </dl>
  );
}

/** A page whose registry could not be read: unavailable, never "not found". */
export function Unavailable({ title }: { title: string }) {
  return (
    <Page>
      <OpsHead title={title} />
      <Flash error="settings_unavailable" />
    </Page>
  );
}
