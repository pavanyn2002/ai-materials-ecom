// The support desk (docs/design/support.md). Wired by the composition root (app.ts, R3-41); moved
// here from app.ts unchanged.
import type { ZodApp } from '@platform/http';
import type { Db } from '@platform/outbox';
import { eq } from 'drizzle-orm';
import { aftersalesServiceRequests } from './modules/aftersales';
import { createSupport, registerSupportRoutes, type SupportPorts } from './modules/support';
import { later, type Wiring } from './module-bag';
import type { MaterialsLinks, ProjectsLinks } from './editions/links';

/**
 * S2 and S5 (support.md §6): whose a subject is, where it is, and raising an issue, each asked of
 * the product that owns the subject (editions.md §4.2). With a product off its records are not
 * found, so a link to one is refused as any unknown record is (L18).
 */
export function supportPorts(
  db: Db,
  work: ProjectsLinks['support'],
  goods: MaterialsLinks['support'],
): SupportPorts {
  return {
    // Where linked work is (cities.md C7), read by the modules that own it.
    placeOf: (subject) =>
      'projectId' in subject
        ? work.placeOfProject(subject.projectId)
        : 'quickJobId' in subject
          ? work.placeOfQuickJob(subject.quickJobId)
          : goods.placeOfOrder(subject.orderId),
    projectCustomer: (id) => work.projectCustomer(id),
    milestoneProject: (id) => work.milestoneProject(id),
    quickJobCustomer: (id) => work.quickJobCustomer(id),
    orderCustomer: (id) => goods.orderCustomer(id),
    serviceRequestCustomer: async (id) =>
      (
        await db
          .select({ c: aftersalesServiceRequests.customerId })
          .from(aftersalesServiceRequests)
          .where(eq(aftersalesServiceRequests.id, id))
      )[0]?.c,
    raiseIssue: (subject, text, actor) => work.raiseIssue(subject, text, actor),
  };
}

/** What supportCore adds to the module bag. */
export interface SupportCoreModules {
  support: ReturnType<typeof createSupport>;
}

export function supportCore({ deps, m }: Wiring): SupportCoreModules {
  const support = createSupport({
    db: deps.db,
    clock: deps.clock,
    ai: m.ai.drafts,
    settings: deps.settings,
    ports: supportPorts(
      deps.db,
      later(() => m.projectsLinks.support),
      later(() => m.materialsLinks.support),
    ),
  });
  return {
    support,
  };
}

export function supportRoutes(app: ZodApp, { m }: Wiring): void {
  // Support desk (docs/design/support.md §4).
  registerSupportRoutes(app, m.support);
}
