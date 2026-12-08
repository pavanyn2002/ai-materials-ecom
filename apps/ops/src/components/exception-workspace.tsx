// The order exception workspace's parts (docs/design/supplier-fulfilment.md F7 to F10, TD-09;
// ops-order-operations.md, FS-01): the queue's table, one exception's record and history, and the
// step forms (take, give, answer, resolve) in the admin's dialogs. The forms post to the actions
// the page passes in, so the parts render without a server. Server components.
import Link from 'next/link';
import type { ReactNode } from 'react';
import { moment } from '../lib/orders';
import {
  actorWords,
  deadlineOf,
  EXCEPTION_KIND_LABEL,
  escalationWords,
  exceptionHref,
  historyWords,
  NEXT_STEP_LABEL,
  optionsOf,
  ownerWords,
  RESOLUTION_LABEL,
  resolutionWords,
  type ExceptionDetail,
} from '../lib/exception-workspace';
import type { OrderExceptionView } from '../lib/order-exceptions';
import { CODE, HINT, ROW_LINK, cn } from './ds';
import { Badge, Button, EmptyState, Input, Select, SlaBadge, TableScroll, TextArea } from './kit';
import { Facts } from './order-parts';
import { DIALOG_FORM, DialogActions, RouteDialog } from './route-dialog';

type Action = (form: FormData) => void | Promise<void>;

const DEADLINE_WORD = { answer: 'Answer by', resolve: 'Resolve by' } as const;

function DeadlineCell({ e, now }: { e: OrderExceptionView; now: Date }) {
  const deadline = deadlineOf(e, now);
  if (!deadline) {
    return <span>{e.resolvedAt ? `Resolved ${moment(e.resolvedAt)}` : 'Closed'}</span>;
  }
  return (
    <span className="flex flex-col items-start gap-1">
      <SlaBadge state={deadline.state} />
      <span className={HINT}>
        {DEADLINE_WORD[deadline.what]} {moment(deadline.due)}
      </span>
    </span>
  );
}

