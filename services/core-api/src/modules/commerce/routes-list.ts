// The materials list routes (docs/design/materials-orders.md §5, Q1): the same list for the
// customer, the contracted vendor (Pro) and Ops, each with the sellers offering each line.
import type { ZodApp } from '@platform/http';
import { z } from 'zod';
import { actorOf, Id, When } from './dto';
import type { ListEditor, MaterialsList } from './materials-list';
import type { CommercePorts } from './ports';
import type { PriceList } from './price-list';
import { sellerCards, SellerCardDto } from './seller-card';
import { LINE_QUANTITY_CEILING, PRICE_UNITS } from './rules';
import type { ListItem } from './schema';

const tags = ['materials'];
const Quantity = z.number().int().min(1).max(LINE_QUANTITY_CEILING);
const Note = z.string().trim().max(500);

const OfferDto = z.object({
  priceItemId: z.string(),
  sellerOrgId: z.string(),
  sellerName: z.string(),
  pricePaise: z.string(),
  unit: z.enum(PRICE_UNITS),
  minQuantity: z.number().int(),
  /** The GST rate for the product's HSN; null when Pricing has none (it cannot be ordered). */
  gstRateBps: z.number().int().nullable(),
  /** The levies besides GST on one unit (R3-16), only when one falls on it. */
  unitLevyPaise: z.string().optional(),
});

export const ListItemDto = z.object({
  id: z.string(),
  variantId: z.string(),
  sku: z.string(),
  title: z.string(),
  quantity: z.number().int(),
  /** Held or delivered by live orders. */
  ordered: z.number().int(),
  note: z.string().nullable(),
  addedByKind: z.enum(['customer', 'vendor', 'staff']),
  offers: z.array(OfferDto),
  createdAt: When,
});

const ListDto = z.object({
  projectId: z.string(),
  city: z.string(),
  /** Lines are added and ordered only while the project is contracted. */
  editable: z.boolean(),
  items: z.array(ListItemDto),
  /** Who sells what the offers name (compliance.md K3), cheapest seller's first appearance first. */
  sellers: z.array(SellerCardDto),
});

/** What can be ordered for the site: the list's "add" picker. */
const CatalogueDto = z.object({
  city: z.string(),
  items: z.array(
    z.object({
      variantId: z.string(),
      sku: z.string(),
      title: z.string(),
      /** The cheapest active offer, per unit, excluding GST. */
      fromPaise: z.string(),
      unit: z.enum(PRICE_UNITS),
      minQuantity: z.number().int(),
      gstRateBps: z.number().int().nullable(),
      /** How many sellers offer it in the city. */
      sellers: z.number().int(),
    }),
  ),
});
const CatalogueQuery = z.object({ q: z.string().trim().max(100).optional() });

const AddBody = z.object({ variantId: Id('var'), quantity: Quantity, note: Note.optional() });
const ChangeBody = z
  .object({ quantity: Quantity.optional(), note: Note.nullable().optional() })
  .refine((b) => b.quantity !== undefined || b.note !== undefined, 'Change the quantity or note.');

export interface ListRouteDeps {
  list: MaterialsList;
  priceList: PriceList;
  ports: CommercePorts;
}

export function listViews({ list, priceList, ports }: ListRouteDeps) {
  async function itemsOut(items: readonly ListItem[], projectId: string, city: string) {
    const ids = items.map((i) => i.variantId);
    const [variants, offers, ordered] = await Promise.all([
      ports.variants(ids),
      priceList.offers(ids, city),
      list.ordered(projectId),
    ]);
    const byId = new Map(variants.map((v) => [v.id, v]));
    return items.map((item) => ({
      id: item.id,
      variantId: item.variantId,
      sku: byId.get(item.variantId)?.sku ?? '',
      title: byId.get(item.variantId)?.title ?? '',
      quantity: item.quantity,
      ordered: ordered.get(item.id) ?? 0,
      note: item.note,
      addedByKind: item.addedByKind,
      offers: offers
        .filter((o) => o.variantId === item.variantId)
        .map((o) => ({
          priceItemId: o.priceItemId,
          sellerOrgId: o.sellerOrgId,
          sellerName: o.sellerName,
          pricePaise: String(o.pricePaise),
          unit: o.unit,
          minQuantity: o.minQuantity,
          gstRateBps: o.gstRateBps,
          ...(o.unitLevyPaise === undefined ? {} : { unitLevyPaise: String(o.unitLevyPaise) }),
        })),
      createdAt: item.createdAt.toISOString(),
    }));
  }

  async function view(projectId: string, who: ListEditor): Promise<z.infer<typeof ListDto>> {
    const project = await list.projectFor(projectId, who);
    const items = await itemsOut(await list.items(projectId), projectId, project.city);
    const sellerIds = items.flatMap((item) => item.offers.map((o) => o.sellerOrgId));
    return {
      projectId,
      city: project.city,
      editable: project.status === 'contracted',
      items,
      sellers: await sellerCards(ports, sellerIds),
    };
  }

  async function one(projectId: string, item: ListItem, who: ListEditor) {
    const project = await list.projectFor(projectId, who);
    return (await itemsOut([item], projectId, project.city))[0]!;
  }

  async function catalogue(
    projectId: string,
    who: ListEditor,
    query?: string,
  ): Promise<z.infer<typeof CatalogueDto>> {
    const project = await list.projectFor(projectId, who);
    const items = await priceList.catalogue(project.city, query);
    return {
      city: project.city,
      items: items.map((i) => ({ ...i, fromPaise: String(i.fromPaise) })),
    };
  }
  return { view, one, catalogue };
}

