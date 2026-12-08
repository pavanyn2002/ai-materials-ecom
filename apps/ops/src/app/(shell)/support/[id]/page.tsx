import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import type { ReactNode } from 'react';
import { CustomerFeedbackCard } from '../../../../components/customer-feedback';
import { CustomerWarrantiesCard } from '../../../../components/customer-warranties';
import { CustomFieldsSection } from '../../../../components/custom-fields';
import { Person, TrailActor } from '../../../../components/person';
import {
  CODE,
  Facts,
  Muted,
  OpsHead,
  Page,
  Panel,
  RECORD_COLUMN,
  RECORD_LAYOUT,
  ROW_LINK,
  RecordStep,
  cn,
} from '../../../../components/ds';
import { Flash, one, type SearchParams } from '../../../../components/flash';
import { Badge, SlaBadge } from '../../../../components/kit';
import { moment } from '../../../../lib/orders';
import type { Names } from '../../../../lib/people';
import { can, coreApi, edition, requireStaff, type Staff } from '../../../../lib/server';
import { peopleNames } from '../../../../lib/staff-names';
import {
  CHANNELS,
  deadlineLabel,
  ENTRY_LABEL,
  KINDS,
  macroSteps,
  macroVariables,
  STATUSES,
  TEAMS,
  TEMPLATE_ID,
  TICKET_ID,
  type StaffEntry,
  type StaffTicket,
} from '../../../../lib/support';
import {
  AssignForm,
  DisputeForm,
  EscalateForm,
  LinkForm,
  MacroPicker,
  MacroSteps,
  StatusForm,
} from './forms';
import { TicketSummaryPanel } from './ai-panel';
import { ReplyComposer } from './reply-composer';

export const metadata: Metadata = { title: 'Support ticket' };

const Id = ({ children }: { children: ReactNode }) => <code className={CODE}>{children}</code>;

/** Published macros, and the chosen one rendered with the ticket's variables. */
async function macros(staff: Staff, ticket: StaffTicket, chosen: string | undefined) {
  if (!can(staff, 'templates:read')) return { list: [], rendered: null, failed: false };
  const api = coreApi(staff.token);
  const res = await api.GET('/v1/platform/templates', { params: { query: { type: 'macro' } } });
  const list = (res.data?.templates ?? [])
    .filter((t) => t.publishedVersion !== null)
    .map((t) => ({ id: t.id, name: t.name }));
  if (!chosen || !TEMPLATE_ID.test(chosen) || !list.some((m) => m.id === chosen)) {
    return { list, rendered: null, failed: false };
  }
  const out = await api.POST('/v1/platform/templates/{templateId}/render', {
    params: { path: { templateId: chosen } },
    body: { variables: macroVariables(ticket) },
  });
  const rendered = macroSteps(out.data?.document, ticket);
  return { list, rendered, failed: rendered === null };
}

function TicketLinks({ ticket, staff }: { ticket: StaffTicket; staff: Staff }) {
  const rows: [string, string, string | null][] = [
    [
      'Project',
      ticket.projectId ?? '',
      can(staff, 'projects:read') ? `/projects/${ticket.projectId}` : null,
    ],
    ['Milestone', ticket.milestoneId ?? '', null],
    [
      'Quick job',
      ticket.quickJobId ?? '',
      can(staff, 'projects:read') ? '/queues/quick-jobs' : null,
    ],
    [
      'Materials order',
      ticket.orderId ?? '',
      can(staff, 'commerce:read') ? `/queues/materials-orders/${ticket.orderId}` : null,
    ],
    [
      'Payment hold',
      ticket.holdId ?? '',
      can(staff, 'payments:hold:read') && ticket.holdId
        ? `/finance/holds/${encodeURIComponent(ticket.holdId)}`
        : null,
    ],
    [
      'Service request',
      ticket.serviceRequestId ?? '',
      can(staff, 'aftersales:read') ? `/aftersales/${ticket.serviceRequestId}` : null,
    ],
    ['Conversation', ticket.conversationId ?? '', null],
  ];
  const linked = rows.filter(([, value]) => value);
  return (
    <Panel id="ticket-links" title="Links">
      {linked.length === 0 ? (
        <Muted>Nothing linked yet.</Muted>
      ) : (
        <Facts
          className="sm:grid-cols-1"
          items={linked.map(([label, value, href]) => ({
            key: label,
            label,
            value: href ? (
              <Link href={href} className={ROW_LINK}>
                <Id>{value}</Id>
              </Link>
            ) : (
              <Id>{value}</Id>
            ),
          }))}
        />
      )}
    </Panel>
  );
}

