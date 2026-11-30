// The journal (payments-ledger.md §1, §5): balanced, immutable, idempotent entries in paise.
// Code validates first for clear errors; the database guards I1 and I2 regardless (ADR-0009).
import { createHash } from 'node:crypto';
import { LedgerEntryPostedV1 } from '@platform/contracts';
import { AppError, newId, type Clock, type Money } from '@platform/kernel';
import { enqueueEvent, type Db, type Tx } from '@platform/outbox';
import { and, eq, inArray, lte, sql } from 'drizzle-orm';
import { journalEntries, ledgerAccounts, postings } from '../db/schema';

export interface EntryLine {
  account: string;
  partyRef?: string | undefined;
  /** Signed: positive debits, negative credits. */
  amount: Money;
  role: string;
}

export interface EntryInput {
  idempotencyKey: string;
  kind: string;
  source: { type: string; id: string };
  description: string;
  lines: EntryLine[];
  createdBy: string;
  effectiveAt?: Date;
  reversesEntryId?: string | undefined;
  requestId?: string | undefined;
}

export type JournalEntry = typeof journalEntries.$inferSelect;

const unbalanced = (message: string) => new AppError('ENTRY_UNBALANCED', 422, message);

/** Checks lines against the chart without writing anything. */
export async function validateLines(db: Db | Tx, lines: readonly EntryLine[]): Promise<void> {
  if (lines.length < 2) throw unbalanced('An entry needs at least two lines.');
  if (lines.some((line) => line.amount.amountPaise === 0n)) {
    throw new AppError('ENTRY_INVALID', 422, 'Lines must not be zero.');
  }
  const total = lines.reduce((sum, line) => sum + line.amount.amountPaise, 0n);
  if (total !== 0n) throw unbalanced(`Debits and credits differ by ${total} paise.`);

  const codes = [...new Set(lines.map((line) => line.account))];
  const accounts = await db
    .select()
    .from(ledgerAccounts)
    .where(inArray(ledgerAccounts.code, codes));
  for (const line of lines) {
    const account = accounts.find((a) => a.code === line.account);
    if (!account) throw new AppError('ACCOUNT_UNKNOWN', 422, `Unknown account "${line.account}".`);
    if (!account.active)
      throw new AppError('ACCOUNT_INACTIVE', 422, `Account "${line.account}" is closed.`);
    if (account.partyKinds.length > 0 && !line.partyRef) {
      throw new AppError('PARTY_REQUIRED', 422, `Account "${line.account}" needs a party.`);
    }
    if (account.partyKinds.length === 0 && line.partyRef) {
      throw new AppError('PARTY_NOT_ALLOWED', 422, `Account "${line.account}" takes no party.`);
    }
  }
}

function requestHash(input: EntryInput): string {
  const canonical = JSON.stringify([
    input.kind,
    input.source.type,
    input.source.id,
    input.reversesEntryId ?? null,
    input.lines.map((l) => [
      l.account,
      l.partyRef ?? null,
      l.amount.amountPaise.toString(),
      l.role,
    ]),
  ]);
  return createHash('sha256').update(canonical).digest('hex');
}

async function existingFor(
  db: Db | Tx,
  input: EntryInput,
  hash: string,
): Promise<JournalEntry | undefined> {
  const [existing] = await db
    .select()
    .from(journalEntries)
    .where(eq(journalEntries.idempotencyKey, input.idempotencyKey));
  if (existing && existing.requestHash !== hash) {
    throw new AppError(
      'IDEMPOTENCY_MISMATCH',
      409,
      'This idempotency key was used for a different entry.',
    );
  }
  return existing;
}

/** Posts an entry inside the caller's transaction; a replay returns the original entry. */
export async function postEntry(tx: Tx, input: EntryInput, clock: Clock): Promise<JournalEntry> {
  const hash = requestHash(input);
  const existing = await existingFor(tx, input, hash);
  if (existing) return existing;
  await validateLines(tx, input.lines);

  if (input.reversesEntryId) {
    const [reversal] = await tx
      .select({ id: journalEntries.id })
      .from(journalEntries)
      .where(eq(journalEntries.reversesEntryId, input.reversesEntryId));
    if (reversal)
      throw new AppError('ALREADY_REVERSED', 409, 'That entry has already been reversed.');
  }

  const now = clock.now();
  const effectiveAt = input.effectiveAt ?? now;
  const [entry] = await tx
    .insert(journalEntries)
    .values({
      id: newId('je'),
      idempotencyKey: input.idempotencyKey,
      requestHash: hash,
      kind: input.kind,
      sourceType: input.source.type,
      sourceId: input.source.id,
      effectiveAt,
      description: input.description,
      reversesEntryId: input.reversesEntryId ?? null,
      createdBy: input.createdBy,
      requestId: input.requestId ?? null,
      createdAt: now,
    })
    .returning();
  const posted = entry as JournalEntry;
  await tx.insert(postings).values(
    input.lines.map((line) => ({
      id: newId('po'),
      entryId: posted.id,
      accountCode: line.account,
      partyRef: line.partyRef ?? null,
      amountPaise: line.amount.amountPaise,
      lineRole: line.role,
      effectiveAt,
      createdAt: now,
    })),
  );
  await enqueueEvent(
    tx,
    LedgerEntryPostedV1,
    {
      data: {
        entryId: posted.id,
        kind: posted.kind,
        sourceType: posted.sourceType,
        sourceId: posted.sourceId,
        effectiveAt: effectiveAt.toISOString(),
      },
      producer: 'payments',
      ...(input.requestId ? { requestId: input.requestId } : {}),
    },
    clock,
  );
  return posted;
}

/** Balance in the account's normal direction (credit-normal accounts read positive when owed). */
export async function balanceOf(
  db: Db | Tx,
  query: { account: string; partyRef?: string | undefined; asOf?: Date | undefined },
): Promise<bigint> {
  const [account] = await db
    .select()
    .from(ledgerAccounts)
    .where(eq(ledgerAccounts.code, query.account));
  if (!account) throw new AppError('ACCOUNT_UNKNOWN', 422, `Unknown account "${query.account}".`);
  const [row] = await db
    .select({ total: sql<string>`coalesce(sum(${postings.amountPaise}), 0)` })
    .from(postings)
    .where(
      and(
        eq(postings.accountCode, query.account),
        query.partyRef ? eq(postings.partyRef, query.partyRef) : undefined,
        query.asOf ? lte(postings.effectiveAt, query.asOf) : undefined,
      ),
    );
  const raw = BigInt(row?.total ?? '0');
  return account.normalBalance === 'credit' ? -raw : raw;
}

/** Sum of every posting; zero unless the ledger is broken (payments-ledger.md I7). */
export async function trialBalance(db: Db | Tx): Promise<bigint> {
  const [row] = await db
    .select({ total: sql<string>`coalesce(sum(${postings.amountPaise}), 0)` })
    .from(postings);
  return BigInt(row?.total ?? '0');
}
