'use client';
// MoneyField (ADR-0025 D5): React Aria's NumberField in rupees, over integer paise. The reader
// types rupees in their locale's grouping; the form receives paise as an integer string under
// `name`, parsed digit by digit from a two-decimal string, never by arithmetic on a float.
import { Minus, Plus } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import {
  Button as AriaButton,
  Group,
  Input as AriaInput,
  NumberField,
  type NumberFieldProps,
  type ValidationResult,
} from 'react-aria-components';
import { Description, FieldError, Label } from './field';
import { paiseToRupees, rupeesToPaise } from './paise';
import { focusRing, withBase } from './utils';

export interface MoneyFieldProps extends Omit<
  NumberFieldProps,
  'value' | 'defaultValue' | 'onChange' | 'formatOptions' | 'name' | 'children'
> {
  label?: ReactNode;
  description?: ReactNode;
  errorMessage?: string | ((validation: ValidationResult) => string);
  /** The form field that receives the amount in paise. */
  name?: string;
  valuePaise?: bigint | null;
  defaultValuePaise?: bigint | null;
  onChangePaise?: (paise: bigint | null) => void;
  /** Stepper buttons, for small whole-rupee amounts only. */
  showSteppers?: boolean;
}

/** ₹10 lakh crore: amounts stay far inside a double's exact integers in paise (2^53). */
const MAX_RUPEES = 1e12;

const FORMAT: Intl.NumberFormatOptions = {
  style: 'currency',
  currency: 'INR',
  minimumFractionDigits: 0,
  maximumFractionDigits: 2,
};

const stepper = `flex w-9 items-center justify-center self-stretch text-ink-muted data-hovered:text-ink data-disabled:opacity-40 ${focusRing}`;

export function MoneyField({
  label,
  description,
  errorMessage,
  name,
  valuePaise,
  defaultValuePaise,
  onChangePaise,
  showSteppers = false,
  minValue = 0,
  maxValue = MAX_RUPEES,
  className,
  ...props
}: MoneyFieldProps) {
  const [ownPaise, setOwnPaise] = useState<bigint | null>(defaultValuePaise ?? null);
  const controlled = valuePaise !== undefined;
  const paise = controlled ? valuePaise : ownPaise;
  return (
    <NumberField
      data-ds
      {...props}
      minValue={minValue}
      maxValue={maxValue}
      formatOptions={FORMAT}
      value={paiseToRupees(paise)}
      onChange={(rupees) => {
        const next = rupeesToPaise(rupees);
        if (!controlled) setOwnPaise(next);
        onChangePaise?.(next);
      }}
      className={withBase(className, 'group flex flex-col gap-1.5')}
    >
      {label ? <Label>{label}</Label> : null}
      <Group className="rounded-control border-border bg-surface text-ink data-hovered:border-border-strong data-focus-within:border-focus data-invalid:border-danger-border data-focus-visible:ring-focus-ring flex min-h-10 w-full items-center overflow-hidden border text-base data-disabled:opacity-50 data-focus-visible:ring-3 sm:text-sm">
        {showSteppers ? (
          <AriaButton slot="decrement" className={stepper}>
            <Minus aria-hidden className="size-4" />
          </AriaButton>
        ) : null}
        <AriaInput className="min-w-0 flex-1 bg-transparent px-3 py-2 text-end tabular-nums outline-none" />
        {showSteppers ? (
          <AriaButton slot="increment" className={stepper}>
            <Plus aria-hidden className="size-4" />
          </AriaButton>
        ) : null}
      </Group>
      {description ? <Description>{description}</Description> : null}
      <FieldError>{errorMessage}</FieldError>
      {name ? (
        <input
          type="hidden"
          name={name}
          value={paise?.toString() ?? ''}
          disabled={props.isDisabled}
        />
      ) : null}
    </NumberField>
  );
}
