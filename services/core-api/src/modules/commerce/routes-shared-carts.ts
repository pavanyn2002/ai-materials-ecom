// Shared carts (docs/design/shared-carts.md §3): the sharer shares, lists and revokes; anyone with
// the link sees it priced now; a signed-in recipient takes it into their own cart.
import { requirePrincipal } from '@platform/authz';
import type { FastifyRequest, ZodApp } from '@platform/http';
import { z } from 'zod';
import { PublicOfferDto, publicOfferOut } from './offer-dto';
import type { SharedCart, SharedCarts } from './shared-carts';

const USER = { auth: { authenticated: true, kinds: ['user'] } } as const;
// Opening weighs a buy box per line, so both are asked for sparingly (shared-carts.md §3).
const OPEN = { auth: { public: true }, rateLimit: { max: 30, timeWindow: '1 minute' } } as const;
const TAKE = { ...USER, rateLimit: { max: 30, timeWindow: '1 minute' } } as const;
const SHARE = { ...USER, rateLimit: { max: 20, timeWindow: '1 minute' } } as const;
const tags = ['carts'];

/**
 * The link's token (32 random bytes, base64url, H1) and the recipient's place. The token travels
 * in the body, never the path, so request logs never hold a live link.
 */
const ByToken = z.object({
  token: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  city: z.string().trim().min(2).max(100),
  pincode: z
    .string()
    .regex(/^[1-9]\d{5}$/)
    .optional(),
});

const ShareDto = z.object({
  id: z.string(),
  lines: z.array(z.object({ variantId: z.string(), quantity: z.number().int() })),
  note: z.string().nullable(),
  expiresAt: z.iso.datetime(),
  revokedAt: z.iso.datetime().nullable(),
  firstOpenedAt: z.iso.datetime().nullable(),
  lastOpenedAt: z.iso.datetime().nullable(),
  openedCount: z.number().int(),
  takenCount: z.number().int(),
  boughtAt: z.iso.datetime().nullable(),
  createdAt: z.iso.datetime(),
});

const iso = (d: Date | null) => (d ? d.toISOString() : null);
const shareOut = (s: SharedCart): z.infer<typeof ShareDto> => ({
  id: s.id,
  lines: s.lines,
  note: s.note,
  expiresAt: s.expiresAt.toISOString(),
  revokedAt: iso(s.revokedAt),
  firstOpenedAt: iso(s.firstOpenedAt),
  lastOpenedAt: iso(s.lastOpenedAt),
  openedCount: s.openedCount,
  takenCount: s.takenCount,
  boughtAt: iso(s.boughtAt),
  createdAt: s.createdAt.toISOString(),
});

const userOf = (request: FastifyRequest) =>
  (requirePrincipal(request) as { userId: string }).userId;

export function registerSharedCartRoutes(app: ZodApp, shared: SharedCarts): void {
  app.post(
    '/v1/cart/shares',
    {
      config: SHARE,
      schema: {
        operationId: 'shareMyCart',
        tags,
        body: z.object({ note: z.string().trim().max(300).nullable().default(null) }),
        response: { 201: z.object({ share: ShareDto, token: z.string() }) },
      },
    },
    async (request, reply) => {
      const { share, token } = await shared.share(userOf(request), request.body.note);
      reply.code(201);
      // The token is answered this once; only its hash is kept (H1).
      return { share: shareOut(share), token };
    },
  );

  app.get(
    '/v1/cart/shares',
    {
      config: USER,
      schema: {
        operationId: 'myCartShares',
        tags,
        response: { 200: z.object({ shares: z.array(ShareDto) }) },
      },
    },
    async (request) => ({ shares: (await shared.mine(userOf(request))).map(shareOut) }),
  );

  app.post(
    '/v1/cart/shares/:id/revoke',
    {
      config: USER,
      schema: {
        operationId: 'revokeCartShare',
        tags,
        params: z.object({ id: z.string().regex(/^shc_[0-9A-HJKMNP-TV-Z]{26}$/) }),
        response: { 200: ShareDto },
      },
    },
    async (request) => shareOut(await shared.revoke(userOf(request), request.params.id)),
  );

  app.post(
    '/v1/shared-carts/open',
    {
      config: OPEN,
      schema: {
        operationId: 'openSharedCart',
        tags,
        body: ByToken,
        response: {
          200: z.object({
            note: z.string().nullable(),
            expiresAt: z.iso.datetime(),
            lines: z.array(
              z.object({
                variantId: z.string(),
                quantity: z.number().int(),
                /** Null for a product no longer sold anywhere. */
                productSlug: z.string().nullable(),
                title: z.string().nullable(),
                attributes: z.record(z.string(), z.unknown()).nullable(),
                /** The buy box's winner here now; null when it is not sold here now. */
                offer: PublicOfferDto.nullable(),
              }),
            ),
          }),
        },
      },
    },
    async (request) => {
      const { token, city, pincode } = request.body;
      const { share, lines } = await shared.open(token, {
        city,
        pincode: pincode ?? null,
      });
      return {
        note: share.note,
        expiresAt: share.expiresAt.toISOString(),
        lines: lines.map(({ line, variant, offer }) => ({
          variantId: line.variantId,
          quantity: line.quantity,
          productSlug: variant?.productSlug ?? null,
          title: variant?.title ?? null,
          attributes: variant?.attributes ?? null,
          offer: offer ? publicOfferOut(offer, line.quantity) : null,
        })),
      };
    },
  );

  app.post(
    '/v1/shared-carts/take',
    {
      config: TAKE,
      schema: {
        operationId: 'takeSharedCart',
        tags,
        body: ByToken,
        response: {
          200: z.object({
            skipped: z.array(z.object({ variantId: z.string(), code: z.string() })),
          }),
        },
      },
    },
    async (request) =>
      shared.take(request.body.token, userOf(request), {
        city: request.body.city,
        pincode: request.body.pincode ?? null,
      }),
  );
}
