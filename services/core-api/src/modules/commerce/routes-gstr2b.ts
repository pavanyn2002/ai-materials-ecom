// GSTR-2B reconciliation over HTTP (docs/design/gstr2b-reconciliation.md §4; FG-29). Every route is
// the session's active organisation's (`orgScoped`): owners and accountants read
// (`org:money:read`), as the trade statement; owners import and note follow-ups
// (`org:money:manage`). Another business's period is absent (404). No Ops route: it is the
// business's own tax work. Nothing here changes an invoice or moves money.
import {
  IdempotencyHeaders,
  idempotencyKeyOf,
  type FastifyRequest,
  type ZodApp,
} from '@platform/http';
import { AppError } from '@platform/kernel';
import { z } from 'zod';
import type { SettingsReader } from '../settings';
import { actorOf, Id } from './dto';
import type { Gstr2b } from './gstr2b';
import { WARNING_CODES } from './gstr2b-parse';
import {
  BOOK_SOURCES,
  DIFFERENCES,
  DOC_TYPES,
  FOLLOW_UP_FILTERS,
  FOLLOW_UP_NOTE_MAX,
  FOLLOW_UP_STATUSES,
  ITC_AVAILABILITY,
  ITEM_KEY_MAX,
  OUTCOMES,
  PERIOD,
  SECTIONS,
  taxOf,
  eligibleItcOf,
  type OutcomeTotals,
  type ReconItem,
} from './gstr2b-rules';
import { GSTR2B_WRITES } from './gstr2b-settings';
import type { Gstr2bFollowUp, Gstr2bImport } from './schema-gstr2b';

const READ = { auth: { permission: 'org:money:read', kinds: ['user'], orgScoped: true } } as const;
const MANAGE = {
  auth: { permission: 'org:money:manage', kinds: ['user'], orgScoped: true },
} as const;
const tags = ['gstr2b'];
/** The largest import body: a few files of a large business's month (G-I1). */
export const GSTR2B_BODY_LIMIT = 16 * 1024 * 1024;
const FILE_CHARS_MAX = 15_000_000;

const Digits = z.string().regex(/^-?(0|[1-9][0-9]{0,17})$/, 'paise as digits');
const Period = z.string().regex(PERIOD, 'a tax period as YYYY-MM');
const Gstin = z.string().regex(/^[0-9]{2}[A-Z0-9]{13}$/);
const OrgParams = z.object({ orgId: Id('org') });
const PeriodParams = OrgParams.extend({ period: Period });

const ImportBody = z.object({
  period: Period,
  files: z
    .array(
      z.object({
        name: z.string().trim().min(1).max(100),
        format: z.enum(['json', 'csv']).describe('The file as the portal gives it'),
        content: z.string().min(1).max(FILE_CHARS_MAX),
      }),
    )
    .min(1)
    .max(6),
});
const ResultQuery = z.object({
  outcome: z.enum(OUTCOMES).optional(),
  supplierGstin: Gstin.optional(),
  followUp: z.enum(FOLLOW_UP_FILTERS).optional(),
});
const FollowUpBody = z.object({
  itemKey: z.string().min(1).max(ITEM_KEY_MAX),
  status: z.enum(FOLLOW_UP_STATUSES),
  note: z.string().trim().max(FOLLOW_UP_NOTE_MAX).nullish(),
});

