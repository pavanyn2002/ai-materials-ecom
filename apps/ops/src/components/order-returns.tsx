// A marketplace order's returns and credits on Ops' order page (docs/design/returns.md R2, R3, R6,
// R7, TD-11; goods-receiving.md, TD-10; ops-order-operations.md, FS-01): every return and
// shortfall credit with what it waits for, Ops' decision on one the supplier refused or objected
// to, the refund asked again when the aggregator failed it, and a shortfall Ops credit for goods
// that never arrived. The forms post to the actions the page passes in. Server component.
import type { ReactNode } from 'react';
import { rupees } from '../lib/money';
import { moment } from '../lib/orders';
import {
  authorisedWords,
  creditableLines,
  decisionDue,
  mayCreditShortfall,
  paidOut,
  reasonWords,
  refundRetryable,
  RETURN_KIND_LABEL,
  returnState,
  shortfallField,
  type OrderReturns,
  type ReturnDetail,
} from '../lib/order-returns';
import { DecisionStep, HINT, STEP_FORM } from './ds';
import { Badge, Button, Card, Input, TextArea } from './kit';
import { describeLine, Facts } from './order-parts';

type Action = (form: FormData) => void | Promise<void>;

export interface ReturnActions {
  decide: Action;
  retry: Action;
  shortfall: Action;
}

type Lines = { lines: readonly { lineNo: number; description: string }[] };

const linesWords = (order: Lines, lines: readonly { lineNo: number; quantity: number }[]) =>
  lines.map((l) => `${l.quantity} × ${describeLine(order, l.lineNo)}`).join('; ');

function DecisionForm({
  orderId,
  r,
  action,
}: {
  orderId: string;
  r: ReturnDetail;
  action: Action;
}) {
  const due = decisionDue(r);
  if (!due) return null;
  const id = `decide-${r.id}`;
  return (
    <DecisionStep
      id={id}
      title={due === 'pickup' ? 'Decide the return' : 'Decide the supplier’s objection'}
      hint={
        due === 'pickup'
          ? 'Authorise: the pickup is booked (or the credit made). Reject: the return is withdrawn and the order is delivered again.'
          : 'The supplier says what came back is not what was returned. Authorise the refund if the buyer is right.'
      }
    >
      <form action={action} className={STEP_FORM}>
        <input type="hidden" name="orderId" value={orderId} />
        <input type="hidden" name="returnId" value={r.id} />
        <TextArea
          label="Why (the buyer and the supplier may be told)"
          name="note"
          required
          minLength={3}
          maxLength={500}
          rows={2}
          fieldClassName="w-full"
        />
        <span className="flex flex-wrap gap-2">
          <Button type="submit" name="decision" value="authorise">
            {due === 'pickup' ? 'Authorise the return' : 'Authorise the refund'}
          </Button>
          {due === 'pickup' ? (
            <Button type="submit" name="decision" value="reject" variant="secondary">
              Reject the return
            </Button>
          ) : null}
        </span>
      </form>
    </DecisionStep>
  );
}

