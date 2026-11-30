// The public directory and enquiries through it (docs/design/public-directory.md, TV-04): the
// search over verified vendors' published profiles (D1–D3), an enquiry sent from a profile to its
// vendor (D4, D5), the vendor's own list and steps (D6), a workspace's claim on one (D7), and Ops'
// view with the counts per source (§4). On where the mode's gate and the switch are (D9).
import { PRIVACY_NOTICE_VERSION } from '@platform/contracts/policies';
import { createSealer, keyedHash, writeAudit } from '@platform/db-kit';
import { AppError, featureOn, newId, type Clock, type PlatformMode } from '@platform/kernel';
import type { Db } from '@platform/outbox';
import { and, asc, count, desc, eq, gte, inArray, lt, ne, sql } from 'drizzle-orm';
import type { SettingsReader } from '../settings';
import {
  DIRECTORY_CANDIDATES_MAX,
  ENQUIRY,
  isOpenEnquiry,
  OPEN_ENQUIRY,
  pageOf,
  phoneHintOf,
  phoneOf,
  rankListed,
  servesCity,
  type EnquiryStatus,
  type Source,
} from './directory-rules';
import { networkDirectoryEnquiries, type DirectoryEnquiry } from './directory-schema';
import { DIRECTORY_ENABLED, DIRECTORY_PAGE_SIZE } from './directory-settings';
import type { NetworkPorts } from './profile';
import { SLUG_PATTERN } from './profile';
import { networkParties, networkPortfolioItems, networkProfiles } from './schema';
import type { Actor, NetworkKeys, Tx } from './store';

/** Counts by source in a period, from the modules that hold them (wired in network-wiring.ts). */
export interface SourceCounts {
  /** Ops' own enquiries (CRM leads), and workspaces vendors started for clients they brought. */
  enquiryCounts: { vendor_brought: number; operator: number };
  projectCounts: Record<Source, number>;
  /** Workspaces activated (TV-03 bills from these). */
  activationCounts: { directory: number; vendor_brought: number };
}

export interface DirectoryPorts {
  /** Reviews (R3): published reviews' average and count per vendor, in one read. */
  ratings(
    orgIds: readonly string[],
  ): Promise<Map<string, { average: number | null; count: number }>>;
  /** Cities (C3): a city's PIN prefixes; null for a city not in the registry. */
  cityPrefixes(slug: string): Promise<readonly string[] | null>;
  /** Media: the portfolio photos' public variants. */
  portfolioPhotos: NetworkPorts['portfolioPhotos'];
  /** CRM, Projects: the counts this module does not hold. */
  counts(from: Date, until: Date): Promise<SourceCounts>;
}

export interface DirectoryQuery {
  trade?: string | undefined;
  city?: string | undefined;
  minRating?: number | undefined;
  page?: number | undefined;
}

export interface EnquiryInput {
  name: string;
  phone: string;
  email?: string | undefined;
  serviceCode?: string | undefined;
  pincode?: string | undefined;
  message?: string | undefined;
}

/** An enquiry as its vendor reads it: the contact opened (D6). */
export type VendorEnquiry = Omit<DirectoryEnquiry, 'phoneEnc' | 'phoneHash' | 'emailEnc'> & {
  phone: string;
  email: string | null;
};

const DAY_MS = 86_400_000;
/** India's day `YYYY-MM-DD` as the instant it starts. */
const dayStart = (day: string) => new Date(`${day}T00:00:00+05:30`);

/** The period asked for; unset ends, this month in India up to today. */
export function periodOf(
  now: Date,
  period: { from?: string | undefined; to?: string | undefined },
): { from: string; to: string } {
  const today = new Date(now.getTime() + 330 * 60_000).toISOString().slice(0, 10);
  return { from: period.from ?? `${today.slice(0, 8)}01`, to: period.to ?? today };
}

const notFound = () => new AppError('NOT_FOUND', 404, 'No such enquiry.');
const notOpen = () =>
  new AppError('ENQUIRY_NOT_OPEN', 409, 'This enquiry is closed or already has a project.');