const SectionTotalsDto = z.object({
  count: z.number().int(),
  taxablePaise: Digits,
  igstPaise: Digits,
  cgstPaise: Digits,
  sgstPaise: Digits,
  cessPaise: Digits,
  valuePaise: Digits,
});
const ImportDto = z.object({
  id: z.string(),
  period: z.string(),
  gstin: z.string(),
  format: z.enum(['json', 'csv']),
  parserVersion: z.string().describe('The parser that read the files, e.g. gstr2b-json/1'),
  fileNames: z.array(z.string()),
  generatedOn: z.string().nullable(),
  entriesCount: z.number().int(),
  totals: z.object(
    Object.fromEntries(SECTIONS.map((s) => [s, SectionTotalsDto.optional()])) as Record<
      (typeof SECTIONS)[number],
      z.ZodOptional<typeof SectionTotalsDto>
    >,
  ),
  warnings: z.array(
    z.object({
      code: z.enum(WARNING_CODES),
      section: z.string().nullable(),
      row: z.string().nullable(),
      detail: z.string().nullable(),
    }),
  ),
  warningsCount: z.number().int(),
  importedAt: z.string(),
});
const OutcomeTotalsDto = z.object({
  count: z.number().int(),
  taxablePaise: Digits,
  taxPaise: Digits,
  eligibleItcPaise: Digits,
  atRiskItcPaise: Digits,
});
const FollowUpDto = z.object({
  id: z.string(),
  itemKey: z.string(),
  outcome: z.enum(OUTCOMES).describe('The outcome the item had when the note was made'),
  status: z.enum(FOLLOW_UP_STATUSES),
  note: z.string().nullable(),
  decidedAt: z.string(),
});
const ItemDto = z.object({
  key: z.string(),
  outcome: z.enum(OUTCOMES),
  differences: z.array(z.enum(DIFFERENCES)),
  supplierGstin: z.string(),
  supplierName: z.string().nullable(),
  docType: z.enum(DOC_TYPES),
  twoB: z
    .object({
      entryNo: z.number().int(),
      section: z.enum(SECTIONS),
      number: z.string(),
      date: z.string(),
      originalNumber: z.string().nullable(),
      taxablePaise: Digits,
      taxPaise: Digits,
      itcAvailability: z.enum(ITC_AVAILABILITY).nullable(),
      eligibleItcPaise: Digits,
      reverseCharge: z.boolean(),
      reason: z.string().nullable(),
      valueMismatch: z.boolean(),
    })
    .nullable(),
  books: z
    .object({
      source: z.enum(BOOK_SOURCES),
      id: z.string(),
      number: z.string(),
      date: z.string(),
      taxablePaise: Digits,
      taxPaise: Digits,
      orderId: z.string().nullable(),
      purchaseOrderId: z.string().nullable(),
    })
    .nullable(),
  followUp: FollowUpDto.extend({
    stale: z.boolean().describe('The item’s outcome changed since: look again'),
  }).nullable(),
});
const ResultDto = z.object({
  import: ImportDto,
  tolerance: z.object({
    amountPaise: Digits,
    amountBps: z.number().int(),
    dateDays: z.number().int(),
  }),
  totals: z.object(
    Object.fromEntries(OUTCOMES.map((o) => [o, OutcomeTotalsDto])) as Record<
      (typeof OUTCOMES)[number],
      typeof OutcomeTotalsDto
    >,
  ),
  items: z.array(ItemDto),
  allCount: z.number().int(),
  unregistered: z.number().int(),
  otherRegistration: z.number().int(),
  may: z.object({ manage: z.boolean() }),
});

const importOut = (row: Gstr2bImport): z.infer<typeof ImportDto> => ({
  id: row.id,
  period: row.period,
  gstin: row.gstin,
  format: row.format,
  parserVersion: row.parserVersion,
  fileNames: row.fileNames,
  generatedOn: row.generatedOn,
  entriesCount: row.entriesCount,
  totals: row.totals,
  warnings: row.warnings,
  warningsCount: row.warningsCount,
  importedAt: row.importedAt.toISOString(),
});
const totalsOut = (t: OutcomeTotals) => ({
  count: t.count,
  taxablePaise: String(t.taxablePaise),
  taxPaise: String(t.taxPaise),
  eligibleItcPaise: String(t.eligibleItcPaise),
  atRiskItcPaise: String(t.atRiskItcPaise),
});
const followUpOut = (f: Gstr2bFollowUp) => ({
  id: f.id,
  itemKey: f.itemKey,
  outcome: f.outcome,
  status: f.status,
  note: f.note,
  decidedAt: f.decidedAt.toISOString(),
});
function itemOut(item: ReconItem, followUp: Gstr2bFollowUp | null, stale: boolean) {
  const e = item.entry;
  const b = item.book;
  return {
    key: item.key,
    outcome: item.outcome,
    differences: item.differences,
    supplierGstin: item.supplierGstin,
    supplierName: item.supplierName,
    docType: item.docType,
    twoB: e
      ? {
          entryNo: e.entryNo,
          section: e.section,
          number: e.number,
          date: e.docDate,
          originalNumber: e.originalNumber,
          taxablePaise: String(e.taxablePaise),
          taxPaise: String(taxOf(e)),
          itcAvailability: e.itcAvailability,
          eligibleItcPaise: String(eligibleItcOf(e)),
          reverseCharge: e.reverseCharge,
          reason: e.itcReason,
          valueMismatch: e.valueMismatch,
        }
      : null,
    books: b
      ? {
          source: b.source,
          id: b.id,
          number: b.number,
          date: b.docDate,
          taxablePaise: String(b.taxablePaise),
          taxPaise: String(b.taxPaise),
          orderId: b.orderId,
          purchaseOrderId: b.purchaseOrderId,
        }
      : null,
    followUp: followUp ? { ...followUpOut(followUp), stale } : null,
  };
}

