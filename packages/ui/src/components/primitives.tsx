'use client';
// Buttons, fields and badges: the controls every screen is made of.
import { useId, type ComponentProps, type ReactNode } from 'react';
import { cx } from './class-names';

export { cx };

export interface ButtonProps extends ComponentProps<'button'> {
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger';
  size?: 'sm' | 'md';
  /** Shows a spinner, keeps the label, and blocks clicks while work is in flight. */
  loading?: boolean;
}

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
  return (
    <button
      type={type}
      className={cx('ui-button', `ui-button--${variant}`, `ui-button--${size}`, className)}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      {...rest}
    >
      {loading && <span className="ui-spinner" aria-hidden="true" />}
      <span>{children}</span>
    </button>
  );
}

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
  children,
}: FieldProps & { children: (ids: { id: string; describedBy?: string }) => ReactNode }) {
  const id = useId();
  const hintId = hint ? `${id}-hint` : undefined;
  const errorId = error ? `${id}-error` : undefined;
  const describedBy = [errorId, hintId].filter(Boolean).join(' ') || undefined;
  return (
    <div className="ui-field">
      <label className="ui-field__label" htmlFor={id}>
        {label}
      </label>
      {children({ id, ...(describedBy ? { describedBy } : {}) })}
      {hint && (
        <span className="ui-field__hint" id={hintId}>
          {hint}
        </span>
      )}
      {error && (
        <span className="ui-field__error" id={errorId}>
          <span aria-hidden="true">!</span>
          {error}
        </span>
      )}
    </div>
  );
}

export type InputProps = FieldProps & Omit<ComponentProps<'input'>, 'id'>;

export function Input({ label, hint, error, className, ...rest }: InputProps) {
  return (
    <Field label={label} hint={hint} error={error}>
      {({ id, describedBy }) => (
        <input
          id={id}
          className={cx('ui-control', className)}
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
  };

export function Select({
  label,
  hint,
  error,
  options,
  placeholder,
  className,
  ...rest
}: SelectProps) {
  return (
    <Field label={label} hint={hint} error={error}>
      {({ id, describedBy }) => (
        <select
          id={id}
          className={cx('ui-control', className)}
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

export type Tone = 'neutral' | 'info' | 'success' | 'warning' | 'danger';

export interface BadgeProps extends ComponentProps<'span'> {
  tone?: Tone;
}

export function Badge({ tone = 'neutral', className, children, ...rest }: BadgeProps) {
  return (
    <span
      className={cx('ui-badge', tone !== 'neutral' && `ui-badge--${tone}`, className)}
      {...rest}
    >
      {children}
    </span>
  );
}

export interface AiDraftNoteProps extends ComponentProps<'p'> {
  /** What to check, after "Drafted by AI."; a generic reminder by default. */
  children?: ReactNode;
  /** "Drafted by AI." in the page's language (R3-02). */
  label?: string;
  /** The generic reminder in the page's language. */
  check?: string;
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
}: AiDraftNoteProps) {
  return (
    <p className={cx('ui-ai-note', className)} {...rest}>
      <span className="ui-ai-note__mark" aria-hidden="true">
        ✦
      </span>
      <span>
        <strong>{label}</strong> {children ?? check}
      </span>
    </p>
  );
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
    <Badge tone={sla.tone} className={cx(state === 'breached' && 'ui-badge--strong')}>
      <span className="ui-badge__glyph" aria-hidden="true">
        {sla.glyph}
      </span>
      {sla.word}
      {due && <span>· {due}</span>}
    </Badge>
  );
}
