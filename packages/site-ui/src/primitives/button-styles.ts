// Button's look (ADR-0025 D5), in a module with no client code, so a server component can style
// a plain link or element as a button with `button({ tone, size })`.
import { tv, type VariantProps } from 'tailwind-variants';
import { focusRing } from './cn';

export const button = tv({
  base: [
    'rounded-control inline-flex cursor-default items-center justify-center gap-2 text-center font-medium',
    'transition-[background-color,border-color,color,box-shadow,scale] duration-(--ds-motion-fast) ease-out',
    'data-pressed:scale-98 motion-reduce:transition-none motion-reduce:data-pressed:scale-100',
    'data-disabled:cursor-not-allowed data-disabled:opacity-50 [&_svg]:size-4 [&_svg]:shrink-0',
    focusRing,
  ],
  variants: {
    tone: {
      brand: 'bg-brand text-on-brand data-hovered:bg-brand-hover shadow-xs',
      signal: 'bg-signal text-on-signal data-hovered:bg-signal-hover shadow-xs',
      outline: 'border-border bg-surface text-ink data-hovered:bg-surface-sunken border',
      ghost: 'text-ink data-hovered:bg-surface-sunken',
      danger: 'bg-danger text-on-danger data-hovered:bg-danger-hover shadow-xs',
      link: 'text-brand-ink underline-offset-4 data-hovered:underline',
    },
    size: {
      sm: 'min-h-8 px-3 py-1 text-sm',
      md: 'min-h-10 px-4 py-2 text-sm',
      lg: 'min-h-11 px-6 py-2.5 text-base',
      icon: 'size-10 p-0',
    },
  },
  defaultVariants: { tone: 'brand', size: 'md' },
});

export type ButtonVariants = VariantProps<typeof button>;
