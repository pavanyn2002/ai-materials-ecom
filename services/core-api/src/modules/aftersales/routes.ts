// The warranty wallet's routes (docs/design/warranties.md §4): the customer's own warranties and
// documents on the web; Ops read any customer's and void one registered in error.
import { requirePrincipal } from '@platform/authz';
import { IsoDate, type FastifyRequest, type ZodApp } from '@platform/http';
import { AppError } from '@platform/kernel';
import { z } from 'zod';
import {
  coveredOn,
  DOCUMENTS_CEILING,
  SOURCE_KINDS,
  VOID_REASONS,
  WARRANTY_KINDS,
  WARRANTY_STATUSES,
} from './rules';
import type { Warranty } from './schema';
import type { Actor, Aftersales } from './service';

const USER = { auth: { authenticated: true, kinds: ['user'] } } as const;
const READ = { auth: { permission: 'aftersales:read', kinds: ['staff'] } } as const;
const MANAGE = { auth: { permission: 'aftersales:manage', kinds: ['staff'] } } as const;
const tags = ['aftersales'];

const ULID = '[0-9A-HJKMNP-TV-Z]{26}';
const Id = (prefix: string) => z.string().regex(new RegExp(`^${prefix}_${ULID}$`));
const Params = z.object({ id: Id('wty') });
const When = z.iso.datetime();

const WarrantyDto = z.object({
  id: z.string(),
  kind: z.enum(WARRANTY_KINDS),
  sourceKind: z.enum(SOURCE_KINDS),
  /** The order, project or quick job it came from; its page lists the invoices. */
  sourceId: z.string(),
  lineNo: z.number().int().nullable(),
  productId: z.string().nullable(),
  serviceCode: z.string().nullable(),
  title: z.string(),
  /** The customer's own site it covers: where a revisit or a paid job happens. */
  addressId: z.string(),
  months: z.number().int(),
  terms: z.string(),
  startsOn: IsoDate,
  endsOn: IsoDate,
  status: z.enum(WARRANTY_STATUSES),
  voidReason: z.enum(VOID_REASONS).nullable(),
  /** In force today (IST): active and within its dates. */
  covered: z.boolean(),
  documentCount: z.number().int(),
  /** Sent back with a documents save, so a stale page cannot overwrite a newer list. */
  version: z.number().int(),
  createdAt: When,
});

const File = z.object({
  id: z.string(),
  status: z
    .string()
    .describe(
      'The file’s media state, or missing (deleted) once it is gone; read through a port, so a string',
    ),
  url: z.string().nullable(),
});
const Invoice = z.object({
  id: z.string(),
  number: z.string(),
  kind: z.string(),
  totalPaise: z.string(),
  issuedAt: z.string(),
  document: z.object({ id: z.string(), url: z.string().nullable() }).nullable(),
});
const DetailDto = z.object({
  warranty: WarrantyDto,
  /** Who answers for it: the seller of the goods or the vendor of the work. */
  party: z.object({ orgId: z.string(), name: z.string().nullable() }),
  documents: z.array(File),
  invoices: z.array(Invoice),
  /** A marketplace order's checkout, whose page is the customer's order page; else null. */
  checkoutId: z.string().nullable(),
});
const StaffWarrantyDto = WarrantyDto.extend({
  customerId: z.string(),
  partyOrgId: z.string(),
  voidNote: z.string().nullable(),
  remindedAt: When.nullable(),
  updatedAt: When,
});
const StaffDetailDto = DetailDto.extend({ warranty: StaffWarrantyDto });

const warrantyOut = (w: Warranty, today: string): z.infer<typeof WarrantyDto> => ({
  id: w.id,
  kind: w.kind,
  sourceKind: w.sourceKind,
  sourceId: w.sourceId,
  lineNo: w.lineNo,
  productId: w.productId,
  serviceCode: w.serviceCode,
  title: w.title,
  addressId: w.addressId,
  months: w.months,
  terms: w.terms,
  startsOn: w.startsOn,
  endsOn: w.endsOn,
  status: w.status,
  voidReason: w.voidReason,
  covered: coveredOn(w, today),
  documentCount: w.documentIds.length,
  version: w.version,
  createdAt: w.createdAt.toISOString(),
});

