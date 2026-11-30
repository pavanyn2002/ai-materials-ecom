// Organisations, members, invitations and addresses (identity.md §5).
import { requirePrincipal, type RouteAuth } from '@platform/authz';
import type { FastifyRequest, ZodApp } from '@platform/http';
import { AppError } from '@platform/kernel';
import { z } from 'zod';
import { AddressInput, AddressPatch, type AddressService, type Owner } from './addresses';
import type { addresses } from './db/schema';
import { PARTNER_ORG_KINDS, SELF_SERVE_ORG_KINDS, type OrgService } from './orgs/service';
import { ORG_ROLES, type OrgRole } from './roles';

/**
 * R2-70 (PRO-1): each invitation sends an SMS or email with the inviting business's name, so a
 * person sends at most 30 an hour, however many organisations they open: enough to fill a whole
 * team (TEAM_DEFAULTS.maxMembers, 25) in one sitting, with a few resends.
 */
const INVITES = {
  max: 30,
  timeWindow: '1 hour',
  keyGenerator: (request: FastifyRequest) => {
    const principal = request.principal as { userId?: string } | null;
    return principal?.userId ? `invite:${principal.userId}` : request.ip;
  },
};

const ROLE = z.enum(Object.keys(ORG_ROLES) as [OrgRole, ...OrgRole[]]);
const Id = z.string().max(64);

const Org = z.object({
  id: z.string(),
  kind: z.string(),
  displayName: z.string(),
  legalName: z.string().nullable(),
  status: z.string(),
  createdAt: z.iso.datetime(),
});

const Address = z.object({
  id: z.string(),
  label: z.string(),
  line1: z.string(),
  line2: z.string().nullable(),
  landmark: z.string().nullable(),
  city: z.string(),
  stateCode: z.string(),
  pincode: z.string(),
  latitude: z.string().nullable(),
  longitude: z.string().nullable(),
  contactName: z.string().nullable(),
  contactPhone: z.string().nullable(),
  floorNote: z.string().nullable(),
  isDefault: z.boolean(),
});

const orgOut = (org: { createdAt: Date } & Omit<z.infer<typeof Org>, 'createdAt'>) => ({
  id: org.id,
  kind: org.kind,
  displayName: org.displayName,
  legalName: org.legalName,
  status: org.status,
  createdAt: org.createdAt.toISOString(),
});

const addressOut = (row: typeof addresses.$inferSelect): z.infer<typeof Address> => ({
  id: row.id,
  label: row.label,
  line1: row.line1,
  line2: row.line2,
  landmark: row.landmark,
  city: row.city,
  stateCode: row.stateCode,
  pincode: row.pincode,
  latitude: row.latitude,
  longitude: row.longitude,
  contactName: row.contactName,
  contactPhone: row.contactPhone,
  floorNote: row.floorNote,
  isDefault: row.isDefault,
});

function user(request: FastifyRequest) {
  const principal = requirePrincipal(request);
  if (principal.kind !== 'user') throw new AppError('FORBIDDEN', 403, 'Only for signed-in users.');
  return principal;
}

const actor = (request: FastifyRequest) => ({
  userId: user(request).userId,
  requestId: request.id,
});

