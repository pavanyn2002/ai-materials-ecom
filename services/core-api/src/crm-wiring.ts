// The CRM (docs/design/crm.md). Wired by the composition root (app.ts, R3-41); moved here from
// app.ts unchanged.
import { createSealer } from '@platform/db-kit';
import type { ZodApp } from '@platform/http';
import type { AiDrafts } from './modules/ai';
import { createCrmService, type CrmService, registerCrmRoutes } from './modules/crm';
import { createSchedulingService } from './modules/scheduling';
import { named, providerSet, videoOf } from './providers-wiring';
import type { Wiring } from './module-bag';
import type { CoreApiDeps } from './app';

/** The CRM service for these dependencies; the server's jobs and event consumer use it too. */
export function crmServiceFor(
  deps: Pick<CoreApiDeps, 'db' | 'clock' | 'crm' | 'video'> &
    Partial<Pick<CoreApiDeps, 'settings' | 'providers'>>,
  ai?: AiDrafts,
): CrmService {
  const scheduling = createSchedulingService({
    db: deps.db,
    clock: deps.clock,
    video: videoOf(deps),
    settings: deps.settings,
  });
  return createCrmService({
    db: deps.db,
    clock: deps.clock,
    sealer: createSealer(deps.crm.dataKey),
    hmacKey: deps.crm.hmacKey,
    conversations: deps.crm.conversations,
    ...(deps.crm.onBreach ? { onBreach: deps.crm.onBreach } : {}),
    leadAds: deps.crm.leadAds,
    calls: deps.crm.calls,
    // §8: webhooks per instance, each checked with its own secret.
    leadAdsProviders: providerSet(deps, 'lead_ads', deps.crm.leadAds, named),
    callProviders: providerSet(deps, 'call', deps.crm.calls, named),
    ai,
    settings: deps.settings,
    // §11: the lead is the booking's context, so Scheduling and Projects can find it. Bookings
    // run on the CRM's transaction (`within`), where Scheduling's transactions are savepoints.
    book: {
      withMeeting: (spec, run, kept) => scheduling.bookings.withMeeting(spec, run, kept),
      upcoming: (tx, leadId, type) =>
        scheduling.within(tx).bookings.upcomingForContext(leadId, type),
      book: (tx, { type, startsAt, userId, leadId, resourceId, locationRef, meeting, actor }) =>
        scheduling.within(tx).bookings.book(
          {
            type,
            startsAt,
            subject: { kind: 'user', ref: userId },
            contextRef: leadId,
            resourceId,
            locationRef,
            meeting,
          },
          actor,
        ),
    },
  });
}

/** What crmCore adds to the module bag. */
export interface CrmCoreModules {
  crm: CrmService;
}

export function crmCore({ deps, m }: Wiring): CrmCoreModules {
  const crm = crmServiceFor(deps, m.ai.drafts);
  return {
    crm,
  };
}

export function crmRoutes(app: ZodApp, { m }: Wiring): void {
  registerCrmRoutes(app, m.crm);
}