export function createDirectory(deps: {
  db: Db;
  clock: Clock;
  settings: SettingsReader;
  keys: NetworkKeys;
  mode: PlatformMode;
  ports: DirectoryPorts;
}) {
  const { db, clock, settings, ports } = deps;
  const sealer = createSealer(deps.keys.dataKey);
  const phoneHash = (e164: string) => keyedHash(deps.keys.hmacKey, `directory:${e164}`);

  const audit = (tx: Tx, actor: Actor, action: string, id: string, after: unknown) =>
    writeAudit(
      tx,
      {
        actor: actor.id ? { type: actor.type, id: actor.id } : { type: actor.type },
        action,
        aggregate: { type: 'directory_enquiry', id },
        after,
        ...(actor.requestId ? { requestId: actor.requestId } : {}),
      },
      clock,
    );

  /** D9: the mode's gate and the switch. */
  const on = (): boolean =>
    featureOn(deps.mode, 'publicDirectory') && settings.at(DIRECTORY_ENABLED);

  function assertOn() {
    if (!on()) {
      throw new AppError('FEATURE_OFF', 403, 'The directory is not on here.', {
        feature: 'network.directory.enabled',
      });
    }
  }

  const opened = ({ phoneEnc, phoneHash: _hash, emailEnc, ...row }: DirectoryEnquiry) => ({
    ...row,
    phone: sealer.open(phoneEnc),
    email: emailEnc === null ? null : sealer.open(emailEnc),
  });

  /** D1: the profiles the public page shows, with the facts the directory filters on. */
  const shown = (trade?: string) =>
    db
      .select({
        orgId: networkProfiles.orgId,
        slug: networkProfiles.slug,
        displayName: networkProfiles.displayName,
        about: networkProfiles.about,
        trades: networkParties.trades,
        servicePincodes: networkParties.servicePincodes,
        verifiedAt: networkParties.verifiedAt,
      })
      .from(networkProfiles)
      .innerJoin(networkParties, eq(networkParties.orgId, networkProfiles.orgId))
      .where(
        and(
          eq(networkProfiles.published, true),
          eq(networkParties.status, 'verified'),
          eq(networkParties.kind, 'vendor'),
          ...(trade ? [sql`${networkParties.trades} @> array[${trade}]::text[]`] : []),
        ),
      )
      .orderBy(asc(networkProfiles.slug))
      .limit(DIRECTORY_CANDIDATES_MAX);

  /** The first ready portfolio photo of each vendor, for its card. */
  async function covers(orgIds: readonly string[]) {
    if (orgIds.length === 0) return new Map<string, { thumbUrl: string; mediumUrl: string }>();
    const items = await db
      .select({ orgId: networkPortfolioItems.orgId, mediaId: networkPortfolioItems.mediaId })
      .from(networkPortfolioItems)
      .where(inArray(networkPortfolioItems.orgId, [...orgIds]))
      .orderBy(asc(networkPortfolioItems.position));
    const byOrg = new Map<string, string[]>();
    for (const item of items)
      byOrg.set(item.orgId, [...(byOrg.get(item.orgId) ?? []), item.mediaId]);
    const found = await Promise.all(
      [...byOrg].map(async ([orgId, mediaIds]) => {
        const photos = new Map(
          (await ports.portfolioPhotos(orgId, mediaIds)).map((p) => [p.id, p]),
        );
        // Only processed photos, through their EXIF-free variants (V7).
        const first = mediaIds
          .map((id) => photos.get(id))
          .find((p) => p?.ready && p.thumbUrl && p.mediumUrl);
        return first
          ? ([orgId, { thumbUrl: first.thumbUrl!, mediumUrl: first.mediumUrl! }] as const)
          : null;
      }),
    );
    return new Map(found.flatMap((f) => (f ? [f] : [])));
  }

  /** D1, D5 of §4: the vendor of a profile the public page shows; 404 otherwise. */
  async function shownVendor(slug: string): Promise<string> {
    if (!SLUG_PATTERN.test(slug)) throw new AppError('NOT_FOUND', 404, 'No such profile.');
    const [row] = await db
      .select({ orgId: networkProfiles.orgId })
      .from(networkProfiles)
      .innerJoin(networkParties, eq(networkParties.orgId, networkProfiles.orgId))
      .where(
        and(
          eq(networkProfiles.slug, slug),
          eq(networkProfiles.published, true),
          eq(networkParties.status, 'verified'),
          eq(networkParties.kind, 'vendor'),
        ),
      );
    if (!row) throw new AppError('NOT_FOUND', 404, 'No such profile.');
    return row.orgId;
  }

  async function ofVendor(orgId: string, id: string, tx: Db | Tx = db, lock = false) {
    const query = tx
      .select()
      .from(networkDirectoryEnquiries)
      .where(
        and(eq(networkDirectoryEnquiries.id, id), eq(networkDirectoryEnquiries.vendorOrgId, orgId)),
      );
    const [row] = lock ? await query.for('update') : await query;
    if (!row) throw notFound();
    return row;
  }

  async function move(
    tx: Tx,
    row: DirectoryEnquiry,
    to: EnquiryStatus,
    patch: Partial<DirectoryEnquiry> = {},
  ): Promise<DirectoryEnquiry> {
    ENQUIRY.assert(row.status, to);
    const [moved] = await tx
      .update(networkDirectoryEnquiries)
      .set({ ...patch, status: to, version: row.version + 1, updatedAt: clock.now() })
      .where(eq(networkDirectoryEnquiries.id, row.id))
      .returning();
    return moved!;
  }

  return {
    on,

    /** §4: one page of the directory (D1–D3). */
    async search(query: DirectoryQuery) {
      assertOn();
      const size = settings.at(DIRECTORY_PAGE_SIZE);
      const page = query.page ?? 1;
      const prefixes = query.city ? await ports.cityPrefixes(query.city) : null;
      if (query.city && !prefixes) return { pros: [], page, pageSize: size, total: 0 };
      const candidates = (await shown(query.trade)).filter(
        (c) => !prefixes || servesCity(c.servicePincodes, prefixes),
      );
      const ratings = await ports.ratings(candidates.map((c) => c.orgId));
      const ranked = rankListed(
        candidates.map((c) => ({
          ...c,
          rating: ratings.get(c.orgId) ?? { average: null, count: 0 },
        })),
        query.minRating ?? null,
      );
      const onPage = pageOf(ranked, page, size);
      const photos = await covers(onPage.map((p) => p.orgId));
      return {
        pros: onPage.map((p) => ({
          slug: p.slug,
          displayName: p.displayName,
          about: p.about,
          trades: p.trades,
          servicePincodes: p.servicePincodes.length,
          verifiedSince: p.verifiedAt,
          rating: p.rating,
          photo: photos.get(p.orgId) ?? null,
        })),
        page,
        pageSize: size,
        total: ranked.length,
      };
    },

    /** D4, D5: an enquiry to the profile's vendor; a repeat while one is open changes nothing. */
    async enquire(slug: string, input: EnquiryInput, actor: Actor): Promise<void> {
      assertOn();
      const vendorOrgId = await shownVendor(slug);
      const e164 = phoneOf(input.phone);
      const hint = phoneHintOf(input.phone);
      if (!e164 || !hint) {
        throw new AppError('VALIDATION_FAILED', 400, 'Give a mobile number we can call.');
      }
      const now = clock.now();
      await db.transaction(async (tx) => {
        const [made] = await tx
          .insert(networkDirectoryEnquiries)
          .values({
            id: newId('den'),
            vendorOrgId,
            status: 'new',
            name: input.name.trim(),
            phoneEnc: sealer.seal(e164),
            phoneHash: phoneHash(e164),
            phoneHint: hint,
            emailEnc: input.email ? sealer.seal(input.email.trim().toLowerCase()) : null,
            serviceCode: input.serviceCode ?? null,
            pincode: input.pincode ?? null,
            message: input.message?.trim() || null,
            contactConsentAt: now,
            contactNoticeVersion: PRIVACY_NOTICE_VERSION,
            createdAt: now,
            updatedAt: now,
            version: 1,
          })
          .onConflictDoNothing()
          .returning({ id: networkDirectoryEnquiries.id });
        // D4: never the visitor's name or contact.
        if (made) {
          await audit(tx, actor, 'network.directory.enquiry_received', made.id, {
            vendorOrgId,
            serviceCode: input.serviceCode ?? null,
            noticeVersion: PRIVACY_NOTICE_VERSION,
          });
        }
      });
    },

    /** D6: the vendor's enquiries, newest first, the contact opened. */
    async forVendor(orgId: string): Promise<VendorEnquiry[]> {
      const rows = await db
        .select()
        .from(networkDirectoryEnquiries)
        .where(eq(networkDirectoryEnquiries.vendorOrgId, orgId))
        .orderBy(desc(networkDirectoryEnquiries.createdAt))
        .limit(200);
      return rows.map(opened);
    },

    /** §3: the vendor marks it contacted or closes it. */
    async setStatus(orgId: string, id: string, to: 'contacted' | 'closed', actor: Actor) {
      return db.transaction(async (tx) => {
        const row = await ofVendor(orgId, id, tx, true);
        if (row.status === to) return opened(row);
        const moved = await move(tx, row, to);
        await audit(tx, actor, `network.directory.enquiry_${to}`, row.id, { from: row.status });
        return opened(moved);
      });
    },

    /** D7: the client of an open enquiry of the vendor's, for a workspace; null when not its. */
    async openClient(orgId: string, id: string) {
      const [row] = await db
        .select()
        .from(networkDirectoryEnquiries)
        .where(
          and(
            eq(networkDirectoryEnquiries.id, id),
            eq(networkDirectoryEnquiries.vendorOrgId, orgId),
          ),
        );
      if (!row) return null;
      const e = opened(row);
      return { open: isOpenEnquiry(e.status), name: e.name, phone: e.phone, email: e.email };
    },

    /** D7: in the workspace's transaction; an enquiry no longer open refuses. */
    async markConverted(tx: Tx, orgId: string, id: string, workspaceId: string, actor: Actor) {
      const row = await ofVendor(orgId, id, tx, true);
      if (!isOpenEnquiry(row.status)) throw notOpen();
      await move(tx, row, 'converted', { workspaceId });
      await audit(tx, actor, 'network.directory.enquiry_converted', row.id, { workspaceId });
    },

    /**
     * D7: the workspace was withdrawn: the enquiry is open again (`contacted`), unless the same
     * number sent the vendor a newer one meanwhile, which then stands (D5): this one closes.
     */
    async release(tx: Tx, orgId: string, id: string, actor: Actor) {
      const row = await ofVendor(orgId, id, tx, true);
      if (row.status !== 'converted') return;
      const [newer] = await tx
        .select({ id: networkDirectoryEnquiries.id })
        .from(networkDirectoryEnquiries)
        .where(
          and(
            eq(networkDirectoryEnquiries.vendorOrgId, orgId),
            eq(networkDirectoryEnquiries.phoneHash, row.phoneHash),
            ne(networkDirectoryEnquiries.id, row.id),
            inArray(networkDirectoryEnquiries.status, [...OPEN_ENQUIRY]),
          ),
        )
        .limit(1);
      const to = newer ? 'closed' : 'contacted';
      await move(tx, row, to, { workspaceId: null });
      await audit(tx, actor, 'network.directory.enquiry_reopened', row.id, { to });
    },

    /** §4: Ops' list, the phone's hint only (D4), with the vendor's shown name. */
    async forOps() {
      const rows = await db
        .select({
          id: networkDirectoryEnquiries.id,
          vendorOrgId: networkDirectoryEnquiries.vendorOrgId,
          vendorName: networkProfiles.displayName,
          status: networkDirectoryEnquiries.status,
          phoneHint: networkDirectoryEnquiries.phoneHint,
          serviceCode: networkDirectoryEnquiries.serviceCode,
          pincode: networkDirectoryEnquiries.pincode,
          workspaceId: networkDirectoryEnquiries.workspaceId,
          createdAt: networkDirectoryEnquiries.createdAt,
          updatedAt: networkDirectoryEnquiries.updatedAt,
        })
        .from(networkDirectoryEnquiries)
        .leftJoin(networkProfiles, eq(networkProfiles.orgId, networkDirectoryEnquiries.vendorOrgId))
        .orderBy(desc(networkDirectoryEnquiries.createdAt))
        .limit(200);
      return rows;
    },

    /**
     * §4: the period's counts by source, days in India (`YYYY-MM-DD`, both included; this month
     * to today by default); directory enquiries are this module's own.
     */
    async sources(period: { from?: string | undefined; to?: string | undefined }) {
      const { from, to } = periodOf(clock.now(), period);
      if (to < from) {
        throw new AppError('VALIDATION_FAILED', 400, 'The period ends before it starts.');
      }
      const start = dayStart(from);
      const until = new Date(dayStart(to).getTime() + DAY_MS);
      const [[own], others] = await Promise.all([
        db
          .select({ n: count() })
          .from(networkDirectoryEnquiries)
          .where(
            and(
              gte(networkDirectoryEnquiries.createdAt, start),
              lt(networkDirectoryEnquiries.createdAt, until),
            ),
          ),
        ports.counts(start, until),
      ]);
      return {
        from,
        to,
        enquiryCounts: { directory: own?.n ?? 0, ...others.enquiryCounts },
        projectCounts: others.projectCounts,
        activationCounts: others.activationCounts,
      };
    },
  };
}

export type Directory = ReturnType<typeof createDirectory>;
