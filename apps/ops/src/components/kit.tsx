// Ops' controls and containers in the admin's look (TF-UI-30, F-7), with the props Ops' screens
// gave @brand/ui's (Button, Input, Select, TextArea, Card, EmptyState, ErrorState, TableScroll,
// Table, Badge, SlaBadge, AiDraftNote), so a screen moves over by its import and keeps its words,
// labels and roles (the e2e suites find them by those). Native elements styled through the tokens'
// roles on the console surface; each container is a `data-ds` root. No 'use client': a server page
// and a client form may both use them (`useId` works in either); the one part that must run in the
// browser, a submit button reading its form's pending state, is its own client module.
import { Badge as BaseBadge, cn, type BadgeProps } from '@brand/site-ui';
import { useId, type ComponentProps, type ReactNode } from 'react';
import { ButtonFace } from './button-face';
import { SubmitButton } from './submit-button';
import type { QueueColumn } from './work-queue';
import { DataTable, FIELD, HINT, OPS_CONTROL, opsCta, type CtaTone } from './ds';

// ── Buttons ───────────────────────────────────────────────────────────────────────────────

const BUTTON_TONE: Record<NonNullable<ButtonProps['variant']>, CtaTone> = {
  primary: 'brand',
  secondary: 'outline',
  ghost: 'ghost',
  danger: 'danger',
};

export interface ButtonProps extends ComponentProps<'button'> {
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger';
  size?: 'sm' | 'md';
  /** Shows a spinner, keeps the label, and blocks clicks while work is in flight. */
  loading?: boolean;
}

/**
 * A native button: primary in the console's blue, secondary outlined, as the admin's. A submit
 * button also follows its form: blocked and spinning while the form's action is in flight (FI-14).
 */
export function Button({
  variant = 'primary',
  size = 'md',
  loading = false,
  disabled,
  className,
  children,
  type = 'button',
  ...rest
}: ButtonProps) {
  const look = cn(opsCta(BUTTON_TONE[variant], size), className);
  if (type === 'submit') {
    return (
      <SubmitButton className={look} loading={loading} disabled={disabled} {...rest}>
        {children}
      </SubmitButton>
    );
  }
  return (
    <button
      type={type}
      className={look}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      {...rest}
    >
      <ButtonFace loading={loading}>{children}</ButtonFace>
    </button>
  );
}

/** The class of a link that looks like a `Button` of that variant. */
export const buttonLink = (variant: ButtonProps['variant'] = 'primary', size: 'sm' | 'md' = 'md') =>
  opsCta(BUTTON_TONE[variant], size);

// ── Fields ────────────────────────────────────────────────────────────────────────────────

interface FieldProps {
  label: string;
  hint?: string | undefined;
  /** Shown under the control and announced with it; also marks the control invalid. */
  error?: string | undefined;
}

function Field({
  label,
  hint,
  error,
  className,
  children,
}: FieldProps & {
  className?: string | undefined;
  children: (ids: { id: string; describedBy?: string }) => ReactNode;
}) {
  const id = useId();
  const hintId = hint ? `${id}-hint` : undefined;
  const errorId = error ? `${id}-error` : undefined;
  const describedBy = [errorId, hintId].filter(Boolean).join(' ') || undefined;
  return (
    <div data-ds className={cn('flex min-w-0 flex-col gap-1.5', className)}>
      <label className={FIELD} htmlFor={id}>
        {label}
      </label>
      {children({ id, ...(describedBy ? { describedBy } : {}) })}
      {hint && (
        <span className={HINT} id={hintId}>
          {hint}
        </span>
      )}
      {error && (
        <span className="flex gap-1 text-sm text-danger-fg" id={errorId}>
          <span aria-hidden="true">!</span>
          {error}
        </span>
      )}
    </div>
  );
}

export type InputProps = FieldProps &
  Omit<ComponentProps<'input'>, 'id'> & {
    /** The field's own box (its width in a toolbar). */
    fieldClassName?: string;
  };

export function Input({ label, hint, error, className, fieldClassName, ...rest }: InputProps) {
  return (
    <Field label={label} hint={hint} error={error} className={fieldClassName}>
      {({ id, describedBy }) => (
        <input
          id={id}
          className={cn(OPS_CONTROL, className)}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy}
          {...rest}
        />
      )}
    </Field>
  );
}

export type TextAreaProps = FieldProps &
  Omit<ComponentProps<'textarea'>, 'id'> & { fieldClassName?: string };

export function TextArea({
  label,
  hint,
  error,
  className,
  fieldClassName,
  rows = 3,
  ...rest
}: TextAreaProps) {
  return (
    <Field label={label} hint={hint} error={error} className={fieldClassName}>
      {({ id, describedBy }) => (
        <textarea
          id={id}
          rows={rows}
          className={cn(OPS_CONTROL, 'min-h-20 py-2', className)}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy}
          {...rest}
        />
      )}
    </Field>
  );
}

export interface SelectOption {
  value: string;
  label: string;
}

