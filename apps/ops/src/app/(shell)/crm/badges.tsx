// A lead's stage and its first-response deadline (crm.md §3, L3, L4) as the inbox and the lead
// page show them: a word and a glyph each, never colour alone. Ops' kit Badges (TF-UI-30).
import { Badge, SlaBadge } from '../../../components/kit';
import { firstResponse, STAGES, type LeadStatus, type StaffLead } from '../../../lib/crm';
import { moment } from '../../../lib/orders';

export const StageBadge = ({ status }: { status: LeadStatus }) => (
  <Badge tone={STAGES[status].tone}>{STAGES[status].label}</Badge>
);

/** On track, at risk in the last five minutes, breached; "Answered" once someone has. */
export function ResponseBadge({
  lead,
  now,
}: {
  lead: Pick<StaffLead, 'status' | 'firstResponseDueAt' | 'firstRespondedAt' | 'slaBreachedAt'>;
  now: Date;
}) {
  const response = firstResponse(lead, now);
  if (response.kind === 'due') return <SlaBadge state={response.state} due={response.label} />;
  if (response.kind === 'closed') {
    return <span className="text-sm text-ink-muted">Closed unanswered</span>;
  }
  return (
    <Badge tone="neutral" title={`Answered ${moment(response.at)}`}>
      <span aria-hidden="true">✓</span>
      {response.late ? 'Answered late' : 'Answered'}
    </Badge>
  );
}
