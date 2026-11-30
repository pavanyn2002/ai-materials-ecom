// Badge, Card, Separator, Alert, Skeleton and SkipLinks (ADR-0025 D5): server components that
// ship no JavaScript. No React Aria here; classes are joined with `cn` alone.
import type { ComponentPropsWithoutRef, ReactNode } from 'react';
import { tv, type VariantProps } from 'tailwind-variants';
import { cn, focusRingNative } from './cn';

export const badge = tv({
  base: 'inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-medium whitespace-nowrap [&_svg]:size-3',
  variants: {
    tone: {
      neutral: 'border-border bg-surface-sunken text-ink-muted',
      brand: 'bg-brand-soft text-brand-ink border-transparent',
      signal: 'bg-signal-soft text-signal-ink border-transparent',
      highlight: 'bg-highlight-soft text-highlight-ink border-transparent',
      success: 'border-success-border bg-success-bg text-success-fg',
      warning: 'border-warning-border bg-warning-bg text-warning-fg',
      danger: 'border-danger-border bg-danger-bg text-danger-fg',
      info: 'border-info-border bg-info-bg text-info-fg',
    },
  },
  defaultVariants: { tone: 'neutral' },
});

export interface BadgeProps extends ComponentPropsWithoutRef<'span'>, VariantProps<typeof badge> {}

/** A short status or count. Its words carry the meaning; the colour only repeats it. */
export function Badge({ tone, className, ...props }: BadgeProps) {
  return <span data-ds {...props} className={badge({ tone, className })} />;
}

/** A surface that groups related content. */
export function Card({ className, ...props }: ComponentPropsWithoutRef<'div'>) {
  return (
    <div
      data-ds
      {...props}
      className={cn(
        'rounded-container border-border bg-surface text-ink shadow-raised flex flex-col gap-4 border p-5',
        className,
      )}
    />
  );
}

export function CardHeader({ className, ...props }: ComponentPropsWithoutRef<'div'>) {
  return <div data-ds {...props} className={cn('flex flex-col gap-1', className)} />;
}

/** The card's title; `as` keeps the page's heading levels in order. */
export function CardTitle({
  as: Heading = 'h3',
  className,
  ...props
}: ComponentPropsWithoutRef<'h3'> & { as?: 'h2' | 'h3' | 'h4' }) {
  return (
    <Heading
      data-ds
      {...props}
      className={cn('font-heading text-ink text-lg leading-snug font-semibold', className)}
    />
  );
}

export function CardDescription({ className, ...props }: ComponentPropsWithoutRef<'p'>) {
  return <p data-ds {...props} className={cn('text-ink-muted text-sm', className)} />;
}

export function CardContent({ className, ...props }: ComponentPropsWithoutRef<'div'>) {
  return <div data-ds {...props} className={cn('text-sm', className)} />;
}

export function CardFooter({ className, ...props }: ComponentPropsWithoutRef<'div'>) {
  return <div data-ds {...props} className={cn('flex flex-wrap items-center gap-2', className)} />;
}

export interface SeparatorProps extends ComponentPropsWithoutRef<'div'> {
  orientation?: 'horizontal' | 'vertical';
  /** A purely visual rule is hidden from assistive technology. */
  decorative?: boolean;
}

export function Separator({
  orientation = 'horizontal',
  decorative = false,
  className,
  ...props
}: SeparatorProps) {
  return (
    <div
      data-ds
      {...props}
      {...(decorative
        ? { 'aria-hidden': true }
        : { role: 'separator', 'aria-orientation': orientation })}
      className={cn(
        'bg-border shrink-0',
        orientation === 'horizontal' ? 'h-px w-full' : 'h-full w-px self-stretch',
        className,
      )}
    />
  );
}

export const alert = tv({
  slots: {
    root: 'rounded-container flex gap-3 border p-4 text-sm [&>svg]:mt-0.5 [&>svg]:size-4 [&>svg]:shrink-0',
    title: 'font-semibold',
    body: 'mt-0.5',
  },
  variants: {
    tone: {
      info: { root: 'border-info-border bg-info-bg text-info-fg' },
      success: { root: 'border-success-border bg-success-bg text-success-fg' },
      warning: { root: 'border-warning-border bg-warning-bg text-warning-fg' },
      danger: { root: 'border-danger-border bg-danger-bg text-danger-fg' },
    },
  },
  defaultVariants: { tone: 'info' },
});

export interface AlertProps
  extends Omit<ComponentPropsWithoutRef<'div'>, 'title'>, VariantProps<typeof alert> {
  title?: ReactNode;
  /** An icon before the text, decorative (`aria-hidden`). */
  icon?: ReactNode;
}

/**
 * A message in the page. A danger alert is announced at once (`role="alert"`); the others are
 * polite (`role="status"`). Server-rendered on arrival, so it is read with the page.
 */
export function Alert({ tone = 'info', title, icon, className, children, ...props }: AlertProps) {
  const slots = alert({ tone });
  return (
    <div
      data-ds
      role={tone === 'danger' ? 'alert' : 'status'}
      {...props}
      className={slots.root({ className })}
    >
      {icon}
      <div>
        {title ? <p className={slots.title()}>{title}</p> : null}
        {children ? <div className={slots.body()}>{children}</div> : null}
      </div>
    </div>
  );
}

/** A placeholder while content loads; hidden from assistive technology. */
export function Skeleton({ className, ...props }: ComponentPropsWithoutRef<'div'>) {
  return (
    <div
      data-ds
      aria-hidden
      {...props}
      className={cn('ds-skeleton rounded-control bg-surface-sunken', className)}
    />
  );
}

export interface SkipLink {
  href: `#${string}`;
  label: string;
}

/** Links to the page's landmarks, shown when focused (WCAG 2.4.1). */
export function SkipLinks({ links, label }: { links: readonly SkipLink[]; label: string }) {
  return (
    <nav data-ds aria-label={label} className="contents">
      <ul className="contents">
        {links.map((link) => (
          <li key={link.href} className="contents">
            <a
              href={link.href}
              className={cn(
                'rounded-control bg-brand text-on-brand shadow-overlay sr-only px-4 py-2 text-sm font-medium',
                'focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50',
                focusRingNative,
              )}
            >
              {link.label}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}
