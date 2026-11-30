// A lead's steps (crm.md §3, §11), each a labelled form with its own anchor so a refusal comes
// back to it: move on, close or reopen, assign, log a call or note, qualify, follow up, book.
// Server-rendered; shown only to staff who may work leads. Ops' kit fields in the admin's
// look (TF-UI-30): each step's heading, its hint and its form one under the other.
import { randomUUID } from 'node:crypto';
import {
  CHECK,
  CHECK_BOX,
  cn,
  FIELD,
  FIELDSET,
  HINT,
  LEGEND,
  OPS_CONTROL,
  RecordStep,
} from '../../../../components/ds';
import { Button, Input, Select } from '../../../../components/kit';
import {
  BUDGETS,
  canReopen,
  CLOSING,
  isOpenStage,
  nextStages,
  optionsOf,
  PROPERTY_TYPES,
  STAGES,
  TIMELINES,
  type Agent,
  type StaffLead,
} from '../../../../lib/crm';
import { istLocal } from '../../../../lib/crm-forms';
import { moment } from '../../../../lib/orders';
import {
  assignLead,
  bookForLead,
  clearFollowUp,
  logActivity,
  moveLead,
  saveQualification,
  setFollowUp,
} from './actions';

/** A step's form: its fields the full width, its buttons at the start. */
// i18n-ignore: class names
export const STEP_FORM =
  'grid grid-cols-1 justify-items-start gap-3 [&>div]:w-full [&>fieldset]:w-full';

function Text({
  id,
  name,
  label,
  min,
  max,
  rows = 3,
  value,
  required = true,
}: {
  id: string;
  name: string;
  label: string;
  min: number;
  max: number;
  rows?: number;
  value?: string | undefined;
  required?: boolean;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <label className={FIELD} htmlFor={id}>
        {label}
      </label>
      <textarea
        id={id}
        name={name}
        className={cn(OPS_CONTROL, 'min-h-20 py-2')}
        required={required}
        minLength={required ? min : undefined}
        maxLength={max}
        rows={rows}
        defaultValue={value}
      />
    </div>
  );
}

const Hidden = ({ lead }: { lead: Pick<StaffLead, 'id'> }) => (
  <input type="hidden" name="leadId" value={lead.id} />
);

export function ActivityForm({ lead }: { lead: StaffLead }) {
  return (
    <form action={logActivity} className={STEP_FORM}>
      <Hidden lead={lead} />
      <fieldset className={FIELDSET}>
        <legend className={LEGEND}>What it was</legend>
        <label className={CHECK}>
          <input type="radio" name="kind" value="call" defaultChecked className={CHECK_BOX} /> Call
          with the customer
        </label>
        <label className={CHECK}>
          <input type="radio" name="kind" value="note" className={CHECK_BOX} /> Internal note
        </label>
      </fieldset>
      <Text id="activity-summary" name="summary" label="What happened" min={2} max={4000} />
      <Button type="submit">Log it</Button>
    </form>
  );
}

export function QualificationForm({ lead }: { lead: StaffLead }) {
  const q = lead.qualification;
  const services = q?.services?.join(', ') ?? lead.serviceCode ?? '';
  return (
    <form action={saveQualification} className={STEP_FORM}>
      <Hidden lead={lead} />
      <Select
        label="Budget"
        name="budgetBand"
        required
        defaultValue={q?.budgetBand ?? ''}
        placeholder="Choose a budget"
        options={optionsOf(BUDGETS)}
      />
      <Select
        label="Timeline to start"
        name="timeline"
        required
        defaultValue={q?.timeline ?? ''}
        placeholder="Choose when"
        options={optionsOf(TIMELINES)}
      />
      <Select
        label="Property type"
        name="propertyType"
        required
        defaultValue={q?.propertyType ?? ''}
        placeholder="Choose a type"
        options={optionsOf(PROPERTY_TYPES)}
      />
      <Input
        label="Services in scope"
        name="services"
        required
        maxLength={400}
        defaultValue={services}
        hint="Service codes separated by commas, like tiling, painting."
      />
      <Text
        id="qualification-brief"
        name="brief"
        label="Brief"
        min={10}
        max={4000}
        rows={4}
        value={q?.brief}
      />
      <Button type="submit">Save qualification</Button>
    </form>
  );
}

export function MoveForm({ lead }: { lead: StaffLead }) {
  const next = nextStages(lead.status);
  if (next.length === 0) return null;
  const needsQualification = !lead.qualification && next.includes('qualified');
  return (
    <RecordStep
      id="move"
      title="Move on"
      hint={
        needsQualification
          ? 'Qualified, and the bookings after it, need the qualification saved first.'
          : undefined
      }
    >
      <form action={moveLead} className={STEP_FORM}>
        <Hidden lead={lead} />
        <input type="hidden" name="from" value={lead.status} />
        <Select
          label="Move to"
          name="status"
          required
          options={next.map((s) => ({ value: s, label: STAGES[s].label }))}
        />
        <Button type="submit" variant="secondary">
          Move
        </Button>
      </form>
    </RecordStep>
  );
}

