// Media (docs/design/media.md). Wired by the composition root (app.ts, R3-41); moved here from
// app.ts unchanged.
import type { ZodApp } from '@platform/http';
import { createMediaService, registerMediaRoutes } from './modules/media';
import type { Wiring } from './module-bag';

/** What mediaCore adds to the module bag. */
export interface MediaCoreModules {
  media: ReturnType<typeof createMediaService>;
}

export function mediaCore({ deps, m }: Wiring): MediaCoreModules {
  const media = createMediaService({
    db: deps.db,
    clock: deps.clock,
    store: deps.mediaStore,
    settings: deps.settings,
    // A proposal's photos measured after it was sent (listing-extraction.md §6), and a room
    // photo's surface finding asked (own-photo-visualiser.md R4); both built below. One's failure
    // never holds back the other.
    onVariantsRecorded: (mediaId) => m.materialsLinks.media.variantsRecorded(mediaId),
  });
  return {
    media,
  };
}

export function mediaRoutes(app: ZodApp, { m }: Wiring): void {
  registerMediaRoutes(app, m.media);
}
