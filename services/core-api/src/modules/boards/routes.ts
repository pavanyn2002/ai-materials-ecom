// Moodboard routes (docs/design/storefront.md §4): the signed-in customer's own boards only (SF6).
// Someone else's board or item answers 404, so ids say nothing about who has what.
import { requirePrincipal } from '@platform/authz';
import type { FastifyRequest, ZodApp } from '@platform/http';
import { AppError, idSchema } from '@platform/kernel';
import { z } from 'zod';
import { SKU, SLUG } from '../catalogue';
import { MAX_MARGIN_BPS, MAX_QUANTITY, MAX_SPEC, SHOW_PRICES } from './client-rules';
import { CLIENT_REF, MAX_ITEMS, MAX_NAME } from './rules';
import type { Actor, Boards, BoardSummary, Moodboard, MoodboardItem } from './service';

export const USER = { auth: { authenticated: true, kinds: ['user'] } } as const;
/**
 * Anti-automation (R1-52): board writes a person may make in an hour, far beyond real use. Per
 * person, not per address: customers on mobile networks share addresses.
 */
const WRITE_LIMIT = {
  max: 120,
  timeWindow: '1 hour',
  keyGenerator: (request: FastifyRequest) =>
    request.principal && 'userId' in request.principal ? request.principal.userId : request.ip,
};
export const WRITE = { ...USER, rateLimit: WRITE_LIMIT };
export const tags = ['boards'];

export const BoardParams = z.object({ boardId: idSchema('brd') });
const ItemParams = BoardParams.extend({ itemId: idSchema('bdi') });

const Name = z.string().trim().min(1).max(MAX_NAME);
const Wanted = z.object({
  productSlug: z.string().min(2).max(120).regex(SLUG, 'a product slug'),
  sku: z.string().regex(SKU, 'a SKU').optional(),
});

export const ItemDto = z.object({
  id: z.string(),
  productId: z.string(),
  productSlug: z.string(),
  sku: z.string().nullable(),
  title: z.string(),
  brand: z.string(),
  categoryName: z.string(),
  imageUrl: z.string().nullable(),
  /** client-boards.md §2: how many the client needs, and the designer's words on it. */
  quantity: z.number().int().nullable(),
  spec: z.string().nullable(),
  addedAt: z.iso.datetime(),
});

const BoardDto = z.object({
  id: z.string(),
  name: z.string(),
  /** C2: the designer's margin, and which price the client sees. */
  marginBps: z.number().int(),
  showPrices: z.enum(SHOW_PRICES),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
  items: z.array(ItemDto),
});

const CreatedDto = z.object({
  board: BoardDto,
  /** What could not be saved: not on sale, or a SKU the product does not have. */
  skipped: z.array(
    z.object({
      productSlug: z.string(),
      sku: z.string().nullable(),
      reason: z.enum(['not_on_sale', 'sku_unknown']),
    }),
  ),
});

const TemplateDto = z.object({
  key: z.string(),
  name: z.string(),
  room: z.string(),
  items: z.array(
    z.object({
      productSlug: z.string(),
      sku: z.string().nullable(),
      quantity: z.number().int().nullable(),
      spec: z.string().nullable(),
    }),
  ),
});

const SummaryDto = z.object({
  id: z.string(),
  name: z.string(),
  itemCount: z.number().int(),
  covers: z.array(z.string()),
  updatedAt: z.iso.datetime(),
});

export const itemOut = (i: MoodboardItem): z.infer<typeof ItemDto> => ({
  id: i.id,
  productId: i.productId,
  productSlug: i.productSlug,
  sku: i.sku,
  title: i.title,
  brand: i.brand,
  categoryName: i.categoryName,
  imageUrl: i.imageUrl,
  quantity: i.quantity,
  spec: i.spec,
  addedAt: i.addedAt.toISOString(),
});

const boardOut = (b: Moodboard, list: readonly MoodboardItem[]): z.infer<typeof BoardDto> => ({
  id: b.id,
  name: b.name,
  marginBps: b.marginBps,
  showPrices: b.showPrices,
  createdAt: b.createdAt.toISOString(),
  updatedAt: b.updatedAt.toISOString(),
  items: list.map(itemOut),
});

const summaryOut = (s: BoardSummary): z.infer<typeof SummaryDto> => ({
  id: s.board.id,
  name: s.board.name,
  itemCount: s.itemCount,
  covers: s.covers,
  updatedAt: s.board.updatedAt.toISOString(),
});

export const actorOf = (request: FastifyRequest): Actor => {
  const principal = requirePrincipal(request);
  if (principal.kind !== 'user') throw new AppError('FORBIDDEN', 403, 'Boards are customers’.');
  return { id: principal.userId, requestId: request.id };
};

