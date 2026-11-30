// Manual journal entries with maker-checker (payments-ledger.md §6, §11): one finance person
// proposes, a different one approves, and only then does anything post. Reversals mirror the
// original entry's postings exactly.
import { writeAudit } from '@platform/db-kit';
import { AppError, Money, newId, type Clock } from '@platform/kernel';
import type { Db, Tx } from '@platform/outbox';
import { and, desc, eq } from 'drizzle-orm';
import { journalEntries, manualEntries, postings } from '../db/schema';
import { postEntry, validateLines, type EntryLine } from './journal';

export type ManualKind = 'adjustment' | 'tax_remittance' | 'reversal' | 'write_off';

/**
 * The roles a hand-made line may carry. None is a role the flows post and the tax reports sum
 * (`tds_194o`, `tcs_*`, `commission`…), so a manual entry can never pass for a release (R1-52).
 */
export const MANUAL_LINE_ROLES = [
  'debit',
  'credit',
  'adjustment',
  'write_off',
  'remittance',
] as const;
export type ManualLineRole = (typeof MANUAL_LINE_ROLES)[number];

export interface ProposeInput {
  kind: ManualKind;
  description: string;
  lines: {
    account: string;
    partyRef?: string | undefined;
    amountPaise: string;
    role: ManualLineRole;
  }[];
  reversesEntryId?: string | undefined;
  effectiveAt?: Date | undefined;
}

const invalid = (field: string, message: string) =>
  new AppError('VALIDATION_FAILED', 400, message, { field });

/** A reversal names its entry and only a reversal does; nothing is dated after today. */
function assertProposable(input: ProposeInput, now: Date): void {
  if (input.kind === 'reversal' && !input.reversesEntryId) {
    throw invalid('reversesEntryId', 'A reversal names the entry it reverses.');
  }
  if (input.kind !== 'reversal' && input.reversesEntryId) {
    throw invalid('reversesEntryId', 'Only a reversal names an entry it reverses.');
  }
  if (input.effectiveAt && input.effectiveAt.getTime() > now.getTime()) {
    throw invalid('effectiveAt', 'An entry cannot take effect in the future.');
  }
  const role = input.lines.find((line) => !MANUAL_LINE_ROLES.includes(line.role));
  if (role) throw invalid('lines', `A manual line cannot have the role ${role.role}.`);
}

type Actor = { userId: string; requestId?: string };
type Row = typeof manualEntries.$inferSelect;

const toLines = (lines: Row['lines']): EntryLine[] =>
  lines.map((line) => ({
    account: line.account,
    partyRef: line.partyRef,
    amount: Money.ofPaise(BigInt(line.amountPaise)),
    role: line.role,
  }));

export function createManualEntryService({ db, clock }: { db: Db; clock: Clock }) {
  async function mirrorOf(tx: Db | Tx, entryId: string): Promise<Row['lines']> {
    const [original] = await tx.select().from(journalEntries).where(eq(journalEntries.id, entryId));
    if (!original) throw new AppError('NOT_FOUND', 404, 'The entry to reverse was not found.');
    const [reversal] = await tx
      .select({ id: journalEntries.id })
      .from(journalEntries)
      .where(eq(journalEntries.reversesEntryId, entryId));
    const [pending] = await tx
      .select({ id: manualEntries.id })
      .from(manualEntries)
      .where(and(eq(manualEntries.reversesEntryId, entryId), eq(manualEntries.status, 'pending')));
    if (reversal || pending)
      throw new AppError(
        'ALREADY_REVERSED',
        409,
        'That entry is already reversed or awaiting reversal.',
      );
    const lines = await tx.select().from(postings).where(eq(postings.entryId, entryId));
    return lines.map((line) => ({
      account: line.accountCode,
      ...(line.partyRef ? { partyRef: line.partyRef } : {}),
      amountPaise: (-line.amountPaise).toString(),
      role: `reverse:${line.lineRole}`,
    }));
  }

  async function audit(tx: Tx, actor: Actor, action: string, id: string, after?: unknown) {
    await writeAudit(
      tx,
      {
        actor: { type: 'staff', id: actor.userId },
        action,
        aggregate: { type: 'manual_entry', id },
        ...(after === undefined ? {} : { after }),
        ...(actor.requestId ? { requestId: actor.requestId } : {}),
      },
      clock,
    );
  }

  async function pendingForUpdate(tx: Tx, id: string): Promise<Row> {
    const [row] = await tx
      .select()
      .from(manualEntries)
      .where(eq(manualEntries.id, id))
      .for('update');
    if (!row) throw new AppError('NOT_FOUND', 404, 'Manual entry not found.');
    if (row.status !== 'pending')
      throw new AppError('NOT_PENDING', 409, `This entry is already ${row.status}.`);
    return row;
  }

  return {
    async propose(input: ProposeInput, actor: Actor): Promise<Row> {
      assertProposable(input, clock.now());
      const lines =
        input.kind === 'reversal'
          ? await mirrorOf(db, input.reversesEntryId as string)
          : input.lines;
      await validateLines(db, toLines(lines));
      return db.transaction(async (tx) => {
        const [row] = await tx
          .insert(manualEntries)
          .values({
            id: newId('mje'),
            kind: input.kind,
            description: input.description,
            lines,
            reversesEntryId: input.reversesEntryId ?? null,
            effectiveAt: input.effectiveAt ?? clock.now(),
            status: 'pending',
            createdBy: actor.userId,
            createdAt: clock.now(),
          })
          .returning();
        const created = row as Row;
        await audit(tx, actor, 'manual_entry.proposed', created.id, { kind: created.kind });
        return created;
      });
    },

    async approve(id: string, actor: Actor): Promise<Row> {
      return db.transaction(async (tx) => {
        const row = await pendingForUpdate(tx, id);
        if (row.createdBy === actor.userId) {
          throw new AppError('MAKER_CHECKER', 409, 'Someone other than the proposer must approve.');
        }
        const entry = await postEntry(
          tx,
          {
            idempotencyKey: `manual:${row.id}`,
            kind: row.kind,
            source: { type: 'manual_entry', id: row.id },
            description: row.description,
            lines: toLines(row.lines),
            createdBy: actor.userId,
            effectiveAt: row.effectiveAt,
            reversesEntryId: row.reversesEntryId ?? undefined,
            requestId: actor.requestId,
          },
          clock,
        );
        const [updated] = await tx
          .update(manualEntries)
          .set({
            status: 'approved',
            decidedBy: actor.userId,
            decidedAt: clock.now(),
            entryId: entry.id,
          })
          .where(eq(manualEntries.id, id))
          .returning();
        await audit(tx, actor, 'manual_entry.approved', id, { entryId: entry.id });
        return updated as Row;
      });
    },

    async reject(id: string, note: string, actor: Actor): Promise<Row> {
      return db.transaction(async (tx) => {
        await pendingForUpdate(tx, id);
        const [updated] = await tx
          .update(manualEntries)
          .set({
            status: 'rejected',
            decidedBy: actor.userId,
            decidedAt: clock.now(),
            decisionNote: note,
          })
          .where(eq(manualEntries.id, id))
          .returning();
        await audit(tx, actor, 'manual_entry.rejected', id, { note });
        return updated as Row;
      });
    },

    list(status?: Row['status']) {
      return db
        .select()
        .from(manualEntries)
        .where(status ? eq(manualEntries.status, status) : undefined)
        .orderBy(desc(manualEntries.createdAt))
        .limit(200);
    },
  };
}

export type ManualEntryService = ReturnType<typeof createManualEntryService>;
