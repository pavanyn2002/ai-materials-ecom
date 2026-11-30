// The category tree (docs/design/catalogue.md §2, §3): schemas and compliance rules per level,
// leaf-only products and at most three levels (I6). Creating a child locks its parent, which a
// product write holds a share lock on, so a category never gains both a child and a product.
import { AppError, newId } from '@platform/kernel';
import { and, eq, inArray } from 'drizzle-orm';
import {
  definitionProblems,
  MAX_DEPTH,
  ancestry,
  type AttributeDef,
  type BisScheme,
} from './rules';
import {
  catalogueCategories,
  cataloguePackages,
  catalogueProducts,
  type CategoryStatus,
} from './schema';
import {
  isUniqueViolation,
  notFound,
  type Actor,
  type Category,
  type Store,
  type Tree,
  type Tx,
} from './store';
import { regroup, subtreeIds } from './spec-groups';

export interface CategoryInput {
  slug: string;
  name: string;
  position: number;
  attributes: AttributeDef[];
  legalMetrology: boolean;
  bisScheme: BisScheme | null;
  bisStandard: string | null;
  /** The attributes that make its products interchangeable (alternatives.md §2). */
  specKeys?: readonly string[] | undefined;
  /** The quick-job package installing its products (installation.md §2); kept if absent. */
  installationPackageId?: string | null | undefined;
}

/** A category's interchangeable attributes are among those it has, its own or inherited. */
function checkSpecKeys(keys: readonly string[], available: readonly string[]) {
  const unknown = keys.filter((k) => !available.includes(k));
  if (unknown.length > 0) {
    throw new AppError(
      'SPEC_KEYS_INVALID',
      422,
      `This category has no attribute ${unknown.join(', ')} to match products on.`,
    );
  }
}

/** installation.md §2: a category's installation is a quick-job package (it has a length). */
async function checkInstallation(tx: Tx, packageId: string | null | undefined) {
  if (!packageId) return;
  const [pkg] = await tx
    .select({ jobMinutes: cataloguePackages.jobMinutes })
    .from(cataloguePackages)
    .where(eq(cataloguePackages.id, packageId));
  if (!pkg || pkg.jobMinutes === null) {
    throw new AppError(
      'INSTALLATION_PACKAGE_INVALID',
      422,
      'Choose a package booked as a quick job for the installation.',
    );
  }
}

const slugTaken = () => new AppError('SLUG_TAKEN', 409, 'Another category has this slug.');

/** Every key defined below `id`, which `id` itself may not define (I6). */
function descendantKeys(tree: Tree, id: string): string[] {
  return tree
    .childrenOf(id)
    .flatMap((child) => [...child.attributes.map((a) => a.key), ...descendantKeys(tree, child.id)]);
}

function checkDefinitions(input: CategoryInput, reserved: Iterable<string>) {
  if ((input.bisScheme === null) !== (input.bisStandard === null)) {
    throw new AppError('CATEGORY_INVALID', 422, 'Give both the BIS scheme and its standard.');
  }
  const problems = definitionProblems(input.attributes, new Set(reserved));
  if (problems.length > 0) {
    throw new AppError('CATEGORY_INVALID', 422, problems[0]?.message ?? 'Invalid.', { problems });
  }
}

const auditView = (c: Category) => ({
  parentId: c.parentId,
  slug: c.slug,
  name: c.name,
  position: c.position,
  status: c.status,
  attributes: c.attributes,
  legalMetrology: c.legalMetrology,
  bisScheme: c.bisScheme,
  bisStandard: c.bisStandard,
  installationPackageId: c.installationPackageId,
});

