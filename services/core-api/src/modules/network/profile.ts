// A vendor's profile and portfolio (docs/design/pro-app.md §2, V7): what the vendor says about
// itself, its own photos, and the public page that shows them only once it is verified and has
// published. Facts on the page come from records (verification, completed projects), never typed.
import { AppError, newId } from '@platform/kernel';
import { and, asc, count, eq, max } from 'drizzle-orm';
import { UNREGISTERED_ADDRESS } from './disclosure-settings';
import { shownAddress } from './rules';
import { MAX_PORTFOLIO } from './settings';
import { isActiveTrade } from './vendor-trades';
import { networkPortfolioItems, networkProfiles } from './schema';
import { isUniqueViolation, partyNotFound, type Actor, type Party, type Store } from './store';

export const SLUG_PATTERN = /^[a-z0-9](-?[a-z0-9]){2,40}$/;

/** What Network reads elsewhere for the profile, wired in app.ts. */
export interface NetworkPorts {
  /** Documents & Media: which ids are the organisation's own portfolio photos, with URLs. */
  portfolioPhotos(
    orgId: string,
    ids: readonly string[],
  ): Promise<{ id: string; ready: boolean; thumbUrl: string | null; mediumUrl: string | null }[]>;
  /** Projects: how many projects the vendor completed through {Brand}. */
  completedProjects(orgId: string): Promise<number>;
  /** Reviews: stats and the latest published reviews, from real reviews only (reviews.md R3). */
  reviews(orgId: string): Promise<PublicReviews>;
  /**
   * Projects: the styles of the vendor's completed projects whose customers let them be shown,
   * counted per style (portfolio-styles.md S2).
   */
  styles(orgId: string): Promise<{ code: string; label: string; count: number }[]>;
  /** Growth: the {Brand} Certified badges that count now (certification.md B7). */
  badges(orgId: string): Promise<PublicBadge[]>;
  /**
   * The directory: a profile's form sends the enquiry to its vendor (public-directory.md D5, D9);
   * false when not given.
   */
  directEnquiries?: (() => boolean) | undefined;
}

export interface PublicBadge {
  courseCode: string;
  title: string;
  trade: string | null;
  issuedAt: Date;
  expiresAt: Date;
}

export interface PublicReviews {
  count: number;
  average: number | null;
  stars: number[];
  latest: {
    rating: number;
    body: string | null;
    displayName: string;
    kind: 'quick_job' | 'project';
    publishedAt: Date;
    photos: { thumbUrl: string | null; mediumUrl: string | null }[];
    /** The business's published reply, while replies are on (reviews.md §11). */
    reply: { body: string; publishedAt: Date } | null;
  }[];
}

export interface ProfileInput {
  slug: string;
  displayName: string;
  about: string;
  sinceYear: number | null;
  published: boolean;
}

/** A slug suggested from the business name: `sharma-interiors`. */
export function suggestSlug(name: string): string {
  const slug = name
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/, '');
  return SLUG_PATTERN.test(slug) ? slug : `pro-${slug}`.slice(0, 40).replace(/-+$/, '');
}

const notFound = () => new AppError('NOT_FOUND', 404, 'No such profile.');

