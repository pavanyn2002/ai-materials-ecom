// The public directory's routes (docs/design/public-directory.md §4, TV-04): the search and the
// profile's enquiry (public), the vendor's enquiries (org scoped, D6), and Ops' list and counts by
// source (staff of every city).
import { cityScopeOf, requirePrincipal } from '@platform/authz';
import type { FastifyRequest, ZodApp } from '@platform/http';
import { AppError } from '@platform/kernel';
import { z } from 'zod';
import { DIRECTORY_PAGES_MAX, ENQUIRY_STATUSES } from './directory-rules';
import type { Directory, VendorEnquiry } from './directory';
import { TRADE_CODE } from './vendor-trades';
import type { Actor } from './store';

const tags = ['network'];
const When = z.iso.datetime();
const Id = (prefix: string) => z.string().regex(new RegExp(`^${prefix}_[0-9A-HJKMNP-TV-Z]{26}$`));
const OrgParams = z.object({ orgId: Id('org') });
const READ = {
  auth: { permission: 'org:projects:read', kinds: ['user'], orgScoped: true },
} as const;
const MANAGE = {
  auth: { permission: 'org:projects:manage', kinds: ['user'], orgScoped: true },
  rateLimit: { max: 30, timeWindow: '1 minute' },
} as const;
const STAFF = { auth: { permission: 'projects:read', kinds: ['staff'] } } as const;

const Status = z.enum(ENQUIRY_STATUSES).describe('new, contacted, converted or closed (§3)');
const Phone = z.string().trim().min(10).max(20);
const Pincode = z.string().regex(/^[1-9]\d{5}$/);
const ServiceCode = z.string().regex(/^[a-z][a-z0-9_]{1,39}$/);
/** A day in India, `YYYY-MM-DD`. */
const Day = z.iso.date();

const EnquiryDto = z.object({
  id: z.string(),
  status: Status,
  name: z.string(),
  phone: z.string(),
  email: z.string().nullable(),
  serviceCode: z.string().nullable(),
  pincode: z.string().nullable(),
  message: z.string().nullable(),
  workspaceId: z.string().nullable(),
  createdAt: When,
  updatedAt: When,
});

const enquiryOut = (e: VendorEnquiry): z.infer<typeof EnquiryDto> => ({
  id: e.id,
  status: e.status,
  name: e.name,
  phone: e.phone,
  email: e.email,
  serviceCode: e.serviceCode,
  pincode: e.pincode,
  message: e.message,
  workspaceId: e.workspaceId,
  createdAt: e.createdAt.toISOString(),
  updatedAt: e.updatedAt.toISOString(),
});

const Count = z.number().int();
const BySource = z.object({ directory: Count, vendor_brought: Count, operator: Count });

function actorOf(request: FastifyRequest): Actor {
  const principal = requirePrincipal(request);
  if (principal.kind !== 'user') throw new AppError('FORBIDDEN', 403, 'Signed-in people only.');
  return { type: 'user', id: principal.userId, requestId: request.id };
}