const staffOut = (w: Warranty, today: string): z.infer<typeof StaffWarrantyDto> => ({
  ...warrantyOut(w, today),
  customerId: w.customerId,
  partyOrgId: w.partyOrgId,
  voidNote: w.voidNote,
  remindedAt: w.remindedAt?.toISOString() ?? null,
  updatedAt: w.updatedAt.toISOString(),
});

type Detail = Awaited<ReturnType<Aftersales['get']>>;
const detailOut = (d: Detail, today: string) => ({
  warranty: warrantyOut(d.warranty, today),
  party: { orgId: d.warranty.partyOrgId, name: d.partyName },
  documents: d.documents,
  invoices: d.invoices,
  checkoutId: d.checkoutId,
});

const actorOf = (request: FastifyRequest): Actor => {
  const principal = requirePrincipal(request);
  if (principal.kind === 'service') throw new AppError('FORBIDDEN', 403, 'Not for services.');
  return {
    type: principal.kind === 'staff' ? 'staff' : 'user',
    id: principal.userId,
    requestId: request.id,
  };
};

export function registerAftersalesRoutes(app: ZodApp, aftersales: Aftersales): void {
  const today = () => aftersales.today();
  // The customer's wallet (§4): only their own warranties; anyone else's answers 404.
  app.get(
    '/v1/warranties',
    {
      config: USER,
      schema: {
        operationId: 'myWarranties',
        tags,
        response: { 200: z.object({ warranties: z.array(WarrantyDto) }) },
      },
    },
    async (request) => {
      const day = today();
      return {
        warranties: (await aftersales.list(actorOf(request).id!)).map((w) => warrantyOut(w, day)),
      };
    },
  );

  app.get(
    '/v1/warranties/:id',
    {
      config: USER,
      schema: { operationId: 'myWarranty', tags, params: Params, response: { 200: DetailDto } },
    },
    async (request) =>
      detailOut(await aftersales.get(actorOf(request).id!, request.params.id), today()),
  );

  app.put(
    '/v1/warranties/:id/documents',
    {
      config: USER,
      schema: {
        operationId: 'setWarrantyDocuments',
        tags,
        params: Params,
        body: z.object({
          documentIds: z.array(Id('med')).max(DOCUMENTS_CEILING),
          version: z.number().int().positive().optional(),
        }),
        response: { 200: DetailDto },
      },
    },
    async (request) => {
      const actor = actorOf(request);
      return detailOut(
        await aftersales.setDocuments(actor.id!, request.params.id, request.body, actor),
        today(),
      );
    },
  );

  // Ops (§4): a customer's warranties, one with its documents, and a void with a reason.
  app.get(
    '/admin/warranties',
    {
      config: READ,
      schema: {
        operationId: 'adminWarranties',
        tags,
        querystring: z.object({
          customerId: z
            .string()
            .regex(/^usr_[0-9A-Za-z]{1,40}$/)
            .optional(),
          status: z.enum(WARRANTY_STATUSES).optional(),
        }),
        response: { 200: z.object({ warranties: z.array(StaffWarrantyDto) }) },
      },
    },
    async (request) => {
      const day = today();
      return {
        warranties: (await aftersales.adminList(request.query)).map((w) => staffOut(w, day)),
      };
    },
  );

  app.get(
    '/admin/warranties/:id',
    {
      config: READ,
      schema: {
        operationId: 'adminWarranty',
        tags,
        params: Params,
        response: { 200: StaffDetailDto },
      },
    },
    async (request) => {
      const day = today();
      const d = await aftersales.adminGet(request.params.id);
      return { ...detailOut(d, day), warranty: staffOut(d.warranty, day) };
    },
  );

  app.post(
    '/admin/warranties/:id/void',
    {
      config: MANAGE,
      schema: {
        operationId: 'voidWarranty',
        tags,
        params: Params,
        body: z.object({ reason: z.string().trim().min(3).max(500) }),
        response: { 200: StaffDetailDto },
      },
    },
    async (request) => {
      const day = today();
      const d = await aftersales.void(request.params.id, request.body.reason, actorOf(request));
      return { ...detailOut(d, day), warranty: staffOut(d.warranty, day) };
    },
  );
}
