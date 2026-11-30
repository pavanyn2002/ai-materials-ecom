// The public pages' building blocks (TF-UI-10), re-skinned for TB-02 (docs/design/re-skin.md,
// "Landing pages"): solid surfaces and hairline rules on the product's semantic tokens and
// @brand/site-ui (ADR-0025), no glass and no decorative blobs, so the palette is the brand's. Each is
// a server component and a `data-ds` root, so Tailwind's preflight stands inside it and legacy
// markup stays outside (legacy-base.css). They hold no words of their own: every heading and line
// comes from the page, in its language.
import { cn } from '@brand/site-ui';
import { Check } from 'lucide-react';
import Link from 'next/link';
import type { ComponentPropsWithoutRef, ReactNode } from 'react';

export { cta } from '../ds/styles';

/** The page column every landing section uses: 80 rem, 16 px gutters on a phone. */
export const COLUMN = 'mx-auto w-full max-w-7xl px-4 sm:px-6';

type SectionProps = Omit<ComponentPropsWithoutRef<'section'>, 'title'> & {
  /** `surface` is white on the cream page; `sunken` a quiet band; `none` the page itself. */
  tone?: 'none' | 'surface' | 'sunken';
  /** The inner column; full-bleed sections pass false and lay out their own. */
  column?: boolean;
};

/** A landing section with the site's rhythm: generous on desktop, tighter on a phone. */
export function Section({
  tone = 'none',
  column = true,
  className,
  children,
  ...props
}: SectionProps) {
  return (
    <section
      data-ds
      {...props}
      className={cn(
        'py-12 sm:py-16',
        tone === 'surface' && 'bg-surface',
        tone === 'sunken' && 'bg-surface-sunken',
        className,
      )}
    >
      {column ? <div className={COLUMN}>{children}</div> : children}
    </section>
  );
}

/** The small label above a heading: spaced capitals after a short rule. */
export function Eyebrow({
  children,
  tone = 'signal',
}: {
  children: ReactNode;
  tone?: 'signal' | 'brand';
}) {
  return (
    <p
      className={cn(
        'inline-flex items-center gap-2 text-xs font-semibold tracking-[0.14em] uppercase before:block before:h-0.5 before:w-6 before:bg-current',
        tone === 'signal' ? 'text-signal-ink' : 'text-brand-ink',
      )}
    >
      {children}
    </p>
  );
}

/** A section's head: eyebrow, the heading (Poppins) and a lede, left or centred. */
export function SectionHead({
  id,
  eyebrow,
  title,
  lede,
  align = 'start',
  level = 2,
  action,
}: {
  id: string;
  eyebrow?: ReactNode;
  title: ReactNode;
  lede?: ReactNode;
  align?: 'start' | 'center';
  level?: 1 | 2;
  /** A link beside the heading on wide screens ("View all"). */
  action?: ReactNode;
}) {
  const Heading = level === 1 ? 'h1' : 'h2';
  return (
    <header
      className={cn(
        'mb-8 flex flex-col gap-3 sm:mb-10',
        align === 'center' && 'items-center text-center',
        action != null && 'sm:flex-row sm:items-end sm:justify-between',
      )}
    >
      <div className={cn('flex flex-col gap-3', align === 'center' && 'items-center')}>
        {eyebrow ? <Eyebrow>{eyebrow}</Eyebrow> : null}
        <Heading
          id={id}
          className={cn(
            'font-heading font-bold tracking-tight text-balance text-ink',
            level === 1 ? 'text-3xl sm:text-5xl' : 'text-2xl sm:text-4xl',
          )}
        >
          {title}
        </Heading>
        {lede ? (
          <p className="max-w-2xl text-base leading-relaxed text-pretty text-ink-muted sm:text-lg">
            {lede}
          </p>
        ) : null}
      </div>
      {action ? <div className="shrink-0">{action}</div> : null}
    </header>
  );
}

/** A "View all" style link with an arrow. */
export function MoreLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link
      href={href}
      className="inline-flex items-center gap-1 text-sm font-semibold text-brand-ink underline-offset-4 hover:underline"
    >
      {children}
      <span aria-hidden="true">→</span>
    </Link>
  );
}

export interface Feature {
  title: string;
  text: string;
  icon?: ReactNode;
}

/** The "difference" and "why us" cards: an icon tile, a title, a line. */
export function FeatureCards({
  items,
  columns = 3,
}: {
  items: readonly Feature[];
  columns?: 2 | 3 | 4;
}) {
  if (items.length === 0) return null;
  return (
    <ul
      className={cn(
        'grid gap-4 sm:grid-cols-2',
        columns === 3 && 'lg:grid-cols-3',
        columns === 4 && 'lg:grid-cols-4',
      )}
    >
      {items.map((item) => (
        <li
          key={item.title}
          className="flex flex-col gap-3 rounded-container border border-border bg-surface p-5 transition-colors hover:border-border-strong motion-reduce:transition-none"
        >
          {item.icon ? (
            <span
              className="flex size-10 items-center justify-center rounded-xl bg-signal-soft text-signal-ink [&_svg]:size-5"
              aria-hidden="true"
            >
              {item.icon}
            </span>
          ) : null}
          <h3 className="font-heading text-lg font-semibold text-ink">{item.title}</h3>
          <p className="text-sm leading-relaxed text-ink-muted">{item.text}</p>
        </li>
      ))}
    </ul>
  );
}