export type SelectProps = FieldProps &
  Omit<ComponentProps<'select'>, 'id' | 'children'> & {
    options: SelectOption[];
    /** An empty first choice, e.g. "Choose a role". */
    placeholder?: string;
    fieldClassName?: string;
  };

export function Select({
  label,
  hint,
  error,
  options,
  placeholder,
  className,
  fieldClassName,
  ...rest
}: SelectProps) {
  return (
    <Field label={label} hint={hint} error={error} className={fieldClassName}>
      {({ id, describedBy }) => (
        <select
          id={id}
          className={cn(OPS_CONTROL, className)}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy}
          {...rest}
        >
          {placeholder !== undefined && <option value="">{placeholder}</option>}
          {options.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      )}
    </Field>
  );
}

// ── Containers ────────────────────────────────────────────────────────────────────────────

export interface CardProps {
  title?: string;
  description?: string;
  actions?: ReactNode;
  /** Removes body padding, for tables that run edge to edge. */
  flush?: boolean;
  children: ReactNode;
  className?: string;
  id?: string;
}

/** The admin's card: a white surface, its title and a line about it, then its body. */
export function Card({ title, description, actions, flush, children, className, id }: CardProps) {
  const titleId = useId();
  return (
    <section
      data-ds
      id={id}
      aria-labelledby={title ? titleId : undefined}
      className={cn(
        'flex min-w-0 flex-col overflow-hidden rounded-container border border-border bg-surface text-ink shadow-xs',
        className,
      )}
    >
      {(title || actions) && (
        <header
          className={cn(
            'flex flex-col gap-3 px-5 pt-5 sm:flex-row sm:items-start sm:justify-between',
            flush && 'border-b border-border pb-4',
          )}
        >
          <div className="flex min-w-0 flex-col gap-1">
            {title && (
              <h2 id={titleId} className="text-lg leading-snug font-semibold text-ink">
                {title}
              </h2>
            )}
            {description && <p className="text-sm leading-relaxed text-ink-muted">{description}</p>}
          </div>
          {actions ? <div className="flex shrink-0 flex-wrap gap-2">{actions}</div> : null}
        </header>
      )}
      <div
        className={cn(
          'flex min-w-0 flex-col',
          flush ? '[&>[role=region]]:rounded-none' : 'gap-4 p-5',
          !flush && (title !== undefined || actions !== undefined) && 'pt-4',
        )}
      >
        {children}
      </div>
    </section>
  );
}

export interface StateProps {
  title: string;
  body?: ReactNode;
  action?: ReactNode;
  /** A short glyph or icon; defaults to a quiet mark. */
  mark?: ReactNode;
}

/** Nothing here yet: a quiet mark, what is missing and the way on. */
export function EmptyState({ title, body, action, mark = '◇' }: StateProps) {
  return (
    <div
      data-ds
      data-slot="empty"
      className="flex flex-col items-center gap-2 px-6 py-10 text-center"
    >
      <span aria-hidden="true" className="text-2xl text-ink-subtle">
        {mark}
      </span>
      <p className="font-semibold text-ink">{title}</p>
      {body && <p className="max-w-md text-sm leading-relaxed text-ink-muted">{body}</p>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}

export interface ErrorStateProps {
  title?: string;
  body?: ReactNode;
  /** Shows a retry button (from a client component); the label defaults to "Try again". */
  onRetry?: () => void;
  retryLabel?: string;
  /** A reference people can quote to support, e.g. the request id. */
  reference?: string;
}

export function ErrorState({
  title = 'Something went wrong',
  body = 'This did not load. Your work is safe; try again in a moment.',
  onRetry,
  retryLabel = 'Try again',
  reference,
}: ErrorStateProps) {
  return (
    <div
      data-ds
      role="alert"
      className="flex flex-col items-start gap-2 rounded-container border border-danger-border bg-danger-bg p-5 text-danger-fg"
    >
      <p className="font-semibold">
        <span aria-hidden="true">! </span>
        {title}
      </p>
      <p className="text-sm">{body}</p>
      {reference && <p className="text-sm">Reference: {reference}</p>}
      {onRetry && (
        <Button variant="secondary" onClick={onRetry}>
          {retryLabel}
        </Button>
      )}
    </div>
  );
}

// ── Tables ────────────────────────────────────────────────────────────────────────────────

/**
 * The look of a plain `<table>` inside a `TableScroll`, as the admin's: an uppercase grey head,
 * rows with a hairline between them, `data-align="end"` cells right-aligned on tabular figures.
 */
// i18n-ignore: class names
const TABLE_LOOK = cn(
  '[&_table]:w-full [&_table]:border-collapse [&_table]:text-sm',
  '[&_caption]:sr-only',
  '[&_thead_th]:bg-surface-sunken [&_thead_th]:text-ink-muted [&_thead_th]:border-border [&_thead_th]:border-b [&_thead_th]:px-4 [&_thead_th]:py-2.5 [&_thead_th]:text-start [&_thead_th]:text-xs [&_thead_th]:font-semibold [&_thead_th]:tracking-wide [&_thead_th]:whitespace-nowrap [&_thead_th]:uppercase',
  '[&_tbody_th]:text-ink [&_tbody_th]:border-border [&_tbody_th]:border-b [&_tbody_th]:px-4 [&_tbody_th]:py-3 [&_tbody_th]:text-start [&_tbody_th]:align-top [&_tbody_th]:font-medium',
  '[&_td]:text-ink [&_td]:border-border [&_td]:border-b [&_td]:px-4 [&_td]:py-3 [&_td]:align-top',
  '[&_tbody_tr:last-child>*]:border-b-0 [&_tbody_tr:hover]:bg-surface-sunken/60',
  '[&_tfoot_td]:bg-surface-sunken [&_tfoot_th]:bg-surface-sunken [&_tfoot_th]:px-4 [&_tfoot_th]:py-3 [&_tfoot_th]:text-start [&_tfoot>tr>*]:border-border [&_tfoot>tr>*]:border-t [&_tfoot>tr>*]:font-semibold',
  '[&_[data-align=end]]:text-end [&_[data-align=end]]:tabular-nums',
);

/**
 * A table's scrolling box. A table wider than its card scrolls sideways, so keyboard users reach it
 * by focusing the region (WCAG 2.1.1, axe's scrollable-region-focusable); `label` names it. A plain
 * `<table>` inside takes the admin's look; its caption is for screen readers.
 */
export function TableScroll({
  label,
  className,
  children,
}: {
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
        'relative w-full min-w-0 overflow-x-auto outline-none focus-visible:ring-3 focus-visible:ring-focus-ring focus-visible:ring-inset',
        TABLE_LOOK,
        className,
      )}
    >
      {children}
    </div>
  );
}

