// Page building blocks in the site's look (TF-UI-11, shared with Pro in TF-UI-20): a page's head with
// its way back, white panels on the cream page, a key-and-value list, tables, record lists, steps,
// disclosures and a conversation, on the tokens' roles (ADR-0025). Each is a server component (no
// hooks, no 'use client') and a `data-ds` root, so Tailwind's preflight stands inside it; legacy
// markup never goes inside one (legacy-base.css). They hold no words of their own: every heading and
// line comes from the page. A block that links takes the app's link component (`next/link`), a plain
// anchor by default, as the chrome does. Generic: yes.
import { PlainLink, type ChromeLinkComponent } from '../chrome/nav';
import { cn } from '../primitives/cn';
import { Badge, type BadgeProps } from '../primitives/layout';
import type { ComponentPropsWithoutRef, ReactNode } from 'react';

/** A page: its sections one under the other, a reading width when narrow. */
export function Page({
  narrow = false,
  hostsLegacy = false,
  className,
  children,
}: {
  /** Forms and single records read best at about 44 rem. */
  narrow?: boolean;
  /**
   * The page still shows an @brand/ui component not yet rebuilt: the page is then no `data-ds`
   * root, each rebuilt block is its own, and the legacy one sits in a `LegacyPanel`.
   */
  hostsLegacy?: boolean;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div
      data-ds={hostsLegacy ? undefined : true}
      className={cn(
        // One column the page's width: a wide table scrolls in its own box instead (TF-UI-03).
        'grid min-w-0 grid-cols-[minmax(0,1fr)] gap-6 sm:gap-8',
        narrow && 'max-w-3xl',
        className,
      )}
    >
      {children}
    </div>
  );
}

/** The page's head: the way back, the title (Poppins), a line about it, and what it offers. */
export function PageHead({
  link: LinkTo = PlainLink,
  back,
  eyebrow,
  title,
  lede,
  meta,
  children,
}: {
  /** The app's link component (`next/link`); a plain anchor by default. */
  link?: ChromeLinkComponent;
  back?: { href: string; label: ReactNode };
  /** A short label above the title when there is no way back (a status, a kind). */
  eyebrow?: ReactNode;
  title: ReactNode;
  lede?: ReactNode;
  /** Facts about the record, in one muted line under the title. */
  meta?: ReactNode;
  /** A view switch or an action, under the words. */
  children?: ReactNode;
}) {
  return (
    <header data-ds className="flex flex-col items-start gap-3">
      {back ? (
        <LinkTo
          href={back.href}
          className="text-brand-ink focus-visible:ring-focus-ring inline-flex items-center gap-1 rounded-sm text-sm font-semibold underline-offset-4 outline-none hover:underline focus-visible:ring-3"
        >
          <span aria-hidden="true">←</span>
          {back.label}
        </LinkTo>
      ) : null}
      {eyebrow ? (
        <p
          data-slot="eyebrow"
          className="bg-brand-soft text-brand-ink rounded-full px-3 py-1 text-xs font-semibold tracking-wide uppercase"
        >
          {eyebrow}
        </p>
      ) : null}
      <h1 className="font-heading text-ink max-w-full text-3xl leading-tight font-bold tracking-tight text-balance [overflow-wrap:anywhere] sm:text-4xl">
        {title}
      </h1>
      {meta ? <p className="text-ink-muted text-sm">{meta}</p> : null}
      {lede ? (
        <p className="text-ink-muted max-w-2xl text-base leading-relaxed text-pretty">{lede}</p>
      ) : null}
      {children}
    </header>
  );
}

export type PanelProps = Omit<ComponentPropsWithoutRef<'section'>, 'title'> & {
  /** The section's id (a link's `#anchor`); its heading is `${id}-title` and labels it. */
  id: string;
  title: ReactNode;
  lede?: ReactNode;
  /** `raised` for the page's one next step; `plain` for a group with no surface of its own. */
  tone?: 'surface' | 'raised' | 'plain';
  level?: 2 | 3;
  /** A link or button beside the heading on wide screens. */
  action?: ReactNode;
};

/** A titled group of content: a white surface on the cream page. */
export function Panel({
  id,
  title,
  lede,
  tone = 'surface',
  level = 2,
  action,
  className,
  children,
  ...props
}: PanelProps) {
  const Heading = level === 2 ? 'h2' : 'h3';
  return (
    <section
      data-ds
      id={id}
      aria-labelledby={`${id}-title`}
      {...props}
      className={cn(
        'flex min-w-0 flex-col gap-4',
        tone !== 'plain' && 'rounded-container border-border bg-surface border p-5 sm:p-6',
        tone === 'raised' && 'border-brand shadow-raised border-l-4',
        className,
      )}
    >
      <div className="flex flex-col gap-1 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <Heading
            id={`${id}-title`}
            className={cn(
              'font-heading text-ink leading-snug font-semibold',
              level === 2 ? 'text-lg sm:text-xl' : 'text-base',
            )}
          >
            {title}
          </Heading>
          {lede ? <p className="text-ink-muted text-sm leading-relaxed">{lede}</p> : null}
        </div>
        {/* Never more than 60% of the row: a wide action wraps and the heading keeps its words. */}
        {action ? <div className="shrink-0 sm:max-w-[60%]">{action}</div> : null}
      </div>
      {children}
    </section>
  );
}