function TicketFacts({ ticket, names }: { ticket: StaffTicket; names: Names }) {
  const sla = deadlineLabel(ticket, new Date());
  const responded = ticket.firstResponseAt ? ` · done ${moment(ticket.firstResponseAt)}` : '';
  return (
    <Panel id="ticket-facts" title="Ticket">
      <Facts
        className="sm:grid-cols-1"
        items={[
          {
            key: 'deadline',
            label: 'Deadline',
            value: sla ? <SlaBadge state={sla.state} due={sla.label} /> : 'None (resolved)',
          },
          {
            key: 'respond',
            label: ticket.kind === 'grievance' ? 'Acknowledge by' : 'First reply by',
            value: `${moment(ticket.respondBy)}${responded}${ticket.respondBreachedAt ? ' · missed' : ''}`,
          },
          {
            key: 'resolve',
            label: 'Resolve by',
            value: `${moment(ticket.resolveBy)}${ticket.resolveBreachedAt ? ' · missed' : ''}`,
          },
          {
            key: 'customer',
            label: 'Customer',
            value: ticket.customerId ? (
              <Person id={ticket.customerId} names={names} role="Customer" />
            ) : (
              'Unknown caller'
            ),
          },
          {
            key: 'channel',
            label: 'Channel',
            value: (
              <>
                {CHANNELS[ticket.channel]}
                {ticket.externalRef ? (
                  <>
                    {' '}
                    · docket <Id>{ticket.externalRef}</Id>
                  </>
                ) : null}
              </>
            ),
          },
          {
            key: 'team',
            label: 'Team',
            value: (
              <>
                {TEAMS[ticket.team]}, level {ticket.level}
                {ticket.assigneeId ? (
                  <>
                    {' '}
                    · <Person id={ticket.assigneeId} names={names} role="Staff" />
                  </>
                ) : (
                  ' · unassigned'
                )}
              </>
            ),
          },
          ...(ticket.csatScore !== null
            ? [
                {
                  key: 'rating',
                  label: 'Rating',
                  value: `${ticket.csatScore} out of 5${ticket.csatComment ? ` · “${ticket.csatComment}”` : ''}`,
                },
              ]
            : []),
        ]}
      />
    </Panel>
  );
}

/** How an entry sits in the conversation: by who wrote it, and whether the customer sees it. */
function entryLook(entry: StaffEntry) {
  if (entry.visibility === 'internal') {
    return 'border-warning-border bg-warning-bg self-end border-dashed sm:max-w-[85%]';
  }
  if (entry.actorType === 'user') {
    return 'border-border bg-surface-sunken self-start rounded-bl-sm sm:max-w-[85%]';
  }
  if (entry.actorType === 'system') return 'border-border self-stretch border-dashed';
  return 'border-brand-soft bg-brand-soft self-end rounded-br-sm sm:max-w-[85%]';
}

/**
 * The ticket's entries as a conversation, oldest first: the customer's on the left, staff's on the
 * right, the system's across. An internal note is set apart by a dashed amber edge and its word.
 * `data-slot="ticket-entries"` is the tests' hook (`[data-slot="ticket-entries"] > li`).
 */
function Timeline({ entries, names }: { entries: StaffEntry[]; names: Names }) {
  return (
    <ol data-slot="ticket-entries" className="flex flex-col gap-3">
      {entries.map((entry) => (
        <li
          key={entry.id}
          data-internal={entry.visibility === 'internal' || undefined}
          className={cn(
            'flex min-w-0 flex-col gap-1 rounded-2xl border px-4 py-3 text-sm text-ink',
            entryLook(entry),
          )}
        >
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <strong className="font-semibold">{ENTRY_LABEL[entry.kind]}</strong>
            {entry.visibility === 'internal' && <Badge tone="warning">Internal</Badge>}
            {entry.aiAssisted && (
              <Badge tone="info" title="Sent from an AI draft a person edited">
                From an AI draft
              </Badge>
            )}
            <span className="text-xs text-ink-muted">
              {/* The customer, the system, or staff by name. */}
              {entry.actorType === 'user' ? (
                'Customer'
              ) : (
                <TrailActor actorType={entry.actorType} actorId={entry.actorId} names={names} />
              )}{' '}
              · <time dateTime={entry.createdAt}>{moment(entry.createdAt)}</time>
            </span>
          </p>
          {entry.body && (
            <p className="leading-relaxed [overflow-wrap:anywhere] whitespace-pre-wrap">
              {entry.body}
            </p>
          )}
        </li>
      ))}
    </ol>
  );
}

