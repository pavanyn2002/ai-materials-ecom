'use client';
// Checkbox and Switch (ADR-0025 D5) on React Aria: a real hidden input carries `name` and `value`
// to the form, the label is the whole row, and Space toggles it from the keyboard.
import { Check, Minus } from 'lucide-react';
import type { ReactNode } from 'react';
import {
  Checkbox as AriaCheckbox,
  Switch as AriaSwitch,
  composeRenderProps,
  type CheckboxProps as AriaCheckboxProps,
  type SwitchProps as AriaSwitchProps,
} from 'react-aria-components';
import { tv } from 'tailwind-variants';
import { withBase } from './utils';

const row =
  'group inline-flex min-h-10 cursor-default items-center gap-2.5 text-sm text-ink data-disabled:cursor-not-allowed data-disabled:opacity-50';

const box = tv({
  base: [
    'text-on-brand flex size-5 shrink-0 items-center justify-center rounded-sm border',
    'transition-[background-color,border-color] duration-(--ds-motion-fast) motion-reduce:transition-none',
    'group-data-focus-visible:ring-focus-ring group-data-focus-visible:ring-offset-surface group-data-focus-visible:ring-3 group-data-focus-visible:ring-offset-2',
  ],
  variants: {
    checked: {
      true: 'border-brand bg-brand group-data-hovered:bg-brand-hover',
      false: 'border-border-strong bg-surface',
    },
    invalid: { true: 'border-danger-border' },
  },
});

export interface CheckboxProps extends Omit<AriaCheckboxProps, 'children'> {
  children?: ReactNode;
}

export function Checkbox({ children, className, ...props }: CheckboxProps) {
  return (
    <AriaCheckbox data-ds {...props} className={withBase(className, row)}>
      {composeRenderProps(children, (label, { isSelected, isIndeterminate, isInvalid }) => (
        <>
          <span
            aria-hidden
            className={box({ checked: isSelected || isIndeterminate, invalid: isInvalid })}
          >
            {isIndeterminate ? (
              <Minus className="size-3.5" strokeWidth={3} />
            ) : isSelected ? (
              <Check className="size-3.5" strokeWidth={3} />
            ) : null}
          </span>
          {label}
        </>
      ))}
    </AriaCheckbox>
  );
}

const track = tv({
  base: [
    'flex h-6 w-10 shrink-0 items-center rounded-full border border-transparent px-0.5',
    'transition-colors duration-(--ds-motion-fast) motion-reduce:transition-none',
    'group-data-focus-visible:ring-focus-ring group-data-focus-visible:ring-offset-surface group-data-focus-visible:ring-3 group-data-focus-visible:ring-offset-2',
  ],
  variants: {
    on: { true: 'bg-brand group-data-hovered:bg-brand-hover', false: 'bg-border-strong' },
  },
});

const thumb = tv({
  base: 'bg-surface size-4.5 rounded-full shadow-xs transition-transform duration-(--ds-motion-normal) ease-(--ds-ease-spring) motion-reduce:transition-none',
  variants: { on: { true: 'translate-x-4', false: 'translate-x-0' } },
});

export interface SwitchProps extends Omit<AriaSwitchProps, 'children'> {
  children?: ReactNode;
}

/** An on/off setting that takes effect at once; in a form, use a Checkbox. */
export function Switch({ children, className, ...props }: SwitchProps) {
  return (
    <AriaSwitch data-ds {...props} className={withBase(className, row)}>
      {composeRenderProps(children, (label, { isSelected }) => (
        <>
          <span aria-hidden className={track({ on: isSelected })}>
            <span className={thumb({ on: isSelected })} />
          </span>
          {label}
        </>
      ))}
    </AriaSwitch>
  );
}
