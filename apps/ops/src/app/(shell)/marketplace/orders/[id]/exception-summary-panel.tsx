'use client';
// An order exception's AI summary (docs/design/grounded-assistance.md §3.5, A2, A7; plan
// TD-20): asked on demand, shown labelled with the records each point rests on, gone when the
// page reloads. Nothing about the exception changes; without a summary the record stands.
import { useActionState } from 'react';
import { Muted } from '../../../../../components/ds';
import { AiDraftNote, Button } from '../../../../../components/kit';
import type { AiPanelState } from '../../../../../lib/ai';
import { sourcesOf, type ExceptionSummary } from '../../../../../lib/order-exceptions';
import { summariseException } from './exception-actions';

export function ExceptionSummaryPanel({ exceptionId }: { exceptionId: string }) {
  const [state, action, pending] = useActionState<AiPanelState<ExceptionSummary>, FormData>(
    summariseException,
    { status: 'idle' },
  );
  return (
    <section data-ds className="flex min-w-0 flex-col gap-3" aria-busy={pending}>
      <form action={action}>
        <input type="hidden" name="exceptionId" value={exceptionId} />
        <Button type="submit" size="sm" variant="secondary" loading={pending}>
          {state.status === 'draft' ? 'Summarise again' : 'Summarise this exception'}
        </Button>
      </form>
      <div aria-live="polite" className="flex flex-col gap-3">
        {(state.status === 'none' || state.status === 'error') && (
          <Muted role={state.status === 'error' ? 'alert' : undefined}>{state.message}</Muted>
        )}
        {state.status === 'draft' && (
          <>
            <AiDraftNote>
              Written only from this exception’s record. Check it against the record before you act
              on it; it does not say who is at fault or what to do.
            </AiDraftNote>
            <ul className="flex flex-col gap-2 text-sm">
              {state.draft.points.map((point, i) => (
                <li key={`${i}:${point.text}`} data-slot="ai-point" className="flex flex-col">
                  <span>{point.text}</span>
                  <Muted>From: {sourcesOf(point).join(' · ')}</Muted>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    </section>
  );
}