/** One family of list routes under `base`, for one kind of reader. */
function registerFamily(
  app: ZodApp,
  deps: ListRouteDeps,
  options: {
    base: string;
    prefix: string;
    params: z.ZodObject;
    read: object;
    manage: object;
    who: (params: Record<string, string>, userId: string) => ListEditor;
  },
) {
  const { list } = deps;
  const { view, one, catalogue } = listViews(deps);
  const ItemParams = options.params.extend({ itemId: Id('mli') });
  const editor = (request: { params: unknown }, userId: string) =>
    options.who(request.params as Record<string, string>, userId);
  const projectId = (request: { params: unknown }) =>
    (request.params as { projectId: string }).projectId;

  app.get(
    options.base,
    {
      config: options.read,
      schema: {
        operationId: `${options.prefix}MaterialsList`,
        tags,
        params: options.params,
        response: { 200: ListDto },
      },
    },
    async (request) => view(projectId(request), editor(request, actorOf(request).id)),
  );

  app.get(
    `${options.base}/offers`,
    {
      config: options.read,
      schema: {
        operationId: `${options.prefix}MaterialsOffers`,
        tags,
        params: options.params,
        querystring: CatalogueQuery,
        response: { 200: CatalogueDto },
      },
    },
    async (request) =>
      catalogue(projectId(request), editor(request, actorOf(request).id), request.query.q),
  );

  app.post(
    options.base,
    {
      config: options.manage,
      schema: {
        operationId: `${options.prefix}AddMaterial`,
        tags,
        params: options.params,
        body: AddBody,
        response: { 201: ListItemDto },
      },
    },
    async (request, reply) => {
      const actor = actorOf(request);
      const who = editor(request, actor.id);
      const item = await list.add(projectId(request), who, request.body, actor);
      return reply.code(201).send(await one(projectId(request), item, who));
    },
  );

  app.put(
    `${options.base}/:itemId`,
    {
      config: options.manage,
      schema: {
        operationId: `${options.prefix}ChangeMaterial`,
        tags,
        params: ItemParams,
        body: ChangeBody,
        response: { 200: ListItemDto },
      },
    },
    async (request) => {
      const actor = actorOf(request);
      const who = editor(request, actor.id);
      const { itemId } = request.params as { itemId: string };
      const item = await list.update(projectId(request), itemId, who, request.body, actor);
      return one(projectId(request), item, who);
    },
  );

  app.delete(
    `${options.base}/:itemId`,
    {
      config: options.manage,
      schema: {
        operationId: `${options.prefix}RemoveMaterial`,
        tags,
        params: ItemParams,
        response: { 204: z.null() },
      },
    },
    async (request, reply) => {
      const actor = actorOf(request);
      const { itemId } = request.params as { itemId: string };
      await list.remove(projectId(request), itemId, editor(request, actor.id), actor);
      return reply.code(204).send(null);
    },
  );
}

export function registerListRoutes(app: ZodApp, deps: ListRouteDeps): void {
  const USER = { auth: { authenticated: true, kinds: ['user'] } } as const;
  registerFamily(app, deps, {
    base: '/v1/projects/:projectId/materials',
    prefix: 'my',
    params: z.object({ projectId: Id('prj') }),
    read: USER,
    manage: USER,
    who: (_params, userId) => ({ kind: 'customer', userId }),
  });
  registerFamily(app, deps, {
    base: '/v1/orgs/:orgId/projects/:projectId/materials',
    prefix: 'vendor',
    params: z.object({ orgId: Id('org'), projectId: Id('prj') }),
    read: { auth: { permission: 'org:projects:read', orgScoped: true } },
    manage: { auth: { permission: 'org:projects:manage', orgScoped: true } },
    who: (params) => ({ kind: 'vendor', orgId: params.orgId! }),
  });
  registerFamily(app, deps, {
    base: '/admin/projects/:projectId/materials',
    prefix: 'admin',
    params: z.object({ projectId: Id('prj') }),
    read: { auth: { permission: 'commerce:read', kinds: ['staff'] } },
    manage: { auth: { permission: 'commerce:manage', kinds: ['staff'] } },
    who: () => ({ kind: 'staff' }),
  });
}
