// Takedown orders (docs/design/intermediary-takedowns.md). Wired by the composition root (app.ts):
// each kind of content is removed through the module that owns it (T2, §5), and these adapters are
// the only place the takedown reads another module's rows, as the other wirings do.
import type { ZodApp } from '@platform/http';
import { AppError, type EditionPart } from '@platform/kernel';
import type { Db } from '@platform/outbox';
import { eq } from 'drizzle-orm';
import type { CoreApiDeps } from './app';
import { networkPortfolioItems } from './modules/network';
import { customerReviews } from './modules/reviews';
import {
  createTakedowns,
  registerTakedownRoutes,
  REMOVAL_NOTE,
  type RemovalResult,
  type TakedownPorts,
} from './modules/takedowns';
import type { CoreModules } from './app';
import type { Wiring } from './module-bag';
import { isOn } from './edition-links';

/**
 * Comms' project-thread messages (project-home.md H5): a message's text withheld for every reader,
 * the original returned once as the evidence (T4). Unset: a message answers 503.
 */
export interface TakedownMessages {
  withhold(messageId: string): Promise<
    | { found: false }
    | {
        found: true;
        withheld: boolean;
        original: {
          conversationId: string;
          authorKind: string;
          authorRef: string | null;
          body: string;
          createdAt: string;
        } | null;
      }
  >;
}

const NOTHING: RemovalResult = { outcome: 'not_found', evidence: null };

/** The product each kind of content belongs to; the rest are shared (editions.md §5 L18). */
const TARGET_PARTS: Partial<Record<string, EditionPart>> = {
  listing: 'commerce',
  gallery: 'projects',
  message: 'projects',
  portfolio_photo: 'network.pro',
};

/** §5: each kind through its module's own path; content already gone is `not_found` (T3). */
export function takedownPorts(
  db: Db,
  m: Pick<CoreModules, 'reviews' | 'network' | 'materialsLinks' | 'projectsLinks'>,
  deps: Pick<CoreApiDeps, 'clock' | 'takedownMessages'>,
): TakedownPorts {
  return {
    async remove(kind, ref, actor) {
      if (kind === 'review') {
        const [review] = await db.select().from(customerReviews).where(eq(customerReviews.id, ref));
        if (!review || review.status === 'rejected') return NOTHING;
        // Reviews' Ops reject (R4) on the version read; an edit meanwhile is refused (409).
        await m.reviews.reject(review.id, review.version, 'unlawful', REMOVAL_NOTE, actor);
        return {
          outcome: 'removed',
          evidence: {
            rating: review.rating,
            body: review.body,
            displayName: review.displayName,
            photoIds: review.photoIds,
            reviewerId: review.reviewerId,
            orgId: review.orgId,
            statusBefore: review.status,
          },
        };
      }
      if (kind === 'portfolio_photo') {
        const [item] = await db
          .select()
          .from(networkPortfolioItems)
          .where(eq(networkPortfolioItems.id, ref));
        if (!item) return NOTHING;
        try {
          // V7: removed for the photo's own organisation, as its owner would.
          await m.network.removePhoto(item.orgId, item.id, actor);
        } catch (error) {
          if (error instanceof AppError && error.status === 404) return NOTHING;
          throw error;
        }
        return {
          outcome: 'removed',
          evidence: {
            orgId: item.orgId,
            mediaId: item.mediaId,
            caption: item.caption,
            trade: item.trade,
          },
        };
      }
      // A project's gallery (Projects) and a seller's offer (Materials), each removed by its
      // product (editions.md §4.2); with the product off, not here to remove.
      if (kind === 'gallery') return m.projectsLinks.takedowns.removeGallery(ref, actor);
      if (kind === 'listing') return m.materialsLinks.takedowns.removeListing(ref, actor);
      const unavailable = () =>
        new AppError('MESSAGES_UNAVAILABLE', 503, 'Messages are unavailable; try again shortly.');
      const messages = deps.takedownMessages;
      if (!messages) throw unavailable();
      const answer = await messages.withhold(ref).catch((error: unknown) => {
        // Comms' own refusal keeps its code; an outage is a 503, and the content stays waiting.
        throw error instanceof AppError ? error : unavailable();
      });
      if (!answer.found || !answer.withheld || !answer.original) return NOTHING;
      return { outcome: 'removed', evidence: { ...answer.original } };
    },
  };
}

/** What takedownsCore adds to the module bag. */
export interface TakedownsCoreModules {
  takedowns: ReturnType<typeof createTakedowns>;
}

export function takedownsCore({ deps, m }: Wiring): TakedownsCoreModules {
  return {
    takedowns: createTakedowns({
      db: deps.db,
      clock: deps.clock,
      settings: deps.settings,
      // Read when an order's content is removed, so the modules may come anywhere in the list.
      ports: {
        // L18: content of a product the edition leaves out is not here to remove (`not_found`).
        remove: async (kind, ref, actor) =>
          isOn(deps, TARGET_PARTS[kind] ?? 'takedowns')
            ? takedownPorts(deps.db, m, deps).remove(kind, ref, actor)
            : NOTHING,
      },
      onBreach: deps.onTakedownBreach,
    }),
  };
}

export function takedownsRoutes(app: ZodApp, { deps, m }: Wiring): void {
  // Court and government orders and urgent complaints (intermediary-takedowns.md §4).
  registerTakedownRoutes(app, m.takedowns, () => deps.clock.now());
}
