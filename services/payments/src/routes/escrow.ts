// Bank escrow for Finance (docs/design/bank-escrow.md §6): each project's escrow account with what
// went in and out, {Brand}'s shares, and the bank's statements with what each line matched and
// the breaks an import found. Staff only; the import is the settlement import's permission, the
// reads the reconciliation's.
import type { ZodApp } from '@platform/http';
import { idSchema, MoneyWire } from '@platform/kernel';
import { z } from 'zod';
import type { EscrowService } from '../escrow/escrow';
import type { EscrowStatements } from '../escrow/statements';
import { balanceOf } from '../ledger/journal';
import type { Db } from '@platform/outbox';
import { actor, Id, iso, wire } from './dto';

const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'an ISO date (YYYY-MM-DD)');
const READ = { auth: { permission: 'finance:reconciliation:read', kinds: ['staff'] } } as const;
const tags = ['escrow'];

const AccountDto = z.object({
  id: z.string(),
  projectRef: z.string(),
  customerRef: z.string(),
  vendorRef: z.string(),
  provider: z.string(),
  providerAccountRef: z.string(),
  createdAt: z.iso.datetime(),
  /** Credits in, everything paid out (vendor and {Brand}), refunds back, as the books have them. */
  deposited: MoneyWire,
  paidOut: MoneyWire,
  refunded: MoneyWire,
  /** What the bank should hold for this project now. */
  atBank: MoneyWire,
  /** Held for milestones not yet released or refunded. */
  held: MoneyWire,
  openHolds: z.number().int(),
});

const ShareDto = z.object({
  id: z.string(),
  holdId: z.string(),
  accountId: z.string(),
  amount: MoneyWire,
  status: z.enum(['pending', 'instructed', 'settled', 'failed']),
  providerRef: z.string().nullable(),
  attempts: z.number().int(),
  lastError: z.string().nullable(),
  failureCode: z.string().nullable(),
  /** Approved retries, and a retry one Finance person asked for that waits for another. */
  retries: z.number().int(),
  retryRequestedBy: z.string().nullable(),
  retryRequestedAt: z.iso.datetime().nullable(),
  createdAt: z.iso.datetime(),
  settledAt: z.iso.datetime().nullable(),
});

type Share = Awaited<ReturnType<EscrowService['shares']>>[number];
const shareOut = (s: Share): z.infer<typeof ShareDto> => ({
  id: s.id,
  holdId: s.holdId,
  accountId: s.accountId,
  amount: wire(s.amountPaise),
  status: s.status,
  providerRef: s.providerRef,
  attempts: s.attempts,
  lastError: s.lastError,
  failureCode: s.failureCode,
  retries: s.retries,
  retryRequestedBy: s.retryRequestedBy,
  retryRequestedAt: iso(s.retryRequestedAt),
  createdAt: s.createdAt.toISOString(),
  settledAt: iso(s.settledAt),
});

const ShareParams = z.object({ shareId: idSchema('eps') });
const RETRY = { auth: { permission: 'finance:payout:retry', kinds: ['staff'] } } as const;

const StatementDto = z.object({
  id: z.string(),
  provider: z.string(),
  statementDate: z.string(),
  openingBalance: MoneyWire,
  closingBalance: MoneyWire,
  /** funds_at_escrow_bank at the end of the day, when it was imported. */
  ledgerBalance: MoneyWire,
  lineCount: z.number().int(),
  /** Breaks the latest import found new. */
  breaksFound: z.number().int(),
  /** Its breaks still open: reconciled only when none is (M1). */
  openBreaks: z.number().int(),
  importedBy: z.string(),
  importedAt: z.iso.datetime(),
});

const LineDto = z.object({
  id: z.string(),
  providerRef: z.string(),
  accountRef: z.string(),
  direction: z.enum(['credit', 'debit']),
  kind: z.string(),
  amount: MoneyWire,
  occurredAt: z.iso.datetime(),
  matchedRecordType: z.string().nullable(),
  matchedRecordId: z.string().nullable(),
});

const BreakDto = z.object({
  id: z.string(),
  kind: z.string(),
  amount: MoneyWire,
  ledgerRef: z.string().nullable(),
  providerRef: z.string().nullable(),
  status: z.enum(['open', 'explained', 'written_off']),
  note: z.string().nullable(),
  createdAt: z.iso.datetime(),
});

type Statement = Awaited<ReturnType<EscrowStatements['list']>>[number];
const statementOut = (s: Statement): z.infer<typeof StatementDto> => ({
  id: s.id,
  provider: s.provider,
  statementDate: s.statementDate,
  openingBalance: wire(s.openingBalancePaise),
  closingBalance: wire(s.closingBalancePaise),
  ledgerBalance: wire(s.ledgerBalancePaise),
  lineCount: s.lineCount,
  breaksFound: s.breaksFound,
  openBreaks: s.openBreaks,
  importedBy: s.importedBy,
  importedAt: s.importedAt.toISOString(),
});

