// Class names for native controls in the site's look (TF-UI-10, TF-UI-11; shared with Pro in
// TF-UI-20): forms that post without scripts stay plain `<input>`, `<select>` and `<button>`
// elements styled through the tokens' roles (ADR-0025). Values only, no components: a server
// component may use them, and so may a client one. Generic: yes.
import { button } from '../primitives/button-styles';
import { cn } from '../primitives/cn';

export type CtaTone = 'signal' | 'brand' | 'outline' | 'ghost' | 'danger';

/**
 * A call to action on a plain link or a native button. React Aria's hover and focus states are not
 * on these, so the hover is the element's own and the ring is keyboard only (WCAG 2.4.7).
 */
export const cta = (tone: CtaTone = 'signal', size: 'sm' | 'md' | 'lg' = 'lg') =>
  button({
    tone,
    size,
    className: cn(
      'focus-visible:ring-focus-ring focus-visible:ring-offset-surface cursor-pointer focus-visible:ring-3 focus-visible:ring-offset-2',
      'disabled:cursor-not-allowed disabled:opacity-50',
      tone === 'signal' && 'hover:bg-signal-hover',
      tone === 'brand' && 'hover:bg-brand-hover',
      tone === 'outline' && 'hover:bg-surface-sunken',
      tone === 'ghost' && 'hover:bg-surface-sunken',
      tone === 'danger' && 'hover:bg-danger-hover',
    ),
  });

/** A native text field, select or text area. `user-invalid` marks it only after the person tried. */
// i18n-ignore: class names
export const CONTROL =
  'border-border bg-surface text-ink placeholder:text-ink-subtle hover:border-border-strong focus-visible:border-focus focus-visible:ring-focus-ring user-invalid:border-danger-border disabled:bg-surface-sunken disabled:text-ink-muted min-h-11 w-full min-w-0 rounded-xl border px-3 py-2 text-base outline-none focus-visible:ring-3 sm:text-sm';

/** A label around its control: the words above, the control below. */
// i18n-ignore: class names
export const FIELD = 'text-ink flex min-w-0 flex-col gap-1.5 text-sm font-medium';

/** A short help line under a field, or beside a check box. */
// i18n-ignore: class names
export const HINT = 'text-ink-muted text-sm font-normal';

/** A check box or radio button with its words beside it. */
// i18n-ignore: class names
export const CHECK = 'text-ink flex items-start gap-3 text-sm leading-relaxed';

/** The box itself, in the brand's colour. */
// i18n-ignore: class names
export const CHECK_BOX = 'accent-brand mt-0.5 size-4 shrink-0';

/** A group of choices with its legend. */
// i18n-ignore: class names
export const FIELDSET = 'flex min-w-0 flex-col gap-3';

// i18n-ignore: class names
export const LEGEND = 'text-ink mb-1 text-sm font-semibold';

/** A file input: the picker button styled, the chosen file's name beside it. */
// i18n-ignore: class names
export const FILE_CONTROL =
  'text-ink-muted file:border-border file:bg-surface file:text-ink hover:file:bg-surface-sunken focus-visible:ring-focus-ring w-full rounded-xl text-sm outline-none file:mr-3 file:min-h-10 file:cursor-pointer file:rounded-xl file:border file:px-4 file:text-sm file:font-medium focus-visible:ring-3';

/** A message under a field or a form that something went wrong. */
// i18n-ignore: class names
export const FIELD_ERROR =
  'border-danger-border bg-danger-bg text-danger-fg rounded-xl border px-3 py-2 text-sm font-normal';

/** A text link in running copy. */
// i18n-ignore: class names
export const TEXT_LINK =
  'text-brand-ink font-medium underline underline-offset-4 hover:no-underline';
