// Ledger routes (payments-ledger.md §6): chart, balances, entries, maker-checker manual entries.
import { requirePrincipal } from '@platform/authz';
import type { FastifyRequest, ZodApp } from '@platform/http';
import { AppError, Money, MoneyWire } from '@platform/kernel';
import type { Db } from '@platform/outbox';
import { asc, eq } from 'drizzle-orm';
import { z } from 'zod';
import {
  journalEntries,
  ledgerAccounts,
  MANUAL_ENTRY_STATUSES,
  manualEntries,
  postings,
} from '../db/schema';
import { balanceOf } from '../ledger/journal';
import { MANUAL_LINE_ROLES, type ManualEntryService } from '../ledger/manual';

const Id = z.string().max(64);

const ManualEntry = z.object({
  id: z.string(),
  kind: z.string(),
  description: z.string(),
  status: z.enum(MANUAL_ENTRY_STATUSES),
  lines: z.array(
    z.object({
      account: z.string(),
      partyRef: z.string().optional(),
      amountPaise: z.string(),
      role: z.string(),
    }),
  ),
  reversesEntryId: z.string().nullable(),
  createdBy: z.string(),
  createdAt: z.iso.datetime(),
  decidedBy: z.string().nullable(),
  decisionNote: z.string().nullable(),
  entryId: z.string().nullable(),
});

const manualOut = (row: typeof manualEntries.$inferSelect): z.infer<typeof ManualEntry> => ({
  id: row.id,
  kind: row.kind,
  description: row.description,
  status: row.status,
  lines: row.lines,
  reversesEntryId: row.reversesEntryId,
  createdBy: row.createdBy,
  createdAt: row.createdAt.toISOString(),
  decidedBy: row.decidedBy,
  decisionNote: row.decisionNote,
  entryId: row.entryId,
});

function staff(request: FastifyRequest) {
  const principal = requirePrincipal(request);
  if (principal.kind !== 'staff') throw new AppError('FORBIDDEN', 403, 'Finance staff only.');
  return { userId: principal.userId, requestId: request.id };
}