export default async function SupportTicketPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: SearchParams;
}) {
  const staff = await requireStaff();
  if (!can(staff, 'support:read')) notFound();
  const { id } = await params;
  if (!TICKET_ID.test(id)) notFound();
  const query = await searchParams;
  const res = await coreApi(staff.token).GET('/admin/support/tickets/{id}', {
    params: { path: { id } },
  });
  if (res.response.status === 404) notFound();
  if (!res.data) throw new Error(`support ticket: HTTP ${res.response.status}`);
  const { ticket, entries } = res.data;
  const status = STATUSES[ticket.status];
  const canManage = can(staff, 'support:manage');
  const open = canManage && ticket.status !== 'closed';
  // What vendors said about this customer (two-way-feedback.md §3, Support): Ops only.
  const customerId = ticket.customerId;
  const [macro, feedback, warranties, names] = await Promise.all([
    canManage ? macros(staff, ticket, one(query.macro)) : null,
    // Feedback is Projects': where the edition leaves it out, there is none to read.
    customerId && can(staff, 'feedback:read') && (await edition()).parts.feedback
      ? coreApi(staff.token).GET('/admin/customers/{userId}/feedback', {
          params: { path: { userId: customerId } },
        })
      : null,
    // What the customer is covered for (warranties.md §4), for those who read aftersales.
    customerId && can(staff, 'aftersales:read')
      ? coreApi(staff.token).GET('/admin/warranties', { params: { query: { customerId } } })
      : null,
    // The customer, the agent and each entry's author by name rather than by id.
    peopleNames(staff, [customerId, ticket.assigneeId, ...entries.map((e) => e.actorId)]),
  ]);
  return (
    <Page>
      <OpsHead
        // OpsHead puts the arrow in the link's name, as the crumb had it ("← …").
        back={{
          href: '/support',
          label: 'Support desk',
        }}
        title={ticket.subject}
        eyebrow={<Badge tone={status.tone}>{status.label}</Badge>}
        meta={
          <>
            {KINDS[ticket.kind]} · <Id>{ticket.id}</Id> · opened {moment(ticket.createdAt)}
          </>
        }
      />
      <Flash
        notice={one(query.notice)}
        error={one(query.error) ?? (macro?.failed ? 'macro_unavailable' : undefined)}
      />
      {/* The conversation and its forms, and the ticket's facts and steps beside them. */}
      <div className={RECORD_LAYOUT}>
        <div className={RECORD_COLUMN}>
          {ticket.resolution && (
            <Panel id="resolution" title="Resolution sent to the customer">
              <p className="text-sm leading-relaxed [overflow-wrap:anywhere] whitespace-pre-wrap text-ink">
                {ticket.resolution}
              </p>
            </Panel>
          )}
          <Panel id="ai-assist" title="AI assist">
            <TicketSummaryPanel ticketId={ticket.id} />
          </Panel>
          <Panel id="timeline" title="Timeline">
            <Timeline entries={entries} names={names} />
          </Panel>
          {open && (
            <Panel id="reply-or-note" title="Reply or note">
              <RecordStep
                id="reply"
                title="Write"
                hint={
                  ticket.customerId
                    ? 'A reply reaches the customer by message and on their request page; a note stays inside.'
                    : 'An unknown caller has no account, so only internal notes can be added.'
                }
              >
                <MacroPicker ticket={ticket} macros={macro?.list ?? []} chosen={one(query.macro)} />
                <ReplyComposer
                  // A sent entry, or another macro, starts a fresh box.
                  key={`${macro?.rendered?.reply ?? 'blank'}:${entries.length}`}
                  ticketId={ticket.id}
                  hasCustomer={Boolean(ticket.customerId)}
                  draft={macro?.rendered?.reply}
                  draftRefused={one(query.error) === 'AI_CALL_UNKNOWN'}
                />
                {macro?.rendered && <MacroSteps ticket={ticket} steps={macro.rendered.steps} />}
              </RecordStep>
            </Panel>
          )}
          {open && (
            <Panel id="ticket-dispute" title="Dispute">
              {(ticket.milestoneId && ticket.projectId) || ticket.quickJobId ? (
                <DisputeForm ticket={ticket} />
              ) : (
                <Muted>
                  Link a milestone (with its project) or a quick job to raise a dispute on it.
                </Muted>
              )}
            </Panel>
          )}
          <CustomFieldsSection
            staff={staff}
            recordType="support_tickets"
            recordId={ticket.id}
            returnTo={`/support/${ticket.id}`}
          />
        </div>
        <aside aria-label="Ticket details and steps" className={RECORD_COLUMN}>
          <TicketFacts ticket={ticket} names={names} />
          <TicketLinks ticket={ticket} staff={staff} />
          {feedback ? <CustomerFeedbackCard feedback={feedback.data ?? null} /> : null}
          {warranties ? (
            <CustomerWarrantiesCard warranties={warranties.data?.warranties ?? null} />
          ) : null}
          {canManage ? (
            <Panel id="ticket-steps" title="Steps">
              <div className="flex flex-col divide-y divide-border [&>*]:py-5 [&>*:first-child]:pt-0 [&>*:last-child]:pb-0">
                <StatusForm ticket={ticket} />
                <AssignForm ticket={ticket} me={staff.userId} names={names} />
                <EscalateForm ticket={ticket} />
                <LinkForm ticket={ticket} />
              </div>
            </Panel>
          ) : (
            <Muted>Your role can read this ticket but not act on it.</Muted>
          )}
        </aside>
      </div>
    </Page>
  );
}
