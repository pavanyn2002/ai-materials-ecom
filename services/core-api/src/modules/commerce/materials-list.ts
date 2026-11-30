// A contracted project's materials list (docs/design/materials-orders.md Q1): the customer, the
// contracted vendor and Ops add, change and remove catalogue variants with quantities; the
// customer orders from it. Each change is audited.
import { AppError, newId, type Clock } from '@platform/kernel';
import type { Db } from '@platform/outbox';
import { and, asc, eq, inArray, notInArray } from 'drizzle-orm';
import type { CommercePorts, ProjectFacts } from './ports';
import type { SettingsReader } from '../settings';
import { materialsListItems, materialsOrders, type ListItem } from './schema';
import { LINE_QUANTITY, LIST_ITEMS } from './settings';
import { orderStore, type Actor } from './store';

/** Who is reading or editing the list. */
export type ListEditor =
  { kind: 'customer'; userId: string } | { kind: 'vendor'; orgId: string } | { kind: 'staff' };

/** Orders that hold or held the goods: counted as ordered. */
const NOT_ORDERED = ['cancelled', 'refunding', 'refunded'] as const;

const notFound = () => new AppError('NOT_FOUND', 404, 'No such project.');

export function createMaterialsList(deps: {
  db: Db;
  clock: Clock;
  ports: CommercePorts;
  settings: SettingsReader;
}) {
  const { db, clock, ports } = deps;
  const { audit } = orderStore(db, clock);

  /** P1 for lists: the customer's own project, the contracted vendor's, or any for Ops. */
  async function projectFor(projectId: string, who: ListEditor): Promise<ProjectFacts> {
    const project = await ports.project(projectId);
    if (!project) throw notFound();
    if (who.kind === 'customer' && project.customerId !== who.userId) throw notFound();
    if (
      who.kind === 'vendor' &&
      (project.vendorOrgId !== who.orgId || !['contracted', 'completed'].includes(project.status))
    ) {
      throw notFound();
    }
    return project;
  }

  /** Q1: a list belongs to an accepted quote or package, so only to a contracted project. */
  async function editable(projectId: string, who: ListEditor): Promise<ProjectFacts> {
    const project = await projectFor(projectId, who);
    if (project.status !== 'contracted') {
      throw new AppError(
        'PROJECT_NOT_CONTRACTED',
        409,
        'Materials are listed for a contracted project.',
      );
    }
    return project;
  }

  async function item(projectId: string, itemId: string): Promise<ListItem> {
    const [row] = await db
      .select()
      .from(materialsListItems)
      .where(
        and(
          eq(materialsListItems.id, itemId),
          eq(materialsListItems.projectId, projectId),
          eq(materialsListItems.status, 'open'),
        ),
      );
    if (!row) throw new AppError('NOT_FOUND', 404, 'No such line on the list.');
    return row;
  }

  const editorOf = (who: ListEditor, actor: Actor) => ({
    kind: who.kind,
    id: who.kind === 'vendor' ? who.orgId : actor.id,
  });

  const checkQuantity = (quantity: number) => {
    const lineMax = deps.settings.at(LINE_QUANTITY);
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > lineMax) {
      throw new AppError('QUANTITY_INVALID', 422, `Quantities are 1 to ${lineMax}.`);
    }
  };

  return {
    projectFor,

    async items(projectId: string): Promise<ListItem[]> {
      return db
        .select()
        .from(materialsListItems)
        .where(
          and(eq(materialsListItems.projectId, projectId), eq(materialsListItems.status, 'open')),
        )
        .orderBy(asc(materialsListItems.createdAt));
    },

    /** How much of each list line live orders hold or delivered. */
    async ordered(projectId: string): Promise<Map<string, number>> {
      const rows = await db
        .select({ lines: materialsOrders.lines })
        .from(materialsOrders)
        .where(
          and(
            eq(materialsOrders.projectId, projectId),
            notInArray(materialsOrders.status, [...NOT_ORDERED]),
          ),
        );
      const out = new Map<string, number>();
      for (const line of rows.flatMap((r) => r.lines)) {
        if (line.listItemId)
          out.set(line.listItemId, (out.get(line.listItemId) ?? 0) + line.quantity);
      }
      return out;
    },

    async byIds(projectId: string, ids: readonly string[]): Promise<ListItem[]> {
      if (ids.length === 0) return [];
      return db
        .select()
        .from(materialsListItems)
        .where(
          and(
            eq(materialsListItems.projectId, projectId),
            eq(materialsListItems.status, 'open'),
            inArray(materialsListItems.id, [...ids]),
          ),
        );
    },

    async add(
      projectId: string,
      who: ListEditor,
      input: { variantId: string; quantity: number; note?: string | undefined },
      actor: Actor,
    ): Promise<ListItem> {
      await editable(projectId, who);
      checkQuantity(input.quantity);
      const [variant] = await ports.variants([input.variantId]);
      if (!variant?.sellable) {
        throw new AppError('VARIANT_NOT_FOUND', 422, 'Choose a product on sale.');
      }
      const now = clock.now();
      const by = editorOf(who, actor);
      try {
        return await db.transaction(async (tx) => {
          const open = await tx
            .select({ id: materialsListItems.id })
            .from(materialsListItems)
            .where(
              and(
                eq(materialsListItems.projectId, projectId),
                eq(materialsListItems.status, 'open'),
              ),
            );
          const most = deps.settings.at(LIST_ITEMS);
          if (open.length >= most) {
            throw new AppError('LIST_FULL', 422, `A list has at most ${most} lines.`);
          }
          const [row] = await tx
            .insert(materialsListItems)
            .values({
              id: newId('mli'),
              projectId,
              variantId: input.variantId,
              quantity: input.quantity,
              note: input.note ?? null,
              addedByKind: by.kind,
              addedBy: by.id,
              status: 'open',
              createdAt: now,
              updatedAt: now,
            })
            .returning();
          await audit(
            tx,
            actor,
            'commerce.list_item.added',
            { type: 'list_item', id: row!.id },
            {
              projectId,
              variantId: input.variantId,
              quantity: input.quantity,
              by: by.kind,
            },
          );
          return row!;
        });
      } catch (error) {
        const code = (
          (error as { cause?: { code?: string } }).cause ?? (error as { code?: string })
        ).code;
        if (code === '23505') {
          throw new AppError(
            'ALREADY_LISTED',
            409,
            'This product is on the list; change its line.',
          );
        }
        throw error;
      }
    },

    async update(
      projectId: string,
      itemId: string,
      who: ListEditor,
      input: { quantity?: number | undefined; note?: string | null | undefined },
      actor: Actor,
    ): Promise<ListItem> {
      await editable(projectId, who);
      const current = await item(projectId, itemId);
      if (input.quantity !== undefined) checkQuantity(input.quantity);
      return db.transaction(async (tx) => {
        const [row] = await tx
          .update(materialsListItems)
          .set({
            ...(input.quantity !== undefined ? { quantity: input.quantity } : {}),
            ...(input.note !== undefined ? { note: input.note } : {}),
            updatedAt: clock.now(),
          })
          .where(eq(materialsListItems.id, current.id))
          .returning();
        await audit(
          tx,
          actor,
          'commerce.list_item.changed',
          { type: 'list_item', id: itemId },
          {
            from: current.quantity,
            quantity: row!.quantity,
            by: who.kind,
          },
        );
        return row!;
      });
    },

    async remove(projectId: string, itemId: string, who: ListEditor, actor: Actor) {
      await editable(projectId, who);
      const current = await item(projectId, itemId);
      await db.transaction(async (tx) => {
        await tx
          .update(materialsListItems)
          .set({ status: 'removed', updatedAt: clock.now() })
          .where(eq(materialsListItems.id, current.id));
        await audit(
          tx,
          actor,
          'commerce.list_item.removed',
          { type: 'list_item', id: itemId },
          {
            by: who.kind,
          },
        );
      });
    },
  };
}

export type MaterialsList = ReturnType<typeof createMaterialsList>;
