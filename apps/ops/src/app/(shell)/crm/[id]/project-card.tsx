// A lead's projects (projects.md §12, TP-14): the projects started from it or requested by its
// customer, each linked to its page, and "Start a project" for a qualified lead without a live
// one, for staff who work both leads and projects. Server-rendered, in the admin's look
// (TF-UI-30): the projects' table, then the step that starts one.
import Link from 'next/link';
import { randomUUID } from 'node:crypto';
import { Muted, RecordStep, ROW_LINK } from '../../../../components/ds';
import { Badge, Button, Card, Input, Select, TableScroll } from '../../../../components/kit';
import { NameOrId } from '../../../../components/person';
import type { StaffLead } from '../../../../lib/crm';
import { canStartProject, leadServices, type LeadProject } from '../../../../lib/lead-handoff';
import { moment } from '../../../../lib/orders';
import { PROJECT_STATUS, serviceName } from '../../../../lib/projects';
import { startProject } from './actions';
import { STEP_FORM } from './forms';

function Projects({ projects }: { projects: LeadProject[] | null }) {
  if (!projects) return <Muted>The lead’s projects did not load.</Muted>;
  if (projects.length === 0) return <Muted>No project yet.</Muted>;
  return (
    <TableScroll
      label={`The lead’s projects: ${projects.length}`}
      className="rounded-control border border-border"
    >
      <table>
        <caption className="sr-only">The lead’s projects: {projects.length}</caption>
        <thead>
          <tr>
            <th scope="col">Project</th>
            <th scope="col">Where</th>
            <th scope="col">State</th>
            <th scope="col">Requested</th>
          </tr>
        </thead>
        <tbody>
          {projects.map((p) => {
            const status = PROJECT_STATUS[p.status];
            return (
              <tr key={p.id}>
                <td>
                  <Link href={`/projects/${p.id}`} className={ROW_LINK}>
                    {serviceName(p.serviceCode)}
                  </Link>
                </td>
                <td>
                  {p.city} {p.pincode}
                </td>
                <td>
                  <Badge tone={status.tone}>{status.label}</Badge>
                </td>
                <td className="whitespace-nowrap">{moment(p.createdAt)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </TableScroll>
  );
}

function StartForm({ lead, customerName }: { lead: StaffLead; customerName: string | undefined }) {
  const services = leadServices(lead).map((code) => ({ value: code, label: serviceName(code) }));
  return (
    <RecordStep
      id="start-project"
      title="Start a project"
      hint="The request is the qualification as recorded: the brief, budget, timeline and property type. The customer sees the project in their account and can cancel it. The lead’s agent becomes its owner when they may own projects."
    >
      <form action={startProject} className={STEP_FORM}>
        <input type="hidden" name="leadId" value={lead.id} />
        <input type="hidden" name="idempotencyKey" value={randomUUID()} />
        {lead.userId ? (
          <Muted>
            For the customer’s account <NameOrId id={lead.userId} name={customerName} />, linked to
            the lead.
          </Muted>
        ) : (
          <Input
            label="Customer id (usr_…)"
            name="customerId"
            required
            maxLength={40}
            hint="Their account’s verified phone must be the lead’s number. Find it with Search."
          />
        )}
        <Input
          label="Site address (adr_…)"
          name="addressId"
          required
          maxLength={40}
          hint="One of the customer’s own addresses."
        />
        <Select
          label="Service"
          name="serviceCode"
          defaultValue={services[0]?.value}
          options={services}
        />
        <Button type="submit">Start the project</Button>
      </form>
    </RecordStep>
  );
}

export function LeadProjectsCard({
  lead,
  customerName,
  projects,
  canStart,
}: {
  lead: StaffLead;
  /** The linked customer account's name where the viewer may read names; else the id shows. */
  customerName?: string | undefined;
  /** Null when they did not load, or the viewer cannot read projects. */
  projects: LeadProject[] | null;
  /** The viewer works leads and projects (crm:manage and projects:manage). */
  canStart: boolean;
}) {
  const startable = canStart && projects !== null && canStartProject(lead, projects);
  return (
    <Card title="Projects">
      <div className="flex flex-col gap-5 [&>*+*]:border-t [&>*+*]:border-border [&>*+*]:pt-5">
        <Projects projects={projects} />
        {startable ? (
          <StartForm lead={lead} customerName={customerName} />
        ) : (
          canStart &&
          projects?.length === 0 && (
            <Muted>A project starts from a qualified lead that names a service.</Muted>
          )
        )}
      </div>
    </Card>
  );
}