export function registerBoardRoutes(app: ZodApp, boards: Boards): void {
  app.get(
    '/v1/me/boards',
    {
      config: USER,
      schema: {
        operationId: 'myBoards',
        tags,
        response: { 200: z.object({ boards: z.array(SummaryDto) }) },
      },
    },
    async (request) => ({
      boards: (await boards.list(actorOf(request).id)).map(summaryOut),
    }),
  );

  app.post(
    '/v1/me/boards',
    {
      config: WRITE,
      schema: {
        operationId: 'createBoard',
        tags,
        body: z
          .object({
            name: Name,
            /** SF7: the guest board's reference; a repeat returns the board it made. */
            clientRef: z.string().regex(CLIENT_REF, 'a guest board reference').optional(),
            items: z.array(Wanted).max(MAX_ITEMS).default([]),
            /** C6: a published platform `board` template's key, in place of `items`. */
            templateKey: z.string().min(1).max(100).optional(),
          })
          .refine((b) => !(b.templateKey && b.items.length > 0), 'Give items or a template.'),
        response: { 200: CreatedDto, 201: CreatedDto },
      },
    },
    async (request, reply) => {
      const actor = actorOf(request);
      const made = await boards.create(actor.id, request.body, actor);
      return reply
        .code(made.created ? 201 : 200)
        .send({ board: boardOut(made.board, made.items), skipped: made.skipped });
    },
  );

  app.get(
    '/v1/me/boards/:boardId',
    {
      config: USER,
      schema: { operationId: 'myBoard', tags, params: BoardParams, response: { 200: BoardDto } },
    },
    async (request) => {
      const { board, items } = await boards.get(actorOf(request).id, request.params.boardId);
      return boardOut(board, items);
    },
  );

  app.put(
    '/v1/me/boards/:boardId',
    {
      config: WRITE,
      schema: {
        operationId: 'renameBoard',
        tags,
        params: BoardParams,
        /** The name and the client's price settings (client-boards.md §4); each optional. */
        body: z.object({
          name: Name.optional(),
          marginBps: z.number().int().min(0).max(MAX_MARGIN_BPS).optional(),
          showPrices: z.enum(SHOW_PRICES).optional(),
        }),
        response: {
          200: SummaryDto.omit({ itemCount: true, covers: true }).extend({
            marginBps: z.number().int(),
            showPrices: z.enum(SHOW_PRICES),
          }),
        },
      },
    },
    async (request) => {
      const actor = actorOf(request);
      const board = await boards.update(actor.id, request.params.boardId, request.body, actor);
      return {
        id: board.id,
        name: board.name,
        marginBps: board.marginBps,
        showPrices: board.showPrices,
        updatedAt: board.updatedAt.toISOString(),
      };
    },
  );

  app.delete(
    '/v1/me/boards/:boardId',
    {
      config: WRITE,
      schema: {
        operationId: 'deleteBoard',
        tags,
        params: BoardParams,
        response: { 204: z.null() },
      },
    },
    async (request, reply) => {
      const actor = actorOf(request);
      await boards.remove(actor.id, request.params.boardId, actor);
      return reply.code(204).send(null);
    },
  );

  app.post(
    '/v1/me/boards/:boardId/items',
    {
      config: WRITE,
      schema: {
        operationId: 'addBoardItem',
        tags,
        params: BoardParams,
        body: Wanted,
        response: { 200: ItemDto, 201: ItemDto },
      },
    },
    async (request, reply) => {
      const actor = actorOf(request);
      const saved = await boards.addItem(actor.id, request.params.boardId, request.body, actor);
      return reply.code(saved.created ? 201 : 200).send(itemOut(saved.item));
    },
  );

  app.put(
    '/v1/me/boards/:boardId/items/:itemId',
    {
      config: WRITE,
      schema: {
        operationId: 'updateBoardItem',
        tags,
        params: ItemParams,
        /** client-boards.md §4: each optional; null clears it. */
        body: z.object({
          sku: z.string().regex(SKU, 'a SKU').nullable().optional(),
          quantity: z.number().int().min(1).max(MAX_QUANTITY).nullable().optional(),
          spec: z.string().trim().min(1).max(MAX_SPEC).nullable().optional(),
        }),
        response: { 200: ItemDto },
      },
    },
    async (request) => {
      const actor = actorOf(request);
      const { boardId, itemId } = request.params;
      return itemOut(await boards.updateItem(actor.id, boardId, itemId, request.body, actor));
    },
  );

  app.post(
    '/v1/me/boards/:boardId/duplicate',
    {
      config: WRITE,
      schema: {
        operationId: 'duplicateBoard',
        tags,
        params: BoardParams,
        body: z.object({ name: Name.optional() }),
        response: { 201: BoardDto },
      },
    },
    async (request, reply) => {
      const actor = actorOf(request);
      const made = await boards.duplicate(
        actor.id,
        request.params.boardId,
        request.body.name,
        actor,
      );
      return reply.code(201).send(boardOut(made.board, made.items));
    },
  );

  app.get(
    '/v1/board-templates',
    {
      config: USER,
      schema: {
        operationId: 'boardTemplates',
        tags,
        response: { 200: z.object({ boardTemplates: z.array(TemplateDto) }) },
      },
    },
    async () => ({
      boardTemplates: (await boards.boardTemplates()).map((t) => ({
        key: t.key,
        name: t.name,
        room: t.room,
        items: t.items.map((i) => ({
          productSlug: i.productSlug,
          sku: i.sku ?? null,
          quantity: i.quantity ?? null,
          spec: i.spec ?? null,
        })),
      })),
    }),
  );

  app.delete(
    '/v1/me/boards/:boardId/items/:itemId',
    {
      config: WRITE,
      schema: {
        operationId: 'removeBoardItem',
        tags,
        params: ItemParams,
        response: { 204: z.null() },
      },
    },
    async (request, reply) => {
      const actor = actorOf(request);
      const { boardId, itemId } = request.params;
      await boards.removeItem(actor.id, boardId, itemId, actor);
      return reply.code(204).send(null);
    },
  );
}
