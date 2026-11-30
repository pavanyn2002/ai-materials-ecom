'use client';
// A ticket's AI summary (docs/design/ai-assists-ops.md §1): asked on demand, shown labelled, gone
// when the page reloads. Nothing on the ticket changes. In the admin's look (TF-UI-30): the
// ask beside the title, the draft labelled under it as facts.
import { useActionState } from 'react';
import { Facts, Muted, SUB_TITLE } from '../../../../components/ds';
import { AiDraftNote, Button } from '../../../../components/kit';
import type { AiPanelState } from '../../../../lib/ai';
import { summariseTicket, type TicketSummary } from './ai-actions';

export function TicketSummaryPanel({ ticketId }: { ticketId: string }) {
  const [state, action, pending] = useActionState<AiPanelState<TicketSummary>, FormData>(
    summariseTicket,
    { status: 'idle' },
  );
  return (
    <section
      data-ds
      className="flex min-w-0 flex-col gap-3"
      aria-labelledby="ai-summary-title"
      aria-busy={pending}
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 id="ai-summary-title" className={SUB_TITLE}>
          Summary
        </h3>
        <form action={action}>
          <input type="hidden" name="ticketId" value={ticketId} />
          <Button type="submit" size="sm" variant="secondary" loading={pending}>
            {state.status === 'draft' ? 'Summarise again' : 'Summarise this ticket'}
          </Button>
        </form>
      </div>
      <div aria-live="polite" className="flex flex-col gap-3">
        {state.status === 'idle' && (
          <Muted>A short read of the timeline, internal notes included.</Muted>
        )}
        {(state.status === 'none' || state.status === 'error') && (
          <Muted role={state.status === 'error' ? 'alert' : undefined}>{state.message}</Muted>
        )}
        {state.status === 'draft' && (
          <>
            <AiDraftNote>Check it against the timeline before you act on it.</AiDraftNote>
            <Facts
              className="sm:grid-cols-1"
              items={[
                { key: 'about', label: 'About', value: state.draft.summary },
                { key: 'wants', label: 'The customer wants', value: state.draft.customerWants },
                ...(state.draft.openQuestions.length > 0
                  ? [
                      {
                        key: 'open',
                        label: 'Still open',
                        value: (
                          <ul className="flex list-disc flex-col gap-1 pl-5 font-normal">
                            {state.draft.openQuestions.map((question) => (
                              <li key={question}>{question}</li>
                            ))}
                          </ul>
                        ),
                      },
                    ]
                  : []),
                { key: 'next', label: 'Next step', value: state.draft.nextStep },
              ]}
            />
          </>
        )}
      </div>
    </section>
  );
}
