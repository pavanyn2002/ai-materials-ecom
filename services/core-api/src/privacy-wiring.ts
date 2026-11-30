// Data rights (docs/design/data-rights.md). Wired by the composition root (app.ts, R3-41); moved
// here from app.ts unchanged.
import type { ZodApp } from '@platform/http';
import { customFieldsPersonalData } from './modules/customise';
import { createMediaService } from './modules/media';
import {
  createDataRights,
  createDataRightsRunner,
  type DataRightsDeps,
  registerPrivacyRoutes,
} from './modules/privacy';
import { bundlePort, corePersonalDataParts } from './privacy-ports';
import { customFieldsFor } from './registries';
import type { Wiring } from './module-bag';
import type { CoreApiDeps } from './app';

/** The data requests' dependencies (data-rights.md §6): core-api's parts first, then the services'. */
export function dataRightsDeps(
  deps: CoreApiDeps,
  media: ReturnType<typeof createMediaService>,
): DataRightsDeps {
  return {
    db: deps.db,
    clock: deps.clock,
    settings: deps.settings,
    parts: [
      // Custom fields first: they find the person's records before any module detaches them.
      customFieldsPersonalData(customFieldsFor(deps)),
      ...corePersonalDataParts({
        db: deps.db,
        clock: deps.clock,
        store: deps.mediaStore,
        crm: deps.crm,
      }),
      ...(deps.dataRights?.services ?? []),
    ],
    bundles: bundlePort(media, deps.clock),
    stepUp: deps.dataRights?.stepUp ?? (async () => null),
    consentOf: deps.dataRights?.consentOf,
    logger: deps.logger,
  };
}

/** What privacyCore adds to the module bag. */
export interface PrivacyCoreModules {
  rights: DataRightsDeps;
  privacy: ReturnType<typeof createDataRights>;
  privacyRunner: ReturnType<typeof createDataRightsRunner>;
}

export function privacyCore({ deps, m }: Wiring): PrivacyCoreModules {
  // Self-service data rights (docs/design/data-rights.md): the requests and the job that runs them.
  const rights = dataRightsDeps(deps, m.media);
  const privacy = createDataRights(rights);
  const privacyRunner = createDataRightsRunner(rights);
  return {
    rights,
    privacy,
    privacyRunner,
  };
}

export function privacyRoutes(app: ZodApp, { m }: Wiring): void {
  // Download my data, erase my account, and the queue (docs/design/data-rights.md §4).
  registerPrivacyRoutes(app, m.privacy);
}
