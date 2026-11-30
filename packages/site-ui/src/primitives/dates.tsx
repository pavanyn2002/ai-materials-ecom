'use client';
// DatePicker, DateRangePicker and TimePicker (ADR-0025 D2, D5) on React Aria with
// @internationalized/date: typed segments in the reader's locale (en-IN, hi-IN, kn-IN through the
// app's I18nProvider), a calendar in a popover, and hidden inputs that send ISO values to the form.
import { CalendarDays, ChevronLeft, ChevronRight } from 'lucide-react';
import type { ReactNode } from 'react';
import {
  Button as AriaButton,
  Calendar as AriaCalendar,
  CalendarCell,
  CalendarGrid,
  DateInput,
  DatePicker as AriaDatePicker,
  DateRangePicker as AriaDateRangePicker,
  DateSegment,
  Dialog,
  Group,
  Heading,
  RangeCalendar as AriaRangeCalendar,
  TimeField as AriaTimeField,
  type CalendarProps,
  type DatePickerProps as AriaDatePickerProps,
  type DateRangePickerProps as AriaDateRangePickerProps,
  type DateValue,
  type RangeCalendarProps,
  type TimeFieldProps as AriaTimeFieldProps,
  type TimeValue,
  type ValidationResult,
} from 'react-aria-components';
import { Description, FieldError, Label } from './field';
import { Popover } from './select';
import { focusRing, withBase } from './utils';

interface FieldText {
  label?: ReactNode;
  description?: ReactNode;
  errorMessage?: string | ((validation: ValidationResult) => string);
}

/** The box that holds the segments, like a text field's. */
const group = [
  'flex min-h-10 w-full items-center gap-1 rounded-control border border-border bg-surface ps-3 text-base text-ink sm:text-sm',
  'data-hovered:border-border-strong data-focus-within:border-focus data-invalid:border-danger-border data-disabled:opacity-50',
  'data-focus-visible:ring-3 data-focus-visible:ring-focus-ring',
].join(' ');

const segment =
  'rounded-sm px-0.5 tabular-nums caret-transparent outline-none data-placeholder:text-ink-subtle data-[type=literal]:px-0 data-focused:bg-brand data-focused:text-on-brand';

function Segments() {
  return (
    <DateInput className="flex flex-1 py-2">
      {(part) => <DateSegment segment={part} className={segment} />}
    </DateInput>
  );
}

function CalendarButton() {
  return (
    <AriaButton
      className={`rounded-e-control text-ink-muted data-hovered:text-ink flex size-10 shrink-0 items-center justify-center ${focusRing}`}
    >
      <CalendarDays aria-hidden className="size-4" />
    </AriaButton>
  );
}

const navButton = `flex size-9 items-center justify-center rounded-control text-ink data-hovered:bg-surface-sunken data-disabled:opacity-40 ${focusRing}`;

function CalendarHeader() {
  return (
    <header className="mb-2 flex items-center justify-between gap-2">
      <AriaButton slot="previous" className={navButton}>
        <ChevronLeft aria-hidden className="size-4" />
      </AriaButton>
      <Heading className="font-heading text-sm font-semibold" />
      <AriaButton slot="next" className={navButton}>
        <ChevronRight aria-hidden className="size-4" />
      </AriaButton>
    </header>
  );
}

const cell = [
  'flex size-9 cursor-default items-center justify-center rounded-control text-sm tabular-nums outline-none',
  'data-hovered:bg-surface-sunken data-outside-month:hidden data-disabled:text-ink-subtle data-unavailable:text-ink-subtle data-unavailable:line-through',
  'data-selected:bg-brand data-selected:text-on-brand data-focus-visible:ring-3 data-focus-visible:ring-focus-ring',
].join(' ');

export function Calendar<T extends DateValue>({ className, ...props }: CalendarProps<T>) {
  return (
    <AriaCalendar data-ds {...props} className={withBase(className, 'w-fit')}>
      <CalendarHeader />
      <CalendarGrid weekdayStyle="short">
        {(date) => <CalendarCell date={date} className={cell} />}
      </CalendarGrid>
    </AriaCalendar>
  );
}

export function RangeCalendar<T extends DateValue>({ className, ...props }: RangeCalendarProps<T>) {
  return (
    <AriaRangeCalendar data-ds {...props} className={withBase(className, 'w-fit')}>
      <CalendarHeader />
      <CalendarGrid weekdayStyle="short">
        {(date) => (
          <CalendarCell
            date={date}
            className={`${cell} data-selection-end:rounded-e-control data-selection-start:rounded-s-control data-selected:rounded-none`}
          />
        )}
      </CalendarGrid>
    </AriaRangeCalendar>
  );
}

export interface DatePickerProps<T extends DateValue> extends AriaDatePickerProps<T>, FieldText {}

/** A date, typed or picked; the form receives `YYYY-MM-DD` under `name`. */
export function DatePicker<T extends DateValue>({
  label,
  description,
  errorMessage,
  className,
  ...props
}: DatePickerProps<T>) {
  return (
    <AriaDatePicker
      data-ds
      {...props}
      className={withBase(className, 'group flex flex-col gap-1.5')}
    >
      {label ? <Label>{label}</Label> : null}
      <Group className={group}>
        <Segments />
        <CalendarButton />
      </Group>
      {description ? <Description>{description}</Description> : null}
      <FieldError>{errorMessage}</FieldError>
      <Popover className="p-3">
        <Dialog className="outline-none">
          <Calendar />
        </Dialog>
      </Popover>
    </AriaDatePicker>
  );
}

export interface DateRangePickerProps<T extends DateValue>
  extends AriaDateRangePickerProps<T>, FieldText {}

/** A start and an end date; the form receives them under `startName` and `endName`. */
export function DateRangePicker<T extends DateValue>({
  label,
  description,
  errorMessage,
  className,
  ...props
}: DateRangePickerProps<T>) {
  return (
    <AriaDateRangePicker
      data-ds
      {...props}
      className={withBase(className, 'group flex flex-col gap-1.5')}
    >
      {label ? <Label>{label}</Label> : null}
      <Group className={group}>
        <DateInput slot="start" className="flex py-2">
          {(part) => <DateSegment segment={part} className={segment} />}
        </DateInput>
        <span aria-hidden className="text-ink-muted px-1">
          –
        </span>
        <DateInput slot="end" className="flex flex-1 py-2">
          {(part) => <DateSegment segment={part} className={segment} />}
        </DateInput>
        <CalendarButton />
      </Group>
      {description ? <Description>{description}</Description> : null}
      <FieldError>{errorMessage}</FieldError>
      <Popover className="p-3">
        <Dialog className="outline-none">
          <RangeCalendar />
        </Dialog>
      </Popover>
    </AriaDateRangePicker>
  );
}

export interface TimePickerProps<T extends TimeValue> extends AriaTimeFieldProps<T>, FieldText {}

/** A time of day, typed in segments; the form receives `HH:mm:ss` under `name`. */
export function TimePicker<T extends TimeValue>({
  label,
  description,
  errorMessage,
  className,
  ...props
}: TimePickerProps<T>) {
  return (
    <AriaTimeField
      data-ds
      {...props}
      className={withBase(className, 'group flex flex-col gap-1.5')}
    >
      {label ? <Label>{label}</Label> : null}
      <DateInput className={`${group} py-2 pe-3`}>
        {(part) => <DateSegment segment={part} className={segment} />}
      </DateInput>
      {description ? <Description>{description}</Description> : null}
      <FieldError>{errorMessage}</FieldError>
    </AriaTimeField>
  );
}
