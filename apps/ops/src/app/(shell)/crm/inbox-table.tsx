// The inbox's table (crm.md §5): one row per lead, as core-api orders them: unanswered leads by
// first-response deadline, then the rest by latest change; each shows its latest activity.
// Server-rendered; a plain table in the kit's TableScroll, flush in the inbox's list card.
import Link from 'next/link';
import { NameOrId } from '../../../components/person';
import { ROW_LINK } from '../../../components/ds';
import { Badge, TableScroll } from '../../../components/kit';
import { followUpDue, leadTitle, serviceLabel, SOURCES, type StaffLead } from '../../../lib/crm';
import { moment } from '../../../lib/orders';
import { ResponseBadge, StageBadge } from './badges';

/** A second, quieter line in a cell. */
// i18n-ignore: class names
const NOTE = 'text-ink-muted mt-0.5 text-xs';
// i18n-ignore: class names
const MUTED = 'text-ink-muted';

const HEADERS = [
  'Lead',
  'Source',
  'Service and city',
  'Stage',
  'Agent',
  'First response',
  'Next follow-up',
  'Last activity',
];

function Source({ lead }: { lead: StaffLead }) {
  const also = lead.channels.filter((c) => c !== lead.source).map((c) => SOURCES[c]);
  return (
    <>
      {SOURCES[lead.source]}
      {also.length > 0 && <p className={NOTE}>also {also.join(', ')}</p>}
    </>
  );
}

function Place({ lead }: { lead: StaffLead }) {
  const service = serviceLabel(lead.serviceCode);
  const where = [lead.city, lead.pincode].filter(Boolean).join(' ');
  if (!service && !where) return <span className={MUTED}>Not known yet</span>;
  return (
    <>
      {service ?? <span className={MUTED}>Service not known</span>}
      {where && <p className={NOTE}>{where}</p>}
    </>
  );
}

function FollowUp({ lead, now }: { lead: StaffLead; now: Date }) {
  if (!lead.nextFollowUpAt) return <span className={MUTED}>None</span>;
  return (
    <>
      {moment(lead.nextFollowUpAt)}
      {followUpDue(lead, now) && (
        <p className="mt-1">
          <Badge tone="warning">
            <span aria-hidden="true">▲</span>
            Due
          </Badge>
        </p>
      )}
    </>
  );
}

export function InboxTable({
  leads,
  agents,
  now,
  caption,
}: {
  leads: StaffLead[];
  agents: ReadonlyMap<string, string>;
  now: Date;
  caption: string;
}) {
  return (
    <TableScroll label={caption}>
      <table>
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr>
            {HEADERS.map((h, i) => (
              <th key={h} scope="col" data-align={i === HEADERS.length - 1 ? 'end' : 'start'}>
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {leads.map((lead) => (
            <tr key={lead.id}>
              <td>
                <Link href={`/crm/${lead.id}`} className={ROW_LINK}>
                  {leadTitle(lead)}
                </Link>
                {lead.name && <p className={NOTE}>{lead.phone}</p>}
              </td>
              <td>
                <Source lead={lead} />
              </td>
              <td>
                <Place lead={lead} />
              </td>
              <td>
                <StageBadge status={lead.status} />
              </td>
              <td>
                {lead.assignedTo ? (
                  <NameOrId id={lead.assignedTo} name={agents.get(lead.assignedTo)} />
                ) : (
                  <span className={MUTED}>Unassigned</span>
                )}
              </td>
              <td>
                <ResponseBadge lead={lead} now={now} />
              </td>
              <td>
                <FollowUp lead={lead} now={now} />
              </td>
              <td data-align="end" className="whitespace-nowrap">
                {moment(lead.lastActivityAt ?? lead.updatedAt)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </TableScroll>
  );
}