export function registerLedgerRoutes(
  app: ZodApp,
  deps: { db: Db; manual: ManualEntryService },
): void {
  const { db, manual } = deps;

  app.get(
    '/v1/ledger/accounts',
    {
      config: { auth: { permission: 'ledger:entry:read' } },
      schema: {
        operationId: 'listLedgerAccounts',
        tags: ['ledger'],
        response: {
          200: z.object({
            accounts: z.array(
              z.object({
                code: z.string(),
                name: z.string(),
                type: z.string(),
                normalBalance: z.string(),
                partyKinds: z.array(z.string()),
                active: z.boolean(),
              }),
            ),
          }),
        },
      },
    },
    async () => ({
      accounts: (await db.select().from(ledgerAccounts).orderBy(asc(ledgerAccounts.code))).map(
        (a) => ({
          code: a.code,
          name: a.name,
          type: a.type,
          normalBalance: a.normalBalance,
          partyKinds: a.partyKinds,
          active: a.active,
        }),
      ),
    }),
  );

  app.get(
    '/v1/ledger/balances',
    {
      config: { auth: { permission: 'ledger:balance:read' } },
      schema: {
        operationId: 'getLedgerBalance',
        tags: ['ledger'],
        querystring: z.object({
          account: z.string().max(64),
          partyRef: Id.optional(),
          asOf: z.iso.datetime().optional(),
        }),
        response: {
          200: z.object({
            account: z.string(),
            partyRef: z.string().nullable(),
            asOf: z.iso.datetime().nullable(),
            balance: MoneyWire,
          }),
        },
      },
    },
    async (request) => {
      const { account, partyRef, asOf } = request.query;
      const amount = await balanceOf(db, {
        account,
        partyRef,
        asOf: asOf ? new Date(asOf) : undefined,
      });
      return {
        account,
        partyRef: partyRef ?? null,
        asOf: asOf ?? null,
        balance: Money.toWire(Money.ofPaise(amount)),
      };
    },
  );

  app.get(
    '/v1/ledger/journal-entries/:entryId',
    {
      config: { auth: { permission: 'ledger:entry:read' } },
      schema: {
        operationId: 'getJournalEntry',
        tags: ['ledger'],
        params: z.object({ entryId: Id }),
        response: {
          200: z.object({
            id: z.string(),
            kind: z.string(),
            sourceType: z.string(),
            sourceId: z.string(),
            description: z.string(),
            effectiveAt: z.iso.datetime(),
            reversesEntryId: z.string().nullable(),
            postings: z.array(
              z.object({
                account: z.string(),
                partyRef: z.string().nullable(),
                amount: MoneyWire,
                role: z.string(),
              }),
            ),
          }),
        },
      },
    },
    async (request) => {
      const [entry] = await db
        .select()
        .from(journalEntries)
        .where(eq(journalEntries.id, request.params.entryId));
      if (!entry) throw new AppError('NOT_FOUND', 404, 'Entry not found.');
      const lines = await db.select().from(postings).where(eq(postings.entryId, entry.id));
      return {
        id: entry.id,
        kind: entry.kind,
        sourceType: entry.sourceType,
        sourceId: entry.sourceId,
        description: entry.description,
        effectiveAt: entry.effectiveAt.toISOString(),
        reversesEntryId: entry.reversesEntryId,
        postings: lines.map((line) => ({
          account: line.accountCode,
          partyRef: line.partyRef,
          amount: Money.toWire(Money.ofPaise(line.amountPaise)),
          role: line.lineRole,
        })),
      };
    },
  );

  const FINANCE_WRITE = { auth: { permission: 'ledger:entry:create', kinds: ['staff'] } } as const;
  const ManualParams = z.object({ manualEntryId: Id });

  app.post(
    '/v1/ledger/manual-entries',
    {
      config: FINANCE_WRITE,
      schema: {
        operationId: 'proposeManualEntry',
        tags: ['ledger'],
        body: z.object({
          kind: z.enum(['adjustment', 'tax_remittance', 'reversal', 'write_off']),
          description: z.string().trim().min(5).max(500),
          lines: z
            .array(
              z.object({
                account: z.string().max(64),
                partyRef: Id.optional(),
                amountPaise: z.string().regex(/^-?\d+$/),
                role: z.enum(MANUAL_LINE_ROLES),
              }),
            )
            .max(50),
          reversesEntryId: Id.optional(),
          effectiveAt: z.iso.datetime().optional(),
        }),
        response: { 201: ManualEntry },
      },
    },
    async (request, reply) => {
      const { effectiveAt, ...body } = request.body;
      const row = await manual.propose(
        { ...body, ...(effectiveAt ? { effectiveAt: new Date(effectiveAt) } : {}) },
        staff(request),
      );
      return reply.code(201).send(manualOut(row));
    },
  );

  app.get(
    '/v1/ledger/manual-entries',
    {
      config: { auth: { permission: 'ledger:entry:read', kinds: ['staff'] } },
      schema: {
        operationId: 'listManualEntries',
        tags: ['ledger'],
        querystring: z.object({ status: z.enum(['pending', 'approved', 'rejected']).optional() }),
        response: { 200: z.object({ manualEntries: z.array(ManualEntry) }) },
      },
    },
    async (request) => ({
      manualEntries: (await manual.list(request.query.status)).map(manualOut),
    }),
  );

  app.post(
    '/v1/ledger/manual-entries/:manualEntryId/approve',
    {
      config: FINANCE_WRITE,
      schema: {
        operationId: 'approveManualEntry',
        tags: ['ledger'],
        params: ManualParams,
        response: { 200: ManualEntry },
      },
    },
    async (request) =>
      manualOut(await manual.approve(request.params.manualEntryId, staff(request))),
  );

  app.post(
    '/v1/ledger/manual-entries/:manualEntryId/reject',
    {
      config: FINANCE_WRITE,
      schema: {
        operationId: 'rejectManualEntry',
        tags: ['ledger'],
        params: ManualParams,
        body: z.object({ note: z.string().trim().min(3).max(500) }),
        response: { 200: ManualEntry },
      },
    },
    async (request) =>
      manualOut(
        await manual.reject(request.params.manualEntryId, request.body.note, staff(request)),
      ),
  );
}
