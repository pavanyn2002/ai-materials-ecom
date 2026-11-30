'use client';
// Label, Description, FieldError, TextField and TextArea (ADR-0025 D5) on React Aria. The input
// keeps its native `name` and the browser's validation, so a server action receives the value and
// a form works before JavaScript loads; React Aria ties the label, description and error to it.
import type { ReactNode } from 'react';
import {
  FieldError as AriaFieldError,
  Input as AriaInput,
  Label as AriaLabel,
  Text,
  TextArea as AriaTextArea,
  TextField as AriaTextField,
  type FieldErrorProps,
  type InputProps,
  type LabelProps,
  type TextAreaProps as AriaTextAreaProps,
  type TextFieldProps as AriaTextFieldProps,
  type TextProps,
  type ValidationResult,
} from 'react-aria-components';
import { twMerge } from 'tailwind-merge';
import { focusRing, withBase } from './utils';

export function Label({ className, ...props }: LabelProps) {
  return (
    <AriaLabel data-ds {...props} className={twMerge('text-ink text-sm font-medium', className)} />
  );
}

export function Description({ className, ...props }: Omit<TextProps, 'slot'>) {
  return (
    <Text
      data-ds
      {...props}
      slot="description"
      className={twMerge('text-ink-muted text-sm', className)}
    />
  );
}

export function FieldError({ className, ...props }: FieldErrorProps) {
  return (
    <AriaFieldError data-ds {...props} className={withBase(className, 'text-danger-fg text-sm')} />
  );
}

/** The control's box, shared with Select and ComboBox. */
export const control = [
  'w-full min-h-10 rounded-control border border-border bg-surface px-3 py-2 text-base text-ink sm:text-sm',
  'placeholder:text-ink-subtle transition-[border-color,box-shadow] duration-(--ds-motion-fast) motion-reduce:transition-none',
  'data-hovered:border-border-strong data-focused:border-focus data-invalid:border-danger-border',
  'data-disabled:cursor-not-allowed data-disabled:opacity-50',
  focusRing,
].join(' ');

export function Input({ className, ...props }: InputProps) {
  return <AriaInput data-ds {...props} className={withBase(className, control)} />;
}

export function TextAreaInput({ className, ...props }: AriaTextAreaProps) {
  return (
    <AriaTextArea
      data-ds
      {...props}
      className={withBase(className, `${control} min-h-24 resize-y`)}
    />
  );
}

interface FieldText {
  label?: ReactNode;
  description?: ReactNode;
  /** Shown when the field is invalid; without it, the browser's own message is shown. */
  errorMessage?: string | ((validation: ValidationResult) => string);
  placeholder?: string;
}

export interface TextFieldProps extends AriaTextFieldProps, FieldText {}

/** A labelled single-line field with its description and error. */
export function TextField({
  label,
  description,
  errorMessage,
  placeholder,
  className,
  ...props
}: TextFieldProps) {
  return (
    <AriaTextField data-ds {...props} className={withBase(className, 'flex flex-col gap-1.5')}>
      {label ? <Label>{label}</Label> : null}
      <Input placeholder={placeholder} />
      {description ? <Description>{description}</Description> : null}
      <FieldError>{errorMessage}</FieldError>
    </AriaTextField>
  );
}

export interface TextAreaProps extends AriaTextFieldProps, FieldText {
  rows?: number;
}

/** A labelled multi-line field. */
export function TextArea({
  label,
  description,
  errorMessage,
  placeholder,
  rows = 4,
  className,
  ...props
}: TextAreaProps) {
  return (
    <AriaTextField data-ds {...props} className={withBase(className, 'flex flex-col gap-1.5')}>
      {label ? <Label>{label}</Label> : null}
      <TextAreaInput placeholder={placeholder} rows={rows} />
      {description ? <Description>{description}</Description> : null}
      <FieldError>{errorMessage}</FieldError>
    </AriaTextField>
  );
}
