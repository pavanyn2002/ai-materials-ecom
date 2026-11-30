// Seller Hub's building blocks in the app's look (TF-UI-40): @brand/site-ui's page blocks on the
// brand's surface, the ones that link bound to `next/link`, and the hub's desk sizes (a business at
// a desk or on a tablet: 40 px controls, lists in a white card with their filters over the table).
// Each block is a server component and a `data-ds` root; legacy markup never goes inside one
// (legacy-base.css). The parts every hub page shares sit here too: a state's badge, a table cell's
// lines, a form's rows and fields, a record's moves, filter links, what an action did, and the
// gate's mark. They hold no words of their own, except the outcome's lead word.
import {
  Alert,
  Badge,
  CONTROL,
  FIELD,
  FILE_CONTROL,
  HINT,
  PageHead,
  RecordList as BaseRecordList,
  ViewSwitch as BaseViewSwitch,
  cn,
  cta,
  type BadgeProps,
  type CtaTone,
} from '@brand/site-ui';
import Link from 'next/link';
import type { ComponentProps, ReactNode } from 'react';
import type { StepState } from '../lib/onboarding';
import type { Tone } from '../lib/orders';
import { AlertIcon, CheckIcon, LedgerMark } from './icons';

export {
  Actions,
  Alert,
  Badge,
  Bullets,
  CHECK,
  CHECK_BOX,
  CHOICE_INPUT,
  CHOICE_PILL,
  Disclosure,
  EmptyState,
  FIELD,
  FIELDSET,
  FIELD_ERROR,
  Facts,
  HINT,
  LEGEND,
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
  type RecordRow,
  type StepItem,
} from '@brand/site-ui';

/** A hub page's head: the way back, the title, a line about it, and what it offers. */
export function HubHead(props: Omit<ComponentProps<typeof PageHead>, 'link'>) {
  return <PageHead link={Link} {...props} />;
}

/** Records to open: each row one link, its state on the right. */
export function RecordList(props: Omit<ComponentProps<typeof BaseRecordList>, 'link'>) {
  return <BaseRecordList link={Link} {...props} />;
}

/** Two or three ways to see one page, as links; the one shown is current. */
export function ViewSwitch(props: Omit<ComponentProps<typeof BaseViewSwitch>, 'link'>) {
  return <BaseViewSwitch link={Link} {...props} />;
}

/** One figure of a page's summary: what it counts, and the number large. */
export interface Figure {
  key: string;
  label: ReactNode;
  value: ReactNode;
  /** A line under it: what the number means or since when. */
  note?: ReactNode;
}

/**
 * A page's summary figures in a row of white tiles (two to a row on a phone). Each tile is a
 * `<div>` in a `<dl>` with `data-slot="figure"`, the e2e suites' hook.
 */
export function Figures({ label, items }: { label: string; items: readonly Figure[] }) {
  return (
    <dl
      data-ds
      data-slot="figures"
      aria-label={label}
      className="grid grid-cols-2 gap-3 sm:grid-cols-[repeat(auto-fit,minmax(10rem,1fr))]"
    >
      {items.map((item) => (
        <div
          key={item.key}
          data-slot="figure"
          className="flex min-w-0 flex-col gap-1 rounded-container border border-border bg-surface p-4 shadow-xs"
        >
          <dt className="text-sm text-ink-muted">{item.label}</dt>
          <dd className={cn(FIGURE, 'text-xl [overflow-wrap:anywhere] text-ink sm:text-2xl')}>
            {item.value}
          </dd>
          {item.note ? <dd className="text-xs text-ink-muted">{item.note}</dd> : null}
        </div>
      ))}
    </dl>
  );
}

/** Older and newer pages of a list: links, so the page is in the URL. */
export function Pager({
  label,
  links,
}: {
  label: string;
  links: readonly { key: string; href: string; label: ReactNode }[];
}) {
  if (links.length === 0) return null;
  return (
    <nav data-ds aria-label={label} className="flex flex-wrap items-center gap-2">
      {links.map((link) => (
        <Link key={link.key} href={link.href} className={hubCta('outline', 'sm')}>
          {link.label}
        </Link>
      ))}
    </nav>
  );
}

/**
 * A call to action on a plain link or a native button at the hub's sizes: 40 px (`md`), 36 px
 * inside a row or a toolbar (`sm`), 48 px for a page's one main action (`lg`).
 */
