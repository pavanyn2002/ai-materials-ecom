// Shared data access for the catalogue module (docs/design/catalogue.md §3, §5): the category
// tree, audit rows and events, written in the caller's transaction (I8).
import { CatalogueCategoryChangedV1, CatalogueProductChangedV1 } from '@platform/contracts';
import { writeAudit } from '@platform/db-kit';
import { AppError, type Clock } from '@platform/kernel';
import { enqueueEvent, type Db } from '@platform/outbox';
import type { SettingsReader } from '../settings';
import {
  ancestry,
  effectiveCategory,
  type BisScheme,
  type EffectiveCategory,
  type QcoCategory,
} from './rules';
import { catalogueCategories, catalogueProducts, catalogueVariants } from './schema';
import { BIS_QCO_CATEGORIES } from './settings';

export type Category = typeof catalogueCategories.$inferSelect;
export type Product = typeof catalogueProducts.$inferSelect;
export type Variant = typeof catalogueVariants.$inferSelect;
export type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

export interface Actor {
  userId: string;
  requestId?: string | undefined;
}

export const notFound = (what: string) => new AppError('NOT_FOUND', 404, `No such ${what}.`);
export const isUniqueViolation = (error: unknown, constraint?: string): boolean => {
  const cause = (error as { cause?: { code?: string; constraint?: string } }).cause ?? error;
  const { code, constraint: name } = cause as { code?: string; constraint?: string };
  return code === '23505' && (constraint === undefined || name === constraint);
};

/** The categories as a tree, read in one query: the catalogue has hundreds, not millions. */
export interface Tree {
  byId: ReadonlyMap<string, Category>;
  childrenOf(id: string | null): Category[];
  effective(id: string): EffectiveCategory;
}

/** The settings' Quality Control Orders as the rules read them (FG-04). */
export const qcosOf = (value: readonly Readonly<Record<string, unknown>>[]): QcoCategory[] =>
  value.map((r) => ({
    slug: String(r['slug']),
    scheme: r['scheme'] as BisScheme,
    standard: String(r['standard']),
    order: String(r['order']),
  }));

/** The tree; `qcos` are the categories a BIS Quality Control Order covers (FG-04), by slug. */
export function treeOf(rows: readonly Category[], qcos: readonly QcoCategory[] = []): Tree {
  const byId = new Map(rows.map((row) => [row.id, row]));
  return {
    byId,
    childrenOf: (id) =>
      rows
        .filter((row) => row.parentId === id)
        .sort((a, b) => a.position - b.position || a.name.localeCompare(b.name)),
    effective: (id) => effectiveCategory(ancestry(byId, id), qcos),
  };
}

export function createStore({
  db,
  clock,
  settings,
}: {
  db: Db;
  clock: Clock;
  /** The register: the Quality Control Orders in force (FG-04); the shipped list without it. */
  settings?: SettingsReader | undefined;
}) {
  /** `catalogue.bis.qco_categories` in force now. */
  const qcos = () =>
    qcosOf(settings ? settings.at(BIS_QCO_CATEGORIES) : BIS_QCO_CATEGORIES.default);
  const audit = (
    tx: Tx,
    actor: Actor,
    action: string,
    aggregate: { type: string; id: string },
    after: unknown,
  ) =>
    writeAudit(
      tx,
      {
        actor: { type: 'user', id: actor.userId },
        action,
        aggregate,
        after,
        ...(actor.requestId ? { requestId: actor.requestId } : {}),
      },
      clock,
    );

  return {
    db,
    clock,
    audit,

    async tree(tx: Db | Tx = db): Promise<Tree> {
      return treeOf(await tx.select().from(catalogueCategories), qcos());
    },

    productChanged: (tx: Tx, product: Product, actor: Actor) =>
      enqueueEvent(
        tx,
        CatalogueProductChangedV1,
        {
          data: {
            productId: product.id,
            categoryId: product.categoryId,
            status: product.status,
            version: product.version,
          },
          producer: 'core-api',
          ...(actor.requestId ? { requestId: actor.requestId } : {}),
        },
        clock,
      ),

    categoryChanged: (tx: Tx, category: Category, actor: Actor) =>
      enqueueEvent(
        tx,
        CatalogueCategoryChangedV1,
        {
          data: { categoryId: category.id, status: category.status },
          producer: 'core-api',
          ...(actor.requestId ? { requestId: actor.requestId } : {}),
        },
        clock,
      ),
  };
}

export type Store = ReturnType<typeof createStore>;
