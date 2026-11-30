'use client';
// Select and ComboBox (ADR-0025 D5) on React Aria: typeahead, a listbox screen readers announce
// with virtual focus, and a hidden native input that carries `name` to the form.
import { Check, ChevronDown } from 'lucide-react';
import type { ReactNode } from 'react';
import {
  Button as AriaButton,
  ComboBox as AriaComboBox,
  ListBox,
  ListBoxItem,
  Popover as AriaPopover,
  Select as AriaSelect,
  SelectValue,
  composeRenderProps,
  type ComboBoxProps as AriaComboBoxProps,
  type ListBoxItemProps,
  type PopoverProps,
  type SelectProps as AriaSelectProps,
  type ValidationResult,
} from 'react-aria-components';
import { control, Description, FieldError, Input, Label } from './field';
import { focusRing, withBase } from './utils';

/** The floating panel under a Select, ComboBox or menu, as wide as its trigger at least. */
export function Popover({ className, ...props }: PopoverProps) {
  return (
    <AriaPopover
      data-ds
      offset={6}
      {...props}
      className={withBase(
        className,
        'ds-pop rounded-container border-border bg-surface text-ink shadow-overlay min-w-(--trigger-width) overflow-auto border p-1 outline-none',
      )}
    />
  );
}

const listBox = 'max-h-72 overflow-auto outline-none';

/** One option. Give it an `id`, which the form receives as the value. */
export function SelectItem({ className, children, ...props }: ListBoxItemProps) {
  const text = typeof children === 'string' ? children : undefined;
  return (
    <ListBoxItem
      textValue={text}
      {...props}
      className={withBase(
        className,
        'rounded-control data-focused:bg-surface-sunken flex min-h-9 cursor-default items-center gap-2 px-2.5 py-1.5 text-sm outline-none data-disabled:opacity-50 data-selected:font-medium',
      )}
    >
      {composeRenderProps(children, (label, { isSelected }) => (
        <>
          <span className="flex-1">{label}</span>
          {isSelected ? <Check aria-hidden className="text-brand-ink size-4" /> : null}
        </>
      ))}
    </ListBoxItem>
  );
}

interface FieldText {
  label?: ReactNode;
  description?: ReactNode;
  errorMessage?: string | ((validation: ValidationResult) => string);
}

export interface SelectProps<T extends object>
  extends Omit<AriaSelectProps<T>, 'children'>, FieldText {
  items?: Iterable<T>;
  children: ReactNode | ((item: T) => ReactNode);
}

/** A labelled choice of one option from a short list. */
export function Select<T extends object>({
  label,
  description,
  errorMessage,
  items,
  children,
  className,
  ...props
}: SelectProps<T>) {
  return (
    <AriaSelect data-ds {...props} className={withBase(className, 'group flex flex-col gap-1.5')}>
      {label ? <Label>{label}</Label> : null}
      <AriaButton
        className={`${control} data-pressed:bg-surface-sunken flex items-center gap-2 text-start`}
      >
        <SelectValue className="data-placeholder:text-ink-subtle flex-1 truncate" />
        <ChevronDown aria-hidden className="text-ink-muted size-4 shrink-0" />
      </AriaButton>
      {description ? <Description>{description}</Description> : null}
      <FieldError>{errorMessage}</FieldError>
      <Popover>
        <ListBox items={items} className={listBox}>
          {children}
        </ListBox>
      </Popover>
    </AriaSelect>
  );
}

export interface ComboBoxProps<T extends object>
  extends Omit<AriaComboBoxProps<T>, 'children'>, FieldText {
  placeholder?: string;
  children: ReactNode | ((item: T) => ReactNode);
}

/** A labelled choice from a long list, narrowed by typing. */
export function ComboBox<T extends object>({
  label,
  description,
  errorMessage,
  placeholder,
  children,
  className,
  ...props
}: ComboBoxProps<T>) {
  // `defaultItems` lets it filter as one types; `items` leaves the filtering to the caller.
  return (
    <AriaComboBox data-ds {...props} className={withBase(className, 'group flex flex-col gap-1.5')}>
      {label ? <Label>{label}</Label> : null}
      <div className="relative">
        <Input placeholder={placeholder} className="pe-10" />
        <AriaButton
          className={`rounded-e-control text-ink-muted data-hovered:text-ink absolute inset-y-0 end-0 flex w-10 items-center justify-center ${focusRing}`}
        >
          <ChevronDown aria-hidden className="size-4" />
        </AriaButton>
      </div>
      {description ? <Description>{description}</Description> : null}
      <FieldError>{errorMessage}</FieldError>
      <Popover>
        <ListBox className={listBox}>{children}</ListBox>
      </Popover>
    </AriaComboBox>
  );
}
