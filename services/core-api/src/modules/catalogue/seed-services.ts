// Starter services for synthetic data (the demo seed; catalogue.md §2): a fresh database has
// trades but no service, so a customer has nothing to ask for (SERVICE_UNAVAILABLE). Each one is
// made through the service catalogue's own functions, so its checks run: an active trade and a
// SAC code Pricing can tax. A service whose code exists, in any state, is left alone, with the
// work items it has: Ops may have changed or archived it since.
import type { WorkUnit } from './rules';
import type { ServiceCatalogue } from './services';

export interface SeedService {
  code: string;
  name: string;
  trade: string;
  sacCode: string;
  description: string;
  workItems: readonly { name: string; unit: WorkUnit; includesMaterials: boolean }[];
}

/** Positions step by ten, as the seeded trades and categories do, so Ops can place one between. */
const POSITION_STEP = 10;

/** Creates the services that are missing, by code, with their work items; returns how many. */
export async function seedServices(
  services: Pick<ServiceCatalogue, 'service' | 'createService' | 'createWorkItem'>,
  list: readonly SeedService[],
  actor: { userId: string },
): Promise<number> {
  let created = 0;
  for (const [index, { code, workItems, ...service }] of list.entries()) {
    if (await services.service(code)) continue;
    await services.createService(
      code,
      { ...service, position: (index + 1) * POSITION_STEP },
      actor,
    );
    for (const [itemIndex, item] of workItems.entries()) {
      await services.createWorkItem(
        code,
        { ...item, description: '', position: (itemIndex + 1) * POSITION_STEP },
        actor,
      );
    }
    created += 1;
  }
  return created;
}
