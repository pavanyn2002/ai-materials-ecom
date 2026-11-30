// The Customise editors' look in the admin's style (TF-UI-31): the class names and the refusal
// box the draft forms share (the generic JSON form, custom fields, stage templates, approval
// policies). A long editor stays on its page: its groups are boxed fieldsets one under the other,
// a group's fields side by side from a tablet up, its buttons in a row. No hooks and no
// 'use client', so a server page and a client form may both use it.
import { Alert, cn, FIELDSET, LEGEND } from '../../../../components/ds';

/** An editor form: its heading, groups and fields one under the other, full width. */
// i18n-ignore: class names
export const EDITOR_FORM = 'flex min-w-0 flex-col gap-5';

/** An editor's heading (an h3 under the page's sections). */
// i18n-ignore: class names
export const EDITOR_TITLE = 'text-ink text-lg leading-snug font-semibold';

/** A top-level group (a rule, a stage): a box around its fieldset, so the legend sits inside. */
// i18n-ignore: class names
export const EDITOR_BOX = 'rounded-container border-border bg-surface min-w-0 border p-4 sm:p-5';

/** A group inside a group (an approver, a requirement): a rule on its start edge. */
// i18n-ignore: class names
export const EDITOR_NESTED = 'border-border min-w-0 border-s-4 ps-4';

/** A group's fieldset. */
// i18n-ignore: class names
export const EDITOR_FIELDSET = FIELDSET;

/** A top-level group's legend: a little larger than a field's label. */
// i18n-ignore: class names
export const EDITOR_LEGEND = cn(LEGEND, 'text-base');

/** A nested group's legend. */
// i18n-ignore: class names
export const EDITOR_SUBLEGEND = LEGEND;

/** Fields side by side: one column on a phone, two from a tablet, three on a wide screen. */
// i18n-ignore: class names
export const EDITOR_ROW =
  'grid min-w-0 grid-cols-1 items-start gap-3 sm:grid-cols-2 2xl:grid-cols-3';

/** A row of small buttons (move, add, remove). */
// i18n-ignore: class names
export const EDITOR_BUTTONS = 'flex flex-wrap items-center gap-2';

/** A list of groups (rules, stages), one under the other. */
// i18n-ignore: class names
export const EDITOR_STACK = 'flex min-w-0 flex-col gap-4';

/** A definition as JSON, wrapped in its box. */
// i18n-ignore: class names
export const JSON_BLOCK = 'text-ink font-mono text-xs break-words whitespace-pre-wrap';

/** What core-api refused, or what the editor would refuse before sending: one announced box. */
export function Problems({ title, problems }: { title: string; problems: readonly string[] }) {
  return (
    <Alert tone="danger" title={title}>
      {problems.length > 0 && (
        <ul className="mt-1 flex list-disc flex-col gap-0.5 ps-5">
          {problems.map((p) => (
            <li key={p}>{p}</li>
          ))}
        </ul>
      )}
    </Alert>
  );
}
