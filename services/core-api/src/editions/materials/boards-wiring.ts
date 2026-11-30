// Moodboards and client boards (docs/design/storefront.md §4, client-boards.md). Two stages (R3-41
// option A): client boards are priced through Commerce, which reads boards for BOQ imports. Wired
// by the composition root (app.ts, R3-41); moved here from app.ts unchanged.
import type { ZodApp } from '@platform/http';
import { AppError, type Clock } from '@platform/kernel';
import {
  type BoardPorts,
  type ClientBoardPorts,
  createBoards,
  createClientBoards,
  registerBoardRoutes,
  registerClientBoardRoutes,
} from '../../modules/boards';
import type { CatalogueService } from '../../modules/catalogue';
import {
  type Commerce,
  type CommercePorts,
  commissionScopes,
  type TradePricing,
} from '../../modules/commerce';
import { BoardContent, type TemplateService } from '../../modules/templates';
import type { Wiring } from '../../module-bag';
import type { CoreApiDeps } from '../../app';

/**
 * What a board keeps of a product: the storefront's public read of it (storefront.md §4); and the
 * platform's `board` templates (client-boards.md Q4).
 */
export function boardPorts(
  catalogue: CatalogueService,
  templateService: TemplateService,
): BoardPorts {
  return {
    async boardTemplates() {
      return (await templateService.listPublished('board')).flatMap((t) => {
        const content = BoardContent.safeParse(t.content);
        return content.success ? [{ key: t.key, name: t.name, ...content.data }] : [];
      });
    },
    async product(slug) {
      const page = await catalogue.publicProduct(slug).catch((error: unknown) => {
        if (error instanceof AppError && error.code === 'NOT_FOUND') return undefined;
        throw error;
      });
      if (!page) return undefined;
      const image = page.images[0];
      return {
        id: page.product.id,
        slug: page.product.slug,
        title: page.product.title,
        brand: page.product.brand,
        categoryName: page.path.at(-1)?.name ?? '',
        imageUrl: image ? (image.variants['thumb'] ?? image.url ?? null) : null,
        skus: page.variants.map((v) => v.sku),
      };
    },
  };
}

/** What client boards ask of Commerce and Identity (client-boards.md §6). */
export function clientBoardPorts(
  commerce: Commerce,
  deps: { clock: Clock; ports: CommercePorts; trade: TradePricing },
  contactsOf: CoreApiDeps['contactsOf'],
): ClientBoardPorts {
  return {
    // C2: as procurement prices a job, the buy box winner less the business's tier (T4).
    async price(lines, place, buyerOrgId) {
      const [buyer] = buyerOrgId ? await deps.trade.buyers([buyerOrgId]) : [];
      const facts = new Map(
        (await deps.ports.variants(lines.map((l) => l.variantId))).map((v) => [v.id, v]),
      );
      const now = deps.clock.now();
      const priced = await Promise.all(
        lines.map(async (line) => {
          const variant = facts.get(line.variantId);
          if (!variant?.sellable) return [];
          const { winner } = await commerce.buyBox.forVariant({ ...place, ...line });
          if (!winner) return [];
          const tierDiscountBps = buyer?.tier
            ? await deps.trade.tierDiscountBps(
                buyer.tier,
                commissionScopes(winner.sellerOrgId, variant.categoryPath),
                now,
              )
            : 0;
          return [[line.variantId, { pricePaise: winner.pricePaise, tierDiscountBps }] as const];
        }),
      );
      return new Map(priced.flat());
    },
    buyerNow: async (customerId, memberOrgIds) =>
      (await commerce.buyers.current(customerId, memberOrgIds)).buyer?.orgId ?? null,
    async chooseBuyer(customerId, orgId, memberOrgIds) {
      await commerce.buyers.choose(customerId, orgId, memberOrgIds);
    },
    async cartSet(customerId, line, place) {
      await commerce.cart.set(customerId, line, place);
    },
    variantIdsBySku: (skus) => deps.ports.variantIdsBySku(skus),
    contactsOf:
      contactsOf ??
      (async () => {
        throw new AppError('IDENTITY_UNAVAILABLE', 503, 'Sign-in details are unavailable.');
      }),
  };
}

/** What boardsCore adds to the module bag. */
export interface BoardsCoreModules {
  boards: ReturnType<typeof createBoards>;
}

export function boardsCore({ deps, m }: Wiring): BoardsCoreModules {
  // Moodboards (docs/design/storefront.md §4): products as Catalogue shows them publicly.
  const boards = createBoards({
    db: deps.db,
    clock: deps.clock,
    settings: deps.settings,
    ports: boardPorts(m.catalogue, m.templateService),
    // A deleted board's rooms are no longer saved (own-photo-visualiser.md R2); built below.
    onRemoved: (tx, boardId) => m.rooms.boardRemoved(tx, boardId),
  });
  return {
    boards,
  };
}

/** What boardsClient adds to the module bag. */
export interface BoardsClientModules {
  clientBoards: ReturnType<typeof createClientBoards>;
}

export function boardsClient({ deps, m }: Wiring): BoardsClientModules {
  // Client boards (docs/design/client-boards.md §6): priced and carted through Commerce.
  const clientBoards = createClientBoards({
    db: deps.db,
    clock: deps.clock,
    settings: deps.settings,
    hmacKey: deps.crm.hmacKey,
    ports: clientBoardPorts(m.commerce, m.commerceDeps, deps.contactsOf),
  });
  return {
    clientBoards,
  };
}

export function boardsRoutes(app: ZodApp, { m }: Wiring): void {
  // Moodboards (docs/design/storefront.md §4).
  registerBoardRoutes(app, m.boards);
  // Client boards (docs/design/client-boards.md §4).
  registerClientBoardRoutes(app, m.clientBoards);
}