/**
 * Numbered steps on a rule. `row` lays them side by side from `lg` (a page's "How it works");
 * `column` stacks them with the number in its own column (beside a section's head).
 */
export function StepCards({
  steps,
  layout = 'row',
}: {
  steps: readonly { title: string; text: string }[];
  layout?: 'row' | 'column';
}) {
  if (steps.length === 0) return null;
  const column = layout === 'column';
  return (
    <ol
      className={cn(
        'grid',
        column
          ? 'gap-0'
          : 'gap-6 sm:grid-cols-2 lg:auto-cols-fr lg:grid-flow-col lg:grid-cols-none',
      )}
    >
      {steps.map((step, index) => (
        <li
          key={`${index}-${step.title}`}
          className={cn(
            column
              ? 'grid grid-cols-[2.5rem_minmax(0,1fr)] gap-x-4 gap-y-1 border-t border-border py-5 first:border-t-0 first:pt-0 last:pb-0'
              : 'flex flex-col gap-2 border-t-2 border-brand pt-4',
          )}
        >
          <span
            className={cn(
              'font-heading text-sm font-bold text-brand-ink tabular-nums',
              column && 'row-span-2 pt-0.5',
            )}
            aria-hidden="true"
          >
            {String(index + 1).padStart(2, '0')}
          </span>
          <h3 className="font-heading text-base font-semibold text-ink">{step.title}</h3>
          <p className="text-sm leading-relaxed text-ink-muted">{step.text}</p>
        </li>
      ))}
    </ol>
  );
}

/** Questions on native disclosures: they open without scripts and keep their state per item. */
export function FaqList({ faqs }: { faqs: readonly { question: string; answer: string }[] }) {
  if (faqs.length === 0) return null;
  return (
    <div className="divide-y divide-border rounded-container border border-border bg-surface">
      {faqs.map((faq) => (
        <details key={faq.question} className="group px-5 py-4">
          <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-4 font-medium text-ink outline-none focus-visible:ring-3 focus-visible:ring-focus-ring [&::-webkit-details-marker]:hidden">
            {faq.question}
            <span
              className="shrink-0 text-xl leading-none text-ink-muted transition-transform group-open:rotate-45 motion-reduce:transition-none"
              aria-hidden="true"
            >
              +
            </span>
          </summary>
          <p className="mt-3 text-sm leading-relaxed whitespace-pre-line text-ink-muted">
            {faq.answer}
          </p>
        </details>
      ))}
    </div>
  );
}

/** The "Ready when you are" band: a solid brand panel under a highlight rule, words and actions. */
export function CtaBanner({
  id,
  title,
  text,
  children,
}: {
  id: string;
  title: string;
  text?: string;
  children: ReactNode;
}) {
  return (
    <section data-ds aria-labelledby={id} className="py-12 sm:py-16">
      <div className={COLUMN}>
        <div className="rounded-container border-t-4 border-highlight bg-brand px-6 py-10 text-on-brand sm:px-12 sm:py-12">
          <div className="flex flex-col gap-6 lg:flex-row lg:items-center lg:justify-between">
            <div className="flex max-w-2xl flex-col gap-3">
              <h2 id={id} className="font-heading text-2xl font-bold tracking-tight sm:text-4xl">
                {title}
              </h2>
              {text ? <p className="text-base leading-relaxed opacity-90">{text}</p> : null}
            </div>
            <div className="flex flex-wrap gap-3">{children}</div>
          </div>
        </div>
      </div>
    </section>
  );
}

/** The trust strip: short facts of the escrow policy, ticked, on a quiet ruled band. */
export function TrustStrip({ label, items }: { label: string; items: readonly string[] }) {
  return (
    <section data-ds aria-label={label} className="border-b border-border bg-surface-sunken py-5">
      <ul className={cn(COLUMN, 'flex flex-wrap gap-x-8 gap-y-3')}>
        {items.map((item) => (
          <li key={item} className="flex items-center gap-2 text-sm font-medium text-ink">
            <Check className="size-4 shrink-0 text-success-fg" aria-hidden="true" />
            {item}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** A card for a contact fact or a short block of text. */
export function InfoCard({
  title,
  icon,
  children,
  className,
}: {
  title: string;
  icon?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        'flex flex-col gap-3 rounded-container border border-border bg-surface p-5',
        className,
      )}
    >
      <div className="flex items-center gap-3">
        {icon ? (
          <span
            className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-brand-soft text-brand-ink [&_svg]:size-5"
            aria-hidden="true"
          >
            {icon}
          </span>
        ) : null}
        <h3 className="font-heading text-base font-semibold text-ink">{title}</h3>
      </div>
      <div className="text-sm leading-relaxed text-ink-muted">{children}</div>
    </div>
  );
}
