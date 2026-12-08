// The desk's steps on one ticket (support.md §4), each a labelled form with its own anchor so a
// refusal comes back to it. Server-rendered: a macro is chosen with a plain GET and its reply and
// actions arrive filled in. In the admin's look (TF-UI-30): each step a `data-ds` section.
import Link from 'next/link';
import { Muted, RecordStep, STEP_FORM } from '../../../../components/ds';
import { Button, Input, Select, TextArea, buttonLink } from '../../../../components/kit';
import { personLabel, type Names } from '../../../../lib/people';
import { TEAMS, type MacroStep, type StaffTicket, type Team } from '../../../../lib/support';
import { assignTicket, escalateTicket, linkTicket, raiseDispute, setTicketStatus } from './actions';

const TEAM_OPTIONS = (Object.keys(TEAMS) as Team[]).map((t) => ({ value: t, label: TEAMS[t] }));

function Text({
  name,
  label,
  rows = 3,
  min = 2,
  max = 4000,
  value,
  required = true,
}: {
  name: string;
  label: string;
  rows?: number;
  min?: number;
  max?: number;
  value?: string | undefined;
  required?: boolean;
}) {
  return (
    <TextArea
      label={label}
      name={name}
      required={required}
      minLength={required ? min : undefined}
      maxLength={max}
      rows={rows}
      defaultValue={value}
      fieldClassName="w-full"
    />
  );
}

const Hidden = ({ ticket }: { ticket: Pick<StaffTicket, 'id'> }) => (
  <input type="hidden" name="ticketId" value={ticket.id} />
);

export function MacroPicker({
  ticket,
  macros,
  chosen,
}: {
  ticket: Pick<StaffTicket, 'id'>;
  macros: { id: string; name: string }[];
  chosen: string | undefined;
}) {
  if (macros.length === 0) return null;
  return (
    <form method="get" action={`/support/${ticket.id}`} className="flex flex-wrap items-end gap-3">
      <Select
        label="Use a macro"
        name="macro"
        defaultValue={chosen ?? ''}
        placeholder="Choose a macro"
        options={macros.map((m) => ({ value: m.id, label: m.name }))}
        fieldClassName="w-full sm:w-72"
      />
      <Button type="submit" variant="secondary">
        Fill in the reply
      </Button>
    </form>
  );
}

/** A macro's actions as prefilled forms or links to the screens that do them. */
export function MacroSteps({ ticket, steps }: { ticket: StaffTicket; steps: MacroStep[] }) {
  if (steps.length === 0) return null;
  return (
    <ul data-ds className="flex flex-wrap items-center gap-2" aria-label="The macro’s actions">
      {steps.map((step, index) => (
        <li key={`${step.kind}-${index}`}>
          {step.kind === 'escalate' ? (
            <form action={escalateTicket}>
              <Hidden ticket={ticket} />
              <input type="hidden" name="team" value={step.team} />
              <input type="hidden" name="note" value={`Macro: ${step.label}`} />
              <Button type="submit" variant="secondary" size="sm">
                {step.label}
              </Button>
            </form>
          ) : step.kind === 'resolve' ? (
            <form action={setTicketStatus}>
              <Hidden ticket={ticket} />
              <input type="hidden" name="status" value="resolved" />
              <input type="hidden" name="resolution" value={step.resolution} />
              <Button type="submit" variant="secondary" size="sm">
                {step.label}: “{step.resolution}”
              </Button>
            </form>
          ) : step.href ? (
            <Link href={step.href} className={buttonLink('secondary', 'sm')}>
              {step.label}
            </Link>
          ) : (
            <span className="text-sm text-ink-muted">{step.label}: link the ticket first.</span>
          )}
        </li>
      ))}
    </ul>
  );
}