export function registerDirectoryRoutes(app: ZodApp, directory: Directory): void {
  app.get(
    '/v1/public/directory',
    {
      config: { auth: { public: true } },
      schema: {
        operationId: 'searchDirectory',
        tags,
        querystring: z.object({
          trade: z.string().regex(TRADE_CODE).optional(),
          city: z
            .string()
            .regex(/^[a-z]+(-[a-z]+)*$/)
            .max(40)
            .optional(),
          minRating: z.coerce.number().int().min(1).max(5).optional(),
          page: z.coerce.number().int().min(1).max(DIRECTORY_PAGES_MAX).optional(),
        }),
        response: {
          200: z.object({
            pros: z.array(
              z.object({
                slug: z.string(),
                displayName: z.string(),
                about: z.string(),
                trades: z.array(z.string()),
                /** How many pincodes the vendor serves (the pincodes stay private). */
                servicePincodes: z.number().int(),
                verifiedSince: When.nullable(),
                /** Published reviews only (R3); no reviews, no average. */
                rating: z.object({ average: z.number().nullable(), count: z.number().int() }),
                photo: z.object({ thumbUrl: z.string(), mediumUrl: z.string() }).nullable(),
              }),
            ),
            page: z.number().int(),
            pageSize: z.number().int(),
            total: z.number().int(),
          }),
        },
      },
    },
    async (request, reply) => {
      const found = await directory.search(request.query);
      // The photo links are signed for 5 minutes: never cached longer than one.
      reply.header('cache-control', 'public, max-age=60');
      return {
        ...found,
        pros: found.pros.map((p) => ({
          ...p,
          verifiedSince: p.verifiedSince?.toISOString() ?? null,
        })),
      };
    },
  );

  // D4, D5: as the site's lead form (crm.md L6), to the profile's vendor.
  app.post(
    '/v1/public/directory/pros/:slug/enquiries',
    {
      config: { auth: { public: true }, rateLimit: { max: 10, timeWindow: '1 minute' } },
      schema: {
        operationId: 'sendDirectoryEnquiry',
        tags,
        params: z.object({ slug: z.string().max(64) }),
        body: z.object({
          name: z.string().trim().min(2).max(120),
          phone: Phone,
          email: z.email().max(200).optional(),
          serviceCode: ServiceCode.optional(),
          pincode: Pincode.optional(),
          message: z.string().trim().max(2000).optional(),
          /** The visitor agreed to be contacted by this vendor and the platform (DPDP). */
          consent: z.literal(true),
          /** Hidden from people; bots fill it in, and their submission is dropped. */
          website: z.string().max(500).optional(),
        }),
        response: { 202: z.object({ received: z.literal(true) }) },
      },
    },
    async (request, reply) => {
      const { consent: _consent, website, ...input } = request.body;
      if (!website) {
        await directory.enquire(request.params.slug, input, {
          type: 'system',
          requestId: request.id,
        });
      }
      return reply.code(202).send({ received: true as const });
    },
  );

  app.get(
    '/v1/orgs/:orgId/directory/enquiries',
    {
      config: READ,
      schema: {
        operationId: 'myDirectoryEnquiries',
        tags,
        params: OrgParams,
        response: { 200: z.object({ items: z.array(EnquiryDto) }) },
      },
    },
    async (request) => ({
      items: (await directory.forVendor(request.params.orgId)).map(enquiryOut),
    }),
  );

  app.post(
    '/v1/orgs/:orgId/directory/enquiries/:id/status',
    {
      config: MANAGE,
      schema: {
        operationId: 'setDirectoryEnquiryStatus',
        tags,
        params: OrgParams.extend({ id: Id('den') }),
        body: z.object({
          status: z.enum(['contacted', 'closed']).describe('contacted or closed (§3)'),
        }),
        response: { 200: EnquiryDto },
      },
    },
    async (request) =>
      enquiryOut(
        await directory.setStatus(
          request.params.orgId,
          request.params.id,
          request.body.status,
          actorOf(request),
        ),
      ),
  );

  app.get(
    '/admin/directory/enquiries',
    {
      config: STAFF,
      schema: {
        operationId: 'adminDirectoryEnquiries',
        tags,
        response: {
          200: z.object({
            items: z.array(
              z.object({
                id: z.string(),
                vendorOrgId: z.string(),
                vendorName: z.string().nullable(),
                status: Status,
                /** Masked (D4): Ops never see the visitor's number. */
                phoneHint: z.string(),
                serviceCode: z.string().nullable(),
                pincode: z.string().nullable(),
                workspaceId: z.string().nullable(),
                createdAt: When,
                updatedAt: When,
              }),
            ),
          }),
        },
      },
    },
    async (request) => {
      // As Ops' workspace list: for staff working in every city.
      if (cityScopeOf(request.principal) !== null) {
        throw new AppError('CITY_SCOPED', 403, 'This list is for staff working in every city.');
      }
      return {
        items: (await directory.forOps()).map((e) => ({
          ...e,
          createdAt: e.createdAt.toISOString(),
          updatedAt: e.updatedAt.toISOString(),
        })),
      };
    },
  );

  app.get(
    '/admin/directory/sources',
    {
      config: STAFF,
      schema: {
        operationId: 'adminSourceCounts',
        tags,
        querystring: z.object({ from: Day.optional(), to: Day.optional() }),
        response: {
          200: z.object({
            from: Day,
            to: Day,
            /** Directory enquiries, workspaces started for vendors' own clients, Ops' CRM leads. */
            enquiryCounts: BySource,
            projectCounts: BySource,
            /** Workspaces activated: what per-project billing starts from (TV-03). */
            activationCounts: z.object({ directory: Count, vendor_brought: Count }),
          }),
        },
      },
    },
    async (request) => {
      if (cityScopeOf(request.principal) !== null) {
        throw new AppError('CITY_SCOPED', 403, 'These counts are for staff working in every city.');
      }
      return directory.sources(request.query);
    },
  );
}