function ReturnItem({
  order,
  r,
  canDecide,
  actions,
}: {
  order: Lines & { id: string };
  r: ReturnDetail;
  canDecide: boolean;
  actions: ReturnActions;
}) {
  const state = returnState(r);
  const rows: [string, ReactNode][] = [
    ['Why', reasonWords(r)],
    ['Lines', linesWords(order, r.lines)],
    ['Refund', rupees(r.refundPaise)],
    ['Asked', moment(r.createdAt)],
    ['Authorised', authorisedWords(r)],
    [
      'The supplier’s answer',
      r.supplierResponse
        ? `${r.supplierResponse === 'accept' ? 'Accepted' : 'Refused'}${r.supplierNote ? `: “${r.supplierNote}”` : ''}`
        : r.respondBy && !r.authorisedAt
          ? `Due by ${moment(r.respondBy)}`
          : null,
    ],
    [
      'Ops’ decision',
      r.opsDecision
        ? `${r.opsDecision === 'authorise' ? 'Authorised' : 'Rejected'}${r.decisionNote ? `: “${r.decisionNote}”` : ''}`
        : null,
    ],
    [
      'Inspection',
      r.inspection
        ? `${r.inspection.map((l) => `line ${l.lineNo}: ${l.resaleable} resaleable, ${l.damaged} damaged`).join('; ')}${r.objection ? '. The supplier objected' : ''}${r.inspectionNote ? `: “${r.inspectionNote}”` : ''}`
        : null,
    ],
    [
      'Refund attempts',
      r.refundFailedAt
        ? `${r.refundAttempt}, the last failed ${moment(r.refundFailedAt)}${r.refundFailureCode ? ` (${r.refundFailureCode})` : ''}`
        : null,
    ],
  ];
  return (
    <li data-slot="order-return" data-return={r.id} className="flex min-w-0 flex-col gap-3">
      <p className="flex flex-wrap items-center gap-2 font-semibold">
        {RETURN_KIND_LABEL[r.kind]}
        <Badge tone={state.tone}>{state.label}</Badge>
      </p>
      <Facts rows={rows} />
      {paidOut(r) ? (
        <p className={HINT}>
          The supplier was already paid, so the refund cannot come from the order’s money: recover
          it from the supplier and close the refund exception.
        </p>
      ) : null}
      {canDecide ? <DecisionForm orderId={order.id} r={r} action={actions.decide} /> : null}
      {canDecide && refundRetryable(r) ? (
        <DecisionStep
          id={`retry-${r.id}`}
          title="Ask for the refund again"
          hint="Once the cause is fixed (the buyer’s account, the aggregator): a new attempt with a new key."
        >
          <form action={actions.retry}>
            <input type="hidden" name="orderId" value={order.id} />
            <input type="hidden" name="returnId" value={r.id} />
            <Button type="submit" variant="secondary">
              Retry the refund
            </Button>
          </form>
        </DecisionStep>
      ) : null}
    </li>
  );
}

function ShortfallForm({
  order,
  view,
  action,
}: {
  order: Lines & { id: string };
  view: OrderReturns;
  action: Action;
}) {
  const lines = creditableLines(view.returnable);
  return (
    <DecisionStep
      id="shortfall"
      title="Credit a shortfall"
      hint="Goods that never arrived, up to what the buyer’s receipt and the supplier’s closure show. Authorised at once; the buyer is refunded and the supplier is not paid for them."
    >
      <form action={action} className={STEP_FORM}>
        <input type="hidden" name="orderId" value={order.id} />
        <div className="grid w-full grid-cols-1 gap-3 sm:grid-cols-2">
          {lines.map((l) => (
            <Input
              key={l.lineNo}
              label={`${describeLine(order, l.lineNo)}: units not delivered`}
              name={shortfallField(l.lineNo)}
              type="number"
              min={0}
              max={l.creditable}
              step={1}
              inputMode="numeric"
              hint={`Up to ${l.creditable}.`}
            />
          ))}
        </div>
        <TextArea
          label="What shows they never arrived"
          name="note"
          required
          minLength={3}
          maxLength={500}
          rows={2}
          fieldClassName="w-full"
        />
        <Button type="submit" variant="secondary">
          Credit the shortfall
        </Button>
      </form>
    </DecisionStep>
  );
}

export function ReturnsCard({
  order,
  view,
  canDecide,
  actions,
}: {
  order: Lines & { id: string; status: string };
  /** Null when the returns could not be read. */
  view: OrderReturns | null;
  /** The claims permission decides, retries and credits. */
  canDecide: boolean;
  actions: ReturnActions;
}) {
  if (view === null) {
    return (
      <Card id="returns" title="Returns and credits" description="These cannot be read just now.">
        <p className={HINT}>Refresh in a moment.</p>
      </Card>
    );
  }
  const crediting = canDecide && mayCreditShortfall(order.status, view.returnable);
  if (view.returns.length === 0 && !crediting) return null;
  return (
    <Card
      id="returns"
      className="scroll-mt-6"
      title="Returns and credits"
      description="Every return and shortfall credit of this order, oldest first, with what each waits for."
    >
      {view.returns.length > 0 ? (
        <ul className="flex flex-col gap-6">
          {view.returns.map((r) => (
            <ReturnItem key={r.id} order={order} r={r} canDecide={canDecide} actions={actions} />
          ))}
        </ul>
      ) : null}
      {crediting ? <ShortfallForm order={order} view={view} action={actions.shortfall} /> : null}
      {!canDecide && view.returns.some((r) => decisionDue(r) || refundRetryable(r)) ? (
        <p className={HINT}>Your role can see these but not decide them.</p>
      ) : null}
    </Card>
  );
}