export function StatusForm({ ticket }: { ticket: StaffTicket }) {
  const next = {
    open: ['waiting', 'resolved'],
    waiting: ['open', 'resolved'],
    resolved: ['open', 'closed'],
    closed: [],
  }[ticket.status];
  if (next.length === 0) return <Muted>Closed. A new matter needs a new ticket.</Muted>;
  const labels: Record<string, string> = {
    open: 'Open',
    waiting: 'Waiting on the customer',
    resolved: 'Resolved',
    closed: 'Closed',
  };
  return (
    <RecordStep
      id="status"
      title="Status"
      hint="Resolving sends your resolution to the customer and asks them to rate the help."
    >
      <form action={setTicketStatus} className={STEP_FORM}>
        <Hidden ticket={ticket} />
        <Select
          label="Move to"
          name="status"
          required
          options={next.map((s) => ({ value: s, label: labels[s]! }))}
          fieldClassName="w-full"
        />
        <Text
          name="resolution"
          label="Resolution, sent to the customer (to resolve)"
          required={false}
        />
        <Button type="submit" variant="secondary">
          Set status
        </Button>
      </form>
    </RecordStep>
  );
}

export function AssignForm({
  ticket,
  me,
  names,
}: {
  ticket: StaffTicket;
  me: string;
  /** People by user id, as the page read them: the present assignee is named, not shown by id. */
  names: Names;
}) {
  return (
    <RecordStep id="assign" title="Assign">
      <form action={assignTicket} className={STEP_FORM}>
        <Hidden ticket={ticket} />
        <Select
          label="Team"
          name="team"
          defaultValue={ticket.team}
          options={TEAM_OPTIONS}
          fieldClassName="w-full"
        />
        <Select
          label="Who"
          name="assignee"
          defaultValue={ticket.assigneeId === me ? 'me' : (ticket.assigneeId ?? '')}
          options={[
            { value: 'me', label: 'Me' },
            ...(ticket.assigneeId && ticket.assigneeId !== me
              ? [
                  {
                    value: ticket.assigneeId,
                    label: `Keep ${personLabel(ticket.assigneeId, names)}`,
                  },
                ]
              : []),
            { value: '', label: 'Unassigned' },
          ]}
          fieldClassName="w-full"
        />
        <Button type="submit" variant="secondary">
          Assign
        </Button>
      </form>
    </RecordStep>
  );
}

export function EscalateForm({ ticket }: { ticket: StaffTicket }) {
  if (ticket.status !== 'open') return null;
  return (
    <RecordStep
      id="escalate"
      title="Escalate"
      hint={`Up one level from L${ticket.level}, to a team, with a note they read first.`}
    >
      <form action={escalateTicket} className={STEP_FORM}>
        <Hidden ticket={ticket} />
        <Select
          label="To"
          name="team"
          defaultValue="ops"
          options={TEAM_OPTIONS}
          fieldClassName="w-full"
        />
        <Text name="note" label="Note" rows={2} />
        <Button type="submit" variant="secondary">
          Escalate
        </Button>
      </form>
    </RecordStep>
  );
}

const LINK_FIELDS = [
  ['projectId', 'Project (prj_…)'],
  ['milestoneId', 'Milestone (pms_…), with its project'],
  ['quickJobId', 'Quick job (qjb_…)'],
  ['orderId', 'Materials order (mto_…)'],
  ['holdId', 'Payment hold'],
  ['conversationId', 'Conversation'],
] as const;

export function LinkForm({ ticket }: { ticket: StaffTicket }) {
  return (
    <RecordStep
      id="links"
      title="Link"
      hint="Fill only what changes; a customer’s ticket links only their own."
    >
      <form action={linkTicket} className={STEP_FORM}>
        <Hidden ticket={ticket} />
        {LINK_FIELDS.map(([name, label]) => (
          <Input
            key={name}
            label={label}
            name={name}
            maxLength={64}
            defaultValue={ticket[name] ?? ''}
            fieldClassName="w-full"
          />
        ))}
        <Button type="submit" variant="secondary">
          Save links
        </Button>
      </form>
    </RecordStep>
  );
}

export function DisputeForm({ ticket }: { ticket: StaffTicket }) {
  const linked = (ticket.milestoneId && ticket.projectId) || ticket.quickJobId;
  if (!linked || ticket.status === 'closed') return null;
  return (
    <RecordStep
      id="dispute"
      title="Raise a dispute"
      hint="Freezes the release of the linked milestone or quick job. Ops then decide release or refund on the project or the dispatch board."
    >
      <form action={raiseDispute} className={STEP_FORM}>
        <Hidden ticket={ticket} />
        <Text name="issue" label="What is wrong" min={10} max={2000} />
        <Button type="submit" variant="danger">
          Raise the dispute
        </Button>
      </form>
    </RecordStep>
  );
}
