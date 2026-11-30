// Services and work items (docs/design/catalogue.md §2, slice B): what vendors are hired for, and
// the billable lines that quotes (R1-20), rate cards and packages (R1-26) are built from.
import { AppError, newId } from '@platform/kernel';
import { and, asc, eq, inArray } from 'drizzle-orm';
import type { SettingsReader } from '../settings';
import type { CataloguePorts } from './products';
import { assertWarrantyTerms, type WarrantyTermsInput, type WorkUnit } from './rules';
import {
  catalogueServicePages,
  catalogueServices,
  catalogueWorkItems,
  type ServiceStatus,
} from './schema';
import { WARRANTY_MAX_MONTHS } from './settings';
import { isUniqueViolation, notFound, type Actor, type Store, type Tx } from './store';

export type Service = typeof catalogueServices.$inferSelect;
export type WorkItem = typeof catalogueWorkItems.$inferSelect;

export interface ServiceInput extends WarrantyTermsInput {
  name: string;
  trade: string;
  sacCode: string;
  description: string;
  position: number;
}

export interface WorkItemInput {
  name: string;
  unit: WorkUnit;
  description: string;
  includesMaterials: boolean;
  position: number;
}

export function createServiceCatalogue(
  store: Store,
  ports: Pick<CataloguePorts, 'gstRate' | 'activeTrade'>,
  settings?: SettingsReader,
) {
  const { db, clock } = store;

  /**
   * I9: a service names an active trade (services-and-pages.md S3; one it already has may since
   * have been archived) and a SAC code Pricing can tax.
   */
  async function check(input: ServiceInput, currentTrade?: string) {
    assertWarrantyTerms(input, settings?.at(WARRANTY_MAX_MONTHS) ?? WARRANTY_MAX_MONTHS.default);
    if (input.trade !== currentTrade && !(await ports.activeTrade(input.trade))) {
      throw new AppError('SERVICE_INVALID', 422, `No active trade "${input.trade}".`);
    }
    if (!(await ports.gstRate(input.sacCode, clock.now()))) {
      throw new AppError('SAC_RATE_MISSING', 422, `No GST rate for SAC ${input.sacCode}.`);
    }
  }

  async function lockService(tx: Tx, code: string): Promise<Service> {
    const [row] = await tx
      .select()
      .from(catalogueServices)
      .where(eq(catalogueServices.code, code))
      .for('update');
    if (!row) throw notFound('service');
    return row;
  }

  const audit = (tx: Tx, actor: Actor, action: string, id: string, after: unknown) =>
    store.audit(tx, actor, action, { type: 'catalogue_service', id }, after);

  async function unique<T>(write: () => Promise<T>, message: string): Promise<T> {
    try {
      return await write();
    } catch (error) {
      if (isUniqueViolation(error)) throw new AppError('CONFLICT', 409, message);
      throw error;
    }
  }

  return {
    /** Work items by id, for rate cards and quote templates (templates.md §4, §6). */
    workItems: (ids: readonly string[]) =>
      ids.length === 0
        ? Promise.resolve([] as WorkItem[])
        : db
            .select()
            .from(catalogueWorkItems)
            .where(inArray(catalogueWorkItems.id, [...ids])),

    async service(code: string): Promise<Service | undefined> {
      const [row] = await db
        .select()
        .from(catalogueServices)
        .where(eq(catalogueServices.code, code));
      return row;
    },

    /**
     * A service's categories for its commission scopes (pricing.md §6): its group, the heading
     * Ops list it under (services-and-pages.md §2), the only level services have; none without
     * one. Read at the release, as the rules are.
     */
    async categoryPath(code: string): Promise<string[]> {
      const [row] = await db
        .select({ groupCode: catalogueServicePages.groupCode })
        .from(catalogueServicePages)
        .where(eq(catalogueServicePages.serviceCode, code));
      return row?.groupCode ? [row.groupCode] : [];
    },

    async listServices() {
      const [services, items] = await Promise.all([
        db.select().from(catalogueServices).orderBy(asc(catalogueServices.position)),
        db
          .select()
          .from(catalogueWorkItems)
          .orderBy(asc(catalogueWorkItems.position), asc(catalogueWorkItems.name)),
      ]);
      return services.map((service) => ({
        service,
        workItems: items.filter((item) => item.serviceCode === service.code),
      }));
    },

    async createService(code: string, input: ServiceInput, actor: Actor): Promise<Service> {
      await check(input);
      return unique(
        () =>
          db.transaction(async (tx) => {
            const now = clock.now();
            const [row] = await tx
              .insert(catalogueServices)
              .values({
                code,
                ...input,
                status: 'active',
                createdBy: actor.userId,
                createdAt: now,
                updatedAt: now,
              })
              .returning();
            await audit(tx, actor, 'catalogue.service.created', code, row);
            return row as Service;
          }),
        `A service with code ${code} exists.`,
      );
    },

    async updateService(code: string, input: ServiceInput, actor: Actor): Promise<Service> {
      return db.transaction(async (tx) => {
        const current = await lockService(tx, code);
        await check(input, current.trade);
        const [row] = await tx
          .update(catalogueServices)
          .set({ ...input, updatedAt: clock.now() })
          .where(eq(catalogueServices.code, code))
          .returning();
        await audit(tx, actor, 'catalogue.service.updated', code, row);
        return row as Service;
      });
    },

    /** Archive once its work items are archived; restore any time. */
    async setServiceStatus(code: string, status: ServiceStatus, actor: Actor) {
      return db.transaction(async (tx) => {
        const current = await lockService(tx, code);
        if (current.status === status) return current;
        if (status === 'archived') {
          const [active] = await tx
            .select({ id: catalogueWorkItems.id })
            .from(catalogueWorkItems)
            .where(
              and(
                eq(catalogueWorkItems.serviceCode, code),
                eq(catalogueWorkItems.status, 'active'),
              ),
            )
            .limit(1);
          if (active) {
            throw new AppError('SERVICE_IN_USE', 409, 'Archive its work items first.');
          }
        }
        const [row] = await tx
          .update(catalogueServices)
          .set({ status, updatedAt: clock.now() })
          .where(eq(catalogueServices.code, code))
          .returning();
        await audit(tx, actor, 'catalogue.service.status_changed', code, { status });
        return row as Service;
      });
    },

    async createWorkItem(code: string, input: WorkItemInput, actor: Actor): Promise<WorkItem> {
      return unique(
        () =>
          db.transaction(async (tx) => {
            const service = await lockService(tx, code);
            if (service.status !== 'active') {
              throw new AppError('SERVICE_ARCHIVED', 409, 'The service is archived.');
            }
            const now = clock.now();
            const [row] = await tx
              .insert(catalogueWorkItems)
              .values({
                id: newId('wki'),
                serviceCode: code,
                ...input,
                status: 'active',
                createdBy: actor.userId,
                createdAt: now,
                updatedAt: now,
              })
              .returning();
            const item = row as WorkItem;
            await audit(tx, actor, 'catalogue.work_item.created', item.id, item);
            return item;
          }),
        'The service already has a work item with this name.',
      );
    },

    /** The unit and whether materials are included never change: rate cards price by them. */
    async updateWorkItem(
      id: string,
      input: Omit<WorkItemInput, 'unit' | 'includesMaterials'> & { status: ServiceStatus },
      actor: Actor,
    ): Promise<WorkItem> {
      return unique(
        () =>
          db.transaction(async (tx) => {
            const [current] = await tx
              .select()
              .from(catalogueWorkItems)
              .where(eq(catalogueWorkItems.id, id))
              .for('update');
            if (!current) throw notFound('work item');
            if (input.status === 'active') {
              const service = await lockService(tx, current.serviceCode);
              if (service.status !== 'active') {
                throw new AppError('SERVICE_ARCHIVED', 409, 'The service is archived.');
              }
            }
            const [row] = await tx
              .update(catalogueWorkItems)
              .set({ ...input, updatedAt: clock.now() })
              .where(eq(catalogueWorkItems.id, id))
              .returning();
            const item = row as WorkItem;
            await audit(tx, actor, 'catalogue.work_item.updated', id, item);
            return item;
          }),
        'The service already has a work item with this name.',
      );
    },
  };
}

export type ServiceCatalogue = ReturnType<typeof createServiceCatalogue>;
