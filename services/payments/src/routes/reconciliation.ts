// Settlement import, reconciliation runs and breaks (payments-ledger.md §6). Finance only; the
// daily job does the same import and run on its own after 06:30 IST.
import type { ZodApp } from '@platform/http';
import { MoneyWire } from '@platform/kernel';
import { z } from 'zod';
import type { Break, ReconciliationService, Run } from '../reconciliation/reconciliation';
import { actor, Id, iso, wire } from './dto';

const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'an ISO date (YYYY-MM-DD)');
const BreakStatus = z.enum(['open', 'explained', 'written_off']);

const RunDto = z.object({
  id: z.string(),
  runDate: z.string(),
  ledgerFundsAtPa: MoneyWire,
  paEscrowBalance: MoneyWire.nullable(),
  trialBalancePaise: z.string(),
  breaksFound: z.number().int(),
  startedBy: z.string(),
  startedAt: z.iso.datetime(),
  finishedAt: z.iso.datetime(),
});

const runOut = (r: Run): z.infer<typeof RunDto> => ({
  id: r.id,
  runDate: r.runDate,
  ledgerFundsAtPa: wire(r.ledgerFundsAtPaPaise),
  paEscrowBalance: r.paEscrowBalancePaise === null ? null : wire(r.paEscrowBalancePaise),
  trialBalancePaise: r.trialBalancePaise.toString(),
  breaksFound: r.breaksFound,
  startedBy: r.startedBy,
  startedAt: r.startedAt.toISOString(),
  finishedAt: r.finishedAt.toISOString(),
});

const BreakDto = z.object({
  id: z.string(),
  runId: z.string().nullable(),
  kind: z.string(),
  amount: MoneyWire,
  holdId: z.string().nullable(),
  ledgerRef: z.string().nullable(),
  providerRef: z.string().nullable(),
  status: BreakStatus,
  note: z.string().nullable(),
  resolvedBy: z.string().nullable(),
  resolvedAt: z.iso.datetime().nullable(),
  resolutionEntryId: z.string().nullable(),
  createdAt: z.iso.datetime(),
});

const breakOut = (b: Break): z.infer<typeof BreakDto> => ({
  id: b.id,
  runId: b.runId,
  kind: b.kind,
  amount: wire(b.amountPaise),
  holdId: b.holdId,
  ledgerRef: b.ledgerRef,
  providerRef: b.providerRef,
  status: b.status,
  note: b.note,
  resolvedBy: b.resolvedBy,
  resolvedAt: iso(b.resolvedAt),
  resolutionEntryId: b.resolutionEntryId,
  createdAt: b.createdAt.toISOString(),
});

export function registerReconciliationRoutes(app: ZodApp, recon: ReconciliationService): void {
  app.post(
    '/v1/settlement-reports/import',
    {
      config: { auth: { permission: 'finance:settlement:import', kinds: ['staff'] } },
      schema: {
        operationId: 'importSettlementReport',
        tags: ['reconciliation'],
        body: z.object({ reportDate: Day }),
        response: {
          200: z.object({
            id: z.string(),
            provider: z.string(),
            reportDate: z.string(),
            lineCount: z.number().int(),
            importedAt: z.iso.datetime(),
          }),
        },
      },
    },
    async (request) => {
      const report = await recon.importReport(request.body.reportDate, actor(request));
      return {
        id: report.id,
        provider: report.provider,
        reportDate: report.reportDate,
        lineCount: report.lineCount,
        importedAt: report.importedAt.toISOString(),
      };
    },
  );

  app.post(
    '/v1/reconciliation/run',
    {
      config: { auth: { permission: 'finance:reconciliation:run', kinds: ['staff'] } },
      schema: {
        operationId: 'runReconciliation',
        tags: ['reconciliation'],
        body: z.object({ runDate: Day }),
        response: { 200: RunDto },
      },
    },
    async (request) => runOut(await recon.run(request.body.runDate, actor(request))),
  );

  app.get(
    '/v1/reconciliation/runs',
    {
      config: { auth: { permission: 'finance:reconciliation:read', kinds: ['staff'] } },
      schema: {
        operationId: 'listReconciliationRuns',
        tags: ['reconciliation'],
        response: { 200: z.object({ runs: z.array(RunDto) }) },
      },
    },
    async () => ({ runs: (await recon.listRuns()).map(runOut) }),
  );

  app.get(
    '/v1/reconciliation/runs/:runId',
    {
      config: { auth: { permission: 'finance:reconciliation:read', kinds: ['staff'] } },
      schema: {
        operationId: 'getReconciliationRun',
        tags: ['reconciliation'],
        params: z.object({ runId: Id }),
        response: { 200: RunDto },
      },
    },
    async (request) => runOut(await recon.getRun(request.params.runId)),
  );

  app.get(
    '/v1/reconciliation/breaks',
    {
      config: { auth: { permission: 'finance:reconciliation:read', kinds: ['staff'] } },
      schema: {
        operationId: 'listReconciliationBreaks',
        tags: ['reconciliation'],
        querystring: z.object({ status: BreakStatus.optional(), runId: Id.optional() }),
        response: { 200: z.object({ breaks: z.array(BreakDto) }) },
      },
    },
    async (request) => ({ breaks: (await recon.listBreaks(request.query)).map(breakOut) }),
  );

  app.patch(
    '/v1/reconciliation/breaks/:breakId',
    {
      config: { auth: { permission: 'finance:reconciliation:resolve', kinds: ['staff'] } },
      schema: {
        operationId: 'resolveReconciliationBreak',
        tags: ['reconciliation'],
        params: z.object({ breakId: Id }),
        body: z.object({
          action: z.enum(['explain', 'write_off']),
          note: z.string().trim().min(3).max(1000),
          entryId: Id.optional(),
        }),
        response: { 200: BreakDto },
      },
    },
    async (request) =>
      breakOut(await recon.resolve(request.params.breakId, request.body, actor(request))),
  );
}
