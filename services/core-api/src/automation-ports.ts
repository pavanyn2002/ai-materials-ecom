// What automations read and ask of other modules (docs/design/adaptability.md §6.3): the record an
// allow-listed event is about, its core facts (by the custom-field record lines of
// custom-records.ts, and after-sales service requests by their own columns), CRM's and Support's
// own assignment and follow-up moves, custom fields' write, and Comms' send through Identity's
// recipients. Wired in app.ts and server.ts, so the automations module imports no other module's
// tables.
import { createHash } from 'node:crypto';
import type { CustomFieldValue, KnownEvent } from '@platform/contracts';
import type { Tx } from '@platform/outbox';
import { and, count, eq, inArray, notInArray, sql } from 'drizzle-orm';
import { CUSTOM_RECORDS } from './custom-records';
import { aftersalesServiceRequests, aftersalesWarranties } from './modules/aftersales';
import type {
  AutomationNotifier,
  AutomationPorts,
  AutomationRecord,
  NotifyTarget,
  RecordRef,
} from './modules/automations';
import { crmLeads, OPEN_STATUSES, type CrmService } from './modules/crm';
import type { CustomFieldKind, CustomFields, CustomiseReader } from './modules/customise';
import { ALERT_LIST, type SettingsReader } from './modules/settings';
import { supportTickets, type Support } from './modules/support';

const LEADS = 'crm_leads';
const TICKETS = 'support_tickets';
/** A warranty claim or paid service request (warranties.md §3): no custom fields, so no line. */
const SERVICE_REQUESTS = 'aftersales_service_requests';

/** The record each allow-listed event is about, by its data's own ids. */
const EVENT_RECORDS: Record<string, (data: Record<string, unknown>) => RecordRef | null> = {
  'projects.stage.sla_breached.v1': (d) => {
    const id = String(d.subjectId);
    return { type: id.startsWith('qjb_') ? 'quick_jobs' : 'projects', id };
  },
  'projects.project.requested.v2': (d) => ({ type: 'projects', id: String(d.projectId) }),
  'projects.inspection.completed.v1': (d) => ({ type: 'projects', id: String(d.projectId) }),
  'projects.contract.signed.v1': (d) => ({ type: 'projects', id: String(d.projectId) }),
  'projects.milestone.funded.v1': (d) => ({ type: 'projects', id: String(d.projectId) }),
  'projects.invitation.accepted.v1': (d) => ({ type: 'projects', id: String(d.projectId) }),
  'projects.invitation.declined.v1': (d) => ({ type: 'projects', id: String(d.projectId) }),
  'projects.milestone.completed.v2': (d) => ({ type: 'projects', id: String(d.projectId) }),
  'projects.milestone.issue_raised.v1': (d) => ({ type: 'projects', id: String(d.projectId) }),
  'projects.milestone.issue_resolved.v1': (d) => ({ type: 'projects', id: String(d.projectId) }),
  'projects.project.completed.v1': (d) => ({ type: 'projects', id: String(d.projectId) }),
  'projects.project.cancelled.v1': (d) => ({ type: 'projects', id: String(d.projectId) }),
  'projects.review.reminder.v1': (d) => ({ type: 'projects', id: String(d.projectId) }),
  'projects.quick_job.booked.v1': (d) => ({ type: 'quick_jobs', id: String(d.jobId) }),
  'projects.quick_job.issue_raised.v1': (d) => ({ type: 'quick_jobs', id: String(d.jobId) }),
  'crm.lead.created.v1': (d) => ({ type: LEADS, id: String(d.leadId) }),
  'crm.lead.sla_breached.v1': (d) => ({ type: LEADS, id: String(d.leadId) }),
  'support.ticket.opened.v1': (d) => ({ type: TICKETS, id: String(d.ticketId) }),
  'support.ticket.resolved.v1': (d) => ({ type: TICKETS, id: String(d.ticketId) }),
  'support.ticket.sla_breached.v1': (d) => ({ type: TICKETS, id: String(d.ticketId) }),
  'aftersales.request.opened.v1': (d) => ({ type: SERVICE_REQUESTS, id: String(d.requestId) }),
  'aftersales.request.sla_breached.v1': (d) => ({
    type: SERVICE_REQUESTS,
    id: String(d.requestId),
  }),
  'network.party.status_changed.v1': (d) => ({ type: 'network_parties', id: String(d.orgId) }),
  'customise.field_value.set.v1': (d) => ({ type: String(d.recordType), id: String(d.recordId) }),
};

