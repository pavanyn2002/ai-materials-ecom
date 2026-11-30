// Sellers' ad invoices (docs/design/sponsored-placement.md §6): core-api issues one per monthly
// statement with its service token, and reads them back, with what each seller's payouts have
// recovered; Finance reads them too. Rate limited; every input checked here.
import { Paise, PositivePaise, type ZodApp } from '@platform/http';
import { AppError } from '@platform/kernel';
import { z } from 'zod';
import type { AdInvoice, AdRecovery } from '../ads/ad-invoices';
import type { PaymentServices } from '../services';
import { actor } from './dto';

const ISSUE = {
  auth: { permission: 'payments:invoice:issue', kinds: ['service'] },
  rateLimit: { max: 120, timeWindow: '1 minute' },
} as const;
const READ = {
  auth: { permission: 'payments:invoice:read', kinds: ['staff', 'service'] },
  rateLimit: { max: 240, timeWindow: '1 minute' },
} as const;
const tags = ['ad-invoices'];

const ULID = '[0-9A-HJKMNP-TV-Z]{26}';
const StatementRef = z.string().regex(new RegExp(`^adi_${ULID}$`), 'a statement id');
const PayeeRef = z.string().regex(new RegExp(`^org_${ULID}$`), 'an organisation id');
const Gstin = z.string().regex(/^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/, 'a GSTIN');

const AdInvoiceDto = z.object({
  id: z.string(),
  statementRef: z.string(),
  payeeRef: z.string(),
  month: z.string(),
  clicks: z.number().int(),
  taxablePaise: Paise,
  gstPaise: Paise,
  totalPaise: Paise,
  /** What the seller's payouts have recovered of it so far. */
  recoveredPaise: Paise,
  status: z.enum(['open', 'recovered']),
  invoiceId: z.string(),
  number: z.string(),
  recoveries: z.array(
    z.object({ holdId: z.string(), amountPaise: Paise, createdAt: z.iso.datetime() }),
  ),
  createdAt: z.iso.datetime(),
});

const out = (
  row: { adInvoice: AdInvoice; number: string },
  recoveries: readonly AdRecovery[],
): z.infer<typeof AdInvoiceDto> => ({
  id: row.adInvoice.id,
  statementRef: row.adInvoice.statementRef,
  payeeRef: row.adInvoice.payeeRef,
  month: row.adInvoice.month,
  clicks: row.adInvoice.clicks,
  taxablePaise: row.adInvoice.taxablePaise.toString(),
  gstPaise: row.adInvoice.gstPaise.toString(),
  totalPaise: row.adInvoice.totalPaise.toString(),
  recoveredPaise: row.adInvoice.recoveredPaise.toString(),
  status: row.adInvoice.status,
  invoiceId: row.adInvoice.invoiceId,
  number: row.number,
  recoveries: recoveries.map((r) => ({
    holdId: r.holdId,
    amountPaise: r.amountPaise.toString(),
    createdAt: r.createdAt.toISOString(),
  })),
  createdAt: row.adInvoice.createdAt.toISOString(),
});

export function registerAdInvoiceRoutes(app: ZodApp, services: PaymentServices): void {
  app.post(
    '/v1/ad-invoices',
    {
      config: ISSUE,
      schema: {
        operationId: 'issueAdInvoice',
        tags,
        body: z.object({
          statementRef: StatementRef,
          payeeRef: PayeeRef,
          month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'a month, YYYY-MM'),
          clicks: z.number().int().min(1).max(100_000_000),
          taxablePaise: PositivePaise,
          gstPaise: Paise,
          description: z.string().trim().min(3).max(200),
          /**
           * The seller's legal name, GSTIN and registered address (R3-18), from Network: printed
           * on its B2B invoice and sent to the IRP when e-invoicing applies. Kept only under the
           * GSTIN Payments has for the seller.
           */
          buyer: z
            .object({
              legalName: z.string().trim().min(1).max(200),
              gstin: Gstin,
              address: z.string().trim().min(3).max(400),
            })
            .optional(),
        }),
        response: {
          200: z.object({ adInvoice: AdInvoiceDto }),
          201: z.object({ adInvoice: AdInvoiceDto }),
        },
      },
    },
    async (request, reply) => {
      const body = request.body;
      const issued = await services.adInvoices.issue(
        {
          ...body,
          taxablePaise: BigInt(body.taxablePaise),
          gstPaise: BigInt(body.gstPaise),
        },
        actor(request),
      );
      const row = { adInvoice: issued.adInvoice, number: issued.invoice.number };
      return reply.code(issued.replayed ? 200 : 201).send({ adInvoice: out(row, []) });
    },
  );

  app.get(
    '/v1/ad-invoices',
    {
      config: READ,
      schema: {
        operationId: 'listAdInvoices',
        tags,
        querystring: z.object({
          payeeRef: PayeeRef.optional(),
          /** Comma-separated statement ids, at most 100. */
          statementRefs: z.string().max(3_100).optional(),
        }),
        response: { 200: z.object({ adInvoices: z.array(AdInvoiceDto) }) },
      },
    },
    async (request) => {
      const { payeeRef } = request.query;
      const refs = request.query.statementRefs?.split(',').filter(Boolean);
      if (refs && (refs.length > 100 || refs.some((r) => !StatementRef.safeParse(r).success))) {
        throw new AppError('VALIDATION_FAILED', 400, 'statementRefs: up to 100 statement ids.');
      }
      if (!payeeRef && !refs?.length) {
        throw new AppError('VALIDATION_FAILED', 400, 'Name a payee or statements.');
      }
      const rows = await services.adInvoices.list({ payeeRef, statementRefs: refs });
      return { adInvoices: rows.map((row) => out(row, row.recoveries)) };
    },
  );
}
