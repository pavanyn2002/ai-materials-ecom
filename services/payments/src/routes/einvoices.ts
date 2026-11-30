// Finance's e-invoicing queue (docs/design/adaptability.md §4.4, R3-18): the documents waiting for
// their IRN and those the IRP refused, with its reason; sending a refused one again once its cause
// is put right; cancelling an IRN within the IRP's 24 hours. Finance staff only.
import type { FastifyRequest, ZodApp } from '@platform/http';
import { z } from 'zod';
import type { EInvoiceEntry } from '../einvoice/service';
import { CANCEL_REASON_NAMES } from '../einvoice/types';
import type { PaymentServices } from '../services';
import { actor, Id } from './dto';
import { InvoiceDto, invoiceOut } from './invoices';

const READ = { auth: { permission: 'payments:tax:read', kinds: ['staff'] } } as const;
/**
 * RL-1: each retry and cancel calls the IRP; Finance does a handful a day. Per person, far beyond
 * that, so one session cannot hammer the IRP (or its rate limits) through us.
 */
const MANAGE = {
  auth: { permission: 'finance:einvoice:manage', kinds: ['staff'] },
  rateLimit: {
    max: 30,
    timeWindow: '1 minute',
    keyGenerator: (request: FastifyRequest) =>
      request.principal && 'userId' in request.principal ? request.principal.userId : request.ip,
  },
} as const;

const EInvoiceEntryDto = z.object({
  invoice: InvoiceDto,
  /** The adapter that registered it or last tried. */
  provider: z.string().nullable(),
  schemaVersion: z.string().nullable(),
  attempts: z.number().int(),
  /** When the job tries again (a pending document after an outage); null once settled. */
  nextAttemptAt: z.iso.datetime().nullable(),
  /** The IRP's refusal, or the last outage's reason. */
  errorCode: z.string().nullable(),
  errorMessage: z.string().nullable(),
  cancelReason: z.enum(CANCEL_REASON_NAMES).nullable(),
  cancelRemark: z.string().nullable(),
});

const entryOut = ({ invoice, request }: EInvoiceEntry): z.infer<typeof EInvoiceEntryDto> => ({
  invoice: invoiceOut(invoice, [], null),
  provider: request?.provider ?? null,
  schemaVersion: request?.schemaVersion ?? null,
  attempts: request?.attempts ?? 0,
  nextAttemptAt: request?.nextAttemptAt?.toISOString() ?? null,
  errorCode: request?.errorCode ?? null,
  errorMessage: request?.errorMessage ?? null,
  cancelReason:
    (request?.cancelReason as z.infer<typeof EInvoiceEntryDto>['cancelReason'] | null) ?? null,
  cancelRemark: request?.cancelRemark ?? null,
});

const Params = z.object({ invoiceId: Id });

export function registerEInvoiceRoutes(app: ZodApp, services: PaymentServices): void {
  const { einvoices } = services;

  app.get(
    '/v1/einvoices',
    {
      config: READ,
      schema: {
        operationId: 'listEInvoiceQueue',
        summary: "Finance's queue: documents waiting for their IRN, and those the IRP refused",
        tags: ['invoices'],
        querystring: z.object({ status: z.enum(['pending', 'failed']).optional() }),
        response: { 200: z.object({ einvoices: z.array(EInvoiceEntryDto) }) },
      },
    },
    async (request) => ({
      einvoices: (await einvoices.queue(request.query.status)).map(entryOut),
    }),
  );

  app.get(
    '/v1/einvoices/:invoiceId',
    {
      config: READ,
      schema: {
        operationId: 'getEInvoice',
        tags: ['invoices'],
        params: Params,
        response: { 200: EInvoiceEntryDto },
      },
    },
    async (request) => entryOut(await einvoices.entry(request.params.invoiceId)),
  );

  app.post(
    '/v1/einvoices/:invoiceId/retry',
    {
      config: MANAGE,
      schema: {
        operationId: 'retryEInvoice',
        summary: 'Send a document the IRP refused again, once its cause is put right',
        tags: ['invoices'],
        params: Params,
        response: { 200: EInvoiceEntryDto },
      },
    },
    async (request) => entryOut(await einvoices.retry(request.params.invoiceId, actor(request))),
  );

  app.post(
    '/v1/einvoices/:invoiceId/cancel',
    {
      config: MANAGE,
      schema: {
        operationId: 'cancelEInvoice',
        summary: "Cancel an IRN within the IRP's 24 hours; after that, issue a credit note",
        tags: ['invoices'],
        params: Params,
        body: z.object({
          reason: z.enum(CANCEL_REASON_NAMES),
          remark: z.string().trim().min(3).max(100),
        }),
        response: { 200: EInvoiceEntryDto },
      },
    },
    async (request) =>
      entryOut(await einvoices.cancel(request.params.invoiceId, request.body, actor(request))),
  );
}