/**
 * A `Panel` whose body holds legacy markup (an @brand/ui component not yet rebuilt): the same
 * surface and heading, but no `data-ds` root, so the browser's defaults stand inside it as the
 * legacy markup expects (legacy-base.css). The utilities on its own elements still win.
 */
export function LegacyPanel({
  id,
  title,
  lede,
  children,
}: {
  id: string;
  title: ReactNode;
  lede?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section
      id={id}
      aria-labelledby={`${id}-title`}
      className="rounded-container border-border bg-surface m-0 flex min-w-0 flex-col gap-4 border p-5 sm:p-6"
    >
      <h2
        id={`${id}-title`}
        className="font-heading text-ink m-0 text-lg leading-snug font-semibold sm:text-xl"
      >
        {title}
      </h2>
      {lede ? <p className="text-ink-muted m-0 text-sm leading-relaxed">{lede}</p> : null}
      <div className="min-w-0">{children}</div>
    </section>
  );
}

/** A white surface with no heading of its own: a form, or a record's body. */
export function Surface({ className, ...props }: ComponentPropsWithoutRef<'div'>) {
  return (
    <div
      data-ds
      {...props}
      className={cn(
        'rounded-container border-border bg-surface flex min-w-0 flex-col gap-4 border p-5 sm:p-6',
        className,
      )}
    />
  );
}

/** Nothing here yet: what is missing and the way on. */
export function EmptyState({
  title,
  level = 2,
  children,
  action,
}: {
  title: ReactNode;
  /** 1 when it is the whole page (nothing else to head it); 3 inside a section. */
  level?: 1 | 2 | 3;
  children?: ReactNode;
  action?: ReactNode;
}) {
  const Heading = level === 1 ? 'h1' : level === 3 ? 'h3' : 'h2';
  return (
    <section
      data-ds
      className="rounded-container border-border bg-surface flex flex-col items-start gap-3 border border-dashed p-6 sm:p-8"
    >
      <Heading className="font-heading text-ink text-lg font-semibold">{title}</Heading>
      {children ? <div className="text-ink-muted text-sm leading-relaxed">{children}</div> : null}
      {action}
    </section>
  );
}

