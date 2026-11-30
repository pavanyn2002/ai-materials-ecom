// Ops' building blocks in the admin's look (TF-UI-30, F-7): @brand/site-ui's page blocks on the
// console surface (blue and slate, `data-surface="console"`), the ones that link bound to
// `next/link`, and the admin's denser sizes: a 2xl page title with its counts and actions on the
// right, 36 px controls, and lists in a white card with a toolbar over the table and a pager under it
// (ListCard). Each block is a server component and a `data-ds` root; legacy markup
// never goes inside one (legacy-base.css). They hold no words of their own.
import {
  HINT,
  RecordList as BaseRecordList,
  ViewSwitch as BaseViewSwitch,
  cn,
  cta,
  type CtaTone,
} from '@brand/site-ui';
import Link from 'next/link';
import type { ComponentProps, ReactNode } from 'react';

export {
  Actions,
  Alert,
  Badge,
  Bullets,
  CHECK,
  CHECK_BOX,
  CHOICE_INPUT,
  CHOICE_PILL,
  DataTable,
  Disclosure,
  EmptyState,
  FIELD,
  FIELDSET,
  FIELD_ERROR,
  FILE_CONTROL,
  Facts,
  HINT,
  LEGEND,
  LegacyPanel,
  ListCard,
  Muted,
  Page,
  Panel,
  Steps,
  Surface,
  TABLE,
  TEXT_LINK,
  TableBox,
  Thread,
  ThreadMessage,
  cn,
  type BadgeProps,
  type DataTableColumn,
  type RecordRow,
  type StepItem,
} from '@brand/site-ui';

/** One figure in a page's head: a count and what it counts. */
export interface HeadCount {
  key: string;
  value: ReactNode;
  label: ReactNode;
}

/**
 * An Ops page's head, as the admin's: the way back, the title, a line about it, its counts, and its
 * actions on the right on a wide screen. `data-slot="page-head"` and `data-slot="head-counts"` are
 * the tests' hooks.
 */
