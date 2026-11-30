// Service groups and service pages (docs/design/services-and-pages.md): Ops write a service's
// public page in the admin panel and publish it; the site reads published pages of active services
// in active groups (S5). Groups and pages share the `/services/<slug>` space (S4).
import { AppError } from '@platform/kernel';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import type { SettingsReader } from '../settings';
import type { CataloguePorts } from './products';
import {
  catalogueServiceGroups,
  catalogueServicePages,
  catalogueServices,
  catalogueWorkItems,
  type PageFaq,
  type PageStep,
  type ServiceStatus,
} from './schema';
import { PAGE_MAX_FAQS, PAGE_MAX_HIGHLIGHTS, PAGE_MAX_IMAGES, PAGE_MAX_STEPS } from './settings';
import { isUniqueViolation, notFound, type Actor, type Store, type Tx } from './store';

export type ServiceGroup = typeof catalogueServiceGroups.$inferSelect;
export type ServicePage = typeof catalogueServicePages.$inferSelect;

export interface GroupInput {
  code: string;
  name: string;
  slug: string;
  summary?: string | null | undefined;
  imageId?: string | null | undefined;
  position?: number | undefined;
}

export interface GroupChange {
  name?: string | undefined;
  slug?: string | undefined;
  summary?: string | null | undefined;
  imageId?: string | null | undefined;
  position?: number | undefined;
  status?: ServiceStatus | undefined;
}

export interface PageInput {
  slug: string;
  groupCode: string | null;
  headline: string;
  summary: string;
  body: string;
  imageIds: readonly string[];
  highlights: readonly string[];
  steps: readonly PageStep[];
  faqs: readonly PageFaq[];
  seoTitle: string | null;
  seoDescription: string | null;
}

/** A published page as the site lists it. */
export interface PageCard {
  slug: string;
  serviceCode: string;
  name: string;
  headline: string;
  summary: string;
  imageId: string | null;
  groupCode: string | null;
}

/**
 * A page's parts within the limits in force (adaptability.md §7): the database holds up to the
 * ceilings, the settings say how many a page may show; a page saved earlier keeps what it has until
 * it is saved again.
 */
function pageLimitProblems(input: PageInput, settings?: SettingsReader): string[] {
  const at = (setting: typeof PAGE_MAX_IMAGES) => settings?.at(setting) ?? setting.default;
  const parts: [number, typeof PAGE_MAX_IMAGES, string][] = [
    [new Set(input.imageIds).size, PAGE_MAX_IMAGES, 'images'],
    [input.highlights.length, PAGE_MAX_HIGHLIGHTS, 'highlights'],
    [input.steps.length, PAGE_MAX_STEPS, 'steps'],
    [input.faqs.length, PAGE_MAX_FAQS, 'questions'],
  ];
  return parts.flatMap(([count, setting, what]) =>
    count > at(setting) ? [`A service page has at most ${at(setting)} ${what}.`] : [],
  );
}

const slugTaken = () =>
  new AppError('SLUG_TAKEN', 409, 'A group or another service page has this address.');