export function createCategoryService(store: Store) {
  const { db, clock } = store;

  async function lock(tx: Tx, id: string): Promise<Category> {
    const [row] = await tx
      .select()
      .from(catalogueCategories)
      .where(eq(catalogueCategories.id, id))
      .for('update');
    if (!row) throw notFound('category');
    return row;
  }

  async function record(tx: Tx, action: string, row: Category, actor: Actor) {
    await store.audit(
      tx,
      actor,
      action,
      { type: 'catalogue_category', id: row.id },
      auditView(row),
    );
    await store.categoryChanged(tx, row, actor);
    return row;
  }

  async function uniqueSlug<T>(write: () => Promise<T>): Promise<T> {
    try {
      return await write();
    } catch (error) {
      if (isUniqueViolation(error)) throw slugTaken();
      throw error;
    }
  }

  /** The parent may take a child: active, not too deep, and holding no products (I6). */
  async function checkParent(tx: Tx, parentId: string): Promise<Tree> {
    const parent = await lock(tx, parentId);
    const tree = await store.tree(tx);
    if (parent.status !== 'active') {
      throw new AppError('CATEGORY_ARCHIVED', 409, 'The parent category is archived.');
    }
    if (ancestry(tree.byId, parentId).length >= MAX_DEPTH) {
      throw new AppError('CATEGORY_TOO_DEEP', 422, `Categories nest at most ${MAX_DEPTH} deep.`);
    }
    const [product] = await tx
      .select({ id: catalogueProducts.id })
      .from(catalogueProducts)
      .where(eq(catalogueProducts.categoryId, parentId))
      .limit(1);
    if (product) {
      throw new AppError('CATEGORY_HAS_PRODUCTS', 409, 'Products live in leaf categories only.');
    }
    return tree;
  }

  return {
    list: () => store.tree(),

    async create(parentId: string | null, input: CategoryInput, actor: Actor): Promise<Category> {
      return uniqueSlug(() =>
        db.transaction(async (tx) => {
          const tree = parentId ? await checkParent(tx, parentId) : undefined;
          const inherited = parentId && tree ? tree.effective(parentId).attributes : [];
          checkDefinitions(
            input,
            inherited.map((a) => a.key),
          );
          await checkInstallation(tx, input.installationPackageId);
          const specKeys = [...new Set(input.specKeys ?? [])];
          checkSpecKeys(
            specKeys,
            [...inherited, ...input.attributes].map((a) => a.key),
          );
          const now = clock.now();
          const [row] = await tx
            .insert(catalogueCategories)
            .values({
              id: newId('cat'),
              parentId,
              status: 'active',
              ...input,
              specKeys,
              createdBy: actor.userId,
              createdAt: now,
              updatedAt: now,
            })
            .returning();
          return record(tx, 'catalogue.category.created', row as Category, actor);
        }),
      );
    },

    async update(id: string, input: CategoryInput, actor: Actor): Promise<Category> {
      return uniqueSlug(() =>
        db.transaction(async (tx) => {
          const current = await lock(tx, id);
          const tree = await store.tree(tx);
          const inherited = current.parentId ? tree.effective(current.parentId).attributes : [];
          checkDefinitions(input, [...inherited.map((a) => a.key), ...descendantKeys(tree, id)]);
          const keys = [...inherited, ...input.attributes].map((a) => a.key);
          // Kept keys whose attribute has gone since are dropped, not refused (alternatives.md §4).
          const specKeys = [
            ...new Set(input.specKeys ?? current.specKeys.filter((k) => keys.includes(k))),
          ];
          checkSpecKeys(specKeys, keys);
          await checkInstallation(tx, input.installationPackageId);
          const [row] = await tx
            .update(catalogueCategories)
            .set({ ...input, specKeys, updatedAt: clock.now() })
            .where(eq(catalogueCategories.id, id))
            .returning();
          // Its products' groups follow its keys and attributes (alternatives.md §3).
          const after = await store.tree(tx);
          const products = await tx
            .select({ id: catalogueProducts.id })
            .from(catalogueProducts)
            .where(inArray(catalogueProducts.categoryId, subtreeIds(after, id)));
          await regroup(
            tx,
            after,
            products.map((p) => p.id),
          );
          return record(tx, 'catalogue.category.updated', row as Category, actor);
        }),
      );
    },

    /** Archive when nothing active hangs below; restore under an active parent (§3). */
    async setStatus(id: string, status: CategoryStatus, actor: Actor): Promise<Category> {
      return db.transaction(async (tx) => {
        const current = await lock(tx, id);
        if (current.status === status) return current;
        const tree = await store.tree(tx);
        if (status === 'archived') {
          const activeChild = tree.childrenOf(id).some((c) => c.status === 'active');
          const [activeProduct] = await tx
            .select({ id: catalogueProducts.id })
            .from(catalogueProducts)
            .where(
              and(eq(catalogueProducts.categoryId, id), eq(catalogueProducts.status, 'active')),
            )
            .limit(1);
          if (activeChild || activeProduct) {
            throw new AppError(
              'CATEGORY_IN_USE',
              409,
              'Archive its active children and products first.',
            );
          }
        } else if (current.parentId && tree.byId.get(current.parentId)?.status !== 'active') {
          throw new AppError('CATEGORY_ARCHIVED', 409, 'Restore the parent category first.');
        }
        const [row] = await tx
          .update(catalogueCategories)
          .set({ status, updatedAt: clock.now() })
          .where(eq(catalogueCategories.id, id))
          .returning();
        return record(tx, 'catalogue.category.status_changed', row as Category, actor);
      });
    },
  };
}

export type CategoryService = ReturnType<typeof createCategoryService>;