export function registerOrgRoutes(
  app: ZodApp,
  deps: { orgs: OrgService; addresses: AddressService },
) {
  const { orgs } = deps;
  const ME = { auth: { authenticated: true, kinds: ['user'] } } as const;

  app.post(
    '/v1/orgs',
    {
      config: ME,
      schema: {
        operationId: 'createOrg',
        tags: ['orgs'],
        body: z.object({
          kind: z.enum(SELF_SERVE_ORG_KINDS),
          displayName: z.string().trim().min(2).max(120),
          legalName: z.string().trim().min(2).max(200).optional(),
        }),
        response: { 201: Org.extend({ role: z.literal('owner') }) },
      },
    },
    async (request, reply) => {
      const principal = user(request);
      const org = await orgs.create(request.body, {
        userId: principal.userId,
        sessionId: principal.sessionId,
        hasActiveOrg: principal.activeOrg !== undefined,
        requestId: request.id,
      });
      return reply.code(201).send({ ...orgOut(org), role: 'owner' as const });
    },
  );

  const OrgParams = z.object({ orgId: Id });

  // platform-mode.md §5: staff open a partner's business and invite its owner (a company
  // deployment takes no vendor or seller signup; a marketplace may use it too).
  app.post(
    '/admin/orgs',
    {
      config: { auth: { permission: 'orgs:manage', kinds: ['staff'] }, rateLimit: INVITES },
      schema: {
        operationId: 'openPartnerOrg',
        tags: ['admin'],
        body: z.object({
          kind: z.enum(PARTNER_ORG_KINDS),
          displayName: z.string().trim().min(2).max(120),
          legalName: z.string().trim().min(2).max(200).optional(),
          owner: z.object({ kind: z.enum(['phone', 'email']), value: z.string().min(3).max(320) }),
        }),
        response: {
          201: z.object({
            org: Org,
            invitation: z.object({ id: z.string(), expiresAt: z.iso.datetime() }),
          }),
        },
      },
    },
    async (request, reply) => {
      const principal = requirePrincipal(request);
      if (principal.kind !== 'staff') throw new AppError('FORBIDDEN', 403, 'Staff only.');
      const opened = await orgs.openForOwner(request.body, {
        userId: principal.userId,
        requestId: request.id,
      });
      return reply.code(201).send({
        org: orgOut(opened.org),
        invitation: {
          id: opened.invitation.id,
          expiresAt: opened.invitation.expiresAt.toISOString(),
        },
      });
    },
  );

  app.get(
    '/v1/orgs/:orgId',
    {
      config: { auth: { permission: 'org:read', orgScoped: true } },
      schema: { operationId: 'getOrg', tags: ['orgs'], params: OrgParams, response: { 200: Org } },
    },
    async (request) => orgOut(await orgs.get(request.params.orgId)),
  );

  app.patch(
    '/v1/orgs/:orgId',
    {
      config: { auth: { permission: 'org:manage', orgScoped: true } },
      schema: {
        operationId: 'updateOrg',
        tags: ['orgs'],
        params: OrgParams,
        body: z.object({
          displayName: z.string().trim().min(2).max(120).optional(),
          legalName: z.string().trim().min(2).max(200).nullable().optional(),
        }),
        response: { 200: Org },
      },
    },
    async (request) =>
      orgOut(await orgs.update(request.params.orgId, request.body, actor(request))),
  );

  app.get(
    '/v1/orgs/:orgId/members',
    {
      config: { auth: { permission: 'org:read', orgScoped: true } },
      schema: {
        operationId: 'listMembers',
        tags: ['orgs'],
        params: OrgParams,
        response: {
          200: z.object({
            members: z.array(
              z.object({
                membershipId: z.string(),
                userId: z.string().nullable(),
                displayName: z.string().nullable(),
                role: z.string(),
                status: z.string(),
                /** A pending invitation's masked phone or email (pro-team.md §2). */
                contact: z.string().nullable(),
                /** When a pending invitation lapses. */
                expiresAt: z.iso.datetime().nullable(),
              }),
            ),
          }),
        },
      },
    },
    async (request) => ({
      members: (await orgs.listMembers(request.params.orgId)).map((m) => ({
        ...m,
        contact: m.status === 'invited' ? m.contact : null,
        expiresAt: m.status === 'invited' ? (m.expiresAt?.toISOString() ?? null) : null,
      })),
    }),
  );

  app.post(
    '/v1/orgs/:orgId/members/invite',
    {
      config: { auth: { permission: 'org:members:invite', orgScoped: true }, rateLimit: INVITES },
      schema: {
        operationId: 'inviteMember',
        tags: ['orgs'],
        params: OrgParams,
        body: z.object({
          kind: z.enum(['phone', 'email']),
          value: z.string().min(3).max(320),
          role: ROLE,
        }),
        response: { 201: z.object({ id: z.string(), expiresAt: z.iso.datetime() }) },
      },
    },
    async (request, reply) => {
      const invite = await orgs.invite(request.params.orgId, request.body, actor(request));
      return reply.code(201).send({ id: invite.id, expiresAt: invite.expiresAt.toISOString() });
    },
  );

  const MemberParams = z.object({ orgId: Id, userId: Id });

  app.patch(
    '/v1/orgs/:orgId/members/:userId',
    {
      config: { auth: { permission: 'org:manage', orgScoped: true } },
      schema: {
        operationId: 'changeMemberRole',
        tags: ['orgs'],
        params: MemberParams,
        body: z.object({ role: ROLE }),
        response: { 200: z.object({ userId: z.string(), role: z.string() }) },
      },
    },
    async (request) => {
      const { orgId, userId } = request.params;
      const updated = await orgs.changeRole(orgId, userId, request.body.role, actor(request));
      return { userId, role: updated.role };
    },
  );

  app.delete(
    '/v1/orgs/:orgId/members/:userId',
    {
      config: { auth: { permission: 'org:members:remove', orgScoped: true } },
      schema: {
        operationId: 'removeMember',
        tags: ['orgs'],
        params: MemberParams,
        response: { 204: z.null() },
      },
    },
    async (request, reply) => {
      await orgs.removeMember(request.params.orgId, request.params.userId, actor(request));
      return reply.code(204).send(null);
    },
  );

  app.delete(
    '/v1/orgs/:orgId/members/invitations/:membershipId',
    {
      config: { auth: { permission: 'org:members:remove', orgScoped: true } },
      schema: {
        operationId: 'cancelInvitation',
        tags: ['orgs'],
        params: z.object({ orgId: Id, membershipId: Id }),
        response: { 204: z.null() },
      },
    },
    async (request, reply) => {
      const { orgId, membershipId } = request.params;
      await orgs.cancelInvitation(orgId, membershipId, actor(request));
      return reply.code(204).send(null);
    },
  );

  app.get(
    '/v1/me/invitations',
    {
      config: ME,
      schema: {
        operationId: 'listMyInvitations',
        tags: ['me'],
        response: {
          200: z.object({
            invitations: z.array(
              z.object({
                id: z.string(),
                orgId: z.string(),
                orgName: z.string(),
                orgKind: z
                  .enum([...SELF_SERVE_ORG_KINDS, 'platform'])
                  .describe('The inviting organisation’s kind, so each app lists its own'),
                role: z.string(),
                expiresAt: z.iso.datetime(),
              }),
            ),
          }),
        },
      },
    },
    async (request) => ({
      invitations: (await orgs.listMyInvitations(user(request).userId)).map((row) => ({
        ...row,
        expiresAt: (row.expiresAt as Date).toISOString(),
      })),
    }),
  );

  const InvitationParams = z.object({ membershipId: Id });

  app.post(
    '/v1/me/invitations/:membershipId/accept',
    {
      config: ME,
      schema: {
        operationId: 'acceptInvitation',
        tags: ['me'],
        params: InvitationParams,
        response: { 200: z.object({ orgId: z.string(), role: z.string() }) },
      },
    },
    async (request) =>
      orgs.respond(user(request).userId, request.params.membershipId, true, request.id),
  );

  app.post(
    '/v1/me/invitations/:membershipId/decline',
    {
      config: ME,
      schema: {
        operationId: 'declineInvitation',
        tags: ['me'],
        params: InvitationParams,
        response: { 204: z.null() },
      },
    },
    async (request, reply) => {
      await orgs.respond(user(request).userId, request.params.membershipId, false, request.id);
      return reply.code(204).send(null);
    },
  );

  registerAddressRoutes(app, deps.addresses);
}