/** Facts about a record: a label and its value, two columns on a wide screen. */
export function Facts({
  items,
  className,
}: {
  items: readonly { label: ReactNode; value: ReactNode; key?: string }[];
  className?: string;
}) {
  return (
    <dl
      data-ds
      className={cn('grid grid-cols-1 gap-x-6 gap-y-3 text-sm sm:grid-cols-2', className)}
    >
      {items.map((item, i) => (
        <div key={item.key ?? i} className="flex min-w-0 flex-col gap-0.5">
          <dt className="text-ink-muted">{item.label}</dt>
          <dd className="text-ink font-medium break-words">{item.value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** Short lines of terms or facts, one under the other. */
export function Bullets({ items, className }: { items: readonly ReactNode[]; className?: string }) {
  return (
    <ul
      className={cn(
        'text-ink flex list-disc flex-col gap-1 pl-5 text-sm leading-relaxed',
        className,
      )}
    >
      {items.map((item, i) => (
        <li key={i}>{item}</li>
      ))}
    </ul>
  );
}

/** A muted line of help or detail. */
export function Muted({ className, ...props }: ComponentPropsWithoutRef<'p'>) {
  return <p {...props} className={cn('text-ink-muted text-sm leading-relaxed', className)} />;
}

/**
 * A table's box: it scrolls sideways on its own on a phone, and is focusable so a keyboard can
 * scroll it (axe `scrollable-region-focusable`).
 */
export function TableBox({
  label,
  className,
  children,
}: {
  /** What the table is, for the scrolling region's name. */
  label: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div
      data-ds
      role="region"
      aria-label={label}
      tabIndex={0}
      className={cn(
        'rounded-container border-border bg-surface focus-visible:ring-focus-ring relative overflow-x-auto border outline-none focus-visible:ring-3',
        className,
      )}
    >
      {children}
    </div>
  );
}

/** Class names for a table inside a `TableBox`. */
// i18n-ignore: class names
export const TABLE = {
  table: 'w-full border-collapse text-sm',
  caption: 'sr-only',
  th: 'text-ink-muted border-border bg-surface-sunken border-b px-4 py-3 text-left text-xs font-semibold tracking-wide whitespace-nowrap uppercase',
  rowHead: 'text-ink border-border border-b px-4 py-3 text-left align-top font-medium',
  td: 'text-ink border-border border-b px-4 py-3 align-top',
  num: 'text-right tabular-nums whitespace-nowrap',
  foot: 'text-ink bg-surface-sunken px-4 py-3 align-top font-semibold',
} as const;

export interface RecordRow {
  key: string;
  href: string;
  title: ReactNode;
  meta?: ReactNode;
  /** Its state in words; the colour only repeats them. */
  status?: { label: ReactNode; tone?: BadgeProps['tone'] };
}

/** Records to open, newest first: each row one link, its state on the right. */
export function RecordList({
  label,
  rows,
  link: LinkTo = PlainLink,
}: {
  label: string;
  rows: readonly RecordRow[];
  /** The app's link component (`next/link`); a plain anchor by default. */
  link?: ChromeLinkComponent;
}) {
  return (
    <ul
      data-ds
      aria-label={label}
      className="divide-border rounded-container border-border bg-surface flex flex-col divide-y border"
    >
      {rows.map((row) => (
        <li key={row.key}>
          <LinkTo
            href={row.href}
            className="hover:bg-surface-sunken focus-visible:ring-focus-ring flex flex-col gap-1 px-5 py-4 outline-none focus-visible:ring-3 focus-visible:ring-inset sm:flex-row sm:items-center sm:gap-4"
          >
            <span className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="text-ink font-semibold">{row.title}</span>
              {row.meta ? <span className="text-ink-muted text-sm">{row.meta}</span> : null}
            </span>
            {row.status ? (
              <Badge
                tone={row.status.tone ?? 'neutral'}
                className="max-w-full self-start text-left whitespace-normal sm:self-center"
              >
                {row.status.label}
              </Badge>
            ) : null}
          </LinkTo>
        </li>
      ))}
    </ul>
  );
}

export interface StepItem {
  key: string;
  /** The step's words, already saying whether it is done or now. */
  label: ReactNode;
  current?: boolean;
  done?: boolean;
}

/** Steps in order: done ones ticked, the one now marked (`aria-current="step"`). */
export function Steps({ label, steps }: { label: string; steps: readonly StepItem[] }) {
  return (
    <ol data-ds aria-label={label} className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
      {steps.map((s) => (
        <li
          key={s.key}
          aria-current={s.current ? 'step' : undefined}
          className={cn(
            'flex items-center gap-2 rounded-full border px-3 py-1.5 text-sm',
            s.current
              ? 'border-brand bg-brand-soft text-brand-ink font-semibold'
              : s.done
                ? 'border-success-border bg-success-bg text-success-fg'
                : 'border-border text-ink-muted',
          )}
        >
          <span aria-hidden="true">{s.done ? '✓' : s.current ? '●' : '○'}</span>
          {s.label}
        </li>
      ))}
    </ol>
  );
}

/** A part folded away until asked for: its summary is the way in. */
export function Disclosure({
  summary,
  open,
  className,
  children,
  ...props
}: Omit<ComponentPropsWithoutRef<'details'>, 'children'> & {
  summary: ReactNode;
  children: ReactNode;
}) {
  return (
    <details
      data-ds
      open={open}
      {...props}
      className={cn(
        'group rounded-container border-border bg-surface border [&[open]>summary]:border-b',
        className,
      )}
    >
      <summary className="border-border text-ink hover:bg-surface-sunken focus-visible:ring-focus-ring flex cursor-pointer list-none items-center justify-between gap-3 rounded-[inherit] px-5 py-3.5 text-sm font-semibold outline-none focus-visible:ring-3 [&::-webkit-details-marker]:hidden">
        <span>{summary}</span>
        <span
          aria-hidden="true"
          className="text-ink-muted transition-transform group-open:rotate-180 motion-reduce:transition-none"
        >
          ▾
        </span>
      </summary>
      <div className="flex flex-col gap-4 p-5">{children}</div>
    </details>
  );
}

/** A choice shown as a pill: the radio or check box inside it is the control (no script). */
// i18n-ignore: class names
export const CHOICE_PILL =
  'border-border bg-surface text-ink hover:border-border-strong has-checked:border-brand has-checked:bg-brand-soft has-checked:text-brand-ink has-checked:font-semibold has-checked:before:content-["✓"_/_""] has-focus-visible:ring-focus-ring inline-flex min-h-10 cursor-pointer items-center gap-2 rounded-full border px-4 py-2 text-sm font-medium has-focus-visible:ring-3';

/** The control inside a `CHOICE_PILL`: hidden from sight, not from a keyboard or a reader. */
// i18n-ignore: class names
export const CHOICE_INPUT = 'sr-only';

/** Two or three ways to see one page, as links (shareable, no script); the one shown is current. */
export function ViewSwitch({
  label,
  views,
  link: LinkTo = PlainLink,
}: {
  label: string;
  /** The app's link component (`next/link`); a plain anchor by default. */
  link?: ChromeLinkComponent;
  views: readonly { href: string; label: ReactNode; current: boolean }[];
}) {
  return (
    <nav
      data-ds
      aria-label={label}
      className="border-border bg-surface inline-flex gap-1 rounded-full border p-1"
    >
      {views.map((v) => (
        <LinkTo
          key={v.href}
          href={v.href}
          aria-current={v.current ? 'page' : undefined}
          className={cn(
            'focus-visible:ring-focus-ring rounded-full px-4 py-1.5 text-sm font-medium outline-none focus-visible:ring-3',
            v.current
              ? 'bg-brand text-on-brand'
              : 'text-ink-muted hover:bg-surface-sunken hover:text-ink',
          )}
        >
          {v.label}
        </LinkTo>
      ))}
    </nav>
  );
}

/** A conversation, oldest first: the reader's own messages on the right (TF-UI-12). */
export function Thread({ label, children }: { label: string; children: ReactNode }) {
  return (
    <ol data-ds aria-label={label} className="flex flex-col gap-3">
      {children}
    </ol>
  );
}

/**
 * One message in a `Thread`: who wrote it and when, then its words. `data-slot="message"` and
 * `data-mine` are its stable hooks.
 */
export function ThreadMessage({
  who,
  at,
  atText,
  mine,
  children,
}: {
  who: ReactNode;
  /** The ISO time it was written, for `<time dateTime>`. */
  at: string;
  atText: ReactNode;
  mine: boolean;
  children?: ReactNode;
}) {
  return (
    <li
      data-slot="message"
      data-mine={mine ? '' : undefined}
      className={cn(
        'flex max-w-[85%] min-w-0 flex-col gap-1 rounded-2xl px-4 py-3 text-sm',
        mine
          ? 'bg-brand-soft text-brand-ink self-end rounded-br-sm'
          : 'border-border bg-surface-sunken text-ink self-start rounded-bl-sm border',
      )}
    >
      <p className="text-xs font-semibold">
        {who}{' '}
        <time dateTime={at} className="text-ink-muted font-normal">
          {atText}
        </time>
      </p>
      {children ? <p className="break-words whitespace-pre-wrap">{children}</p> : null}
    </li>
  );
}

/** A row of buttons or links under a form or a record. */
export function Actions({ className, ...props }: ComponentPropsWithoutRef<'div'>) {
  return <div {...props} className={cn('flex flex-wrap items-center gap-3', className)} />;
}

/**
 * A list in a white card, in the admin's look (Ops, TF-UI-30; Seller Hub, TF-UI-40): its
 * title, a toolbar of filters over the table, the table flush with the card's edges, and a pager
 * under it.
 */
export function ListCard({
  id,
  title,
  lede,
  action,
  toolbar,
  footer,
  className,
  children,
}: {
  /** With a title: the section's id, its heading is `${id}-title` and labels it. */
  id?: string;
  title?: ReactNode;
  lede?: ReactNode;
  /** A link or button beside the title. */
  action?: ReactNode;
  /** Filters and views over the table. */
  toolbar?: ReactNode;
  /** A pager or a total under the table. */
  footer?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  const headingId = id && title ? `${id}-title` : undefined;
  return (
    <section
      data-ds
      id={id}
      aria-labelledby={headingId}
      className={cn(
        'rounded-container border-border bg-surface flex min-w-0 flex-col overflow-hidden border shadow-xs',
        className,
      )}
    >
      {title ? (
        <div className="border-border flex flex-col gap-1 border-b px-5 py-4 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <h2 id={headingId} className="text-ink text-lg leading-snug font-semibold">
              {title}
            </h2>
            {lede ? <p className="text-ink-muted text-sm leading-relaxed">{lede}</p> : null}
          </div>
          {action ? <div className="shrink-0 sm:max-w-[60%]">{action}</div> : null}
        </div>
      ) : null}
      {toolbar ? (
        <div className="border-border flex flex-wrap items-end gap-3 border-b px-5 py-3">
          {toolbar}
        </div>
      ) : null}
      <div className="min-w-0 [&>[role=region]]:rounded-none">{children}</div>
      {footer ? (
        <div className="border-border flex flex-wrap items-center gap-3 border-t px-5 py-3 text-sm">
          {footer}
        </div>
      ) : null}
    </section>
  );
}