export const hubCta = (tone: CtaTone = 'brand', size: 'sm' | 'md' | 'lg' = 'md') =>
  cn(cta(tone, size === 'lg' ? 'lg' : size === 'md' ? 'md' : 'sm'), 'no-underline');

/** A native text field, select or text area at the hub's 40 px. */
// i18n-ignore: class names
export const HUB_CONTROL = cn(CONTROL, 'min-h-10');

/** A file input at the hub's size. */
// i18n-ignore: class names
export const HUB_FILE_CONTROL = FILE_CONTROL;

/** A select or field inside a list's toolbar: a fixed width, so a long option never widens it. */
// i18n-ignore: class names
export const TOOLBAR_FIELD =
  'text-ink flex w-full min-w-0 flex-col gap-1 text-sm font-medium sm:w-56';

/** A section's heading inside a page that is not a `Panel`. */
// i18n-ignore: class names
export const SECTION_TITLE = 'font-heading text-ink text-lg font-semibold leading-snug';

/** A heading inside a panel (an h3 under the panel's h2). */
// i18n-ignore: class names
export const SUB_TITLE = 'text-ink text-base leading-snug font-semibold';

/** Tabular figures: money and counts. */
// i18n-ignore: class names
export const FIGURE = 'font-heading font-semibold tabular-nums tracking-tight';

/** A form of one step: its fields one under the other, the button last. */
// i18n-ignore: class names
export const STEP_FORM = 'flex flex-col items-start gap-3';

/**
 * A record's page: its main column, and from `xl` a 22rem side column of steps and facts beside
 * it (one column below). Each column is a `RECORD_COLUMN`.
 */
// i18n-ignore: class names
export const RECORD_LAYOUT =
  'grid min-w-0 grid-cols-1 items-start gap-6 xl:grid-cols-[minmax(0,1fr)_22rem]';

/** One column of a `RECORD_LAYOUT`: its blocks one under the other. */
// i18n-ignore: class names
export const RECORD_COLUMN = 'flex min-w-0 flex-col gap-6';

/** A text link inside a table cell or a list. */
// i18n-ignore: class names
export const ROW_LINK =
  'text-brand-ink focus-visible:ring-focus-ring rounded-sm font-medium underline-offset-4 outline-none hover:underline focus-visible:ring-3';

/** An identifier or code in running text. */
// i18n-ignore: class names
export const CODE = 'bg-surface-sunken text-ink rounded-sm px-1 py-0.5 font-mono text-xs break-all';

/** A `<summary>` that looks like a small secondary button (opens a step's form in place). */
// i18n-ignore: class names
export const SUMMARY_CTA = cn(
  hubCta('outline', 'sm'),
  'w-fit list-none [&::-webkit-details-marker]:hidden',
);

/** A page outside the signed-in frame (sign-in, set-up, WhatsApp): one white panel, centred. */
// i18n-ignore: class names
export const GATE =
  'bg-page grid min-h-dvh grid-cols-[minmax(0,1fr)] content-center px-4 py-6 sm:py-10';

/** The gate's panel. */
// i18n-ignore: class names
export const GATE_PANEL =
  'border-border bg-surface shadow-raised rounded-container mx-auto flex w-full max-w-md min-w-0 flex-col gap-5 border p-6 sm:p-8';

/** The gate's one heading. */
// i18n-ignore: class names
export const GATE_TITLE =
  'font-heading text-ink text-3xl leading-tight font-bold tracking-tight text-balance [overflow-wrap:anywhere]';

/**
 * A state's tone as a badge's colour; the badge's words carry the meaning. The seller's own move
 * (`you`, a step `todo`) is in signal, as on the overview.
 */
export const TONE_BADGE: Record<Tone | StepState, NonNullable<BadgeProps['tone']>> = {
  you: 'signal',
  todo: 'signal',
  done: 'success',
  safe: 'success',
  waiting: 'info',
  problem: 'danger',
  blocked: 'danger',
  later: 'neutral',
};

/**
 * A record's state in words, coloured by its tone word (`done`, `waiting`, `problem` ...); neutral
 * for a word without a tone (`muted`) or without one at all. `data-tone` names the word.
 */
export function StateBadge({
  tone,
  wrap = false,
  className,
  children,
}: {
  tone?: string | undefined;
  /** Long words (a price's standing) wrap instead of widening the column. */
  wrap?: boolean;
  className?: string;
  children: ReactNode;
}) {
  const colour = (tone && TONE_BADGE[tone as keyof typeof TONE_BADGE]) || 'neutral';
  return (
    <Badge tone={colour} data-tone={tone} className={cn(wrap && 'whitespace-normal', className)}>
      {children}
    </Badge>
  );
}

