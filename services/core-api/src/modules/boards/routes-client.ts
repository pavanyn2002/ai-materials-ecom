// Client boards' routes (docs/design/client-boards.md §4): the owner prices, shares, revokes and
// converts; anyone with the link sees the board as the client would; the verified client decides.
// The token travels in the body, never the path, so request logs never hold a live link.
import { requirePrincipal } from '@platform/authz';
import { Paise, type FastifyRequest, type ZodApp } from '@platform/http';
import { idSchema } from '@platform/kernel';
import { z } from 'zod';
import type { ClientBoards } from './client';
import { DECISIONS, MAX_COMMENT, SHOW_PRICES, type ShareState } from './client-rules';
import { MAX_ITEMS } from './rules';
import { actorOf, BoardParams, ItemDto, itemOut, tags, USER, WRITE } from './routes';
import type { MoodboardDecision, MoodboardItem, MoodboardShare } from './schema';

// Opening weighs a buy box per item, so it is asked for sparingly (shared-carts.md §3, §7).
const OPEN = { auth: { public: true }, rateLimit: { max: 30, timeWindow: '1 minute' } } as const;
const CLIENT = { ...USER, rateLimit: { max: 30, timeWindow: '1 minute' } } as const;

const ByToken = z.object({ token: z.string().regex(/^[A-Za-z0-9_-]{43}$/) });
const City = z.string().trim().min(2).max(100);
const Pincode = z.string().regex(/^[1-9]\d{5}$/);

/** C2: the one price the board's mode shows the client, and which it is; null when hidden. */
const ClientItemDto = ItemDto.omit({ productId: true, addedAt: true }).extend({
  unitPricePaise: Paise.nullable(),
  priceKind: z.enum(['client', 'trade']).nullable(),
});
const ClientBoardDto = z.object({
  name: z.string(),
  expiresAt: z.iso.datetime(),
  items: z.array(ClientItemDto),
});
const DecisionDto = z.object({
  itemId: z.string(),
  decision: z.enum(DECISIONS),
  comment: z.string().nullable(),
  unitPricePaise: Paise.nullable(),
  priceKind: z.enum(['client', 'trade']).nullable(),
  decidedAt: z.iso.datetime(),
});
/** The owner's view of the link: never the token, and the contact only as a hint (C3). */
const LinkDto = z.object({
  id: z.string(),
  contactKind: z.enum(['phone', 'email']),
  contactHint: z.string(),
  city: z.string(),
  pincode: z.string().nullable(),
  buyerOrgId: z.string().nullable(),
  state: z.enum(['live', 'revoked', 'expired']),
  expiresAt: z.iso.datetime(),
  firstOpenedAt: z.iso.datetime().nullable(),
  convertedAt: z.iso.datetime().nullable(),
  createdAt: z.iso.datetime(),
});

const iso = (d: Date | null) => (d ? d.toISOString() : null);
const paise = (p: bigint | null) => (p === null ? null : p.toString());

const linkOut = (s: MoodboardShare, state: ShareState): z.infer<typeof LinkDto> => ({
  id: s.id,
  contactKind: s.contactKind,
  contactHint: s.contactHint,
  city: s.city,
  pincode: s.pincode,
  buyerOrgId: s.buyerOrgId,
  state,
  expiresAt: s.expiresAt.toISOString(),
  firstOpenedAt: iso(s.firstOpenedAt),
  convertedAt: iso(s.convertedAt),
  createdAt: s.createdAt.toISOString(),
});

const decisionOut = (d: MoodboardDecision): z.infer<typeof DecisionDto> => ({
  itemId: d.itemId,
  decision: d.decision,
  comment: d.comment,
  unitPricePaise: paise(d.unitPricePaise),
  priceKind: d.priceKind,
  decidedAt: d.decidedAt.toISOString(),
});

const clientBoardOut = (view: {
  board: { name: string };
  share: MoodboardShare;
  items: {
    item: MoodboardItem;
    unitPricePaise: bigint | null;
    priceKind: 'client' | 'trade' | null;
  }[];
}): z.infer<typeof ClientBoardDto> => ({
  name: view.board.name,
  expiresAt: view.share.expiresAt.toISOString(),
  items: view.items.map(({ item, unitPricePaise, priceKind }) => {
    const { productId: _p, addedAt: _a, ...shownItem } = itemOut(item);
    return { ...shownItem, unitPricePaise: paise(unitPricePaise), priceKind };
  }),
});

/** The organisations the signed-in customer belongs to, from their session (trade-accounts.md). */
const memberOrgIds = (request: FastifyRequest): string[] => {
  const principal = requirePrincipal(request);
  return principal.kind === 'user' ? principal.memberships.map((m) => m.orgId) : [];
};

