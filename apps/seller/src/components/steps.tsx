// The onboarding steps as a numbered list: each step's state as an icon and a word, its detail,
// and a link to where it is done (seller-hub.md §3). The next step is marked. In the app's look
// (TF-UI-40): a `data-ds` root of rows, the state a badge; `@brand/site-ui`'s pill `Steps` has no
// room for a step's detail and link, so the hub keeps its own.
import Link from 'next/link';
import type { ReactNode } from 'react';
import type { Step, StepState } from '../lib/onboarding';
import { Badge, ROW_LINK, TONE_BADGE, cn } from './ds';
import { CheckIcon, ClockIcon, HandIcon, ShieldIcon } from './icons';

export const STATE_TAG: Record<StepState, { label: string; icon: ReactNode }> = {
  done: { label: 'Done', icon: <CheckIcon /> },
  todo: { label: 'To do', icon: <HandIcon /> },
  waiting: { label: 'With us', icon: <ClockIcon /> },
  blocked: { label: 'Needs attention', icon: <ShieldIcon /> },
  later: { label: 'Later', icon: <ClockIcon /> },
};

/** The step's number: filled once done, ringed in the signal colour when it is next. */
// i18n-ignore: class names
const NUMBER =
  'flex size-8 items-center justify-center rounded-full border text-sm font-semibold tabular-nums';

export function Steps({ steps, next }: { steps: readonly Step[]; next?: Step | undefined }) {
  return (
    <ol data-ds aria-label="Onboarding steps" className="flex min-w-0 flex-col gap-1">
      {steps.map((step, i) => {
        const tag = STATE_TAG[step.state];
        const isNext = next?.key === step.key;
        return (
          <li
            key={step.key}
            data-state={step.state}
            data-next={isNext || undefined}
            className={cn(
              'grid grid-cols-[2rem_minmax(0,1fr)] items-start gap-x-3 gap-y-2 rounded-xl px-3 py-3 sm:grid-cols-[2rem_minmax(0,1fr)_auto]',
              isNext && 'bg-signal-soft',
            )}
          >
            <span
              aria-hidden="true"
              className={cn(
                NUMBER,
                step.state === 'done'
                  ? 'border-brand bg-brand text-on-brand'
                  : isNext
                    ? 'border-signal bg-surface text-signal-ink'
                    : 'border-border bg-surface text-ink-muted',
              )}
            >
              {i + 1}
            </span>
            <div className="flex min-w-0 flex-col gap-0.5">
              <p className="flex flex-wrap items-center gap-2 font-semibold text-ink">
                {step.state === 'done' || step.state === 'later' ? (
                  step.title
                ) : (
                  <Link href={step.href} className={ROW_LINK}>
                    {step.title}
                  </Link>
                )}
                {isNext ? <Badge tone="signal">Next</Badge> : null}
              </p>
              <p className="text-sm leading-relaxed text-ink-muted">{step.detail}</p>
            </div>
            <Badge
              tone={TONE_BADGE[step.state]}
              className="col-start-2 justify-self-start sm:col-start-3 sm:row-start-1"
            >
              {tag.icon} {tag.label}
            </Badge>
          </li>
        );
      })}
    </ol>
  );
}