export type Column<Row> = QueueColumn<Row>;

export interface TableProps<Row> {
  /** Read by screen readers; hidden on screen. */
  caption: string;
  columns: Column<Row>[];
  rows: Row[];
  getRowId: (row: Row) => string;
  loading?: boolean;
  /** Shown instead of rows when there are none. */
  empty?: ReactNode;
  activeRowId?: string | undefined;
  /** From a client component only. */
  onRowClick?: (row: Row) => void;
}

/** A server-rendered list of rows: @brand/site-ui's DataTable with Ops' column shape. */
export function Table<Row>({
  caption,
  columns,
  rows,
  getRowId,
  loading,
  empty,
  activeRowId,
  onRowClick,
}: TableProps<Row>) {
  return (
    <DataTable
      caption={caption}
      columns={columns.map((column) => ({
        id: column.key,
        header: column.header,
        cell: column.render,
        align: column.align,
        width: column.width,
      }))}
      rows={rows}
      getRowId={getRowId}
      loading={loading}
      empty={empty ?? <EmptyState title="Nothing here yet" />}
      activeRowId={activeRowId}
      {...(onRowClick ? { onRowClick } : {})}
    />
  );
}

// ── Marks ─────────────────────────────────────────────────────────────────────────────────

export type Tone = 'neutral' | 'info' | 'success' | 'warning' | 'danger';

/** A short status: its words carry the meaning, the colour repeats it. `data-slot="badge"`. */
export function Badge(props: BadgeProps) {
  return <BaseBadge data-slot="badge" {...props} />;
}

export type SlaState = 'on_track' | 'at_risk' | 'breached';

const SLA: Record<SlaState, { tone: Tone; glyph: string; word: string }> = {
  on_track: { tone: 'success', glyph: '●', word: 'On track' },
  at_risk: { tone: 'warning', glyph: '▲', word: 'At risk' },
  breached: { tone: 'danger', glyph: '■', word: 'Breached' },
};

/** Work-queue SLA status: a glyph, a word and a time, so it reads without colour. */
export function SlaBadge({ state, due }: { state: SlaState; due?: string }) {
  const sla = SLA[state];
  return (
    <Badge tone={sla.tone} className={cn(state === 'breached' && 'font-semibold')}>
      <span aria-hidden="true">{sla.glyph}</span>
      {sla.word}
      {due && <span>· {due}</span>}
    </Badge>
  );
}

/**
 * Marks text an AI drafted (PRD §13.1, R2 plan §5.1): placed next to it until a person has
 * accepted or edited it. The mark is decorative; the words say what it is.
 */
export function AiDraftNote({
  className,
  children,
  label = 'Drafted by AI.',
  check = 'Check it before you use it.',
  ...rest
}: ComponentProps<'p'> & { label?: string; check?: string }) {
  return (
    <p
      data-ds
      className={cn(
        'flex gap-2 rounded-control border border-info-border bg-info-bg px-3 py-2 text-sm text-info-fg',
        className,
      )}
      {...rest}
    >
      <span aria-hidden="true">✦</span>
      <span>
        <strong>{label}</strong> {children ?? check}
      </span>
    </p>
  );
}