export function createProfileService(store: Store, ports: NetworkPorts) {
  const { db, clock } = store;
  const aggregate = (orgId: string) => ({ type: 'network_party', id: orgId });

  async function partyOf(orgId: string): Promise<Party> {
    const party = await store.find(orgId);
    if (!party) throw partyNotFound();
    return party;
  }

  /** The portfolio's photos in order, with their public URLs; photos no longer there drop out. */
  async function portfolioOf(orgId: string) {
    const items = await db
      .select()
      .from(networkPortfolioItems)
      .where(eq(networkPortfolioItems.orgId, orgId))
      .orderBy(asc(networkPortfolioItems.position));
    const photos = new Map(
      (
        await ports.portfolioPhotos(
          orgId,
          items.map((i) => i.mediaId),
        )
      ).map((p) => [p.id, p]),
    );
    // Only processed photos show, through their EXIF-free variants (V7): never the original.
    return items.flatMap((item) => {
      const photo = photos.get(item.mediaId);
      return photo?.ready && photo.thumbUrl && photo.mediumUrl
        ? [
            {
              id: item.id,
              mediaId: item.mediaId,
              caption: item.caption,
              trade: item.trade,
              url: photo.mediumUrl,
              thumbUrl: photo.thumbUrl,
              mediumUrl: photo.mediumUrl,
            },
          ]
        : [];
    });
  }

  return {
    /** The owner's view: the saved profile, or one suggested from the application. */
    async profile(orgId: string) {
      const party = await partyOf(orgId);
      const [saved] = await db
        .select()
        .from(networkProfiles)
        .where(eq(networkProfiles.orgId, orgId));
      return {
        saved: saved !== undefined,
        slug: saved?.slug ?? suggestSlug(party.legalName),
        displayName: saved?.displayName ?? party.legalName,
        about: saved?.about ?? '',
        sinceYear: saved?.sinceYear ?? null,
        published: saved?.published ?? false,
        /** The page shows only once Network has verified the vendor (V7). */
        visible: (saved?.published ?? false) && party.status === 'verified',
        portfolio: await portfolioOf(orgId),
      };
    },

    async saveProfile(orgId: string, input: ProfileInput, actor: Actor) {
      const party = await partyOf(orgId);
      if (party.kind !== 'vendor') {
        throw new AppError('NETWORK_KIND_INVALID', 422, 'Profiles are for vendors.');
      }
      const thisYear = new Date(clock.now().getTime() + 330 * 60_000).getUTCFullYear();
      if (input.sinceYear !== null && (input.sinceYear < 1950 || input.sinceYear > thisYear)) {
        throw new AppError('PROFILE_INVALID', 422, `The year is between 1950 and ${thisYear}.`);
      }
      const values = {
        slug: input.slug,
        displayName: input.displayName.trim(),
        about: input.about.trim(),
        sinceYear: input.sinceYear,
        published: input.published,
        updatedBy: actor.id ?? actor.type,
        updatedAt: clock.now(),
      };
      try {
        await db.transaction(async (tx) => {
          await store.lock(tx, orgId);
          await tx
            .insert(networkProfiles)
            .values({ orgId, ...values })
            .onConflictDoUpdate({ target: networkProfiles.orgId, set: values });
          await store.audit(tx, actor, 'network.profile.saved', aggregate(orgId), {
            slug: values.slug,
            published: values.published,
          });
        });
      } catch (error) {
        if (isUniqueViolation(error)) {
          throw new AppError('SLUG_TAKEN', 409, 'That address is taken; choose another.');
        }
        throw error;
      }
    },

    /** V7: only the organisation's own uploaded portfolio photos, at most `network.profiles.max_portfolio`. */
    async addPhoto(
      orgId: string,
      input: { mediaId: string; caption: string; trade: string | null },
      actor: Actor,
    ) {
      const party = await partyOf(orgId);
      if (
        input.trade !== null &&
        !party.trades.includes(input.trade) &&
        !(await isActiveTrade(store.db, input.trade))
      ) {
        throw new AppError('PROFILE_INVALID', 422, 'Choose one of the trades.');
      }
      const [photo] = await ports.portfolioPhotos(orgId, [input.mediaId]);
      if (!photo) {
        throw new AppError('PHOTO_NOT_YOURS', 422, 'Upload the photo as a portfolio photo first.');
      }
      try {
        return await db.transaction(async (tx) => {
          await store.lock(tx, orgId);
          const [stats] = await tx
            .select({ n: count(), last: max(networkPortfolioItems.position) })
            .from(networkPortfolioItems)
            .where(eq(networkPortfolioItems.orgId, orgId));
          const most = store.settings.at(MAX_PORTFOLIO);
          if ((stats?.n ?? 0) >= most) {
            const message = `A portfolio holds ${most} photos; remove one first.`;
            throw new AppError('PORTFOLIO_FULL', 409, message);
          }
          const [row] = await tx
            .insert(networkPortfolioItems)
            .values({
              id: newId('pfi'),
              orgId,
              mediaId: input.mediaId,
              caption: input.caption.trim(),
              trade: input.trade,
              position: (stats?.last ?? 0) + 1,
              createdBy: actor.id ?? actor.type,
              createdAt: clock.now(),
            })
            .returning();
          await store.audit(tx, actor, 'network.portfolio.added', aggregate(orgId), {
            itemId: row!.id,
            mediaId: input.mediaId,
          });
          return row!;
        });
      } catch (error) {
        if (isUniqueViolation(error)) {
          throw new AppError('PHOTO_ALREADY_ADDED', 409, 'That photo is already on the portfolio.');
        }
        throw error;
      }
    },

    async removePhoto(orgId: string, itemId: string, actor: Actor) {
      await db.transaction(async (tx) => {
        await store.lock(tx, orgId);
        const [row] = await tx
          .delete(networkPortfolioItems)
          .where(and(eq(networkPortfolioItems.id, itemId), eq(networkPortfolioItems.orgId, orgId)))
          .returning();
        if (!row) throw new AppError('NOT_FOUND', 404, 'No such photo.');
        await store.audit(tx, actor, 'network.portfolio.removed', aggregate(orgId), { itemId });
      });
    },

    /** V7: the public page of a verified vendor that published its profile; 404 otherwise. */
    async publicProfile(slug: string) {
      if (!SLUG_PATTERN.test(slug)) throw notFound();
      const [saved] = await db
        .select()
        .from(networkProfiles)
        .where(and(eq(networkProfiles.slug, slug), eq(networkProfiles.published, true)));
      if (!saved) throw notFound();
      const party = await store.find(saved.orgId);
      if (!party || party.status !== 'verified' || party.kind !== 'vendor') throw notFound();
      const [portfolio, completedProjects, reviews, styles, badges] = await Promise.all([
        portfolioOf(party.orgId),
        ports.completedProjects(party.orgId),
        ports.reviews(party.orgId),
        ports.styles(party.orgId),
        ports.badges(party.orgId),
      ]);
      return {
        slug: saved.slug,
        displayName: saved.displayName,
        about: saved.about,
        sinceYear: saved.sinceYear,
        trades: party.trades,
        servicePincodes: party.servicePincodes.length,
        verifiedSince: party.verifiedAt,
        completedProjects,
        styles,
        badges,
        portfolio,
        reviews,
        directEnquiries: ports.directEnquiries?.() ?? false,
        // Who supplies the work (compliance.md K3, E-Commerce Rules r.5(3)(a)): its GSTIN or
        // Udyam number (consumer-protection-2026.md CP3), its own customer care (CP1), and an
        // unregistered vendor's address as network.disclosure.unregistered_address says (CP2).
        business: {
          legalName: party.legalName,
          gstin: party.gstClassification === 'registered' ? party.gstin : null,
          udyamNumber: party.udyamNumber,
          address: shownAddress(party, store.settings.at(UNREGISTERED_ADDRESS)),
          carePhone: party.carePhone,
          careEmail: party.careEmail,
        },
      };
    },
  };
}
