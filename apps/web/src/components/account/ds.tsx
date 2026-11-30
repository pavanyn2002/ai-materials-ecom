// The customer area's building blocks in the site's look (TF-UI-11; TF-UI-12 reuses them). They
// live in @brand/site-ui since TF-UI-20, shared with Pro; this module binds the blocks that link to
// `next/link` and keeps the web's names. Below them, the customer area's own blocks (TF-UI-40),
// shared by its care, trade and order screens and the cart and checkout: the one next step, the
// money track, a money breakdown, free times by day, a choice row, photos, a state's badge, and a
// form's rows and groups. Server components on the tokens' roles, each a `data-ds` root, with no
// words of their own; their `data-slot` names are the stable hooks the e2e specs find them by.
import {
  Alert,
  Badge,
  CHECK,
  CHECK_BOX,
  CHOICE_INPUT,
  CHOICE_PILL,
  LEGEND,
  Page,
  PageHead,
  RecordList as BaseRecordList,
  ViewSwitch as BaseViewSwitch,
  cn,
  type AlertProps,
} from '@brand/site-ui';
import Link from 'next/link';
import type { ComponentProps, ReactNode } from 'react';
import { TONE_BADGE, type Tone } from '../../lib/account/format';
import type { SlotDay } from '../../lib/account/jobs';

export {
  Actions,
  Bullets,
  CHOICE_INPUT,
  CHOICE_PILL,
  Disclosure,
  EmptyState,
  Facts,
  LegacyPanel,
  Muted,
  Panel,
  Steps,
  Surface,
  TABLE,
  TableBox,
  Thread,
  ThreadMessage,
  type RecordRow,
  type StepItem,
} from '@brand/site-ui';

/** A page of the customer area: its sections one under the other, a reading width when narrow. */
export const AccountPage = Page;

/** The page's head: the way back, the title (Poppins), a line about it, and what it offers. */
export function AccountHead(props: Omit<ComponentProps<typeof PageHead>, 'link'>) {
  return <PageHead link={Link} {...props} />;
}

/** Records to open, newest first: each row one link, its state on the right. */
export function RecordList(props: Omit<ComponentProps<typeof BaseRecordList>, 'link'>) {
  return <BaseRecordList link={Link} {...props} />;
}

/** Two or three ways to see one page, as links (shareable, no script); the one shown is current. */
export function ViewSwitch(props: Omit<ComponentProps<typeof BaseViewSwitch>, 'link'>) {
  return <BaseViewSwitch link={Link} {...props} />;
}

/** A message in the page: danger is announced at once, the rest politely (@brand/site-ui Alert). */
export function Notice(props: AlertProps) {
  return <Alert {...props} />;
}

export type NextTone = 'waiting' | 'safe' | 'problem' | 'neutral';

// i18n-ignore: class names
const NEXT_RULE: Record<NextTone, string> = {
  waiting: 'border-signal shadow-raised',
  safe: 'border-success-border shadow-raised',
  problem: 'border-danger-border shadow-raised',
  neutral: 'border-border',
};

/** The next step's heading: the one thing to do or know now. */
// i18n-ignore: class names
export const NEXT_TITLE =
  'font-heading text-ink text-xl leading-snug font-semibold text-balance sm:text-2xl';

/** A line of the next step's words. */
// i18n-ignore: class names
export const NEXT_TEXT = 'text-ink max-w-2xl text-sm leading-relaxed';

/** The next step's pill: whether it waits for the customer, in words with a mark. */
export function NextPill({
  id,
  waiting,
  children,
}: {
  id?: string | undefined;
  waiting: boolean;
  children: ReactNode;
}) {
  return (
    <p
      id={id}
      className={cn(
        'inline-flex items-center gap-2 rounded-full px-3 py-1 text-xs font-semibold tracking-wide uppercase',
        waiting ? 'bg-signal-soft text-signal-ink' : 'bg-success-bg text-success-fg',
      )}
    >
      <span aria-hidden="true">{waiting ? '●' : '✓'}</span>
      {children}
    </p>
  );
}

/**
 * The one next step of a project, a quick job, a service request or an order: ruled amber while it
 * waits for the customer, green when nothing is needed, red when something went wrong, quiet when
 * it is over. With a `label`, its pill ("Waiting for you") leads it. `data-slot="next-action"` and
 * `data-tone` are its stable hooks.
 */
export function NextStep({
  tone,
  labelledBy,
  id,
  label,
  labelId,
  children,
}: {
  tone: NextTone;
  /** The id of the element that names it: its pill or its heading. */
  labelledBy: string;
  /** The section's anchor (`#repair`), when a link points at it. */
  id?: string;
  /** The pill's words, above the heading. */
  label?: ReactNode;
  /** The pill's id, when it names the step. */
  labelId?: string;
  children: ReactNode;
}) {
  return (
    <section
      data-ds
      data-slot="next-action"
      data-tone={tone}
      id={id}
      aria-labelledby={labelledBy}
      className={cn(
        'flex min-w-0 flex-col items-start gap-4 rounded-container border border-l-4 bg-surface p-5 sm:p-6',
        NEXT_RULE[tone],
      )}
    >
      {label ? (
        <NextPill id={labelId} waiting={tone === 'waiting'}>
          {label}
        </NextPill>
      ) : null}
      {children}
    </section>
  );
}