function registerAddressRoutes(app: ZodApp, addresses: AddressService) {
  const AddressList = z.object({ addresses: z.array(Address) });

  // Projects' sites (projects.md §6): only the owner's own addresses come back, so a caller can
  // never read an address by guessing its id.
  app.post(
    '/internal/addresses/resolve',
    {
      config: { auth: { permission: 'addresses:read', kinds: ['service'] } },
      schema: {
        operationId: 'resolveAddresses',
        tags: ['internal'],
        body: z.object({
          owner: z.object({ kind: z.enum(['user', 'org']), id: Id }),
          ids: z.array(Id).min(1).max(20),
        }),
        response: { 200: AddressList },
      },
    },
    async (request) => ({
      addresses: (await addresses.resolve(request.body.owner, request.body.ids)).map(addressOut),
    }),
  );
  const scopes: {
    base: string;
    tag: string;
    prefix: string;
    params: z.ZodObject;
    read: { auth: RouteAuth };
    manage: { auth: RouteAuth };
    owner: (request: FastifyRequest) => Owner;
  }[] = [
    {
      base: '/v1/me/addresses',
      tag: 'me',
      prefix: 'My',
      params: z.object({}),
      read: { auth: { authenticated: true, kinds: ['user'] } } as const,
      manage: { auth: { authenticated: true, kinds: ['user'] } } as const,
      owner: (request: FastifyRequest): Owner => ({ kind: 'user', id: user(request).userId }),
    },
    {
      base: '/v1/orgs/:orgId/addresses',
      tag: 'orgs',
      prefix: 'Org',
      params: z.object({ orgId: Id }),
      read: { auth: { permission: 'org:addresses:read', orgScoped: true } } as const,
      manage: { auth: { permission: 'org:addresses:manage', orgScoped: true } } as const,
      owner: (request: FastifyRequest): Owner => ({
        kind: 'org',
        id: (request.params as { orgId: string }).orgId,
      }),
    },
  ];

  for (const scope of scopes) {
    const ItemParams = scope.params.extend({ addressId: Id });

    app.get(
      scope.base,
      {
        config: scope.read,
        schema: {
          operationId: `list${scope.prefix}Addresses`,
          tags: [scope.tag],
          params: scope.params,
          response: { 200: AddressList },
        },
      },
      async (request) => ({
        addresses: (await addresses.list(scope.owner(request))).map(addressOut),
      }),
    );

    app.post(
      scope.base,
      {
        config: scope.manage,
        schema: {
          operationId: `create${scope.prefix}Address`,
          tags: [scope.tag],
          params: scope.params,
          body: AddressInput,
          response: { 201: Address },
        },
      },
      async (request, reply) => {
        const row = await addresses.create(scope.owner(request), request.body, actor(request));
        return reply.code(201).send(addressOut(row));
      },
    );

    app.patch(
      `${scope.base}/:addressId`,
      {
        config: scope.manage,
        schema: {
          operationId: `update${scope.prefix}Address`,
          tags: [scope.tag],
          params: ItemParams,
          body: AddressPatch,
          response: { 200: Address },
        },
      },
      async (request) => {
        const { addressId } = request.params as { addressId: string };
        return addressOut(
          await addresses.update(scope.owner(request), addressId, request.body, actor(request)),
        );
      },
    );

    app.delete(
      `${scope.base}/:addressId`,
      {
        config: scope.manage,
        schema: {
          operationId: `archive${scope.prefix}Address`,
          tags: [scope.tag],
          params: ItemParams,
          response: { 204: z.null() },
        },
      },
      async (request, reply) => {
        const { addressId } = request.params as { addressId: string };
        await addresses.archive(scope.owner(request), addressId, actor(request));
        return reply.code(204).send(null);
      },
    );
  }
}