export function OpsHead({
  back,
  eyebrow,
  title,
  lede,
  meta,
  counts,
  actions,
  children,
}: {
  back?: { href: string; label: ReactNode };
  /** A short label beside the title: a status or a kind. */
  eyebrow?: ReactNode;
  title: ReactNode;
  lede?: ReactNode;
  /** Facts about the record, in one muted line under the title. */
  meta?: ReactNode;
  counts?: readonly HeadCount[] | undefined;
  /** Links or buttons on the right. */
  actions?: ReactNode;
  /** Anything else under the words: a view switch, a status line. */
  children?: ReactNode;
}) {
  return (
    <header
      data-ds
      data-slot="page-head"
      className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between"
    >
      <div className="flex min-w-0 flex-col items-start gap-1.5">
        {back ? (
          <Link
            href={back.href}
            className="rounded-sm text-sm font-medium text-brand-ink underline-offset-4 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-focus-ring"
          >
            {/* The arrow is part of the name, as the legacy crumbs' was ("← Lead inbox"). */}←{' '}
            {back.label}
          </Link>
        ) : null}
        <div className="flex max-w-full flex-wrap items-center gap-x-3 gap-y-1">
          <h1 className="text-2xl leading-tight font-bold tracking-tight [overflow-wrap:anywhere] text-ink">
            {title}
          </h1>
          {eyebrow}
        </div>
        {meta ? <p className="text-sm text-ink-muted">{meta}</p> : null}
        {lede ? (
          <p className="max-w-3xl text-sm leading-relaxed text-pretty text-ink-muted">{lede}</p>
        ) : null}
        {children}
      </div>
      {counts?.length || actions ? (
        <div className="flex shrink-0 flex-wrap items-end gap-x-6 gap-y-3">
          {counts?.length ? (
            <p
              data-slot="head-counts"
              className="flex flex-wrap gap-x-5 gap-y-1 text-sm text-ink-muted"
            >
              {counts.map((count) => (
                <span key={count.key} className="inline-flex items-baseline gap-1.5">
                  <strong className="text-xl font-semibold text-ink tabular-nums">
                    {count.value}
                  </strong>{' '}
                  {count.label}
                </span>
              ))}
            </p>
          ) : null}
          {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
        </div>
      ) : null}
    </header>
  );
}

/** Older and newer pages of a list read by cursor: links, so the page is in the URL. */
export function Pager({
  label,
  links,
}: {
  /** The landmark's name, e.g. "Inbox pages". */
  label: string;
  links: readonly { key: string; href: string; label: ReactNode }[];
}) {
  if (links.length === 0) return null;
  return (
    <nav data-ds aria-label={label} className="flex flex-wrap items-center gap-2">
      {links.map((link) => (
        <Link key={link.key} href={link.href} className={opsCta('outline', 'sm')}>
          {link.label}
        </Link>
      ))}
    </nav>
  );
}

/** Records to open: each row one link, its state on the right. */
export function RecordList(props: Omit<ComponentProps<typeof BaseRecordList>, 'link'>) {
  return <BaseRecordList link={Link} {...props} />;
}

/**
 * One decision in a queue's preview or on a record: its name, what it does, and its form, under a
 * hairline. `id` is the heading's id and names the section.
 */
export function DecisionStep({
  id,
  title,
  hint,
  children,
}: {
  id: string;
  title: ReactNode;
  hint?: ReactNode | undefined;
  children: ReactNode;
}) {
  return (
    <section
      data-ds
      aria-labelledby={id}
      className="flex flex-col gap-3 border-t border-border pt-4"
    >
      <div className="flex flex-col gap-1">
        <h3 id={id} className={SECTION_TITLE}>
          {title}
        </h3>
        {hint ? <p className={HINT}>{hint}</p> : null}
      </div>
      {children}
    </section>
  );
}

/**
 * One step on a record's page, in a stack that draws the hairlines between steps: the section has
 * `id` as its anchor (a refusal comes back to it) and its heading is `${id}-title`.
 */
export function RecordStep({
  id,
  title,
  hint,
  children,
}: {
  id: string;
  title: ReactNode;
  hint?: ReactNode | undefined;
  children: ReactNode;
}) {
  return (
    <section
      data-ds
      id={id}
      aria-labelledby={`${id}-title`}
      className="flex min-w-0 scroll-mt-6 flex-col gap-3"
    >
      <div className="flex flex-col gap-1">
        <h3 id={`${id}-title`} className={SUB_TITLE}>
          {title}
        </h3>
        {hint ? <p className={HINT}>{hint}</p> : null}
      </div>
      {children}
    </section>
  );
}

/** Two or three ways to see one page, as links; the one shown is current. */
export function ViewSwitch(props: Omit<ComponentProps<typeof BaseViewSwitch>, 'link'>) {
  return <BaseViewSwitch link={Link} {...props} />;
}

/**
 * A call to action on a plain link or a native button at the admin's sizes: 36 px (`md`), 32 px
 * inside a row or a toolbar (`sm`), 40 px for a page's one main action (`lg`).
 */
export const opsCta = (tone: CtaTone = 'brand', size: 'sm' | 'md' | 'lg' = 'md') =>
  cn(cta(tone, size === 'lg' ? 'md' : 'sm'), size === 'md' && 'min-h-9 px-4', 'no-underline');

/** A native text field, select or text area at the admin's 36 px. */
// i18n-ignore: class names
export const OPS_CONTROL =
  'border-border bg-surface text-ink placeholder:text-ink-subtle hover:border-border-strong focus-visible:border-focus focus-visible:ring-focus-ring user-invalid:border-danger-border disabled:bg-surface-sunken disabled:text-ink-muted rounded-control min-h-9 w-full min-w-0 border px-3 py-1.5 text-sm shadow-xs outline-none focus-visible:ring-3';

/** A select or field inside a toolbar: a fixed width, so a long option never widens the row. */
// i18n-ignore: class names
export const TOOLBAR_FIELD =
  'text-ink flex w-full min-w-0 flex-col gap-1 text-sm font-medium sm:w-56';

/** A heading of a part of a page that is not a `Panel`. */
// i18n-ignore: class names
export const SECTION_TITLE = 'text-ink text-lg leading-snug font-semibold';

/** A heading inside a card or a panel (an h3 under the panel's h2). */
// i18n-ignore: class names
export const SUB_TITLE = 'text-ink text-base leading-snug font-semibold';

/** A form of one step: its fields one under the other, the button last. */
// i18n-ignore: class names
export const STEP_FORM = 'flex flex-col items-start gap-3';

/**
 * A record's page: its main column, and from `xl` a 24rem side column of steps and facts beside
 * it (one column below). Each column is a `RECORD_COLUMN`.
 */
// i18n-ignore: class names
export const RECORD_LAYOUT =
  'grid min-w-0 grid-cols-1 items-start gap-6 xl:grid-cols-[minmax(0,1fr)_24rem]';

/** One column of a `RECORD_LAYOUT`: its blocks one under the other. */
// i18n-ignore: class names
export const RECORD_COLUMN = 'flex min-w-0 flex-col gap-6';

/** A `<summary>` that looks like a small secondary button (opens a step's form in place). */
// i18n-ignore: class names
export const SUMMARY_CTA = cn(
  opsCta('outline', 'sm'),
  'w-fit list-none [&::-webkit-details-marker]:hidden',
);

/**
 * Space under a block that a legacy page (not yet rebuilt, inside no `data-ds` root) hosts; a
 * rebuilt page's grid spaces its blocks itself.
 */
// i18n-ignore: class names
export const LEGACY_GAP = '[&:not([data-ds]_*)]:mb-4';

/** A key on the keyboard, in running text. */
// i18n-ignore: class names
export const KBD =
  'border-border-strong bg-surface text-ink inline-block min-w-[1.4em] rounded-sm border border-b-2 px-1 text-center font-mono text-xs';

/** An identifier or code in running text. */
// i18n-ignore: class names
export const CODE = 'bg-surface-sunken text-ink rounded-sm px-1 py-0.5 font-mono text-xs break-all';

/** A text link inside a table cell or a list. */
// i18n-ignore: class names
export const ROW_LINK =
  'text-brand-ink focus-visible:ring-focus-ring rounded-sm font-medium underline-offset-4 outline-none hover:underline focus-visible:ring-3';

/** A table row marked `data-flagged` (withheld, needs a look): a warning wash and a start rule. */
// i18n-ignore: class names
export const FLAGGED_ROW =
  '[&[data-flagged]>td]:bg-warning-bg [&[data-flagged]>td:first-child]:shadow-[inset_4px_0_0_var(--color-warning-border)]';

export type { CtaTone };