export function registerClientBoardRoutes(app: ZodApp, client: ClientBoards): void {
  app.get(
    '/v1/me/boards/:boardId/client',
    {
      config: USER,
      schema: {
        operationId: 'myClientBoard',
        tags,
        params: BoardParams,
        querystring: z.object({ city: City, pincode: Pincode.optional() }),
        response: {
          200: z.object({
            board: z.object({
              id: z.string(),
              name: z.string(),
              marginBps: z.number().int(),
              showPrices: z.enum(SHOW_PRICES),
            }),
            /** The business the cart is bought for now, whose tier the trade prices are at. */
            buyerOrgId: z.string().nullable(),
            items: z.array(
              ItemDto.extend({
                tradeUnitPaise: Paise.nullable(),
                clientUnitPaise: Paise.nullable(),
              }),
            ),
            link: LinkDto.nullable(),
            decisions: z.array(DecisionDto),
          }),
        },
      },
    },
    async (request) => {
      const { city, pincode } = request.query;
      const view = await client.designerView(
        actorOf(request).id,
        request.params.boardId,
        { city, pincode: pincode ?? null },
        memberOrgIds(request),
      );
      return {
        board: {
          id: view.board.id,
          name: view.board.name,
          marginBps: view.board.marginBps,
          showPrices: view.board.showPrices,
        },
        buyerOrgId: view.buyerOrgId,
        items: view.items.map((p) => ({
          ...itemOut(p.item),
          tradeUnitPaise: paise(p.tradeUnitPaise),
          clientUnitPaise: paise(p.clientUnitPaise),
        })),
        link: view.share && linkOut(view.share, view.state!),
        decisions: view.decisions.map(decisionOut),
      };
    },
  );

  app.post(
    '/v1/me/boards/:boardId/share',
    {
      config: WRITE,
      schema: {
        operationId: 'shareBoard',
        tags,
        params: BoardParams,
        body: z.object({
          /** The client's mobile number or email (C3); kept only as a keyed hash and a hint. */
          contact: z.string().trim().min(3).max(254),
          city: City,
          pincode: Pincode.optional(),
        }),
        response: { 201: z.object({ link: LinkDto, token: z.string() }) },
      },
    },
    async (request, reply) => {
      const actor = actorOf(request);
      const { contact, city, pincode } = request.body;
      const { share, token } = await client.share(
        actor.id,
        request.params.boardId,
        { contact, city, pincode: pincode ?? null },
        memberOrgIds(request),
        actor,
      );
      reply.code(201);
      // The token is answered this once; only its hash is kept (C3).
      return { link: linkOut(share, 'live'), token };
    },
  );

  app.post(
    '/v1/me/boards/:boardId/share/revoke',
    {
      config: WRITE,
      schema: {
        operationId: 'revokeBoardShare',
        tags,
        params: BoardParams,
        response: { 200: z.object({ link: LinkDto }) },
      },
    },
    async (request) => {
      const actor = actorOf(request);
      const share = await client.revoke(actor.id, request.params.boardId, actor);
      return { link: linkOut(share, 'revoked') };
    },
  );

  app.post(
    '/v1/me/boards/:boardId/convert',
    {
      config: WRITE,
      schema: {
        operationId: 'convertClientBoard',
        tags,
        params: BoardParams,
        response: {
          200: z.object({
            added: z.array(
              z.object({ itemId: z.string(), variantId: z.string(), quantity: z.number().int() }),
            ),
            /** `needs_variant`, `needs_quantity`, `variant_unavailable` or the cart's code. */
            skipped: z.array(z.object({ itemId: z.string(), code: z.string() })),
            /** Why the cart prices at list: the link's business no longer holds (T1). */
            buyerNotice: z.enum(['not_a_member', 'not_verified']).nullable(),
          }),
        },
      },
    },
    async (request) => {
      const actor = actorOf(request);
      return client.convert(actor.id, request.params.boardId, memberOrgIds(request), actor);
    },
  );

  app.post(
    '/v1/client-boards/open',
    {
      config: OPEN,
      schema: {
        operationId: 'openClientBoard',
        tags,
        body: ByToken,
        response: { 200: z.object({ board: ClientBoardDto }) },
      },
    },
    async (request) => ({ board: clientBoardOut(await client.open(request.body.token)) }),
  );

  app.post(
    '/v1/client-boards/review',
    {
      config: CLIENT,
      schema: {
        operationId: 'reviewClientBoard',
        tags,
        body: ByToken,
        response: {
          200: z.object({
            board: ClientBoardDto,
            /** C4: signed in with the contact the board was shared with (never which). */
            verified: z.boolean(),
            decisions: z.array(DecisionDto),
          }),
        },
      },
    },
    async (request) => {
      const view = await client.review(request.body.token, actorOf(request).id);
      return {
        board: clientBoardOut(view),
        verified: view.verified,
        decisions: view.decisions.map(decisionOut),
      };
    },
  );

  app.post(
    '/v1/client-boards/decide',
    {
      config: CLIENT,
      schema: {
        operationId: 'decideClientBoard',
        tags,
        body: ByToken.extend({
          decisions: z
            .array(
              z.object({
                itemId: idSchema('bdi'),
                decision: z.enum(DECISIONS),
                comment: z.string().trim().min(1).max(MAX_COMMENT).nullable().default(null),
              }),
            )
            .min(1)
            .max(MAX_ITEMS)
            .refine(
              (list) => new Set(list.map((d) => d.itemId)).size === list.length,
              'One decision per item.',
            ),
        }),
        response: { 200: z.object({ decisions: z.array(DecisionDto) }) },
      },
    },
    async (request) => {
      const decided = await client.decide(
        request.body.token,
        actorOf(request).id,
        request.body.decisions,
        request.id,
      );
      return { decisions: decided.map(decisionOut) };
    },
  );
}
