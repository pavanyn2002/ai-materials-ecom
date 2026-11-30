// Money (ADR-0025 D5): an amount as the kernel formats it, exact (`₹1,23,456.78`) or compact for
// dashboards (`₹1.2 L`), in a `<data>` element whose value is the paise. A server component.
import { formatInr, formatInrCompact, type Money as Amount } from '@platform/kernel';
import type { ComponentPropsWithoutRef } from 'react';
import { cn } from './cn';

export interface MoneyProps extends Omit<ComponentPropsWithoutRef<'data'>, 'value' | 'children'> {
  amount: Amount;
  /** The short form; the exact amount stays the element's value and title. */
  compact?: boolean;
}

export function Money({ amount, compact = false, className, ...props }: MoneyProps) {
  const exact = formatInr(amount);
  return (
    <data
      data-ds
      {...props}
      value={amount.amountPaise.toString()}
      title={compact ? exact : undefined}
      className={cn('tabular-nums', amount.amountPaise < 0n && 'text-danger-fg', className)}
    >
      {compact ? formatInrCompact(amount) : exact}
    </data>
  );
}
