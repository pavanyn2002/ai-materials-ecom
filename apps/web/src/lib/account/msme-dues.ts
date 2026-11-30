// A business's dues to its MSME suppliers on the web (docs/design/msme-payments.md MP5, §6; FG-03):
// the link of the page, the dues split into those past their day and those still to pay, and the
// message key of where each stands for the business's income tax (s.43B(h)). core-api decides the
// standing; this only picks the words. Pure: unit-tested.
import type { CoreApiPaths } from '@platform/contracts/clients/core-api';
import type { tradeMsmeDues } from '../../i18n/messages/trade-msme-dues';

type Ok<P extends keyof CoreApiPaths> = CoreApiPaths[P] extends {
  get: { responses: { 200: { content: { 'application/json': infer T } } } };
}
  ? T
  : never;

export type MsmeDue = Ok<'/v1/orgs/{orgId}/supplier-credit/msme-dues'>['dues'][number];
export type Deduction = MsmeDue['deduction'];
type MessageKey = Extract<keyof (typeof tradeMsmeDues)['en'], string>;

/** The business's MSME dues page. */
export const msmeDuesHref = (orgId: string) =>
  `/account/purchases/credit/msme?${new URLSearchParams({ for: orgId }).toString()}`;

/** Past their day (overdue) first, then the rest still to pay, each soonest due first as sent. */
export function splitDues(dues: readonly MsmeDue[]): { late: MsmeDue[]; toPay: MsmeDue[] } {
  return {
    late: dues.filter((d) => d.standing === 'overdue'),
    toPay: dues.filter((d) => d.standing !== 'overdue'),
  };
}

/** What the business owes in all on a list, in paise. */
export const totalOwed = (dues: readonly MsmeDue[]): bigint =>
  dues.reduce((sum, d) => sum + BigInt(d.owedPaise), 0n);

/** The sentence of where a due stands for income tax. */
export const DEDUCTION_KEYS = {
  in_time: 'tax.in_time',
  late: 'tax.late',
  moved: 'tax.moved',
} as const satisfies Record<Deduction, MessageKey>;

/** A disputed order is not due until its dispute is settled; the words say so. */
export const dueLineKey = (d: Pick<MsmeDue, 'standing'>): MessageKey =>
  d.standing === 'overdue'
    ? 'line.overdue'
    : d.standing === 'disputed'
      ? 'line.disputed'
      : d.standing === 'due'
        ? 'line.dueToday'
        : 'line.due';
