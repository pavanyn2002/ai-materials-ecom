// Supplier invites' routes (docs/design/supplier-invites.md §3): the seller's link, phone invites
// and invitees; a signed-in user's claim of a code. A seller reads only its own (V4).
import { requirePrincipal } from '@platform/authz';
import type { FastifyRequest, ZodApp } from '@platform/http';
import { AppError } from '@platform/kernel';
import { PARTY } from '../network';
import { z } from 'zod';
import { MAX_PHONES, type InviteActor, type SupplierInvites } from './supplier-invites';

const USER = { auth: { authenticated: true, kinds: ['user'] } } as const;
const SELLER_READ = { auth: { permission: 'org:orders:read', orgScoped: true } } as const;
const SELLER_MANAGE = { auth: { permission: 'org:orders:manage', orgScoped: true } } as const;
const tags = ['growth'];

const OrgParams = z.object({ orgId: z.string().regex(/^org_[0-9A-HJKMNP-TV-Z]{26}$/) });
const When = z.iso.datetime();

const PhoneInviteDto = z.object({
  id: z.string(),
  code: z.string(),
  /** The number's last four digits: the full number is not kept (V4). */
  phoneLast4: z.string(),
  label: z.string().nullable(),
  used: z.boolean(),
  createdAt: When,
});

const AttributionDto = z.object({
  sellerOrgId: z.string(),
  sellerName: z.string().nullable(),
  tradeOrgId: z.string().nullable(),
  createdAt: When,
});

function person(request: FastifyRequest) {
  const principal = requirePrincipal(request);
  if (principal.kind !== 'user') throw new AppError('FORBIDDEN', 403, 'People only.');
  return {
    userId: principal.userId,
    memberOf: principal.memberships.map((m) => m.orgId),
    /** The trade business they own, whose application a claim links at once (V5). */
    tradeOrgId:
      principal.memberships.find((m) => m.kind === 'trade_buyer' && m.role === 'owner')?.orgId ??
      null,
    actor: { userId: principal.userId, requestId: request.id } satisfies InviteActor,
  };
}

export function registerSupplierInviteRoutes(app: ZodApp, invites: SupplierInvites): void {
  app.get(
    '/v1/orgs/:orgId/supplier-invites',
    {
      config: SELLER_READ,
      schema: {
        operationId: 'sellerSupplierInvites',
        tags,
        params: OrgParams,
        response: {
          200: z.object({
            /** The seller's own link code, to share anywhere. */
            linkCode: z.string(),
            phones: z.array(PhoneInviteDto),
            invitees: z.array(
              z.object({
                id: z.string(),
                via: z.enum(['link', 'phone']),
                joinedAt: When,
                /** Their business and its standing, once they applied (V4). */
                business: z.object({ name: z.string(), status: z.enum(PARTY.states) }).nullable(),
                /** The seller's own paid orders from them. */
                orders: z.number().int(),
                goodsPaise: z.string(),
              }),
            ),
          }),
        },
      },
    },
    async (request) => {
      const view = await invites.overview(request.params.orgId, person(request).actor);
      return {
        linkCode: view.link.code,
        phones: view.phones.map(({ invite, used }) => ({
          id: invite.id,
          code: invite.code,
          phoneLast4: invite.phoneLast4!,
          label: invite.label,
          used,
          createdAt: invite.createdAt.toISOString(),
        })),
        invitees: view.invitees.map((i) => ({
          ...i,
          joinedAt: i.joinedAt.toISOString(),
          goodsPaise: String(i.goodsPaise),
        })),
      };
    },
  );

  app.post(
    '/v1/orgs/:orgId/supplier-invites/phones',
    {
      config: SELLER_MANAGE,
      schema: {
        operationId: 'inviteSupplierPhones',
        tags,
        params: OrgParams,
        body: z.object({
          phones: z
            .array(
              z.object({
                phone: z.string().trim().min(8).max(20),
                label: z.string().trim().max(60).optional(),
              }),
            )
            .min(1)
            .max(MAX_PHONES),
        }),
        response: {
          200: z.object({
            /** Each number's own invite: the seller sends its link from its own phone (Q1). */
            invites: z.array(PhoneInviteDto.omit({ used: true }).extend({ phone: z.string() })),
          }),
        },
      },
    },
    async (request) => {
      const made = await invites.invitePhones(
        request.params.orgId,
        request.body.phones,
        person(request).actor,
      );
      return {
        invites: made.map(({ invite, phone }) => ({
          id: invite.id,
          code: invite.code,
          phoneLast4: invite.phoneLast4!,
          label: invite.label,
          createdAt: invite.createdAt.toISOString(),
          // Answered once to the seller who typed it, to write its message; never stored.
          phone,
        })),
      };
    },
  );

  app.get(
    '/v1/me/supplier-invite',
    {
      config: USER,
      schema: {
        operationId: 'mySupplierInvite',
        tags,
        response: { 200: z.object({ attribution: AttributionDto.nullable() }) },
      },
    },
    async (request) => {
      const mine = await invites.mine(person(request).userId);
      return {
        attribution: mine && {
          sellerOrgId: mine.sellerOrgId,
          sellerName: mine.sellerName,
          tradeOrgId: mine.tradeOrgId,
          createdAt: mine.createdAt.toISOString(),
        },
      };
    },
  );

  app.post(
    '/v1/me/supplier-invite',
    {
      config: USER,
      schema: {
        operationId: 'claimSupplierInvite',
        tags,
        body: z.object({ code: z.string().trim().min(4).max(16) }),
        response: { 200: z.object({ attribution: AttributionDto }) },
      },
    },
    async (request) => {
      const me = person(request);
      await invites.claim(me.userId, me.memberOf, request.body.code, me.actor, me.tradeOrgId);
      const mine = (await invites.mine(me.userId))!;
      return {
        attribution: {
          sellerOrgId: mine.sellerOrgId,
          sellerName: mine.sellerName,
          tradeOrgId: mine.tradeOrgId,
          createdAt: mine.createdAt.toISOString(),
        },
      };
    },
  );
}
