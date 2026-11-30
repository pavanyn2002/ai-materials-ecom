'use client';
// A lead's AI summary (docs/design/ai-assists-ops.md §1): what the person is after, what they need
// to move forward, and a next step, asked on demand and labelled. Nothing on the lead changes.
// In the admin's look (TF-UI-30): a white panel, the ask beside its title, the draft below.
import { useActionState } from 'react';
import { Facts, Muted, SECTION_TITLE } from '../../../../components/ds';
import { AiDraftNote, Button } from '../../../../components/kit';
import type { AiPanelState } from '../../../../lib/ai';
import { summariseLead, type LeadSummary } from './lead-ai-actions';

export function LeadAiPanel({ leadId }: { leadId: string }) {
  const [state, action, pending] = useActionState<AiPanelState<LeadSummary>, FormData>(
    summariseLead,
    { status: 'idle' },
  );
  return (
    <section
      data-ds
      aria-labelledby="lead-ai-title"
      aria-busy={pending}
      className="flex min-w-0 flex-col gap-3 rounded-container border border-border bg-surface p-5 shadow-xs"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="lead-ai-title" className={SECTION_TITLE}>
          Summary
        </h2>
        <form action={action}>
          <input type="hidden" name="leadId" value={leadId} />
          <Button type="submit" size="sm" variant="secondary" loading={pending}>
            {state.status === 'draft' ? 'Summarise again' : 'Summarise this lead'}
          </Button>
        </form>
      </div>
      <div aria-live="polite" className="flex flex-col gap-3">
        {state.status === 'idle' && (
          <Muted>A short read of the lead and its timeline, with a next step.</Muted>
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
                { key: 'looking', label: 'Looking for', value: state.draft.summary },
                ...(state.draft.needs.length > 0
                  ? [
                      {
                        key: 'needs',
                        label: 'Needs from us',
                        value: (
                          <ul className="flex list-disc flex-col gap-1 pl-5">
                            {state.draft.needs.map((need) => (
                              <li key={need}>{need}</li>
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