/** A table cell's first line. */
// i18n-ignore: class names
export const CELL_MAIN = 'text-ink block font-medium [overflow-wrap:anywhere]';

/** A table cell's further lines, muted, under the first. */
// i18n-ignore: class names
export const CELL_SUB = 'text-ink-muted mt-0.5 block text-xs [overflow-wrap:anywhere]';

/** A cell's further line when a deadline has passed: a word says so too. */
// i18n-ignore: class names
export const CELL_LATE = 'text-danger-fg mt-0.5 block text-xs font-medium [overflow-wrap:anywhere]';

/** A form's fields one under the other, its button last. */
// i18n-ignore: class names
export const FORM = 'flex min-w-0 flex-col gap-4';

/** Fields side by side from `sm` (as many as fit at 12rem), one column on a phone. */
// i18n-ignore: class names
export const FIELD_ROW =
  'grid w-full min-w-0 grid-cols-1 gap-4 sm:grid-cols-[repeat(auto-fit,minmax(min(100%,12rem),1fr))]';

/** A form opened inside a table cell: wide enough to type in; the table scrolls in its box. */
// i18n-ignore: class names
export const CELL_FORM = 'mt-3 flex w-72 max-w-none flex-col gap-3';

/** A form's field: its words, the control, and a help line under it. */
export function Field({
  label,
  hint,
  children,
}: {
  label: ReactNode;
  hint?: ReactNode;
  children: ReactNode;
}) {
  return (
    <label className={FIELD}>
      <span>{label}</span>
      {children}
      {hint ? <small className={HINT}>{hint}</small> : null}
    </label>
  );
}

/**
 * A record's moves in its table row (start, pause, end ...): one small form each, the button named
 * with the record so a reader knows which row it acts on.
 */
export function MoveButtons({
  action,
  id,
  version,
  name,
  moves,
}: {
  action: (form: FormData) => Promise<void>;
  id: string;
  version: string | number;
  name: string;
  moves: readonly { move: string; label: string }[];
}) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      {moves.map((m) => (
        <form key={m.move} action={action}>
          <input type="hidden" name="id" value={id} />
          <input type="hidden" name="move" value={m.move} />
          <input type="hidden" name="version" value={version} />
          <button type="submit" className={hubCta(m.move === 'end' ? 'ghost' : 'outline', 'sm')}>
            {m.label} {name}
          </button>
        </form>
      ))}
    </div>
  );
}

/**
 * Ways to narrow a list, as links that wrap on a phone (the filter is in the URL); the one shown
 * is current.
 */
export function FilterLinks({
  label,
  links,
}: {
  label: string;
  links: readonly { key: string; href: string; label: ReactNode; current: boolean }[];
}) {
  return (
    <nav data-ds aria-label={label} className="flex min-w-0 flex-wrap items-center gap-2">
      {links.map((link) => (
        <Link
          key={link.key}
          href={link.href}
          className={hubCta(link.current ? 'brand' : 'outline', 'sm')}
          aria-current={link.current ? 'page' : undefined}
        >
          {link.label}
        </Link>
      ))}
    </nav>
  );
}

/** A thing done, in green with an icon and a word: announced politely. Nothing without text. */
export function Done({ text }: { text?: string | undefined }) {
  if (!text) return null;
  return (
    <Alert tone="success" icon={<CheckIcon />}>
      <strong>Done.</strong> {text}
    </Alert>
  );
}

/** A thing not done, or not loaded, in red: announced at once. Nothing without text. */
export function NotDone({ text }: { text?: string | undefined }) {
  if (!text) return null;
  return (
    <Alert tone="danger" icon={<AlertIcon />}>
      <strong>Not done.</strong> {text}
    </Alert>
  );
}

/** The mark that leads home, at the top of a gate's panel; the brand's name comes from the page. */
export function GateMark({ name }: { name: string }) {
  return (
    <Link
      href="/"
      className="inline-flex min-h-11 items-center gap-2 self-start rounded-sm font-heading text-lg font-semibold text-ink outline-none focus-visible:ring-3 focus-visible:ring-focus-ring [&_svg]:size-6 [&_svg]:text-brand"
    >
      <LedgerMark />
      {name}
    </Link>
  );
}

export type { CtaTone };
