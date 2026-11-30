// Service-line licences (docs/design/service-licences.md §4; plan TC-06): the owner sends
// the business's licences in Pro and sees what its services still need; Ops verify or reject each.
import { requirePrincipal } from '@platform/authz';
import type { FastifyRequest, ZodApp } from '@platform/http';
import { AppError } from '@platform/kernel';
import { z } from 'zod';
import { LICENCE_NUMBER_PATTERN, LICENCE_STATUSES, MAX_LICENCE_NOTE } from './licence-rules';
import type { LicenceRow, ServiceLicencesMissing } from './licences';
import type { NetworkService } from './service';

const OWNER_READ = {
  auth: { permission: 'org:network:read', kinds: ['user'], orgScoped: true },
} as const;
const OWNER_MANAGE = {
  auth: { permission: 'org:network:manage', kinds: ['user'], orgScoped: true },
} as const;
const OPS_MANAGE = { auth: { permission: 'network:manage', kinds: ['staff'] } } as const;

const OrgParams = z.object({ orgId: z.string().regex(/^org_[0-9A-HJKMNP-TV-Z]{26}$/) });
const LicenceParams = z.object({ id: z.string().regex(/^nlc_[0-9A-HJKMNP-TV-Z]{26}$/) });
const When = z.iso.datetime();

/** A licence as its business and Ops see it. */
export const LicenceDto = z.object({
  id: z.string(),
  kind: z.string(),
  number: z.string(),
  /** The two-digit GST state code for a kind held per state. */
  stateCode: z.string().nullable(),
  /** The last day it is in force (IST), `YYYY-MM-DD`. */
  validUntil: z.string().nullable(),
  mediaId: z.string().nullable(),
  status: z.enum(LICENCE_STATUSES),
  /** Ops' reason, shown to the business when rejected. */
  reviewNote: z.string().nullable(),
  reviewedAt: When.nullable(),
  updatedAt: When,
});
/** A service the business's trades do, and the kinds it still lacks for it (SL8). */
export const LicencesMissingDto = z.object({
  serviceCode: z.string(),
  serviceName: z.string(),
  kinds: z.array(z.string()),
});
const KindDto = z.object({
  code: z.string(),
  label: z.string(),
  needsExpiry: z.boolean(),
  perState: z.boolean(),
});
const OwnerLicences = z.object({
  kinds: z.array(KindDto),
  /** Off: the requirements are shown, nothing is refused. */
  enforced: z.boolean(),
  licences: z.array(LicenceDto),
  missing: z.array(LicencesMissingDto),
});
const OpsLicenceDto = LicenceDto.extend({ reviewedBy: z.string().nullable() });

export const licenceOut = (row: LicenceRow): z.infer<typeof LicenceDto> => ({
  id: row.id,
  kind: row.kind,
  number: row.number,
  stateCode: row.stateCode,
  validUntil: row.validUntil,
  mediaId: row.mediaId,
  status: row.status,
  reviewNote: row.reviewNote,
  reviewedAt: row.reviewedAt?.toISOString() ?? null,
  updatedAt: row.updatedAt.toISOString(),
});
export const missingOut = (m: ServiceLicencesMissing) => ({
  serviceCode: m.serviceCode,
  serviceName: m.serviceName,
  kinds: m.kinds,
});

const actorOf = (request: FastifyRequest) => {
  const principal = requirePrincipal(request);
  if (principal.kind === 'service') throw new AppError('FORBIDDEN', 403, 'Not for services.');
  return { type: principal.kind, id: principal.userId, requestId: request.id };
};

export function registerLicenceRoutes(app: ZodApp, network: NetworkService): void {
  const tags = ['network'];
  const ownerView = async (orgId: string) => {
    const view = await network.licences(orgId);
    return {
      kinds: view.kinds.map((k) => ({
        code: k.code,
        label: k.label,
        needsExpiry: k.needsExpiry,
        perState: k.perState,
      })),
      enforced: view.enforced,
      licences: view.licences.map(licenceOut),
      missing: view.missing.map(missingOut),
    };
  };

  app.get(
    '/v1/orgs/:orgId/network/licences',
    {
      config: OWNER_READ,
      schema: {
        operationId: 'getNetworkLicences',
        tags,
        params: OrgParams,
        response: { 200: OwnerLicences },
      },
    },
    async (request) => ownerView(request.params.orgId),
  );

  app.put(
    '/v1/orgs/:orgId/network/licences',
    {
      config: OWNER_MANAGE,
      schema: {
        operationId: 'saveNetworkLicence',
        tags,
        params: OrgParams,
        /** One licence, replacing the one of its kind and state; it goes back to Ops (SL6). */
        body: z.object({
          kind: z.string().regex(/^[a-z][a-z0-9_]{1,39}$/, 'a licence kind'),
          number: z.string().trim().regex(LICENCE_NUMBER_PATTERN, 'a licence number'),
          stateCode: z
            .string()
            .regex(/^\d{2}$/, 'a two-digit GST state code')
            .nullable()
            .optional(),
          validUntil: z.iso.date().nullable().optional(),
          mediaId: z
            .string()
            .regex(/^med_[0-9A-HJKMNP-TV-Z]{26}$/)
            .nullable()
            .optional(),
        }),
        response: { 200: OwnerLicences },
      },
    },
    async (request) => {
      const { orgId } = request.params;
      await network.saveLicence(orgId, request.body, actorOf(request));
      return ownerView(orgId);
    },
  );

  app.post(
    '/admin/network/licences/:id/review',
    {
      config: OPS_MANAGE,
      schema: {
        operationId: 'reviewNetworkLicence',
        tags,
        params: LicenceParams,
        /** A rejection says why; the business sees the note (SL6). */
        body: z.object({
          decision: z.enum(['verify', 'reject']),
          note: z.string().trim().min(3).max(MAX_LICENCE_NOTE).optional(),
        }),
        response: { 200: OpsLicenceDto },
      },
    },
    async (request) => {
      const row = await network.reviewLicence(
        request.params.id,
        request.body.decision,
        request.body.note ?? null,
        actorOf(request),
      );
      return { ...licenceOut(row), reviewedBy: row.reviewedBy };
    },
  );
}