export function CloseForm({ lead }: { lead: StaffLead }) {
  if (!isOpenStage(lead.status)) return null;
  return (
    <RecordStep
      id="close"
      title="Close"
      hint="Lost: they went elsewhere or stopped answering. Junk: not a real enquiry. Either can be reopened."
    >
      <form action={moveLead} className={STEP_FORM}>
        <Hidden lead={lead} />
        <input type="hidden" name="from" value={lead.status} />
        <input type="hidden" name="step" value="close" />
        <Select
          label="Close as"
          name="status"
          required
          options={CLOSING.map((s) => ({ value: s, label: STAGES[s].label }))}
        />
        <Text id="close-reason" name="reason" label="Why" min={3} max={500} rows={2} />
        <Button type="submit" variant="danger">
          Close the lead
        </Button>
      </form>
    </RecordStep>
  );
}

export function ReopenForm({ lead }: { lead: StaffLead }) {
  if (!canReopen(lead.status)) return null;
  return (
    <RecordStep
      id="reopen"
      title="Reopen"
      hint="Back to new. Refused if this number has opened another lead since."
    >
      <form action={moveLead} className={STEP_FORM}>
        <Hidden lead={lead} />
        <input type="hidden" name="from" value={lead.status} />
        <input type="hidden" name="step" value="reopen" />
        <input type="hidden" name="status" value="new" />
        <Button type="submit" variant="secondary">
          Reopen as new
        </Button>
      </form>
    </RecordStep>
  );
}

export function AssignForm({ lead, agents }: { lead: StaffLead; agents: Agent[] }) {
  const current = lead.assignedTo;
  const choices = agents.filter((a) => a.active || a.userId === current);
  const options = [
    ...choices.map((a) => ({ value: a.userId, label: a.active ? a.name : `${a.name} (paused)` })),
    ...(current && !choices.some((a) => a.userId === current)
      ? [{ value: current, label: `Keep ${current}` }]
      : []),
    { value: '', label: 'Nobody' },
  ];
  return (
    <RecordStep id="assign" title="Assign">
      {agents.length === 0 && (
        <p className={HINT}>
          No presales agents yet: they are added under Presales agents and snippets.
        </p>
      )}
      <form action={assignLead} className={STEP_FORM}>
        <Hidden lead={lead} />
        <Select label="Agent" name="agent" defaultValue={current ?? ''} options={options} />
        <Button type="submit" variant="secondary">
          Assign
        </Button>
      </form>
    </RecordStep>
  );
}

export function FollowUpForm({ lead, now }: { lead: StaffLead; now: Date }) {
  if (!isOpenStage(lead.status)) return null;
  return (
    <RecordStep
      id="follow-up"
      title="Follow up"
      hint={
        lead.nextFollowUpAt
          ? `Set for ${moment(lead.nextFollowUpAt)}. A logged call clears it.`
          : 'When to come back to the lead, within 90 days. A logged call clears it.'
      }
    >
      <form action={setFollowUp} className={STEP_FORM}>
        <Hidden lead={lead} />
        <Input
          label="Follow up at (India time)"
          name="at"
          type="datetime-local"
          required
          min={istLocal(now)}
          defaultValue={lead.nextFollowUpAt ? istLocal(lead.nextFollowUpAt) : undefined}
        />
        <Input label="Note (optional)" name="note" maxLength={500} />
        <Button type="submit" variant="secondary">
          Set follow-up
        </Button>
      </form>
      {lead.nextFollowUpAt && (
        <form action={clearFollowUp} className={STEP_FORM}>
          <Hidden lead={lead} />
          <Button type="submit" variant="ghost">
            Clear follow-up
          </Button>
        </form>
      )}
    </RecordStep>
  );
}

const BOOKING_TYPES = [
  { value: 'consult', label: 'Consultation' },
  { value: 'site_visit', label: 'Site visit' },
];

export function BookingForm({ lead, now }: { lead: StaffLead; now: Date }) {
  return (
    <RecordStep
      id="book"
      title="Book"
      hint="Through Scheduling, for the customer’s account. A consultation finds a free colleague; a site visit names its calendar and the site."
    >
      <form action={bookForLead} className={STEP_FORM}>
        <Hidden lead={lead} />
        <input type="hidden" name="idempotencyKey" value={randomUUID()} />
        <Select label="Type" name="type" defaultValue="consult" options={BOOKING_TYPES} />
        <Input
          label="Customer id (usr_…)"
          name="userId"
          required
          maxLength={40}
          defaultValue={lead.userId ?? undefined}
          hint="Find it with Search by their phone or email."
        />
        <Input
          label="Starts at (India time)"
          name="startsAt"
          type="datetime-local"
          required
          min={istLocal(now)}
        />
        <Input label="Calendar (rsc_…), for a site visit" name="resourceId" maxLength={40} />
        <Input label="Site address (adr_…), for a site visit" name="locationRef" maxLength={40} />
        <Button type="submit" variant="secondary">
          Book
        </Button>
      </form>
    </RecordStep>
  );
}
