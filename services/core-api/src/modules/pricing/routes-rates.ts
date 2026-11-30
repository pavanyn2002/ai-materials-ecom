// Rate library routes (docs/design/templates.md §4): platform cards for Ops; an organisation's
// cards and its members' personal cards for the organisation.
import { requirePrincipal, type RouteAuth } from '@platform/authz';
import type { FastifyRequest, ZodApp } from '@platform/http';
import { AppError } from '@platform/kernel';
import { z } from 'zod';
import { memberOwner, type Rate, type RateCard, type RateLibrary, type RateOwner } from './rates';

const Id = (prefix: string) => z.string().regex(new RegExp(`^${prefix}_[0-9A-HJKMNP-TV-Z]{26}$`));
const When = z.iso.datetime();
const City = z.string().trim().min(2).max(80);

const RateDto = z.object({
  id: z.string(),
  workItemId: z.string(),
  ratePaise: z.string(),
  effectiveFrom: When,
});
const CardDto = z.object({
  id: z.string(),
  ownerKind: z.enum(['platform', 'org', 'member']),
  name: z.string(),
  city: z.string().nullable(),
  status: z.enum(['active', 'archived']),
  /** Rates in force now. */
  rates: z.array(RateDto),
});

const rateOut = (r: Rate): z.infer<typeof RateDto> => ({
  id: r.id,
  workItemId: r.workItemId,
  ratePaise: String(r.ratePaise),
  effectiveFrom: r.effectiveFrom.toISOString(),
});
const cardOut = (card: RateCard, rates: Rate[]): z.infer<typeof CardDto> => ({
  id: card.id,
  ownerKind: card.ownerKind,
  name: card.name,
  city: card.city,
  status: card.status,
  rates: rates.map(rateOut),
});

interface Scope {
  base: string;
  prefix: string;
  tag: string;
  params: z.ZodObject;
  read: RouteAuth;
  manage: RouteAuth;
  /** Owners whose cards the caller sees, and resolves through, in priority order. */
  owners: (request: FastifyRequest) => RateOwner[];
  /** The owner a new card gets. */
  ownerFor: (request: FastifyRequest, personal: boolean) => RateOwner;
}

const userOf = (request: FastifyRequest) => {
  const principal = requirePrincipal(request);
  if (principal.kind === 'service') throw new AppError('FORBIDDEN', 403, 'Not for services.');
  return { userId: principal.userId, requestId: request.id };
};
const orgOf = (request: FastifyRequest) => (request.params as { orgId: string }).orgId;
const PLATFORM: RateOwner = { kind: 'platform', id: '' };

const SCOPES: Scope[] = [
  {
    base: '/admin/pricing/rate-cards',
    prefix: 'Platform',
    tag: 'pricing',
    params: z.object({}),
    read: { permission: 'pricing:read', kinds: ['staff'] },
    manage: { permission: 'pricing:manage', kinds: ['staff'] },
    owners: () => [PLATFORM],
    ownerFor: () => PLATFORM,
  },
  {
    base: '/v1/orgs/:orgId/rate-cards',
    prefix: 'Org',
    tag: 'pricing',
    params: z.object({ orgId: Id('org') }),
    read: { permission: 'org:templates:read', orgScoped: true },
    manage: { permission: 'org:templates:manage', orgScoped: true },
    // A member's own cards apply in this organisation only, ahead of the organisation's.
    owners: (request) => [
      memberOwner(orgOf(request), userOf(request).userId),
      { kind: 'org', id: orgOf(request) },
      PLATFORM,
    ],
    ownerFor: (request, personal) =>
      personal
        ? memberOwner(orgOf(request), userOf(request).userId)
        : { kind: 'org', id: orgOf(request) },
  },
];

