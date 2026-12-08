// A lead's facts, qualification and timeline (crm.md §2, §11), as core-api returns them: the
// number in full only for staff who work leads (L2), the brief likewise. Server components, in
// The admin's look (TF-UI-30): key-and-value lists (`Facts`) and a timeline of entries.
import type { ReactNode } from 'react';
import { Facts as FactList, Muted, TEXT_LINK } from '../../../../components/ds';
import { Card } from '../../../../components/kit';
import { NameOrId } from '../../../../components/person';
import {
  activityLabel,
  activitySummary,
  actorLabel,
  BUDGETS,
  campaignOf,
  isClosing,
  newestFirst,
  PROPERTY_TYPES,
  serviceLabel,
  SOURCES,
  TIMELINES,
  type LeadActivity,
  type StaffLead,
} from '../../../../lib/crm';
import { moment } from '../../../../lib/orders';
import { ResponseBadge } from '../badges';

type Fact = { key: string; label: ReactNode; value: ReactNode };

// i18n-ignore: class names
const QUIET = 'text-ink-muted font-normal';

const NotKnown = ({ children = 'Not known yet' }: { children?: ReactNode }) => (
  <span className={QUIET}>{children}</span>
);

/** A number core-api gave in full (L2) can be dialled; a masked one only read. */
const Phone = ({ phone, full }: { phone: string; full: boolean }) =>
  full ? (
    <a href={`tel:${phone.replace(/[^\d+]/g, '')}`} className={TEXT_LINK}>
      {phone}
    </a>
  ) : (
    <span>{phone}</span>
  );

export function Facts({
  lead,
  agents,
  full,
  now,
}: {
  lead: StaffLead;
  agents: ReadonlyMap<string, string>;
  full: boolean;
  now: Date;
}) {
  const campaign = campaignOf(lead.attribution);
  const where = [lead.city, lead.pincode].filter(Boolean).join(' · ');
  const items: Fact[] = [
    {
      key: 'number',
      label: 'Number',
      value: (
        <>
          <Phone phone={lead.phone} full={full} />
          {!full && <span className={QUIET}> (masked)</span>}
        </>
      ),
    },
    ...(lead.email ? [{ key: 'email', label: 'Email', value: lead.email }] : []),
    {
      key: 'source',
      label: 'Source',
      value: (
        <>
          {SOURCES[lead.source]}
          {lead.channels.length > 1 && (
            <span className={QUIET}>
              {' '}
              · came by {lead.channels.map((c) => SOURCES[c]).join(', ')}
            </span>
          )}
        </>
      ),
    },
    {
      key: 'service',
      label: 'Service',
      value: serviceLabel(lead.serviceCode) ?? <NotKnown />,
    },
    { key: 'where', label: 'City and PIN', value: where || <NotKnown /> },
    ...(lead.propertyType || lead.budgetBand
      ? [
          {
            key: 'whatsapp',
            label: 'From the WhatsApp enquiry',
            value: [
              lead.propertyType ? PROPERTY_TYPES[lead.propertyType] : null,
              lead.budgetBand ? `budget ${BUDGETS[lead.budgetBand]}` : null,
            ]
              .filter(Boolean)
              .join(' · '),
          },
        ]
      : []),
    {
      key: 'campaign',
      label: 'Campaign',
      value: (
        <>
          {campaign.last ?? <NotKnown>None recorded</NotKnown>}
          {campaign.first && <span className={QUIET}> · first came from {campaign.first}</span>}
        </>
      ),
    },
    {
      key: 'consent',
      label: 'Consent to contact',
      value: lead.contactConsentAt ? (
        `Given on the web form, ${moment(lead.contactConsentAt)}`
      ) : (
        <NotKnown>Not given on a form</NotKnown>
      ),
    },
    {
      key: 'agent',
      label: 'Agent',
      value: lead.assignedTo ? (
        actorLabel(lead.assignedTo, agents)
      ) : (
        <NotKnown>Unassigned</NotKnown>
      ),
    },
    {
      key: 'response',
      label: 'First response',
      value: (
        <>
          <ResponseBadge lead={lead} now={now} />
          <span className="mt-1 block text-xs font-normal text-ink-muted">
            Due {moment(lead.firstResponseDueAt)}
            {lead.firstRespondedAt ? ` · answered ${moment(lead.firstRespondedAt)}` : ''}
          </span>
        </>
      ),
    },
    {
      key: 'follow-up',
      label: 'Next follow-up',
      value: lead.nextFollowUpAt ? moment(lead.nextFollowUpAt) : <NotKnown>None</NotKnown>,
    },
    ...(lead.userId
      ? [
          {
            key: 'account',
            label: 'Customer account',
            value: <NameOrId id={lead.userId} name={agents.get(lead.userId)} />,
          },
        ]
      : []),
    ...(isClosing(lead.status) && lead.lostReason
      ? [{ key: 'why', label: 'Why closed', value: lead.lostReason }]
      : []),
  ];
  return (
    <Card title="Lead">
      {/* One column: the side column is narrow. */}
      <FactList items={items} className="sm:grid-cols-1" />
    </Card>
  );
}

/** What presales learnt (L7); the brief only for staff who work leads. */
export function QualificationFacts({ lead }: { lead: StaffLead }) {
  const q = lead.qualification;
  if (!q) {
    return (
      <Muted>
        Not qualified yet. A lead moves to Qualified, and is booked, only with this on record.
      </Muted>
    );
  }
  const items: Fact[] = [
    { key: 'budget', label: 'Budget', value: q.budgetBand ? BUDGETS[q.budgetBand] : '—' },
    { key: 'timeline', label: 'Timeline', value: q.timeline ? TIMELINES[q.timeline] : '—' },
    {
      key: 'property',
      label: 'Property',
      value: q.propertyType ? PROPERTY_TYPES[q.propertyType] : '—',
    },
    {
      key: 'services',
      label: 'Services',
      value: q.services?.map((code) => serviceLabel(code)).join(', ') || '—',
    },
    ...(q.brief
      ? [
          {
            key: 'brief',
            label: 'Brief',
            value: <span className="whitespace-pre-wrap">{q.brief}</span>,
          },
        ]
      : []),
  ];
  return <FactList items={items} />;
}

/** Everything that happened to the lead, newest first. */
export function Timeline({
  activities,
  agents,
}: {
  activities: LeadActivity[];
  agents: ReadonlyMap<string, string>;
}) {
  if (activities.length === 0) return <Muted>Nothing on record yet.</Muted>;
  return (
    <ol data-ds aria-label="Activity, newest first" className="flex flex-col gap-3">
      {newestFirst(activities).map((activity) => {
        const summary = activitySummary(activity, agents);
        return (
          <li
            key={activity.id}
            data-slot="timeline-entry"
            className="border-l-[3px] border-border-strong px-4 py-2"
          >
            <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm">
              <strong className="font-semibold text-ink">{activityLabel(activity)}</strong>
              <span className="text-ink-muted">
                {actorLabel(activity.actor, agents)} · {moment(activity.at)}
              </span>
            </p>
            {summary && (
              <p className="mt-1 text-sm [overflow-wrap:anywhere] whitespace-pre-wrap text-ink">
                {summary}
              </p>
            )}
          </li>
        );
      })}
    </ol>
  );
}
