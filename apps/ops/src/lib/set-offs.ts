// Set-offs as Finance work them (docs/design/money-edges.md M2, §6; FG-12): a buyer refunded from
// the platform's money after the payee was paid out, the payee's debt recovered from its next
// payouts. Each state in words with a tone, the list filter as Payments takes it, and what the
// signed-in person may do about writing one off (two Finance people, as a payout retry). Pure:
// unit-tested.
import type { Tone } from '@brand/ui';
import type { PaymentsPaths } from '@platform/contracts/clients/payments';
import { approvalFor, type Approval } from './finance';

type Json<P extends keyof PaymentsPaths> = PaymentsPaths[P] extends {
  get: { responses: { 200: { content: { 'application/json': infer T } } } };
}
  ? T
  : never;

export type SetOff = Json<'/v1/set-offs'>['setOffs'][number];
export type SetOffStatus = SetOff['status'];

/** Who may ask for, approve or decline a write-off (Payments checks it again). */
export const WRITE_OFF_PERMISSION = 'finance:set_off:write_off';

export const SET_OFF_STATUS: Record<SetOffStatus, { label: string; tone: Tone }> = {
  open: { label: 'Open: taken from payouts', tone: 'warning' },
  recovered: { label: 'Recovered', tone: 'success' },
  written_off: { label: 'Written off', tone: 'neutral' },
  cancelled: { label: 'Cancelled: the refund failed', tone: 'neutral' },
};

const STATUSES = Object.keys(SET_OFF_STATUS) as SetOffStatus[];

/** The status filter's choices; `all` asks Payments for every status. */
export const STATUS_OPTIONS = [
  ...STATUSES.map((value) => ({ value, label: SET_OFF_STATUS[value].label })),
  { value: 'all', label: 'Every status' },
];

/**
 * The status filter as typed: open when none is given (what Finance works), null for `all`, and
 * `invalid` for anything Payments does not take.
 */
export function statusFilter(value: string | undefined): SetOffStatus | null | 'invalid' {
  const typed = value?.trim() ?? '';
  if (typed === '') return 'open';
  if (typed === 'all') return null;
  return (STATUSES as string[]).includes(typed) ? (typed as SetOffStatus) : 'invalid';
}

/**
 * What the signed-in person may do about writing a set-off off: `ask` on an open one no one has
 * asked about; once asked, the asker sees theirs as `own` (they may withdraw it), others `decide`
 * (or `view` without the permission). `none` for one that is no longer open.
 */
export type WriteOffAction = 'ask' | Approval | 'none';

export function writeOffFor(
  setOff: Pick<SetOff, 'status' | 'writeOffRequestedBy'>,
  staffUserId: string,
  mayWriteOff: boolean,
): WriteOffAction {
  if (setOff.status !== 'open') return 'none';
  if (setOff.writeOffRequestedBy) {
    return approvalFor(setOff.writeOffRequestedBy, staffUserId, mayWriteOff);
  }
  return mayWriteOff ? 'ask' : 'none';
}

/** The write-off in words: asked and waiting, done, or nothing. */
export function writeOffState(
  setOff: Pick<
    SetOff,
    'writeOffRequestedBy' | 'writeOffRequestedAt' | 'writtenOffBy' | 'writtenOffAt' | 'status'
  >,
  moment: (at: string) => string,
): string | null {
  if (setOff.status === 'written_off') {
    return `Written off by ${setOff.writtenOffBy ?? 'Finance'}${
      setOff.writtenOffAt ? ` on ${moment(setOff.writtenOffAt)}` : ''
    }`;
  }
  if (setOff.status === 'open' && setOff.writeOffRequestedBy) {
    return `Write-off asked by ${setOff.writeOffRequestedBy}${
      setOff.writeOffRequestedAt ? ` on ${moment(setOff.writeOffRequestedAt)}` : ''
    }, waiting for a second Finance person`;
  }
  return null;
}
