// Listing extraction and checks (docs/design/listing-extraction.md). Wired by the composition root
// (app.ts, R3-41); moved here from app.ts unchanged.
import type { ZodApp } from '@platform/http';
import { listingPorts } from './listing-ports';
import { createListings, registerListingRoutes } from '../../modules/listings';
import type { Wiring } from '../../module-bag';

/** What listingsCore adds to the module bag. */
export interface ListingsCoreModules {
  listings: ReturnType<typeof createListings>;
}

export function listingsCore({ deps, m }: Wiring): ListingsCoreModules {
  // Listing extraction and the listing checks (docs/design/listing-extraction.md §6).
  const listings = createListings({
    db: deps.db,
    clock: deps.clock,
    settings: deps.settings,
    ports: listingPorts({ db: deps.db, catalogue: m.catalogue, media: m.media }),
    ai: m.ai.drafts,
    // The save a check followed stands (L4); the service log says why the check did not run.
    onError: (err, what) => {
      if (deps.logger) deps.logger.error({ err, what }, 'listing check failed');
    },
  });
  return {
    listings,
  };
}

export function listingsRoutes(app: ZodApp, { m }: Wiring): void {
  // Listing extraction, flags and the jargon dictionary (docs/design/listing-extraction.md §4).
  registerListingRoutes(app, m.listings);
}
