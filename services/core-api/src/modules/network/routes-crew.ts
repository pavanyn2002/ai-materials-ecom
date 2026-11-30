// A vendor's crew roster (docs/design/crew-attendance.md §5, C1): owners and supervisors only
// (`org:crew:manage`); nobody else, the accountant included, reads a crew member's name or phone.
import { requirePrincipal } from '@platform/authz';
import type { FastifyRequest, ZodApp } from '@platform/http';
import { AppError } from '@platform/kernel';
import { z } from 'zod';
import { CREW_PHONE, type CrewMember } from './crew';
import type { NetworkService } from './service';
import { TRADE_CODE } from './vendor-trades';

const CREW = { auth: { permission: 'org:crew:manage', kinds: ['user'], orgScoped: true } } as const;
const tags = ['network'];

const OrgParams = z.object({ orgId: z.string().regex(/^org_[0-9A-HJKMNP-TV-Z]{26}$/) });
const CrewParams = OrgParams.extend({
  crewId: z.string().regex(/^ncr_[0-9A-HJKMNP-TV-Z]{26}$/),
});
const Name = z.string().trim().min(2).max(80);
const Phone = z.string().regex(CREW_PHONE, 'an Indian mobile as +91XXXXXXXXXX');
const Trade = z.string().regex(TRADE_CODE, 'a trade code');

const CrewDto = z.object({
  id: z.string(),
  name: z.string(),
  phone: z.string().nullable(),
  trade: z.string(),
  status: z.enum(['active', 'archived']),
  createdAt: z.iso.datetime(),
  archivedAt: z.iso.datetime().nullable(),
});

const crewOut = (m: CrewMember) => ({
  ...m,
  createdAt: m.createdAt.toISOString(),
  archivedAt: m.archivedAt?.toISOString() ?? null,
});

const actorOf = (request: FastifyRequest) => {
  const principal = requirePrincipal(request);
  if (principal.kind === 'service') throw new AppError('FORBIDDEN', 403, 'Not for services.');
  return { type: principal.kind, id: principal.userId, requestId: request.id };
};

export function registerCrewRoutes(app: ZodApp, network: NetworkService): void {
  app.get(
    '/v1/orgs/:orgId/network/crew',
    {
      config: CREW,
      schema: {
        operationId: 'listVendorCrew',
        tags,
        params: OrgParams,
        querystring: z.object({ status: z.enum(['active', 'archived']).optional() }),
        response: { 200: z.object({ crew: z.array(CrewDto) }) },
      },
    },
    async (request) => ({
      crew: (await network.crew(request.params.orgId, request.query.status)).map(crewOut),
    }),
  );

  app.post(
    '/v1/orgs/:orgId/network/crew',
    {
      config: CREW,
      schema: {
        operationId: 'addVendorCrew',
        tags,
        params: OrgParams,
        body: z.object({ name: Name, phone: Phone.optional(), trade: Trade }),
        response: { 201: CrewDto },
      },
    },
    async (request, reply) => {
      const member = await network.addCrew(request.params.orgId, request.body, actorOf(request));
      return reply.code(201).send(crewOut(member));
    },
  );

  app.patch(
    '/v1/orgs/:orgId/network/crew/:crewId',
    {
      config: CREW,
      schema: {
        operationId: 'changeVendorCrew',
        tags,
        params: CrewParams,
        body: z
          .object({
            name: Name.optional(),
            phone: Phone.nullable().optional(),
            trade: Trade.optional(),
          })
          .refine((b) => Object.keys(b).length > 0, 'Change at least one field.'),
        response: { 200: CrewDto },
      },
    },
    async (request) =>
      crewOut(
        await network.changeCrew(
          request.params.orgId,
          request.params.crewId,
          request.body,
          actorOf(request),
        ),
      ),
  );

  app.post(
    '/v1/orgs/:orgId/network/crew/:crewId/archive',
    {
      config: CREW,
      schema: {
        operationId: 'archiveVendorCrew',
        tags,
        params: CrewParams,
        response: { 200: CrewDto },
      },
    },
    async (request) =>
      crewOut(
        await network.archiveCrew(request.params.orgId, request.params.crewId, actorOf(request)),
      ),
  );
}
