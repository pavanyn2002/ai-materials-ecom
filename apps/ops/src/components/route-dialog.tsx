// The admin's list-and-modal pattern (TF-UI-31): a master's "Add" or "Edit" form in a dialog over
// its list. The dialog's state is the page's URL (lib/dialog.ts), so it is server-rendered: the
// link that opens it is a plain link (it works before hydration and without script), and a form's
// action closes it by redirecting to the list with its outcome. Without script it shows as a panel
// over a dimmed page with a Close link; DialogEnhancer then makes it modal (the page behind inert,
// focus kept inside, Escape and a click outside close it, focus back on the link that opened it).
import Link from 'next/link';
import type { ReactNode } from 'react';
import { DialogEnhancer } from './dialog-enhancer';
import { cn, opsCta, type CtaTone } from './ds';
import { Button } from './kit';

const WIDTH = { md: 'sm:max-w-lg', lg: 'sm:max-w-3xl' } as const;

/**
 * The link that opens a dialog: a button-like link at the admin's sizes. `dialog` is the key it
 * opens, so focus returns to it when the dialog closes.
 */
export function DialogLink({
  href,
  dialog,
  tone = 'brand',
  size = 'md',
  label,
  children,
}: {
  href: string;
  dialog: string;
  tone?: CtaTone;
  size?: 'sm' | 'md' | 'lg';
  /** An accessible name when the visible words alone are ambiguous in a row ("Edit Pune"). */
  label?: string;
  children: ReactNode;
}) {
  return (
    // Replaces the list's entry, as Close does: Back after a dialog leaves the page.
    <Link
      href={href}
      replace
      scroll={false}
      aria-haspopup="dialog"
      aria-label={label}
      data-dialog-trigger={dialog}
      className={opsCta(tone, size)}
    >
      {children}
    </Link>
  );
}

/**
 * The dialog: its title and a line about it, its body (a form, usually), and a Close link back to
 * `closeHref`. Render it only while the URL names it.
 */
export function RouteDialog({
  dialog,
  title,
  description,
  closeHref,
  closeLabel = 'Close',
  size = 'md',
  children,
}: {
  /** The key the URL names (`edit:hyderabad`); its trigger takes the focus back on close. */
  dialog: string;
  title: ReactNode;
  description?: ReactNode;
  closeHref: string;
  closeLabel?: string;
  size?: keyof typeof WIDTH;
  children: ReactNode;
}) {
  // From the key, not a render counter: the enhancer finds it by this id after a soft navigation.
  const id = `dialog-${dialog.replace(/[^A-Za-z0-9_-]/g, '_')}`;
  const titleId = `${id}-title`;
  const descriptionId = description ? `${id}-description` : undefined;
  return (
    <div
      data-ds
      data-slot="dialog-layer"
      className="fixed inset-0 z-50 flex items-end justify-center bg-ink/40 has-[dialog:modal]:bg-transparent has-[dialog:not([open])]:hidden sm:items-center sm:p-4"
    >
      <dialog
        open
        id={id}
        data-slot="dialog"
        data-dialog={dialog}
        aria-labelledby={titleId}
        aria-describedby={descriptionId}
        className={cn(
          // In the dimmed layer without script (a sheet at a phone's foot); once modal, fixed in the
          // top layer and centred by the browser. Either way it holds its Close link's position.
          'relative m-0 max-h-[90dvh] w-full overflow-auto rounded-t-container border border-border bg-surface p-0 text-ink shadow-overlay sm:rounded-container',
          'backdrop:bg-ink/40 [&:modal]:fixed [&:modal]:m-auto [&:modal]:rounded-container',
          WIDTH[size],
        )}
      >
        <div className="flex flex-col gap-1 px-5 pe-14 pt-5 sm:px-6 sm:pe-16 sm:pt-6">
          <h2 id={titleId} className="text-lg leading-snug font-semibold text-ink">
            {title}
          </h2>
          {description ? (
            <p id={descriptionId} className="text-sm leading-relaxed text-ink-muted">
              {description}
            </p>
          ) : null}
        </div>
        <div className="flex min-w-0 flex-col gap-4 px-5 pt-4 pb-5 sm:px-6 sm:pb-6">{children}</div>
        {/* Last in the order, so the first field takes the focus; first on screen, top right. */}
        <Link
          href={closeHref}
          replace
          scroll={false}
          data-slot="dialog-close"
          className={cn(opsCta('ghost', 'sm'), 'absolute end-3 top-3')}
        >
          {closeLabel}
        </Link>
        <DialogEnhancer dialogId={id} dialog={dialog} closeHref={closeHref} />
      </dialog>
    </div>
  );
}

/** A dialog's form: its fields full width, one under the other, its actions last. */
// i18n-ignore: class names
export const DIALOG_FORM = 'flex min-w-0 flex-col gap-4';

/**
 * A dialog form's footer, as the admin's: Cancel (back to the list) and the form's submit button
 * (`children`), on the right from a tablet up and the submit on top on a phone.
 */
export function DialogActions({
  closeHref,
  cancelLabel = 'Cancel',
  children,
}: {
  closeHref: string;
  cancelLabel?: string;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-col-reverse gap-2 border-t border-border pt-4 sm:flex-row sm:justify-end">
      <Link href={closeHref} replace scroll={false} className={opsCta('outline')}>
        {cancelLabel}
      </Link>
      {children}
    </div>
  );
}

/**
 * A form's submit button: in a dialog's footer beside its Cancel link when the form is in one
 * (`closeHref`), else on its own under the fields.
 */
export function FormSubmit({
  closeHref,
  children,
}: {
  closeHref?: string | undefined;
  children: ReactNode;
}) {
  const button = (
    <Button type="submit" className={closeHref ? undefined : 'self-start'}>
      {children}
    </Button>
  );
  return closeHref ? <DialogActions closeHref={closeHref}>{button}</DialogActions> : button;
}

export type { CtaTone };