/** The person working a record, where its type has one. */
const ASSIGNEE_COLUMNS: Readonly<Record<string, string>> = {
  [LEADS]: 'assigned_to',
  [TICKETS]: 'assignee_id',
};

const TICKET_CLOSED = ['resolved', 'closed'] as const;

const id = (name: string) => sql.identifier(name);
const column = (name: string | null | undefined) =>
  name ? sql`${id(name)}::text` : sql`null::text`;

/**
 * A service request's core facts: its state, its warranty's service, the customer, the party that
 * answers for it as the vendor, and the Ops colleague who took it. It has no city (the site is an
 * Identity address) and no custom fields, so `set_field` skips it.
 */
async function serviceRequest(tx: Tx, requestId: string): Promise<AutomationRecord | null> {
  const r = aftersalesServiceRequests;
  const [row] = await tx
    .select({
      id: r.id,
      state: r.status,
      service: aftersalesWarranties.serviceCode,
      customer: r.customerId,
      vendor: r.partyOrgId,
      assignee: r.assigneeId,
    })
    .from(r)
    .innerJoin(aftersalesWarranties, eq(aftersalesWarranties.id, r.warrantyId))
    .where(eq(r.id, requestId))
    .limit(1);
  if (!row) return null;
  return {
    type: SERVICE_REQUESTS,
    id: row.id,
    state: row.state,
    serviceCode: row.service,
    city: null,
    customerId: row.customer,
    vendorOrgId: row.vendor,
    assigneeId: row.assignee,
    custom: {},
  };
}

export function automationPorts(deps: {
  crm: CrmService;
  support: Support;
  customFields: CustomFields;
  reader: Pick<CustomiseReader, 'at'>;
  fieldKind: CustomFieldKind;
}): AutomationPorts {
  const lines = new Map(CUSTOM_RECORDS.map((r) => [r.name, r]));
  return {
    recordOf(event: KnownEvent) {
      const ref = EVENT_RECORDS[event.type]?.(event.data as Record<string, unknown>) ?? null;
      return ref && (lines.has(ref.type) || ref.type === SERVICE_REQUESTS) ? ref : null;
    },

    async loadRecord(tx, ref): Promise<AutomationRecord | null> {
      if (ref.type === SERVICE_REQUESTS) return serviceRequest(tx, ref.id);
      const line = lines.get(ref.type);
      if (!line) return null;
      const result = await tx.execute<{
        id: string;
        state: string;
        service: string | null;
        city: string | null;
        customer: string | null;
        vendor: string | null;
        assignee: string | null;
        custom: Record<string, unknown> | null;
      }>(sql`select ${id(line.idColumn)}::text as "id", ${id(line.stateColumn)}::text as "state",
        ${column(line.serviceColumn)} as "service", ${column(line.placeColumns?.city)} as "city",
        ${column(line.customerColumn)} as "customer", ${column(line.vendorOrgColumn)} as "vendor",
        ${column(ASSIGNEE_COLUMNS[line.name])} as "assignee", "custom"
        from ${id(line.name)} where ${id(line.idColumn)} = ${ref.id}`);
      const row = result.rows[0];
      if (!row) return null;
      return {
        type: ref.type,
        id: row.id,
        state: row.state,
        serviceCode: row.service,
        city: row.city,
        customerId: row.customer,
        vendorOrgId: row.vendor,
        assigneeId: row.assignee,
        custom: row.custom ?? {},
      };
    },

    isTarget: (target, record) => record.type === (target === 'lead' ? LEADS : TICKETS),

    async assign(tx, input, actor) {
      if (input.target === 'lead') {
        await deps.crm.assign(input.record.id, input.userId, actor, tx);
      } else {
        await deps.support.assign(
          input.record.id,
          { team: input.team ?? 'support', assigneeId: input.userId },
          actor,
          tx,
        );
      }
    },

    async openCounts(tx, target, userIds) {
      const rows =
        target === 'lead'
          ? await tx
              .select({ who: crmLeads.assignedTo, n: count() })
              .from(crmLeads)
              .where(
                and(
                  inArray(crmLeads.assignedTo, [...userIds]),
                  inArray(crmLeads.status, [...OPEN_STATUSES]),
                ),
              )
              .groupBy(crmLeads.assignedTo)
          : await tx
              .select({ who: supportTickets.assigneeId, n: count() })
              .from(supportTickets)
              .where(
                and(
                  inArray(supportTickets.assigneeId, [...userIds]),
                  notInArray(supportTickets.status, [...TICKET_CLOSED]),
                ),
              )
              .groupBy(supportTickets.assigneeId);
      return new Map(rows.flatMap((r) => (r.who ? [[r.who, r.n] as const] : [])));
    },

    async followUp(tx, record, at, actor) {
      await deps.crm.followUp(record.id, at, null, actor, tx);
    },

    async writeField(tx, input, actor) {
      const def = deps.reader.at(deps.fieldKind, input.field);
      const name = input.field.slice(input.field.indexOf('.') + 1);
      await deps.customFields.writeIn(tx, {
        recordType: input.record.type,
        recordId: input.record.id,
        // The rule's author held the field's write permission when it was drafted.
        caller: { kind: 'staff', permissions: def?.body.staffWrite ?? [] },
        values: { [name]: input.value as CustomFieldValue },
        actor: { type: 'system', id: actor.id, requestId: actor.requestId },
      });
    },

    mayReadField(key, permissions) {
      const def = deps.reader.at(deps.fieldKind, key);
      const line = lines.get(key.slice(0, key.indexOf('.')));
      if (!def || !line || def.body.deleted) return false;
      return (
        permissions.includes(line.staffRead) &&
        def.body.staffRead.some((p) => permissions.includes(p))
      );
    },
  };
}