/** How far money has come, step by step; a reached step carries `data-done`. */
export function MoneyTrack({
  label,
  steps,
}: {
  label: string;
  steps: readonly { key: string; label: ReactNode; done: boolean }[];
}) {
  return (
    <ol data-ds className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs" aria-label={label}>
      {steps.map((step) => (
        <li
          key={step.key}
          data-done={step.done ? '' : undefined}
          className={cn(
            'flex items-center gap-1.5',
            step.done ? 'font-semibold text-success-fg' : 'text-ink-muted',
          )}
        >
          <span
            aria-hidden="true"
            className={cn(
              'grid size-4 place-items-center rounded-full border text-[0.625rem] leading-none',
              step.done
                ? 'border-success-border bg-success-bg text-success-fg'
                : 'border-border bg-surface',
            )}
          >
            {step.done ? '✓' : ''}
          </span>
          {step.label}
        </li>
      ))}
    </ol>
  );
}

export interface BreakdownRow {
  key?: string;
  label: ReactNode;
  value: ReactNode;
}

/**
 * A breakdown's rows (`<div><dt/><dd/></div>`, bare, so a row reads the same in every list): the
 * label left, the value right. A row marked `data-total` is the sum to read; one with
 * `data-slot="discount"` takes money off. A value is as narrow as its widest rupee amount (kept
 * whole by `figures`) and no narrower; other words wrap, a long one anywhere.
 */
// i18n-ignore: class names
const BREAKDOWN =
  'flex w-full min-w-0 flex-col text-sm [&_dd]:text-right [&_dd]:font-medium [&_dd]:[overflow-wrap:anywhere] [&_dd]:text-ink [&_dd]:tabular-nums [&_dt]:min-w-0 [&_dt]:text-ink-muted [&>[data-slot=discount]_dd]:text-success-fg [&>[data-total]]:text-base [&>[data-total]]:font-semibold [&>[data-total]_dt]:text-ink [&>div]:flex [&>div]:items-baseline [&>div]:justify-between [&>div]:gap-4 [&>div]:border-b [&>div]:border-border [&>div]:py-2 [&>div:last-child]:border-b-0';

/** A breakdown that stands on its own: a white box, the total on the sunken surface. */
// i18n-ignore: class names
const BREAKDOWN_FRAME =
  'max-w-md rounded-xl border border-border bg-surface [&>div]:px-4 [&>[data-total]]:rounded-b-xl [&>[data-total]]:bg-surface-sunken';

/**
 * Amounts or terms line by line, the value on the right: from `rows` and an optional `total`, or
 * rows written in place as children (with `data-total` or `data-slot="discount"` on a row).
 * `framed` boxes it when no card holds it already; `slot` is the list's stable hook.
 */
/** A rupee amount as `rupees` writes it (₹44,776.02, −₹1,20,000): one figure, never split. */
const MONEY = /(−?₹[\d,]+(?:\.\d+)?)/;

/**
 * A breakdown value with each rupee amount kept on one line: a narrow column wraps between words,
 * never inside "₹44,776.02". Anything other than text is shown as given.
 */
export function figures(value: ReactNode): ReactNode {
  if (typeof value !== 'string' || !MONEY.test(value)) return value;
  return value.split(MONEY).map((part, i) =>
    i % 2 === 1 ? (
      <span key={i} className="whitespace-nowrap">
        {part}
      </span>
    ) : (
      part
    ),
  );
}

export function Breakdown({
  rows = [],
  total,
  label,
  slot,
  framed = false,
  className,
  children,
}: {
  rows?: readonly BreakdownRow[];
  total?: { label: ReactNode; value: ReactNode };
  label?: string;
  /** A stable hook (`data-slot`) for the list. */
  slot?: string;
  framed?: boolean;
  className?: string;
  children?: ReactNode;
}) {
  return (
    <dl
      data-ds
      data-slot={slot}
      aria-label={label}
      className={cn(BREAKDOWN, framed && BREAKDOWN_FRAME, className)}
    >
      {rows.map((row, i) => (
        <div key={row.key ?? i}>
          <dt>{row.label}</dt>
          <dd>{figures(row.value)}</dd>
        </div>
      ))}
      {children}
      {total ? (
        <div data-total="">
          <dt>{total.label}</dt>
          <dd>{figures(total.value)}</dd>
        </div>
      ) : null}
    </dl>
  );
}

/**
 * Free start times by day, each day a group of pills (radio buttons, no script). `data-slot`
 * `booking-day` and `booking-time` are their stable hooks.
 */