export function registerRateRoutes(app: ZodApp, rates: RateLibrary): void {
  for (const scope of SCOPES) {
    const op = (name: string) => name.replace('$', scope.prefix);
    const Item = scope.params.extend({ cardId: Id('rcd') });
    const cardId = (request: FastifyRequest) => (request.params as { cardId: string }).cardId;
    /** The card's owner, among those the caller may change: never the platform's from an org. */
    const ownerOfCard = async (request: FastifyRequest) => {
      const owners = scope
        .owners(request)
        .filter((o) => scope.prefix === 'Platform' || o.kind !== 'platform');
      for (const owner of owners) {
        if (await rates.find(owner, cardId(request))) return owner;
      }
      throw new AppError('NOT_FOUND', 404, 'No such rate card.');
    };

    app.get(
      scope.base,
      {
        config: { auth: scope.read },
        schema: {
          operationId: op('list$RateCards'),
          tags: [scope.tag],
          params: scope.params,
          response: { 200: z.object({ cards: z.array(CardDto) }) },
        },
      },
      async (request) => ({
        cards: (await rates.cards(scope.owners(request))).map((c) => cardOut(c.card, c.rates)),
      }),
    );

    app.post(
      scope.base,
      {
        config: { auth: scope.manage },
        schema: {
          operationId: op('create$RateCard'),
          tags: [scope.tag],
          params: scope.params,
          body: z.object({
            name: z.string().trim().min(2).max(120),
            city: City.nullable(),
            /** Organisations only: the caller's own card rather than the organisation's. */
            personal: z.boolean().default(false),
          }),
          response: { 201: CardDto },
        },
      },
      async (request, reply) => {
        const { name, city, personal } = request.body;
        const card = await rates.createCard(
          scope.ownerFor(request, personal),
          { name, city },
          userOf(request),
        );
        return reply.code(201).send(cardOut(card, []));
      },
    );

    app.post(
      `${scope.base}/:cardId/rates`,
      {
        config: { auth: scope.manage },
        schema: {
          operationId: op('add$Rate'),
          tags: [scope.tag],
          params: Item,
          body: z.object({
            workItemId: Id('wki'),
            ratePaise: z.string().regex(/^\d{1,12}$/),
            effectiveFrom: When.optional(),
          }),
          response: { 201: RateDto },
        },
      },
      async (request, reply) => {
        const { workItemId, ratePaise, effectiveFrom } = request.body;
        const rate = await rates.addRate(
          await ownerOfCard(request),
          cardId(request),
          {
            workItemId,
            ratePaise: BigInt(ratePaise),
            effectiveFrom: effectiveFrom ? new Date(effectiveFrom) : rates.now(),
          },
          userOf(request),
        );
        return reply.code(201).send(rateOut(rate));
      },
    );

    app.post(
      `${scope.base}/:cardId/status`,
      {
        config: { auth: scope.manage },
        schema: {
          operationId: op('set$RateCardStatus'),
          tags: [scope.tag],
          params: Item,
          body: z.object({ status: z.enum(['active', 'archived']) }),
          response: { 200: CardDto },
        },
      },
      async (request) => {
        const card = await rates.setCardStatus(
          await ownerOfCard(request),
          cardId(request),
          request.body.status,
          userOf(request),
        );
        return cardOut(card, []);
      },
    );

    app.get(
      `${scope.base}/resolve`,
      {
        config: { auth: scope.read },
        schema: {
          operationId: op('resolve$Rates'),
          tags: [scope.tag],
          params: scope.params,
          querystring: z.object({
            workItemIds: z
              .string()
              .transform((v) => v.split(','))
              .pipe(z.array(Id('wki')).min(1).max(100)),
            city: City,
          }),
          response: {
            200: z.object({
              rates: z.array(
                z.object({
                  workItemId: z.string(),
                  rateId: z.string(),
                  cardId: z.string(),
                  owner: z.enum(['platform', 'org', 'member']),
                  ratePaise: z.string(),
                }),
              ),
            }),
          },
        },
      },
      async (request) => {
        const { workItemIds, city } = request.query;
        const resolved = await rates.resolve(scope.owners(request), workItemIds, city, rates.now());
        return {
          rates: [...resolved.entries()].map(([workItemId, r]) => ({
            workItemId,
            rateId: r.rateId,
            cardId: r.cardId,
            owner: r.owner,
            ratePaise: String(r.ratePaise),
          })),
        };
      },
    );
  }
}