export function registerGstr2bRoutes(
  app: ZodApp,
  deps: { gstr2b: Gstr2b; settings: SettingsReader },
): void {
  const { gstr2b, settings } = deps;
  const rateLimit = {
    max: () => settings.at(GSTR2B_WRITES),
    timeWindow: '1 hour',
    keyGenerator: (request: FastifyRequest) => {
      const principal = request.principal as { userId?: string } | null;
      return principal?.userId ? `gstr2b:${principal.userId}` : request.ip;
    },
  };
  const mayManage = (request: FastifyRequest) =>
    ((request.principal as { permissions?: readonly string[] } | null)?.permissions ?? []).includes(
      'org:money:manage',
    );
  const keyOf = (request: FastifyRequest) => {
    const key = idempotencyKeyOf(request);
    if (!key) {
      throw new AppError(
        'IDEMPOTENCY_KEY_REQUIRED',
        422,
        'Send an Idempotency-Key header: a retry must not record this twice.',
      );
    }
    return key;
  };

  app.get(
    '/v1/orgs/:orgId/gstr2b',
    {
      config: READ,
      schema: {
        operationId: 'gstr2bImports',
        tags,
        params: OrgParams,
        response: {
          200: z.object({ imports: z.array(ImportDto), may: z.object({ manage: z.boolean() }) }),
        },
      },
    },
    async (request) => ({
      imports: (await gstr2b.list(request.params.orgId)).map(importOut),
      may: { manage: mayManage(request) },
    }),
  );

  app.post(
    '/v1/orgs/:orgId/gstr2b/imports',
    {
      config: { ...MANAGE, rateLimit },
      bodyLimit: GSTR2B_BODY_LIMIT,
      schema: {
        operationId: 'importGstr2b',
        tags,
        params: OrgParams,
        headers: IdempotencyHeaders,
        /**
         * 422 `GSTR2B_INVALID` (details.reason: `NOT_JSON`, `NOT_CSV`, `NO_SECTIONS`,
         * `NO_ENTRIES`, `MIXED_FORMATS`, `GSTIN_MISMATCH`, `PERIOD_MISMATCH`, `PERIOD_INVALID`,
         * `TOO_MANY_ENTRIES`), `GSTIN_UNKNOWN`; 409 `GSTR2B_OFF`, `IDEMPOTENCY_MISMATCH`.
         */
        body: ImportBody,
        response: {
          200: z.object({
            import: ImportDto,
            replayed: z.boolean(),
            notified: z.boolean().nullable(),
          }),
          201: z.object({
            import: ImportDto,
            replayed: z.boolean(),
            notified: z.boolean().nullable(),
          }),
        },
      },
    },
    async (request, reply) => {
      const done = await gstr2b.importFiles(
        request.params.orgId,
        request.body,
        keyOf(request),
        actorOf(request),
      );
      return reply
        .code(done.replayed ? 200 : 201)
        .send({ import: importOut(done.import), replayed: done.replayed, notified: done.notified });
    },
  );

  app.get(
    '/v1/orgs/:orgId/gstr2b/:period',
    {
      config: READ,
      schema: {
        operationId: 'gstr2bResult',
        tags,
        params: PeriodParams,
        querystring: ResultQuery,
        /** 404 with no import for the period; 503 `PAYMENTS_UNAVAILABLE`. */
        response: { 200: ResultDto },
      },
    },
    async (request) => {
      const r = await gstr2b.result(request.params.orgId, request.params.period, request.query);
      return {
        import: importOut(r.import),
        tolerance: {
          amountPaise: String(r.tolerance.amountPaise),
          amountBps: r.tolerance.amountBps,
          dateDays: r.tolerance.dateDays,
        },
        totals: Object.fromEntries(
          Object.entries(r.totals).map(([o, t]) => [o, totalsOut(t)]),
        ) as z.infer<typeof ResultDto>['totals'],
        items: r.items.map((i) => itemOut(i.item, i.followUp, i.stale)),
        allCount: r.allCount,
        unregistered: r.unregistered,
        otherRegistration: r.otherRegistration,
        may: { manage: mayManage(request) },
      };
    },
  );

  app.get(
    '/v1/orgs/:orgId/gstr2b/:period/export',
    {
      config: READ,
      schema: {
        operationId: 'exportGstr2bResult',
        tags,
        params: PeriodParams,
        querystring: ResultQuery,
        response: { 200: z.object({ filename: z.string(), csv: z.string() }) },
      },
    },
    async (request) => gstr2b.export(request.params.orgId, request.params.period, request.query),
  );

  app.post(
    '/v1/orgs/:orgId/gstr2b/:period/follow-ups',
    {
      config: { ...MANAGE, rateLimit },
      schema: {
        operationId: 'followUpGstr2bItem',
        tags,
        params: PeriodParams,
        headers: IdempotencyHeaders,
        /** 404 for an item not in the period's result; 409 `IDEMPOTENCY_MISMATCH`. */
        body: FollowUpBody,
        response: { 201: FollowUpDto },
      },
    },
    async (request, reply) => {
      const row = await gstr2b.followUp(
        request.params.orgId,
        request.params.period,
        request.body,
        keyOf(request),
        actorOf(request),
      );
      return reply.code(201).send(followUpOut(row));
    },
  );
}
