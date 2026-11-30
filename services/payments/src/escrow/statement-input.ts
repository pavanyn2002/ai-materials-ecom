// The escrow bank's statement as Payments accepts it (docs/design/bank-escrow.md EB5, §7): the
// day asked for, every line a movement of a positive amount in a known direction inside that IST
// day, and a closing balance that follows from the opening one and the lines. Anything else is
// refused whole (422 STATEMENT_INVALID), never half imported: the bank is asked again.
import { AppError } from '@platform/kernel';
import { z } from 'zod';
import type { EscrowStatement } from '../providers/escrow-bank';
import { istDate } from '../reconciliation/reconciliation';

const Ref = z.string().trim().min(1).max(128);

const Line = z.object({
  providerRef: Ref,
  accountRef: Ref,
  direction: z.enum(['credit', 'debit']),
  kind: z.enum(['deposit', 'release', 'refund', 'charge', 'other']),
  amountPaise: z.bigint().positive(),
  occurredAt: z.date().refine((d) => !Number.isNaN(d.getTime()), 'not a time'),
});

const Statement = z.object({
  date: z.string(),
  openingBalancePaise: z.bigint(),
  closingBalancePaise: z.bigint(),
  lines: z.array(Line).max(100_000),
});

const invalid = (message: string, details?: Record<string, unknown>) =>
  new AppError(
    'STATEMENT_INVALID',
    422,
    `The escrow bank's statement is not usable: ${message}`,
    details,
  );

/** The statement for `date`, checked; refused whole when any part of it is not well formed. */
export function checkStatement(raw: unknown, date: string): EscrowStatement {
  const parsed = Statement.safeParse(raw);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw invalid(issue?.message ?? 'malformed', { path: issue?.path.join('.') ?? '' });
  }
  const statement = parsed.data;
  if (statement.date !== date) {
    throw invalid(`it is for ${statement.date}, not ${date}.`, { date: statement.date });
  }
  const outside = statement.lines.findIndex((l) => istDate(l.occurredAt) !== date);
  if (outside >= 0) {
    throw invalid(`line ${outside + 1} is not on ${date} (India time).`, { line: outside + 1 });
  }
  const net = statement.lines.reduce(
    (sum, l) => sum + (l.direction === 'credit' ? l.amountPaise : -l.amountPaise),
    0n,
  );
  if (statement.openingBalancePaise + net !== statement.closingBalancePaise) {
    throw invalid('its closing balance does not follow from its opening balance and lines.');
  }
  return statement;
}
