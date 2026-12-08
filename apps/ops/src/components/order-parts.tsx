// Read-only parts both order pages share (materials orders, marketplace orders): a facts list, a
// link to an uploaded file, the damage claim's facts and a timeline. Server components. In
// The admin's look (TF-UI-30): each part is its own `data-ds` root, so a page not yet rebuilt
// shows it as a rebuilt one does.
import type { ReactNode } from 'react';
import { rupees } from '../lib/money';
import { claimLabel, moment, type ClaimStatus, type Step } from '../lib/orders';
import type { Names } from '../lib/people';
import { Facts as FactList, TEXT_LINK, cn } from './ds';
import { Badge, Card } from './kit';
import { NameOrId } from './person';

export const fileLink = (id: string, label: string) => (
  <a href={`/files/${id}`} target="_blank" rel="noopener noreferrer" className={TEXT_LINK}>
    {label}
  </a>
);

/**
 * Facts about a record, each a term and its value (a dash when there is none). `className`
 * changes the grid, e.g. `sm:grid-cols-1` for one column in a side card.
 */
export function Facts({ rows, className }: { rows: [string, ReactNode][]; className?: string }) {
  return (
    <FactList
      {...(className ? { className } : {})}
      items={rows.map(([term, value]) => ({ key: term, label: term, value: value ?? '—' }))}
    />
  );
}

/** What the claim's parts read from an order: both kinds of order carry these (R1-11 Q6). */
export interface ClaimOrder {
  id: string;
  lines: readonly { lineNo: number; description: string }[];
  claim: {
    status: ClaimStatus;
    createdAt: string;
    description: string;
    lines: { lineNo: number; quantity: number }[];
    refundPaise: string | null;
    /** A promoted order's: the platform's share of the accepted lines, returned to it (P5). */
    contributionPaise?: string | undefined;
    decisionNote: string | null;
    decidedAt: string | null;
  } | null;
  claimRejectRequest: { requestedBy: string; requestedAt: string; note: string } | null;
  claimPhotoIds: readonly string[];
  claimDecidedBy: string | null;
}

/** "2 × Basin tap (line 1)": a line by its description. */
export const describeLine = (order: Pick<ClaimOrder, 'lines'>, lineNo: number) =>
  order.lines.find((l) => l.lineNo === lineNo)?.description ?? `Line ${lineNo}`;

export function ClaimFacts({
  order,
  names,
}: {
  order: ClaimOrder;
  /** Staff by user id, where the viewer may read names; else the ids show. */
  names?: Names;
}) {
  const claim = order.claim;
  if (!claim) return null;
  return (
    <Facts
      rows={[
        [
          'State',
          <Badge key="s" tone={claim.status === 'open' ? 'danger' : 'neutral'}>
            {claimLabel(order)}
          </Badge>,
        ],
        ['Raised', moment(claim.createdAt)],
        ['What happened', claim.description],
        [
          'Claimed',
          <ul key="l" className="flex flex-col gap-1">
            {claim.lines.map((l) => (
              <li key={l.lineNo}>
                {l.quantity} × {describeLine(order, l.lineNo)} (line {l.lineNo})
              </li>
            ))}
          </ul>,
        ],
        [
          'Customer’s photos',
          order.claimPhotoIds.length > 0 ? (
            <ul className="flex flex-wrap gap-x-3 gap-y-1">
              {order.claimPhotoIds.map((id, i) => (
                <li key={id}>{fileLink(id, `Photo ${i + 1}`)}</li>
              ))}
            </ul>
          ) : null,
        ],
        ['Refund accepted', claim.refundPaise ? rupees(claim.refundPaise) : null],
        // promotions.md P5: Finance enters it as the platform's contribution back with the refund.
        ...(claim.contributionPaise && claim.contributionPaise !== '0'
          ? [
              [
                'Platform’s contribution back',
                `${rupees(claim.contributionPaise)}, to the platform, not the customer: Finance returns it with the refund`,
              ] as [string, ReactNode],
            ]
          : []),
        ['Decision note', claim.decisionNote],
        // SVC-8: a rejection names both people: who asked and who approved.
        [
          'Rejection asked by',
          claim.status === 'rejected' && order.claimRejectRequest ? (
            <NameOrId
              key="a"
              id={order.claimRejectRequest.requestedBy}
              name={names?.get(order.claimRejectRequest.requestedBy)}
            />
          ) : null,
        ],
        [
          'Decided by',
          order.claimDecidedBy ? (
            <NameOrId key="d" id={order.claimDecidedBy} name={names?.get(order.claimDecidedBy)} />
          ) : null,
        ],
      ]}
    />
  );
}

/** What happened to an order and what is to come, in order: done steps marked and inked. */
export function TimelineCard({ steps, title = 'Timeline' }: { steps: Step[]; title?: string }) {
  return (
    <Card title={title}>
      <ol className="flex flex-col gap-3 text-sm">
        {steps.map((s, i) => (
          <li
            key={`${s.label}-${i}`}
            data-done={s.done || undefined}
            className={cn(
              'grid grid-cols-[1.25rem_minmax(0,1fr)]',
              s.done ? 'text-ink' : 'text-ink-muted',
            )}
          >
            <span className="text-brand" aria-hidden="true">
              {s.done ? '●' : '○'}
            </span>
            <div className="flex min-w-0 flex-col">
              <strong className="font-semibold">{s.label}</strong>
              <span className="sr-only">{s.done ? ' (done)' : ' (to come)'}</span>
              {s.at && <span>{moment(s.at)}</span>}
              {s.detail && <span className="break-words text-ink-muted">{s.detail}</span>}
            </div>
          </li>
        ))}
      </ol>
    </Card>
  );
}