/** The queue: one row an exception, its order and seller, owner, next step and deadline. */
export function ExceptionQueue({
  rows,
  me,
  names,
  now,
  filtered,
}: {
  rows: readonly OrderExceptionView[];
  me: string;
  /** Owners by user id, where the viewer may read names; else the ids show. */
  names?: ReadonlyMap<string, string>;
  now: Date;
  filtered: boolean;
}) {
  if (rows.length === 0) {
    return (
      <EmptyState
        title={filtered ? 'None match' : 'No open exceptions'}
        body={
          filtered
            ? 'No exception matches these filters. Clear them to see every open one.'
            : 'An exception opens when an order needs a person: late, failed, short, disputed or stuck.'
        }
      />
    );
  }
  return (
    <TableScroll label={`Order exceptions: ${rows.length}`}>
      <table>
        <caption>Order exceptions: {rows.length}</caption>
        <thead>
          <tr>
            <th scope="col">Exception</th>
            <th scope="col">Order</th>
            <th scope="col">Owner</th>
            <th scope="col">Next step</th>
            <th scope="col">Deadline (IST)</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((e) => {
            const escalation = escalationWords(e);
            return (
              <tr key={e.id} data-slot="order-exception" data-kind={e.kind}>
                <td>
                  <Link href={exceptionHref(e.id)} className={ROW_LINK}>
                    {EXCEPTION_KIND_LABEL[e.kind]}
                  </Link>
                  <p className={cn(HINT, 'mt-1')}>Since {moment(e.since)}</p>
                  {escalation ? (
                    <p className="mt-1">
                      <Badge tone="danger">Escalated</Badge>
                    </p>
                  ) : null}
                </td>
                <td>
                  <code className={CODE}>{e.orderId}</code>
                  <p className={cn(HINT, 'mt-1')}>{e.sellerName}</p>
                </td>
                {/* The id stays on hover for whoever needs to search it. */}
                <td title={e.ownerId ?? undefined}>{ownerWords(e.ownerId, me, names)}</td>
                <td>{NEXT_STEP_LABEL[e.nextStep]}</td>
                <td>
                  <DeadlineCell e={e} now={now} />
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </TableScroll>
  );
}

const yesNo = (value: boolean, yes: string, no: string) => (value ? yes : no);

/** One exception's record: what it is, its order, owner, step, deadlines and how it closed. */
export function ExceptionRecord({
  e,
  me,
  now,
  names,
}: {
  e: ExceptionDetail;
  me: string;
  now: Date;
  names?: ReadonlyMap<string, string>;
}) {
  const deadline = deadlineOf(e, now);
  const rows: [string, ReactNode][] = [
    [
      'Order',
      <Link key="o" href={`/marketplace/orders/${e.orderId}`} className={ROW_LINK}>
        <code className={CODE}>{e.orderId}</code>
      </Link>,
    ],
    ['Seller', e.sellerName],
    ['Since', moment(e.since)],
    ['Owner', ownerWords(e.ownerId, me, names)],
    [
      'Next step',
      `${NEXT_STEP_LABEL[e.nextStep]}${e.nextStepDue ? `, due ${moment(e.nextStepDue)}` : ''}`,
    ],
    ['Owner’s note', e.nextStepNote],
    [
      'Deadline',
      deadline ? (
        <span key="d" className="flex flex-wrap items-center gap-2">
          <SlaBadge state={deadline.state} />
          {DEADLINE_WORD[deadline.what]} {moment(deadline.due)}
        </span>
      ) : null,
    ],
    ['Escalation', escalationWords(e) ?? 'Not escalated'],
    [
      'The buyer',
      e.buyerNotified
        ? e.noticeFailedAt
          ? 'Their notice was not delivered: call them.'
          : 'Told of it.'
        : 'Not told.',
    ],
    ['What was reported', e.note],
    [
      'The seller’s record',
      `${e.sellerFaults} of the seller’s own failings in the review window${yesNo(
        e.sellerReviewSuggested,
        ': put the seller to review.',
        '.',
      )}`,
    ],
  ];
  if (e.resolution) {
    const when = e.resolvedAt ? `, ${moment(e.resolvedAt)}` : '';
    rows.push(['Resolved', `${resolutionWords(e.resolution)}${when}`]);
    rows.push(['Evidence', e.evidence]);
  }
  return <Facts rows={rows} />;
}

/** Its history, oldest first, as written. */
export function ExceptionHistory({
  e,
  me,
  names,
}: {
  e: ExceptionDetail;
  me: string;
  /** Staff by user id, where the viewer may read names; else the ids show. */
  names?: ReadonlyMap<string, string>;
}) {
  return (
    <ol className="flex flex-col gap-3 text-sm" aria-label="History">
      {e.actions.map((entry) => (
        <li key={entry.seq} data-slot="exception-history" className="flex flex-col">
          <span>{historyWords(entry, me, names)}</span>
          <span className={HINT} title={entry.actorId ?? undefined}>
            {actorWords(entry, me, names)} · {moment(entry.at)}
          </span>
        </li>
      ))}
    </ol>
  );
}

/** F8: take it; a reason when it has an owner already. */
export function TakeForm({ e, action }: { e: ExceptionDetail; action: Action }) {
  return (
    <form action={action} className="flex flex-col items-start gap-3">
      <input type="hidden" name="exceptionId" value={e.id} />
      {e.ownerId ? (
        <TextArea
          label="Why you take it over"
          name="reason"
          required
          minLength={3}
          maxLength={500}
          rows={2}
          fieldClassName="w-full"
        />
      ) : null}
      <Button type="submit">{e.ownerId ? 'Take it over' : 'Take it'}</Button>
    </form>
  );
}

export const STEP_DIALOGS = { assign: 'assign', respond: 'respond', resolve: 'resolve' } as const;

/** F8: give it to another member of staff, from the staff list when it can be read. */
export function AssignDialog({
  e,
  action,
  closeHref,
  staff,
}: {
  e: ExceptionDetail;
  action: Action;
  closeHref: string;
  /** Staff by name, for those who may read the list; else the user id is typed. */
  staff: { value: string; label: string }[];
}) {
  return (
    <RouteDialog
      dialog={STEP_DIALOGS.assign}
      title="Give it to someone"
      description="They own it from now and answer it before its deadline."
      closeHref={closeHref}
    >
      <form action={action} className={DIALOG_FORM}>
        <input type="hidden" name="exceptionId" value={e.id} />
        {staff.length > 0 ? (
          <Select
            label="Who owns it now"
            name="ownerId"
            required
            placeholder="Choose a staff member"
            options={staff}
          />
        ) : (
          <Input
            label="Their user id"
            name="ownerId"
            required
            placeholder="usr_…"
            pattern="usr_[0-9A-Za-z]{1,40}"
            hint="As their profile shows it."
          />
        )}
        <TextArea
          label="Why it changes hands"
          name="reason"
          required={e.ownerId !== null}
          minLength={3}
          maxLength={500}
          rows={2}
          hint={e.ownerId ? undefined : 'Optional when nobody owns it yet.'}
        />
        <DialogActions closeHref={closeHref}>
          <Button type="submit">Give it</Button>
        </DialogActions>
      </form>
    </RouteDialog>
  );
}

/** F8: its owner's answer: the next step, a note and when it falls due. */
export function RespondDialog({
  e,
  action,
  closeHref,
}: {
  e: ExceptionDetail;
  action: Action;
  closeHref: string;
}) {
  return (
    <RouteDialog
      dialog={STEP_DIALOGS.respond}
      title="Answer it"
      description="Say what happens next. The answer stops its first deadline; it must still be resolved by its second."
      closeHref={closeHref}
    >
      <form action={action} className={DIALOG_FORM}>
        <input type="hidden" name="exceptionId" value={e.id} />
        <Select
          label="Next step"
          name="nextStep"
          required
          options={optionsOf(NEXT_STEP_LABEL)}
          defaultValue={e.nextStep}
        />
        <TextArea
          label="Note (who you called, what was agreed)"
          name="note"
          required
          minLength={3}
          maxLength={500}
          rows={3}
        />
        <Input
          label="Due"
          name="dueAt"
          type="datetime-local"
          hint="India time. Optional; later than now."
        />
        <DialogActions closeHref={closeHref}>
          <Button type="submit">Save the answer</Button>
        </DialogActions>
      </form>
    </RouteDialog>
  );
}

/** F9: closed by its owner with how and the evidence. */
export function ResolveDialog({
  e,
  action,
  closeHref,
}: {
  e: ExceptionDetail;
  action: Action;
  closeHref: string;
}) {
  return (
    <RouteDialog
      dialog={STEP_DIALOGS.resolve}
      title="Resolve it"
      description="Say how it ended and what shows it. Nothing on the order changes here: do that on the order first."
      closeHref={closeHref}
    >
      <form action={action} className={DIALOG_FORM}>
        <input type="hidden" name="exceptionId" value={e.id} />
        <Select
          label="How it was resolved"
          name="resolution"
          required
          placeholder="Choose one"
          options={optionsOf(RESOLUTION_LABEL)}
        />
        <TextArea
          label="Evidence (what closed it)"
          name="evidence"
          required
          minLength={10}
          maxLength={1000}
          rows={3}
        />
        <DialogActions closeHref={closeHref}>
          <Button type="submit">Resolve</Button>
        </DialogActions>
      </form>
    </RouteDialog>
  );
}