export function DayTimes({
  days,
  required,
  firstChecked,
}: {
  days: readonly SlotDay[];
  required: boolean;
  /** The day's first time chosen on the first day. */
  firstChecked: boolean;
}) {
  return (
    <>
      {days.map((d, dayIndex) => (
        <fieldset
          key={d.date}
          data-ds
          data-slot="booking-day"
          className="flex min-w-0 flex-col gap-2"
        >
          <legend className={LEGEND}>{d.label}</legend>
          <div className="flex flex-wrap gap-2">
            {d.times.map((time, index) => (
              <label key={time.at} data-slot="booking-time" className={CHOICE_PILL}>
                <input
                  className={CHOICE_INPUT}
                  type="radio"
                  name="startsAt"
                  value={time.at}
                  required={required}
                  defaultChecked={firstChecked && dayIndex === 0 && index === 0}
                />
                <span>{time.label}</span>
              </label>
            ))}
          </div>
        </fieldset>
      ))}
    </>
  );
}

/** A radio button or check box with its words beside it, at least 40 px tall to tap. */
// i18n-ignore: class names
export const CHOICE = cn(CHECK, 'min-h-10 min-w-0 py-1');

/** A `CHOICE` with its input and its words, which wrap rather than widen the row. */
export function Choice({
  name,
  value,
  defaultChecked,
  required,
  type = 'radio',
  children,
}: {
  name: string;
  value: string;
  defaultChecked?: boolean;
  required?: boolean;
  type?: 'radio' | 'checkbox';
  children: ReactNode;
}) {
  return (
    <label className={CHOICE}>
      <input
        className={CHECK_BOX}
        type={type}
        name={name}
        value={value}
        defaultChecked={defaultChecked}
        required={required}
      />
      <span className="min-w-0 [overflow-wrap:anywhere]">{children}</span>
    </label>
  );
}

export interface GridPhoto {
  key: string;
  /** Null while the photo is still being processed: its caption says so instead. */
  src: string | null;
  alt: string;
  caption?: ReactNode;
}

/**
 * Photos in a grid, two across on a phone: proof of work, a request's photos, goods at delivery
 * (signed, short-lived links from Media). `label` names the list when no heading does.
 */
export function PhotoGrid({ photos, label }: { photos: readonly GridPhoto[]; label?: string }) {
  return (
    <ul data-ds aria-label={label} className="grid grid-cols-2 gap-3 sm:grid-cols-3">
      {photos.map((p) => (
        <li key={p.key} className="min-w-0">
          <figure className="flex flex-col gap-1.5">
            {p.src ? (
              <img
                src={p.src}
                alt={p.alt}
                loading="lazy"
                width={320}
                height={240}
                className="aspect-[4/3] w-full rounded-xl border border-border bg-surface-sunken object-cover"
              />
            ) : null}
            {p.caption ? (
              <figcaption className="text-xs text-ink-muted">{p.caption}</figcaption>
            ) : null}
          </figure>
        </li>
      ))}
    </ul>
  );
}

/** A state in words; its tone's colour only repeats them. `data-tone` names the tone. */
export function StatusBadge({
  label,
  tone,
  className,
}: {
  label: ReactNode;
  tone: Tone;
  className?: string;
}) {
  return (
    <Badge tone={TONE_BADGE[tone]} data-tone={tone} className={className}>
      {label}
    </Badge>
  );
}

/** A form's body: its fields and actions one under the other. */
// i18n-ignore: class names
export const FORM = 'flex min-w-0 flex-col gap-5';

/** A form's fields side by side on a wide screen, one under the other on a phone. */
// i18n-ignore: class names
export const FIELD_ROW = 'grid grid-cols-1 gap-4 sm:grid-cols-2';

/** Three fields side by side from a tablet's width. */
// i18n-ignore: class names
export const FIELD_ROW_3 = 'grid grid-cols-1 gap-4 sm:grid-cols-3';

/** A group of fields inside a form, framed: a fieldset with its legend as the heading. */
// i18n-ignore: class names
export const GROUP =
  'rounded-container border-border flex min-w-0 flex-col gap-4 border p-4 sm:p-5';

/** A group's legend. */
// i18n-ignore: class names
export const GROUP_LEGEND = 'text-ink px-1 text-sm font-semibold';

/** A sub-heading inside a panel. */
// i18n-ignore: class names
export const SUBHEAD = 'font-heading text-ink text-base font-semibold';

/** A link inside running text. */
// i18n-ignore: class names
export const INLINE_LINK =
  'text-brand-ink focus-visible:ring-focus-ring rounded-sm font-medium underline underline-offset-4 outline-none hover:no-underline focus-visible:ring-3';

/** A note in someone's own words (a request, an order's note), its line breaks kept. */
// i18n-ignore: class names
export const QUOTE =
  'border-border text-ink border-l-2 pl-3 text-sm leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere]';