/** Identity's recipients and Comms' internal send (server.ts wires the clients). */
export interface NotifierClients {
  /** Users and organisations to their contacts (Identity's `/internal/recipients`). */
  recipients(
    refs: string[],
  ): Promise<
    { ref: string; userId: string; email: string | null; phone: string | null; locale: string }[]
  >;
  /** Comms' `/internal/send`; throws when Comms cannot be reached. */
  send(body: {
    templateKey: string;
    to: { kind: 'phone' | 'email'; value: string };
    variables: Record<string, unknown>;
    dedupeKey: string;
    recipientUserId?: string | undefined;
    locale?: string | undefined;
  }): Promise<{ status: 'sent' | 'suppressed' }>;
}

/**
 * Comms' send for automations: each person by their phone (else email) with their language, each
 * staff list's addresses from `comms.lists.*`; one dedupe key per target, so a retry of the call
 * never sends a message twice (Comms keeps the key).
 */
export function commsNotifier(
  clients: NotifierClients,
  settings: SettingsReader,
): AutomationNotifier {
  return {
    async send({ templateKey, targets, variables, dedupePrefix }) {
      const refs = targets.flatMap((t: NotifyTarget) => ('ref' in t ? [t.ref] : []));
      const people = refs.length > 0 ? await clients.recipients(refs.slice(0, 50)) : [];
      const lists = targets.flatMap((t: NotifyTarget) => ('list' in t ? [t.list] : []));
      let sent = 0;
      let suppressed = 0;
      let unreachable = refs.length - people.length;
      for (const p of people) {
        const to = p.phone
          ? { kind: 'phone' as const, value: p.phone }
          : p.email
            ? { kind: 'email' as const, value: p.email }
            : null;
        if (!to) {
          unreachable += 1;
          continue;
        }
        const answer = await clients.send({
          templateKey,
          to,
          variables: { ...variables },
          dedupeKey: `${dedupePrefix}:${p.ref}:${p.userId}`,
          recipientUserId: p.userId,
          locale: p.locale,
        });
        if (answer.status === 'sent') sent += 1;
        else suppressed += 1;
      }
      for (const list of lists) {
        for (const email of settings.at(ALERT_LIST[list])) {
          const answer = await clients.send({
            templateKey,
            to: { kind: 'email', value: email },
            variables: { ...variables },
            // Comms' key is at most 200 characters; an address may be 254.
            dedupeKey: `${dedupePrefix}:list:${list}:${createHash('sha256').update(email).digest('hex').slice(0, 24)}`,
          });
          if (answer.status === 'sent') sent += 1;
          else suppressed += 1;
        }
      }
      return { sent, suppressed, unreachable };
    },
  };
}