export function registerEscrowRoutes(
  app: ZodApp,
  deps: { db: Db; escrow: EscrowService; statements: EscrowStatements },
): void {
  const { escrow, statements } = deps;

  app.get(
    '/v1/escrow/accounts',
    {
      config: READ,
      schema: {
        operationId: 'listEscrowAccounts',
        tags,
        response: {
          200: z.object({
            /** Whether an escrow bank is configured (none until a partner is signed, D25). */
            configured: z.boolean(),
            /** funds_at_escrow_bank now: every account's money at the bank, as the books say. */
            ledgerBalance: MoneyWire,
            accounts: z.array(AccountDto),
          }),
        },
      },
    },
    async () => {
      const [rows, ledger] = await Promise.all([
        escrow.accounts(),
        balanceOf(deps.db, { account: 'funds_at_escrow_bank' }),
      ]);
      return {
        configured: escrow.configured(),
        ledgerBalance: wire(ledger),
        accounts: rows.map((r) => ({
          id: r.account.id,
          projectRef: r.account.projectRef,
          customerRef: r.account.customerRef,
          vendorRef: r.account.vendorRef,
          provider: r.account.provider,
          providerAccountRef: r.account.providerAccountRef,
          createdAt: r.account.createdAt.toISOString(),
          deposited: wire(r.depositedPaise),
          paidOut: wire(r.paidOutPaise),
          refunded: wire(r.refundedPaise),
          atBank: wire(r.atBankPaise),
          held: wire(r.heldPaise),
          openHolds: r.openHolds,
        })),
      };
    },
  );

  app.get(
    '/v1/escrow/shares',
    {
      config: READ,
      schema: {
        operationId: 'listEscrowPlatformShares',
        tags,
        querystring: z.object({
          status: z.enum(['pending', 'instructed', 'settled', 'failed']).optional(),
        }),
        response: { 200: z.object({ shares: z.array(ShareDto) }) },
      },
    },
    async (request) => ({ shares: (await escrow.shares(request.query)).map(shareOut) }),
  );

  // H1: a failed share is sent again only when two Finance people agree, as payouts are.
  app.post(
    '/v1/escrow/shares/:shareId/retry',
    {
      config: RETRY,
      schema: {
        operationId: 'requestEscrowShareRetry',
        tags,
        params: ShareParams,
        response: { 200: ShareDto },
      },
    },
    async (request) =>
      shareOut(await escrow.requestShareRetry(request.params.shareId, actor(request))),
  );

  app.post(
    '/v1/escrow/shares/:shareId/retry/approve',
    {
      config: RETRY,
      schema: {
        operationId: 'approveEscrowShareRetry',
        tags,
        params: ShareParams,
        response: { 200: ShareDto },
      },
    },
    async (request) =>
      shareOut(await escrow.approveShareRetry(request.params.shareId, actor(request))),
  );

  app.post(
    '/v1/escrow/shares/:shareId/retry/reject',
    {
      config: RETRY,
      schema: {
        operationId: 'rejectEscrowShareRetry',
        tags,
        params: ShareParams,
        body: z.object({ note: z.string().trim().min(3).max(500) }),
        response: { 200: ShareDto },
      },
    },
    async (request) =>
      shareOut(
        await escrow.rejectShareRetry(request.params.shareId, request.body.note, actor(request)),
      ),
  );

  app.get(
    '/v1/escrow/statements',
    {
      config: READ,
      schema: {
        operationId: 'listEscrowStatements',
        tags,
        response: { 200: z.object({ statements: z.array(StatementDto) }) },
      },
    },
    async () => ({ statements: (await statements.list()).map(statementOut) }),
  );

  app.get(
    '/v1/escrow/statements/:statementId',
    {
      config: READ,
      schema: {
        operationId: 'getEscrowStatement',
        tags,
        params: z.object({ statementId: Id }),
        response: {
          200: StatementDto.extend({ lines: z.array(LineDto), breaks: z.array(BreakDto) }),
        },
      },
    },
    async (request) => {
      const found = await statements.get(request.params.statementId);
      return {
        ...statementOut(found.statement),
        lines: found.lines.map((l) => ({
          id: l.id,
          providerRef: l.providerRef,
          accountRef: l.accountRef,
          direction: l.direction,
          kind: l.kind,
          amount: wire(l.amountPaise),
          occurredAt: l.occurredAt.toISOString(),
          matchedRecordType: l.matchedRecordType,
          matchedRecordId: l.matchedRecordId,
        })),
        breaks: found.breaks.map((b) => ({
          id: b.id,
          kind: b.kind,
          amount: wire(b.amountPaise),
          ledgerRef: b.ledgerRef,
          providerRef: b.providerRef,
          status: b.status,
          note: b.note,
          createdAt: b.createdAt.toISOString(),
        })),
      };
    },
  );

  app.post(
    '/v1/escrow/statements/import',
    {
      config: { auth: { permission: 'finance:settlement:import', kinds: ['staff'] } },
      schema: {
        operationId: 'importEscrowStatement',
        tags,
        body: z.object({ statementDate: Day }),
        response: { 200: StatementDto },
      },
    },
    async (request) =>
      statementOut(await statements.importStatement(request.body.statementDate, actor(request))),
  );
}
