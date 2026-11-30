// Reviews (docs/design/reviews.md). Wired by the composition root (app.ts, R3-41); moved here from
// app.ts unchanged.
import type { ZodApp } from '@platform/http';
import { DEFAULT_EDITION, partOn, type Edition } from '@platform/kernel';
import {
  createReviewReplies,
  createReviews,
  registerReviewReplyRoutes,
  registerReviewRoutes,
  type ReviewPorts,
} from './modules/reviews';
import type { Wiring } from './module-bag';
import type { CoreModules } from './app';
import { editionOf } from './edition-links';

/**
 * R1 (reviews.md §6): whose a subject is, who did it, and whether it is finished, asked of the
 * product that owns it (editions.md §4.2).
 */
export function reviewSubject(
  m: Pick<CoreModules, 'materialsLinks' | 'projectsLinks'>,
  edition: Edition = DEFAULT_EDITION,
): ReviewPorts['subject'] {
  return async (kind, id) => {
    // L18 (editions.md §5): a subject of a product the edition leaves out is not found.
    if (!partOn(edition, kind === 'materials_order' ? 'commerce' : 'projects')) return undefined;
    return kind === 'materials_order'
      ? m.materialsLinks.reviews.subject(kind, id)
      : m.projectsLinks.reviews.subject(kind, id);
  };
}

/** What reviewsCore adds to the module bag. */
export interface ReviewsCoreModules {
  reviews: ReturnType<typeof createReviews>;
  /** Vendors' replies to their reviews (reviews.md §11, TF-10). */
  reviewReplies: ReturnType<typeof createReviewReplies>;
}

export function reviewsCore({ deps, m }: Wiring): ReviewsCoreModules {
  const reviews = createReviews({
    db: deps.db,
    clock: deps.clock,
    ports: {
      subject: reviewSubject(m, editionOf(deps)),
      ownPhotos: (userId, ids) => m.media.sitePhotosOf(userId, ids),
      photoLinks: (userId, ids) => m.media.sitePhotoVariantsOf(userId, ids),
      orgNames: (orgIds) => m.network.names(orgIds),
    },
    settings: deps.settings,
  });
  const reviewReplies = createReviewReplies({
    db: deps.db,
    clock: deps.clock,
    settings: deps.settings,
    orgNames: (orgIds) => m.network.names(orgIds),
  });
  return {
    reviews,
    reviewReplies,
  };
}

export function reviewsRoutes(app: ZodApp, { m }: Wiring): void {
  // Reviews (docs/design/reviews.md §4).
  registerReviewRoutes(app, m.reviews);
  registerReviewReplyRoutes(app, m.reviewReplies);
}