export function createServicePages(
  store: Store,
  ports: Pick<CataloguePorts, 'publicImages'>,
  settings?: SettingsReader,
) {
  const { db, clock } = store;
  const audit = (tx: Tx, actor: Actor, action: string, type: string, id: string, after: unknown) =>
    store.audit(tx, actor, action, { type, id }, after);

  /**
   * S4: one slug space across groups and pages. Writes that set a slug take this lock, so two at
   * once cannot both see it free; each table's unique index covers itself.
   */
  async function claimSlug(tx: Tx, slug: string, self: { group?: string; page?: string }) {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('catalogue_service_slugs'))`);
    const [group] = await tx
      .select({ code: catalogueServiceGroups.code })
      .from(catalogueServiceGroups)
      .where(eq(catalogueServiceGroups.slug, slug));
    const [page] = await tx
      .select({ code: catalogueServicePages.serviceCode })
      .from(catalogueServicePages)
      .where(eq(catalogueServicePages.slug, slug));
    if ((group && group.code !== self.group) || (page && page.code !== self.page)) {
      throw slugTaken();
    }
  }

  /** Only public catalogue images Media knows (as product images). */
  async function checkImages(ids: readonly string[]) {
    if (ids.length === 0) return;
    const found = new Set((await ports.publicImages(ids)).map((image) => image.id));
    if (ids.some((id) => !found.has(id))) {
      throw new AppError('IMAGE_NOT_PUBLIC', 422, 'Use catalogue images uploaded in Ops.');
    }
  }

  async function lockGroup(tx: Tx, code: string): Promise<ServiceGroup> {
    const [row] = await tx
      .select()
      .from(catalogueServiceGroups)
      .where(eq(catalogueServiceGroups.code, code))
      .for('no key update');
    if (!row) throw notFound('service group');
    return row;
  }

  async function activeGroup(tx: Tx, code: string | null) {
    if (code === null) return;
    const [row] = await tx
      .select({ status: catalogueServiceGroups.status })
      .from(catalogueServiceGroups)
      .where(eq(catalogueServiceGroups.code, code))
      // Held to the end, so an archive cannot slip in between this check and the write.
      .for('share');
    if (!row) throw notFound('service group');
    if (row.status !== 'active') {
      throw new AppError('GROUP_ARCHIVED', 422, 'Choose an active group.');
    }
  }

  async function lockService(tx: Tx, code: string) {
    const [row] = await tx
      .select({ code: catalogueServices.code, status: catalogueServices.status })
      .from(catalogueServices)
      .where(eq(catalogueServices.code, code))
      .for('update');
    if (!row) throw notFound('service');
    return row;
  }

  /** Published pages of active services, as cards, in group then service order. */
  async function cards(where?: ReturnType<typeof eq>): Promise<PageCard[]> {
    const rows = await db
      .select({
        slug: catalogueServicePages.slug,
        serviceCode: catalogueServicePages.serviceCode,
        name: catalogueServices.name,
        headline: catalogueServicePages.headline,
        summary: catalogueServicePages.summary,
        imageIds: catalogueServicePages.imageIds,
        groupCode: catalogueServicePages.groupCode,
      })
      .from(catalogueServicePages)
      .innerJoin(catalogueServices, eq(catalogueServices.code, catalogueServicePages.serviceCode))
      .where(
        and(
          eq(catalogueServicePages.status, 'published'),
          eq(catalogueServices.status, 'active'),
          where,
        ),
      )
      .orderBy(asc(catalogueServices.position), asc(catalogueServices.name));
    return rows.map(({ imageIds, ...card }) => ({ ...card, imageId: imageIds[0] ?? null }));
  }

  const activeGroups = () =>
    db
      .select()
      .from(catalogueServiceGroups)
      .where(eq(catalogueServiceGroups.status, 'active'))
      .orderBy(asc(catalogueServiceGroups.position), asc(catalogueServiceGroups.name));

  return {
    groups: (): Promise<ServiceGroup[]> =>
      db
        .select()
        .from(catalogueServiceGroups)
        .orderBy(asc(catalogueServiceGroups.position), asc(catalogueServiceGroups.name)),

    async createGroup(input: GroupInput, actor: Actor): Promise<ServiceGroup> {
      await checkImages(input.imageId ? [input.imageId] : []);
      const now = clock.now();
      try {
        return await db.transaction(async (tx) => {
          await claimSlug(tx, input.slug, {});
          const [last] = await tx
            .select({ position: sql<number>`coalesce(max(${catalogueServiceGroups.position}), 0)` })
            .from(catalogueServiceGroups);
          const [row] = await tx
            .insert(catalogueServiceGroups)
            .values({
              code: input.code,
              name: input.name.trim(),
              slug: input.slug,
              summary: input.summary?.trim() || null,
              imageId: input.imageId ?? null,
              position: input.position ?? Number(last?.position ?? 0) + 10,
              status: 'active',
              createdBy: actor.userId,
              createdAt: now,
              updatedAt: now,
            })
            .returning();
          await audit(
            tx,
            actor,
            'catalogue.service_group.created',
            'catalogue_service_group',
            input.code,
            row,
          );
          return row as ServiceGroup;
        });
      } catch (error) {
        if (isUniqueViolation(error, 'catalogue_service_groups_pkey')) {
          throw new AppError('CONFLICT', 409, `A group with code ${input.code} exists.`);
        }
        if (isUniqueViolation(error)) throw slugTaken();
        throw error;
      }
    },

    async updateGroup(code: string, change: GroupChange, actor: Actor): Promise<ServiceGroup> {
      if (change.imageId) await checkImages([change.imageId]);
      return db.transaction(async (tx) => {
        // The slug lock first, as savePage takes it, so the two never wait on each other.
        if (change.slug !== undefined) await claimSlug(tx, change.slug, { group: code });
        await lockGroup(tx, code);
        const [row] = await tx
          .update(catalogueServiceGroups)
          .set({
            ...(change.name !== undefined ? { name: change.name.trim() } : {}),
            ...(change.slug !== undefined ? { slug: change.slug } : {}),
            ...(change.summary !== undefined ? { summary: change.summary?.trim() || null } : {}),
            ...(change.imageId !== undefined ? { imageId: change.imageId } : {}),
            ...(change.position !== undefined ? { position: change.position } : {}),
            ...(change.status !== undefined ? { status: change.status } : {}),
            updatedAt: clock.now(),
          })
          .where(eq(catalogueServiceGroups.code, code))
          .returning();
        await audit(
          tx,
          actor,
          'catalogue.service_group.updated',
          'catalogue_service_group',
          code,
          change,
        );
        return row as ServiceGroup;
      });
    },

    async page(serviceCode: string): Promise<ServicePage> {
      const [row] = await db
        .select()
        .from(catalogueServicePages)
        .where(eq(catalogueServicePages.serviceCode, serviceCode));
      if (!row) throw notFound('service page');
      return row;
    },

    /** Writes the page: a new one is a draft; a published one stays published (§3). */
    async savePage(serviceCode: string, input: PageInput, actor: Actor): Promise<ServicePage> {
      const problems = pageLimitProblems(input, settings);
      if (problems.length > 0) {
        throw new AppError('PAGE_INVALID', 422, problems[0]!, { problems });
      }
      await checkImages(input.imageIds);
      const now = clock.now();
      const content = {
        slug: input.slug,
        groupCode: input.groupCode,
        headline: input.headline.trim(),
        summary: input.summary.trim(),
        body: input.body.trim(),
        imageIds: [...new Set(input.imageIds)],
        highlights: input.highlights.map((h) => h.trim()),
        steps: input.steps.map((s) => ({ title: s.title.trim(), text: s.text.trim() })),
        faqs: input.faqs.map((f) => ({ question: f.question.trim(), answer: f.answer.trim() })),
        seoTitle: input.seoTitle?.trim() || null,
        seoDescription: input.seoDescription?.trim() || null,
        updatedBy: actor.userId,
        updatedAt: now,
      };
      try {
        return await db.transaction(async (tx) => {
          await lockService(tx, serviceCode);
          await claimSlug(tx, input.slug, { page: serviceCode });
          await activeGroup(tx, input.groupCode);
          const [row] = await tx
            .insert(catalogueServicePages)
            .values({
              serviceCode,
              ...content,
              status: 'draft',
              createdBy: actor.userId,
              createdAt: now,
            })
            .onConflictDoUpdate({ target: catalogueServicePages.serviceCode, set: content })
            .returning();
          await audit(tx, actor, 'catalogue.service_page.saved', 'catalogue_service', serviceCode, {
            slug: input.slug,
            groupCode: input.groupCode,
            status: row?.status,
          });
          return row as ServicePage;
        });
      } catch (error) {
        if (isUniqueViolation(error)) throw slugTaken();
        throw error;
      }
    },

    /** S5: only an active service's page goes live. */
    async setPagePublished(serviceCode: string, publish: boolean, actor: Actor) {
      return db.transaction(async (tx) => {
        const service = await lockService(tx, serviceCode);
        const [current] = await tx
          .select()
          .from(catalogueServicePages)
          .where(eq(catalogueServicePages.serviceCode, serviceCode))
          .for('update');
        if (!current) throw notFound('service page');
        if (publish && service.status !== 'active') {
          throw new AppError('SERVICE_ARCHIVED', 409, 'Activate the service before publishing.');
        }
        if (publish && current.groupCode) await activeGroup(tx, current.groupCode);
        const now = clock.now();
        const [row] = await tx
          .update(catalogueServicePages)
          .set({
            status: publish ? 'published' : 'draft',
            publishedAt: publish ? (current.publishedAt ?? now) : current.publishedAt,
            updatedBy: actor.userId,
            updatedAt: now,
          })
          .where(eq(catalogueServicePages.serviceCode, serviceCode))
          .returning();
        const action = publish ? 'published' : 'unpublished';
        await audit(
          tx,
          actor,
          `catalogue.service_page.${action}`,
          'catalogue_service',
          serviceCode,
          {
            slug: current.slug,
          },
        );
        return row as ServicePage;
      });
    },

    /**
     * The site's services index: active groups in order with their published pages; pages
     * without an active group come after as `ungrouped` (§7).
     */
    async publicIndex() {
      const [groups, all] = await Promise.all([activeGroups(), cards()]);
      const live = new Set(groups.map((g) => g.code));
      return {
        groups: groups.map((group) => ({
          group,
          pages: all.filter((c) => c.groupCode === group.code),
        })),
        ungrouped: all.filter((c) => c.groupCode === null || !live.has(c.groupCode)),
      };
    },

    async publicGroup(slug: string) {
      const [group] = await db
        .select()
        .from(catalogueServiceGroups)
        .where(
          and(eq(catalogueServiceGroups.slug, slug), eq(catalogueServiceGroups.status, 'active')),
        );
      if (!group) throw notFound('service group');
      return { group, pages: await cards(eq(catalogueServicePages.groupCode, group.code)) };
    },

    /** S5: one published page of an active service, with its live work items and group. */
    async publicPage(slug: string) {
      const [row] = await db
        .select({ page: catalogueServicePages, service: catalogueServices })
        .from(catalogueServicePages)
        .innerJoin(catalogueServices, eq(catalogueServices.code, catalogueServicePages.serviceCode))
        .where(
          and(
            eq(catalogueServicePages.slug, slug),
            eq(catalogueServicePages.status, 'published'),
            eq(catalogueServices.status, 'active'),
          ),
        );
      if (!row) throw notFound('service page');
      const [workItems, groups] = await Promise.all([
        db
          .select()
          .from(catalogueWorkItems)
          .where(
            and(
              eq(catalogueWorkItems.serviceCode, row.service.code),
              eq(catalogueWorkItems.status, 'active'),
            ),
          )
          .orderBy(asc(catalogueWorkItems.position), asc(catalogueWorkItems.name)),
        row.page.groupCode
          ? db
              .select()
              .from(catalogueServiceGroups)
              .where(
                and(
                  inArray(catalogueServiceGroups.code, [row.page.groupCode]),
                  eq(catalogueServiceGroups.status, 'active'),
                ),
              )
          : Promise.resolve([] as ServiceGroup[]),
      ]);
      return { ...row, workItems, group: groups[0] ?? null };
    },

    /** Images by id for the public reads: ready ones only. */
    images: async (ids: readonly string[]) =>
      (await ports.publicImages([...new Set(ids)])).filter((image) => image.ready),
  };
}

export type ServicePages = ReturnType<typeof createServicePages>;
